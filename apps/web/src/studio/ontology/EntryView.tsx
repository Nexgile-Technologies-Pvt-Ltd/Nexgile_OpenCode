/** Everything about one entry of the map (ONT-6): what it says, where that comes from, what is open, what changed, and who uses it. */
import { forwardRef, useContext, useId, useMemo, useRef, type ReactNode, type Ref } from 'react'
import { Bot } from 'lucide-react'
import { SUMMARY } from '../layout'
import { written } from '@nexgile/agent-spec/signs'
import { headsOf, partId } from '@nexgile/agent-spec/tables'
import type { StudioAsked, StudioMapPoint, StudioMapSource } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatDate, formatDateTime, formatPercent } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useLate } from '../../shell/late-code'
import { useKnownSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { useKeptOpen } from '../kept-place'
import { changeWords, hasChanges, variantCode } from './change-words'
import { entryName, ownerWords, sourceWords } from './entry-name'
import { approveWords, checkWords, fieldLabel, placeInText, rowsOf, valueWords, withOwnerName, type EntryRow } from './entry-words'
import { EntryHistory, type EntryHistoryProps } from './EntryHistory'
import type { MapDecide, MapEntry, MapKey } from './map-entry'
import { SourceNames, useMapText } from './map-text'
import { Changes, LABEL, LINK, Marks, Problem, Section } from './parts'
import { canApprove, waits } from './map-store'
import { keyText } from './place'
import { usePointWords } from './point-code'
import { NumberCard, TableCards } from './questions/AskedCards'
import { isAsked } from './questions/asked-words'
import './rule-pair.css'

/** More lines than this in one field are folded in, so that an object with 60 fields does not hide what comes behind them. */
const MOST_LINES = 15

/** Every field of the entry. How a program does it is a part of what somebody approves, so it is there too, folded in. */
export function Says({ entry }: { entry: Pick<MapEntry, 'kind' | 'content'> & Partial<Pick<MapEntry, 'ownerPerson'>> }) {
  const t = useMapText()
  const rows = useMemo(() => rowsOf(t, entry.kind, withOwnerName(entry)), [t, entry])
  const technical = rows.filter((row) => row.technical)
  return (
    <>
      <Rows rows={rows.filter((row) => !row.technical)} />
      {technical.length > 0 && (
        <details className="min-w-0" data-entry-technical="">
          <summary className={SUMMARY}>{t('studio.map.part.technical')}</summary>
          <div className="mt-3"><Rows rows={technical} /></div>
        </details>
      )}
    </>
  )
}

function Rows({ rows }: { rows: readonly EntryRow[] }) {
  return (
    <dl className="@container flex min-w-0 flex-col divide-y divide-border text-label-sm">
      {rows.map((row) => <Row key={row.field} row={row} />)}
    </dl>
  )
}

function Row({ row: { field, label, lines, ordered } }: { row: EntryRow }) {
  const t = useMapText()
  const [isWhole, setIsWhole] = useKeptOpen(`entry.${field}`)
  /** The button goes away with its press: the first of the lines that came gets the focus. */
  const came = useRef<HTMLLIElement>(null)
  const shown = isWhole || lines.length <= MOST_LINES ? lines : lines.slice(0, MOST_LINES)
  const List = ordered ? 'ol' : 'ul'
  return (
    <div className="grid min-w-0 gap-1 py-3 first:pt-0 last:pb-0 @[27rem]:grid-cols-[minmax(8.5rem,24%)_minmax(0,1fr)] @[27rem]:gap-4" data-entry-field={field}>
      <dt className="font-semibold wrap-anywhere">{label}</dt>
      <dd className="min-w-0">
        {lines.length === 1 ? <p dir="auto" className="whitespace-pre-line wrap-anywhere">{lines[0]}</p> : (
          <List role="list" className="flex min-w-0 flex-col gap-1">
            {shown.map((line, index) => <li key={index} ref={index === MOST_LINES ? came : undefined} tabIndex={index === MOST_LINES ? -1 : undefined} dir="auto" className={`min-w-0 whitespace-pre-line wrap-anywhere ${index === MOST_LINES ? 'outline-none' : ''}`}>{line}</li>)}
          </List>
        )}
        {shown.length < lines.length && (
          <button type="button" onClick={() => { setIsWhole(true); focusSoon(() => came.current) }} className="mt-1 rounded-sm text-label-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-show-all={field}>
            {t('studio.map.showAll', { count: lines.length })}
          </button>
        )}
      </dd>
    </div>
  )
}

export interface PaperWays { hrefOf(fileId: string, passage?: string | null): string | null; page(place: string): string; /** Said of one that this person may not open. */ closed: string }
/** `papers`: how a page opens a document of Knowledge at its words. A document without a name is one that this person may not open. */
export function Origin({ source, papers }: { source: StudioMapSource; papers?: PaperWays }) {
  const t = useMapText()
  const nameOf = useContext(SourceNames)
  const { kind, ref, place, quote, access, readAt, foundBy } = source
  const how = !foundBy ? null
    : foundBy.method === 'match' && foundBy.share !== null ? t('studio.map.found.matchShare', { share: formatPercent(foundBy.share) })
    : foundBy.method === 'model' && foundBy.model ? t('studio.map.found.modelNamed', { model: foundBy.model })
    : t(`studio.map.found.${foundBy.method}`)
  // the name of a document says what it is, and the others need the word before it
  const where = kind === 'document' ? written(ref) : kind === 'database' && nameOf !== null ? nameOf(ref) : sourceWords(t, `${kind} ${ref}`)
  if (papers && kind === 'document' && ref === '') return <li className="text-secondary" data-entry-source={access} data-source-closed="">{papers.closed}</li>
  const at = place ? t('studio.changes.value.sourcePlace', { source: where, place: papers?.page(place) ?? written(place) }) : where
  const href = source.file === null ? null : papers?.hrefOf(source.file, source.passage) ?? null
  return (
    <li className="flex min-w-0 flex-col gap-1.5" data-entry-source={access}>
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{href === null ? at : <ShellLink href={href} className={LINK} data-open-paper="">{at}</ShellLink>}</p>
      {access === 'closed' ? <p className="text-secondary" data-source-closed="">{t('studio.map.sourceClosed')}</p>
        : quote && <blockquote dir="auto" className="rule-paper"><mark>{written(quote)}</mark></blockquote>}
      {(how || readAt) && <p className="text-label-sm text-secondary">{[how, readAt && t('studio.map.readAt', { time: formatDate(readAt) })].filter(Boolean).join(' ')}</p>}
    </li>
  )
}

/** What nobody knows yet stands out, because the agent does not guess it. `onAnswer`: where the person can write the answer, at the field that it is about. */
export function Points({ points, entry, onAnswer }: { points: readonly StudioMapPoint[]; entry: Pick<MapEntry, 'kind'>; onAnswer?: (field: string | null) => void }) {
  const t = useMapText()
  const inWords = usePointWords()
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-2">
      {points.map(({ kind, field, text, value, reason, risk }, index) => (
        <li key={index} className="rule-point" data-risk={risk} data-entry-point={kind}>
          <p className={LABEL}>{[t(`studio.map.point.${kind}`), field && fieldLabel(t, entry.kind, field.split('.')[0]!)].filter(Boolean).join(', ')}</p>
          <p dir="auto" className="whitespace-pre-line wrap-anywhere">{written(inWords(text))}</p>
          {value !== undefined && <p dir="auto" className="wrap-anywhere">{t('studio.map.point.value', { value: valueWords(t, value) })}</p>}
          {reason && <p dir="auto" className="whitespace-pre-line text-secondary wrap-anywhere">{t('studio.map.point.reason', { reason: written(inWords(reason)) })}</p>}
          {onAnswer && kind === 'guess' && <p data-guess-right="">{t('studio.map.point.guessRight')}</p>}
          {onAnswer && kind !== 'warning' && <SecondaryButton onClick={() => onAnswer(field ?? null)} className="mt-2" data-answer-point={field ?? ''}>{t(kind === 'question' ? 'studio.map.point.answer' : 'studio.map.point.correct')}</SecondaryButton>}
        </li>
      ))}
    </ul>
  )
}

