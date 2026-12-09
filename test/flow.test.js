import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { databaseFile, openDatabase } from '../src/db.js';
import { workbookToBuffer } from '../src/excel.js';
import { normalizeName } from '../src/names.js';
import { createApp } from '../src/server.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
}

class Jar {
  constructor() {
    this.cookies = new Map();
  }

  store(line) {
    const [pair] = line.split(';');
    const index = pair.indexOf('=');
    const name = pair.slice(0, index).trim();
    const value = pair.slice(index + 1).trim();
    if (/Max-Age=0/i.test(line)) this.cookies.delete(name);
    else this.cookies.set(name, value);
  }

  header() {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
}

function request(server, jar, method, pathname, { form, file } = {}) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const headers = {};
    const cookie = jar.header();
    if (cookie) headers.cookie = cookie;
    let body = null;
    if (file) {
      const boundary = '----SantaTestBoundary';
      const chunks = [];
      const push = (value) => chunks.push(Buffer.from(value));
      for (const [key, value] of Object.entries(form || {})) {
        push(`--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`);
      }
      push(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.filename}"\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`,
      );
      chunks.push(file.buffer);
      push(`\r\n--${boundary}--\r\n`);
      body = Buffer.concat(chunks);
      headers['content-type'] = `multipart/form-data; boundary=${boundary}`;
      headers['content-length'] = body.length;
    } else if (form) {
      body = Buffer.from(new URLSearchParams(form).toString());
      headers['content-type'] = 'application/x-www-form-urlencoded';
      headers['content-length'] = body.length;
    }

    const req = http.request({ hostname: '127.0.0.1', port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        const setCookie = res.headers['set-cookie'] || [];
        for (const line of setCookie) jar.store(line);
        resolve({
          status: res.statusCode,
          location: res.headers.location || '',
          text: buffer.toString('utf8'),
          buffer,
          contentType: res.headers['content-type'] || '',
        });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function follow(server, jar, method, pathname, options) {
  const first = await request(server, jar, method, pathname, options);
  if (first.status >= 300 && first.status < 400 && first.location) {
    const next = first.location.startsWith('http') ? new URL(first.location).pathname : first.location;
    const second = await request(server, jar, 'GET', next);
    return { ...second, redirectedFrom: first };
  }
  return first;
}

function csrfFrom(html) {
  const match = html.match(/name="csrf" value="([^"]+)"/);
  assert.ok(match, 'jeton csrf introuvable');
  return match[1];
}

function peopleFrom(html) {
  const found = [];
  const pattern = /data-person="([^"]+)"[\s\S]*?data-code>([^<]+)</g;
  let match = pattern.exec(html);
  while (match) {
    found.push({ name: match[1], code: match[2].trim() });
    match = pattern.exec(html);
  }
  return found;
}

async function rowsWorkbook(rows) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Participants');
  sheet.addRow(['Prénom', 'Famille', 'Code']);
  for (const row of rows) sheet.addRow(row);
  return workbookToBuffer(workbook);
}

