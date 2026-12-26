/**
 * SRC-10 (#913): pairing a relay, for Owners and Admins. Nexgile makes a code that works once and for 15 minutes, and the
 * dialog shows it with the two other things that the person at the company's server types: the address of Nexgile and the
 * command. It then asks how the connection does until the code was used, and says so.
 *
 * A new code takes the place of the one before. A relay that was paired goes on until another program uses the code, which
 * the dialog says before it makes one. The code lives only in this dialog's state.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import type { KnowledgeConnection, KnowledgePairingCode } from '@nexgile/platform-client'
import { CONNECTION_GUIDES, guidePath } from '../../guides/guides'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { ToldValue, ToldValues } from '../components/ToldValues'
import { useCountdown } from '../components/use-countdown'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { formatShortDateTime } from '../format'
import { reportSettingsProblem } from '../settings-crash'
import { connectionProblem, pairCommand, wasPaired, type ConnectionProblem } from './connection-model'

/** How often the dialog asks whether the code was used. */
const LOOK_MS = 4_000

export interface PairDialogProps {
  connection: KnowledgeConnection
  /** The connection changed: a relay uses the code now. */
  onPaired(connection: KnowledgeConnection): void
  onClose(): void
}

export function ConnectionPairDialog({ connection, onPaired, onClose }: PairDialogProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  // as it was when the dialog opened: the page knows of the new relay as soon as this does
  const [before] = useState(connection.relay?.pairedAt ?? null)
  const [made, setMade] = useState<KnowledgePairingCode | null>(null)
  const [stand, setStand] = useState<'open' | 'paired' | 'over'>('open')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ConnectionProblem | null>(null)
  const wait = useCountdown()
  const running = useRef(false)
  const params = { orgId: org.orgId, connectionId: connection.id }

  async function make() {
    if (running.current || (made && stand === 'open') || wait.left > 0) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      setMade(await platform.call('specs.knowledgeConnections.pairingCode', { params }))
      setStand('open')
    } catch (error) {
      const found = connectionProblem(error)
      if (found.retryAfterSeconds) wait.hold(found.retryAfterSeconds)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'connections')
      setProblem(found)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  usePeriodicRefresh(() => {
    if (!made || stand !== 'open') return
    void platform.call('specs.knowledgeConnections.get', { params }).then(
      ({ connection: now }) => {
        if (wasPaired(before, now.relay)) {
          setStand('paired')
          onPaired(now)
        } else if (Date.parse(made.expiresAt) <= serverNow()) setStand('over')
      },
      // it is asked again in a moment, and the code goes on being shown
      () => undefined,
    )
  }, LOOK_MS)

  const canMake = !made || stand === 'over'
  return (
    <SettingsDialog
      name="pair-relay"
      wide="lg"
      scrollBody
      title={t('web.settings.connections.relay.pairTitle', { name: connection.name })}
      description={made ? undefined : <p>{t('web.settings.connections.relay.pairHelp')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void make()}
      actions={
        <>
          {canMake
            ? <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
            : <PrimaryButton onClick={onClose} data-relay-done="">{t('web.settings.connections.relay.done')}</PrimaryButton>}
          {canMake && (
            <PrimaryButton type="submit" disabled={busy || wait.left > 0} data-relay-make="">
              {busy ? t('web.settings.connections.relay.making') : t(made ? 'web.settings.connections.relay.makeAgain' : 'web.settings.connections.relay.make')}
            </PrimaryButton>
          )}
        </>
      }
    >
      {made && <PairingCode made={made} stand={stand} origin={window.location.origin} />}
      {!made && before !== null && <Notice tone="info"><span data-relay-again="">{t('web.settings.connections.relay.pairedBefore')}</span></Notice>}
      {!made && <GuideLink />}
      <ProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

function GuideLink() {
  const { t } = useTranslation()
  return (
    <p className="text-label-sm">
      <a href={guidePath(CONNECTION_GUIDES.relay)} target="_blank" rel="noopener" className="inline-flex min-h-6 items-center gap-1.5 font-medium text-accent underline underline-offset-4">
        {t('web.settings.connections.guideOpen')}
        <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
      </a>
    </p>
  )
}

const STEPS = ['web.settings.connections.relay.stepInstall', 'web.settings.connections.relay.stepFile', 'web.settings.connections.relay.stepPair'] as const

/** The code with what goes with it, and whether it was used; the focus goes to it, because the button that was pressed is gone. */
export function PairingCode({ made, stand, origin }: { made: KnowledgePairingCode; stand: 'open' | 'paired' | 'over'; origin: string }) {
  const { t, i18n } = useTranslation()
  const told = useRef<HTMLDivElement>(null)
  useEffect(() => told.current?.focus(), [made])
  const time = formatShortDateTime(made.expiresAt, i18n.language || 'en')
  return (
    <div ref={told} tabIndex={-1} className="flex min-w-0 flex-col gap-4 rounded-md outline-none" data-relay-code={stand}>
      <div role="status">
        <Notice tone="info">{t(stand === 'paired' ? 'web.settings.connections.relay.paired' : stand === 'over' ? 'web.settings.connections.relay.codeOver' : 'web.settings.connections.relay.codeUntil', { time })}</Notice>
      </div>
      {stand === 'open' && (
        <>
          <ToldValues>
            <ToldValue name="code" label={t('web.settings.connections.relay.code')} value={made.code} copy />
            <ToldValue name="command" label={t('web.settings.connections.relay.command')} value={pairCommand(made.code)} copy />
            <ToldValue name="address" label={t('web.settings.connections.relay.address')} value={origin} copy />
          </ToldValues>
          <ol className="flex list-decimal flex-col gap-2 ps-5 text-label-sm">
            {STEPS.map(key => <li key={key}>{t(key)}</li>)}
          </ol>
          <GuideLink />
        </>
      )}
    </div>
  )
}
