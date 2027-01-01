/**
 * The one form of an agent that looks into alarms: which alarms, which code, what it reads, whom it tells, whether it may prepare a repair, and how much it may do.
 * What was typed stays in the tab until it is saved, but for the address of a webhook, which is a secret.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { ALARM_TOOLS, INCIDENT_LIMITS as L, type IncidentAgent, type IncidentAgentChoices } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { browserTimeZone, formatDollars, timeZones, zoneName } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ChoiceCards } from '../../settings/components/ChoiceCards'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { flagsStore, useFlagOffByDefault } from '../../shell/flags'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { useWayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { feedbackPath } from '../../specs/paths'
import { useUnsentForm } from '../../studio/unsent'
import { Labelled, saidOf } from '../Labelled'
import { MoneyField } from '../MoneyField'
import { SwitchLine } from '../SwitchLine'
import { useNoneWords } from '../repository-rights/my-rights'
import { useStep } from '../use-step'
import { incidentsPath } from './address'
import { addBody, changeBody, firstForm, type Form, formOf, isForm, lessThanTyped, workspaceFor, wrongIn } from './form'
import { CARD, FIELD, HEADING, LINK, NotRead, Refused } from './parts'
import { PickMany } from './PickMany'
import { FIELD_KEYS, type IncidentField, incidentProblem } from './problems'
import { type IncidentsClient, useAgents, useChoices, useSources } from './use-incidents'
import { WordChoice } from './WordChoice'
import { toolWord } from './words'

const SOURCE = /^[a-z0-9][a-z0-9._-]{0,99}$/i
/** What tools call the worst ones, as long as no alarm has said how bad it is. */
const USUAL_SEVERITIES = ['critical', 'warning']
const asOptions = (words: readonly string[]) => words.map((value) => ({ value, label: value }))

function Part({ title, about, children, name }: { title: string; about?: string; children: ReactNode; name: string }) {
  const id = useId()
  return (
    <section className={`${CARD} flex flex-col gap-5 p-4 sm:p-6`} aria-labelledby={id} data-part={name}>
      <div className="flex flex-col gap-1">
        <h2 id={id} className={HEADING}>{title}</h2>
        {about && <p className="max-w-3xl text-label-sm text-secondary">{about}</p>}
      </div>
      {children}
    </section>
  )
}

/** The sources of the workspace. One that sleeps cannot say which it has: it can be woken, or a short name typed. */
function Sources({ client, orgId, workspaceId, chosen, disabled, problem, onChange }: { client: IncidentsClient; orgId: string; workspaceId: string; chosen: readonly string[]; disabled: boolean; problem: string | null; onChange(sources: string[]): void }) {
  const { t } = useTranslation()
  const read = useSources(client, orgId, workspaceId || null)
  const { busy, error, run } = useStep()
  const [isWaking, setWaking] = useState(false)
  const value = read.isOther ? null : read.value
  const sleeps = value !== null && value.sources === null
  const { again } = read
  useEffect(() => {
    if (!isWaking) return
    if (value !== null && !sleeps) return setWaking(false)
    const timer = setInterval(again, 4_000)
    return () => clearInterval(timer)
  }, [isWaking, value, sleeps, again])
  const wake = () => run(async () => {
    await client.call('workspaces.start', { params: { orgId, workspaceId } })
    setWaking(true)
    again()
  })
  const options = (value?.sources ?? []).filter(({ enabled, type }) => enabled && type !== 'local').map(({ slug, name }) => ({ value: slug, label: name }))
  return (
    <div className="flex min-w-0 flex-col gap-2" data-sources={sleeps ? 'sleeps' : value ? 'there' : 'unknown'}>
      <WordChoice label={t('web.incidents.form.sources')} hint={t(workspaceId ? 'web.incidents.form.sourcesHint' : 'web.incidents.form.sourcesNew')} options={options} chosen={chosen} max={L.sources} isWord={(word) => SOURCE.test(word)} disabled={disabled} problem={problem} name="sources" onChange={onChange} />
      {workspaceId && sleeps && (
        <p className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm" role="status">
          <span>{t(isWaking ? 'web.incidents.form.waking' : 'web.incidents.form.sleeps')}</span>
          {!isWaking && <SecondaryButton onClick={wake} disabled={busy} className="min-h-8" data-wake="">{t('web.incidents.form.wake')}</SecondaryButton>}
        </p>
      )}
      {workspaceId && value?.sources && options.length === 0 && <p className="text-label-sm text-secondary" data-no-sources="">{t('web.incidents.form.noSources')}</p>}
      <Refused error={error} />
    </div>
  )
}

