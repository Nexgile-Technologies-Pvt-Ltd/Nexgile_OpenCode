/**
 * The fields of an approval policy (SPC-07 step 1, SGN-1), of a spec's Approval settings and of an organisation's
 * approval templates: who approves and how many of them, as one list or as steps in an order, for every phase or for
 * one phase alone; what blocks an approval; and, once there are steps, what happens to earlier approvals and when
 * people are reminded.
 *
 * Everything works by keyboard: a step has buttons to move it earlier and later, which keep the focus and say where the
 * step stands now, and a checkbox to run it at the same time as the step above. What a step still misses is said under
 * its fields, and a policy that the people there are cannot fulfil says so before it is saved (`shortOf`).
 */
import { formatList } from '../../format'
import { LoadingStatus } from '../../shell/LoadingState'
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { APPROVAL_LIMITS, APPROVER_ROLES, EARLIER_APPROVALS, type ApproverRole, type EarlierApprovals, type SpecPhase } from '@nexgile/platform-client'
import { useNumberInput } from '@nexgile/ui/typed-number'
import { DangerButton, LOCKED, SecondaryButton } from '../../pages/page-parts'
import { ROLE_KEYS } from '../components/parts'
import { folded, holdsWords } from '../../shell/find-words'
import { useDocumentNames } from '../hooks/useDocumentNames'
import { SignaturePolicyFields } from '../signatures/SignatureFields'
import { nameOf } from './model'
import { broughtBack, draftHasSteps, freshStepId, listOfSteps, moveStep, remindersOk, removeStep, stepFaults, turnsOf, unfinishedScopes, type PolicyCandidate, type PolicyDraft, type PutAside, type RuleDraft, type RuleScope, type ShortRule, type StepDraft, type StepFault } from './policy-draft'

const FIELD = 'h-9 rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'
const SMALL_BUTTON = 'h-8 px-2.5 text-label-sm'
/** From this many people on, the list has a field to find one. */
const FIND_FROM = 9

const FAULT_KEYS: Record<StepFault, string> = {
  nameEmpty: 'specs.approvals.policy.steps.nameEmpty',
  nameTwice: 'specs.approvals.policy.steps.nameTwice',
  nameTooLong: 'specs.approvals.policy.steps.nameTooLong',
  nameTurned: 'specs.project.errors.nameTurned',
  nobody: 'specs.approvals.policy.steps.nobody',
  required: 'specs.approvals.policy.requiredFault',
}

const EARLIER_KEYS: Record<EarlierApprovals, string> = {
  again_if_changed: 'specs.approvals.policy.earlier.againIfChanged',
  withdraw: 'specs.approvals.policy.earlier.withdraw',
  keep: 'specs.approvals.policy.earlier.keep',
}

/** A draft has no number (`NaN`) where nothing is entered. */
const usePolicyNumber = (value: number | null, most: number, onChange: (value: number) => void) =>
  useNumberInput({ value: value === null || Number.isNaN(value) ? undefined : value, onChange: (next) => onChange(next ?? Number.NaN), isWhole: true, least: 1, most })

const toggled = <T extends string>(list: readonly T[], item: T, on: boolean): T[] => (on ? [...list.filter((x) => x !== item), item] : list.filter((x) => x !== item))

export interface PolicyFieldsProps {
  draft: PolicyDraft
  onChange(draft: PolicyDraft): void
  /** The people who can be named; null while they load. */
  candidates: readonly PolicyCandidate[] | null
  /** The phases that can have a rule of their own. */
  phases: readonly SpecPhase[]
  /** What the people there are cannot fulfil. */
  short: readonly ShortRule[]
  /** The kill switch `specs.approval_steps`: while off no steps can be set up, and the ones there are can go. */
  stepsAllowed: boolean
  /** REG-1.3: shows "open points block an approval" among what blocks one (the kill switch `specs.open_points`). */
  openPoints?: boolean
  /** RPL-2: shows "a rehearsal in which every check held" among what blocks an approval. */
  rehearsal?: boolean
  /** DSI-1: shows "a reason for each breaking change of an API contract" among them. */
  contracts?: boolean
  /** IMP-1: shows "Impact must be looked at before the Design approval" (the kill switch `specs.impact`). */
  impact?: boolean
  /** SGN-11: approvals can be signed (the kill switch `specs.signatures`); while off, a policy that asks for it can stop to. */
  signatures?: boolean
  /** IMP-4: shows "Breaking changes need a plan" (the kill switch `specs.api_callers`). */
  plans?: boolean
  /** Step ids the saved policy has, which a new step does not take over. */
  savedStepIds?: readonly string[]
  busy?: boolean
  peopleHint: string
  /** A personal space: nobody else is there who could approve. */
  alone?: boolean
}

