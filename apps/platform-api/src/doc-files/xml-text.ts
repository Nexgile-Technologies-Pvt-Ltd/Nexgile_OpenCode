/** Text for the XML of a file that is written as text (SGN-3): escaped, without the characters XML 1.0 does not have. */

const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g
const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }

/** Text or an attribute's value. A half character becomes U+FFFD. */
export const xmlText = (text: string): string => text.toWellFormed().replace(NOT_XML, '').replace(/[&<>"]/g, (c) => ENTITIES[c]!)
