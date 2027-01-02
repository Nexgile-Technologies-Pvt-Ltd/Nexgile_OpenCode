/**
 * **Ask another project** (SGN-5): a button and the dialog it opens. From a work item or a spec the request is for that
 * one; from the list the person names the work item that waits. Projects are found by their name, and only those that
 * take requests are offered. Sending opens the request, or stays on the page that asked. The same fields change a
 * request that is sent already (`EditRequestDialog`).
 */
import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Forward } from 'lucide-react'
import { PROJECT_REQUEST_LIMITS, type CreateProjectRequestBody, type ProjectRequest, type ProjectRequestTargets, type SpecProjectDetail, type UpdateProjectRequestBody } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useWayFromHere } from '../../shell/router'
import { namesApart, withNames } from '../by-name'
import { SpecsProblemNotice } from '../components/parts'
import { BothChanged } from '../components/SavedMeanwhile'
import { useLiveForm } from '../edit-version'
import { useInDocumentMenu } from '../editor/document-menu'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectRequestPath } from '../paths'
import { projectAllows } from '../permissions'
import { Submitter } from '../submission'
import { dayWords } from '../urgent/model'
import { FIELD, Labelled, TEXT_AREA } from '../urgent/parts'
import { askBodyOf, editBodyOf, missingOf, requestProblem, todayOf, type AskValues, type RequestProblem } from './model'
import { useRun } from './parts'

/** What a request is for, when the page it is sent from knows. */
export type RequestSubject = { kind: 'item'; id: string; key: string } | { kind: 'spec'; id: string; title: string }

const TITLE_CHARS = PROJECT_REQUEST_LIMITS.titleChars
/** While typing the name of a project, the list is read again this long after the last key. */
const SEARCH_MS = 250

const FIELD_KEYS = {
  toProject: 'specs.projectRequests.field.toProject',
  title: 'specs.projectRequests.field.title',
  need: 'specs.projectRequests.field.need',
  neededBy: 'specs.projectRequests.field.neededBy',
  item: 'specs.projectRequests.field.item',
} as const

type Texts = Pick<AskValues, 'title' | 'need' | 'neededBy'>

/** What is needed and until when: the fields of a new request and of one that is changed. */
export function RequestFields({ values, today, disabled, onChange }: { values: Texts; today: string; disabled: boolean; onChange(change: Partial<Texts>): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <>
      <TextField id={`${id}-title`} label={t('specs.projectRequests.field.title')} value={values.title} maxLength={TITLE_CHARS} autoComplete="off" disabled={disabled} placeholder={t('specs.projectRequests.ask.titleExample')} onChange={event => onChange({ title: event.target.value.replace(/[\r\n]+/g, ' ') })} data-request-title="" />
      <Labelled id={`${id}-need`} label={t('specs.projectRequests.field.need')} hint={t('specs.projectRequests.ask.needHint')}>
        <textarea id={`${id}-need`} className={TEXT_AREA} rows={5} maxLength={PROJECT_REQUEST_LIMITS.needBytes} value={values.need} disabled={disabled} aria-describedby={`${id}-need-hint`} onChange={event => onChange({ need: event.target.value })} data-request-need="" />
      </Labelled>
      <Labelled id={`${id}-by`} label={t('specs.projectRequests.field.neededBy')}>
        <input id={`${id}-by`} type="date" className={`${FIELD} max-w-48`} value={values.neededBy} min={today} disabled={disabled} onChange={event => onChange({ neededBy: event.target.value })} data-request-needed-by="" />
      </Labelled>
    </>
  )
}

export interface AskFormProps {
  values: AskValues
  subject: RequestSubject | null
  /** The projects that match; null until they are read. */
  targets: ProjectRequestTargets | null
  /** The words the projects are searched by. */
  search: string
  /** More projects than the list shows: the search shows. */
  searchable: boolean
  projectKey: string
  today: string
  busy: boolean
  problem: RequestProblem | null
  /** What Send was pressed without. */
  missing?: ReturnType<typeof missingOf>
  onChange(change: Partial<AskValues>): void
  onSearch(search: string): void
}

