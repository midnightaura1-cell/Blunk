---
name: nova-game-dev
description: Use when the user wants a browser game (arcade, puzzle, platformer, snake, breakout, etc.).
---
# Browser games

- Single <canvas>, scaled for devicePixelRatio, resized to the container.
- Game loop with `requestAnimationFrame` and delta time; separate `update(dt)` and `draw()`.
- States: title screen → playing → paused (P / Esc) → game over with score and "Play again".
- Controls: keyboard (arrows + WASD + Space) AND touch/click for mobile.
- Juice: screen shake on hits, particles, easing, simple sound via WebAudio (muted toggle).
- High score saved in localStorage. Difficulty ramps up over time.
- Keep it fair: consistent hitboxes, no instant deaths at spawn.
