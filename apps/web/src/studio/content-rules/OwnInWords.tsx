/** The card "Own rule in words" (GRD-4): a sentence that says what must not be there, with texts on both sides, and how bad it is. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import type { ContentPlace } from '@nexgile/agent-spec/content'
import { JUDGED_LIMITS as L, SEVERITIES, type Severity, USUAL_JUDGED_PLACES } from '@nexgile/agent-spec/content-rules'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { SecondaryButton, TextField } from '../../pages/page-parts'
import { Chips } from '../judges/parts'
import { LABEL } from '../release/parts'
import { useUnsentFields } from '../unsent'
import { type OwnInWords, ownInWords, placesAsked, sharedOf, withOwnInWords } from './judged'
import { Lines, useNameProblem } from './Lists'
import { Card, type CardProps, ChangeDialog, placeOf, Places, SMALL_BUTTON } from './parts'
import { linesOf } from './rules'
import { SeverityMark } from './SeverityMark'
import { severityWord } from './severity-words'
import { placesWord } from './words'

const RULE_LEAST = 10
const SHOWN = 2

export function OwnInWordsCard({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<OwnInWords | 'new' | null>(null)
  const own = ownInWords(rules)
  return (
    <Card title={t('studio.contentRules.judged.own.title')} name="judged-own">
      <p className="text-label-sm text-secondary">{t('studio.contentRules.judged.own.about')}</p>
      {own.length === 0 && <p className="text-label-sm" data-rules-none="judged-own">{t('studio.contentRules.judged.own.none')}</p>}
      {own.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
          {own.map((rule) => <Rule key={rule.name} rule={rule} usual={placesAsked(rules) ?? USUAL_JUDGED_PLACES} edit={edit} onOpen={() => setOpen(rule)} />)}
        </ul>
      )}
      {edit && own.length < L.own && (
        <SecondaryButton onClick={() => setOpen('new')} className={`${SMALL_BUTTON} inline-flex items-center gap-1.5 self-start`} data-rules-add="judged"><Plus aria-hidden="true" className="size-4 shrink-0" />{t('studio.contentRules.judged.own.add')}</SecondaryButton>
      )}
      {edit && own.length >= L.own && <p className="text-label-sm text-secondary">{t('studio.contentRules.judged.own.most', { most: formatNumber(L.own) })}</p>}
      {edit && open && <OwnInWordsDialog rule={open === 'new' ? null : open} rules={rules} edit={edit} onClose={() => setOpen(null)} />}
    </Card>
  )
}

function Rule({ rule, usual, edit, onOpen }: { rule: OwnInWords; usual: readonly ContentPlace[]; edit: CardProps['edit']; onOpen(): void }) {
  const { t } = useTranslation()
  const name = written(rule.name)
  const side = (which: 'against' | 'fine') => {
    const all = rule[which] ?? []
    return (
      <div className="min-w-0" data-judged-side={which}>
        <p className={LABEL}>{t(`studio.contentRules.judged.own.${which}`)}</p>
        {all.length === 0 && <p className="text-secondary">{t('studio.contentRules.judged.own.noTexts')}</p>}
        {all.slice(0, SHOWN).map((text) => <p key={text} dir="auto" className="wrap-anywhere">{t('studio.contentRules.judged.quote', { words: written(text) })}</p>)}
        {all.length > SHOWN && <p className="text-secondary">{t('studio.contentRules.judged.own.moreTexts', { count: all.length - SHOWN, number: formatNumber(all.length - SHOWN) })}</p>}
      </div>
    )
  }
  return (
    <li className="flex min-w-0 flex-col gap-2.5 py-3 text-label-sm" data-rules-entry={rule.name}>
      <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-52">
          <p dir="auto" className="font-medium wrap-anywhere">{name}</p>
          <p dir="auto" className="text-secondary wrap-anywhere">{written(rule.rule)}</p>
          <p className="text-secondary">{placesWord(t, [...(rule.places ?? usual)])}</p>
        </div>
        {edit && (
          <div className="flex shrink-0 gap-2">
            <SecondaryButton onClick={onOpen} className={SMALL_BUTTON} aria-label={t('studio.contentRules.checks.changeOf', { name })} data-rules-change={rule.name}>{t('studio.contentRules.change')}</SecondaryButton>
            <SecondaryButton onClick={() => edit.choose(withOwnInWords(rule, null))} className="grid size-8 shrink-0 place-items-center !p-0 max-md:size-11" aria-label={t('studio.contentRules.removeOf', { name })} data-rules-remove={rule.name}><X aria-hidden="true" className="size-4" /></SecondaryButton>
          </div>
        )}
      </div>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">{side('against')}{side('fine')}</div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className={LABEL}>{t('studio.contentRules.judged.column.severity')}</span>
        {edit ? <SeverityChips of={name} value={rule.severity} onChange={(severity) => edit.choose(withOwnInWords(rule, { ...rule, severity }))} /> : <SeverityMark severity={rule.severity} />}
      </div>
    </li>
  )
}

const SeverityChips = ({ of, value, onChange }: { of: string; value: Severity; onChange(severity: Severity): void }) => {
  const { t } = useTranslation()
  return <Chips<Severity> name="severity" label={t('studio.contentRules.judged.severityOf', { name: of })} value={value} options={SEVERITIES.map((one) => [one, severityWord(t, one)] as const)} onChange={onChange} />
}

function OwnInWordsDialog({ rule, rules, edit, onClose }: { rule: OwnInWords | null; rules: CardProps['rules']; edit: NonNullable<CardProps['edit']>; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { first, fields, type, forget } = useUnsentFields(placeOf(edit, 'judged', rule?.name), { name: rule?.name ?? '', rule: rule?.rule ?? '', against: rule?.against?.join('\n') ?? '', fine: rule?.fine?.join('\n') ?? '' })
  const [severity, setSeverity] = useState<Severity>(rule?.severity ?? 'high')
  /** Null: as all rules in words together. */
  const [places, setPlaces] = useState<ContentPlace[] | null>(rule?.places ? [...rule.places] : null)
  const [isTouched, setTouched] = useState(false)
  const ruleOf = (typed: typeof fields): OwnInWords => {
    const [against, fine] = [linesOf(typed.against), linesOf(typed.fine)]
    return { name: typed.name.trim(), rule: typed.rule.trim(), ...(against.length > 0 && { against }), ...(fine.length > 0 && { fine }), severity, ...(places && { places }) }
  }
  const is = ruleOf(fields)
  /** As it was when the dialog opened. */
  const [was] = useState(() => ruleOf(first))
  const others = ownInWords(rules).map((one) => one.name).filter((one) => one !== rule?.name)
  // two names that differ in capital letters alone are one name for a Runtime
  const nameProblem = useNameProblem()(is.name, others.some((one) => one.toLowerCase() === is.name.toLowerCase()) ? [is.name] : [])
  const ruleProblem = is.rule.length < RULE_LEAST ? t('studio.contentRules.judged.own.ruleMissing') : null
  const textsProblem = (which: 'against' | 'fine'): string | null => {
    const all = is[which] ?? []
    const long = all.find((text) => text.length > L.example)
    const short = all.find((text) => text.length < 2)
    if (short !== undefined) return t('studio.contentRules.words.short', { word: short, least: formatNumber(2) })
    if (long !== undefined) return t('studio.contentRules.words.long', { word: `${long.slice(0, 40)}…`, most: formatNumber(L.example) })
    if (all.length > L.examples) return t('studio.contentRules.words.tooMany', { most: formatNumber(L.examples), number: formatNumber(all.length) })
    const twice = which === 'fine' ? all.find((text) => is.against?.includes(text)) : undefined
    return twice === undefined ? null : t('studio.contentRules.judged.own.bothSides', { text: twice.length > 60 ? `${twice.slice(0, 60)}…` : twice })
  }
  const [againstProblem, fineProblem] = [textsProblem('against'), textsProblem('fine')]
  const placesProblem = places?.length === 0 ? t('studio.contentRules.checks.nowhere') : null
  const enough = L.fewTexts / 2
  return (
    <ChangeDialog
      name="judged" title={t(rule ? 'studio.contentRules.judged.own.change' : 'studio.contentRules.judged.own.add')} about={<p>{t('studio.contentRules.judged.own.how')}</p>} save={edit.save} forget={forget} onClose={onClose}
      change={() => {
        setTouched(true)
        return nameProblem ?? ruleProblem ?? againstProblem ?? fineProblem ?? placesProblem ? null : withOwnInWords(rule && was, is, sharedOf(rules))
      }}
    >
      <TextField id={`${id}-name`} dir="auto" label={t('studio.contentRules.name.label')} hint={t('studio.contentRules.judged.own.nameHint')} value={fields.name} maxLength={80} autoComplete="off" autoFocus={!rule} error={isTouched ? nameProblem : null} className="w-full" onChange={(event) => type('name', event.target.value)} data-rules-name="" />
      <Lines id={`${id}-rule`} name="rule" label={t('studio.contentRules.judged.own.rule')} hint={t('studio.contentRules.judged.own.ruleHint')} value={fields.rule} rows={2} maxLength={L.rule} problem={isTouched ? ruleProblem : null} onChange={(text) => type('rule', text)} />
      <div className="grid min-w-0 items-start gap-4 sm:grid-cols-2">
        <Lines id={`${id}-against`} name="against" label={t('studio.contentRules.judged.own.against')} hint={t('studio.contentRules.judged.own.againstHint')} value={fields.against} rows={5} problem={isTouched ? againstProblem : null} onChange={(text) => type('against', text)} />
        <Lines id={`${id}-fine`} name="fine" label={t('studio.contentRules.judged.own.fine')} hint={t('studio.contentRules.judged.own.fineHint')} value={fields.fine} rows={5} problem={isTouched ? fineProblem : null} onChange={(text) => type('fine', text)} />
      </div>
      <p className="text-label-sm text-secondary">{t('studio.contentRules.judged.own.texts', { shown: formatNumber(L.shown), enough: formatNumber(enough) })}</p>
      <div className="flex min-w-0 flex-col gap-1.5"><p className={LABEL}>{t('studio.contentRules.judged.column.severity')}</p><SeverityChips of={is.name || t('studio.contentRules.judged.own.title')} value={severity} onChange={setSeverity} /></div>
      <label className="flex min-w-0 items-start gap-2 text-label-sm">
        <input type="checkbox" checked={places !== null} onChange={() => setPlaces(places ? null : [...(placesAsked(rules) ?? USUAL_JUDGED_PLACES)])} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" data-judged-own-places="" />
        <span className="min-w-0">{t('studio.contentRules.judged.own.elsewhere')}</span>
      </label>
      {places && <Places label={t('studio.contentRules.where')} places={places} problem={isTouched ? placesProblem : null} onChange={setPlaces} />}
    </ChangeDialog>
  )
}
