/**
 * PRQ-7: what the card "Signed commits" and a person's own key have in common: the public half with a button that copies it, what the Git
 * servers said of it, and the dialogs that make a key and say where to enter it (docs/cloud/signed-commits.md).
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUpRight, ExternalLink } from 'lucide-react'
import type { SigningKey, SigningPlace } from '@nexgile/platform-client'
import { dateTimeFormat } from '../../format'
import { guidePath } from '../../guides/guides'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { apart } from '../../shell/display'
import { Choice, TextArea, useLine } from '../components/form-fields'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { ToldValue, ToldValues } from '../components/ToldValues'
import { useCheckedForm } from '../components/use-checked-form'
import { reportSettingsProblem } from '../settings-crash'
import { dayFrom, enterWords, NEW_KEY_LABELS, newKeyForm, newKeyProblems, placeName, shortKey, signingRefusal, withoutPrivate, type Mark, type NewKeyField, type NewKeyFor, type NewKeyForm, type SigningRefusal } from './signing-model'

const TONES: Readonly<Record<Mark['tone'], string>> = { good: 'bg-success-tint text-success', bad: 'bg-info-tint text-info', open: 'bg-fill-selected text-secondary' }

/** A few words on a tint, such as "Verified at GitHub". */
export function Pill({ tone, children, ...props }: { tone: Mark['tone']; children: ReactNode; [data: `data-${string}`]: string | undefined }) {
  return <span className={`inline-flex w-fit max-w-full items-center rounded-full px-2.5 py-0.5 text-caption font-medium wrap-break-word ${TONES[tone]}`} {...props}>{children}</span>
}

/** A refusal as the pages show it; one that nobody expected is reported. */
export function refusalOf(error: unknown): SigningRefusal {
  const found = signingRefusal(error)
  if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'git')
  return found
}

export const LINK_BUTTON = 'inline-flex min-h-6 items-center gap-1 rounded-sm text-label-sm font-medium text-accent hover:underline pointer-coarse:min-h-11'

/** The public half, shortened for the eye and whole for whoever copies it, with what can be done with it. */
export function KeyBox({ publicKey, children, onWhere }: { publicKey: string; /** More buttons. */ children?: ReactNode; onWhere?: () => void }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="rounded-md border border-border bg-sunken px-3 py-2.5 font-mono text-label-sm wrap-anywhere" title={publicKey} data-signing-public-key={publicKey}>{shortKey(publicKey)}</p>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <SecondaryButton
          className="!px-3 !text-label-sm"
          aria-label={t('web.settings.git.signing.copyOf')}
          onClick={() => {
            const written = navigator.clipboard?.writeText(publicKey) ?? Promise.reject(new Error('no clipboard'))
            written.then(() => setCopied(true), () => setCopied(false))
          }}
          data-signing-copy=""
        >
          {t('web.common.copyValue')}
        </SecondaryButton>
        {children}
        <span role="status" className="text-label-sm text-secondary empty:hidden">{copied === null ? '' : t(copied ? 'web.common.valueCopied' : 'web.settings.git.signing.notCopied')}</span>
        {onWhere && <button type="button" onClick={onWhere} className={`${LINK_BUTTON} sm:ms-auto`} data-signing-where="">{t('web.settings.git.signing.where')}</button>}
      </div>
    </div>
  )
}

/** "Made here on 4 January 2027. The private half is never shown and never lies in a workspace." */
export function MadeLine({ signingKey }: { signingKey: Pick<SigningKey, 'origin' | 'createdAt' | 'createdBy'> }) {
  const { t, i18n } = useTranslation()
  const date = longDate(signingKey.createdAt, i18n.language)
  const made = signingKey.origin === 'made'
  return (
    <>
      {signingKey.createdBy
        ? t(made ? 'web.settings.git.signing.madeBy' : 'web.settings.git.signing.broughtBy', { date, name: apart(signingKey.createdBy) })
        : t(made ? 'web.settings.git.signing.made' : 'web.settings.git.signing.brought', { date })}
      {' '}
      {t('web.settings.git.signing.private')}
    </>
  )
}

export const longDate = (iso: string, language: string | undefined): string => dateTimeFormat(language || 'en', { dateStyle: 'long' }).format(new Date(iso))

