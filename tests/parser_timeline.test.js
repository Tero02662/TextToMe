/* Node unit tests for the TextToMe parser and timeline (no dependencies).
   Run with:  node tests/parser_timeline.test.js */
'use strict';

const assert = require('assert');
const path = require('path');

// The three core modules are UMD; requiring them merges into globalThis.TextToMe.
require(path.join(__dirname, '..', 'static', 'js', 'i18n.js'));
require(path.join(__dirname, '..', 'static', 'js', 'parser.js'));
require(path.join(__dirname, '..', 'static', 'js', 'timeline.js'));

const K = globalThis.TextToMe;
const Parser = K.Parser;
const Timeline = K.Timeline;

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (e) {
    failed++;
    console.log('  FAIL ' + name + '\n       ' + (e && e.message ? e.message : e));
  }
}

console.log('parser & timeline tests');

/* ------------------------------------------------------------- parseDuration */

test('parseDuration: bare number is seconds', () => {
  assert.strictEqual(Parser.parseDuration('45'), 45);
});
test('parseDuration: Russian units', () => {
  assert.strictEqual(Parser.parseDuration('2 мин'), 120);
  assert.strictEqual(Parser.parseDuration('30 сек'), 30);
  assert.strictEqual(Parser.parseDuration('2 часа'), 7200);
});
test('parseDuration: English units', () => {
  assert.strictEqual(Parser.parseDuration('2 min'), 120);
  assert.strictEqual(Parser.parseDuration('3 hr'), 10800);
});
test('parseDuration: compound', () => {
  assert.strictEqual(Parser.parseDuration('1m 30s'), 90);
  assert.strictEqual(Parser.parseDuration('2 часа 5 минут'), 2 * 3600 + 5 * 60);
});
test('parseDuration: garbage returns null', () => {
  assert.strictEqual(Parser.parseDuration('soon'), null);
  assert.strictEqual(Parser.parseDuration(''), null);
});

/* ------------------------------------------------------------------- parsing */

test('parse: simple two-speaker transcript', () => {
  const r = Parser.parse('Ann: hello\nBob: hi there');
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.names, ['Ann', 'Bob']);
  assert.strictEqual(r.messages.length, 2);
  assert.strictEqual(r.messages[0].who, 0);
  assert.strictEqual(r.messages[1].who, 1);
  assert.strictEqual(r.messages[0].text, 'hello');
});

test('parse: first message delay is forced to zero', () => {
  const r = Parser.parse('Ann: hey [5 мин]\nBob: hi');
  assert.strictEqual(r.messages[0].delay, 0);
});

test('parse: inline pause after the name', () => {
  // the first message always starts at 0, so put the pause on the second
  const r = Parser.parse('Ann: hello\nBob [2 мин]: hi');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.messages[1].delay, 120);
  assert.strictEqual(r.messages[1].text, 'hi');
});

test('parse: trailing pause in brackets', () => {
  const r = Parser.parse('Ann: hi\nBob: hello [45 сек]');
  assert.strictEqual(r.messages[1].delay, 45);
  assert.strictEqual(r.messages[1].text, 'hello');
});

test('parse: default delay when none given', () => {
  const r = Parser.parse('Ann: a\nBob: b');
  assert.strictEqual(r.messages[1].delay, Parser.DEFAULTS.defaultDelay);
});

test('parse: continuation line without colon joins previous', () => {
  const r = Parser.parse('Ann: hello\nBob: this continues\nthe same bubble');
  assert.strictEqual(r.messages.length, 2);
  assert.strictEqual(r.messages[1].text, 'this continues\nthe same bubble');
});

test('parse: comment lines are ignored', () => {
  const r = Parser.parse('// a note\nAnn: hello\nBob: hi');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.messages.length, 2);
});

test('parse: one speaker is an error', () => {
  const r = Parser.parse('Ann: hello\nAnn: again');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error.key, 'parse.oneSpeaker');
});

test('parse: three speakers is an error', () => {
  const r = Parser.parse('Ann: a\nBob: b\nCat: c');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error.key, 'parse.tooManySpeakers');
});

test('parse: empty input is an error', () => {
  const r = Parser.parse('');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error.key, 'parse.noMessages');
});

test('parse: speaker names are case-insensitive for identity', () => {
  // "Ann" and "ann" are the same person; with a third line there are 2 speakers
  const r = Parser.parse('Ann: a\nann: b\nBob: c');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.names.length, 2);
  assert.strictEqual(r.messages[0].who, r.messages[1].who); // Ann == ann
  assert.notStrictEqual(r.messages[1].who, r.messages[2].who);
});

/* ------------------------------------------------------------------ timeline */

test('logicalTimes: cumulative clock from start', () => {
  const msgs = [
    { who: 0, text: 'a', delay: 0 },
    { who: 1, text: 'b', delay: 60 },
    { who: 0, text: 'c', delay: 90 }
  ];
  const lt = Timeline.logicalTimes(msgs, 1290); // 21:30
  assert.strictEqual(lt.times[0], 1290 * 60);
  assert.strictEqual(lt.times[1], 1290 * 60 + 60);
  assert.strictEqual(lt.times[2], 1290 * 60 + 150);
  assert.strictEqual(lt.total, 150);
});

test('formatClock: zero-padded and wraps around midnight', () => {
  assert.strictEqual(Timeline.formatClock(0), '00:00');
  assert.strictEqual(Timeline.formatClock(1290 * 60), '21:30');
  assert.strictEqual(Timeline.formatClock(25 * 3600), '01:00'); // next day
});

test('formatSpan: human readable', () => {
  const s = Timeline.formatSpan(3600 + 1800, 'ru');
  assert.ok(typeof s === 'string' && s.length > 0);
  assert.ok(Timeline.formatSpan(45, 'en').length > 0);
});

test('compute: produces a positive duration and appear times', () => {
  const msgs = [
    { who: 0, text: 'a', delay: 0 },
    { who: 1, text: 'b', delay: 30 },
    { who: 0, text: 'c', delay: 120 }
  ];
  const timing = Timeline.compute(msgs, 1);
  assert.ok(timing.duration > 0);
  assert.strictEqual(timing.appear.length, 3);
  assert.ok(timing.appear[0] < timing.appear[1]);
  assert.ok(timing.appear[1] < timing.appear[2]);
});

test('compute: longer delays stretch the timeline', () => {
  const short = Timeline.compute([
    { who: 0, text: 'a', delay: 0 },
    { who: 1, text: 'b', delay: 10 }
  ], 1);
  const long = Timeline.compute([
    { who: 0, text: 'a', delay: 0 },
    { who: 1, text: 'b', delay: 3600 }
  ], 1);
  assert.ok(long.duration > short.duration);
});

test('formatVideoTime and formatSize', () => {
  assert.strictEqual(Timeline.formatVideoTime(0), '0:00');
  assert.ok(Timeline.formatVideoTime(75).indexOf(':') > 0);
  assert.ok(Timeline.formatSize(2048).indexOf('KB') > 0);
  assert.ok(Timeline.formatSize(5 * 1024 * 1024).indexOf('MB') > 0);
});

/* --------------------------------------------------------------------- i18n */

test('t(): resolves keys in both languages', () => {
  assert.strictEqual(typeof K.t('ru', 'footer.render'), 'string');
  assert.strictEqual(typeof K.t('en', 'footer.render'), 'string');
  assert.notStrictEqual(K.t('ru', 'footer.render'), K.t('en', 'footer.render'));
});

test('t(): variable interpolation', () => {
  const s = K.t('ru', 'export.jobTitle', { id: 'abc123' });
  assert.ok(s.indexOf('abc123') !== -1);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