/** What somebody else did with it while this person had it open, and why their own decision did not go through. */
export function News({ entry, was, refused, onSeen }: { entry: MapEntry; was: MapEntry | null; refused: unknown; onSeen(): void }) {
  const t = useMapText()
  const words = useLate(changeWords, was !== null)
  const sinceSeen = useMemo(() => (was && words ? words.changeLines(t, entry.kind, was.content, entry.content, entry.rule) : null), [t, was, entry, words])
  if (!was && refused === null) return null
  return (
    <div className="flex min-w-0 flex-col gap-3" data-entry-news={was ? 'changed' : 'refused'}>
      <Problem error={refused} />
      {was && (
        <div className="flex min-w-0 flex-col gap-2 rounded-md border border-accent p-3">
          <p className="font-medium">{t(entry.state === was.state ? 'studio.map.changed.title' : 'studio.map.changed.decided', { state: t(`studio.map.state.${entry.state}`) })}</p>
          {sinceSeen && sinceSeen.length > 0 && <Changes lines={sinceSeen} />}
        </div>
      )}
      <SecondaryButton onClick={onSeen} className="self-start" data-entry-seen="">{t('studio.map.changed.seen')}</SecondaryButton>
    </div>
  )
}

/** Why this person cannot approve it as it is. Nothing, when they can. */
export function WhyNot({ entry, mayDecide, children }: { entry: MapEntry; mayDecide: boolean; /** More about it, in the same box. */ children?: ReactNode }) {
  const t = useMapText()
  const id = useId()
  // Who may not decide needs one sentence, and not all that would be in the way of somebody else
  const userId = useKnownSession().session?.user.id
  // to whoever answers for a variant, the page says that the table comes first: with it they may decide
  const isMine = entry.kind === 'variant' && entry.ownerPerson !== null && entry.ownerPerson.id === userId
  const blocks = !mayDecide ? (isMine ? entry.blocks.filter((block) => block === 'rule_first') : []) : entry.blocks.filter((block) => block !== 'nothing_to_approve' && block !== 'no_right' && !(block === 'you_wrote' && entry.may?.approve === false))
  if (blocks.length === 1 && blocks[0] === 'you_did') return <div tabIndex={-1} data-entry-blocks="you_did"><Notice tone="info">{t('studio.map.refused.you_did')}</Notice></div>
  if (blocks.length === 0) return null
  return (
    <div role="group" tabIndex={-1} aria-labelledby={`${id}-says`} aria-describedby={`${id}-why`} className="rounded-md border border-[color:var(--border-control)] p-3" data-entry-blocks={blocks.join(' ')}>
      <p id={`${id}-says`} className="font-medium">{t('studio.map.blocked')}</p>
      <ul id={`${id}-why`} className="list-disc ps-5">
        {blocks.map((block) => <li key={block} className="wrap-anywhere">{t(`studio.map.refused.${block}`, { name: entry.ownerPerson?.name ?? ownerWords(t, entry.owner) })}</li>)}
      </ul>
      {children}
    </div>
  )
}

