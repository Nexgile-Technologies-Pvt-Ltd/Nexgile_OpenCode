/**
 * One environment on the page of environments (MCH-3): the version that is shown, what ran with the time of each step, the files that describe it
 * as the build read them, what was not understood and what is not used, and its versions to look at. Its steps, files and log are code of the
 * repository, so only who looks after environments and may open every repository of it sees them (`details` is null for everybody else).
 */
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Circle, CircleSlash, History, LoaderCircle, Package, Pin, X, type LucideIcon } from 'lucide-react'
import { isActiveBuild, type EnvironmentBuildDetails, type EnvironmentBuildView, type EnvironmentReading, type EnvironmentView } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { zoneName } from '../../format'
import { sizeOptions } from '../../cloud/agents/workspace-settings'
import { DangerButton, Notice, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { nameProps } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsLoading } from '../components/SettingsLoading'
import { useLoaded } from '../components/use-loaded'
import { usePagedList } from '../components/use-paged-list'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { formatShortDateTime } from '../format'
import { formatBytes } from '../usage-format'
import { CompareDialog, CompareLine } from './EnvironmentCompare'
import { BuildLog } from './EnvironmentLog'
import { ChangeEnvironmentDialog } from './EnvironmentDialogs'
import { EnvironmentWorkspaces } from './EnvironmentWorkspaces'
import {
  ACTIVE_REFRESH_MS, activeWords, buildRows, builtText, causeWords, clock, environmentName, environmentProblem, failureKey, firstLine, givesOf, goodBefore, IDLE_REFRESH_MS, noteKey, notesOf, tookText,
  type BuildRow, type EnvironmentProblemWords, type RowState,
} from './environments-model'

const VERSIONS_PAGE = 10

