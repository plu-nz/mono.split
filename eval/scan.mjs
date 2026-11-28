// Sends private receipt photos to a Split scan endpoint and compares the
// answer with the expected values stored next to each photo.
// Usage: node eval/scan.mjs [baseUrl] [receiptsDir]
import { readdir, readFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';

const base = process.argv[2] ?? 'http://localhost:8787';
const dir = process.argv[3] ?? new URL('./receipts/', import.meta.url).pathname;
const types = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const photos = (await readdir(dir)).filter(file => types[extname(file).toLowerCase()]).sort();
if (!photos.length) { console.error(`No receipt photos in ${dir}`); process.exit(1); }

let failures = 0;
for (const [index, file] of photos.entries()) {
  if (index > 0) await new Promise(resolve => setTimeout(resolve, 13000)); // stay under 5 scans a minute
  const name = basename(file, extname(file));
  const expected = JSON.parse(await readFile(join(dir, `${name}.json`), 'utf8'));
  const form = new FormData();
  form.append('image', new Blob([await readFile(join(dir, file))], { type: types[extname(file).toLowerCase()] }), file);
  const response = await fetch(new URL('/api/scan', base), { method: 'POST', body: form });
  const data = await response.json();
  const itemsCents = (data.items ?? []).reduce((sum, item) => sum + item.quantity * item.unitCents, 0);
  const checks = [
    ['response ok', response.ok, response.status],
    ['service charge', data.serviceCents === expected.serviceCents, data.serviceCents],
    ['items add up to subtotal', itemsCents === expected.subtotalCents, itemsCents],
    ['item lines', (data.items ?? []).length === expected.itemCount, (data.items ?? []).length],
    ['no service line in items', !(data.items ?? []).some(item => /servi|gorjeta|tip|propina|10\s*%/i.test(item.name)), ''],
    ['no warnings', !(data.warnings ?? []).length, (data.warnings ?? []).join(' / ')],
  ];
  console.log(`\n${file}`);
  for (const [label, ok, got] of checks) { if (!ok) failures++; console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` (got ${got})`}`); }
}
console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
