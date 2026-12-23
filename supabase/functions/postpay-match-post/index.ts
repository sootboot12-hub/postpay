// Supabase Edge Function: postpay-match-post
// Detects the social network from a pasted post URL and inspects public post content
// to automatically match the active PostPay campaign without requiring a job dropdown.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const NETWORK_HOSTS: Record<string, string[]> = {
  instagram: ['instagram.com', 'instagr.am'],
  x: ['x.com', 'twitter.com'],
  youtube: ['youtube.com', 'youtu.be'],
  linkedin: ['linkedin.com', 'lnkd.in'],
  facebook: ['facebook.com', 'fb.watch', 'fb.com'],
  reddit: ['reddit.com', 'redd.it'],
  threads: ['threads.net', 'threads.com'],
  telegram: ['t.me', 'telegram.me', 'telegram.dog'],
};

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function detectNetworkFromUrl(urlStr: string): { network: string | null; parsed: URL | null } {
  try {
    const parsed = new URL(urlStr.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { network: null, parsed: null };
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    for (const [netId, hosts] of Object.entries(NETWORK_HOSTS)) {
      if (hosts.some((h) => host === h || host.endsWith('.' + h))) {
        return { network: netId, parsed };
      }
    }
    return { network: null, parsed };
  } catch {
    return { network: null, parsed: null };
  }
}

function isAllowedHostForNetwork(network: string, urlStr: string): boolean {
  const { network: detected } = detectNetworkFromUrl(urlStr);
  return detected === network;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 3500): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function decodeHtmlEntities(str: string): string {
  return String(str || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)));
}

