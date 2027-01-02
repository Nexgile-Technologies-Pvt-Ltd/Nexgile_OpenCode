/**
 * The automation editor's form (SAG-04 step 8): its name; when it runs (the trigger and its settings); what it does
 * (an agent job, a cloud task or a webhook); its limits (the restrictions); and who it runs as. Every field has a
 * label, and its hint and problem are tied to it with `aria-describedby`.
 *
 * The risky settings (allow-all, changing work item status, opening pull requests, sources, webhook hosts, and a
 * webhook action) are shown to everyone but only a project Admin or Owner changes them (`canSetRisky`); the form says
 * that widening them asks the run-as person to press Take over again. A webhook header can name an organisation
 * secret instead of a value: the secret's value is never shown or typed here.
 *
 * AUTO-1.3: an agent prompt action has its instructions (with a count of their characters: over the limit is named
 * under the field, never cut), the project skill they follow (one the project no longer has stays chosen and says so),
 * and the tool table: each of the project agent's Specs tools, reads then writes, set to Allow, Confirm or Deny (a
 * radio group per tool, named by the tool).
 */
import { useId, useRef, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AGENT_PROMPT_READ_TOOL_NAMES,
  AGENT_PROMPT_TOOL_POLICIES,
  AGENT_PROMPT_WRITE_TOOL_NAMES,
  AUTOMATION_DOCUMENT_KINDS,
  AUTOMATION_LABEL_STARTER_ROLES,
  AUTOMATION_LIMITS,
  AUTOMATION_PHASES,
  AUTOMATION_WORK_ITEM_STATUSES,
  TRIGGER_GROUPS,
  triggersInGroup,
  WORK_ITEM_TYPES,
  type AgentPromptToolPolicy,
  type AutomationActionType,
  type GitProvider,
  type ModelWork,
  type ReleaseBranch,
  type TriggerGroup,
  bodyTemplateIsJson,
  isPhaseTriggerType,
} from '@nexgile/platform-client'
import { workOfQuestion } from '@nexgile/spec-model/question-work'
import { numberField, readAmount, twoWays } from '../typed-numbers'
import { formatNumber } from '../../format'
import { WithoutPrice } from '../agent/without-price'
import { useOnlyReadWords, useWhoCan } from '../components/only-read'
import { ROLE_KEYS } from '../components/parts'
import { SPECS_SECTION } from '../components/specs-styles'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { ITEM_TYPE_KEYS, STATUS_KEYS as WORK_ITEM_STATUS_KEYS } from '../items/model'
import { TRIGGER_NAMES } from '../../shell/trigger-names'
import { mayChooseModel } from '../model-words/model-words'
import type { ModelWordsHere } from '../model-words/use-model-words'
import { ModelWordPicker } from '../model-words/ModelWordPicker'
import {
  ACTION_TYPE_KEYS,
  AUTOMATABLE_JOB_KINDS,
  branchesHintKey,
  charCount,
  DOCUMENT_KIND_KEYS,
  FIELD_LABEL_KEYS,
  fieldReason,
  JOB_KIND_KEYS,
  JOB_TARGET_KEYS,
  JOB_TARGETS,
  MODE_KEYS,
  PERMISSION_MODES,
  releaseBranchesHostHintKey,
  TOOL_POLICY_KEYS,
  toolsDraftOf,
  isProgrammeTool,
  toolAlwaysAsks,
  toolWords,
  draftJobNeeds,
  draftBuildsLabeledItems,
  draftHasTriggerWorkItem,
  fieldKeyParts,
  TRIGGER_FIELDS,
  triggerFieldKey,
  type AutomationDraft,
  type FieldKey,
  type HeaderDraft,
  type KnowledgeFileOption,
  type TriggerDraft,
  type AutomationSkill,
  type TriggerField,
  followedSkill,
  hostToAllow,
  isEmptyField,
  webhookIpAddress,
  isPast,
  webhookLocalName,
  bodyIsMessage,
  MESSAGE_SYSTEMS,
  messagePatch,
  modelIsSaidBy,
  phasesOf,
  SLACK_WEBHOOK_HOST,
  type MessageSystem,
  type MostOfARun,
} from './model'

export interface FormPerson {
  userId: string
  name: string | null
}

export interface AutomationRepository {
  id: string
  fullName: string
  /** Absent from an older server. */
  provider?: GitProvider
}

export interface AutomationFormProps {
  draft: AutomationDraft
  onChange(patch: Partial<AutomationDraft>): void
  /** The fields with a problem (the first one is focused by the page; AUTO-3: `triggers.<n>.<field>` for another trigger's). */
  fields: readonly FieldKey[]
  canManage: boolean
  canSetRisky: boolean
  members: readonly FormPerson[]
  /** The person of the draft who is not among `members`, by name (an organisation admin without a role of their own here). */
  runAsName: string | null
  specs: readonly { id: string; title: string }[]
  /** CWK-6: the project's phases, in their order. */
  phases?: readonly { id: string; name: string }[]
  /** The project's repositories (`gitRepositoryId`, `fullName`, the host's kind). */
  repositories: readonly AutomationRepository[]
  /** RPO-14: the branches the project's releases name; null when release branches are not offered (its kill switch). */
  releaseBranches?: readonly ReleaseBranch[] | null
  /** AUT-2: a trigger on a run of tests can be narrowed to the runs that failed. One that is narrowed already always says so. */
  hasFailedOnly?: boolean
  /** AUTO-1.3: the project's skills an agent prompt may follow (null while they are read, or when they could not be). */
  skills?: readonly AutomationSkill[] | null
  /** SYNC-5: the knowledge files an agent prompt may check against (null while they are read, or when they could not be). */
  knowledgeFiles?: readonly KnowledgeFileOption[] | null
  /** CWK-7: what stands behind Recommended, Strong and Quick; null: no choice of a model. */
  modelWords?: ModelWordsHere | null
  /** Nobody entered a price for the model that the project's agent works with when no other is chosen. */
  isUnpriced?: boolean
  /** AUTO-1.3: the tool the server refused at Allow (the person it runs as may not make that write). */
  toolProblem?: string | null
  /** What a run may cost at most here, when the last save asked for more. */
  mostOfARun?: MostOfARun | null
  /** SGN-4.2: the project is a programme, which has tools of its own. */
  programme?: boolean
  busy: boolean
  isNew: boolean
  /** What came of Save, said beside the button. */
  said?: ReactNode
  onSubmit(): void
  onCancel(): void
  /** AUTO-3: add a trigger (up to `AUTOMATION_LIMITS.triggers`), or remove another trigger (`index` in `moreTriggers`). */
  onAddTrigger?(): void
  onRemoveTrigger?(index: number): void
}

const INPUT = 'rounded-md border bg-background px-3 py-1.5 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60'

