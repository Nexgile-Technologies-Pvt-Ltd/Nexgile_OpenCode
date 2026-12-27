/**
 * A Jira Data Center that only the customer's own network reaches, in the form of the Connections page: how Nexgile reaches it, which of
 * the Jiras that the relays name it is, and why there is none to choose. Its address, its projects and what signs in there are in the
 * relay's file, which somebody else changes on a server: what the relays name is read again while this is open.
 */
import { useTranslation } from 'react-i18next'
import type { KnowledgeConnection } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { Choice } from '../components/form-fields'
import { RelayServerChoice } from '../components/RelayServerChoice'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import type { FormFieldsProps } from './ConnectionParts'
import { problemKey, type Reach } from './connection-model'
import { ConnectedAlready } from './HostConnectionDialog'
import { jiraChoices } from './relay-jira-model'

/** How often what the relays name is read again. */
const READ_MS = 10_000

export function ReachChoice({ reach, busy, onPick }: { reach: Reach; busy: boolean; onPick(reach: Reach): void }) {
  const { t } = useTranslation()
  return (
    <Choice
      legend={t('web.settings.connections.jira.reach.legend')}
      name="reach"
      value={reach}
      busy={busy}
      onPick={onPick}
      options={[
        { value: 'internet', label: t('web.settings.connections.jira.reach.internet'), hint: t('web.settings.connections.jira.reach.internetHint') },
        { value: 'relay', label: t('web.settings.connections.jira.reach.relay'), hint: t('web.settings.connections.jira.reach.relayHint') },
      ]}
    />
  )
}

export function RelayJiraField({ id, form, problems, busy, onChange, connections, onRefresh }: FormFieldsProps & { connections: readonly KnowledgeConnection[]; onRefresh(): void }) {
  const { t } = useTranslation()
  usePeriodicRefresh(onRefresh, READ_MS)
  const choices = jiraChoices(connections)
  const names = formatList(choices.connected)
  if (choices.servers.length === 0) {
    const why = choices.relays === 0 ? 'no-relay' : choices.connected.length > 0 ? 'all-connected' : 'no-server'
    return (
      <p id={`${id}-server`} tabIndex={-1} className="text-label-sm text-secondary outline-none" role="status" data-relay-jiras={why}>
        {why === 'no-relay' ? t('web.settings.connections.jira.relay.noRelay') : why === 'all-connected' ? t('web.settings.connections.jira.relay.allConnected', { names }) : t('web.settings.connections.jira.relay.noServer')}
      </p>
    )
  }
  return (
    <>
      <RelayServerChoice
        id={`${id}-server`}
        legend={t('web.settings.connections.jira.relay.server')}
        servers={choices.servers.map(server => ({
          value: server.value,
          name: server.name,
          about: t('web.settings.connections.jira.relay.serverIs', { address: server.address, relay: server.relay }),
          problem: server.problem && <span className="text-info" data-relay-server-problem="">{t(problemKey(server.problem, 'relay'))}</span>,
        }))}
        value={form.server}
        problem={problems.server}
        busy={busy}
        onPick={({ value }) => onChange({ server: value })}
      />
      {names && <ConnectedAlready>{t('web.settings.git.relay.connectedAlready', { names })}</ConnectedAlready>}
    </>
  )
}
