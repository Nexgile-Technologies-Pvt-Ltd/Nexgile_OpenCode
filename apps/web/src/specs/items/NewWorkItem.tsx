/**
 * **New item** (#1111): writes down one work item by hand, for work that is in no task list and that nobody reported.
 * A title is enough; the feature, the type, the priority, the person and what it is for are optional. Without a feature
 * it goes to the project's backlog; with one that has a `tasks.md`, the server writes its task line. The type follows
 * the feature's until the person chooses one, as the server does for an item made without a type. Creating opens the
 * item's page, where everything else is filled in.
 *
 * QAL-2: beside the specs it can be about a feature that the product has, and about one of its rules: that item is in the backlog, names the rule
 * among its requirements and has the feature in its Context.
 *
 * Who works on a part of the project only (SGN-7) chooses one of its specs: an item without one belongs to no part, and
 * the server refuses it.
 */
import { useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ListPlus } from 'lucide-react'
import { WORK_ITEM_LIMITS, type CreateWorkItemBody, type Spec, type SpecProjectDetail, type WorkItemDetail, type WorkItemPriority, type WorkItemType } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { pasteMarkdown } from '../markdown-paste'
import { workItemPath } from '../paths'
import { onPartsOnly, projectAllows } from '../permissions'
import type { ProjectPerson } from '../project-people'
import { Submitter } from '../submission'
import { FIELD, Labelled, TEXT_AREA } from '../urgent/parts'
import { workItemProblem, type WorkItemProblem } from './errors'
import { ITEM_TYPE_KEYS, PRIORITY_KEYS } from './model'
import { FeatureGroups, RuleOfFeature, useProductFeatures, type ProductFeature } from './ProductFeatureFields'

export type ItemFeature = Pick<Spec, 'id' | 'title' | 'type'>

export interface NewItemValues {
  title: string
  /** Empty: no spec, the project's backlog. */
  specId: string
  /** The document of the feature it is about, when that is one of the product and not a spec. */
  documentId?: string
  /** The number of one of the rules of that feature. */
  rule?: string
  /** Null: the person chose none, so it follows the feature. */
  type: WorkItemType | null
  priority: WorkItemPriority
  assigneeId: string
  purpose: string
  /** The requirement it is for (LNK-3), as long as the feature is the one that says it. */
  requirement?: { specId: string; id: string }
}

export const NEW_ITEM: NewItemValues = { title: '', specId: '', type: null, priority: 'none', assigneeId: '', purpose: '' }

/** The requirement that the item will be linked to; null when there is none, or another feature was chosen. */
export const requirementOf = ({ requirement, specId }: Pick<NewItemValues, 'requirement' | 'specId'>): string | null => (requirement?.specId === specId ? requirement.id : null)

/** What the choice Feature sets: a feature of the product, a spec, or none. A rule belongs to its own feature. */
export const featureChosen = (id: string, product: readonly ProductFeature[]): Pick<NewItemValues, 'specId' | 'documentId' | 'rule'> =>
  product.some((f) => f.id === id) ? { specId: '', documentId: id, rule: undefined } : { specId: id, documentId: undefined, rule: undefined }

/** What the form opens with. */
export const firstValues = (part: boolean, features: readonly ItemFeature[]): NewItemValues => (part ? { ...NEW_ITEM, specId: features[0]?.id ?? '' } : NEW_ITEM)

/** The type shown: the one chosen, else Bug for a feature that is a bug fix, else Feature. */
export function typeOf(values: Pick<NewItemValues, 'type' | 'specId'>, features: readonly ItemFeature[]): WorkItemType {
  return values.type ?? (features.find((f) => f.id === values.specId)?.type === 'bugfix' ? 'bug' : 'feature')
}

