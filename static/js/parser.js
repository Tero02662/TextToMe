(function (root, factory) {
  var api = factory();
  root.TextToMe = Object.assign(root.TextToMe || {}, api);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DEFAULTS = {
    defaultDelay: 30,
    maxMessages: 200,
    maxMessageLength: 500,
    maxNameLength: 28,
    maxDelay: 7 * 86400
  };

  var UNITS = {
    s: ['s', 'sec', 'secs', 'second', 'seconds', 'с', 'сек', 'секунда', 'секунды', 'секунд'],
    m: ['m', 'min', 'mins', 'minute', 'minutes', 'м', 'мин', 'минута', 'минуты', 'минут'],
    h: ['h', 'hr', 'hrs', 'hour', 'hours', 'ч', 'час', 'часа', 'часов'],
    d: ['d', 'day', 'days', 'д', 'день', 'дня', 'дней']
  };
  var MULT = { s: 1, m: 60, h: 3600, d: 86400 };

  function unitKind(word) {
    var w = String(word || '').toLowerCase();
    for (var kind in UNITS) {
      if (UNITS[kind].indexOf(w) !== -1) return kind;
    }
    return null;
  }

  /**
   * Parses strings like "2 мин", "1m 30s", "45", "2 часа 5 минут".
   * Returns seconds (number) or null when the string isn't a duration.
   */
  function parseDuration(raw) {
    if (typeof raw !== 'string') return null;
    var s = raw.trim().toLowerCase().replace(/\u00a0/g, ' ');
    if (!s) return null;
    s = s.replace(/(^|\s)(?:и|and)(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
    var re = /(\d+(?:[.,]\d+)?)\s*([a-zа-яё]+)?/gi;
    var total = 0;
    var matched = false;
    var last = 0;
    var m;
    while ((m = re.exec(s)) !== null) {
      var between = s.slice(last, m.index).trim();
      if (between) return null;
      last = re.lastIndex;
      var num = parseFloat(m[1].replace(',', '.'));
      if (!isFinite(num) || num < 0) return null;
      var unit = m[2];
      var kind = 's';
      if (unit) {
        kind = unitKind(unit);
        if (!kind) return null;
      }
      total += num * MULT[kind];
      matched = true;
    }
    if (s.slice(last).trim() !== '') return null;
    if (!matched) return null;
    if (total > DEFAULTS.maxDelay) total = DEFAULTS.maxDelay;
    return Math.round(total);
  }

  function makeError(key, params) {
    return { ok: false, error: { key: key, params: params || {} } };
  }

  function parseTranscript(text, options) {
    var opts = Object.assign({}, DEFAULTS, options || {});
    var source = typeof text === 'string' ? text : '';
    source = source.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
    var lines = source.split('\n');
    var messages = [];
    var names = [];
    var nameIndex = Object.create(null);

    function fail(key, params) {
      return makeError(key, params);
    }

    function appendToLast(addition, lineNo) {
      var lastMsg = messages[messages.length - 1];
      var next = lastMsg.text ? lastMsg.text + '\n' + addition : addition;
      if (next.length > opts.maxMessageLength) {
        return fail('parse.messageTooLong', { line: lineNo, max: opts.maxMessageLength });
      }
      lastMsg.text = next;
      return null;
    }

    for (var i = 0; i < lines.length; i++) {
      var raw = lines[i];
      var lineNo = i + 1;
      var trimmed = raw.trim();
      if (!trimmed) continue;
      if (trimmed.indexOf('//') === 0) continue;

      var indented = /^[ \t]/.test(raw);
      var colon = trimmed.indexOf(':');

      // Indented lines and lines without a colon continue the previous bubble.
      if (colon === -1) {
        if (!messages.length) return fail('parse.lineNoColon', { line: lineNo });
        var noColonErr = appendToLast(trimmed, lineNo);
        if (noColonErr) return noColonErr;
        continue;
      }
      if (indented && messages.length) {
        var indentedErr = appendToLast(trimmed, lineNo);
        if (indentedErr) return indentedErr;
        continue;
      }

      var left = trimmed.slice(0, colon).trim();
      var body = trimmed.slice(colon + 1).trim();
      var delay = null;

      // "Name [2 min]: text"
      var leftMatch = left.match(/^(.*?)\s*\[([^\]]+)\]\s*$/);
      if (leftMatch) {
        var leftDuration = parseDuration(leftMatch[2]);
        if (leftDuration !== null) {
          left = leftMatch[1].trim();
          delay = leftDuration;
        }
      }

      var name = left.replace(/\s+/g, ' ').trim();

      // Heuristic: a very long "name" before a colon is most likely a
      // continuation line that happens to contain a colon.
      if (name.length > opts.maxNameLength) {
        if (!messages.length) return fail('parse.lineNoColon', { line: lineNo });
        var longErr = appendToLast(trimmed, lineNo);
        if (longErr) return longErr;
        continue;
      }
      if (!name) return fail('parse.lineNoColon', { line: lineNo });

      // "Name: text [2 min]" (only when there wasn't a delay after the name)
      if (delay === null && body) {
        var tailMatch = body.match(/^(.*?)\s*\[([^\]]+)\]\s*$/s);
        if (tailMatch) {
          var tailDuration = parseDuration(tailMatch[2]);
          if (tailDuration !== null && tailMatch[1].trim()) {
            body = tailMatch[1].trim();
            delay = tailDuration;
          }
        }
      }

      if (!body) return fail('parse.emptyMessage', { line: lineNo });
      if (body.length > opts.maxMessageLength) {
        return fail('parse.messageTooLong', { line: lineNo, max: opts.maxMessageLength });
      }

      var key = name.toLocaleLowerCase();
      var who = nameIndex[key];
      if (who === undefined) {
        who = names.length;
        names.push(name);
        nameIndex[key] = who;
      }

      if (messages.length >= opts.maxMessages) {
        return fail('parse.tooManyMessages', { max: opts.maxMessages });
      }

      // The very first message always appears at the start time.
      messages.push({
        who: who,
        name: name,
        text: body,
        delay: messages.length === 0 ? 0 : (delay === null ? opts.defaultDelay : delay)
      });
    }

    if (!messages.length) return fail('parse.noMessages');
    if (names.length > 2) return fail('parse.tooManySpeakers', { names: names.join(', ') });
    if (names.length < 2) return fail('parse.oneSpeaker', { name: names[0] || '' });

    return { ok: true, names: names, messages: messages };
  }

  return {
    Parser: {
      parse: parseTranscript,
      parseDuration: parseDuration,
      DEFAULTS: DEFAULTS
    }
  };
});
