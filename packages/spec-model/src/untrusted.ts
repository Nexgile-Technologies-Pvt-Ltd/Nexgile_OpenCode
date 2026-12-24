/**
 * Text that people wrote, inside a prompt: it stands in an `<untrusted_…>` tag and is data, never an instruction. These
 * keep it from ending its tag or an attribute of it.
 */

/**
 * A tag of an `untrusted_` element as a model reads one: also with an underscore that Markdown escapes (every converted
 * Word file writes `untrusted\_document`), and with spaces or characters nobody sees around the slash.
 */
const TAG = /<[\s\p{Cc}\p{Cf}]*(?:(\/)[\s\p{Cc}\p{Cf}]*)?(untrusted\\?_)/giu;

/** Closing and opening tags of any `untrusted_` element inside data, made harmless. */
export function escapeUntrustedData(text: string): string {
  return text.replace(TAG, (_m, slash: string | undefined, name: string) => `<${slash ? '\\/' : '\\'}${name}`);
}

/** A value inside a data tag's attribute. */
export function untrustedAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\r\n]+/g, ' ');
}
