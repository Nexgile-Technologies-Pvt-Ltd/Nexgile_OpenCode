/**
 * Whether some words only repeat what the company map says (USE-5): "a paid order in the last three months" beside 90 days there, "more than twenty orders" beside 20. A model that reads a document
 * likes to call such a pair a contradiction, and a program knows better. Each word of the one has to stand in the other, in the same order, with numbers and periods written the same way.
 *
 * Pure and browser-safe.
 */
const NUMBERS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90, hundred: 100,
  zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12, vierzehn: 14, fünfzehn: 15, zwanzig: 20, dreißig: 30, vierzig: 40, fünfzig: 50, sechzig: 60, neunzig: 90, hundert: 100,
  deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, quatorze: 14, quinze: 15, vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, cent: 100,
};
/** Days of a period. A month has 30 and a year twelve of them, so that 90 days are three months. */
const DAYS: ReadonlyArray<readonly [RegExp, number]> = [
  [/^(?:days?|tage?n?|jours?)$/u, 1], [/^(?:weeks?|wochen?|semaines?)$/u, 7], [/^(?:months?|monate?n?|mois)$/u, 30], [/^(?:quarters?|quartale?n?|trimestres?)$/u, 90], [/^(?:years?|jahre?n?|ans?|années?)$/u, 360],
];
/** Words that say nothing alone. "With", "without" and "not" are none of them. */
const EMPTY = new Set('a an the of in is are was were it its that which who our we by to at on for and than der die das den dem des ein eine einen einem einer eines ist sind war waren im in von und als wir unser unsere le la les un une des du de est sont et que qui dans nos notre'.split(' '));

function wordsOf(text: string): string[] {
  const parts = text.normalize('NFKC').toLowerCase().replace(/(\p{N})[.,](?=\p{N}{3}(?!\p{N}))/gu, '$1').match(/\p{L}+|\p{N}+(?:[.,]\p{N}+)?/gu) ?? [];
  const out: string[] = [];
  for (const [at, part] of parts.entries()) {
    const days = DAYS.find(([unit]) => unit.test(part))?.[1];
    const before = out.at(-1);
    if (days !== undefined && before !== undefined && /^\p{N}/u.test(before)) out.splice(-1, 1, `${Number(before.replace(',', '.')) * days} days`);
    else if (days !== undefined && /^(?:an?|un|ein(?:e[mnrs]?)?)$/u.test(parts[at - 1] ?? '')) out.push(`${days} days`);
    else if (Object.hasOwn(NUMBERS, part)) out.push(String(NUMBERS[part]));
    else if (!EMPTY.has(part)) out.push(part.length > 3 ? part.replace(/s$/, '') : part);
  }
  return out;
}

/** `words` say nothing that `says` does not: each of them stands there, in this order. True as well for words that say nothing at all. */
export function repeats(words: string, says: string): boolean {
  const there = wordsOf(says);
  let at = 0;
  for (const word of wordsOf(words)) {
    const found = there.indexOf(word, at);
    if (found < 0) return false;
    at = found + 1;
  }
  return true;
}