/** Stands where the people would, while the list of them could not be read: who is named already stays named, and nobody is called gone. */
export const PeopleNotRead = createContext<ReactNode>(null)

/** The person of a personal space, as the Owner of everything there, approves everything with one press. */
const isUpToOne = ({ rule, phases }: PolicyDraft): boolean => Object.keys(phases).length === 0 && rule.steps === null && rule.required === 1 && rule.approverRoles.includes('owner')

export function PolicyFields({ draft, onChange, candidates, phases, short, stepsAllowed, savedStepIds = [], openPoints = false, rehearsal = false, contracts = false, impact = false, signatures = false, plans = false, busy = false, peopleHint, alone = false }: PolicyFieldsProps) {
  const { t, i18n } = useTranslation()
  const documentName = useDocumentNames()
  const id = useId()
  const [scope, setScope] = useState<RuleScope>(null)
  // nobody else could be chosen, and nothing else is left to choose
  const isSettled = alone && isUpToOne(draft)
  const hasOwn = scope !== null && draft.phases[scope] !== undefined
  const rule = scope === null ? draft.rule : draft.phases[scope]
  const file = scope === null ? '' : documentName(scope)
  const byPhase = stepsAllowed || Object.keys(draft.phases).length > 0
  // a rule that is not on the page keeps Save off, so the page says which
  const unfinished = unfinishedScopes(draft).filter((s) => s !== scope)

  // the names of steps are typed, and both presses that take them away have one beside them that leads back
  const aside = useRef(new Map<string, PutAside>())
  const idsAside = () => [...aside.current.values()].flatMap(({ was }) => was.steps?.map((s) => s.id) ?? [])
  const setRule = (next: RuleDraft) => onChange(scope === null ? { ...draft, rule: next } : { ...draft, phases: { ...draft.phases, [scope]: next } })
  const setOwn = (own: boolean) => {
    if (scope === null) return
    const { [scope]: before, ...rest } = draft.phases
    if (!own && before) aside.current.set(`own ${scope}`, { was: before, became: draft.rule })
    const copy = (): RuleDraft => ({ ...draft.rule, steps: draft.rule.steps?.map((s) => ({ ...s })) ?? null })
    onChange({ ...draft, phases: own ? { ...rest, [scope]: broughtBack(aside.current.get(`own ${scope}`), draft.rule) ?? copy() } : rest })
  }

  return (
    <div className="flex min-w-0 flex-col gap-5" data-policy-fields="">
      {!isSettled && byPhase && phases.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-scope`} className="text-label-sm font-medium">{t('specs.approvals.policy.scope')}</label>
          <select
            id={`${id}-scope`}
            value={scope ?? ''}
            onChange={(event) => setScope(event.target.value === '' ? null : (event.target.value as SpecPhase))}
            className={`${FIELD} w-full max-w-sm border-border`}
            data-policy-scope=""
          >
            <option value="">{t('specs.approvals.policy.scopeAll')}</option>
            {phases.map((phase) => (
              <option key={phase} value={phase}>
                {draft.phases[phase] ? t('specs.approvals.policy.scopeOwn', { file: documentName(phase) }) : documentName(phase)}
              </option>
            ))}
          </select>
          {scope !== null && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-label-sm">
              <p className="text-foreground/70" data-policy-scope-note="">{t(hasOwn ? 'specs.approvals.policy.scopeHasOwn' : 'specs.approvals.policy.scopeSame', { file })}</p>
              {hasOwn
                ? <SecondaryButton className={SMALL_BUTTON} disabled={busy} onClick={() => setOwn(false)} data-policy-own="off">{t('specs.approvals.policy.scopeUseSame')}</SecondaryButton>
                : stepsAllowed && <SecondaryButton className={SMALL_BUTTON} disabled={busy} onClick={() => setOwn(true)} data-policy-own="on">{t('specs.approvals.policy.scopeMakeOwn')}</SecondaryButton>}
            </div>
          )}
        </div>
      )}
      {!isSettled && rule && (
        <RuleFields
          key={scope ?? 'all'}
          rule={rule}
          onChange={setRule}
          candidates={candidates}
          stepsAllowed={stepsAllowed}
          freshId={(more) => freshStepId(draft, [...savedStepIds, ...idsAside(), ...more])}
          stepsBefore={() => broughtBack(aside.current.get(`steps ${scope}`), rule)}
          onList={(became) => aside.current.set(`steps ${scope}`, { was: rule, became })}
          busy={busy}
          peopleHint={peopleHint}
        />
      )}
      <div role="status" className="empty:hidden" data-policy-unfinished={unfinished.length}>
        {unfinished.length > 0 && (
          <ul className="flex flex-col gap-1 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive">
            {unfinished.map((s) => (
              <li key={s ?? ''}>{t('specs.approvals.policy.unfinished', { scope: s === null ? t('specs.approvals.policy.scopeAll') : documentName(s) })}</li>
            ))}
          </ul>
        )}
      </div>
      <div role="status" className="empty:hidden" data-policy-short={short.length}>
        {short.length > 0 && (
          <ul className="flex flex-col gap-1 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive">
              {short.map((s, i) => (
                <li key={i} data-policy-short-step={s.step ?? ''}>
                  {s.scope !== null && `${documentName(s.scope)}: `}
                  {s.shared
                    ? t('specs.approvals.policy.short.shared', { step: s.step ?? '' })
                    : s.step === null
                      ? t('specs.approvals.policy.short.list', { people: s.people, required: s.required })
                      : t('specs.approvals.policy.short.step', { people: s.people, step: s.step, required: s.required })}
                  {s.guests?.map((guest, at) => (
                    <span key={at} className="block" data-policy-short-guest="">
                      {t('specs.approvals.policy.short.guest', { name: nameOf(guest.name, t('specs.approvals.someone')), files: formatList(guest.phases.map(documentName), { locale: i18n.language, type: 'disjunction' }) })}
                    </span>
                  ))}
                </li>
              ))}
          </ul>
        )}
      </div>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-label-sm font-medium">{t('specs.approvals.policy.blocks')}</legend>
        <Check checked={draft.blockOnPendingSuggestions} disabled={busy} onChange={(on) => onChange({ ...draft, blockOnPendingSuggestions: on })} data-policy-block="suggestions">
          {t('specs.approvals.policy.blockSuggestions')}
        </Check>
        <Check checked={draft.blockOnOpenComments} disabled={busy} onChange={(on) => onChange({ ...draft, blockOnOpenComments: on })} data-policy-block="comments">
          {t('specs.approvals.policy.blockComments')}
        </Check>
        {openPoints && (
          <Check checked={draft.blockOnOpenPoints} disabled={busy} onChange={(on) => onChange({ ...draft, blockOnOpenPoints: on })} data-policy-block="open-points">
            {t('specs.approvals.policy.blockPoints')}
          </Check>
        )}
        {openPoints && (
          <Check checked={draft.blockOnAssumptions} disabled={busy} onChange={(on) => onChange({ ...draft, blockOnAssumptions: on })} data-policy-block="assumptions">
            {t('specs.approvals.policy.blockAssumptions')}
          </Check>
        )}
        <Check checked={draft.blockOnChangedSources} disabled={busy} onChange={(on) => onChange({ ...draft, blockOnChangedSources: on })} data-policy-block="changed-sources">
          {t('specs.approvals.policy.blockSources')}
        </Check>
        {rehearsal && (
          <Check checked={draft.requireRehearsal} disabled={busy} onChange={(on) => onChange({ ...draft, requireRehearsal: on })} data-policy-block="rehearsal">
            {t('specs.migration.policy.require')}
          </Check>
        )}
        {contracts && (
          <Check checked={draft.requireBreakingChangeReasons} disabled={busy} onChange={(on) => onChange({ ...draft, requireBreakingChangeReasons: on })} data-policy-block="breaking-changes">
            {t('specs.contracts.approval.policy')}
          </Check>
        )}
        {impact && (
          <Check checked={draft.requireImpactLookedAt} disabled={busy} onChange={(on) => onChange({ ...draft, requireImpactLookedAt: on })} data-policy-block="impact">
            {t('specs.impact.policy.require')}
          </Check>
        )}
        {plans && (
          <Check checked={draft.requireBreakingChangePlans} disabled={busy} onChange={(on) => onChange({ ...draft, requireBreakingChangePlans: on })} data-policy-block="breaking-change-plans">
            {t('specs.apiCallers.policy.require')}
          </Check>
        )}
      </fieldset>
      <SignaturePolicyFields meanings={draft.signature} onChange={(signature) => onChange({ ...draft, signature })} allowed={signatures} busy={busy} />
      {draftHasSteps(draft) && <StepRulesFields draft={draft} onChange={onChange} busy={busy} />}
    </div>
  )
}

function Check({ checked, disabled, onChange, children, ...data }: { checked: boolean; disabled?: boolean; onChange(on: boolean): void; children: ReactNode } & Record<`data-${string}`, string>) {
  return (
    <label className="flex items-start gap-2 text-label-sm">
      <input type="checkbox" className="mt-0.5 shrink-0" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} {...data} />
      <span className="min-w-0">{children}</span>
    </label>
  )
}

/** One rule: its list, or its steps with the buttons that change them. */
function RuleFields({ rule, onChange, candidates, stepsAllowed, freshId, stepsBefore, onList, busy, peopleHint }: {
  rule: RuleDraft
  onChange(rule: RuleDraft): void
  candidates: readonly PolicyCandidate[] | null
  stepsAllowed: boolean
  freshId(more: readonly string[]): string
  /** The steps that this list was made of a moment ago, if nothing of it was changed since. */
  stepsBefore(): RuleDraft | null
  onList(list: RuleDraft): void
  busy: boolean
  peopleHint: string
}) {
  const { t } = useTranslation()
  const list = useRef<HTMLDivElement>(null)
  /** Where the focus goes after the steps changed: a selector under the list, the first that is there and on. */
  const focusNext = useRef<string[] | null>(null)
  const [said, setSaid] = useState('')
  useEffect(() => {
    const wanted = focusNext.current
    if (!wanted) return
    focusNext.current = null
    for (const selector of wanted) {
      const el = list.current?.querySelector<HTMLElement>(selector)
      if (!el || el.matches(LOCKED)) continue
      el.focus()
      return
    }
  })

  const { steps } = rule
  const emptyStep = (stepId: string, together = false): StepDraft => ({ id: stepId, name: '', together, approverRoles: [], approvers: [], required: 1 })
  const nameField = (stepId: string) => `[data-policy-step="${stepId}"] [data-step-name]`

  const useSteps = () => {
    const before = stepsBefore()
    if (before?.steps?.[0]) {
      focusNext.current = [nameField(before.steps[0].id)]
      return onChange(before)
    }
    const first = freshId([])
    focusNext.current = [nameField(first)]
    // the first step takes over the people of the list
    onChange({ ...rule, steps: [{ ...emptyStep(first), approverRoles: [...rule.approverRoles], approvers: [...rule.approvers], required: Number.isInteger(rule.required) ? rule.required : 1 }] })
  }
  const useList = () => {
    focusNext.current = ['[data-policy-use-steps]', '[data-policy-role]']
    const list = listOfSteps(rule)
    onList(list)
    onChange(list)
  }

  if (!steps) {
    return (
      <div ref={list} className="flex min-w-0 flex-col gap-5" data-policy-list="">
        <WhoFields who={rule} onChange={(who) => onChange({ ...rule, ...who })} candidates={candidates} busy={busy} peopleHint={peopleHint} />
        <RequiredField value={rule.required} onChange={(required) => onChange({ ...rule, required })} busy={busy} label={t('specs.approvals.policy.required')} hint={t('specs.approvals.policy.requiredHint', { min: APPROVAL_LIMITS.requiredMin, max: APPROVAL_LIMITS.requiredMax })} />
        {stepsAllowed && (
          <div className="flex flex-col items-start gap-1.5 rounded-md border border-border p-3">
            <p className="text-label-sm text-foreground/70">{t('specs.approvals.policy.steps.offer')}</p>
            <SecondaryButton className={SMALL_BUTTON} disabled={busy} onClick={useSteps} data-policy-use-steps="">{t('specs.approvals.policy.steps.use')}</SecondaryButton>
          </div>
        )}
      </div>
    )
  }

  const turns = turnsOf(steps)
  const faults = stepFaults(steps)
  const change = (index: number, patch: Partial<StepDraft>) => onChange({ ...rule, steps: steps.map((s, i) => (i === index ? { ...s, ...patch } : s)) })
  const label = (step: StepDraft, index: number) => step.name.trim() || t('specs.approvals.policy.steps.unnamed', { number: index + 1 })
  const move = (index: number, by: -1 | 1) => {
    const next = moveStep(steps, index, by)
    const stepId = steps[index]!.id
    const button = (dir: -1 | 1) => `[data-policy-step="${stepId}"] [data-step-move="${dir}"]`
    focusNext.current = [button(by), button(by === 1 ? -1 : 1)]
    setSaid(t('specs.approvals.policy.steps.moved', { step: label(steps[index]!, index), turn: turnsOf(next)[index + by]!, turns: turnsOf(next).at(-1)! }))
    onChange({ ...rule, steps: next })
  }
  const remove = (index: number) => {
    const next = removeStep(steps, index)
    const near = next[Math.min(index, next.length - 1)]
    focusNext.current = near ? [nameField(near.id)] : []
    setSaid(t('specs.approvals.policy.steps.removed', { step: label(steps[index]!, index) }))
    onChange({ ...rule, steps: next })
  }
  const add = () => {
    const stepId = freshId([])
    focusNext.current = [nameField(stepId)]
    setSaid('')
    onChange({ ...rule, steps: [...steps, emptyStep(stepId)] })
  }

  return (
    <div ref={list} className="flex min-w-0 flex-col gap-3" data-policy-steps={steps.length}>
      <p className="text-label-sm text-foreground/70">{t('specs.approvals.policy.steps.explain')}</p>
      <ol className="flex min-w-0 flex-col gap-3">
        {steps.map((step, index) => (
          <StepFields
            key={step.id}
            step={step}
            index={index}
            turn={turns[index]!}
            last={index === steps.length - 1}
            faults={faults[index]!}
            label={label(step, index)}
            candidates={candidates}
            busy={busy || !stepsAllowed}
            onChange={(patch) => change(index, patch)}
            onMove={(by) => move(index, by)}
            onRemove={steps.length > 1 ? () => remove(index) : undefined}
          />
        ))}
      </ol>
      <p role="status" className="sr-only" data-policy-said="">{said}</p>
      <div className="flex flex-wrap gap-2">
        {stepsAllowed && (
          <SecondaryButton className={SMALL_BUTTON} disabled={busy || steps.length >= APPROVAL_LIMITS.steps} onClick={add} data-policy-add-step="">
            {steps.length >= APPROVAL_LIMITS.steps ? t('specs.approvals.policy.steps.full', { max: APPROVAL_LIMITS.steps }) : t('specs.approvals.policy.steps.add')}
          </SecondaryButton>
        )}
        <SecondaryButton className={SMALL_BUTTON} disabled={busy} onClick={useList} data-policy-use-list="">{t('specs.approvals.policy.steps.useList')}</SecondaryButton>
      </div>
      {!stepsAllowed && <p className="text-label-sm text-foreground/70">{t('specs.approvals.policy.steps.off')}</p>}
    </div>
  )
}

function StepFields({ step, index, turn, last, faults, label, candidates, busy, onChange, onMove, onRemove }: {
  step: StepDraft
  index: number
  turn: number
  last: boolean
  faults: readonly StepFault[]
  /** Its name, or "Step 2" while it has none. */
  label: string
  candidates: readonly PolicyCandidate[] | null
  busy: boolean
  onChange(patch: Partial<StepDraft>): void
  onMove(by: -1 | 1): void
  onRemove?: (() => void) | undefined
}) {
  const { t } = useTranslation()
  const id = useId()
  const [touched, setTouched] = useState(false)
  const nameFault = faults.find((f) => f === 'nameTwice' || f === 'nameTooLong' || f === 'nameTurned' || (f === 'nameEmpty' && touched))
  return (
    <li className="min-w-0 rounded-md border border-border p-3" data-policy-step={step.id} data-step-turn={turn}>
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="sr-only">{t('specs.approvals.policy.steps.legend', { step: label, turn })}</legend>
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1.5">
            <label htmlFor={`${id}-name`} className="text-label-sm font-medium">{t('specs.approvals.policy.steps.name', { turn })}</label>
            <input
              id={`${id}-name`}
              value={step.name}
              disabled={busy}
              maxLength={APPROVAL_LIMITS.stepNameChars + 20}
              placeholder={t('specs.approvals.policy.steps.namePlaceholder')}
              aria-invalid={nameFault ? true : undefined}
              aria-describedby={nameFault ? `${id}-name-fault` : undefined}
              onBlur={() => setTouched(true)}
              onChange={(event) => onChange({ name: event.target.value })}
              className={`${FIELD} w-full min-w-0 ${nameFault ? 'border-destructive' : 'border-border'}`}
              data-step-name=""
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {/* the names of the buttons say which step they move */}
            <SecondaryButton className={SMALL_BUTTON} disabled={busy || index === 0} aria-label={t('specs.approvals.policy.steps.earlierLabel', { step: label })} onClick={() => onMove(-1)} data-step-move="-1">
              {t('specs.approvals.policy.steps.earlier')}
            </SecondaryButton>
            <SecondaryButton className={SMALL_BUTTON} disabled={busy || last} aria-label={t('specs.approvals.policy.steps.laterLabel', { step: label })} onClick={() => onMove(1)} data-step-move="1">
              {t('specs.approvals.policy.steps.later')}
            </SecondaryButton>
            {onRemove && (
              <DangerButton className={SMALL_BUTTON} disabled={busy} aria-label={t('specs.approvals.policy.steps.removeLabel', { step: label })} onClick={onRemove} data-step-remove="">
                {t('specs.approvals.policy.steps.remove')}
              </DangerButton>
            )}
          </div>
        </div>
        {/* The line is there without a fault too: the field says "empty" when the pointer goes down on a button below, and a button that moved then would miss the click */}
        <p id={`${id}-name-fault`} className="-my-1 min-h-5 text-label-sm text-destructive" data-step-fault={nameFault}>{nameFault && t(FAULT_KEYS[nameFault], { max: APPROVAL_LIMITS.stepNameChars })}</p>
        {index > 0 && (
          <Check checked={step.together} disabled={busy} onChange={(together) => onChange({ together })} data-step-together="">
            {t('specs.approvals.policy.steps.together')}
          </Check>
        )}
        <WhoFields who={step} onChange={onChange} candidates={candidates} busy={busy} compact />
        {faults.includes('nobody') && <p className="text-label-sm text-foreground/70" data-step-fault="nobody">{t(FAULT_KEYS.nobody)}</p>}
        <RequiredField value={step.required} onChange={(required) => onChange({ required })} busy={busy} label={t('specs.approvals.policy.steps.required')} />
      </fieldset>
    </li>
  )
}

function RequiredField({ value, onChange, busy, label, hint }: { value: number; onChange(value: number): void; busy: boolean; label: string; hint?: string }) {
  const { t } = useTranslation()
  const id = useId()
  const ok = Number.isInteger(value) && value >= APPROVAL_LIMITS.requiredMin && value <= APPROVAL_LIMITS.requiredMax
  const { input } = usePolicyNumber(value, APPROVAL_LIMITS.requiredMax, onChange)
  const words = hint ?? (ok ? null : t(FAULT_KEYS.required, { min: APPROVAL_LIMITS.requiredMin, max: APPROVAL_LIMITS.requiredMax }))
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${id}-required`} className="text-label-sm font-medium">{label}</label>
      <input
        {...input}
        id={`${id}-required`}
        disabled={busy}
        aria-invalid={ok ? undefined : true}
        aria-describedby={words ? `${id}-required-hint` : undefined}
        className={`${FIELD} w-24 ${ok ? 'border-border' : 'border-destructive'}`}
        data-policy-required=""
      />
      {words && <p id={`${id}-required-hint`} className={`text-label-sm ${ok ? 'text-foreground/70' : 'text-destructive'}`}>{words}</p>}
    </div>
  )
}

