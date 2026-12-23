/** RPL-9: the pieces of the page for closing an old system: how far it is, the points with their proofs, the agent's proposal, the later dates. */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Archive, Bot, CalendarClock, Check, CircleDashed, FileWarning, Pencil, Plus, Trash2, UserRoundCheck } from 'lucide-react'
import { closingDetailsOf, type ClosingDate, type ClosingDetails, type ClosingList, type ClosingPerson, type ClosingPoint, type ClosingSource } from '@nexgile/platform-client'
import { formatAttachmentBytes } from '@nexgile/shared/protocol'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../components/parts'
import { SPECS_PANEL } from '../../components/SpecsScreen'
import { designDocPath, featurePath, isDocumentKind, projectDocPath, specPath, workItemPath } from '../../paths'
import { useVersionTimes } from '../../versions/parts'
import { byKind, DATE_KIND_KEYS, DATE_STATE_KEYS, dateStateOf, DETAIL_KEYS, inOrder, KIND_KEYS, mayConfirm, mayConfirmDate, POINT_STATE_KEYS, ROLE_KEYS, stateOf, type DateState, type PointState } from './model'

const SMALL = 'h-8 gap-1.5 px-2'
const BADGE = 'inline-flex w-fit shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-label-sm'
const NOTE = 'border border-info/50 bg-info-tint'
const LINK = 'text-accent underline underline-offset-2'
const LIST = 'flex min-w-0 flex-col divide-y divide-border rounded-md border border-border'

const POINT_LOOK = {
  open: { icon: CircleDashed, look: 'border border-border text-foreground/80' },
  file: { icon: FileWarning, look: NOTE },
  second: { icon: UserRoundCheck, look: NOTE },
  done: { icon: Check, look: 'bg-accent-tint text-accent' },
} as const satisfies Record<PointState, unknown>
const DATE_LOOK = { due: { icon: CalendarClock, look: NOTE }, second: POINT_LOOK.second, later: { icon: CalendarClock, look: 'border border-border text-foreground/80' }, done: POINT_LOOK.done } as const satisfies Record<DateState, unknown>

/** By its word and its sign, never by colour alone. */
function Badge({ of: { icon: Icon, look }, children }: { of: { icon: typeof Check; look: string }; children: ReactNode }) {
  return (
    <span className={`${BADGE} ${look}`}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {children}
    </span>
  )
}

/** "7 of 12 points are done", as a sentence and as a bar. */
export function Progress({ points }: { points: readonly Pick<ClosingPoint, 'done'>[] }) {
  const { t } = useTranslation()
  const done = points.filter((p) => p.done).length
  return (
    <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1.5" data-closing-done={done} data-closing-of={points.length}>
      <p className="text-label font-semibold">{t('specs.closing.progress', { count: points.length, formatted: formatNumber(points.length), done: formatNumber(done) })}</p>
      <div aria-hidden="true" className="h-1.5 w-full max-w-md overflow-hidden rounded-full bg-foreground/10">
        <div className="h-full rounded-full bg-accent" style={{ width: `${points.length === 0 ? 0 : (done / points.length) * 100}%` }} />
      </div>
    </div>
  )
}

/** What is said when the system is closed: since when, by whom, and why although something was open. */
export function ClosedNote({ closed, name, open, readOnly }: { closed: NonNullable<ClosingList['closed']>; name: string; open: number; readOnly: boolean }) {
  const { t } = useTranslation()
  const { day, dateTime } = useVersionTimes()
  return (
    <div className="flex min-w-0 flex-1 basis-64 items-start gap-2 text-label-sm" data-closing-closed={closed.on}>
      <Archive aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 wrap-anywhere">
        <p className="text-label font-semibold">{t('specs.closing.closed.title', { name, day: day(closed.on) })}</p>
        <p className="text-foreground/80">{closed.by.name ? t('specs.closing.closed.by', { name: closed.by.name, time: dateTime(closed.at) }) : t('specs.closing.closed.at', { time: dateTime(closed.at) })}</p>
        {readOnly && <p>{t('specs.closing.closed.readOnly', { name })}</p>}
        {closed.reason && <p className="whitespace-pre-wrap" data-closing-reason="">{t('specs.closing.closed.reason', { reason: closed.reason })}</p>}
        {open > 0 && <p data-closing-left={open}>{t('specs.closing.closed.left', { count: open, formatted: formatNumber(open) })}</p>}
      </div>
    </div>
  )
}

