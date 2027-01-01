/**
 * EAS-4: the files that are being added to a place, as a list: how far all of them are, each one with its folder and what became of it, and
 * beside it those that need somebody, with one press for all of a kind. It shows the line of the place, so it is the same on every page
 * and in every tab.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual'
import { CircleCheck, CircleX, LoaderCircle, Minus } from 'lucide-react'
import type { KnowledgeFile } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { useWhole } from '../../../printing'
import { useListInPage } from '../../components/long-list'
import { ShellLink } from '../../components/parts'
import { SPECS_LINK_WRAP, SPECS_PANEL } from '../../components/specs-styles'
import { eachRow } from '../../views/model/grid-nav'
import { FilePassword } from '../FilePassword'
import { sizeWords } from '../model'
import { DecideForAllDialog } from './DecideForAllDialog'
import { countsOf, donePercent, folderWords, headingOf, needGroups, needOf, PACE_OVER_MS, replacedIn, sampleOf, sharedAbove, stateWords, timeLeft, type NeedGroup, type Phase, type Sample } from './entry-words'
import { isUnsent, type AddEntry, type AddLine, type AddLineState } from './line'
import type { FilesElsewhere } from './lines'

export interface AddingListProps {
  line: AddLine
  now: AddLineState
  elsewhere: FilesElsewhere
  onForgetLost(): void
  orgId: string
  locale: string
  /** Where a file is read; null while it has no page. */
  hrefOf: ((file: Pick<KnowledgeFile, 'id'>) => string | null) | null
  /** The folders of one that was not added with its folders, or before this page was loaded. */
  folderOf(file: KnowledgeFile): readonly string[]
  /** Somebody decides about one file, or enters its password. */
  actionsOf(file: KnowledgeFile): { busy: boolean; onDecide?(): void; onPassword?(password: string): Promise<string | null> }
  onSay(words: string): void
  /** Something was decided about the files. */
  onDecided(): void
  /** What had the focus went away, and nothing here can take it. */
  onFocusLost(): void
}

/** More rows than this are drawn only where they are looked at. */
const DRAWN_AT_ONCE = 60
const ROW_HEIGHT = 41

