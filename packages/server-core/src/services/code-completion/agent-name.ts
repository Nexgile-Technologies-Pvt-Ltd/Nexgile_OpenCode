/** The name of an agent that asks for a person's suggestions says whose they are, because the use of a model is counted by the name of the agent. */
import { randomUUID } from 'node:crypto'

/** It stands in the names of files too. */
export const typingAgent = (person: string | null): string => `typing-${person ?? 'me'}-${randomUUID().slice(0, 8)}`
/** The same for the look through the notes of a memory (WIS-7). */
export const tidyingAgent = (person: string | null): string => `tidying-${person ?? 'me'}-${randomUUID().slice(0, 8)}`
/** The same for the look back at a chat (WIS-6). */
export const lookingBackAgent = (person: string | null): string => `looking-${person ?? 'me'}-${randomUUID().slice(0, 8)}`
/** Neither a chat nor suggestions while somebody types: it counts as other work. */
export const isOtherWork = (agent: string): boolean => /^(?:tidying|looking)-/.test(agent)
/** The person whose suggestions an agent asks for, whose notes it looks through, or for whom it looks back at a chat; null: nobody the host knows; undefined: it asks for something else. */
export const typistOf = (agent: string): string | null | undefined => {
  const name = /^(?:typing|tidying|looking)-([\w-]+)-[0-9a-f]{8}$/.exec(agent)?.[1]
  return name === undefined ? undefined : name === 'me' ? null : name
}
