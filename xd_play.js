/* LTX private playback button.
 * Calls the installed LtxPlayHelper through the ltxplay:// protocol.
 * Falls back to opening Thunder directly when the helper is not installed.
 */
(function () {
  if (window.__LTX_PLAY__) return;
  window.__LTX_PLAY__ = 1;

  var DATA = null, LOADING = false, WAITERS = [];
  var enc = new TextEncoder();

  function loadData(cb) {
    if (DATA) return cb(DATA);
    WAITERS.push(cb);
    if (LOADING) return;
    LOADING = true;
    fetch('data/movies.json', { credentials: 'same-origin' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (d) {
        DATA = d;
        DATA.__byCode = {};
        (d.items || []).forEach(function (it) { if (it.code) DATA.__byCode[it.code] = it; });
        WAITERS.forEach(function (fn) { try { fn(DATA); } catch (e) {} });
        WAITERS = [];
      })
      .catch(function (e) {
        WAITERS = [];
        LOADING = false;
        toast('读取片目数据失败，请刷新页面后重试。');
      });
  }

  function b64url(text) {
    var bytes = enc.encode(text), bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function linkOf(it) {
    if (!it) return '';
    if (typeof it.link === 'string' && it.link) return it.link;
    if (Array.isArray(it.links) && it.links.length) {
      var first = it.links[0];
      if (typeof first === 'string') return first;
      if (first && typeof first.url === 'string') return first.url;
    }
    return '';
  }

  function launch(code) {
    loadData(function (d) {
      var it = d.__byCode[code];
      var link = linkOf(it);
      if (!link) {
        toast('这个片目暂时没有可播放的链接。');
        return;
      }
      var uri = 'ltxplay://play?d=' + b64url(link) + '&c=' + encodeURIComponent(code || '');
      window.location.href = uri;
      toast('正在调用本机播放助手… 如果 3 秒内没有反应，可能还没有安装助手。', link);
    });
  }

  function toast(message, fallbackLink) {
    var old = document.getElementById('ltx-play-toast');
    if (old) old.remove();
    var box = document.createElement('div');
    box.id = 'ltx-play-toast';
    box.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483647;' +
      'max-width:min(92vw,560px);padding:12px 16px;border-radius:12px;background:#111827;color:#f3f4f6;' +
      'font:14px/1.6 system-ui,"Microsoft YaHei",sans-serif;box-shadow:0 12px 40px #0008;border:1px solid #374151;';
    var text = document.createElement('span');
    text.textContent = message;
    box.appendChild(text);
    if (fallbackLink) {
      var a = document.createElement('a');
      a.href = fallbackLink;
      a.textContent = '用迅雷直接打开';
      a.style.cssText = 'color:#93c5fd;margin-left:10px;text-decoration:underline;white-space:nowrap;';
      box.appendChild(a);
    }
    var close = document.createElement('button');
    close.type = 'button';
    close.textContent = '✕';
    close.setAttribute('aria-label', '关闭提示');
    close.style.cssText = 'margin-left:12px;border:0;background:none;color:#9ca3af;cursor:pointer;font-size:14px;';
    close.onclick = function () { box.remove(); };
    box.appendChild(close);
    document.body.appendChild(box);
    setTimeout(function () { if (box.isConnected) box.remove(); }, 9000);
  }

  function inject() {
    var detail = document.getElementById('xdp-detail');
    if (!detail || !detail.classList.contains('on')) return;
    var btns = detail.querySelector('.xdp-btns');
    if (!btns || btns.querySelector('#xdp-play')) return;
    var title = document.getElementById('xdp-dtitle');
    var code = (title && title.textContent || '').trim();
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'xdp-play';
    btn.className = 'xdp-btn pri';
    btn.textContent = '▶ 播放';
    btn.title = '调用本机迅雷播放助手：临时下载，关闭播放器后自动清理';
    btn.style.cssText = 'background:#15803d;border-color:#16a34a;color:#fff;font-weight:700;';
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      launch(code);
    });
    btns.insertBefore(btn, btns.firstChild);
  }

  var observer = new MutationObserver(inject);
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class'],
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', inject);
  else inject();
})();
