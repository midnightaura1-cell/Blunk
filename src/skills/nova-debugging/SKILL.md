---
name: nova-debugging
description: Use when something the user built is broken, shows a blank page, throws errors, or behaves wrongly.
---
# Debug systematically

1. **Reproduce**: restate exactly what fails and what was expected.
2. **Read before guessing**: open the relevant files; check index.html script/style paths, element ids used in JS, and the browser-console-style errors (syntax errors, undefined variables, failed fetches, CORS on file://).
3. **Find the root cause**, not a symptom. Form one hypothesis, check it against the code.
4. **Fix minimally**, then re-read the changed code end to end.
5. **Explain in one or two plain sentences** what was wrong and what changed.
Common blank-page causes: script error before render, wrong file path/case, module scripts over file:// (use classic scripts or inline), missing closing tags.
