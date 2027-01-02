/**
 * **An installation of your own** on Settings, Sign-in and data (CTL-10, docs/cloud/single-customer.md): everybody outside to whom this installation goes out,
 * with what goes there and its switch, and which version it is. Only an installation for one organisation has it.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, CircleCheck, ServerCog } from 'lucide-react'
import type { Installation, InstallationUpdate, OutgoingKind, OutgoingLine } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { platform } from '../../../shell/platform'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { LoadFailed } from '../../components/LoadFailed'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsCard } from '../../components/SettingsCard'
import { SettingsDialog } from '../../components/SettingsDialog'
import { SettingsLoading } from '../../components/SettingsLoading'
import { SettingsSwitch } from '../../components/SettingsSwitch'
import { useLoaded } from '../../components/use-loaded'
import { usePeriodicRefresh } from '../../components/use-periodic-refresh'
import type { SettingsProblem } from '../../settings-errors'
import { checkWords, installationProblem, isOpen, isOurs, linesOf, nextOf, toOf, versionWords, whatOf } from './model'

const CARD = 'settings-installation'
/** What another administrator switched shows without a reload. */
const REFRESH_MS = 60_000

export default function InstallationCard({ orgId }: { orgId: string }) {
  const { state, reload, refresh, set } = useLoaded<Installation>(`installation:${orgId}`, () => platform.call('installation.get', { params: { orgId } }))
  usePeriodicRefresh(refresh, REFRESH_MS)
  if (state.status === 'loading') return <SettingsLoading />
  if (state.status === 'error') return <LoadFailed error={state.error} onRetry={reload} name="installation" />
  return <Card orgId={orgId} installation={state.data} onInstallation={set} />
}

export function Card({ orgId, installation, onInstallation }: { orgId: string; installation: Installation; onInstallation(next: Installation): void }) {
  const { t } = useTranslation()
  const [closing, setClosing] = useState<OutgoingKind | null>(null)
  const [busy, setBusy] = useState<OutgoingKind | null>(null)
  const [said, setSaid] = useState('')
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const { open, more } = linesOf(installation.outgoing)

  const put = async (kind: OutgoingKind, isOn: boolean) => {
    onInstallation(await platform.call('installation.switch', { params: { orgId }, body: { kind, isOn } }))
    setSaid(t(isOn ? 'web.settings.installation.said.on' : 'web.settings.installation.said.off', { name: toOf(kind, t) }))
  }
  const change = async (kind: OutgoingKind, isOn: boolean) => {
    if (busy) return
    setSaid('')
    setProblem(null)
    // work of people may hang on it, so that is said before it is done; our own two nobody needs
    if (!isOn && !isOurs(kind)) return setClosing(kind)
    setBusy(kind)
    try {
      await put(kind, isOn)
    } catch (error) {
      setProblem(installationProblem(error))
    } finally {
      setBusy(null)
    }
  }
  const rows = (lines: readonly OutgoingLine[]) => lines.map((line) => <Line key={line.kind} line={line} isBusy={busy === line.kind} onChange={(isOn) => void change(line.kind, isOn)} />)

  return (
    <SettingsCard
      id={CARD}
      icon={ServerCog}
      title={t('web.settings.installation.title')}
      subtitle={t('web.settings.installation.about')}
      toolbar={<span className="inline-block rounded-full bg-sunken px-2.5 py-1 text-caption font-medium text-secondary">{t('web.settings.installation.one')}</span>}
    >
      <span role="status" data-press-result="" className={said ? 'text-label-sm text-secondary' : 'sr-only'} data-installation-said="">{said}</span>
      <ProblemNotice problem={problem} inline />
      <table className="w-full border-collapse text-start text-label" data-installation-lines={installation.outgoing.length}>
        <caption className="sr-only">{t('web.settings.installation.caption')}</caption>
        <thead>
          <tr className="text-label-sm text-secondary">
            <th scope="col" className="w-1/2 py-2 pe-3 text-start font-medium">{t('web.settings.installation.column.to')}</th>
            <th scope="col" className="py-2 pe-3 text-start font-medium">{t('web.settings.installation.column.what')}</th>
            <th scope="col" className="py-2 text-end font-medium"><span className="sr-only">{t('web.settings.installation.column.switch')}</span></th>
          </tr>
        </thead>
        <tbody>{rows(open)}</tbody>
        {more.length > 0 && <More lines={more}>{rows(more)}</More>}
      </table>
      <Version orgId={orgId} installation={installation} onInstallation={onInstallation} />
      {closing && (
        <ConfirmDialog
          name="installation-off"
          title={t('web.settings.installation.close.title', { name: toOf(closing, t) })}
          description={t('web.settings.installation.close.about')}
          confirmLabel={t('web.settings.installation.close.confirm')}
          busyLabel={t('web.settings.network.saving')}
          onConfirm={async () => {
            await put(closing, false)
            setClosing(null)
          }}
          onClose={() => setClosing(null)}
          describe={installationProblem}
        />
      )}
    </SettingsCard>
  )
}

const CELL = 'border-t border-border py-2.5 align-middle'

