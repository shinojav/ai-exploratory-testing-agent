import { chromium, type Locator, type Page } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';

const run = JSON.parse(readFileSync('output/run-log.json', 'utf-8'));
const ATTEMPTS = 2; // how many fresh replays to do
const NOISE = ['google-analytics', 'googletagmanager', 'doubleclick', 'favicon'];

// ---------- 1. Pick the candidate defects ----------
const candidates = new Map<string, { text: string; step: number }>();
for (const f of run.findings as { step: number; text: string }[]) {
  if (NOISE.some(n => f.text.includes(n))) continue; // ignore known noise
  if (!candidates.has(f.text)) candidates.set(f.text, f); // remove duplicates
}
console.log(`Candidate defects to verify: ${candidates.size}`);
if (candidates.size === 0) {
  console.log('Nothing to verify. Try a different site or a longer run.');
  process.exit(0);
}

// ---------- 2. Find the same element again ----------
async function labelOf(el: Locator): Promise<string> {
  const text = (await el.innerText().catch(() => '')).trim();
  const hint = (await el.getAttribute('placeholder')) ?? (await el.getAttribute('aria-label')) ?? '';
  const type = (await el.getAttribute('type')) ?? '';
  const btnValue = ['submit', 'button', 'reset'].includes(type)
    ? (await el.getAttribute('value')) ?? ''
    : '';
  return (text || hint || btnValue).replace(/\s+/g, ' ').slice(0, 50);
}
async function findElement(page: Page, entry: any): Promise<Locator | null> {
  const all = await page.locator('a, button, input, select, textarea, [role=button]').all();
  let seen = 0;
  for (const el of all) {
    if (!(await el.isVisible())) continue;
    const tag = await el.evaluate(e => e.tagName.toLowerCase());
    if (tag === entry.tag && (await labelOf(el)) === entry.label) {
      if (seen === entry.occurrence) return el;
      seen++;
    }
  }
  return null;
}

// ---------- 3. Replay the whole run in a fresh browser ----------
const lastStep = Math.max(...[...candidates.values()].map(c => c.step));

async function replayOnce(): Promise<Set<string>> {
  const signals = new Set<string>();
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('console', m => { if (m.type() === 'error') signals.add(`Console error: ${m.text()}`); });
  page.on('pageerror', e => signals.add(`JS exception: ${e.message}`));
  page.on('requestfailed', r => signals.add(`Request failed: ${r.url()}`));
  page.on('response', r => { if (r.status() >= 400) signals.add(`HTTP ${r.status()}: ${r.url()}`); });

  await page.goto(run.startUrl);
  for (const entry of run.log) {
    if (entry.step > lastStep) break;
    if (entry.outcome !== 'ok') continue; // blocked or failed steps never really happened
    const el = await findElement(page, entry);
    if (!el) continue;
    try {
      if (entry.action === 'click') await el.click({ timeout: 5000 });
      if (entry.action === 'fill') await el.fill(entry.value ?? '', { timeout: 5000 });
      if (entry.action === 'press') await el.press(entry.value ?? 'Enter', { timeout: 5000 });
    } catch { /* ignore, the replay just continues */ }
    await page.waitForTimeout(500);
  }
  await browser.close();
  return signals;
}

const replays: Set<string>[] = [];
for (let i = 1; i <= ATTEMPTS; i++) {
  console.log(`Replay ${i} of ${ATTEMPTS}...`);
  replays.push(await replayOnce());
}

// ---------- 4. Decide: confirmed, flaky, or unverified ----------
const results = [...candidates.values()].map(c => {
  const successes = replays.filter(r => r.has(c.text)).length;
  const confidence =
    successes === ATTEMPTS ? 'confirmed' : successes > 0 ? 'flaky' : 'unverified';
  return { firstSeenAtStep: c.step, defect: c.text, reproduced: `${successes}/${ATTEMPTS}`, confidence };
});

writeFileSync('output/verified-findings.json', JSON.stringify(results, null, 2));
console.table(results);
console.log('Saved to output/verified-findings.json');