type Who = Pick<RuleDraft, 'approverRoles' | 'approvers'>

/** The roles and the named people of a list or a step; `compact` keeps the people closed until asked for. */
function WhoFields({ who, onChange, candidates, busy, peopleHint, compact = false }: { who: Who; onChange(who: Who): void; candidates: readonly PolicyCandidate[] | null; busy: boolean; peopleHint?: string; compact?: boolean }) {
  const { t } = useTranslation()
  const someone = t('specs.approvals.someone')
  const [open, setOpen] = useState(false)
  const setRole = (role: ApproverRole, on: boolean) => onChange({ approverRoles: toggled(who.approverRoles, role, on), approvers: who.approvers })
  const people = <PeopleList who={who} onChange={onChange} candidates={candidates} busy={busy} />
  const named = who.approvers.map((userId) => nameOf(candidates?.find((c) => c.userId === userId)?.displayName, someone))
  return (
    <>
      <fieldset className={compact ? 'flex flex-wrap gap-x-4 gap-y-1.5' : 'flex flex-col gap-1.5'}>
        <legend className="mb-1 text-label-sm font-medium">{t('specs.approvals.policy.roles')}</legend>
        {APPROVER_ROLES.map((role) => (
          <Check key={role} checked={who.approverRoles.includes(role)} disabled={busy} onChange={(on) => setRole(role, on)} data-policy-role={role}>
            {t(ROLE_KEYS[role])}
          </Check>
        ))}
      </fieldset>
      {compact ? (
        <details className="min-w-0 text-label-sm" open={open} onToggle={(event) => setOpen(event.currentTarget.open)} data-step-people="">
          <summary className="cursor-pointer rounded-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent">
            {named.length === 0 ? t('specs.approvals.policy.steps.peopleNone') : t('specs.approvals.policy.steps.peopleNamed', { count: named.length, names: named.slice(0, 5).join(', ') + (named.length > 5 ? '…' : '') })}
          </summary>
          {open && <div className="mt-2">{people}</div>}
        </details>
      ) : (
        <fieldset className="flex min-w-0 flex-col gap-1.5">
          <legend className="mb-1 text-label-sm font-medium">{t('specs.approvals.policy.people')}</legend>
          {peopleHint && <p className="text-label-sm text-foreground/70">{peopleHint}</p>}
          {people}
        </fieldset>
      )}
    </>
  )
}

