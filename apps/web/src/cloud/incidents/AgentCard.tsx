/** How an agent that looks into alarms is set up, as a card: which alarms, which code, what it reads, whom it tells, and whether it may prepare a repair. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { IncidentAgent } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { navigateShell } from '../../shell/router'
import { useStep } from '../use-step'
import { setUpPath } from './address'
import { CARD, HEADING, LINK, MARK, Refused, SMALL_BUTTON } from './parts'
import type { IncidentsClient } from './use-incidents'
import { setUpRows, whyWord } from './words'

export function OnMark({ isOn }: { isOn: boolean }) {
  const { t } = useTranslation()
  return <span className={`${MARK} ${isOn ? 'bg-success-tint text-success' : 'bg-sunken text-secondary'}`} data-agent-on={isOn}>{t(isOn ? 'web.incidents.on' : 'web.incidents.off')}</span>
}

export function AgentCard({ client, orgId, orgSlug, agent, title, onChanged }: { client: IncidentsClient; orgId: string; orgSlug: string; agent: IncidentAgent; /** Beside an incident: "Set up". */ title?: string; onChanged(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [turn, test] = [useStep(), useStep()]
  const [said, setSaid] = useState<{ ok: boolean; words: string } | null>(null)
  const save = () => turn.run(async () => {
    // also when it is refused: somebody else changed it, and the card says "Look at it again"
    await client.call('incidents.agents.change', { params: { orgId, agentId: agent.id }, body: { version: agent.version, isOn: !agent.isOn } }).finally(onChanged)
  })
  const sendTest = () => test.run(async () => {
    setSaid(null)
    const { ok, problem } = await client.call('incidents.agents.test', { params: { orgId, agentId: agent.id } })
    setSaid({ ok, words: ok ? t('web.incidents.setUp.testSent') : whyWord(t, problem) })
    onChanged()
  })
  return (
    <section className={`${CARD} flex flex-col gap-3 p-4 sm:p-5`} aria-labelledby={id} data-incident-agent={agent.id}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id={id} className={`${HEADING} min-w-0 wrap-anywhere`} dir="auto">{title ?? written(agent.name)}</h2>
        <OnMark isOn={agent.isOn} />
      </div>
      {title && <p className="text-label-sm text-secondary" dir="auto">{written(agent.name)}</p>}
      {agent.isOn && agent.problem && <Notice><span data-agent-problem={agent.problem}>{t('web.incidents.setUp.problem', { reason: whyWord(t, agent.problem) })}</span></Notice>}
      <dl className="flex min-w-0 flex-col text-label-sm">
        {setUpRows(t, agent).map(({ name, label, says }) => (
          <div key={name} className="grid min-w-0 grid-cols-[minmax(6rem,2fr)_minmax(0,4fr)] gap-x-4 max-[16rem]:grid-cols-1 border-b border-border py-2" data-set-up={name}>
            <dt className="text-secondary">{label}</dt>
            <dd className="min-w-0 wrap-anywhere" dir="auto">{says}</dd>
          </div>
        ))}
      </dl>
      <p className="text-label-sm text-secondary" data-agent-today={agent.today}>
        {t('web.incidents.setUp.today', { n: formatNumber(agent.today), max: formatNumber(agent.perDay) })}{' '}
        {agent.actsFor ? t('web.incidents.setUp.actsFor', { name: agent.actsFor.displayName ?? t('web.incidents.somebody') }) : t('web.incidents.why.noPerson')}
      </p>
      {agent.mayManage && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SecondaryButton className={SMALL_BUTTON} onClick={() => navigateShell(setUpPath(orgSlug, agent.id))} data-change-agent="">{t('web.incidents.setUp.change')}</SecondaryButton>
          <SecondaryButton className={SMALL_BUTTON} onClick={save} disabled={turn.busy} data-turn-agent="">{t(agent.isOn ? 'web.incidents.setUp.turnOff' : 'web.incidents.setUp.turnOn')}</SecondaryButton>
          {agent.tell !== 'nobody' && <button type="button" onClick={sendTest} disabled={test.busy} className={`${LINK} min-h-8 pointer-coarse:min-h-11 disabled:opacity-50`} data-test-message="">{t(test.busy ? 'web.incidents.setUp.testing' : 'web.incidents.setUp.test')}</button>}
        </div>
      )}
      {said && <p role="status" data-press-result="" className={`text-label-sm ${said.ok ? 'text-success' : 'text-destructive'}`} data-test-said={said.ok}>{said.words}</p>}
      <Refused error={turn.error ?? test.error} />
    </section>
  )
}
