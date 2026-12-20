
# LogStream 50K (Lite) — Zero-Jank Virtualized Terminal

![Demo GIF](./screenshots/demo.gif)

> Render **50,000 logs + 25/sec live stream** while keeping
> `document.querySelectorAll('.log-row').length <= 60` at all times.

---

## ✨ Features

### Checkpoint 1 — Virtualized List & Hard DOM Cap
- ✅ 50,000 initial logs loaded in < 100ms
- ✅ 25 new logs/sec streamed smoothly
- ✅ **Hard cap**: `.log-row` count never exceeds 60 (fixed node pool)
- ✅ Pause / Resume stream toggle (`aria-pressed`)
- ✅ Live stats bar: **Total**, **Filtered**, **Active DOM**, **FPS**

### Checkpoint 2 — Sticky Auto-Scroll, Filtering & Jump-to-Match
- ✅ Sticky auto-scroll when pinned to bottom
- ✅ Immediate pause on user scroll-up + **"Jump to Latest"** pill
- ✅ Level filters: ALL / INFO / WARN / ERROR / DEBUG
- ✅ Keyword search with live match count
- ✅ Regex search (`/pattern/` syntax) with invalid-regex fallback
- ✅ **Next / Previous Match** jumps the virtual viewport to the exact row
- ✅ Match highlighting (XSS-safe, via `textContent` + `<mark>`)
- ✅ Esc clears search

---

## 🧰 Tech Stack

- **HTML5** — semantic `<main>`, `<header>`, `<section>`, `<output>`, ARIA live regions
- **CSS3** — monospace dark theme, `--row-height: 24px`, `will-change: transform`, `contain: layout paint`
- **JavaScript (ES6+)** — `requestAnimationFrame` batching, `Array.prototype.filter`, `performance.now()` for FPS
- **Zero dependencies** — no React, no TanStack Virtual, no external UI libs

---

## 📁 Project Structure
