/**
 * One change request, `/o/:orgSlug/specs/:projectKey/changes/CR-:number`, and the form of a new one, `…/changes/new`
 * (SCP-3).
 *
 * - **A draft** is its form, with what it touches worked out below it. Whoever may edit the project's documents writes,
 *   sends and deletes it.
 * - **A sent one** is read: what it asks, what it touched when it was sent (and that this is other now, when it is), who
 *   has decided and who is asked next. The people whose turn it is decide; to change it, it is taken back.
 * - **A decided one** never changes. An accepted one names the phases that were opened for it, until its change is made;
 *   a copy asks again.
 *
 * The buttons follow the API's `allowed`; each change sends the version the page shows. The page is read again when
 * somebody changes the request.
 */
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { SPECS_SECTION as BOX } from '../components/specs-styles'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { GitPullRequestArrow } from 'lucide-react'
import { changeRequestKey, createIdempotencyKey, type ChangeEffectNow, type ChangeRequest, type ChangeRequestDetail, type CreateChangeRequestBody, type OpenPointDocument, type SpecProjectDetail } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { useFlag } from '../../shell/flags'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { nameOf } from '../approvals/model'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { dayWords } from '../deputies/model'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { OwnInBar } from '../components/FrameBar'
import { useDocumentNames } from '../hooks/useDocumentNames'
import { useNewScreens } from '../hooks/useNewScreens'
import { useOneAction } from '../hooks/useOneAction'
import { useUnsaved } from '../hooks/useUnsaved'
import { localDay } from '../migration/model'
import { WithProject } from '../pages/ProjectHomePage'
import { changePath, changesPath, specPath } from '../paths'
import { Fact } from '../releases/parts'
import { shortened } from '../sources/model'
import { Submitter } from '../submission'
import { useVersionTimes } from '../versions/parts'
import { useChangeInBar } from './ChangeBar'
import { DecideDialog, SendDialog } from './dialogs'
import {
  aboutOf,
  changedValues,
  changeProblem,
  documentTitle,
  EMPTY_FORM,
  faultsOf,
  fieldOfNeed,
  firstOf,
  followed,
  formOf,
  NEED_KEYS,
  phaseFiles,
  shownState,
  valuesOf,
  type About,
  type ChangeProblem,
  type Field,
  type RequestForm,
} from './model'
import { ChangedWords, ChangeStateBadge, CostFacts, EffectView, LINK, VerdictList, Words, type ChangesClient, type Place } from './parts'
import type { Documents } from './PlacesField'
import { focusField, RequestFields } from './RequestFields'

const byId = (documents: readonly OpenPointDocument[]): Documents => new Map(documents.map((d) => [d.id, d]))

interface Ids {
  orgId: string
  projectId: string
}

/** The form's own state: what the person wrote, over what is stored. */
function useForm(base: RequestForm, stored: Documents) {
  const [form, setForm] = useState(base)
  const [more, setMore] = useState<readonly OpenPointDocument[]>([])
  const [tried, setTried] = useState(false)
  const last = useRef(base)
  useEffect(() => {
    const before = last.current
    if (before === base) return
    last.current = base
    setForm((f) => followed(f, before, base))
  }, [base])
  const documents = useMemo(() => new Map([...stored, ...byId(more)]), [stored, more])
  const faults = faultsOf(form, localDay())
  const change = (next: Partial<RequestForm>, found: readonly OpenPointDocument[] = []) => {
    if (found.length > 0) setMore((m) => [...m, ...found])
    setForm((f) => ({ ...f, ...next }))
  }
  /** False, with the first wrong field focused, while something is wrong. */
  const check = (): boolean => {
    setTried(true)
    const first = firstOf(Object.keys(faults) as Field[])
    if (first) focusField(first)
    return first === null
  }
  return { form, documents, faults: tried ? faults : {}, change, check }
}

// ---- a new one ----

