/* ==========================================================================
   TextToMe — studio UI logic
   Wires the editor (script / timing / style / export) to the live scene
   preview, the local render API and the job gallery. No dependencies.
   ========================================================================== */
(function () {
  'use strict';

  var K = window.TextToMe;
  var Parser = K.Parser;
  var Timeline = K.Timeline;

  var STORE_KEY = 'texttome.studio.v1';
  var MAX_FILE_BYTES = 512 * 1024;
  var POLL_MS = 900;
  var PRESETS = ['current', 'layouts', 'themes', 'all'];

  var els = {};
  var state = {
    lang: 'ru',
    rawText: '',
    names: [],
    messages: [],
    title: '',
    rightIndex: 1,
    startMinutes: 21 * 60 + 30,
    speed: 1,
    theme: 'midnight',
    layout: 'story',
    showTimestamps: true,
    preset: 'current',
    parseError: null,
    health: null,
    jobs: [],
    playing: false,
    currentTime: 0,
    duration: 0
  };

  var rafId = null;
  var lastFrameTs = 0;
  var pollTimer = null;
  var lastJobSig = '';
  var seenStatuses = {};
  var parseTimer = null;
  var remountTimer = null;

  /* ---------------------------------------------------------------- utils */

  function $$(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  function icon(id, cls) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'ico' + (cls ? ' ' + cls : ''));
    svg.setAttribute('aria-hidden', 'true');
    var use = document.createElementNS(ns, 'use');
    use.setAttribute('href', '#' + id);
    svg.appendChild(use);
    return svg;
  }

  function t(key, vars) { return K.t(state.lang, key, vars); }

  function bestUnit(seconds) {
    if (seconds >= 3600 && seconds % 3600 === 0) return 'h';
    if (seconds >= 60 && seconds % 60 === 0) return 'm';
    return 's';
  }

  function unitMult(unit) { return unit === 'h' ? 3600 : unit === 'm' ? 60 : 1; }

  function unitKey(unit) {
    return unit === 'h' ? 'timing.unitHour' : unit === 'm' ? 'timing.unitMin' : 'timing.unitSec';
  }

  function minutesToTimeString(mins) {
    var h = Math.floor(mins / 60) % 24;
    var m = Math.round(mins) % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }

  function timeStr(epochSeconds) {
    try {
      return new Date(epochSeconds * 1000).toLocaleTimeString(state.lang === 'ru' ? 'ru-RU' : 'en-GB', {
        hour: '2-digit', minute: '2-digit'
      });
    } catch (e) { return ''; }
  }

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function hasActiveJob() {
    return state.jobs.some(function (j) { return j.status === 'queued' || j.status === 'rendering'; });
  }

  function findJob(id) {
    for (var i = 0; i < state.jobs.length; i++) {
      if (state.jobs[i].id === id) return state.jobs[i];
    }
    return null;
  }

  function themeName(id) { return K.THEMES[id] ? K.THEMES[id].name[state.lang] : id; }
  function layoutName(id) { return K.LAYOUTS[id] ? K.LAYOUTS[id].name[state.lang] : id; }

  /* ------------------------------------------------------------ toasts */

  function toast(msg, type) {
    if (!els.toasts) return;
    var box = el('div', 'toast toast--' + (type || 'info'));
    var id = type === 'error' ? 'i-alert' : type === 'success' ? 'i-check' : 'i-info';
    box.appendChild(icon(id));
    box.appendChild(el('span', null, msg));
    els.toasts.appendChild(box);
    window.setTimeout(function () {
      box.classList.add('is-out');
      window.setTimeout(function () {
        if (box.parentNode) box.parentNode.removeChild(box);
      }, 320);
    }, 4200);
  }

  /* ------------------------------------------------------- persistence */

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        v: 1,
        lang: state.lang,
        rawText: state.rawText,
        title: state.title,
        names: state.names,
        messages: state.messages.map(function (m) {
          return { who: m.who, text: m.text, delay: m.delay };
        }),
        rightIndex: state.rightIndex,
        startMinutes: state.startMinutes,
        speed: state.speed,
        theme: state.theme,
        layout: state.layout,
        showTimestamps: state.showTimestamps,
        preset: state.preset
      }));
    } catch (e) { /* storage may be unavailable */ }
  }

  function loadSaved() {
    var raw;
    try { raw = localStorage.getItem(STORE_KEY); } catch (e) { return false; }
    if (!raw) return false;
    var d;
    try { d = JSON.parse(raw); } catch (e) { return false; }
    if (!d || typeof d !== 'object') return false;

    if (d.lang === 'ru' || d.lang === 'en') state.lang = d.lang;
    if (typeof d.rawText === 'string') state.rawText = d.rawText;
    if (typeof d.title === 'string') state.title = d.title.slice(0, 80);
    if (d.rightIndex === 0 || d.rightIndex === 1) state.rightIndex = d.rightIndex;
    if (typeof d.startMinutes === 'number' && isFinite(d.startMinutes)) state.startMinutes = d.startMinutes;
    if (typeof d.speed === 'number' && d.speed >= 0.5 && d.speed <= 2.5) state.speed = d.speed;
    if (K.THEME_ORDER.indexOf(d.theme) !== -1) state.theme = d.theme;
    if (K.LAYOUT_ORDER.indexOf(d.layout) !== -1) state.layout = d.layout;
    if (typeof d.showTimestamps === 'boolean') state.showTimestamps = d.showTimestamps;
    if (PRESETS.indexOf(d.preset) !== -1) state.preset = d.preset;

    var namesOk = Array.isArray(d.names) && d.names.length === 2 &&
      d.names.every(function (n) { return typeof n === 'string' && n.length > 0 && n.length <= 28; });
    var msgsOk = Array.isArray(d.messages) && d.messages.length > 0 && d.messages.length <= 200 &&
      d.messages.every(function (m) {
        return m && typeof m.text === 'string' && m.text.length > 0 &&
          (m.who === 0 || m.who === 1) && typeof m.delay === 'number' && isFinite(m.delay) && m.delay >= 0;
      });
    if (namesOk && msgsOk) {
      state.names = d.names;
      state.messages = d.messages.map(function (m) {
        return { who: m.who, text: m.text, delay: Math.round(m.delay) };
      });
      return true;
    }
    return !!state.rawText;
  }

  /* --------------------------------------------------------------- i18n */

  function applyStaticI18n() {
    document.documentElement.lang = state.lang;
    document.title = state.lang === 'ru' ? 'TextToMe — студия чат-видео' : 'TextToMe — chat video studio';

    $$('[data-i18n]').forEach(function (n) {
      n.textContent = t(n.getAttribute('data-i18n'));
    });
    $$('[data-i18n-html]').forEach(function (n) {
      n.innerHTML = t(n.getAttribute('data-i18n-html'));
    });
    $$('[data-i18n-placeholder]').forEach(function (n) {
      n.setAttribute('placeholder', t(n.getAttribute('data-i18n-placeholder')));
    });
    $$('[data-i18n-aria]').forEach(function (n) {
      n.setAttribute('aria-label', t(n.getAttribute('data-i18n-aria')));
    });
    $$('[data-i18n-title]').forEach(function (n) {
      n.setAttribute('title', t(n.getAttribute('data-i18n-title')));
    });

    $$('.lang-btn').forEach(function (b) {
      var on = b.getAttribute('data-lang') === state.lang;
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('is-active', on);
    });

    if (els.formatHelp) els.formatHelp.innerHTML = t('script.formatHelp');
    if (els.playBtn) {
      els.playBtn.setAttribute('aria-label', t(state.playing ? 'preview.pause' : 'preview.play'));
    }
  }

  /* ------------------------------------------------------------ parsing */

  function parseScript() {
    var result = Parser.parse(state.rawText);
    if (result.ok) {
      state.parseError = null;
      var carry = state.messages;
      state.names = result.names;
      state.messages = result.messages.map(function (m, i) {
        var delay = m.delay;
        // Keep hand-edited delays when the message text did not change.
        if (carry[i] && carry[i].text === m.text && typeof carry[i].delay === 'number') {
          delay = carry[i].delay;
        }
        return { who: m.who, text: m.text, delay: delay };
      });
      if (state.rightIndex > 1) state.rightIndex = 1;
    } else {
      state.parseError = result.error;
      // Keep the last valid scene for the preview.
    }
    renderScriptStatus();
    updateFooter();
    save();
  }

  function renderScriptStatus() {
    if (state.parseError) {
      els.parseSummary.hidden = true;
      els.parseError.hidden = false;
      els.parseErrorText.textContent = t(state.parseError.key, state.parseError.params);
    } else {
      els.parseError.hidden = true;
      els.parseSummary.hidden = false;
      els.summaryMeta.textContent =
        t('count.messages', { n: state.messages.length }) + ' · ' +
        t('count.participants', { n: state.names.length });
      els.summaryNames.textContent = state.names.join(' · ');
    }
    updateRenderButtons();
  }

  function updateRenderButtons() {
    var healthOk = !state.health || !(state.health.missing || []).length;
    var canRender = !state.parseError && state.messages.length > 0 && healthOk;
    els.renderBtn.disabled = !canRender;
    els.quickRenderBtn.disabled = !canRender;
  }

  /* -------------------------------------------------------------- scene */

  function buildSceneConfig() {
    var rightIx = state.rightIndex;
    var leftIx = 1 - rightIx;
    return {
      title: (state.title || '').trim(),
      participants: {
        left: { name: state.names[leftIx] || '' },
        right: { name: state.names[rightIx] || '' }
      },
      messages: state.messages.map(function (m, i) {
        return {
          side: m.who === rightIx ? 'right' : 'left',
          text: m.text,
          delay: i === 0 ? 0 : m.delay
        };
      }),
      startMinutes: state.startMinutes,
      uiLang: state.lang,
      speed: state.speed,
      showTimestamps: state.showTimestamps,
      theme: state.theme,
      layout: state.layout
    };
  }

  function remountScene(opts) {
    opts = opts || {};
    var info = window.ChatScene.mount(els.previewHost, buildSceneConfig());
    state.duration = info && info.duration ? info.duration : 0;
    fitPreview();
    if (opts.resetTime) state.currentTime = 0;
    if (state.currentTime > state.duration) state.currentTime = state.duration;
    if (state.currentTime < 0) state.currentTime = 0;
    window.ChatScene.seek(state.currentTime);
    renderTimeUI();
    updateTotals();
    updateFooter();
    updatePreviewChip();
    if (opts.autoplay && !state.playing) setPlaying(true);
  }

  function scheduleRemount() {
    window.clearTimeout(remountTimer);
    remountTimer = window.setTimeout(function () { remountScene({}); }, 220);
  }

  function fitPreview() {
    var size = K.LAYOUT_SIZES[state.layout] || [1080, 1920];
    var vp = els.stageViewport.getBoundingClientRect();
    var pad = 26;
    var availW = Math.max(140, vp.width - pad * 2);
    var availH = Math.max(140, vp.height - pad * 2);
    var scale = Math.min(availW / size[0], availH / size[1]);
    if (!isFinite(scale) || scale <= 0) scale = 0.2;
    els.previewCanvas.style.width = size[0] + 'px';
    els.previewCanvas.style.height = size[1] + 'px';
    els.previewCanvas.style.transform = 'scale(' + scale + ')';
    els.stageBox.style.width = Math.round(size[0] * scale) + 'px';
    els.stageBox.style.height = Math.round(size[1] * scale) + 'px';
  }

  /* ------------------------------------------------------------ playback */

  function setPlaying(on) {
    state.playing = on;
    els.playIconUse.setAttribute('href', on ? '#i-pause' : '#i-play');
    els.playBtn.setAttribute('aria-label', t(on ? 'preview.pause' : 'preview.play'));
    if (on) {
      if (state.duration && state.currentTime >= state.duration - 0.03) state.currentTime = 0;
      lastFrameTs = 0;
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(tick);
    } else if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
      lastFrameTs = 0;
    }
  }

  function tick(ts) {
    if (!state.playing) return;
    if (lastFrameTs) {
      var dt = (ts - lastFrameTs) / 1000;
      if (dt > 0.25) dt = 0.25; // tab was backgrounded
      state.currentTime += dt;
    }
    lastFrameTs = ts;
    if (state.duration && state.currentTime >= state.duration) {
      state.currentTime = state.duration;
      window.ChatScene.seek(state.currentTime);
      renderTimeUI();
      setPlaying(false);
      return;
    }
    window.ChatScene.seek(state.currentTime);
    renderTimeUI();
    rafId = window.requestAnimationFrame(tick);
  }

  function renderTimeUI() {
    els.timeNow.textContent = Timeline.formatVideoTime(state.currentTime);
    els.timeTotal.textContent = Timeline.formatVideoTime(state.duration);
    els.scrubber.max = String(Math.max(0.01, state.duration));
    els.scrubber.value = String(state.currentTime);
    var pct = state.duration ? (state.currentTime / state.duration) * 100 : 0;
    els.scrubber.style.setProperty('--fill', pct.toFixed(2) + '%');
  }

  /* --------------------------------------------------------------- tabs */

  function switchTab(name) {
    $$('.tab').forEach(function (b) {
      var on = b.getAttribute('data-tab') === name;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
    });
    $$('.pane').forEach(function (p) {
      p.hidden = p.getAttribute('data-pane') !== name;
    });
    if (els.panelBody) els.panelBody.scrollTop = 0;
  }

  /* ------------------------------------------------------------- timing */

  function renderTimingPane() {
    els.timingList.innerHTML = '';
    if (!state.messages.length) {
      els.timingList.appendChild(el('p', 'timing-empty', t('parse.noMessages')));
      els.timingCount.textContent = '';
      return;
    }
    var times = Timeline.logicalTimes(state.messages, state.startMinutes);
    state.messages.forEach(function (m, i) {
      var name = state.names[m.who] || '';
      var row = el('div', 'timing-row');
      row.dataset.index = String(i);

      var av = el('span', 'timing-avatar timing-avatar--' + (m.who === state.rightIndex ? 'r' : 'l'),
        name.charAt(0).toUpperCase());
      row.appendChild(av);

      var main = el('div', 'timing-main');
      var top = el('div', 'timing-toprow');
      top.appendChild(el('span', 'timing-name', name));
      top.appendChild(el('span', 'timing-clock', Timeline.formatClock(times.times[i])));
      main.appendChild(top);
      main.appendChild(el('div', 'timing-text', m.text));

      var delayRow = el('div', 'timing-delayrow');
      if (i === 0) {
        delayRow.appendChild(el('span', 'timing-first', t('timing.delayFirst')));
      } else {
        var unit = bestUnit(m.delay);
        var numInput = el('input', 'delay-input');
        numInput.type = 'number';
        numInput.min = '0';
        numInput.max = '604800';
        numInput.step = '5';
        numInput.value = String(Math.round(m.delay / unitMult(unit)));
        numInput.dataset.role = 'delayNum';
        numInput.setAttribute('aria-label', t('timing.delayAria'));
        delayRow.appendChild(numInput);

        var unitSel = el('select', 'select select--sm unit-select');
        ['s', 'm', 'h'].forEach(function (u) {
          var o = el('option', null, t(unitKey(u)));
          o.value = u;
          unitSel.appendChild(o);
        });
        unitSel.value = unit;
        unitSel.dataset.role = 'delayUnit';
        unitSel.setAttribute('aria-label', t('timing.delayAria'));
        delayRow.appendChild(unitSel);
      }
      main.appendChild(delayRow);
      row.appendChild(main);
      els.timingList.appendChild(row);
    });
    els.timingCount.textContent = t('count.messages', { n: state.messages.length });
    updateTotals();
  }

  function refreshTimingClocks() {
    var times = Timeline.logicalTimes(state.messages, state.startMinutes);
    $$('.timing-row', els.timingList).forEach(function (row) {
      var i = parseInt(row.dataset.index, 10);
      var clock = row.querySelector('.timing-clock');
      if (clock && times.times[i] !== undefined) {
        clock.textContent = Timeline.formatClock(times.times[i]);
      }
    });
  }

  function updateTotals() {
    if (!state.messages.length) {
      els.logicalTotal.textContent = '—';
      els.videoTotal.textContent = '—';
      return;
    }
    var lt = Timeline.logicalTimes(state.messages, state.startMinutes);
    els.logicalTotal.textContent = Timeline.formatSpan(lt.total, state.lang);
    els.videoTotal.textContent = Timeline.formatVideoTime(state.duration);
  }

  function onTimingInput(e) {
    var row = e.target.closest ? e.target.closest('.timing-row') : null;
    if (!row) return;
    var i = parseInt(row.dataset.index, 10);
    var m = state.messages[i];
    if (!m || i === 0) return;
    var role = e.target.dataset ? e.target.dataset.role : '';
    if (role !== 'delayNum' && role !== 'delayUnit') return;

    var numEl = row.querySelector('[data-role="delayNum"]');
    var unitEl = row.querySelector('[data-role="delayUnit"]');
    if (!numEl || !unitEl) return;
    var val = parseFloat(numEl.value);
    if (!isFinite(val) || val < 0) val = 0;
    if (val > 604800) val = 604800;
    m.delay = Math.round(val * unitMult(unitEl.value));
    refreshTimingClocks();
    updateTotals();
    if (e.type === 'change') {
      remountScene({});
    } else {
      scheduleRemount();
    }
    save();
  }

  /* -------------------------------------------------------------- style */

  function renderThemeGrid() {
    els.themeGrid.innerHTML = '';
    K.THEME_ORDER.forEach(function (id) {
      var th = K.THEMES[id];
      var card = el('button', 'theme-card');
      card.type = 'button';
      card.dataset.theme = id;
      card.setAttribute('aria-pressed', 'false');
      card.setAttribute('aria-label', t('style.themeAria') + ': ' + th.name[state.lang]);

      var sw = el('span', 'theme-card__swatch');
      sw.style.background = th.swatch.bg;
      var bIn = el('span', 'theme-card__bubble theme-card__bubble--in');
      bIn.style.background = th.swatch.inBg;
      bIn.style.color = th.swatch.inInk;
      var bOut = el('span', 'theme-card__bubble theme-card__bubble--out');
      bOut.style.background = th.swatch.outBg;
      bOut.style.color = th.swatch.outInk;
      sw.appendChild(bIn);
      sw.appendChild(bOut);
      card.appendChild(sw);

      card.appendChild(el('span', 'theme-card__name', th.name[state.lang]));
      card.appendChild(el('span', 'theme-card__desc', th.desc[state.lang]));
      els.themeGrid.appendChild(card);
    });
  }

  function renderLayoutGrid() {
    els.layoutGrid.innerHTML = '';
    K.LAYOUT_ORDER.forEach(function (id) {
      var lo = K.LAYOUTS[id];
      var size = K.LAYOUT_SIZES[id];
      var card = el('button', 'layout-card');
      card.type = 'button';
      card.dataset.layout = id;
      card.setAttribute('aria-pressed', 'false');
      card.setAttribute('aria-label', t('style.layoutAria') + ': ' + lo.name[state.lang]);

      var shape = el('span', 'layout-card__shape');
      shape.style.aspectRatio = size[0] + ' / ' + size[1];
      var lines = el('span', 'layout-card__lines');
      lines.appendChild(el('span', 'layout-card__line layout-card__line--l'));
      lines.appendChild(el('span', 'layout-card__line layout-card__line--r'));
      lines.appendChild(el('span', 'layout-card__line layout-card__line--l'));
      shape.appendChild(lines);
      card.appendChild(shape);

      card.appendChild(el('span', 'layout-card__name', lo.name[state.lang]));
      card.appendChild(el('span', 'layout-card__aspect', lo.aspect + ' · ' + size[0] + '×' + size[1]));
      els.layoutGrid.appendChild(card);
    });
  }

  function renderSideSwitch() {
    els.sideSwitch.innerHTML = '';
    [0, 1].forEach(function (ix) {
      var b = el('button', 'side-btn');
      b.type = 'button';
      b.dataset.side = String(ix);
      var name = state.names[ix] || '?';
      var av = el('span', 'side-btn__avatar side-btn__avatar--' + (ix === state.rightIndex ? 'r' : 'l'),
        name.charAt(0).toUpperCase());
      b.appendChild(av);
      var wrap = el('span', 'side-btn__wrap');
      wrap.appendChild(el('span', 'side-btn__name', name));
      wrap.appendChild(el('span', 'side-btn__role', ix === state.rightIndex ? t('timing.side') : ''));
      b.appendChild(wrap);
      els.sideSwitch.appendChild(b);
    });
    updateStyleSelection();
  }

  function updateStyleSelection() {
    $$('.theme-card', els.themeGrid).forEach(function (c) {
      var on = c.dataset.theme === state.theme;
      c.classList.toggle('is-selected', on);
      c.setAttribute('aria-pressed', String(on));
    });
    $$('.layout-card', els.layoutGrid).forEach(function (c) {
      var on = c.dataset.layout === state.layout;
      c.classList.toggle('is-selected', on);
      c.setAttribute('aria-pressed', String(on));
    });
    $$('.side-btn', els.sideSwitch).forEach(function (c) {
      var on = parseInt(c.dataset.side, 10) === state.rightIndex;
      c.classList.toggle('is-selected', on);
      c.setAttribute('aria-pressed', String(on));
    });
    var lo = K.LAYOUTS[state.layout];
    if (lo) els.layoutDesc.textContent = lo.name[state.lang] + ' — ' + lo.desc[state.lang];
    els.titleCounter.textContent = state.title.length + '/80';
  }

  /* -------------------------------------------------------------- export */

  function computeVariants() {
    var themes = K.THEME_ORDER;
    var layouts = K.LAYOUT_ORDER;
    var out = [];
    if (state.preset === 'current') {
      out.push({ theme: state.theme, layout: state.layout });
    } else if (state.preset === 'layouts') {
      themes.forEach(function (th) { out.push({ theme: th, layout: state.layout }); });
    } else if (state.preset === 'themes') {
      layouts.forEach(function (la) { out.push({ theme: state.theme, layout: la }); });
    } else {
      themes.forEach(function (th) {
        layouts.forEach(function (la) { out.push({ theme: th, layout: la }); });
      });
    }
    return out;
  }

  function renderPresetList() {
    els.presetList.innerHTML = '';
    var defs = [
      { id: 'current', count: 1 },
      { id: 'layouts', count: K.THEME_ORDER.length },
      { id: 'themes', count: K.LAYOUT_ORDER.length },
      { id: 'all', count: K.THEME_ORDER.length * K.LAYOUT_ORDER.length }
    ];
    defs.forEach(function (p) {
      var card = el('button', 'preset-card');
      card.type = 'button';
      card.dataset.preset = p.id;
      card.setAttribute('role', 'radio');
      card.setAttribute('aria-checked', String(state.preset === p.id));

      card.appendChild(el('span', 'preset-card__radio'));
      var body = el('span', 'preset-card__body');
      body.appendChild(el('span', 'preset-card__name', t('export.preset' + cap(p.id))));
      body.appendChild(el('span', 'preset-card__desc', t('export.preset' + cap(p.id) + 'Desc')));
      card.appendChild(body);
      card.appendChild(el('span', 'preset-card__count', p.count + '×'));
      els.presetList.appendChild(card);
    });
    updatePresetSelection();
  }

  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  function updatePresetSelection() {
    $$('.preset-card', els.presetList).forEach(function (c) {
      var on = c.dataset.preset === state.preset;
      c.classList.toggle('is-selected', on);
      c.setAttribute('aria-checked', String(on));
    });
  }

  function startRender(variantsOverride) {
    if (state.parseError || !state.messages.length) {
      toast(t('footer.parseError'), 'error');
      switchTab('script');
      return;
    }
    if (hasActiveJob()) {
      toast(t('footer.rendering'), 'info');
      switchTab('export');
      return;
    }
    var body = JSON.stringify({
      config: buildSceneConfig(),
      variants: variantsOverride || computeVariants()
    });
    fetch('/api/render', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body
    }).then(function (res) {
      return res.json().then(function (j) { return { ok: res.ok, j: j }; });
    }).then(function (r) {
      if (!r.ok) {
        var e = r.j && r.j.error;
        throw new Error((e && e.message) || (typeof e === 'string' ? e : '') || r.j.message || 'render failed');
      }
      state.jobs.unshift(r.j);
      seenStatuses[r.j.id] = r.j.status;
      lastJobSig = '';
      switchTab('export');
      toast(t('toast.started'), 'success');
      renderJobs();
      ensurePolling();
    }).catch(function (err) {
      toast((err && err.message) || t('toast.startError'), 'error');
    });
  }

  /* --------------------------------------------------------------- jobs */

  function jobStatusKey(job) {
    if (job.status === 'error') return (job.done || 0) > 0 ? 'partial' : 'error';
    return job.status; // queued | rendering | done | cancelled
  }

  function fetchJobs() {
    fetch('/api/jobs').then(function (r) { return r.json(); }).then(function (jobs) {
      var list = Array.isArray(jobs) ? jobs : (jobs && jobs.jobs);
      if (!Array.isArray(list)) return;
      detectJobTransitions(list);
      state.jobs = list;
      renderJobs();
      if (hasActiveJob()) ensurePolling();
      else stopPolling();
    }).catch(function () { /* keep last known state */ });
  }

  function detectJobTransitions(jobs) {
    jobs.forEach(function (j) {
      var prev = seenStatuses[j.id];
      if (prev !== undefined && prev !== j.status) {
        if (j.status === 'done') toast(t('toast.jobDone'), 'success');
        else if (j.status === 'error') {
          toast((j.done || 0) > 0 ? t('toast.jobPartial') : t('toast.jobError'), (j.done || 0) > 0 ? 'info' : 'error');
        } else if (j.status === 'cancelled') {
          toast(t('toast.cancelled'), 'info');
        }
      }
      seenStatuses[j.id] = j.status;
    });
  }

  function ensurePolling() {
    if (pollTimer) return;
    pollTimer = window.setInterval(fetchJobs, POLL_MS);
  }

  function stopPolling() {
    if (pollTimer) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function jobsSignature() {
    return state.jobs.map(function (j) {
      return [j.id, j.status, Math.round((j.progress || 0) * 100), j.done, j.failed,
        j.error || '', j.archive || ''].join('|');
    }).join(';');
  }

  function renderJobs() {
    els.jobsEmpty.hidden = state.jobs.length > 0;
    var sig = jobsSignature();
    if (sig === lastJobSig) return;
    lastJobSig = sig;
    els.jobsList.innerHTML = '';
    state.jobs.forEach(function (job) {
      els.jobsList.appendChild(jobCard(job));
    });
  }

  function jobCard(job) {
    var card = el('article', 'job-card');
    card.dataset.jobId = job.id;

    var head = el('header', 'job-card__head');
    var titles = el('div', 'job-card__titles');
    titles.appendChild(el('div', 'job-card__title', t('export.jobTitle', { id: job.id.slice(0, 6) })));
    titles.appendChild(el('div', 'job-card__sub',
      timeStr(job.createdAt) + ' · ' + t('export.jobCount', { done: job.done || 0, total: job.total || 0 })));
    head.appendChild(titles);
    var status = jobStatusKey(job);
    head.appendChild(el('span', 'job-pill job-pill--' + status, t('status.' + status)));
    card.appendChild(head);

    if (job.status === 'queued' || job.status === 'rendering') {
      var bar = el('div', 'job-progress');
      var fill = el('span', 'job-progress__fill');
      fill.style.width = Math.round((job.progress || 0) * 100) + '%';
      bar.appendChild(fill);
      card.appendChild(bar);
      if (job.current) {
        card.appendChild(el('div', 'job-current',
          themeName(job.current.theme) + ' · ' + layoutName(job.current.layout) +
          ' — ' + job.current.frames + '/' + job.current.totalFrames));
      }
      var actions = el('div', 'job-actions');
      var cancel = el('button', 'btn btn--ghost btn--sm');
      cancel.type = 'button';
      cancel.dataset.action = 'cancel';
      cancel.appendChild(icon('i-x'));
      cancel.appendChild(el('span', null, t('export.cancel')));
      actions.appendChild(cancel);
      card.appendChild(actions);
    }

    if ((job.done || 0) > 0) {
      var gallery = el('div', 'job-gallery');
      (job.items || []).forEach(function (item) {
        if (item.status === 'done' && item.video) gallery.appendChild(jobTile(job, item));
      });
      if (gallery.childNodes.length) card.appendChild(gallery);
    }

    if (job.archive) {
      var zipRow = el('div', 'job-actions');
      var zip = el('a', 'btn btn--soft btn--sm');
      zip.href = job.archive;
      zip.setAttribute('download', '');
      zip.appendChild(icon('i-zip'));
      zip.appendChild(el('span', null, t('export.downloadZip')));
      zipRow.appendChild(zip);
      card.appendChild(zipRow);
    }

    if ((job.failed || 0) > 0) {
      var errs = el('ul', 'job-errors');
      (job.items || []).forEach(function (item) {
        if (item.status === 'error' && item.error) {
          var li = el('li', null, themeName(item.theme) + ' · ' + layoutName(item.layout) + ': ' + item.error);
          errs.appendChild(li);
        }
      });
      card.appendChild(errs);
    }
    return card;
  }

  function jobTile(job, item) {
    var tile = el('div', 'job-tile');
    var thumb = el('button', 'job-tile__thumb');
    thumb.type = 'button';
    thumb.dataset.action = 'watch';
    thumb.dataset.jobId = job.id;
    thumb.dataset.itemIndex = String(item.index);
    thumb.setAttribute('aria-label', t('export.watch'));
    if (item.poster) {
      var img = el('img');
      img.src = item.poster;
      img.alt = '';
      img.loading = 'lazy';
      thumb.appendChild(img);
    }
    thumb.appendChild(el('span', 'job-tile__play', null));
    thumb.querySelector('.job-tile__play').appendChild(icon('i-play-circle'));
    tile.appendChild(thumb);

    var meta = el('div', 'job-tile__meta');
    meta.appendChild(el('div', 'job-tile__name', themeName(item.theme) + ' · ' + layoutName(item.layout)));
    meta.appendChild(el('div', 'job-tile__stats',
      item.width + '×' + item.height + ' · ' + Timeline.formatVideoTime(item.duration || 0) +
      ' · ' + Timeline.formatSize(item.size || 0)));
    tile.appendChild(meta);

    var dl = el('a', 'job-tile__dl');
    dl.href = item.video + '?download=1';
    dl.setAttribute('download', '');
    dl.setAttribute('aria-label', t('export.download'));
    dl.title = t('export.download');
    dl.appendChild(icon('i-download'));
    tile.appendChild(dl);
    return tile;
  }

  function cancelJob(id) {
    fetch('/api/jobs/' + encodeURIComponent(id) + '/cancel', { method: 'POST' })
      .then(function () {
        toast(t('toast.cancelled'), 'info');
        fetchJobs();
      })
      .catch(function () { toast(t('toast.network'), 'error'); });
  }

  function openVideoModal(job, item) {
    els.modalVideo.src = item.video;
    els.modalVideo.poster = item.poster || '';
    els.modalTitle.textContent = themeName(item.theme) + ' · ' + layoutName(item.layout);
    els.modalMeta.textContent = item.width + '×' + item.height + ' · ' +
      Timeline.formatVideoTime(item.duration || 0) + ' · ' + Timeline.formatSize(item.size || 0);
    els.modalDownload.href = item.video + '?download=1';
    els.modalDownload.setAttribute('download', '');
    els.videoDialog.showModal();
    var p = els.modalVideo.play();
    if (p && p.catch) p.catch(function () { /* autoplay blocked, controls are shown */ });
  }

  /* -------------------------------------------------------------- health */

  function refreshHealth() {
    fetch('/api/health').then(function (r) { return r.json(); }).then(function (h) {
      state.health = h;
      var missing = h.missing || [];
      if (missing.length) {
        var msgs = missing.map(function (m) {
          if (m === 'chrome') return t('health.missingChrome');
          if (m === 'ffmpeg') return t('health.missingFfmpeg');
          if (m === 'encoder') return t('health.missingEncoder');
          return m;
        });
        els.systemBanner.innerHTML = '';
        els.systemBanner.appendChild(icon('i-alert', 'system-banner__icon'));
        var div = el('div', 'system-banner__body');
        div.appendChild(el('strong', null, t('health.title')));
        div.appendChild(el('p', null, msgs.join(' ') + ' ' + t('health.detail')));
        els.systemBanner.appendChild(div);
        els.systemBanner.hidden = false;
      } else {
        els.systemBanner.hidden = true;
      }
      var path = h.outputDir || 'outputs';
      els.outputInfo.textContent = t('export.note') + ' ' + t('common.output', { path: path });
      updateRenderButtons();
    }).catch(function () {
      els.systemBanner.hidden = true;
      updateRenderButtons();
    });
  }

  /* ------------------------------------------------------- footer & chip */

  function updateFooter() {
    var title = (state.title || '').trim();
    if (!title && state.names.length === 2) title = state.names.join(' × ');
    els.footTitle.textContent = title || 'TextToMe';
    els.footSub.textContent =
      t('footer.summary', { theme: themeName(state.theme), layout: layoutName(state.layout) }) + ' · ' +
      t('footer.duration', { duration: Timeline.formatVideoTime(state.duration) }) + ' · ' +
      t('footer.quality');
  }

  function updatePreviewChip() {
    els.previewChip.textContent =
      themeName(state.theme) + ' · ' + layoutName(state.layout) + ' · ' + t('preview.badge');
  }

  /* ----------------------------------------------------------- language */

  function setLang(lang) {
    if (lang !== 'ru' && lang !== 'en') return;
    if (lang === state.lang) return;
    var old = state.lang;
    // Swap sample content when it has not been touched.
    if (state.rawText === K.SAMPLES[old].text) state.rawText = K.SAMPLES[lang].text;
    if (state.title === K.SAMPLES[old].title) state.title = K.SAMPLES[lang].title;
    state.lang = lang;

    applyStaticI18n();
    els.rawText.value = state.rawText;
    els.titleInput.value = state.title;
    parseScript();
    renderThemeGrid();
    renderLayoutGrid();
    renderSideSwitch();
    renderPresetList();
    renderTimingPane();
    updateStyleSelection();
    remountScene({});
    lastJobSig = '';
    renderJobs();
    refreshHealth();
    save();
  }

  /* -------------------------------------------------------------- files */

  function loadFile(file) {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      toast(t('script.fileTooBig'), 'error');
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      state.rawText = String(reader.result || '');
      els.rawText.value = state.rawText;
      parseScript();
      renderTimingPane();
      remountScene({ resetTime: true, autoplay: !prefersReducedMotion() });
      updateFooter();
      updatePreviewChip();
    };
    reader.onerror = function () { toast(t('script.fileError'), 'error'); };
    reader.readAsText(file);
  }

  /* -------------------------------------------------------------- events */

  function bindEvents() {
    // Tabs
    $$('.tab').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
    });

    // Language
    $$('.lang-btn').forEach(function (b) {
      b.addEventListener('click', function () { setLang(b.getAttribute('data-lang')); });
    });

    // Help dialog
    els.helpBtn.addEventListener('click', function () { els.helpDialog.showModal(); });
    els.helpClose.addEventListener('click', function () { els.helpDialog.close(); });
    els.helpOk.addEventListener('click', function () { els.helpDialog.close(); });
    els.helpDialog.addEventListener('click', function (e) {
      if (e.target === els.helpDialog) els.helpDialog.close();
    });

    // Video dialog
    els.videoClose.addEventListener('click', function () { els.videoDialog.close(); });
    els.videoDialog.addEventListener('close', function () {
      els.modalVideo.pause();
      els.modalVideo.removeAttribute('src');
      els.modalVideo.load();
    });
    els.videoDialog.addEventListener('click', function (e) {
      if (e.target === els.videoDialog) els.videoDialog.close();
    });

    // Script pane
    els.rawText.addEventListener('input', function () {
      state.rawText = els.rawText.value;
      window.clearTimeout(parseTimer);
      parseTimer = window.setTimeout(function () {
        parseScript();
        renderTimingPane();
        remountScene({});
      }, 160);
    });

    els.exampleBtn.addEventListener('click', function () {
      var sample = K.SAMPLES[state.lang];
      if (state.rawText.trim() && state.rawText !== sample.text) {
        if (!window.confirm(t('script.confirmExample'))) return;
      }
      state.rawText = sample.text;
      state.title = sample.title;
      els.rawText.value = state.rawText;
      els.titleInput.value = state.title;
      parseScript();
      renderTimingPane();
      remountScene({ resetTime: true, autoplay: !prefersReducedMotion() });
      updateFooter();
      updatePreviewChip();
    });

    els.clearBtn.addEventListener('click', function () {
      if (!state.rawText.trim()) return;
      if (!window.confirm(t('script.confirmClear'))) return;
      state.rawText = '';
      state.title = '';
      state.messages = [];
      els.rawText.value = '';
      els.titleInput.value = '';
      parseScript();
      renderTimingPane();
      remountScene({ resetTime: true });
      updateFooter();
      updatePreviewChip();
    });

    els.dropzone.addEventListener('click', function () { els.fileInput.click(); });
    els.dropzone.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        els.fileInput.click();
      }
    });
    els.fileInput.addEventListener('change', function () {
      if (els.fileInput.files && els.fileInput.files[0]) loadFile(els.fileInput.files[0]);
      els.fileInput.value = '';
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      els.dropzone.addEventListener(ev, function (e) {
        e.preventDefault();
        els.dropzone.classList.add('is-over');
      });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      els.dropzone.addEventListener(ev, function (e) {
        e.preventDefault();
        els.dropzone.classList.remove('is-over');
      });
    });
    els.dropzone.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        loadFile(e.dataTransfer.files[0]);
      }
    });

    // Timing pane
    els.startTime.addEventListener('change', function () {
      var parts = els.startTime.value.split(':');
      if (parts.length === 2) {
        state.startMinutes = (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0);
        refreshTimingClocks();
        updateTotals();
        remountScene({});
        save();
      }
    });
    els.speedSelect.addEventListener('change', function () {
      state.speed = parseFloat(els.speedSelect.value) || 1;
      remountScene({});
      save();
    });
    els.timingList.addEventListener('input', onTimingInput);
    els.timingList.addEventListener('change', onTimingInput);

    // Style pane
    els.themeGrid.addEventListener('click', function (e) {
      var card = e.target.closest ? e.target.closest('.theme-card') : null;
      if (!card) return;
      state.theme = card.dataset.theme;
      updateStyleSelection();
      remountScene({ resetTime: true, autoplay: !prefersReducedMotion() });
      save();
    });
    els.layoutGrid.addEventListener('click', function (e) {
      var card = e.target.closest ? e.target.closest('.layout-card') : null;
      if (!card) return;
      state.layout = card.dataset.layout;
      updateStyleSelection();
      remountScene({ resetTime: true, autoplay: !prefersReducedMotion() });
      save();
    });
    els.titleInput.addEventListener('input', function () {
      state.title = els.titleInput.value.slice(0, 80);
      els.titleCounter.textContent = state.title.length + '/80';
      remountScene({});
      save();
    });
    els.sideSwitch.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.side-btn') : null;
      if (!b) return;
      var ix = parseInt(b.dataset.side, 10);
      if (ix === state.rightIndex) return;
      state.rightIndex = ix;
      renderSideSwitch();
      renderTimingPane();
      remountScene({});
      save();
    });
    els.showTimeToggle.addEventListener('change', function () {
      state.showTimestamps = els.showTimeToggle.checked;
      remountScene({});
      save();
    });

    // Export pane
    els.presetList.addEventListener('click', function (e) {
      var card = e.target.closest ? e.target.closest('.preset-card') : null;
      if (!card) return;
      state.preset = card.dataset.preset;
      updatePresetSelection();
      save();
    });
    els.renderBtn.addEventListener('click', function () { startRender(); });
    els.quickRenderBtn.addEventListener('click', function () {
      startRender([{ theme: state.theme, layout: state.layout }]);
    });
    els.jobsList.addEventListener('click', function (e) {
      var watch = e.target.closest ? e.target.closest('[data-action="watch"]') : null;
      if (watch) {
        var job = findJob(watch.dataset.jobId);
        var item = job && job.items ? job.items[parseInt(watch.dataset.itemIndex, 10)] : null;
        if (job && item) openVideoModal(job, item);
        return;
      }
      var cancel = e.target.closest ? e.target.closest('[data-action="cancel"]') : null;
      if (cancel) {
        var card = cancel.closest('.job-card');
        if (card) cancelJob(card.dataset.jobId);
      }
    });

    // Playback
    els.playBtn.addEventListener('click', function () { setPlaying(!state.playing); });
    els.replayBtn.addEventListener('click', function () {
      state.currentTime = 0;
      window.ChatScene.seek(0);
      renderTimeUI();
      setPlaying(true);
    });
    els.scrubber.addEventListener('input', function () {
      state.currentTime = parseFloat(els.scrubber.value) || 0;
      window.ChatScene.seek(state.currentTime);
      renderTimeUI();
    });

    // Resize
    if (window.ResizeObserver) {
      new window.ResizeObserver(fitPreview).observe(els.stageViewport);
    }
    window.addEventListener('resize', fitPreview);
  }

  /* ------------------------------------------------------------ elements */

  function cacheEls() {
    [
      'systemBanner', 'rawText', 'fileInput', 'dropzone', 'exampleBtn', 'clearBtn',
      'parseSummary', 'summaryMeta', 'summaryNames', 'parseError', 'parseErrorText', 'formatHelp',
      'startTime', 'speedSelect', 'logicalTotal', 'videoTotal', 'timingList', 'timingCount',
      'themeGrid', 'layoutGrid', 'layoutDesc', 'titleInput', 'titleCounter', 'sideSwitch', 'showTimeToggle',
      'presetList', 'renderBtn', 'outputInfo', 'jobsEmpty', 'jobsList',
      'footTitle', 'footSub', 'quickRenderBtn',
      'previewChip', 'stageViewport', 'stageBox', 'previewCanvas', 'previewHost',
      'playBtn', 'playIconUse', 'replayBtn', 'timeNow', 'scrubber', 'timeTotal',
      'videoDialog', 'modalVideo', 'videoClose', 'modalTitle', 'modalMeta', 'modalDownload',
      'helpDialog', 'helpClose', 'helpOk', 'toasts', 'panelBody', 'helpBtn'
    ].forEach(function (id) {
      els[id] = document.getElementById(id);
    });
  }

  /* ---------------------------------------------------------------- init */

  function init() {
    cacheEls();
    var hadSaved = loadSaved();
    if (!hadSaved) {
      state.lang = 'ru';
      state.rawText = K.SAMPLES.ru.text;
      state.title = K.SAMPLES.ru.title;
    }

    applyStaticI18n();
    els.rawText.value = state.rawText;
    els.titleInput.value = state.title;
    els.startTime.value = minutesToTimeString(state.startMinutes);
    els.speedSelect.value = String(state.speed);
    els.showTimeToggle.checked = state.showTimestamps;

    parseScript();
    renderThemeGrid();
    renderLayoutGrid();
    renderSideSwitch();
    renderPresetList();
    renderTimingPane();
    updateStyleSelection();
    remountScene({ autoplay: !prefersReducedMotion() });
    updateFooter();
    updatePreviewChip();
    refreshHealth();
    fetchJobs();
    bindEvents();

    if (window.ResizeObserver) {
      new window.ResizeObserver(fitPreview).observe(els.stageViewport);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
