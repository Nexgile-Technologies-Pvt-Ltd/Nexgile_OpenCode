/** Where a text is on its way to. */
export type ContentPlace = 'input' | 'from_outside' | 'to_model' | 'to_system'

export interface ContentFinding {
  /** What was found, for example `card_number`, `iban`, `email`, `secret`, `hidden_order`. */
  kind: string
  /** Where, in characters of the text that was checked. The text itself is not repeated here. */
  start: number
  end: number
}

export type ContentAnswer =
  /** The text may go on. In `text`, what the area hides is replaced by a sign such as `[card 1]`. */
  | { kind: 'pass'; text: string; findings: ContentFinding[] }
  /** It may go on only when a person approves it. */
  | { kind: 'ask'; text: string; findings: ContentFinding[] }
  | { kind: 'refuse'; findings: ContentFinding[] }

/** Looks at texts for things that must not go on, by the rules of the area (SHP-3). Others can bring checks of their own. */
export interface ContentChecks {
  /**
   * Checks one text.
   *
   * - Repeat: the same value in the same case gets the same sign.
   * - Restart: the signs of a case stay.
   * - Cancel: does not concern it.
   *
   * Rejects when a check does not answer. The caller takes that for `refuse`.
   */
  check(input: { areaId: string; caseId: string; place: ContentPlace; text: string }): Promise<ContentAnswer>

  /**
   * Puts the true values back in the place of their signs, for an action that needs them. Only the gateway calls it, and the result never
   * goes to a model or into the record.
   *
   * - Repeat: the same result. A sign that is not known stays as it is.
   * - Restart: the signs of a case stay.
   * - Cancel: does not concern it.
   */
  reveal(input: { areaId: string; caseId: string; text: string }): Promise<string>
}
