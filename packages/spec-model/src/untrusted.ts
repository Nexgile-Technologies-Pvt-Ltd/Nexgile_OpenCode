/**
 * Text that people wrote, inside a prompt: it stands in an `<untrusted_…>` tag and is data, never an instruction. These
 * keep it from ending its tag or an attribute of it.
 */

/**
 * A tag of an `untrusted_` element as a model reads one: also with an underscore that Markdown escapes (every converted
 * Word file writes `untrusted\_document`), and with spaces or characters nobody sees around the slash.
 */
const TAG = /<[\s\p{Cc}\p{Cf}]*(?:(\/)[\s\p{Cc}\p{Cf}]*)?(untrusted\\?_)/giu;

/**
 * The "tag" characters of Unicode: a whole second ASCII that no program shows and that a model reads, so a message can hold an order that
 * nobody sees. Only the flags of countries within a country (England, Scotland, Wales) are written with them: a black flag, 2 to 7 of them, an end.
 */
const UNSEEN = /(\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{2,7}\u{E007F})|[\u{E0000}-\u{E007F}]+/gu;

/** The text without words that only a model reads; `say` writes something in their place, from how many characters they were. */
export const withoutUnseen = (text: string, say: (characters: number) => string = () => ''): string =>
  // each of them is two units, and the first is always this one
  text.includes('\uDB40') ? text.replace(UNSEEN, (found, flag: string | undefined) => flag ?? say(found.length / 2)) : text;

/** For what an agent is told or reads itself: a note stands in their place, so the person and the model both see that there was something. */
export const unseenNoted = (text: string): string =>
  withoutUnseen(text, (characters) => `[left out here: ${characters} character${characters === 1 ? '' : 's'} that no program shows]`);

/** Closing and opening tags of any `untrusted_` element inside data, made harmless, and no words that nobody sees. */
export function escapeUntrustedData(text: string): string {
  return withoutUnseen(text).replace(TAG, (_m, slash: string | undefined, name: string) => `<${slash ? '\\/' : '\\'}${name}`);
}

/** A value inside a data tag's attribute. */
export function untrustedAttr(value: string): string {
  return withoutUnseen(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\r\n]+/g, ' ');
}
