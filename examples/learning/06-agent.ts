import { chromium, type Page, type Locator } from 'playwright';
import { z } from 'zod';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

// ---------- 1. Load settings ----------
const config = JSON.parse(readFileSync('config.json', 'utf-8'));
mkdirSync('output', { recursive: true });

// ---------- 2. What an AI action must look like ----------
const ActionSchema = z.object({
  action: z.enum(['click', 'fill', 'press', 'done']),
  target: z.number().int().optional(),
  value: z.string().optional(),
  reason: z.string().optional(),
});
type Action = z.infer<typeof ActionSchema>;

type El = { locator: Locator; tag: string; type: string; label: string; occurrence: number };

const SYSTEM = `You are an exploratory software tester controlling a web browser.
Reply ONLY with one JSON object, no other text:
{"action":"click"|"fill"|"press"|"done","target":<element number>,"value":"<text or key name>","reason":"<short reason>"}
- click: click the element with that number.
- fill: type "value" into the element with that number.
- press: press the key in "value" (for example "Enter") on the element with that number.
- done: you have explored enough.
Rules: use only element numbers from the list. Do not repeat the same action again and again. Try different things.`;

// ---------- 3. OBSERVE: list what is on the page ----------
async function observe(page: Page): Promise<El[]> {
  const all = await page.locator('a, button, input, select, textarea, [role=button]').all();
  const result: El[] = [];
  for (const locator of all) {
    if (!(await locator.isVisible())) continue;
    const tag = await locator.evaluate(e => e.tagName.toLowerCase());
    const type = (await locator.getAttribute('type')) ?? '';
    const text = (await locator.innerText().catch(() => '')).trim();
    const hint =
      (await locator.getAttribute('placeholder')) ??
      (await locator.getAttribute('aria-label')) ??
      '';
    const label = (text || hint).replace(/\s+/g, ' ').slice(0, 50);
    const occurrence = result.filter(r => r.tag === tag && r.label === label).length;
    result.push({ locator, tag, type, label, occurrence });
    if (result.length >= 40) break;
  }
  return result;
}

// ---------- 4. DECIDE: ask the local AI ----------
async function askLLM(prompt: string): Promise<string> {
  const res = await fetch('http://localhost:11434/api/chat', {
    method: 'POST',
    body: JSON.stringify({
      model: config.model,
      stream: false,
      format: 'json',
      options: { temperature: 0.3 },
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: prompt },
      ],
    }),
  });
  const data = await res.json();
  return data.message.content;
}

// ---------- 5. GUARDRAILS (plain code, not AI) ----------
function isAllowedUrl(url: string): boolean {
  const host = new URL(url).hostname;
  const d = config.allowedDomain;
  return host === d || host.endsWith('.' + d);
}

function checkGuardrails(el: El): string | null {
  const label = el.label.toLowerCase();
  for (const word of config.forbiddenWords) {
    if (label.includes(word.toLowerCase())) return `label contains forbidden word "${word}"`;
  }
  return null; // null means allowed
}

// ---------- 6. Start the browser ----------
const browser = await chromium.launch({ headless: false });
const page = await browser.newPage();

const findings: { step: number; text: string }[] = [];
let currentStep = 0;
page.on('console', m => { if (m.type() === 'error') findings.push({ step: currentStep, text: `Console error: ${m.text()}` }); });
page.on('pageerror', e => findings.push({ step: currentStep, text: `JS exception: ${e.message}` }));
page.on('requestfailed', r => findings.push({ step: currentStep, text: `Request failed: ${r.url()}` }));
page.on('response', r => { if (r.status() >= 400) findings.push({ step: currentStep, text: `HTTP ${r.status()}: ${r.url()}` }); });

await page.goto(config.startUrl);

const log: object[] = [];
const history: string[] = [];
const startTime = Date.now();

// ---------- 7. THE LOOP ----------
for (let step = 1; step <= config.maxSteps; step++) {
  currentStep = step;

  if ((Date.now() - startTime) / 60000 > config.maxMinutes) {
    console.log('Time limit reached.');
    break;
  }

  const els = await observe(page);
  const list = els
    .map((e, i) => `${i} | ${e.tag}${e.type ? '(' + e.type + ')' : ''} | ${e.label || '(no label)'}`)
    .join('\n');

  const prompt = `Mission: ${config.mission}
Current page: ${page.url()}
Elements on the page:
${list}

What you did so far:
${history.slice(-6).join('\n') || '(nothing yet)'}

Choose your next action.`;

  const raw = await askLLM(prompt);

  // Validate the AI's reply
  let action: Action;
  try {
    action = ActionSchema.parse(JSON.parse(raw));
  } catch {
    console.log(`Step ${step}: AI gave an invalid reply, skipping.`);
    history.push(`step ${step}: invalid reply`);
    continue;
  }

  if (action.action === 'done') {
    console.log(`Step ${step}: AI says it is done. Reason: ${action.reason ?? ''}`);
    break;
  }

  const el = action.target !== undefined ? els[action.target] : undefined;
  if (!el) {
    console.log(`Step ${step}: AI picked a number that does not exist, skipping.`);
    history.push(`step ${step}: chose a non-existent element`);
    continue;
  }

  const blockedReason = checkGuardrails(el);
  if (blockedReason) {
    console.log(`Step ${step}: BLOCKED "${el.label}" (${blockedReason})`);
    history.push(`step ${step}: blocked, do not touch "${el.label}"`);
    log.push({ step, action: action.action, label: el.label, outcome: 'blocked', blockedReason });
    continue;
  }

  // ACT
  let outcome = 'ok';
  try {
    if (action.action === 'click') await el.locator.click({ timeout: 5000 });
    if (action.action === 'fill') await el.locator.fill(action.value ?? '', { timeout: 5000 });
    if (action.action === 'press') await el.locator.press(action.value ?? 'Enter', { timeout: 5000 });
  } catch (e) {
    outcome = 'failed: ' + String(e).split('\n')[0];
  }

  await page.waitForTimeout(500);

  // If the click took us off the allowed site, go back
  if (!isAllowedUrl(page.url())) {
    console.log(`Step ${step}: left allowed domain, going back.`);
    await page.goBack();
  }

  await page.screenshot({ path: `output/step-${step}.png` });

  console.log(`Step ${step}: ${action.action} "${el.label}" ${action.value ?? ''} -> ${outcome}`);
  history.push(`step ${step}: ${action.action} "${el.label}" ${action.value ?? ''} -> ${outcome}`);
   log.push({
    step,
    action: action.action,
    tag: el.tag,
    occurrence: el.occurrence,
    label: el.label,
    value: action.value,
    reason: action.reason,
    url: page.url(),
    outcome,
  });
}

// ---------- 8. Save results ----------
writeFileSync('output/run-log.json', JSON.stringify({ startUrl: config.startUrl, log, findings }, null, 2));
console.log(`\nFinished. ${log.length} steps logged, ${findings.length} possible issues.`);
console.log('See the output folder for screenshots and run-log.json');
await browser.close();