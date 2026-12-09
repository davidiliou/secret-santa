import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function databaseFile(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  return path.join(dataDir, 'secret-santa.sqlite');
}

export function openDatabase(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(`
    CREATE TABLE IF NOT EXISTS participants (
      id INTEGER PRIMARY KEY,
      first_name TEXT NOT NULL,
      name_key TEXT NOT NULL UNIQUE,
      family TEXT NOT NULL,
      family_key TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS assignments (
      giver_id INTEGER PRIMARY KEY REFERENCES participants(id) ON DELETE CASCADE,
      receiver_id INTEGER NOT NULL REFERENCES participants(id)
    );

    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS attempts (
      id INTEGER PRIMARY KEY,
      bucket TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_attempts_bucket ON attempts(bucket, created_at);

    CREATE TABLE IF NOT EXISTS pending_import (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  return db;
}

function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* la transaction est déjà close */
    }
    throw error;
  }
}

export function listParticipants(db) {
  return db.prepare(
    `SELECT id, first_name AS firstName, name_key AS nameKey, family, family_key AS familyKey, code
     FROM participants
     ORDER BY name_key`,
  ).all();
}

export function countFamilies(db) {
  const row = db.prepare('SELECT COUNT(DISTINCT family_key) AS c FROM participants').get();
  return Number(row?.c ?? 0);
}

export function replaceParticipants(db, people) {
  withTransaction(db, () => {
    db.prepare('DELETE FROM assignments').run();
    db.prepare('DELETE FROM participants').run();
    db.prepare(`DELETE FROM meta WHERE key IN ('revealed', 'drawn_at')`).run();
    const insert = db.prepare(
      `INSERT INTO participants (first_name, name_key, family, family_key, code)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (const person of people) {
      insert.run(person.firstName, person.nameKey, person.family, person.familyKey, person.code);
    }
    db.prepare('DELETE FROM pending_import').run();
  });
}

export function findByNameKey(db, nameKey) {
  return db.prepare(
    `SELECT id, first_name AS firstName, name_key AS nameKey, family, code
     FROM participants WHERE name_key = ?`,
  ).get(nameKey);
}

export function receiverFor(db, giverId) {
  return db.prepare(
    `SELECT r.first_name AS name
     FROM assignments a
     JOIN participants r ON r.id = a.receiver_id
     WHERE a.giver_id = ?`,
  ).get(giverId);
}

export function hasAssignments(db) {
  const row = db.prepare('SELECT COUNT(*) AS c FROM assignments').get();
  return Number(row?.c ?? 0) > 0;
}

export function saveAssignments(db, pairs) {
  withTransaction(db, () => {
    db.prepare('DELETE FROM assignments').run();
    const insert = db.prepare('INSERT INTO assignments (giver_id, receiver_id) VALUES (?, ?)');
    for (const pair of pairs) insert.run(pair.giverId, pair.receiverId);
    setMeta(db, 'revealed', '0');
    setMeta(db, 'drawn_at', new Date().toISOString());
  });
}

export function clearAssignments(db) {
  withTransaction(db, () => {
    db.prepare('DELETE FROM assignments').run();
    db.prepare(`DELETE FROM meta WHERE key IN ('revealed', 'drawn_at')`).run();
  });
}

function setMeta(db, key, value) {
  db.prepare(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, value);
}

export function isRevealed(db) {
  const row = db.prepare(`SELECT value FROM meta WHERE key = 'revealed'`).get();
  return row?.value === '1';
}

export function setRevealed(db, revealed) {
  setMeta(db, 'revealed', revealed ? '1' : '0');
}

export function drawnAt(db) {
  const row = db.prepare(`SELECT value FROM meta WHERE key = 'drawn_at'`).get();
  return row?.value ?? null;
}

export function listPairs(db) {
  return db.prepare(
    `SELECT g.first_name AS giver, g.family AS giverFamily, r.first_name AS receiver, r.family AS receiverFamily
     FROM assignments a
     JOIN participants g ON g.id = a.giver_id
     JOIN participants r ON r.id = a.receiver_id
     ORDER BY g.name_key`,
  ).all();
}

export function setPendingImport(db, payload) {
  db.prepare(
    `INSERT INTO pending_import (id, payload) VALUES (1, ?)
     ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, created_at = datetime('now')`,
  ).run(JSON.stringify(payload));
}

export function getPendingImport(db) {
  const row = db.prepare('SELECT payload FROM pending_import WHERE id = 1').get();
  if (!row?.payload) return null;
  try {
    return JSON.parse(row.payload);
  } catch {
    return null;
  }
}

export function clearPendingImport(db) {
  db.prepare('DELETE FROM pending_import').run();
}

/**
 * Enregistre une tentative. Renvoie false lorsque le quota est déjà atteint
 * (la tentative bloquée n'est pas comptée une deuxième fois).
 */
export function allowAttempt(db, bucket, limit, windowMs) {
  const now = Date.now();
  db.prepare('DELETE FROM attempts WHERE created_at < ?').run(now - windowMs);
  const row = db.prepare(
    'SELECT COUNT(*) AS c FROM attempts WHERE bucket = ? AND created_at >= ?',
  ).get(bucket, now - windowMs);
  if (Number(row?.c ?? 0) >= limit) return false;
  db.prepare('INSERT INTO attempts (bucket, created_at) VALUES (?, ?)').run(bucket, now);
  return true;
}