function described(id: string, hint: boolean, error: boolean): string | undefined {
  return [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ') || undefined
}

function FieldText({ id, hint, error }: { id: string; hint?: string; error?: string | null }) {
  return (
    <>
      {hint && <p id={`${id}-hint`} className="text-label-sm text-foreground/65">{hint}</p>}
      {error && <p id={`${id}-error`} className="text-label-sm text-destructive" data-automation-field-error="">{error}</p>}
    </>
  )
}

function Select({ id, label, value, onChange, disabled, hint, error, children, field }: { id: string; label: string; value: string; onChange(v: string): void; disabled?: boolean; hint?: string; error?: string | null; children: ReactNode; field: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={described(id, Boolean(hint), Boolean(error))} className={`h-9 ${INPUT} ${error ? 'border-destructive' : 'border-border'}`} data-automation-field={field}>
        {children}
      </select>
      <FieldText id={id} hint={hint} error={error} />
    </div>
  )
}

function Area({ id, label, value, onChange, disabled, hint, error, rows = 4, field, maxLength }: { id: string; label: string; value: string; onChange(v: string): void; disabled?: boolean; hint?: string; error?: string | null; rows?: number; field: string; maxLength?: number }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      <textarea id={id} value={value} rows={rows} maxLength={maxLength} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={described(id, Boolean(hint), Boolean(error))} className={`${INPUT} ${error ? 'border-destructive' : 'border-border'}`} data-automation-field={field} />
      <FieldText id={id} hint={hint} error={error} />
    </div>
  )
}

function Check({ id, label, checked, onChange, disabled, hint, field }: { id: string; label: string; checked: boolean; onChange(v: boolean): void; disabled?: boolean; hint?: string; field: string }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="flex items-center gap-2 text-label-sm">
        <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-describedby={hint ? `${id}-hint` : undefined} data-automation-field={field} />
        {label}
      </label>
      {hint && <p id={`${id}-hint`} className="text-label-sm text-foreground/65">{hint}</p>}
    </div>
  )
}

/** A set of checkboxes (document kinds, statuses). */
function Choices<V extends string>({ id, legend, options, chosen, onChange, disabled, hint, error, labelOf, field }: { id: string; legend: string; options: readonly V[]; chosen: readonly V[]; onChange(v: V[]): void; disabled?: boolean; hint?: string; error?: string | null; labelOf(v: V): string; field: string }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={described(id, Boolean(hint), Boolean(error))} data-automation-field={field}>
      <legend className="text-label-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {options.map((o) => (
          <label key={o} className="flex items-center gap-1.5 text-label-sm">
            <input type="checkbox" disabled={disabled} checked={chosen.includes(o)} onChange={(e) => onChange(e.target.checked ? [...chosen, o] : chosen.filter((c) => c !== o))} />
            {labelOf(o)}
          </label>
        ))}
      </div>
      <FieldText id={id} hint={hint} error={error} />
    </fieldset>
  )
}

