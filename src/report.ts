import ExcelJS from 'exceljs';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';

const config = JSON.parse(readFileSync('config.json', 'utf-8'));
const run = JSON.parse(readFileSync('output/run-log.json', 'utf-8'));
const verified = JSON.parse(readFileSync('output/verified-findings.json', 'utf-8')) as {
  firstSeenAtStep: number;
  defect: string;
  reproduced: string;
  confidence: 'confirmed' | 'flaky' | 'unverified';
}[];

mkdirSync('output/reports', { recursive: true });

// ---------- 1. Severity: simple rules, not AI ----------
function severityOf(defect: string): string {
  if (/HTTP 5\d\d/.test(defect)) return 'Critical';
  if (defect.startsWith('JS exception')) return 'Major';
  if (/HTTP 4\d\d/.test(defect)) return 'Minor';
  return 'Minor'; // console errors and failed requests
}

// ---------- 2. Turn a logged action into a readable step ----------
function describe(e: any): string {
  const kind =
    e.tag === 'a' ? 'link' :
    e.tag === 'button' ? 'button' :
    e.tag === 'select' ? 'dropdown' : 'field';
  const nth = e.occurrence > 0 ? ` (occurrence ${e.occurrence + 1} on the page)` : '';
  if (e.action === 'click') return `Click the "${e.label}" ${kind}${nth}`;
  if (e.action === 'fill') return `Enter "${e.value ?? ''}" in the "${e.label}" ${kind}${nth}`;
  if (e.action === 'press') return `Press the ${e.value ?? 'Enter'} key in the "${e.label}" ${kind}${nth}`;
  return `${e.action} "${e.label}"`;
}

function stepsFor(upToStep: number): string[] {
  const steps = [`Open ${run.startUrl}`];
  for (const e of run.log) {
    if (e.step > upToStep) break;
    if (e.outcome !== 'ok') continue; // blocked or failed steps never really happened
    steps.push(describe(e));
  }
  return steps;
}

// ---------- 3. Ask the local AI for a short title (with a safe fallback) ----------
async function aiTitle(defect: string, steps: string[]): Promise<{ title: string; summary: string }> {
  const fallback = { title: defect.slice(0, 90), summary: `Automated exploration detected: ${defect}` };
  try {
    const res = await fetch('http://localhost:11434/api/chat', {
      method: 'POST',
      body: JSON.stringify({
        model: config.model,
        stream: false,
        format: 'json',
        options: { temperature: 0.2 },
        messages: [
          {
            role: 'system',
            content:
              'You write bug report titles. Reply ONLY with JSON: {"title":"<under 80 characters>","summary":"<one or two sentences>"}. Do not invent facts that are not in the input.',
          },
          { role: 'user', content: `Detected problem: ${defect}\nSteps taken:\n${steps.join('\n')}` },
        ],
      }),
    });
    const data = await res.json();
    const parsed = JSON.parse(data.message.content);
    if (typeof parsed.title === 'string' && typeof parsed.summary === 'string') return parsed;
    return fallback;
  } catch {
    return fallback;
  }
}

// ---------- 4. Build the reports ----------
const rows: any[] = [];
let counter = 0;

for (const v of verified) {
  counter++;
  const id = `BUG-${String(counter).padStart(3, '0')}`;
    const baseSeverity = severityOf(v.defect);
  const entry = run.log.find((e: any) => e.step === v.firstSeenAtStep);
  const ladder = ['Minor', 'Major', 'Critical'];
  const severity =
    entry?.areaWeight === 'high'
      ? ladder[Math.min(ladder.indexOf(baseSeverity) + 1, 2)]
      : baseSeverity;
  const steps = stepsFor(v.firstSeenAtStep);
  const shot = v.firstSeenAtStep > 0 && existsSync(`output/step-${v.firstSeenAtStep}.png`)
    ? `step-${v.firstSeenAtStep}.png`
    : '';

  let reportFile = '(not written: unverified)';

  if (v.confidence !== 'unverified') {
    const { title, summary } = await aiTitle(v.defect, steps);
    reportFile = `reports/${id}.md`;

    const md = `# ${id}: ${title}

| Field | Value |
|---|---|
| Severity | ${severity} |
| Confidence | ${v.confidence} (reproduced ${v.reproduced} times) |
| Environment | Chromium (Playwright), ${run.startUrl} |
| Detected at step | ${v.firstSeenAtStep} |

## Summary
${summary}

## Steps to reproduce
${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}

## Expected result
The page responds normally with no errors, failed requests, or exceptions.

## Actual result
${v.defect}

## Evidence
${shot ? `![Screenshot at step ${v.firstSeenAtStep}](../${shot})` : '(no screenshot: detected while the page was first loading)'}

---
*Generated automatically. Please review before filing.*
`;
    writeFileSync(`output/${reportFile}`, md);
    console.log(`Wrote output/${reportFile} [${v.confidence}]`);
    rows.push({ id, title, severity, v, shot, reportFile });
  } else {
    rows.push({ id, title: v.defect.slice(0, 90), severity, v, shot, reportFile });
  }
}

// ---------- 5. Excel summary ----------
const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet('Bugs');
ws.columns = [
  { header: 'ID', key: 'id', width: 10 },
  { header: 'Title', key: 'title', width: 50 },
  { header: 'Severity', key: 'severity', width: 12 },
  { header: 'Confidence', key: 'confidence', width: 14 },
  { header: 'Reproduced', key: 'reproduced', width: 12 },
  { header: 'First seen at step', key: 'step', width: 18 },
  { header: 'Detected signal', key: 'signal', width: 60 },
  { header: 'Report file', key: 'file', width: 26 },
  { header: 'Screenshot', key: 'shot', width: 20 },
];
ws.getRow(1).font = { bold: true };
ws.views = [{ state: 'frozen', ySplit: 1 }];

for (const r of rows) {
  ws.addRow({
    id: r.id,
    title: r.title,
    severity: r.severity,
    confidence: r.v.confidence,
    reproduced: r.v.reproduced,
    step: r.v.firstSeenAtStep,
    signal: r.v.defect,
    file: r.reportFile,
    shot: r.shot,
  });
}
await wb.xlsx.writeFile('output/bug-report.xlsx');

console.log(`\nDone. ${rows.length} findings in total.`);
console.log('Excel summary: output/bug-report.xlsx');
console.log('Markdown reports: output/reports/');