function Fields({ client, choices, agent, onSaid }: { client: IncidentsClient; choices: IncidentAgentChoices; agent: IncidentAgent | null; onSaid(words: string): void }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const id = useId()
  const { orgId, slug } = useCurrentOrg()
  const first = useMemo(() => (agent ? formOf(agent) : firstForm(choices, t('web.incidents.form.usualName'), browserTimeZone() ?? 'UTC')), [agent, choices, t])
  const { form, change, forget } = useUnsentForm<Form>('incidents.agent', agent ? `${agent.id}.${agent.version}` : 'new', first, isForm)
  const [address, setAddress] = useState('')
  const [isPressed, setPressed] = useState(false)
  const [isRemoving, setRemoving] = useState(false)
  const forThem = useNoneWords(orgId)
  const { busy, error, run, clear } = useStep()
  const root = useRef<HTMLFormElement>(null)
  const said = error === null ? null : incidentProblem(error)
  const wrong = isPressed ? wrongIn(form, address, agent) : []
  const problemOf = (field: IncidentField): string | null => (wrong.includes(field) || said?.field === field ? t(said?.field === field ? said.key : FIELD_KEYS[field]) : null)
  const set = (part: Partial<Form>) => { change(part); clear() }
  // the first field that is wrong gets the focus, after a press and after a refusal
  const showWrong = useCallback(() => requestAnimationFrame(() => {
    const at = root.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-wrong] input')
    at?.focus()
    at?.scrollIntoView({ block: 'center' })
  }), [])
  useEffect(() => { if (said?.field) showWrong() }, [said?.field, showWrong])

  const back = () => leadOn(incidentsPath(slug))
  const save = () => {
    setPressed(true)
    if (wrongIn(form, address, agent).length > 0) return void showWrong()
    run(async () => {
      if (agent) await client.call('incidents.agents.change', { params: { orgId, agentId: agent.id }, body: changeBody(form, address, agent) })
      else await client.call('incidents.agents.add', { params: { orgId }, body: addBody(form, address) })
      forget()
      onSaid(t(agent ? 'web.incidents.form.saved' : 'web.incidents.form.added', { name: form.name.trim() }))
      back()
    })
  }
  const pickCode = (repositoryIds: string[]) => set({ repositoryIds, workspaceId: agent && repositoryIds.every((one) => choices.workspaces.find((w) => w.id === form.workspaceId)?.repositoryIds.includes(one)) ? form.workspaceId : workspaceFor(choices, repositoryIds, form.workspaceId) })
  const less = lessThanTyped(form.budget, choices.mostUsd)
  const workspaces = choices.workspaces.filter((one) => form.repositoryIds.every((repository) => one.repositoryIds.includes(repository)))
  const isElsewhere = agent?.workspace && form.workspaceId === agent.workspace.id && !workspaces.some(({ id: one }) => one === form.workspaceId)
  const deaf = choices.projects.filter((one) => form.projectIds.includes(one.id) && !one.hasAddress)
  const zones = useMemo(() => timeZones(form.timeZone), [form.timeZone])
  const input = (name: string, field: IncidentField, label: string, hint: string, more: ReactNode) => <Labelled id={`${id}-${name}`} label={label} hint={hint} problem={problemOf(field)}>{more}</Labelled>
  const about = (name: string, field: IncidentField) => saidOf(`${id}-${name}`, true, problemOf(field))
  const projects = [...choices.projects.map((one) => ({ id: one.id, name: written(one.name) })), ...(agent?.projects ?? []).filter((one) => !choices.projects.some((other) => other.id === one.id)).map((one) => ({ id: one.id, name: written(one.name) }))]
  return (
    <form ref={root} noValidate className="flex min-w-0 flex-col gap-4" data-agent-form={agent ? 'change' : 'new'} onSubmit={(event) => { event.preventDefault(); save() }}>
      <Part title={t('web.incidents.form.alarms')} about={t('web.incidents.form.alarmsAbout')} name="alarms">
        {input('name', 'name', t('web.incidents.form.name'), t('web.incidents.form.nameHint'), <input {...about('name', 'name')} type="text" value={form.name} maxLength={L.name} readOnly={busy} dir="auto" onChange={({ target }) => set({ name: target.value })} className={`${FIELD} h-9 w-full max-w-md pointer-coarse:h-11`} data-field="name" />)}
        <PickMany label={t('web.incidents.form.projects')} hint={t('web.incidents.form.projectsHint')} empty={t('web.incidents.form.projectsNone')} items={projects} chosen={form.projectIds} disabled={busy} problem={problemOf('projectIds')} name="projects" onChange={(projectIds) => set({ projectIds })} />
        {deaf.length > 0 && (
          <Notice tone="info">
            <span data-no-address={deaf.length}>{t('web.incidents.form.noAddress', { count: deaf.length })}{' '}{deaf.map((one, n) => <span key={one.id}>{n > 0 && ', '}<ShellLink href={`${feedbackPath(slug, one.key)}/connect`} className={LINK}>{written(one.name)}</ShellLink></span>)}</span>
          </Notice>
        )}
        <WordChoice label={t('web.incidents.form.tools')} hint={t('web.incidents.form.toolsHint')} options={ALARM_TOOLS.map((tool) => ({ value: tool, label: toolWord(t, tool) }))} chosen={form.tools} max={ALARM_TOOLS.length} canAdd={false} disabled={busy} name="tools" onChange={(tools) => set({ tools })} />
        <WordChoice label={t('web.incidents.form.severities')} hint={t('web.incidents.form.severitiesHint')} options={asOptions(choices.severities.length > 0 ? choices.severities : USUAL_SEVERITIES)} chosen={form.severities} max={L.words} disabled={busy} problem={problemOf('words')} name="severities" onChange={(severities) => set({ severities })} />
        <WordChoice label={t('web.incidents.form.services')} hint={t('web.incidents.form.servicesHint')} options={asOptions(choices.services)} chosen={form.services} max={L.services} disabled={busy} name="services" onChange={(services) => set({ services })} />
        <WordChoice label={t('web.incidents.form.environments')} hint={t('web.incidents.form.environmentsHint')} options={asOptions(choices.environments)} chosen={form.environments} max={L.words} disabled={busy} name="environments" onChange={(environments) => set({ environments })} />
      </Part>

      <Part title={t('web.incidents.form.code')} about={t('web.incidents.form.codeAbout')} name="code">
        <PickMany label={t('web.incidents.form.repositories')} hint={t('web.incidents.form.repositoriesHint', { count: L.repositories })} empty={t(forThem?.sentence ?? 'web.incidents.form.repositoriesNone')} items={choices.repositories} chosen={form.repositoryIds} disabled={busy} problem={problemOf('repositoryIds')} name="repositories" onChange={pickCode} />
        {input('workspace', 'workspaceId', t('web.incidents.form.workspace'), t('web.incidents.form.workspaceHint'), (
          <select {...about('workspace', 'workspaceId')} value={form.workspaceId} disabled={busy} onChange={({ target }) => set({ workspaceId: target.value })} className={`${FIELD} h-9 w-full max-w-md pointer-coarse:h-11`} data-field="workspace">
            {isElsewhere && <option value={agent.workspace!.id}>{written(agent.workspace!.name)}</option>}
            {workspaces.map((one) => <option key={one.id} value={one.id}>{written(one.name)}</option>)}
            <option value="">{t('web.incidents.form.newWorkspace')}</option>
          </select>
        ))}
      </Part>

      <Part title={t('web.incidents.form.reads')} about={t('web.incidents.form.readsAbout')} name="reads">
        <Sources key={form.workspaceId} client={client} orgId={orgId} workspaceId={form.workspaceId} chosen={form.sources} disabled={busy} problem={problemOf('sources')} onChange={(sources) => set({ sources })} />
        {input('commands', 'readCommands', t('web.incidents.form.commands'), t('web.incidents.form.commandsHint', { count: L.readCommands }), <textarea {...about('commands', 'readCommands')} value={form.commands} rows={3} maxLength={1_100} readOnly={busy} dir="ltr" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder={t('web.incidents.form.commandsExample')} onChange={({ target }) => set({ commands: target.value })} className={`${FIELD} w-full max-w-2xl resize-y py-2 font-mono text-label-sm`} data-field="commands" />)}
        {(choices.secrets.length > 0 || form.secrets.length > 0) && <WordChoice label={t('web.incidents.form.secrets')} hint={t('web.incidents.form.secretsHint')} options={asOptions(choices.secrets)} chosen={form.secrets} max={L.secrets} canAdd={false} disabled={busy} problem={problemOf('secrets')} name="secrets" onChange={(secrets) => set({ secrets })} />}
        {input('note', 'note', t('web.incidents.form.note'), t('web.incidents.form.noteHint'), <textarea {...about('note', 'note')} value={form.note} rows={4} maxLength={L.note} readOnly={busy} dir="auto" onChange={({ target }) => set({ note: target.value })} className={`${FIELD} w-full max-w-2xl resize-y py-2`} data-field="note" />)}
      </Part>

      <Part title={t('web.incidents.form.tells')} about={t('web.incidents.form.tellsAbout')} name="tells">
        <span id={`${id}-tells`} className="sr-only">{t('web.incidents.form.tells')}</span>
        <div className="@container min-w-0">
          <ChoiceCards labelledBy={`${id}-tells`} value={form.to} disabled={busy} name="tell" onPick={(to) => set({ to })} choices={[
            { value: 'channel', name: t('web.incidents.form.toChannel'), hint: t('web.incidents.form.toChannelHint') }, { value: 'webhook', name: t('web.incidents.form.toWebhook'), hint: t('web.incidents.form.toWebhookHint') }, { value: 'nobody', name: t('web.incidents.form.toNobody'), hint: t('web.incidents.form.toNobodyHint') },
          ]} />
        </div>
        {form.to === 'channel' && input('room', 'roomId', t('web.incidents.form.channel'), t(choices.channels.length > 0 ? 'web.incidents.form.channelHint' : 'web.incidents.form.channelNone'), (
          <select {...about('room', 'roomId')} value={form.roomId} disabled={busy || choices.channels.length === 0} onChange={({ target }) => set({ roomId: target.value })} className={`${FIELD} h-9 w-full max-w-md pointer-coarse:h-11`} data-field="room">
            <option value="">{t('web.incidents.form.choose')}</option>
            {choices.channels.map((one) => <option key={one.id} value={one.id}>{written(`${one.name} · ${one.program}`)}</option>)}
          </select>
        ))}
        {form.to === 'webhook' && input('address', 'address', t(agent?.tell === 'webhook' ? 'web.incidents.form.newAddress' : 'web.incidents.form.address'), agent?.tell === 'webhook' ? t('web.incidents.form.newAddressHint', { host: agent.tells ?? '' }) : t('web.incidents.form.addressHint'), <input {...about('address', 'address')} type="url" inputMode="url" value={address} maxLength={L.address} readOnly={busy} dir="ltr" autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={({ target }) => { setAddress(target.value); clear() }} className={`${FIELD} h-9 w-full max-w-2xl pointer-coarse:h-11`} data-field="address" data-is-secret="" />)}
      </Part>

      <Part title={t('web.incidents.form.limits')} name="limits">
        <div className="max-w-2xl"><SwitchLine label={t('web.incidents.form.repair')} hint={t('web.incidents.form.repairHint')} checked={form.mayRepair} disabled={busy} onChange={(mayRepair) => set({ mayRepair })} name="repair" /></div>
        <div className="grid min-w-0 max-w-3xl gap-4 sm:grid-cols-3">
          <MoneyField id={`${id}-budget`} label={t('web.incidents.form.budget')} hint={less === null ? t('web.incidents.form.budgetHint') : t('web.incidents.form.budgetLess', { amount: formatDollars(less) })} value={form.budget} disabled={busy} problem={problemOf('budgetUsd')} onChange={(budget) => set({ budget })} />
          {input('per-day', 'perDay', t('web.incidents.form.perDay'), t('web.incidents.form.perDayHint'), <input {...about('per-day', 'perDay')} type="text" inputMode="numeric" value={form.perDay} maxLength={3} readOnly={busy} autoComplete="off" onChange={({ target }) => set({ perDay: target.value })} className={`${FIELD} h-9 w-full`} data-field="per-day" />)}
          {input('zone', 'timeZone', t('web.incidents.form.timeZone'), t('web.incidents.form.timeZoneHint'), (
            <select {...about('zone', 'timeZone')} value={form.timeZone} disabled={busy} onChange={({ target }) => set({ timeZone: target.value })} className={`${FIELD} h-9 w-full`} data-field="zone">{zones.map((zone) => <option key={zone} value={zone}>{zoneName(zone)}</option>)}</select>
          ))}
        </div>
      </Part>

      <p className="max-w-3xl text-label-sm text-secondary" data-whose-rights="">{t('web.incidents.form.rights')}</p>
      {said && !said.field && <Refused error={error} />}
      {said?.isOld && agent && <SecondaryButton className="min-h-9 self-start" onClick={() => { forget(); window.location.reload() }} data-read-again="">{t('web.incidents.draft.readOther')}</SecondaryButton>}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <PrimaryButton type="submit" disabled={busy} className="min-h-10" data-save-agent="">{t(busy ? 'web.incidents.form.saving' : agent ? 'web.incidents.form.save' : 'web.incidents.form.start')}</PrimaryButton>
        <SecondaryButton className="min-h-10" disabled={busy} onClick={() => { forget(); back() }} data-cancel="">{t('cloud.common.cancel')}</SecondaryButton>
        {agent && <DangerButton className="ms-auto min-h-10" disabled={busy} onClick={() => setRemoving(true)} data-remove-agent="">{t('web.incidents.form.remove')}</DangerButton>}
      </div>
      {isRemoving && agent && (
        <ConfirmDialog title={t('web.incidents.form.removeTitle', { name: written(agent.name) })} description={t('web.incidents.form.removeAbout')} confirmLabel={t('web.incidents.form.remove')} busyLabel={t('web.incidents.form.removing')} danger name="remove-agent" describe={incidentProblem} onClose={() => setRemoving(false)}
          onConfirm={async () => {
            await client.call('incidents.agents.remove', { params: { orgId, agentId: agent.id } })
            forget()
            onSaid(t('web.incidents.form.removed', { name: agent.name }))
            back()
          }} />
      )}
    </form>
  )
}

