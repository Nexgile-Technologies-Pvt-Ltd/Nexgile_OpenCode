/**
 * MCH-6: PostgreSQL, MySQL and Redis beside the cloud workspace, in the Environment of a workstream's settings (docs/cloud/databases-in-a-workspace.md).
 * All workstreams of a workspace share them, and each thread has a database of its own there. Nothing is drawn on the desktop, by a runner from before, and
 * while the organisation has none. Who may not change the workspace reads it.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { RPC_CHANNELS, SIDE_SERVICE_NAMES, SIDE_SERVICE_VERSIONS, type SideServiceChoice, type SideServiceKind, type SideServiceProblem, type SideServiceState, type SideServicesState } from '@nexgile/shared/protocol'
import { Info_Section } from '@/components/info'
import { Button } from '@/components/ui/button'
import { confirmDialog } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { hostOffersMethod, useRoleAllows } from '@/host'
import { cn } from '@/lib/utils'
import { addressNames, choiceOf, inOrder, keepTyped, keptTyped, NOTHING_TYPED, showsDatabases, typedChoice, variablesText, waitsForEmptying, type DatabaseTyped } from './workspace-databases'
import { machineBytes } from './workspace-docker'

const PROBLEMS: Record<SideServiceProblem, string> = {
  version: 'cloud.sideServices.problem.version',
  port: 'cloud.sideServices.problem.port',
  portTaken: 'cloud.sideServices.problem.portTaken',
  fill: 'cloud.sideServices.problem.fill',
  variable: 'cloud.sideServices.problem.variable',
  variables: 'cloud.sideServices.problem.variables',
  variableTwice: 'cloud.sideServices.problem.variableTwice',
}
const FIELD_OF: Partial<Record<SideServiceProblem, 'fill' | 'port' | 'variables'>> = { port: 'port', portTaken: 'port', fill: 'fill', variable: 'variables', variables: 'variables', variableTwice: 'variables' }

const words = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** The state as the workspace's runner says it; null until it did, and where there is none. */
function useSideServices(): [SideServicesState | null, (state: SideServicesState) => void] {
  const [state, setState] = React.useState<SideServicesState | null>(null)
  React.useEffect(() => {
    if (!hostOffersMethod('sideServices.state')) return
    const { sideServices, onReconnected } = window.electronAPI
    let over = false
    let pushed = 0
    const read = () => {
      const before = pushed
      // A runner from before answers no such call
      void sideServices.state().then((next) => { if (!over && before === pushed) setState(next) }, () => {})
    }
    const offState = sideServices.onStateChanged((next) => { pushed++; setState(next) })
    const offReconnected = onReconnected?.(read)
    read()
    return () => {
      over = true
      offState()
      offReconnected?.()
    }
  }, [])
  return [state, setState]
}

