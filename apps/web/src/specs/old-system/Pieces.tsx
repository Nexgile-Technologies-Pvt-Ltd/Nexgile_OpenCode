/**
 * OLD-2 on the page of OLD-1: one piece of code with what each agent said of it, the pieces that a person has to decide one after the other,
 * and the list of all pieces. A person can say otherwise of every piece, also of one that is settled.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { CODE_SORT_KINDS, type CodeSortDecision, type CodeSortKind, type CodeSortPiece, type CodeSortPieceDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useKeptLine } from '../../shell/kept-place'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FILTER_SELECT, SPECS_LINK, SPECS_LIST } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useSendOf } from '../hooks/use-send'
import { codeHost } from '../sources/model'
import { DECIDER_KEYS, FILTER_KEYS, KIND_KEYS, oldSystemProblem, PIECE_FILTERS, pieceQuery, whatKey, type OldSystemProblem, type PieceFilter } from './model'

export interface SortParams {
  orgId: string
  projectId: string
  sortId: string
}

/** One press decides one piece: this soon after a piece appeared nobody has read it, so a press is still about the one before. */
export const SETTLE_MS = 300

const KIND_LOOK = { business: 'border-accent/30 bg-accent-tint text-accent', technical: 'border-border bg-foreground/[0.06]', mixed: 'border-dashed border-border' } as const
export function PieceKind({ piece }: { piece: Pick<CodeSortPiece, 'kind' | 'state'> }) {
  const { t } = useTranslation()
  const look = piece.kind ? KIND_LOOK[piece.kind] : piece.state === 'person' ? 'border-info/50 bg-info-tint' : 'border-border text-foreground/70'
  return (
    <span className={`inline-flex w-fit shrink-0 items-center rounded border px-1.5 py-0.5 text-label-sm ${look}`} data-piece-kind={piece.kind ?? piece.state}>
      {t(piece.kind ? KIND_KEYS[piece.kind] : piece.state === 'person' ? 'specs.codeSort.show.person' : 'specs.codeSort.show.waiting')}
    </span>
  )
}

/** "Paragraph · policy/PRMDUE01.cbl, lines 40 to 61 · part 1 of 2" */
export function usePlaceOf() {
  const { t } = useTranslation()
  return (p: CodeSortPiece): string =>
    [
      t(whatKey(p.what)),
      `${p.path}, ${p.lineTo > p.lineFrom ? t('specs.sources.code.lines', { from: p.lineFrom, to: p.lineTo }) : t('specs.sources.code.line', { line: p.lineFrom })}`,
      ...(p.part ? [t('specs.codeSort.part', { nth: p.part.nth, of: p.part.of })] : []),
    ].join(' · ')
}

const readCode = (client: SpecsClient, params: SortParams, pieceId: string): Promise<CodeSortPieceDetail> => client.call('specs.codeSorts.piece', { params: { ...params, pieceId } })

/** Its lines, read when somebody looks at it. */
function PieceCode({ client, params, piece }: { client: SpecsClient; params: SortParams; piece: CodeSortPiece }) {
  const { t } = useTranslation()
  const [read, setRead] = useState<{ detail: CodeSortPieceDetail | null; problem: OldSystemProblem | null }>({ detail: null, problem: null })
  const [again, setAgain] = useState(0)
  const { orgId, projectId, sortId } = params
  useEffect(() => {
    let isOpen = true
    setRead({ detail: null, problem: null })
    readCode(client, { orgId, projectId, sortId }, piece.id).then(
      (detail) => isOpen && setRead({ detail, problem: null }),
      (error: unknown) => isOpen && setRead({ detail: null, problem: oldSystemProblem(error) }),
    )
    return () => {
      isOpen = false
    }
    // the same piece at another commit has other lines
  }, [client, orgId, projectId, sortId, piece.id, piece.commitSha, again])
  const { detail, problem } = read
  const host = piece.url === null ? null : codeHost(piece.url)
  return (
    <div className="flex min-w-0 flex-col gap-1" data-piece-code={detail ? (detail.code === null ? detail.codeError : 'shown') : problem ? 'failed' : 'loading'}>
      {problem ? (
        <SpecsProblemNotice problem={problem} onRetry={() => setAgain((n) => n + 1)} />
      ) : !detail ? (
        <SkeletonRows rows={3} label={t('specs.codeSort.codeLoading')} />
      ) : detail.code === null ? (
        <p className="text-label-sm text-foreground/70">{t(detail.codeError === 'not_yours' ? 'specs.codeSort.codeNotYours' : 'specs.codeSort.codeNoHost')}</p>
      ) : (
        <pre className="max-h-96 min-w-0 overflow-auto rounded-sm border border-border bg-foreground/5 px-2 py-1 font-mono text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} role="group" aria-label={t('specs.sources.code.label', { place: `${piece.path}:${piece.lineFrom}` })} dir="ltr">
          {detail.code}
        </pre>
      )}
      {piece.url && (
        <a href={piece.url} target="_blank" rel="noopener noreferrer nofollow" className={`w-fit text-label-sm ${SPECS_LINK}`}>
          {host === null ? t('specs.sources.code.openHere') : t('specs.sources.code.openOn', { host })}
          <span className="sr-only"> {t('specs.sources.newTab')}</span>
        </a>
      )}
    </div>
  )
}

