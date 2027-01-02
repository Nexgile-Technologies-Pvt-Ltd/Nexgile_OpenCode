/**
 * **Other systems** on a project's Knowledge page (docs/specs/other-systems.md): the systems of the organisation with an MCP server
 * that the project's agent may ask while it writes or answers. The organisation's Owners and Admins see all that are connected, each
 * with a switch; everybody else sees those that are on, and nothing while none is.
 *
 * Where each person signs in, whoever looks at the page does so here, and the agent then finds for them what they may see there.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plug } from 'lucide-react'
import type { ConnectedSystem } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { nameProps } from '../../shell/display'
import { SystemSignInButton, SystemSignInNotes } from '../../system-sign-in/SystemSignInParts'
import { useSystemSignIn, type SignInSaid } from '../../system-sign-in/use-system-sign-in'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_LIST } from '../components/specs-styles'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { useProjectSystems, useSystemsOffered, type SystemsClient } from './use-connected-systems'

/** Why the agent gets no answer there now for the reader; null when it does. */
export function systemTrouble(system: Pick<ConnectedSystem, 'state' | 'tools' | 'signIn'>): string | null {
  if (system.state === 'paused') return 'specs.knowledge.systems.paused'
  if (system.state === 'expired') return 'specs.knowledge.systems.expired'
  if (system.signIn === 'needed') return 'specs.knowledge.systems.signInNeeded'
  if (system.signIn === 'ended') return 'specs.knowledge.systems.signInEnded'
  if (system.tools.length === 0) return 'specs.knowledge.systems.noTools'
  return system.state === 'failing' ? 'specs.knowledge.systems.failing' : null
}

/** Whether the reader is offered to sign in there or out: a system that is paused is asked for nobody, and signing out always works. */
export const hasSignIn = (system: Pick<ConnectedSystem, 'state' | 'signIn'>, enabled: boolean): boolean => system.signIn === 'done' || (system.signIn !== null && enabled && system.state !== 'paused')

/** Where an Owner or Admin connects one: the form is open with the right kind. */
export const connectSystemPath = (orgSlug: string): string => `/o/${encodeURIComponent(orgSlug)}/settings/connections?connect=mcp`

/** `rights`: see `KnowledgeWhere`. `hideNone`: the first one is connected on another page (KNW-1), so there is nothing to show while there is none. */
export function ConnectedSystems({ orgId, orgSlug, projectId, client, rights, hideNone = false }: { orgId: string; orgSlug: string; projectId: string; client: SystemsClient; rights: string; hideNone?: boolean }) {
  const { t } = useTranslation()
  const offered = useSystemsOffered(orgId)
  const { found, error, load, choose } = useProjectSystems(client, orgId, projectId, rights)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [said, setSaid] = useState('')
  const running = useRef(false)
  const signing = useSystemSignIn({ client, orgId, onChanged: load })

  async function change(system: ConnectedSystem, on: boolean) {
    if (running.current) return
    running.current = true
    setBusy(system.id)
    setProblem(null)
    setSaid('')
    try {
      await choose(system, on)
      setSaid(t(on ? 'specs.knowledge.systems.switchedOn' : 'specs.knowledge.systems.switchedOff', { name: system.name }))
    } catch (failed) {
      setProblem(specsProblem(failed))
      void load()
    } finally {
      running.current = false
      setBusy(null)
    }
  }

  if (!found) return error === null ? null : <SpecsProblemNotice problem={specsProblem(error)} onRetry={() => void load()} />
  const isOn = offered && found.enabled
  if (found.systems.length === 0 && (hideNone || !(found.mayChoose && isOn))) return null
  return <ConnectedSystemsCard systems={found.systems} enabled={isOn} mayChoose={found.mayChoose} connectHref={connectSystemPath(orgSlug)} busy={busy} said={said} problem={problem} onChange={(system, on) => void change(system, on)}
    saidOf={system => signing.of(system.id)}
    // who may choose signs in before the agent may ask there, to see that it works
    onSignIn={system => signing.signIn(system.id, system.on ? projectId : null)}
    onSignOut={system => signing.signOut(system.id)}
  />
}

