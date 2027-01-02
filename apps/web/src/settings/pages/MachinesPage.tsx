/**
 * `/o/<slug>/settings/machines` (MCH-9, docs/cloud/own-machines.md): the machines that an organisation connected itself, on which its workspaces can run.
 * Owners and admins, behind `cloud.own_machines`.
 *
 * - **Pair a machine** makes a key and shows the commands with it (`PairMachine.tsx`); the card says by itself when the machine is there.
 * - The table: each machine with how it is, what lies on it, how busy it is, and Pause, Go on or Remove.
 * - Below it the machine that was chosen (`?machine=`), with everything else (`MachineDetails.tsx`).
 * - The pools with their rules (MCH-10, `PoolsCard.tsx`), beside the commands while a machine is paired. A change that keeps workspaces from starting names them first.
 *
 * The page reads again every three seconds while a machine is on its way in, and every twenty seconds otherwise.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Server } from 'lucide-react'
import type { Machine, MachinePool } from '@nexgile/platform-client'
import { slideThere } from '@nexgile/ui/reduced-motion'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { nameProps } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { LoadFailed } from '../components/LoadFailed'
import type { PagedListSnapshot } from '../components/paged-list'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsGuide } from '../components/SettingsGuide'
import { ListCount, ListEmpty } from '../components/SettingsList'
import { SettingsTableSkeleton } from '../components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { SettingsTable, type SettingsColumn as Column } from '../components/SettingsTable'
import { useLoaded } from '../components/use-loaded'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import type { SettingsProblem } from '../settings-errors'
import { useAffected } from './AffectedWorkspaces'
import { formatShortDateTime } from '../format'
import { EmptyMachineDialog, MachineDetails, RemoveMachineDialog } from './MachineDetails'
import { LoadBar } from './MachineLoad'
import {
  ACTIVE_REFRESH_MS, cardText, chosenOf, IDLE_REFRESH_MS, isOnItsWay, LOAD_KEYS, loadOf, machineProblem, matchesMachine, minutesLeft, pairedWith, SEARCH_FROM, SHOW_MACHINE,
  stateOf, systemText, waitingKeys, type Tone,
} from './machines-model'
import { PairMachine, type MadeKey } from './PairMachine'
import { PoolDialog } from './PoolDialog'
import { PoolsCard } from './PoolsCard'

const TONES: Record<Tone, string> = {
  good: 'bg-success-tint text-success',
  bad: 'bg-destructive-tint text-destructive',
  busy: 'bg-info-tint text-info',
  quiet: 'bg-fill-selected text-secondary',
}
const PILL = 'inline-block rounded-full px-2.5 py-0.5 text-caption font-medium'
const SMALL = 'min-h-8 px-3 pointer-coarse:min-h-11'

// On a phone each machine is a block: its name, its state, then the rest beside its own name
const TABLE_LAYOUT = [
  '[&_thead]:bg-sunken [&_tbody_tr:hover]:bg-fill-hover md:[&_td]:py-3',
  'max-md:[&_thead]:sr-only max-md:[&_tbody_tr]:grid max-md:[&_tbody_tr]:grid-cols-1 max-md:[&_tbody_tr]:gap-1.5 max-md:[&_tbody_tr]:p-3 max-md:[&_td]:p-0',
  'max-md:[&_td:empty]:hidden',
].join(' ')

/** Chooses a machine without leaving the page: the address names it, so that it can be sent to somebody. */
function chooseInAddress(id: string | null): void {
  const search = new URLSearchParams(window.location.search)
  if (id) search.set(SHOW_MACHINE, id)
  else search.delete(SHOW_MACHINE)
  window.history.replaceState(window.history.state, '', window.location.pathname + (search.size > 0 ? `?${search}` : ''))
}

