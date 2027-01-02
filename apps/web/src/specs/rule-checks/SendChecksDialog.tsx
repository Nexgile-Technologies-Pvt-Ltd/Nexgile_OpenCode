/**
 * RUL-3.2: **Send for checking**. Which rules (by how far they can be relied on), and for each feature who knows them: one
 * choice at **All features**, or at a feature with others under it, counts for everything below that has none of its own,
 * so 400 rules go to six people with six choices. Who may know a feature is proposed.
 *
 * Opened from the Rules tab of a feature it is about that feature alone (`only`), and single rules can be left out there.
 */
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CHECKABLE_CERTAINTIES, RULE_CHECK_LIMITS, type RuleCheckArea, type RuleCheckAreas, type SendRuleChecksBody, type SentRuleChecks } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { Loaded } from '../../settings/components/use-loaded'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PersonInput } from '../components/PersonPicker'
import type { Pickable } from '../org-people'
import type { SpecsProblem } from '../specs-errors'
import { areasToChoose, CHECKABLE_WORDS, checkProblem, inheritedFor, offeredPeople, OFFER_ALL, planOf, rulesOf, withProposed, type Checkable, type Choices } from './model'
import { PEOPLE_SELECT, PersonOptions, type AskablePerson } from './people-parts'

/** A rule that can be left out, for one feature. */
export interface SendableRule {
  id: string
  ref: string | null
  text: string
  state: Checkable
}

export const FIRST_STATES: readonly Checkable[] = ['concluded', 'observed', 'without_evidence']

export interface SendFormProps {
  data: RuleCheckAreas
  /** One feature alone, with its rules. */
  only: { documentId: string; rules: readonly SendableRule[] } | null
  states: readonly Checkable[]
  /** For one feature: the rules that go. */
  picked: ReadonlySet<string>
  choices: Choices
  added: readonly string[]
  needed: number
  busy: boolean
  /** Features that need a second person. */
  short: readonly string[]
  onStates(states: Checkable[]): void
  onPicked(picked: ReadonlySet<string>): void
  onChoices(choices: Choices): void
  onAdded(id: string): void
  onNeeded(needed: number): void
}

const nameOf = (people: readonly AskablePerson[], id: string, unnamed: string) => people.find((p) => p.id === id)?.name ?? unnamed