export interface ConnectedSystemsCardProps {
  systems: readonly ConnectedSystem[]
  /** False while the kill switch is off: nothing is asked, and a system can only be switched off. */
  enabled: boolean
  mayChoose: boolean
  connectHref: string
  /** The system whose switch was pressed. */
  busy: string | null
  /** What just changed, for a screen reader. */
  said: string
  problem: SpecsProblem | null
  onChange(system: ConnectedSystem, on: boolean): void
  /** What there is to say about the reader's own sign-in at a system. */
  saidOf(system: ConnectedSystem): SignInSaid | null
  onSignIn(system: ConnectedSystem): void
  onSignOut(system: ConnectedSystem): void
}

export function ConnectedSystemsCard({ systems, enabled, mayChoose, connectHref, busy, said, problem, onChange, saidOf, onSignIn, onSignOut }: ConnectedSystemsCardProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-background p-3 sm:p-4" data-knowledge-systems="">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
          <Plug aria-hidden="true" className="size-5 shrink-0 text-accent" />
          <div className="flex min-w-0 flex-col gap-1">
            <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t('specs.knowledge.systems.title')}</h2>
            <p className="text-label-sm text-foreground/70">{t(systems.length > 0 ? 'specs.knowledge.systems.intro' : 'specs.knowledge.systems.introNone')}</p>
          </div>
        </div>
        {mayChoose && enabled && (
          <ShellLink href={connectHref} className="rounded-lg border border-border px-3 py-2 text-label-sm font-medium text-accent no-underline hover:bg-hover" data-knowledge-systems-connect="">
            {t(systems.length > 0 ? 'specs.knowledge.systems.connectMore' : 'specs.knowledge.systems.connect')}
          </ShellLink>
        )}
      </div>
      {!enabled && <p className="text-label-sm" data-knowledge-systems-off="">{t('specs.knowledge.systems.off')}</p>}
      <p role="status" className="sr-only">{said}</p>
      {systems.length > 0 && (
        <ul className={SPECS_LIST}>
          {systems.map((system, index) => {
            const at = `${id}-${index}`
            const trouble = systemTrouble(system)
            const signing = saidOf(system)
            return (
              <li key={system.id} className="flex min-w-0 flex-col gap-2 p-3 text-label-sm" data-knowledge-system={system.name} data-knowledge-system-on={system.on}>
                <div className="flex min-w-0 items-center justify-between gap-4">
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span id={at} className="min-w-0 break-words text-label font-medium" {...nameProps(system.name)} />
                    <span id={`${at}-about`} className="min-w-0 break-words text-foreground/70">
                      {trouble ? t(trouble) : t('specs.knowledge.systems.uses', { tools: formatList(system.tools) })}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-wrap items-center justify-end gap-x-4 gap-y-2">
                    {system.signIn !== null && hasSignIn(system, enabled) && (
                      <SystemSignInButton mine={system.signIn} name={system.name} said={signing} onSignIn={() => onSignIn(system)} onSignOut={() => onSignOut(system)} />
                    )}
                    {mayChoose && (
                      <SettingsSwitch
                        checked={system.on}
                        disabled={busy !== null || (!enabled && !system.on)}
                        aria-labelledby={at}
                        aria-describedby={`${at}-about`}
                        onChange={event => onChange(system, event.target.checked)}
                      />
                    )}
                  </span>
                </div>
                <SystemSignInNotes said={signing} onStartOver={() => onSignIn(system)} />
              </li>
            )
          })}
        </ul>
      )}
      {mayChoose && systems.some(system => system.signIn === null) && <p className="text-label-sm text-foreground/70">{t('specs.knowledge.systems.account')}</p>}
      {systems.some(system => system.signIn !== null) && <p className="text-label-sm text-foreground/70" data-knowledge-systems-people="">{t('specs.knowledge.systems.people')}</p>}
      <SpecsProblemNotice problem={problem} />
    </section>
  )
}
