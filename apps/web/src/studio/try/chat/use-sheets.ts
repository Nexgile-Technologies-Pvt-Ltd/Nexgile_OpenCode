/** Which sheet stands beside a conversation of "Try it", what the person has changed by hand in it, and what goes along with their next message (docs/agents/sheets.md#in-studio). */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isFiltered, type SheetContent, type SheetView } from '@nexgile/agent-spec/sheets'
import { TrySheet, trySheetKey } from '@nexgile/agent-spec/studio-link'
import type { SheetChange } from '@nexgile/agent-picture/sheets'
import { renumbered } from '@nexgile/agent-picture/sheets/card'
import type { StudioTryMessage } from '@nexgile/platform-client'
import { serverNow } from '../../../server-clock'
import type { StudioClient } from '../../home-store'
import { isGroup, isText, keepUnsent, unsentOf } from '../../unsent'
import type { SeenTry } from '../seen'
import { TryStore } from '../try-store'
import type { SheetsOfColumn } from './SheetCards'
import { type ByHand, changedBy, settled, TOO_LONG, type VersionHere, versionsIn } from './sheets'
import { isOpenTry, type TurnOfModel } from './talk'

export interface ColumnOfModel { role: string | null; turns: readonly TurnOfModel[] }
export interface OpenSheet { model: string | null; sheet: number; version: number; view: SheetView }
export type Loaded = { content: SheetContent; picture?: string | undefined } | typeof TOO_LONG | null

const keyOf = (model: string | null): string => model ?? ''
/** Under this name the pane keeps what somebody writes in a sheet and has not made a version of. */
export const paneId = (chatId: string, { model, sheet }: Pick<OpenSheet, 'model' | 'sheet'>): string => `${chatId}/${keyOf(model)}/${sheet}`

type Kept = Readonly<Record<string, readonly ByHand[]>>
const isByHand = (kept: unknown): kept is ByHand => isGroup(kept) && typeof kept.sheet === 'number' && typeof kept.version === 'number' && isText(kept.at) && isGroup(kept.change) && (kept.sentWith === null || isText(kept.sentWith))
const isKept = (kept: unknown): kept is Kept => isGroup(kept) && Object.values(kept).every((all) => Array.isArray(all) && all.every(isByHand))
const NOTHING: Kept = {}
const NO_CARDS: SheetsOfColumn = { versions: new Map(), open: null, onOpen: () => {} }

interface State {
  of: string
  open: OpenSheet | null
  /** One that was closed where it covers the conversation is still the one that the person means with their next message. */
  isShown: boolean
  isByPerson: boolean
  byHand: Kept
}

export interface Sheets {
  open: OpenSheet | null
  isShown: boolean
  isByPerson: boolean
  /** Those of the sheet that is open. */
  versions: readonly VersionHere[]
  /** What the cards under the answers of this model need. It is the same object as long as nothing of it is another one. */
  cardsOf(model: string | null): SheetsOfColumn
  /** They look at another version, or at other lines. */
  look(open: OpenSheet): void
  close(): void
  leave(): void
  hold(isHeld: boolean): void
  change(what: SheetChange): number
  takeBack(one: ByHand): void
  load(model: string | null, one: VersionHere): Promise<Loaded>
  /** So many versions of the person go along with the next message. */
  waiting: number
  /** For the message, and what became of it. */
  forMessage(models: readonly (string | null)[]): StudioTryMessage['sheets']
  sent(models: readonly (string | null)[], tries: readonly { id: string }[]): void
}

interface Deps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  chatId: string
  columns: readonly ColumnOfModel[]
  isBeside: boolean
  onArrived(one: VersionHere): void
}

