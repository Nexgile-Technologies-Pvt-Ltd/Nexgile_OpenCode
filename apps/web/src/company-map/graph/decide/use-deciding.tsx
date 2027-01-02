/**
 * How somebody goes through the proposals of the graph (GRF-3): the one that is open with what it rests on, the list of those that the picture shows, and several with one press. The next one
 * opens by itself. Nothing is decided here: each press goes to the map, which looks at rights, at who wrote it and at what the person saw.
 */
import { type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fetchCode, lazyPart } from '@nexgile/ui/lazy-part'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { type GraphEntry, graphKey } from '@nexgile/agent-ontology/graph'
import type { CompanyMapEntry } from '@nexgile/platform-client'
import { ShellLink } from '../../../shell/ShellLink'
import { letterOf } from '../../../specs/menu/letter-keys'
import { useOnce } from '../../../studio/once'
import type { MapDecide } from '../../../studio/ontology/map-entry'
import { MapWords } from '../../../studio/ontology/map-text'
import { LINK } from '../../../studio/ontology/parts'
import { COMPANY_WORDS } from '../../words'
import type { GraphEditing } from '../edit/editing'
import { nameOf, type Names, sourceWord } from '../words'
import { belongsTo, firstTogether, inOrder, isProposal, minutesLeft, nextOf, paceOf, sureOnes, waits, waitsInEntries } from './proposals'
import { FIRST_LINES, ProposalsCard, saidOf } from './ProposalsCard'
import { ReadAhead } from './use-reads'

const proposalCode = () => import('./Proposal')
const Proposal = lazyPart(proposalCode)
const TogetherDialog = lazyPart(() => import('./TogetherDialog'))

export interface GraphDeciding extends Pick<GraphEditing, 'calls' | 'client' | 'orgId'> {
  /** They may ask the sources, so they can see what a change does to a number. */
  mayAsk: boolean
  /** The address of the tab Entries with this query. */
  entriesHref(search: string): string
}
export interface DecidingAt {
  entries: readonly GraphEntry[]
  names: Names | undefined
  mayApprove: boolean
  /** The keys of everything that the picture shows. */
  shown: ReadonlySet<string>
  open: string | null
  hrefOf(key: string): string
  again(keys?: readonly string[]): Promise<void>
  /** Opens this one, or none. */
  onOpen(key: string | null): void
  /** Somebody follows a link of the list. */
  onFollow(): void
  onShowHidden(): void
  /** Nothing is left: whoever looks finds the list. */
  onFinished(): void
  /** Opens the entry in the form in which the graph is changed. Null: they may not. */
  onChange: ((entry: GraphEntry) => void) | null
  /** Somebody has changes of their own in this entry that are not saved. */
  isChanged(key: string): boolean
}
export interface Deciding {
  /** What the open entry rests on, and the decision. Nothing: it does not wait. */
  cardOf(entry: GraphEntry): ReactNode
  /** The card says what the entry says, so nothing else has to. */
  isDecided(entry: GraphEntry): boolean
  /** The list, with this button in its head. Null: nothing waits that somebody here could decide. */
  listOf(end?: ReactNode): ReactNode
  /** A and R, at the box, the row or the line of this entry, or at what stands beside the graph. Whether the key was for a decision. */
  onKey(event: KeyboardEvent, key: string): boolean
  /** This person decided on it a moment ago, and has been told so: that it changed is no news. */
  isJustMine(key: string): boolean
  /** So many wait among what the picture shows. */
  count: number
  done: ReactNode
  over: ReactNode
}

const TWICE_MS = 600
/** So long after a decision the change of the entry may still come from it. What others changed is told after ten seconds at most. */
const MINE_MS = 12_000
interface Done { words: string; key: string | null }

