import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';

// Usage: npx tsx src/08-eval.ts <label> [charter name]
const label = process.argv[2] ?? 'unnamed-run';
const charter = process.argv[3] ?? '';

// The answer key: bugs we planted on purpose
const SEEDED = [
  { id: 'S1', name: 'Missing logo image (404)', match: 'logo-missing.png' },
  { id: 'S2', name: 'Orders API returns 500', match: '/api/orders' },
  { id: 'S3', name: 'Coupon button throws JS error', match: "reading 'code'" },
  { id: 'S4', name: 'Empty newsletter email error', match: 'Validation crashed' },
  { id: 'S5', name: 'Contact page missing (404)', match: '/contact' },
];

// Browser messages that just repeat an HTTP finding; not counted as extra
const IGNORE = ['Failed to load resource'];

// ---------- 1. Run the pipeline ----------
rmSync('output/verified-findings.json', { force: true }); // never read an old file
const t0 = Date.now();
execSync(`npx tsx src/agent.ts configs/demo-bug-app.json ${charter}`, { stdio: 'inherit' });
execSync('npx tsx src/verify.ts', { stdio: 'inherit' });
const seconds = Math.round((Date.now() - t0) / 1000);

// ---------- 2. Score it ----------
const verified: { defect: string; confidence: string }[] = existsSync('output/verified-findings.json')
  ? JSON.parse(readFileSync('output/verified-findings.json', 'utf-8'))
  : [];

const reliable = verified.filter(
  v => v.confidence !== 'unverified' && !IGNORE.some(i => v.defect.includes(i))
);

const table = SEEDED.map(s => ({
  id: s.id,
  bug: s.name,
  result: reliable.some(v => v.defect.includes(s.match))
    ? 'FOUND'
    : verified.some(v => v.defect.includes(s.match))
    ? 'seen but unverified'
    : 'missed',
}));
const found = table.filter(t => t.result === 'FOUND').length;
const extras = reliable.filter(v => !SEEDED.some(s => v.defect.includes(s.match)));

console.log('\n===== EVALUATION RESULT =====');
console.table(table);
console.log(`Found ${found} of ${SEEDED.length} planted bugs (${Math.round((found / SEEDED.length) * 100)}%)`);
console.log(`Extra findings (possible false alarms): ${extras.length}`);
extras.forEach(e => console.log('  -', e.defect));
console.log(`Time: ${seconds} seconds (cost: 0, the AI runs locally)`);

// ---------- 3. Remember the result so you can compare over time ----------
const historyFile = 'eval-history.json';
const history = existsSync(historyFile) ? JSON.parse(readFileSync(historyFile, 'utf-8')) : [];
history.push({
  label,
  charter: charter || '(default)',
  found: `${found}/${SEEDED.length}`,
  extras: extras.length,
  seconds,
  when: new Date().toISOString().slice(0, 16),
});
writeFileSync(historyFile, JSON.stringify(history, null, 2));
console.log('\n===== ALL RUNS SO FAR =====');
console.table(history);