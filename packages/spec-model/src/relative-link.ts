/** How a document links a file of the repository: the address of the file from its own file. Pure and browser-safe. */

/** The characters a Markdown link's address cannot hold as they are; the service decodes them (`decodeURIComponent`). */
const UNSAFE_IN_ADDRESS = /[%\s()<>#?[\]\\]/g;

/** `encodeURIComponent` leaves `(` and `)` as they are, and a `)` would end the Markdown address: every one is encoded. */
function encodeSegment(segment: string): string {
  return segment.replace(UNSAFE_IN_ADDRESS, (c) => (c.charCodeAt(0) < 0x80 ? `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}` : encodeURIComponent(c)));
}

/**
 * The address of `target` (a repository path, file or folder) written in the file `from`: `../../src/a.ts` from
 * `.nexgile/steering/design-x.md`; `/src/a.ts` without a file.
 */
export function relativeLink(from: string | null, target: string): string {
  const to = target.split('/').filter(Boolean);
  if (!from) return `/${to.map(encodeSegment).join('/')}`;
  const dir = from.split('/').filter(Boolean).slice(0, -1);
  let common = 0;
  while (common < dir.length && common < to.length && dir[common] === to[common]) common++;
  const parts = [...Array<string>(dir.length - common).fill('..'), ...to.slice(common).map(encodeSegment)];
  return parts.length ? parts.join('/') : '.';
}
