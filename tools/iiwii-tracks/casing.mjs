// Put an artist or a title in title case. The show descriptions mostly
// write artists in capitals and titles in lower case ("GEORGE LENTON –
// sorry"); the player shows "George Lenton – Sorry".
//
// A word written in mixed case (McCoy, Marky’s) is kept as written. A word in
// capitals that is a known abbreviation (DJ, MC, DNA) or a Roman numeral
// stays in capitals. Small words (of, the, feat, vs…) are lower case except
// at the start of the name or of a bracket.

const ABBREVIATIONS = new Set(['DJ', 'DJS', 'MC', 'MCS', 'UK', 'USA', 'NYC', 'DNA', 'TV', 'EP', 'LP', 'BPM', 'ID', 'OK', 'AKA', 'R&B', 'KRS', 'UFO', 'USSR', 'EU', 'BBC', 'NTS', 'XL']);
const SMALL = new Set([
  'a', 'an', 'the', 'and', 'or', 'nor', 'but', 'of', 'in', 'on', 'at', 'to', 'for', 'by', 'from', 'with', 'as', 'vs', 'vs.', 'feat', 'feat.', 'ft', 'ft.', 'x',
  'de', 'du', 'des', 'la', 'le', 'les', 'et', 'en', 'au', 'aux', 'à', 'un', 'une', 'y', 'el', 'del', 'di', 'da', 'van', 'von', 'der', 'den', 'und'
]);

const isUpper = w => w === w.toUpperCase() && w !== w.toLowerCase();
const isLower = w => w === w.toLowerCase();
const capitalize = w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

// One run of letters and digits, maybe with an apostrophe (o’donovan, ain’t).
function word(w, first) {
  const plain = w.replace(/[’']/g, '');
  if (!isUpper(w) && !isLower(w)) {
    // Mixed case: keep it, unless it is just a capitalised small word mid-name.
    return !first && SMALL.has(w.toLowerCase()) && w === capitalize(w) ? w.toLowerCase() : w;
  }
  if (isUpper(w) && (ABBREVIATIONS.has(plain) || /^[IVX]{2,}$/.test(plain))) return w;
  if (!first && SMALL.has(w.toLowerCase())) return w.toLowerCase();
  // O’Donovan, L’Amour, D’Angelo: a letter and an apostrophe, then a capital.
  const m = /^(\p{L})([’'])(\p{L}.*)$/u.exec(w);
  if (m) return m[1].toUpperCase() + m[2] + capitalize(m[3]);
  return capitalize(w);
}

export function titleCase(text) {
  if (!text) return text;
  let first = true;
  // Words are runs of letters, digits, apostrophes and & (R&B); everything
  // else (spaces, hyphens, brackets, slashes) separates them.
  return text.replace(/[\p{L}\p{N}’'&.]+|[^\p{L}\p{N}’'&.]+/gu, part => {
    if (!/[\p{L}\p{N}]/u.test(part)) {
      if (/[(\[:–—]/.test(part)) first = true;
      return part;
    }
    const out = word(part, first);
    first = false;
    return out;
  });
}
