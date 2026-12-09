import assert from 'node:assert/strict';
import test from 'node:test';
import { DrawError, drawSecretSanta } from '../src/draw.js';
import { normalizeName } from '../src/names.js';

function familyKey(person) {
  return person.familyKey ?? normalizeName(person.family);
}

function assertValidDraw(assignments, people) {
  assert.equal(assignments.length, people.length);
  const byId = new Map(people.map((person) => [person.id, person]));
  const givers = new Set();
  const receivers = new Set();
  const next = new Map();

  for (const assignment of assignments) {
    assert.equal(givers.has(assignment.giverId), false);
    assert.equal(receivers.has(assignment.receiverId), false);
    givers.add(assignment.giverId);
    receivers.add(assignment.receiverId);
    assert.notEqual(assignment.giverId, assignment.receiverId);
    const giver = byId.get(assignment.giverId);
    const receiver = byId.get(assignment.receiverId);
    assert.ok(giver && receiver);
    assert.notEqual(familyKey(giver), familyKey(receiver));
    next.set(assignment.giverId, assignment.receiverId);
  }

  assert.equal(givers.size, people.length);
  assert.equal(receivers.size, people.length);

  let current = people[0].id;
  const seen = new Set();
  for (let step = 0; step < people.length; step += 1) {
    assert.equal(seen.has(current), false);
    seen.add(current);
    current = next.get(current);
  }
  assert.equal(current, people[0].id);
  assert.equal(seen.size, people.length);
}

function fixedPeople() {
  return [
    { id: 1, name: 'Camille', family: 'Dupont' },
    { id: 2, name: 'Noah', family: 'Dupont' },
    { id: 3, name: 'Lucas', family: 'Martin' },
    { id: 4, name: 'Léa', family: 'Martin' },
    { id: 5, name: 'Inès', family: 'Bernard' },
    { id: 6, name: 'Adam', family: 'Bernard' },
  ];
}

function population(sizes) {
  const people = [];
  let id = 1;
  sizes.forEach((size, familyIndex) => {
    for (let index = 0; index < size; index += 1) {
      people.push({ id: id++, name: `P${id}`, family: `Famille ${familyIndex + 1}` });
    }
  });
  return people;
}

function randomPartition(total, rng) {
  const max = Math.floor(total / 2);
  const sizes = [];
  let left = total;
  while (left > 0) {
    const size = 1 + Math.floor(rng() * Math.min(max, left));
    sizes.push(size);
    left -= size;
  }
  return sizes;
}

test('respecte les contraintes sur de nombreux tirages', () => {
  const people = fixedPeople();
  const signatures = new Set();
  for (let run = 0; run < 80; run += 1) {
    const assignments = drawSecretSanta(people);
    assertValidDraw(assignments, people);
    signatures.add(assignments.map((item) => `${item.giverId}->${item.receiverId}`).sort().join('|'));
  }
  assert.ok(signatures.size > 1, 'le tirage doit varier d’une exécution à l’autre');
});

test('réussit quand une famille fait exactement la moitié', () => {
  const people = population([3, 3]);
  for (let run = 0; run < 30; run += 1) {
    assertValidDraw(drawSecretSanta(people), people);
  }
});

function partitionsUpToHalf(total) {
  const max = Math.floor(total / 2);
  const found = [];
  const current = [];
  function walk(remaining, maxSize) {
    if (remaining === 0) {
      if (current.length >= 2) found.push([...current]);
      return;
    }
    const upper = Math.min(maxSize, remaining, max);
    for (let size = upper; size >= 1; size -= 1) {
      current.push(size);
      walk(remaining - size, size);
      current.pop();
    }
  }
  walk(total, max);
  return found;
}

test('réussit pour toutes les répartitions faisables jusqu’à 9 personnes', () => {
  for (let total = 2; total <= 9; total += 1) {
    for (const sizes of partitionsUpToHalf(total)) {
      const people = population(sizes);
      assertValidDraw(drawSecretSanta(people), people);
      assertValidDraw(drawSecretSanta(people), people);
    }
  }
});

test('réussit pour des répartitions aléatoires faisables', () => {
  for (let total = 2; total <= 24; total += 1) {
    for (let trial = 0; trial < 4; trial += 1) {
      const people = population(randomPartition(total, Math.random));
      assertValidDraw(drawSecretSanta(people), people);
    }
  }
});

test('traite les variantes d’accents d’une famille comme la même famille', () => {
  const people = [
    { id: 1, name: 'A', family: 'Été' },
    { id: 2, name: 'B', family: 'ete' },
    { id: 3, name: 'C', family: 'Hiver' },
    { id: 4, name: 'D', family: 'Automne' },
  ];
  for (let run = 0; run < 20; run += 1) {
    const assignments = drawSecretSanta(people);
    assertValidDraw(assignments, people);
    const next = new Map(assignments.map((item) => [item.giverId, item.receiverId]));
    assert.notEqual(next.get(1), 2);
    assert.notEqual(next.get(2), 1);
  }
});

test('refuse une famille plus grande que la moitié', () => {
  const people = [
    { id: 1, name: 'A', family: 'Grande' },
    { id: 2, name: 'B', family: 'Grande' },
    { id: 3, name: 'C', family: 'Grande' },
    { id: 4, name: 'D', family: 'Petite' },
  ];
  assert.throws(
    () => drawSecretSanta(people),
    (error) => {
      assert.ok(error instanceof DrawError);
      assert.match(error.message, /Tirage impossible/);
      assert.match(error.message, /Grande/);
      assert.match(error.message, /moitié/);
      assert.match(error.message, /3 personnes sur 4/);
      return true;
    },
  );
});

test('refuse une seule famille et un participant seul', () => {
  assert.throws(
    () => drawSecretSanta([
      { id: 1, family: 'Dupont' },
      { id: 2, family: 'Dupont' },
      { id: 3, family: 'Dupont' },
    ]),
    /même famille/,
  );
  assert.throws(() => drawSecretSanta([{ id: 1, family: 'Dupont' }]), /au moins deux/);
});
