import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import multer from 'multer';
import { normalizeCode } from './codes.js';
import {
  allowAttempt,
  clearAssignments,
  clearPendingImport,
  countFamilies,
  databaseFile,
  drawnAt,
  findByNameKey,
  getPendingImport,
  hasAssignments,
  isRevealed,
  listPairs,
  listParticipants,
  openDatabase,
  receiverFor,
  replaceParticipants,
  saveAssignments,
  setPendingImport,
  setRevealed,
} from './db.js';
import { DrawError, drawSecretSanta } from './draw.js';
import {
  assignParticipantCodes,
  buildCodesWorkbook,
  parseParticipantsWorkbook,
  workbookToBuffer,
} from './excel.js';
import { normalizeName } from './names.js';
import {
  renderAdmin,
  renderConfirm,
  renderImportErrors,
  renderLogin,
  renderMessage,
  renderPreview,
  renderPrint,
  renderPublic,
} from './pages.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const templatePath = path.join(root, 'template_secret_santa.xlsx');

export function loadEnv(file = path.join(process.cwd(), '.env')) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) {
    crypto.timingSafeEqual(left, left);
    return false;
  }
  return crypto.timingSafeEqual(left, right);
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
  }
  return cookies;
}

function appendCookie(res, cookie) {
  const current = res.getHeader('Set-Cookie');
  if (!current) res.setHeader('Set-Cookie', cookie);
  else if (Array.isArray(current)) res.setHeader('Set-Cookie', [...current, cookie]);
  else res.setHeader('Set-Cookie', [current, cookie]);
}

function setCookie(res, name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'SameSite=Lax', 'HttpOnly'];
  if (options.maxAge != null) parts.push(`Max-Age=${options.maxAge}`);
  if (process.env.COOKIE_SECURE === 'true') parts.push('Secure');
  appendCookie(res, parts.join('; '));
}

function clearCookie(res, name) {
  appendCookie(res, `${name}=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly`);
}

