// GET /api/img?u=<encoded url>&w=360&h=500 -> server-side image fetch (allowlisted hosts only)
const ALLOW = [
  'c0.jdbstatic.com', 'c1.jdbstatic.com', 'c2.jdbstatic.com',
  'c3.jdbstatic.com', 'c4.jdbstatic.com', 'c5.jdbstatic.com',
  'cf.javfree.me', 'javfree.me', 'pics.dmm.co.jp',
  'www.javbus.com',
  'pbs.twimg.com', 'video.twimg.com', 'abs.twimg.com',
  'img.javstore.net', 'img2.javstore.net',
];

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

function hostAllowed(host) {
  return ALLOW.includes(host) || host.endsWith('.pixhost.to');
}

function refererFor(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === 'www.javbus.com') return 'https://www.javbus.com/';
  } catch (_) {}
  return 'https://javdb.com/';
}

async function grab(url) {
  return fetch(url, {
    headers: {
      'User-Agent': UA,
      Referer: refererFor(url),
      Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
    },
    cf: { cacheEverything: true, cacheTtl: 604800 },
  });
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const target = url.searchParams.get('u') || '';
  if (!target) return new Response('missing u', { status: 400 });

  let host;
  try {
    host = new URL(target).hostname.toLowerCase();
  } catch (_) {
    return new Response('bad url', { status: 400 });
  }
  if (!hostAllowed(host)) return new Response('host not allowed', { status: 403 });

  const w = url.searchParams.get('w');
  const h = url.searchParams.get('h');
  const tries = [];

  // JavBus covers need a JavBus Referer and are blocked by wsrv.nl's policy,
  // so fetch them directly from this origin's cache instead of via the CDN.
  // wsrv.nl rejects pixhost/javstore URLs, so only use it where it works.
  if (w && host !== 'www.javbus.com' && !host.endsWith('.pixhost.to') &&
      host !== 'img.javstore.net' && host !== 'img2.javstore.net') {
    const q = new URLSearchParams({ w, output: 'webp', q: '80', url: target });
    if (h) {
      q.set('h', h);
      q.set('fit', 'cover');
    }
    tries.push('https://wsrv.nl/?' + q.toString());
  }
  tries.push(target);

  for (const u of tries) {
    try {
      const r = await grab(u);
      if (!r.ok) continue;
      const body = await r.arrayBuffer();
      const type = r.headers.get('content-type') || 'image/jpeg';
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': type,
          'Cache-Control': 'public, max-age=604800, immutable',
          'Access-Control-Allow-Origin': '*',
        },
      });
    } catch (_) {
      // try the next source
    }
  }
  return new Response('upstream failed', { status: 502 });
}
