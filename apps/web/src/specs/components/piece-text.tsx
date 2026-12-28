/** The texts of the shared pieces (UIK-3) are short: a longer one is cut for the eye, and read out whole. */
export const TITLE_LIMIT = 60
export const SENTENCE_LIMIT = 160

/** `text` on one line, within `limit` characters: a longer one ends with "…". */
export function cutAt(text: string, limit: number): string {
  const signs = Array.from(text.replace(/\s+/g, ' ').trim())
  return signs.length > limit ? `${signs.slice(0, limit - 1).join('').trimEnd()}…` : signs.join('')
}

export function PieceText({ children, limit }: { children: string; limit: number }) {
  const shown = cutAt(children, limit)
  if (!shown.endsWith('…') || shown === children.trim()) return <>{shown}</>
  return (
    <>
      <span aria-hidden="true" title={children}>{shown}</span>
      <span className="sr-only">{children}</span>
    </>
  )
}
