// Supabase Edge Function: postpay-generate-post
// Generates authentic, human-sounding, platform-native social posts for each
// poster using the advertiser's campaign details & generation_prompt via Gemini.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const PLATFORM_PROFILES: Record<string, { label: string; vibe: string; constraints: string }> = {
  x: {
    label: 'X (Twitter)',
    vibe: 'Sounds like a real person firing off a quick genuine tweet to their timeline — relaxed, natural phrasing, lowercase or normal sentence case, zero marketer energy.',
    constraints:
      'Keep the whole post (including URL) between 90 and 240 characters. Use 0 hashtags unless the advertiser explicitly asks for a specific hashtag. Maximum 1 emoji (prefer 0). Put the URL naturally at the end or inline. Never sound like a press release.',
  },
  instagram: {
    label: 'Instagram',
    vibe: 'Sounds like an authentic everyday creator caption — short personal hook on line 1, 1-2 real conversational lines after, warm and unforced.',
    constraints:
      'Keep it 2-4 short lines. Max 1-2 subtle emojis total (never emoji chains). Use 0-2 specific hashtags only if natural or requested by the advertiser — never generic spam tags like #explore #trending #fyp. Include the exact URL cleanly.',
  },
  reddit: {
    label: 'Reddit',
    vibe: 'Sounds like an actual Redditor sharing something useful in a subreddit — grounded, slightly understated, matter-of-fact, zero hype or promotional fluff.',
    constraints:
      'STRICTLY ZERO emojis and ZERO hashtags. Avoid exclamation marks (at most 0-1). 2-4 plain sentences explaining honestly what it is or why it was handy, with the exact URL included naturally.',
  },
  youtube: {
    label: 'YouTube',
    vibe: 'Sounds like a real YouTuber writing a quick pinned comment or Short description — clear, approachable, direct.',
    constraints:
      'Write a short natural 1-line title/hook (no clickbait ALL CAPS), then 1-2 plain lines mentioning the link on its own line. Max 1 emoji. Only use hashtags if the advertiser requested one.',
  },
  linkedin: {
    label: 'LinkedIn',
    vibe: 'Sounds like a sharp, grounded colleague sharing a genuinely useful link — concise, practical, conversational without cringe "LinkedIn bro" tropes.',
    constraints:
      '2-4 crisp short lines. NEVER start with "Excited to share", "I am thrilled", or "Agree?". Max 0-1 emoji. 0-2 relevant tags only if genuinely fitting. Include the exact URL cleanly.',
  },
  threads: {
    label: 'Threads',
    vibe: 'Sounds like a casual off-the-cuff thought posted to Threads — loose, conversational, like texting a friend.',
    constraints:
      '1-3 short sentences (under 260 characters). Zero hashtags unless required by the advertiser. Max 1 emoji (or 0). Drop the exact URL casually.',
  },
  facebook: {
    label: 'Facebook',
    vibe: 'Sounds like a normal person sharing a link with friends or a local community group — warm, plain English, zero ad-speak.',
    constraints:
      '2-3 natural sentences. Max 1 emoji. No hashtag dumps. Include the exact URL clearly.',
  },
  telegram: {
    label: 'Telegram',
    vibe: 'Sounds like a real channel admin or group member dropping a useful link — direct, scannable, straight to the point.',
    constraints:
      '2-3 crisp lines stating clearly what it is and why it is worth checking, followed by the exact URL on the final line. Max 1 emoji. No hashtags.',
  },
};

const FLAVORS: Record<string, string> = {
  casual: 'Relaxed, texting-a-friend voice. Natural rhythm, slightly informal, completely unscripted.',
  minimal: 'Ultra-brief and understated (1-2 short lines). Let the link do the talking with zero fluff.',
  'real-find': 'Low-key "came across this today and thought others might like it" energy.',
  honest: 'Down-to-earth, slightly skeptical-at-first mini reaction ("wasn’t expecting much, actually pretty decent").',
  playful: 'Light, dry everyday humor or relatable aside — clever and human, never corny puns.',
  direct: 'Clear, helpful, no-nonsense summary of what the link does and why it is handy.',
  conversational: 'Casual observation that naturally leads into sharing the link.',
  curious: 'Simple open-ended remark inviting people to try it or compare notes — never a cheesy rhetorical ad hook.',
};

const FLAVOR_KEYS = Object.keys(FLAVORS);

