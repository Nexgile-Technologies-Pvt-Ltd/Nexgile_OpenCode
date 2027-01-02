/**
 * MCH-5: Docker and the system packages of the cloud workspace, below the Environment of a workstream's settings
 * (docs/cloud/docker-in-a-workspace.md). All workstreams of a workspace share them; only the sign-in to registries is the workstream's,
 * one of its secrets. Nothing is drawn on the desktop, by a runner from before, and while the organisation has neither. Who may
 * not change the workspace reads it.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, KeyRound, Loader2, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useMarkdownLinks } from '@nexgile/ui'
import { hasContainers, RPC_CHANNELS, type ContainersState, type SystemPackagesState, type WorkspaceMachineState } from '@nexgile/shared/protocol'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { Info_Section } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { confirmDialog } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { hostOffersMethod, useRoleAllows } from '@/host'
import { confirmDelete } from '@/lib/confirm-delete'
import { machineBytes, newSignIn, REGISTRY_SECRET, registrySecret, showsMachine, signInProblem, typedPackages, type RegistrySignIn, type SignInProblem } from './workspace-docker'
import { unlessTypedOn, useUnchangedSince } from '@/hooks/useTypedOn'

const FIELDS = { registry: 'cloud.docker.registry.address', user: 'cloud.docker.registry.user', token: 'cloud.docker.registry.token' } as const
const PROBLEMS: Record<SignInProblem, string> = {
  registry: 'cloud.docker.registry.problem.address',
  user: 'cloud.docker.registry.problem.user',
  token: 'cloud.docker.registry.problem.token',
  twice: 'cloud.docker.registry.problem.twice',
}

const words = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** The state as the workspace's runner says it; null until it did, and where there is none. */
function useWorkspaceMachine(): [WorkspaceMachineState | null, (state: WorkspaceMachineState) => void] {
  const [state, setState] = React.useState<WorkspaceMachineState | null>(null)
  React.useEffect(() => {
    if (!hostOffersMethod('containers.state')) return
    const { containers, onReconnected } = window.electronAPI
    let over = false
    let pushed = 0
    const read = () => {
      const before = pushed
      // A runner from before answers no such call
      void containers.state().then((next) => { if (!over && before === pushed) setState(next) }, () => {})
    }
    const offState = containers.onStateChanged((next) => { pushed++; setState(next) })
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

/** `onLeave`: closes the window that it stands in, when a port opens in the Browser panel behind it. */
export function WorkspaceDockerSection({ workspaceId, project, onLeave }: { workspaceId: string; project: LoadedProject; onLeave?: () => void }) {
  const { t } = useTranslation()
  const { onUrlClick } = useMarkdownLinks()
  const [state, setState] = useWorkspaceMachine()
  const [busy, setBusy] = React.useState(false)
  const mayEdit = useRoleAllows(RPC_CHANNELS.containers.SET_ON)
  if (!showsMachine(state)) return null

  /** Resolves true when it worked. */
  const run = async (act: () => Promise<WorkspaceMachineState>, done?: string): Promise<boolean> => {
    setBusy(true)
    try {
      setState(await act())
      if (done) toast.success(done)
      return true
    } catch (error) {
      toast.error(t('cloud.docker.failed'), { description: words(error) })
      return false
    } finally {
      setBusy(false)
    }
  }
  const ask = (title: string, description: string, confirmLabel: string) => confirmDialog({ title, description, confirmLabel, destructive: true })
  const { containers } = window.electronAPI
  return (
    <WorkspaceDockerView
      state={state}
      mayEdit={mayEdit}
      busy={busy}
      onPort={onUrlClick && ((port, newWindow) => { onLeave?.(); onUrlClick(`http://localhost:${port}`, newWindow) })}
      onSwitch={(isOn) => void run(() => containers.setOn(isOn))}
      onReset={async () => { if (await ask(t('cloud.docker.reset.title'), t('cloud.docker.reset.text'), t('cloud.docker.reset.button'))) await run(() => containers.reset(), t('cloud.docker.reset.done')) }}
      onAdd={(names) => run(() => containers.addPackages(names), t('cloud.docker.packages.added', { count: names.length }))}
      onRemove={async (name) => { if (await ask(t('cloud.docker.packages.removeTitle', { name }), t('cloud.docker.packages.removeText'), t('common.remove'))) await run(() => containers.removePackages([name])) }}
      onResetPackages={async () => { if (await ask(t('cloud.docker.resetPackages.title'), t('cloud.docker.resetPackages.text'), t('cloud.docker.resetPackages.button'))) await run(() => containers.resetPackages(), t('cloud.docker.resetPackages.done')) }}
      registries={hasContainers(state.docker.status) && mayEdit ? <RegistrySignIns workspaceId={workspaceId} project={project} /> : null}
    />
  )
}

export interface WorkspaceDockerViewProps {
  state: WorkspaceMachineState
  mayEdit: boolean
  busy: boolean
  /** Opens a container's port in the Browser panel; undefined where there is none. */
  onPort?: (port: number, newWindow: boolean) => void
  onSwitch(isOn: boolean): void
  onReset(): void
  /** Resolves true when they are installed. */
  onAdd(names: string[]): Promise<boolean>
  onRemove(name: string): void
  onResetPackages(): void
  registries?: React.ReactNode
}

export function WorkspaceDockerView(props: WorkspaceDockerViewProps) {
  const { t } = useTranslation()
  const { docker, packages } = props.state
  return (
    <Info_Section title={t('cloud.docker.title')} description={t('cloud.docker.hint')}>
      <div className="divide-y divide-separator" data-testid="workspace-docker">
        {docker.status !== 'off' && <Docker docker={docker} {...props} />}
        {props.registries}
        {packages.status !== 'off' && <Packages packages={packages} {...props} />}
      </div>
    </Info_Section>
  )
}

const ROW = 'space-y-2 px-3.5 py-3.5'

function Docker({ docker, mayEdit, busy, onSwitch, onReset, onPort }: WorkspaceDockerViewProps & { docker: ContainersState }) {
  const { t, i18n } = useTranslation()
  const id = React.useId()
  const isUsable = hasContainers(docker.status)
  const size = (bytes: number) => machineBytes(bytes, i18n.language)
  return (
    <div className={ROW} data-testid="docker" data-status={docker.status}>
      <div className="flex items-center gap-3">
        <div id={`${id}-title`} className="min-w-0 flex-1 text-label font-medium text-foreground">{t('cloud.docker.docker')}</div>
        {(isUsable || docker.status === 'turned-off') && (
          <Switch checked={isUsable} disabled={busy || !mayEdit} onCheckedChange={onSwitch} aria-labelledby={`${id}-title`} aria-describedby={`${id}-limits`} />
        )}
      </div>
      {docker.reason ? (
        <p id={`${id}-limits`} className={docker.status === 'failed' ? 'text-label-sm text-destructive' : 'text-label-sm text-secondary'} role={docker.status === 'failed' ? 'alert' : undefined}>{docker.reason}</p>
      ) : null}
      {isUsable && (
        <>
          <p id={docker.reason ? undefined : `${id}-limits`} className="text-label-sm text-secondary">
            {t('cloud.docker.limits', { used: size(docker.diskBytes), disk: size(docker.diskGb * 1024 ** 3), memory: size(docker.memoryMb * 1024 ** 2) })}
          </p>
          <p className="flex items-center gap-1.5 text-label-sm text-secondary" role="status">
            {docker.status === 'starting' ? <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden /> : <span className={docker.status === 'running' ? 'size-2 shrink-0 rounded-full bg-success' : 'size-2 shrink-0 rounded-full bg-fill-selected'} aria-hidden />}
            {docker.status === 'running'
              ? t('cloud.docker.running', { count: docker.containers ?? 0, memory: size(docker.memoryBytes ?? 0) })
              : t(docker.status === 'starting' ? 'cloud.docker.starting' : 'cloud.docker.ready')}
          </p>
          {docker.ports.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label={t('cloud.docker.ports')}>
              {docker.ports.map((port) => (
                <li key={port}>
                  {onPort ? (
                    <Button size="sm" variant="secondary" onClick={(event) => onPort(port, event.ctrlKey || event.metaKey)} aria-label={t('cloud.docker.openPort', { port })} data-testid={`docker-port-${port}`}>
                      <span className="font-mono">localhost:{port}</span>
                      <ExternalLink className="size-3.5" />
                    </Button>
                  ) : (
                    <span className="font-mono text-label-sm">localhost:{port}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {mayEdit && docker.diskBytes > 0 && (isUsable || docker.status === 'turned-off') && (
        <Button size="sm" variant="ghost" disabled={busy} onClick={onReset} data-testid="docker-reset"><Trash2 className="size-3.5" />{t('cloud.docker.reset.button')}</Button>
      )}
    </div>
  )
}

function Packages({ packages, mayEdit, busy, onAdd, onRemove, onResetPackages }: WorkspaceDockerViewProps & { packages: SystemPackagesState }) {
  const { t, i18n } = useTranslation()
  const id = React.useId()
  const [text, setText] = React.useState('')
  const typed = typedPackages(text)
  const isWorking = packages.status === 'working'
  const canChange = mayEdit && packages.status !== 'unsupported'
  const problem = typed.wrong !== undefined ? t('cloud.docker.packages.wrong', { name: typed.wrong.slice(0, 60) }) : typed.tooMany ? t('cloud.docker.packages.tooMany') : null
  const add = async () => {
    if (busy || isWorking || problem || typed.names.length === 0) return
    if (await onAdd(typed.names)) setText(unlessTypedOn(text, ''))
  }
  return (
    <div className={ROW} data-testid="system-packages" data-status={packages.status}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-label font-medium text-foreground">{t('cloud.docker.packages.title')}</span>
        {packages.bytes > 0 && <span className="text-label-sm text-tertiary">{t('cloud.docker.packages.size', { size: machineBytes(packages.bytes, i18n.language) })}</span>}
      </div>
      <p className="text-label-sm text-tertiary">{t('cloud.docker.packages.hint')}</p>
      {packages.reason && <p className="text-label-sm text-secondary wrap-anywhere" role="status">{packages.reason}</p>}
      {packages.names.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={t('cloud.docker.packages.title')}>
          {packages.names.map((name) => (
            <li key={name} className="flex max-w-full items-center rounded-md bg-fill-hover pl-2">
              <span className="min-w-0 truncate py-1 pr-2 font-mono text-label-sm">{name}</span>
              {canChange && <IconButton size="sm" disabled={busy || isWorking} aria-label={t('cloud.docker.packages.remove', { name })} icon={<Trash2 className="size-3.5" />} onClick={() => onRemove(name)} />}
            </li>
          ))}
        </ul>
      ) : (
        packages.status === 'ready' && <p className="text-label-sm text-secondary">{t('cloud.docker.packages.none')}</p>
      )}
      {isWorking && (
        <p className="flex items-center gap-1.5 text-label-sm text-secondary" role="status" data-testid="system-packages-working">
          <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />
          <span className="min-w-0 truncate font-mono">{packages.working ?? t('cloud.docker.packages.working')}</span>
        </p>
      )}
      {canChange && (
        <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); void add() }}>
          <Input
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="libvips-dev postgresql-client"
            aria-label={t('cloud.docker.packages.names')}
            aria-invalid={problem !== null}
            aria-describedby={problem === null ? undefined : `${id}-problem`}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="min-w-48 flex-1 font-mono"
          />
          <Button type="submit" variant="secondary" disabled={busy || isWorking || problem !== null || typed.names.length === 0}><Plus className="size-3.5" />{t('cloud.docker.packages.add')}</Button>
          {packages.names.length > 0 && <Button variant="ghost" type="button" disabled={busy || isWorking} onClick={onResetPackages}>{t('cloud.docker.resetPackages.button')}</Button>}
        </form>
      )}
      {problem && <p id={`${id}-problem`} className="text-label-sm text-destructive">{problem}</p>}
    </div>
  )
}

/** The sign-in to private registries: one secret of the workstream, which nobody can read again. So the form writes all of them at once. */
function RegistrySignIns({ workspaceId, project }: { workspaceId: string; project: LoadedProject }) {
  const { t } = useTranslation()
  const slug = project.config.slug
  const isStored = (project.config.environment?.secretNames ?? []).includes(REGISTRY_SECRET)
  const id = React.useId()
  const [lines, setLines] = React.useState<RegistrySignIn[] | null>(null)
  const [tried, setTried] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const close = () => { setLines(null); setTried(false) }
  const change = (key: string, patch: Partial<RegistrySignIn>) => setLines((all) => all && all.map((line) => (line.key === key ? { ...line, ...patch } : line)))

  const linesSince = useUnchangedSince(lines)
  const save = async () => {
    setTried(true)
    if (busy || !lines || lines.some((line) => signInProblem(line, lines))) return
    setBusy(true)
    const areLinesOfThen = linesSince()
    try {
      await window.electronAPI.setProjectSecret(workspaceId, slug, REGISTRY_SECRET, registrySecret(lines))
      toast.success(t('cloud.docker.registry.saved'))
      if (areLinesOfThen()) close()
    } catch (error) {
      toast.error(t('cloud.docker.failed'), { description: words(error) })
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    if (!await confirmDelete('secret', REGISTRY_SECRET)) return
    try {
      await window.electronAPI.deleteProjectSecret(workspaceId, slug, REGISTRY_SECRET)
    } catch (error) {
      toast.error(t('cloud.docker.failed'), { description: words(error) })
    }
  }

  return (
    <div className={ROW} data-testid="docker-registries">
      <div className="text-label font-medium text-foreground">{t('cloud.docker.registry.title')}</div>
      <p className="text-label-sm text-tertiary">{t('cloud.docker.registry.hint')}</p>
      {isStored && (
        <div className="flex min-h-control items-center gap-2" data-testid="docker-registries-stored">
          <KeyRound className="size-3.5 shrink-0 text-tertiary" aria-hidden />
          <span className="min-w-0 flex-1 truncate font-mono text-label">{REGISTRY_SECRET}</span>
          <span className="text-label-sm text-tertiary">{t('projectEnvironment.secretStored')}</span>
          <IconButton size="sm" aria-label={t('cloud.docker.registry.remove')} icon={<Trash2 className="size-3.5" />} onClick={() => void remove()} />
        </div>
      )}
      {!lines && <Button size="sm" variant="ghost" onClick={() => setLines([newSignIn()])}><Plus className="size-3.5" />{t(isStored ? 'cloud.docker.registry.replace' : 'cloud.docker.registry.add')}</Button>}
      {lines && (
        <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void save() }}>
          {isStored && <p className="text-label-sm text-secondary">{t('cloud.docker.registry.replaces')}</p>}
          {lines.map((line, index) => {
            const problem = tried ? signInProblem(line, lines) : null
            const field = (name: 'registry' | 'user' | 'token', placeholder: string) => {
              const isWrong = problem === name || (name === 'registry' && problem === 'twice')
              return <Input
                value={line[name]}
                type={name === 'token' ? 'password' : 'text'}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false} {...(name === 'token' && KEY_FIELD)}
                autoFocus={name === 'registry' && index === lines.length - 1}
                onChange={(event) => change(line.key, { [name]: event.target.value })}
                placeholder={placeholder}
                aria-label={t(FIELDS[name], { index: index + 1 })}
                aria-invalid={isWrong}
                aria-describedby={isWrong ? `${id}-${line.key}-problem` : undefined}
                className="min-w-32 flex-1"
              />
            }
            return (
              <div key={line.key}>
                <div className="flex flex-wrap items-center gap-2">
                  {field('registry', 'ghcr.io')}
                  {field('user', t('cloud.docker.registry.userPlaceholder'))}
                  {field('token', t('cloud.docker.registry.tokenPlaceholder'))}
                  {lines.length > 1 && <IconButton size="sm" aria-label={t('cloud.docker.registry.removeLine', { index: index + 1 })} icon={<Trash2 className="size-3.5" />} onClick={() => setLines(lines.filter((other) => other !== line))} />}
                </div>
                {problem && <p id={`${id}-${line.key}-problem`} className="mt-1 text-label-sm text-destructive" role="alert">{t(PROBLEMS[problem])}</p>}
              </div>
            )
          })}
          <div className="flex flex-wrap items-center gap-2">
            {lines.length < 10 && <Button size="sm" variant="ghost" onClick={() => setLines([...lines, newSignIn()])}><Plus className="size-3.5" />{t('cloud.docker.registry.another')}</Button>}
            <span className="grow" />
            <Button size="sm" variant="ghost" onClick={close}>{t('common.cancel')}</Button>
            <Button size="sm" variant="primary" type="submit" disabled={busy}>{t('cloud.docker.registry.save')}</Button>
          </div>
        </form>
      )}
    </div>
  )
}
