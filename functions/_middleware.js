// Private-site gate for Cloudflare Pages.
// Required secrets: SITE_PASSWORD. Recommended: SITE_SESSION_SECRET.
// Optional binding: LTX_KV (used for login-failure throttling).

const COOKIE = 'ltx_session';
const MAX_AGE = 60 * 60 * 24 * 30;
const PUBLIC_PATHS = new Set(['/robots.txt', '/favicon.ico']);
const enc = new TextEncoder();

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === '/__auth/login') return login(request, env, url);
  if (path === '/__auth/logout') return logout(url);

  const password = env.SITE_PASSWORD;
  if (!password) {
    return new Response('站点尚未配置访问密码（SITE_PASSWORD）。', {
      status: 503,
      headers: secureHeaders({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }),
    });
  }

  const session = await readSession(request, env, password);
  if (!session && !PUBLIC_PATHS.has(path)) {
    const wantsJson = path.startsWith('/api/') || path.startsWith('/data/') ||
      (request.headers.get('Accept') || '').includes('application/json');
    if (wantsJson || request.method !== 'GET') {
      return new Response(JSON.stringify({ ok: false, error: '请先登录' }), {
        status: 401,
        headers: secureHeaders({
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        }),
      });
    }
    return loginPage(url, 200);
  }

  const response = await next();
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(secureHeaders({}))) headers.set(k, v);
  const type = headers.get('Content-Type') || '';
  if (path.startsWith('/data/')) headers.set('Cache-Control', 'private, max-age=300, must-revalidate');
  else if (/\.(?:js|css|png|jpe?g|webp|svg|woff2?)$/i.test(path)) headers.set('Cache-Control', 'private, max-age=3600');
  else if (type.includes('text/html') || type.includes('application/json')) headers.set('Cache-Control', 'private, no-store');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function login(request, env, url) {
  if (request.method !== 'POST') return redirect('/');
  const password = env.SITE_PASSWORD;
  if (!password) return new Response('站点尚未配置访问密码（SITE_PASSWORD）。', { status: 503 });

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const limitKey = `login-fail:${ip}`;
  if (env.LTX_KV) {
    try {
      const state = JSON.parse((await env.LTX_KV.get(limitKey)) || 'null');
      if (state && state.n >= 8 && Date.now() - state.t < 15 * 60 * 1000) {
        return loginPage(url, 429, '尝试次数过多，请 15 分钟后再试。');
      }
    } catch (_) { /* KV is optional */ }
  }

  let supplied = '';
  try {
    const form = await request.formData();
    supplied = String(form.get('password') || '');
  } catch (_) {
    return loginPage(url, 400, '登录请求无效。');
  }

  const expectedHash = await sha256(password);
  const suppliedHash = await sha256(supplied);
  const ok = timingSafeEqual(expectedHash, suppliedHash);

  if (!ok) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (env.LTX_KV) {
      try {
        const old = JSON.parse((await env.LTX_KV.get(limitKey)) || 'null') || { n: 0, t: Date.now() };
        const state = { n: old.n + 1, t: Date.now() };
        await env.LTX_KV.put(limitKey, JSON.stringify(state), { expirationTtl: 900 });
      } catch (_) { /* KV is optional */ }
    }
    return loginPage(url, 401, '密码不正确。');
  }

  if (env.LTX_KV) {
    try { await env.LTX_KV.delete(limitKey); } catch (_) { /* KV is optional */ }
  }

  const nextPath = safeNext(url.searchParams.get('next') || '/');
  const token = await issueSession(env, password);
  return new Response(null, {
    status: 303,
    headers: secureHeaders({
      Location: nextPath,
      'Set-Cookie': `${COOKIE}=${token}; Max-Age=${MAX_AGE}; Path=/; HttpOnly; Secure; SameSite=Lax`,
      'Cache-Control': 'no-store',
    }),
  });
}

function logout(url) {
  return new Response(null, {
    status: 303,
    headers: secureHeaders({
      Location: safeNext(url.searchParams.get('next') || '/'),
      'Set-Cookie': `${COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`,
      'Cache-Control': 'no-store',
    }),
  });
}

async function issueSession(env, password) {
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE;
  const payload = `v1.${exp}`;
  const sig = await hmac(env.SITE_SESSION_SECRET || `ltx-session:${password}`, payload);
  return `${payload}.${b64url(sig)}`;
}

async function readSession(request, env, password) {
  const cookie = request.headers.get('Cookie') || '';
  const part = cookie.split(';').map((x) => x.trim()).find((x) => x.startsWith(`${COOKIE}=`));
  if (!part) return false;
  const token = part.slice(COOKIE.length + 1);
  const bits = token.split('.');
  if (bits.length !== 3 || bits[0] !== 'v1') return false;
  const exp = Number(bits[1]);
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000) || exp > Math.floor(Date.now() / 1000) + MAX_AGE + 60) return false;
  const expected = await hmac(env.SITE_SESSION_SECRET || `ltx-session:${password}`, `${bits[0]}.${bits[1]}`);
  return timingSafeEqual(expected, fromB64url(bits[2]));
}

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

function timingSafeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(text) {
  try {
    const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  } catch (_) {
    return null;
  }
}

function safeNext(value) {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  return value;
}

function redirect(location) {
  return new Response(null, { status: 303, headers: secureHeaders({ Location: location }) });
}

function secureHeaders(extra) {
  return {
    'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet, noimageindex',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    ...extra,
  };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function loginPage(url, status, error) {
  const next = escapeHtml(safeNext(url.searchParams.get('next') || '/'));
  const message = error ? `<div class="err">${escapeHtml(error)}</div>` : '';
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow,noarchive,nosnippet">
<title>私密访问 · Jasna-LTX 资源库</title>
<style>
:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1020;color:#e8edf7;font:16px/1.5 system-ui,"Microsoft YaHei",sans-serif;padding:24px}
.card{width:min(420px,100%);background:#151c31;border:1px solid #293450;border-radius:18px;padding:30px;box-shadow:0 20px 60px #0008}
h1{font-size:22px;margin:0 0 6px}p{color:#9aa9c4;margin:0 0 22px}label{display:block;font-size:13px;color:#b8c4d9;margin-bottom:8px}
input{width:100%;height:46px;border-radius:10px;border:1px solid #33415f;background:#0d1426;color:#fff;padding:0 14px;font-size:16px;outline:none}
input:focus{border-color:#5b8cff;box-shadow:0 0 0 3px #5b8cff33}button{width:100%;height:46px;margin-top:16px;border:0;border-radius:10px;background:#4f7cff;color:#fff;font-size:16px;font-weight:600;cursor:pointer}
button:hover{background:#668cff}.err{margin:0 0 16px;padding:10px 12px;border-radius:9px;background:#4a1d28;color:#ffb4c0;border:1px solid #7c2c3b;font-size:14px}
.tip{margin-top:18px;font-size:12px;color:#73819a;text-align:center}
</style></head><body><main class="card">
<h1>Jasna-LTX 资源库</h1><p>此站点已设为私密，请输入访问密码。</p>${message}
<form method="post" action="/__auth/login?next=${encodeURIComponent(next)}" autocomplete="off">
<label for="password">访问密码</label><input id="password" name="password" type="password" required autofocus autocomplete="current-password">
<button type="submit">进入资源库</button></form><div class="tip">登录状态保留 30 天 · 仅限个人设备使用</div>
</main></body></html>`;
  return new Response(html, {
    status,
    headers: secureHeaders({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }),
  });
}