export function EnvironmentBuild({ environment, version, mayManage, supported, onVersion, onWrite, onChanged, onStale, onDeleted }: {
  environment: EnvironmentView
  /** The version that the address names; null: the newest one, also when a newer one begins. */
  version: number | null
  mayManage: boolean
  /** Machines can be copied here. */
  supported: boolean
  onVersion(number: number | null): void
  /** "Write it for me" for its repository; not there where no agent may write. */
  onWrite?(): void
  onChanged(environment: EnvironmentView): void
  /** Something was refused or began: the list has to be read again. */
  onStale(): void
  onDeleted(): void
}) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const name = environmentName(environment)
  const [dialog, setDialog] = useState<'change' | 'delete' | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<EnvironmentProblemWords | null>(null)
  const { latest } = environment
  const number = version ?? latest?.number ?? null
  const isBuilding = latest !== null && isActiveBuild(latest.state)

  // A button takes no focus while the answer is awaited, and it may be gone after it: then its opposite stands there
  const card = useRef<HTMLDivElement>(null)
  const pressed = useRef<{ button: Element | null; next: string } | null>(null)
  useEffect(() => {
    if (busy || !pressed.current) return
    const { button, next } = pressed.current
    pressed.current = null
    if (!isFocusLost()) return
    const to = button?.isConnected ? button : card.current?.querySelector(next)
    if (to instanceof HTMLElement) to.focus()
  }, [busy])

  async function act(run: () => Promise<unknown>, next: string, opts: { shows?: 'newest' } = {}) {
    if (busy) return
    pressed.current = { button: document.activeElement, next }
    setBusy(true)
    setProblem(null)
    try {
      await run()
      if (opts.shows) onVersion(null)
    } catch (error) {
      setProblem(environmentProblem(error))
    } finally {
      setBusy(false)
      onStale()
    }
  }
  const params = { orgId: org.orgId, environmentId: environment.id }
  const run = '[data-environment-stop], [data-environment-build]'
  const build = () => act(() => platform.call('environments.build', { params }), run, { shows: 'newest' })
  const stop = () => act(() => platform.call('environments.builds.stop', { params: { ...params, number: latest!.number } }), run, { shows: 'newest' })
  const pin = (to: number) => act(async () => onChanged((await platform.call('environments.pin', { params, body: { number: to } })).environment), '[data-environment-unpin]')
  const unpin = () => act(async () => onChanged((await platform.call('environments.unpin', { params })).environment), '[data-environment-keep]')

  const size = sizeOptions(t, { disk: false }).find(one => one.value === environment.resourceClass)?.label ?? environment.resourceClass
  const zone = zoneName(environment.timeZone)
  const when = environment.nightly
    ? t(environment.onChange ? 'web.settings.environments.whenBoth' : 'web.settings.environments.whenNightly', { zone })
    : t(environment.onChange ? 'web.settings.environments.whenChange' : 'web.settings.environments.whenNever')

  return (
    <div className="grid scroll-mt-4 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]" data-environment={environment.id} ref={card}>
      <SettingsCard
        id="settings-environment"
        icon={Package}
        title={number === null ? <span {...nameProps(name)} /> : t('web.settings.environments.nameVersion', { name, number })}
        toolbar={mayManage && (
          <div className="flex flex-wrap items-center gap-2">
            {isBuilding
              ? <SecondaryButton disabled={busy || latest.stopping} onClick={() => void stop()} data-environment-stop="">{t(latest.stopping ? 'web.settings.environments.stopping' : 'web.settings.environments.stop')}</SecondaryButton>
              : <SecondaryButton disabled={busy || !supported} onClick={() => void build()} data-environment-build="">{t(busy ? 'web.settings.environments.asking' : 'web.settings.environments.buildNow')}</SecondaryButton>}
          </div>
        )}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-3 text-label-sm text-secondary">
            <span data-environment-when="">{size}. {when}{environment.workspaces > 0 && <> {t('web.settings.environments.workspaces', { count: environment.workspaces })}</>}</span>
            {mayManage && (
              <span className="flex flex-wrap gap-2">
                <SecondaryButton className="!px-3 !text-label-sm" onClick={() => setDialog('change')} data-environment-change="">{t('web.settings.environments.change')}</SecondaryButton>
                <DangerButton className="!px-3 !text-label-sm" onClick={() => setDialog('delete')} data-environment-delete="">{t('web.settings.environments.delete')}</DangerButton>
              </span>
            )}
          </div>
        }
      >
        <ProblemNotice problem={problem} />
        {environment.repositories.some(r => r.removed) && (
          <Notice>{t('web.settings.environments.repositoryAway', { name: environment.repositories.filter(r => r.removed).map(r => r.fullName).join(', ') })}</Notice>
        )}
        {number === null
          ? <p className="text-label-sm text-secondary">{t('web.settings.environments.noVersion')}</p>
          : <Version key={number} environment={environment} number={number} mayManage={mayManage} onWrite={onWrite} onEnded={onStale} />}
      </SettingsCard>
      <div className="flex min-w-0 flex-col gap-6">
        <Versions environment={environment} shown={number} mayManage={mayManage} busy={busy} onShow={next => onVersion(next === latest?.number ? null : next)} onPin={to => void pin(to)} onUnpin={() => void unpin()} />
        {environment.workspaces > 0 && <EnvironmentWorkspaces environment={environment} />}
      </div>

      {dialog === 'change' && (
        <ChangeEnvironmentDialog
          orgId={org.orgId}
          environment={environment}
          onClose={() => setDialog(null)}
          onStale={onStale}
          onChanged={(changed) => {
            setDialog(null)
            onChanged(changed)
          }}
        />
      )}
      {dialog === 'delete' && (
        <ConfirmDialog
          name="delete-environment"
          danger
          title={t('web.settings.environments.deleteTitle', { name })}
          description={<p>{t('web.settings.environments.deleteText')}{environment.workspaces > 0 && <> {t('web.settings.environments.deleteKeeps', { count: environment.workspaces })}</>}</p>}
          confirmLabel={t('web.settings.environments.delete')}
          busyLabel={t('web.settings.environments.deleting')}
          describe={environmentProblem}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await platform.call('environments.delete', { params })
            setDialog(null)
            onDeleted()
          }}
        />
      )}
    </div>
  )
}

