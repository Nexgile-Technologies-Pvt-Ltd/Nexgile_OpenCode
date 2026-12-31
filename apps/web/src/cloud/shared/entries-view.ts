/**
 * The copy of a shared chat as the chat itself draws it (SHW-4): from entry to message, message to turn. What is left out stands in its place as one line.
 * A block is a message of a person with all that came of it: one that did not change is the same object, so only the last one is drawn anew.
 */
import type { SharedChatEntry, SharedChatFile } from '@nexgile/platform-client'
import type { Message } from '@nexgile/core'
import { groupMessagesByTurn, type Turn } from '@nexgile/ui/chat/turn-utils'

export type Creation = NonNullable<SharedChatEntry['creation']>
/** Null `file`: the creation was changed again later, and its page is there. */
export interface ShownCreation { creation: Creation; file: SharedChatFile }
export type BlockPart =
  | { kind: 'turns'; key: string; turns: Turn[] }
  | { kind: 'left_out'; key: string; count: number; why: 'author' | 'personal_data' | 'both' }
export interface Block {
  key: string
  entries: readonly SharedChatEntry[]
  isLive: boolean
  parts: BlockPart[]
  /** The pictures and films that its texts name, by that name. */
  named: ReadonlyMap<string, SharedChatFile>
  creations: ShownCreation[]
  /** Pictures and films that its texts name and that are not there. */
  missing: SharedChatFile[]
}

/** A step whose written content was left out says which file it was, and nothing that looks like a change of nothing. */
export const HIDDEN_WRITE = 'left_out_write'

export interface ViewWords {
  /** "Changed src/tax.ts. What was written is left out." */
  wrote(files: readonly string[]): string
}

function messageOf(entry: SharedChatEntry, timestamp: number, words: ViewWords): Message {
  const { id, type, content, author, toolStatus, isWroteHidden, wrote = [], ...rest } = entry
  const { turnId, isIntermediate, toolName, toolUseId, parentToolUseId, toolInput, toolResult, toolDuration, toolIntent, toolDisplayName, toolDiffStats, isError, errorTitle } = rest
  const message: Message = {
    id, role: type === 'left_out' ? 'info' : type, content, timestamp,
    ...(turnId && { turnId }), ...(isIntermediate && { isIntermediate }), ...(author && { author: { id: author.id ?? '', name: author.name } }), ...(isError && { isError }), ...(errorTitle && { errorTitle }),
  }
  if (type !== 'tool') return message
  Object.assign(message, {
    toolName, toolUseId, parentToolUseId, toolInput, toolResult, toolDuration, toolIntent, toolDisplayName, toolDiffStats, toolStatus: toolStatus ?? 'completed',
  })
  if (isWroteHidden) Object.assign(message, { toolName: HIDDEN_WRITE, toolIntent: words.wrote(wrote), toolInput: wrote.length === 1 ? { file_path: wrote[0] } : undefined, toolDisplayName: undefined, toolDiffStats: undefined })
  return message
}

/** Whether a block begins here: what a person wrote, after something else. */
const begins = (entries: readonly SharedChatEntry[], i: number): boolean => i === 0 || (entries[i]!.type === 'user' && entries[i - 1]!.type !== 'user')

export class SharedChatView {
  private blocks: Block[] = []

  constructor(private words: ViewWords) {}

  /** Of another language: everything anew. */
  setWords(words: ViewWords): void {
    this.words = words
    this.blocks = []
  }

  /** `isWorking`: the last block still goes on. */
  of(entries: readonly SharedChatEntry[], isWorking: boolean): readonly Block[] {
    const known = new Map(this.blocks.map((block) => [block.key, block]))
    const next: Block[] = []
    for (let from = 0, i = 1; from < entries.length; i++) {
      if (i < entries.length && !begins(entries, i)) continue
      const own = entries.slice(from, i)
      const before = known.get(own[0]!.id)
      const isLive = isWorking && i >= entries.length
      const isSame = before && before.isLive === isLive && before.entries.length === own.length && own.every((entry, n) => before.entries[n] === entry)
      next.push(isSame ? before : this.block(own, isLive, timeBefore(entries, from)))
      from = i
    }
    return (this.blocks = next.length === this.blocks.length && next.every((block, n) => block === this.blocks[n]) ? this.blocks : next)
  }

  private block(entries: readonly SharedChatEntry[], isLive: boolean, since: number): Block {
    const parts: BlockPart[] = []
    let run: Message[] = []
    let at = since
    const flush = (isLast: boolean) => {
      if (run.length > 0) {
        const turns = groupMessagesByTurn(run, { isSessionProcessing: isLast && isLive })
        const end = turns.at(-1)
        // Words between two steps are no answer because the next step is left out
        if (!isLast && end?.type === 'assistant' && run.findLast(({ role }) => role === 'assistant')?.isIntermediate) delete end.response
        parts.push({ kind: 'turns', key: run[0]!.id, turns })
      }
      run = []
    }
    for (const entry of entries) {
      if (entry.type !== 'left_out') {
        // In the order of the chat, whatever its clock says
        at = Math.max(at, entry.at)
        run.push(messageOf(entry, at, this.words))
        continue
      }
      flush(false)
      const why = entry.why ?? 'author'
      const last = parts.at(-1)
      if (last?.kind === 'left_out') {
        last.count += 1
        if (last.why !== why) last.why = 'both'
      } else parts.push({ kind: 'left_out', key: entry.id, count: 1, why })
    }
    flush(true)
    const named = new Map<string, SharedChatFile>()
    const creations = new Map<string, ShownCreation>()
    for (const { files = [], creation } of entries) {
      for (const file of files) {
        if (file.kind !== 'creation' && file.path !== undefined) named.set(file.path, file)
        if (file.kind === 'creation' && creation) creations.set(creation.id, { creation, file })
      }
    }
    return { key: entries[0]!.id, entries, isLive, parts, named, creations: [...creations.values()], missing: [...named.values()].filter(({ key }) => key === null) }
  }
}

const timeBefore = (entries: readonly SharedChatEntry[], from: number): number => {
  for (let i = from - 1; i >= 0; i--) if (entries[i]!.at > 0) return entries[i]!.at
  return 0
}

/** What somebody attached to a message: those files that no text names. */
export const attachedTo = (entry: SharedChatEntry): SharedChatFile[] => (entry.type === 'user' ? (entry.files ?? []).filter(({ path }) => path === undefined) : [])
