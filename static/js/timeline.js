(function (root, factory) {
  var api = factory();
  root.TextToMe = Object.assign(root.TextToMe || {}, api);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function num(v, fallback) {
    var n = Number(v);
    return isFinite(n) ? n : (fallback || 0);
  }

  /**
   * Turns logical delays into a screen timeline.
   * Logical delays are displayed in the chat; long waits are compressed
   * into short pauses with a typing indicator (the video stays watchable).
   */
  function compute(messages, speed) {
    var list = Array.isArray(messages) ? messages : [];
    var sp = clamp(num(speed, 1), 0.55, 2.2);
    var n = list.length;
    var appear = [];
    var typingStart = [];
    var sepAt = [];
    if (!n) {
      return { appear: [], typingStart: [], sepAt: [], duration: 0, hold: 0, speed: sp, dateAt: 0 };
    }
    var intro = 0.95 / sp;
    appear[0] = intro;
    sepAt[0] = null;
    typingStart[0] = Math.max(0.28 / sp, appear[0] - 0.62 / sp);
    for (var i = 1; i < n; i++) {
      var d = Math.max(0, num(list[i] && list[i].delay, 0));
      var prevText = String((list[i - 1] && list[i - 1].text) || '');
      var prevLen = prevText.length;
      var gap = (1.5 + 0.48 * Math.log10(1 + d / 60) + Math.min(0.45, prevLen * 0.008)) / sp;
      gap = Math.max(gap, 1.02);
      appear[i] = appear[i - 1] + gap;
      var lead = Math.min(1.05 / sp, gap * 0.68);
      typingStart[i] = Math.max(appear[i - 1] + 0.18 / sp, appear[i] - lead);
      sepAt[i] = d > 0 ? appear[i - 1] + Math.min(0.3 / sp, gap * 0.22) : null;
    }
    var lastText = String((list[n - 1] && list[n - 1].text) || '');
    var hold = (2.25 + Math.min(2.2, lastText.length * 0.025)) / sp;
    return {
      appear: appear,
      typingStart: typingStart,
      sepAt: sepAt,
      duration: appear[n - 1] + hold,
      hold: hold,
      speed: sp,
      dateAt: 0.28 / sp
    };
  }

  function logicalTimes(messages, startMinutes) {
    var start = Math.max(0, Math.floor(num(startMinutes, 0))) * 60;
    var times = [];
    var t = start;
    for (var i = 0; i < (messages || []).length; i++) {
      if (i > 0) t += Math.max(0, num(messages[i].delay, 0));
      times.push(t);
    }
    return { start: start, times: times, total: messages && messages.length ? t - start : 0 };
  }

  function formatClock(secondsOfDay) {
    var total = Math.floor(num(secondsOfDay, 0));
    var minutes = Math.floor(total / 60);
    minutes = ((minutes % 1440) + 1440) % 1440;
    var hh = Math.floor(minutes / 60);
    var mm = minutes % 60;
    return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
  }

  var UNITS = {
    ru: [['д', 86400], ['ч', 3600], ['мин', 60], ['сек', 1]],
    en: [['d', 86400], ['hr', 3600], ['min', 60], ['sec', 1]]
  };

  /**
   * "5 мин", "1 мин 30 сек", "1 ч 5 мин", "2 д 1 ч".
   * Keeps the two largest non-zero units, which is plenty for a chat video.
   */
  function formatSpan(seconds, lang) {
    var s = Math.round(Math.abs(num(seconds, 0)));
    if (!s) return lang === 'en' ? '0 sec' : '0 сек';
    var units = UNITS[lang === 'en' ? 'en' : 'ru'];
    var parts = [];
    for (var i = 0; i < units.length; i++) {
      var value = Math.floor(s / units[i][1]);
      if (value > 0) {
        parts.push(value + ' ' + units[i][0]);
        s -= value * units[i][1];
        if (parts.length === 2) break;
      }
    }
    return parts.join(' ') || (lang === 'en' ? '0 sec' : '0 сек');
  }

  function formatVideoTime(seconds) {
    var s = Math.max(0, Math.floor(num(seconds, 0)));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    if (h > 0) return h + ':' + (m < 10 ? '0' : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
    return m + ':' + (sec < 10 ? '0' : '') + sec;
  }

  function formatSize(bytes) {
    var b = Math.max(0, num(bytes, 0));
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(0) + ' KB';
    return (b / (1024 * 1024)).toFixed(1) + ' MB';
  }

  return {
    Timeline: {
      compute: compute,
      logicalTimes: logicalTimes,
      formatClock: formatClock,
      formatSpan: formatSpan,
      formatVideoTime: formatVideoTime,
      formatSize: formatSize,
      clamp: clamp
    }
  };
});
