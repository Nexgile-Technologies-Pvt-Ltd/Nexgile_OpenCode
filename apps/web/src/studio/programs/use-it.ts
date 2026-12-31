/**
 * What the page "Use it from a program" of Studio makes its example of (TLK-3, docs/agents/ready-code.md), without React: the files of a version say the fields and
 * the starts, and the Runtime in which it works has said where it is and what programs can use there. What nobody has said is asked of the person or named.
 */
import { type Chosen, type CodeFacts, type CodeRight, queryOf } from '@nexgile/agent-spec/program-code'
import type { PackageFacts } from '@nexgile/agent-spec/program-facts'
import type { StudioPlaceForPrograms } from '@nexgile/platform-client'

export type UsedKind = CodeFacts['kind']
export interface UsedOne {
  kind: UsedKind
  package: string
  name: string
}
/** Where a program calls it. `programs` null: nobody has said what programs can use there. */
export interface CalledAt extends Pick<StudioPlaceForPrograms, 'area' | 'programs'> {
  address: string
}

/** The version of the project that is not at work, in the address of the page. */
export const NEWEST = 'newest'
export const keyOfPlace = ({ runtime, area }: Pick<StudioPlaceForPrograms, 'runtime' | 'area'>): string => `${runtime.id}.${area}`
/** The place that the address names, else the first one: there real work comes first. Null: the newest version. */
export const placeIn = (places: readonly StudioPlaceForPrograms[], wanted: string | null): StudioPlaceForPrograms | null => (wanted === NEWEST ? null : (places.find((place) => keyOfPlace(place) === wanted) ?? places[0] ?? null))

/** What somebody has to put in the place of a name that Studio does not know. */
export const EXAMPLE_ADDRESS = 'https://agents.example.com'
export const EXAMPLE_AREA = 'finance'
/** An address as a person typed it, without the end that would double a slash. Null: a program cannot call it. */
export function addressTyped(text: string): string | null {
  const address = text.trim().replace(/\/+$/, '')
  if (!URL.canParse(address)) return null
  const { protocol, username, password, search, hash } = new URL(address)
  return (protocol === 'https:' || protocol === 'http:') && username + password + search + hash === '' ? address : null
}
export const isArea = (text: string): boolean => /^[a-z][a-z0-9-]{0,62}$/.test(text)

const kindPath = ({ kind }: Pick<UsedOne, 'kind'>): string => `${kind}s`
export function codeFactsOf(known: PackageFacts, of: UsedOne, { address, area, programs }: CalledAt): CodeFacts {
  const { talks, workflows: _, packageTitle: __, ...facts } = known
  const has = (part: 'chat' | 'files' | 'a2a'): boolean => programs === null || programs.has.includes(part)
  // Nobody has said: the last part of the address is then the name, as the Runtime gives it to the first one that has it
  const open = programs === null ? of.name : programs.open.find(({ kind, name }) => kind === of.kind && name === of.name)?.address
  const a2a = open === undefined ? null : `${address}/a2a/${area}/${open}`
  return {
    ...facts, ...of, area, address,
    // Studio does not know the other packages of an area, so an example names its own
    isNameTwice: true,
    a2a: { isPartOn: has('a2a'), isOpen: a2a !== null, address: a2a, card: a2a && `${a2a}/.well-known/agent-card.json` },
    tool: `${address}/api/v1/areas/${area}/${kindPath(of)}/${of.package}/${of.name}/mcp`, webhookHosts: null, hasFiles: has('files'), hasChat: talks && has('chat'),
  }
}

/** The example goes to an address over A2A that nobody has said yet: an administrator opens it for programs first. */
export const isAddressExpected = ({ programs }: Pick<CalledAt, 'programs'>, needs: readonly CodeRight[]): boolean => programs === null && needs.some((right) => right === 'ask' || right === 'answer' || right === 'talk')

/** The same page in the Console of the Runtime, with the same choice: there somebody makes a key and tries it. */
export const consolePageOf = ({ address, area }: Pick<CalledAt, 'address' | 'area'>, { kind, package: name, name: id }: UsedOne, chosen: Chosen): string =>
  `${address}/areas/${area}/${kind === 'agent' ? `agents/${name}/${id}` : `starts/${name}.${id}`}/code${queryOf({ ...chosen, workflow: null })}`
