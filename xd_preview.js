/* LTX screenshot preview: makes the existing `shot` field visible from cards,
 * the detail modal and a large scrollable lightbox. Images are served through
 * /api/img first (same-origin, cached) and fall back to the original URL.
 */
(function () {
  if (window.__LTX_PREVIEW__) return;
  window.__LTX_PREVIEW__ = 1;

  var DATA = null, LOADING = false, WAITERS = [], timer = null;
  var overlay = null, els = null;
  var state = { code: '', shot: '', step: 0, fallbackTried: false, prevOverflow: '' };
  var STEPS = 6;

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
        (d.items || []).forEach(function (it) {
          if (it && it.code) DATA.__byCode[it.code] = it;
        });
        WAITERS.forEach(function (fn) { try { fn(DATA); } catch (e) {} });
        WAITERS = [];
        decorate();
      })
      .catch(function () {
        WAITERS = [];
        LOADING = false;
      });
  }

  function shotOf(it) {
    if (!it) return '';
    if (typeof it.shot === 'string' && it.shot) return it.shot;
    if (Array.isArray(it.shots) && it.shots.length) {
      for (var i = 0; i < it.shots.length; i++) {
        if (typeof it.shots[i] === 'string' && it.shots[i]) return it.shots[i];
      }
    }
    if (Array.isArray(it.samples) && it.samples.length) {
      for (var j = 0; j < it.samples.length; j++) {
        if (typeof it.samples[j] === 'string' && it.samples[j]) return it.samples[j];
      }
    }
    return '';
  }

  function titleOf(it) {
    return it ? (it.title_zh || it.title || it.code || '') : '';
  }

  function proxied(url) {
    return '/api/img?u=' + encodeURIComponent(url) + '&w=900';
  }

  function directOf(url) {
    return String(url || '').replace(/^http:\/\//i, 'https://');
  }

  function make(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function buildOverlay() {
    if (overlay) return;
    overlay = make('div');
    overlay.id = 'ltx-preview';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '预览图');
    overlay.innerHTML =
      '<div class="ltx-pv-dialog">' +
        '<div class="ltx-pv-head">' +
          '<div class="ltx-pv-heading"><span class="ltx-pv-code" id="ltx-pv-code"></span><span class="ltx-pv-title" id="ltx-pv-title"></span></div>' +
          '<div class="ltx-pv-tools">' +
            '<span class="ltx-pv-count" id="ltx-pv-count">1 / 6</span>' +
            '<a class="ltx-pv-orig" id="ltx-pv-orig" target="_blank" rel="noopener noreferrer">原图</a>' +
            '<button class="ltx-pv-close" id="ltx-pv-close" type="button" aria-label="关闭预览">✕</button>' +
          '</div>' +
        '</div>' +
        '<div class="ltx-pv-viewport">' +
          '<div class="ltx-pv-stage" id="ltx-pv-stage"><img id="ltx-pv-img" alt=""></div>' +
          '<div class="ltx-pv-loader" id="ltx-pv-loader"><span class="ltx-pv-spin"></span>正在加载预览图…</div>' +
          '<div class="ltx-pv-error" id="ltx-pv-error">预览图加载失败，可点右上角“原图”重试。</div>' +
        '</div>' +
        '<div class="ltx-pv-foot">' +
          '<button class="ltx-pv-nav" id="ltx-pv-prev" type="button" aria-label="上一屏">‹</button>' +
          '<div class="ltx-pv-thumbs" id="ltx-pv-thumbs"></div>' +
          '<button class="ltx-pv-nav" id="ltx-pv-next" type="button" aria-label="下一屏">›</button>' +
        '</div>' +
        '<div class="ltx-pv-hint">共 6 屏，可上下滚动长图，或点缩略图 / 左右方向键切换</div>' +
      '</div>';
    document.body.appendChild(overlay);
    els = {
      code: overlay.querySelector('#ltx-pv-code'),
      title: overlay.querySelector('#ltx-pv-title'),
      count: overlay.querySelector('#ltx-pv-count'),
      orig: overlay.querySelector('#ltx-pv-orig'),
      close: overlay.querySelector('#ltx-pv-close'),
      stage: overlay.querySelector('#ltx-pv-stage'),
      img: overlay.querySelector('#ltx-pv-img'),
      loader: overlay.querySelector('#ltx-pv-loader'),
      error: overlay.querySelector('#ltx-pv-error'),
      thumbs: overlay.querySelector('#ltx-pv-thumbs'),
      prev: overlay.querySelector('#ltx-pv-prev'),
      next: overlay.querySelector('#ltx-pv-next')
    };
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close();
    });
    els.close.addEventListener('click', close);
    els.prev.addEventListener('click', function () { go(state.step - 1); });
    els.next.addEventListener('click', function () { go(state.step + 1); });
    els.stage.addEventListener('scroll', function () {
      var max = els.stage.scrollHeight - els.stage.clientHeight;
      var idx = max > 0 ? Math.round(els.stage.scrollTop / max * (STEPS - 1)) : 0;
      setStep(idx, true);
    }, { passive: true });
    els.img.addEventListener('load', function () {
      if (els.img.getAttribute('data-url') !== state.shot) return;
      els.loader.classList.remove('on');
      els.error.classList.remove('on');
      els.stage.scrollTop = 0;
      setStep(0, true);
    });
    els.img.addEventListener('error', function () {
      if (els.img.getAttribute('data-url') !== state.shot) return;
      if (!state.fallbackTried) {
        state.fallbackTried = true;
        els.img.src = directOf(state.shot);
        return;
      }
      els.loader.classList.remove('on');
      els.error.classList.add('on');
    });
    document.addEventListener('keydown', function (e) {
      if (!overlay.classList.contains('on')) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); go(state.step - 1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); go(state.step + 1); }
    });
  }

  function makeThumb(i, url) {
    var b = make('button', 'ltx-pv-thumb');
    b.type = 'button';
    b.title = '查看第 ' + (i + 1) + ' 屏';
    b.setAttribute('aria-label', '查看第 ' + (i + 1) + ' 屏');
    var im = make('img');
    im.alt = '';
    im.style.objectPosition = '50% ' + Math.round(i * 100 / (STEPS - 1)) + '%';
    var tried = false;
    im.addEventListener('error', function () {
      if (tried) return;
      tried = true;
      im.src = directOf(url);
    });
    im.src = proxied(url);
    b.appendChild(im);
    b.addEventListener('click', function () { go(i); });
    return b;
  }

  function setStep(i, fromScroll) {
    state.step = Math.max(0, Math.min(STEPS - 1, i));
    if (!els) return;
    els.count.textContent = (state.step + 1) + ' / ' + STEPS;
    var ts = els.thumbs.children;
    for (var k = 0; k < ts.length; k++) ts[k].classList.toggle('on', k === state.step);
    if (!fromScroll) {
      var max = els.stage.scrollHeight - els.stage.clientHeight;
      if (max > 0) {
        try { els.stage.scrollTo({ top: max * state.step / (STEPS - 1), behavior: 'smooth' }); }
        catch (_) { els.stage.scrollTop = max * state.step / (STEPS - 1); }
      }
    }
  }

  function go(i) {
    setStep(((i % STEPS) + STEPS) % STEPS, false);
  }

  function openPreview(code) {
    loadData(function (d) {
      var it = d.__byCode[code];
      var url = shotOf(it);
      if (!url) return;
      buildOverlay();
      state.code = code || '';
      state.shot = url;
      state.fallbackTried = false;
      state.step = 0;
      els.code.textContent = state.code;
      els.title.textContent = titleOf(it);
      els.orig.href = directOf(url);
      els.loader.classList.add('on');
      els.error.classList.remove('on');
      els.thumbs.innerHTML = '';
      for (var i = 0; i < STEPS; i++) els.thumbs.appendChild(makeThumb(i, url));
      els.img.setAttribute('data-url', url);
      els.img.removeAttribute('src');
      els.stage.scrollTop = 0;
      setStep(0, true);
      state.prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      overlay.classList.add('on');
      els.img.src = proxied(url);
      els.close.focus();
    });
  }

  function close() {
    if (!overlay) return;
    overlay.classList.remove('on');
    document.body.style.overflow = state.prevOverflow || '';
  }

  function addBadge(container, code) {
    var old = container.querySelector(':scope > .ltx-pv-badge');
    if (old) {
      old.setAttribute('data-code', code);
      return;
    }
    var b = make('button', 'ltx-pv-badge', '▣ 预览图');
    b.type = 'button';
    b.setAttribute('data-code', code);
    b.title = '查看 ' + code + ' 的预览图';
    b.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      openPreview(b.getAttribute('data-code'));
    });
    container.appendChild(b);
  }

  function decorate() {
    if (!DATA) return;
    var map = DATA.__byCode;

    var mainCards = document.querySelectorAll('.card.clickable[data-code]');
    Array.prototype.forEach.call(mainCards, function (card) {
      var code = card.getAttribute('data-code');
      var cover = card.querySelector('.cover');
      if (!cover) return;
      var it = map[code];
      if (!it || !shotOf(it)) {
        var old = cover.querySelector(':scope > .ltx-pv-badge');
        if (old) old.remove();
        return;
      }
      addBadge(cover, code);
    });

    var xdpCards = document.querySelectorAll('.xdp-card');
    Array.prototype.forEach.call(xdpCards, function (card) {
      var cv = card.querySelector('.cv');
      if (!cv) return;
      var cd = card.querySelector('.cd');
      var code = cd ? (cd.textContent || '').trim() : '';
      var it = map[code];
      if (!it || !shotOf(it)) {
        var old = cv.querySelector(':scope > .ltx-pv-badge');
        if (old) old.remove();
        return;
      }
      addBadge(cv, code);
    });

    var detail = document.getElementById('xdp-detail');
    if (detail && detail.classList.contains('on')) {
      var title = document.getElementById('xdp-dtitle');
      var code = title ? (title.textContent || '').trim() : '';
      var btns = detail.querySelector('.xdp-btns');
      var it = map[code];
      var existing = btns ? btns.querySelector('#ltx-pv-detail-btn') : null;
      if (!btns) return;
      if (!it || !shotOf(it)) {
        if (existing) existing.remove();
        return;
      }
      if (!existing) {
        existing = make('button', 'xdp-btn', '🖼 查看预览图');
        existing.type = 'button';
        existing.id = 'ltx-pv-detail-btn';
        existing.style.cssText = 'background:#0f766e;border-color:#14b8a6;color:#fff;font-weight:600;';
        existing.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          openPreview(existing.getAttribute('data-code'));
        });
        btns.insertBefore(existing, btns.firstChild);
      }
      existing.setAttribute('data-code', code);
    }
  }

  function scheduleDecorate() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; decorate(); }, 60);
  }

  function boot() {
    loadData(function () {});
    new MutationObserver(scheduleDecorate).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class']
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
