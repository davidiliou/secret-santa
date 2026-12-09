export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function star() {
  return `<svg class="star" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.7 14.2 8h6.6l-5.3 3.9 2 6.4L12 14.6 6.5 18.3l2-6.4L3.2 8h6.6z"/></svg>`;
}

function layout({ title, body, wide = false }) {
  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <meta name="theme-color" content="#1e3a2f">
  <title>${escapeHtml(title)}</title>
  <link rel="icon" href="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#1e3a2f"/><path fill="#f4efe4" d="M12 3.2 13.7 8h5l-4 3 1.5 4.8L12 13.2 7.8 15.8 9.3 11l-4-3h5z"/></svg>')}">
  <link rel="stylesheet" href="/styles.css">
  <script src="/file-input.js" defer></script>
</head>
<body>
  <div class="atmosphere" aria-hidden="true"></div>
  <main class="shell ${wide ? 'shell-wide' : ''}">
    ${body}
  </main>
</body>
</html>`;
}

function flashHtml(flash) {
  if (!flash?.text) return '';
  const kind = flash.type === 'error' ? 'error' : 'ok';
  return `<p class="flash ${kind}" role="alert">${escapeHtml(flash.text)}</p>`;
}

function formatWhen(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(date);
}

export function renderPublic({ flash, csrf, prenom = '', code = '', target = null, pending = false }) {
  let result = '';
  if (target) {
    result = `<section class="result" aria-live="polite">
      <p class="kicker">${star()} Tu offres un cadeau à</p>
      <p class="target" data-target>${escapeHtml(target)}</p>
      <p class="hint">Garde la surprise jusqu’au jour J.</p>
    </section>`;
  } else if (pending) {
    result = `<section class="result quiet" aria-live="polite">
      <p class="hint" data-pending>Le tirage n’a pas encore eu lieu. Reviens un peu plus tard.</p>
    </section>`;
  }

  const body = `
    <header class="brand">
      ${star()}
      <p class="eyebrow">Noël en famille</p>
      <h1>Secret Santa</h1>
      <p class="lede">Entre ton prénom et le code que l’organisateur t’a remis.</p>
    </header>
    ${flashHtml(flash)}
    ${result}
    <form class="card" method="post" action="/lookup" autocomplete="off">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <div class="field">
        <label for="prenom">Prénom</label>
        <input id="prenom" name="prenom" type="text" required maxlength="80" autocapitalize="words" autocomplete="off" value="${escapeHtml(prenom)}">
      </div>
      <div class="field">
        <label for="code">Code personnel</label>
        <input id="code" name="code" type="text" required maxlength="20" autocapitalize="characters" spellcheck="false" autocomplete="off" value="${escapeHtml(code)}">
      </div>
      <button class="button" type="submit">Découvrir mon destinataire</button>
    </form>
    <p class="foot">Une personne, un cadeau, toute la famille.</p>`;

  return layout({ title: target ? 'Ton Secret Santa' : 'Secret Santa', body });
}

export function renderLogin({ flash, csrf }) {
  const body = `
    <header class="brand">
      ${star()}
      <p class="eyebrow">Organisateur</p>
      <h1>Espace réservé</h1>
      <p class="lede">Cette page sert à importer la liste, lancer le tirage et distribuer les codes.</p>
    </header>
    ${flashHtml(flash)}
    <form class="card" method="post" action="/admin/login" autocomplete="current-password">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
      <div class="field">
        <label for="password">Mot de passe</label>
        <input id="password" name="password" type="password" required maxlength="200" autocomplete="current-password">
      </div>
      <button class="button" type="submit">Entrer</button>
    </form>
    <p class="foot"><a href="/">Retour à la page publique</a></p>`;
  return layout({ title: 'Organisateur · Secret Santa', body });
}

export function renderAdmin({
  csrf,
  flash,
  participants,
  familyCount,
  drawn,
  drawnWhen,
  revealed,
  pairs,
}) {
  const count = participants.length;
  const status = drawn
    ? `Tirage effectué${drawnWhen ? ` le ${formatWhen(drawnWhen)}` : ''}. Les cibles restent cachées.`
    : 'Le tirage n’a pas encore été lancé.';

  const rows = participants.length
    ? participants.map((person) => `
        <tr data-person="${escapeHtml(person.firstName)}">
          <td>${escapeHtml(person.firstName)}</td>
          <td>${escapeHtml(person.family)}</td>
          <td class="code" data-code>${escapeHtml(person.code)}</td>
        </tr>`).join('')
    : `<tr><td colspan="3" class="empty">Aucun participant pour le moment. Importe un fichier Excel pour commencer.</td></tr>`;

  let revealBlock = '';
  if (drawn && revealed) {
    const pairRows = pairs.map((pair) => `
      <tr data-pair>
        <td>${escapeHtml(pair.giver)}</td>
        <td>${escapeHtml(pair.receiver)}</td>
      </tr>`).join('');
    revealBlock = `
      <section class="panel sensitive">
        <h2>Résultats révélés</h2>
        <p>Ces paires ne sont visibles que sur cette page. La page publique, elle, ne montre que la cible de la personne qui se connecte.</p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Offre</th><th>Reçoit</th></tr></thead>
            <tbody>${pairRows}</tbody>
          </table>
        </div>
        <form method="post" action="/admin/reveal">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <input type="hidden" name="action" value="hide">
          <button class="button secondary" type="submit">Masquer les résultats</button>
        </form>
      </section>`;
  } else if (drawn) {
    revealBlock = `
      <section class="panel sensitive">
        <h2>Révéler le tirage</h2>
        <p data-reveal="hidden">Par défaut, tu ne vois pas qui offre un cadeau à qui. La surprise reste intacte.</p>
        <form method="post" action="/admin/reveal">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <input type="hidden" name="action" value="ask">
          <button class="button danger" type="submit">Révéler tous les résultats</button>
        </form>
      </section>`;
  }

  const drawActions = count < 2
    ? `<p>Il faut au moins deux participants de familles différentes pour lancer le tirage.</p>`
    : `
      <form method="post" action="/admin/draw">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <button class="button" type="submit">${drawn ? 'Relancer le tirage' : 'Lancer le tirage'}</button>
      </form>
      ${drawn ? `<form method="post" action="/admin/reset">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <button class="button secondary" type="submit">Effacer le tirage</button>
      </form>` : ''}`;

  const exportBlock = count
    ? `<div class="actions">
        <a class="button secondary" href="/admin/export.xlsx">Télécharger les codes (.xlsx)</a>
        <a class="button secondary" href="/admin/imprimer">Page à imprimer</a>
      </div>`
    : '';

  const body = `
    <header class="topbar">
      <div>
        <p class="eyebrow">Noël en famille</p>
        <h1>Organisateur</h1>
      </div>
      <form method="post" action="/admin/logout">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <button class="button ghost" type="submit">Déconnexion</button>
      </form>
    </header>
    ${flashHtml(flash)}
    <section class="stats">
      <article>
        <p class="stat">${count}</p>
        <p>participant${count > 1 ? 's' : ''}</p>
      </article>
      <article>
        <p class="stat">${familyCount}</p>
        <p>famille${familyCount > 1 ? 's' : ''}</p>
      </article>
      <article class="span">
        <p data-draw-status="${drawn ? 'done' : 'pending'}">${escapeHtml(status)}</p>
      </article>
    </section>

    <section class="panel">
      <h2>Importer la liste</h2>
      <p>Le fichier Excel remplace toute la liste actuelle, et efface le tirage en cours. Colonnes attendues : <strong>Prénom</strong>, <strong>Famille</strong>, et éventuellement <strong>Code</strong>.</p>
      <p><a href="/admin/modele.xlsx">Télécharger le modèle</a></p>
      <form class="import" method="post" action="/admin/import" enctype="multipart/form-data">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <div class="field">
          <label for="file">Fichier .xlsx</label>
          <div class="file-row">
            <label class="file-button" for="file">Choisir un fichier</label>
            <span id="file-name">Aucun fichier choisi</span>
            <input id="file" name="file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required>
          </div>
        </div>
        <button class="button" type="submit">Analyser le fichier</button>
      </form>
    </section>

    <section class="panel">
      <h2>Participants</h2>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Prénom</th><th>Famille</th><th>Code</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      ${exportBlock}
    </section>

    <section class="panel">
      <h2>Tirage</h2>
      <p>Chacun offre un seul cadeau, à une personne d’une autre famille, et chacun en reçoit un seul. Le résultat forme une seule boucle.</p>
      <div class="actions">${drawActions}</div>
    </section>
    ${revealBlock}`;

  return layout({ title: 'Organisateur · Secret Santa', body, wide: true });
}

export function renderPreview({ csrf, flash, participants, currentCount, drawn }) {
  const rows = participants.map((person) => `
    <tr>
      <td>${escapeHtml(person.firstName)}</td>
      <td>${escapeHtml(person.family)}</td>
      <td class="code">${escapeHtml(person.code)}</td>
    </tr>`).join('');
  const families = new Set(participants.map((person) => person.familyKey)).size;
  const warning = currentCount
    ? `<p class="flash error" role="alert">Cette importation remplace les ${currentCount} participant${currentCount > 1 ? 's' : ''} actuel${currentCount > 1 ? 's' : ''}.${drawn ? ' Le tirage en cours sera effacé.' : ''}</p>`
    : '';

  const body = `
    <header class="brand">
      ${star()}
      <p class="eyebrow">Vérification</p>
      <h1>Importer ${participants.length} personne${participants.length > 1 ? 's' : ''}</h1>
      <p class="lede">${families} famille${families > 1 ? 's' : ''}. Les codes vides du fichier ont été générés. Rien n’est enregistré tant que tu ne confirmes pas.</p>
    </header>
    ${flashHtml(flash)}
    ${warning}
    <section class="panel">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Prénom</th><th>Famille</th><th>Code</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="actions">
        <form method="post" action="/admin/import/confirm">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <button class="button" type="submit">Remplacer la liste</button>
        </form>
        <form method="post" action="/admin/import/cancel">
          <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
          <button class="button secondary" type="submit">Annuler</button>
        </form>
      </div>
    </section>`;
  return layout({ title: 'Vérifier l’import · Secret Santa', body, wide: true });
}

export function renderImportErrors({ errors }) {
  const items = errors.map((error) => `<li>${escapeHtml(error)}</li>`).join('');
  const body = `
    <header class="brand">
      ${star()}
      <p class="eyebrow">Import</p>
      <h1>Le fichier n’a pas été accepté</h1>
      <p class="lede">La liste actuelle n’a pas été modifiée. Corrige le fichier, puis réessaie.</p>
    </header>
    <section class="panel">
      <ul class="errors" role="alert">${items}</ul>
      <p><a class="button" href="/admin">Retour à l’organisateur</a></p>
    </section>`;
  return layout({ title: 'Import refusé · Secret Santa', body, wide: true });
}

export function renderConfirm({
  csrf, eyebrow, title, lede, action, submitLabel, hidden = {},
}) {
  const fields = Object.entries(hidden)
    .map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`)
    .join('');
  const body = `
    <header class="brand">
      ${star()}
      <p class="eyebrow">${escapeHtml(eyebrow)}</p>
      <h1>${escapeHtml(title)}</h1>
      <p class="lede">${escapeHtml(lede)}</p>
    </header>
    <section class="card">
      <form method="post" action="${escapeHtml(action)}">
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        ${fields}
        <div class="actions">
          <button class="button" type="submit">${escapeHtml(submitLabel)}</button>
          <a class="button secondary" href="/admin">Annuler</a>
        </div>
      </form>
    </section>`;
  return layout({ title: `${title} · Secret Santa`, body });
}