export function WorkspaceDatabasesSection({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation()
  const [state, setState] = useSideServices()
  const [busy, setBusy] = React.useState<SideServiceKind | null>(null)
  const mayEdit = useRoleAllows(RPC_CHANNELS.sideServices.SET)
  const mayReadLog = useRoleAllows(RPC_CHANNELS.sideServices.LOG)
  if (!showsDatabases(state)) return null

  const run = async (kind: SideServiceKind, act: () => Promise<SideServicesState>): Promise<boolean> => {
    setBusy(kind)
    try {
      setState(await act())
      return true
    } catch (error) {
      toast.error(t('cloud.docker.failed'), { description: words(error) })
      return false
    } finally {
      setBusy(null)
    }
  }
  const { sideServices } = window.electronAPI
  return (
    <WorkspaceDatabasesView
      workspaceId={workspaceId}
      state={state}
      mayEdit={mayEdit}
      mayReadLog={mayReadLog}
      busy={busy}
      onChoose={(kind, choice, seen) => run(kind, () => sideServices.set(kind, choice, seen))}
      onEmpty={async (kind, fill) => {
        const name = SIDE_SERVICE_NAMES[kind]
        const description = t(fill ? 'cloud.sideServices.empty.textFill' : 'cloud.sideServices.empty.text', { file: fill })
        if (await confirmDialog({ title: t('cloud.sideServices.empty.title', { name }), description, confirmLabel: t('cloud.sideServices.empty.button'), destructive: true })) await run(kind, () => sideServices.empty(kind))
      }}
      readLog={async (kind) => (await sideServices.log(kind)).lines}
    />
  )
}

export interface WorkspaceDatabasesViewProps {
  workspaceId: string
  state: SideServicesState
  mayEdit: boolean
  mayReadLog: boolean
  /** One whose change is on its way. */
  busy: SideServiceKind | null
  /** Resolves true when it was taken. `seen`: what stood there when the person chose. */
  onChoose(kind: SideServiceKind, choice: SideServiceChoice, seen: SideServiceChoice): Promise<boolean>
  onEmpty(kind: SideServiceKind, fill: string): Promise<void>
  readLog(kind: SideServiceKind): Promise<string[]>
}

export function WorkspaceDatabasesView({ state, ...props }: WorkspaceDatabasesViewProps) {
  const { t } = useTranslation()
  const services = inOrder(state.services)
  const why = services.every((one) => one.status === 'unsupported') ? services[0]?.reason : undefined
  return (
    <Info_Section title={t('cloud.sideServices.title')} description={t('cloud.sideServices.hint')}>
      <div className="divide-y divide-separator" data-testid="workspace-databases">
        {why ? <p className="px-3.5 py-3.5 text-label-sm text-secondary">{why}</p> : services.map((service) => <Database key={service.kind} service={service} all={services} {...props} />)}
        {services.some((one) => one.isOn) && !why && <p className="px-3.5 py-3 text-label-sm text-tertiary">{t('cloud.sideServices.threads')}</p>}
      </div>
    </Info_Section>
  )
}

/** Less than this is not worth a number. */
const SIZE_FROM = 1024 ** 2

const STATES = {
  starting: 'cloud.sideServices.state.starting',
  filling: 'cloud.sideServices.state.filling',
  ready: 'cloud.sideServices.state.ready',
  asleep: 'cloud.sideServices.state.asleep',
  failed: 'cloud.sideServices.state.failed',
} as const

function StateBadge({ service }: { service: SideServiceState }) {
  const { t, i18n } = useTranslation()
  const { status, bytes } = service
  if (status === 'off' || status === 'unsupported') return null
  const isMoving = status === 'starting' || status === 'filling'
  return (
    <span
      role="status"
      data-testid={`database-state-${service.kind}`}
      data-status={status}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-label-sm font-medium whitespace-nowrap',
        status === 'ready' ? 'bg-success-tint text-success' : status === 'failed' ? 'bg-destructive/10 text-destructive' : 'bg-fill-hover text-secondary',
      )}
    >
      {isMoving && <Loader2 className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />}
      {t(STATES[status])}
      {(status === 'ready' || status === 'asleep') && bytes >= SIZE_FROM && ` · ${machineBytes(bytes, i18n.language)}`}
    </span>
  )
}

/** The choice is on its way to the workspace. */
function Saving({ kind }: { kind: SideServiceKind }) {
  const { t } = useTranslation()
  return (
    <span role="status" data-testid={`database-saving-${kind}`} className="inline-flex items-center gap-1.5 text-label-sm whitespace-nowrap text-secondary">
      <Loader2 className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
      {t('common.saving')}
    </span>
  )
}