/** What is sent: only what was filled in, so the server's own defaults (type, status, the template's purpose) stand for the rest. */
export function newItemBody(values: NewItemValues): CreateWorkItemBody {
  const purpose = values.purpose.trim()
  const requirement = requirementOf(values)
  return {
    title: values.title.trim(),
    ...(values.specId ? { specId: values.specId } : {}),
    ...(requirement === null ? {} : { requirementIds: [requirement] }),
    ...(values.documentId ? { contextDocumentId: values.documentId, ...(values.rule ? { requirementIds: [values.rule] } : {}) } : {}),
    ...(values.type ? { type: values.type } : {}),
    ...(values.priority !== 'none' ? { priority: values.priority } : {}),
    ...(values.assigneeId ? { assigneeId: values.assigneeId } : {}),
    ...(purpose ? { description: { purpose } } : {}),
  }
}

export interface NewItemFormProps {
  values: NewItemValues
  features: readonly ItemFeature[]
  /** The features that the product has today. */
  product?: readonly ProductFeature[]
  /** The choice of a rule, while a feature of the product is chosen. */
  rule?: ReactNode
  assignees: readonly ProjectPerson[]
  /** The person who writes it, first in the list of people. */
  me: string
  /** The person works on a part of the project only: there is no backlog for them. */
  part: boolean
  problem: WorkItemProblem | null
  onChange(values: NewItemValues): void
}

export function NewItemForm({ values, features, product = [], rule, assignees, me, part, problem, onChange }: NewItemFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const set = (change: Partial<NewItemValues>) => onChange({ ...values, ...change })
  const requirement = requirementOf(values)
  const featureHint = values.documentId ? t('specs.workItems.new.productHint')
    : requirement !== null ? t('specs.workItems.new.requirementHint', { requirement })
      : t(values.specId ? 'specs.workItems.new.featureHint' : 'specs.workItems.new.backlogHint')
  const people = [...assignees.filter((p) => p.userId === me), ...assignees.filter((p) => p.userId !== me)]
  return (
    <>
      <TextField
        id={`${id}-title`}
        label={t('specs.workItems.field.title')}
        value={values.title}
        maxLength={WORK_ITEM_LIMITS.titleChars}
        autoComplete="off"
        autoFocus
        placeholder={t('specs.workItems.new.titleExample')}
        onChange={(event) => set({ title: event.target.value.replace(/[\r\n]+/g, ' ') })}
        data-new-item-title=""
      />
      <Labelled id={`${id}-feature`} label={t('specs.workItems.new.feature')} hint={featureHint}>
        <select id={`${id}-feature`} aria-describedby={`${id}-feature-hint`} className={FIELD} value={values.documentId ?? values.specId} onChange={(event) => set(featureChosen(event.target.value, product))} data-new-item-feature="">
          {!part && <option value="">{t('specs.workItems.new.noFeature')}</option>}
          <FeatureGroups specs={features.map((f) => <option key={f.id} value={f.id}>{f.title}</option>)} features={product} />
        </select>
      </Labelled>
      {rule}
      <div className="grid gap-4 sm:grid-cols-3">
        <Labelled id={`${id}-type`} label={t('specs.workItems.field.type')}>
          <select id={`${id}-type`} className={FIELD} value={typeOf(values, features)} onChange={(event) => set({ type: event.target.value as WorkItemType })} data-new-item-type="">
            {(Object.keys(ITEM_TYPE_KEYS) as WorkItemType[]).map((type) => <option key={type} value={type}>{t(ITEM_TYPE_KEYS[type])}</option>)}
          </select>
        </Labelled>
        <Labelled id={`${id}-priority`} label={t('specs.workItems.field.priority')}>
          <select id={`${id}-priority`} className={FIELD} value={values.priority} onChange={(event) => set({ priority: event.target.value as WorkItemPriority })} data-new-item-priority="">
            {(Object.keys(PRIORITY_KEYS) as WorkItemPriority[]).map((p) => <option key={p} value={p}>{t(PRIORITY_KEYS[p])}</option>)}
          </select>
        </Labelled>
        <Labelled id={`${id}-assignee`} label={t('specs.workItems.field.assignee')}>
          <select id={`${id}-assignee`} className={FIELD} value={values.assigneeId} onChange={(event) => set({ assigneeId: event.target.value })} data-new-item-assignee="">
            <option value="">{t('specs.workItems.unassigned')}</option>
            {people.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.members.unnamed')}</option>)}
          </select>
        </Labelled>
      </div>
      <Labelled id={`${id}-purpose`} label={t('specs.workItems.new.purpose')} hint={t('specs.workItems.new.purposeHint')}>
        <textarea id={`${id}-purpose`} aria-describedby={`${id}-purpose-hint`} className={TEXT_AREA} rows={4} value={values.purpose} onChange={(event) => set({ purpose: event.target.value })} onPaste={pasteMarkdown} data-new-item-purpose="" />
      </Labelled>
      <SpecsProblemNotice problem={problem} />
    </>
  )
}

export interface NewWorkItemDialogProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  features: readonly ItemFeature[]
  assignees: readonly ProjectPerson[]
  /** What is known already of the item. */
  first?: Partial<NewItemValues>
  onClose(): void
  /** What happens with the new item; its page opens when nothing is said here. */
  onCreated?(item: WorkItemDetail): void
}

