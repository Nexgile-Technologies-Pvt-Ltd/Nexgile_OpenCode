/**
 * **Other ways in** (BTN-3): alarms from production, the API and MCP, the project's page for feedback, and forwarded emails. Each stands in
 * one line that says how it is, and opens below it with what there is to set up. Emails are there only where the service takes them.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link2, Mail, Siren, Webhook } from 'lucide-react'
import { API_TOKEN_SCOPES, type FeedbackAlarmAddress, type FeedbackMailAddressResult, type SpecProjectDetail } from '@nexgile/platform-client'
import { unlessGone, type SpecsProblem } from '../../specs-errors'
import { CreateTokenDialog } from '../../../account/tokens/CreateTokenDialog'
import { TokenRevealDialog } from '../../../account/tokens/TokenRevealDialog'
import type { CreatedToken } from '../../../account/tokens/token-form'
import { formatDate } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import { ToldValue, ToldValues } from '../../../settings/components/ToldValues'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { codeOf } from '../../../shell/errors'
import { useFlag } from '../../../shell/flags'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { isNotTheirs, NotRead, notRead, type Choices } from '../../components/choices'
import { ShellLink } from '../../components/parts'
import { SPECS_LINK } from '../../components/specs-styles'
import { mcpUrlOf } from '../../connect-agent/connect-agent-model'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { connectAgentPath } from '../../paths'
import { ALARM_TOOL_NAMES } from '../alarm-model'
import { FeedbackFormSettings } from '../FeedbackFormSettings'
import { feedbackProblem, type FeedbackProblem } from '../model'
import { FeedbackProblemNotice } from '../parts'
import { copyWhenThere } from './copy'
import { agoOf, type Part, type Words } from './model'
import { Card, Chip, CodeBlock, CopyButton, SMALL_BUTTON, Way } from './parts'

/** Whether an alarm or a message came is not told to an open page, so it asks this often. */
const WAYS_REFRESH_MS = 30_000

export interface OtherWaysProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  mayChange: boolean
  open: Part | null
  onOpen(part: Part | null): void
  onNotAllowed(): void
}