/** Where the document of a passage opens. */
function sourceHref(orgSlug: string, { projectKey, kind, specSlug, name }: ClosingSource): string | null {
  if (specSlug) return specPath(orgSlug, projectKey, specSlug, isDocumentKind(kind) ? kind : null)
  if (!name) return null
  return kind === 'feature' ? featurePath(orgSlug, projectKey, name) : kind === 'system_design' ? designDocPath(orgSlug, projectKey, name) : projectDocPath(orgSlug, projectKey, name)
}

export function Sources({ sources, orgSlug }: { sources: readonly ClosingSource[]; orgSlug: string }) {
  const { t } = useTranslation()
  if (sources.length === 0) return null
  return (
    <ul className="flex min-w-0 flex-col gap-0.5 text-foreground/80" aria-label={t('specs.closing.point.sources')}>
      {sources.map((s, n) => {
        const href = sourceHref(orgSlug, s)
        return (
          <li key={n} className="wrap-anywhere" data-closing-source={s.documentId}>
            {href ? <ShellLink href={href} className={LINK}>{s.title}</ShellLink> : <span className="font-medium">{s.title}</span>} ({s.projectKey}){s.quote && <>: <q>{s.quote}</q></>}
          </li>
        )
      })}
    </ul>
  )
}

/** The note, the details and what nobody knows, as label and words. */
export function PointWords({ point }: { point: { kind: ClosingPoint['kind']; note: string | null; unknown: string | null; details: ClosingDetails } }) {
  const { t } = useTranslation()
  const details = closingDetailsOf(point.kind).flatMap((key) => {
    const value = point.details[key]
    if (value === null) return []
    return [[t(DETAIL_KEYS[key]), typeof value === 'number' ? t('specs.closing.years', { count: value, formatted: formatNumber(value) }) : value] as const]
  })
  return (
    <>
      {point.note && <p className="whitespace-pre-wrap wrap-anywhere">{point.note}</p>}
      {details.length > 0 && (
        <dl className="grid min-w-0 gap-x-3 sm:grid-cols-[auto_minmax(0,1fr)]">
          {details.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-foreground/70">{label}</dt>
              <dd className="whitespace-pre-wrap wrap-anywhere max-sm:pb-1">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {point.unknown && <p className={`w-fit max-w-full rounded px-1.5 py-0.5 wrap-anywhere ${NOTE}`} data-closing-unknown="">{t('specs.closing.point.unknownIs', { what: point.unknown })}</p>}
    </>
  )
}

function useWho() {
  const { t } = useTranslation()
  return (p: ClosingPerson) => p.name ?? t('specs.closing.someone')
}

function Proof({ point }: { point: ClosingPoint }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const who = useWho()
  const { proof, second } = point
  if (!proof) return null
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-md border border-border bg-sunken px-2 py-1.5" data-closing-proof={proof.kind}>
      <p className="whitespace-pre-wrap wrap-anywhere">
        <span className="font-medium">{t('specs.closing.proof.title')}</span>{' '}
        {proof.kind === 'link' ? <a href={proof.text} target="_blank" rel="noopener noreferrer nofollow" className={LINK}>{proof.text}</a> : proof.text}
      </p>
      {proof.file && (
        <p className="wrap-anywhere">
          <a href={proof.file.url} className={LINK} data-closing-file={proof.file.id}>{proof.file.name}</a> ({formatAttachmentBytes(proof.file.sizeBytes)})
        </p>
      )}
      <p className="text-foreground/70">{t('specs.closing.proof.by', { name: who(proof.by), time: dateTime(proof.at) })}</p>
      {second && <p className="text-foreground/70" data-closing-second="">{t('specs.closing.proof.second', { name: who(second.by), time: dateTime(second.at) })}</p>}
    </div>
  )
}

export interface PointListProps {
  points: readonly ClosingPoint[]
  mayEdit: boolean
  /** The system is closed: its points stay as they are, and only a proof that is missing can still come. */
  closed: boolean
  busy: boolean
  /** The person who looks at the page. */
  me: string
  orgSlug: string
  projectKey: string
  onEdit(point: ClosingPoint): void
  onProve(point: ClosingPoint): void
  onConfirm(point: ClosingPoint): void
  onDelete(point: ClosingPoint): void
}

/** The points by their kind: what is to be done, who looks after it, and its proof. */
export function PointList({ points, mayEdit, closed, busy, me, orgSlug, projectKey, onEdit, onProve, onConfirm, onDelete }: PointListProps) {
  const { t } = useTranslation()
  const who = useWho()
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {byKind(points).map(([kind, list]) => (
        <section key={kind} aria-labelledby={`closing-${kind}`} className="flex min-w-0 flex-col gap-1.5" data-closing-kind={kind}>
          <h4 id={`closing-${kind}`} className="text-label-sm font-medium text-foreground/80">{t(KIND_KEYS[kind])}</h4>
          <ul className={LIST}>
            {list.map((p) => {
              const state = stateOf(p)
              const { name } = p
              return (
                <li key={p.id} className="flex min-w-0 flex-col gap-1.5 px-3 py-3 text-label-sm" data-closing-point={p.id} data-state={state}>
                  <p className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="min-w-0 font-medium wrap-anywhere">{name}</span>
                    <Badge of={POINT_LOOK[state]}>{t(POINT_STATE_KEYS[state])}</Badge>
                  </p>
                  <PointWords point={p} />
                  <Sources sources={p.sources} orgSlug={orgSlug} />
                  {(p.owner || p.item) && (
                    <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
                      {p.owner && <span className="wrap-anywhere" data-closing-owner={p.owner.userId ?? ''}>{t('specs.closing.point.ownerIs', { name: who(p.owner) })}</span>}
                      {p.item && (
                        <span className="min-w-0 wrap-anywhere">
                          <ShellLink href={workItemPath(orgSlug, projectKey, p.item.key)} className={LINK} data-closing-item={p.item.key}>{p.item.key}</ShellLink> {p.item.title}
                        </span>
                      )}
                    </p>
                  )}
                  <Proof point={p} />
                  {mayEdit && !(closed && p.done) && (
                    <div className="flex min-w-0 flex-wrap gap-2 pt-0.5">
                      {mayConfirm(p, me) && <PrimaryButton className={SMALL} disabled={busy} aria-label={t('specs.closing.proof.confirmOf', { name })} onClick={() => onConfirm(p)} data-closing-confirm="">{t('specs.closing.proof.confirm')}</PrimaryButton>}
                      <SecondaryButton className={SMALL} disabled={busy} aria-label={t(p.proof ? 'specs.closing.proof.changeOf' : 'specs.closing.proof.giveOf', { name })} onClick={() => onProve(p)} data-closing-prove="">{t(p.proof ? 'specs.closing.proof.change' : 'specs.closing.proof.give')}</SecondaryButton>
                      {!closed && (
                        <>
                          <SecondaryButton className={SMALL} disabled={busy} aria-label={t('specs.closing.point.editOf', { name })} onClick={() => onEdit(p)} data-closing-edit=""><Pencil aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.closing.edit')}</SecondaryButton>
                          <SecondaryButton className={SMALL} disabled={busy} aria-label={t('specs.closing.point.deleteOf', { name })} onClick={() => onDelete(p)} data-closing-delete=""><Trash2 aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.closing.delete')}</SecondaryButton>
                        </>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}

/** What the agent proposes, with the passages it found: a person takes all or some of it, or refuses it. */
export function Proposal({ proposal, points, mayEdit, busy, orgSlug, onAccept, onRefuse }: { proposal: NonNullable<ClosingList['proposal']>; points: readonly ClosingPoint[]; mayEdit: boolean; busy: boolean; orgSlug: string; onAccept(points: number[] | null): void; onRefuse(): void }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const [left, setLeft] = useState<ReadonlySet<number>>(() => new Set())
  const chosen = proposal.points.map((_, n) => n + 1).filter((n) => !left.has(n))
  return (
    <section aria-labelledby="closing-proposal" className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} data-closing-proposal={proposal.points.length}>
      <div>
        <h3 id="closing-proposal" className="flex items-center gap-2 text-label-sm font-semibold"><Bot aria-hidden="true" className="size-4 shrink-0" />{t('specs.closing.proposal.title', { count: proposal.points.length, formatted: formatNumber(proposal.points.length) })}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.closing.proposal.text', { time: dateTime(proposal.at) })}</p>
      </div>
      <ul className={LIST}>
        {proposal.points.map((p, i) => {
          const n = i + 1
          const filled = p.fills ? points.find((x) => x.id === p.fills) : undefined
          return (
            <li key={n} className="flex min-w-0 items-start gap-3 px-3 py-2 text-label-sm" data-closing-proposed={n}>
              {mayEdit && (
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0"
                  checked={!left.has(n)}
                  disabled={busy}
                  aria-label={t('specs.closing.proposal.choose', { name: p.name })}
                  onChange={(event) => {
                    const next = new Set(left)
                    if (event.target.checked) next.delete(n)
                    else next.add(n)
                    setLeft(next)
                  }}
                />
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="wrap-anywhere"><span className="font-medium">{p.name}</span> <span className="text-foreground/70">({t(KIND_KEYS[p.kind])})</span></p>
                {filled && filled.name !== p.name && <p className="text-foreground/70 wrap-anywhere">{t('specs.closing.proposal.fills', { name: filled.name })}</p>}
                <PointWords point={{ kind: p.kind, note: p.note ?? null, unknown: p.unknown ?? null, details: { keepYears: p.keepYears ?? null, why: p.why ?? null, where: p.where ?? null, readers: p.readers ?? null, otherSide: p.otherSide ?? null } }} />
                <Sources sources={p.sources} orgSlug={orgSlug} />
              </div>
            </li>
          )
        })}
      </ul>
      {mayEdit && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <PrimaryButton disabled={busy || chosen.length === 0} aria-disabled={busy || chosen.length === 0} onClick={() => onAccept(left.size > 0 ? chosen : null)} data-closing-accept={chosen.length}>
            {left.size === 0 ? t('specs.closing.proposal.acceptAll') : t('specs.closing.proposal.accept', { count: chosen.length, formatted: formatNumber(chosen.length) })}
          </PrimaryButton>
          <SecondaryButton disabled={busy} onClick={onRefuse} data-closing-refuse="">{t('specs.closing.proposal.refuse')}</SecondaryButton>
        </div>
      )}
    </section>
  )
}

export interface DateListProps {
  dates: readonly ClosingDate[]
  points: readonly Pick<ClosingPoint, 'id' | 'name'>[]
  mayKeep: boolean
  mayAdd: boolean
  /** A personal space: every role is the same person. */
  alone: boolean
  busy: boolean
  me: string
  onAdd(): void
  onDone(date: ClosingDate): void
  onEdit(date: ClosingDate): void
  onDelete(date: ClosingDate): void
  onConfirm(date: ClosingDate): void
}

/** What comes later: reading a sample from the archive, deleting it at its end, with everything that was written about it. */
export function DateList({ dates, points, mayKeep, mayAdd, alone, busy, me, onAdd, onDone, onEdit, onDelete, onConfirm }: DateListProps) {
  const { t } = useTranslation()
  const { day, dateTime } = useVersionTimes()
  const who = useWho()
  return (
    <section aria-labelledby="closing-dates" className="flex min-w-0 flex-col gap-2" data-closing-dates={dates.length}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 id="closing-dates" className="text-label-sm font-semibold">{t('specs.closing.date.title')}</h3>
        {mayAdd && <SecondaryButton className="gap-2" onClick={onAdd} disabled={busy} data-closing-add-date=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.closing.date.add')}</SecondaryButton>}
      </div>
      <p className="max-w-3xl text-label-sm text-muted-foreground">{t('specs.closing.date.intro')}</p>
      {dates.length === 0 ? (
        <p className="text-label-sm text-foreground/70">{t('specs.closing.date.none')}</p>
      ) : (
        <ul className={LIST}>
          {inOrder(dates).map((d) => {
            const state = dateStateOf(d)
            const { name } = d
            const point = points.find((p) => p.id === d.pointId)
            return (
              <li key={d.id} className="flex min-w-0 flex-col gap-1.5 px-3 py-3 text-label-sm" data-closing-date={d.id} data-state={state}>
                <p className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="min-w-0 font-medium wrap-anywhere">{name}</span>
                  <Badge of={DATE_LOOK[state]}>{t(DATE_STATE_KEYS[state])}</Badge>
                </p>
                <p className="text-foreground/80 wrap-anywhere">
                  {[
                    t(DATE_KIND_KEYS[d.kind]),
                    d.doneOn ? t('specs.closing.date.doneOn', { day: day(d.doneOn) }) : t('specs.closing.date.on', { day: day(d.dueOn) }),
                    ...(d.everyYears ? [t('specs.closing.date.every', { count: d.everyYears, formatted: formatNumber(d.everyYears) })] : []),
                    ...(alone ? [] : [t('specs.closing.date.asks', { role: t(ROLE_KEYS[d.role]) })]),
                    ...(point ? [t('specs.closing.date.of', { name: point.name })] : []),
                  ].join(' · ')}
                </p>
                {d.checks.length > 0 && (
                  <details data-closing-checks={d.checks.length}>
                    <summary className="cursor-pointer">{t('specs.closing.date.history', { count: d.checks.length, formatted: formatNumber(d.checks.length) })}</summary>
                    <ul className="flex min-w-0 flex-col gap-1.5 pt-1.5">
                      {d.checks.map((c) => (
                        <li key={c.id} className="min-w-0 rounded-md border border-border bg-sunken px-2 py-1.5" data-closing-check={c.worked ? 'yes' : 'no'}>
                          <p className="font-medium">{t(c.worked ? 'specs.closing.date.worked' : 'specs.closing.date.failed')}</p>
                          <p className="whitespace-pre-wrap wrap-anywhere">{c.note}</p>
                          <p className="text-foreground/70">{t('specs.closing.proof.by', { name: who(c.by), time: dateTime(c.at) })}</p>
                          {c.second && <p className="text-foreground/70">{t('specs.closing.proof.second', { name: who(c.second.by), time: dateTime(c.second.at) })}</p>}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {mayKeep && state !== 'done' && (
                  <div className="flex min-w-0 flex-wrap gap-2 pt-0.5">
                    {mayConfirmDate(d, me) && <PrimaryButton className={SMALL} disabled={busy} aria-label={t('specs.closing.proof.confirmOf', { name })} onClick={() => onConfirm(d)} data-closing-date-confirm="">{t('specs.closing.proof.confirm')}</PrimaryButton>}
                    {!d.doneOn && (
                      <>
                        <SecondaryButton className={SMALL} disabled={busy} aria-label={t('specs.closing.date.tickOf', { name })} onClick={() => onDone(d)} data-closing-date-done="">{t('specs.closing.date.tick')}</SecondaryButton>
                        <SecondaryButton className={SMALL} disabled={busy} aria-label={t('specs.closing.date.editOf', { name })} onClick={() => onEdit(d)} data-closing-date-edit=""><Pencil aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.closing.edit')}</SecondaryButton>
                        {d.checks.length === 0 && <SecondaryButton className={SMALL} disabled={busy} aria-label={t('specs.closing.date.deleteOf', { name })} onClick={() => onDelete(d)} data-closing-date-delete=""><Trash2 aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.closing.delete')}</SecondaryButton>}
                      </>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
