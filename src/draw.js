import { normalizeName } from './names.js';

export class DrawError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DrawError';
  }
}

/**
 * Tirage en un seul cycle : chacun offre exactement un cadeau et en reçoit
 * exactement un. Interdit de se tirer soi-même ou quelqu'un de la même famille.
 *
 * Une famille plus grande que la moitié des participants rend le tirage
 * impossible : il n'y a pas assez de personnes extérieures pour recevoir
 * tous les cadeaux de cette famille.
 */
export function drawSecretSanta(participants, options = {}) {
  const rng = options.rng ?? Math.random;
  const people = prepare(participants);

  if (people.length < 2) {
    throw new DrawError('Tirage impossible : il faut au moins deux participants.');
  }

  const seenIds = new Set();
  for (const person of people) {
    if (seenIds.has(person.id)) {
      throw new DrawError('Tirage impossible : deux participants portent le même identifiant.');
    }
    seenIds.add(person.id);
  }

  const counts = new Map();
  for (const person of people) {
    counts.set(person.familyKey, (counts.get(person.familyKey) || 0) + 1);
  }

  if (counts.size < 2) {
    throw new DrawError(
      'Tirage impossible : tout le monde appartient à la même famille. Il faut au moins deux familles.',
    );
  }

  const total = people.length;
  for (const [familyKey, count] of counts) {
    if (count > total / 2) {
      const label = people.find((person) => person.familyKey === familyKey)?.family || familyKey;
      const noun = count > 1 ? 'personnes' : 'personne';
      throw new DrawError(
        `Tirage impossible : la famille « ${label} » compte ${count} ${noun} sur ${total}. ` +
          'Une famille ne peut pas dépasser la moitié des participants, sinon quelqu’un devrait offrir un cadeau à sa propre famille.',
      );
    }
  }

  let sequence = arrangeCircle(people, rng);
  if (!circleIsValid(sequence)) sequence = null;
  if (sequence) {
    const mixed = mixSequence(sequence, rng);
    if (circleIsValid(mixed)) sequence = mixed;
  } else {
    for (let attempt = 0; attempt < 8 && !sequence; attempt += 1) {
      const candidate = backtrackCycle(people, rng);
      if (candidate && circleIsValid(candidate)) sequence = candidate;
    }
  }

  if (!sequence || !circleIsValid(sequence)) {
    throw new DrawError(
      'Tirage impossible : aucun arrangement ne respecte les contraintes (personne ne s’offre un cadeau à soi-même, ni à quelqu’un de sa famille).',
    );
  }

  const assignments = [];
  for (let index = 0; index < sequence.length; index += 1) {
    const giver = sequence[index];
    const receiver = sequence[(index + 1) % sequence.length];
    assignments.push({ giverId: giver.id, receiverId: receiver.id });
  }
  return assignments;
}

function prepare(participants) {
  return participants.map((person, index) => {
    const family = String(person.family ?? person.famille ?? '').trim();
    const familyKey = person.familyKey ?? person.family_key ?? normalizeName(family);
    return {
      id: person.id ?? index + 1,
      name: String(person.name ?? person.first_name ?? person.prenom ?? '').trim(),
      family,
      familyKey,
    };
  });
}

function shuffle(items, rng) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rng() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

/**
 * Familles triées de la plus nombreuse à la plus petite, posées d'abord sur
 * les places paires puis sur les places impaires. Tant qu'aucune famille ne
 * dépasse la moitié, deux voisins du cercle (y compris le dernier et le
 * premier) sont toujours de familles différentes.
 * Le mélange des personnes dans chaque famille, puis les échanges valides,
 * rendent le tirage différent à chaque lancement.
 */
function arrangeCircle(people, rng) {
  const groups = new Map();
  for (const person of people) {
    if (!groups.has(person.familyKey)) groups.set(person.familyKey, []);
    groups.get(person.familyKey).push(person);
  }

  const ordered = [...groups.values()].map((members) => ({
    members: shuffle(members, rng),
    tie: rng(),
  }));
  ordered.sort((a, b) => b.members.length - a.members.length || a.tie - b.tie);

  const list = ordered.flatMap((group) => group.members);
  const total = list.length;
  const slots = new Array(total);
  let cursor = 0;
  for (let index = 0; index < total; index += 2) slots[index] = list[cursor++];
  for (let index = 1; index < total; index += 2) slots[index] = list[cursor++];
  return slots;
}

/** Secours si la construction échoue : cycle aléatoire avec retour arrière. */
function backtrackCycle(people, rng) {
  const total = people.length;
  const order = shuffle(people, rng);
  const used = new Array(total).fill(false);
  const path = [];
  let steps = 0;
  const limit = Math.min(250000, total * 8000);

  function bt() {
    if (steps++ > limit) return false;
    if (path.length === total) return true;
    const previous = order[path[path.length - 1]].familyKey;
    const first = order[path[0]].familyKey;
    const options = [];
    for (let index = 0; index < total; index += 1) {
      if (used[index]) continue;
      if (order[index].familyKey === previous) continue;
      if (path.length === total - 1 && order[index].familyKey === first) continue;
      options.push(index);
    }
    for (let index = options.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(rng() * (index + 1));
      [options[index], options[swap]] = [options[swap], options[index]];
    }
    for (const index of options) {
      used[index] = true;
      path.push(index);
      if (bt()) return true;
      path.pop();
      used[index] = false;
      if (steps > limit) return false;
    }
    return false;
  }

  const start = Math.floor(rng() * total);
  used[start] = true;
  path.push(start);
  if (!bt()) return null;
  return path.map((index) => order[index]);
}

function circleIsValid(sequence) {
  if (!sequence || sequence.some((person) => !person)) return false;
  const total = sequence.length;
  const ids = new Set();
  for (let index = 0; index < total; index += 1) {
    const current = sequence[index];
    const next = sequence[(index + 1) % total];
    if (ids.has(current.id)) return false;
    ids.add(current.id);
    if (current.id === next.id) return false;
    if (current.familyKey === next.familyKey) return false;
  }
  return ids.size === total;
}

function familiesAt(sequence, index, replacement) {
  const total = sequence.length;
  const normalized = ((index % total) + total) % total;
  const person = replacement.get(normalized) ?? sequence[normalized];
  return person.familyKey;
}

function canSwap(sequence, left, right) {
  if (left === right) return false;
  const total = sequence.length;
  const a = sequence[left];
  const b = sequence[right];
  if (a.familyKey === b.familyKey) return true;

  const replacement = new Map([
    [left, b],
    [right, a],
  ]);
  for (const position of [left, right]) {
    const family = familiesAt(sequence, position, replacement);
    const previous = familiesAt(sequence, position - 1, replacement);
    const next = familiesAt(sequence, position + 1, replacement);
    if (family === previous || family === next) return false;
  }
  return true;
}

/** Mélange l'ordre sans casser le cercle : le sens du cycle et les voisins changent. */
function mixSequence(sequence, rng) {
  const mixed = [...sequence];
  const rounds = mixed.length * 40;
  for (let round = 0; round < rounds; round += 1) {
    const left = Math.floor(rng() * mixed.length);
    const right = Math.floor(rng() * mixed.length);
    if (canSwap(mixed, left, right)) {
      [mixed[left], mixed[right]] = [mixed[right], mixed[left]];
    }
  }
  if (rng() < 0.5) mixed.reverse();
  return mixed;
}
