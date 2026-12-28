#!/usr/bin/env python3
"""Developer QA: mount every theme x layout, collect geometry metrics and stills.

Usage (server must be running on :8765):
    python3 tests/scene_probe.py [--stills preview/stills] [--no-stills]
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import app  # noqa: E402

SAMPLE_MESSAGES = [
    {"side": "left", "text": "Ты уже спишь?", "delay": 0},
    {"side": "right", "text": "Нет, а что?", "delay": 30},
    {"side": "left", "text": "Просто спросила", "delay": 30},
    {"side": "left", "text": "Сегодня ровно год, как мы познакомились", "delay": 120},
    {"side": "right", "text": "Я помню", "delay": 120},
    {"side": "right", "text": "Поэтому до сих пор не сплю", "delay": 30},
    {"side": "left", "text": "И что ты предлагаешь?", "delay": 30},
    {"side": "right", "text": "Выходи на балкон", "delay": 180},
]

LONG_TITLE = ("Однажды в три часа ночи она написала ему то самое сообщение, "
              "которое наконец всё изменило")[:80]

BASE = {
    "title": "Год с того самого дня",
    "participants": {"left": {"name": "Аня"}, "right": {"name": "Максим"}},
    "messages": SAMPLE_MESSAGES,
    "startMinutes": 1290,
    "uiLang": "ru",
    "speed": 1,
    "showTimestamps": True,
}

MEASURE_JS = r"""
(() => {
  const root = document.querySelector('.cs-scene');
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom}; };
  const q = (sel) => document.querySelector(sel);
  const title = q('.cs-title');
  const ts = getComputedStyle(title);
  let natural = null;
  if (title) {
    const oldClamp = title.style.webkitLineClamp;
    const oldOverflow = title.style.overflow;
    const oldHeight = title.style.height;
    title.style.webkitLineClamp = 'unset';
    title.style.overflow = 'visible';
    const r = title.getBoundingClientRect();
    natural = { h: r.height, w: r.width };
    title.style.webkitLineClamp = oldClamp;
    title.style.overflow = oldOverflow;
    title.style.height = oldHeight;
  }
  const chat = q('.cs-chat');
  const body = q('.cs-chat-body');
  const rows = [...document.querySelectorAll('.cs-msg')].filter(e => e.style.display !== 'none');
  const visRows = body ? rows.filter(e => { const r = e.getBoundingClientRect(); const b = body.getBoundingClientRect(); return r.bottom > b.top + 1 && r.top < b.bottom - 1; }) : [];
  const last = rows.length ? rows[rows.length - 1] : null;
  const clippedText = [];
  for (const sel of ['.cs-text', '.cs-person-name', '.cs-split-name', '.cs-person-count', '.cs-split-count', '.cs-split-online', '.cs-post-names', '.cs-profile-names', '.cs-chat-name', '.cs-stat-value']) {
    for (const el of document.querySelectorAll(sel)) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none') continue;
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) {
        clippedText.push({sel, text: (el.textContent || '').slice(0, 40), sw: el.scrollWidth, cw: el.clientWidth, sh: el.scrollHeight, ch: el.clientHeight});
      }
    }
  }
  const titleBlock = q('.cs-titleblock');
  const profile = q('.cs-profile');
  const overlap = (a, b) => {
    const ra = rect(a), rb = rect(b);
    if (!ra || !rb) return 0;
    return Math.max(0, Math.min(ra.right, rb.right) - Math.max(ra.x, rb.x)) * Math.max(0, Math.min(ra.bottom, rb.bottom) - Math.max(ra.y, rb.y));
  };
  const chatBodyRect = body ? rect(body) : null;
  const lastRect = last ? rect(last) : null;
  const out = {
    viewport: [innerWidth, innerHeight],
    theme: root.dataset.theme,
    layout: root.dataset.layout,
    title: title ? {
      fs: parseFloat(ts.fontSize), lh: ts.lineHeight, sh: title.scrollHeight, ch: title.clientHeight,
      sw: title.scrollWidth, cw: title.clientWidth, rect: rect(title), natural,
      rendered: Math.max(1, Math.round((rect(title).h - parseFloat(ts.paddingBottom)) / parseFloat(ts.lineHeight)))
    } : null,
    titleBlock: rect(titleBlock), profile: rect(profile), chat: rect(chat), body: chatBodyRect,
    header: rect(q('.cs-chat-head')), composer: rect(q('.cs-chat-composer')),
    phone: rect(q('.cs-phone')), phoneStage: rect(q('.cs-phone-stage')),
    splitSides: [...document.querySelectorAll('.cs-split-side')].map(rect),
    splitCenter: rect(q('.cs-split-center')),
    overlapTitleChat: overlap(titleBlock, chat),
    overlapProfileChat: overlap(profile, chat),
    overflowBody: body ? body.scrollHeight - body.clientHeight : null,
    atBottom: body ? Math.abs((body.scrollTop + body.clientHeight) - body.scrollHeight) < 3 : null,
    totalRows: rows.length, visibleRows: visRows.length,
    lastRow: lastRect,
    lastAboveComposer: lastRect && chatBodyRect ? lastRect.bottom <= chatBodyRect.bottom + 2 : null,
    lastVisible: lastRect && chatBodyRect ? (lastRect.bottom > chatBodyRect.y && lastRect.y < chatBodyRect.bottom) : null,
    clippedText,
    brandColor: getComputedStyle(root).color,
    bg: getComputedStyle(root).backgroundImage.slice(0, 120),
    fonts: [getComputedStyle(title).fontFamily, getComputedStyle(q('.cs-text')).fontFamily]
  };
  out.outsideScene = [];
  for (const sel of ['.cs-title', '.cs-chat', '.cs-header', '.cs-chat-head', '.cs-chat-composer', '.cs-titleblock', '.cs-profile', '.cs-split-side', '.cs-split-center', '.cs-phone', '.cs-pair', '.cs-people', '.cs-stats']) {
    for (const el of document.querySelectorAll(sel)) {
      const r = rect(el);
      if (!r) continue;
      if (r.x < -1 || r.y < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) {
        out.outsideScene.push({sel, rect: r});
      }
    }
  }
  return JSON.stringify(out);
})()
"""


def run(stills_dir: Path | None, long_title: bool = False) -> list[dict]:
    results = []
    chrome = app.Chrome(app.find_chrome())
    try:
        for theme in app.THEMES:
            for layout in app.LAYOUT_ORDER:
                width, height = app.LAYOUTS[layout]
                config = dict(BASE, theme=theme, layout=layout, title=LONG_TITLE if long_title else BASE["title"])
                page = chrome.new_page(width, height, "http://127.0.0.1:8765/render.html")
                session = page["sessionId"]
                try:
                    chrome.evaluate(session, "document.fonts.ready.then(function(){return true})", await_promise=True)
                    chrome.evaluate(
                        session,
                        "(() => { window.__probeInfo = ChatScene.mount(document.getElementById('scene-root'), "
                        + json.dumps(config, ensure_ascii=True) + "); return window.__probeInfo; })()",
                    )
                    duration = chrome.evaluate(session, "window.__probeInfo.duration")
                    chrome.evaluate(session, "ChatScene.seek(" + repr(float(duration)) + ")")
                    raw = chrome.evaluate(session, MEASURE_JS)
                    metrics = json.loads(raw)
                    metrics["duration"] = duration
                    metrics["titleMode"] = "long" if long_title else "sample"
                    results.append(metrics)
                    if stills_dir and not long_title:
                        stills_dir.mkdir(parents=True, exist_ok=True)
                        jpg = chrome.screenshot(session, quality=86)
                        (stills_dir / f"{layout}__{theme}.jpg").write_bytes(jpg)
                finally:
                    chrome.close_page(page)
    finally:
        chrome.close()
    return results


def summarize(results: list[dict]) -> list[str]:
    problems = []
    for m in results:
        tag = f"{m['theme']}/{m['layout']}"
        title = m.get("title") or {}
        if title.get("sw", 0) > title.get("cw", 0) + 1:
            problems.append(f"{tag}: title scrollWidth {title['sw']} > clientWidth {title['cw']}")
        if title.get("rect") and m.get("natural"):
            fs = title["fs"]
            lh = float(title["lh"]) if not title["lh"].endswith("px") else float(title["lh"][:-2])
            pad = fs * 0.16
            natural_lines = (m["natural"]["h"] - pad) / lh
            rendered_lines = (title["rect"]["h"] - pad) / lh
            if m["natural"]["h"] > title["rect"]["h"] + 1.5:
                problems.append(f"{tag}: title truncated ({natural_lines:.2f} -> {rendered_lines:.2f} lines, fs {fs})")
            elif title.get("sh", 0) > title.get("ch", 0) + 1:
                problems.append(f"{tag}: title scrollHeight {title['sh']} > clientHeight {title['ch']} (possible descender clip)")
        if m.get("overlapTitleChat", 0) > 1:
            problems.append(f"{tag}: title block overlaps chat ({m['overlapTitleChat']:.1f} px²)")
        if m.get("overlapProfileChat", 0) > 1:
            problems.append(f"{tag}: profile overlaps chat ({m['overlapProfileChat']:.1f} px²)")
        if m.get("overflowBody") is not None and m["lastVisible"] and not m["atBottom"]:
            problems.append(f"{tag}: chat is not scrolled to the bottom")
        if m.get("lastVisible") and not m["lastAboveComposer"]:
            problems.append(f"{tag}: last message is cut off below the chat viewport")
        if m.get("clippedText"):
            problems.append(f"{tag}: clipped text {m['clippedText'][:3]}")
        for item in m.get("outsideScene", []):
            problems.append(f"{tag}: {item['sel']} outside scene {item['rect']}")
        if m.get("phone"):
            stage = m.get("phoneStage")
            if stage and (m["phone"]["x"] < stage["x"] - 1 or m["phone"]["y"] < stage["y"] - 1 or m["phone"]["right"] > stage["right"] + 1 or m["phone"]["bottom"] > stage["bottom"] + 1):
                problems.append(f"{tag}: phone exceeds stage")
    return problems


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--stills", default="preview/stills")
    parser.add_argument("--no-stills", action="store_true")
    args = parser.parse_args()
    stills = None if args.no_stills else ROOT / args.stills
    for mode_long in (False, True):
        results = run(stills, long_title=mode_long)
        problems = summarize(results)
        print(f"\n=== title mode: {'long (80 chars)' if mode_long else 'sample'} — {len(results)} scenes ===")
        if not problems:
            print("All geometry checks passed.")
        for p in problems:
            print("PROBLEM:", p)
        if not mode_long:
            for m in results:
                t = m["title"]
                truncated = bool(m.get("natural") and m["natural"]["h"] > t["rect"]["h"] + 1.5)
                print(f"{m['theme']:8s} {m['layout']:7s} title fs={t['fs']:.0f} lines={t['rendered']} truncated={truncated} "
                      f"visibleMsgs={m['visibleRows']}/{m['totalRows']} overflow={m['overflowBody']} "
                      f"chat={int(m['chat']['w'])}x{int(m['chat']['h'])} lastVisible={m['lastVisible']} atBottom={m['atBottom']}")
        if problems:
            return_code = 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
