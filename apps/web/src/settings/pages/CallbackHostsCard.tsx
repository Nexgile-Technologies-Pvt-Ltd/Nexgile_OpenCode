/**
 * **Addresses that hear of changes** on Settings, API tokens (DOR-2, `docs/cloud/api-threads.md`): the hosts that the receivers of scripts may be
 * on, each with the secret that signs the calls there, and what was sent there last. Shown while `cloud.start_outside` is on, to
 * owners and admins, as the page itself.
 *
 * A secret is shown once, when it is made. It leaves this page's state when the dialog closes.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Webhook } from 'lucide-react'
import type { CallbackHost, CallbackHostSecret } from '@nexgile/platform-client'
import { TokenRevealDialog } from '../../account/tokens/TokenRevealDialog'
import { dateTimeFormat } from '../../format'
import { guidePath } from '../../guides/guides'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { mayStandThere } from '../../shell/errors'
import { platform } from '../../shell/platform'
import { useToday } from '../../shell/use-now'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { ListEmpty } from '../components/SettingsList'
import { SettingsTableSkeleton } from '../components/SettingsLoading'
import { useLoaded } from '../components/use-loaded'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { formatDate, formatShortDateTime } from '../format'
import type { SettingsProblem } from '../settings-errors'
import { answerOf, CALLS_REFRESH_MS, changeOf, hostProblem, type HostCall } from './callback-hosts-model'

const LINK = 'font-medium text-accent underline underline-offset-4'
const CELL = 'px-3 py-2 text-start align-top'
const COLUMNS = ['web.settings.apiTokens.hosts.when', 'web.settings.apiTokens.hosts.change', 'web.settings.apiTokens.hosts.answer'] as const
const ASKED = {
  renew: { title: 'web.settings.apiTokens.hosts.renewTitle', body: 'web.settings.apiTokens.hosts.renewBody', confirm: 'web.settings.apiTokens.hosts.renewConfirm', busy: 'web.settings.apiTokens.hosts.renewBusy' },
  remove: { title: 'web.settings.apiTokens.hosts.removeTitle', body: 'web.settings.apiTokens.hosts.removeBody', confirm: 'web.settings.apiTokens.hosts.removeConfirm', busy: 'web.settings.apiTokens.hosts.removeBusy' },
} as const

/** What was sent to one host, the newest first. */
export function HostCalls({ host, calls, now }: { host: string; calls: readonly HostCall[]; now: number }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  if (calls.length === 0) return <p className="text-label-sm text-secondary" data-callback-calls="0">{t('web.settings.apiTokens.hosts.noCalls')}</p>
  const isToday = (iso: string) => new Date(iso).toDateString() === new Date(now).toDateString()
  const time = (iso: string) => (isToday(iso) ? dateTimeFormat(locale, { timeStyle: 'medium' }).format(new Date(iso)) : formatShortDateTime(iso, locale) ?? '')
  return (
    <div className="relative min-w-0 overflow-x-auto">
      <table className="w-full min-w-[26rem] text-label-sm" data-callback-calls={calls.length}>
        <caption className="sr-only">{t('web.settings.apiTokens.hosts.sentTo', { host })}</caption>
        <thead>
          <tr className="border-b border-border text-secondary">
            {COLUMNS.map(key => <th key={key} scope="col" className={`${CELL} font-medium`}>{t(key)}</th>)}
          </tr>
        </thead>
        <tbody>
          {calls.map(call => (
            <tr key={call.id} className="border-b border-border last:border-b-0" data-callback-call={call.state}>
              <td className={`${CELL} whitespace-nowrap tabular-nums`}><time dateTime={call.at}>{time(call.at)}</time></td>
              <td className={CELL}>
                <span dir="ltr" className="block wrap-anywhere">{changeOf(call)}</span>
                <span dir="auto" className="block text-caption text-secondary wrap-anywhere">{call.title}</span>
              </td>
              <td className={`${CELL} wrap-anywhere ${call.state === 'given_up' ? 'text-destructive' : ''}`}>{answerOf(call, t, time)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function HostPart({ host, now, onRenew, onRemove }: { host: CallbackHost; now: number; onRenew(): void; onRemove(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const date = formatDate(host.addedAt, locale) ?? ''
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-4" data-callback-host={host.host}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
          <h3 id={id} className="flex flex-wrap items-center gap-2 text-label font-semibold">
            <span className="min-w-0 wrap-anywhere">{t('web.settings.apiTokens.hosts.sentTo', { host: host.host })}</span>
            <span className="rounded-full bg-success-tint px-2.5 py-0.5 text-caption font-medium text-success" data-callback-signed="">{t('web.settings.apiTokens.hosts.signed')}</span>
          </h3>
          <p className="text-label-sm text-secondary wrap-anywhere">
            {host.addedBy?.name ? t('web.settings.apiTokens.hosts.allowedBy', { name: host.addedBy.name, date }) : t('web.settings.apiTokens.hosts.allowedOn', { date })}
            {' '}
            {t('web.settings.apiTokens.hosts.secretEnds', { end: host.secretEnds })}
            {host.oldSecretUntil && ` ${t('web.settings.apiTokens.hosts.oldSecret', { time: formatShortDateTime(host.oldSecretUntil, locale) ?? '' })}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <SecondaryButton onClick={onRenew} aria-label={t('web.settings.apiTokens.hosts.renewOf', { host: host.host })} className="!text-label-sm" data-callback-renew="">{t('web.settings.apiTokens.hosts.renew')}</SecondaryButton>
          <SecondaryButton onClick={onRemove} aria-label={t('web.settings.apiTokens.hosts.removeOf', { host: host.host })} className="!text-label-sm !text-destructive" data-callback-remove="">{t('web.settings.apiTokens.hosts.remove')}</SecondaryButton>
        </div>
      </div>
      <HostCalls host={host.host} calls={host.calls} now={now} />
    </section>
  )
}

type Dialog = { kind: 'renew' | 'remove'; host: CallbackHost }

export function CallbackHostsCard() {
  useToday()
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<(SettingsProblem & { field?: boolean }) | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [shown, setShown] = useState<CallbackHostSecret | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const running = useRef(false)
  const params = { orgId: org.orgId }
  const { state, reload, refresh, set } = useLoaded(`callback-hosts:${org.orgId}`, async () => (await platform.call('callbackHosts.list', { params })).hosts)
  usePeriodicRefresh(refresh, CALLS_REFRESH_MS)
  const hosts = state.status === 'ready' ? state.data : []

  const made = (answer: CallbackHostSecret) => {
    setShown(answer)
    set([...hosts.filter(h => h.id !== answer.host.id), answer.host].sort((a, b) => (a.host < b.host ? -1 : 1)))
  }

  async function allow() {
    if (running.current) return
    const host = typed.trim()
    if (!host) {
      setProblem({ key: 'web.settings.apiTokens.hosts.problem.host', field: true })
      field.current?.focus()
      return
    }
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      made(await platform.call('callbackHosts.add', { params, body: { host } }))
      setTyped('')
    } catch (error) {
      if (mayStandThere(error, 'host_there')) refresh()
      const found = hostProblem(error, host)
      setProblem(found)
      if (found.field) field.current?.focus()
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <SettingsCard
      id={`${id}-title`}
      icon={Webhook}
      title={t('web.settings.apiTokens.hosts.title')}
      subtitle={
        <p className="max-w-prose">
          {t('web.settings.apiTokens.hosts.intro')}{' '}
          <a href={guidePath('api-threads')} target="_blank" rel="noreferrer noopener" className={LINK} data-callback-guide="">{t('web.settings.apiTokens.hosts.guide')}</a>
        </p>
      }
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void allow()
        }}
        className="flex flex-wrap items-start gap-3"
        data-callback-form=""
      >
        <div className="min-w-0 flex-1 basis-64">
          <TextField
            ref={field}
            id={`${id}-host`}
            label={t('web.settings.apiTokens.hosts.field')}
            hint={t('web.settings.apiTokens.hosts.fieldHint')}
            error={problem?.field ? t(problem.key, problem.values) : null}
            value={typed}
            readOnly={busy}
            dir="ltr"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={event => setTyped(event.target.value)}
            className="w-full"
          />
        </div>
        <PrimaryButton type="submit" aria-disabled={busy} className="mt-[1.625rem] min-h-9 max-sm:mt-0 max-sm:w-full" data-callback-add="">{busy ? t('web.settings.apiTokens.hosts.adding') : t('web.settings.apiTokens.hosts.add')}</PrimaryButton>
      </form>
      {problem && !problem.field && <ProblemNotice problem={problem} />}
      {state.status === 'loading' && <SettingsTableSkeleton />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
      {state.status === 'ready' && hosts.length === 0 && <ListEmpty icon={Webhook} title={t('web.settings.apiTokens.hosts.none')} />}
      {hosts.map(host => <HostPart key={host.id} host={host} now={serverNow()} onRenew={() => setDialog({ kind: 'renew', host })} onRemove={() => setDialog({ kind: 'remove', host })} />)}

      {dialog && (
        <ConfirmDialog
          name={`callback-${dialog.kind}`}
          danger={dialog.kind === 'remove'}
          title={t(ASKED[dialog.kind].title, { host: dialog.host.host })}
          description={<p>{t(ASKED[dialog.kind].body)}</p>}
          confirmLabel={t(ASKED[dialog.kind].confirm)}
          busyLabel={t(ASKED[dialog.kind].busy)}
          onConfirm={async () => {
            const { kind, host } = dialog
            const at = { params: { ...params, hostId: host.id } }
            if (kind === 'renew') made(await platform.call('callbackHosts.renew', at))
            else {
              await platform.call('callbackHosts.remove', at)
              set(hosts.filter(h => h.id !== host.id))
            }
            // that a host is on the list already is not so any more once it was taken off
            setProblem(null)
            setDialog(null)
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {shown && (
        <TokenRevealDialog
          of="secret"
          token={shown.secret}
          name={shown.host.host}
          onClose={() => {
            setShown(null)
            field.current?.focus()
          }}
        />
      )}
    </SettingsCard>
  )
}
