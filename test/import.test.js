import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { assignParticipantCodes, parseParticipantsWorkbook, workbookToBuffer } from '../src/excel.js';
import { CODE_ALPHABET } from '../src/codes.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

async function workbookBuffer(rows, headers = ['Prénom', 'Famille', 'Code']) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Participants');
  sheet.addRow(headers);
  for (const row of rows) sheet.addRow(row);
  return workbookToBuffer(workbook);
}

test('le modèle engagé contient trois exemples tirables', async () => {
  const buffer = fs.readFileSync(path.join(root, 'template_secret_santa.xlsx'));
  const parsed = await parseParticipantsWorkbook(buffer);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.rows.length, 3);
  assert.deepEqual(
    parsed.rows.map((row) => [row.prenom, row.famille, row.code]),
    [
      ['Camille', 'Dupont-Martin', ''],
      ['Lucas', 'Bernard', ''],
      ['Inès', 'Petit', ''],
    ],
  );
  const ready = assignParticipantCodes(parsed.rows);
  const pattern = new RegExp(`^[${CODE_ALPHABET}]{5}$`);
  assert.equal(new Set(ready.map((person) => person.code)).size, 3);
  for (const person of ready) assert.match(person.code, pattern);
});

test('signale les prénoms en double sans tenir compte des accents', async () => {
  const buffer = await workbookBuffer([
    ['José', 'Martin', ''],
    ['Lucas', 'Bernard', ''],
    ['jose', 'Petit', 'NOEL1'],
  ]);
  const parsed = await parseParticipantsWorkbook(buffer);
  assert.equal(parsed.rows.length, 3);
  assert.ok(parsed.errors.some((error) => /Doublon de prénom/.test(error) && /José/.test(error) && /jose/.test(error)));
});

test('conserve un code fourni et génère les autres', async () => {
  const buffer = await workbookBuffer([
    ['Camille', 'Dupont-Martin', 'NOEL24'],
    ['Chloé', 'Bernard', ''],
  ]);
  const parsed = await parseParticipantsWorkbook(buffer);
  assert.deepEqual(parsed.errors, []);
  const ready = assignParticipantCodes(parsed.rows);
  assert.equal(ready[0].code, 'NOEL24');
  assert.match(ready[1].code, new RegExp(`^[${CODE_ALPHABET}]{5}$`));
  assert.notEqual(ready[1].code, 'NOEL24');
});

test('refuse un fichier sans les colonnes attendues', async () => {
  const buffer = await workbookBuffer([['Camille', 'Martin']], ['Nom', 'Groupe']);
  const parsed = await parseParticipantsWorkbook(buffer);
  assert.ok(parsed.errors.some((error) => /Prénom/.test(error)));
  assert.equal(parsed.rows.length, 0);
});
