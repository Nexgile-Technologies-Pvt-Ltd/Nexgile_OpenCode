/** Who hears of a break (RDY-8): all Owners and Admins, and an address outside of Nexgile, for the case that nobody reads the others. Its calls are signed with a secret that is shown once. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Email, type StudioHostedTold, type StudioHostedWatch } from '@nexgile/platform-client'
import { formatDateTime } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { useLine } from '../../../settings/components/form-fields'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { ToldValue, ToldValues } from '../../../settings/components/ToldValues'
import type { FieldProblems } from '../../../settings/components/use-checked-form'
import { SaidHere } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE } from '../../layout'
import { useStep } from '../../release/parts'
import { Refused, useHostedForm } from '../real/form'
import { isChanged } from '../real/words'
import { watchProblem } from './words'

const problemOf = (_: unknown, error: unknown) => watchProblem(error)

export function ToldCard({ client, orgId, watch, mayChange, onWatch }: { client: StudioClient; orgId: string; watch: StudioHostedWatch; mayChange: boolean; onWatch(watch: StudioHostedWatch): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const [secret, setSecret] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const { busy, error, run } = useStep(undefined, problemOf)
  const { told } = watch
  if (!told) return null
  const { email, url, last } = told
  const hasOne = email !== null || url !== null
  const onSaved = ({ watch: next, secret: made }: StudioHostedTold) => {
    setTried(false)
    onWatch(next)
    setSecret(made)
  }
  const tryIt = () => run('try', async () => {
    onWatch(await client.call('studio.hosted.tryTold', { params: { orgId }, body: {} }))
    setTried(true)
  })
  return (
    <section aria-labelledby={id} className={`${CARD} text-label`} data-hosted-told={hasOne ? 'set' : 'none'}>
      <h2 id={id} className={SECTION_TITLE}>{t('studio.hosted.told.title')}</h2>
      <p>{t('studio.hosted.told.about')}</p>
      {hasOne ? (
        <dl className="flex min-w-0 flex-col gap-2 text-label-sm">
          {email && <div className="min-w-0" data-hosted-told-to="email"><dt className="font-medium">{t('studio.hosted.told.email')}</dt><dd className="wrap-anywhere">{email}</dd></div>}
          {url && (
            <div className="min-w-0" data-hosted-told-to="url">
              <dt className="font-medium">{t('studio.hosted.told.url')}</dt>
              <dd className="wrap-anywhere">{url}</dd>
              {last && (
                <dd className={`wrap-anywhere ${last.problem ? 'text-destructive' : 'text-secondary'}`} data-hosted-last-call={last.problem ? 'failed' : last.isWaiting ? 'waiting' : 'taken'}>
                  {last.problem ? t(last.isWaiting ? 'studio.hosted.told.failedAgain' : 'studio.hosted.told.failed', { time: formatDateTime(last.at), problem: last.problem }) : t(last.isWaiting ? 'studio.hosted.told.onItsWay' : 'studio.hosted.told.taken', { time: formatDateTime(last.at) })}
                </dd>
              )}
            </div>
          )}
        </dl>
      ) : <p className="text-label-sm text-secondary">{t('studio.hosted.told.none')}</p>}
      <SaidHere isResult>{tried && <p className="text-label-sm">{t('studio.hosted.told.tried')}</p>}</SaidHere>
      <Refused error={error} words={watchProblem} />
      {mayChange && (
        <div role="group" aria-label={t('studio.hosted.told.title')} className="flex min-w-0 flex-wrap gap-2">
          <SecondaryButton onClick={() => setOpen(true)} disabled={busy !== null} className="min-h-10" data-hosted-action="told">{t(hasOne ? 'studio.hosted.told.change' : 'studio.hosted.told.add')}</SecondaryButton>
          {hasOne && <SecondaryButton onClick={() => void tryIt()} disabled={busy !== null} className="min-h-10" data-hosted-action="tryTold">{busy ? t('studio.runtimes.busy') : t('studio.hosted.told.try')}</SecondaryButton>}
        </div>
      )}
      {isOpen && <ToldDialog client={client} orgId={orgId} watch={watch} onWatch={onWatch} onSaved={onSaved} onClose={() => setOpen(false)} />}
      {secret && (
        <SettingsDialog name="hosted-told-secret" title={t('studio.hosted.told.secretTitle')} wide="lg" onClose={() => setSecret(null)} onSubmit={() => setSecret(null)} actions={<PrimaryButton type="submit">{t('common.close')}</PrimaryButton>}>
          <p className="text-label-sm">{t('studio.hosted.told.secretText')}</p>
          <ToldValues><ToldValue name="secret" label={t('studio.hosted.told.secret')} value={secret} copy /></ToldValues>
        </SettingsDialog>
      )}
    </section>
  )
}

type ToldField = 'email' | 'url'
const PATHS: Readonly<Record<string, ToldField>> = { email: 'email', url: 'url' }
export function checkTold({ email, url }: Readonly<Record<ToldField, string>>): FieldProblems<ToldField> {
  const found: FieldProblems<ToldField> = {}
  if (email.trim() !== '' && !Email.safeParse(email.trim()).success) found.email = { key: 'studio.hosted.told.emailWrong' }
  const at = url.trim() === '' ? null : URL.parse(url.trim())
  if (url.trim() !== '' && (!at || !/^https?:$/.test(at.protocol) || at.username !== '' || at.password !== '' || at.hash !== '')) found.url = { key: 'studio.hosted.told.urlWrong' }
  return found
}

interface ToldDialogProps {
  client: StudioClient
  orgId: string
  watch: StudioHostedWatch
  onWatch(watch: StudioHostedWatch): void
  onSaved(told: StudioHostedTold): void
  onClose(): void
}
function ToldDialog({ client, orgId, watch, onWatch, onSaved, onClose }: ToldDialogProps) {
  const { t } = useTranslation()
  const told = watch.told!
  // what the person saw when the form opened, and not what came since
  const [was, setWas] = useState(told.changedAt)
  const { parts, busy, error, under, submit, forget } = useHostedForm<ToldField>({
    place: `hosted.told.${watch.hostedId}`, was: { email: told.email ?? '', url: told.url ?? '' }, check: checkTold, of: PATHS, words: watchProblem,
    async send({ email, url }) {
      try {
        onSaved(await client.call('studio.hosted.setTold', { params: { orgId }, body: { was, email: email.trim() || null, url: url.trim() || null } }))
        onClose()
      } catch (caught) {
        const now = isChanged(caught) ? await client.call('studio.hosted.state', { params: { orgId } }).catch(() => null) : null
        if (now) {
          onWatch(now)
          setWas(now.told?.changedAt ?? null)
        }
        throw caught
      }
    },
  })
  const line = useLine(parts)
  const close = () => { forget(); onClose() }
  return (
    <SettingsDialog
      name="hosted-told" title={t('studio.hosted.told.dialogTitle')} wide="lg" busy={busy} onClose={close} onSubmit={submit} description={<p>{t('studio.hosted.told.dialogText')}</p>}
      actions={<><SecondaryButton onClick={close} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{busy ? t('studio.runtimes.busy') : t('common.save')}</PrimaryButton></>}
    >
      {line('email', t('studio.hosted.told.email'), { type: 'email', hint: t('studio.hosted.told.emailHint'), maxLength: 254 })}
      {line('url', t('studio.hosted.told.url'), { type: 'url', hint: t('studio.hosted.told.urlHint'), placeholder: 'https://', maxLength: 2_000 })}
      <Refused error={error} under={under} words={watchProblem} />
    </SettingsDialog>
  )
}