/** One version: what happened, step by step, and what it was made of. */
function Version({ environment, number, mayManage, onWrite, onEnded }: { environment: EnvironmentView; number: number; mayManage: boolean; onWrite?(): void; onEnded(): void }) {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const locale = i18n.language || 'en'
  const answer = useLoaded(`environment-build:${environment.id}:${number}`, () =>
    platform.call('environments.builds.get', { params: { orgId: org.orgId, environmentId: environment.id, number } }))
  const loaded = answer.state.status === 'ready' ? answer.state.data : null
  const runs = loaded !== null && isActiveBuild(loaded.build.state)
  usePeriodicRefresh(answer.refresh, runs ? ACTIVE_REFRESH_MS : IDLE_REFRESH_MS)
  // The table and "Build now" follow the end at once, not with their own next look
  const ran = useRef(false)
  useEffect(() => {
    if (ran.current && !runs) onEnded()
    ran.current = runs
  }, [runs, onEnded])

  if (answer.state.status === 'loading') return <SettingsLoading />
  if (answer.state.status === 'error') return <LoadFailed error={answer.state.error} onRetry={answer.reload} name="environment-build" />
  const { build, details } = answer.state.data
  const cause = causeWords(build)
  const commit = build.commits.length === 1 ? build.commits[0]! : null
  return (
    <div className="flex min-w-0 flex-col gap-4" data-build={build.number} data-build-state={build.state}>
      <p className="text-label-sm text-secondary">
        {[
          t(cause.key, cause.values),
          commit ? t('web.settings.environments.commit', { branch: commit.branch, commit: commit.commit.slice(0, 7) }) : null,
          build.endedAt ? builtText(build.endedAt, serverNow(), locale) : null,
          build.seconds === null ? null : tookText(build.seconds, locale),
          build.bytes === null ? null : formatBytes(build.bytes, locale),
        ].filter(Boolean).join(' · ')}
      </p>
      {runs && <p role="status" className="text-label-sm font-medium text-info">{t(activeWords(build).key, activeWords(build).values)}</p>}
      {build.state === 'failed' && build.failure && (
        <Notice>
          <span className="font-medium" data-build-failure={build.failure}>{t(failureKey(build.failure))}</span>
          {details?.message && <span className="mt-1 block [overflow-wrap:anywhere]" data-build-message="">{details.message}</span>}
          {environment.used && environment.used.number !== build.number && <span className="mt-1 block text-foreground">{t('web.settings.environments.goodStays', { number: environment.used.number })}</span>}
        </Notice>
      )}
      {build.state === 'stopped' && <Notice tone="info">{t('web.settings.environments.wasStopped')}</Notice>}
      {details ? (
        <BuildDetails orgId={org.orgId} environment={environment} build={build} details={details} onWrite={onWrite} />
      ) : (
        <p className="text-label-sm text-secondary" data-build-hidden="">{t(mayManage ? 'web.settings.environments.hiddenRepository' : 'web.settings.environments.hiddenRole')}</p>
      )}
    </div>
  )
}

const ROW_ICONS: Record<RowState, { Icon: LucideIcon; tone: string; key: string }> = {
  done: { Icon: Check, tone: 'text-success', key: 'web.settings.environments.row.done' },
  running: { Icon: LoaderCircle, tone: 'text-info motion-safe:animate-spin', key: 'web.settings.environments.row.running' },
  waiting: { Icon: Circle, tone: 'text-tertiary', key: 'web.settings.environments.row.waiting' },
  failed: { Icon: X, tone: 'text-destructive', key: 'web.settings.environments.row.failed' },
  notReached: { Icon: CircleSlash, tone: 'text-tertiary', key: 'web.settings.environments.row.notReached' },
}

/** What ran and what was understood, for who may see it. */
export function BuildDetails({ orgId, environment, build, details, onWrite }: { orgId: string; environment: EnvironmentView; build: EnvironmentBuildView; details: EnvironmentBuildDetails; onWrite?(): void }) {
  const { t } = useTranslation()
  // The log opens by itself where something went wrong, also while somebody watches: that is what they came for
  const [picked, setLog] = useState<{ step: number | null } | null | undefined>(undefined)
  const log = picked === undefined ? (build.state === 'failed' && details.failedStep !== null ? { step: details.failedStep } : null) : picked
  const rows = buildRows(build, details)
  return (
    <>
      <div className="grid min-w-0 gap-6 @min-[44rem]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-3">
          <ol className="flex min-w-0 flex-col" aria-label={t('web.settings.environments.steps')}>
            {rows.map(row => <Row key={row.key} row={row} build={build} onLog={row.step === undefined ? undefined : () => setLog({ step: row.step! })} />)}
          </ol>
          <div>
            <SecondaryButton className="!px-3 !text-label-sm" aria-expanded={log !== null} onClick={() => setLog(log ? null : { step: null })} data-build-log-toggle="">
              {t(log ? 'web.settings.environments.logHide' : 'web.settings.environments.logShow')}
            </SecondaryButton>
          </div>
        </div>
        <Reading environment={environment} reading={details.reading} isOver={!isActiveBuild(build.state)} onWrite={onWrite} />
      </div>
      {log && <BuildLog key={build.number} orgId={orgId} environmentId={environment.id} build={build} steps={details.steps} step={log.step} onStep={step => setLog({ step })} />}
    </>
  )
}

