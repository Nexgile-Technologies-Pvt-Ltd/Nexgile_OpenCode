/** What a move of folders, specs and documents says: where they are now, or why they stayed. */
import { SPEC_CONTENTS_LIMITS, type MoveContentsBody, type SpecFolder } from '@nexgile/platform-client'
import { contentsKey, type ContentsItem } from '@nexgile/spec-model/spec-contents'
import type { SpecsProblem } from '../specs-errors'
import { refusalKey, type PartMove } from './model'

type Translate = (key: string, values?: Record<string, unknown>) => string

export interface Placed {
  folders: readonly SpecFolder[]
  items: readonly ContentsItem[]
}

function titleOf({ folders, items }: Placed, key: string | null): string {
  return folders.find((f) => `folder:${f.id}` === key)?.name ?? items.find((i) => contentsKey(i) === key)?.title ?? ''
}

/** The name of what moves, or how many parts it is. */
const whatMoves = (t: Translate, placed: Placed, { entries }: MoveContentsBody): string =>
  (entries.length === 1 ? titleOf(placed, contentsKey(entries[0]!)) : '') || t('specs.contents.moved.count', { count: entries.length })

export function movedWords(t: Translate, placed: Placed, body: MoveContentsBody): string {
  const title = whatMoves(t, placed, body)
  if (body.to !== null) return t('specs.contents.moved.into', { title, folder: titleOf(placed, `folder:${body.to}`) })
  return t(body.entries.every((e) => e.kind === 'folder') ? 'specs.contents.moved.top' : 'specs.contents.moved.out', { title })
}

export const stayedWords = (t: Translate, placed: Placed, move: Extract<PartMove, { ok: false }>): string =>
  t(refusalKey(move.reason), { title: titleOf(placed, move.key), max: SPEC_CONTENTS_LIMITS.depth })

/** The server refused it. */
export const refusedWords = (t: Translate, placed: Placed, body: MoveContentsBody, problem: SpecsProblem): string => t(problem.key, { title: whatMoves(t, placed, body), ...problem.values })