test('parcours complet : import, tirage, consultation, secret préservé', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'santa-flow-'));
  const db = openDatabase(databaseFile(dir));
  const app = createApp({
    db,
    adminPassword: 'phrase-de-test',
    dataDir: dir,
    publicUrl: 'https://secret-santa.iliou.ovh',
    rateLimitMax: 80,
  });
  const server = await listen(app);
  const jar = new Jar();

  try {
    const anonymous = await request(server, jar, 'GET', '/admin');
    assert.equal(anonymous.status, 302);
    assert.equal(anonymous.location, '/admin/login');

    const loginPage = await request(server, jar, 'GET', '/admin/login');
    const bad = await follow(server, jar, 'POST', '/admin/login', {
      form: { csrf: csrfFrom(loginPage.text), password: 'mauvais' },
    });
    assert.match(bad.text, /Mot de passe incorrect/);

    const login = await follow(server, jar, 'POST', '/admin/login', {
      form: { csrf: csrfFrom(bad.text), password: 'phrase-de-test' },
    });
    assert.match(login.text, /Organisateur/);
    assert.match(login.text, /Aucun participant/);

    const imported = await request(server, jar, 'POST', '/admin/import', {
      form: { csrf: csrfFrom(login.text) },
      file: {
        filename: 'template_secret_santa.xlsx',
        buffer: fs.readFileSync(path.join(root, 'template_secret_santa.xlsx')),
      },
    });
    assert.equal(imported.status, 200);
    assert.match(imported.text, /Remplacer la liste/);
    assert.match(imported.text, /Camille/);
    assert.match(imported.text, /Inès/);

    const confirmed = await follow(server, jar, 'POST', '/admin/import/confirm', {
      form: { csrf: csrfFrom(imported.text) },
    });
    assert.match(confirmed.text, /3 participants importés/);
    const people = peopleFrom(confirmed.text);
    assert.equal(people.length, 3);
    assert.equal(confirmed.text.includes('data-pair'), false);
    assert.match(confirmed.text, /data-draw-status="pending"/);

    const drawn = await follow(server, jar, 'POST', '/admin/draw', {
      form: { csrf: csrfFrom(confirmed.text) },
    });
    assert.match(drawn.text, /Les résultats restent cachés/);
    assert.match(drawn.text, /data-draw-status="done"/);
    assert.match(drawn.text, /data-reveal="hidden"/);
    assert.equal(drawn.text.includes('data-pair'), false);

    const printable = await request(server, jar, 'GET', '/admin/imprimer');
    assert.match(printable.text, /https:\/\/secret-santa\.iliou\.ovh/);
    for (const person of people) assert.match(printable.text, new RegExp(person.code));
    assert.equal(printable.text.includes('data-target'), false);

    const exported = await request(server, jar, 'GET', '/admin/export.xlsx');
    assert.match(exported.contentType, /spreadsheetml/);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(exported.buffer);
    const sheet = workbook.worksheets[0];
    assert.deepEqual(
      [sheet.getCell('A1').value, sheet.getCell('B1').value, sheet.getCell('C1').value],
      ['Prénom', 'Famille', 'Code'],
    );
    assert.equal(sheet.rowCount, 4);

    const fresh = new Jar();
    const homeAgain = await request(server, fresh, 'GET', '/');
    const ines = people.find((person) => normalizeName(person.name) === 'ines');
    const lookup = await request(server, fresh, 'POST', '/lookup', {
      form: { csrf: csrfFrom(homeAgain.text), prenom: 'ines', code: ines.code.toLowerCase() },
    });
    const targetMatch = lookup.text.match(/data-target>([^<]+)</);
    assert.ok(targetMatch, lookup.text);
    const target = targetMatch[1];
    assert.notEqual(normalizeName(target), 'ines');
    assert.ok(['camille', 'lucas'].includes(normalizeName(target)));

    const wrong = await request(server, fresh, 'POST', '/lookup', {
      form: { csrf: csrfFrom(lookup.text), prenom: 'Inès', code: 'ZZZZZ' },
    });
    assert.match(wrong.text, /Ce prénom ou ce code est incorrect/);
    assert.equal(wrong.text.includes('data-target'), false);
    assert.equal(wrong.text.includes(target), false);

    let currentName = ines.name;
    const visited = [];
    for (let step = 0; step < people.length; step += 1) {
      const person = people.find((item) => normalizeName(item.name) === normalizeName(currentName));
      const page = await request(server, fresh, 'GET', '/');
      const result = await request(server, fresh, 'POST', '/lookup', {
        form: { csrf: csrfFrom(page.text), prenom: person.name, code: person.code },
      });
      const next = result.text.match(/data-target>([^<]+)</)?.[1];
      assert.ok(next, result.text);
      assert.notEqual(normalizeName(next), normalizeName(currentName));
      visited.push(normalizeName(next));
      currentName = next;
    }
    assert.equal(normalizeName(currentName), 'ines');
    assert.equal(new Set(visited).size, people.length);

    const revealAsk = await request(server, jar, 'POST', '/admin/reveal', {
      form: { csrf: csrfFrom(drawn.text), action: 'ask' },
    });
    assert.match(revealAsk.text, /Révéler tous les résultats/);
    const revealed = await follow(server, jar, 'POST', '/admin/reveal', {
      form: { csrf: csrfFrom(revealAsk.text), confirm: 'oui' },
    });
    assert.match(revealed.text, /data-pair/);
    assert.equal((revealed.text.match(/data-pair/g) || []).length, 3);

    const hidden = await follow(server, jar, 'POST', '/admin/reveal', {
      form: { csrf: csrfFrom(revealed.text), action: 'hide' },
    });
    assert.equal(hidden.text.includes('data-pair'), false);

    const resetAsk = await request(server, jar, 'POST', '/admin/reset', {
      form: { csrf: csrfFrom(hidden.text) },
    });
    const reset = await follow(server, jar, 'POST', '/admin/reset', {
      form: { csrf: csrfFrom(resetAsk.text), confirm: 'oui' },
    });
    assert.match(reset.text, /tirage a été effacé/);
    const afterReset = await request(server, fresh, 'POST', '/lookup', {
      form: { csrf: csrfFrom((await request(server, fresh, 'GET', '/')).text), prenom: 'Camille', code: people.find((person) => person.name === 'Camille').code },
    });
    assert.match(afterReset.text, /n’a pas encore eu lieu/);

    const blocked = await rowsWorkbook([
      ['Ana', 'Grande', ''],
      ['Bo', 'Grande', ''],
      ['Cil', 'Grande', ''],
      ['Dan', 'Petite', ''],
    ]);
    const preview = await request(server, jar, 'POST', '/admin/import', {
      form: { csrf: csrfFrom(reset.text) },
      file: { filename: 'bloque.xlsx', buffer: blocked },
    });
    const replaced = await follow(server, jar, 'POST', '/admin/import/confirm', {
      form: { csrf: csrfFrom(preview.text) },
    });
    assert.match(replaced.text, /4 participants importés/);
    const failedDraw = await follow(server, jar, 'POST', '/admin/draw', {
      form: { csrf: csrfFrom(replaced.text) },
    });
    assert.match(failedDraw.text, /Tirage impossible/);
    assert.match(failedDraw.text, /Grande/);
    assert.match(failedDraw.text, /moitié/);
    assert.match(failedDraw.text, /data-draw-status="pending"/);

    const duplicate = await rowsWorkbook([
      ['José', 'Martin', ''],
      ['jose', 'Bernard', ''],
    ]);
    const refused = await request(server, jar, 'POST', '/admin/import', {
      form: { csrf: csrfFrom(failedDraw.text) },
      file: { filename: 'doublons.xlsx', buffer: duplicate },
    });
    assert.equal(refused.status, 422);
    assert.match(refused.text, /Doublon de prénom/);
    const stillThere = await request(server, jar, 'GET', '/admin');
    assert.equal(peopleFrom(stillThere.text).length, 4);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('limite légèrement les essais sur la page publique', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'santa-rate-'));
  const db = openDatabase(databaseFile(dir));
  const app = createApp({
    db,
    adminPassword: 'phrase-de-test',
    dataDir: dir,
    rateLimitMax: 2,
    rateLimitWindowMs: 60_000,
  });
  const server = await listen(app);
  const jar = new Jar();
  try {
    const page = await request(server, jar, 'GET', '/');
    const first = await request(server, jar, 'POST', '/lookup', {
      form: { csrf: csrfFrom(page.text), prenom: 'Camille', code: 'AAAAA' },
    });
    const second = await request(server, jar, 'POST', '/lookup', {
      form: { csrf: csrfFrom(first.text), prenom: 'Camille', code: 'BBBBB' },
    });
    const third = await request(server, jar, 'POST', '/lookup', {
      form: { csrf: csrfFrom(second.text), prenom: 'Camille', code: 'CCCCC' },
    });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(third.status, 429);
    assert.match(third.text, /Trop de tentatives/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
