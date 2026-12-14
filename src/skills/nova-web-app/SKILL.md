---
name: nova-web-app
description: Use when building an interactive app (dashboards, tools, todo/notes apps, trackers, calculators, forms) in plain HTML/CSS/JS.
---
# Small web apps that actually work

- **Files**: index.html, style.css, app.js (ES modules welcome). Keep state in one object; render from state (`render()` after every change).
- **Persistence**: save state to localStorage under one key; load on start; handle corrupt/missing data.
- **UX states**: empty state with a helpful call to action, loading indicators, inline validation errors, confirm before destructive actions, undo where cheap.
- **Keyboard**: Enter submits, Escape closes dialogs, visible focus, logical tab order.
- **Accessibility**: labels for every input, buttons are <button>, aria-live for status messages.
- **Data views**: sorting/filtering where lists grow; dates formatted with Intl.DateTimeFormat; numbers with Intl.NumberFormat.
- **Verify**: after writing, re-read app.js for typos and make sure every element id used in JS exists in index.html.
