/** Leaving a hosted Runtime (RDY-6): its export and the keys that open it, the day on which everything is deleted, and afterwards the proof that nothing is left. */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, KeyRound, Trash2 } from 'lucide-react'
import { STUDIO_HOSTED_LIMITS, type StudioHosted, type StudioHostedKeys, type StudioHostedLook } from '@nexgile/platform-client'
import { formatBytes, formatDate, formatDateTime, formatNumber } from '../../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { ConfirmByTyping } from '../../../settings/components/ConfirmByTyping'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { ToldValue, ToldValues } from '../../../settings/components/ToldValues'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE } from '../../layout'
import { useStep } from '../../release/parts'
import { type HostedDialogProps, Refused, useHostedChange } from './form'
import type { HostedDialog } from './WhereCard'
import { endOf, hostedProblem, PARTS } from './words'

/** Goes to the file. It is an attachment, so the page stays. */
export type GoTo = (address: string) => void
export const goThere: GoTo = (address) => window.location.assign(address)

export function LeavingCard({ client, orgId, hosted, may, onOpen, goTo = goThere }: { client: StudioClient; orgId: string; hosted: StudioHosted; may: StudioHostedLook['may']; onOpen(dialog: HostedDialog): void; goTo?: GoTo }) {
  const { t } = useTranslation()
  const id = useId()
  const [keys, setKeys] = useState<StudioHostedKeys | null>(null)
  const { busy, error, run } = useStep(undefined, (_, caught) => hostedProblem(caught))
  const leaving = hosted.leaving!
  const { export: file, deletesAt } = leaving
  const params = { orgId }
  return (
    <section aria-labelledby={id} className={`${CARD} text-label`} data-hosted-leaving={file ? 'made' : 'making'}>
      <h2 id={id} className={SECTION_TITLE}>{t('studio.hosted.leave.card')}</h2>
      <p dir="auto" className="wrap-anywhere">{t('studio.hosted.leave.asked', { name: leaving.askedBy?.name || t('studio.changes.maker.nobody'), time: formatDateTime(leaving.askedAt) })}</p>
      <p role="status">{file ? t('studio.hosted.leave.made', { size: formatBytes(file.bytes), count: file.files, formatted: formatNumber(file.files), time: formatDateTime(file.madeAt) }) : t('studio.hosted.leave.making')}</p>
      {file && <ToldValues><ToldValue name="sha256" label={t('studio.hosted.leave.sum')} value={file.sha256} copy /></ToldValues>}
      {deletesAt && <p className="font-medium" data-hosted-deletes={deletesAt}>{t('studio.hosted.leave.deletes', { date: formatDate(deletesAt) })}</p>}
      {file && <p className="text-label-sm text-secondary">{t('studio.hosted.leave.how')}</p>}
      <Refused error={error} />
      {may.order ? (
        <div role="group" aria-label={t('studio.hosted.leave.card')} className="flex min-w-0 flex-wrap gap-2 border-t border-border pt-3">
          {file && (
            <>
              <PrimaryButton
                disabled={busy !== null} className="min-h-10 gap-2" data-hosted-action="export"
                onClick={() => void run('export', async () => goTo((await client.call('studio.hosted.export', { params })).address))}
              >
                <Download aria-hidden="true" className="size-4" />{busy === 'export' ? t('studio.runtimes.busy') : t('studio.hosted.leave.download')}
              </PrimaryButton>
              <SecondaryButton disabled={busy !== null} className="min-h-10 gap-2" data-hosted-action="keys" onClick={() => void run('keys', async () => setKeys(await client.call('studio.hosted.exportKeys', { params })))}>
                <KeyRound aria-hidden="true" className="size-4" />{t('studio.hosted.leave.keys')}
              </SecondaryButton>
            </>
          )}
          <SecondaryButton onClick={() => onOpen('stay')} disabled={busy !== null} className="min-h-10" data-hosted-action="stay">{t('studio.hosted.stay.button')}</SecondaryButton>
          <DangerButton onClick={() => onOpen('end')} disabled={busy !== null} className="min-h-10" data-hosted-action="end">{t('studio.hosted.end.button')}</DangerButton>
        </div>
      ) : <p className="text-label-sm text-secondary">{t('studio.hosted.leave.who')}</p>}
      {keys && <KeysDialog keys={keys} onClose={() => setKeys(null)} />}
    </section>
  )
}

