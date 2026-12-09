import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTemplateWorkbook } from '../src/excel.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const destination = path.join(root, 'template_secret_santa.xlsx');

const workbook = await buildTemplateWorkbook();
await workbook.xlsx.writeFile(destination);
console.log(`Modèle écrit : ${destination}`);
