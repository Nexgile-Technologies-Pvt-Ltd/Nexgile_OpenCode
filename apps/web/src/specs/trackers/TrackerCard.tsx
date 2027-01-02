/**
 * One project of a tracker whose tickets are copied here (JSY-1.1), in words: what it is doing now with its progress, until when
 * and why it waits, why the last reading failed, how many tickets the copy has and how many the account sees, and on
 * request the types, statuses and last readings. Owners and Admins of the organisation get the buttons; everyone else
 * reads the same words. Names come from the tracker: they are shown as text, never as HTML.
 *
 * Presentation only: `TrackersSettings.tsx` reads and changes.
 */
import { SPECS_LIST } from '../components/specs-styles'
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import { TRACKER_COMMENT_LEFT_OUT, type Tracker, type TrackerDetail, type TrackerRun } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { RESTS, TONES } from '../knowledge/model'
import { whenWords } from '../knowledge/sources-model'
import type { SpecsProblem } from '../specs-errors'
import { CATEGORY_KEYS, COMMENT_OUT_KEYS, commentReadingKeys, didWords, failure, PHASE_HINTS, PHASE_WORDS, phaseOf, progressOf, projectHref, waitKey } from './model'
import { useTrackerWords } from './words'

export type TrackerAction = 'read' | 'fields' | 'comments' | 'pause' | 'resume' | 'remove'

export interface TrackerCardProps {
  tracker: Tracker
  locale: string
  now: number
  canManage: boolean
  /** The project can only be read: it can be removed there, and nothing else. */
  isOnlyRead?: boolean
  /** The action that runs now; the card's others wait. */
  running: TrackerAction | null
  problem: SpecsProblem | null
  /** What is under **Details**: null while it is closed, `loading` until it was read. */
  detail: TrackerDetail | 'loading' | SpecsProblem | null
  /** JSY-1.2: the page **What the tickets become**. */
  mappingHref: string
  /** JSY-2: the page **Work items and tickets in step**. */
  syncHref: string
  /** JSY-1.2: **Import with the agent**, for whom it is. */
  importButton?: ReactNode
  /** `specs.tracker_comments` (JSY-3). */
  commentsOn?: boolean
  onAction(action: TrackerAction): void
  onToggleDetail(): void
}

