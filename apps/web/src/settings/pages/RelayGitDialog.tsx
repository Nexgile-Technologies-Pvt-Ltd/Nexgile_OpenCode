/**
 * A Git server inside the company's network on the Git settings page (RPO-9, #983), for owners and admins:
 *
 * - **Connect through a relay**: one of the Git servers that a relay of the organisation names in its own file. The repositories, what
 *   may be pushed to and what the relay signs in with are in that file, so there is nothing else to fill in. The service reads
 *   the list of repositories through the relay before it stores anything.
 * - **Change the relay**: another relay reaches the same server from now on, for instance after the first one was removed.
 *
 * What the relays name is read again while the dialog is open: their file is changed on a server, by somebody else.
 */
import { useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { GitRelay } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { serverNow } from '../../server-clock'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { relayProblem } from '../../shell/relay-state'
import { ShellLink } from '../../specs/components/parts'
import { connectionsPath } from '../../specs/paths'
import type { FormFieldsProps } from '../components/form-fields'
import { LoadFailed } from '../components/LoadFailed'
import { SettingsLoading } from '../components/SettingsLoading'
import { useLoaded } from '../components/use-loaded'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { ConnectedAlready, HostConnectionDialog, type HostDialogProps } from './HostConnectionDialog'
import { changeRelayBody, connectRelayBody, emptyRelayGitForm, RELAY_GIT_LABELS, relayGitProblems, relayGitRefusal, SERVER_KIND_KEYS, serverChoices, type RelayGitField, type RelayGitForm, type ServerChoice, type ServerChoices } from './relay-git-model'

/** How often the dialog reads what the relays name. */
const READ_MS = 10_000

export function RelayGitDialog(props: HostDialogProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { replacing } = props
  const { state: relays, reload, refresh } = useLoaded<GitRelay[]>(org.orgId, async () => (await platform.call('git.relays.list', { params: { orgId: org.orgId } })).items)
  usePeriodicRefresh(refresh, READ_MS)
  const choices = relays.status === 'ready' ? serverChoices(relays.data, replacing) : null
  return (
    <HostConnectionDialog<RelayGitForm, RelayGitField>
      {...props}
      name="relay-git"
      title={t('web.settings.git.relay.connectTitle')}
      change={{ title: t('web.settings.git.relay.changeOf', { name: replacing?.accountLogin }), save: t('web.settings.git.relay.change') }}
      help={{ connect: t('web.settings.git.relay.connectHelp'), replace: t('web.settings.git.relay.changeHelp') }}
      guide="connect-git-relay"
      empty={!choices || choices.servers.length === 0}
      form={{ initial: emptyRelayGitForm, check: relayGitProblems, labels: () => RELAY_GIT_LABELS, describe: relayGitRefusal, emptied: form => form }}
      body={{ create: connectRelayBody, rotate: changeRelayBody }}
    >
      {({ fields }) => (
        <>
          {relays.status === 'loading' && <SettingsLoading />}
          {relays.status === 'error' && <LoadFailed error={relays.error} onRetry={reload} name="git-relays" />}
          {choices && (choices.servers.length > 0 ? <Servers choices={choices} fields={fields} /> : <NoServers choices={choices} replaces={replacing !== undefined} />)}
        </>
      )}
    </HostConnectionDialog>
  )
}

function Servers({ choices, fields }: { choices: ServerChoices; fields: FormFieldsProps<RelayGitForm, RelayGitField> }) {
  const { t, i18n } = useTranslation()
  const { id, form, problems, busy, onChange } = fields
  const problem = problems.server
  // Nothing to choose between: the one server is chosen already
  const only = choices.servers.length === 1 ? choices.servers[0]! : null
  const preset = only && !form.server ? only : null
  useEffect(() => {
    if (preset) onChange({ server: preset.value, label: preset.name })
  }, [preset, onChange])
  return (
    <>
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy} aria-describedby={problem ? `${id}-server-error` : undefined}>
        <legend className="mb-1.5 text-label-sm font-medium">{t(RELAY_GIT_LABELS.server)}</legend>
        {choices.servers.map((server, at) => (
          <div key={server.value} className="flex items-start gap-2 text-label-sm" data-relay-server={server.name}>
            <input
              type="radio"
              // the summary of what is missing leads to the first
              id={at === 0 ? `${id}-server` : `${id}-server-${at}`}
              name={`${id}-server`}
              value={server.value}
              checked={form.server === server.value}
              aria-describedby={`${id}-server-${at}-about`}
              onChange={() => onChange({ server: server.value, label: server.name })}
              className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]"
            />
            <span className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
              <label htmlFor={at === 0 ? `${id}-server` : `${id}-server-${at}`} className="cursor-pointer font-medium">{server.name}</label>
              <span id={`${id}-server-${at}-about`} className="flex flex-col gap-0.5 text-secondary">
                <span>{t('web.settings.git.relay.serverIs', { kind: t(SERVER_KIND_KEYS[server.kind]), address: server.address, relay: server.relay })}</span>
                <ServerProblem server={server} locale={i18n.language || 'en'} />
              </span>
            </span>
          </div>
        ))}
        {problem && <p id={`${id}-server-error`} className="text-label-sm text-destructive [overflow-wrap:anywhere]">{t(problem.key, problem.values)}</p>}
      </fieldset>
      {choices.connected.length > 0 && <ConnectedAlready>{t('web.settings.git.relay.connectedAlready', { names: formatList(choices.connected) })}</ConnectedAlready>}
    </>
  )
}

function ServerProblem({ server, locale }: { server: ServerChoice; locale: string }) {
  const { t } = useTranslation()
  const problem = relayProblem({ problem: server.relayIsAway ? 'relay_away' : server.problem, lastSeenAt: server.lastSeenAt }, locale, serverNow())
  return problem && <span className="text-info" data-relay-server-problem="">{t(problem.key, problem.values)}</span>
}

/** Why there is nothing to choose, and where that is changed. */
function NoServers({ choices, replaces }: { choices: ServerChoices; replaces: boolean }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const say = (why: string, words: ReactNode) => <p className="text-label-sm text-foreground/70" role="status" data-relay-servers={why}>{words}</p>
  if (choices.relays === 0) {
    return say('no-relay', <>{t('web.settings.git.relay.noRelay')}{' '}<ShellLink href={connectionsPath(org.slug)} className="font-medium text-accent underline underline-offset-4">{t('web.settings.git.relay.toConnections')}</ShellLink></>)
  }
  if (replaces) return say('no-other', t('web.settings.git.relay.noOther'))
  return choices.connected.length > 0 ? say('all-connected', t('web.settings.git.relay.allConnected', { names: formatList(choices.connected) })) : say('no-server', t('web.settings.git.relay.noServer'))
}
