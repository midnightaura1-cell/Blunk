---
name: nova-frontend-design
description: Use when building any web page or UI. Produces polished, distinctive, production-quality interfaces instead of generic templates.
---
# Frontend design that feels real

1. **Pick a clear aesthetic first** (e.g. editorial monochrome, soft glass, brutalist, playful) and commit to it in every choice.
2. **Typography**: one display font + one text font (Google Fonts via <link>). Use a type scale (e.g. 12/14/16/20/28/40/64). Tight letter-spacing on big headings, generous line-height (1.5–1.7) on body text.
3. **Layout**: 8px spacing grid, max content width ~1100–1200px, strong alignment, plenty of whitespace. Use CSS grid/flex, never tables for layout.
4. **Color**: define CSS variables (--bg, --fg, --muted, --accent, --line). Keep contrast ≥ 4.5:1 for text.
5. **Depth & motion**: subtle shadows/borders, 150–300ms transitions, hover/focus states on every interactive element, one tasteful entrance animation. Respect prefers-reduced-motion.
6. **Real content**: realistic copy, believable names, numbers and images (use https://picsum.photos or inline SVG) — never "Lorem ipsum".
7. **Responsive**: works at 375px, 768px and 1440px. Mobile nav collapses to a menu.
8. **Polish checklist** before finishing: favicon + <title>, consistent radii, no layout shift, focus rings visible, buttons look clickable, empty/loading/error states designed.