const LOOK_KEYS = { first: 'specs.codeSort.look.first', second: 'specs.codeSort.look.second', third: 'specs.codeSort.look.third' } as const
/** What each agent said, with its reason; neither of the first two knew of the other. */
export function Looks({ piece }: { piece: CodeSortPiece }) {
  const { t } = useTranslation()
  const { first, second, third } = piece.looks
  if (!first && !second && !third) return null
  return (
    <dl className="grid min-w-0 gap-2 text-label-sm sm:grid-cols-2" data-piece-looks="">
      {(['first', 'second', 'third'] as const).map((which) => {
        const look = piece.looks[which]
        if (!look && which === 'third') return null
        return (
          <div key={which} className={`min-w-0 rounded-md border border-border px-3 py-2 wrap-anywhere ${which === 'third' ? 'sm:col-span-2' : ''}`} data-look={look?.kind ?? 'none'}>
            <dt className="text-foreground/70">{t(LOOK_KEYS[which])}</dt>
            <dd>
              {look ? (
                <>
                  <span className="font-medium">{t(KIND_KEYS[look.kind])}</span>
                  {look.why && <>: <bdi>{look.why}</bdi></>}
                  {'sure' in look && !look.sure && <span className="block text-foreground/70">{t('specs.codeSort.look.unsure')}</span>}
                </>
              ) : (
                t('specs.codeSort.look.none')
              )}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}

const DECIDE_KEYS = { business: 'specs.codeSort.decide.business', technical: 'specs.codeSort.decide.technical', mixed: 'specs.codeSort.decide.mixed' } as const satisfies Record<CodeSortKind, string>
/** Three buttons that stay where they are from piece to piece, so the focus stays too. */
export function DecideButtons({ kind, busy, name, onDecide, children }: { /** What it is now. */ kind: CodeSortKind | null; busy: boolean; name: string; onDecide(kind: CodeSortKind): void; children?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div role="group" aria-label={t('specs.codeSort.decide.label', { name })} className="flex min-w-0 flex-wrap gap-2" data-piece-decide="">
      {CODE_SORT_KINDS.map((k) => (
        <SecondaryButton key={k} aria-pressed={kind === k} aria-disabled={busy} onClick={() => !busy && kind !== k && onDecide(k)} data-decide={k} className={kind === k ? 'border-accent! bg-accent-tint' : ''}>
          {t(DECIDE_KEYS[k])}
        </SecondaryButton>
      ))}
      {children}
    </div>
  )
}

/** After a decision: pieces that are called the same or hold the same code and are of another kind, to follow or to leave. */
function Alike({ kind, alike, busy, onFollow, onLeave }: { kind: CodeSortKind; alike: CodeSortDecision['alike']; busy: boolean; onFollow(): void; onLeave(): void }) {
  const { t } = useTranslation()
  const placeOf = usePlaceOf()
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-accent/30 bg-accent-tint px-3 py-2.5 text-label-sm" data-pieces-alike={alike.total}>
      <p className="font-medium">{t('specs.codeSort.alike.text', { count: alike.total, number: formatNumber(alike.total), kind: t(KIND_KEYS[kind]) })}</p>
      <details>
        <summary className="w-fit cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.codeSort.alike.show')}</summary>
        <ul className="mt-1 flex flex-col gap-1">
          {alike.pieces.map((p) => <li key={p.id} className="min-w-0 wrap-anywhere"><span className="font-mono">{p.name}</span> <span className="text-foreground/70">{placeOf(p)}</span></li>)}
        </ul>
      </details>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton disabled={busy} onClick={onFollow} data-alike-follow="">{t('specs.codeSort.alike.follow', { count: alike.pieces.length, number: formatNumber(alike.pieces.length) })}</PrimaryButton>
        <SecondaryButton disabled={busy} onClick={onLeave} data-alike-leave="">{t('specs.codeSort.alike.leave')}</SecondaryButton>
      </div>
    </div>
  )
}

/** One decision at a time, with what it offers to follow. `onDecided` gets the pieces as they are now. */
export function useDecisions(client: SpecsClient, params: SortParams, { onDecided, onStale }: { onDecided(pieces: readonly CodeSortPiece[]): void; onStale(): void }) {
  const { t } = useTranslation()
  const { busy, problem, send } = useSendOf(oldSystemProblem, onStale)
  const [after, setAfter] = useState<{ kind: CodeSortKind; alike: CodeSortDecision['alike'] } | null>(null)
  const [said, setSaid] = useState('')
  /** `one`: a single piece that somebody looks at, which goes along as it was seen: a colleague's word that came since is not replaced. */
  const decide = (kind: CodeSortKind, pieceIds: string[], one?: CodeSortPiece) =>
    void send(async () => {
      const answer = await client.call('specs.codeSorts.decide', { params, body: { kind, pieceIds, seen: one?.decidedAt ?? null } })
      onDecided(answer.decided)
      setAfter(answer.alike.total > 0 ? { kind, alike: answer.alike } : null)
      const theirs = one && answer.decided.find((p) => p.kind !== kind)
      if (theirs?.kind) {
        const values = { name: theirs.name, kind: t(KIND_KEYS[theirs.kind]) }
        return setSaid(theirs.decidedBy?.name ? t('specs.codeSort.decided.meanwhile', { ...values, who: theirs.decidedBy.name }) : t('specs.codeSort.decided.meanwhileSomebody', values))
      }
      const count = answer.decided.filter((p) => p.kind === kind).length
      setSaid(one === undefined ? t('specs.codeSort.decided.more', { count, number: formatNumber(count), kind: t(KIND_KEYS[kind]) }) : t('specs.codeSort.decided.one', { name: one.name, kind: t(KIND_KEYS[kind]) }))
    })
  const notice = (
    <>
      <p role="status" data-press-result="" className="text-label-sm wrap-anywhere empty:hidden" data-pieces-said="">{said}</p>
      <SpecsProblemNotice problem={problem} />
      {after && <Alike kind={after.kind} alike={after.alike} busy={busy} onFollow={() => decide(after.kind, after.alike.pieces.map((p) => p.id))} onLeave={() => setAfter(null)} />}
    </>
  )
  return { busy, decide, notice, isSilent: said === '' && !problem && !after }
}

/** What the agents do not agree about, one after the other: the code, what each said, and one press. */
export function PieceQueue({ client, params, seq, mayDecide, onDecided }: { client: SpecsClient; params: SortParams; /** Counts what happened in the project. */ seq: number; mayDecide: boolean; onDecided(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const placeOf = usePlaceOf()
  const { orgId, projectId, sortId } = params
  const [pieces, setPieces] = useState<readonly CodeSortPiece[] | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [unread, setUnread] = useState<OldSystemProblem | null>(null)
  /** The ones that were put off, in that order: they come after the others. */
  const [later, setLater] = useState<readonly string[]>([])
  const [again, setAgain] = useState(0)
  const round = useRef(0)
  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const page = await client.call('specs.codeSorts.pieces', { params: { orgId, projectId, sortId }, query: { state: 'person' } })
      if (mine !== round.current) return
      setPieces(page.pieces)
      setHasMore(page.nextCursor !== null)
      setUnread(null)
    } catch (error) {
      if (mine === round.current) setUnread(oldSystemProblem(error))
    }
  }, [client, orgId, projectId, sortId])
  useEffect(() => {
    void read()
    return () => {
      round.current += 1
    }
  }, [read, seq, again])

  const whole = useRef<HTMLElement>(null)
  /** After the last one there is no button that could keep the focus: what was decided gets it. */
  const [isOver, setOver] = useState(false)
  useEffect(() => {
    if (isOver) whole.current?.focus()
  }, [isOver])
  const { busy, decide, notice, isSilent } = useDecisions(client, params, {
    onDecided: (decided) => {
      const gone = new Set(decided.map((p) => p.id))
      // a list that was asked for before the decision still has them
      round.current += 1
      const left = (pieces ?? []).filter((p) => !gone.has(p.id))
      setPieces(left)
      if (left.length === 0 && hasMore) setAgain((n) => n + 1)
      setOver(left.length === 0 && !hasMore && !!whole.current?.contains(document.activeElement))
      onDecided()
    },
    onStale: () => void read(),
  })
  const at = (p: CodeSortPiece) => later.indexOf(p.id)
  const queue = pieces?.toSorted((a, b) => at(a) - at(b)) ?? []
  const piece = queue[0] ?? null
  const shownAt = useRef(0)
  useEffect(() => {
    shownAt.current = Date.now()
  }, [piece?.id])

  if (!pieces) return unread ? <SpecsProblemNotice problem={unread} onRetry={() => void read()} /> : <SkeletonRows rows={4} label={t('specs.codeSort.loading')} />
  if (!piece && isSilent) return null
  if (!piece) return <section ref={whole} tabIndex={-1} aria-label={t('specs.codeSort.queue.title')} className="flex min-w-0 flex-col gap-3 focus-visible:outline-none" data-piece-queue-over="">{notice}</section>
  return (
    <section ref={whole} aria-labelledby={id} className="flex min-w-0 flex-col gap-3" data-piece-queue={queue.length}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h3 id={id} className="text-label font-semibold">{t(mayDecide ? 'specs.codeSort.queue.title' : 'specs.codeSort.queue.titleReader')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.codeSort.queue.text')}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-2" data-queue-piece={piece.id}>
        <p className="min-w-0 text-label wrap-anywhere" aria-live="polite"><span className="font-mono font-semibold" {...nameProps(piece.name, 200)} /> <span className="text-label-sm text-foreground/70">{placeOf(piece)}</span></p>
        <PieceCode client={client} params={params} piece={piece} />
        <Looks piece={piece} />
        {mayDecide && (
          <DecideButtons kind={null} busy={busy} name={piece.name} onDecide={(kind) => Date.now() - shownAt.current >= SETTLE_MS && decide(kind, [piece.id], piece)}>
            {queue.length > 1 && <SecondaryButton aria-disabled={busy} onClick={() => !busy && setLater((now) => [...now.filter((one) => one !== piece.id), piece.id])} data-decide-later="">{t('specs.codeSort.decide.later')}</SecondaryButton>}
          </DecideButtons>
        )}
      </div>
      {unread && <SpecsProblemNotice problem={unread} onRetry={() => void read()} />}
      {notice}
    </section>
  )
}

/** Every piece, a page at a time; one that is pressed shows its code and what was said of it, and can be decided there. */
export function PieceList({ client, params, filter, onFilter, version, mayDecide, countOf, onDecided }: {
  client: SpecsClient
  params: SortParams
  filter: PieceFilter
  onFilter(filter: PieceFilter): void
  /** Another one: the pieces changed. */
  version: string
  mayDecide: boolean
  countOf(filter: PieceFilter): number
  onDecided(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const placeOf = usePlaceOf()
  const { orgId, projectId, sortId } = params
  const [read, setRead] = useState<{ of: string; pieces: readonly CodeSortPiece[]; next: string | null } | null>(null)
  const [unread, setUnread] = useState<OldSystemProblem | null>(null)
  const [isReading, setReading] = useState(false)
  const [open, setOpen] = useKeptLine('pieces')
  const round = useRef(0)
  const of = `${sortId} ${filter}`
  const loaded = useRef(0)
  loaded.current = read?.of === of ? read.pieces.length : 0
  /** The pages after `cursor`, or from the first one: then as many as the page shows, so nothing that somebody looks at goes away. */
  const load = useCallback(
    async (cursor: string | null) => {
      const mine = ++round.current
      const wanted = cursor === null ? loaded.current : 0
      setReading(true)
      try {
        const pieces: CodeSortPiece[] = []
        let next = cursor
        do {
          const page = await client.call('specs.codeSorts.pieces', { params: { orgId, projectId, sortId }, query: { ...pieceQuery(filter), ...(next ? { cursor: next } : {}) } })
          if (mine !== round.current) return
          pieces.push(...page.pieces)
          next = page.nextCursor
        } while (next && pieces.length < wanted)
        setRead((now) => ({ of, pieces: cursor && now?.of === of ? [...now.pieces, ...pieces.filter((p) => !now.pieces.some((one) => one.id === p.id))] : pieces, next }))
        setUnread(null)
      } catch (error) {
        if (mine === round.current) setUnread(oldSystemProblem(error))
      } finally {
        if (mine === round.current) setReading(false)
      }
    },
    [client, orgId, projectId, sortId, filter, of],
  )
  useEffect(() => {
    void load(null)
    return () => {
      round.current += 1
    }
  }, [load, version])
  const { busy, decide, notice } = useDecisions(client, params, {
    onDecided: (decided) => {
      round.current += 1
      setReading(false)
      setRead((now) => now && { ...now, pieces: now.pieces.map((p) => decided.find((one) => one.id === p.id) ?? p) })
      onDecided()
    },
    onStale: () => void load(null),
  })
  const shown = read?.of === of ? read : null
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3" data-pieces={shown?.pieces.length}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="text-label font-semibold">{t('specs.codeSort.list.title')}</h3>
        <label className="flex min-w-0 items-center gap-2 text-label-sm">
          {t('specs.codeSort.list.show')}
          <select className={`${SPECS_FILTER_SELECT} max-w-full min-w-0`} value={filter} onChange={(event) => onFilter(event.target.value as PieceFilter)} data-pieces-filter="">
            {PIECE_FILTERS.map((f) => <option key={f} value={f}>{t('specs.codeSort.list.option', { name: t(FILTER_KEYS[f]), number: formatNumber(countOf(f)) })}</option>)}
          </select>
        </label>
      </div>
      {unread && <SpecsProblemNotice problem={unread} onRetry={() => void load(null)} retrying={isReading} />}
      {!shown && !unread && <SkeletonRows rows={5} label={t('specs.codeSort.loading')} />}
      {notice}
      {shown?.pieces.length === 0 && <p className="text-label-sm text-foreground/70" data-pieces-none="">{t('specs.codeSort.list.none')}</p>}
      {shown && shown.pieces.length > 0 && (
        <ul role="list" className={SPECS_LIST}>
          {shown.pieces.map((p) => (
            <li key={p.id} className="flex min-w-0 flex-col" data-piece={p.name}>
              <button type="button" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)} className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-start text-label-sm hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset">
                <ChevronRight aria-hidden="true" className={`size-4 shrink-0 text-foreground/70 ${open === p.id ? 'rotate-90' : 'rtl:rotate-180'}`} />
                <span className="min-w-0 flex-1 basis-48 wrap-anywhere"><span className="font-mono" {...nameProps(p.name, 200)} /> <span className="block text-foreground/70">{placeOf(p)}</span></span>
                <PieceKind piece={p} />
              </button>
              {open === p.id && (
                <div className="flex min-w-0 flex-col gap-3 px-3 pb-3 sm:ps-10" data-piece-open="">
                  {p.settledBy && (
                    <p className="text-label-sm wrap-anywhere">
                      {p.settledBy === 'person' && p.decidedBy?.name ? t('specs.codeSort.by.name', { name: p.decidedBy.name }) : t(DECIDER_KEYS[p.settledBy])}
                      {p.why && <> <bdi>{p.why}</bdi></>}
                    </p>
                  )}
                  <PieceCode client={client} params={params} piece={p} />
                  <Looks piece={p} />
                  {mayDecide && <DecideButtons kind={p.kind} busy={busy} name={p.name} onDecide={(kind) => decide(kind, [p.id], p)} />}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {shown?.next && <SecondaryButton className="self-start" aria-disabled={isReading} onClick={() => !isReading && void load(shown.next)} data-pieces-more="">{t(isReading ? 'specs.codeSort.list.loadingMore' : 'specs.codeSort.list.more')}</SecondaryButton>}
    </section>
  )
}
