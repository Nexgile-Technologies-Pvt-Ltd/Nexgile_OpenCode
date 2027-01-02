/**
 * REG-3: the sentences under an agent's suggestion that say which of the files it rests on are drafts, replaced, or
 * withdrawn (TRC-3). The
 * server writes them, so they do not depend on what the agent wrote. The names are those of files the person who asked
 * may read; the sources of a suggestion say them too.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeHolds, KnowledgeStateMark } from '@nexgile/platform-client'
import { cutTo } from '../limits.ts'
import { validityMarksOf } from '../validity/store.ts'
import { withdrawnOf } from '../withdrawals/store.ts'
import { stateMarksOf } from './read.ts'
import { nameOrder } from '../../text-search/name-order.ts'

/** Files named for one state; the others are counted. */
const NAMES = 5

const FILE_KINDS: ReadonlyArray<{ mark: KnowledgeStateMark; words: string }> = [
  { mark: { state: 'draft', likely: false }, words: 'a draft' },
  { mark: { state: 'draft', likely: true }, words: 'a file that looks like a draft' },
  { mark: { state: 'replaced', likely: false }, words: 'a replaced file' },
  { mark: { state: 'replaced', likely: true }, words: 'a file that looks replaced' },
]

/** `rests`: the suggestion names these files; `at_hand`: the agent had them and did not say what it took from which. */
export type StateNoteKind = 'rests' | 'at_hand'
const BEGINS: Record<StateNoteKind, string> = { rests: 'Rests on', at_hand: 'Written with' }

export function stateNoteOf(files: ReadonlyArray<{ name: string; mark?: KnowledgeStateMark | undefined; withdrawn?: boolean; holds?: KnowledgeHolds | undefined }>, kind: StateNoteKind): string | null {
  const kinds = [
    { words: 'a withdrawn file', has: (f: (typeof files)[number]) => f.withdrawn === true },
    { words: 'a file that is no longer valid', has: (f: (typeof files)[number]) => f.holds === 'ended' },
    { words: 'a file that is not valid yet', has: (f: (typeof files)[number]) => f.holds === 'not_yet' },
    ...FILE_KINDS.map(({ mark, words }) => ({ words, has: (f: (typeof files)[number]) => f.mark?.state === mark.state && f.mark.likely === mark.likely }))]
  const lines = kinds.flatMap(({ words, has }) => {
    const names = [...new Set(files.filter(has).map((f) => f.name.replace(/\s+/g, ' ')))]
    if (names.length === 0) return []
    const more = names.length > NAMES ? ` and ${names.length - NAMES} more` : ''
    return [`${BEGINS[kind]} ${words}${kind === 'at_hand' ? ' at hand' : ''}: ${names.slice(0, NAMES).join(', ')}${more}.`]
  })
  return lines.length > 0 ? lines.join('\n') : null
}

/** The note about those of the files that are withdrawn, over, not valid yet, a draft or replaced, or look like one of the last two; null when none is. */
export async function stateNote(tx: OrgTx, fileIds: readonly string[], kind: StateNoteKind): Promise<string | null> {
  const marks = new Map([...(await stateMarksOf(tx, fileIds))].filter(([, mark]) => mark.state !== 'valid'))
  const withdrawn = await withdrawnOf(tx, fileIds)
  const validity = new Map([...(await validityMarksOf(tx, fileIds))].filter(([, v]) => v.holds !== 'now'))
  if (marks.size === 0 && withdrawn.size === 0 && validity.size === 0) return null
  const rows = await tx.named('knowledge.states.note_names')<{ id: string; name: string }>`
    select id, name from knowledge_files where org_id = ${tx.orgId} and id = any(${`{${[...new Set([...marks.keys(), ...withdrawn.keys(), ...validity.keys()])].join(',')}}`}::uuid[]) order by ${nameOrder(tx, tx.fragment`name`)}, id`
  return stateNoteOf(rows.map((r) => ({ name: r.name, mark: marks.get(r.id), withdrawn: withdrawn.has(r.id), holds: validity.get(r.id)?.holds })), kind)
}

/** The note a suggestion has with this one at its end, which is never cut. */
export function withStateNote(note: string | null, state: string | null, maxChars: number): string | null {
  if (!state) return note
  if (!note) return cutTo(state, maxChars)
  const room = maxChars - state.length - 1
  return room < 2 ? cutTo(state, maxChars) : `${cutTo(note, room)}\n${state}`
}