function stripTags(html: string): string {
  return decodeHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function extractMetaFromHtml(html: string): string {
  const parts: string[] = [];
  const metaRegex = /<meta\s+[^>]*?(?:property|name)=["'](og:title|og:description|twitter:title|twitter:description|description)["'][^>]*?content=["']([^"']*)["'][^>]*?>/gi;
  const metaRegexRev = /<meta\s+[^>]*?content=["']([^"']*)["'][^>]*?(?:property|name)=["'](og:title|og:description|twitter:title|twitter:description|description)["'][^>]*?>/gi;
  for (const m of html.matchAll(metaRegex)) {
    if (m[2]) parts.push(decodeHtmlEntities(m[2]));
  }
  for (const m of html.matchAll(metaRegexRev)) {
    if (m[1]) parts.push(decodeHtmlEntities(m[1]));
  }
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch?.[1]) parts.push(decodeHtmlEntities(titleMatch[1]));
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

async function resolveRedditPostId(parsed: URL): Promise<string> {
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (host === 'redd.it') {
    const m = parsed.pathname.match(/^\/([A-Za-z0-9]+)/);
    if (m) return m[1];
  }
  const direct = parsed.pathname.match(/\/comments\/([A-Za-z0-9]+)/i);
  if (direct) return direct[1];

  // Handle Reddit mobile share links: /r/<sub>/s/<shareId>
  if (/\/s\/[A-Za-z0-9]+/i.test(parsed.pathname)) {
    try {
      let current = parsed.href;
      for (let i = 0; i < 3; i++) {
        const res = await fetchWithTimeout(
          current,
          {
            method: 'GET',
            redirect: 'manual',
            headers: { 'User-Agent': 'PostPayLinkMatcher/1.0 (+https://tunl.ac)' },
          },
          2500
        );
        const loc = res.headers.get('location');
        if (!loc) break;
        const nextUrl = new URL(loc, current);
        if (!isAllowedHostForNetwork('reddit', nextUrl.href)) break;
        const m = nextUrl.pathname.match(/\/comments\/([A-Za-z0-9]+)/i);
        if (m) return m[1];
        current = nextUrl.href;
      }
    } catch {}
  }
  return '';
}

async function extractRedditText(parsed: URL): Promise<{ readable: boolean; text: string }> {
  const postId = await resolveRedditPostId(parsed);
  const headers = {
    'User-Agent': 'Mozilla/5.0 (compatible; PostPayMatcher/1.0; +https://tunl.ac)',
    Accept: 'application/json, text/plain, */*',
  };

  if (postId) {
    for (const base of [
      `https://www.reddit.com/comments/${encodeURIComponent(postId)}.json?raw_json=1&limit=5`,
      `https://old.reddit.com/comments/${encodeURIComponent(postId)}.json?raw_json=1&limit=5`,
    ]) {
      try {
        const res = await fetchWithTimeout(base, { headers }, 3500);
        if (!res.ok) continue;
        const data = await res.json();
        const post = Array.isArray(data) ? data?.[0]?.data?.children?.[0]?.data : null;
        if (!post) continue;
        const pieces = [
          post.title || '',
          post.selftext || '',
          post.url_overridden_by_dest || '',
          post.url || '',
        ];
        // Also check top-level comments in case poster dropped the link in a comment
        const comments = Array.isArray(data) ? data?.[1]?.data?.children : [];
        if (Array.isArray(comments)) {
          for (const c of comments.slice(0, 5)) {
            if (c?.data?.body) pieces.push(String(c.data.body));
          }
        }
        const text = pieces.join(' ').replace(/\s+/g, ' ').trim();
        if (text.length >= 5) return { readable: true, text };
      } catch {}
    }
  }

  // Fallback: public HTML meta tags
  try {
    const cleanUrl = postId
      ? `https://www.reddit.com/comments/${encodeURIComponent(postId)}/`
      : parsed.href;
    const res = await fetchWithTimeout(
      cleanUrl,
      { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PostPayMatcher/1.0; +https://tunl.ac)' } },
      3000
    );
    if (res.ok) {
      const html = (await res.text()).slice(0, 80000);
      const meta = extractMetaFromHtml(html);
      if (meta.length >= 12 && !/blocked|verify you are human|whoa there/i.test(meta)) {
        return { readable: true, text: meta };
      }
    }
  } catch {}

  return { readable: false, text: '' };
}

async function extractXText(parsed: URL): Promise<{ readable: boolean; text: string }> {
  // Official public oEmbed endpoint — reliable from cloud IPs
  try {
    const res = await fetchWithTimeout(
      `https://publish.twitter.com/oembed?url=${encodeURIComponent(parsed.href)}&omit_script=true`,
      { headers: { Accept: 'application/json' } },
      3500
    );
    if (res.ok) {
      const data = await res.json();
      const text = stripTags(data?.html || '');
      if (text.length >= 5) return { readable: true, text };
    }
  } catch {}
  return { readable: false, text: '' };
}

async function extractTelegramText(parsed: URL): Promise<{ readable: boolean; text: string }> {
  try {
    const embedUrl = new URL(parsed.href);
    embedUrl.searchParams.set('embed', '1');
    const res = await fetchWithTimeout(
      embedUrl.href,
      { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PostPayMatcher/1.0; +https://tunl.ac)' } },
      3000
    );
    if (res.ok) {
      const html = (await res.text()).slice(0, 60000);
      const msgMatch = html.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
      const text = stripTags(msgMatch?.[1] || '') || extractMetaFromHtml(html);
      if (text.length >= 5) return { readable: true, text };
    }
  } catch {}
  return { readable: false, text: '' };
}

async function extractYouTubeText(parsed: URL): Promise<{ readable: boolean; text: string }> {
  const parts: string[] = [];
  try {
    const res = await fetchWithTimeout(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.href)}&format=json`,
      { headers: { Accept: 'application/json' } },
      2500
    );
    if (res.ok) {
      const data = await res.json();
      if (data?.title) parts.push(String(data.title));
    }
  } catch {}
  try {
    const res = await fetchWithTimeout(
      parsed.href,
      { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PostPayMatcher/1.0; +https://tunl.ac)' } },
      3000
    );
    if (res.ok) {
      const html = (await res.text()).slice(0, 120000);
      const meta = extractMetaFromHtml(html);
      if (meta) parts.push(meta);
      const sd = html.match(/"shortDescription":"((?:\\.|[^"\\]){0,2000})"/);
      if (sd?.[1]) {
        try {
          parts.push(JSON.parse(`"${sd[1]}"`));
        } catch {}
      }
    }
  } catch {}
  const text = parts.join(' ').replace(/\s+/g, ' ').trim();
  return { readable: text.length >= 5, text };
}

async function extractGenericMeta(parsed: URL): Promise<{ readable: boolean; text: string }> {
  try {
    const res = await fetchWithTimeout(
      parsed.href,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; PostPayMatcher/1.0; +https://tunl.ac)',
          Accept: 'text/html',
        },
      },
      2500
    );
    if (res.ok) {
      const html = (await res.text()).slice(0, 60000);
      const meta = extractMetaFromHtml(html);
      if (
        meta.length >= 12 &&
        !/^(instagram|facebook|linkedin|threads|log in|sign in)$/i.test(meta.trim())
      ) {
        return { readable: true, text: meta };
      }
    }
  } catch {}
  return { readable: false, text: '' };
}

async function extractPublicPostText(
  network: string,
  parsed: URL
): Promise<{ readable: boolean; text: string }> {
  switch (network) {
    case 'reddit':
      return extractRedditText(parsed);
    case 'x':
      return extractXText(parsed);
    case 'telegram':
      return extractTelegramText(parsed);
    case 'youtube':
      return extractYouTubeText(parsed);
    default:
      return extractGenericMeta(parsed);
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function scoreCampaignAgainstText(
  camp: { advertiser_name: string; title: string; target_url: string },
  rawText: string
): { score: number; reason: 'domain' | 'brand' | null } {
  const hay = rawText.toLowerCase();
  if (!hay) return { score: 0, reason: null };

  let score = 0;
  let reason: 'domain' | 'brand' | null = null;

  try {
    const target = new URL(camp.target_url);
    const host = target.hostname.toLowerCase().replace(/^www\./, '');
    if (host.length >= 4) {
      const hostRe = new RegExp(`(^|[^a-z0-9])${escapeRegExp(host)}([^a-z0-9]|$)`, 'i');
      if (hostRe.test(hay)) {
        score += 100;
        reason = 'domain';
      }
    }
    const cleanPath = target.pathname.replace(/\/+$/, '').toLowerCase();
    if (cleanPath && cleanPath.length >= 3 && hay.includes(`${host}${cleanPath}`)) {
      score += 20;
    }
  } catch {}

  const brand = String(camp.advertiser_name || '').trim().toLowerCase();
  if (brand.length >= 4) {
    const brandRe = new RegExp(`(^|[^a-z0-9])${escapeRegExp(brand)}([^a-z0-9]|$)`, 'i');
    if (brandRe.test(hay)) {
      score += 40;
      if (!reason) reason = 'brand';
    }
  }

  return { score, reason };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

    const authHeader = req.headers.get('authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return jsonResponse({ error: 'Please log in first.' }, 401);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      db: { schema: 'tunl' },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userRes, error: userErr } = await admin.auth.getUser(token);
    const authedUser = userRes?.user || null;
    const isTunlEmail = Boolean(authedUser?.email && authedUser.email.toLowerCase().endsWith('@u.tunl.ac'));
    if (userErr || !authedUser || !authedUser.id || authedUser.is_anonymous || !isTunlEmail) {
      return jsonResponse({ error: 'Please log in with your tunl.ac account first.' }, 401);
    }
    const { data: tunlAccount } = await admin
      .from('accounts')
      .select('status')
      .eq('user_id', authedUser.id)
      .maybeSingle();
    if (!tunlAccount || tunlAccount.status !== 'active') {
      return jsonResponse({ error: 'Please log in with your tunl.ac account first.' }, 401);
    }

    const body = await req.json();
    const postUrl = String(body?.post_url || '').trim();
    const { network, parsed } = detectNetworkFromUrl(postUrl);

    if (!parsed || !network) {
      return jsonResponse({
        ok: true,
        status: 'unsupported_host',
        network: null,
        readable: false,
        matched: null,
        candidates: [],
      });
    }

    const { data: rows, error: campErr } = await admin
      .from('campaigns')
      .select('id, advertiser_id, advertiser_name, title, target_url, networks, remaining_budget, status')
      .eq('status', 'active')
      .gt('remaining_budget', 0)
      .order('created_at', { ascending: false });

    if (campErr) {
      return jsonResponse({ error: 'Could not load active jobs.' }, 500);
    }

    const matchingNetCampaigns = (rows || [])
      .map((c) => {
        const rate = Number((c.networks as Record<string, unknown>)?.[network] || 0);
        const rem = Number(c.remaining_budget || 0);
        if (!Number.isFinite(rate) || rate <= 0 || rem < rate) return null;
        return {
          campaign_id: c.id as string,
          network,
          advertiser_name: String(c.advertiser_name || ''),
          title: String(c.title || ''),
          target_url: String(c.target_url || ''),
          rate,
          is_own_ad: Boolean(c.advertiser_id && c.advertiser_id === authedUser.id),
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (matchingNetCampaigns.length === 0) {
      return jsonResponse({
        ok: true,
        status: 'no_open_jobs_for_network',
        network,
        readable: false,
        matched: null,
        candidates: [],
      });
    }

    // Read public post text to auto-identify the exact campaign
    const extracted = await extractPublicPostText(network, parsed);
    const publicCandidates = matchingNetCampaigns.map(({ target_url: _u, ...rest }) => rest);

    if (extracted.readable && extracted.text) {
      const scored = matchingNetCampaigns
        .map((c) => ({
          camp: c,
          ...scoreCampaignAgainstText(c, extracted.text),
        }))
        .filter((s) => s.score > 0)
        .sort((a, b) => b.score - a.score);

      if (scored.length > 0 && (scored.length === 1 || scored[0].score > scored[1].score)) {
        const winner = scored[0];
        const { target_url: _u, ...winnerPublic } = winner.camp;
        return jsonResponse({
          ok: true,
          status: winnerPublic.is_own_ad ? 'own_ad' : 'matched',
          network,
          readable: true,
          reason: winner.reason,
          matched: winnerPublic,
          candidates: publicCandidates,
        });
      }

      if (scored.length > 1) {
        const tied = scored
          .filter((s) => s.score === scored[0].score)
          .map(({ camp: { target_url: _u, ...rest } }) => rest);
        return jsonResponse({
          ok: true,
          status: 'ambiguous',
          network,
          readable: true,
          matched: null,
          candidates: tied,
        });
      }

      // Post was readable, but no active campaign's domain or brand appeared inside it
      return jsonResponse({
        ok: true,
        status: 'no_match_in_post',
        network,
        readable: true,
        matched: null,
        candidates: publicCandidates,
      });
    }

    // Platform blocked scraping or post text wasn't publicly readable
    const nonOwn = publicCandidates.filter((c) => !c.is_own_ad);
    if (nonOwn.length === 1 && publicCandidates.length === 1) {
      return jsonResponse({
        ok: true,
        status: 'single_candidate',
        network,
        readable: false,
        matched: nonOwn[0],
        candidates: publicCandidates,
      });
    }

    return jsonResponse({
      ok: true,
      status: 'ambiguous',
      network,
      readable: false,
      matched: null,
      candidates: publicCandidates,
    });
  } catch (err) {
    console.error('postpay-match-post error:', err);
    return jsonResponse({ error: 'Could not inspect post link.' }, 500);
  }
});