export function OtherWays({ org, project, client, mayChange, open, onOpen, onNotAllowed }: OtherWaysProps) {
  const { t } = useTranslation()
  const [alarms, setAlarms] = useState<FeedbackAlarmAddress | null>(null)
  /** Whether there is an address is not known: then nobody is offered to make the first one. */
  const [alarmsUnread, setAlarmsUnread] = useState<SpecsProblem | null>(null)
  const areAlarmsRead = useRef(false)
  const [isFormOn, setIsFormOn] = useState<boolean | null>(null)
  const [mail, setMail] = useState<FeedbackMailAddressResult | null>(null)
  const isOff = project.switchedOff !== undefined
  const areAlarmsOn = useFlag('specs.feedback_alarms', org.orgId)

  const refresh = useCallback(() => {
    const params = { orgId: org.orgId, projectId: project.id }
    // each for itself: a line whose answer fails says less, and the others stay as they are
    client.call('specs.feedbackAlarms.read', { params }).then(
      (answer) => {
        areAlarmsRead.current = true
        setAlarms(answer.address)
        setAlarmsUnread(null)
      },
      (error: unknown) => {
        const problem = notRead('alarmAddress', error)
        if (!areAlarmsRead.current && !isNotTheirs(problem)) setAlarmsUnread(problem)
      },
    )
    // a project whose system was switched off takes no feedback, so it has no address
    if (!isOff) client.call('specs.feedbackMail.get', { params }).then(setMail, () => {})
    if (mayChange) client.call('specs.feedback.form', { params }).then((form) => setIsFormOn(form.enabled), () => {})
  }, [client, org.orgId, project.id, mayChange, isOff])
  useEffect(refresh, [refresh])
  usePeriodicRefresh(refresh, WAYS_REFRESH_MS)

  const toggle = (part: Part) => (mayChange ? { isOpen: open === part, onPress: () => onOpen(open === part ? null : part) } : null)
  const action = (part: Part, label: string) => {
    const is = toggle(part)
    return is && { label: t(is.isOpen ? 'specs.feedback.connect.ways.close' : label), ...is }
  }
  const onOff = (isOn: boolean) => <Chip tone={isOn ? 'good' : 'quiet'}>{t(isOn ? 'specs.feedback.connect.ways.on' : 'specs.feedback.connect.ways.off')}</Chip>
  return (
    <Card title={t('specs.feedback.connect.ways.title')} data-connect-card="ways">
      <ul className="flex min-w-0 flex-col divide-y divide-border">
        <Way
          name="alarms"
          icon={Siren}
          title={t('specs.feedback.connect.ways.alarms')}
          text={alarms?.lastHeardAt ? <AlarmsHeard address={alarms} /> : t('specs.feedback.connect.ways.alarmsText')}
          state={alarms && onOff(alarms.enabled && areAlarmsOn)}
          action={action('alarms', alarms ? 'specs.feedback.connect.ways.change' : 'specs.feedback.connect.ways.setUp')}
          panel={<AlarmsPanel org={org} project={project} client={client} address={alarms} unread={{ problem: alarmsUnread, again: refresh }} isOn={areAlarmsOn} onChanged={setAlarms} />}
        />
        <Way
          name="api"
          icon={Webhook}
          title={t('specs.feedback.connect.ways.api')}
          text={t('specs.feedback.connect.ways.apiText')}
          action={action('api', 'specs.feedback.connect.ways.setUp')}
          panel={<ApiPanel org={org} project={project} />}
        />
        <Way
          name="form"
          icon={Link2}
          title={t('specs.feedback.connect.ways.form')}
          text={t('specs.feedback.connect.ways.formText')}
          state={mayChange && isFormOn !== null && onOff(isFormOn)}
          action={action('form', 'specs.feedback.connect.ways.change')}
          panel={<FeedbackFormSettings org={org} project={project} client={client} onNotAllowed={onNotAllowed} onChanged={(form) => setIsFormOn(form.enabled)} isPart />}
          isKept
        />
        {!isOff && mail?.available && <MailWay org={org} project={project} client={client} mail={mail} mayChange={mayChange} onChanged={setMail} open={open} onOpen={onOpen} />}
      </ul>
    </Card>
  )
}

function AlarmsHeard({ address }: { address: FeedbackAlarmAddress }) {
  const { t, i18n } = useTranslation()
  const at = address.lastHeardAt!
  const tool = address.lastHeardFrom && ALARM_TOOL_NAMES[address.lastHeardFrom]
  const when = agoOf(at, serverNow(), i18n.language, t('specs.feedback.desk.live.justNow'))
  return <span data-connect-alarms-heard="">{tool ? t('specs.feedback.connect.alarms.heardFrom', { when, tool }) : t('specs.feedback.connect.alarms.heard', { when })}</span>
}

/** Where each tool takes the address. The names are the tools' own, and stand in English there. */
const TOOL_PLACES: ReadonlyArray<readonly [tool: string, words: string]> = [
  ['Prometheus Alertmanager', 'specs.feedback.connect.alarms.alertmanager'],
  ['Grafana', 'specs.feedback.connect.alarms.grafana'],
  ['Sentry', 'specs.feedback.connect.alarms.sentry'],
  ['Datadog', 'specs.feedback.connect.alarms.datadog'],
  ['PagerDuty', 'specs.feedback.connect.alarms.pagerduty'],
]

const alarmsProblem = (error: unknown): FeedbackProblem => (codeOf(error) === 'stale' ? { key: 'specs.feedback.connect.alarms.stale' } : codeOf(error) === 'not_found' ? { key: 'specs.feedback.connect.alarms.gone' } : feedbackProblem(error))

