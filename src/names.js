/**
 * Clé de comparaison des prénoms et des familles :
 * insensible à la casse, aux accents et aux ligatures françaises courantes.
 */
export function normalizeName(value) {
  return String(value ?? '')
    .replace(/œ/g, 'oe')
    .replace(/Œ/g, 'OE')
    .replace(/æ/g, 'ae')
    .replace(/Æ/g, 'AE')
    .replace(/[’‘ʼ]/g, "'")
    .replace(/[–—]/g, '-')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

export function cleanLabel(value) {
  return String(value ?? '')
    .replace(/[’‘ʼ]/g, "'")
    .replace(/[–—]/g, '-')
    .trim()
    .replace(/\s+/g, ' ');
}
