/** The name of an agent that asks for a person's suggestions says whose they are, because the use of a model is counted by the name of the agent. */
import { randomUUID } from 'node:crypto'

/** It stands in the names of files too. */
export const typingAgent = (person: string | null): string => `typing-${person ?? 'me'}-${randomUUID().slice(0, 8)}`
/** The person whose suggestions an agent asks for; null: nobody the host knows; undefined: it asks for something else. */
export const typistOf = (agent: string): string | null | undefined => {
  const name = /^typing-([\w-]+)-[0-9a-f]{8}$/.exec(agent)?.[1]
  return name === undefined ? undefined : name === 'me' ? null : name
}