/** The variants of a table, each of which is an entry of its own. */
const variantsNamedIn = ({ kind, content }: Pick<MapEntry, 'kind' | 'content'>): { id: string; title: string | null }[] =>
  (kind !== 'rule' ? [] : headsOf(content)).map(({ id, title }) => ({ id: String(id), title: typeof title === 'string' ? title : null }))

type CheckResults = NonNullable<MapEntry['checks']>['results']
export const failedChecks = ({ checks }: Pick<MapEntry, 'checks'>): CheckResults => (checks?.results ?? []).filter(({ outcome }) => outcome === 'failed')

export function CheckLines({ results }: { results: CheckResults }) {
  const t = useMapText()
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-1.5">
      {results.map(({ name, outcome, note }) => (
        <li key={name} className="min-w-0 wrap-anywhere" data-check={outcome} data-check-name={name}>
          <span className={`font-medium ${outcome === 'failed' ? 'text-destructive' : ''}`}>{t(`studio.map.check.${outcome}`)}</span> {checkWords(t, name)}
          {note && <span dir="auto" className="block text-secondary">{written(note)}</span>}
        </li>
      ))}
    </ul>
  )
}

export interface EntryViewProps extends Pick<EntryHistoryProps, 'calls'> {
  entry: MapEntry
  /** The entry as the person saw it a moment ago, when somebody else changed it since. */
  was: MapEntry | null
  /** Why the last decision did not go through. */
  refused: unknown
  busy: boolean
  mayDecide: boolean
  /** Who uses it. */
  uses: ReactNode
  /** What stands at the head of the entry and says it all in short, where a map has a page of its own for that. The name in it gets the reference. */
  card?(heading: Ref<HTMLHeadingElement>): ReactNode
  /** Where it comes from, when the map has more to say about that than its sources. */
  from?: ReactNode
  /** From where somebody gave a proposal that no program found. */
  givenFrom?(from: NonNullable<MapEntry['from']>): ReactNode
  /** At the end, where the entry is kept, such as its file. */
  keptIn?: ReactNode
  hrefOf(key: MapKey): string
  /** Where the table of a rule can be tried and changed. */
  tableHref?: string
  /** Better texts for this call of a service (TOL-3). */
  textsHref?: string
  /** The tables and numbers beside it. Missing while that part of Studio is off: then an entry looks as any other. */
  asked?: StudioAsked | null
  /** What people said about answers with it that were not right. */
  notRight?: ReactNode
  /** Beside the results of the checks of a table or a number: the way to compare it with its database now. */
  checkNow?: ReactNode
  onDecide(body: MapDecide): void
  onSeen(): void
  /** Opens the form to change the entry, at this field. */
  onAnswer?(field: string | null): void
  /** Somebody writes in the form below: only the card stays above it, because what they change has to stand beside what they write. */
  isWriting?: boolean
  /** Another sentence for what is not right in it than that of the format. */
  sayProblem?(problem: MapEntry['problems'][number]): ReactNode
  children?: ReactNode
}