function Line({ line, isBusy, onChange }: { line: OutgoingLine; isBusy: boolean; onChange(isOn: boolean): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const { kind, state, hosts, changed } = line
  const by = changed?.by && (state === 'on' || state === 'off') ? t(state === 'on' ? 'web.settings.installation.line.onBy' : 'web.settings.installation.line.offBy', { name: changed.by.name, date: formatDate(changed.at, { locale: i18n.language }) }) : null
  return (
    <tr data-outgoing={kind} data-state={state}>
      <th scope="row" className={`${CELL} pe-3 text-start font-normal`}>
        <span id={id} className="block break-words">{toOf(kind, t)}</span>
        {hosts.length > 0 && <span className="block break-all font-mono text-caption text-secondary" title={hosts.join(', ')}>{hosts.length > 2 ? t('web.settings.installation.line.hosts', { host: hosts[0], n: formatNumber(hosts.length - 1) }) : hosts.join(', ')}</span>}
      </th>
      <td className={`${CELL} pe-3`}>
        <span className="block break-words">{whatOf(line, t)}</span>
        {by && <span className="block text-caption text-secondary">{by}</span>}
      </td>
      <td className={`${CELL} text-end`}>
        {state === 'always' || state === 'not_set_up'
          ? <span className="text-label-sm text-secondary">{t(state === 'always' ? 'web.settings.installation.line.always' : 'web.settings.installation.line.notSetUp')}</span>
          : (
              <span className="inline-flex flex-col items-end gap-1 pointer-coarse:min-h-11 pointer-coarse:justify-center">
                <SettingsSwitch checked={state === 'on'} disabled={state === 'locked'} aria-disabled={isBusy || undefined} aria-labelledby={id} onChange={(event) => onChange(event.target.checked)} />
                {state === 'locked' && <span className="text-caption text-secondary">{t('web.settings.installation.line.locked')}</span>}
              </span>
            )}
      </td>
    </tr>
  )
}

/** The lines that nobody asks about first, behind a button that says how many there are and how many of them are on. */
function More({ lines, children }: { lines: readonly OutgoingLine[]; children: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const [isShown, setShown] = useState(false)
  return (
    <>
      <tbody id={id} hidden={!isShown}>{children}</tbody>
      <tbody>
        <tr>
          <td colSpan={3} className="border-t border-border pt-3">
            <SecondaryButton aria-expanded={isShown} aria-controls={id} onClick={() => setShown(!isShown)} data-installation-more="">
              {isShown ? t('web.settings.installation.more.less') : t('web.settings.installation.more.show', { count: lines.length, on: lines.filter(isOpen).length })}
            </SecondaryButton>
          </td>
        </tr>
      </tbody>
    </>
  )
}

function Version({ orgId, installation, onInstallation }: { orgId: string; installation: Installation; onInstallation(next: Installation): void }) {
  const { t, i18n } = useTranslation()
  const [check, setCheck] = useState<InstallationUpdate | null>(null)
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const { version, asked, outgoing } = installation
  const next = nextOf(version)
  const mayAsk = outgoing.some((line) => line.kind === 'updates' && line.state === 'on')
  const run = async (what: () => Promise<void>) => {
    if (isBusy) return
    setBusy(true)
    setProblem(null)
    try {
      await what()
    } catch (error) {
      setProblem(installationProblem(error))
    } finally {
      setBusy(false)
    }
  }
  const look = () => run(async () => onInstallation(await platform.call('installation.look', { params: { orgId } })))
  const tryNext = (name: string) => run(async () => setCheck(await platform.call('installation.update', { params: { orgId }, query: { version: name } })))
  const askedOn = asked && formatDate(asked.at, { locale: i18n.language })
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className={`min-w-0 flex-1 basis-48 break-words text-label ${version.isSupported === false ? 'font-medium text-destructive' : ''}`} data-installation-version={version.running?.name ?? ''}>
          {versionWords(version, t, i18n.language)}
        </p>
        <span className="flex flex-wrap gap-2">
          {mayAsk && <SecondaryButton aria-disabled={isBusy || undefined} onClick={() => void look()} data-installation-look="">{t('web.settings.installation.version.ask')}</SecondaryButton>}
          {next && <SecondaryButton aria-haspopup="dialog" aria-disabled={isBusy || undefined} onClick={() => void tryNext(next.name)} data-installation-check={next.name}>{t('web.settings.installation.version.check', { version: next.name })}</SecondaryButton>}
        </span>
      </div>
      <p role="status" className="text-label-sm text-secondary">
        {!mayAsk ? t('web.settings.installation.version.askOff')
          : asked && !asked.isAnswered ? t('web.settings.installation.version.noAnswer', { date: askedOn })
          : asked && !next ? t('web.settings.installation.version.newest', { date: askedOn })
          : asked ? t('web.settings.installation.version.asked', { date: askedOn }) : ''}
      </p>
      <ProblemNotice problem={problem} inline />
      {check && <UpdateDialog update={check} onClose={() => setCheck(null)} />}
    </div>
  )
}

export function UpdateDialog({ update, onClose }: { update: InstallationUpdate; onClose(): void }) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      name="installation-check"
      title={t('web.settings.installation.check.title', { version: update.version.name })}
      description={t(update.isReady ? 'web.settings.installation.check.ready' : 'web.settings.installation.check.notReady')}
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose}>{t('web.settings.installation.check.close')}</SecondaryButton>}
    >
      <ul className="flex flex-col gap-2 text-label">
        {update.checks.map((one) => (
          <li key={one.check} className="flex items-start gap-2" data-check={one.check} data-good={one.isGood}>
            {one.isGood ? <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" /> : <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />}
            <span className="min-w-0 break-words">{checkWords(one, t)}</span>
          </li>
        ))}
      </ul>
    </SettingsDialog>
  )
}