function PeopleList({ who, onChange, candidates, busy }: { who: Who; onChange(who: Who): void; candidates: readonly PolicyCandidate[] | null; busy: boolean }) {
  const { t } = useTranslation()
  const documentName = useDocumentNames()
  const id = useId()
  const [find, setFind] = useState('')
  const someone = t('specs.approvals.someone')
  const notRead = useContext(PeopleNotRead)
  if (candidates === null && notRead) return <>{notRead}</>
  if (candidates === null) return <LoadingStatus>{t('specs.approvals.policy.loadingPeople')}</LoadingStatus>
  const known = new Set(candidates.map((c) => c.userId))
  // people named who cannot be named any more: shown so they can be taken out
  const people: PolicyCandidate[] = [
    ...candidates.filter((c) => !c.gone || who.approvers.includes(c.userId)),
    ...who.approvers.filter((userId) => !known.has(userId)).map((userId) => ({ userId, displayName: null, gone: {} })),
  ]
  const needle = folded(find.trim())
  const shown = needle ? people.filter((p) => holdsWords(needle, p.displayName ?? '', p.guest?.domain ?? '')) : people
  const full = who.approvers.length >= APPROVAL_LIMITS.approvers
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {people.length >= FIND_FROM && (
        <input type="search" autoComplete="off" value={find} aria-label={t('specs.approvals.policy.findPerson')} placeholder={t('specs.approvals.policy.findPerson')} aria-controls={`${id}-people`} onChange={(event) => setFind(event.target.value)} className={`${FIELD} w-full border-border`} data-policy-find="" />
      )}
      <div id={`${id}-people`} className="flex max-h-48 min-w-0 flex-col gap-1 overflow-y-auto">
        {shown.map((person) => {
          const checked = who.approvers.includes(person.userId)
          return (
            <Check key={person.userId} checked={checked} disabled={busy || (!checked && (person.gone !== undefined || full))} onChange={(on) => onChange({ approverRoles: who.approverRoles, approvers: toggled(who.approvers, person.userId, on) })} data-policy-person={person.userId}>
              <span className="break-words">{nameOf(person.displayName, someone)}</span>
              {person.guest ? (
                <span className="break-words text-foreground/70" data-policy-guest={person.guest.domain}> · {t('specs.approvals.policy.guest', { domain: person.guest.domain, files: person.guest.phases.map(documentName).join(', ') })}</span>
              ) : person.role && person.role !== 'guest' ? <span className="text-foreground/70"> · {t(ROLE_KEYS[person.role])}</span> : person.gone ? <span className="break-words text-foreground/70"> · {person.gone.guestDomain ? t('specs.approvals.policy.guestGone', { domain: person.gone.guestDomain }) : t('specs.approvals.policy.notEditor')}</span> : null}
            </Check>
          )
        })}
        {shown.length === 0 && <p className="text-label-sm text-foreground/70">{t(needle ? 'specs.approvals.policy.findNone' : 'specs.approvals.policy.nobodyToName')}</p>}
      </div>
    </div>
  )
}

