/**
 * **Your own key** on Settings, Sign-in and data (CTL-9, docs/cloud/customer-keys.md): which key in the customer's cloud the organisation's data lies under, whether
 * it works, what lies under it and what does not, how far a change-over is, and the way back. Owners change it; an Admin reads it.
 */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { KeySquare } from 'lucide-react'
import { CUSTOMER_KEY_MINUTES, type CustomerKey, type CustomerKeyPage, type KeyMove } from '@nexgile/platform-client'
import { dateTimeFormat, formatNumber, formatRelative } from '../../../format'
import { guidePath } from '../../../guides/guides'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { shortName } from '../../../shell/display'
import { platform } from '../../../shell/platform'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsCard } from '../../components/SettingsCard'
import { formatShortDateTime } from '../../format'
import type { SettingsProblem } from '../../settings-errors'
import { CopyIt } from '../cloud-sign-in/parts'
import { KeySteps } from './KeySteps'
import { FAULT_KEYS, isMoving, KEY_CLOUD_NAMES, KIND_KEYS, REASON_KEYS, STEP_KEYS, WAY_KEYS } from './model'
import { NameKeyDialog } from './NameKeyDialog'
import { isKeyChanged, keyProblem } from './problems'
import { useDrawnEachMinute } from '../../../shell/use-now'

const PILL = 'inline-block rounded-full px-2.5 py-0.5 text-caption font-medium'
const LINK = 'font-medium text-accent underline underline-offset-4'

type Open = 'name' | 'use' | 'return' | 'remove'

interface KeyCardProps {
  orgId: string
  orgName: string
  page: CustomerKeyPage
  mayChange: boolean
  onPage(page: CustomerKeyPage): void
  /** Reads it again behind what is shown. */
  onStale(): void
}

/** What was begun goes on in the background: once it is done, that is said instead. */
const hasEnded = (said: { isStart: boolean }, key: CustomerKey): boolean => said.isStart && !isMoving(key.state)

export function KeyCard({ orgId, orgName, page, mayChange, onPage, onStale }: KeyCardProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<Open | null>(null)
  const [said, setSaid] = useState<{ words: string; isStart: boolean } | null>(null)
  const { key } = page
  const organisation = shortName(orgName, 80)
  const done = (next: CustomerKeyPage, words: string) => {
    onPage(next)
    setOpen(null)
    setSaid({ words, isStart: next.key !== null && isMoving(next.key.state) })
  }
  const version = key?.version ?? 0
  /** One of the three that only confirm; what somebody else did meanwhile is read first. */
  const ask = async (work: () => Promise<CustomerKeyPage>, words: string) => {
    setSaid(null)
    try {
      done(await work(), words)
    } catch (error) {
      if (isKeyChanged(error)) onStale()
      // the platform kept what the check said
      else void platform.call('customerKey.get', { params: { orgId } }).then(onPage, () => undefined)
      throw error
    }
  }
  const cloud = key ? t(KEY_CLOUD_NAMES[key.settings.cloud]) : ''
  return (
    <div className="contents" data-own-key={key?.state ?? 'none'}>
      <SettingsCard id="settings-own-key" icon={KeySquare} title={t('web.settings.ownKey.title')} toolbar={key ? <StatePill value={key} /> : undefined}>
        {!key && <p className="text-label-sm">{t('web.settings.ownKey.none', { organisation, minutes: CUSTOMER_KEY_MINUTES })}</p>}
        {key && <Trouble value={key} organisation={organisation} />}
        {key && <Rows orgId={orgId} value={key} mayChange={mayChange} onPage={onPage} onStale={onStale} />}
        {key?.move && <Move move={key.move} />}
        <Kinds page={page} isPlanned={!key || key.state === 'named'} />
        <p className="text-label-sm text-secondary">
          {t('web.settings.ownKey.minutes', { count: CUSTOMER_KEY_MINUTES, number: formatNumber(CUSTOMER_KEY_MINUTES) })}{' '}
          <a href={guidePath('customer-keys')} target="_blank" rel="noopener" className={LINK}>{t('web.settings.ownKey.guide')}</a>
        </p>
        {key && <WayBack page={page} value={key} />}
        <p role="status" data-press-result="" className="text-label-sm font-medium empty:hidden" data-own-key-said="">{said && key && hasEnded(said, key) ? t('web.settings.ownKey.said.done') : said?.words}</p>
        {mayChange ? <Buttons value={key} isOffered={page.isOffered} onOpen={(what) => { setSaid(null); setOpen(what) }} /> : <p className="text-label-sm text-secondary" data-own-key-reads="">{t('web.settings.ownKey.ownersOnly')}</p>}
      </SettingsCard>
      {open === 'name' && <NameKeyDialog orgId={orgId} page={page} onSaved={(next) => done(next, t(key && key.state !== 'named' ? 'web.settings.ownKey.said.another' : 'web.settings.ownKey.said.named'))} onStale={onStale} onClose={() => setOpen(null)} />}
      {open === 'use' && key && (
        <ConfirmDialog
          name="own-key-use" title={t('web.settings.ownKey.use.title')} confirmLabel={t('web.settings.ownKey.use.confirm')} busyLabel={t('web.settings.ownKey.use.busy')} describe={keyProblem} onClose={() => setOpen(null)}
          description={<><p>{t('web.settings.ownKey.use.text', { organisation, cloud })}</p><p className="font-medium">{t('web.settings.ownKey.use.lost')}</p><p>{t('web.settings.ownKey.use.goOn')}</p></>}
          onConfirm={() => ask(() => platform.call('customerKey.use', { params: { orgId }, body: { version } }), t('web.settings.ownKey.said.started'))}
        />
      )}
      {open === 'return' && key && (
        <ConfirmDialog
          name="own-key-return" title={t('web.settings.ownKey.return.title')} confirmLabel={t('web.settings.ownKey.return.confirm')} busyLabel={t('web.settings.ownKey.use.busy')} describe={keyProblem} onClose={() => setOpen(null)}
          description={<><p>{t('web.settings.ownKey.return.text', { organisation })}</p><p>{t('web.settings.ownKey.return.until')}</p></>}
          onConfirm={() => ask(() => platform.call('customerKey.return', { params: { orgId }, body: { version } }), t('web.settings.ownKey.said.started'))}
        />
      )}
      {open === 'remove' && key && (
        <ConfirmDialog
          name="own-key-remove" title={t('web.settings.ownKey.remove.title')} confirmLabel={t('web.settings.ownKey.remove.confirm')} busyLabel={t('web.settings.ownKey.remove.busy')} describe={keyProblem} onClose={() => setOpen(null)}
          description={<p>{t('web.settings.ownKey.remove.text')}</p>}
          onConfirm={() => ask(() => platform.call('customerKey.remove', { params: { orgId }, query: { version } }), t('web.settings.ownKey.said.removed'))}
        />
      )}
    </div>
  )
}

