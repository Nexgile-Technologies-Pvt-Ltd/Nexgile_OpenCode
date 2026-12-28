/**
 * A system that only the customer's own network reaches, in the forms of the Connections page: a Jira Data Center that is connected, and
 * a space of a Confluence Data Center that approved specs are published to. How Nexgile reaches it, which of those that the relays name it
 * is, and why there is none to choose. Its address and what signs in there are in the relay's file, which somebody else changes on a
 * server: what the relays name is read again while this is open.
 */
import { useTranslation } from 'react-i18next'
import type { KnowledgeConnection, PublishTarget } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { Choice } from '../components/form-fields'
import { RelayServerChoice } from '../components/RelayServerChoice'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import type { FormFieldsProps } from './ConnectionParts'
import { problemKey, type Reach } from './connection-model'
import { relayedSpaceProblem } from './publish-model'
import { ConnectedAlready } from './HostConnectionDialog'
import { jiraChoices, spaceChoices, type RelayedChoices } from './relayed-systems'

/** How often what the relays name is read again. */
const READ_MS = 10_000

/** `toPublish`: of a Confluence that is published to. */
export function ReachChoice({ reach, busy, toPublish = false, onPick }: { reach: Reach; busy: boolean; toPublish?: boolean; onPick(reach: Reach): void }) {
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
        { value: 'relay', label: t('web.settings.connections.jira.reach.relay'), hint: t(toPublish ? 'web.settings.publishing.relay.reachHint' : 'web.settings.connections.jira.reach.relayHint') },
      ]}
    />
  )
}

interface RelayedWords {
  legend: string
  serverIs: string
  noRelay: string
  noServer: string
  allConnected: string
  /** The words for what the relay says is wrong with one. */
  problem(reason: string): string
}
const JIRA_WORDS: RelayedWords = {
  legend: 'web.settings.connections.jira.relay.server',
  serverIs: 'web.settings.connections.jira.relay.serverIs',
  noRelay: 'web.settings.connections.jira.relay.noRelay',
  noServer: 'web.settings.connections.jira.relay.noServer',
  allConnected: 'web.settings.connections.jira.relay.allConnected',
  problem: reason => problemKey(reason, 'relay'),
}
const SPACE_WORDS: RelayedWords = {
  legend: 'web.settings.publishing.relay.server',
  serverIs: 'web.settings.publishing.relay.serverIs',
  noRelay: 'web.settings.publishing.relay.noRelay',
  noServer: 'web.settings.publishing.relay.noServer',
  allConnected: 'web.settings.publishing.relay.allUsed',
  problem: relayedSpaceProblem,
}

type RelayedFieldProps = FormFieldsProps & { connections: readonly KnowledgeConnection[]; onRefresh(): void }

export function RelayJiraField({ connections, ...props }: RelayedFieldProps) {
  return <RelayedField {...props} choices={jiraChoices(connections)} words={JIRA_WORDS} />
}

/** `targets`: the places to publish to that there are. */
export function RelaySpaceField({ connections, targets, ...props }: RelayedFieldProps & { targets: readonly PublishTarget[] }) {
  return <RelayedField {...props} choices={spaceChoices(connections, targets)} words={SPACE_WORDS} />
}

function RelayedField({ id, form, problems, busy, onChange, choices, words, onRefresh }: FormFieldsProps & { choices: RelayedChoices; words: RelayedWords; onRefresh(): void }) {
  const { t } = useTranslation()
  usePeriodicRefresh(onRefresh, READ_MS)
  const names = formatList(choices.connected)
  if (choices.servers.length === 0) {
    const why = choices.relays === 0 ? 'no-relay' : choices.connected.length > 0 ? 'all-connected' : 'no-server'
    return (
      <p id={`${id}-server`} tabIndex={-1} className="text-label-sm text-secondary outline-none" role="status" data-relay-servers={why}>
        {why === 'no-relay' ? t(words.noRelay) : why === 'all-connected' ? t(words.allConnected, { names }) : t(words.noServer)}
      </p>
    )
  }
  return (
    <>
      <RelayServerChoice
        id={`${id}-server`}
        legend={t(words.legend)}
        servers={choices.servers.map(server => ({
          value: server.value,
          name: server.name,
          about: t(words.serverIs, { address: server.address, space: server.space, relay: server.relay }),
          problem: server.problem && <span className="text-info" data-relay-server-problem="">{t(words.problem(server.problem))}</span>,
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
