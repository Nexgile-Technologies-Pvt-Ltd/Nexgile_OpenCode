/**
 * The settings of a sender (BTN-3): its name, where it may send from, how the button looks and what it says, what a picture may show, and
 * below them its keys and the ways to end it. Each change is saved by itself and shows in the live example at once. How the button
 * looks stands in the second line, so an application that has the lines already needs the new one.
 */
import { useId, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { LABELS, languageOf } from '@nexgile/feedback-button/language'
import { WORDS } from '@nexgile/feedback-button/words'
import { FEEDBACK_SENDER_LIMITS, SENDER_LANGUAGES, SENDER_PICTURES, SENDER_POSITIONS, type FeedbackSender, type SenderLook } from '@nexgile/platform-client'
import { formatDate, formatLanguageName } from '../../../format'
import { DangerButton, SecondaryButton } from '../../../pages/page-parts'
import { SPECS_FIELD, SPECS_LABEL } from '../../components/specs-styles'
import { AddressField } from './AddressField'
import { colorOf, hostOf, isDevelopmentAddress, isSelector, withAddress, wordsOrNone, type Draft, type Words } from './model'
import { Chip, SMALL_BUTTON, WordsField } from './parts'

const POSITION_KEYS: Readonly<Record<(typeof SENDER_POSITIONS)[number], string>> = { left: 'specs.feedback.connect.settings.left', right: 'specs.feedback.connect.settings.right' }
const PICTURE_KEYS: Readonly<Record<(typeof SENDER_PICTURES)[number], string>> = { drawn: 'specs.feedback.connect.settings.pictureDrawn', off: 'specs.feedback.connect.settings.pictureOff' }
/** The button's own colour. */
const OUR_COLOR = '#00857a'

export type Asked = 'key' | 'secret' | 'removeSecret' | 'delete'

export interface SenderSettingsProps {
  sender: FeedbackSender
  /** A name that was not saved, because another sender has it. */
  takenName: string | null
  saving: 'saving' | 'saved' | null
  /** A change that shows at once; `save` is false while it is typed. `from`: the name that it had when the person began to type another one. */
  onChange(change: Draft, save: boolean, from?: string): void
  onAsk(what: Asked): void
}

function Choice({ label, value, onChange, children, ...data }: { label: string; value: string; onChange(event: ChangeEvent<HTMLSelectElement>): void; children: React.ReactNode } & Record<`data-${string}`, string>) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className={SPECS_LABEL}>{label}</label>
      <select id={id} className={SPECS_FIELD} value={value} onChange={onChange} {...data}>{children}</select>
    </div>
  )
}