/** "3 December", and the year when it is another one. */
function dayOf(iso: string, locale: string): string {
  const at = new Date(iso)
  return dateTimeFormat(locale, { day: 'numeric', month: 'long', ...(at.getFullYear() !== new Date(serverNow()).getFullYear() && { year: 'numeric' }) }).format(at)
}

function StatePill({ value }: { value: CustomerKey }) {
  const { t, i18n } = useTranslation()
  const tone = value.trouble ? 'bg-destructive-tint text-destructive' : value.state === 'in_use' ? 'bg-accent-tint text-accent' : 'bg-info-tint text-info'
  const words = value.trouble ? t(value.trouble.what === 'refused' ? 'web.settings.ownKey.state.refused' : 'web.settings.ownKey.state.noAnswer')
    : value.state === 'in_use' ? (value.usedSince ? t('web.settings.ownKey.state.inUseSince', { day: dayOf(value.usedSince, i18n.language || 'en') }) : t('web.settings.ownKey.state.inUse'))
      : t(value.state === 'named' ? 'web.settings.ownKey.state.named' : 'web.settings.ownKey.state.moving')
  return <span className={`${PILL} ${tone}`} data-own-key-state="">{words}</span>
}

function Trouble({ value, organisation }: { value: CustomerKey; organisation: string }) {
  const { t, i18n } = useTranslation()
  if (!value.trouble) return null
  const { what, since, said, isLocked } = value.trouble
  const at = formatShortDateTime(since, i18n.language || 'en') ?? ''
  return (
    <div data-own-key-trouble={what}>
      <Notice>
        {t(isLocked ? 'web.settings.ownKey.trouble.locked' : what === 'refused' ? 'web.settings.ownKey.trouble.refused' : 'web.settings.ownKey.trouble.noAnswer', { organisation, since: at })}
        {said && <>{' '}{t('web.settings.cloudSignIn.check.says')}{' '}<bdi className="font-mono wrap-anywhere">{said}</bdi></>}
      </Notice>
    </div>
  )
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 border-b border-border py-2.5 text-label-sm last:border-b-0 @max-[20rem]:grid-cols-1">
      <dt className="text-secondary">{name}</dt>
      <dd className="flex min-w-0 flex-wrap items-center justify-between gap-2">{children}</dd>
    </div>
  )
}

