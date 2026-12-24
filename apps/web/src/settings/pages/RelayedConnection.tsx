/**
 * How a Git server inside the company's network is reached (RPO-9, #983), on its card of the Git settings page: the relay, when it was
 * heard of last, what it may do there, and what is wrong with what to do about it. The page holds the actions.
 */
import { useTranslation } from 'react-i18next'
import type { GitConnection } from '@nexgile/platform-client'
import { relayProblem } from '../../shell/relay-state'
import { formatShortDateTime } from '../format'
import { asSentence, Fact, Finding } from './ConnectionCredential'
import { relayHelpKey } from './relay-git-model'

/** `isOn`: Git servers behind a relay are turned on for the organisation. */
export function RelayedConnection({ connection, isOn, now }: { connection: GitConnection & { relay: NonNullable<GitConnection['relay']> }; isOn: boolean; now: number }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { relay } = connection
  const problem = relayProblem(relay, locale, now)
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label={t('web.settings.git.relay.relay')} data-connection-relay={!isOn ? 'off' : (relay.problem ?? (connection.lastError ? 'not_answered' : 'ok'))}>
      {!isOn && <Finding tone="warning">{t('web.settings.git.relay.off')}</Finding>}
      {isOn && problem && <Finding tone="error">{t(problem.key, problem.values)} {t(relayHelpKey(relay.problem!))}</Finding>}
      {isOn && !problem && connection.lastError && <Finding tone="warning">{t('web.settings.git.credential.notAnswered')} {asSentence(connection.lastError)}</Finding>}
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-label-sm sm:grid-cols-3">
        <Fact label={t('web.settings.git.relay.relay')}>{relay.name ?? t('web.settings.git.relay.removedRelay')}</Fact>
        <Fact label={t('web.settings.connections.relay.lastSeen')}>{relay.lastSeenAt ? formatShortDateTime(relay.lastSeenAt, locale) : t('web.settings.connections.never')}</Fact>
        <Fact label={t('web.settings.git.credential.rights')}>{t(connection.canPush ? 'web.settings.git.relay.canPush' : 'web.settings.git.credential.readsOnly')}</Fact>
      </dl>
    </section>
  )
}
