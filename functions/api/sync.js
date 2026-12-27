// POST /api/sync -> 触发本站自己的 GitHub Actions 更新工作流
const REPO = 'pcshmily/my-ltx-site';
const WF = 'auto-sync.yml';

export async function onRequestPost({ env }) {
  const token = env.GITHUB_TOKEN;
  if (!token) {
    return json({ ok: false, error: '服务器未配置 GITHUB_TOKEN' }, 500);
  }
  try {
    const r = await fetch(
      `https://api.github.com/repos/${REPO}/actions/workflows/${WF}/dispatches`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'pcshmily-ltx-site',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ref: 'main' }),
      }
    );
    if (r.status === 204) return json({ ok: true, msg: '更新已触发，请稍等约 1 分钟' });
    const txt = await r.text();
    return json({ ok: false, error: `GitHub ${r.status}: ${txt.slice(0, 160)}` }, 502);
  } catch (e) {
    return json({ ok: false, error: String(e).slice(0, 160) }, 500);
  }
}

export async function onRequestGet() {
  return json({ ok: true, hint: 'POST 触发更新' });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