export function useSheets({ client, params, chatId, columns, isBeside, onArrived }: Deps): Sheets {
  const place = `try.sheets.${params.projectId}.${chatId}`
  const first = useMemo((): State => ({ of: chatId, open: null, isShown: false, isByPerson: false, byHand: unsentOf(place, isKept) ?? NOTHING }), [place, chatId])
  const [kept, setKept] = useState(first)
  // another conversation has its own
  const state = kept.of === chatId ? kept : first
  const write = useCallback((change: (now: State) => State) => setKept((now) => change(now.of === chatId ? now : first)), [chatId, first])
  const { open, isShown, isByPerson, byHand } = state
  useEffect(() => { if (state !== first) keepUnsent(place, Object.values(byHand).every((all) => all.length === 0) ? null : byHand) }, [place, byHand]) // eslint-disable-line react-hooks/exhaustive-deps -- only when they change
  const isHeld = useRef(false)
  const button = useRef<HTMLElement | null>(null)

  // while an answer is written, the page hears of it some times a second, and mostly no sheet is another one
  const last = useRef<{ sign: string; all: ReadonlyMap<string, Map<number, VersionHere[]>> } | null>(null)
  const all = useMemo(() => {
    const now = new Map(columns.map(({ role, turns }) => [keyOf(role), versionsIn(turns, byHand[keyOf(role)] ?? [])]))
    const sign = JSON.stringify([...now].map(([model, sheets]) => [model, ...sheets]))
    if (last.current?.sign !== sign) last.current = { sign, all: now }
    return last.current.all
  }, [columns, byHand])
  const versionsOf = useCallback((model: string | null) => all.get(keyOf(model)) ?? new Map<number, VersionHere[]>(), [all])
  const shown = isShown ? open : null
  const cards = useMemo(() => new Map([...all].map(([key, versions]): [string, SheetsOfColumn] => {
    const model = key === '' ? null : key
    return [key, {
      versions, open: shown && keyOf(shown.model) === key ? { sheet: shown.sheet, version: shown.version } : null,
      onOpen: (next, pressed) => {
        button.current = pressed
        write((now) => ({ ...now, isShown: true, isByPerson: true, open: { ...next, model, view: now.open?.sheet === next.sheet && keyOf(now.open.model) === key ? now.open.view : {} } }))
      },
    }]
  })), [all, shown?.model, shown?.sheet, shown?.version, write]) // eslint-disable-line react-hooks/exhaustive-deps -- which lines of it are seen is none of the cards' business

  // the answers say what has come of the changes that went along with a message
  useEffect(() => {
    for (const { role, turns } of columns) {
      const own = byHand[keyOf(role)] ?? []
      const { byHand: left, moved } = settled(own, turns)
      if (left === own) continue
      for (const { sheet, from, by } of moved) renumbered(paneId(chatId, { model: role, sheet }), from, by)
      write((now) => {
        const move = now.open && keyOf(now.open.model) === keyOf(role) ? moved.find(({ sheet, from }) => sheet === now.open!.sheet && now.open!.version >= from) : undefined
        return { ...now, byHand: { ...now.byHand, [keyOf(role)]: left }, open: move ? { ...now.open!, version: now.open!.version + move.by } : now.open }
      })
    }
  }, [columns, byHand, chatId, write])

  // an answer has made one while the page is open: it comes beside the conversation
  const before = useRef<{ of: string; keys: Set<string> } | null>(null)
  const isRead = columns.some(({ turns }) => turns.length > 0) && columns.every(({ turns }) => turns.every(({ answer }) => answer.seen !== null || isOpenTry(answer.try)))
  useEffect(() => {
    if (!isRead) return
    const made = columns.flatMap(({ role }) => [...versionsOf(role).values()].flat().filter((one) => 'tryId' in one.of).map((one) => ({ role, one, key: `${keyOf(role)} ${one.sheet}/${one.version}` })))
    // what stands under an answer that is written now is news, also when the page comes to it in the middle
    const isWritten = (tryId: string): boolean => columns.some(({ turns }) => turns.some(({ answer }) => answer.try.id === tryId && isOpenTry(answer.try)))
    const was = before.current?.of === chatId ? before.current.keys : new Set(made.filter(({ one }) => !('tryId' in one.of && isWritten(one.of.tryId))).map(({ key }) => key))
    before.current = { of: chatId, keys: new Set(made.map(({ key }) => key)) }
    const newest = made.filter(({ key, one }) => !was.has(key) && one.by === 'agent').at(-1)
    if (!newest) return
    const { role, one } = newest
    onArrived(one)
    write((now) => {
      const isSame = now.open?.sheet === one.sheet && keyOf(now.open.model) === keyOf(role)
      // where it covers the conversation it would cover what the person reads, and beside another model it would take the place of what they look at
      if (isHeld.current || (!isSame && (!isBeside || (now.isShown && keyOf(now.open?.model ?? null) !== keyOf(role))))) return now
      return { ...now, open: { model: role, sheet: one.sheet, version: one.version, view: isSame ? now.open!.view : {} }, ...(isBeside && !now.isShown && { isShown: true, isByPerson: false }) }
    })
  }, [isRead, columns, versionsOf, chatId, isBeside, onArrived, write])

  // --- What stands in a version --------------------------------------------------------------------------------------------------------------

  const whole = useRef(new Map<string, Promise<SeenTry | null>>())
  const load = useCallback(async (model: string | null, one: VersionHere): Promise<Loaded> => {
    if ('byHand' in one.of) {
      const { change } = one.of.byHand
      const from = versionsOf(model).get(one.sheet)?.find(({ version }) => version === change.from)
      const base = from ? await load(model, from) : null
      if (base === null || base === TOO_LONG) return base
      const content = changedBy(base.content, change)
      return content && { ...base, content }
    }
    const { tryId } = one.of
    const inside = (seen: Pick<SeenTry, 'steps'> | null) => seen?.steps.find(({ key }) => key === trySheetKey(one))?.output ?? null
    const followed = columns.flatMap(({ turns }) => turns).find(({ answer }) => answer.try.id === tryId)?.answer ?? null
    let output = inside(followed?.seen ?? null)
    if (!output) {
      let read = whole.current.get(tryId)
      if (!read) whole.current.set(tryId, (read = new TryStore({ client, params }, tryId).readWhole(new AbortController().signal, { isAwaited: true })))
      const seen = await read.catch((error: unknown) => {
        whole.current.delete(tryId)
        throw error
      })
      // of an answer that is still written, the next look has more
      if (!seen || isOpenTry(seen.try)) whole.current.delete(tryId)
      if (!seen) throw new Error('this try could not be read')
      output = inside(seen)
    }
    if (!output) return null
    if ('cut' in output) return TOO_LONG
    return TrySheet.safeParse(output.value).data ?? null
  }, [client, params, columns, versionsOf])

  // --- What the person does --------------------------------------------------------------------------------------------------------------------

  const change = (what: SheetChange): number => {
    const { model, sheet } = open!
    const version = Math.max(what.newest, ...(versionsOf(model).get(sheet) ?? []).map((one) => one.version)) + 1
    const one: ByHand = { sheet, version, at: new Date(serverNow()).toISOString(), change: { ...what, newest: version - 1 }, sentWith: null }
    write((now) => ({ ...now, byHand: { ...now.byHand, [keyOf(model)]: [...(now.byHand[keyOf(model)] ?? []), one] } }))
    return version
  }
  const takeBack = (one: ByHand): void => {
    write((now) => ({
      ...now, open: now.open && { ...now.open, version: one.change.from },
      byHand: { ...now.byHand, [keyOf(now.open!.model)]: (now.byHand[keyOf(now.open!.model)] ?? []).filter((other) => other !== one) },
    }))
  }
  const back = (): void => {
    const to = button.current?.isConnected ? button.current : document.querySelector<HTMLElement>('[data-sheet-card]')
    to?.focus({ preventScroll: true })
  }
  const unsent = (model: string | null) => (byHand[keyOf(model)] ?? []).filter(({ sentWith }) => sentWith === null)
  return {
    open, isShown, isByPerson, load, change, takeBack, cardsOf: (model) => cards.get(keyOf(model)) ?? NO_CARDS,
    versions: open ? (versionsOf(open.model).get(open.sheet) ?? []) : [],
    look: (next) => write((now) => ({ ...now, open: next })),
    close: () => {
      write((now) => ({ ...now, isShown: false, open: isBeside ? null : now.open }))
      back()
    },
    leave: () => write((now) => ({ ...now, open: null, isShown: false })),
    hold: (held) => { isHeld.current = held },
    waiting: columns.reduce((sum, { role }) => sum + unsent(role).length, 0),
    forMessage: (models) => {
      const sheets = models.flatMap((model) => {
        const looks = open && keyOf(open.model) === keyOf(model) ? open : null
        const changes = unsent(model).map(({ sheet, change: { from, newest, title, text, cells } }) => ({ sheet, change: { from, newest, ...(title !== undefined && { title }), ...(text !== undefined && { text }), ...(cells && { cells }) } }))
        if (!looks && changes.length === 0) return []
        return [{ model, ...(looks && { open: { sheet: looks.sheet, version: looks.version, ...((isFiltered(looks.view) || looks.view.sort) && { view: { ...looks.view } }) } }), ...(changes.length > 0 && { changes }) }]
      })
      return sheets.length > 0 ? sheets : undefined
    },
    sent: (models, tries) => write((now) => ({
      ...now, byHand: { ...now.byHand, ...Object.fromEntries(models.map((model, at) => [keyOf(model), (now.byHand[keyOf(model)] ?? []).map((one) => (one.sentWith === null && tries[at] ? { ...one, sentWith: tries[at].id } : one))])) },
    })),
  }
}
