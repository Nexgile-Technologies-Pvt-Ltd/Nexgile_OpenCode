/** What stands in one of two texts and not in the other, as it is written there. */
export interface Differs {
  /** In the text, and not in its translation. */
  missing: string[]
  /** In the translation alone. */
  added: string[]
  /** It says far less than the text. */
  isShort: boolean
}