/** What the address asks the form to start with. A document or suggestion that is gone is left out. */
async function startOf(client: ChangesClient, { orgId, projectId }: Ids, about: About): Promise<{ form: RequestForm; documents: OpenPointDocument[] }> {
  const documents = new Map<string, OpenPointDocument>()
  const documentOf = async (documentId: string) => {
    const known = documents.get(documentId)
    if (known) return known
    const found = (await client.call('specs.changeRequests.places', { params: { orgId, projectId }, query: { documentId } })).documents[0]?.document
    if (found) documents.set(documentId, found)
    return found
  }
  const form = { ...EMPTY_FORM }
  if (about.spec) {
    const spec = await client.call('specs.specs.get', { params: { orgId, specId: about.spec.id } })
    const id = spec.documents.find((d) => d.kind === about.spec!.phase)?.id
    if (id && (await documentOf(id))) form.places = [{ documentId: id, anchor: null, change: 'changed', words: null, text: null }]
  }
  const suggestions = [
    ...(await Promise.allSettled(about.suggestionIds.map((suggestionId) => client.call('specs.suggestions.get', { params: { orgId, suggestionId } })))).flatMap((r) => (r.status === 'fulfilled' ? [r.value] : [])),
    ...(about.documentId ? (await client.call('specs.suggestions.list', { params: { orgId, documentId: about.documentId }, query: { status: 'pending', limit: 200 } })).items : []),
  ].filter((s) => s.status === 'pending' && s.projectId === projectId)
  for (const id of new Set(suggestions.map((s) => s.documentId))) await documentOf(id)
  form.suggestions = suggestions.filter((s) => documents.has(s.documentId)).map((s) => ({ id: s.id, documentId: s.documentId, before: shortened(s.beforeText, 200), after: shortened(s.afterText, 200) }))
  return { form, documents: [...documents.values()] }
}

function NewRequest({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: ChangesClient }) {
  const { t } = useTranslation()
  const isNew = useNewScreens()
  const on = useFlag('specs.change_requests', org.orgId)
  const mayWrite = project.allowed.includes('document.edit')
  const [about] = useState(() => aboutOf(typeof window === 'undefined' ? '' : window.location.search))
  const isEmpty = about.spec === null && about.suggestionIds.length === 0 && about.documentId === null
  const [start, setStart] = useState<Awaited<ReturnType<typeof startOf>> | null>(isEmpty ? { form: EMPTY_FORM, documents: [] } : null)
  const ids = { orgId: org.orgId, projectId: project.id }
  useEffect(() => {
    if (start !== null || !mayWrite || !on) return
    let live = true
    startOf(client, { orgId: org.orgId, projectId: project.id }, about).then(
      (found) => live && setStart(found),
      // the form without them is still a form
      () => live && setStart({ form: EMPTY_FORM, documents: [] }),
    )
    return () => {
      live = false
    }
  }, [about, client, mayWrite, on, org.orgId, project.id, start])
  return (
    <Frame
      org={org}
      project={project}
      title={t('specs.changes.new')}
      own={{ entries: [{ id: 'requests', label: t('specs.changes.back'), icon: GitPullRequestArrow, href: changesPath(org.slug, project.key), data: { 'data-changes-back': '' } }] }}
    >
      {!isNew && <h2 className="text-xl font-semibold tracking-tight">{t('specs.changes.new')}</h2>}
      {!mayWrite || !on ? (
        <SpecsProblemNotice problem={{ key: on ? 'specs.project.errors.forbidden' : 'specs.changes.errors.off' }} />
      ) : start === null ? (
        <SkeletonRows rows={4} label={t('specs.changes.loading')} />
      ) : (
        <NewForm ids={ids} client={client} start={start} onMade={(number) => navigateShell(changePath(org.slug, project.key, number), { replace: true })} onCancel={() => navigateShell(changesPath(org.slug, project.key))} />
      )}
    </Frame>
  )
}

