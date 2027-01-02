/** OLD-5: drawing a sample (what is wanted, how many rules that takes, who grades), and changing who grades. */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, RULE_SAMPLE_LIMITS, type RuleSample, type RuleSamplePlan } from '@nexgile/platform-client'
import { formatNumber, formatPercent } from '../../format'
import { useOpened, writtenMeanwhile } from '../../shell/opened'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { Loaded } from '../../settings/components/use-loaded'
import type { RuleCheckAreas } from '@nexgile/platform-client'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PersonInput } from '../components/PersonPicker'
import { SPECS_FIELD, SPECS_LINK } from '../components/specs-styles'
import { useSendOf } from '../hooks/use-send'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { ProjectParams } from '../old-system/useOldSystem'
import type { Pickable } from '../org-people'
import { describedBy, Field } from '../parity/parts'
import { checkProblem } from '../rule-checks/model'
import { useAreas } from '../rule-checks/useAreas'
import { FIRST_GOAL, OFFERED, peopleToOffer, sampleProblem, sharePointsOf, WITHIN_POINTS } from './model'

const PLAN_AFTER_MS = 300

/** Who grades: those who may know the most rules first. Others are found by their name. */
function PeopleChoice({ id, areas, chosen, busy, fault, onRetry, onChosen }: { id: string; areas: Loaded<RuleCheckAreas>; chosen: ReadonlySet<string>; busy: boolean; fault: string | null; onRetry(): void; onChosen(next: ReadonlySet<string>): void }) {
  const { t, i18n } = useTranslation()
  const data = areas.status === 'ready' ? areas.data : null
  const people = useMemo(() => (data ? peopleToOffer(data) : []), [data])
  // who was chosen when the dialog opened, or found by name, stays in the list also after the mark is taken away
  const [added, setAdded] = useState<ReadonlySet<string>>(chosen)
  const [found, setFound] = useState<Pickable | null>(null)
  if (areas.status === 'loading') return <SkeletonRows rows={3} label={t('specs.ruleSamples.draw.peopleLoading')} />
  if (areas.status === 'error') return <SpecsProblemNotice problem={checkProblem(areas.error)} onRetry={onRetry} />
  const shown = people.filter((p, i) => i < OFFERED || added.has(p.id))
  const toggle = (personId: string, on: boolean) => {
    const next = new Set(chosen)
    if (on) next.add(personId)
    else next.delete(personId)
    onChosen(next)
  }
  return (
    <fieldset id={id} tabIndex={-1} className="flex min-w-0 flex-col gap-1 outline-none" aria-describedby={fault ? `${id}-fault` : `${id}-hint`} data-sample-people={shown.length}>
      <legend className="mb-1 text-label-sm font-medium">{t('specs.ruleSamples.draw.people')}</legend>
      <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.ruleSamples.draw.peopleHint')}</p>
      <div className="max-h-60 min-w-0 overflow-y-auto">
        {shown.map((p) => (
          <label key={p.id} className="flex min-h-11 min-w-0 items-center gap-2 text-label-sm wrap-anywhere">
            <input type="checkbox" className="shrink-0" checked={chosen.has(p.id)} disabled={busy} onChange={(event) => toggle(p.id, event.target.checked)} data-sample-person={p.id} />
            <span className="min-w-0"><bdi>{p.name ?? t('specs.members.unnamed')}</bdi>{p.knows > 0 && <span className="text-foreground/70"> · {t('specs.ruleSamples.draw.knows', { count: p.knows, number: formatNumber(p.knows, { locale: i18n.language || 'en' }) })}</span>}</span>
          </label>
        ))}
      </div>
      {people.length > shown.length && (
        <PersonInput<Pickable>
          label={t('specs.ruleSamples.draw.somebodyElse')}
          people={{ status: 'ready', value: { people: people.map((p) => ({ userId: p.id, displayName: p.name, email: null })), truncated: false } }}
          exclude={new Set(shown.map((p) => p.id))}
          busy={busy}
          value={found}
          onChange={(person) => {
            setFound(null)
            if (!person) return
            setAdded(new Set([...added, person.userId]))
            toggle(person.userId, true)
          }}
        />
      )}
      {fault && <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive" data-sample-people-fault="">{fault}</p>}
    </fieldset>
  )
}

const peopleFault = (chosen: ReadonlySet<string>, isOutside: boolean): 'missing' | 'many' | null => (isOutside ? null : chosen.size === 0 ? 'missing' : chosen.size > RULE_SAMPLE_LIMITS.people ? 'many' : null)
/** EAS-6: nobody here grades; the rules go to experts without an account as a table. */
function Outside({ checked, busy, onChange }: { checked: boolean; busy: boolean; onChange(is: boolean): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <label className="flex min-w-0 items-start gap-2 text-label-sm">
      <input type="checkbox" className="mt-0.5 shrink-0" checked={checked} disabled={busy} aria-describedby={`${id}-hint`} onChange={(event) => onChange(event.target.checked)} data-sample-outside="" />
      <span className="min-w-0 wrap-anywhere">
        {t('specs.verdictFiles.outside')}
        <span id={`${id}-hint`} className="block text-foreground/70">{t('specs.verdictFiles.outsideHint')}</span>
      </span>
    </label>
  )
}
const FAULTS = { missing: 'specs.ruleSamples.draw.peopleMissing', many: 'specs.ruleSamples.draw.peopleMany' } as const

/** How many rules a goal takes, asked again a moment after it was changed. */
function usePlan(client: Pick<SpecsClient, 'call'>, { orgId, projectId }: ProjectParams, systemId: string, share: number | null, within: number) {
  const [plan, setPlan] = useState<{ of: string; plan: RuleSamplePlan } | null>(null)
  const [problem, setProblem] = useState<ReturnType<typeof sampleProblem> | null>(null)
  const [again, setAgain] = useState(0)
  const of = `${share}:${within}`
  useEffect(() => {
    if (share === null) return
    let isHere = true
    const timer = setTimeout(() => {
      client.call('specs.ruleSamples.plan', { params: { orgId, projectId }, query: { system: systemId, share: share / 100, within: within / 100 } }).then(
        (next) => {
          if (!isHere) return
          setPlan({ of, plan: next })
          setProblem(null)
        },
        (error: unknown) => isHere && setProblem(sampleProblem(error)),
      )
    }, PLAN_AFTER_MS)
    return () => {
      isHere = false
      clearTimeout(timer)
    }
  }, [client, orgId, projectId, systemId, share, within, of, again])
  return { plan: plan?.plan ?? null, isCurrent: plan?.of === of, problem, retry: () => setAgain((n) => n + 1) }
}

export function DrawDialog({ client, params, systemId, checkHref, open, onClose, onStale, onDrawn }: {
  client: SpecsClient
  params: ProjectParams
  systemId: string
  /** Where new words of rules wait to be accepted. */
  checkHref: string
  /** The sample that is graded now: it ends with the new one. */
  open: Pick<RuleSample, 'id' | 'graded'> | null
  onClose(): void
  onStale(): void
  onDrawn(sample: RuleSample): void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const { state: areas, reload } = useAreas(client, params.orgId, params.projectId, true)
  const { busy, problem, send } = useSendOf(sampleProblem, onStale)
  const [typed, setTyped] = useState(String(FIRST_GOAL.share))
  const [within, setWithin] = useState<number>(FIRST_GOAL.within)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [isOutside, setOutside] = useState(false)
  const [touched, setTouched] = useState(false)
  const share = sharePointsOf(typed)
  const { plan, isCurrent, problem: planProblem, retry } = usePlan(client, params, systemId, share, within)
  // the same words sent twice make one sample, also when the first answer got lost
  const sent = useRef({ words: '', key: '' })
  const shareFault = share === null ? t('specs.ruleSamples.draw.shareFault', { min: formatPercent(RULE_SAMPLE_LIMITS.shareMin * 100, { locale }), max: formatPercent(RULE_SAMPLE_LIMITS.shareMax * 100, { locale }) }) : null
  const who = touched ? peopleFault(chosen, isOutside) : null
  const nothing = plan !== null && plan.population === 0
  const save = () => {
    setTouched(true)
    if (share === null) return void document.getElementById(`${id}-share`)?.focus()
    if (peopleFault(chosen, isOutside)) return void document.getElementById(`${id}-people`)?.focus()
    const body = { systemId, goal: { share: share / 100, within: within / 100 }, personIds: isOutside ? [] : [...chosen].toSorted(), ...(open ? { instead: open.id } : {}) }
    const words = JSON.stringify(body)
    if (sent.current.words !== words) sent.current = { words, key: createIdempotencyKey() }
    void send(async () => onDrawn(await client.call('specs.ruleSamples.create', { params, body }, { idempotencyKey: sent.current.key })))
  }
  return (
    <SettingsDialog
      name="rule-sample"
      title={t('specs.ruleSamples.draw.title')}
      description={t('specs.ruleSamples.draw.text')}
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={save}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || nothing} aria-disabled={busy || nothing} data-sample-draw="">{t(busy ? 'specs.ruleSamples.draw.busy' : 'specs.ruleSamples.draw.save')}</PrimaryButton>
        </>
      }
    >
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Field id={`${id}-share`} label={t('specs.ruleSamples.draw.share')} hint={t('specs.ruleSamples.draw.shareHint')} fault={shareFault}>
          <input id={`${id}-share`} className={SPECS_FIELD} inputMode="numeric" autoComplete="off" value={typed} disabled={busy} onChange={(event) => setTyped(event.target.value)} aria-invalid={shareFault ? true : undefined} aria-describedby={describedBy(`${id}-share`, true, shareFault !== null)} data-sample-share="" />
        </Field>
        <Field id={`${id}-within`} label={t('specs.ruleSamples.draw.within')} hint={t('specs.ruleSamples.draw.withinHint')} fault={null}>
          <select id={`${id}-within`} className={SPECS_FIELD} value={within} disabled={busy} onChange={(event) => setWithin(Number(event.target.value))} aria-describedby={describedBy(`${id}-within`, true, false)} data-sample-within="">
            {WITHIN_POINTS.map((p) => <option key={p} value={p}>{t('specs.ruleSamples.draw.points', { count: p, number: formatNumber(p, { locale }) })}</option>)}
          </select>
        </Field>
      </div>
      <div role="status" className="min-w-0 rounded-md border border-border bg-sunken px-3 py-2 text-label-sm" data-sample-plan={plan && isCurrent ? `${plan.size}/${plan.population}/${plan.money}` : ''}>
        {plan ? (
          <p className={`min-w-0 wrap-anywhere ${isCurrent ? '' : 'opacity-60'}`}>
            {nothing ? t('specs.ruleSamples.error.noRules') : t(plan.size === plan.population ? 'specs.ruleSamples.draw.planAll' : 'specs.ruleSamples.draw.plan', { count: plan.size, number: formatNumber(plan.size, { locale }), population: formatNumber(plan.population, { locale }) })}
            {plan.money > 0 && plan.size < plan.population && <> {t('specs.ruleSamples.draw.planMoney', { count: plan.money, number: formatNumber(plan.money, { locale }) })}</>}
            {plan.size < plan.population && <> {t('specs.ruleSamples.draw.planGrows')}</>}
          </p>
        ) : planProblem ? null : (
          <p>{t('specs.ruleSamples.draw.planning')}</p>
        )}
      </div>
      {planProblem && <SpecsProblemNotice problem={planProblem} onRetry={retry} />}
      {plan !== null && plan.toAccept > 0 && (
        <div className="flex min-w-0 flex-col items-start gap-1 rounded-md border border-info/40 bg-info-tint px-3 py-2 text-label-sm" data-sample-to-accept={plan.toAccept}>
          <p className="min-w-0 wrap-anywhere">{t('specs.ruleSamples.draw.toAccept', { count: plan.toAccept, number: formatNumber(plan.toAccept, { locale }) })}</p>
          <ShellLink href={checkHref} className={SPECS_LINK}>{t('specs.oldSystemFiles.now.toCheck')}</ShellLink>
        </div>
      )}
      {!isOutside && <PeopleChoice id={`${id}-people`} areas={areas} chosen={chosen} busy={busy} fault={who && t(FAULTS[who], { max: formatNumber(RULE_SAMPLE_LIMITS.people, { locale }) })} onRetry={reload} onChosen={setChosen} />}
      <Outside checked={isOutside} busy={busy} onChange={setOutside} />
      {open && <p className="min-w-0 rounded-md border border-info/40 bg-info-tint px-3 py-2 text-label-sm" data-sample-instead="">{t('specs.ruleSamples.draw.instead', { count: open.graded, number: formatNumber(open.graded, { locale }) })}</p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function PeopleDialog({ client, params, sample, onClose, onStale, onSaved }: { client: SpecsClient; params: ProjectParams; sample: Pick<RuleSample, 'id' | 'people'>; onClose(): void; onStale(): void; onSaved(sample: RuleSample): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const { state: areas, reload } = useAreas(client, params.orgId, params.projectId, true)
  const { busy, problem, send } = useSendOf(sampleProblem, onStale)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(sample.people.filter((p) => p.mayGrade).map((p) => p.id)))
  const { opened, heard } = useOpened({ personIds: [...chosen] })
  const [isOutside, setOutside] = useState(chosen.size === 0)
  const [touched, setTouched] = useState(false)
  const who = touched ? peopleFault(chosen, isOutside) : null
  const save = () => {
    setTouched(true)
    if (peopleFault(chosen, isOutside)) return void document.getElementById(`${id}-people`)?.focus()
    void send(async () => {
      try {
        // whom somebody else put in or took out meanwhile, stays so
        onSaved(await client.call('specs.ruleSamples.update', { params: { ...params, sampleId: sample.id }, body: { personIds: isOutside ? [] : [...chosen], was: opened } }))
      } catch (error) {
        // together it would be too many: the list shows all of them, and the person chooses
        const now = (writtenMeanwhile(error) as { personIds?: string[] } | null)?.personIds
        if (heard(error) && now) setChosen(new Set([...chosen, ...now]))
        throw error
      }
    })
  }
  return (
    <SettingsDialog
      name="rule-sample-people"
      title={t('specs.ruleSamples.people.title')}
      description={t('specs.ruleSamples.people.text')}
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={save}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-sample-people-save="">{t(busy ? 'specs.ruleSamples.people.busy' : 'specs.ruleSamples.people.save')}</PrimaryButton>
        </>
      }
    >
      {!isOutside && <PeopleChoice id={`${id}-people`} areas={areas} chosen={chosen} busy={busy} fault={who && t(FAULTS[who], { max: formatNumber(RULE_SAMPLE_LIMITS.people, { locale: i18n.language || 'en' }) })} onRetry={reload} onChosen={setChosen} />}
      <Outside checked={isOutside} busy={busy} onChange={setOutside} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
