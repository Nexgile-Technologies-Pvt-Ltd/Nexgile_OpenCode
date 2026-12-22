/** A web archive (MHTML): the page in it, as UTF-8. Confluence's "Export to Word" writes one and names it `.doc` (DRD-11). */
import PostalMime from 'postal-mime'

export async function pageOfArchive(bytes: Uint8Array): Promise<Uint8Array> {
  const { html } = await PostalMime.parse(bytes)
  if (!html) throw new Error('the archive holds no page')
  return new TextEncoder().encode(`\ufeff${html}`)
}