function NewForm({ ids, client, start, onMade, onCancel }: { ids: Ids; client: ChangesClient; start: { form: RequestForm; documents: OpenPointDocument[] }; onMade(number: number): void; onCancel(): void }) {
  const { t } = useTranslation()
  const stored = useMemo(() => byId(start.documents), [start])
  const { form, documents, faults, change, check } = useForm(start.form, stored)
  const { busy, problem, run } = useOneAction(changeProblem)
  const submitter = useRef<Submitter<CreateChangeRequestBody, ChangeRequestDetail> | null>(null)
  submitter.current ??= new Submitter((body, idempotencyKey) => client.call('specs.changeRequests.create', { params: ids, body }, { idempotencyKey }), createIdempotencyKey)
  useUnsaved(!busy && changedValues(EMPTY_FORM, form) !== null)
  return (
    <form
      noValidate
      className="flex min-w-0 flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault()
        if (!check()) return
        void run(async () => {
          const outcome = await submitter.current!.submit(valuesOf(form))
          if (outcome.kind === 'failed') throw outcome.error
          if (outcome.kind === 'done') onMade(outcome.value.request.number)
        })
      }}
      data-change-new=""
    >
      <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.changes.form.intro')}</p>
      <RequestFields {...ids} client={client} form={form} documents={documents} release={null} faults={faults} busy={busy} onChange={change} />
      <SpecsProblemNotice problem={problem} />
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-change-save="">{t(busy ? 'specs.changes.saving' : 'specs.changes.form.save')}</PrimaryButton>
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

// ---- one that is there ----

/** `title` and `own`: what the bar of the new screens says; without them there is nothing to name yet. */
function Frame({ org, project, title, own, children }: { org: CurrentOrg; project: SpecProjectDetail; title?: string; own?: OwnInBar; children: ReactNode }) {
  const { t } = useTranslation()
  const isNew = useNewScreens()
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="changes" title={isNew ? title : undefined} own={own}>
      <div className={`flex min-w-0 flex-col ${isNew ? 'gap-3' : 'gap-5'}`}>
        {!(isNew && own) && <ShellLink href={changesPath(org.slug, project.key)} className="w-fit text-label-sm underline underline-offset-2" data-changes-back="">{t('specs.changes.back')}</ShellLink>}
        {children}
      </div>
    </ProjectFrame>
  )
}

export type EffectState = { status: 'loading' } | { status: 'ready'; value: ChangeEffectNow } | { status: 'error'; error: unknown }

function EffectBox({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={BOX} aria-label={title} data-change-effect-box="">
      <h3 className="text-label font-semibold">{title}</h3>
      {children}
    </section>
  )
}

/** The effect as it is now, or that it is on its way. */
function EffectNow({ effect, at, onRetry }: { effect: EffectState; at: Place; onRetry(): void }) {
  const { t } = useTranslation()
  if (effect.status === 'loading') return <SkeletonRows rows={2} label={t('specs.changes.effect.loading')} />
  if (effect.status === 'error') return <SpecsProblemNotice problem={changeProblem(effect.error)} onRetry={onRetry} />
  return <EffectView effect={effect.value.effect} at={at} />
}

interface DraftProps {
  ids: Ids
  client: ChangesClient
  detail: ChangeRequestDetail
  effect: EffectState
  at: Place
  onSave(values: NonNullable<ReturnType<typeof changedValues>>): Promise<ChangeRequestDetail>
  onSend(): void
  onDelete(): void
  onRetryEffect(): void
}

