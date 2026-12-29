/**
 * OLD-6: which word becomes which, and how the rules are written (docs/specs/terms.md, "Change a word everywhere"). Beside it stands what a
 * change would do, while somebody types.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { createIdempotencyKey, SPEC_TERM_LANGUAGES, WORD_CHANGE_LIMITS, type SpecTermLanguage, type WordChange, type WordChangeLook } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { useFlag } from '../../shell/flags'
import { useWithoutPrice, WithoutPrice } from '../agent/without-price'
import { CardChoice } from '../components/CardChoice'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_AREA, SPECS_FIELD, SPECS_FILTER_SELECT, SPECS_PANEL } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useSendOf } from '../hooks/use-send'
import type { ProjectParams } from '../old-system/useOldSystem'
import { describedBy, Field } from '../parity/parts'
import { usd } from '../recovery/model'
import { TERM_LANGUAGE_KEYS } from '../terms/terms-model'
import { changeRow, costWords, createBody, faultWords, formProblem, lookBody, personOf, REASON_KEYS, rulesOf, serverProblem, withoutRow, withRow, wordsProblem, type FormProblem, type WordRow, type WordsForm as Form } from './model'
import { Sides } from './TextList'
import { useLook, type Look } from './useLook'

const BOX = `${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`

/** What the change would do, in sentences, with a few rules before and after. */
export function WhatItDoes({ found, isOld, words, isRewrite }: { found: WordChangeLook; isOld: boolean; words: readonly string[]; isRewrite: boolean }) {
  const { t, i18n } = useTranslation()
  const n = (count: number) => ({ count, number: formatNumber(count, { locale: i18n.language || 'en' }) })
  const person = personOf(found)
  const all = rulesOf(found)
  const named = formatList(words.map((w) => t('specs.wordChanges.quoted', { word: w })), { type: 'disjunction', locale: i18n.language || 'en' })
  return (
    <div className={`flex min-w-0 flex-col gap-3 text-label-sm ${isOld ? 'opacity-60' : ''}`} data-words-look={all} data-words-person={person} aria-busy={isOld || undefined}>
      <p className="text-label font-medium wrap-anywhere" data-words-says="">
        {all === 0 ? t(words.length === 0 ? 'specs.wordChanges.look.noRules' : 'specs.wordChanges.look.none', { words: named }) : words.length === 0 ? t('specs.wordChanges.look.all', n(all)) : t('specs.wordChanges.look.using', { ...n(found.using), words: named })}
        {person > 0 && <> {t('specs.wordChanges.look.person', n(person))}</>}
      </p>
      {found.person.length > 0 && (
        <ul className="flex list-disc flex-col gap-1 ps-5">
          {found.person.map((p) => <li key={p.reason} className="wrap-anywhere" data-words-reason={p.reason}>{t('specs.wordChanges.look.reason', { number: formatNumber(p.rules), reason: t(REASON_KEYS[p.reason]) })}</li>)}
        </ul>
      )}
      {found.confirmed > 0 && <p className="wrap-anywhere" data-words-confirmed={found.confirmed}>{t('specs.wordChanges.look.confirmed', n(found.confirmed))}</p>}
      {found.names + found.tests > 0 && (
        <p className="wrap-anywhere" data-words-follow="">{t('specs.wordChanges.look.follow', { names: t('specs.wordChanges.count.names', n(found.names)), tests: t('specs.wordChanges.count.tests', n(found.tests)) })}</p>
      )}
      {found.left > 0 && <p className="text-foreground/70 wrap-anywhere" data-words-left={found.left}>{t('specs.wordChanges.look.left', n(found.left))}</p>}
      {all > 0 && found.examples.length > 0 && (
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="font-medium">{t('specs.wordChanges.look.examples')}</h3>
          <ul className="flex min-w-0 flex-col gap-3">
            {found.examples.map((e, i) => (
              <li key={i} className="flex min-w-0 flex-col gap-1 border-s-2 border-border ps-3" data-words-example={e.reason ?? ''}>
                <span className="text-foreground/70 wrap-anywhere">{[e.ref, e.title].filter(Boolean).join(' · ')}</span>
                <Sides text={e} stacked waits={isRewrite} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function Preview({ look, form }: { look: Look; form: Form }) {
  const { t } = useTranslation()
  const { found, isOld, problem } = look
  const words = lookBody(form).words.map((w) => w.from)
  return (
    <section className={BOX} aria-labelledby="words-look" data-words-preview={isOld ? 'reading' : found ? 'ready' : 'empty'}>
      <h2 id="words-look" className="text-label-lg font-semibold">{t('specs.wordChanges.look.title')}</h2>
      <div role="status" className="min-w-0">
        {problem ? null : found && !found.problem ? <WhatItDoes found={found} isOld={isOld} words={words} isRewrite={form.way === 'rewrite'} /> : isOld ? <SkeletonRows rows={4} label={t('specs.wordChanges.look.loading')} /> : <p className="text-label-sm text-foreground/70">{t('specs.wordChanges.look.empty')}</p>}
      </div>
      {problem && <SpecsProblemNotice problem={problem} onRetry={look.again} />}
    </section>
  )
}

function Row({ id, row, nth, only, busy, problem, onChange, onRemove }: { id: string; row: WordRow; nth: number; only: boolean; busy: boolean; problem: FormProblem | null; onChange(change: Partial<WordRow>): void; onRemove(): void }) {
  const { t } = useTranslation()
  const faultAt = (side: 'from' | 'to' | 'meaning') => {
    if (problem?.field !== `${side}-${row.id}`) return null
    const { key, values } = faultWords(problem)
    return t(key, values)
  }
  const input = (side: 'from' | 'to' | 'meaning', label: string, hint: boolean) => {
    const fault = faultAt(side)
    const field = `${id}-${side}-${row.id}`
    return (
      <Field id={field} label={label} hint={hint ? t('specs.wordChanges.form.meaningHint') : undefined} fault={fault}>
        <input id={field} dir="auto" autoComplete="off" className={SPECS_FIELD} value={row[side]} disabled={busy} onChange={(event) => onChange({ [side]: event.target.value })} aria-invalid={fault ? true : undefined} aria-describedby={describedBy(field, hint, fault !== null)} data-words-field={side} />
      </Field>
    )
  }
  return (
    <fieldset className="flex min-w-0 flex-col gap-3" data-words-row={nth}>
      <legend className={only ? 'sr-only' : 'mb-1 flex w-full items-center text-label-sm text-foreground/70'}>{t('specs.wordChanges.form.word', { number: formatNumber(nth) })}</legend>
      <div className="grid min-w-0 gap-3 @lg:grid-cols-2">
        {input('from', t('specs.wordChanges.form.from'), false)}
        {input('to', t('specs.wordChanges.form.to'), false)}
      </div>
      {input('meaning', t('specs.wordChanges.form.meaning'), true)}
      {!only && (
        <SecondaryButton className="w-fit gap-2" disabled={busy} onClick={onRemove} data-words-remove={nth}>
          <X aria-hidden="true" className="size-4" />{t('specs.wordChanges.form.remove', { number: formatNumber(nth) })}
        </SecondaryButton>
      )}
    </fieldset>
  )
}

function Tick({ id, on, busy, label, hint, name, onChange }: { id: string; on: boolean; busy: boolean; label: string; hint: string; name: string; onChange(on: boolean): void }) {
  return (
    <div className="flex min-w-0 items-start gap-3">
      <SettingsSwitch id={id} checked={on} disabled={busy} aria-describedby={`${id}-hint`} onChange={(event) => onChange(event.target.checked)} data-words-tick={name} />
      <div className="flex min-w-0 flex-col gap-0.5 text-label-sm">
        <label htmlFor={id} className="font-medium wrap-anywhere">{label}</label>
        <p id={`${id}-hint`} className="text-foreground/70 wrap-anywhere">{hint}</p>
      </div>
    </div>
  )
}

export interface WordsFormProps {
  client: SpecsClient
  params: ProjectParams
  seq: number
  form: Form
  onForm(form: Form): void
  /** Another change is under way: the form can be looked at, and nothing started. */
  otherId: string | null
  onOther(id: string): void
  onMade(change: WordChange): void
  onStale(): void
}

export function WordsForm({ client, params, seq, form: given, onForm, otherId, onOther, onMade, onStale }: WordsFormProps) {
  const { t } = useTranslation()
  const id = useId()
  // writing rules again and putting the grammar in order is an agent's work: without AI the words are exchanged, and nothing else
  const usesAi = useFlag('cloud.ai', params.orgId)
  const form = useMemo<Form>(() => (usesAi ? given : { ...given, way: 'exchange', grammar: false }), [given, usesAi])
  const { busy, problem: refused, send } = useSendOf(wordsProblem, onStale)
  const [touched, setTouched] = useState(false)
  const wrong = formProblem(form)
  const body = useMemo(() => (formProblem(form) === null ? lookBody(form) : null), [form])
  const look = useLook(client, params, body, seq)
  const found = body && !look.isOld ? look.found : null
  const fromServer = serverProblem(form, found?.problem ?? null)
  // while a row is being filled nothing is wrong yet, except what the person has typed already
  const shown = fromServer ?? (touched || (wrong !== null && wrong.fault !== 'missing') ? wrong : null)
  const root = useRef<HTMLFormElement>(null)
  /** A row that somebody added gets the focus; after one that went, the button below. */
  const next = useRef<'row' | 'more' | null>(null)
  const more = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (next.current === 'row') [...(root.current?.querySelectorAll<HTMLElement>('[data-words-field="from"]') ?? [])].at(-1)?.focus()
    if (next.current === 'more') more.current?.focus()
    next.current = null
  }, [form.rows.length])
  const change = (part: Partial<Form>) => onForm({ ...form, ...part })
  const nothing = found !== null && !found.problem && rulesOf(found) === 0
  const submit = () => {
    setTouched(true)
    const at = formProblem(form) ?? fromServer
    if (at) return void root.current?.querySelector<HTMLElement>(`#${CSS.escape(`${id}-${at.field}`)}`)?.focus()
    if (nothing || otherId !== null) return
    void send(async () => onMade(await client.call('specs.wordChanges.create', { params, body: createBody(form) }, { idempotencyKey: createIdempotencyKey() })))
  }
  const writingFault = shown?.field === 'writing' ? t(faultWords(shown).key, faultWords(shown).values) : null
  const cost = costWords(found?.estimate ?? null)
  const isUnpriced = useWithoutPrice(params.projectId)
  return (
    <div className="@container min-w-0" data-words-form={form.way}>
      <div className="grid min-w-0 items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_minmax(20rem,30rem)]">
        <form
          ref={root}
          noValidate
          className={`${BOX} @container`}
          aria-busy={busy || undefined}
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <h2 id={`${id}-way`} className="text-label-lg font-semibold">{t('specs.wordChanges.form.title')}</h2>
          {usesAi && <CardChoice
            label={{ by: `${id}-way` }}
            name="words-way"
            value={form.way}
            busy={busy}
            options={[
              { value: 'exchange', name: t('specs.wordChanges.way.exchange'), hint: t('specs.wordChanges.way.exchangeHint') },
              { value: 'rewrite', name: t('specs.wordChanges.way.rewrite'), hint: t('specs.wordChanges.way.rewriteHint') },
            ]}
            onPick={(way) => change({ way })}
          />}
          {form.rows.map((row, i) => (
            <Row
              key={row.id}
              id={id}
              row={row}
              nth={i + 1}
              only={form.rows.length === 1}
              busy={busy}
              problem={shown}
              onChange={(part) => onForm(changeRow(form, row.id, part))}
              onRemove={() => {
                next.current = 'more'
                onForm(withoutRow(form, row.id))
              }}
            />
          ))}
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            {form.rows.length < WORD_CHANGE_LIMITS.words && (
              <SecondaryButton
                ref={more}
                className="gap-2"
                disabled={busy}
                onClick={() => {
                  next.current = 'row'
                  onForm(withRow(form))
                }}
                data-words-more=""
              >
                <Plus aria-hidden="true" className="size-4" />{t('specs.wordChanges.form.more')}
              </SecondaryButton>
            )}
            <label className="flex min-w-0 items-center gap-2 text-label-sm">
              {t('specs.wordChanges.form.language')}
              <select className={SPECS_FILTER_SELECT} value={form.language} disabled={busy} onChange={(event) => change({ language: event.target.value as SpecTermLanguage })} data-words-language="">
                {SPEC_TERM_LANGUAGES.map((language) => <option key={language} value={language}>{t(TERM_LANGUAGE_KEYS[language])}</option>)}
              </select>
            </label>
          </div>
          {form.way === 'rewrite' && (
            <Field id={`${id}-writing`} label={t('specs.wordChanges.form.writing')} hint={t('specs.wordChanges.form.writingHint')} fault={writingFault}>
              <textarea id={`${id}-writing`} dir="auto" rows={4} className={SPECS_AREA} value={form.writing} disabled={busy} onChange={(event) => change({ writing: event.target.value })} aria-invalid={writingFault ? true : undefined} aria-describedby={describedBy(`${id}-writing`, true, writingFault !== null)} data-words-field="writing" />
            </Field>
          )}
          {usesAi && form.way === 'exchange' && <Tick id={`${id}-grammar`} name="grammar" on={form.grammar} busy={busy} label={t('specs.wordChanges.form.grammar')} hint={t('specs.wordChanges.form.grammarHint')} onChange={(grammar) => change({ grammar })} />}
          <Tick id={`${id}-keep`} name="keep" on={form.keep} busy={busy} label={t('specs.wordChanges.form.keep')} hint={t('specs.wordChanges.form.keepHint')} onChange={(keep) => change({ keep })} />
          <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-4">
            {found && !found.problem && !nothing && (
              <p className="text-label-sm wrap-anywhere" data-words-cost={found.estimate ? found.estimate.highUsd : 0}>
                {isUnpriced && found.estimate ? <WithoutPrice of="cost" /> : <>{t(cost.key, cost.values)}{found.trialUsd !== null && <> {t('specs.wordChanges.cost.trial', { amount: usd(found.trialUsd) })}</>}</>}
              </p>
            )}
            {otherId !== null && (
              <div className="flex min-w-0 flex-col items-start gap-2 text-label-sm" data-words-other="">
                <p>{t('specs.wordChanges.error.other')}</p>
                <SecondaryButton onClick={() => onOther(otherId)}>{t('specs.wordChanges.form.showOther')}</SecondaryButton>
              </div>
            )}
            {nothing && <p className="text-label-sm" id={`${id}-nothing`} data-words-nothing="">{t('specs.wordChanges.form.nothing')}</p>}
            <div className="flex min-w-0 flex-wrap gap-2">
              <PrimaryButton type="submit" disabled={busy} aria-disabled={busy || nothing || otherId !== null || undefined} aria-describedby={nothing ? `${id}-nothing` : undefined} data-words-try="">{t(busy ? 'specs.wordChanges.form.trying' : 'specs.wordChanges.form.try')}</PrimaryButton>
            </div>
            <p className="text-label-sm text-foreground/70">{t('specs.wordChanges.form.safe')}</p>
            <SpecsProblemNotice problem={refused} />
          </div>
        </form>
        <Preview look={look} form={form} />
      </div>
    </div>
  )
}
