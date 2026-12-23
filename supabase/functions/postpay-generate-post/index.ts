// Supabase Edge Function: postpay-generate-post
// Human-sounding, anti-marketer, high-throughput social post generator.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const PLATFORM_PROFILES: Record<string, { label: string; rule: string }> = {
  x: {
    label: 'X (Twitter)',
    rule: '1 short casual line (50-170 chars total including URL). Lowercase or relaxed casing is fine. Zero hashtags unless required. Zero emojis (or max 1). Stop right after the thought + link.',
  },
  instagram: {
    label: 'Instagram',
    rule: '1-2 short offhand lines like a normal person captioning a story or reel. Max 1 subtle emoji or none. Only use a hashtag if explicitly required. Drop the URL cleanly.',
  },
  reddit: {
    label: 'Reddit',
    rule: '1-2 short, blunt, everyday sentences like a real Redditor commenting or posting. Strictly ZERO emojis, ZERO hashtags, ZERO exclamation marks, ZERO sales pitch or "worth a look" closer. Drop the URL naturally.',
  },
  youtube: {
    label: 'YouTube',
    rule: 'One plain non-clickbait line + the URL on the next line (max 1 extra short factual line). No ALL CAPS, no hype, no sponsor-read phrasing.',
  },
  linkedin: {
    label: 'LinkedIn',
    rule: 'Normal capitalization, 1-2 plain direct sentences like an actual builder or worker sharing a useful link with peers. No "Excited to share", no humblebrag, no emojis, no buzzwords, no closing CTA. Include the URL.',
  },
  threads: {
    label: 'Threads',
    rule: '1 loose conversational line (<170 chars), texting-a-friend energy. Lowercase fine. Zero hashtags unless required. Zero CTA. Drop the URL casually.',
  },
  facebook: {
    label: 'Facebook',
    rule: '1-2 normal sentences you would drop in a friends or neighborhood group. Zero brand-page language, zero hashtags unless required. Include the URL.',
  },
  telegram: {
    label: 'Telegram',
    rule: '1 blunt factual line saying what the link does in plain words, followed by the exact URL on the next line. Zero fluff, zero hashtags.',
  },
};

const ANGLES = [
  'React casually to messing around with it out of boredom or curiosity. 1 short sentence + URL, stop immediately.',
  'Ask a quick casual question tied to the topic, then mention checking the link. 1-2 short lines, no recommendation closer.',
  'Write a low-effort 1-liner like texting a group chat (lowercase is fine), ending with the URL.',
  'Frame it like an offhand realization ("turns out...", "til...", "random but...", "didn\'t expect...") — 1-2 short spoken sentences + URL.',
  'Write an ultra-short link drop (under 140 chars total) saying what it does in plain everyday words + URL.',
  'Sound mildly surprised or amused by the topic, keep it blunt and stop right after the link with zero wrap-up sentence.',
  'Start with the plain concrete thing/problem directly (do NOT start with the brand name as a definition) — 1-2 short casual lines + URL.',
  'Write like a casual reply in a thread recommending a link without selling it — short, imperfect, human, zero pitch.',
];

const FLAVORS: Record<string, string> = {
  offhand: 'typed in 5 seconds on a phone, zero polish, blunt',
  curious: 'mildly curious or amused, casual spoken English',
  minimal: 'bare-minimum 1 short line + link, zero extra adjectives',
  deadpan: 'dry, understated, slightly skeptical, zero hype',
  texting: 'sounds like texting a friend in a group chat',
  forum: 'normal forum user dropping a link without pitching it',
};
const FLAVOR_KEYS = Object.keys(FLAVORS);