/** A draft, for who may write it; everybody else reads it (`RequestView`). */
function Draft({ ids, client, detail, effect, at, onSave, onSend, onDelete, onRetryEffect }: DraftProps) {
  const { t } = useTranslation()
  const { request, missing } = detail
  const worked = effect.status === 'ready' ? effect.value.effect : null
  const base = useMemo(() => formOf(request, worked), [request, worked])
  const stored = useMemo(() => byId(request.documents), [request.documents])
  const { form, documents, faults, change, check } = useForm(base, stored)
  const { busy, problem, run } = useOneAction(changeProblem)
  const values = changedValues(base, form)
  const touches = values !== null && ('places' in values || 'suggestionIds' in values || 'releaseId' in values)
  useUnsaved(values !== null)

  const send = () => {
    if (!check()) return
    void run(async () => {
      const now = values === null ? detail : await onSave(values)
      const first = firstOf(now.missing.map(fieldOfNeed))
      if (first) return focusField(first)
      onSend()
    })
  }
  return (
    <form
      noValidate
      className="flex min-w-0 flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault()
        if (check() && values !== null) void run(async () => void (await onSave(values)))
      }}
      data-change-draft=""
    >
      <RequestFields {...ids} client={client} form={form} documents={documents} release={request.release} faults={faults} busy={busy} onChange={change} />
      <EffectBox title={t('specs.changes.effect.title')}>
        {touches && <p className="text-label-sm text-foreground/70" data-effect-old="">{t('specs.changes.effect.unsaved')}</p>}
        <EffectNow effect={effect} at={at} onRetry={onRetryEffect} />
      </EffectBox>
      <SpecsProblemNotice problem={problem} />
      <div className="flex min-w-0 flex-col gap-3">
        {missing.length > 0 && <p id="change-request-missing" className="text-label-sm" data-change-missing={missing.join(' ')}>{t('specs.changes.form.missing', { list: missing.map((n) => t(NEED_KEYS[n])).join(', ') })}</p>}
        <div className="flex flex-wrap gap-2">
          <PrimaryButton onClick={send} disabled={busy} aria-disabled={busy} aria-describedby={missing.length > 0 ? 'change-request-missing' : undefined} data-change-action="send">{t('specs.changes.send.open')}</PrimaryButton>
          <SecondaryButton type="submit" disabled={busy || values === null} aria-disabled={busy || values === null} data-change-save="">{t(busy ? 'specs.changes.saving' : 'specs.changes.form.save')}</SecondaryButton>
          <DangerButton onClick={onDelete} disabled={busy} data-change-action="delete">{t('specs.changes.delete.open')}</DangerButton>
        </div>
      </div>
    </form>
  )
}

export interface RequestViewProps {
  detail: ChangeRequestDetail
  /** Of a draft and of one that waits: as it is now. */
  effect: EffectState | null
  at: NonNullable<Place>
  onRetryEffect(): void
}