/** The keys that signed before: folded, because nobody needs them often. */
export function EndedKeys({ keys }: { keys: readonly SigningKey[] }) {
  const { t, i18n } = useTranslation()
  if (keys.length === 0) return null
  return (
    <details className="rounded-md border border-border px-3 py-2 text-label-sm" data-signing-ended={keys.length}>
      <summary className="cursor-pointer font-medium">{t('web.settings.git.signing.ended.title', { count: keys.length })}</summary>
      <p className="pt-2 text-secondary">{t('web.settings.git.signing.ended.help')}</p>
      <ul className="flex flex-col gap-2 pt-2">
        {keys.map(key => (
          <li key={key.id} className="flex min-w-0 flex-col">
            <span className="font-mono wrap-anywhere" title={key.publicKey}>{shortKey(key.publicKey)}</span>
            {key.endsAt && <span className="text-caption text-secondary">{t('web.settings.git.signing.ended.until', { date: longDate(key.endsAt, i18n.language) })}</span>}
          </li>
        ))}
      </ul>
    </details>
  )
}

/** Where to enter a key: the whole public half, and what to choose at each server. */
export function WhereToEnterDialog({ signingKey, account, places, onClose, onCheck }: {
  signingKey: Pick<SigningKey, 'publicKey' | 'fingerprint'>
  /** Whose account it is there; null: the person's own. */
  account: { name: string; email: string } | null
  places: ReadonlyArray<Pick<SigningPlace, 'baseUrl' | 'host' | 'provider' | 'product' | 'keyPage'>>
  onClose(): void
  /** On to the check; left out where nothing checks it at once. */
  onCheck?: () => void
}) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      name="where-to-enter-signing-key"
      wide="lg"
      scrollBody
      title={t('web.settings.git.signing.whereTitle')}
      description={<p className="wrap-anywhere">{account ? t('web.settings.git.signing.whereAccount', { name: apart(account.name), email: account.email }) : t('web.settings.git.signing.whereOwn')}</p>}
      onClose={onClose}
      onSubmit={onCheck ?? onClose}
      actions={onCheck
        ? (
            <>
              <SecondaryButton onClick={onClose}>{t('web.settings.git.signing.close')}</SecondaryButton>
              <PrimaryButton type="submit" data-signing-where-check="">{t('web.settings.git.signing.check')}</PrimaryButton>
            </>
          )
        : <PrimaryButton type="submit">{t('web.settings.git.signing.close')}</PrimaryButton>}
    >
      <ToldValues>
        <ToldValue name="public-key" label={t('web.settings.git.signing.publicHalf')} value={signingKey.publicKey} copy />
        <ToldValue name="fingerprint" label={t('web.settings.git.signing.fingerprint')} value={signingKey.fingerprint} />
      </ToldValues>
      {places.length === 0
        ? <p className="text-label-sm text-secondary">{t('web.settings.git.signing.noPlace')}</p>
        : (
            <ul className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border bg-sunken text-label-sm">
              {places.map((place) => {
                const host = placeName(place, t)
                return (
                  <li key={place.baseUrl} className="flex min-w-0 flex-col gap-1 p-3 sm:p-4" data-signing-place={place.host}>
                    <h3 className="text-label font-semibold wrap-anywhere">{host}</h3>
                    <p className="text-foreground/80">{t(enterWords(place), { host })}</p>
                    {place.keyPage && (
                      <a href={place.keyPage} target="_blank" rel="noopener noreferrer" className={`${LINK_BUTTON} w-fit`} data-signing-key-page="">
                        {t('web.settings.git.signing.openPage', { host })}
                        <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
                      </a>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
      <GuideLink />
    </SettingsDialog>
  )
}

export function GuideLink() {
  const { t } = useTranslation()
  return (
    <p className="text-label-sm">
      <a href={guidePath('signed-commits')} target="_blank" rel="noopener" className={LINK_BUTTON} data-signing-guide="">
        {t('web.settings.connections.guideOpen')}
        <ArrowUpRight aria-hidden="true" className="size-4 shrink-0" />
      </a>
    </p>
  )
}

/** A new key: made here or brought, and when it takes the place of the one before. */
export function NewKeyDialog({ what, help, onSend, onStop, onClose, onStale }: {
  what: NewKeyFor
  help: string
  onSend(form: NewKeyForm): Promise<void>
  /** "Stop signing", where there is a key. */
  onStop?: () => void
  onClose(): void
  onStale(problem: SigningRefusal): void
}) {
  const { t } = useTranslation()
  const isFirst = what.key === null
  const [now] = useState(() => new Date(serverNow()))
  const state = useCheckedForm<NewKeyForm, NewKeyField, SigningRefusal>({
    initial: newKeyForm(now),
    check: form => newKeyProblems(what, form, now),
    labels: () => NEW_KEY_LABELS,
    async send(form) {
      try {
        await onSend(form)
      } catch (error) {
        const found = refusalOf(error)
        if (found.isStale) onStale(found)
        throw error
      }
    },
    describe: refusalOf,
    emptied: withoutPrivate,
  })
  const { form, busy, waiting } = state
  const close = () => {
    if (busy) return
    state.clear()
    onClose()
  }
  const verb = form.source === 'bring' ? 'web.settings.git.signing.new.add' : isFirst ? 'web.settings.git.signing.make' : 'web.settings.git.signing.change'
  return (
    <SettingsDialog
      name="new-signing-key"
      wide
      scrollBody
      title={t(isFirst ? 'web.settings.git.signing.new.title' : 'web.settings.git.signing.change')}
      description={<p>{help}</p>}
      busy={busy}
      onClose={close}
      onSubmit={() => void state.submit()}
      actions={
        <>
          {onStop && <DangerButton onClick={onStop} disabled={busy} className="sm:me-auto" data-signing-stop="">{t('web.settings.git.signing.stop')}</DangerButton>}
          {/* The press keeps the focus in the field: the message a left field shows would move the button away from the click */}
          <SecondaryButton onClick={close} onMouseDown={event => event.preventDefault()} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || waiting > 0} data-signing-save="">
            {busy ? t('web.settings.git.commitNames.saving') : waiting > 0 ? t('web.settings.connections.saveIn', { seconds: waiting }) : t(verb)}
          </PrimaryButton>
        </>
      }
    >
      {state.summary}
      <NewKeyFields what={what} now={now} fields={state.fields} />
      <ProblemNotice problem={state.refusal?.fieldProblems ? null : state.refusal} />
    </SettingsDialog>
  )
}

export function NewKeyFields({ what, now, fields }: { what: NewKeyFor; now: Date; fields: Parameters<typeof useLine<NewKeyForm, NewKeyField>>[0] }) {
  const { t } = useTranslation()
  const line = useLine(fields)
  const { form, busy, onChange } = fields
  return (
    <>
      <Choice
        legend={t(NEW_KEY_LABELS.source)}
        name="signing-source"
        value={form.source}
        busy={busy}
        onPick={source => onChange({ source, privateKey: '' })}
        options={[
          { value: 'make', label: t('web.settings.git.signing.new.make'), hint: t('web.settings.git.signing.new.makeHint') },
          { value: 'bring', label: t('web.settings.git.signing.new.bring'), hint: t('web.settings.git.signing.new.bringHint') },
        ]}
      />
      {form.source === 'bring' && <TextArea {...fields} field="privateKey" label={t(NEW_KEY_LABELS.privateKey)} hint={t('web.settings.git.signing.new.privateKeyHint')} rows={5} isSecret />}
      {what.owner === 'organisation' && !what.key && (
        <fieldset className="flex min-w-0 flex-col gap-4 rounded-lg border border-border p-4">
          <legend className="px-1 text-label-sm font-medium">{t('web.settings.git.signing.new.account')}</legend>
          <p className="text-label-sm text-secondary">{t('web.settings.git.signing.new.accountHelp')}</p>
          {line('name', t(NEW_KEY_LABELS.name), { maxLength: 200 })}
          {line('email', t(NEW_KEY_LABELS.email), { type: 'email', maxLength: 254 })}
        </fieldset>
      )}
      {what.key && (
        <Choice
          legend={t(NEW_KEY_LABELS.when)}
          name="signing-when"
          value={form.when}
          busy={busy}
          onPick={when => onChange({ when })}
          options={[
            { value: 'later', label: t('web.settings.git.signing.new.later'), hint: t('web.settings.git.signing.new.laterHint') },
            { value: 'now', label: t('web.settings.git.signing.new.now'), hint: t('web.settings.git.signing.new.nowHint') },
          ]}
        />
      )}
      {what.key && form.when === 'later' && line('day', t(NEW_KEY_LABELS.day), { type: 'date', min: dayFrom(now, 1) })}
    </>
  )
}
