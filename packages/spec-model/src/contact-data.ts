/**
 * Contact data in text that people outside the team wrote: an e-mail address, a telephone number, a street address, a card
 * or account number. `withoutContactData` puts a word in its place, so that a model that reads the text cannot repeat it and
 * a sentence that a team shows around does not hold it. It is a net, not a promise: it knows the usual forms of the
 * languages our customers write in, and prefers to hide a long order number too much over showing a telephone number.
 * Pure and browser-safe.
 */

const EMAIL = /[\p{L}\p{N}._%+'-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,8}/gu;

/** An account number: two letters, two digits, then 11 to 30 letters and digits, also in groups of four. */
const IBAN = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g;

/**
 * Digits as a telephone or card number has them: a `+`, `00` or `(` may stand first, and spaces, dots, slashes, brackets
 * and hyphens between them. How many digits count is asked in `isNumberOfSomebody`.
 */
const NUMBER = /(?<![\p{L}\p{N}.,:/-])(?:\+|\(\+?)?\d(?:[ \t\u00a0./()-]{0,3}\d){6,22}(?![\p{L}\p{N}])/gu;

/** A house number: `12`, `12a`, `221B`. */
const HOUSE = '\\d{1,5}(?:[ ]?[a-zA-Z])?';
/**
 * A word of a name, with the hyphens and dots in it: `Karl-Marx`, `St.`. The next one begins behind a space, and each has an end: what a
 * customer writes is read here, and three hundred signs of `A-A-A-…` took six seconds when a hyphen could stand in a word and between two (#1865).
 */
const NAME = "\\p{Lu}[\\p{L}\\p{M}'’.-]{0,80}";
/** One to four of them. */
const NAMES = `${NAME}(?:[ ]+${NAME}){0,3}`;
const ADDRESSES: readonly RegExp[] = [
  // 12 Main Street, 221B Baker St.
  new RegExp(`(?<![\\p{L}\\p{N}])${HOUSE},?[ ]+(?:${NAME}[ ]+){1,4}(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Boulevard|Blvd|Court|Ct|Square|Sq|Terrace|Crescent|Highway|Hwy)\\b\\.?`, 'gu'),
  // Hauptstraße 12, Am Alten Markt 3a is not one we can tell from a sentence
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${NAME}[ ][ -]*){0,3}${NAME}(?:[Ss]traße|[Ss]trasse|[Ss]tr\\.|[Gg]asse|[Aa]llee|[Pp]latz|weg|straat|laan)[ ]+${HOUSE}(?![\\p{L}\\p{N}])`, 'gu'),
  // Calle Mayor 5, C/ Alcalá, 42, 14 rue de Rivoli, Via Roma 7, Rua Augusta 100
  new RegExp(`(?<![\\p{L}\\p{N}])(?:Calle|C/|Avenida|Avda\\.?|Plaza|Paseo|Via|Viale|Piazza|Rua|Avenue|Rue)[ ]+(?:(?:de|del|della|di|da|do|la|las|los|el|du|des)[ ]+)*${NAMES}[ ]*,?[ ]*(?:n\\.?º?[ ]*)?${HOUSE}(?![\\p{L}\\p{N}])`, 'gu'),
  new RegExp(`(?<![\\p{L}\\p{N}])${HOUSE},?[ ]+(?:bis[ ]+)?(?:rue|avenue|boulevard|place|chemin|impasse|quai)[ ]+(?:(?:de|du|des|la|le|les|l['’])[ ]*)*${NAMES}[ ]*`, 'gu'),
];

/** A date, a time or an amount is no number of somebody: `2026-12-20 14:30`, `1.250.000`, `20.12.2026`. */
const DATE = /^(?:\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./]\d{2,4})(?:[ \t]\d{1,2})?$/;
const THOUSANDS = /^\d{1,3}(?:[. \u00a0]\d{3}){1,6}$/;

function isNumberOfSomebody(found: string): boolean {
  const digits = found.replace(/\D/g, '').length;
  if (digits < 7) return false;
  if (DATE.test(found.trim())) return false;
  // 1.250.000 is an amount; 555 123 456 could be a telephone number, so only dots are amounts
  if (THOUSANDS.test(found) && found.includes('.')) return false;
  return true;
}

/** The text with each piece of contact data written as `[email]`, `[number]` or `[address]`. */
export function withoutContactData(text: string): string {
  let out = text.replace(EMAIL, '[email]').replace(IBAN, '[number]');
  for (const address of ADDRESSES) out = out.replace(address, (found) => `[address]${/\s$/.test(found) ? ' ' : ''}`);
  return out.replace(NUMBER, (found) => (isNumberOfSomebody(found) ? '[number]' : found));
}
