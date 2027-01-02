/** How many sentences of an answer have a source, and how many of those about its own work are true (docs/agents/sources-of-answers.md#what-was-done). */
export interface Share {
  claims: number
  held: number
  /** "0.8" */
  least: string
  /** Left out: nobody had to look at what the answer says of its own work. Null: nobody could. */
  deeds?: { said: number; held: number } | null | undefined
}
/** Whether only the sentences about the work itself were looked at. Then each of them has to be true, and no other one needs a source. */
export const isAboutWork = ({ claims, least, deeds }: Omit<Share, 'held'>): boolean => deeds !== undefined && (deeds === null ? Number(least) === 1 : deeds.said === claims)
/** Something that the answer says of its own work is not true, or nobody could look. */
export const isWorkWrong = ({ deeds }: Pick<Share, 'deeds'>): boolean => deeds !== undefined && (deeds === null || deeds.held < deeds.said)
