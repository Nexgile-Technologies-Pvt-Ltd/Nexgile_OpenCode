/**
 * The names of things in an answer about connections (LNK-1): `<kind>:<id>`, the same in `of`, `nodes` and `edges`. Pure.
 *
 * - `spec:<spec id>`; `feature:`, `design:` and `page:<document id>`; `knowledge:`, `work_item:`, `theme:`, `feedback:`, `test:<id>`;
 * - `requirement:` and `criterion:<document id>/<number>` (`criterion:…/AC-CHK-003.1`, `criterion:…/1.2~2` for the second one written with that number);
 * - `pull_request:<host>/<owner/name>#<number>`, the repository in lower case, since a host's names ignore letter case;
 * - `work_item:SHOP-2`, `test:TC-1` and `theme:THM-3` name the same things in `of`; an answer has their ids;
 * - `code:<owner/name>/<path>` and `source:<id of the row>`, which only an answer has.
 */
import { CONNECTION_REF_MAX_CHARS, CONNECTION_STARTS, PULL_REQUEST_HOSTS, type ConnectionKind } from '@nexgile/platform-client'
import { kindOfAnchorId, parseStableCriterionId, writtenAnchorId } from '@nexgile/spec-model'

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const PULL_REQUEST = /^([a-z_]+)\/([^\s#]{1,512})#([1-9][0-9]{0,8})$/

/** What `of` names. `document` stands for whichever page the document is, a note of the project's knowledge included. */
export type Start =
  | { kind: 'spec' | 'document' | 'knowledge' | 'work_item' | 'theme' | 'test'; id: string }
  /** By the number people know it by; `project` is what a work item's key begins with. */
  | { kind: 'work_item' | 'theme' | 'test'; number: number; project: string | null }
  | { kind: 'place'; documentId: string; anchor: string }
  | { kind: 'pull_request'; host: string; repository: string; number: number }

/** The keys people know things by. */
const KEYS = { work_item: /^([A-Z][A-Z0-9]*)-([1-9][0-9]{0,8})$/i, test: /^(TC)-([1-9][0-9]{0,8})$/i, theme: /^(THM)-([1-9][0-9]{0,8})$/i } as const

const DOCUMENTS: ReadonlySet<string> = new Set(['document', 'feature', 'design', 'page'])
const STARTS: ReadonlySet<string> = new Set([...CONNECTION_STARTS, 'document'])

/** What `text` names, or null when it is no name that can be asked about. */
export function parseStart(text: string): Start | null {
  if (text.length > CONNECTION_REF_MAX_CHARS) return null
  const colon = text.indexOf(':')
  const [kind, rest] = [text.slice(0, colon), text.slice(colon + 1)]
  if (colon < 1 || !STARTS.has(kind)) return null
  if (kind === 'pull_request') {
    const m = PULL_REQUEST.exec(rest)
    return m && (PULL_REQUEST_HOSTS as readonly string[]).includes(m[1]!) ? { kind, host: m[1]!, repository: m[2]!.toLowerCase(), number: Number(m[3]) } : null
  }
  if (kind === 'requirement' || kind === 'criterion') {
    const slash = rest.indexOf('/')
    const [documentId, anchor] = [rest.slice(0, slash).toLowerCase(), rest.slice(slash + 1).trim()]
    return slash > 0 && UUID.test(documentId) && anchor ? { kind: 'place', documentId, anchor } : null
  }
  if (kind === 'work_item' || kind === 'test' || kind === 'theme') {
    const key = KEYS[kind].exec(rest)
    if (key) return { kind, number: Number(key[2]), project: kind === 'work_item' ? key[1]!.toUpperCase() : null }
  }
  const id = rest.toLowerCase()
  if (!UUID.test(id)) return null
  return { kind: DOCUMENTS.has(kind) ? 'document' : (kind as 'spec' | 'knowledge' | 'work_item' | 'theme' | 'test'), id }
}

export const placeRef = (documentId: string, anchor: string): string => `${kindOfAnchorId(anchor) === 'criterion' ? 'criterion' : 'requirement'}:${documentId}/${anchor}`
export const pullRequestRef = (host: string, repository: string, number: number): string => `pull_request:${host}/${repository.toLowerCase()}#${number}`

export const kindOf = (ref: string): ConnectionKind => ref.slice(0, ref.indexOf(':')) as ConnectionKind
export const idOf = (ref: string): string => ref.slice(ref.indexOf(':') + 1)

/** The place that a `requirement:` or `criterion:` names. */
export function placeOf(ref: string): { documentId: string; anchor: string } {
  const id = idOf(ref)
  return { documentId: id.slice(0, 36), anchor: id.slice(37) }
}

/**
 * The numbers that belong to a place: a requirement has its criteria too (`1` has `1.2`, `REQ-CHK-003` has `AC-CHK-003.1`), a criterion what
 * was said of its whole requirement.
 */
export interface PlaceNumbers {
  /** Its own number as the text writes it, without the `~2` of a second place with this number. */
  written: string
  /** How the numbers of its criteria begin; null for a criterion. */
  children: string | null
  /** The number of its requirement; null for a requirement. */
  parent: string | null
}

export function numbersOf(anchor: string): PlaceNumbers {
  const written = writtenAnchorId(anchor).id
  if (kindOfAnchorId(anchor) !== 'criterion') return { written, children: `${written.replace(/^REQ-/, 'AC-')}.`, parent: null }
  const parent = parseStableCriterionId(written)?.requirementId ?? /^(\d+)\.\d+$/.exec(written)?.[1] ?? null
  return { written, children: null, parent }
}