function Database({ workspaceId, service, all, mayEdit, mayReadLog, busy, onChoose, onEmpty, readLog }: Omit<WorkspaceDatabasesViewProps, 'state'> & { service: SideServiceState; all: readonly SideServiceState[] }) {
  const { t, i18n } = useTranslation()
  const id = React.useId()
  const { kind, isOn } = service
  const name = SIDE_SERVICE_NAMES[kind]
  const { all: versions } = SIDE_SERVICE_VERSIONS[kind]
  const [typed, setTypedHere] = React.useState<DatabaseTyped>(() => keptTyped(workspaceId, kind))
  const setTyped = (next: DatabaseTyped) => {
    setTypedHere(next)
    keepTyped(workspaceId, kind, next)
  }
  const [isOpen, setOpen] = React.useState(false)
  const isBusy = busy === kind
  const canChange = mayEdit && !isBusy
  const { choice, isChanged, problem } = typedChoice(service, typed, all)
  const choose = (change: Partial<SideServiceChoice>) => onChoose(kind, { ...choiceOf(service), ...change }, choiceOf(service))
  const save = async () => {
    if (!canChange || !isChanged || problem) return
    if (await onChoose(kind, choice, choiceOf(service))) setTyped(NOTHING_TYPED)
  }
  const field = (which: keyof DatabaseTyped, saved: string, more: React.ComponentProps<typeof Input>) => (
    <Input
      id={`${id}-${which}`}
      value={typed[which] ?? saved}
      onChange={(event) => setTyped({ ...typed, [which]: event.target.value })}
      disabled={!mayEdit}
      autoComplete="off"
      autoCapitalize="none"
      spellCheck={false}
      aria-invalid={isChanged && problem !== null && FIELD_OF[problem] === which}
      aria-describedby={isChanged && problem !== null && FIELD_OF[problem] === which ? `${id}-problem` : undefined}
      {...more}
      className={cn('font-mono', more.className)}
    />
  )
  const names = addressNames(service)
  return (
    <div className="@container space-y-2.5 px-3.5 py-3" data-testid={`database-${kind}`} data-on={isOn}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 @lg:grid @lg:grid-cols-[minmax(0,1fr)_6rem_10rem_minmax(5rem,auto)]">
        <div className="flex min-w-max flex-1 items-center gap-2.5">
          <Switch checked={isOn} disabled={!canChange} onCheckedChange={(next) => void choose({ isOn: next })} aria-labelledby={`${id}-name`} />
          <span id={`${id}-name`} className="text-label font-medium text-foreground">{name}</span>
        </div>
        {versions.length > 1 && mayEdit ? (
          <Select value={service.version} disabled={!canChange} onValueChange={(version) => void choose({ version })}>
            <SelectTrigger className="h-control w-20" aria-label={t('cloud.sideServices.versionOf', { name })}><SelectValue /></SelectTrigger>
            <SelectContent>
              {(versions.includes(service.version) ? versions : [service.version, ...versions]).map((version) => <SelectItem key={version} value={version}>{version}</SelectItem>)}
            </SelectContent>
          </Select>
        ) : <span className="text-label text-secondary"><span className="sr-only">{t('cloud.sideServices.version')} </span>{service.version}</span>}
        <div className="empty:hidden @lg:empty:block">{isBusy ? <Saving kind={kind} /> : <StateBadge service={service} />}</div>
        <div className="ml-auto flex justify-end">
          {mayEdit && (isOn || service.bytes > 0) && (
            <Button size="sm" variant="secondary" disabled={isBusy} onClick={() => void onEmpty(kind, isOn ? service.fill : '')} aria-label={t('cloud.sideServices.empty.of', { name })} data-testid={`database-empty-${kind}`}>{t('cloud.sideServices.empty.button')}</Button>
          )}
        </div>
      </div>
      {service.status === 'asleep' && <p className="text-label-sm text-tertiary">{t('cloud.sideServices.asleep')}</p>}
      {service.reason && <p className="text-label-sm text-destructive wrap-anywhere" role="alert">{service.reason}</p>}
      {isOn && (
        <form className="space-y-2.5" onSubmit={(event) => { event.preventDefault(); void save() }}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <label htmlFor={`${id}-fill`} className="text-label-sm text-secondary">{t('cloud.sideServices.fill')}</label>
            {field('fill', service.fill, { placeholder: 'db/seed.sql', className: 'w-full min-w-0 @lg:w-64' })}
            <span className="flex min-w-0 flex-1 flex-wrap justify-end gap-1.5">
              {names.map((one) => <code key={one} className="max-w-full truncate rounded-full border border-separator px-2.5 py-0.5 text-label-sm text-secondary">{one}</code>)}
            </span>
          </div>
          <Filled service={service} />
          <Button size="sm" variant="ghost" type="button" aria-expanded={isOpen} aria-controls={`${id}-more`} onClick={() => setOpen((before) => !before)} data-testid={`database-more-${kind}`}>
            <ChevronRight className={cn('size-3.5 motion-safe:transition-transform rtl:-scale-x-100', isOpen && 'rotate-90 rtl:-rotate-90')} aria-hidden />
            {t('cloud.sideServices.more')}
          </Button>
          {isOpen && (
            <div id={`${id}-more`} className="space-y-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <label htmlFor={`${id}-port`} className="text-label-sm text-secondary">{t('cloud.sideServices.port')}</label>
                {field('port', String(service.port), { inputMode: 'numeric', className: 'w-24' })}
                <label htmlFor={`${id}-variables`} className="text-label-sm text-secondary">{t('cloud.sideServices.alsoAs')}</label>
                {field('variables', variablesText(service.variables), { placeholder: 'SHOP_DATABASE_URL', className: 'min-w-0 flex-1 basis-48' })}
              </div>
              <p className="text-label-sm text-tertiary">{t('cloud.sideServices.names')} <span className="font-mono wrap-anywhere">{service.names.join(', ')}</span></p>
              {service.threads > 0 && <p className="text-label-sm text-tertiary">{t('cloud.sideServices.threadsNow', { count: service.threads })}</p>}
              {mayReadLog ? <Log kind={kind} status={service.status} readLog={readLog} /> : <p className="text-label-sm text-tertiary">{t('cloud.sideServices.log.editors')}</p>}
            </div>
          )}
          {service.sharesPort && <p className="text-label-sm text-secondary" data-testid={`database-port-${kind}`}>{t('cloud.sideServices.sharesPort', { port: service.port })}</p>}
          {isChanged && problem && <p id={`${id}-problem`} className="text-label-sm text-destructive" role="alert">{t(PROBLEMS[problem], { versions: new Intl.ListFormat(i18n.language, { type: 'disjunction' }).format(versions) })}</p>}
          {isChanged && (
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" type="button" onClick={() => setTyped(NOTHING_TYPED)}>{t('common.cancel')}</Button>
              <Button size="sm" variant="primary" type="submit" disabled={!canChange || problem !== null} data-testid={`database-save-${kind}`}>{t('common.save')}</Button>
            </div>
          )}
        </form>
      )}
    </div>
  )
}

