/** What is wrong with the passage of a comment, in words (RVW-1): the same on a page and in a file made from the document. */

type Translate = (key: string, values?: Record<string, unknown>) => string

/** `FindingKind` of `@nexgile/platform-client`. */
export type CommentKind = 'contradicts' | 'missing' | 'unclear' | 'twice' | 'differs'

/** "Contradicts", "Missing", "Unclear", "Written twice", "Differs": the words of `KindChip` in the web app. */
export function commentKindLabel(kind: CommentKind, t: Translate): string {
  switch (kind) {
    case 'contradicts':
      return t('specs.pieces.kind.contradicts')
    case 'missing':
      return t('specs.pieces.kind.missing')
    case 'unclear':
      return t('specs.pieces.kind.unclear')
    case 'twice':
      return t('specs.pieces.kind.twice')
    case 'differs':
      return t('specs.pieces.kind.differs')
  }
}
