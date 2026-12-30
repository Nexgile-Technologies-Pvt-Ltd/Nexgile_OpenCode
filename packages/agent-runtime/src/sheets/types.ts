/** The sheets beside a conversation, as the step of an agent and the pages know them (TLK-1, docs/agents/sheets.md). */
import type { SheetContent, SheetKind, SheetView } from '@nexgile/agent-spec/sheets'
import type { Json } from '../contracts/index.ts'

/** What a list says of a version, without opening it. */
export interface SheetHead {
  /** Null: nobody has given it a name. */
  title: string | null
  /** Of a table or a chart. */
  columns?: ReadonlyArray<{ title: string; unit?: string }>
  lines?: number
  /** How many cells people have changed by hand. */
  byHand?: number
  form?: string
  /** Signs of values that the person has typed into it. They read what they have written themselves. */
  own?: readonly string[]
}

export interface SheetThere extends SheetHead {
  sheet: number
  /** The newest version. */
  version: number
  kind: SheetKind
  by: 'agent' | 'person'
}

/** Which one the person has open while they write, and what of a table they see. */
export interface OpenSheet {
  sheet: number
  version: number
  view?: SheetView
  /** The numbers of the lines that they see, in their order. Only when the person sees values in the place of signs, because a filter finds other lines then. */
  lines?: readonly number[]
}

export interface KeptVersion {
  sheet: number
  version: number
  kind: SheetKind
  title: string | null
  basedOn: number | null
  content: SheetContent
  /** What was read for it: whatever rests on this version rests on that too. */
  rests: readonly string[]
}

export interface VersionToKeep {
  /** Null: a new sheet. */
  sheet: number | null
  basedOn: number | null
  title: string | null
  content: SheetContent
  /** The same call again keeps nothing twice. */
  key: string
  /** What was read for it. */
  rests: readonly string[]
}
export type Keeping = { kind: 'kept'; sheet: number; version: number; digest: string; size: number; isNew: boolean } | { kind: 'refused'; message: string }

/** What an answer can do with the sheets of its conversation. */
export interface TalkSheets {
  /** Those that were there when the message came. */
  there: readonly SheetThere[]
  open?: OpenSheet & { /** What stands in it, in short, for the agent. */ about: string }
  /**
   * One version with all that is in it. Null: there is no such one, or its message was deleted.
   *
   * - Repeat: the same, because no version ever changes.
   * - Restart: it is read again.
   */
  read(sheet: number, version?: number): Promise<KeptVersion | null>
  /** What was read before, by the numbers of the observations, with the moment of each. Null: it is not kept any more. */
  answers(receipts: readonly string[]): Promise<Array<{ output: Json; at: string } | null>>
  /** A picture that lies with the conversation. Null: there is none with this number. */
  picture(file: string): Promise<{ name: string; media: string } | null>
  /**
   * Keeps the next version.
   *
   * - Repeat: with the same `key`, the one that is there.
   * - Restart: it is there, or it is not.
   * - Cancel: a conversation that was deleted takes none.
   */
  keep(version: VersionToKeep): Promise<Keeping>
}
