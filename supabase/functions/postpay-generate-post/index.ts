// Supabase Edge Function: postpay-generate-post
// Anti-slop, high-throughput, platform-native social post generator.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const PLATFORM_PROFILES: Record<string, { label: string; rule: string }> = {
  x: {
    label: 'X (Twitter)',
    rule: '1-2 short casual lines (80-220 chars total including URL). Zero hashtags unless explicitly asked by the advertiser. Zero emojis (or at most 1). Sound like a normal tweet.',
  },
  instagram: {
    label: 'Instagram',
    rule: '2-3 short natural lines like a real person captioning a reel or story. Zero or 1 subtle emoji. Only use hashtags if the advertiser asked for a specific one. Include the URL cleanly.',
  },
  reddit: {
    label: 'Reddit',
    rule: '2-3 plain, understated sentences written like a real Redditor. Strictly ZERO emojis, ZERO hashtags, zero hype or exclamation marks. Include the URL naturally.',
  },
  youtube: {
    label: 'YouTube',
    rule: 'One natural non-clickbait line + 1-2 plain description lines with the URL on its own line. No ALL CAPS, max 0-1 emoji.',
  },
  linkedin: {
    label: 'LinkedIn',
    rule: '2-3 crisp, plain sentences sharing a useful link with peers. Never start with "Excited to share", "I am thrilled", or "Agree?". No emojis, no bro-speak. Include the URL.',
  },
  threads: {
    label: 'Threads',
    rule: '1-2 loose conversational sentences (<220 chars), texting-a-friend tone. Zero hashtags unless requested. Max 0-1 emoji. Drop the URL casually.',
  },
  facebook: {
    label: 'Facebook',
    rule: '2-3 normal everyday sentences you would actually share with friends or a local group. Zero marketer language, no hashtags. Include the URL.',
  },
  telegram: {
    label: 'Telegram',
    rule: '1-2 direct factual lines stating what the link does, followed by the exact URL on the final line. Zero fluff, zero hashtags.',
  },
};

// Diverse structural openings so generated posts never fall into repetitive LLM openers
const OPENERS = [
  'Start directly with the specific activity, problem, or use-case (do NOT start with "I" or "Just" or "Finally").',
  'Start with a short casual lowercase observation or fragment.',
  'Start by naming the site/brand directly in plain English.',
  'Start with a dry, understated one-liner about how it saved time or surprised you.',
  'Start like you are replying to a friend who asked for a recommendation.',
  'Start with a concrete detail from the offer, keep the whole post brief and matter-of-fact.',
];

const FLAVORS: Record<string, string> = {
  casual: 'relaxed, slightly informal, like typing on a phone in 10 seconds',
  minimal: 'short and plain (1-2 lines), zero extra adjectives',
  understated: 'low-key, matter-of-fact, zero hype',
  dry: 'light dry humor, deadpan and natural, never corny',
  helpful: 'straightforward share for anyone who actually needs this',
  conversational: 'plain everyday phrasing, natural sentence rhythm',
};
const FLAVOR_KEYS = Object.keys(FLAVORS);

