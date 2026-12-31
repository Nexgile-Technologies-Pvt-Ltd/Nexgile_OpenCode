/** The choice of a connection in a header, for callers whose request has no field for it: an agent of another kit, a tool, and a program that asks over A2A. */
import type { NamedChoices } from './choose.ts'

/** `Nexgile-Connections: supplier=south, ledger=de`. The program around an agent sends it, and never the agent itself. */
export const CHOICES_HEADER = 'nexgile-connections'
const MOST_CHOSEN = 50

/** Undefined: the header is not there. Null: it says something else. */
export function choicesInHeader(header: string | null): NamedChoices | undefined | null {
  if (header === null || header.trim() === '') return undefined
  const pairs = header.split(',').map((one) => /^\s*([a-z0-9][a-z0-9-]{0,99})\s*=\s*([a-z0-9][a-z0-9-]{0,99})\s*$/.exec(one))
  if (pairs.length > MOST_CHOSEN || pairs.includes(null) || new Set(pairs.map((one) => one![1])).size < pairs.length) return null
  return Object.fromEntries(pairs.map((one) => [one![1]!, one![2]!]))
}
export const NO_CHOICES_IN_HEADER = 'The header Nexgile-Connections names connections and the choice for each: "supplier=south, ledger=de".'
