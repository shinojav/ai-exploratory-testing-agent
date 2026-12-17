import { chromium, type Page, type Locator } from 'playwright';
import { z } from 'zod';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

// ---------- 1. Load settings ----------
// Usage: npx tsx src/08-agent.ts [config file] [charter name]
const configPath = process.argv[2] ?? 'config.json';
const config = JSON.parse(readFileSync(configPath, 'utf-8'));

type Priority = { area: string; keywords: string[]; weight: string };
const priorities: Priority[] = config.priorities ?? [];
const charters: { name: string; instructions: string }[] = config.charters ?? [];
const charter = charters.find(c => c.name === process.argv[3]) ?? charters[0];

mkdirSync('output', { recursive: true });
console.log(`Config: ${configPath} | Charter: ${charter?.name ?? '(none)'}`);

// ---------- 2. What an AI action must look like ----------
const ActionSchema = z.object({
  action: z.enum(['click', 'fill', 'press', 'done']),
  target: z.number().int().optional(),
  value: z.string().optional(),
  reason: z.string().optional(),
});
type Action = z.infer<typeof ActionSchema>;

type El = {
  locator: Locator;
  tag: string;
  type: string;
  label: string;
  occurrence: number;
  priority: Priority | null;
};

const SYSTEM = `You are an exploratory software tester controlling a web browser.
Reply ONLY with one JSON object, no other text:
{"action":"click"|"fill"|"press"|"done","target":<element number>,"value":"<text or key name>","reason":"<short reason>"}
- click: click the element with that number.
- fill: type "value" into the element with that number.
- press: press the key in "value" (for example "Enter") on the element with that number.
- done: you have explored enough.
Rules:
- Use only element numbers from the list.
- Elements marked HIGH or MEDIUM are business priorities: explore them first and more deeply.
- Elements marked "tried 2x" or more have already been used: pick something new instead.
- Follow the charter if one is given.`;

// ---------- 3. Priorities and coverage helpers ----------
function priorityOf(text: string): Priority | null {
  const t = text.toLowerCase();
  return priorities.find(p => p.keywords.some(k => t.includes(k.toLowerCase()))) ?? null;
}

function pageKey(url: string): string {
  const u = new URL(url);
  return u.pathname + u.hash;
}

// ---------- 4. OBSERVE ----------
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
        const btnValue = ['submit', 'button', 'reset'].includes(type)
      ? (await locator.getAttribute('value')) ?? ''
      : '';
    const label = (text || hint || btnValue).replace(/\s+/g, ' ').slice(0, 50);
    const occurrence = result.filter(r => r.tag === tag && r.label === label).length;
    result.push({ locator, tag, type, label, occurrence, priority: priorityOf(label) });
    if (result.length >= 40) break;
  }
  return result;
}

// ---------- 5. DECIDE ----------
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

// ---------- 6. GUARDRAILS (plain code, not AI) ----------
function isAllowedUrl(url: string): boolean {
  const host = new URL(url).hostname;
  const d = config.allowedDomain;
  return host === d || host.endsWith('.' + d);
}

function checkGuardrails(el: El): string | null {
  const label = el.label.toLowerCase();
  for (const word of config.forbiddenWords ?? []) {
    if (label.includes(word.toLowerCase())) return `label contains forbidden word "${word}"`;
  }
  return null;
}

// ---------- 7. Start the browser ----------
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
const visited = new Map<string, number>();     // coverage: which pages, how often
const triedCount = new Map<string, number>();  // how often each element was used
const startTime = Date.now();

const prioText = priorities.length
  ? priorities.map(p => `- ${p.area} (${p.weight}): ${p.keywords.join(', ')}`).join('\n')
  : '(none defined)';
const charterText = charter ? `${charter.name}: ${charter.instructions}` : '(none)';

// ---------- 8. THE LOOP ----------
for (let step = 1; step <= config.maxSteps; step++) {
  currentStep = step;

  if ((Date.now() - startTime) / 60000 > config.maxMinutes) {
    console.log('Time limit reached.');
    break;
  }

  const here = pageKey(page.url());
  visited.set(here, (visited.get(here) ?? 0) + 1);

  const els = await observe(page);
  const keyOf = (e: El) => `${here}|${e.tag}|${e.label}|${e.occurrence}`;

  const list = els
    .map((e, i) => {
      const tried = triedCount.get(keyOf(e)) ?? 0;
      const flags = [
        e.priority ? `${e.priority.weight.toUpperCase()}:${e.priority.area}` : '',
        tried ? `tried ${tried}x` : '',
      ].filter(Boolean).join(', ');
      return `${i} | ${e.tag}${e.type ? '(' + e.type + ')' : ''} | ${e.label || '(no label)'}${flags ? ' [' + flags + ']' : ''}`;
    })
    .join('\n');

  const coverageText = [...visited].map(([p, n]) => `${p || '/'}: ${n}x`).join(', ');

  const prompt = `Mission: ${config.mission}

Business priorities:
${prioText}

Charter: ${charterText}

Pages visited so far: ${coverageText}
Current page: ${page.url()}
Elements on the page:
${list}

What you did so far:
${history.slice(-6).join('\n') || '(nothing yet)'}

Choose your next action.`;

  const raw = await askLLM(prompt);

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

  triedCount.set(keyOf(el), (triedCount.get(keyOf(el)) ?? 0) + 1);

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
    area: el.priority?.area,
    areaWeight: el.priority?.weight,
    outcome,
  });
}

// ---------- 9. Save results ----------
writeFileSync(
  'output/run-log.json',
  JSON.stringify(
    {
      startUrl: config.startUrl,
      charter: charter?.name,
      log,
      findings,
      coverage: Object.fromEntries(visited),
      elementsTried: Object.fromEntries(triedCount),
    },
    null,
    2
  )
);
console.log(`\nFinished. ${log.length} steps logged, ${findings.length} possible issues.`);
console.log('Pages visited:', Object.fromEntries(visited));
await browser.close();