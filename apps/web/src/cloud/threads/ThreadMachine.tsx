/**
 * MCH-1: the machine of a thread on the thread's pane (`HostThreadMachines`): above its chat its size, what of it is in use, how soon it was ready and what it
 * cost so far, or why it does not run; at the end of the pane what becomes of it when the thread is over, with **Keep it**.
 *
 * Nothing is drawn for a thread without a machine of its own, and nothing is read while the switch `cloud.thread_machines` is off.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Cpu, Monitor } from 'lucide-react'
import type { ThreadMachine } from '@nexgile/platform-client'
import type { HostThreadMachines, HostThreadScreen } from '@/host/types'
import { SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { useSetFlag } from '../../shell/flags'
import { agentsProblem, type AgentsProblem } from '../agents/agents-errors'
import { WhoIsBusyDialog } from '../line/WhoIsBusy'
import { costWords, endWords, metersOf, readyWords, sizeWords, spokenPlace, stateWords } from './machine-words'
import { createMachinesStore, useThreadMachine, type MachinesClient, type MachinesStore, type ThreadMachineNow } from './machines-store'

const SMALL = 'min-h-7 shrink-0 px-2.5 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11'

interface Acts {
  isBusy: boolean
  problem: AgentsProblem | null
  press(act: () => Promise<void>): void
}

function useActs(): Acts {
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState<AgentsProblem | null>(null)
  const press = async (act: () => Promise<void>) => {
    if (isBusy) return
    setBusy(true)
    setProblem(null)
    try {
      await act()
    } catch (error) {
      const why = agentsProblem(error)
      if (!why.silent) setProblem(why)
    } finally {
      setBusy(false)
    }
  }
  return { isBusy, problem, press: (act) => void press(act) }
}

function Problem({ acts }: { acts: Acts }) {
  const { t } = useTranslation()
  return acts.problem && <p role="alert" className="basis-full wrap-anywhere text-destructive" data-thread-machine-refused="">{t(acts.problem.key, acts.problem.values)}</p>
}

/** The machine did not start, or sleeps: whoever may change it starts it again here. It goes on by itself while it is tried again. */
const canStart = (m: ThreadMachine): boolean => m.canChange && m.overAt === null && (m.state === 'failed' || (m.state === 'stopped' && m.problem !== null))