/** The keys that open what is encrypted in the file. */
export function KeysDialog({ keys, onClose }: { keys: StudioHostedKeys; onClose(): void }) {
  const { t } = useTranslation()
  return (
    <SettingsDialog name="hosted-keys" title={t('studio.hosted.leave.keys')} wide="lg" onClose={onClose} onSubmit={onClose} actions={<PrimaryButton type="submit">{t('common.close')}</PrimaryButton>}>
      <p className="text-label-sm">{t('studio.hosted.leave.keysText')}</p>
      <ToldValues>{keys.keys.map(({ id: name, key }) => <ToldValue key={name} name={name} label={name} value={key} copy />)}</ToldValues>
    </SettingsDialog>
  )
}

/** The last one, which is over: the proof. */
export function EndedCard({ hosted }: { hosted: StudioHosted }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${CARD} text-label`} data-hosted-ended={hosted.ended?.why}>
      <h2 id={id} className={SECTION_TITLE}>{t('studio.hosted.ended.title')}</h2>
      <p dir="auto" className="wrap-anywhere">{endOf(t, hosted)}</p>
      {hosted.deleted && (
        <>
          <h3 id={`${id}-proof`} className="text-label-sm font-semibold">{t('studio.hosted.ended.proof')}</h3>
          <ul role="list" aria-labelledby={`${id}-proof`} className="flex min-w-0 flex-col gap-1 text-label-sm">
            {hosted.deleted.parts.map(({ part, goneAt }) => (
              <li key={part} className="flex min-w-0 items-start gap-2" data-hosted-gone={part}>
                <Trash2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />
                <span className="min-w-0 wrap-anywhere">{t(PARTS[part])} <span className="text-secondary">{t('studio.trial.goneAt', { time: formatDateTime(goneAt) })}</span></span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function Ask({ props, name, title, text, button, danger, send }: { props: HostedDialogProps; name: string; title: string; text: ReactNode; button: string; danger?: boolean; send(was: number, idempotencyKey: string): Promise<StudioHostedLook> }) {
  const { t } = useTranslation()
  const { orThrow } = useHostedChange(props)
  return (
    <ConfirmDialog
      name={name} title={title} description={text} confirmLabel={button} busyLabel={t('studio.runtimes.busy')} danger={danger} describe={hostedProblem} onClose={props.onClose}
      onConfirm={async () => { await orThrow(name, send); props.onClose() }}
    />
  )
}

export function LeaveDialog(props: HostedDialogProps) {
  const { t } = useTranslation()
  const text = <><p>{t('studio.hosted.leave.text')}</p><p>{t('studio.hosted.leave.textDays', { count: STUDIO_HOSTED_LIMITS.leavingDays })}</p></>
  return <Ask props={props} name="hosted-leave" title={t('studio.hosted.leave.title')} text={text} button={t('studio.hosted.leave.do')} danger send={(was, idempotencyKey) => props.client.call('studio.hosted.leave', { params: { orgId: props.orgId }, body: { was } }, { idempotencyKey })} />
}

export function StayDialog(props: HostedDialogProps) {
  const { t } = useTranslation()
  return <Ask props={props} name="hosted-stay" title={t('studio.hosted.stay.title')} text={<p>{t('studio.hosted.stay.text')}</p>} button={t('studio.hosted.stay.button')} send={(was, idempotencyKey) => props.client.call('studio.hosted.stay', { params: { orgId: props.orgId }, body: { was } }, { idempotencyKey })} />
}

/** One that never worked holds nothing. Of the others everything is lost that nobody took along. */
export function EndDialog({ orgSlug, ...props }: HostedDialogProps & { orgSlug: string }) {
  const { client, orgId, hosted, onLook, onClose } = props
  const { t } = useTranslation()
  const send = async () => {
    onLook(await client.call('studio.hosted.end', { params: { orgId }, body: { hostedId: hosted.id } }))
    onClose()
  }
  if (hosted.readyAt === null) {
    return (
      <ConfirmDialog
        name="hosted-end" title={t('studio.hosted.end.cancelTitle')} description={<p>{t('studio.hosted.end.cancelText')}</p>} confirmLabel={t('studio.hosted.end.cancel')} busyLabel={t('studio.runtimes.busy')} danger describe={hostedProblem} onClose={onClose}
        onConfirm={send}
      />
    )
  }
  return (
    <ConfirmByTyping
      name="hosted-end" title={t('studio.hosted.end.title')} description={<><p>{t('studio.hosted.end.text')}</p>{!hosted.leaving?.export && <p className="font-medium">{t('studio.hosted.end.noExport')}</p>}</>} expected={orgSlug} typeLabel={t('studio.hosted.end.type')}
      confirmLabel={t('studio.hosted.end.button')} busyLabel={t('studio.runtimes.busy')} describe={hostedProblem} onClose={onClose} onConfirm={send}
    />
  )
}
