/**
 * The versions of a project, the newest first: who made each one, how and why, and the ways to a comparison (STU-7). What one person changed
 * in one sitting is one line that opens (#1505). The server works out what a sitting is, see docs/agents/projects.md, "Sittings".
 */
import { useCallback, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LoadingRows } from '../../shell/LoadingState'
import { PAGE_STACK } from '../layout'
import { ChevronRight } from 'lucide-react'
import type { StudioSitting, StudioVersion, StudioVersionMark } from '@nexgile/platform-client'
import { formatDateTime, formatDateTimeRange } from '../../format'
import { PrimaryButton } from '../../pages/page-parts'
import { navigateShell } from '../../shell/router'
import { NumberInput } from '../../shell/NumberInput'
import { ShellLink } from '../../shell/ShellLink'
import type { StudioClient } from '../home-store'
import { useKeptOpen } from '../kept-place'
import { useVersionLocks, VersionLocks, type LocksByVersion } from '../locks/VersionLocks'
import { comparisonPath, type Pair } from './comparison'
import { FOCUS, LINK, makerWords, MoreButton, Problem, SCROLLS } from './parts'
import { usePages, type Pages } from './use-pages'

const ROW = 'grid min-w-0 grid-cols-1 gap-x-4 gap-y-1.5 border-t border-border p-4 text-label first:border-t-0 sm:px-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,auto)] lg:[&>p]:col-start-1'
const LABEL = 'rounded-full bg-accent-tint px-2 py-0.5 text-label-sm font-medium text-accent'

const MARKS: Readonly<Record<StudioVersionMark, string>> = {
  release: 'studio.changes.versions.mark.release', tests: 'studio.changes.versions.mark.tests', git: 'studio.changes.versions.mark.git', lock: 'studio.changes.versions.mark.lock',
  comparison: 'studio.changes.versions.mark.comparison',
}

interface RowContext {
  newest: number
  /** What was locked while a version was the newest one. */
  locks?: LocksByVersion
  pathOf(pair: Pair): string
}

function Head({ id, title, isNewest, marks, time }: { id?: string; title: string; isNewest: boolean; marks: readonly StudioVersionMark[]; time: string }) {
  const { t } = useTranslation()
  // That somebody looked at it says little beside the others
  const shown = marks.length > 1 ? marks.filter((mark) => mark !== 'comparison') : marks
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-2">
      <span id={id} className="font-semibold">{title}</span>
      {isNewest && <span className={LABEL}>{t('studio.changes.versions.newest')}</span>}
      {shown.map((mark) => <span key={mark} className={LABEL} data-named-by={mark}>{t(MARKS[mark])}</span>)}
      <span className="text-label-sm text-secondary">{time}</span>
    </p>
  )
}

const Maker = ({ version }: { version: StudioVersion }) => {
  const { t } = useTranslation()
  return <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-made-by={version.madeBy}>{makerWords(t, version)}</p>
}

/** The ways to a comparison: what it changed itself, and what changed after it. */
function Ways({ of, before, last, words, newest, pathOf, children }: RowContext & { of: string; before: number | null; last: number; words: { what: string; since: string }; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm text-secondary lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:justify-end">
      <span className="w-full lg:text-end">{children}</span>
      <ShellLink href={pathOf({ from: before, to: last })} className={`${LINK} inline-flex min-h-8 items-center rounded-lg border border-border bg-raised px-3 py-1 hover:bg-accent-tint`} aria-label={words.what} data-what-changed={of}>{t('studio.changes.versions.what')}</ShellLink>
      {last < newest - 1 && <ShellLink href={pathOf({ from: last, to: newest })} className={`${LINK} inline-flex min-h-8 items-center rounded-lg border border-border bg-raised px-3 py-1 hover:bg-accent-tint`} aria-label={words.since} data-changed-since={of}>{t('studio.changes.versions.since')}</ShellLink>}
    </div>
  )
}