export function MachineCard({ now: { machine, load }, store, onWho, screen }: { now: ThreadMachineNow; store: MachinesStore; onWho?: () => void; screen?: HostThreadScreen }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const acts = useActs()
  if (!machine) return null
  const state = stateWords(machine, t, locale)
  const meters = machine.state === 'running' && load ? metersOf(load, t, locale) : []
  const facts = [readyWords(machine, t, locale), costWords(machine, t, locale)]
  const isFailed = machine.problem !== null && machine.state !== 'waiting'
  return (
    <section aria-labelledby={`${id}-title`} className="@container flex min-w-0 shrink-0 flex-col gap-2 rounded-lg border border-border bg-background px-3 py-2.5 text-label-sm in-[.has-keyboard]:hidden" data-thread-machine={machine.state} data-thread-machine-problem={machine.problem ?? undefined}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
        <Cpu aria-hidden="true" className="size-4 shrink-0 text-accent" />
        <h3 id={`${id}-title`} className="min-w-fit flex-1 whitespace-nowrap font-semibold text-label">{t('cloud.threadMachine.title')}</h3>
        <span className={`text-secondary tabular-nums ${screen ? '@max-[22rem]:order-last @max-[22rem]:basis-full' : ''}`} data-thread-machine-size="">{sizeWords(machine, t, locale)}</span>
        {screen && (
          <SecondaryButton className={`${SMALL} gap-1.5 aria-pressed:bg-accent-tint aria-pressed:text-accent`} aria-pressed={screen.isShown} onClick={() => screen.toggle()} data-thread-machine-screen="">
            <Monitor aria-hidden="true" className="size-3.5" />
            {t('cloud.screen.name')}
          </SecondaryButton>
        )}
      </div>
      {state && <p className={isFailed ? 'wrap-anywhere text-destructive' : 'wrap-anywhere text-foreground/80'} data-thread-machine-state="">{state}</p>}
      <p role="status" className="sr-only">{spokenPlace(machine, t, locale) ?? ''}</p>
      {(meters.length > 0 || facts.some(Boolean)) && (
        <div className="grid grid-cols-1 gap-x-4 gap-y-2 @[22rem]:grid-cols-2">
          {meters.map((m) => (
            <div key={m.of} className="min-w-0" data-thread-machine-meter={m.of}>
              <span id={`${id}-${m.of}`} className="tabular-nums">{m.label}</span>
              <div role="meter" aria-labelledby={`${id}-${m.of}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(m.percent)} aria-valuetext={m.value} className="mt-1 h-1.5 overflow-hidden rounded-full bg-fill-selected">
                <div className={`h-full rounded-full ${m.of !== 'cpu' && m.percent >= 95 ? 'bg-destructive' : 'bg-accent'}`} style={{ width: `${m.percent}%` }} />
              </div>
            </div>
          ))}
          {facts.some(Boolean) && (
            <div className="min-w-0" data-thread-machine-facts="">
              {facts[0] && <p>{facts[0]}</p>}
              {facts[1] && <p className="text-secondary">{facts[1]}</p>}
            </div>
          )}
        </div>
      )}
      {(machine.state === 'waiting' || canStart(machine) || acts.problem) && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {machine.state === 'waiting' && onWho && <SecondaryButton className={SMALL} onClick={onWho} aria-haspopup="dialog" data-thread-machine-who="">{t('cloud.line.who')}</SecondaryButton>}
          {machine.state === 'waiting' && machine.canChange && <SecondaryButton className={SMALL} disabled={acts.isBusy} onClick={() => acts.press(() => store.stop(machine))} data-thread-machine-out="">{t('cloud.line.out')}</SecondaryButton>}
          {canStart(machine) && <SecondaryButton className={SMALL} disabled={acts.isBusy} onClick={() => acts.press(() => store.start(machine))} data-thread-machine-again="">{t('cloud.common.retry')}</SecondaryButton>}
          <Problem acts={acts} />
        </div>
      )}
    </section>
  )
}

export function MachineEnd({ now: { machine }, store }: { now: ThreadMachineNow; store: MachinesStore }) {
  const { t, i18n } = useTranslation()
  const acts = useActs()
  const [isAsking, setAsking] = useState(false)
  if (!machine || machine.state === 'deleting') return null
  return (
    <section aria-label={t('cloud.threadMachine.end.title')} className="mx-3 mb-3 flex min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-sunken px-3 py-2.5 text-label-sm in-[.has-keyboard]:hidden" data-thread-machine-end="" data-thread-machine-kept={machine.isKept || undefined}>
      <p className="min-w-40 flex-1 wrap-anywhere" aria-live="polite">{endWords(machine, t, i18n.language || 'en')}</p>
      {machine.canChange && (
        <div className="flex flex-wrap gap-2">
          {machine.overAt !== null && <SecondaryButton className={SMALL} disabled={acts.isBusy} aria-haspopup="dialog" onClick={() => setAsking(true)} data-thread-machine-delete="">{t('cloud.threadMachine.end.now')}</SecondaryButton>}
          <SecondaryButton className={SMALL} disabled={acts.isBusy} onClick={() => acts.press(() => store.keep(machine, !machine.isKept))} data-thread-machine-keep="">{t(machine.isKept ? 'cloud.threadMachine.end.dontKeep' : 'cloud.threadMachine.end.keep')}</SecondaryButton>
        </div>
      )}
      <Problem acts={acts} />
      {isAsking && (
        // Right beside Keep it
        <ConfirmDialog
          name="delete-thread-machine"
          title={t('cloud.threadMachine.end.ask')}
          description={t('cloud.threadMachine.end.askText')}
          confirmLabel={t('cloud.threadMachine.end.now')}
          busyLabel={t('cloud.workspace.delete.deleting')}
          danger
          describe={agentsProblem}
          onConfirm={async () => {
            await store.end(machine)
            setAsking(false)
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </section>
  )
}

/** What the pane of a thread draws of its machine, for the threads of one workspace. */
export function threadMachines({ client, orgId, workspaceId }: { client: MachinesClient; orgId: string; workspaceId: string }): HostThreadMachines {
  const store = createMachinesStore({ client, orgId, workspaceId })
  const useNow = (threadId: string) => useThreadMachine(useSetFlag('cloud.thread_machines', orgId) ? store : null, threadId)
  return {
    Card: function ThreadMachineCard({ threadId, screen }) {
      const now = useNow(threadId)
      // The list of who is busy has a switch of its own (TIM-4)
      const hasLine = useSetFlag('specs.full_depth', orgId)
      const [isWho, setWho] = useState(false)
      return (
        <>
          <MachineCard key={now.machine?.id ?? ''} now={now} store={store} {...(hasLine ? { onWho: () => setWho(true) } : {})} {...(screen ? { screen } : {})} />
          {isWho && <WhoIsBusyDialog place={{ client, orgId, projectId: null }} onClose={() => setWho(false)} />}
        </>
      )
    },
    End: function ThreadMachineEnd({ threadId }) {
      const now = useNow(threadId)
      return <MachineEnd key={now.machine?.id ?? ''} now={now} store={store} />
    },
  }
}