export function SendForm({ data, only, states, picked, choices, added, needed, busy, short, onStates, onPicked, onChoices, onAdded, onNeeded }: SendFormProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const n = (value: number) => formatNumber(value, { locale: i18n.language || 'en' })
  const byId = useMemo(() => new Map(data.areas.map((a) => [a.feature.id, a])), [data.areas])
  const people = offeredPeople(data, added)
  const areas = only ? data.areas.filter((a) => a.feature.id === only.documentId) : areasToChoose(data.areas, states)
  const proposals = areas.some((a) => a.proposed.length > 0 && !choices.has(a.feature.id))
  const names = (ids: readonly string[]) => ids.map((p) => nameOf(data.people, p, t('specs.members.unnamed'))).join(', ')
  const count = (state: Checkable) => (only ? only.rules.filter((r) => r.state === state).length : data.areas.reduce((sum, a) => sum + rulesOf(a, [state]), 0))
  const choose = (key: string, value: readonly string[] | null) => {
    const next = new Map(choices)
    if (value === null) next.delete(key)
    else next.set(key, value)
    onChoices(next)
  }
  const toggleState = (state: Checkable, on: boolean) => {
    onStates(CHECKABLE_CERTAINTIES.filter((s) => (s === state ? on : states.includes(s))))
    if (!only) return
    const next = new Set(picked)
    for (const r of only.rules) if (r.state === state) on ? next.add(r.id) : next.delete(r.id)
    onPicked(next)
  }
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className="mb-1 text-label font-medium">{t('specs.ruleChecks.send.which')}</legend>
        {(['concluded', 'observed', 'without_evidence', 'read'] as const).filter((state) => state !== 'observed' || count(state) > 0).map((state) => (
          <label key={state} className="flex min-w-0 items-start gap-2 text-label-sm">
            <input type="checkbox" className="mt-0.5 shrink-0" checked={states.includes(state)} disabled={busy} onChange={(event) => toggleState(state, event.target.checked)} data-send-state={state} />
            <span className="min-w-0 wrap-anywhere">{t(CHECKABLE_WORDS[state])} <span className="text-foreground/70">({n(count(state))})</span></span>
          </label>
        ))}
        <p className="text-label-sm text-foreground/70">{t('specs.ruleChecks.send.confirmedNever')}</p>
      </fieldset>
      {only && only.rules.length > 0 && (
        <details className="min-w-0 text-label-sm" data-send-single="">
          <summary className="w-fit cursor-pointer rounded-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.ruleChecks.send.single', { count: picked.size, total: only.rules.length })}</summary>
          <ul role="list" className="mt-2 flex max-h-64 min-w-0 flex-col gap-1.5 overflow-y-auto rounded-md border border-border p-3">
            {only.rules.map((r) => (
              <li key={r.id} className="min-w-0">
                <label className="flex min-w-0 items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5 shrink-0"
                    checked={picked.has(r.id)}
                    disabled={busy}
                    onChange={(event) => {
                      const next = new Set(picked)
                      if (event.target.checked) next.add(r.id)
                      else next.delete(r.id)
                      onPicked(next)
                    }}
                    data-send-rule={r.id}
                  />
                  <span className="min-w-0 wrap-anywhere" dir="auto">{r.ref && <span className="font-medium">{r.ref} </span>}{r.text}</span>
                </label>
              </li>
            ))}
          </ul>
        </details>
      )}
      <section aria-labelledby={`${id}-who`} className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h3 id={`${id}-who`} className="text-label font-medium">{t('specs.ruleChecks.send.who')}</h3>
          {proposals && <SecondaryButton className="px-3" disabled={busy} onClick={() => onChoices(withProposed(areas, choices, needed))} data-send-proposed="">{t('specs.ruleChecks.send.takeProposed')}</SecondaryButton>}
        </div>
        {data.people.length > OFFER_ALL && <AddPerson data={data} offered={people} busy={busy} onAdded={onAdded} />}
        {areas.length === 0 ? (
          <p className="text-label-sm" data-send-nothing="">{t('specs.ruleChecks.send.nothing')}</p>
        ) : (
          <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border" data-send-areas={areas.length}>
            {!only && areas.length > 1 && (
              <AreaRow
                id=""
                title={t('specs.ruleChecks.send.all')}
                level={1}
                rules={null}
                value={choices.get('') ?? null}
                inherited={null}
                proposed={[]}
                people={people}
                needed={needed}
                busy={busy}
                short={false}
                onChange={(value) => choose('', value)}
              />
            )}
            {areas.map((area) => (
              <AreaRow
                key={area.feature.id}
                id={area.feature.id}
                title={area.feature.title}
                level={only ? 1 : area.level}
                rules={only ? picked.size : rulesOf(area, states)}
                value={choices.get(area.feature.id) ?? null}
                inherited={only || areas.length === 1 ? null : names(inheritedFor(area, byId, choices))}
                proposed={area.proposed}
                people={people}
                needed={needed}
                busy={busy}
                short={short.includes(area.feature.id)}
                onChange={(value) => choose(area.feature.id, value)}
              />
            ))}
          </ul>
        )}
      </section>
      {/* with one person to ask, two of them could never say so */}
      {(data.people.length > 1 || needed > 1) && (
        <label className="flex min-w-0 items-start gap-2 text-label-sm">
          <input type="checkbox" className="mt-0.5 shrink-0" checked={needed > 1} disabled={busy} onChange={(event) => onNeeded(event.target.checked ? RULE_CHECK_LIMITS.needed : 1)} data-send-needed="" />
          <span className="min-w-0 wrap-anywhere">{t('specs.ruleChecks.send.two')}</span>
        </label>
      )}
    </div>
  )
}