const SLOP_PATTERNS: RegExp[] = [
  /\bfinally found\b/i,
  /\bgame[- ]?changer\b/i,
  /\belevate\b/i,
  /\bunlock\b/i,
  /\bdelve\b/i,
  /\bdive into\b/i,
  /\blevel up\b/i,
  /\bseamless\b/i,
  /\bhidden gem\b/i,
  /\bever wonder/i,
  /\blook no further\b/i,
  /\bsay goodbye to\b/i,
  /\blow[- ]?key obsessed\b/i,
  /\bsuper impressed\b/i,
  /\bawesome tool\b/i,
  /\bcheck it out\b/i,
  /\bmind blown\b/i,
  /\bpretty neat\b/i,
  /\bneat little\b/i,
  /\bcool little\b/i,
  /\btrust me\b/i,
  /\byou won['’]t regret\b/i,
  /\bexcited to share\b/i,
  /#(explore|trending|viral|fyp|musttry|innovation)\b/i,
];

function hasSlop(text: string): boolean {
  return SLOP_PATTERNS.some((re) => re.test(text));
}

const SYSTEM_PROMPT = `Write a single real-sounding social post for an ordinary person sharing a link.
Strict anti-slop rules:
- NEVER start with "Finally found", "I finally", "Just found out", "Ever wonder", "Excited to share", or "Looking for".
- NEVER use marketing or AI phrases: "game-changer", "elevate", "unlock", "delve", "dive into", "level up", "seamless", "hidden gem", "look no further", "say goodbye to", "low-key obsessed", "super impressed", "awesome tool", "check it out", "pretty neat", "neat little", "cool little", "mind blown", "trust me".
- NEVER use em-dashes (—) or en-dashes (–).
- Keep punctuation calm: avoid exclamation marks on every line.
- NEVER add generic hashtags (#explore #trending #fyp #viral #tech).
- Never invent discounts, prices, or features not provided.
- Return ONLY the post text with no quotes, no markdown, and no labels.`;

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
  if (cached && cached.expiresAt > now) return cached.data;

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

    if (!res.ok) throw new Error(`${target.model} HTTP ${res.status}`);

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

async function generateAntiSlop(apiKey: string, userPrompt: string, network: string, targetUrl: string) {
  const startIdx = Math.random() < 0.5 ? 0 : 1;
  const order: ModelTarget[] = [
    FAST_PRIMARY_POOL[startIdx],
    FAST_PRIMARY_POOL[1 - startIdx],
    FALLBACK_MODEL,
  ];

  let bestClean: { text: string; model: string } | null = null;
  let lastErr = '';

  for (let i = 0; i < order.length; i++) {
    const target = order[i];
    const promptToSend =
      bestClean && i === 1
        ? `${userPrompt}\n\nRewrite completely differently with plainer everyday words (no cliches or hype).`
        : userPrompt;

    try {
      const res = await callSingleModel(apiKey, target, promptToSend, 4500);
      const cleaned = cleanHumanOutput(res.text, network, targetUrl);
      if (!hasSlop(cleaned)) {
        return { text: cleaned, model: res.model };
      }
      // Keep as backup and try alternate model once to get a slop-free result
      bestClean = { text: cleaned, model: res.model };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }

  if (bestClean) return bestClean;
  throw new Error(lastErr || 'All models busy');
}

function buildFallbackPost(
  camp: { advertiser_name: string; title: string; target_url: string },
  network: string
): string {
  const templates =
    network === 'reddit'
      ? [
          `Sharing ${camp.advertiser_name} (${camp.title}) in case anyone else needs it. ${camp.target_url}`,
          `Tried ${camp.advertiser_name} earlier for ${camp.title.toLowerCase()}, worked as expected. ${camp.target_url}`,
        ]
      : [
          `${camp.advertiser_name} does ${camp.title.toLowerCase()} without any setup. ${camp.target_url}`,
          `passing this along if anyone needs ${camp.title.toLowerCase()}: ${camp.target_url}`,
          `tried ${camp.advertiser_name} earlier today, worth bookmarking. ${camp.target_url}`,
        ];
  return templates[Math.floor(Math.random() * templates.length)];
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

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
      return jsonResponse({ error: 'Slow down a little, try again in a few seconds.' }, 429);
    }

    const campaign = await getCampaignCached(supabaseUrl, serviceKey, campaignId);
    if (!campaign) return jsonResponse({ error: 'Campaign not found.' }, 404);
    if (campaign.status !== 'active') {
      return jsonResponse({ error: 'Campaign is not currently active.' }, 400);
    }

    if (!apiKey) {
      return jsonResponse({
        post_text: buildFallbackPost(campaign, network),
        network,
        style,
        model: 'template-fallback',
      });
    }

    const platform = PLATFORM_PROFILES[network] || PLATFORM_PROFILES.instagram;
    const opener = OPENERS[Math.floor(Math.random() * OPENERS.length)];

    const userPrompt = [
      `Platform: ${platform.label} (${platform.rule})`,
      `Voice: ${FLAVORS[style]}`,
      `Structure (variation ${variation}): ${opener}`,
      `Brand: ${campaign.advertiser_name}`,
      `Offer: ${campaign.title}`,
      `URL (include verbatim): ${campaign.target_url}`,
      campaign.brief ? `Notes: ${campaign.brief}` : '',
      campaign.generation_prompt ? `Advertiser guidance: ${campaign.generation_prompt}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const { text, model } = await generateAntiSlop(apiKey, userPrompt, network, campaign.target_url);
      return jsonResponse({ post_text: text, network, style, model });
    } catch {
      return jsonResponse({
        post_text: buildFallbackPost(campaign, network),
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