export function AgentForm({ client, agentId, onSaid }: { client: IncidentsClient; agentId: string | null; onSaid(words: string): void }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const { orgId, slug } = useCurrentOrg()
  const startsOutside = useFlagOffByDefault('cloud.start_outside', orgId)
  const agents = useAgents(client, orgId)
  const mayManage = agents.value?.mayManage === true
  const choices = useChoices(client, orgId, mayManage)
  // the form keeps what it began with: what is read again meanwhile does not change it under somebody's hands
  const [began, setBegan] = useState<{ choices: IncidentAgentChoices; agent: IncidentAgent | null } | null>(null)
  const agent = agentId === null ? null : agents.value?.items.find(({ id }) => id === agentId)
  useEffect(() => {
    if (began === null && choices.value && !choices.isOther && agent !== undefined) setBegan({ choices: choices.value, agent })
  }, [began, choices.value, choices.isOther, agent])
  const error = agents.error ?? choices.error
  const isOff = error !== null && incidentProblem(error).isOff === true
  useEffect(() => { if (isOff) void flagsStore.load(orgId) }, [isOff, orgId])
  if (isOff) return <FeatureDisabledPage flag="cloud.incident_agent" />
  const isGone = agents.value !== null && agentId !== null && agent === undefined && began === null
  return (
    <>
      <ShellLink href={incidentsPath(slug)} className={PROJECT_BACK} data-all-incidents=""><ArrowLeft aria-hidden="true" className="size-4 rtl:-scale-x-100" />{t('web.incidents.title')}</ShellLink>
      <header className="min-w-0">
        <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t(agentId === null ? 'web.incidents.form.title' : 'web.incidents.form.changeTitle')}</h1>
        <p className={PAGE_DESCRIPTION}>{t('web.incidents.about')}</p>
      </header>
      {startsOutside === 'off' && <Notice><span data-outside-off="">{t('web.incidents.why.switchedOff')}</span></Notice>}
      {error !== null && <NotRead error={error} reading={agents.reading || choices.reading} onRetry={() => { agents.again(); choices.again() }} />}
      {isGone && <Notice>{t('web.incidents.why.agentGone')}</Notice>}
      {agents.value && !mayManage && <Notice tone="info"><span data-only-admins="">{t('web.incidents.setUp.onlyAdmins')}</span></Notice>}
      {began ? <Fields client={client} choices={began.choices} agent={began.agent} onSaid={onSaid} /> : error === null && !isGone && (agents.value === null || mayManage) && <LoadingRows label={t('web.incidents.loading')} />}
    </>
  )
}