/** Many people: those to choose from are found by name first. */
function AddPerson({ data, offered, busy, onAdded }: { data: RuleCheckAreas; offered: readonly AskablePerson[]; busy: boolean; onAdded(id: string): void }) {
  const { t } = useTranslation()
  const list = useMemo(() => ({ status: 'ready' as const, value: { people: data.people.map((p) => ({ userId: p.id, displayName: p.name, email: null })), truncated: false } }), [data.people])
  const [value, setValue] = useState<Pickable | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const add = () => {
    if (!value) return
    onAdded(value.userId)
    setValue(null)
    input.current?.focus()
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-send-people={offered.length}>
      <PersonInput<Pickable> label={t('specs.ruleChecks.send.addPerson')} people={list} exclude={new Set(offered.map((p) => p.id))} busy={busy} value={value} onChange={setValue} onEnter={add} inputRef={input}>
        <SecondaryButton onClick={add} disabled={!value || busy} aria-disabled={!value || busy} className="h-9" data-send-add-person="">{t('specs.ruleChecks.send.add')}</SecondaryButton>
      </PersonInput>
      <p className="min-w-0 text-label-sm wrap-anywhere" aria-live="polite">{offered.length > 0 ? t('specs.ruleChecks.send.offered', { names: offered.map((p) => p.name ?? t('specs.members.unnamed')).join(', ') }) : ''}</p>
    </div>
  )
}

interface AreaRowProps {
  id: string
  title: string
  level: number
  rules: number | null
  /** The people chosen here; null: those of the feature above. */
  value: readonly string[] | null
  /** Whom it has from above; null where nothing is above. */
  inherited: string | null
  proposed: RuleCheckArea['proposed']
  people: readonly AskablePerson[]
  needed: number
  busy: boolean
  short: boolean
  onChange(value: readonly string[] | null): void
}

const NOBODY = 'nobody'

/** Where it stands which features still need somebody: under all of them. */
const SHORT_PROBLEM = 'send-checks-short-problem'

