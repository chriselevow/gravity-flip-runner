import puppeteer from 'puppeteer-core';
const URL = process.argv[2] || 'http://127.0.0.1:4173/';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage();
const errs = [];
p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await p.goto(URL, { waitUntil: 'networkidle0' });
await new Promise((r) => setTimeout(r, 800));
await p.screenshot({ path: '/tmp/gfr-menu.png' });
// manual play: tap Endless, then tap screen
await p.tap('#btnEndless');
await new Promise((r) => setTimeout(r, 600));
await p.touchscreen.tap(200, 500);
await new Promise((r) => setTimeout(r, 300));
console.log('after tap', await p.evaluate(() => ({ s: __gfr.state, f: __gfr.flips, d: __gfr.d })));
await new Promise((r) => setTimeout(r, 6000));
console.log('later', await p.evaluate(() => ({ s: __gfr.state, f: __gfr.flips, d: __gfr.d, over: !document.getElementById('over').classList.contains('hidden') })));
await p.screenshot({ path: '/tmp/gfr-over.png' });
// bot mode gameplay
await p.goto(URL + '?bot=1', { waitUntil: 'networkidle0' });
for (let i = 0; i < 5; i++) {
  await new Promise((r) => setTimeout(r, 2500));
  console.log('bot', await p.evaluate(() => ({ s: __gfr.state, f: __gfr.flips, d: Math.round(__gfr.d), sc: __gfr.score })));
}
await p.screenshot({ path: '/tmp/gfr-play.png' });
console.log('errors:', errs);
await b.close();
