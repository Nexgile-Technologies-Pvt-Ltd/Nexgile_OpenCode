/**
 * What the check of a package, the Runtime and the pages share about agents for people without an account (docs/agents/public-agents.md).
 */
import { saysPerson } from '../judges/propose.ts'
import type { Agent, AgentPackage, DataSchema, Json, PublicAgent, PublicLanguage, PublicProof, Read } from '../schema/index.ts'
import { PUBLIC_LANGUAGES } from '../schema/public-agents.ts'

export { PUBLIC_LANGUAGES, type PublicAgent, type PublicLanguage, type PublicProof, type PublicWords, VISITOR_ROLE } from '../schema/public-agents.ts'

export type VisitorsAgent = Agent & { chat: NonNullable<Agent['chat']> & { public: PublicAgent } }

/** Whether the package says of this agent that it is made for people without an account. */
export const isForVisitors = (agent: Agent): agent is VisitorsAgent => agent.chat?.public !== undefined
export const visitorsAgents = ({ agents }: Pick<AgentPackage, 'agents'>): VisitorsAgent[] => Object.values(agents).filter(isForVisitors)

/** How a visitor has to prove who they are before they see one word of what this tool gives. Undefined: everybody may see it. */
export const proofOf = ({ tools }: PublicAgent, ref: string): PublicProof | undefined => tools.find(({ use }) => use === ref)?.proof
/** Whether a visitor may have this tool at all. */
export const isPublicTool = ({ tools }: PublicAgent, ref: string): boolean => tools.some(({ use }) => use === ref)

/** The languages of its words, in the order of the format. */
export const languagesOfPublic = ({ texts }: Pick<PublicAgent, 'texts'>): PublicLanguage[] => PUBLIC_LANGUAGES.filter((language) => texts[language] !== undefined)
/** The first of the wanted languages that the package has words in, and else its first one. `de-AT` is German. */
export function languageFor(of: Pick<PublicAgent, 'texts'>, wanted: readonly string[]): PublicLanguage {
  const has = languagesOfPublic(of)
  for (const one of wanted) {
    const found = has.find((language) => language === one.toLowerCase().split(/[-_]/)[0])
    if (found) return found
  }
  return has[0]!
}

// --- A field of a result, by its path -----------------------------------------------------------------------------------------------------

/** `customer.email` in the shape of a result. `isAlways`: neither it nor anything around it can be missing or empty. */
export function atPath(schema: DataSchema, path: string): { schema: DataSchema; isAlways: boolean } | null {
  let [at, isAlways] = [schema, true]
  for (const name of path.split('.')) {
    if (at.type !== 'object' || !Object.hasOwn(at.properties, name)) return null
    const next = at.properties[name]!
    isAlways &&= (at.required ?? []).includes(name) && next.nullable !== true
    at = next
  }
  return { schema: at, isAlways }
}

/** The same in a result. Undefined when it is not there. */
export function valueAt(value: Json | undefined, path: string): Json | undefined {
  let at = value
  for (const name of path.split('.')) {
    if (typeof at !== 'object' || at === null || Array.isArray(at) || !Object.hasOwn(at, name)) return undefined
    at = at[name]
  }
  return at
}

const lastOf = (path: string): string => path.slice(path.lastIndexOf('.') + 1)
/** Whoever asks for a thing has said this already, so it proves nothing. A code by email goes to the address, whoever has said it. */
export const isSaidBefore = ({ input }: Pick<Read, 'input'>, path: string): boolean => Object.hasOwn(input.properties, lastOf(path))

/**
 * The fields of a result with which somebody can prove that it is theirs, by the way: those that are always there and hold one text, or for a number
 * also a whole number. The ones whose name says so come first. None for a list: what is in it can belong to several people.
 */
export function proofFieldsOf(read: Pick<Read, 'input' | 'output'>): Record<'email' | 'number', string[]> {
  const found: { path: string; type: string }[] = []
  const walk = (schema: DataSchema, before: string, depth: number): void => {
    if (schema.type !== 'object') return
    for (const [name, field] of Object.entries(schema.properties)) {
      if (!(schema.required ?? []).includes(name) || field.nullable === true) continue
      if (field.type === 'object' && depth < 5) walk(field, `${before}${name}.`, depth + 1)
      else if (field.type === 'string' || field.type === 'integer') found.push({ path: `${before}${name}`, type: field.type })
    }
  }
  walk(read.output, '', 1)
  const first = (paths: string[], is: (name: string) => boolean): string[] => [...paths.filter((path) => is(lastOf(path))), ...paths.filter((path) => !is(lastOf(path)))]
  return {
    email: first(found.filter(({ type }) => type === 'string').map(({ path }) => path), (name) => /e_?mail$/i.test(name)),
    // the number of a person comes before that of a thing
    number: first(first(found.map(({ path }) => path).filter((path) => !isSaidBefore(read, path)), (name) => /(?:number|no|nr|id|code)$/i.test(name)), (name) => saysPerson(name.replace(/_?(?:number|no|nr|id|code)$/i, ''))),
  }
}

// --- What says something about a person ---------------------------------------------------------------------------------------------------

export interface Personal {
  /** The fields that are meant, each once, in the order of the result. */
  fields: string[]
  /** `marked`: the business map says so. `sounds_like`: only their names do. `nobody_knows`: the read does not say which object it gives. */
  sure: 'marked' | 'sounds_like' | 'nobody_knows'
  /** A field at the top that could hold the address of the person, for the sentence that says how it is repaired. */
  address: string | null
}

/** What documents and the web give: their parts are for everybody who may read them, and no record of a system. */
const givesDocuments = (call: Read['call']): boolean => ['search', 'facts', 'ask_facts', 'page', 'ask_web', 'resource'].some((way) => way in call)

function* fieldsOf(schema: DataSchema): Generator<[name: string, schema: DataSchema]> {
  if (schema.type === 'array') yield* fieldsOf(schema.items)
  else if (schema.type === 'object') for (const [name, field] of Object.entries(schema.properties)) {
    yield [name, field]
    yield* fieldsOf(field)
  }
}

/** What a read says about people, or null when nothing speaks for it. */
export function personalIn({ objects }: Pick<AgentPackage, 'objects'>, read: Pick<Read, 'object' | 'call' | 'output'>): Personal | null {
  const all = [...fieldsOf(read.output)]
  const object = read.object !== undefined && Object.hasOwn(objects, read.object) ? objects[read.object]! : undefined
  const isMarked = (name: string): boolean => object !== undefined && Object.hasOwn(object.fields, name) && object.fields[name]!.personal === true
  const once = (is: (name: string) => boolean): string[] => [...new Set(all.map(([name]) => name).filter(is))]
  const address = (read.output.type === 'object' && Object.keys(read.output.properties).find((name) => /e_?mail$/i.test(name))) || null
  const marked = once(isMarked)
  if (marked.length > 0) return { fields: marked, sure: 'marked', address }
  if (object === undefined && !givesDocuments(read.call)) return { fields: [], sure: 'nobody_knows', address }
  const sounds = once(saysPerson)
  return sounds.length > 0 ? { fields: sounds, sure: 'sounds_like', address } : null
}
