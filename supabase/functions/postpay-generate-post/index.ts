// Supabase Edge Function: postpay-generate-post
// High-throughput, low-latency human-style social post generator:
// - Splits traffic across fast flash-lite pools (gemini-3.5-flash-lite minimal + gemini-3.1-flash-lite)
//   with instant failover & 4.5s timeout guard
// - In-memory 20s campaign cache (avoids redundant Postgres hits during viral spikes)
// - Lightweight per-poster burst limiter (prevents quota abuse)
// - Randomized human-written fallback if all upstream models are rate-limited

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const PLATFORM_PROFILES: Record<string, { label: string; rule: string }> = {
  x: {
    label: 'X (Twitter)',
    rule: '1-2 short casual lines (90-230 chars total incl URL). 0 hashtags unless advertiser asked for one. Max 1 emoji (prefer 0). Natural timeline vibe.',
  },
  instagram: {
    label: 'Instagram',
    rule: '2-3 warm creator caption lines. Max 1-2 subtle emojis. 0-2 specific tags only if natural/requested (no #explore #fyp #trending). Include URL cleanly.',
  },
  reddit: {
    label: 'Reddit',
    rule: '2-3 plain, grounded, understated sentences like an actual Redditor. STRICTLY 0 emojis, 0 hashtags, avoid exclamation marks. Include URL naturally.',
  },
  youtube: {
    label: 'YouTube',
    rule: '1 short natural title/hook line (no ALL CAPS clickbait) + 1-2 casual description lines with URL on its own line. Max 1 emoji.',
  },
  linkedin: {
    label: 'LinkedIn',
    rule: '2-3 crisp grounded colleague lines sharing a useful link. Never start with "Excited to share" or "Agree?". Max 0-1 emoji. Include URL cleanly.',
  },
  threads: {
    label: 'Threads',
    rule: '1-2 casual off-the-cuff sentences (<240 chars), texting-a-friend tone. 0 hashtags unless requested. Max 1 emoji. Drop URL casually.',
  },
  facebook: {
    label: 'Facebook',
    rule: '2-3 friendly plain English sentences you would actually share with friends or a local group. Max 1 emoji, no hashtag dumps. Include URL.',
  },
  telegram: {
    label: 'Telegram',
    rule: '2 crisp scannable lines explaining what it is and why it is worth clicking, with the exact URL on the final line. Max 1 emoji, no hashtags.',
  },
};

const FLAVORS: Record<string, string> = {
  casual: 'relaxed texting-a-friend tone, slightly informal',
  minimal: 'ultra-brief 1-2 plain lines, zero fluff',
  'real-find': 'low-key "found this today and liked it" energy',
  honest: 'grounded mini-reaction, understated and real',
  playful: 'light dry everyday humor, never corny',
  direct: 'clear no-nonsense summary of why the link is handy',
  conversational: 'natural everyday remark leading into the link',
  curious: 'casual open-ended note inviting people to try it',
};
const FLAVOR_KEYS = Object.keys(FLAVORS);

const SYSTEM_PROMPT = `Write one authentic, human-sounding social post for an everyday user sharing a link.
Rules:
- NEVER use AI cliches ("game-changer", "elevate", "unlock", "delve", "dive into", "level up", "seamless", "hidden gem", "ever wonder", "look no further", "low-key obsessed", "check it out!", "super impressed", "awesome tool").
- NEVER use em-dashes (—) or en-dashes (–). Use commas, periods, or line breaks.
- Avoid excessive exclamation marks and generic spam hashtags (#explore #trending #fyp #viral #tech).
- Never invent fake discounts or facts not in the input.
- Output ONLY the final post text, no quotes or labels.`;

// Fast, separate-quota model pool
interface ModelTarget {
  model: string;
  genConfig: Record<string, unknown>;
}

const FAST_PRIMARY_POOL: ModelTarget[] = [
  {
    model: 'gemini-3.5-flash-lite',
    genConfig: { temperature: 1.0, topP: 0.95, maxOutputTokens: 180, thinkingConfig: { thinkingLevel: 'minimal' } },
  },
  {
    model: 'gemini-3.1-flash-lite',
    genConfig: { temperature: 1.0, topP: 0.95, maxOutputTokens: 180 },
  },
];

const FALLBACK_MODEL: ModelTarget = {
  model: 'gemini-flash-lite-latest',
  genConfig: { temperature: 1.0, topP: 0.95, maxOutputTokens: 180 },
};

// In-memory campaign cache (20s TTL) inside the Edge isolate to slash Postgres reads under heavy load
interface CachedCampaign {
  data: {
    id: string;
    advertiser_name: string;
    title: string;
    target_url: string;
    brief: string;
    generation_prompt: string;
    status: string;
  };
  expiresAt: number;
}
const campaignCache = new Map<string, CachedCampaign>();
const CAMPAIGN_TTL_MS = 20_000;

// Simple in-memory per-poster burst guard (max 15 calls per 60s window per isolate)
const burstMap = new Map<string, { count: number; resetAt: number }>();

