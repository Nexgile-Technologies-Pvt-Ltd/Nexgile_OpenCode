/**
 * REG-3: the sentences under an agent's suggestion that say which of the files it rests on are drafts or replaced. The
 * server writes them, so they do not depend on what the agent wrote. The names are those of files the person who asked
 * may read; the sources of a suggestion say them too.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeStateMark } from '@nexgile/platform-client'
import { cutTo } from '../limits.ts'
import { stateMarksOf } from './read.ts'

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

export function stateNoteOf(files: ReadonlyArray<{ name: string; mark: KnowledgeStateMark }>, kind: StateNoteKind): string | null {
  const lines = FILE_KINDS.flatMap(({ mark, words }) => {
    const names = [...new Set(files.filter((f) => f.mark.state === mark.state && f.mark.likely === mark.likely).map((f) => f.name.replace(/\s+/g, ' ')))]
    if (names.length === 0) return []
    const more = names.length > NAMES ? ` and ${names.length - NAMES} more` : ''
    return [`${BEGINS[kind]} ${words}${kind === 'at_hand' ? ' at hand' : ''}: ${names.slice(0, NAMES).join(', ')}${more}.`]
  })
  return lines.length > 0 ? lines.join('\n') : null
}

/** The note about those of the files that are a draft or replaced, or look like it; null when none is. */
export async function stateNote(tx: OrgTx, fileIds: readonly string[], kind: StateNoteKind): Promise<string | null> {
  const marks = new Map([...(await stateMarksOf(tx, fileIds))].filter(([, mark]) => mark.state !== 'valid'))
  if (marks.size === 0) return null
  const rows = await tx.named('knowledge.states.note_names')<{ id: string; name: string }>`
    select id, name from knowledge_files where org_id = ${tx.orgId} and id = any(${`{${[...marks.keys()].join(',')}}`}::uuid[]) order by lower(name), id`
  return stateNoteOf(rows.map((r) => ({ name: r.name, mark: marks.get(r.id)! })), kind)
}

/** The note a suggestion has with this one at its end, which is never cut. */
export function withStateNote(note: string | null, state: string | null, maxChars: number): string | null {
  if (!state) return note
  if (!note) return cutTo(state, maxChars)
  const room = maxChars - state.length - 1
  return room < 2 ? cutTo(state, maxChars) : `${cutTo(note, room)}\n${state}`
}
