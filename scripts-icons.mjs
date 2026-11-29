import puppeteer from 'puppeteer-core';
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#35e0ff"/><stop offset="1" stop-color="#ff3fa4"/></linearGradient></defs>
<rect width="512" height="512" fill="#12081f"/>
<rect x="56" y="96" width="400" height="34" rx="8" fill="#35e0ff"/><rect x="56" y="382" width="400" height="34" rx="8" fill="#ff3fa4"/>
<path d="M256 150 l70 106 l-70 106 l-70 -106z" fill="#ffe14d"/>
<path d="M370 300 a120 120 0 0 0 0 -88" stroke="url(#g)" stroke-width="22" fill="none" stroke-linecap="round"/>
<path d="M142 212 a120 120 0 0 0 0 88" stroke="url(#g)" stroke-width="22" fill="none" stroke-linecap="round"/>
</svg>`;
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
for (const s of [192, 512]) {
  await p.setViewport({ width: s, height: s });
  await p.setContent(`<html><body style="margin:0">${svg.replace('<svg ', `<svg width="${s}" height="${s}" `)}</body></html>`);
  await p.screenshot({ path: `public/icon-${s}.png` });
}
await b.close();