function checkBurstLimit(key: string): boolean {
  if (!key) return true;
  const now = Date.now();
  const entry = burstMap.get(key);
  if (!entry || now > entry.resetAt) {
    burstMap.set(key, { count: 1, resetAt: now + 60_000 });
    if (burstMap.size > 2000) burstMap.clear();
    return true;
  }
  if (entry.count >= 15) return false;
  entry.count += 1;
  return true;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

async function getCampaignCached(supabaseUrl: string, serviceKey: string, campaignId: string) {
  const now = Date.now();
  const cached = campaignCache.get(campaignId);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const supabase = createClient(supabaseUrl, serviceKey);
  const { data, error } = await supabase
    .from('postpay_campaigns')
    .select('id, advertiser_name, title, target_url, brief, generation_prompt, status')
    .eq('id', campaignId)
    .single();

  if (error || !data) return null;

  campaignCache.set(campaignId, { data, expiresAt: now + CAMPAIGN_TTL_MS });
  if (campaignCache.size > 500) campaignCache.clear();
  return data;
}

async function callSingleModel(apiKey: string, target: ModelTarget, userPrompt: string, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${target.model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: target.genConfig,
      }),
    });

    if (!res.ok) {
      throw new Error(`${target.model} HTTP ${res.status}`);
    }

    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = parts
      .filter((p: { text?: string; thought?: boolean }) => typeof p.text === 'string' && !p.thought)
      .map((p: { text: string }) => p.text)
      .join('')
      .trim();

    if (!text) throw new Error(`${target.model} empty text`);
    return { text, model: target.model };
  } finally {
    clearTimeout(timer);
  }
}

async function generateWithFailover(apiKey: string, userPrompt: string) {
  // Randomly balance across both ultra-fast pools so we double effective RPM capacity
  const startIdx = Math.random() < 0.5 ? 0 : 1;
  const order: ModelTarget[] = [
    FAST_PRIMARY_POOL[startIdx],
    FAST_PRIMARY_POOL[1 - startIdx],
    FALLBACK_MODEL,
  ];

  let lastErr = '';
  for (const target of order) {
    try {
      return await callSingleModel(apiKey, target, userPrompt, 4500);
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(lastErr || 'All models busy');
}

function cleanHumanOutput(raw: string, network: string, targetUrl: string): string {
  let text = raw
    .replace(/^```[\w]*\n?|\n?```$/g, '')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/\s*[—–]\s*/g, ', ')
    .trim();

  if (network === 'reddit') {
    text = text.replace(/(^|\s)#[a-zA-Z0-9_]+/g, '').replace(/[ \t]{2,}/g, ' ').trim();
  }

  if (!text.includes(targetUrl)) {
    text = `${text}\n\n${targetUrl}`;
  }

  return text;
}

function buildInstantFallbackPost(
  camp: { advertiser_name: string; title: string; target_url: string },
  network: string
): string {
  const templates =
    network === 'reddit'
      ? [
          `Sharing this in case anyone else finds it useful: ${camp.title} by ${camp.advertiser_name}. Link: ${camp.target_url}`,
          `Tried ${camp.advertiser_name} (${camp.title}) earlier today and it worked nicely for what I needed. ${camp.target_url}`,
        ]
      : [
          `tried ${camp.advertiser_name} today for ${camp.title.toLowerCase()}, pretty neat honestly ${camp.target_url}`,
          `came across ${camp.advertiser_name} (${camp.title}) and thought it was worth sharing ${camp.target_url}`,
          `if you haven't seen ${camp.advertiser_name} yet, worth a quick look: ${camp.target_url}`,
        ];
  return templates[Math.floor(Math.random() * templates.length)];
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    const apiKey = Deno.env.get('POSTPAY_GEMINI_API_KEY') || Deno.env.get('GEMINI_API_KEY') || '';
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

    const body = await req.json();
    const campaignId = String(body?.campaign_id || '').trim();
    const network = String(body?.network || 'instagram').trim().toLowerCase();
    const posterKey = String(body?.poster_key || '').trim();
    const requestedStyle = String(body?.style || 'random').trim().toLowerCase();
    const style =
      requestedStyle === 'random' || !FLAVORS[requestedStyle]
        ? FLAVOR_KEYS[Math.floor(Math.random() * FLAVOR_KEYS.length)]
        : requestedStyle;
    const variation = Number(body?.variation || Math.floor(Math.random() * 10000) + 1);

    if (!campaignId) return jsonResponse({ error: 'campaign_id is required.' }, 400);
    if (!checkBurstLimit(posterKey)) {
      return jsonResponse({ error: 'Slow down a little — try again in a few seconds.' }, 429);
    }

    const campaign = await getCampaignCached(supabaseUrl, serviceKey, campaignId);
    if (!campaign) return jsonResponse({ error: 'Campaign not found.' }, 404);
    if (campaign.status !== 'active') {
      return jsonResponse({ error: 'Campaign is not currently active.' }, 400);
    }

    if (!apiKey) {
      return jsonResponse({
        post_text: buildInstantFallbackPost(campaign, network),
        network,
        style,
        model: 'template-fallback',
      });
    }

    const platform = PLATFORM_PROFILES[network] || PLATFORM_PROFILES.instagram;
    const userPrompt = [
      `Platform: ${platform.label} (${platform.rule})`,
      `Flavor (#${variation}): ${FLAVORS[style]}`,
      `Brand: ${campaign.advertiser_name}`,
      `Offer: ${campaign.title}`,
      `URL (include verbatim): ${campaign.target_url}`,
      campaign.brief ? `Notes: ${campaign.brief}` : '',
      campaign.generation_prompt ? `Custom prompt: ${campaign.generation_prompt}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const { text, model } = await generateWithFailover(apiKey, userPrompt);
      return jsonResponse({
        post_text: cleanHumanOutput(text, network, campaign.target_url),
        network,
        style,
        model,
      });
    } catch {
      // Never leave a user stuck during a huge traffic surge
      return jsonResponse({
        post_text: buildInstantFallbackPost(campaign, network),
        network,
        style,
        model: 'template-fallback',
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return jsonResponse({ error: message || 'Failed to generate post' }, 500);
  }
});