/** What applies to every step: one person in several steps, earlier approvals, and reminders. */
function StepRulesFields({ draft, onChange, busy }: { draft: PolicyDraft; onChange(draft: PolicyDraft): void; busy: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const reminded = draft.remindAfterDays !== null
  const ok = remindersOk(draft)
  const days = usePolicyNumber(draft.remindAfterDays, APPROVAL_LIMITS.reminderDaysMax, (remindAfterDays) => onChange({ ...draft, remindAfterDays }))
  return (
    <fieldset className="flex flex-col gap-3" data-policy-step-rules="">
      <legend className="mb-1 text-label-sm font-medium">{t('specs.approvals.policy.stepRules')}</legend>
      <Check checked={draft.allowSamePerson} disabled={busy} onChange={(on) => onChange({ ...draft, allowSamePerson: on })} data-policy-same-person="">
        {t('specs.approvals.policy.samePerson')}
      </Check>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-earlier`} className="text-label-sm">{t('specs.approvals.policy.earlier.label')}</label>
        <select id={`${id}-earlier`} value={draft.earlierApprovals} disabled={busy} onChange={(event) => onChange({ ...draft, earlierApprovals: event.target.value as EarlierApprovals })} className={`${FIELD} w-full border-border`} data-policy-earlier="">
          {EARLIER_APPROVALS.map((value) => (
            <option key={value} value={value}>{t(EARLIER_KEYS[value])}</option>
          ))}
        </select>
      </div>
      <Check checked={reminded} disabled={busy} onChange={(on) => onChange({ ...draft, remindAfterDays: on ? 3 : null })} data-policy-remind="">
        {t('specs.approvals.policy.remind')}
      </Check>
      {reminded && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-days`} className="text-label-sm">{t('specs.approvals.policy.remindDays')}</label>
          <input
            {...days.input}
            id={`${id}-days`}
            disabled={busy}
            aria-invalid={ok ? undefined : true}
            aria-describedby={ok ? undefined : `${id}-days-fault`}
            className={`${FIELD} w-24 ${ok ? 'border-border' : 'border-destructive'}`}
            data-policy-remind-days=""
          />
          {!ok && <p id={`${id}-days-fault`} className="text-label-sm text-destructive">{t('specs.approvals.policy.remindFault', { max: APPROVAL_LIMITS.reminderDaysMax })}</p>}
        </div>
      )}
    </fieldset>
  )
}
