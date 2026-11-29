# Gravity Flip Runner (prototype)
One-tap three.js runner. `npm i && npm run dev` (LAN: open the printed Network URL on a phone) or `npm run build` -> static files in `dist/` (base `./`, deploy anywhere).
- `src/main.js` game, `src/ads.js` the only ad integration point (mock now), `src/audio.js` WebAudio synth, `src/rng.js` seeded RNG.
- `?seed=xyz` plays a specific course, `?seed=daily-YYYY-MM-DD` the daily, `?bot=1` autoplay demo.
- `node test.mjs` headless smoke test (needs `npx vite preview` or a static server on :4173).

Deploy: pushes to `main` build and publish `dist/` to the `gh-pages` branch via `.github/workflows/deploy.yml` (PNG icons are stored base64 in `icons-b64/` and decoded at build time).