function AlarmsPanel({ org, project, client, address, unread, isOn, onChanged }: Pick<OtherWaysProps, 'org' | 'project' | 'client'> & { address: FeedbackAlarmAddress | null; unread: Pick<Choices<unknown>, 'problem' | 'again'>; isOn: boolean; onChanged(address: FeedbackAlarmAddress | null): void }) {
  const { t } = useTranslation()
  const params = { orgId: org.orgId, projectId: project.id }
  /** Shown once: it is in no answer after this one, and goes with the panel. */
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const [asks, setAsks] = useState<'new' | 'remove' | null>(null)
  const running = useRef(false)

  async function run(work: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await work()
    } catch (error) {
      setProblem(alarmsProblem(error))
      // somebody else changed it: the page shows what there is now
      if (['stale', 'not_found'].includes(codeOf(error) ?? '')) client.call('specs.feedbackAlarms.read', { params }).then((answer) => onChanged(answer.address), () => {})
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const make = async () => {
    const made = await client.call('specs.feedbackAlarms.make', { params, body: { madeAt: address?.madeAt ?? null } })
    setUrl(made.url)
    onChanged(made.address)
  }

  return (
    <>
      {!isOn && <Notice tone="info">{t('specs.feedback.connect.alarms.flagOff')}</Notice>}
      <p className="text-label-sm">{t('specs.feedback.connect.alarms.text')}</p>
      {url && (
        <div className="flex min-w-0 flex-col gap-2" data-connect-alarms-made="">
          <Notice tone="info">{t('specs.feedback.connect.alarms.once')}</Notice>
          <ToldValues><ToldValue name="alarms" label={t('specs.feedback.connect.alarms.address')} value={url} copy /></ToldValues>
        </div>
      )}
      {!address && unread.problem ? (
        <NotRead choices={unread} />
      ) : !address ? (
        <PrimaryButton className={`${SMALL_BUTTON} self-start`} disabled={busy} onClick={() => void run(make)} data-connect-alarms-make="">{t(busy ? 'specs.feedback.connect.alarms.making' : 'specs.feedback.connect.alarms.make')}</PrimaryButton>
      ) : (
        <>
          {!url && <p className="text-label-sm text-foreground/70">{t('specs.feedback.connect.alarms.there', { ends: address.ends, day: formatDate(address.madeAt) })}</p>}
          <div className="flex min-w-0 flex-wrap gap-2">
            <SecondaryButton className={SMALL_BUTTON} disabled={busy} onClick={() => void run(async () => onChanged((await client.call('specs.feedbackAlarms.update', { params, body: { enabled: !address.enabled } })).address))} data-connect-alarms-switch={address.enabled ? 'off' : 'on'}>{t(address.enabled ? 'specs.feedback.connect.settings.switchOff' : 'specs.feedback.connect.settings.switchOn')}</SecondaryButton>
            <SecondaryButton className={SMALL_BUTTON} disabled={busy} onClick={() => setAsks('new')} data-connect-alarms-new="">{t('specs.feedback.connect.alarms.new')}</SecondaryButton>
            <SecondaryButton className={SMALL_BUTTON} disabled={busy} onClick={() => setAsks('remove')} data-connect-alarms-remove="">{t('specs.feedback.connect.alarms.remove')}</SecondaryButton>
          </div>
        </>
      )}
      <FeedbackProblemNotice problem={problem} />
      <div className="flex min-w-0 flex-col gap-1.5">
        <h4 className="text-label-sm font-semibold">{t('specs.feedback.connect.alarms.where')}</h4>
        <dl className="grid min-w-0 gap-x-4 gap-y-1 text-label-sm @md:grid-cols-[auto_minmax(0,1fr)]">
          {TOOL_PLACES.map(([tool, words]) => (
            <div key={tool} className="contents"><dt className="font-medium">{tool}</dt><dd className="min-w-0 text-foreground/70 wrap-anywhere @max-md:pb-1.5">{t(words)}</dd></div>
          ))}
          <div className="contents"><dt className="font-medium">{t('specs.feedback.connect.alarms.other')}</dt><dd className="min-w-0 text-foreground/70 wrap-anywhere">{t('specs.feedback.connect.alarms.otherText')}</dd></div>
        </dl>
      </div>
      {asks === 'new' && (
        <ConfirmDialog
          name="alarms-new"
          title={t('specs.feedback.connect.alarms.newTitle')}
          description={<p>{t('specs.feedback.connect.alarms.newText')}</p>}
          confirmLabel={t('specs.feedback.connect.alarms.new')}
          busyLabel={t('specs.feedback.connect.alarms.making')}
          describe={alarmsProblem}
          onClose={() => setAsks(null)}
          onConfirm={async () => {
            await make()
            setAsks(null)
          }}
        />
      )}
      {asks === 'remove' && (
        <ConfirmDialog
          name="alarms-remove"
          danger
          title={t('specs.feedback.connect.alarms.removeTitle')}
          description={<p>{t('specs.feedback.connect.alarms.removeText')}</p>}
          confirmLabel={t('specs.feedback.connect.alarms.remove')}
          busyLabel={t('specs.feedback.connect.removing')}
          describe={alarmsProblem}
          onClose={() => setAsks(null)}
          onConfirm={async () => {
            await unlessGone(client.call('specs.feedbackAlarms.remove', { params }))
            setUrl(null)
            onChanged(null)
            setAsks(null)
          }}
        />
      )}
    </>
  )
}

/** The one right that such a key has. */
const FEEDBACK_ONLY = API_TOKEN_SCOPES.filter(({ scope }) => scope === 'feedback:write')

/** What a program sends, with the key in the place where people expect one. */
export const requestOf = (origin: string, orgId: string, projectId: string): string => `curl -X POST "${origin}/api/v1/orgs/${orgId}/spec-projects/${projectId}/feedback" \\
  -H "Authorization: Bearer $NEXGILE_TOKEN" -H "Content-Type: application/json" \\
  -d '{"title":"The basket is empty","body":"I had filled it on the phone."}'`

function ApiPanel({ org, project }: Pick<OtherWaysProps, 'org' | 'project'>) {
  const { t } = useTranslation()
  const [isMaking, setIsMaking] = useState(false)
  const [made, setMade] = useState<CreatedToken | null>(null)
  const code = useRef<HTMLPreElement>(null)
  const request = requestOf(window.location.origin, org.orgId, project.id)
  return (
    <>
      <p className="text-label-sm">{t('specs.feedback.connect.api.text')}</p>
      <PrimaryButton className={`${SMALL_BUTTON} self-start`} onClick={() => setIsMaking(true)} data-connect-api-key="">{t('specs.feedback.connect.api.make')}</PrimaryButton>
      <div className="flex min-w-0 flex-col gap-2">
        <h4 className="text-label-sm font-semibold">{t('specs.feedback.connect.api.request')}</h4>
        <CodeBlock label={t('specs.feedback.connect.api.request')} code={request} codeRef={code} data-connect-api-request="" />
        <CopyButton words={request} label={t('specs.feedback.connect.lines.copy')} copiedLabel={t('specs.feedback.connect.copy.done')} codeOf={() => code.current} />
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <h4 className="text-label-sm font-semibold">{t('specs.feedback.connect.api.mcp')}</h4>
        <p className="text-label-sm text-foreground/70">{t('specs.feedback.connect.api.mcpText')}</p>
        <ToldValues><ToldValue name="mcp" label={t('specs.feedback.connect.api.mcpAddress')} value={mcpUrlOf(null, window.location.origin)} copy /></ToldValues>
        <ShellLink href={connectAgentPath(org.slug)} className={`${SPECS_LINK} self-start text-label-sm`}>{t('specs.feedback.connect.api.mcpHow')}</ShellLink>
      </div>
      {isMaking && (
        <CreateTokenDialog
          orgId={org.orgId}
          who={org}
          scopes={FEEDBACK_ONLY}
          chosen={['feedback:write']}
          title={t('specs.feedback.connect.api.make')}
          onClose={() => setIsMaking(false)}
          onCreated={(answer) => {
            setIsMaking(false)
            setMade(answer)
          }}
        />
      )}
      {made && <TokenRevealDialog token={made.token} name={made.apiToken.name} onClose={() => setMade(null)} />}
    </>
  )
}

function MailWay({ org, project, client, mail, mayChange, onChanged, open, onOpen }: Pick<OtherWaysProps, 'org' | 'project' | 'client' | 'mayChange' | 'open' | 'onOpen'> & { mail: FeedbackMailAddressResult; onChanged(mail: FeedbackMailAddressResult): void }) {
  const { t } = useTranslation()
  const params = { orgId: org.orgId, projectId: project.id }
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<Words | null>(null)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const [asks, setAsks] = useState<'new' | 'remove' | null>(null)
  const address = mail.mail?.address ?? null

  async function copy() {
    if (busy) return
    setBusy(true)
    setProblem(null)
    setSaid(null)
    // the first press makes the address
    const there = address
      ? Promise.resolve(address)
      : client.call('specs.feedbackMail.make', { params, body: {} }).then((made) => {
          onChanged(made)
          return made.mail!.address
        })
    const copied = copyWhenThere(there)
    copied.catch(() => {})
    try {
      await there
      await copied.then(
        () => setSaid({ key: 'specs.feedback.connect.email.copied' }),
        () => setSaid({ key: 'specs.feedback.connect.email.notCopied' }),
      )
    } catch (error) {
      setProblem(feedbackProblem(error))
    } finally {
      setBusy(false)
    }
  }

  if (!address && !mayChange) return null
  const isOpen = open === 'email'
  return (
    <Way
      name="email"
      icon={Mail}
      title={t('specs.feedback.connect.ways.email')}
      text={
        <>
          {address ? <span className="select-all" data-connect-mail="">{address}</span> : t('specs.feedback.connect.ways.emailText')}
          <span role="status" data-press-result="" className="block text-foreground empty:hidden">{said ? t(said.key, said.values) : ''}</span>
          {problem && <span role="alert" className="block text-destructive">{t(problem.key, problem.values)}</span>}
        </>
      }
      state={<SecondaryButton className={SMALL_BUTTON} disabled={busy} aria-busy={busy || undefined} onClick={() => void copy()} data-connect-mail-copy="">{t('specs.feedback.connect.ways.copyAddress')}</SecondaryButton>}
      action={mayChange && address ? { label: t(isOpen ? 'specs.feedback.connect.ways.close' : 'specs.feedback.connect.ways.change'), isOpen, onPress: () => onOpen(isOpen ? null : 'email') } : null}
      panel={
        <>
          <ul className="flex min-w-0 list-disc flex-col gap-1 ps-5 text-label-sm">
            <li>{t('specs.feedback.connect.email.who')}</li>
            <li>{t('specs.feedback.connect.email.what')}</li>
          </ul>
          <div className="flex min-w-0 flex-wrap gap-2">
            <SecondaryButton className={SMALL_BUTTON} onClick={() => setAsks('new')} data-connect-mail-new="">{t('specs.feedback.connect.email.new')}</SecondaryButton>
            <SecondaryButton className={SMALL_BUTTON} onClick={() => setAsks('remove')} data-connect-mail-remove="">{t('specs.feedback.connect.email.remove')}</SecondaryButton>
          </div>
          {asks && address && (
            <ConfirmDialog
              name={`mail-${asks}`}
              danger={asks === 'remove'}
              title={t(asks === 'new' ? 'specs.feedback.connect.email.newTitle' : 'specs.feedback.connect.email.removeTitle')}
              description={<p>{t('specs.feedback.connect.email.oldEnds')}</p>}
              confirmLabel={t(asks === 'new' ? 'specs.feedback.connect.email.new' : 'specs.feedback.connect.email.remove')}
              busyLabel={t(asks === 'new' ? 'specs.feedback.connect.alarms.making' : 'specs.feedback.connect.removing')}
              describe={feedbackProblem}
              onClose={() => setAsks(null)}
              onConfirm={async () => {
                onChanged(await (asks === 'new' ? client.call('specs.feedbackMail.make', { params, body: { replace: address } }) : client.call('specs.feedbackMail.remove', { params })))
                setSaid(null)
                if (asks === 'remove') onOpen(null)
                setAsks(null)
              }}
            />
          )}
        </>
      }
    />
  )
}
