import ExcelJS from 'exceljs';
import { normalizeCode, uniqueCode } from './codes.js';
import { cleanLabel, normalizeName } from './names.js';

const HEADER_FILL = 'FF1F3D32';
const HEADER_FONT = 'FFF7F3EA';

function cellText(cell) {
  if (!cell || cell.value == null || cell.value === '') return '';
  if (typeof cell.text === 'string' && cell.text.trim()) return cell.text.trim();
  const value = cell.value;
  if (typeof value === 'object') {
    if (typeof value.text === 'string') return value.text.trim();
    if (Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text || '').join('').trim();
    }
    if (value.result != null) return String(value.result).trim();
  }
  return String(value).trim();
}

export async function parseParticipantsWorkbook(buffer) {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    return { rows: [], errors: ['Le fichier Excel est illisible. Utilise le modèle .xlsx.'] };
  }

  const sheet = workbook.worksheets[0];
  if (!sheet) {
    return { rows: [], errors: ['Le fichier ne contient aucune feuille.'] };
  }

  const header = sheet.getRow(1);
  const columns = {};
  header.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const key = normalizeName(cellText(cell));
    if (key === 'prenom') columns.prenom = colNumber;
    else if (key === 'famille') columns.famille = colNumber;
    else if (key === 'code') columns.code = colNumber;
  });

  const errors = [];
  if (!columns.prenom || !columns.famille) {
    errors.push('Le fichier doit contenir les colonnes « Prénom » et « Famille » sur la première ligne.');
    return { rows: [], errors };
  }

  const rows = [];
  const last = sheet.rowCount;
  for (let rowNumber = 2; rowNumber <= last; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const prenom = cleanLabel(cellText(row.getCell(columns.prenom)));
    const famille = cleanLabel(cellText(row.getCell(columns.famille)));
    const code = columns.code ? normalizeCode(cellText(row.getCell(columns.code))) : '';
    if (!prenom && !famille && !code) continue;
    if (!prenom) errors.push(`Ligne ${rowNumber} : le prénom est vide.`);
    if (!famille) errors.push(`Ligne ${rowNumber} : la famille est vide.`);
    if (prenom.length > 80) errors.push(`Ligne ${rowNumber} : le prénom est trop long (80 caractères maximum).`);
    if (famille.length > 80) errors.push(`Ligne ${rowNumber} : le nom de famille est trop long (80 caractères maximum).`);
    if (code && !/^[A-Z0-9]{3,12}$/.test(code)) {
      errors.push(`Ligne ${rowNumber} : le code « ${code} » doit comporter 3 à 12 lettres ou chiffres, sans espace.`);
    }
    rows.push({ rowNumber, prenom, famille, code });
  }

  if (rows.length === 0) {
    errors.push('Le fichier ne contient aucun participant.');
  }
  if (rows.length > 300) {
    errors.push('300 participants maximum pour un tirage.');
  }

  const byName = new Map();
  const byCode = new Map();
  for (const row of rows) {
    if (row.prenom) {
      const key = normalizeName(row.prenom);
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(row);
    }
    if (row.code) {
      if (byCode.has(row.code)) {
        errors.push(
          `Ligne ${row.rowNumber} : le code « ${row.code} » est déjà utilisé à la ligne ${byCode.get(row.code)}.`,
        );
      } else {
        byCode.set(row.code, row.rowNumber);
      }
    }
  }

  for (const group of byName.values()) {
    if (group.length < 2) continue;
    const details = group.map((row) => `« ${row.prenom} » (ligne ${row.rowNumber})`).join(', ');
    errors.push(
      `Doublon de prénom : ${details}. Les prénoms doivent être uniques, sans tenir compte des majuscules ni des accents.`,
    );
  }

  return { rows, errors };
}

export function assignParticipantCodes(rows) {
  const used = new Set(rows.map((row) => row.code).filter(Boolean));
  const familyLabels = new Map();
  return rows.map((row) => {
    const familyKey = normalizeName(row.famille);
    if (!familyLabels.has(familyKey)) familyLabels.set(familyKey, row.famille);
    const code = row.code || uniqueCode(used);
    return {
      firstName: row.prenom,
      nameKey: normalizeName(row.prenom),
      family: familyLabels.get(familyKey),
      familyKey,
      code,
      rowNumber: row.rowNumber,
    };
  });
}

function styleHeader(sheet) {
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: HEADER_FONT }, name: 'Calibri', size: 12 };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
  header.alignment = { vertical: 'middle' };
  header.height = 22;
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = { from: 'A1', to: 'C1' };
}

export async function buildTemplateWorkbook() {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Secret Santa';
  const sheet = workbook.addWorksheet('Participants');
  sheet.columns = [
    { header: 'Prénom', key: 'prenom', width: 24 },
    { header: 'Famille', key: 'famille', width: 28 },
    { header: 'Code', key: 'code', width: 16 },
  ];
  sheet.addRows([
    { prenom: 'Camille', famille: 'Dupont-Martin', code: '' },
    { prenom: 'Lucas', famille: 'Bernard', code: '' },
    { prenom: 'Inès', famille: 'Petit', code: '' },
  ]);
  styleHeader(sheet);

  const help = workbook.addWorksheet('Mode d’emploi');
  help.getColumn(1).width = 96;
  const lines = [
    'Une ligne par personne, sur la feuille Participants.',
    'Prénom : unique dans la liste. Les majuscules et les accents ne comptent pas (Inès et ines sont la même personne).',
    'Famille : étiquette du foyer, par exemple Dupont-Martin. Deux personnes de la même famille ne peuvent pas se tirer.',
    'Code : facultatif. Laissez la cellule vide pour qu’un code lisible soit généré (5 caractères, sans 0, O, 1, I ni L).',
    'Une famille ne doit pas représenter plus de la moitié des participants, sinon le tirage est impossible.',
    'Importer ce fichier depuis la page organisateur remplace toute la liste précédente.',
  ];
  lines.forEach((line, index) => {
    help.getCell(index + 1, 1).value = line;
  });
  return workbook;
}

export async function buildCodesWorkbook(participants) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Secret Santa';
  const sheet = workbook.addWorksheet('Codes');
  sheet.columns = [
    { header: 'Prénom', key: 'prenom', width: 24 },
    { header: 'Famille', key: 'famille', width: 28 },
    { header: 'Code', key: 'code', width: 16 },
  ];
  for (const person of participants) {
    sheet.addRow({ prenom: person.firstName, famille: person.family, code: person.code });
  }
  styleHeader(sheet);
  sheet.getColumn(3).font = { name: 'Consolas', size: 12 };
  sheet.getRow(1).font = { bold: true, color: { argb: HEADER_FONT }, name: 'Calibri', size: 12 };
  return workbook;
}

export async function workbookToBuffer(workbook) {
  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
