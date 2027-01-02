/**
 * One machine of an organisation (MCH-9), below the table: what an administrator should look at, what it has and how busy it is, the workspaces that lie on it,
 * who may have one there, and its name, its key and its end.
 */
import { useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Server } from 'lucide-react'
import type { Machine, MachineGraphicsCard, MachinePool, WorkspaceState } from '@nexgile/platform-client'
import { WORKSPACE_STATE_KEYS } from '../../cloud/agents/state-labels'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { useOrgPeople } from '../../specs/hooks/useOrgPeople'
import { PersonPicker } from '../../specs/components/PersonPicker'
import { nameProps } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ConfirmByTyping } from '../components/ConfirmByTyping'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsDialog } from '../components/SettingsDialog'
import { SettingsTableSkeleton } from '../components/SettingsLoading'
import { SettingsSwitch } from '../components/SettingsSwitch'
import { useLoaded } from '../components/use-loaded'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { formatDate, formatShortDateTime } from '../format'
import type { SettingsProblem } from '../settings-errors'
import { useToldApartInOrg } from '../told-apart-in-org'
import { adviceOf, diskText, EMPTY_IN_MINUTES, IDLE_REFRESH_MS, ISOLATION_KEYS, LOAD_KEYS, LOAD_PARTS, machineProblem, memoryText, SYSTEM_KEYS } from './machines-model'
import { LoadBar } from './MachineLoad'

/** Run on the machine by its administrator: nobody else can take its disks off it. */
const CLEAR_COMMAND = 'sudo nexgile-machine remove'
const SMALL = 'min-h-8 px-3 pointer-coarse:min-h-11'

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-caption text-tertiary">{name}</dt>
      <dd className="text-label-sm wrap-anywhere">{children}</dd>
    </div>
  )
}

/** Each card, and why no workspace gets it where that is so. The reason comes from the program on the machine, in English. */
export function GraphicsCards({ cards, locale }: { cards: readonly MachineGraphicsCard[]; locale: string }) {
  const { t } = useTranslation()
  return (
    <ul className="flex flex-col gap-1.5">
      {cards.map((card, at) => (
        <li key={at} data-machine-card={card.problem === null ? 'ready' : 'problem'}>
          {card.name}{card.memoryMiB > 0 && ` (${memoryText(card.memoryMiB, locale)})`}
          {card.problem !== null && <span className="block text-caption text-secondary">{t(card.problem ? 'web.settings.machines.fact.cardProblem' : 'web.settings.machines.fact.cardUnknown')}</span>}
          {card.problem && <span className="block font-mono text-caption wrap-anywhere text-secondary" lang="en" dir="ltr">{card.problem}</span>}
        </li>
      ))}
    </ul>
  )
}