function Rows({ orgId, value, mayChange, onPage, onStale }: { orgId: string; value: CustomerKey; mayChange: boolean } & Pick<KeyCardProps, 'onPage' | 'onStale'>) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const running = useRef(false)
  const { check, settings } = value

  async function checkNow() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      onPage(await platform.call('customerKey.check', { params: { orgId }, body: { version: value.version } }))
    } catch (error) {
      if (isKeyChanged(error)) onStale()
      setProblem(keyProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const when = check ? formatRelative(check.at, serverNow(), { locale: i18n.language || 'en' }) : ''
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <dl className="flex min-w-0 flex-col">
        <Row name={t('web.settings.ownKey.key')}>
          <span className="flex min-w-0 flex-1 items-center gap-1">
            <code dir="ltr" title={settings.key} className="min-w-0 truncate font-mono" data-own-key-name="">{settings.key}</code>
            <CopyIt name={t('web.settings.ownKey.key')} value={settings.key} />
          </span>
        </Row>
        <Row name={t('web.settings.ownKey.checked')}>
          <span role="status" className="min-w-0" data-own-key-check={check ? (check.failed ? check.failed.fault : 'works') : 'never'}>
            {isBusy ? t('web.settings.cloudSignIn.check.busy') : !check ? t('web.settings.ownKey.never') : check.failed ? <span className="text-destructive">{t('web.settings.ownKey.checkFailed', { when, step: t(STEP_KEYS[check.failed.step]) })}</span> : t('web.settings.ownKey.checkWorked', { when })}
          </span>
          {mayChange && <SecondaryButton disabled={isBusy} onClick={() => void checkNow()} data-own-key-check-now="">{t('web.settings.ownKey.check')}</SecondaryButton>}
        </Row>
      </dl>
      {check?.failed && !isBusy && (
        <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-own-key-fault="">
          <p>{t(FAULT_KEYS[check.failed.fault])}</p>
          {check.failed.said && <p className="text-secondary wrap-anywhere">{t('web.settings.cloudSignIn.check.says')} <bdi className="font-mono">{check.failed.said}</bdi></p>}
        </div>
      )}
      <ProblemNotice problem={problem} inline />
    </div>
  )
}

function Move({ move }: { move: KeyMove }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const share = move.filesOfAll > 0 ? Math.min(100, Math.floor((move.files / move.filesOfAll) * 100)) : null
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-sunken p-3 text-label-sm" data-own-key-move={move.way}>
      <p id={`${id}-name`} className="font-medium">{t(move.way === 'in' ? 'web.settings.ownKey.move.in' : 'web.settings.ownKey.move.out')}</p>
      <div role="progressbar" aria-labelledby={`${id}-name`} aria-describedby={`${id}-far`} aria-valuemin={0} aria-valuemax={100} {...(share !== null && { 'aria-valuenow': share })} className="h-1.5 w-full overflow-hidden rounded-full bg-fill-hover">
        <div className="h-full rounded-full bg-accent motion-safe:transition-[width]" style={{ width: `${share ?? 0}%` }} />
      </div>
      <p id={`${id}-far`} className="text-secondary" data-own-key-far="">
        {t('web.settings.ownKey.move.values', { count: move.values, number: formatNumber(move.values) })}{' · '}{t('web.settings.ownKey.move.files', { count: move.filesOfAll, done: formatNumber(move.files), number: formatNumber(move.filesOfAll) })}
      </p>
      {move.stuck ? (
        <p className="text-destructive" data-own-key-stuck={move.stuck.why}>
          {t({ key: 'web.settings.ownKey.stuck.key', storage: 'web.settings.ownKey.stuck.storage', other: 'web.settings.ownKey.stuck.other' }[move.stuck.why], { since: formatShortDateTime(move.stuck.since, i18n.language || 'en') ?? '' })}
        </p>
      ) : <p className="text-secondary">{t('web.settings.ownKey.move.goOn')}</p>}
    </div>
  )
}

