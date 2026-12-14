---
name: nova-accessibility
description: Use on every UI build to meet WCAG 2.1 AA basics, and when the user asks about accessibility.
---
# Accessible by default

- Semantic landmarks: header, nav, main, footer; one h1, ordered headings.
- Every image has meaningful alt (or alt="" if decorative); icons-only buttons get aria-label.
- Text contrast ≥ 4.5:1 (3:1 for large text); never rely on color alone.
- Everything works with keyboard only; visible :focus-visible styles; dialogs trap focus and close on Esc.
- Form inputs have <label>; errors are announced (aria-live) and described next to the field.
- Respect prefers-reduced-motion and prefers-color-scheme where relevant.
- Hit targets ≥ 44×44px on touch.