/** How the file went that fills it, or that it still has to. */
function Filled({ service }: { service: SideServiceState }) {
  const { t, i18n } = useTranslation()
  const { filled, fill } = service
  if (service.status === 'filling' || service.status === 'starting') return null
  if (filled?.error && filled.path === fill) {
    return <p className="text-label-sm text-destructive wrap-anywhere" role="alert" data-testid={`database-filled-${service.kind}`}>{t('cloud.sideServices.filled.failed', { file: filled.path, why: filled.error })}</p>
  }
  if (waitsForEmptying(service)) return <p className="text-label-sm text-secondary wrap-anywhere">{t('cloud.sideServices.filled.later', { file: fill })}</p>
  if (!filled || filled.path !== fill) return null
  const at = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(filled.at))
  const seconds = new Intl.NumberFormat(i18n.language, { style: 'unit', unit: 'second', maximumFractionDigits: 1 }).format(Math.max(0.1, filled.ms / 1000))
  return <p className="text-label-sm text-tertiary wrap-anywhere" data-testid={`database-filled-${service.kind}`}>{t('cloud.sideServices.filled.done', { file: filled.path, at, seconds })}</p>
}

/** The last lines that the server and its filling printed, read again when its state changes. */
function Log({ kind, status, readLog }: { kind: SideServiceKind; status: SideServiceState['status'] } & Pick<WorkspaceDatabasesViewProps, 'readLog'>) {
  const { t } = useTranslation()
  const [read, setRead] = React.useState<{ lines: string[] } | { failed: string } | null>(null)
  const [again, setAgain] = React.useState(0)
  const box = React.useRef<HTMLPreElement>(null)
  React.useEffect(() => {
    let over = false
    readLog(kind).then((lines) => { if (!over) setRead({ lines }) }, (error: unknown) => { if (!over) setRead({ failed: words(error) }) })
    return () => { over = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `readLog` is another function with every drawing
  }, [kind, status, again])
  React.useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }) }, [read])
  return (
    <div className="space-y-1.5" data-testid={`database-log-${kind}`}>
      <div className="flex items-center gap-2">
        <span className="text-label-sm text-secondary">{t('cloud.sideServices.log.title')}</span>
        <Button size="sm" variant="ghost" type="button" onClick={() => setAgain((before) => before + 1)}>{t(read && 'failed' in read ? 'cloud.common.tryAgain' : 'common.refresh')}</Button>
      </div>
      {read === null ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none text-tertiary" aria-label={t('common.loading')} />
        : 'failed' in read ? <p className="text-label-sm text-destructive wrap-anywhere" role="alert">{read.failed}</p>
          : read.lines.length === 0 ? <p className="text-label-sm text-tertiary">{t('cloud.sideServices.log.none')}</p>
            : <pre ref={box} tabIndex={0} aria-label={t('cloud.sideServices.log.title')} className="max-h-56 overflow-auto rounded-md bg-fill-hover px-3 py-2 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere focus:outline-none focus-visible:ring-1 focus-visible:ring-accent">{read.lines.join('\n')}</pre>}
    </div>
  )
}