export function renderPrint({ participants, publicUrl }) {
  const cards = participants.map((person) => `
    <article class="cut-card">
      <p class="eyebrow">Secret Santa</p>
      <h2>${escapeHtml(person.firstName)}</h2>
      <p class="family">Famille ${escapeHtml(person.family)}</p>
      <p class="code-line">Code <span class="code">${escapeHtml(person.code)}</span></p>
      ${publicUrl ? `<p class="url">${escapeHtml(publicUrl)}</p>` : ''}
      <p class="hint">Entre ton prénom et ce code pour découvrir à qui tu offres un cadeau.</p>
    </article>`).join('');

  const body = `
    <header class="topbar no-print">
      <div>
        <p class="eyebrow">À découper</p>
        <h1>Codes personnels</h1>
      </div>
      <a class="button ghost" href="/admin">Retour</a>
    </header>
    <p class="lede no-print">Remets chaque carte à la bonne personne. Le code ne dit pas qui a tiré qui.</p>
    <section class="cards">${cards}</section>`;
  return layout({ title: 'Codes à imprimer · Secret Santa', body, wide: true });
}

export function renderMessage({ title, lede, status = 200 }) {
  const body = `
    <header class="brand">
      ${star()}
      <h1>${escapeHtml(title)}</h1>
      <p class="lede">${escapeHtml(lede)}</p>
      <p class="foot"><a href="/">Page d’accueil</a></p>
    </header>`;
  return { status, html: layout({ title, body }) };
}
