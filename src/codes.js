import crypto from 'node:crypto';

/** Sans 0/O, 1/I/L : ces glyphes se confondent une fois le code recopié à la main. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function normalizeCode(value) {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

export function generateCode(length = 5) {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  }
  return out;
}

export function uniqueCode(used, length = 5) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const code = generateCode(length);
    if (!used.has(code)) {
      used.add(code);
      return code;
    }
  }
  throw new Error('Impossible de générer un code personnel unique.');
}
