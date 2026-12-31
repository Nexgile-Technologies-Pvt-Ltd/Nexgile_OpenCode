/** From whom the page Memory shows entries. It stands in the address as one word: `programs`, `agents`, `program:CRM` or `agent:refund/letter-reader`. */
const PROGRAM = 'program:'
const AGENT = 'agent:'

export interface Which {
  from?: 'programs' | 'agents'
  source?: string
  package?: string
  agent?: string
}

/** Which entries this word asks for. Null: it asks for nothing that there is. */
function whichOf(from: string): Which | null {
  if (from === 'programs' || from === 'agents') return { from }
  if (from.startsWith(PROGRAM) && from.length > PROGRAM.length) return { from: 'programs', source: from.slice(PROGRAM.length) }
  const [, name, agent] = /^agent:([^/]+)\/([^/]+)$/.exec(from) ?? []
  return name && agent ? { package: name, agent } : null
}

/** `from`: as the field of the form has it, empty for everybody. An older link names the agent alone: `agent=refund/letter-reader`. */
export function fromAsked(query: URLSearchParams): { from: string; which: Which } {
  const from = query.get('from') ?? (query.has('agent') ? AGENT + query.get('agent') : '')
  const which = whichOf(from)
  return which === null ? { from: '', which: {} } : { from, which }
}

export const wordOfSource = (source: string): string => PROGRAM + source
export const wordOfAgent = (one: { package: string; agent: string }): string => `${AGENT}${one.package}/${one.agent}`

/** `refund/letter-reader`, as people read it. */
export const nameOfWord = (word: string): string => word.slice(word.indexOf(':') + 1)

/** What the numbers beside the list are about, as `growth.ts` names an agent. Programs have no name there. */
export const growthOf = ({ from, package: name, agent }: Which): string => (from === 'programs' ? OF_PROGRAMS : name && agent ? `${name}/${agent}` : '')
export const OF_PROGRAMS = '/'