const HUMAN_WRITING_SYSTEM_PROMPT = `You ghostwrite authentic, human-sounding social media posts for real everyday users sharing a link they like.

CRITICAL ANTI-AI RULES (never break these):
1. NEVER use AI clichés or marketing fluff: "game-changer", "game changer", "elevate", "unlock", "delve", "dive into", "level up", "transform", "revolutionize", "seamless", "look no further", "say goodbye to", "hidden gem", "mind blown", "low-key obsessed", "ever wonder", "trust me", "you won't regret it", "awesome tool", "total breeze", "super impressed", "must-try", "check it out!".
2. NEVER use em-dashes (—) or en-dashes (–). Real people use commas, periods, line breaks, or simple hyphens.
3. Avoid overusing exclamation marks. Most sentences should end with a normal period or no punctuation on casual platforms.
4. NEVER use generic filler hashtags (#explore, #trending, #viral, #fyp, #musttry, #tech, #innovation, #lifestyle). Only include a hashtag if the advertiser explicitly asked for it or if it truly belongs on Instagram.
5. Vary sentence length naturally. Write like an actual person typing on their phone in 15 seconds — imperfect rhythm, specific details from the prompt, zero copywriter polish.
6. NEVER invent fake specs, fake discounts, fake prices, or fake personal claims that contradict the advertiser's details.
7. Output ONLY the final post text — no intro, no quotes wrapping the post, no labels like "Post:" or "Caption:".`;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

async function callGemini(apiKey: string, userPrompt: string) {
  const models = ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest'];
  let lastErr = 'Gemini request failed';

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: HUMAN_WRITING_SYSTEM_PROMPT }],
        },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: 1.05,
          topP: 0.95,
          maxOutputTokens: 280,
        },
      }),
    });

    if (res.ok) {
      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const text = parts
        .filter((p: { text?: string; thought?: boolean }) => typeof p.text === 'string' && !p.thought)
        .map((p: { text: string }) => p.text)
        .join('')
        .trim();
      if (text) return { text, model };
    } else {
      const errText = await res.text();
      lastErr = `Model ${model} (${res.status}): ${errText.slice(0, 200)}`;
    }
  }

  throw new Error(lastErr);
}

function cleanHumanOutput(raw: string, network: string, targetUrl: string): string {
  let text = raw
    .replace(/^```[\w]*\n?|\n?```$/g, '')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/\s*[—–]\s*/g, ', ')
    .trim();

  if (network === 'reddit') {
    // Strip stray hashtags on Reddit
    text = text.replace(/(^|\s)#[a-zA-Z0-9_]+/g, '').replace(/[ \t]{2,}/g, ' ').trim();
  }

  if (!text.includes(targetUrl)) {
    text = `${text}\n\n${targetUrl}`;
  }

  return text;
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

    if (!apiKey) {
      return jsonResponse({ error: 'POSTPAY_GEMINI_API_KEY secret is not configured.' }, 500);
    }

    const body = await req.json();
    const campaignId = String(body?.campaign_id || '').trim();
    const network = String(body?.network || 'instagram').trim().toLowerCase();
    const requestedStyle = String(body?.style || 'random').trim().toLowerCase();
    const style =
      requestedStyle === 'random' || !FLAVORS[requestedStyle]
        ? FLAVOR_KEYS[Math.floor(Math.random() * FLAVOR_KEYS.length)]
        : requestedStyle;
    const variation = Number(body?.variation || Math.floor(Math.random() * 10000) + 1);

    if (!campaignId) {
      return jsonResponse({ error: 'campaign_id is required.' }, 400);
    }

    const supabase = createClient(supabaseUrl, serviceKey);
    const { data: campaign, error: campErr } = await supabase
      .from('postpay_campaigns')
      .select('id, advertiser_name, title, target_url, brief, generation_prompt, networks, status')
      .eq('id', campaignId)
      .single();

    if (campErr || !campaign) {
      return jsonResponse({ error: 'Campaign not found.' }, 404);
    }

    if (campaign.status !== 'active') {
      return jsonResponse({ error: 'Campaign is not currently active.' }, 400);
    }

    const platform = PLATFORM_PROFILES[network] || PLATFORM_PROFILES.instagram;
    const flavorDesc = FLAVORS[style] || FLAVORS.casual;

    const userPrompt = [
      `Target platform: ${platform.label}`,
      `Platform vibe: ${platform.vibe}`,
      `Platform rules: ${platform.constraints}`,
      `Random flavor for this post (seed ${variation}): ${flavorDesc}`,
      '',
      'What the user is sharing:',
      `- Brand / Product: ${campaign.advertiser_name}`,
      `- Title / Offer: ${campaign.title}`,
      `- Exact URL (must include verbatim): ${campaign.target_url}`,
      campaign.brief ? `- Advertiser notes: ${campaign.brief}` : '',
      campaign.generation_prompt
        ? `- Advertiser custom prompt (follow the substance while keeping it genuinely human): ${campaign.generation_prompt}`
        : '',
      '',
      'Write ONE fresh, natural post right now that actually blends into this platform.',
    ]
      .filter(Boolean)
      .join('\n');

    const { text, model } = await callGemini(apiKey, userPrompt);
    const postText = cleanHumanOutput(text, network, campaign.target_url);

    return jsonResponse({
      post_text: postText,
      network,
      style,
      model,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return jsonResponse({ error: message || 'Failed to generate post' }, 500);
  }
});