export default function MachinesPage() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const locale = i18n.language || 'en'
  const address = new URLSearchParams(useShellSearch()).get(SHOW_MACHINE)
  const [picked, setPicked] = useState<string | null | undefined>(undefined)
  const [made, setMade] = useState<MadeKey | null>(null)
  const [isMaking, setMaking] = useState(false)
  const [busyWith, setBusyWith] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [removing, setRemoving] = useState<Machine | null>(null)
  const [withdrawing, setWithdrawing] = useState<string | null>(null)
  const [emptying, setEmptying] = useState<Machine | null>(null)
  const [pooling, setPooling] = useState<{ pool: MachinePool | null } | null>(null)
  const affected = useAffected()
  const list = useLoaded(`machines:${org.orgId}`, () => platform.call('machines.list', { params: { orgId: org.orgId } }))
  const answer = list.state.status === 'ready' ? list.state.data : null
  const items = answer?.items ?? []
  const poolNames = useMemo(() => new Map(answer?.pools.map((p) => [p.id, p.name])), [answer])
  usePeriodicRefresh(list.refresh, made !== null || items.some(isOnItsWay) ? ACTIVE_REFRESH_MS : IDLE_REFRESH_MS)
  const chosen = chosenOf(items, picked === undefined ? address : picked)
  const now = serverNow()

  const start = () => {
    setNotice(null)
    setProblem(null)
  }
  const choose = (id: string | null) => {
    setPicked(id)
    chooseInAddress(id)
  }
  /** What was changed is shown at once; the list follows with the next answer. */
  const put = (machine: Machine) => {
    if (answer) list.set({ ...answer, items: items.map((m) => (m.id === machine.id ? machine : m)) })
    list.refresh()
  }
  const change = async (machine: Machine, body: { name?: string; paused?: boolean; trustedOnly?: boolean; poolId?: string | null }) => {
    try {
      const changed = await affected.attempt((accepted) => platform.call('machines.update', { params: { orgId: org.orgId, machineId: machine.id }, body: { ...body, ...accepted } }))
      if (changed) put(changed.machine)
    } catch (error) {
      // somebody else changed or removed it meanwhile
      list.refresh()
      throw error
    }
  }
  const pause = async (machine: Machine, paused: boolean) => {
    if (busyWith) return
    start()
    setBusyWith(machine.id)
    try {
      await change(machine, { paused })
      setNotice(t(paused ? 'web.settings.machines.paused' : 'web.settings.machines.goesOn', { name: machine.name }))
    } catch (error) {
      setProblem(machineProblem(error))
    } finally {
      setBusyWith(null)
    }
  }
  const makeKey = async (again: MadeKey['again']) => {
    if (isMaking) return
    start()
    setMaking(true)
    try {
      const { key, info } = await platform.call('machines.keys.create', { params: { orgId: org.orgId }, body: again ? { machineId: again.id } : {} })
      setMade({ key, info, again })
    } catch (error) {
      setProblem(machineProblem(error))
    } finally {
      setMaking(false)
    }
  }

  const inline = (label: string) => <span className="text-tertiary md:hidden">{label}: </span>
  const columns: Column<Machine>[] = [
    {
      key: 'name',
      header: t('web.settings.machines.columnMachine'),
      // a long name may break anywhere, so without this the other columns leave it a few letters a line
      className: 'md:min-w-32',
      cell: (m) => {
        const card = cardText(m.facts, t, locale)
        return (
          <span className="flex min-w-0 flex-col items-start gap-1">
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <button
                type="button"
                aria-expanded={m.id === chosen?.id}
                className={`rounded-sm text-left font-semibold wrap-anywhere hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${m.id === chosen?.id ? 'text-accent' : ''}`}
                onClick={() => { start(); choose(m.id === chosen?.id ? null : m.id) }}
                data-machine-open={m.id}
                {...nameProps(m.name)}
              />
              {card && <span className="text-caption text-tertiary">{card}</span>}
            </span>
            {m.poolId && poolNames.has(m.poolId) && <span className="text-caption text-secondary wrap-anywhere" data-machine-in-pool={m.poolId}>{t('web.settings.machines.pools.inPool', { name: poolNames.get(m.poolId) })}</span>}
            {m.isolation === 'none' ? <span className={`${PILL} ${TONES.busy}`} data-machine-no-container="">{t('web.settings.machines.trustedNoContainer')}</span>
            : m.trustedOnly && !org.personal && <span className="text-caption text-info">{t('web.settings.machines.trustedOnly')}</span>}
          </span>
        )
      },
    },
    { key: 'system', header: t('web.settings.machines.columnSystem'), cell: (m) => <span title={m.systemVersion || undefined}>{inline(t('web.settings.machines.columnSystem'))}{systemText(m, t)}</span> },
    {
      key: 'state',
      header: t('web.settings.machines.columnState'),
      cell: (m) => {
        const { tone, key, values } = stateOf(m, now, locale)
        return (
          <span className="flex min-w-0 flex-col items-start gap-1">
            <span className={`${PILL} ${TONES[tone]}`} data-machine-state={tone}>{t(key, values)}</span>
            {(m.facts?.missingConsents?.length ?? 0) > 0 && (
              <button type="button" className="rounded-sm text-caption font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => { start(); choose(m.id) }} data-machine-screen-steps="">
                {t('web.settings.machines.screenSteps')}
              </button>
            )}
          </span>
        )
      },
    },
    { key: 'workspaces', header: t('web.settings.machines.columnWorkspaces'), cell: (m) => <span className="tabular-nums" title={t('web.settings.machines.running', { count: m.running })}>{inline(t('web.settings.machines.columnWorkspaces'))}{m.workspaces}</span> },
    {
      key: 'load',
      header: t('web.settings.machines.columnLoad'),
      cell: (m) => {
        const load = loadOf(m)
        return <LoadBar label={t('web.settings.machines.columnLoad')} text={load ? t(LOAD_KEYS[load.part], { percent: load.percent }) : t('web.settings.machines.load.unknown')} percent={load?.percent ?? null} />
      },
    },
    { key: 'version', header: t('web.settings.machines.columnVersion'), cell: (m) => <span className="tabular-nums">{inline(t('web.settings.machines.columnVersion'))}{m.version}</span> },
    {
      key: 'actions',
      header: <span className="sr-only">{t('web.settings.machines.columnActions')}</span>,
      className: 'md:text-end',
      cell: (m) => {
        if (m.state === 'paused') return <SecondaryButton className={SMALL} disabled={busyWith === m.id} aria-label={t('web.settings.machines.resumeName', { name: m.name })} onClick={() => void pause(m, false)} data-machine-resume="">{t('web.settings.machines.resume')}</SecondaryButton>
        if (m.state === 'away') return <SecondaryButton className={SMALL} aria-haspopup="dialog" aria-label={t('web.settings.machines.remove.name', { name: m.name })} onClick={() => { start(); setRemoving(m) }} data-machine-remove-row="">{t('web.settings.machines.remove.button')}</SecondaryButton>
        return <SecondaryButton className={SMALL} disabled={busyWith === m.id} aria-label={t('web.settings.machines.pauseName', { name: m.name })} onClick={() => void pause(m, true)} data-machine-pause="">{t('web.settings.machines.pause')}</SecondaryButton>
      },
    },
  ]
  const snapshot: PagedListSnapshot<Machine> = { status: 'ready', items, hasMore: false, loadingMore: false, error: null, page: null }
  // a pool is for machines: without one there is nothing to put into it
  const hasPools = items.length > 0 || (answer?.pools.length ?? 0) > 0
  const keys = answer ? waitingKeys(answer, made?.info.id ?? null) : []

  return (
    <SettingsColumn>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SettingsPageHeading title={t('web.settings.machines.heading')}>{t('web.settings.machines.description')} <SettingsGuide guide="workspace-machines" section="your-own-machines" /></SettingsPageHeading>
        {answer && (
          <PrimaryButton className="min-h-9 gap-2 max-sm:w-full" disabled={isMaking} onClick={() => void makeKey(null)} data-machine-pair="">
            <Plus aria-hidden="true" className="size-4" />
            {t('web.settings.machines.pair.title')}
          </PrimaryButton>
        )}
      </div>
      {notice && <Notice tone="info">{notice}</Notice>}
      <ProblemNotice problem={problem} />
      {answer && (made || hasPools) && (
        <div className={`grid min-w-0 grid-cols-1 items-start gap-6 ${made && hasPools ? 'xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]' : ''}`}>
          {made && (
            <PairMachine
              key={made.info.id}
              made={made}
              origin={window.location.origin}
              machine={pairedWith(answer, made.info.id)}
              newestVersion={answer.newestVersion}
              busy={isMaking}
              onAgain={() => void makeKey(made.again)}
              onClose={() => { setMade(null); list.refresh() }}
            />
          )}
          {hasPools && <PoolsCard pools={answer.pools} onNew={() => { start(); setPooling({ pool: null }) }} onOpen={(pool) => { start(); setPooling({ pool }) }} />}
        </div>
      )}
      <SettingsCard id="settings-machines" title={<>{t('web.settings.machines.list')}{answer && <ListCount count={items.length} />}</>} icon={Server}>
        {list.state.status === 'loading' && <SettingsTableSkeleton />}
        {list.state.status === 'error' && <LoadFailed error={list.state.error} onRetry={list.reload} name="machines" />}
        {answer && (
          <SettingsTable
            name="machines"
            caption={t('web.settings.machines.list')}
            columns={columns}
            snapshot={snapshot}
            rowKey={(m: Machine) => m.id}
            rowLabel={(m: Machine) => m.name}
            emptyText={<ListEmpty icon={Server} title={t('web.settings.machines.empty')}>{t('web.settings.machines.emptyHelp')}</ListEmpty>}
            onLoadMore={() => {}}
            onRetry={list.reload}
            {...(items.length >= SEARCH_FROM ? { filter: { label: t('web.settings.machines.search'), match: (m: Machine, text: string) => matchesMachine(m, text, poolNames.get(m.poolId ?? '')) } } : {})}
            className={TABLE_LAYOUT}
          />
        )}
        {items.some((m) => m.system !== 'linux') && <p className="text-label-sm text-secondary" data-machines-fit="">{t('web.settings.machines.onlyWhatFits')}</p>}
        {keys.length > 0 && (
          <section aria-labelledby="settings-machine-keys" className="flex min-w-0 flex-col gap-2">
            <h3 id="settings-machine-keys" className="text-label-sm font-semibold">{t('web.settings.machines.keys.title')}</h3>
            <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
              {keys.map((key) => {
                const again = key.machineId ? items.find((m) => m.id === key.machineId) : null
                return (
                  <li key={key.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-label-sm" data-machine-key={key.id}>
                    <span id={`machine-key-${key.id}`} className="min-w-0 flex-1 basis-60 wrap-anywhere">
                      {again ? t('web.settings.machines.keys.again', { name: again.name }) : t('web.settings.machines.keys.new')}
                      <span className="text-secondary"> · {[key.madeBy?.displayName, t('web.settings.machines.keys.ends', { count: Math.max(1, minutesLeft(key.expiresAt, now)) })].filter(Boolean).join(' · ')}</span>
                    </span>
                    <SecondaryButton className={SMALL} aria-describedby={`machine-key-${key.id}`} onClick={() => { start(); setWithdrawing(key.id) }} aria-haspopup="dialog" data-machine-key-withdraw="">{t('web.settings.machines.keys.withdraw')}</SecondaryButton>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
      </SettingsCard>
      {chosen && answer && (
        <MachineDetails
          key={chosen.id}
          machine={chosen}
          pools={answer.pools}
          newestVersion={answer.newestVersion}
          onChange={(body) => change(chosen, body)}
          onPairAgain={() => { void makeKey({ id: chosen.id, name: chosen.name }).then(() => window.scrollTo({ top: 0, behavior: slideThere() })) }}
          onEmpty={() => { start(); setEmptying(chosen) }}
          onRemove={() => { start(); setRemoving(chosen) }}
          onClose={() => choose(null)}
        />
      )}
      {removing && (
        <RemoveMachineDialog
          machine={removing}
          onClose={() => setRemoving(null)}
          onEmptyFirst={() => {
            setEmptying(removing)
            setRemoving(null)
          }}
          onRemoved={() => {
            setNotice(t('web.settings.machines.removed', { name: removing.name }))
            if (answer) list.set({ ...answer, items: items.filter((m) => m.id !== removing.id) })
            if (removing.id === chosen?.id) choose(null)
            setRemoving(null)
            list.refresh()
          }}
        />
      )}
      {emptying && (
        <EmptyMachineDialog
          machine={emptying}
          onClose={() => setEmptying(null)}
          onEmptied={(machine) => {
            setNotice(machine.emptiesAt ? t('web.settings.machines.empty.doneLater', { name: machine.name, when: formatShortDateTime(machine.emptiesAt, locale) ?? '' }) : t('web.settings.machines.empty.done', { name: machine.name }))
            put(machine)
            setEmptying(null)
          }}
        />
      )}
      {pooling && (
        <PoolDialog
          key={pooling.pool?.id ?? ''}
          pool={pooling.pool}
          onClose={() => setPooling(null)}
          onChanged={list.refresh}
          onSaved={(pool) => {
            setNotice(t(pool.machines === 0 ? 'web.settings.machines.pools.savedNoMachine' : 'web.settings.machines.pools.saved', { name: pool.name }))
            setPooling(null)
            list.refresh()
          }}
          onRemoved={(pool) => {
            setNotice(t('web.settings.machines.pools.removed', { name: pool.name }))
            setPooling(null)
            list.refresh()
          }}
        />
      )}
      {affected.dialog}
      {withdrawing && (
        <ConfirmDialog
          name="withdraw-machine-key"
          title={t('web.settings.machines.keys.withdrawTitle')}
          description={<p>{t('web.settings.machines.keys.withdrawText')}</p>}
          confirmLabel={t('web.settings.machines.keys.withdraw')}
          busyLabel={t('web.settings.machines.keys.withdrawing')}
          describe={machineProblem}
          onClose={() => setWithdrawing(null)}
          onConfirm={async () => {
            await platform.call('machines.keys.withdraw', { params: { orgId: org.orgId, keyId: withdrawing } }).catch((error: unknown) => {
              // it was used or ended in the meantime: then there is nothing left to withdraw
              if (!machineProblem(error).gone) throw error
            })
            setWithdrawing(null)
            list.refresh()
          }}
        />
      )}
    </SettingsColumn>
  )
}