/** A request to read: one that was sent, of which nothing is written here any more, or somebody else's draft. */
export function RequestView({ detail, effect, at, onRetryEffect }: RequestViewProps) {
  const { t } = useTranslation()
  const documentName = useDocumentNames()
  const { dateTime } = useVersionTimes()
  const { request: r } = detail
  const documents = byId(r.documents)
  const unnamed = t('specs.members.unnamed')
  const draft = r.state === 'draft'
  const differs = !draft && effect?.status === 'ready' && effect.value.differs
  const waiting = r.steps.filter((s) => s.state === 'open')
  const accepted = r.state === 'decided' && r.decision === 'accepted'
  return (
    <div className="flex min-w-0 flex-col gap-5" data-change-read="">
      {(r.verdicts.length > 0 || r.state === 'in_review') && (
        <section className={BOX} aria-label={t('specs.changes.verdict.title')}>
          <h3 className="text-label font-semibold">{t('specs.changes.verdict.title')}</h3>
          {r.state === 'in_review' && (
            <p className="min-w-0 text-label-sm wrap-anywhere" dir="auto" data-change-waits="">
              {r.outside
                ? t('specs.changes.verdict.waitsOutside', { name: t('specs.guests.nameWithMark', { name: r.outside.name ?? unnamed, domain: r.outside.domain }) })
                : waiting.some((s) => s.name !== null)
                  ? t('specs.changes.verdict.waitsSteps', { steps: waiting.map((s) => t('specs.changes.verdict.step', { step: s.name ?? '', done: s.count, required: s.required })).join(', ') })
                  : t('specs.changes.verdict.waits', { done: waiting[0]?.count ?? 0, count: waiting[0]?.required ?? 1 })}
            </p>
          )}
          {r.verdicts.length > 0 && <VerdictList verdicts={r.verdicts} />}
        </section>
      )}
      {(accepted || r.state === 'done') && (
        <section className={BOX} aria-label={t('specs.changes.made.title')} data-change-made={r.reopens.length}>
          <h3 className="text-label font-semibold">{t('specs.changes.made.title')}</h3>
          {accepted && <p className="text-label-sm text-foreground/70">{t('specs.changes.made.how')}</p>}
          <ul className="flex min-w-0 flex-col gap-1.5 text-label-sm">
            {(r.effect?.specs ?? []).filter((s) => s.phases.length > 0 && !r.reopens.some((o) => o.specId === s.id)).map((s) => (
              <li key={s.id} className="min-w-0 wrap-anywhere" data-change-to-reopen={s.slug}>
                <ShellLink href={specPath(at.orgSlug, at.projectKey, s.slug)} className={LINK}><span dir="auto">{s.title}</span></ShellLink> · {t(accepted ? 'specs.changes.made.toReopen' : 'specs.changes.made.notReopened', { files: phaseFiles(s.phases, documentName) })}
              </li>
            ))}
            {r.reopens.map((o, i) => (
              <li key={i} className="min-w-0 wrap-anywhere" data-change-reopened={o.slug} data-again={o.approvedAgain}>
                <ShellLink href={specPath(at.orgSlug, at.projectKey, o.slug)} className={LINK}><span dir="auto">{o.title}</span></ShellLink> · {t('specs.changes.made.reopened', { file: phaseFiles([o.phase], documentName), name: o.by.name ?? unnamed, time: dateTime(o.at) })} {t(o.approvedAgain ? 'specs.changes.made.approvedAgain' : 'specs.changes.made.notYet')}
              </li>
            ))}
          </ul>
          {r.doneAt && <p className="text-label-sm" data-change-done="">{r.doneBy?.name ? t('specs.changes.made.doneBy', { name: r.doneBy.name, time: dateTime(r.doneAt) }) : t('specs.changes.made.done', { time: dateTime(r.doneAt) })}</p>}
        </section>
      )}
      <section className={BOX} aria-label={t('specs.changes.asked')}>
        <CostFacts request={r}>
          {r.release && <Fact label={t('specs.changes.form.release')}><span dir="auto">{r.release.name}</span></Fact>}
          {r.sentAt && <Fact label={t('specs.changes.sent')}>{r.sentBy?.name ? t('specs.changes.sentBy', { name: r.sentBy.name, time: dateTime(r.sentAt) }) : dateTime(r.sentAt)}</Fact>}
        </CostFacts>
        <Words title={t('specs.changes.form.why')} name="why">{r.why}</Words>
        <Words title={t('specs.changes.form.what')} name="what">{r.what}</Words>
        <Words title={t('specs.changes.form.risk')} name="risk">{r.risk}</Words>
        <ChangedWords places={r.places} suggestions={r.suggestions} documents={documents} />
      </section>
      <EffectBox title={t(draft || r.state === 'in_review' ? 'specs.changes.effect.title' : 'specs.changes.effect.then')}>
        {draft && effect ? <EffectNow effect={effect} at={at} onRetry={onRetryEffect} /> : r.effect ? <EffectView effect={r.effect} at={at} /> : <p className="text-label-sm">{t('specs.changes.effect.none')}</p>}
        {differs && (
          <details className="min-w-0 rounded-md border border-border p-3" data-effect-differs="">
            <summary className="cursor-pointer text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.changes.effect.differs')}</summary>
            <div className="mt-3"><EffectView effect={effect.value.effect} at={at} /></div>
          </details>
        )}
      </EffectBox>
    </div>
  )
}

