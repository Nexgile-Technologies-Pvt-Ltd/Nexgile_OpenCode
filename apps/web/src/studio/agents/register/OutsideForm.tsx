/**
 * The form for an agent of another platform (LIB-1): what it is for, which data it sees, until when the contract runs. Its card of the A2A
 * protocol fills in what it says. What is typed stays in the tab until it is sent.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_AGENT_DOES, STUDIO_REGISTRY_LIMITS as L, type StudioAgentCard } from '@nexgile/platform-client'
import { formatList } from '../../../format'
import { SecondaryButton, TextField } from '../../../pages/page-parts'
import { SaidHere } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { LABEL, FIELD, useStep, WordsField } from '../../release/parts'
import { Refused } from './dialogs'
import { fromCard, withCard, wrongIn, type Field, type Fields } from './outside-fields'
import { DOES_WORDS, registryProblem } from './registry-words'

const NAMES: Readonly<Record<Field, string>> = {
  name: 'studio.registry.outside.name', platform: 'studio.registry.outside.platform', purpose: 'studio.registry.outside.purpose', does: 'studio.registry.column.does', sees: 'studio.registry.outside.sees',
  address: 'studio.registry.outside.address', contractUntil: 'studio.registry.outside.contractUntil', cardAddress: 'studio.registry.outside.cardAddress',
}
export const nameOfField = (field: string | undefined): string | null => (field && field in NAMES ? NAMES[field as Field] : null)

/** Reads a card at its address, or from its text. */
function Card<T extends Fields>({ client, orgId, value, disabled, onChange }: { client: StudioClient; orgId: string; value: T; disabled: boolean; onChange(next: T): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [byText, setByText] = useState(false)
  const [text, setText] = useState('')
  const [wrong, setWrong] = useState(false)
  const [last, setLast] = useState<StudioAgentCard | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const { busy, error, run } = useStep(undefined, registryProblem)
  const read = () => {
    const isWrong = byText ? text.trim() === '' : !/^https:\/\/\S+$/.test(value.cardAddress.trim())
    setWrong(isWrong)
    setSaid(null)
    if (isWrong) return
    void run('card', async () => {
      const { card, cardAddress } = await client.call('studio.registry.readCard', { params: { orgId }, body: byText ? { card: text } : { address: value.cardAddress.trim() } })
      const { fields, filled } = withCard(value, card, cardAddress, last && fromCard(last))
      setLast(card)
      onChange(fields)
      setSaid(filled.length === 0 ? t('studio.registry.outside.cardNothing', { name: card.name }) : t('studio.registry.outside.cardRead', { name: card.name, fields: formatList(filled.map((field) => t(NAMES[field]))) }))
    })
  }
  const isBusy = disabled || busy !== null
  return (
    <fieldset className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-sunken p-3 sm:p-4" data-outside-card="">
      <legend className="sr-only">{t('studio.registry.outside.card')}</legend>
      <div className="flex min-w-0 flex-col gap-1">
        <p aria-hidden="true" className={LABEL}>{t('studio.registry.outside.card')}</p>
        <p className="text-label-sm text-secondary">{t('studio.registry.outside.cardAbout')}</p>
      </div>
      {byText ? (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-text`} className={LABEL}>{t('studio.registry.outside.cardText')}</label>
          <textarea id={`${id}-text`} rows={6} spellCheck={false} value={text} maxLength={L.card} disabled={isBusy} aria-invalid={wrong || undefined} aria-describedby={wrong ? `${id}-text-wrong` : undefined} onChange={(event) => { setText(event.target.value); setWrong(false) }} className={`${FIELD} w-full py-1.5 font-mono text-label-sm`} data-card-text="" />
          {wrong && <p id={`${id}-text-wrong`} className="text-label-sm text-destructive">{t('studio.registry.outside.cardTextMissing')}</p>}
        </div>
      ) : (
        <TextField id={`${id}-address`} label={t('studio.registry.outside.cardAddress')} hint={t('studio.registry.outside.cardAddressHint')} type="url" inputMode="url" value={value.cardAddress} maxLength={L.address} autoComplete="off" spellCheck={false} disabled={isBusy} error={wrong ? t('studio.registry.outside.notHttps') : null} onChange={(event) => { onChange({ ...value, cardAddress: event.target.value }); setWrong(false) }} data-card-address="" />
      )}
      <Refused error={error} />
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <SecondaryButton onClick={read} disabled={isBusy} aria-busy={busy !== null} data-read-card="">{t(busy ? 'studio.registry.outside.cardReading' : 'studio.registry.outside.readCard')}</SecondaryButton>
        <button type="button" onClick={() => { setByText(!byText); setWrong(false) }} className="min-h-8 rounded-sm text-label-sm font-medium text-accent outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent" data-card-by="">{t(byText ? 'studio.registry.outside.byAddress' : 'studio.registry.outside.byText')}</button>
        <SaidHere isResult>{said && <p dir="auto" className="text-label-sm wrap-anywhere" data-card-said="">{said}</p>}</SaidHere>
      </div>
    </fieldset>
  )
}

export interface OutsideFormProps<T extends Fields> {
  client: StudioClient
  orgId: string
  value: T
  busy: boolean
  onChange(next: T): void
  /** Nothing is missing. */
  onSend(): void
  /** More fields, and then the buttons with why the last press did nothing. */
  more?: ReactNode
  children: ReactNode
}

export function OutsideForm<T extends Fields>({ client, orgId, value, busy, onChange, onSend, more, children }: OutsideFormProps<T>) {
  const { t } = useTranslation()
  const id = useId()
  const [wrong, setWrong] = useState<ReturnType<typeof wrongIn>>({})
  const set = (field: Field) => (text: string) => {
    setWrong({ ...wrong, [field]: undefined })
    onChange({ ...value, [field]: text })
  }
  const line = (field: 'name' | 'platform' | 'address', hint: string | undefined, max: number) => (
    <TextField id={`${id}-${field}`} label={t(NAMES[field])} hint={hint} value={value[field]} maxLength={max} dir="auto" autoComplete="off" disabled={busy} error={wrong[field] ? t('studio.registry.outside.missing') : null} onChange={(event) => set(field)(event.target.value)} data-outside-field={field} />
  )
  return (
    <form
      noValidate className="flex min-w-0 flex-col gap-4" data-outside-form=""
      onSubmit={(event) => {
        event.preventDefault()
        if (busy) return
        const now = wrongIn(value)
        setWrong(now)
        if (Object.keys(now).length === 0) onSend()
      }}
    >
      <Card client={client} orgId={orgId} value={value} disabled={busy} onChange={onChange} />
      {wrong.cardAddress && <p role="alert" className="text-label-sm text-destructive">{t('studio.registry.outside.notHttps')}</p>}
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {line('name', undefined, L.name)}
        {line('platform', t('studio.registry.outside.platformHint'), L.name)}
      </div>
      <WordsField name="outside-purpose" label={t(NAMES.purpose)} hint={t('studio.registry.outside.purposeHint')} value={value.purpose} maxLength={L.text} isMissing={wrong.purpose !== undefined} disabled={busy} onChange={set('purpose')} />
      <fieldset className="flex min-w-0 flex-col gap-1.5" disabled={busy} aria-invalid={wrong.does ? true : undefined} aria-describedby={wrong.does ? `${id}-does-wrong` : undefined}>
        <legend className={`${LABEL} mb-1`}>{t(NAMES.does)}</legend>
        <div className="flex min-w-0 flex-wrap gap-x-5 gap-y-2">
          {STUDIO_AGENT_DOES.map((does) => <label key={does} className="inline-flex min-h-6 items-center gap-2 text-label-sm"><input type="radio" name={`${id}-does`} value={does} checked={value.does === does} onChange={() => set('does')(does)} className="size-4 shrink-0" data-outside-does={does} />{t(DOES_WORDS[does].label)}</label>)}
        </div>
        {wrong.does && <p id={`${id}-does-wrong`} className="text-label-sm text-destructive">{t('studio.registry.outside.doesMissing')}</p>}
      </fieldset>
      <WordsField name="outside-sees" label={t(NAMES.sees)} hint={t('studio.registry.outside.seesHint')} value={value.sees} maxLength={L.text} isMissing={wrong.sees !== undefined} disabled={busy} onChange={set('sees')} />
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {line('address', t('studio.registry.outside.addressHint'), L.address)}
        <TextField id={`${id}-contract`} type="date" label={t(NAMES.contractUntil)} hint={t('studio.registry.outside.contractHint')} value={value.contractUntil} min="2000-01-01" max="2999-12-31" disabled={busy} onChange={(event) => set('contractUntil')(event.target.value)} data-outside-field="contractUntil" />
      </div>
      {more}
      {children}
    </form>
  )
}