const FIXED_ROWS: Record<Exclude<BuildRow['kind'], 'step' | 'check' | 'clone'>, string> = {
  machine: 'web.settings.environments.row.machine',
  read: 'web.settings.environments.row.read',
  search: 'web.settings.environments.row.search',
  copy: 'web.settings.environments.row.copy',
}

function Row({ row, build, onLog }: { row: BuildRow; build: EnvironmentBuildView; onLog?: () => void }) {
  const { t, i18n } = useTranslation()
  const { Icon, tone, key } = ROW_ICONS[row.state]
  let words: ReactNode
  if (row.kind === 'step' || row.kind === 'check') {
    const label = firstLine(row.label ?? '')
    words = (
      <>
        {row.kind === 'check' && <>{t('web.settings.environments.row.check')} </>}
        <code className="font-mono text-caption [overflow-wrap:anywhere]" title={label === row.label ? undefined : row.label}>{label}</code>
        {row.place && <span className="text-tertiary"> {t('web.settings.environments.row.in', { place: row.place })}</span>}
        {row.state === 'failed' && row.exitCode !== undefined && <span className="text-destructive"> {t('web.settings.environments.row.exitCode', { code: row.exitCode })}</span>}
      </>
    )
  } else if (row.kind === 'clone') {
    words = build.commits.length === 1
      ? t('web.settings.environments.row.cloneAt', { commit: build.commits[0]!.commit.slice(0, 7) })
      : build.commits.length > 1 ? t('web.settings.environments.row.cloneSeveral', { count: build.commits.length }) : t('web.settings.environments.row.clone')
  } else words = t(FIXED_ROWS[row.kind])
  return (
    <li className={`flex min-w-0 items-start gap-3 border-b border-border py-2 text-label-sm ${row.state === 'waiting' || row.state === 'notReached' ? 'text-tertiary' : ''}`} data-build-row={row.kind} data-row-state={row.state}>
      <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${tone}`} />
      <span className="min-w-0 flex-1">
        {onLog && row.state !== 'waiting' && row.state !== 'notReached'
          ? <button type="button" className="max-w-full rounded-sm text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={onLog} title={t('web.settings.environments.logOfStep')}>{words}</button>
          : words}
        <span className="sr-only">. {t(key)}</span>
      </span>
      {row.ms !== null && row.state !== 'waiting' && (
        <span className="shrink-0 tabular-nums text-secondary"><span aria-hidden="true">{clock(row.ms)}</span><span className="sr-only">{tookText(row.ms / 1000, i18n.language || 'en')}</span></span>
      )}
    </li>
  )
}

/** The files as the build read them, and what became of their fields. */
function Reading({ environment, reading, isOver, onWrite }: { environment: EnvironmentView; reading: EnvironmentReading | null; isOver: boolean; onWrite?(): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState(0)
  if (!reading) return <p className="text-label-sm text-secondary">{t(isOver ? 'web.settings.environments.notRead' : 'web.settings.environments.notReadYet')}</p>
  // An organisation's description is no file: it stands first, as it is written now
  const files = [...(environment.description === null ? [] : [{ repository: '', path: '', text: environment.description }]), ...reading.files]
  const shown = files[Math.min(open, files.length - 1)]
  const { notUnderstood, notUsed } = notesOf(reading)
  const several = environment.repositories.length > 1
  const fileName = (file: (typeof files)[number]) => (file.path === '' ? t('web.settings.environments.ownDescription') : several ? `${file.repository}: ${file.path}` : file.path)
  return (
    <div className="flex min-w-0 flex-col gap-3 text-label-sm" data-build-reading="">
      {shown ? (
        <>
          <pre className="max-h-96 overflow-auto rounded-md border border-border bg-sunken p-3 font-mono text-caption" tabIndex={0} role="region" aria-label={fileName(shown)} data-build-file={shown.path}>
            <span className="text-tertiary"># {fileName(shown)}{'\n'}</span>
            {shown.text ?? t('web.settings.environments.fileTooLong')}
          </pre>
          {files.length > 1 && (
            <p className="text-secondary">
              {t('web.settings.environments.alsoRead')}{' '}
              {files.map((file, index) => ({ file, index })).filter(one => files[one.index] !== shown).map(({ file, index }, at) => (
                <span key={`${file.repository}:${file.path}`}>
                  {at > 0 && ', '}
                  <button type="button" className="rounded-sm text-accent underline underline-offset-2 [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => setOpen(index)}>{fileName(file)}</button>
                </span>
              ))}
            </p>
          )}
        </>
      ) : (
        <div className="flex flex-col items-start gap-2" data-build-no-file="">
          <p className="text-secondary">{t('web.settings.environments.noFile')}</p>
          {onWrite && <SecondaryButton className="!px-3 !text-label-sm" onClick={onWrite}>{t('web.settings.environments.write.button')}</SecondaryButton>}
        </div>
      )}
      {reading.problems.length > 0 && (
        <div className="flex flex-col gap-1" data-build-problems="">
          <p id={`${id}-problems`} className="font-medium text-destructive">{t('web.settings.environments.mistakes')}</p>
          <ul aria-labelledby={`${id}-problems`} className="flex list-disc flex-col gap-1 ps-5">
            {reading.problems.map((p, index) => (
              <li key={index} className="[overflow-wrap:anywhere]">
                {p.line !== undefined ? t('web.settings.environments.mistakeAt', { file: p.file, line: p.line }) : p.file}{p.field ? ` · ${p.field}` : ''}: {p.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {notUnderstood.length > 0 && (
        <p className="[overflow-wrap:anywhere]" data-build-not-understood=""><span className="font-medium">{t('web.settings.environments.notUnderstood')}</span> {notUnderstood.map((field, n) => <Fragment key={field}>{n > 0 && ', '}<code className="font-mono">{field}</code></Fragment>)}</p>
      )}
      {notUsed.length > 0 && (
        <details data-build-not-used="">
          <summary className="cursor-pointer">{t('web.settings.environments.notUsed', { count: notUsed.length })}</summary>
          <ul className="mt-1 flex list-disc flex-col gap-1 ps-5 text-secondary">
            {notUsed.map(n => <li key={`${n.file} ${n.field}`} className="[overflow-wrap:anywhere]"><code className="font-mono text-caption">{n.field}</code>: {t(noteKey(n.code))}</li>)}
          </ul>
        </details>
      )}
      {givesOf(reading, i18n.language || 'en').map(one => (
        <p key={one.key} className="text-secondary [overflow-wrap:anywhere]"><span className="font-medium text-foreground">{t(`web.settings.environments.gives.${one.key}`)}</span> {one.text}</p>
      ))}
    </div>
  )
}

/** The versions, the newest first: each can be looked at, and new workspaces can be told to start from an older one again. */
function Versions({ environment, shown, mayManage, busy, onShow, onPin, onUnpin }: {
  environment: EnvironmentView
  shown: number | null
  mayManage: boolean
  busy: boolean
  onShow(number: number): void
  onPin(number: number): void
  onUnpin(): void
}) {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const locale = i18n.language || 'en'
  const [snapshot, list] = usePagedList<EnvironmentBuildView>(`environment-builds:${environment.id}`, cursor =>
    platform.call('environments.builds.list', { params: { orgId: org.orgId, environmentId: environment.id }, query: { limit: VERSIONS_PAGE, ...(cursor ? { cursor } : {}) } }), { quiet: true, keyOf: b => String(b.number) })
  const { latest, used, pin } = environment
  const [comparing, setComparing] = useState<{ from: number; to: number } | null>(null)
  const newest = latest ? `${latest.number}:${latest.state}` : ''
  const seen = useRef(newest)
  useEffect(() => {
    if (seen.current === newest) return
    seen.current = newest
    void list.refresh()
  }, [newest, list])
  if (!latest) return null
  // What is looked at against the good one before it
  const looked = shown !== null && snapshot.items.find(b => b.number === shown)?.state === 'good' ? shown : null
  const before = looked === null ? null : goodBefore(snapshot.items, looked)
  return (
    <SettingsCard id="settings-environment-versions" title={t('web.settings.environments.versions')} icon={History}>
      {pin && (
        <div className="flex flex-col items-start gap-2 rounded-md border border-border bg-sunken p-3 text-label-sm" data-environment-pin={pin.number}>
          <p className="[overflow-wrap:anywhere]">
            <span className="flex items-center gap-1.5 font-medium"><Pin aria-hidden="true" className="size-4 shrink-0" />{t('web.settings.environments.pinned', { number: pin.number })}</span>
            <span className="text-secondary">{t(pin.by?.displayName ? 'web.settings.environments.pinnedBy' : 'web.settings.environments.pinnedSome', { name: pin.by?.displayName ?? '', when: builtText(pin.at, serverNow(), locale) })}</span>
          </p>
          {mayManage && <SecondaryButton className="!px-3 !text-label-sm" disabled={busy} onClick={onUnpin} data-environment-unpin="">{t('web.settings.environments.unpin')}</SecondaryButton>}
        </div>
      )}
      {snapshot.status === 'loading' && <SettingsLoading />}
      {snapshot.status === 'error' && <LoadFailed error={snapshot.error} onRetry={() => void list.load()} name="environment-builds" />}
      <ol className="flex flex-col" aria-label={t('web.settings.environments.versions')}>
        {snapshot.items.map((b) => {
          const cause = causeWords(b)
          return (
            <li key={b.number} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border py-2 text-label-sm" data-version={b.number} data-version-state={b.state}>
              <button
                type="button"
                aria-current={b.number === shown ? 'true' : undefined}
                aria-label={t('web.settings.environments.versionLook', { number: b.number })}
                className={`rounded-sm font-semibold tabular-nums hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${b.number === shown ? 'text-accent' : ''}`}
                onClick={() => onShow(b.number)}
              >
                {b.number}
              </button>
              <span className="min-w-0 flex-1 basis-32 text-secondary [overflow-wrap:anywhere]">
                {t(cause.key, cause.values)}
                {b.endedAt && <time className="block text-caption text-tertiary" dateTime={b.endedAt} title={formatShortDateTime(b.endedAt, locale) ?? undefined}>{builtText(b.endedAt, serverNow(), locale)}</time>}
              </span>
              {mayManage && b.usable && b.number !== used?.number
                ? <SecondaryButton className="!px-3 !text-label-sm" disabled={busy} onClick={() => onPin(b.number)} aria-label={t('web.settings.environments.useAgainVersion', { number: b.number })} data-version-use={b.number}>{t('web.settings.environments.useAgain')}</SecondaryButton>
                : <VersionPill build={b} isUsed={b.number === used?.number} />}
            </li>
          )
        })}
      </ol>
      {snapshot.hasMore && <div><SecondaryButton className="!text-label-sm" disabled={snapshot.loadingMore} onClick={() => void list.loadMore()}>{t('web.settings.table.loadMore')}</SecondaryButton></div>}
      {mayManage && looked !== null && before !== null && <CompareLine key={`${before}:${looked}`} environment={environment} from={before} to={looked} onOpen={() => setComparing({ from: before, to: looked })} />}
      {mayManage && !pin && used && (
        <p className="text-label-sm text-secondary">
          {t('web.settings.environments.newestIsUsed')}{' '}
          <button type="button" disabled={busy} className="rounded-sm text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => onPin(used.number)} data-environment-keep={used.number}>{t('web.settings.environments.keepVersion', { number: used.number })}</button>
        </p>
      )}
      {comparing && <CompareDialog environment={environment} builds={snapshot.items} {...comparing} onClose={() => setComparing(null)} />}
    </SettingsCard>
  )
}

function VersionPill({ build, isUsed }: { build: EnvironmentBuildView; isUsed: boolean }) {
  const { t } = useTranslation()
  const pill = (key: string, tone: string) => <span className={`rounded-full px-2.5 py-0.5 text-caption font-medium ${tone}`}>{t(key)}</span>
  if (isUsed) return pill('web.settings.environments.nowUsed', 'bg-accent-tint text-accent')
  if (build.state === 'failed') return pill('web.settings.environments.pill.failed', 'bg-destructive-tint text-destructive')
  if (build.state === 'stopped') return pill('web.settings.environments.pill.stopped', 'bg-fill-selected text-secondary')
  if (isActiveBuild(build.state)) return pill('web.settings.environments.pill.building', 'bg-info-tint text-info')
  return null
}