export function AskForm({ values, subject, targets, search, searchable, projectKey, today, busy, problem, missing = [], onChange, onSearch }: AskFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const none = targets !== null && targets.items.length === 0
  return (
    <>
      {searchable && <TextField id={`${id}-search`} type="search" label={t('specs.projectRequests.ask.search')} value={search} maxLength={120} autoComplete="off" disabled={busy} onChange={event => onSearch(event.target.value)} data-request-project-search="" />}
      <Labelled id={`${id}-to`} label={t('specs.projectRequests.field.toProject')} hint={none ? t(search.trim() ? 'specs.projectRequests.ask.noMatch' : 'specs.projectRequests.ask.noProjects') : targets?.more ? t('specs.projectRequests.ask.moreProjects') : undefined}>
        <select id={`${id}-to`} className={FIELD} value={values.toProjectId} disabled={busy || targets === null || none} aria-describedby={none || targets?.more ? `${id}-to-hint` : undefined} onChange={event => onChange({ toProjectId: event.target.value })} data-request-to="">
          <option value="">{targets === null ? t('specs.projectRequests.list.loading') : t('specs.projectRequests.ask.choose')}</option>
          {targets && withNames(targets.items, namesApart(targets.items, p => p.name, p => p.key ?? '')).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Labelled>
      {/* the hint comes with the projects */}
      {targets === null && !problem && <div data-answer-waits="" />}
      <RequestFields values={values} today={today} disabled={busy} onChange={onChange} />
      {subject === null && (
        <TextField id={`${id}-item`} label={t('specs.projectRequests.field.item')} className="max-w-48 font-mono" value={values.item} maxLength={16} autoComplete="off" spellCheck={false} placeholder={`${projectKey}-1`} disabled={busy} hint={t('specs.projectRequests.ask.itemHint')} onChange={event => onChange({ item: event.target.value })} data-request-item="" />
      )}
      {subject && <p className="text-label-sm text-foreground/70 wrap-anywhere" data-request-subject={subject.kind}>{subject.kind === 'item' ? t('specs.projectRequests.ask.forItem', { key: subject.key }) : t('specs.projectRequests.ask.forSpec', { title: subject.title })}</p>}
      {missing.length > 0 && <Notice>{t('specs.projectRequests.ask.missing', { fields: formatList(missing.map(field => `“${t(FIELD_KEYS[field])}”`)) })}</Notice>}
      <SpecsProblemNotice problem={problem} />
    </>
  )
}

/** The projects that take requests, for the words typed so far. */
function useTargets(client: SpecsClient, orgId: string, projectId: string, search: string): { targets: ProjectRequestTargets | null; searchable: boolean; problem: RequestProblem | null } {
  const [targets, setTargets] = useState<ProjectRequestTargets | null>(null)
  const [searchable, setSearchable] = useState(false)
  const [problem, setProblem] = useState<RequestProblem | null>(null)
  const q = search.trim()
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      client.call('specs.projectRequests.targets', { params: { orgId, projectId }, query: q ? { q } : {} }).then(
        value => {
          if (!live) return
          setProblem(null)
          setTargets(value)
          if (value.more) setSearchable(true)
        },
        error => live && setProblem(requestProblem(error)),
      )
    }, q ? SEARCH_MS : 0)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [client, orgId, projectId, q])
  return { targets, searchable, problem }
}