function VersionRow({ one, marks = [], ...context }: RowContext & { one: StudioVersion; marks?: readonly StudioVersionMark[] }) {
  const { t } = useTranslation()
  const { version, message, restoredFrom, joined, basedOn, changedFiles, previous, standsFor, withOthers } = one
  return (
    <li className={ROW} data-version={version}>
      <Head title={t('studio.changes.version', { version })} isNewest={version === context.newest} marks={marks} time={formatDateTime(one.at)} />
      <Maker version={one} />
      {message && <p dir="auto" className="wrap-anywhere">{message}</p>}
      {restoredFrom !== null && <p className="text-label-sm text-secondary">{t('studio.changes.versions.restored', { version: restoredFrom })}</p>}
      {joined && basedOn !== null && <p className="text-label-sm text-secondary">{t('studio.changes.versions.joined', { version: basedOn })}</p>}
      <VersionLocks locks={context.locks?.get(version)} />
      {standsFor > 1 && <p className="text-label-sm text-secondary" data-stands-for={standsFor}>{t(withOthers ? 'studio.changes.versions.standsForOthers' : 'studio.changes.versions.standsFor', { count: standsFor })}</p>}
      <Ways {...context} of={String(version)} before={previous} last={version} words={{ what: t('studio.changes.versions.whatOf', { version }), since: t('studio.changes.versions.sinceOf', { version }) }}>
        {t('studio.changes.versions.files', { count: changedFiles })}
      </Ways>
    </li>
  )
}

export function VersionRows({ versions, ...context }: RowContext & { versions: readonly StudioVersion[] }) {
  return (
    <ol role="list" className="flex min-w-0 flex-col rounded-xl border border-border bg-raised shadow-lift-1" data-versions={versions.length}>
      {versions.map((one) => <VersionRow key={one.version} one={one} {...context} />)}
    </ol>
  )
}

/** Several changes that one person made in one go. `openWith` shows each of them. */
function SittingRow({ sitting, openWith, ...context }: RowContext & { sitting: StudioSitting; openWith(sitting: StudioSitting): ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setIsOpen] = useKeptOpen(`versions.open.${sitting.first}`)
  const { first, last, before, startedAt, versions, changes, marks } = sitting
  const range = { first, last: last.version }
  return (
    <li className={ROW} data-sitting={`${first}-${last.version}`}>
      <Head id={`${id}-title`} title={t('studio.changes.versions.range', range)} isNewest={last.version === context.newest} marks={marks} time={formatDateTimeRange(startedAt, last.at)} />
      <Maker version={last} />
      {last.message && <p dir="auto" className="wrap-anywhere">{t('studio.changes.versions.lastMessage', { message: last.message })}</p>}
      <VersionLocks locks={context.locks?.get(last.version)} />
      <Ways {...context} of={`${first}-${last.version}`} before={before} last={last.version} words={{ what: t('studio.changes.versions.whatOfRange', range), since: t('studio.changes.versions.sinceOf', { version: last.version }) }}>
        {t('studio.changes.versions.sitting', { count: changes })}
      </Ways>
      <button type="button" aria-expanded={isOpen} aria-controls={isOpen ? `${id}-each` : undefined} aria-describedby={`${id}-title`} onClick={() => setIsOpen(!isOpen)} className={`mt-1 flex min-h-8 items-center gap-1 justify-self-start rounded-lg bg-sunken px-2.5 py-1 lg:col-start-1 text-label-sm font-medium hover:bg-fill-hover ${FOCUS}`} data-open-sitting="">
        <ChevronRight aria-hidden="true" className={`size-4 shrink-0 ${isOpen ? 'rotate-90' : 'rtl:rotate-180'}`} />{t('studio.changes.versions.each', { count: versions })}
      </button>
      {isOpen && <div id={`${id}-each`} className="col-span-full mt-1 flex min-w-0 flex-col gap-3 rounded-xl bg-sunken p-2">{openWith(sitting)}</div>}
    </li>
  )
}

export function SittingRows({ sittings, openWith, ...context }: RowContext & { sittings: readonly StudioSitting[]; openWith(sitting: StudioSitting): ReactNode }) {
  return (
    <ol role="list" className="flex min-w-0 flex-col rounded-xl border border-border bg-raised shadow-lift-1" data-sittings={sittings.length}>
      {/* The first one stays the same while the sitting goes on, so an open one stays open */}
      {sittings.map((sitting) => (sitting.versions === 1
        ? <VersionRow key={sitting.first} one={sitting.last} marks={sitting.marks} {...context} />
        : <SittingRow key={sitting.first} sitting={sitting} openWith={openWith} {...context} />))}
    </ol>
  )
}

