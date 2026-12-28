(function (root) {
  'use strict';

  var TextToMe = root.TextToMe || {};
  var t = TextToMe.t;
  var Timeline = TextToMe.Timeline;

  var ICONS = {
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7A2 2 0 0 1 22 16.9z"/></svg>',
    video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 2.5L10.8 13.2"/><path d="M21.5 2.5l-6.8 19-3.9-8.3-8.3-3.9 19-6.8z"/></svg>',
    checks: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 12.5l4.2 4.2L13 8"/><path d="M9.5 12.5l4.2 4.2L21 8"/></svg>'
  };

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function icon(name, extraClass) {
    var span = el('span', 'cs-icon' + (extraClass ? ' ' + extraClass : ''));
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = ICONS[name] || '';
    return span;
  }

  function initials(name) {
    var text = String(name || '').trim();
    if (!text) return '?';
    var parts = text.split(/\s+/).filter(Boolean);
    var out = '';
    for (var i = 0; i < parts.length && out.length < 2; i++) {
      var chars = Array.from(parts[i]).filter(function (ch) { return /[\p{L}\p{N}]/u.test(ch); });
      if (chars.length) out += chars[0].toUpperCase();
    }
    if (!out) {
      var raw = Array.from(text).filter(function (ch) { return /\S/.test(ch); }).slice(0, 2).join('');
      out = raw.toUpperCase() || '?';
    }
    return out;
  }

  function avatar(name, side, extraClass) {
    var node = el('div', 'cs-avatar cs-avatar--' + side + (extraClass ? ' ' + extraClass : ''));
    node.setAttribute('aria-hidden', 'true');
    node.appendChild(el('span', null, initials(name)));
    return node;
  }

  function reveal(node, delay, duration) {
    node.classList.add('cs-reveal');
    node.dataset.revealDelay = String(delay == null ? 0.05 : delay);
    node.dataset.revealDur = String(duration == null ? 0.5 : duration);
    return node;
  }

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function easeOutCubic(p) { return 1 - Math.pow(1 - p, 3); }

  function titleLength(title) { return Array.from(String(title || '')).length; }

  function buildPhoneStatus(state) {
    var status = el('div', 'cs-phone-status');
    var time = el('span', 'cs-phone-time', Timeline.formatClock(state.logical.times[0] || 0));
    var signals = el('span', 'cs-phone-signals');
    signals.innerHTML = '<i class="cs-phone-bars"><b></b><b></b><b></b><b></b></i><i class="cs-phone-battery"><b></b></i>';
    status.append(time, signals);
    return status;
  }

  function buildChat(state) {
    var cfg = state.config;
    var timing = state.timing;
    var lang = state.lang;
    var texts = state.texts;
    var left = cfg.participants.left;
    var right = cfg.participants.right;
    var msgs = state.messages;

    var chat = el('div', 'cs-chat');
    chat.dataset.theme = cfg.theme;

    var head = el('header', 'cs-chat-head');
    head.appendChild(avatar(left.name, 'left', 'cs-avatar--header'));
    var idBox = el('div', 'cs-chat-id');
    idBox.appendChild(el('div', 'cs-chat-name', left.name));
    var status = el('div', 'cs-chat-status');
    status.appendChild(el('i', 'cs-status-dot'));
    var statusText = el('span', 'cs-status-text', texts.online);
    status.appendChild(statusText);
    idBox.appendChild(status);
    head.appendChild(idBox);

    var tools = el('div', 'cs-chat-tools');
    tools.append(icon('phone'), icon('video'), icon('more'));
    head.appendChild(tools);
    chat.appendChild(head);

    var body = el('div', 'cs-chat-body');
    var messagesEl = el('div', 'cs-messages');

    var dateEl = el('div', 'cs-date');
    dateEl.appendChild(el('span', null, texts.today));
    messagesEl.appendChild(dateEl);

    var msgRows = [];
    var sepEls = [];
    var typingRows = [];
    var typingDots = [];
    var sepTimes = [];
    var typingStarts = [];

    for (var i = 0; i < msgs.length; i++) {
      var msg = msgs[i];
      var side = msg.side;

      if (i > 0) {
        if (msg.delay > 0) {
          var sep = el('div', 'cs-sep');
          sep.appendChild(el('span', 'cs-sep-pill', Timeline.formatSpan(msg.delay, lang)));
          sep.style.display = 'none';
          messagesEl.appendChild(sep);
          sepEls[i] = sep;
          sepTimes[i] = timing.sepAt[i];
        } else {
          sepEls[i] = null;
          sepTimes[i] = null;
        }
      } else {
        sepEls[i] = null;
        sepTimes[i] = null;
      }

      var typingRow = el('div', 'cs-typing-row cs-typing-row--' + side);
      typingRow.dataset.typing = String(i);
      var typingBubble = el('div', 'cs-typing-bubble');
      var dots = [];
      for (var d = 0; d < 3; d++) {
        var dot = el('i', 'cs-typing-dot');
        typingBubble.appendChild(dot);
        dots.push(dot);
      }
      typingRow.appendChild(typingBubble);
      typingRow.style.display = 'none';
      messagesEl.appendChild(typingRow);
      typingRows[i] = typingRow;
      typingDots[i] = dots;
      typingStarts[i] = timing.typingStart[i];

      var row = el('div', 'cs-msg cs-msg--' + side);
      row.dataset.msg = String(i);
      row.style.display = 'none';
      var bubble = el('div', 'cs-bubble');
      bubble.appendChild(el('div', 'cs-text', msg.text));

      var meta = el('div', 'cs-meta');
      if (cfg.showTimestamps) {
        meta.appendChild(el('span', 'cs-time', state.clockTimes[i]));
      }
      if (side === 'right') meta.appendChild(icon('checks', 'cs-icon--checks'));
      if (meta.childNodes.length) bubble.appendChild(meta);

      row.appendChild(bubble);
      messagesEl.appendChild(row);
      msgRows[i] = row;
    }

    body.appendChild(messagesEl);
    chat.appendChild(body);

    var composer = el('footer', 'cs-chat-composer');
    composer.appendChild(icon('plus', 'cs-composer-plus'));
    var field = el('div', 'cs-composer-field');
    field.appendChild(el('span', 'cs-composer-ph', texts.composer));
    composer.appendChild(field);
    var send = el('span', 'cs-composer-send');
    send.appendChild(icon('send'));
    composer.appendChild(send);
    chat.appendChild(composer);

    return {
      node: chat,
      head: head,
      status: status,
      statusText: statusText,
      body: body,
      messagesEl: messagesEl,
      dateEl: dateEl,
      msgRows: msgRows,
      sepEls: sepEls,
      sepTimes: sepTimes,
      typingRows: typingRows,
      typingDots: typingDots,
      typingStarts: typingStarts
    };
  }

  function bylineBuilder(state) {
    var byline = el('div', 'cs-byline');
    var left = el('span', 'cs-person-inline');
    left.append(avatar(state.left.name, 'left'), el('span', null, state.left.name));
    var right = el('span', 'cs-person-inline');
    right.append(avatar(state.right.name, 'right'), el('span', null, state.right.name));
    byline.append(left, el('span', 'cs-byline-sep', '×'), right);
    return byline;
  }

  function statsData(state) {
    return {
      total: state.messages.length,
      span: Timeline.formatSpan(state.logical.total, state.lang),
      leftCount: state.leftCount,
      rightCount: state.rightCount
    };
  }

  function layoutStory(state) {
    var layout = el('div', 'cs-layout cs-layout--story');
    var block = el('header', 'cs-titleblock');
    var eyebrow = reveal(el('span', 'cs-eyebrow', state.texts.eyebrow), 0.02, 0.45);
    var title = reveal(el('h1', 'cs-title', state.title), 0.07, 0.5);
    var byline = reveal(bylineBuilder(state), 0.14, 0.45);
    block.append(eyebrow, title, byline);
    var chat = buildChat(state);
    reveal(chat.node, 0.2, 0.52);
    layout.append(block, chat.node);
    return { node: layout, chat: chat };
  }

  function layoutMockup(state) {
    var layout = el('div', 'cs-layout cs-layout--mockup');
    var block = el('header', 'cs-titleblock cs-titleblock--center');
    var eyebrow = reveal(el('span', 'cs-eyebrow', state.texts.eyebrow), 0.02, 0.45);
    var title = reveal(el('h1', 'cs-title', state.title), 0.07, 0.5);
    var byline = reveal(bylineBuilder(state), 0.14, 0.45);
    block.append(eyebrow, title, byline);

    var stage = el('div', 'cs-phone-stage');
    reveal(stage, 0.18, 0.55);
    var phone = el('div', 'cs-phone');
    phone.appendChild(el('div', 'cs-phone-notch'));
    var screen = el('div', 'cs-phone-screen');
    screen.appendChild(buildPhoneStatus(state));
    var chat = buildChat(state);
    screen.appendChild(chat.node);
    phone.appendChild(screen);
    stage.appendChild(phone);
    layout.append(block, stage);
    return { node: layout, chat: chat };
  }

  function pairBuilder(state) {
    var pair = el('div', 'cs-pair');
    [['left', state.left], ['right', state.right]].forEach(function (entry) {
      var line = el('div', 'cs-pair-line');
      line.append(avatar(entry[1].name, entry[0], 'cs-avatar--pair'), el('span', null, entry[1].name));
      pair.appendChild(line);
    });
    return pair;
  }

  function layoutSquare(state) {
    var layout = el('div', 'cs-layout cs-layout--square');
    var block = el('header', 'cs-titleblock cs-titleblock--row');
    var leftBox = el('div', 'cs-title-left');
    leftBox.append(
      reveal(el('span', 'cs-eyebrow', state.texts.eyebrow), 0.02, 0.45),
      reveal(el('h1', 'cs-title', state.title), 0.07, 0.5)
    );
    block.append(leftBox, reveal(pairBuilder(state), 0.13, 0.45));
    var chat = buildChat(state);
    reveal(chat.node, 0.2, 0.52);
    layout.append(block, chat.node);
    return { node: layout, chat: chat };
  }

  function layoutPost(state) {
    var layout = el('div', 'cs-layout cs-layout--post');
    var block = el('header', 'cs-titleblock cs-titleblock--post');
    var top = el('div', 'cs-post-top');
    top.append(
      reveal(el('span', 'cs-eyebrow', state.texts.eyebrow), 0.02, 0.45),
      reveal(el('span', 'cs-post-names', state.left.name + ' × ' + state.right.name), 0.05, 0.45)
    );
    var title = reveal(el('h1', 'cs-title', state.title), 0.08, 0.52);
    var rule = reveal(el('div', 'cs-post-rule'), 0.12, 0.45);
    block.append(top, title, rule);
    var chat = buildChat(state);
    reveal(chat.node, 0.2, 0.52);
    layout.append(block, chat.node);
    return { node: layout, chat: chat };
  }

  function profilePerson(name, side, count, lang) {
    var card = el('div', 'cs-person');
    card.appendChild(avatar(name, side, 'cs-avatar--person'));
    var info = el('div', 'cs-person-info');
    info.appendChild(el('div', 'cs-person-name', name));
    info.appendChild(el('div', 'cs-person-count', t(lang, 'scene.messagesCount', { n: count })));
    card.appendChild(info);
    return card;
  }

  function layoutWide(state) {
    var stats = statsData(state);
    var layout = el('div', 'cs-layout cs-layout--wide');
    var profile = el('aside', 'cs-profile');
    reveal(profile, 0.03, 0.55);
    var inner = el('div', 'cs-profile-inner');
    inner.appendChild(reveal(el('span', 'cs-eyebrow', state.texts.eyebrow), 0.04, 0.45));
    inner.appendChild(reveal(el('h1', 'cs-title', state.title), 0.08, 0.52));
    inner.appendChild(reveal(el('div', 'cs-profile-names', state.left.name + ' × ' + state.right.name), 0.12, 0.45));

    var people = el('div', 'cs-people');
    people.append(
      profilePerson(state.left.name, 'left', stats.leftCount, state.lang),
      profilePerson(state.right.name, 'right', stats.rightCount, state.lang)
    );
    inner.appendChild(reveal(people, 0.15, 0.48));

    var numbers = el('div', 'cs-stats');
    var s1 = el('div', 'cs-stat');
    s1.appendChild(el('div', 'cs-stat-label', t(state.lang, 'scene.messagesShort')));
    s1.appendChild(el('div', 'cs-stat-value', String(stats.total)));
    var s2 = el('div', 'cs-stat');
    s2.appendChild(el('div', 'cs-stat-label', t(state.lang, 'scene.inChat')));
    s2.appendChild(el('div', 'cs-stat-value', stats.span));
    numbers.append(s1, s2);
    inner.appendChild(reveal(numbers, 0.18, 0.48));
    profile.appendChild(inner);

    var chat = buildChat(state);
    reveal(chat.node, 0.2, 0.52);
    layout.append(profile, chat.node);
    return { node: layout, chat: chat };
  }

  function splitSide(state, side, name, count, delay) {
    var person = el('aside', 'cs-split-side cs-split-side--' + side);
    reveal(person, delay, 0.55);
    var ghost = el('div', 'cs-split-ghost', initials(name).slice(0, 1));
    ghost.setAttribute('aria-hidden', 'true');
    var box = el('div', 'cs-split-person');
    box.appendChild(avatar(name, side, 'cs-avatar--hero'));
    box.appendChild(el('div', 'cs-split-name', name));
    box.appendChild(el('div', 'cs-split-count', t(state.lang, 'scene.messagesCount', { n: count })));
    var online = el('div', 'cs-split-online');
    online.append(el('i', 'cs-status-dot'), el('span', null, state.texts.online));
    box.appendChild(online);
    person.append(ghost, box);
    return person;
  }

  function layoutSplit(state) {
    var stats = statsData(state);
    var layout = el('div', 'cs-layout cs-layout--split');
    var leftSide = splitSide(state, 'left', state.left.name, stats.leftCount, 0.03);
    var rightSide = splitSide(state, 'right', state.right.name, stats.rightCount, 0.08);

    var center = el('div', 'cs-split-center');
    var block = el('header', 'cs-split-head');
    block.appendChild(reveal(el('span', 'cs-eyebrow', state.texts.eyebrow), 0.05, 0.45));
    block.appendChild(reveal(el('h1', 'cs-title', state.title), 0.09, 0.5));
    var chat = buildChat(state);
    reveal(chat.node, 0.2, 0.52);
    center.append(block, chat.node);
    layout.append(leftSide, center, rightSide);
    return { node: layout, chat: chat };
  }

  var sceneState = null;

  function mount(host, config) {
    if (!host) throw new Error('ChatScene.mount: host element is required');
    var lang = config.uiLang === 'en' ? 'en' : 'ru';
    var messages = (config.messages || []).map(function (m, i) {
      return {
        side: m.side === 'right' ? 'right' : 'left',
        text: String(m.text == null ? '' : m.text),
        delay: i === 0 ? 0 : Math.max(0, Number(m.delay) || 0)
      };
    });
    var speed = Timeline.clamp(Number(config.speed) || 1, 0.55, 2.2);
    var timing = Timeline.compute(messages, speed);
    var logical = Timeline.logicalTimes(messages, config.startMinutes);
    var left = { name: String((config.participants && config.participants.left && config.participants.left.name) || 'A').trim() || 'A' };
    var right = { name: String((config.participants && config.participants.right && config.participants.right.name) || 'B').trim() || 'B' };
    var autoTitle = left.name + ' × ' + right.name;
    var title = String(config.title || '').trim() || autoTitle;
    var layoutId = config.layout && TextToMe.LAYOUTS[config.layout] ? config.layout : 'story';
    var themeId = config.theme && TextToMe.THEMES[config.theme] ? config.theme : 'midnight';

    var state = {
      config: Object.assign({}, config, { theme: themeId, layout: layoutId, showTimestamps: config.showTimestamps !== false }),
      lang: lang,
      timing: timing,
      logical: logical,
      messages: messages,
      clockTimes: logical.times.map(function (s) { return Timeline.formatClock(s); }),
      left: left,
      right: right,
      title: title,
      autoTitle: autoTitle,
      leftCount: messages.filter(function (m) { return m.side === 'left'; }).length,
      rightCount: messages.filter(function (m) { return m.side === 'right'; }).length,
      texts: {
        today: t(lang, 'scene.today'),
        online: t(lang, 'scene.online'),
        typing: t(lang, 'scene.typing'),
        composer: t(lang, 'scene.composer'),
        eyebrow: t(lang, 'scene.eyebrow')
      }
    };

    var root = el('div', 'cs-scene');
    root.dataset.theme = themeId;
    root.dataset.layout = layoutId;
    root.dataset.lang = lang;
    var tlen = titleLength(title);
    if (tlen > 36) root.classList.add('cs-title-long');
    if (tlen > 56) root.classList.add('cs-title-xlong');

    var builders = {
      story: layoutStory,
      mockup: layoutMockup,
      square: layoutSquare,
      post: layoutPost,
      wide: layoutWide,
      split: layoutSplit
    };
    var built = builders[layoutId](state);
    root.appendChild(built.node);
    host.replaceChildren(root);

    state.root = root;
    state.chat = built.chat;
    state.reveals = Array.from(root.querySelectorAll('.cs-reveal'));
    state.statusTyping = null;
    sceneState = state;
    seek(0);

    function seek(t) {
      if (sceneState !== state) return;
      var time = Timeline.clamp(Number(t) || 0, 0, state.timing.duration);
      state.currentTime = time;
      var sp = state.timing.speed;

      for (var r = 0; r < state.reveals.length; r++) {
        var node = state.reveals[r];
        var d = (Number(node.dataset.revealDelay) || 0) / sp;
        var dur = Math.max(0.05, (Number(node.dataset.revealDur) || 0.5) / sp);
        var p = easeOutCubic(clamp((time - d) / dur, 0, 1));
        node.style.opacity = p < 1 ? String(p) : '';
        node.style.transform = p < 1 ? 'translateY(' + ((1 - p) * 26).toFixed(2) + 'px)' : '';
      }

      var chat = state.chat;
      var showDate = time >= state.timing.dateAt;
      chat.dateEl.style.display = showDate ? '' : 'none';

      var msgAnim = 0.34 / sp;
      for (var i = 0; i < state.messages.length; i++) {
        var appear = state.timing.appear[i];
        var row = chat.msgRows[i];
        if (time >= appear) {
          row.style.display = '';
          var age = time - appear;
          if (age < msgAnim) {
            var q = easeOutCubic(clamp(age / msgAnim, 0, 1));
            row.style.opacity = String(q);
            row.style.transform = 'translateY(' + ((1 - q) * 0.55).toFixed(3) + 'em) scale(' + (0.955 + 0.045 * q).toFixed(4) + ')';
          } else {
            row.style.opacity = '';
            row.style.transform = '';
          }
        } else {
          row.style.display = 'none';
          row.style.opacity = '';
          row.style.transform = '';
        }

        var sep = chat.sepEls[i];
        if (sep) {
          var sepAt = chat.sepTimes[i];
          if (sepAt != null && time >= sepAt) {
            var spAge = time - sepAt;
            var sepDur = 0.24 / sp;
            sep.style.display = '';
            sep.style.opacity = spAge < sepDur ? String(clamp(spAge / sepDur, 0, 1)) : '';
          } else {
            sep.style.display = 'none';
            sep.style.opacity = '';
          }
        }

        var typing = chat.typingRows[i];
        if (typing) {
          var ts = chat.typingStarts[i];
          var isTyping = time >= ts && time < appear;
          typing.style.display = isTyping ? '' : 'none';
          if (isTyping) {
            var dots = chat.typingDots[i];
            if (dots) {
              for (var j = 0; j < dots.length; j++) {
                var wave = Math.max(0, Math.sin((time - ts) * 8.2 + j * 0.75));
                dots[j].style.transform = 'translateY(' + (-0.26 * wave).toFixed(3) + 'em)';
              }
            }
          }
        }
      }

      // Header says "typing…" only while the contact (left side) is typing.
      var next = -1;
      for (var n = 0; n < state.messages.length; n++) {
        if (time < state.timing.appear[n]) { next = n; break; }
      }
      var leftTyping = false;
      if (next !== -1 && state.messages[next].side === 'left') {
        leftTyping = time >= state.timing.typingStart[next] && time < state.timing.appear[next];
      }
      if (state.statusTyping !== leftTyping) {
        state.statusTyping = leftTyping;
        chat.statusText.textContent = leftTyping ? state.texts.typing : state.texts.online;
        chat.status.classList.toggle('is-typing', leftTyping);
      }

      chat.body.scrollTop = chat.body.scrollHeight;
    }

    state.seekFn = seek;
    seek(0);
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () {
        if (sceneState === state) {
          state.chat.body.scrollTop = state.chat.body.scrollHeight;
          seek(state.currentTime || 0);
        }
      });
    }

    return {
      duration: timing.duration,
      hold: timing.hold,
      width: (TextToMe.LAYOUT_SIZES[layoutId] || [1080, 1920])[0],
      height: (TextToMe.LAYOUT_SIZES[layoutId] || [1080, 1920])[1],
      theme: themeId,
      layout: layoutId
    };
  }

  root.ChatScene = {
    ready: true,
    mount: mount,
    seek: function (t) {
      if (!sceneState || typeof sceneState.seekFn !== 'function') return;
      sceneState.seekFn(t);
    },
    getDuration: function () {
      return sceneState ? sceneState.timing.duration : 0;
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
