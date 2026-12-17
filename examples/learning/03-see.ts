import { chromium } from 'playwright';

const url = process.argv[2] ?? 'https://demo.playwright.dev/todomvc';

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(url);

console.log('===== PART 1: ACCESSIBILITY SNAPSHOT =====');
console.log(await page.locator('body').ariaSnapshot());

console.log('\n===== PART 2: INTERACTIVE ELEMENTS =====');
const els = await page.locator('a, button, input, select, textarea, [role=button]').all();
for (const [i, el] of els.entries()) {
  if (!(await el.isVisible())) continue;
  const tag = await el.evaluate(e => e.tagName.toLowerCase());
  const text = (await el.innerText().catch(() => '')).trim().slice(0, 40);
  const hint = (await el.getAttribute('placeholder')) ?? (await el.getAttribute('aria-label')) ?? '';
  console.log(`${i} | ${tag} | ${text || hint}`);
}

await browser.close();