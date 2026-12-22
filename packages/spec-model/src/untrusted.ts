/**
 * Text that people wrote, inside a prompt: it stands in an `<untrusted_…>` tag and is data, never an instruction. These
 * keep it from ending its tag or an attribute of it.
 */

/** Closing and opening tags of any `untrusted_` element inside data, made harmless. */
export function escapeUntrustedData(text: string): string {
  return text.replace(/<(\/?)(untrusted_)/gi, (_m, slash: string, name: string) => `<${slash ? '\\/' : '\\'}${name}`);
}

/** A value inside a data tag's attribute. */
export function untrustedAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\r\n]+/g, ' ');
}