export function useDeciding(deciding: GraphDeciding | undefined, at: DecidingAt): Deciding {
  const { t } = useTranslation()
  const { entries, names, mayApprove, shown, open, hrefOf, again, onOpen, onFollow, onShowHidden, onFinished, onChange, isChanged } = at
  const calls = deciding?.calls
  /** Decided here, and the graph does not know it yet: by the object that the graph had. */
  const [gone, setGone] = useState<ReadonlySet<GraphEntry>>(new Set())
  /** Put off, in this order. They come last. */
  const [later, setLater] = useState<readonly string[]>([])
  /** Taken out of the list for one press: the next list does not bring them again. They keep their own line. */
  const [apart, setApart] = useState<ReadonlySet<string>>(new Set())
  const [moments, setMoments] = useState<readonly number[]>([])
  const [done, setDone] = useState<Done | null>(null)
  const [rejecting, setRejecting] = useState<string | null>(null)
  const [together, setTogether] = useState<{ entries: readonly GraphEntry[]; lead: string | null } | null>(null)
  const [sending, setSending] = useState<string | null>(null)
  const [refused, setRefused] = useState<{ key: string; error: unknown } | null>(null)
  const [lines, setLines] = useState(FIRST_LINES)
  const heading = useRef<HTMLHeadingElement>(null)
  const once = useOnce()

  const byKey = useMemo(() => new Map(entries.map((entry) => [graphKey(entry), entry])), [entries])
  useEffect(() => setGone((before) => { const left = [...before].filter((entry) => byKey.get(graphKey(entry)) === entry); return left.length === before.size ? before : new Set(left) }), [byKey])
  const isOn = deciding !== undefined && mayApprove
  const waiting = useMemo(() => (isOn ? entries.filter((entry) => isProposal(entry) && !gone.has(entry)) : []), [isOn, entries, gone])
  const inEntries = useMemo(() => (isOn ? entries.filter(waitsInEntries).length : 0), [isOn, entries])
  const openEntry = open === null ? undefined : byKey.get(open)
  /** Those that the picture shows, in the order in which somebody comes to them, and first those that go with what is open. */
  const order = useMemo(() => inOrder(waiting.filter((entry) => shown.has(graphKey(entry))), entries), [waiting, shown, entries])
  const listed = useMemo(() => {
    if (!openEntry) return order
    const near = nearTo(openEntry)
    return [...order.filter(near), ...order.filter((entry) => !near(entry))]
  }, [order, openEntry])
  const sure = useMemo(() => firstTogether(sureOnes(listed).filter((entry) => !apart.has(graphKey(entry)))), [listed, apart])
  const hasSome = order.length > 0
  // whoever sees the list opens one of them next
  useEffect(() => { if (hasSome) void fetchCode(proposalCode).catch(() => undefined) }, [hasSome])
  const ahead = useMemo(() => new ReadAhead(calls ?? NO_CALLS), [calls])
  // before the lines are drawn, which ask it
  const isOf = useRef(entries)
  if (isOf.current !== entries) { isOf.current = entries; ahead.changed() }
  /** Where somebody is at the time of an answer, and not where they were when they pressed. */
  const now = useRef({ open, order })
  now.current = { open, order }

  const mine = useRef(new Map<string, number>())
  const noted = useCallback((keys: readonly string[]): void => {
    setMoments((before) => [...before.slice(-20), Date.now()])
    for (const key of keys) mine.current.set(key, performance.now())
  }, [])
  const isJustMine = useCallback((key: string): boolean => performance.now() - (mine.current.get(key) ?? -Infinity) < MINE_MS, [])
  const onDecided = (from: GraphEntry, entry: CompanyMapEntry, decision: MapDecide['decision']): void => {
    const key = graphKey(from)
    const isWaiting = decision === 'approve' && entry.state !== 'approved'
    noted([key])
    setDone({ words: t(isWaiting ? 'studio.map.done.needsMore' : `studio.map.done.${decision}`, { title: calledOf(key) ?? nameOf(from) }), key: decision === 'reject' ? null : key })
    setGone((before) => new Set([...before, from]))
    if (isWaiting) setLater((before) => [...before.filter((one) => one !== key), key])
    ahead.changed()
    void again([key])
    if (now.current.open === key) goOn(key)
  }
  const goOn = (from: string, { putOff = later, without = [] }: { putOff?: readonly string[]; without?: readonly string[] } = {}): void => {
    const next = nextOf(from, now.current.order.filter((entry) => graphKey(entry) === from || !without.includes(graphKey(entry))), putOff)
    onOpen(next)
    if (next !== null) return
    onFinished()
    focusSoon(() => heading.current)
  }
  const putOff = (entry: GraphEntry): void => {
    const key = graphKey(entry)
    const all = [...later.filter((one) => one !== key), key]
    setLater(all)
    setDone(null)
    noted([])
    goOn(key, { putOff: all })
  }
  const approve = async (entry: GraphEntry, read: CompanyMapEntry): Promise<void> => {
    const key = graphKey(entry)
    if (!calls || sending !== null || read.digest === null) return
    setSending(key)
    setRefused(null)
    // the line goes away with its decision, and the focus to the next one
    const at = listed.findIndex((one) => graphKey(one) === key)
    const body = { decision: 'approve' as const, seen: read.digest, revision: read.revision, note: '' }
    try {
      const decided = await once([key, body], (idempotencyKey) => calls.decide({ kind: entry.kind, id: entry.id }, body, idempotencyKey))
      onDecided(entry, decided.entry as CompanyMapEntry, 'approve')
      setSending(null)
      const [next] = listed.filter((one) => one !== entry).slice(Math.min(at, listed.length - 2))
      focusSoon(() => {
        const row = next && document.querySelector(`[data-proposal-line="${CSS.escape(graphKey(next))}"]`)
        const button = row?.querySelector<HTMLButtonElement>('[data-line-approve]')
        // a button that is locked only until this answer is drawn is free in the next moment. One that waits for what its entry rests on may take long, and then the name is there
        if (button?.disabled && button.dataset.lineApprove !== 'reads') return null
        return (button?.disabled ? null : button) ?? row?.querySelector<HTMLElement>('[data-proposal-open]') ?? heading.current
      })
    } catch (error) {
      setSending(null)
      setRefused({ key, error })
      void again([key])
    }
  }
  const sourceOf = useCallback((key: string): string => sourceWord(key, names), [names])

  const said = done && (
    <p role="status" className="flex min-w-0 flex-wrap items-center gap-x-3 rounded-lg bg-fill-selected px-3 py-2 text-label-sm" data-decided="">
      <span className="min-w-0 wrap-anywhere">{done.words}</span>
      {done.key !== null && done.key !== open && byKey.has(done.key) && <ShellLink href={hrefOf(done.key)} onClick={onFollow} className={`${LINK} pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`}>{t('studio.map.done.again')}</ShellLink>}
    </p>
  )
  const hidden = waiting.length - order.length
  const calledOf = (key: string): string | null => { const entry = byKey.get(key); const said = entry && saidOf(entry, byKey); return said ? `${said.from} ${said.word} ${said.to}` : null }
  const isDecided = (entry: GraphEntry): boolean => deciding !== undefined && waits(entry) && !isChanged(graphKey(entry))
  const look = (entry: GraphEntry, isRejecting: boolean): void => { if (isRejecting) setRejecting(graphKey(entry)); onFollow(); onOpen(graphKey(entry)) }
  /** When the last letter came: the second of two would decide about the next one, which nobody has looked at. */
  const pressed = useRef(-Infinity)
  return {
    // a letter presses the button that stands on the page, so whoever finds no button decides nothing with a key either
    onKey: (event, key) => {
      const letter = letterOf(event)
      const entry = letter === 'a' || letter === 'r' ? byKey.get(key) : undefined
      if (!isOn || !entry || !waits(entry)) return false
      const line = event.target instanceof Element ? event.target.closest('[data-proposal-line]') : null
      const card = document.querySelector<HTMLElement>(`[data-proposal="${CSS.escape(key)}"]`)
      // what it rests on may take long to come: whoever presses again meanwhile has not read it
      const since = Math.max(pressed.current, line ? 0 : Number(card?.dataset.since ?? 0))
      const isTwice = event.repeat || event.timeStamp - since < TWICE_MS
      pressed.current = event.timeStamp
      if (isTwice) return true
      const isRejecting = letter === 'r'
      const button = (line ?? card)?.querySelector<HTMLButtonElement>(line ? `[data-line-${isRejecting ? 'reject' : 'approve'}]` : isRejecting ? '[data-open="reject"]' : '[data-decide="approve"]')
      if (button) button.click()
      // what it rests on comes first. Where it is open already, the page says why there is no button, and the focus goes to that
      else if (open !== key) look(entry, isRejecting)
      else if (!isRejecting) card?.querySelector<HTMLElement>('[data-entry-blocks]')?.focus()
      return true
    },
    isJustMine,
    count: order.length,
    done: said,
    isDecided,
    cardOf: (entry) => (!isDecided(entry) ? deciding && mayApprove && waits(entry) && <p className="rounded-lg bg-sunken p-3 text-label-sm" data-proposal-unsaved="">{t('companyMap.graph.decide.unsaved')}</p> : deciding && (
      <Suspense fallback={null}>
        <MapWords.Provider value={COMPANY_WORDS}>
          <Proposal
            entry={entry} ahead={ahead} editing={deciding} mayAsk={deciding.mayAsk} mayApprove={mayApprove} sourceOf={sourceOf} belonging={mayApprove && isProposal(entry) ? belongsTo(entry, entries.filter((one) => one === entry || !gone.has(one))) : NOTHING}
            isRejecting={rejecting === graphKey(entry)} onRejecting={() => setRejecting(null)} {...(onChange && { onChange: () => onChange(entry) })}
            onDecided={(now, decision) => onDecided(entry, now, decision)} onLater={() => putOff(entry)} onTogether={() => setTogether({ entries: [entry, ...belongsTo(entry, entries).along], lead: graphKey(entry) })}
            hrefOf={deciding.entriesHref} hrefOfEntry={hrefOf}
          />
        </MapWords.Provider>
      </Suspense>
    )),
    listOf: (end) => isOn && (waiting.length > 0 || inEntries > 0 || done !== null) && (
      <MapWords.Provider value={COMPANY_WORDS}><ProposalsCard
        proposals={listed} byKey={byKey} names={names} open={open} sure={sure.length} minutes={minutesLeft(listed, paceOf(moments))} hidden={hidden} onShowHidden={onShowHidden} inEntries={inEntries} entriesHref={deciding.entriesHref('state=open')} ahead={ahead} shown={lines} onShown={setLines}
        sending={sending} refused={refused} hrefOf={hrefOf} onFollow={onFollow} onApprove={(entry, read) => void approve(entry, read)} onLook={(entry) => look(entry, false)} onReject={(entry) => look(entry, true)}
        onTogether={() => setTogether({ entries: sure, lead: null })} done={said} end={end} headingRef={heading}
      /></MapWords.Provider>
    ),
    over: together && deciding && (
      <Suspense fallback={null}>
        <MapWords.Provider value={COMPANY_WORDS}>
          <TogetherDialog
            entries={together.entries} lead={together.lead} calls={deciding.calls} hrefOf={hrefOf} called={calledOf} onClose={() => setTogether(null)}
            onTakeOut={(keys) => setApart((before) => new Set([...before, ...keys]))}
            onApproved={({ approved }) => {
              const keys = approved.map(({ kind, id }) => `${kind}/${id}`)
              setTogether(null)
              noted(keys)
              setDone({ words: t('studio.map.done.together', { count: keys.length }), key: null })
              setGone((before) => new Set([...before, ...keys.flatMap((key) => byKey.get(key) ?? [])]))
              ahead.changed()
              void again(keys)
              if (now.current.open !== null && keys.includes(now.current.open)) goOn(now.current.open, { without: keys })
            }}
          />
        </MapWords.Provider>
      </Suspense>
    ),
  }
}
const NOTHING = { along: [], apart: [] }
const NO_CALLS = { get: () => Promise.reject(new Error('nobody decides here')) }

/** What goes with the open entry: itself, its parts, the links at it, and what speaks about it. */
function nearTo(open: GraphEntry): (entry: GraphEntry) => boolean {
  const family = new Set([graphKey(open), ...(open.parts ?? []), ...(open.kind === 'link' ? [open.from, open.to] : [])])
  return (entry) => [graphKey(entry), entry.from, entry.to, ...(entry.about ?? []), ...(entry.parts ?? [])].some((key) => key !== undefined && family.has(key))
}