export function SenderSettings({ sender, takenName, saving, onChange, onAsk }: SenderSettingsProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [name, setName] = useState<string | null>(null)
  const [address, setAddress] = useState<{ typed: string; problem: Words | null }>({ typed: '', problem: null })
  const [color, setColor] = useState<string | null>(null)
  const [selectors, setSelectors] = useState<string | null>(null)
  const { look } = sender
  /** What the button says without words of the customer's own. */
  const speaks = languageOf(look.language, i18n.language)
  const set = (change: Partial<SenderLook>, save = true) => onChange({ look: change }, save)
  const words = (of: 'label' | 'heading') => ({ value: look[of] ?? '', onType: (typed: string) => set({ [of]: wordsOrNone(typed) }, false), onDone: (typed: string) => set({ [of]: wordsOrNone(typed) }) })

  const nameProblem = name !== null && !name.trim() ? t('specs.feedback.connect.settings.nameEmpty') : takenName !== null ? t('specs.feedback.connect.settings.nameTaken', { name: takenName }) : null
  const badColor = color !== null && color.trim() !== '' && colorOf(color) === null
  const badSelectors = selectors !== null && selectors.trim() !== '' && !isSelector(selectors)
  return (
    <div className="flex min-w-0 flex-col gap-5" data-connect-settings-of={sender.id}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-label font-semibold">{t('specs.feedback.connect.settings.title')}</h3>
        <p role="status" className="text-label-sm text-foreground/70" data-connect-saved={saving ?? undefined}>{saving === 'saving' ? t('specs.feedback.connect.settings.saving') : saving ? t('specs.feedback.connect.settings.saved') : ''}</p>
      </div>
      <div className="grid min-w-0 gap-4 @lg:grid-cols-2">
        <div className="min-w-0 @lg:col-span-2">
          <WordsField
            label={t('specs.feedback.connect.settings.name')}
            hint={t('specs.feedback.connect.settings.nameHint')}
            value={name ?? takenName ?? sender.name}
            stored={sender.name}
            maxLength={FEEDBACK_SENDER_LIMITS.nameChars}
            error={nameProblem}
            onType={(typed) => setName(typed === sender.name ? null : typed)}
            onDone={(typed, from) => {
              const said = wordsOrNone(typed)
              setName(said ? null : typed)
              if (said) onChange({ name: said }, true, from)
            }}
            data-connect-name=""
          />
        </div>
        <div className="flex min-w-0 flex-col gap-2 @lg:col-span-2">
          <span id={`${id}-addresses`} className={SPECS_LABEL}>{t('specs.feedback.connect.settings.addresses')}</span>
          {sender.addresses.length > 0 ? (
            <ul aria-labelledby={`${id}-addresses`} className="flex min-w-0 flex-wrap gap-2" data-connect-addresses={sender.addresses.length}>
              {sender.addresses.map((one) => (
                <li key={one} className="flex min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-border bg-background ps-2.5 text-label-sm">
                  <span className="min-w-0 wrap-anywhere">{one}</span>
                  {isDevelopmentAddress(one) && <Chip tone="quiet">{t('specs.feedback.connect.address.development')}</Chip>}
                  <button
                    type="button"
                    aria-label={t('specs.feedback.connect.address.remove', { address: hostOf(one) })}
                    onClick={() => onChange({ addresses: sender.addresses.filter((other) => other !== one) }, true)}
                    className="flex size-8 shrink-0 items-center justify-center rounded-lg text-secondary outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:size-11"
                  ><X aria-hidden="true" className="size-3.5" /></button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-label-sm text-foreground/70">{t('specs.feedback.connect.settings.noAddresses')}</p>
          )}
          {sender.addresses.length > 0 && (
            <AddressField
              label={t('specs.feedback.connect.address.another')}
              hint={t('specs.feedback.connect.address.anotherHint')}
              typed={address.typed}
              problem={address.problem}
              onType={(typed) => setAddress({ typed, problem: null })}
              onAdd={() => {
                const read = withAddress(sender.addresses, address.typed)
                if ('problem' in read) return setAddress({ ...address, problem: read.problem })
                setAddress({ typed: '', problem: null })
                onChange({ addresses: read.addresses }, true)
              }}
            />
          )}
        </div>
        <WordsField label={t('specs.feedback.connect.settings.label')} placeholder={LABELS[speaks][0]} maxLength={FEEDBACK_SENDER_LIMITS.labelChars} {...words('label')} data-connect-look="label" />
        <WordsField label={t('specs.feedback.connect.settings.heading')} placeholder={WORDS[speaks].title} maxLength={FEEDBACK_SENDER_LIMITS.headingChars} {...words('heading')} data-connect-look="heading" />
        <Choice label={t('specs.feedback.connect.settings.language')} value={look.language ?? ''} onChange={(event) => set({ language: (event.target.value || null) as SenderLook['language'] })} data-connect-look="language">
          <option value="">{t('specs.feedback.connect.settings.asPage')}</option>
          {SENDER_LANGUAGES.map((code) => <option key={code} value={code}>{formatLanguageName(code, { locale: i18n.language })}</option>)}
        </Choice>
        <Choice label={t('specs.feedback.connect.settings.position')} value={look.position ?? ''} onChange={(event) => set({ position: (event.target.value || null) as SenderLook['position'] })} data-connect-look="position">
          <option value="">{t('specs.feedback.connect.settings.positionEnd')}</option>
          {SENDER_POSITIONS.map((side) => <option key={side} value={side}>{t(POSITION_KEYS[side])}</option>)}
        </Choice>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-color`} className={SPECS_LABEL}>{t('specs.feedback.connect.settings.color')}</label>
          <div className="flex min-w-0 items-center gap-2">
            <input
              type="color"
              aria-label={t('specs.feedback.connect.settings.colorPick')}
              value={look.color ?? OUR_COLOR}
              onChange={(event) => {
                setColor(null)
                set({ color: event.target.value.toLowerCase() }, false)
              }}
              onBlur={() => onChange({}, true)}
              className="h-11 w-12 shrink-0 cursor-pointer rounded-lg border border-[color:var(--border-control)] bg-background p-1 outline-none focus-visible:ring-2 focus-visible:ring-accent"
              data-connect-look="color-pick"
            />
            <input
              id={`${id}-color`}
              type="text"
              spellCheck={false}
              autoComplete="off"
              maxLength={20}
              placeholder={OUR_COLOR}
              value={color ?? look.color ?? ''}
              aria-invalid={badColor || undefined}
              aria-describedby={badColor ? `${id}-color-problem` : undefined}
              onChange={(event) => {
                setColor(event.target.value)
                const read = colorOf(event.target.value)
                if (read || !event.target.value.trim()) set({ color: read }, false)
              }}
              onBlur={() => {
                if (!badColor) setColor(null)
                onChange({}, true)
              }}
              enterKeyHint="done"
              onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
              className={`${SPECS_FIELD} min-w-0 flex-1 font-mono`}
              data-connect-look="color"
            />
          </div>
          {badColor && <p id={`${id}-color-problem`} role="alert" className="text-label-sm text-destructive">{t('specs.feedback.connect.settings.colorBad')}</p>}
        </div>
        <Choice label={t('specs.feedback.connect.settings.picture')} value={look.picture ?? ''} onChange={(event) => set({ picture: (event.target.value || null) as SenderLook['picture'] })} data-connect-look="picture">
          <option value="">{t('specs.feedback.connect.settings.pictureTab')}</option>
          {SENDER_PICTURES.map((kind) => <option key={kind} value={kind}>{t(PICTURE_KEYS[kind])}</option>)}
        </Choice>
        {look.picture !== 'off' && (
          <div className="min-w-0 @lg:col-span-2">
            <WordsField
              area
              label={t('specs.feedback.connect.settings.private')}
              hint={t('specs.feedback.connect.settings.privateHint')}
              placeholder={t('specs.feedback.connect.settings.privateExample')}
              value={selectors ?? look.private ?? ''}
              maxLength={FEEDBACK_SENDER_LIMITS.privateChars}
              error={badSelectors ? t('specs.feedback.connect.settings.privateBad') : null}
              onType={setSelectors}
              onDone={(typed) => {
                const said = wordsOrNone(typed)
                const isGood = said === null || isSelector(said)
                setSelectors(isGood ? null : typed)
                if (isGood) set({ private: said })
              }}
              data-connect-look="private"
            />
          </div>
        )}
      </div>
      <p className="text-label-sm text-foreground/70">{t('specs.feedback.connect.settings.copyAgain')}</p>
      <div className="flex min-w-0 flex-col gap-3 border-t border-border pt-4">
        <h4 className="text-label font-semibold">{t('specs.feedback.connect.secret.title')}</h4>
        <p className="text-label-sm text-foreground/70">{sender.secretMadeAt ? t('specs.feedback.connect.secret.there', { day: formatDate(sender.secretMadeAt) }) : t('specs.feedback.connect.secret.text')}</p>
        <div className="flex min-w-0 flex-wrap gap-2">
          <SecondaryButton className={SMALL_BUTTON} onClick={() => onAsk('secret')} data-connect-secret="">{t(sender.secretMadeAt ? 'specs.feedback.connect.secret.again' : 'specs.feedback.connect.secret.make')}</SecondaryButton>
          {sender.secretMadeAt && <SecondaryButton className={SMALL_BUTTON} onClick={() => onAsk('removeSecret')} data-connect-secret-remove="">{t('specs.feedback.connect.secret.remove')}</SecondaryButton>}
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap gap-2 border-t border-border pt-4">
        <SecondaryButton className={SMALL_BUTTON} onClick={() => onChange({ enabled: !sender.enabled }, true)} data-connect-switch={sender.enabled ? 'off' : 'on'}>{t(sender.enabled ? 'specs.feedback.connect.settings.switchOff' : 'specs.feedback.connect.settings.switchOn')}</SecondaryButton>
        <SecondaryButton className={SMALL_BUTTON} onClick={() => onAsk('key')} data-connect-key-change="">{t('specs.feedback.connect.key.change')}</SecondaryButton>
        <DangerButton className={SMALL_BUTTON} onClick={() => onAsk('delete')} data-connect-delete="">{t('specs.feedback.connect.delete.open')}</DangerButton>
      </div>
    </div>
  )
}