const SLOP_PATTERNS: RegExp[] = [
  // Classic AI / agency buzzwords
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

  // Stealth-marketer / product-explainer pitch openers
  /\bis a (?:simple|great|free|handy|cool|useful|new|awesome|neat|quick|nice|solid|smart|helpful|lightweight)\s+(?:site|tool|app|platform|service|website|mapping|way)\b/i,
  /^this\s+(?:site|tool|app|website|platform)\s+(?:maps|shows|helps|lets|makes|gives|finds)\b/i,
  /\bhas a (?:tool|feature|site|app)\s+that\b/i,
  /\bshows you (?:exactly )?(?:where|how|what)\b/i,

  // Soft-sell marketer CTA closers
  /\bworth a look\b/i,
  /\bworth checking\b/i,
  /\bworth bookmarking\b/i,
  /\btry it out\b/i,
  /\bgive it a (?:try|shot|go|look)\b/i,
  /\byou can (?:try|see|check|find|explore|visit)\b/i,
  /\bif you(?:'re|’re| are) (?:interested|looking|planning|curious)\b/i,
  /\bthought (?:i'd|i’d|it might be) (?:share|useful|helpful)\b/i,
  /\bin case anyone\b/i,
  /\bfor anyone (?:else )?(?:curious|looking|interested|who needs)\b/i,
  /\bhighly recommend\b/i,
  /\bsee the details\b/i,
  /\bhead over to\b/i,
  /\bdon['’]?t miss\b/i,
  /\bmust[- ]?try\b/i,
  /\bsharing .* in case\b/i,

  // Robotic filler & fake-review tropes
  /\bpretty (?:good|handy|useful|solid|quickly)\b/i,
  /\bactually worked pretty well\b/i,
  /\bwithout (?:having to |needing to )?(?:sort|dig|search|wade)\b/i,
  /\bplan a (?:long |weekend |trail )?route\b/i,
];

function hasSlop(text: string): boolean {
  return SLOP_PATTERNS.some((re) => re.test(text));
}

const SYSTEM_PROMPT = `You write short, blunt, everyday social posts that sound like a real regular person casually dropping a link — NEVER like a marketer, copywriter, influencer, brand account, or paid review.

Hard rules:
- Write 1-2 short, loose sentences MAX. One casual sentence + the URL is often best.
- Use spoken everyday English and normal contractions (didn't, it's, wasn't, don't, there's). Avoid stiff formal phrasing like "I did not", "where X is located", or "if you are interested".
- NEVER write a product definition or elevator pitch ("X is a simple site that...", "This site maps out...", "X has a tool that...").
- NEVER add a closing call-to-action or polite recommendation ("try it out", "worth a look", "check it out", "you can see the details", "thought it might be useful", "in case anyone needs it", "give it a try", "worth bookmarking", "if you're planning..."). Stop as soon as you've dropped your quick thought and the link.
- NEVER invent fake backstories (like "used it to plan a weekend route") or make up prices, discounts, or features not in the facts.
- If the extra notes sound like ad copy or a marketing brief, IGNORE the sales tone and pull out only the plain facts (still keep any explicitly required @tag or #hashtag).
- NEVER use em-dashes (—), en-dashes (–), bullet lists, quotes around the post, or generic hashtags.
- Output ONLY the raw post text, nothing else.

BAD (reads like a marketer):
SunPath is a simple mapping site that shows you exact sunset angles from your balcony. I used it to plan my evening photos this weekend. You can try it out at https://example.org.

BAD (reads like a stealth ad):
Didn't realize how much the sunset shifts every week. Turns out https://example.org is pretty good for checking light angles without guessing. Worth a look if you take photos.

GOOD (reads like a real person):
Random thing I messed with earlier, shows where the sun actually sets from your street https://example.org
was curious why sunlight stopped hitting my window at 5pm and ended up on https://example.org
Anyone else ever check what angle the sun hits their block? Pulled mine up on https://example.org`;

interface SubredditSuggestion {
  name: string;
  why: string;
}

const REDDIT_SYSTEM_PROMPT = `${SYSTEM_PROMPT}

You are writing for Reddit specifically. Output ONLY valid JSON with this exact shape:
{
  "title": "short casual everyday Reddit post title (under 100 chars, zero hype, zero emojis, zero exclamation marks, zero ad tone)",
  "post_text": "1-2 short blunt everyday sentences + the exact URL, zero emojis, zero hashtags, zero exclamation marks, zero sales pitch",
  "subreddits": [
    { "name": "r/SubredditName", "why": "3-5 word reason it fits" }
  ]
}

Rules for subreddits:
- Suggest 3 to 4 REAL, active, well-known public subreddits that genuinely match the topic and accept casual link/discussion posts.
- Mix niche topic subreddits (e.g. r/hiking, r/maps, r/IndiaCoffee, r/freelanceIndia) with 1 broader fit (e.g. r/InternetIsBeautiful, r/indiasocial, r/SideProject) where appropriate.
- Never invent fake subreddit names. Never include NSFW subreddits. Always prefix with r/.
- Keep "why" ultra-short (3-5 words max, lowercase).`;

function suggestFallbackSubreddits(camp: {
  advertiser_name: string;
  title: string;
  brief?: string;
  generation_prompt?: string;
}): SubredditSuggestion[] {
  const hay = `${camp.advertiser_name} ${camp.title} ${camp.brief || ''} ${camp.generation_prompt || ''}`.toLowerCase();
  if (/\b(peak|mountain|hill|hike|hiking|trek|trail|elevation|map|topograph|summit|outdoor)\b/.test(hay)) {
    return [
      { name: 'r/hiking', why: 'local peaks & trails' },
      { name: 'r/maps', why: 'map & terrain nerds' },
      { name: 'r/InternetIsBeautiful', why: 'cool free web tools' },
      { name: 'r/indiasocial', why: 'casual everyday crowd' },
    ];
  }
  if (/\b(run|running|marathon|shoe|fitness|gym|workout)\b/.test(hay)) {
    return [
      { name: 'r/running', why: 'runners & gear talk' },
      { name: 'r/Fitness_India', why: 'indian fitness crowd' },
      { name: 'r/trailrunning', why: 'outdoor trail runners' },
      { name: 'r/indiasocial', why: 'casual general crowd' },
    ];
  }
  if (/\b(gst|invoice|freelance|tax|finance|invest|upi|startup|business)\b/.test(hay)) {
    return [
      { name: 'r/freelanceIndia', why: 'indian freelancers' },
      { name: 'r/StartUpIndia', why: 'builders & founders' },
      { name: 'r/IndiaInvestments', why: 'money & finance crowd' },
      { name: 'r/indiasocial', why: 'general indian crowd' },
    ];
  }
  if (/\b(coffee|brew|tea|drink|food|snack|recipe|cafe)\b/.test(hay)) {
    return [
      { name: 'r/IndiaCoffee', why: 'coffee enthusiasts' },
      { name: 'r/coffee', why: 'brewing discussions' },
      { name: 'r/indiasocial', why: 'casual everyday crowd' },
    ];
  }
  if (/\b(ai|code|dev|app|tool|browser|web|site|game|software|open[- ]source)\b/.test(hay)) {
    return [
      { name: 'r/InternetIsBeautiful', why: 'cool free web tools' },
      { name: 'r/SideProject', why: 'indie web projects' },
      { name: 'r/webdev', why: 'web builders' },
      { name: 'r/indiasocial', why: 'casual general crowd' },
    ];
  }
  return [
    { name: 'r/InternetIsBeautiful', why: 'interesting web links' },
    { name: 'r/indiasocial', why: 'casual everyday crowd' },
    { name: 'r/SideProject', why: 'new indie tools' },
    { name: 'r/india', why: 'broad indian community' },
  ];
}

function normalizeSubreddits(
  raw: unknown,
  fallback: SubredditSuggestion[]
): SubredditSuggestion[] {
  const out: SubredditSuggestion[] = [];
  const seen = new Set<string>();
  const items = Array.isArray(raw) ? raw : [];

  for (const item of items) {
    let rawName = '';
    let why = '';
    if (typeof item === 'string') {
      rawName = item;
    } else if (item && typeof item === 'object') {
      rawName = String((item as Record<string, unknown>).name || (item as Record<string, unknown>).subreddit || '');
      why = String((item as Record<string, unknown>).why || (item as Record<string, unknown>).reason || '');
    }
    const stripped = rawName.trim().replace(/^\/+/, '').replace(/^r\//i, '');
    if (!/^[A-Za-z0-9_]{2,21}$/.test(stripped)) continue;
    const key = stripped.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name: `r/${stripped}`,
      why: why.trim().replace(/\s+/g, ' ').slice(0, 44) || 'relevant community',
    });
    if (out.length >= 4) break;
  }

  for (const fb of fallback) {
    if (out.length >= 3) break;
    const key = fb.name.replace(/^r\//i, '').toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(fb);
    }
  }
  return out;
}

function cleanRedditTitle(raw: string, fallback: string): string {
  const cleaned = String(raw || '')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/!+/g, '')
    .replace(/(^|\s)#[a-zA-Z0-9_]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned.length >= 8 ? cleaned : fallback;
}

function buildFallbackRedditTitle(camp: { advertiser_name: string; title: string }): string {
  const topic = camp.title.trim().toLowerCase();
  const opts = [
    `randomly stumbled on a site to ${topic}`,
    `anyone else ever tried something to ${topic}?`,
    `messed around with ${camp.advertiser_name} earlier (${topic})`,
  ];
  return opts[Math.floor(Math.random() * opts.length)].slice(0, 120);
}

interface ModelTarget {
  model: string;
  genConfig: Record<string, unknown>;
}

const FAST_PRIMARY_POOL: ModelTarget[] = [
  {
    model: 'gemini-3.5-flash-lite',
    genConfig: { temperature: 1.05, topP: 0.95, maxOutputTokens: 140, thinkingConfig: { thinkingLevel: 'minimal' } },
  },
  {
    model: 'gemini-3.1-flash-lite',
    genConfig: { temperature: 1.05, topP: 0.95, maxOutputTokens: 140 },
  },
];

const FALLBACK_MODEL: ModelTarget = {
  model: 'gemini-flash-lite-latest',
  genConfig: { temperature: 1.05, topP: 0.95, maxOutputTokens: 140 },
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

  const supabase = createClient(supabaseUrl, serviceKey, {
    db: { schema: 'tunl' },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase
    .from('campaigns')
    .select('id, advertiser_name, title, target_url, brief, generation_prompt, status')
    .eq('id', campaignId)
    .single();

  if (error || !data) return null;
  campaignCache.set(campaignId, { data, expiresAt: now + CAMPAIGN_TTL_MS });
  if (campaignCache.size > 500) campaignCache.clear();
  return data;
}

async function callSingleModel(
  apiKey: string,
  target: ModelTarget,
  userPrompt: string,
  timeoutMs = 4500,
  opts: { systemPrompt?: string; jsonMode?: boolean; maxOutputTokens?: number } = {}
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${target.model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const genConfig: Record<string, unknown> = { ...target.genConfig };
    if (opts.maxOutputTokens) genConfig.maxOutputTokens = opts.maxOutputTokens;
    if (opts.jsonMode) genConfig.responseMimeType = 'application/json';

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: opts.systemPrompt || SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: genConfig,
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

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanHumanOutput(raw: string, network: string, targetUrl: string): string {
  let text = raw
    .replace(/^```[\w]*\n?|\n?```$/g, '')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/\s*[—–]\s*/g, ', ')
    .trim();

  // Remove trailing punctuation glued onto the URL (breaks links & looks stiff)
  const urlPunctRe = new RegExp(`(${escapeRegExp(targetUrl)})[.,;:!?]+(?=\\s|$)`, 'g');
  text = text.replace(urlPunctRe, '$1');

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
    const promptToSend = bestClean
      ? `${userPrompt}\n\nIMPORTANT: The last attempt sounded too polished/marketer-y. Rewrite as 1 short blunt everyday sentence a regular person would type on their phone, with NO product explanation pitch and NO closing recommendation.`
      : userPrompt;

    try {
      const res = await callSingleModel(apiKey, target, promptToSend, 4500);
      const cleaned = cleanHumanOutput(res.text, network, targetUrl);
      if (!hasSlop(cleaned)) {
        return { text: cleaned, model: res.model };
      }
      bestClean = { text: cleaned, model: res.model };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }

  if (bestClean) return bestClean;
  throw new Error(lastErr || 'All models busy');
}

async function generateRedditAntiSlop(
  apiKey: string,
  userPrompt: string,
  campaign: { advertiser_name: string; title: string; target_url: string; brief?: string; generation_prompt?: string }
) {
  const startIdx = Math.random() < 0.5 ? 0 : 1;
  const order: ModelTarget[] = [
    FAST_PRIMARY_POOL[startIdx],
    FAST_PRIMARY_POOL[1 - startIdx],
    FALLBACK_MODEL,
  ];
  const fallbackSubs = suggestFallbackSubreddits(campaign);
  const fallbackTitle = buildFallbackRedditTitle(campaign);

  let best: { title: string; text: string; subreddits: SubredditSuggestion[]; model: string } | null = null;
  let lastErr = '';

  for (let i = 0; i < order.length; i++) {
    const target = order[i];
    const promptToSend = best
      ? `${userPrompt}\n\nIMPORTANT: The last attempt sounded too polished/marketer-y. Rewrite title + post_text to sound like a real blunt Redditor typing on their phone, with zero sales pitch and zero closing CTA. Keep valid JSON.`
      : userPrompt;

    try {
      const res = await callSingleModel(apiKey, target, promptToSend, 5500, {
        systemPrompt: REDDIT_SYSTEM_PROMPT,
        jsonMode: true,
        maxOutputTokens: 320,
      });
      const rawJson = res.text.replace(/^```(?:json)?\n?|\n?```$/g, '').trim();
      const parsed = JSON.parse(rawJson);
      const cleanedBody = cleanHumanOutput(String(parsed?.post_text || ''), 'reddit', campaign.target_url);
      const cleanedTitle = cleanRedditTitle(String(parsed?.title || ''), fallbackTitle);
      const subs = normalizeSubreddits(parsed?.subreddits, fallbackSubs);

      if (!hasSlop(`${cleanedTitle} ${cleanedBody}`)) {
        return { title: cleanedTitle, text: cleanedBody, subreddits: subs, model: res.model };
      }
      best = { title: cleanedTitle, text: cleanedBody, subreddits: subs, model: res.model };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }

  if (best) return best;
  throw new Error(lastErr || 'All models busy');
}

function buildFallbackPost(
  camp: { advertiser_name: string; title: string; target_url: string },
  network: string
): string {
  const topic = camp.title.trim().toLowerCase();
  const templates =
    network === 'reddit'
      ? [
          `was messing around with ${camp.advertiser_name} earlier (${topic}) ${camp.target_url}`,
          `randomly came across ${camp.target_url} for ${topic}`,
        ]
      : [
          `random link i messed with today, ${topic} ${camp.target_url}`,
          `tried ${camp.advertiser_name} earlier (${topic}) ${camp.target_url}`,
          `stumbled on ${camp.target_url} for ${topic}`,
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

    // Enforce active tunl.ac account (blocks anonymous bots, bibo.run sessions, & non-tunl users)
    const authHeader = req.headers.get('authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return jsonResponse({ error: 'Please log in before drafting a post.' }, 401);
    }

    const authClient = createClient(supabaseUrl, serviceKey, {
      db: { schema: 'tunl' },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userRes, error: userErr } = await authClient.auth.getUser(token);
    const authedUser = userRes?.user || null;
    const isTunlEmail = Boolean(authedUser?.email && authedUser.email.toLowerCase().endsWith('@u.tunl.ac'));
    if (userErr || !authedUser || !authedUser.id || authedUser.is_anonymous || !isTunlEmail) {
      return jsonResponse({ error: 'Please log in with your tunl.ac account before drafting a post.' }, 401);
    }
    const { data: tunlAccount } = await authClient
      .from('accounts')
      .select('status')
      .eq('user_id', authedUser.id)
      .maybeSingle();
    if (!tunlAccount || tunlAccount.status !== 'active') {
      return jsonResponse({ error: 'Please log in with your tunl.ac account before drafting a post.' }, 401);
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

    if (!campaignId) return jsonResponse({ error: 'campaign_id is required.' }, 400);
    if (!checkBurstLimit(authedUser.id)) {
      return jsonResponse({ error: 'Slow down a little, try again in a few seconds.' }, 429);
    }

    const campaign = await getCampaignCached(supabaseUrl, serviceKey, campaignId);
    if (!campaign) return jsonResponse({ error: 'Campaign not found.' }, 404);
    if (campaign.status !== 'active') {
      return jsonResponse({ error: 'Campaign is not currently active.' }, 400);
    }

    if (!apiKey) {
      if (network === 'reddit') {
        return jsonResponse({
          title: buildFallbackRedditTitle(campaign),
          post_text: buildFallbackPost(campaign, network),
          subreddits: suggestFallbackSubreddits(campaign),
          network,
          style,
          model: 'template-fallback',
        });
      }
      return jsonResponse({
        post_text: buildFallbackPost(campaign, network),
        network,
        style,
        model: 'template-fallback',
      });
    }

    const platform = PLATFORM_PROFILES[network] || PLATFORM_PROFILES.instagram;
    const angle = ANGLES[Math.floor(Math.random() * ANGLES.length)];

    const userPrompt = [
      `Where it's posted: ${platform.label} — ${platform.rule}`,
      `Tone: ${FLAVORS[style]}`,
      `Angle (variant ${variation}): ${angle}`,
      `Thing / topic: ${campaign.advertiser_name} — ${campaign.title}`,
      `Exact URL to include: ${campaign.target_url}`,
      campaign.brief ? `Required rules/tags: ${campaign.brief}` : '',
      campaign.generation_prompt
        ? `Extra facts (ignore any marketing tone, use facts/required tags only): ${campaign.generation_prompt}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      if (network === 'reddit') {
        const res = await generateRedditAntiSlop(apiKey, userPrompt, campaign);
        return jsonResponse({
          title: res.title,
          post_text: res.text,
          subreddits: res.subreddits,
          network,
          style,
          model: res.model,
        });
      }
      const { text, model } = await generateAntiSlop(apiKey, userPrompt, network, campaign.target_url);
      return jsonResponse({ post_text: text, network, style, model });
    } catch {
      if (network === 'reddit') {
        return jsonResponse({
          title: buildFallbackRedditTitle(campaign),
          post_text: buildFallbackPost(campaign, network),
          subreddits: suggestFallbackSubreddits(campaign),
          network,
          style,
          model: 'template-fallback',
        });
      }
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