/** What lies under the key, and what does not, with the reason. */
function Kinds({ page, isPlanned }: { page: CustomerKeyPage; isPlanned: boolean }) {
  const { t } = useTranslation()
  return (
    <table className="w-full border-collapse text-start text-label-sm" data-own-key-kinds="">
      <thead>
        <tr className="border-b border-border">
          <th scope="col" className="py-2 pe-3 text-start text-caption font-medium text-secondary">{t(isPlanned ? 'web.settings.ownKey.kindsPlanned' : 'web.settings.ownKey.kinds')}</th>
          <th scope="col" className="sr-only">{t('web.settings.ownKey.isUnder')}</th>
        </tr>
      </thead>
      <tbody>
        {page.kinds.map(({ kind, isUnder, why }) => (
          <tr key={kind} className="border-b border-border last:border-b-0" data-own-key-kind={kind}>
            <th scope="row" className="py-2.5 pe-3 text-start align-top font-normal">{t(KIND_KEYS[kind])}</th>
            <td className="w-[46%] py-2 align-top"><span className={`${PILL} ${isUnder ? 'bg-accent-tint text-accent' : 'bg-kind-unclear-tint text-kind-unclear'}`}>{isUnder ? t('web.settings.ownKey.yes') : t(REASON_KEYS[why ?? 'provider'])}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const SUMMARY = 'cursor-pointer rounded-md px-3 py-2 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11 pointer-coarse:min-h-11'

/** How the right is taken away and given back, and what stands in the cloud for it. */
function WayBack({ page, value }: { page: CustomerKeyPage; value: CustomerKey }) {
  const { t } = useTranslation()
  const { cloud, ...values } = value.settings
  const way = WAY_KEYS[cloud]
  const steps: Array<[name: string, text: string]> = [
    ['web.settings.ownKey.way.away', way.away],
    ['web.settings.ownKey.way.back', way.back],
    ['web.settings.ownKey.way.ours', value.state === 'named' ? 'web.settings.ownKey.way.oursNamed' : 'web.settings.ownKey.way.oursText'],
  ]
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <details className="min-w-0 rounded-md border border-border" data-own-key-way="">
        <summary className={SUMMARY}>{t('web.settings.ownKey.way.title')}</summary>
        <dl className="flex min-w-0 flex-col gap-3 border-t border-border p-3 text-label-sm">
          {steps.map(([name, text]) => (
            <div key={name} className="flex min-w-0 flex-col gap-0.5">
              <dt className="font-medium">{t(name)}</dt>
              <dd className="text-secondary">{t(text)}</dd>
            </div>
          ))}
        </dl>
      </details>
      <details className="min-w-0 rounded-md border border-border" data-own-key-in-cloud="">
        <summary className={SUMMARY}>{t('web.settings.ownKey.steps.inCloud', { cloud: t(KEY_CLOUD_NAMES[cloud]) })}</summary>
        <div className="border-t border-border p-3"><KeySteps cloud={cloud} values={values} page={page} /></div>
      </details>
    </div>
  )
}

function Buttons({ value, isOffered, onOpen }: { value: CustomerKey | null; isOffered: boolean; onOpen(what: Open): void }) {
  const { t } = useTranslation()
  const button = 'max-sm:min-h-11 pointer-coarse:min-h-11'
  const isHeld = value !== null && (isMoving(value.state) || value.trouble !== null)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2" data-own-key-buttons="">
      {!value && <PrimaryButton className={button} onClick={() => onOpen('name')} data-own-key-open="name">{t('web.settings.ownKey.button.name')}</PrimaryButton>}
      {value && isOffered && (value.state === 'named' || value.state === 'moving_out') && <PrimaryButton className={button} onClick={() => onOpen('use')} data-own-key-open="use">{t(value.state === 'named' ? 'web.settings.ownKey.button.use' : 'web.settings.ownKey.button.useAgain')}</PrimaryButton>}
      {value && isOffered && !isHeld && <SecondaryButton className={button} onClick={() => onOpen('name')} data-own-key-open="name">{t(value.state === 'named' ? 'web.settings.ownKey.button.change' : 'web.settings.ownKey.button.another')}</SecondaryButton>}
      {value && !value.trouble?.isLocked && (value.state === 'in_use' || value.state === 'moving_in') && <SecondaryButton className={button} onClick={() => onOpen('return')} data-own-key-open="return">{t('web.settings.ownKey.button.return')}</SecondaryButton>}
      {value?.state === 'named' && <SecondaryButton className={button} onClick={() => onOpen('remove')} data-own-key-open="remove">{t('web.settings.ownKey.button.remove')}</SecondaryButton>}
      {value && !isOffered && <p className="basis-full text-label-sm text-secondary">{t('web.settings.ownKey.switchedOff')}</p>}
    </div>
  )
}
