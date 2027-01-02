/** How many sentences of an answer have a source, how many of those about its own work are true, and with how much of what was asked it deals (docs/agents/sources-of-answers.md). */
export interface Share {
  claims: number
  held: number
  /** "0.8" */
  least: string
  /** Left out: nobody had to look at what the answer says of its own work. Null: nobody could. */
  deeds?: { said: number; held: number } | null | undefined
  /** Left out: nobody had to look at what was asked. Null: nobody could. */
  asks?: { asked: number; answered: number } | null | undefined
}
/** Whether only the sentences about the work itself were looked at. Then each of them has to be true, and no other one needs a source. */
export const isAboutWork = ({ claims, least, deeds }: Omit<Share, 'held'>): boolean => deeds !== undefined && (deeds === null ? Number(least) === 1 : deeds.said === claims)
/** Something that the answer says of its own work is not true, or nobody could look. */
export const isWorkWrong = ({ deeds }: Pick<Share, 'deeds'>): boolean => deeds !== undefined && (deeds === null || deeds.held < deeds.said)
/** Something that was asked is not in the answer, or nobody could look. */
export const lacksAnswers = ({ asks }: Pick<Share, 'asks'>): boolean => asks !== undefined && (asks === null || asks.answered < asks.asked)
/** Whether only what was asked was looked at: no sentence of the answer claims anything, or nobody needs a source for them. */
export const isAboutAsks = ({ claims, deeds, asks }: Pick<Share, 'claims' | 'deeds' | 'asks'>): boolean => asks !== undefined && claims === 0 && !deeds?.said
