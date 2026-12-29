/**
 * The title of the question whether an answer goes on although too few of its sentences have a source. The Runtime writes it in English, once for everybody who
 * reads it: the inbox, an email, a card of a chat program. A page finds in it what it says, and tells that in the language of its reader.
 */
export interface AskedAnswer {
  /** The title of the agent. */
  agent: string
  without: number
  claims: number
}

export const titleOfAsked = ({ agent, without, claims }: AskedAnswer): string =>
  `May the answer of "${agent}" go on? ${without} of its ${claims} ${claims === 1 ? 'sentence' : 'sentences'} ${without === 1 ? 'has' : 'have'} no source.`

const TITLE = /^May the answer of "(.*)" go on\? (\d{1,9}) of its (\d{1,9}) sentences? (?:has|have) no source\.$/su

/** Null: it asks something else. */
export function readTitleOfAsked(title: string): AskedAnswer | null {
  const [, agent, without, claims] = TITLE.exec(title) ?? []
  return agent === undefined ? null : { agent, without: Number(without), claims: Number(claims) }
}