function RenameDialog({ machine, onRename, onClose }: { machine: Machine; onRename(name: string): Promise<void>; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useState(machine.name)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const isReady = name.trim() !== '' && name.trim() !== machine.name && !busy
  const save = async () => {
    if (!isReady) return
    setBusy(true)
    setProblem(null)
    try {
      await onRename(name.trim())
    } catch (error) {
      setProblem(machineProblem(error))
      setBusy(false)
    }
  }
  return (
    <SettingsDialog
      name="rename-machine"
      title={t('web.settings.machines.rename.title', { name: machine.name })}
      description={<p>{t('web.settings.machines.rename.text')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={!isReady}>{t('common.save')}</PrimaryButton></>}
    >
      <TextField id={`${id}-name`} label={t('web.settings.machines.rename.label')} value={name} maxLength={100} disabled={busy} autoComplete="off" spellCheck={false} onChange={(event) => { setName(event.target.value); setProblem(null) }} />
      <ProblemNotice problem={problem} inline />
    </SettingsDialog>
  )
}

/** Who may have a workspace there, while it is for trusted people only. Owners and admins always may, so they need no line. */
function TrustedPeople({ machineId, people: trusted, onChanged }: { machineId: string; people: ReadonlyArray<{ userId: string; displayName: string | null }>; onChanged(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const members = useOrgPeople(platform, org.orgId)
  const people = useToldApartInOrg(org.orgId, trusted)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const listed = useMemo(() => new Set(people.map((p) => p.userId)), [people])
  const run = async (act: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setProblem(null)
    try {
      await act()
      onChanged()
      return true
    } catch (error) {
      setProblem(machineProblem(error))
      return false
    } finally {
      setBusy(false)
    }
  }
  const params = (userId: string) => ({ params: { orgId: org.orgId, machineId, userId } })
  return (
    <div className="flex min-w-0 flex-col gap-3" data-machine-people="">
      {people.length === 0 ? <p className="text-label-sm text-secondary">{t('web.settings.machines.people.none')}</p> : (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
          {people.map((person) => {
            const name = person.displayName ?? t('web.settings.machines.people.unnamed')
            return (
              <li key={person.userId} className="flex min-w-0 items-center justify-between gap-3 px-3 py-2 text-label-sm" data-machine-person={person.userId}>
                <span className="min-w-0 wrap-anywhere" {...nameProps(name)} />
                <SecondaryButton className={SMALL} disabled={busy} aria-label={t('web.settings.machines.people.removeName', { name })} onClick={() => void run(() => platform.call('machines.people.remove', params(person.userId)))}>{t('web.settings.machines.people.remove')}</SecondaryButton>
              </li>
            )
          })}
        </ul>
      )}
      <PersonPicker people={members} exclude={listed} busy={busy} label={t('web.settings.machines.people.label')} addLabel={t('web.settings.machines.people.add')} onAdd={(person) => run(() => platform.call('machines.people.add', params(person.userId)))} />
      <ProblemNotice problem={problem} inline />
    </div>
  )
}

/** What becomes of a machine that is removed, and of what lies on it. Whoever works there is not told before, so a machine that somebody uses is better emptied first. */
export function RemoveMachineDialog({ machine, onRemoved, onEmptyFirst, onClose }: { machine: Machine; onRemoved(): void; onEmptyFirst(): void; onClose(): void }) {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  return (
    <ConfirmByTyping
      name="remove-machine"
      title={t('web.settings.machines.remove.title', { name: machine.name })}
      description={
        <>
          <p>{t('web.settings.machines.remove.text')}</p>
          {machine.workspaces > 0 && <p className="font-medium text-destructive" data-machine-remove-workspaces={machine.workspaces}>{t('web.settings.machines.remove.workspaces', { count: machine.workspaces })}</p>}
          {machine.emptiesAt ? <p data-machine-remove-until="">{t('web.settings.machines.remove.until', { when: formatShortDateTime(machine.emptiesAt, i18n.language || 'en') ?? '' })}</p> : machine.running > 0 && !machine.emptiedAt && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5" data-machine-remove-first="">
              <p className="min-w-0 flex-1 basis-60">{t('web.settings.machines.remove.first')}</p>
              <SecondaryButton className={SMALL} onClick={onEmptyFirst} data-machine-empty-first="">{t('web.settings.machines.remove.emptyFirst')}</SecondaryButton>
            </div>
          )}
          <p>{t('web.settings.machines.remove.stays')} <code className="font-mono">{CLEAR_COMMAND}</code></p>
        </>
      }
      expected={machine.name}
      typeLabel={t('web.settings.machines.remove.type')}
      confirmLabel={t('web.settings.machines.remove.confirm')}
      busyLabel={t('web.settings.machines.remove.busy')}
      describe={machineProblem}
      onClose={onClose}
      onConfirm={async (typed) => {
        await platform.call('machines.remove', { params: { orgId: org.orgId, machineId: machine.id }, body: { confirmName: typed } })
        onRemoved()
      }}
    />
  )
}

/** Before a machine is repaired, switched off or removed. Whoever works there gets time to push, unless the administrator cannot wait. */
export function EmptyMachineDialog({ machine, onEmptied, onClose }: { machine: Machine; onEmptied(machine: Machine): void; onClose(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const isUsed = machine.running > 0
  const [minutes, setMinutes] = useState<number>(isUsed ? EMPTY_IN_MINUTES[0] : 0)
  return (
    <ConfirmDialog
      name="empty-machine"
      title={t('web.settings.machines.empty.title', { name: machine.name })}
      description={
        <>
          {isUsed && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-when`} className="font-semibold">{t('web.settings.machines.empty.when')}</label>
              <select
                id={`${id}-when`}
                value={minutes}
                aria-describedby={`${id}-when-text`}
                className="min-h-9 w-full max-w-sm rounded-md border border-control bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11"
                onChange={(event) => setMinutes(Number(event.target.value))}
                data-machine-empty-when=""
              >
                {EMPTY_IN_MINUTES.map((one) => <option key={one} value={one}>{one === 0 ? t('web.settings.machines.empty.now') : t('web.settings.machines.empty.minutes', { count: one })}</option>)}
              </select>
            </div>
          )}
          <p id={`${id}-when-text`} aria-live="polite" data-machine-empty-running={machine.running}>
            {!isUsed ? t('web.settings.machines.empty.nothingRuns') : t(minutes === 0 ? 'web.settings.machines.empty.runs' : 'web.settings.machines.empty.later', { count: machine.running })}
          </p>
          <p>{t('web.settings.machines.empty.text')}</p>
        </>
      }
      confirmLabel={t('web.settings.machines.empty.button')}
      busyLabel={t('web.settings.machines.empty.busy')}
      describe={machineProblem}
      onClose={onClose}
      onConfirm={async () => onEmptied((await platform.call('machines.empty', { params: { orgId: org.orgId, machineId: machine.id }, body: { inMinutes: minutes } })).machine)}
    />
  )
}

export function MachineDetails({ machine, pools, newestVersion, onChange, onPairAgain, onEmpty, onRemove, onClose }: {
  machine: Machine
  pools: readonly MachinePool[]
  newestVersion: string | null
  /** Changes it; rejects with the refusal. */
  onChange(change: { name?: string; paused?: boolean; trustedOnly?: boolean; poolId?: string | null }): Promise<void>
  onPairAgain(): void
  onEmpty(): void
  onRemove(): void
  onClose(): void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const org = useCurrentOrg()
  const id = useId()
  const [renaming, setRenaming] = useState(false)
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const details = useLoaded(`machine:${org.orgId}:${machine.id}`, () => platform.call('machines.get', { params: { orgId: org.orgId, machineId: machine.id } }))
  usePeriodicRefresh(details.refresh, IDLE_REFRESH_MS)
  const { facts } = machine
  const more = useToldApartInOrg(org.orgId, details.state.status === 'ready' ? details.state.data : null)
  const load = machine.awaySince ? null : machine.load

  const set = async (change: { trustedOnly: boolean } | { poolId: string | null }) => {
    setBusy(true)
    setProblem(null)
    try {
      await onChange(change)
    } catch (error) {
      setProblem(machineProblem(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsCard
      id="settings-machine"
      icon={Server}
      title={<span {...nameProps(machine.name, Number.POSITIVE_INFINITY)} />}
      subtitle={[t(SYSTEM_KEYS[machine.system]), machine.systemVersion, ...(facts?.tools ?? [])].filter(Boolean).join(' · ')}
      toolbar={
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryButton className={SMALL} onClick={() => setRenaming(true)} data-machine-rename="">{t('web.settings.machines.rename.button')}</SecondaryButton>
          <SecondaryButton className={SMALL} onClick={onPairAgain} data-machine-pair-again="">{t('web.settings.machines.pairAgain')}</SecondaryButton>
          {!machine.emptiedAt && <SecondaryButton className={SMALL} onClick={onEmpty} aria-haspopup="dialog" data-machine-empty="">{t('web.settings.machines.empty.short')}</SecondaryButton>}
          <DangerButton className={SMALL} onClick={onRemove} aria-haspopup="dialog" data-machine-remove="">{t('web.settings.machines.remove.button')}</DangerButton>
          <SecondaryButton className={SMALL} onClick={onClose} data-machine-close="">{t('web.settings.machines.closeDetails')}</SecondaryButton>
        </div>
      }
    >
      {adviceOf(machine, newestVersion, locale).map((one) => (
        <div key={one.id} data-machine-advice={one.id}>
          <Notice tone={one.tone === 'bad' ? 'error' : 'info'}>
            {t(one.key, one.values)}
            {one.problem && <span className="mt-1 block font-mono text-caption wrap-anywhere" lang="en" dir="ltr">{one.problem}</span>}
          </Notice>
        </div>
      ))}
      <ProblemNotice problem={problem} />
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 @2xl:grid-cols-4">
        {facts && (
          <>
            <Fact name={t('web.settings.machines.fact.processors')}>{facts.processors} · {facts.architecture === 'arm64' ? 'ARM64' : 'x86-64'}</Fact>
            <Fact name={t('web.settings.machines.fact.memory')}>{memoryText(facts.memoryMiB, locale)}</Fact>
            <Fact name={t('web.settings.machines.fact.disk')}>{diskText(facts.diskGiB, locale)}{load && <> · {t('web.settings.machines.fact.free', { size: diskText(load.diskFreeGiB, locale) })}</>}</Fact>
            <Fact name={t('web.settings.machines.fact.graphicsCards')}>{facts.graphicsCards.length === 0 ? t('web.settings.machines.fact.none') : <GraphicsCards cards={facts.graphicsCards} locale={locale} />}</Fact>
          </>
        )}
        <Fact name={t('web.settings.machines.fact.isolation')}>{t(ISOLATION_KEYS[machine.isolation])}</Fact>
        <Fact name={t('web.settings.machines.fact.labels')}>{machine.labels.length === 0 ? t('web.settings.machines.fact.none') : machine.labels.join(', ')}</Fact>
        <Fact name={t('web.settings.machines.columnVersion')}>{machine.version}</Fact>
        <Fact name={t('web.settings.machines.fact.paired')}>{[formatDate(machine.pairedAt, locale), machine.pairedBy?.displayName].filter(Boolean).join(' · ')}</Fact>
      </dl>
      {load && (
        <div className="grid grid-cols-1 gap-x-6 gap-y-3 @md:grid-cols-3">
          {LOAD_PARTS.map((part) => (
            <div key={part} className="flex min-w-0 flex-col gap-1">
              <span className="text-label-sm tabular-nums">{t(LOAD_KEYS[part], { percent: load[part] })}</span>
              <LoadBar label={t('web.settings.machines.columnLoad')} text={t(LOAD_KEYS[part], { percent: load[part] })} percent={load[part]} wide />
            </div>
          ))}
        </div>
      )}
      {pools.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-pool`} className="text-label-sm font-semibold">{t('web.settings.machines.pools.columnPool')}</label>
          <select
            id={`${id}-pool`}
            value={machine.poolId ?? ''}
            disabled={isBusy}
            aria-describedby={`${id}-pool-hint`}
            className="min-h-9 w-full max-w-sm rounded-md border border-control bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11"
            onChange={(event) => void set({ poolId: event.target.value || null })}
            data-machine-pool-choice=""
          >
            <option value="">{t('web.settings.machines.pools.noPool')}</option>
            {pools.map((pool) => <option key={pool.id} value={pool.id}>{pool.name}</option>)}
          </select>
          <p id={`${id}-pool-hint`} className="text-label-sm text-secondary">{t('web.settings.machines.pools.machineHint')}</p>
        </div>
      )}
      <section aria-labelledby={`${id}-workspaces`} className="flex min-w-0 flex-col gap-2">
        <h3 id={`${id}-workspaces`} className="text-label-sm font-semibold">{t('web.settings.machines.workspaces.title')}</h3>
        {details.state.status === 'loading' && <SettingsTableSkeleton />}
        {details.state.status === 'error' && <LoadFailed error={details.state.error} onRetry={details.reload} name="machine" />}
        {more && more.workspaces.length === 0 && <p className="text-label-sm text-secondary">{t('web.settings.machines.workspaces.none')}</p>}
        {more && more.workspaces.length > 0 && (
          <ul className="flex max-h-80 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border" data-machine-workspaces={more.workspaces.length}>
            {more.workspaces.map((ws) => (
              <li key={ws.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-label-sm">
                <span className="min-w-0 flex-1 basis-40 font-medium wrap-anywhere" {...nameProps(ws.name)} />
                {ws.owner.displayName && <span className="text-secondary wrap-anywhere" {...nameProps(ws.owner.displayName)} />}
                <span className="text-secondary">{t(WORKSPACE_STATE_KEYS[ws.state as WorkspaceState])}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {!org.personal && (
        <section aria-labelledby={`${id}-people`} className="flex min-w-0 flex-col gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <SettingsSwitch id={`${id}-trusted`} checked={machine.trustedOnly} disabled={isBusy || machine.isolation === 'none'} aria-describedby={`${id}-trusted-hint`} onChange={(event) => void set({ trustedOnly: event.target.checked })} data-machine-trusted="" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <h3 id={`${id}-people`} className="text-label-sm font-semibold"><label htmlFor={`${id}-trusted`}>{t('web.settings.machines.people.title')}</label></h3>
              <p id={`${id}-trusted-hint`} className="text-label-sm text-secondary">{t(machine.isolation === 'none' ? 'web.settings.machines.people.noContainer' : 'web.settings.machines.people.hint')}</p>
            </div>
          </div>
          {machine.trustedOnly && more && <TrustedPeople machineId={machine.id} people={more.people} onChanged={details.refresh} />}
        </section>
      )}
      {renaming && <RenameDialog machine={machine} onClose={() => setRenaming(false)} onRename={async (name) => { await onChange({ name }); setRenaming(false) }} />}
    </SettingsCard>
  )
}
