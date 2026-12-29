/**
 * Where a spec begins, `/o/:orgSlug/specs/start` (docs/cloud/home.md): one question, and what is there already: only the
 * idea, code, or documents, which the agent reads before it writes. The project is the one the person worked in last, or a
 * new one that only they see; a name, a type and a flow are nobody's first question. The words, the files and the
 * repository of the first page (`home/draft.ts`) are in the box already.
 *
 * The page leads away in the middle, to the Git accounts and to other systems, and what was begun waits (`begun-start.ts`); an AI provider
 * is connected right here (QAL-1).
 *
 * On the new screens the project and what is there already are made ready here, and the project's page **New change** goes on with the
 * words and the files that were read (HLP-2): the agent proposes the page there, and none is made before the person agrees.
 */
import { ArrowRight, Check, LoaderCircle } from 'lucide-react'
import { Suspense, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '@/lib/host-toast'
import { modelConnected, NoModelNote, useMissingModel } from '../../cloud/agents/NoModelNote'
import { lazyPart } from '@nexgile/ui/lazy-part'
import type { ChatRepository } from '../../cloud/agents/repository-search'
import { useChatFiles } from '../../cloud/agents/use-chat-files'
import { formatList } from '../../format'
import { takeDraft } from '../../home/draft'
import { StartLayout } from '../../home/StartLayout'
import { isAboutOldSystem } from '../../home/suggest-product'
import { AskForEditor } from '../../pages/AskForEditor'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { useKnownSession } from '../../shell/session'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { useConnectAi } from '../agent/connect-ai'
import { mayConnect } from '../agent/missing-ai'
import { useNewScreens } from '../hooks/useNewScreens'
import { useSpecsProjects, type SpecsClient } from '../hooks/useSpecsProject'
import { useCanConnectPlaces, usePlacesOffered } from '../knowledge/use-can-connect'
import { useCanConnectSystems, useProjectSystems } from '../knowledge/use-connected-systems'
import { pasteQuestion } from '../markdown-paste'
import { SPEC_DESCRIPTION_MAX } from '../new-spec-form'
import { handOverChange } from '../new-change/hand-over'
import { newSpecPath, oldSystemPath, specPath, specsHomePath, startChangePath } from '../paths'
import { canCreateProject } from '../permissions'
import { PROJECT_NAME_MAX } from '../project-form'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { AlreadyThere, CodeThere, DocumentsThere, mayConnectCode, type Already } from './AlreadyThere'
import { forgetStart, keepStart, readStart } from './begun-start'
import { addDocuments } from './documents'
import { ProjectSpecs } from './ProjectSpecs'
import { SpecStarter, specNameOf, startableProjects, twinOf, type StartedSpec, type StartStep, type Twin } from './start-spec'
import './spec-start.css'

const ChoosePlaceDialog = lazyPart(() => import('../knowledge/ChoosePlaceDialog').then(module => ({ default: module.ChoosePlaceDialog })))

const NEXT = [
  { name: 'specs.start.next.requirements', does: 'specs.start.next.requirementsDoes', person: 'specs.start.next.approves' },
  { name: 'specs.start.next.design', does: 'specs.start.next.designDoes', person: 'specs.start.next.approves' },
  { name: 'specs.start.next.tasks', does: 'specs.start.next.tasksDoes', person: 'specs.start.next.approves' },
  { name: 'specs.start.next.build', does: 'specs.start.next.buildDoes', person: 'specs.start.next.merges' },
] as const

/** So long a file that is missing is told: long enough to read, and gone from the pages that the person goes on to. */
const SAID_MS = 30_000
/** The value of the choice that makes a new project. */
const NEW = ''

export default function SpecStartPage({ client = platform }: { client?: SpecsClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const newScreens = useNewScreens()
  const id = useId()
  const heading = usePageHeadingFocus()
  const { snapshot, store } = useSpecsProjects(org.orgId, client)
  const projects = useMemo(() => startableProjects(snapshot.items), [snapshot.items])
  const mayCreate = canCreateProject(org.role)
  const hasPlaces = usePlacesOffered(org.orgId)
  const mayConnectPlaces = useCanConnectPlaces(org)
  const [isConnected, setConnected] = useState(false)
  /** No agent can write here yet: the button promises no draft, and it is said before the press. */
  const noModel = useMissingModel(org.orgId, true)
  const missingModel = isConnected ? null : noModel
  const starter = useMemo(() => new SpecStarter(client, org.orgId), [client, org.orgId])
  const userId = useKnownSession().session?.user.id ?? ''
  // what comes from the first page is newer than what was begun here
  const [begun] = useState(() => {
    const draft = takeDraft('specs', org.slug)
    if (!draft) return readStart(userId, org.orgId)
    const already: Already[] = [...(draft.repository ? ['code' as const] : []), ...(draft.files?.length ? ['documents' as const] : [])]
    return { text: draft.text, already, repository: draft.repository ?? undefined, chosen: null, name: null, places: [], asked: [], files: draft.files ?? [], lost: [] }
  })
  const [text, setText] = useState(begun?.text ?? '')
  const [already, setAlready] = useState<readonly Already[]>(begun?.already ?? [])
  const [repository, setRepository] = useState<ChatRepository | null | undefined>(begun?.repository)
  const files = useChatFiles(begun?.files ?? [], addDocuments)
  const lost = useMemo(() => (begun?.lost ?? []).filter(name => !files.files.some(file => file.name === name)), [begun, files.files])
  /** HLP-1: the project whose page led here. */
  const cameFrom = new URLSearchParams(useShellSearch()).get('project')
  // null: the person said nothing yet, and the project they came from is taken, or the one with the latest work
  const [chosen, setChosen] = useState<string | null>(cameFrom === null ? (begun?.chosen ?? null) : null)
  const [typedName, setName] = useState<string | null>(begun?.name ?? null)
  const name = typedName ?? (org.personal ? '' : org.name)
  /** The place of a document system that is chosen now, in the project it is for. */
  const [placing, setPlacing] = useState<{ projectId: string; connectionId: string } | null>(null)
  const [places, setPlaces] = useState<ReadonlyArray<{ id: string; name: string; projectId: string }>>(begun?.places ?? [])
  /** Other systems that the agent may ask from now on, by the ids of their connections. */
  const [asked, setAsked] = useState<readonly string[]>(begun?.asked ?? [])
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState<StartStep | null>(null)
  const [missing, setMissing] = useState<'text' | 'name' | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  /** The project has a spec of this name: it is opened, or another one begins beside it. */
  const [twin, setTwin] = useState<Twin | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])

  const isSent = useRef(false)
  const begunNow = useMemo(() => ({ text, already, repository, chosen, name: typedName, places, asked, files: files.files }), [text, already, repository, chosen, typedName, places, asked, files.files])
  useEffect(() => {
    if (!isSent.current) keepStart(userId, org.orgId, begunNow, lost)
  }, [userId, org.orgId, begunNow, lost])
  const sent = () => {
    isSent.current = true
    forgetStart(userId, org.orgId)
  }

  const go = useRef<HTMLButtonElement>(null)
  const connect = useConnectAi(client, org.orgId, {
    isMissing: newScreens && missingModel !== null && mayConnect(org),
    onChanged: async (isDefault) => {
      if (!isDefault) return
      modelConnected(org.orgId)
      setConnected(true)
      // the button that opened the form is gone
      requestAnimationFrame(() => go.current?.focus())
    },
  })

  const isRead = snapshot.status === 'ready' || snapshot.status === 'error'
  // a project that is gone since is no choice
  const kept = chosen === NEW || !isRead || projects.some(one => one.id === chosen) ? chosen : null
  const selected = kept ?? (projects.find(one => one.key === cameFrom) ?? projects[0])?.id ?? NEW
  const project = projects.find(one => one.id === selected)
  const isNew = isRead && !project && mayCreate
  const hasCode = already.includes('code')
  const hasDocuments = already.includes('documents')
  const mayConnectSystems = useCanConnectSystems(org)
  const { found: systems, load: readSystems } = useProjectSystems(client, org.orgId, hasDocuments && project ? project.id : null)
  const systemsOn = systems?.enabled ? systems.systems.filter(one => one.on) : []

  /** The project it is for, by its id or its name; null once the missing name is asked for. */
  function projectFor(): { id: string; key: string } | { name: string } | null {
    if (project) return { id: project.id, key: project.key }
    if (name.trim() !== '') return { name: name.trim() }
    setMissing('name')
    nameField.current?.focus()
    return null
  }

  /** With `reads` the project goes on with what an old system does: its code is read there, and no page is begun. */
  async function start(event?: FormEvent, number?: number, reads?: 'oldSystem') {
    event?.preventDefault()
    if (busy || !isRead) return
    if (text.trim() === '' && !reads) {
      setMissing('text')
      return box.current?.focus()
    }
    const target = projectFor()
    if (!target) return
    setMissing(null)
    setProblem(null)
    setTwin(null)
    setBusy(true)
    try {
      const there = {
        project: target,
        repositoryId: hasCode && mayConnectCode(project ?? null) ? repository?.id : null,
        files: hasDocuments ? files.files : [],
        sourceIds: hasDocuments ? places.filter(one => one.projectId === project?.id).map(one => one.id) : [],
        systemIds: hasDocuments ? asked.filter(id => !systemsOn.some(one => one.id === id)) : [],
      }
      const onStep = (now: StartStep) => here.current && setStep(now)
      if (newScreens) {
        const { project: { id, key }, documents } = await starter.prepare(there, onStep)
        // The next page lists the files with what became of each; the old system's has no such list
        sayMissing(reads ? documents : { late: [], unreadable: documents.refused })
        // whoever went away meanwhile finds their words, for the project that has the code and the documents now
        if (!here.current) return keepStart(userId, org.orgId, { text, already: [], repository: undefined, chosen: id, name: null, places: [], asked: [], files: [] })
        sent()
        // Back leads to where they came from: this form would make a second project
        if (reads) return navigateShell(oldSystemPath(org.slug, key), { replace: true })
        handOverChange(id, { text, files: documents.files.map(file => ({ id: file.id, name: file.name })) })
        return navigateShell(startChangePath(org.slug, key), { replace: true })
      }
      const started = await starter.start({ ...there, text, number }, onStep)
      sayMissing(started.missing)
      sent()
      if (!here.current) return
      navigateShell(newSpecPath(org.slug, started.projectKey, started.spec.slug), { replace: true })
    } catch (error) {
      // a project that was made before it failed is there now, and is taken from now on
      const made = 'name' in target ? starter.madeAs(target.name) : null
      if (!here.current) return made ? keepStart(userId, org.orgId, { ...begunNow, chosen: made.id }, lost) : undefined
      if (made) {
        await store.refresh()
        setChosen(made.id)
      }
      const same = project ? twinOf(error) : null
      setTwin(same)
      setProblem(same ? null : specsProblem(error))
      setBusy(false)
      setStep(null)
    }
  }

  function sayMissing({ late, unreadable }: StartedSpec['missing']) {
    if (late.length > 0) toast.info(t('specs.start.documents.late', { count: late.length, names: formatList(late) }), { duration: SAID_MS })
    if (unreadable.length > 0) toast.warning(t('specs.start.documents.unreadable', { count: unreadable.length, names: formatList(unreadable) }), { duration: SAID_MS })
  }

  /** A place is connected to a project that is there, so a new one is made now. */
  async function place(connectionId: string) {
    const target = projectFor()
    if (!target || busy) return
    if ('id' in target) return setPlacing({ projectId: target.id, connectionId })
    setBusy(true)
    setProblem(null)
    try {
      const made = await starter.project(target.name)
      await store.refresh()
      setChosen(made.id)
      setPlacing({ projectId: made.id, connectionId })
    } catch (error) {
      setProblem(specsProblem(error))
    } finally {
      setBusy(false)
    }
  }

  const aside = (
    <>
      <p>{t('specs.start.next.title')}</p>
      <ol className="start-steps">
        {NEXT.map(step => (
          <li key={step.name}>
            <div>
              <b>{t(step.name)}</b>
              <p>{t(step.does)}</p>
              <small><Check aria-hidden="true" className="size-4" />{t(step.person)}</small>
            </div>
          </li>
        ))}
      </ol>
    </>
  )
  if (isRead && !mayCreate && projects.length === 0) {
    return (
      <StartLayout product="specs" title={t('specs.start.title')} line={t('specs.start.line')} heading={heading} aside={aside}>
        <div className="mt-7 grid gap-4">
          <AskForEditor orgId={org.orgId} title={t('specs.start.notAllowed')} />
          <ShellLink href={specsHomePath(org.slug)} className="w-fit text-label font-medium text-accent underline underline-offset-2">{t('specs.start.toProjects')}</ShellLink>
        </div>
      </StartLayout>
    )
  }
  return (
    <StartLayout
      product="specs" title={t('specs.start.title')} line={t(missingModel ? 'specs.start.lineAlone' : 'specs.start.line')} heading={heading} aside={aside}
      below={project && <ProjectSpecs key={project.id} client={client} orgId={org.orgId} orgSlug={org.slug} project={project} />}
    >
      <form className="start-box" onSubmit={event => void start(event)} aria-busy={busy} data-spec-start="" {...(hasDocuments && !busy ? files.drop : {})}>
        <textarea
          ref={box} value={text} maxLength={SPEC_DESCRIPTION_MAX} readOnly={busy} dir="auto" autoFocus
          aria-label={t('specs.start.title')} placeholder={t('specs.start.placeholder')} data-keeps-itself="" aria-invalid={missing === 'text' || undefined} aria-describedby={missing === 'text' ? `${id}-missing` : undefined}
          onChange={(event) => {
            setText(event.target.value)
            setTwin(null)
            if (missing === 'text') setMissing(null)
          }}
          onPaste={pasteQuestion}
        />
        <div className="start-foot">
          {missing === 'text' && <p id={`${id}-missing`} role="alert" className="text-label-sm text-destructive">{t('specs.start.textMissing')}</p>}
          <AlreadyThere value={already} disabled={busy} hasPlaces={hasPlaces} onChange={setAlready} />
          {hasCode && <CodeThere client={client} project={project ?? null} value={repository} onChange={setRepository} disabled={busy} />}
          {hasDocuments && (
            <DocumentsThere
              client={client} files={files} lost={lost} disabled={busy} isInProject={!!project} hasPlaces={hasPlaces} mayConnect={mayConnectPlaces}
              places={places.filter(one => one.projectId === project?.id)} onPlace={connectionId => void place(connectionId)}
              mayConnectSystems={mayConnectSystems} systemsOn={systemsOn} asked={asked}
              onAsk={(connectionId, isAsked) => setAsked(before => (isAsked ? [...before, connectionId] : before.filter(one => one !== connectionId)))}
              projectId={project?.id ?? null} onSignedIn={readSystems}
            />
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            {(projects.length > 0 || !isRead) && (
              <div className="start-field">
                <label htmlFor={`${id}-project`}>{t('specs.start.project')}</label>
                <select
                  id={`${id}-project`} value={selected} disabled={busy || !isRead} data-spec-start-project=""
                  onChange={(event) => {
                    setChosen(event.target.value)
                    setTwin(null)
                    if (missing === 'name') setMissing(null)
                  }}
                >
                  {!isRead && <option value={NEW}>{t('specs.start.projectsLoading')}</option>}
                  {projects.map(one => <option key={one.id} value={one.id}>{one.name}</option>)}
                  {isRead && mayCreate && <option value={NEW}>{t('specs.start.newProject')}</option>}
                </select>
              </div>
            )}
            {isNew && (
              <div className="start-field">
                <label htmlFor={`${id}-name`}>{t('specs.start.projectName')}</label>
                <input
                  ref={nameField} id={`${id}-name`} value={name} maxLength={PROJECT_NAME_MAX} disabled={busy} autoComplete="off" dir="auto"
                  data-keeps-itself="" aria-invalid={missing === 'name' || undefined} aria-describedby={`${id}-name-hint`}
                  onChange={(event) => {
                    setName(event.target.value)
                    if (missing === 'name') setMissing(null)
                  }}
                />
                <small id={`${id}-name-hint`} className={missing === 'name' ? 'text-destructive' : undefined}>{missing === 'name' ? t('specs.project.form.nameRequired') : t('specs.start.projectNameHint')}</small>
              </div>
            )}
          </div>
          {newScreens && isAboutOldSystem(text) && (
            <div className="spec-twin" role="status" data-spec-start-old="">
              <p>{t('specs.start.oldSystem.says')}</p>
              <button type="button" className="chat-tool" disabled={busy || !isRead} onClick={() => void start(undefined, undefined, 'oldSystem')}>{t('specs.start.oldSystem.go')}</button>
            </div>
          )}
          <SpecsProblemNotice problem={problem} />
          {twin && project && (
            <div className="spec-twin" role="alert" data-spec-start-twin={twin.slug}>
              <p>{t('specs.start.twin.there', { name: specNameOf(text), project: project.name })}</p>
              <ShellLink href={specPath(org.slug, project.key, twin.slug)} className="chat-tool">{t('specs.start.twin.open')}</ShellLink>
              <button type="button" className="chat-tool" onClick={() => void start(undefined, twin.number)}>{t('specs.start.twin.another')}</button>
            </div>
          )}
          {missingModel && (
            <NoModelNote orgSlug={org.slug} mayConnect={mayConnect(org)} {...(newScreens && connect.usable.length === 0 ? { onConnect: connect.onSetUp, isBusy: connect.busy } : {})} {...missingModel}>
              {t('specs.start.noModel')}
            </NoModelNote>
          )}
          {connect.problem && <SpecsProblemNotice problem={{ key: connect.problem }} />}
          <div className="start-go">
            <p role="status" data-spec-start-step={step?.at ?? ''}>
              {step ? stepWords(step) : project && !org.personal ? (project.visibility === 'private' ? t('specs.start.seenByMembers') : t('specs.start.seenByAll')) : t('specs.start.seenByYou')}
            </p>
            <button ref={go} type="submit" className="start-button" disabled={busy || !isRead} data-spec-start-go="">
              {busy ? t('specs.start.starting') : t(missingModel ? 'specs.start.goAlone' : 'specs.start.go')}
              {busy ? <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : <ArrowRight aria-hidden="true" className="size-4 rtl:rotate-180" />}
            </button>
          </div>
        </div>
      </form>
      {connect.dialog}
      {placing && (
        <Suspense fallback={null}>
          <ChoosePlaceDialog
            scope={{ orgId: org.orgId, projectId: placing.projectId }} orgSlug={org.slug} client={client} connection={placing.connectionId}
            onChanged={() => {}} onKept={() => setPlacing(null)} onClose={() => setPlacing(null)}
            onStarted={(source) => {
              setPlaces(before => [...before.filter(one => one.id !== source.id), { id: source.id, name: source.name, projectId: placing.projectId }])
              setPlacing(null)
            }}
          />
        </Suspense>
      )}
    </StartLayout>
  )

  function stepWords(now: StartStep): string {
    if (now.at === 'documents') return t('specs.start.steps.documents', { read: now.read, total: now.total })
    if (now.at === 'places') return t('specs.start.steps.places')
    if (now.at === 'systems') return t('specs.start.steps.systems')
    return t(now.at === 'code' ? 'specs.start.steps.code' : now.at === 'spec' ? 'specs.start.steps.spec' : 'specs.start.steps.project')
  }
}