export function TrackerCard(p: TrackerCardProps) {
  const { t } = useTrackerWords(p.tracker.kind)
  const id = useId()
  const { tracker, locale, now } = p
  const { run } = tracker
  const phase = phaseOf(tracker)
  // nothing is read there, whatever the last reading did
  const rests = p.isOnlyRead === true && tracker.state !== 'disconnected'
  const status = rests ? RESTS : PHASE_WORDS[phase]
  const hint = rests ? null : PHASE_HINTS[phase]
  const href = projectHref(tracker)
  const count = (n: number) => ({ count: n, number: formatNumber(n, { locale }) })
  const when = (iso: string) => whenWords(iso, now, locale)
  const open = !rests && run !== null && run.finishedAt === null && tracker.state === 'active'
  // What the account saw at the last reading. A ticket that Nexgile made since then is seen by it too, and an account whose project was removed sees nothing here.
  const seen = tracker.seen === null || tracker.state === 'disconnected' ? null : Math.max(tracker.seen, tracker.tickets)
  const button = (action: TrackerAction, label: string, off = false, danger = false) => (
    // not `disabled`: the button would lose the focus of the person who just pressed it
    <SecondaryButton
      className={`min-h-9 !px-3 !text-label-sm aria-disabled:cursor-not-allowed aria-disabled:opacity-50 ${danger ? '!text-destructive hover:!bg-destructive-tint' : ''}`}
      aria-disabled={p.running !== null || off || undefined}
      aria-label={t('specs.trackers.actionOf', { action: label, project: tracker.name })}
      onClick={() => {
        if (p.running === null && !off) p.onAction(action)
      }}
      data-tracker-action={action}
    >
      {label}
    </SecondaryButton>
  )

  return (
    <li className="flex min-w-0 flex-col gap-3 p-3 sm:p-4" data-tracker={tracker.id} data-tracker-key={tracker.key} data-tracker-phase={phase}>
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 id={`${id}-name`} tabIndex={-1} className="min-w-0 rounded text-label font-medium outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent" data-tracker-name="">{tracker.name}</h3>
          {tracker.key !== tracker.name && <span className="font-mono text-caption text-foreground/70 wrap-anywhere">{tracker.key}</span>}
          <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-caption ${TONES[status.tone]}`} data-tracker-status="">{t(status.key)}</span>
        </div>
        <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm text-foreground/70">
          <span className="wrap-anywhere">{tracker.address}</span>
          {href && (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" aria-label={t('specs.trackers.openOf', { project: tracker.name })} className="inline-flex min-h-6 items-center gap-1 rounded text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
              {t('specs.trackers.open')}
              <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
            </a>
          )}
        </p>
      </div>

      {open && run.state === 'running' && <Progress run={run} locale={locale} name={tracker.name} />}
      {open && run.waiting && (
        <p className="text-label-sm wrap-anywhere" data-tracker-wait={run.waiting.reason}>
          {t(waitKey(run.waiting.reason), { when: when(run.waiting.until) })} {run.read > 0 && t('specs.trackers.wait.soFar', count(run.read))}
        </p>
      )}
      {phase === 'failed' && !rests && run && (
        <p className="text-label-sm text-destructive wrap-anywhere" data-tracker-failed={run.errorCode ?? ''}>
          {t(failure(run.errorCode, tracker.kind).key, formatted(failure(run.errorCode, tracker.kind).values, locale))} {t(failure(run.errorCode, tracker.kind).connection ? 'specs.trackers.failed.connectionStays' : 'specs.trackers.failed.stays')}
        </p>
      )}
      {hint && <p className="text-label-sm wrap-anywhere" data-tracker-hint="">{t(hint)}</p>}

      <dl className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-3 text-label-sm @lg:grid-cols-3">
        <Fact label={t('specs.trackers.copied')}>
          <span data-tracker-tickets={tracker.tickets}>{t('specs.trackers.tickets', count(tracker.tickets))}</span>
          {tracker.gone > 0 && <span data-tracker-gone={tracker.gone}>{t('specs.trackers.gone', count(tracker.gone))}</span>}
        </Fact>
        <Fact label={t('specs.trackers.lastRead')}>
          {tracker.lastReadAt ? when(tracker.lastReadAt) : t('specs.trackers.never')}
          {phase === 'ready' && run && <span className="text-foreground/70" data-tracker-did="">{didOf(run)}</span>}
        </Fact>
        {tracker.state === 'active' && !open && !rests && tracker.nextReadAt && (
          <Fact label={t('specs.trackers.nextRead')}>{Date.parse(tracker.nextReadAt) > now ? when(tracker.nextReadAt) : t('specs.trackers.soon')}</Fact>
        )}
      </dl>
      {seen !== null && <p className="text-label-sm text-foreground/70" data-tracker-seen={seen}>{t('specs.trackers.seen', count(seen))}</p>}
      {run !== null && run.refused > 0 && <p className="text-label-sm text-foreground/70" data-tracker-refused={run.refused}>{t('specs.trackers.refused', count(run.refused))}</p>}

      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {p.canManage && !p.isOnlyRead && (
          <>
            {tracker.state === 'active' && button('read', t(p.running === 'read' ? 'specs.trackers.starting' : 'specs.trackers.readNow'), open)}
            {tracker.state !== 'disconnected' && button('fields', t('specs.trackers.fields.button'))}
            {tracker.state !== 'disconnected' && p.commentsOn && button('comments', t('specs.trackers.comments.button'))}
            {(tracker.state === 'active' || tracker.state === 'connection_paused') && button('pause', t('specs.trackers.pause'))}
            {tracker.state === 'paused' && button('resume', t('specs.trackers.resume'))}
          </>
        )}
        {p.canManage && button('remove', t(tracker.state === 'disconnected' ? 'specs.trackers.deleteCopy' : 'specs.trackers.remove'), false, true)}
        {p.importButton}
        <ShellLink href={p.mappingHref} className="inline-flex min-h-9 items-center text-label-sm font-medium underline underline-offset-2" aria-label={t('specs.trackers.mapping.linkOf', { project: tracker.name })} data-tracker-mapping-link="">
          {t('specs.trackers.mapping.link')}
        </ShellLink>
        <ShellLink href={p.syncHref} className="inline-flex min-h-9 items-center text-label-sm font-medium underline underline-offset-2" aria-label={t('specs.trackers.sync.linkOf', { project: tracker.name })} data-tracker-sync-link="">
          {t('specs.trackers.sync.link')}
        </ShellLink>
        <button
          type="button"
          className="inline-flex min-h-9 items-center rounded text-label-sm font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          aria-expanded={p.detail !== null}
          aria-controls={`${id}-detail`}
          aria-label={t(p.detail ? 'specs.trackers.detail.hideOf' : 'specs.trackers.detail.showOf', { project: tracker.name })}
          onClick={p.onToggleDetail}
          data-tracker-detail-toggle=""
        >
          {t(p.detail ? 'specs.trackers.detail.hide' : 'specs.trackers.detail.show')}
        </button>
      </div>
      <SpecsProblemNotice problem={p.problem} />
      <div id={`${id}-detail`} className={p.detail ? 'flex min-w-0 flex-col gap-4 border-t border-border pt-3' : 'hidden'}>
        {p.detail === 'loading' ? <SkeletonRows rows={2} label={t('specs.trackers.detail.loading')} /> : p.detail && 'types' in p.detail ? <Detail detail={p.detail} locale={locale} now={now} /> : p.detail && <SpecsProblemNotice problem={p.detail} />}
      </div>
    </li>
  )

  function didOf(run: TrackerRun): string {
    const did = didWords(run)
    return did.length === 0 ? t('specs.trackers.did.nothing') : formatList(did.map((part) => t(part.key, count(part.count))), { locale })
  }
}

const formatted = (values: Record<string, number> | undefined, locale: string): Record<string, string> => Object.fromEntries(Object.entries(values ?? {}).map(([name, value]) => [name, formatNumber(value, { locale })]))

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-caption text-foreground/70">{label}</dt>
      <dd className="flex min-w-0 flex-col wrap-anywhere">{children}</dd>
    </div>
  )
}

function Progress({ run, locale, name }: { run: TrackerRun; locale: string; name: string }) {
  const { t } = useTranslation()
  const { key, share } = progressOf(run)
  return (
    <div className="flex flex-col gap-1" data-tracker-progress={run.phase}>
      <span className="text-label-sm">{t(key, { count: run.read, number: formatNumber(run.read, { locale }), of: formatNumber(run.expected ?? 0, { locale }) })}</span>
      {share !== null && <progress className="h-2 w-full" max={1} value={share} aria-label={t('specs.trackers.progress.label', { project: name })} />}
    </div>
  )
}

const CELL = 'px-3 py-2 align-top'
const WORDS = `${CELL} text-start wrap-anywhere`

function Detail({ detail, locale, now }: { detail: TrackerDetail; locale: string; now: number }) {
  const { t } = useTranslation()
  const number = (n: number) => formatNumber(n, { locale })
  return (
    <>
      <CountTable name="types" caption={t('specs.trackers.detail.types')} empty={t('specs.trackers.detail.notYet')} rows={detail.types.map((type) => ({ id: type.id, name: type.name, number: number(type.tickets) }))} />
      <CountTable name="statuses" caption={t('specs.trackers.detail.statuses')} empty={t('specs.trackers.detail.notYet')} rows={detail.statuses.map((status) => ({ id: status.id, name: status.name, number: number(status.tickets), more: status.category ? t(CATEGORY_KEYS[status.category]) : '' }))} more={t('specs.trackers.detail.category')} />
      <div className="flex min-w-0 flex-col gap-1.5 text-label-sm">
        <h4 className="font-medium">{t('specs.trackers.detail.fields')}</h4>
        <p className="wrap-anywhere" data-tracker-fields={detail.fields.length}>{detail.fields.length > 0 ? formatList(detail.fields.map((field) => field.name), { locale }) : t('specs.trackers.detail.noFields')}</p>
      </div>
      <Comments kind={detail.kind} comments={detail.comments} locale={locale} />
      <div className="flex min-w-0 flex-col gap-1.5 text-label-sm">
        <h4 className="font-medium">{t('specs.trackers.detail.runs')}</h4>
        {detail.runs.length === 0 ? <p>{t('specs.trackers.detail.notYet')}</p> : (
          <ul className={SPECS_LIST} data-tracker-runs="">
            {detail.runs.map((run) => (
              <li key={run.id} className="flex min-w-0 flex-col gap-0.5 px-3 py-2 wrap-anywhere" data-tracker-run={run.state}>
                <span>{t(run.kind === 'full' ? 'specs.trackers.detail.runFull' : 'specs.trackers.detail.runChanges', { when: whenWords(run.startedAt, now, locale) })} {t(RUN_KEYS[run.state])}</span>
                <span className="text-foreground/70">{t('specs.trackers.detail.runCounts', { read: number(run.read), added: number(run.added), changed: number(run.changed), unchanged: number(run.unchanged), gone: number(run.gone) })}</span>
                {run.errorCode && run.state === 'failed' && <span className="text-destructive">{t(failure(run.errorCode, detail.kind).key, formatted(failure(run.errorCode, detail.kind).values, locale))}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}

/** JSY-3: how many comments and attached files the copy has, and how many comments are not read, with the reason. */
function Comments({ kind, comments, locale }: { kind: TrackerDetail['kind']; comments: TrackerDetail['comments']; locale: string }) {
  const { t } = useTranslation()
  const count = (n: number) => ({ count: n, number: formatNumber(n, { locale }) })
  const out = TRACKER_COMMENT_LEFT_OUT.filter((why) => comments.leftOut[why] > 0)
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-tracker-comments={comments.enabled ? comments.read : 'off'}>
      <h4 className="font-medium">{t('specs.trackers.comments.title')}</h4>
      {!comments.enabled ? <p>{t('specs.trackers.comments.off')}</p> : (
        <>
          <p>{t(commentReadingKeys(kind)[comments.read].name)}</p>
          {comments.read !== 'none' && <p data-tracker-comments-kept={comments.kept}>{t('specs.trackers.comments.kept', count(comments.kept))} {t('specs.trackers.comments.files', count(comments.files))}</p>}
          {comments.read !== 'none' && out.length > 0 && (
            <>
              <p>{t('specs.trackers.comments.notRead')}</p>
              <ul className="flex min-w-0 list-disc flex-col gap-0.5 ps-5">
                {out.map((why) => <li key={why} data-tracker-comments-out={why}>{t(COMMENT_OUT_KEYS[why], count(comments.leftOut[why]))}</li>)}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  )
}

const RUN_KEYS: Readonly<Record<TrackerRun['state'], string>> = {
  running: 'specs.trackers.run.running',
  waiting: 'specs.trackers.run.waiting',
  done: 'specs.trackers.run.done',
  failed: 'specs.trackers.run.failed',
  stopped: 'specs.trackers.run.stopped',
}

function CountTable({ name, caption, empty, rows, more }: { name: string; caption: string; empty: string; rows: ReadonlyArray<{ id: string; name: string; number: string; more?: string }>; more?: string }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-label-sm">
      <h4 id={id} className="font-medium">{caption}</h4>
      {rows.length === 0 ? <p>{empty}</p> : (
        <div className="max-h-80 min-w-0 overflow-auto rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} role="region" aria-labelledby={id}>
          <table className="w-full border-collapse" aria-labelledby={id} data-tracker-table={name}>
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className={`${WORDS} font-medium`}>{t('specs.trackers.detail.name')}</th>
                {more && <th scope="col" className={`${WORDS} font-medium`}>{more}</th>}
                <th scope="col" className={`${CELL} text-end font-medium`}>{t('specs.trackers.detail.tickets')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((row) => (
                <tr key={row.id}>
                  <th scope="row" className={`${WORDS} font-normal`}>{row.name}</th>
                  {more && <td className={WORDS}>{row.more}</td>}
                  <td className={`${CELL} text-end tabular-nums`}>{row.number}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