type Loaded = { status: 'loading' } | { status: 'ready'; detail: ChangeRequestDetail } | { status: 'gone' } | { status: 'error'; error: unknown }
type Dialog = 'send' | 'decide' | 'takeBack' | 'finish' | 'delete'

const WATCHED = new Set(['change_request.changed', 'approval.changed'])

function Request({ org, project, number, client }: { org: CurrentOrg; project: SpecProjectDetail; number: number; client: ChangesClient }) {
  const { t, i18n } = useTranslation()
  const isNew = useNewScreens()
  const { dateTime } = useVersionTimes()
  const [state, setState] = useState<Loaded>({ status: 'loading' })
  const [effect, setEffect] = useState<EffectState>({ status: 'loading' })
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [said, setSaid] = useState('')
  const copy = useOneAction(changeProblem)
  const inBar = useChangeInBar()
  const reads = useRef(0)
  const effects = useRef(0)
  /** A change went through that may take away the button it was made with. */
  const changed = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const ids = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const params = useMemo(() => ({ ...ids, number }), [ids, number])
  const at = { orgSlug: org.slug, projectKey: project.key }

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++reads.current
      try {
        const detail = await client.call('specs.changeRequests.get', { params })
        if (mine === reads.current) setState({ status: 'ready', detail })
      } catch (error) {
        if (mine !== reads.current) return
        const found = changeProblem(error)
        if (found.gone || found.notAllowed) setState({ status: 'gone' })
        // a quiet read that failed leaves the page as it is
        else if (!quiet) setState({ status: 'error', error })
      }
    },
    [client, params],
  )
  const loadEffect = useCallback(async () => {
    const mine = ++effects.current
    try {
      const value = await client.call('specs.changeRequests.effect', { params })
      if (mine === effects.current) setEffect({ status: 'ready', value })
    } catch (error) {
      if (mine === effects.current) setEffect((now) => (now.status === 'ready' ? now : { status: 'error', error }))
    }
  }, [client, params])
  useEffect(() => {
    void load(false)
    return () => {
      reads.current += 1
      effects.current += 1
    }
  }, [load])
  const request = state.status === 'ready' ? state.detail.request : null
  const lives = request?.state === 'draft' || request?.state === 'in_review'
  const version = request?.version
  // a draft's effect follows what is stored; that of a sent one says whether it is other now
  useEffect(() => {
    if (lives) void loadEffect()
  }, [lives, version, loadEffect])
  useProjectEventsOf(org.orgId, project.id, (event) => WATCHED.has(event.type), () => void load(true))
  useEffect(() => {
    if (!changed.current || dialog !== null) return
    changed.current = false
    if (isFocusLost()) (heading.current ?? document.querySelector<HTMLElement>('h1[data-names-page]'))?.focus()
  })

  /** What a write answered is newer than any read on its way. */
  const show = (detail: ChangeRequestDetail) => {
    reads.current += 1
    setState({ status: 'ready', detail })
  }
  /** Throws what the server refused, after the page began to read what is there now. */
  async function change(send: () => Promise<ChangeRequestDetail>, words: string): Promise<ChangeRequestDetail> {
    try {
      const detail = await send()
      show(detail)
      setSaid(words)
      return detail
    } catch (error) {
      const { stale, gone } = changeProblem(error)
      if (stale || gone) void load(true)
      throw error
    }
  }
  const done = () => {
    changed.current = true
    setDialog(null)
  }
  const close = () => setDialog(null)
  // The button saves first and is off meanwhile, so the dialog cannot know that it was the one that opened it.
  const closeSend = () => {
    close()
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-change-action="send"]')?.focus())
  }
  const describe = (error: unknown): Pick<ChangeProblem, 'key' | 'values'> => {
    const { key, values } = changeProblem(error)
    return { key, ...(values ? { values } : {}) }
  }

  useShownAs(state.status === 'ready' ? state.detail.request.title : null)
  if (state.status === 'gone') return <NotFoundPage />
  if (state.status !== 'ready')
    return (
      <Frame org={org} project={project}>
        {state.status === 'loading' ? <SkeletonRows rows={4} label={t('specs.changes.loading')} /> : <SpecsProblemNotice problem={changeProblem(state.error)} onRetry={() => { setState({ status: 'loading' }); void load(false) }} />}
      </Frame>
    )
  const { detail } = state
  const r = detail.request
  // a deputy reads for whom the request waits (SGN-8)
  const away = detail.standsInFor && { name: nameOf(detail.standsInFor.displayName, t('specs.approvals.someone')), until: detail.standsInFor.until }
  const may = (action: ChangeRequestDetail['allowed'][number]) => detail.allowed.includes(action)
  const copyIt = () => {
    const idempotencyKey = createIdempotencyKey()
    void copy.run(async () => {
      const made = await client.call('specs.changeRequests.copy', { params }, { idempotencyKey })
      navigateShell(changePath(org.slug, project.key, made.request.number))
    })
  }
  const decide = away ? t('specs.deputies.decide.open', { name: away.name }) : t('specs.changes.decide.open')
  const copiedFrom = r.copiedFrom && <span className="text-foreground/70">{t('specs.changes.copiedFrom')} <ShellLink href={changePath(org.slug, project.key, r.copiedFrom.number)} className={LINK}>{r.copiedFrom.key}</ShellLink></span>
  const turn = r.myTurn && (
    <p className="text-label-sm font-medium" dir="auto" data-change-my-turn="">
      {away ? t('specs.deputies.decide.turn', { name: away.name, until: dayWords(away.until, i18n.language || 'en') }) : t('specs.changes.myTurn')}
    </p>
  )
  return (
    <Frame org={org} project={project} title={r.title} own={inBar(r, { listHref: changesPath(org.slug, project.key), decide, may, copying: copy.busy, onOpen: setDialog, onCopy: copyIt })}>
      <div className={`flex min-w-0 flex-col ${isNew ? 'gap-3' : 'gap-5'}`} data-change-request={r.key} data-change-request-state={shownState(r)}>
        {isNew ? (
          <>
            {turn}
            {copiedFrom && <p className="text-label-sm">{copiedFrom}</p>}
            <SpecsProblemNotice problem={copy.problem} />
          </>
        ) : (
          <header className="flex min-w-0 flex-col gap-2">
            <p className="flex flex-wrap items-center gap-2 text-label-sm">
              <span className="font-mono">{r.key}</span>
              <ChangeStateBadge state={shownState(r)} />
              {copiedFrom}
            </p>
            <h2 ref={heading} tabIndex={-1} className="min-w-0 text-xl font-semibold tracking-tight wrap-anywhere outline-none" dir="auto" data-change-heading="">{r.title}</h2>
            <p className="text-label-sm text-foreground/70">{t('specs.changes.createdBy', { name: r.createdBy.name ?? t('specs.members.unnamed'), time: dateTime(r.createdAt) })}</p>
            {turn}
            {(may('decide') || may('take_back') || may('finish') || may('copy')) && (
              <div className="flex flex-wrap gap-2" data-change-actions="">
                {may('decide') && <PrimaryButton onClick={() => setDialog('decide')} data-change-action="decide">{decide}</PrimaryButton>}
                {may('take_back') && <SecondaryButton onClick={() => setDialog('takeBack')} data-change-action="take-back">{t('specs.changes.takeBack.open')}</SecondaryButton>}
                {may('finish') && <SecondaryButton onClick={() => setDialog('finish')} data-change-action="finish">{t('specs.changes.finish.open')}</SecondaryButton>}
                {may('copy') && <SecondaryButton onClick={copyIt} disabled={copy.busy} aria-busy={copy.busy} data-change-action="copy">{t('specs.changes.copy')}</SecondaryButton>}
              </div>
            )}
            <SpecsProblemNotice problem={copy.problem} />
          </header>
        )}
        <p role="status" className="sr-only" data-change-said="">{said}</p>
        {r.state === 'draft' && may('edit') ? (
          <Draft
            ids={ids}
            client={client}
            detail={detail}
            effect={effect}
            at={at}
            onSave={(values) => change(() => client.call('specs.changeRequests.update', { params, body: { ...values, version: r.version } }), t('specs.changes.said.saved'))}
            onSend={() => setDialog('send')}
            onDelete={() => setDialog('delete')}
            onRetryEffect={() => void loadEffect()}
          />
        ) : (
          <RequestView detail={detail} effect={lives ? effect : null} at={at} onRetryEffect={() => void loadEffect()} />
        )}
      </div>
      {dialog === 'send' && (
        <SendDialog
          detail={detail}
          onClose={closeSend}
          onSend={async (outsideUserId) => {
            await change(() => client.call('specs.changeRequests.send', { params, body: { version: r.version, outsideUserId } }), t('specs.changes.said.sent'))
            done()
          }}
        />
      )}
      {dialog === 'decide' && (
        <DecideDialog
          requestKey={r.key}
          standsInFor={detail.standsInFor}
          onClose={close}
          onDecide={async (decision, reason) => {
            await change(() => client.call('specs.changeRequests.decide', { params, body: { decision, reason, version: r.version } }), t('specs.changes.said.decided'))
            done()
          }}
        />
      )}
      {dialog === 'takeBack' && (
        <ConfirmDialog
          name="take-back-change-request"
          title={t('specs.changes.takeBack.title', { key: r.key })}
          description={<p>{t(r.verdicts.length > 0 ? 'specs.changes.takeBack.introDecided' : 'specs.changes.takeBack.intro')}</p>}
          confirmLabel={t('specs.changes.takeBack.open')}
          busyLabel={t('specs.changes.saving')}
          describe={describe}
          onClose={close}
          onConfirm={async () => {
            await change(() => client.call('specs.changeRequests.takeBack', { params, body: { version: r.version } }), t('specs.changes.said.takenBack'))
            done()
          }}
        />
      )}
      {dialog === 'finish' && (
        <ConfirmDialog
          name="finish-change-request"
          title={t('specs.changes.finish.title', { key: r.key })}
          description={<p>{t('specs.changes.finish.intro')}</p>}
          confirmLabel={t('specs.changes.finish.open')}
          busyLabel={t('specs.changes.saving')}
          describe={describe}
          onClose={close}
          onConfirm={async () => {
            await change(() => client.call('specs.changeRequests.finish', { params }), t('specs.changes.said.finished'))
            done()
          }}
        />
      )}
      {dialog === 'delete' && (
        <ConfirmDialog
          name="delete-change-request"
          danger
          title={t('specs.changes.delete.title', { key: changeRequestKey(number) })}
          description={<p>{t('specs.changes.delete.intro')}</p>}
          confirmLabel={t('specs.changes.delete.confirm')}
          busyLabel={t('specs.changes.delete.busy')}
          describe={describe}
          onClose={close}
          onConfirm={async () => {
            await client.call('specs.changeRequests.delete', { params })
            navigateShell(changesPath(org.slug, project.key), { replace: true })
          }}
        />
      )}
    </Frame>
  )
}

export default function ChangeRequestPage({ projectKey, number, client = platform }: { projectKey: string; number: number | null; client?: ChangesClient }) {
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project) => (number === null ? <NewRequest key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} /> : <Request key={`${org.orgId}:${project.id}:${number}`} org={org} project={project} number={number} client={client} />)}
    />
  )
}