/** The reference is its heading, which gets the focus when the entry opens. */
export const EntryView = forwardRef<HTMLHeadingElement, EntryViewProps>(function EntryView({ calls, entry, was, refused, busy, mayDecide, uses, card, from, givenFrom, keptIn, hrefOf, tableHref, textsHref, asked, notRight, checkNow, onDecide, onSeen, onAnswer, isWriting = false, sayProblem, children }, heading) {
  const t = useMapText()
  const inWords = usePointWords()
  const id = useId()
  const words = useLate(changeWords, hasChanges(entry))
  const variant = useLate(variantCode, entry.kind === 'variant')
  const sinceApproval = useMemo(() => (words && entry.approved && entry.approved.changes.length > 0 ? words.changeLines(t, entry.kind, words.withSide(entry.content, entry.approved.changes, 'before'), entry.content, entry.rule) : null), [t, entry, words])
  const proposals = useMemo(() => entry.proposals.map((one) => ({ ...one, lines: words?.changeLines(t, entry.kind, entry.content, words.withSide(entry.content, one.changes, 'after'), entry.rule) ?? [] })), [t, entry, words])
  const isOnlyUnsaid = (entry.state === 'draft' || entry.state === 'tested') && entry.approved?.changes.length === 0
  const name = entryName(entry)
  const checks = (
    <Section title={t('studio.map.part.checks')} name="checks">
      {entry.checks ? (
        <>
          <p className="text-secondary" data-checked-at={entry.checks.at}>{t('studio.map.checkedAt', { time: formatDateTime(entry.checks.at) })}</p>
          <CheckLines results={entry.checks.results} />
        </>
      ) : <p className="text-secondary">{t('studio.map.check.none')}</p>}
    </Section>
  )
  // What speaks against the entry stands before what it says, and what speaks for it behind that
  const hasFailed = failedChecks(entry).length > 0
  const isAskedHere = asked !== undefined && isAsked(entry)
  /** It has a card for what it says, and not the two columns of the others. */
  const isDrawn = isAskedHere || card !== undefined
  const variants = useMemo(() => variantsNamedIn(entry), [entry])
  // what is open about one column stands at that column, and how a number was guessed stands in its card
  const open = !isAskedHere ? entry.open : entry.open.filter(({ field }) => !field?.startsWith('fields.')).map((point) => (entry.kind === 'number' && point.field === 'formula' ? { ...point, value: undefined } : point))
  const cards = isAskedHere && {
    entry, asked, heading, hrefOf, onAnswer,
    beside: (
      <>
        <span className={`rounded-full px-2.5 py-0.5 text-label-sm font-medium ${entry.state === 'approved' ? 'bg-success-tint text-success' : 'bg-info-tint text-info'}`} data-map-state={entry.state}>{t(waits(entry) && entry.state !== 'outdated' ? 'studio.map.questions.waits' : `studio.map.state.${entry.state}`)}</span>
        {mayDecide && canApprove(entry) && <PrimaryButton disabled={busy} onClick={() => onDecide({ decision: 'approve', seen: entry.digest!, revision: entry.revision, note: '' })} data-decide="approve">{approveWords(t, entry)}</PrimaryButton>}
      </>
    ),
  }
  const details = (
    <>
      {isDrawn && (
        <>
          {open.length > 0 && <div data-entry-part="open"><Points points={open} entry={entry} {...(onAnswer && { onAnswer })} /></div>}
          {cards && (entry.kind === 'number' ? <NumberCard {...cards} /> : <TableCards {...cards} />)}
          <details className="min-w-0" data-entry-says="">
            <summary className={SUMMARY}>{t('studio.map.questions.everything')}</summary>
            <div className="mt-3 rounded-xl border border-border bg-raised p-4"><Says entry={entry} /></div>
          </details>
          {from ?? <Section title={t('studio.map.part.source')} name="source">
            {entry.origins.length > 0 ? <ul role="list" className="flex min-w-0 flex-col gap-4">{entry.origins.map((source, index) => <Origin key={index} source={source} />)}</ul> : <p>{t('studio.map.refused.no_source')}</p>}
          </Section>}
        </>
      )}
      {!isDrawn && <div className="rule-pair">
        <section aria-labelledby={`${id}-source`} data-entry-part="source">
          <h3 id={`${id}-source`}>{t(entry.origins.some(({ kind }) => kind === 'document') ? 'studio.map.part.procedure' : 'studio.map.part.source')}</h3>
          {entry.origins.length > 0 ? <ul role="list" className="flex min-w-0 flex-col gap-4">{entry.origins.map((source, index) => <Origin key={index} source={source} />)}</ul> : <p>{t('studio.map.refused.no_source')}</p>}
        </section>
        <section aria-labelledby={`${id}-says`} className="rule-card" data-entry-part="says">
          <h3 id={`${id}-says`}><Bot aria-hidden="true" className="size-4.5 shrink-0" strokeWidth={1.75} />{t(`studio.map.does.${entry.kind}`)}</h3>
          <div>
            {entry.open.length > 0 && <div data-entry-part="open"><Points points={entry.open} entry={entry} {...(onAnswer && { onAnswer })} /></div>}
            <Says entry={entry} />
            {entry.kind === 'variant' && variant && <variant.VariantTable entry={entry} />}
            {tableHref && <p><ShellLink href={tableHref} className={LINK} data-entry-table="">{t('studio.map.openTable')}</ShellLink></p>}
          </div>
        </section>
      </div>}
      {variants.length > 0 && (
        <Section title={t('studio.map.part.variants')} name="variants">
          <p className="text-secondary">{t('studio.map.variantsAbout')}</p>
          <ul role="list" className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
            {variants.map((one) => <li key={one.id} className="min-w-0 wrap-anywhere"><ShellLink href={hrefOf({ kind: 'variant', id: partId(entry.id, one.id) })} dir="auto" className={LINK} data-entry-variant={one.id}>{entryName(one)}</ShellLink></li>)}
          </ul>
        </Section>
      )}
      {entry.names.length > 0 && (
        <Section title={t('studio.map.part.names')} name="names">
          <ul role="list" className="flex min-w-0 flex-col gap-1.5">
            {entry.names.map((other) => (
              <li key={`${other.kind}/${other.id}`} className="min-w-0 wrap-anywhere">
                {other.state === null ? t('studio.map.names.missing', { name: other.id }) : <><ShellLink href={hrefOf(other)} dir="auto" className={LINK}>{entryName(other)}</ShellLink> <span className="text-secondary">{t(`studio.map.state.${other.state}`)}</span></>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {entry.approved && (
        <Section title={t('studio.map.part.approved')} name="approved">
          <p className="wrap-anywhere">{t('studio.map.approvedBy', { name: entry.approved.by?.name ?? t('studio.map.somebody'), time: formatDateTime(entry.approved.at) })} {entry.approved.others.length > 0 && t('studio.map.approvedToo', { names: entry.approved.others.map((one) => one?.name ?? t('studio.map.somebody')).join(', ') })} {entry.approved.note && <span dir="auto">“{written(entry.approved.note)}”</span>}</p>
          {sinceApproval && <><p className="font-medium">{t('studio.map.sinceApproval')}</p><Changes lines={sinceApproval} /></>}
        </Section>
      )}
      {proposals.length > 0 && (
        <Section title={t('studio.map.part.proposals')} name="proposals">
          <p className="text-secondary">{t(proposals.some(({ from: given }) => given) ? 'studio.map.proposalsGiven' : 'studio.map.proposalsAbout')}</p>
          {proposals.map(({ digest, at, lines, open, from: given }, nth) => (
            <div key={digest} className="flex min-w-0 flex-col gap-2 rounded-md border border-[color:var(--border-control)] p-3" data-entry-proposal={digest}>
              <p id={`${id}-proposal-${nth}`} className={LABEL}>{formatDateTime(at)}</p>
              {given && givenFrom?.(given)}
              <Changes lines={lines} />
              {open.length > 0 && <Points points={open} entry={entry} />}
              {mayDecide && (
                <div role="group" aria-labelledby={`${id}-proposal-${nth}`} className="flex flex-wrap gap-2">
                  <SecondaryButton disabled={busy} onClick={() => onDecide({ decision: 'take', revision: entry.revision, proposal: digest })} data-decide="take">{t('studio.map.decide.take')}</SecondaryButton>
                  <SecondaryButton disabled={busy} onClick={() => onDecide({ decision: 'turn_down', revision: entry.revision, proposal: digest })} data-decide="turn_down">{t('studio.map.decide.turnDown')}</SecondaryButton>
                </div>
              )}
            </div>
          ))}
        </Section>
      )}
      {!hasFailed && checks}
      {isDrawn && checkNow}
      <Section title={t('studio.map.part.uses')} name="uses">{uses}</Section>
      {textsHref && <p><ShellLink href={textsHref} className={LINK} data-entry-texts="">{t('studio.map.texts.openOne')}</ShellLink></p>}
      <EntryHistory key={keyText(entry)} calls={calls} entry={entry} />
      {keptIn}
      {!mayDecide && <p className="text-secondary" data-entry-read-only="">{t('studio.map.refused.no_right')}</p>}
    </>
  )
  return (
    <article aria-label={name} className="flex min-w-0 flex-col" data-map-entry={`${entry.kind}/${entry.id}`} data-entry-revision={entry.revision}>
      <div className="@container flex min-w-0 flex-col gap-4 p-3 text-label sm:p-5">
        {card?.(heading)}
        {!isDrawn && <header className="flex min-w-0 flex-col gap-1.5">
          <Marks item={entry} />
          <h2 ref={heading} tabIndex={-1} dir="auto" className="text-title font-semibold outline-none wrap-anywhere">{name}</h2>
          <p className="text-label-sm text-secondary">{t(`studio.map.about.${entry.kind}`)}</p>
        </header>}

        <News entry={entry} was={was} refused={refused} onSeen={onSeen} />

        {entry.outdated && <Notice tone="info">{entry.outdated.reason === '' ? t('studio.map.outdatedSince', { time: formatDate(entry.outdated.at) }) : t('studio.map.outdated', { time: formatDate(entry.outdated.at), reason: inWords(entry.outdated.reason) })}</Notice>}
        {entry.approvalNotKnown && <Notice tone="info">{t('studio.map.approvalNotKnown')}</Notice>}
        {isOnlyUnsaid && <Notice tone="info">{t('studio.map.approvalNotInFile')}</Notice>}
        {entry.approvals.needed > 1 && entry.approvals.given.length > 0 && entry.state !== 'approved' && (
          <Notice tone="info">{t('studio.map.approvedSoFar', { at: entry.approvals.given.length, of: entry.approvals.needed, names: entry.approvals.given.map(({ person }) => person?.name ?? t('studio.map.somebody')).join(', ') })}</Notice>
        )}
        <WhyNot entry={entry} mayDecide={mayDecide} />
        {entry.problems.length > 0 && (
          <Section title={t('studio.map.part.problems')} name="problems">
            <ul className="flex min-w-0 list-disc flex-col gap-1 ps-5">
              {entry.problems.map(({ path, message, at }, index) => <li key={index} className="wrap-anywhere">{sayProblem ? sayProblem({ path, message, at }) : <>{path.length > 0 && <span className="font-medium">{[fieldLabel(t, entry.kind, path[0]!), ...path.slice(1)].join(', ')}: </span>}{written(message)}{placeInText(t, at)}</>}</li>)}
            </ul>
          </Section>
        )}
        {hasFailed && checks}
        {isDrawn && notRight}

        {card ? <div className={isWriting ? 'hidden' : 'contents'} data-entry-details="">{details}</div> : details}
      </div>
      {children}
    </article>
  )
})