export function AskProjectDialog({ org, project, client, subject, onClose, onSent }: { org: CurrentOrg; project: Pick<SpecProjectDetail, 'id' | 'key'>; client: SpecsClient; subject: RequestSubject | null; onClose(): void; onSent(request: ProjectRequest): void }) {
  const { t } = useTranslation()
  const [values, setValues] = useState<AskValues>({ toProjectId: '', title: '', need: '', neededBy: '', item: '' })
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<RequestProblem | null>(null)
  const { targets, searchable, problem: unread } = useTargets(client, org.orgId, project.id, search)
  const submitter = useMemo(
    () => new Submitter<CreateProjectRequestBody, ProjectRequest>((body, idempotencyKey) => client.call('specs.projectRequests.create', { params: { orgId: org.orgId, projectId: project.id }, body }, { idempotencyKey })),
    [client, org.orgId, project.id],
  )
  // a project the search no longer lists is not sent unseen
  const listed = targets?.items.some(p => p.id === values.toProjectId) ?? false
  const chosen = { ...values, toProjectId: listed ? values.toProjectId : '' }
  const about = subject && (subject.kind === 'item' ? { item: subject.id } : { specId: subject.id })
  const body = askBodyOf(chosen, about)
  // said once Send was pressed, and gone field by field as the person fills them in
  const [pressed, setPressed] = useState(false)

  // what was refused is said until the person changes something
  const change = (next: Partial<AskValues>) => {
    setProblem(null)
    setValues(v => ({ ...v, ...next }))
  }

  async function send() {
    if (submitter.busy) return
    if (!body) return setPressed(true)
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit(body)
    if (outcome.kind === 'done') return onSent(outcome.value)
    if (outcome.kind === 'failed') {
      setProblem(requestProblem(outcome.error))
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="ask-project"
      wide
      busy={busy}
      title={t('specs.projectRequests.ask.title')}
      description={<p>{t('specs.projectRequests.ask.description')}</p>}
      onClose={onClose}
      onSubmit={() => void send()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-request-send="">{busy ? t('specs.projectRequests.ask.sending') : t('specs.projectRequests.ask.send')}</PrimaryButton>
        </>
      }
    >
      <AskForm values={chosen} subject={subject} targets={targets} search={search} searchable={searchable} projectKey={project.key} today={todayOf(serverNow())} busy={busy} problem={problem ?? unread} missing={pressed ? missingOf(chosen, about) : []} onChange={change} onSearch={setSearch} />
    </SettingsDialog>
  )
}

/** The button with its dialog, for people who may change work items, while `specs.project_requests` is on. */
export function AskProjectButton({ org, project, client, subject, className = '', onSent }: { org: CurrentOrg; project: Pick<SpecProjectDetail, 'id' | 'key' | 'allowed'>; client: SpecsClient; subject: RequestSubject | null; className?: string; onSent?(request: ProjectRequest): void }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const on = useFlag('specs.project_requests', org.orgId)
  const [open, setOpen] = useState(false)
  const mayAsk = on && projectAllows(project, 'workItem.write')
  const isInMenu = useInDocumentMenu('ask-project', [
    mayAsk && { id: 'ask-project', group: 'work', order: 120, icon: Forward, label: t('specs.projectRequests.ask.title'), data: { 'data-request-ask': '' }, onSelect: () => setOpen(true) },
  ])
  if (!mayAsk) return null
  return (
    <>
      {!isInMenu && (
        <SecondaryButton className={`gap-2 ${className}`} onClick={() => setOpen(true)} data-request-ask="">
          <Forward aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          {t('specs.projectRequests.ask.title')}
        </SecondaryButton>
      )}
      {open && (
        <AskProjectDialog
          org={org}
          project={project}
          client={client}
          subject={subject}
          onClose={() => setOpen(false)}
          onSent={request => {
            setOpen(false)
            if (onSent) onSent(request)
            else leadOn(projectRequestPath(org.slug, project.key, request.id))
          }}
        />
      )}
    </>
  )
}

export function EditRequestDialog({ request, today, onSave, onClose }: { request: ProjectRequest; today: string; onSave(change: Omit<UpdateProjectRequestBody, 'version'>): Promise<void>; onClose(): void }) {
  const { t, i18n } = useTranslation()
  const { values, set, theirs } = useLiveForm<ProjectRequest, Texts>(request, ({ title, need, neededBy }) => ({ title, need, neededBy }))
  const { busy, problem, run } = useRun()
  const change = editBodyOf(request, values)
  return (
    <SettingsDialog
      name="request-edit"
      wide
      busy={busy}
      title={t('specs.projectRequests.edit.title')}
      description={<p>{t(request.state === 'accepted' ? 'specs.projectRequests.edit.accepted' : 'specs.projectRequests.edit.description')}</p>}
      onClose={onClose}
      onSubmit={() => change && run(() => onSave(change))}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !change} aria-disabled={busy || !change} data-request-save="">{busy ? t('specs.projectRequests.saving') : t('specs.projectRequests.edit.save')}</PrimaryButton>
        </>
      }
    >
      <RequestFields values={values} today={today < request.neededBy ? today : request.neededBy} disabled={busy} onChange={set} />
      <BothChanged
        fields={[
          theirs.title !== undefined && [t('specs.projectRequests.field.title'), theirs.title],
          theirs.need !== undefined && [t('specs.projectRequests.field.need'), theirs.need],
          theirs.neededBy !== undefined && [t('specs.projectRequests.field.neededBy'), dayWords(theirs.neededBy, i18n.language)],
        ]}
      />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