function AreaRow({ id, title, level, rules, value, inherited, proposed, people, needed, busy, short, onChange }: AreaRowProps) {
  const { t, i18n } = useTranslation()
  const [more, setMore] = useState(false)
  const chosen = value ?? []
  // as many lists as people are needed, and one more after a press of Add
  const lists = Math.min(RULE_CHECK_LIMITS.peoplePerArea, Math.max(1, chosen.length + (more ? 1 : 0), chosen.length > 0 ? needed : 1))
  const set = (index: number, next: string) => {
    if (index === 0 && next === '') return onChange(null)
    if (index === 0 && next === NOBODY) return onChange([])
    const ids = [...chosen]
    if (next === '') ids.splice(index, 1)
    else ids[index] = next
    setMore(false)
    onChange(ids.filter(Boolean))
  }
  const known = people.filter((p) => proposed.includes(p.id))
  const others = people.filter((p) => !proposed.includes(p.id))
  const options = (taken: ReadonlySet<string>) => {
    const free = (list: readonly AskablePerson[]) => list.filter((p) => !taken.has(p.id))
    if (known.length === 0) return <PersonOptions people={free(others)} />
    return (
      <>
        <optgroup label={t('specs.ruleChecks.send.mayKnow')}><PersonOptions people={free(known)} /></optgroup>
        <optgroup label={t('specs.ruleChecks.send.others')}><PersonOptions people={free(others)} /></optgroup>
      </>
    )
  }
  return (
    <li className="grid min-w-0 gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)] sm:items-start sm:gap-4" data-send-area={id}>
      <p className="min-w-0 text-label-sm wrap-anywhere sm:pt-1.5" style={{ paddingInlineStart: `${Math.min(level - 1, 4) * 0.75}rem` }}>
        <span className={id === '' || level === 1 ? 'font-medium' : ''} dir="auto">{title}</span>
        {rules !== null && <span className="text-foreground/70" data-send-area-rules={rules}> · {t('specs.ruleChecks.send.rules', { count: rules, rules: formatNumber(rules, { locale: i18n.language || 'en' }) })}</span>}
      </p>
      <div className="flex min-w-0 flex-col gap-1.5">
        {Array.from({ length: lists }, (_, i) => (
          <select
            key={i}
            aria-label={t(i === 0 ? 'specs.ruleChecks.send.whoFor' : 'specs.ruleChecks.send.whoElseFor', { feature: title })}
            aria-invalid={short && !chosen[i] ? true : undefined}
            aria-describedby={short && !chosen[i] ? SHORT_PROBLEM : undefined}
            value={value !== null && value.length === 0 && i === 0 ? NOBODY : (chosen[i] ?? '')}
            disabled={busy}
            onChange={(event) => set(i, event.target.value)}
            className={`${PEOPLE_SELECT} ${short && !chosen[i] ? 'border-destructive' : ''}`}
            data-send-who={i}
          >
            {i === 0 ? (
              <>
                <option value="">{inherited === null ? t('specs.ruleChecks.send.choose') : inherited === '' ? t('specs.ruleChecks.send.notYet') : t('specs.ruleChecks.send.same', { names: inherited })}</option>
                {inherited !== null && <option value={NOBODY}>{t('specs.ruleChecks.send.nobody')}</option>}
              </>
            ) : (
              <option value="">{t(i < needed ? 'specs.ruleChecks.send.second' : 'specs.ruleChecks.send.noOther')}</option>
            )}
            {options(new Set(chosen.filter((_, at) => at !== i)))}
          </select>
        ))}
        {chosen.length >= needed && chosen.length > 0 && !more && chosen.length < Math.min(RULE_CHECK_LIMITS.peoplePerArea, people.length) && (
          <button type="button" className="w-fit rounded-sm text-label-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" disabled={busy} onClick={() => setMore(true)} aria-label={t('specs.ruleChecks.send.anotherFor', { feature: title })} data-send-another="">{t('specs.ruleChecks.send.another')}</button>
        )}
      </div>
    </li>
  )
}

export interface SendChecksDialogProps {
  areas: Loaded<RuleCheckAreas>
  only?: { documentId: string; rules: readonly SendableRule[] } | null
  onRetry(): void
  onSend(body: SendRuleChecksBody): Promise<SentRuleChecks>
  onClose(): void
  /** After rules were sent. */
  onSent(result: SentRuleChecks): void
}