function Section({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  return (
    <fieldset className={SPECS_SECTION}>
      {/* floated, so that it stands in the panel and not on its border */}
      <legend className="float-left w-full text-label-lg font-semibold">{title}</legend>
      {hint && <p className="text-label-sm text-foreground/70">{hint}</p>}
      {children}
    </fieldset>
  )
}

/** AUTO-1.3: the tool table: reads, then writes; each tool a radio group (Allow, Confirm, Deny) named by the tool. */
function ToolTable({ id, tools, programme, onChange, disabled, error, badTool }: { id: string; /** SGN-4.2: the project is a programme: its tools are shown. */ programme: boolean; tools: Readonly<Record<string, AgentPromptToolPolicy>>; onChange(v: Record<string, AgentPromptToolPolicy>): void; disabled: boolean; error: string | null; badTool: string | null }) {
  const { t } = useTranslation()
  const groups = [
    { key: 'reads', title: t('specs.automations.editor.agentToolsReads'), names: AGENT_PROMPT_READ_TOOL_NAMES },
    { key: 'writes', title: t('specs.automations.editor.agentToolsWrites'), names: AGENT_PROMPT_WRITE_TOOL_NAMES },
  ] as const
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" tabIndex={-1} aria-describedby={described(id, true, Boolean(error))} data-automation-field="agentTools">
      <legend className="text-label-sm font-medium">{t('specs.automations.editor.agentTools')}</legend>
      <FieldText id={id} hint={t('specs.automations.editor.agentToolsHint')} error={error} />
      {groups.map((g) => (
        <div key={g.key} className="flex min-w-0 flex-col rounded-md border border-border" data-agent-tools-group={g.key}>
          <p className="border-b border-border px-3 py-1.5 text-label-sm font-semibold">{g.title}</p>
          <ul className="divide-y divide-border">
            {g.names.filter((tool) => programme || !isProgrammeTool(tool)).map((tool) => {
              const bad = tool === badTool
              return (
                <li key={tool} className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-1.5 ${bad ? 'bg-destructive/5' : ''}`} data-agent-tool={tool} data-agent-tool-policy={tools[tool]}>
                  <span id={`${id}-${tool}`} className="flex min-w-0 flex-col">
                    <span className="text-label-sm">{toolWords(tool, t)}</span>
                    <code className="break-all text-label-sm text-foreground/65">{tool}</code>
                    {toolAlwaysAsks(tool) && (
                      <span id={`${id}-${tool}-asks`} className="text-label-sm text-foreground/70">
                        {t('specs.automations.editor.agentToolAsks')}
                      </span>
                    )}
                  </span>
                  <span role="radiogroup" aria-labelledby={`${id}-${tool}`} aria-describedby={toolAlwaysAsks(tool) ? `${id}-${tool}-asks` : undefined} aria-invalid={bad ? true : undefined} className="flex flex-wrap gap-x-3 gap-y-1">
                    {AGENT_PROMPT_TOOL_POLICIES.filter((policy) => policy !== 'allow' || !toolAlwaysAsks(tool)).map((policy) => (
                      <label key={policy} className="flex items-center gap-1.5 text-label-sm">
                        <input type="radio" name={`${id}-${tool}`} value={policy} checked={tools[tool] === policy} disabled={disabled} onChange={() => onChange({ ...tools, [tool]: policy })} data-agent-tool-option={policy} />
                        {t(TOOL_POLICY_KEYS[policy])}
                      </label>
                    ))}
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
      <SecondaryButton className="self-start" disabled={disabled} onClick={() => onChange(toolsDraftOf(null))} data-agent-tools-defaults="">
        {t('specs.automations.editor.agentToolsDefaults')}
      </SecondaryButton>
    </fieldset>
  )
}

/**
 * RPO-14: **Also check release branches** of a code push: the branches the project's releases name, whichever these are at
 * the time of the push, and names or patterns a person writes. At least one of the two.
 */
function ReleaseBranchFields({ uid, draft: d, off, field, error, provider, branches, onChange: set }: { uid: string; draft: TriggerDraft; off: boolean; field(name: 'releaseBranches' | 'ofReleases' | 'releasePatterns'): FieldKey; error: string | null; provider: GitProvider | undefined; branches: readonly ReleaseBranch[]; onChange(patch: Partial<TriggerDraft>): void }) {
  const { t } = useTranslation()
  const named = branches.filter((b) => b.gitRepositoryId === d.repositoryId)
  const hostHint = releaseBranchesHostHintKey(provider)
  return (
    <div className="flex flex-col gap-3">
      <Check id={`${uid}-releases`} field={field('releaseBranches')} label={t('specs.automations.editor.releaseBranches')} hint={t('specs.automations.editor.releaseBranchesHint')} checked={d.releaseBranches} disabled={off} onChange={(v) => set({ releaseBranches: v })} />
      {d.releaseBranches && (
        <div role="group" aria-label={t('specs.automations.editor.releaseBranches')} className="ml-6 flex flex-col gap-3" data-automation-release-branches={named.length}>
          <div className="flex flex-col gap-1">
            <Check id={`${uid}-of-releases`} field={field('ofReleases')} label={t('specs.automations.editor.ofReleases')} hint={t(named.length === 0 ? 'specs.automations.editor.ofReleasesNone' : 'specs.automations.editor.ofReleasesHint')} checked={d.ofReleases} disabled={off} onChange={(v) => set({ ofReleases: v })} />
            {named.length > 0 && (
              <ul className="flex list-disc flex-col gap-0.5 pl-9 text-label-sm" aria-label={t('specs.automations.editor.ofReleasesNow')}>
                {named.map((b) => (
                  <li key={b.branch} className="wrap-anywhere" data-automation-release-branch={b.branch}>
                    <span className="font-mono">{b.branch}</span> <span className="text-foreground/70">({b.releases.join(', ')}{b.gone ? `; ${t('specs.releaseFixes.branchGone')}` : ''})</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Area id={`${uid}-release-patterns`} field={field('releasePatterns')} rows={2} label={t('specs.automations.editor.releasePatterns')} hint={t('specs.automations.editor.releasePatternsHint')} value={d.releasePatterns} disabled={off} error={error} onChange={(v) => set({ releasePatterns: v })} />
          {hostHint && <p className="text-label-sm text-foreground/70" data-automation-release-host="">{t(hostHint)}</p>}
        </div>
      )}
    </div>
  )
}

/**
 * AUTO-3: one trigger's fields (its type and settings). The first trigger's fields carry their own names
 * (`data-automation-field="cron"`); another's `triggers.<n>.<field>`, as its problems are named.
 */
function TriggerFields({
  uid,
  index,
  draft: d,
  off,
  problem,
  repositories,
  releaseBranches,
  hasFailedOnly,
  specs,
  phases,
  onChange: set,
  starters,
}: {
  uid: string
  index: number
  draft: TriggerDraft
  off: boolean
  problem(field: FieldKey): string | null
  repositories: readonly AutomationRepository[]
  releaseBranches: readonly ReleaseBranch[] | null
  hasFailedOnly: boolean
  specs: readonly { id: string; title: string }[]
  phases: readonly { id: string; name: string }[]
  onChange(patch: Partial<TriggerDraft>): void
  /** CWK-6: who may start it with the label, for an automation that builds the item; null: it does not. */
  starters: ReactNode
}) {
  const { t } = useTranslation()
  // a field of this trigger (`statusFrom`, `specId` and the checkboxes have no problem of their own)
  const key = (field: TriggerField | 'statusFrom' | 'specId' | 'phaseId' | 'itemTypes' | 'linkedFilesOnly' | 'failedOnly' | 'releaseBranches' | 'ofReleases'): FieldKey => (index === 0 ? (field as FieldKey) : (`triggers.${index}.${field}` as FieldKey))
  /** AUT-2: the choices come from the one list of triggers of both products. */
  const options = (group: TriggerGroup) => triggersInGroup('specs', group).map((type) => <option key={type} value={type}>{t(TRIGGER_NAMES[type])}</option>)
  return (
    <>
      <Select id={`${uid}-trigger`} field={key('triggerType')} label={t('specs.automations.editor.triggerType')} value={d.triggerType} disabled={off} error={problem(key('triggerType'))} onChange={(v) => set({ triggerType: v as TriggerDraft['triggerType'] })}>
        {TRIGGER_GROUPS.filter((group) => group !== 'approvals' && group !== 'tests').map(options)}
        <optgroup label={t('specs.automations.editor.triggerGroupApprovals')}>{options('approvals')}</optgroup>
        {/* TST-6: a project's Tests, in a group of their own */}
        <optgroup label={t('specs.automations.editor.triggerGroupTests')}>{options('tests')}</optgroup>
      </Select>
      {d.triggerType === 'schedule' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField spellCheck={false} id={`${uid}-cron`} label={t('specs.automations.editor.cron')} hint={t('specs.automations.editor.cronHint')} value={d.cron} disabled={off} error={problem(key('cron')) ?? undefined} onChange={(e) => set({ cron: e.target.value })} className="font-mono" data-automation-field={key('cron')} />
          <TextField id={`${uid}-tz`} label={t('specs.automations.editor.timezone')} hint={t('specs.automations.editor.timezoneHint')} value={d.timezone} disabled={off} error={problem(key('timezone')) ?? undefined} onChange={(e) => set({ timezone: e.target.value })} data-automation-field={key('timezone')} />
        </div>
      )}
      {d.triggerType === 'once' && (
        <TextField id={`${uid}-at`} type="datetime-local" label={t('specs.automations.editor.runAt')} hint={t('specs.automations.editor.runAtHint')} value={d.runAt} disabled={off} error={problem(key('runAt')) ?? undefined} onChange={(e) => set({ runAt: e.target.value })} data-automation-field={key('runAt')} />
      )}
      {d.triggerType === 'code_push' && (
        <>
          <Select id={`${uid}-repo`} field={key('repositoryId')} label={t('specs.automations.editor.repository')} value={d.repositoryId} disabled={off} error={problem(key('repositoryId'))} hint={repositories.length === 0 ? t('specs.automations.editor.repositoryNone') : undefined} onChange={(v) => set({ repositoryId: v })}>
            <option value="">{t('specs.automations.editor.choose')}</option>
            {repositories.map((r) => (
              <option key={r.id} value={r.id}>{r.fullName}</option>
            ))}
          </Select>
          <Area id={`${uid}-branches`} field={key('branches')} rows={3} label={t('specs.automations.editor.branches')} hint={t(branchesHintKey(repositories.find((r) => r.id === d.repositoryId)?.provider))} value={d.branches} disabled={off} error={problem(key('branches'))} onChange={(v) => set({ branches: v })} />
          <Check id={`${uid}-linked`} field={key('linkedFilesOnly')} label={t('specs.automations.editor.linkedFilesOnly')} hint={t('specs.automations.editor.linkedFilesOnlyHint')} checked={d.linkedFilesOnly} disabled={off} onChange={(v) => set({ linkedFilesOnly: v })} />
          {(releaseBranches !== null || d.releaseBranches) && <ReleaseBranchFields uid={uid} draft={d} off={off} field={key} error={problem(key('releasePatterns'))} provider={repositories.find((r) => r.id === d.repositoryId)?.provider} branches={releaseBranches ?? []} onChange={set} />}
        </>
      )}
      {(d.triggerType === 'document_created' || d.triggerType === 'document_edited') && (
        <Choices id={`${uid}-kinds`} field={key('kinds')} legend={t('specs.automations.editor.kinds')} hint={t('specs.automations.editor.kindsHint')} options={AUTOMATION_DOCUMENT_KINDS} chosen={d.kinds} disabled={off} error={problem(key('kinds'))} labelOf={(k) => t(DOCUMENT_KIND_KEYS[k])} onChange={(kinds) => set({ kinds })} />
      )}
      {isPhaseTriggerType(d.triggerType) && (
        <Choices id={`${uid}-phases`} field={key('kinds')} legend={t('specs.automations.editor.kinds')} hint={t('specs.automations.editor.phasesHint')} options={AUTOMATION_PHASES} chosen={phasesOf(d.kinds)} disabled={off} error={problem(key('kinds'))} labelOf={(k) => t(DOCUMENT_KIND_KEYS[k])} onChange={(kinds) => set({ kinds })} />
      )}
      {(d.triggerType === 'document_edited' || d.triggerType === 'test_case_edited') && (
        <TextField id={`${uid}-quiet`} label={t('specs.automations.editor.quietMinutes')} hint={t(d.triggerType === 'test_case_edited' ? 'specs.automations.editor.quietMinutesHintCase' : 'specs.automations.editor.quietMinutesHint')} {...numberField(d.quietMinutes, (quietMinutes) => set({ quietMinutes }), { isWhole: true, least: AUTOMATION_LIMITS.quietMinutesMin, most: AUTOMATION_LIMITS.quietMinutesMax })} disabled={off} error={problem(key('quietMinutes')) ?? undefined} data-automation-field={key('quietMinutes')} />
      )}
      {d.triggerType === 'test_run_completed' && (hasFailedOnly || d.failedOnly) && (
        <Check id={`${uid}-failed`} field={key('failedOnly')} label={t('specs.automations.editor.failedOnly')} hint={t('specs.automations.editor.failedOnlyHint')} checked={d.failedOnly} disabled={off} onChange={(v) => set({ failedOnly: v })} />
      )}
      {d.triggerType === 'work_item_labeled' && (
        <Area id={`${uid}-labels`} field={key('labels')} rows={2} label={t('specs.automations.editor.labels')} hint={t('specs.automations.editor.labelsAddedHint')} value={d.labels} disabled={off} error={problem(key('labels'))} onChange={(v) => set({ labels: v })} />
      )}
      {(d.triggerType === 'work_item_created' || d.triggerType === 'work_item_labeled') && (
        <>
          <Select id={`${uid}-spec`} field={key('specId')} label={t('specs.automations.editor.spec')} value={d.specId} disabled={off} onChange={(v) => set({ specId: v })}>
            <option value="">{t('specs.automations.editor.specAny')}</option>
            {specs.map((s) => (
              <option key={s.id} value={s.id}>{s.title}</option>
            ))}
          </Select>
          {d.triggerType === 'work_item_created' && (
            <Area id={`${uid}-labels`} field={key('labels')} rows={2} label={t('specs.automations.editor.labels')} hint={t('specs.automations.editor.labelsHint')} value={d.labels} disabled={off} error={problem(key('labels'))} onChange={(v) => set({ labels: v })} />
          )}
        </>
      )}
      {d.triggerType === 'work_item_labeled' && (
        <>
          {(phases.length > 0 || d.phaseId !== '') && (
            <Select id={`${uid}-phase`} field={key('phaseId')} label={t('specs.automations.editor.phase')} value={d.phaseId} disabled={off} onChange={(v) => set({ phaseId: v })}>
              <option value="">{t('specs.automations.editor.phaseAny')}</option>
              {d.phaseId !== '' && !phases.some((x) => x.id === d.phaseId) && <option value={d.phaseId}>{t('specs.automations.editor.phaseGone')}</option>}
              {phases.map((x) => (
                <option key={x.id} value={x.id}>{x.name}</option>
              ))}
            </Select>
          )}
          <Choices id={`${uid}-types`} field={key('itemTypes')} legend={t('specs.automations.editor.itemTypes')} hint={t('specs.automations.editor.itemTypesHint')} options={WORK_ITEM_TYPES} chosen={d.itemTypes} disabled={off} labelOf={(x) => t(ITEM_TYPE_KEYS[x])} onChange={(itemTypes) => set({ itemTypes })} />
          {starters}
        </>
      )}
      {d.triggerType === 'work_item_status' && (
        <>
          <Choices id={`${uid}-from`} field={key('statusFrom')} legend={t('specs.automations.editor.statusFrom')} hint={t('specs.automations.editor.statusFromHint')} options={AUTOMATION_WORK_ITEM_STATUSES} chosen={d.statusFrom} disabled={off} labelOf={(s) => t(WORK_ITEM_STATUS_KEYS[s])} onChange={(statusFrom) => set({ statusFrom })} />
          <Choices id={`${uid}-to`} field={key('statusTo')} legend={t('specs.automations.editor.statusTo')} options={AUTOMATION_WORK_ITEM_STATUSES} chosen={d.statusTo} disabled={off} error={problem(key('statusTo'))} labelOf={(s) => t(WORK_ITEM_STATUS_KEYS[s])} onChange={(statusTo) => set({ statusTo })} />
        </>
      )}
    </>
  )
}

/**
 * CWK-6: who may start the agent with the label: roles of the project, and people by name. Only the project's owners and
 * admins change it (`disabled` for everybody else).
 */
function Starters({ uid, field, draft: d, members, disabled, error, onChange: set }: { uid: string; field: string; draft: Pick<TriggerDraft, 'starterRoles' | 'starterPeople'>; members: readonly FormPerson[]; disabled: boolean; error: string | null; onChange(patch: Partial<TriggerDraft>): void }) {
  const { t } = useTranslation()
  const add = useRef<HTMLSelectElement | null>(null)
  const nameOf = (userId: string): string => {
    const known = members.find((m) => m.userId === userId)
    return known ? (known.name ?? t('specs.automations.person.deleted')) : t('specs.automations.editor.startedByGone')
  }
  return (
    <div className="flex flex-col gap-2">
      <Choices id={`${uid}-starters`} field={field} legend={t('specs.automations.editor.startedBy')} hint={t('specs.automations.editor.startedByHint')} options={AUTOMATION_LABEL_STARTER_ROLES} chosen={d.starterRoles} disabled={disabled} error={error} labelOf={(r) => t(ROLE_KEYS[r])} onChange={(starterRoles) => set({ starterRoles })} />
      {d.starterPeople.length > 0 && (
        <ul className="flex flex-col gap-1" aria-label={t('specs.automations.editor.startedByPeople')} data-automation-starters="">
          {d.starterPeople.map((userId) => (
            <li key={userId} className="flex flex-wrap items-center gap-2 text-label-sm">
              <span className="min-w-0 [overflow-wrap:anywhere]">{nameOf(userId)}</span>
              <SecondaryButton
                disabled={disabled}
                aria-label={t('specs.automations.editor.startedByRemove', { name: nameOf(userId) })}
                onClick={() => {
                  set({ starterPeople: d.starterPeople.filter((x) => x !== userId) })
                  // the button goes with its person
                  add.current?.focus()
                }}
              >
                {t('specs.automations.editor.remove')}
              </SecondaryButton>
            </li>
          ))}
        </ul>
      )}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${uid}-starter`} className="text-label-sm font-medium">{t('specs.automations.editor.startedByAdd')}</label>
        <select
          ref={add}
          id={`${uid}-starter`}
          value=""
          disabled={disabled || d.starterPeople.length >= AUTOMATION_LIMITS.labelStarters}
          onChange={(e) => e.target.value && set({ starterPeople: [...d.starterPeople, e.target.value] })}
          className={`h-9 border-border ${INPUT}`}
          data-automation-add-starter=""
        >
          <option value="">{t('specs.automations.editor.choose')}</option>
          {members.filter((m) => !d.starterPeople.includes(m.userId)).map((m) => (
            <option key={m.userId} value={m.userId}>{m.name ?? t('specs.automations.person.deleted')}</option>
          ))}
        </select>
      </div>
    </div>
  )
}

/**
 * A message to a channel of Slack or Microsoft Teams, as the body each of them takes. It is offered while the body is
 * empty or such a message: words that somebody wrote are never replaced.
 */
function MessageButtons({ draft: d, uid, disabled, mayAllowHosts, onChange: set }: { draft: AutomationDraft; uid: string; disabled: boolean; mayAllowHosts: boolean; onChange(patch: Partial<AutomationDraft>): void }) {
  const { t } = useTranslation()
  const open = t('specs.automations.editor.messageOpen')
  const free = bodyIsMessage(d.bodyTemplate, open)
  const fill = (system: MessageSystem) => {
    const patch = messagePatch(d, system, open)
    set(mayAllowHosts ? patch : { bodyTemplate: patch.bodyTemplate! })
  }
  return (
    <div role="group" aria-labelledby={`${uid}-message`} aria-describedby={`${uid}-message-hint`} className="flex flex-col gap-2" data-automation-messages="">
      <span id={`${uid}-message`} className="text-label-sm font-medium">{t('specs.automations.editor.message')}</span>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(MESSAGE_SYSTEMS) as MessageSystem[]).map((system) => (
          // the names of the two systems, the same in every language
          <SecondaryButton key={system} disabled={disabled || !free} onClick={() => fill(system)} data-automation-message={system}>{MESSAGE_SYSTEMS[system]}</SecondaryButton>
        ))}
      </div>
      <p id={`${uid}-message-hint`} className="text-label-sm text-foreground/65">{free ? t('specs.automations.editor.messageHint', { host: SLACK_WEBHOOK_HOST }) : t('specs.automations.editor.messageTaken')}</p>
    </div>
  )
}

/** CWK-7: the entry for "nobody chose one here", where a skill or an item says it. */
const MODEL_SAID_BY = {
  skill: { label: 'specs.automations.editor.modelOfSkill', hint: 'specs.automations.editor.modelOfSkillHint' },
  item: { label: 'specs.automations.editor.modelOfItem', hint: 'specs.automations.editor.modelOfItemHint' },
} as const

/** TIM-2: what a run of it does, for what the picker says it costs. */
const workOfDraft = (d: AutomationDraft): ModelWork =>
  d.actionType === 'cloud_task' ? 'build' : d.actionType === 'agent_job' ? (d.jobKind === 'refine' ? 'build' : 'check') : workOfQuestion(d.agentInstructions)

export function AutomationForm(p: AutomationFormProps) {
  const { t, i18n } = useTranslation()
  const who = useWhoCan()
  const uid = useId()
  const onlyRead = useOnlyReadWords()
  const d = p.draft
  const off = !p.canManage || p.busy
  const followed = followedSkill(p.draft.agentSkill, p.skills ?? [])
  const risky = off || !p.canSetRisky
  const modelWords = p.modelWords ?? null
  const saidBy = modelIsSaidBy(d)
  // what fires a schedule, a push or a bug names no spec or document, so an agent job on one is given its own
  const needs = draftJobNeeds(d)
  const problem = (f: FieldKey) => {
    if (!p.fields.includes(f)) return null
    const { index, field } = fieldKeyParts(f)
    // AUTO-3: a trigger the same as another is named by its number
    if (field === 'triggerType') return t('specs.automations.editor.triggerSame', { n: index + 1 })
    // the address itself is fine, but it is one of a private network: say so, before asking for its host in the list
    const address = field === 'url' ? webhookIpAddress(d) : field === 'webhookAllowedHosts' ? webhookLocalName(d) : null
    if (address !== null) return t('specs.automations.editor.urlPrivate', { host: address })
    // the webhook's own host is not in the list: say which one
    const host = field === 'webhookAllowedHosts' ? hostToAllow(d) : null
    if (host !== null) return t('specs.automations.editor.hostMissing', { host })
    // nobody can say which host a secret holds
    if (field === 'webhookAllowedHosts' && d.actionType === 'webhook' && d.urlSecret && isEmptyField(d, f)) return t('specs.automations.editor.hostOfSecret')
    if (isEmptyField(d, f)) return t('specs.automations.editor.empty')
    if (field === 'maxCostUsdPerRun' || field === 'maxCostUsdPerDay' || field === 'maxCostUsdPerMonth') {
      // a thousand and a half, or one and a half: whoever typed it says which
      const two = twoWays(d[field])
      if (two) return t(two.key, two.values)
      const run = readAmount(d.maxCostUsdPerRun)
      const most = p.mostOfARun
      if (field === 'maxCostUsdPerRun' && most && run !== null && run > most.usd) return t(most.of === 'cloud_run' ? 'specs.automations.editor.mostInCloud' : 'specs.automations.editor.mostOfAgent', { max: formatNumber(most.usd) })
      // LRN-1: a month, and CWK-6: a day of an automation that builds what its label is put on, holds at least one run
      const max = formatNumber(AUTOMATION_LIMITS[field])
      return field === 'maxCostUsdPerRun' || run === null ? t('specs.automations.editor.amountRange', { max }) : t('specs.automations.editor.monthRange', { min: formatNumber(run), max })
    }
    if (field === 'maxAtOnce') return t('specs.automations.editor.numberRange', { min: 1, max: AUTOMATION_LIMITS.maxAtOnce })
    // a time that is over cannot come again: say that, not only that something is wrong with it
    if (field === 'runAt' && isPast((index === 0 ? d : d.moreTriggers[index - 1])?.runAt)) return t('specs.automations.editor.runAtPast')
    // a number out of its range: say the range
    if (field === 'maxRunsPerDay') return t('specs.automations.editor.numberRange', { min: 1, max: AUTOMATION_LIMITS.maxRunsPerDay })
    const range = field === 'quietMinutes' ? t('specs.automations.editor.numberRange', { min: AUTOMATION_LIMITS.quietMinutesMin, max: AUTOMATION_LIMITS.quietMinutesMax }) : null
    if (range !== null && index === 0) return range
    const why = fieldReason(d, f)
    const reason = why && t(why.key, why.values)
    if (reason && index === 0) return reason
    const label = t(FIELD_LABEL_KEYS[field])
    if (index === 0 || !(TRIGGER_FIELDS as readonly string[]).includes(field)) return t('specs.automations.editor.invalid', { field: label })
    return [t('specs.automations.editor.invalidTrigger', { field: label, n: index + 1 }), range ?? reason].filter(Boolean).join(' ')
  }
  const set = (patch: Partial<AutomationDraft>) => p.onChange(patch)
  const setHeader = (i: number, patch: Partial<HeaderDraft>) => set({ headers: d.headers.map((h, j) => (j === i ? { ...h, ...patch } : h)) })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    p.onSubmit()
  }
  const webhookLocked = d.actionType === 'webhook' && !p.canSetRisky
  const builds = draftBuildsLabeledItems(d)
  const changeMore = (i: number, patch: Partial<TriggerDraft>) => set({ moreTriggers: d.moreTriggers.map((m, j) => (j === i ? { ...m, ...patch } : m)) })
  /** CWK-6: who may start it, for the label trigger at `index`. */
  const starters = (index: number, td: TriggerDraft, change: (patch: Partial<TriggerDraft>) => void) =>
    builds ? <Starters uid={index === 0 ? uid : `${uid}-t${index}`} field={triggerFieldKey(index, 'starterRoles')} draft={td} members={p.members} disabled={risky} error={problem(triggerFieldKey(index, 'starterRoles'))} onChange={change} /> : null
  return (
    <form
      // what gets the focus with Tab stands above the bar with Save, not behind it
      className="flex flex-col gap-4 [&_button]:scroll-mb-24 [&_input]:scroll-mb-24 [&_select]:scroll-mb-24 [&_textarea]:scroll-mb-24"
      onSubmit={submit}
      noValidate
      data-automation-form=""
    >
      {!p.canManage && <p className="text-label-sm text-foreground/70" data-automation-read-only="">{onlyRead ?? t(p.isNew ? 'specs.automations.editor.readOnlyNew' : 'specs.automations.editor.readOnly')}</p>}
      <div className={SPECS_SECTION}>
      <TextField
        id={`${uid}-name`}
        label={t('specs.automations.editor.name')}
        value={d.name}
        maxLength={AUTOMATION_LIMITS.nameChars}
        disabled={off}
        error={problem('name') ?? undefined}
        onChange={(e) => set({ name: e.target.value })}
        data-automation-field="name"
      />
      </div>

      <Section title={t('specs.automations.editor.when')}>
        {d.moreTriggers.length > 0 && <p className="text-label-sm text-foreground/70" data-automation-triggers-hint="">{t('specs.automations.editor.triggersAny')}</p>}
        <TriggerFields uid={`${uid}-t0`} index={0} draft={d} off={off} problem={problem} repositories={p.repositories} releaseBranches={p.releaseBranches ?? null} hasFailedOnly={p.hasFailedOnly ?? false} specs={p.specs} phases={p.phases ?? []} starters={starters(0, d, set)} onChange={(patch) => set(patch)} />
        {d.moreTriggers.map((more, i) => (
          <fieldset key={i} className="flex flex-col gap-3 rounded-md border border-dashed border-border p-3" data-automation-trigger={i + 1}>
            <legend className="px-1 text-label-sm font-semibold">{t('specs.automations.editor.triggerN', { n: i + 2 })}</legend>
            <TriggerFields
              uid={`${uid}-t${i + 1}`}
              index={i + 1}
              draft={more}
              off={off}
              problem={problem}
              repositories={p.repositories}
              releaseBranches={p.releaseBranches ?? null}
              hasFailedOnly={p.hasFailedOnly ?? false}
              specs={p.specs}
              phases={p.phases ?? []}
              starters={starters(i + 1, more, (patch) => changeMore(i, patch))}
              onChange={(patch) => changeMore(i, patch)}
            />
            {!off && p.onRemoveTrigger && (
              <SecondaryButton className="self-start" onClick={() => p.onRemoveTrigger?.(i)} aria-label={t('specs.automations.editor.removeTriggerN', { n: i + 2 })} data-automation-remove-trigger={i + 1}>
                {t('specs.automations.editor.removeTrigger')}
              </SecondaryButton>
            )}
          </fieldset>
        ))}
        {!off && p.onAddTrigger && d.moreTriggers.length + 1 < AUTOMATION_LIMITS.triggers && (
          <SecondaryButton className="self-start" onClick={p.onAddTrigger} data-automation-add-trigger="">
            {t('specs.automations.editor.addTrigger')}
          </SecondaryButton>
        )}
        {!off && d.moreTriggers.length + 1 >= AUTOMATION_LIMITS.triggers && (
          <p className="text-label-sm text-foreground/70" data-automation-triggers-full="">{t('specs.automations.editor.triggersFull', { max: AUTOMATION_LIMITS.triggers })}</p>
        )}
      </Section>

      <Section title={t('specs.automations.editor.then')}>
        <Select id={`${uid}-action`} field="actionType" label={t('specs.automations.editor.actionType')} value={d.actionType} disabled={off || webhookLocked} hint={!p.canSetRisky ? who('specs.automations.editor.webhookAdminOnly') : undefined} onChange={(v) => set({ actionType: v as AutomationActionType })}>
          {(['agent_job', 'agent_prompt', 'cloud_task', 'webhook'] as const).map((type) => (
            <option key={type} value={type} disabled={type === 'webhook' && !p.canSetRisky && d.actionType !== 'webhook'}>
              {t(ACTION_TYPE_KEYS[type])}
            </option>
          ))}
        </Select>
        {d.actionType === 'agent_job' && (
          <>
            <Select id={`${uid}-kind`} field="jobKind" label={t('specs.automations.editor.jobKind')} value={d.jobKind} disabled={off} error={problem('jobKind')} onChange={(v) => set({ jobKind: v })}>
              {AUTOMATABLE_JOB_KINDS.map((k) => (
                <option key={k} value={k}>{t(JOB_KIND_KEYS[k])}</option>
              ))}
            </Select>
            <div className="grid gap-3 sm:grid-cols-2">
              <Select
                id={`${uid}-jobspec`}
                field="jobSpecId"
                label={t('specs.automations.editor.jobSpec')}
                value={d.jobSpecId}
                disabled={off}
                hint={needs.spec ? t('specs.automations.editor.jobSpecHint') : undefined}
                error={problem('jobSpecId')}
                onChange={(v) => set({ jobSpecId: v, documentId: '' })}
              >
                <option value="">{t(needs.spec ? 'specs.automations.editor.jobSpecChoose' : 'specs.automations.editor.jobSpecTrigger')}</option>
                {p.specs.map((s) => (
                  <option key={s.id} value={s.id}>{s.title}</option>
                ))}
              </Select>
              {d.jobKind === 'refine' && (
                <Select id={`${uid}-target`} field="target" label={t('specs.automations.editor.target')} value={d.target} disabled={off} error={problem('target')} onChange={(v) => set({ target: v })}>
                  <option value="">{t(needs.document ? 'specs.automations.editor.targetChoose' : 'specs.automations.editor.targetTrigger')}</option>
                  {JOB_TARGETS.map((k) => (
                    <option key={k} value={k}>{t(JOB_TARGET_KEYS[k])}</option>
                  ))}
                </Select>
              )}
            </div>
            {d.jobKind === 'refine' && (
              <Area id={`${uid}-instruction`} field="instruction" label={t('specs.automations.editor.instruction')} hint={t('specs.automations.editor.instructionHint')} value={d.instruction} maxLength={AUTOMATION_LIMITS.promptChars} disabled={off} error={problem('instruction')} onChange={(v) => set({ instruction: v })} />
            )}
          </>
        )}
        {d.actionType === 'agent_prompt' && (
          <>
            <p className="text-label-sm text-foreground/70" data-agent-prompt-intro="">{t('specs.automations.editor.agentPromptHint')}</p>
            <Area
              id={`${uid}-instructions`}
              field="agentInstructions"
              rows={8}
              label={t('specs.automations.editor.agentInstructions')}
              hint={t('specs.automations.editor.agentInstructionsHint')}
              value={d.agentInstructions}
              disabled={off}
              error={problem('agentInstructions')}
              onChange={(v) => set({ agentInstructions: v })}
            />
            {(() => {
              const count = charCount(d.agentInstructions)
              const over = count > AUTOMATION_LIMITS.agentInstructionsChars
              return (
                <p className={`-mt-2 text-label-sm ${over ? 'text-destructive' : 'text-foreground/65'}`} data-agent-instructions-count={over ? 'over' : 'ok'}>
                  {t(over ? 'specs.automations.editor.agentInstructionsOver' : 'specs.automations.editor.agentInstructionsCount', {
                    count: formatNumber(count, { locale: i18n.language || 'en' }),
                    max: formatNumber(AUTOMATION_LIMITS.agentInstructionsChars, { locale: i18n.language || 'en' }),
                  })}
                </p>
              )
            })()}
            <Select id={`${uid}-skill`} field="agentSkill" label={t('specs.automations.editor.agentSkill')} hint={t('specs.automations.editor.agentSkillHint')} value={d.agentSkill} disabled={off} error={problem('agentSkill')} onChange={(v) => set({ agentSkill: v })}>
              <option value="">{t('specs.automations.editor.agentSkillNone')}</option>
              {d.agentSkill && !followed && (
                <option value={d.agentSkill}>{p.skills == null ? d.agentSkill : t('specs.automations.editor.agentSkillMissing', { name: d.agentSkill })}</option>
              )}
              {(p.skills ?? []).map((s) => (
                // the followed skill keeps the name the automation holds, also when its copy has another one
                <option key={s.name} value={s === followed ? d.agentSkill : s.name}>{s.title && s.title !== s.name ? t('specs.automations.editor.agentSkillOption', { title: s.title, name: s.name }) : s.name}</option>
              ))}
            </Select>
            <Select
              id={`${uid}-knowledge-file`}
              field="agentKnowledgeFile"
              label={t('specs.automations.editor.agentKnowledgeFile')}
              hint={t('specs.automations.editor.agentKnowledgeFileHint')}
              value={d.agentKnowledgeFile}
              disabled={off}
              error={problem('agentKnowledgeFile')}
              onChange={(v) => set({ agentKnowledgeFile: v })}
            >
              <option value="">{t('specs.automations.editor.agentKnowledgeFileNone')}</option>
              {d.agentKnowledgeFile && !(p.knowledgeFiles ?? []).some((f) => f.id === d.agentKnowledgeFile) && (
                <option value={d.agentKnowledgeFile}>{t(p.knowledgeFiles == null ? 'specs.automations.editor.agentKnowledgeFileUnread' : 'specs.automations.editor.agentKnowledgeFileMissing')}</option>
              )}
              {(p.knowledgeFiles ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {t(f.origin === 'organisation' ? 'specs.automations.recommended.knowledgeFileOrg' : 'specs.automations.recommended.knowledgeFileProject', { name: f.name })}
                </option>
              ))}
            </Select>
            <ToolTable id={`${uid}-tools`} tools={d.agentTools} programme={p.programme === true} disabled={off} error={problem('agentTools')} badTool={p.toolProblem ?? null} onChange={(agentTools) => set({ agentTools })} />
          </>
        )}
        {d.actionType === 'cloud_task' && (
          <>
            <Area id={`${uid}-prompt`} field="prompt" rows={5} label={t('specs.automations.editor.prompt')} hint={t('specs.automations.editor.promptHint')} value={d.prompt} maxLength={AUTOMATION_LIMITS.promptChars} disabled={off} error={problem('prompt')} onChange={(v) => set({ prompt: v })} />
            {draftHasTriggerWorkItem(d) && (
              <Check id={`${uid}-item`} field="useTriggerWorkItem" label={t('specs.automations.editor.useTriggerWorkItem')} hint={t('specs.automations.editor.useTriggerWorkItemHint')} checked={d.useTriggerWorkItem} disabled={off} onChange={(v) => set({ useTriggerWorkItem: v })} />
            )}
          </>
        )}
        {d.actionType !== 'webhook' && mayChooseModel(modelWords) && (
          <div className="flex min-w-0 flex-col gap-1.5" data-automation-field="modelWord">
            <ModelWordPicker
              id={`${uid}-model`}
              value={d.modelWord || (saidBy ? null : 'recommended')}
              words={modelWords}
              work={workOfDraft(d)}
              unset={saidBy ? { label: t(MODEL_SAID_BY[saidBy].label), hint: t(MODEL_SAID_BY[saidBy].hint) } : undefined}
              disabled={off}
              selectClass={`h-9 border-border ${INPUT}`}
              hintClass="text-label-sm text-foreground/65"
              onChange={(word) => set({ modelWord: word ?? '' })}
            />
          </div>
        )}
        {d.actionType === 'webhook' && (
          <>
            <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
              <TextField
                id={`${uid}-url`}
                type={d.urlSecret ? 'text' : 'url'}
                label={t(d.urlSecret ? 'specs.automations.editor.urlSecretName' : 'specs.automations.editor.url')}
                hint={t(d.urlSecret ? 'specs.automations.editor.urlSecretNameHint' : 'specs.automations.editor.urlHint')}
                value={d.url}
                disabled={risky}
                autoComplete="off"
                error={problem('url') ?? undefined}
                onChange={(e) => set({ url: e.target.value })}
                data-automation-field="url"
              />
              <Select id={`${uid}-method`} field="method" label={t('specs.automations.editor.method')} value={d.method} disabled={off} onChange={(v) => set({ method: v === 'PUT' ? 'PUT' : 'POST' })}>
                {/* HTTP method names, the same in every language */}
                {(['POST', 'PUT'] as const).map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </Select>
            </div>
            <Check id={`${uid}-url-secret`} field="urlSecret" label={t('specs.automations.editor.urlSecret')} hint={t('specs.automations.editor.urlSecretHint')} checked={d.urlSecret} disabled={risky} onChange={(urlSecret) => set({ urlSecret, url: '' })} />
            <fieldset className="flex flex-col gap-2" aria-describedby={`${uid}-headers-hint${problem('headers') ? ` ${uid}-headers-error` : ''}`} data-automation-field="headers">
              <legend className="text-label-sm font-medium">{t('specs.automations.editor.headers')}</legend>
              {d.headers.map((h, i) => (
                <div key={i} role="group" aria-label={h.name.trim() || t('specs.automations.editor.headerRow', { number: formatNumber(i + 1) })} className="flex flex-wrap items-end gap-2" data-automation-header={i}>
                  <TextField id={`${uid}-h${i}-name`} label={t('specs.automations.editor.headerName')} value={h.name} disabled={off} onChange={(e) => setHeader(i, { name: e.target.value })} />
                  <TextField
                    id={`${uid}-h${i}-value`}
                    label={t(h.secret ? 'specs.automations.editor.headerSecretName' : 'specs.automations.editor.headerValue')}
                    value={h.value}
                    disabled={off}
                    autoComplete="off"
                    onChange={(e) => setHeader(i, { value: e.target.value })}
                  />
                  <Check id={`${uid}-h${i}-secret`} field="headerSecret" label={t('specs.automations.editor.headerSecret')} checked={h.secret} disabled={off} onChange={(secret) => setHeader(i, { secret, value: '' })} />
                  <SecondaryButton disabled={off} onClick={() => set({ headers: d.headers.filter((_, j) => j !== i) })} aria-label={t('specs.automations.editor.removeHeader', { name: h.name || String(i + 1) })}>
                    {t('specs.automations.editor.remove')}
                  </SecondaryButton>
                </div>
              ))}
              <SecondaryButton className="self-start" disabled={off || d.headers.length >= AUTOMATION_LIMITS.webhookHeaders} onClick={() => set({ headers: [...d.headers, { name: '', value: '', secret: true }] })} data-automation-add-header="">
                {t('specs.automations.editor.addHeader')}
              </SecondaryButton>
              <FieldText id={`${uid}-headers`} hint={t('specs.automations.editor.headerSecretHint')} error={problem('headers')} />
            </fieldset>
            <Area id={`${uid}-body`} field="bodyTemplate" rows={6} label={t('specs.automations.editor.bodyTemplate')} hint={t('specs.automations.editor.bodyTemplateHint', { example: '{{event.runId}}', more: '{{event.text}}, {{event.link}}, {{event.project}}, {{event.trigger}}' })} value={d.bodyTemplate} disabled={off} error={problem('bodyTemplate')} onChange={(v) => set({ bodyTemplate: v })} />
            <MessageButtons draft={d} uid={uid} disabled={off} mayAllowHosts={!risky} onChange={set} />
            {!bodyTemplateIsJson(d.bodyTemplate) && (
              <p className="text-label-sm text-foreground/70" role="status" data-automation-body-no-json="">
                {t('specs.automations.editor.bodyNoJson')}
              </p>
            )}
          </>
        )}
      </Section>

      <Section title={t('specs.automations.editor.limits')} hint={who('specs.automations.editor.riskyHint')}>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField id={`${uid}-cost`} label={t('specs.automations.editor.maxCost')} {...numberField(d.maxCostUsdPerRun, (maxCostUsdPerRun) => set({ maxCostUsdPerRun }), { most: AUTOMATION_LIMITS.maxCostUsdPerRun })} disabled={off} error={problem('maxCostUsdPerRun') ?? undefined} data-automation-field="maxCostUsdPerRun" />
          <TextField id={`${uid}-runs`} label={t('specs.automations.editor.maxRuns')} {...numberField(d.maxRunsPerDay, (maxRunsPerDay) => set({ maxRunsPerDay }), { isWhole: true, least: 1, most: AUTOMATION_LIMITS.maxRunsPerDay })} disabled={off} error={problem('maxRunsPerDay') ?? undefined} data-automation-field="maxRunsPerDay" />
          {d.actionType !== 'webhook' && (
            <TextField id={`${uid}-month`} label={t('specs.automations.editor.maxMonth')} hint={t('specs.automations.editor.maxMonthHint')} {...numberField(d.maxCostUsdPerMonth, (maxCostUsdPerMonth) => set({ maxCostUsdPerMonth }), { most: AUTOMATION_LIMITS.maxCostUsdPerMonth })} disabled={off} error={problem('maxCostUsdPerMonth') ?? undefined} data-automation-field="maxCostUsdPerMonth" />
          )}
          {builds && (
            <>
              <TextField id={`${uid}-day`} label={t('specs.automations.editor.maxDay')} hint={t('specs.automations.editor.maxDayHint')} {...numberField(d.maxCostUsdPerDay, (maxCostUsdPerDay) => set({ maxCostUsdPerDay }), { most: AUTOMATION_LIMITS.maxCostUsdPerDay })} disabled={off} error={problem('maxCostUsdPerDay') ?? undefined} data-automation-field="maxCostUsdPerDay" />
              <TextField id={`${uid}-at-once`} label={t('specs.automations.editor.maxAtOnce')} hint={t('specs.automations.editor.maxAtOnceHint')} {...numberField(d.maxAtOnce, (maxAtOnce) => set({ maxAtOnce }), { isWhole: true, least: 1, most: AUTOMATION_LIMITS.maxAtOnce })} disabled={off} error={problem('maxAtOnce') ?? undefined} data-automation-field="maxAtOnce" />
            </>
          )}
        </div>
        {p.isUnpriced && d.actionType !== 'webhook' && (d.modelWord || 'recommended') === 'recommended' && <p className="text-label-sm"><WithoutPrice of="amount" /></p>}
        {builds && (
          <>
            <Check id={`${uid}-hours`} field="hoursOn" label={t('specs.automations.editor.hours')} hint={t('specs.automations.editor.hoursHint')} checked={d.hoursOn} disabled={off} onChange={(hoursOn) => set({ hoursOn })} />
            {d.hoursOn && (
              <div className="grid gap-3 sm:grid-cols-3">
                <TextField id={`${uid}-hours-from`} type="time" label={t('specs.automations.editor.hoursFrom')} value={d.hoursFrom} disabled={off} error={problem('hoursFrom') ?? undefined} onChange={(e) => set({ hoursFrom: e.target.value })} data-automation-field="hoursFrom" />
                <TextField id={`${uid}-hours-to`} type="time" label={t('specs.automations.editor.hoursTo')} value={d.hoursTo} disabled={off} error={problem('hoursTo') ?? undefined} onChange={(e) => set({ hoursTo: e.target.value })} data-automation-field="hoursTo" />
                <TextField id={`${uid}-hours-tz`} label={t('specs.automations.editor.timezone')} hint={t('specs.automations.editor.timezoneHint')} value={d.hoursTimezone} disabled={off} error={problem('hoursTimezone') ?? undefined} onChange={(e) => set({ hoursTimezone: e.target.value })} data-automation-field="hoursTimezone" />
              </div>
            )}
          </>
        )}
        <fieldset className="flex flex-col gap-1" aria-describedby={`${uid}-mode-hint`} data-automation-field="cloudTaskPermissionMode">
          <legend className="text-label-sm font-medium">{t('specs.automations.editor.mode')}</legend>
          {PERMISSION_MODES.map((mode) => (
            <label key={mode} className="flex items-center gap-2 text-label-sm">
              <input type="radio" name={`${uid}-mode`} value={mode} checked={d.cloudTaskPermissionMode === mode} disabled={mode === 'allow-all' ? risky && d.cloudTaskPermissionMode !== 'allow-all' : off} onChange={() => set({ cloudTaskPermissionMode: mode })} />
              {t(MODE_KEYS[mode])}
            </label>
          ))}
          <p id={`${uid}-mode-hint`} className="text-label-sm text-foreground/65">{t('specs.automations.editor.modeHint')}</p>
        </fieldset>
        <Check id={`${uid}-status`} field="mayChangeWorkItemStatus" label={t('specs.automations.editor.mayChangeStatus')} checked={d.mayChangeWorkItemStatus} disabled={risky} onChange={(v) => set({ mayChangeWorkItemStatus: v })} />
        <Check id={`${uid}-prs`} field="mayOpenPullRequests" label={t('specs.automations.editor.mayOpenPullRequests')} hint={t('specs.automations.editor.mayOpenPullRequestsHint')} checked={d.mayOpenPullRequests} disabled={risky} onChange={(v) => set({ mayOpenPullRequests: v })} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Area id={`${uid}-hosts`} field="webhookAllowedHosts" rows={3} label={t('specs.automations.editor.hosts')} hint={t('specs.automations.editor.hostsHint')} value={d.webhookAllowedHosts} disabled={risky} error={problem('webhookAllowedHosts')} onChange={(v) => set({ webhookAllowedHosts: v })} />
          <Area id={`${uid}-sources`} field="allowedSourceSlugs" rows={3} label={t('specs.automations.editor.sources')} hint={t('specs.automations.editor.sourcesHint')} value={d.allowedSourceSlugs} disabled={risky} error={problem('allowedSourceSlugs')} onChange={(v) => set({ allowedSourceSlugs: v })} />
        </div>
      </Section>

      <Section title={t('specs.automations.editor.runAs')}>
        <Select id={`${uid}-runas`} field="runAsUserId" label={t('specs.automations.editor.runAsPerson')} hint={t('specs.automations.editor.runAsHint')} value={d.runAsUserId} disabled={off} error={problem('runAsUserId')} onChange={(v) => set({ runAsUserId: v })}>
          {!p.members.some((m) => m.userId === d.runAsUserId) && <option value={d.runAsUserId}>{p.runAsName ?? t('specs.automations.person.current')}</option>}
          {p.members.map((m) => (
            <option key={m.userId} value={m.userId}>{m.name ?? t('specs.automations.person.deleted')}</option>
          ))}
        </Select>
      </Section>

      {p.canManage ? (
        // In sight from the name on: the list of the tools alone is seven screens of a phone
        <div className="sticky bottom-0 z-local flex flex-col gap-2 border-t border-border bg-background py-3" data-automation-end="">
          {p.said}
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="submit" disabled={p.busy} data-automation-save="">
              {t(p.isNew ? 'specs.automations.editor.create' : 'specs.automations.editor.save')}
            </PrimaryButton>
            <SecondaryButton disabled={p.busy} onClick={p.onCancel} data-automation-cancel="">
              {t('common.cancel')}
            </SecondaryButton>
          </div>
        </div>
      ) : p.said}
    </form>
  )
}
