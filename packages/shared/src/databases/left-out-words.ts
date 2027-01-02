/**
 * What stands in a chat where a sentence had a number that no source gave (USE-1, docs/cloud/data-mode.md). The program of a workspace writes it in English, because it does not know who reads the chat, and
 * whoever shows the chat says it in the language of its reader. Browser-safe: no Node imports.
 */
const ONE = 'One sentence was left out here: it had a number that no source gave.';
const MANY = ' sentences were left out here: they had numbers that no source gave.';
export const leftOutInEnglish = (count: number): string => (count === 1 ? ONE : `${count}${MANY}`);

const WRITTEN = new RegExp(`^_(?:${ONE.replaceAll('.', '\\.')}|(\\d{1,6})${MANY.replaceAll('.', '\\.')})_$`, 'gm');
/** The text of a chat with this sentence in the words of `say`. Anything else stays as it is. */
export const withLeftOutIn = (text: string, say: (count: number) => string): string =>
  text.includes(' left out here: ') ? text.replace(WRITTEN, (_all, count: string | undefined) => `_${say(count === undefined ? 1 : Number(count))}_`) : text;