export function SendChecksDialog({ areas, only = null, onRetry, onSend, onClose, onSent }: SendChecksDialogProps) {
  const { t, i18n } = useTranslation()
  const n = (value: number) => formatNumber(value, { locale: i18n.language || 'en' })
  const [states, setStates] = useState<readonly Checkable[]>(FIRST_STATES)
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(only?.rules.filter((r) => FIRST_STATES.includes(r.state)).map((r) => r.id)))
  const [choices, setChoices] = useState<Choices>(new Map())
  const [added, setAdded] = useState<readonly string[]>([])
  const [needed, setNeeded] = useState(1)
  const [short, setShort] = useState<readonly string[]>([])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [result, setResult] = useState<SentRuleChecks | null>(null)
  const running = useRef(false)

  const data = areas.status === 'ready' ? areas.data : null
  const plan = useMemo(() => {
    if (!data) return null
    if (!only) return planOf(data.areas, choices, states, needed)
    const mine = data.areas.filter((a) => a.feature.id === only.documentId)
    const whole = planOf(mine, choices, CHECKABLE_CERTAINTIES, needed)
    // the rules named one by one, whatever their state
    return picked.size === 0 ? { ...whole, areas: [], rules: 0, people: 0 } : { ...whole, areas: whole.areas.map((a) => ({ ...a, ruleIds: [...picked] })), rules: whole.areas.length > 0 ? picked.size : 0 }
  }, [choices, data, needed, only, picked, states])

  async function submit() {
    if (running.current || !plan) return
    if (plan.short.length > 0) return setShort(plan.short.map((a) => a.id))
    if (plan.areas.length === 0 || plan.tooMany) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const done = await onSend({ areas: plan.areas, needed, ...(only ? {} : { states: [...states] }) })
      setResult(done)
      onSent(done)
    } catch (error) {
      setProblem(checkProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const changed = <T,>(set: (value: T) => void) => (value: T) => {
    set(value)
    setShort([])
    setProblem(null)
  }

  if (result) {
    return (
      <SettingsDialog name="checks-sent" title={t('specs.ruleChecks.sent.title')} onClose={onClose} onSubmit={onClose} actions={<PrimaryButton type="submit">{t('common.close')}</PrimaryButton>}>
        <SentView result={result} />
      </SettingsDialog>
    )
  }
  const ready = plan !== null && plan.areas.length > 0 && !plan.tooMany
  return (
    <SettingsDialog
      name="send-checks"
      title={t('specs.ruleChecks.send.title')}
      description={<p>{t('specs.ruleChecks.send.intro')}</p>}
      wide="lg"
      scrollBody
      steady
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={!ready || busy} aria-disabled={!ready || busy} data-send-submit={plan?.rules ?? 0}>
            {busy ? t('specs.ruleChecks.send.sending') : ready ? t('specs.ruleChecks.send.submit', { count: plan.rules, rules: n(plan.rules), people: t('specs.ruleChecks.send.people', { count: plan.people }) }) : t('specs.ruleChecks.send.submitNone')}
          </PrimaryButton>
        </>
      }
    >
      {areas.status === 'loading' && <SkeletonRows rows={4} label={t('specs.ruleChecks.send.loading')} />}
      {areas.status === 'error' && <SpecsProblemNotice problem={checkProblem(areas.error)} onRetry={onRetry} />}
      {data && (
        <SendForm
          data={data}
          only={only}
          states={states}
          picked={picked}
          choices={choices}
          added={added}
          needed={needed}
          busy={busy}
          short={short}
          onStates={changed(setStates)}
          onPicked={changed(setPicked)}
          onChoices={changed(setChoices)}
          onAdded={(id) => setAdded((now) => (now.includes(id) ? now : [...now, id]))}
          onNeeded={changed(setNeeded)}
        />
      )}
      <div aria-live="polite" className="flex min-w-0 flex-col gap-1 text-label-sm">
        {plan?.tooMany && <p className="text-destructive" data-send-too-many="">{t('specs.ruleChecks.errors.tooMany', { max: n(RULE_CHECK_LIMITS.rulesPerSend) })}</p>}
        {short.length > 0 && <p id={SHORT_PROBLEM} className="text-destructive wrap-anywhere" data-send-short="">{t('specs.ruleChecks.send.short', { features: plan?.short.map((a) => a.title).join(', ') })}</p>}
        {ready && plan.left > 0 && <p className="text-foreground/70" data-send-left={plan.left}>{t('specs.ruleChecks.send.left', { count: plan.left })}</p>}
      </div>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** What a send did; the same rules sent to the same people again add nothing, and it says so. */
export function SentView({ result }: { result: SentRuleChecks }) {
  const { t } = useTranslation()
  const people = result.people.filter((p) => p.sent > 0).length
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label-sm" data-checks-sent={result.sent} data-checks-there={result.there}>
      <p>{result.sent > 0 ? t('specs.ruleChecks.sent.rules', { count: result.rules, people: t('specs.ruleChecks.send.people', { count: people }) }) : t('specs.ruleChecks.sent.none')}</p>
      {result.there > 0 && result.sent > 0 && <p className="text-foreground/70">{t('specs.ruleChecks.sent.there', { count: result.there })}</p>}
    </div>
  )
}