/** Any two versions by their numbers. The older one can be the second: then it says what changes by going back. */
export function ChoosePair({ newest, pair, onCompare }: { newest: number; pair: { from: number; to: number }; onCompare(pair: Pair): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState<Record<'from' | 'to', number | undefined>>(pair)
  return (
    <form
      className="grid min-w-0 grid-cols-2 items-start gap-3 sm:flex sm:flex-wrap rounded-xl border border-border bg-sunken p-3 sm:p-4"
      onSubmit={(event) => {
        event.preventDefault()
        const { from, to } = typed
        const isThere = (number: number | undefined): number is number => number !== undefined && number >= 1 && number <= newest
        if (isThere(from) && isThere(to)) onCompare({ from, to })
        else event.currentTarget.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
      }}
      data-choose-versions=""
    >
      {(['from', 'to'] as const).map((end) => (
        <div key={end} className="flex min-w-0 flex-col gap-1 sm:w-40">
          <label htmlFor={`${id}-${end}`} className="text-label-sm font-medium">{end === 'from' ? t('studio.changes.versions.from') : t('studio.changes.versions.to')}</label>
          <NumberInput id={`${id}-${end}`} isWhole least={1} most={newest} required value={typed[end]} onChange={(number) => setTyped({ ...typed, [end]: number })} className={`h-9 w-full min-w-0 rounded-lg border border-[color:var(--border-control)] bg-background px-2 text-label-sm ${FOCUS}`} data-choose-version={end} />
        </div>
      ))}
      {/* beside the fields, also when a sentence stands below one of them */}
      <PrimaryButton type="submit" className="col-span-full h-9 sm:mt-5.5" data-compare="">{t('studio.changes.versions.compare')}</PrimaryButton>
    </form>
  )
}

/** What there is of a list so far, and the way to the rest. */
function Paged<T>({ pages, children }: { pages: Pages<T>; children(items: readonly T[]): ReactNode }) {
  const { t } = useTranslation()
  const { items, more, reading, readMore, error, again } = pages
  return (
    <>
      {items && children(items)}
      {!items && reading && <LoadingRows label={t('studio.changes.versions.reading')} />}
      {error !== null && <Problem error={error} onRetry={again} />}
      {more && error === null && <MoreButton onMore={readMore} reading={reading} className="self-start" data-more-versions="">{t('studio.changes.versions.more')}</MoreButton>}
    </>
  )
}

interface ListProps {
  client: StudioClient
  orgId: string
  projectId: string
}

/** As many as one answer can have: most sittings are there at once. */
const MOST_AT_ONCE = 500
const numberOf = ({ version }: StudioVersion) => version
const firstOf = ({ first }: StudioSitting) => first

function EachVersion({ client, orgId, projectId, first, last, ...context }: ListProps & RowContext & { first: number; last: number }) {
  const read = useCallback(async (before: number | undefined, signal: AbortSignal) => {
    const { versions, more } = await client.call('studio.versions.list', { params: { orgId, projectId }, query: { before: before ?? last + 1, limit: Math.min(last - first + 1, MOST_AT_ONCE) } }, { signal })
    const items = versions.filter(({ version }) => version >= first)
    return { items, more: more && items.length === versions.length && items.at(-1)!.version > first }
  }, [client, orgId, projectId, first, last])
  return <Paged pages={usePages(`versions.${first}`, read, numberOf)}>{(versions) => <VersionRows versions={versions} {...context} />}</Paged>
}

/** `lockIds`: what is locked now. Null: this organisation has no locks. */
export function VersionList({ client, orgId, orgSlug, projectId, newest, lockIds = null }: ListProps & { orgSlug: string; newest: number; lockIds?: string | null }) {
  const { t } = useTranslation()
  const list = { client, orgId, projectId }
  const locks = useVersionLocks(client, orgId, projectId, lockIds !== null, `${newest} ${lockIds}`)
  const context: RowContext = { newest, locks, pathOf: (pair) => comparisonPath(orgSlug, projectId, pair) }
  // Again when somebody saved a newer version, or locked this one
  const read = useCallback(async (before: number | undefined, signal: AbortSignal) => {
    const { sittings, more } = await client.call('studio.versions.sittings', { params: { orgId, projectId }, query: before === undefined ? {} : { before } }, { signal })
    return { items: sittings, more }
  }, [client, orgId, projectId, newest, lockIds]) // eslint-disable-line react-hooks/exhaustive-deps
  const pages = usePages('versions', read, firstOf)
  return (
    <div className={SCROLLS} data-keeps-place="page" data-version-list="">
      <div className={PAGE_STACK}>
        <h2 tabIndex={-1} className="text-title font-semibold outline-none">{t('studio.changes.versions.title')}</h2>
        {newest > 1 && <ChoosePair key={newest} newest={newest} pair={{ from: newest - 1, to: newest }} onCompare={(pair) => navigateShell(context.pathOf(pair))} />}
        <Paged pages={pages}>
          {(sittings) => <SittingRows sittings={sittings} {...context} openWith={({ first, last }) => <EachVersion {...list} {...context} first={first} last={last.version} />} />}
        </Paged>
      </div>
    </div>
  )
}
