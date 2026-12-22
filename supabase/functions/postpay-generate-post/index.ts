// Supabase Edge Function: postpay-generate-post
// Generates a unique, network-tailored social post for each poster using
// the advertiser's campaign details & generation_prompt via Gemini API.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const NETWORK_GUIDELINES: Record<string, string> = {
  instagram:
    'Instagram caption: scroll-stopping first line, warm relatable body (2-4 short lines), clear call-to-action with the link, and 3-5 relevant hashtags at the end.',
  x: 'X (Twitter) post: punchy, conversational, MUST stay under 270 characters total including the exact URL and 1-2 short hashtags.',
  youtube:
    'YouTube Shorts / Video caption: catchy 1-line title followed by a concise 2-3 line description containing the exact URL and 3 hashtags.',
  linkedin:
    'LinkedIn post: authentic, helpful 3-5 line recommendation with crisp line breaks, professional yet human tone, including the exact URL.',
  facebook:
    'Facebook post: friendly conversational recommendation (2-4 sentences) encouraging friends to check out the exact URL.',
  reddit:
    'Reddit post/comment: grounded, honest, non-spammy tone with zero hypey emojis, clearly sharing why the link is useful along with the exact URL.',
  threads:
    'Threads post: short, witty, conversational 2-3 line take (under 350 characters) with the exact URL.',
  telegram:
    'Telegram channel/group broadcast: crisp headline, 2 bullet points or 2 short lines highlighting value, and the exact URL clearly placed at the bottom.',
};

const ANGLES = [
  'personal discovery ("just found this and actually liked it")',
  'quick practical tip for followers',
  'relatable everyday problem & quick solution',
  'curious question hook that invites replies',
  'short honest mini-review vibe',
  'value-first highlight without sounding like a generic ad',
];

const STYLE_NOTES: Record<string, string> = {
  casual: 'Flavor: casual, natural, everyday friend-to-friend recommendation.',
  short: 'Flavor: ultra-short and punchy (2-3 crisp lines max).',
  catchy: 'Flavor: energetic, scroll-stopping hook with genuine excitement.',
  story: 'Flavor: mini personal story ("tried this today and honestly...").',
  witty: 'Flavor: light, clever, slightly playful tone without trying too hard.',
  honest: 'Flavor: grounded, no-fluff honest mini-review vibe.',
  question: 'Flavor: starts with an engaging relatable question to spark replies.',
  pro: 'Flavor: clean, sharp, credible recommendation.',
};
const STYLE_KEYS = Object.keys(STYLE_NOTES);

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

async function callGemini(apiKey: string, prompt: string) {
  const models = ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest'];
  let lastErr = 'Gemini request failed';

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 1.0,
          topP: 0.95,
          maxOutputTokens: 320,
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
      requestedStyle === 'random' || !STYLE_NOTES[requestedStyle]
        ? STYLE_KEYS[Math.floor(Math.random() * STYLE_KEYS.length)]
        : requestedStyle;
    const posterKey = String(body?.poster_key || '').trim();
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

    const angle = ANGLES[Math.floor(Math.random() * ANGLES.length)];
    const netGuide = NETWORK_GUIDELINES[network] || NETWORK_GUIDELINES.instagram;
    const styleNote = STYLE_NOTES[style] || STYLE_NOTES.casual;

    const prompt = [
      'You are writing a single, fresh, ready-to-publish social media post for an independent user sharing an advertiser offer.',
      'Return ONLY the final post text — no preamble, no quotes around the whole response, no markdown labels like "Post:" or "Caption:".',
      '',
      `Platform format: ${netGuide}`,
      styleNote,
      `Creative angle for uniqueness (variation #${variation}): ${angle}.`,
      '',
      'Advertiser details:',
      `- Brand: ${campaign.advertiser_name}`,
      `- Offer Title: ${campaign.title}`,
      `- Exact Link (MUST include verbatim in the post): ${campaign.target_url}`,
      campaign.brief ? `- Advertiser Notes: ${campaign.brief}` : '',
      campaign.generation_prompt
        ? `- Advertiser Custom Generation Prompt (follow closely): ${campaign.generation_prompt}`
        : '',
      '',
      'Rules:',
      '- Make this post distinct and natural so different users do not sound identical.',
      '- Include the exact URL verbatim without modifying or shortening it.',
      '- Keep it clean, truthful to the provided offer details, and immediately ready to copy-paste.',
    ]
      .filter(Boolean)
      .join('\n');

    const { text, model } = await callGemini(apiKey, prompt);
    let postText = text.replace(/^["']|["']$/g, '').trim();

    if (!postText.includes(campaign.target_url)) {
      postText = `${postText}\n\n${campaign.target_url}`;
    }

    return jsonResponse({
      post_text: postText,
      network,
      style,
      angle,
      model,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return jsonResponse({ error: message || 'Failed to generate post' }, 500);
  }
});
