import { chromium } from 'playwright';

const findings: string[] = [];
const browser = await chromium.launch();
const page = await browser.newPage();

page.on('console', m => { if (m.type() === 'error') findings.push(`Console error: ${m.text()}`); });
page.on('pageerror', e => findings.push(`JS exception: ${e.message}`));
page.on('requestfailed', r => findings.push(`Request failed: ${r.url()}`));
page.on('response', r => { if (r.status() >= 400) findings.push(`HTTP ${r.status()}: ${r.url()}`); });

await page.goto(process.argv[2] ?? 'https://demo.playwright.dev/todomvc');
await page.waitForTimeout(3000);
console.log(findings.length ? findings : 'No hard-signal defects found');
await browser.close();