export function createApp(options = {}) {
  loadEnv();
  const adminPassword = options.adminPassword ?? process.env.ADMIN_PASSWORD ?? '';
  const dataDir = options.dataDir ?? process.env.DATA_DIR ?? path.join(root, 'data');
  const db = options.db ?? openDatabase(databaseFile(dataDir));
  const publicUrl = options.publicUrl ?? process.env.PUBLIC_URL ?? '';
  const rateLimitMax = Number(options.rateLimitMax ?? process.env.RATE_LIMIT_MAX ?? 40);
  const rateLimitWindowMs = Number(options.rateLimitWindowMs ?? process.env.RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000);
  const sessionKey = crypto.createHmac('sha256', adminPassword || 'unset').update('secret-santa-session-v1').digest();

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.TRUST_PROXY === '0' ? false : 1);
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    );
    next();
  });
  app.use(express.static(path.join(root, 'public'), { maxAge: '1h' }));

  function sessionToken() {
    const exp = Date.now() + 12 * 60 * 60 * 1000;
    const payload = String(exp);
    const sig = crypto.createHmac('sha256', sessionKey).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  }

  function isAdmin(req) {
    if (!adminPassword) return false;
    const raw = parseCookies(req).santa_admin || '';
    const dot = raw.lastIndexOf('.');
    if (dot <= 0) return false;
    const payload = raw.slice(0, dot);
    const sig = raw.slice(dot + 1);
    const expected = crypto.createHmac('sha256', sessionKey).update(payload).digest('base64url');
    if (!safeEqual(sig, expected)) return false;
    const exp = Number(payload);
    return Number.isFinite(exp) && exp > Date.now();
  }

  function ensureCsrf(req, res) {
    const cookies = parseCookies(req);
    let token = cookies.santa_csrf;
    if (!token || token.length < 20) {
      token = crypto.randomBytes(24).toString('base64url');
      setCookie(res, 'santa_csrf', token, { maxAge: 12 * 60 * 60 });
    }
    return token;
  }

  function csrfOk(req) {
    const cookies = parseCookies(req);
    const expected = cookies.santa_csrf || '';
    const given = typeof req.body?.csrf === 'string' ? req.body.csrf : '';
    if (!expected || expected.length < 20) return false;
    return safeEqual(expected, given);
  }

  function takeFlash(req, res) {
    const raw = parseCookies(req).santa_flash;
    if (!raw) return null;
    clearCookie(res, 'santa_flash');
    try {
      const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
      if (!parsed || typeof parsed.text !== 'string') return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function setFlash(res, type, text) {
    const payload = Buffer.from(JSON.stringify({ type, text }), 'utf8').toString('base64url');
    setCookie(res, 'santa_flash', payload, { maxAge: 120 });
  }

  function clientIp(req) {
    return String(req.ip || req.socket?.remoteAddress || 'inconnu').slice(0, 80);
  }

  function requireAdmin(req, res, next) {
    if (!isAdmin(req)) {
      res.redirect('/admin/login');
      return;
    }
    next();
  }

  function sendHtml(res, html, status = 200) {
    res.status(status).type('html').send(html);
  }

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain').send('User-agent: *\nDisallow: /\n');
  });

  app.get('/', (req, res) => {
    const csrf = ensureCsrf(req, res);
    const flash = takeFlash(req, res);
    sendHtml(res, renderPublic({ flash, csrf }));
  });

  app.post('/lookup', (req, res) => {
    const csrf = ensureCsrf(req, res);
    if (!csrfOk(req)) {
      const page = renderMessage({
        title: 'Page expirée',
        lede: 'Recharge la page, puis réessaie.',
        status: 403,
      });
      sendHtml(res, page.html, page.status);
      return;
    }

    const prenom = typeof req.body.prenom === 'string' ? req.body.prenom : '';
    const code = typeof req.body.code === 'string' ? req.body.code : '';
    const allowed = allowAttempt(db, `lookup:${clientIp(req)}`, rateLimitMax, rateLimitWindowMs);
    if (!allowed) {
      sendHtml(res, renderPublic({
        csrf,
        prenom,
        code,
        flash: { type: 'error', text: 'Trop de tentatives. Patiente quelques minutes avant de réessayer.' },
      }), 429);
      return;
    }

    const person = findByNameKey(db, normalizeName(prenom));
    const provided = normalizeCode(code);
    const matches = safeEqual(person?.code || 'XXXXX', provided) && Boolean(person);
    if (!matches) {
      sendHtml(res, renderPublic({
        csrf,
        prenom,
        code,
        flash: { type: 'error', text: 'Ce prénom ou ce code est incorrect.' },
      }));
      return;
    }

    const receiver = receiverFor(db, person.id);
    if (!receiver?.name) {
      sendHtml(res, renderPublic({ csrf, prenom, code, pending: true }));
      return;
    }
    sendHtml(res, renderPublic({ csrf, prenom, code, target: receiver.name }));
  });

  app.get('/admin/login', (req, res) => {
    if (isAdmin(req)) {
      res.redirect('/admin');
      return;
    }
    const csrf = ensureCsrf(req, res);
    sendHtml(res, renderLogin({ csrf, flash: takeFlash(req, res) }));
  });

  app.post('/admin/login', (req, res) => {
    ensureCsrf(req, res);
    if (!csrfOk(req)) {
      const page = renderMessage({
        title: 'Page expirée',
        lede: 'Recharge la page de connexion, puis réessaie.',
        status: 403,
      });
      sendHtml(res, page.html, page.status);
      return;
    }
    if (!allowAttempt(db, `login:${clientIp(req)}`, rateLimitMax, rateLimitWindowMs)) {
      setFlash(res, 'error', 'Trop de tentatives. Patiente quelques minutes avant de réessayer.');
      res.redirect('/admin/login');
      return;
    }
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!adminPassword || password.length > 200 || !safeEqual(password, adminPassword)) {
      setFlash(res, 'error', 'Mot de passe incorrect.');
      res.redirect('/admin/login');
      return;
    }
    setCookie(res, 'santa_admin', sessionToken(), { maxAge: 12 * 60 * 60 });
    res.redirect('/admin');
  });

  app.post('/admin/logout', (req, res) => {
    if (!csrfOk(req)) {
      res.redirect('/admin');
      return;
    }
    clearCookie(res, 'santa_admin');
    res.redirect('/admin/login');
  });

  app.get('/admin', requireAdmin, (req, res) => {
    const csrf = ensureCsrf(req, res);
    const participants = listParticipants(db);
    const revealed = isRevealed(db);
    sendHtml(res, renderAdmin({
      csrf,
      flash: takeFlash(req, res),
      participants,
      familyCount: countFamilies(db),
      drawn: hasAssignments(db),
      drawnWhen: drawnAt(db),
      revealed,
      pairs: revealed ? listPairs(db) : [],
    }));
  });

  app.get('/admin/modele.xlsx', requireAdmin, (_req, res) => {
    res.download(templatePath, 'template_secret_santa.xlsx');
  });

  app.post('/admin/import', requireAdmin, (req, res, next) => {
    upload.single('file')(req, res, (error) => {
      (async () => {
        const csrf = ensureCsrf(req, res);
        if (!csrfOk(req)) {
          const page = renderMessage({ title: 'Page expirée', lede: 'Recharge la page, puis réessaie.', status: 403 });
          sendHtml(res, page.html, page.status);
          return;
        }
        if (error) {
          const tooBig = error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE';
          setFlash(res, 'error', tooBig ? 'Le fichier dépasse 2 Mo.' : 'Envoie un fichier Excel .xlsx.');
          res.redirect('/admin');
          return;
        }
        if (!req.file) {
          setFlash(res, 'error', 'Choisis un fichier Excel (.xlsx).');
          res.redirect('/admin');
          return;
        }
        const name = req.file.originalname.toLowerCase();
        if (!name.endsWith('.xlsx')) {
          setFlash(res, 'error', 'Seuls les fichiers .xlsx sont acceptés.');
          res.redirect('/admin');
          return;
        }

        const parsed = await parseParticipantsWorkbook(req.file.buffer);
        if (parsed.errors.length) {
          sendHtml(res, renderImportErrors({ errors: parsed.errors }), 422);
          return;
        }

        let participants;
        try {
          participants = assignParticipantCodes(parsed.rows);
        } catch {
          setFlash(res, 'error', 'Impossible de générer des codes personnels uniques.');
          res.redirect('/admin');
          return;
        }
        setPendingImport(db, { participants });
        sendHtml(res, renderPreview({
          csrf,
          participants,
          currentCount: listParticipants(db).length,
          drawn: hasAssignments(db),
        }));
      })().catch(next);
    });
  });

  app.post('/admin/import/confirm', requireAdmin, (req, res) => {
    if (!csrfOk(req)) {
      const page = renderMessage({ title: 'Page expirée', lede: 'Recharge la page, puis réessaie.', status: 403 });
      sendHtml(res, page.html, page.status);
      return;
    }
    const pending = getPendingImport(db);
    if (!pending?.participants?.length) {
      setFlash(res, 'error', 'Aucun import en attente. Analyse à nouveau le fichier.');
      res.redirect('/admin');
      return;
    }
    try {
      replaceParticipants(db, pending.participants);
    } catch {
      setFlash(res, 'error', 'L’enregistrement a échoué. Vérifie que les prénoms et les codes sont uniques.');
      res.redirect('/admin');
      return;
    }
    setFlash(res, 'ok', `${pending.participants.length} participant${pending.participants.length > 1 ? 's' : ''} importé${pending.participants.length > 1 ? 's' : ''}.`);
    res.redirect('/admin');
  });

  app.post('/admin/import/cancel', requireAdmin, (req, res) => {
    if (csrfOk(req)) clearPendingImport(db);
    res.redirect('/admin');
  });

  app.get('/admin/export.xlsx', requireAdmin, (req, res, next) => {
    (async () => {
      const participants = listParticipants(db);
      const workbook = await buildCodesWorkbook(participants);
      const buffer = await workbookToBuffer(workbook);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="codes-secret-santa.xlsx"');
      res.send(buffer);
    })().catch(next);
  });

  app.get('/admin/imprimer', requireAdmin, (req, res) => {
    ensureCsrf(req, res);
    sendHtml(res, renderPrint({
      participants: listParticipants(db),
      publicUrl,
    }));
  });

  app.post('/admin/draw', requireAdmin, (req, res) => {
    if (!csrfOk(req)) {
      const page = renderMessage({ title: 'Page expirée', lede: 'Recharge la page, puis réessaie.', status: 403 });
      sendHtml(res, page.html, page.status);
      return;
    }
    const participants = listParticipants(db);
    if (hasAssignments(db) && req.body.confirm !== 'oui') {
      const csrf = ensureCsrf(req, res);
      sendHtml(res, renderConfirm({
        csrf,
        eyebrow: 'Tirage',
        title: 'Relancer le tirage ?',
        lede: 'Le tirage actuel sera remplacé. Les personnes qui ont déjà consulté leur cible verront le nouveau résultat. Les codes personnels, eux, ne changent pas.',
        action: '/admin/draw',
        submitLabel: 'Oui, relancer le tirage',
        hidden: { confirm: 'oui' },
      }));
      return;
    }
    try {
      const pairs = drawSecretSanta(participants.map((person) => ({
        id: person.id,
        name: person.firstName,
        family: person.family,
        familyKey: person.familyKey,
      })));
      saveAssignments(db, pairs);
      setFlash(res, 'ok', 'Le tirage est prêt. Les résultats restent cachés.');
    } catch (error) {
      if (error instanceof DrawError) setFlash(res, 'error', error.message);
      else throw error;
    }
    res.redirect('/admin');
  });

  app.post('/admin/reset', requireAdmin, (req, res) => {
    if (!csrfOk(req)) {
      const page = renderMessage({ title: 'Page expirée', lede: 'Recharge la page, puis réessaie.', status: 403 });
      sendHtml(res, page.html, page.status);
      return;
    }
    if (req.body.confirm !== 'oui') {
      const csrf = ensureCsrf(req, res);
      sendHtml(res, renderConfirm({
        csrf,
        eyebrow: 'Tirage',
        title: 'Effacer le tirage ?',
        lede: 'Les participants et leurs codes sont conservés. Plus personne ne pourra voir sa cible tant qu’un nouveau tirage n’est pas lancé.',
        action: '/admin/reset',
        submitLabel: 'Oui, effacer le tirage',
        hidden: { confirm: 'oui' },
      }));
      return;
    }
    clearAssignments(db);
    setFlash(res, 'ok', 'Le tirage a été effacé.');
    res.redirect('/admin');
  });

  app.post('/admin/reveal', requireAdmin, (req, res) => {
    if (!csrfOk(req)) {
      const page = renderMessage({ title: 'Page expirée', lede: 'Recharge la page, puis réessaie.', status: 403 });
      sendHtml(res, page.html, page.status);
      return;
    }
    if (!hasAssignments(db)) {
      setFlash(res, 'error', 'Il n’y a pas encore de tirage à révéler.');
      res.redirect('/admin');
      return;
    }
    if (req.body.action === 'hide') {
      setRevealed(db, false);
      setFlash(res, 'ok', 'Les résultats sont de nouveau cachés.');
      res.redirect('/admin');
      return;
    }
    if (req.body.confirm !== 'oui') {
      const csrf = ensureCsrf(req, res);
      sendHtml(res, renderConfirm({
        csrf,
        eyebrow: 'Attention',
        title: 'Révéler tous les résultats ?',
        lede: 'Tu vas voir qui offre un cadeau à qui. La surprise sera gâchée pour toi. Les autres ne voient toujours que leur propre cible.',
        action: '/admin/reveal',
        submitLabel: 'Oui, révéler',
        hidden: { confirm: 'oui' },
      }));
      return;
    }
    setRevealed(db, true);
    setFlash(res, 'ok', 'Les résultats sont affichés sur cette page seulement.');
    res.redirect('/admin');
  });

  app.use((req, res) => {
    if (req.path.startsWith('/admin')) {
      res.redirect('/admin');
      return;
    }
    const page = renderMessage({
      title: 'Page introuvable',
      lede: 'Cette adresse ne correspond à rien.',
      status: 404,
    });
    sendHtml(res, page.html, page.status);
  });

  app.use((error, _req, res, _next) => {
    console.error(error);
    const page = renderMessage({
      title: 'Quelque chose s’est mal passé',
      lede: 'Réessaie dans un instant.',
      status: 500,
    });
    sendHtml(res, page.html, page.status);
  });

  return app;
}

export function start() {
  loadEnv();
  if (!process.env.ADMIN_PASSWORD) {
    console.error('Variable d’environnement ADMIN_PASSWORD manquante. Copie .env.example vers .env.');
    process.exit(1);
  }
  const port = Number(process.env.PORT || 3000);
  const app = createApp();
  app.listen(port, '0.0.0.0', () => {
    const dataDir = process.env.DATA_DIR || path.join(root, 'data');
    console.log(`Secret Santa écoute sur 0.0.0.0:${port} (données : ${dataDir})`);
  });
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) start();
