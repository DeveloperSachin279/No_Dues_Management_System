/** Writes the validation master workbook (QA only; not production data). */
import fs from 'fs';
import path from 'path';
import { masterWorkbookBuffer } from './validationDataset.js';

const out = path.resolve(
  process.cwd(),
  process.argv.find((a) => a.startsWith('--out='))?.slice(6) || path.join('backups', 'validation', 'master-data.xlsx')
);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, masterWorkbookBuffer());
console.log(`✓ Validation master workbook written: ${out}`);