export function NewWorkItemDialog({ org, project, client, features, assignees, first, onClose, onCreated }: NewWorkItemDialogProps) {
  const { t } = useTranslation()
  const { session } = useSession()
  const part = onPartsOnly(project)
  const [values, setValues] = useState<NewItemValues>(() => ({ ...firstValues(part, features), ...first }))
  const product = useProductFeatures(client, org.orgId, project.id, part)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<WorkItemProblem | null>(null)
  const submitter = useMemo(
    () => new Submitter<CreateWorkItemBody, WorkItemDetail>((body, idempotencyKey) => client.call('specs.workItems.create', { params: { orgId: org.orgId, projectId: project.id }, body }, { idempotencyKey })),
    [client, org.orgId, project.id],
  )
  const ready = values.title.trim() !== ''

  async function create() {
    if (submitter.busy || !ready) return
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit(newItemBody(values))
    if (outcome.kind === 'done') {
      onClose()
      if (onCreated) onCreated(outcome.value)
      else navigateShell(workItemPath(org.slug, project.key, outcome.value.key))
    } else if (outcome.kind === 'failed') {
      setProblem(workItemProblem(outcome.error))
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="new-work-item"
      wide
      busy={busy}
      title={t('specs.workItems.new.title')}
      description={<p>{t('specs.workItems.new.description')}</p>}
      onClose={onClose}
      onSubmit={() => void create()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !ready} aria-disabled={busy || !ready} data-new-item-create="">{busy ? t('specs.workItems.new.creating') : t('specs.workItems.new.create')}</PrimaryButton>
        </>
      }
    >
      <NewItemForm
        values={values}
        features={features}
        product={product}
        rule={values.documentId && (
          <RuleOfFeature
            key={values.documentId}
            client={client}
            orgId={org.orgId}
            projectId={project.id}
            documentId={values.documentId}
            value={values.rule ?? ''}
            onChange={(rule) => setValues((now) => ({ ...now, rule }))}
          />
        )}
        assignees={assignees}
        me={session?.user.id ?? ''}
        part={part}
        problem={problem}
        onChange={setValues}
      />
    </SettingsDialog>
  )
}

/** Somebody with a role on parts of the project makes items for the features of those parts only. */
export const mayMakeWorkItem = (project: SpecProjectDetail, features: readonly ItemFeature[]): boolean => projectAllows(project, 'workItem.write') && !(onPartsOnly(project) && features.length === 0)

/** Beside a project's work items, for people who may change them. */
export function NewWorkItemButton({ org, project, client, features, assignees }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; features: readonly ItemFeature[]; assignees: readonly ProjectPerson[] }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  if (!mayMakeWorkItem(project, features)) return null
  return (
    <>
      <PrimaryButton className="h-9 gap-2 !px-3 text-label-sm" onClick={() => setOpen(true)} data-new-item-open="">
        <ListPlus aria-hidden="true" className="size-4 shrink-0" />
        {t('specs.workItems.new.title')}
      </PrimaryButton>
      {open && <NewWorkItemDialog org={org} project={project} client={client} features={features} assignees={assignees} onClose={() => setOpen(false)} />}
    </>
  )
}