export function AddingList(props: AddingListProps) {
  const { line, now, elsewhere, onForgetLost, orgId, locale, onSay, onDecided, onFocusLost } = props
  const { t } = useTranslation()
  const side = useRef<HTMLElement>(null)
  /** A press takes away what it was about, and its button with it. */
  const pressed = useRef(false)
  useEffect(() => {
    if (!pressed.current) return
    pressed.current = false
    if (!isFocusLost()) return
    if (side.current) side.current.focus({ preventScroll: true })
    else onFocusLost()
  })
  const [deciding, setDeciding] = useState<readonly AddEntry[] | null>(null)
  const { entries, hidden, later } = now
  const groups = useMemo(() => needGroups(entries), [entries])
  const same = entries.filter(({ state }) => state === 'same').length
  const hasSide = groups.length > 0 || same > 0 || hidden > 0
  return (
    <div className="@container flex min-w-0 flex-col gap-3 font-sans text-foreground" onClickCapture={() => (pressed.current = true)} data-knowledge-adding-list={entries.length}>
      <Elsewhere elsewhere={elsewhere} onForgetLost={onForgetLost} />
      {entries.length > 0 && <HowFar line={line} now={now} onSay={onSay} />}
      {later > 0 && (
        <div className={`${SPECS_PANEL} flex min-w-0 flex-wrap items-center justify-between gap-2 px-4 py-3 text-label-sm`} data-knowledge-adding-later={later}>
          <p className="min-w-0 flex-1 basis-60">{t('specs.knowledge.adding.later', { count: later, number: formatNumber(later) })}</p>
          <span className="flex flex-wrap gap-2">
            <SecondaryButton onClick={() => line.addRest()} data-knowledge-adding-next="">{t('specs.knowledge.adding.addNext')}</SecondaryButton>
            <SecondaryButton onClick={() => line.dropRest()} data-knowledge-adding-no-rest="">{t('specs.knowledge.adding.dropRest')}</SecondaryButton>
          </span>
        </div>
      )}
      <div className={`flex min-w-0 flex-col gap-3 ${hasSide ? '@3xl:flex-row-reverse @3xl:items-start' : ''}`}>
        {hasSide && (
          <aside ref={side} tabIndex={-1} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent @3xl:w-80 @3xl:shrink-0`} aria-label={t('specs.knowledge.adding.side')} data-knowledge-adding-side="">
            {groups.length > 0 && <Needs {...props} groups={groups} onDecideAll={setDeciding} />}
            {same > 0 && (
              <section className="flex flex-col items-start gap-2" data-knowledge-adding-same={same}>
                <h2 className="text-label font-semibold">{t('specs.knowledge.adding.same.title')}</h2>
                <p className="text-foreground/70">{t('specs.knowledge.adding.same.text', { count: same })}</p>
                <SecondaryButton onClick={() => line.addAnyway()} data-knowledge-adding-anyway="">{t('specs.knowledge.adding.same.anyway', { count: same })}</SecondaryButton>
              </section>
            )}
            {hidden > 0 && <p className="text-foreground/70" data-knowledge-adding-hidden={hidden}>{t('specs.knowledge.adding.hidden', { count: hidden })}</p>}
          </aside>
        )}
        {entries.length > 0 && <EntryTable {...props} />}
      </div>
      {deciding && (
        <DecideForAllDialog
          line={line}
          orgId={orgId}
          entries={deciding}
          locale={locale}
          onClose={() => setDeciding(null)}
          onDecided={(done, left) => {
            setDeciding(null)
            onSay([t('specs.knowledge.adding.decide.done', { count: done }), ...(left > 0 ? [t('specs.knowledge.adding.decide.left', { count: left })] : [])].join(' '))
            onDecided()
          }}
        />
      )}
    </div>
  )
}

/** Files that another tab has in its hands, or had. */
export function Elsewhere({ elsewhere: { sending, lost }, onForgetLost }: { elsewhere: FilesElsewhere; onForgetLost(): void }) {
  const { t } = useTranslation()
  if (sending + lost === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm" data-knowledge-adding-elsewhere="">
      {sending > 0 && <p data-knowledge-adding-other-tab={sending}>{t('specs.knowledge.adding.otherTab', { count: sending })}</p>}
      {lost > 0 && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2" data-knowledge-adding-lost={lost}>
          <p className="min-w-0 flex-1 basis-60">{t('specs.knowledge.adding.lost', { count: lost })}</p>
          <SecondaryButton onClick={onForgetLost} data-knowledge-adding-forget="">{t('specs.knowledge.adding.lostSeen')}</SecondaryButton>
        </div>
      )}
    </div>
  )
}

// ── how far all of them are ──────────────────────────────────────────────────

/** The milliseconds until everything is read, at the pace that this page has seen. */
function useTimeLeft(entries: readonly AddEntry[], isPaused: boolean): number | null {
  const samples = useRef<Sample[]>([])
  return useMemo(() => {
    if (isPaused) samples.current = []
    else {
      const now = Date.now()
      const sample = sampleOf(entries, now)
      const last = samples.current.at(-1)
      // more files joined the line: the pace is another one
      if (last && sample.filesLeft > last.filesLeft) samples.current = []
      if (!last || now - last.at >= 1_000 || samples.current.length === 0) samples.current = [...samples.current.filter((s) => now - s.at <= PACE_OVER_MS), sample]
    }
    return timeLeft(samples.current)
  }, [entries, isPaused])
}

const COUNTED: readonly Phase[] = ['done', 'reading', 'sending', 'waits', 'stopped']

function HowFar({ line, now, onSay }: { line: AddLine; now: AddLineState; onSay(words: string): void }) {
  const { t } = useTranslation()
  const { entries, pause } = now
  const counts = countsOf(entries)
  const percent = donePercent(entries)
  const isWorking = counts.looking + counts.waits + counts.sending + counts.reading > 0
  const left = useTimeLeft(entries, pause !== null || !isWorking)
  const heading = headingOf(now)
  const said = t(heading.key, heading.values)
  const isOnTheWay = entries.some((e) => isUnsent(e.state))
  // read out in steps of a tenth
  const tenth = Math.floor(percent / 10)
  const before = useRef(tenth)
  const latest = useRef({ said, onSay })
  latest.current = { said, onSay }
  useEffect(() => {
    if (tenth > before.current) latest.current.onSay(latest.current.said)
    before.current = tenth
  }, [tenth])
  const waits = { ...counts, waits: counts.waits + counts.looking }
  return (
    <section className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 px-4 py-3 text-label-sm`} aria-label={t('specs.knowledge.adding.howFar')} data-knowledge-adding-far="">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="font-semibold" data-knowledge-adding-head="">{said}</p>
        <p className="text-foreground/70" data-knowledge-adding-time="">
          {pause === 'away' ? t('specs.knowledge.adding.away') : left !== null && isWorking ? (left < 60_000 ? t('specs.knowledge.adding.time.soon') : t('specs.knowledge.adding.time.minutes', { count: Math.round(left / 60_000) })) : isWorking ? t('specs.knowledge.adding.time.goOn') : ''}
        </p>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/10" role="progressbar" aria-label={t('specs.knowledge.adding.progress')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={said} data-knowledge-adding-bar="">
        <div className="h-full rounded-full bg-accent transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${percent}%` }} />
      </div>
      <ul className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-foreground/80">
        {COUNTED.map((phase) => waits[phase] > 0 && (
          <li key={phase} className="inline-flex items-center gap-1.5" data-knowledge-adding-count={phase}>
            {phase === 'done' && <CircleCheck aria-hidden="true" className="size-4 text-accent" />}
            {t(`specs.knowledge.adding.counts.${phase}`, { count: waits[phase] })}
          </li>
        ))}
        {counts.need > 0 && <li className="font-medium text-destructive" data-knowledge-adding-count="need">{t('specs.knowledge.adding.counts.need', { count: counts.need })}</li>}
      </ul>
      {isOnTheWay && <p className="text-foreground/70" data-knowledge-adding-keep-open="">{t('specs.knowledge.adding.keepOpen')}</p>}
      {pause === 'away' && <div><SecondaryButton onClick={() => line.tryNow()} data-knowledge-adding-try-now="">{t('specs.knowledge.adding.tryNow')}</SecondaryButton></div>}
      {counts.stopped > 0 && (
        <div className="flex flex-wrap gap-2">
          <SecondaryButton onClick={() => line.goOn()} data-knowledge-adding-go-on="">{t('specs.knowledge.adding.goOn')}</SecondaryButton>
          <SecondaryButton onClick={() => line.leaveOut(entries.filter((e) => e.state === 'stopped').map((e) => e.id))} data-knowledge-adding-drop-stopped="">{t('specs.knowledge.adding.leaveOutStopped', { count: counts.stopped })}</SecondaryButton>
        </div>
      )}
    </section>
  )
}

// ── what needs somebody ──────────────────────────────────────────────────────

/** So many files of a kind stand there by name; the others when somebody wants to see them. */
const NAMED = 5

function Needs({ line, actionsOf, hrefOf, onDecided, groups, onDecideAll }: AddingListProps & { groups: readonly NeedGroup[]; onDecideAll(entries: readonly AddEntry[]): void }) {
  const { t } = useTranslation()
  const count = groups.reduce((sum, group) => sum + group.entries.length, 0)
  const leaveOut = (entries: readonly AddEntry[]) => {
    line.leaveOut(entries.map(({ id }) => id))
    onDecided()
  }
  return (
    <section className="flex min-w-0 flex-col gap-3" data-knowledge-adding-need={count}>
      <h2 className="text-label font-semibold">{t('specs.knowledge.adding.need.title', { count })}</h2>
      {groups.map(({ kind, entries }) => {
        // a file that was here before is not deleted because its new version cannot be read
        const toLeave = entries.filter((e) => !e.isUpdate || e.file === null)
        const again = entries.filter((e) => needOf(e)!.canTryAgain)
        const isMany = entries.length > 1
        return (
          <Group key={kind} kind={kind} entries={entries}>
            {isMany && (
              <div className="flex flex-wrap gap-2">
                {kind === 'personal' && entries.some((e) => e.file?.status === 'held') && <SecondaryButton onClick={() => onDecideAll(entries.filter((e) => e.file?.status === 'held'))} data-knowledge-adding-decide-all="">{t('specs.knowledge.adding.need.decideAll', { count: entries.filter((e) => e.file?.status === 'held').length })}</SecondaryButton>}
                {again.length > 0 && <SecondaryButton onClick={() => void line.tryAgain(again.map(({ id }) => id))} data-knowledge-adding-again-all={kind}>{t('specs.knowledge.adding.need.againAll', { count: again.length })}</SecondaryButton>}
                {toLeave.length > 0 && <SecondaryButton onClick={() => leaveOut(toLeave)} data-knowledge-adding-out-all={kind}>{t('specs.knowledge.adding.need.outAll', { count: toLeave.length })}</SecondaryButton>}
              </div>
            )}
            <Named entries={entries}>
              {(entry) => {
                const need = needOf(entry)!
                const { file } = entry
                const actions = file && actionsOf(file)
                const name = file?.name ?? entry.name
                const href = (file && hrefOf?.(file)) ?? null
                return (
                  <li key={entry.id} className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2 border-t border-border pt-2 first:border-t-0 first:pt-0" data-knowledge-adding-needs={kind}>
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="font-medium wrap-anywhere">{href !== null ? <ShellLink href={href} className={SPECS_LINK_WRAP}>{name}</ShellLink> : name}</p>
                      <p className="text-foreground/70 wrap-anywhere">{t(need.long.key, need.long.values)}</p>
                      {/* why a press on one of the buttons did not work */}
                      {entry.problem && entry.state === 'sent' && need.long !== entry.problem && <p className="text-destructive">{t(entry.problem.key, entry.problem.values)}</p>}
                    </div>
                    <span className="flex max-w-full flex-wrap justify-end gap-2">
                      {kind === 'password' && file && actions?.onPassword && <FilePassword file={file} busy={actions.busy} onSend={actions.onPassword} />}
                      {kind === 'personal' && file?.status === 'held' && actions?.onDecide && <SecondaryButton aria-haspopup="dialog" aria-label={t('specs.personalData.file.decideOf', { name })} onClick={actions.onDecide} data-knowledge-adding-decide="">{t('specs.personalData.file.decide')}</SecondaryButton>}
                      {need.canTryAgain && <SecondaryButton aria-label={t('specs.knowledge.adding.need.againOf', { name })} onClick={() => void line.tryAgain([entry.id])} data-knowledge-adding-again="">{t('specs.knowledge.adding.need.again')}</SecondaryButton>}
                      {toLeave.includes(entry) && <SecondaryButton aria-label={t('specs.knowledge.adding.need.outOf', { name })} onClick={() => leaveOut([entry])} data-knowledge-adding-out="">{t('specs.knowledge.adding.need.out')}</SecondaryButton>}
                    </span>
                  </li>
                )
              }}
            </Named>
          </Group>
        )
      })}
    </section>
  )
}

function Group({ kind, entries, children }: { kind: NeedGroup['kind']; entries: readonly AddEntry[]; children: ReactNode }) {
  const { t } = useTranslation()
  if (entries.length === 1) return <div className="flex min-w-0 flex-col gap-2">{children}</div>
  return (
    <div role="group" aria-label={t(`specs.knowledge.adding.group.${kind}`, { count: entries.length })} className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" data-knowledge-adding-group={kind}>
      <p className="font-medium">{t(`specs.knowledge.adding.group.${kind}`, { count: entries.length })}</p>
      {children}
    </div>
  )
}

function Named({ entries, children }: { entries: readonly AddEntry[]; children(entry: AddEntry): ReactNode }) {
  const { t } = useTranslation()
  const [isWhole, setWhole] = useState(false)
  const shown = isWhole ? entries : entries.slice(0, NAMED)
  return (
    <>
      <ul className={`flex min-w-0 flex-col gap-2 ${isWhole ? 'max-h-96 overflow-y-auto' : ''}`} {...(isWhole ? { tabIndex: 0 } : {})}>{shown.map(children)}</ul>
      {entries.length > NAMED && (
        <div><SecondaryButton aria-expanded={isWhole} onClick={() => setWhole(!isWhole)} data-knowledge-adding-names="">{isWhole ? t('specs.knowledge.adding.need.fewer') : t('specs.knowledge.adding.need.more', { count: entries.length - NAMED })}</SecondaryButton></div>
      )}
    </>
  )
}

// ── every file ───────────────────────────────────────────────────────────────

const COLUMNS = '@lg:grid @lg:grid-cols-[minmax(0,5fr)_minmax(0,3fr)_4.5rem_minmax(8.25rem,3fr)] @lg:items-center @lg:gap-x-3'

function EntryTable({ now: { entries }, locale, hrefOf, folderOf }: AddingListProps) {
  const { t } = useTranslation()
  const list = useRef<HTMLDivElement>(null)
  const isLong = entries.length > DRAWN_AT_ONCE
  const isWhole = useWhole(isLong)
  const page = useListInPage(list, isLong)
  const rows = useVirtualizer({ count: entries.length, enabled: isLong, estimateSize: () => ROW_HEIGHT, getScrollElement: page.scroller, scrollMargin: page.margin, overscan: 12, getItemKey: (i) => entries[i]!.id, rangeExtractor: (range: Range) => (isWhole ? eachRow(entries.length) : defaultRangeExtractor(range)) })
  page.window.current = rows
  const pathOf = (entry: AddEntry) => entry.path ?? (entry.file ? folderOf(entry.file) : [])
  const above = sharedAbove(entries.map(pathOf))
  const replaced = replacedIn(entries)
  const draw = (entry: AddEntry, index: number, start?: number) => (
    <EntryRow
      key={entry.id}
      entry={entry}
      index={index}
      path={pathOf(entry)}
      above={above}
      replaced={replaced}
      href={entry.file && hrefOf && entry.state === 'sent' ? hrefOf(entry.file) : null}
      size={sizeWords(entry.size, locale)}
      {...(start === undefined ? {} : { start, measure: rows.measureElement })}
    />
  )
  const heads = ['file', 'folder', 'size', 'state']
  return (
    <div className={`${SPECS_PANEL} @container min-w-0 flex-1 px-4 pb-2 text-label-sm`} role="table" aria-label={t('specs.knowledge.adding.table')} aria-rowcount={entries.length + 1} data-knowledge-adding-table="">
      <div role="rowgroup">
        <div role="row" aria-rowindex={1} className={`${COLUMNS} border-b border-border py-2.5 text-foreground/70 @max-lg:sr-only`}>
          {heads.map((head) => <span key={head} role="columnheader">{t(`specs.knowledge.adding.heads.${head}`)}</span>)}
        </div>
      </div>
      <div ref={list} role="rowgroup" className={isLong ? 'relative' : ''} style={isLong ? { height: rows.getTotalSize() } : undefined}>
        {isLong ? rows.getVirtualItems().map(({ index, start }) => draw(entries[index]!, index, start - page.margin)) : entries.map((entry, index) => draw(entry, index))}
      </div>
    </div>
  )
}

const SIGNS: Partial<Record<Phase, ReactNode>> = {
  done: <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-accent" />,
  need: <CircleX aria-hidden="true" className="size-4 shrink-0 text-destructive" />,
  reading: <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin text-accent motion-reduce:animate-none" />,
  sending: <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin text-accent motion-reduce:animate-none" />,
  out: <Minus aria-hidden="true" className="size-4 shrink-0 text-foreground/60" />,
}

function EntryRow({ entry, index, path, above, replaced, href, size, start, measure }: { entry: AddEntry; index: number; path: readonly string[]; above: number; replaced: ReadonlySet<number>; href: string | null; size: string; start?: number; measure?(element: HTMLElement | null): void }) {
  const { t } = useTranslation()
  const { phase, words, also } = stateWords(entry, replaced)
  // the name that it has here: another folder may have one of the same name
  const name = entry.file && entry.state === 'sent' ? entry.file.name : entry.name
  return (
    <div
      ref={measure}
      role="row"
      aria-rowindex={index + 2}
      data-index={index}
      className={`${COLUMNS} relative border-b border-border py-2.5 last:border-b-0 pointer-coarse:py-3.5 @max-lg:flex @max-lg:flex-wrap @max-lg:gap-x-3 @max-lg:gap-y-1`}
      style={start === undefined ? undefined : { position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${start}px)` }}
      data-knowledge-adding-entry={phase}
    >
      {/* the whole row is the link */}
      <span role="cell" className="min-w-0 font-medium wrap-anywhere @max-lg:basis-full">{href ? <ShellLink href={href} className={`${SPECS_LINK_WRAP} after:absolute after:inset-0`}>{name}</ShellLink> : name}</span>
      <span role="cell" className={`min-w-0 text-foreground/70 wrap-anywhere ${path.length > 0 ? '' : '@max-lg:hidden'}`} title={above > 0 ? path.join(' / ') : undefined} data-knowledge-adding-folder="">{folderWords(path, above)}</span>
      <span role="cell" className="text-foreground/70 tabular-nums">{size}</span>
      <span role="cell" className={`inline-flex min-w-0 items-center gap-2 ${phase === 'need' ? 'text-destructive' : ''}`} data-knowledge-adding-state="">
        {SIGNS[phase]}
        <span className="min-w-0 wrap-anywhere">
          {t(words.key, words.values)}
          {also && <span className="block text-foreground/70" data-knowledge-adding-also="">{t(also.key, also.values)}</span>}
        </span>
      </span>
    </div>
  )
}
