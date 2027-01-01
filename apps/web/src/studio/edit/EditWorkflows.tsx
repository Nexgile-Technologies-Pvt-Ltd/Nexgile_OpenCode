/**
 * The workflows of a project for who may change them (STU-5, docs/agents/canvas.md): the picture with a "+" at each place, and beside it the
 * form of a step, of the workflow, or of anything that a step uses. Each finished change is saved by itself and can be taken back.
 *
 * The address keeps what is open (`?workflow=&step=&thing=`), so a link and the way back open it again.
 */
import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { Boxes, Plus, X } from 'lucide-react'
import { clipOf, readClip, tryMoves, type Command, type EditProblem } from '@nexgile/agent-spec/edit'
import { lookAt } from '@nexgile/agent-spec/files'
import { formAt } from '@nexgile/agent-spec/forms'
import { groupsOfStep, isOn } from '@nexgile/agent-spec/new-parts'
import { filePath, STEP_KINDS, type Json, type PartName, type ScriptLanguage, type StepKind } from '@nexgile/agent-spec/schema'
import { STUDIO_MAP_FILE_KINDS } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { written } from '@nexgile/agent-spec/signs'
import { nameOfStep, pictureOf, type PictureStep } from '@nexgile/agent-picture'
import { workflowsOf } from '@nexgile/agent-picture/files'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { guardLeaving, navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { focusFirst } from '../../settings/components/show-dialog'
import { whenIdle } from '../../specs/editor/when-idle'
import { contextOf } from '../canvas/facts'
import { Findings } from '../canvas/Findings'
import { InCode } from '../canvas/in-code'
import { useNotThere } from '../canvas/linked-place'
import { UseItLink } from '../programs/UseItLink'
import { MOST_OPENED, TalkInstead, talkingIn } from '../canvas/TalkInstead'
import type { Pulling } from '../canvas/pull'
import { Aside, BAR_LINK, WorkflowCanvas, type CanvasEditing, type CanvasHandle } from '../canvas/WorkflowCanvas'
import { FOCUS, SaidHere } from '../changes/parts'
import type { DraftKeeper } from '../code/kept-drafts'
import { isKey } from '../code/keys'
import { LINE } from '../code/notes'
import type { StudioClient } from '../home-store'
import { useKeysNowhere } from '../keys-nowhere'
import { workflowOfNote } from '../notes/model'
import { useNotes } from '../notes/use-notes'
import { studioProjectPath } from '../paths'
import { useNameInTitle } from '../project/title'
import { useComputerMarks } from '../classes/ComputerMarks'
import { useJoinedMarks, useScoreMarks } from '../classes/ScoreMarks'
import { usePinMarks } from '../try/Pins'
import { usePins } from '../try/use-pins'
import type { ProjectViewProps } from '../project/views'
import { ownIn } from '../ready/own-choice'
import { headFor, takeAction, takeStart } from '../ready/take'
import type { Adding } from '../ready/TakeIn'
import { whatOfName } from '../ready/standing'
import type { Wanted } from '../ready/ReadyDialog'
import type { What } from '../ready/take'
import type { KeptExamples } from '../reshape/use-examples'
import type { TriesOf } from '../reshape/use-values'
import { useIsApart } from '../units/Belongs'
import { NEW_CHAT, queryOf } from '../try/place'
import { EditNotes, EditTools } from './EditNotes'
import { MoveToDialog } from './MoveToDialog'
import { newScript, newStep, newThing, startsOn } from './new-things'
import { NewStepPanel } from './NewStepPanel'
import type { TemplateFor } from './NewTemplateDialog'
import { NewThingDialog } from './NewThingDialog'
import { NoWorkflowYet } from './NoWorkflowYet'
import { PANEL_BUTTON } from './panel'
import { PartsPanel } from './PartsPanel'
import { lastPlace, neighbourOf, oneUpOrDown, placesAround, placesIn, placeWords, stepAt, type StepPlace } from './places'
import { RemoveDialog } from './RemoveDialog'
import { StepPanel } from './StepPanel'
import type { OnNew } from './ThingForm'
import { ThingPanel } from './ThingPanel'
import { nameOfThing, partWord, placeOfThing, sameThing, thingOfName, titleOfThing, valueOfThing, type Thing } from './things'
import { deskOf, FileDeskContext } from '../given/kept-files'
import { useOtherTitles } from '../others/use-others'
import { useEditing } from './use-editing'

// The catalogue comes along only for whoever opens it
const ReadyDialog = lazyPart(() => import('../ready/ReadyDialog').then(({ ReadyDialog: dialog }) => ({ default: dialog })))
const NewTemplateDialog = lazyPart(() => import('./NewTemplateDialog').then(({ NewTemplateDialog: dialog }) => ({ default: dialog })))
const OwnFieldsDialog = lazyPart(() => import('../ready/OwnFieldsDialog').then(({ OwnFieldsDialog: dialog }) => ({ default: dialog })))
const NewConnection = lazyPart(() => import('../ready/NewConnection').then(({ NewConnection: dialog }) => ({ default: dialog })))

const isWriting = (target: EventTarget) => target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement

type Panel = { kind: 'parts' } | { kind: 'step'; at: string }
interface Question {
  kind: 'remove'
  title: string
  problem: EditProblem
  commands: Command
  after(): void
}

/** With this in its address, the same page shows the proposal of a model and not the forms (`../pick-model`). */
const LEAVES_WITH = ['model']


interface EditWorkflowsProps extends ProjectViewProps {
  client?: StudioClient
  keeper?: DraftKeeper
  /** The person comes back from a page about what the open form is about, so the focus goes into the form. */
  beginsInForm?: boolean
}

export default function EditWorkflows({ project, version, files: saved, findings: first, onReload, history, asFile, client = platform, keeper, beginsInForm = false }: EditWorkflowsProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const choice = useId()
  const editing = useEditing({ client, project, version, files: saved, findings: first, onReload, history, keeper })
  const { files, model, findings, isLocked, now, store, run, attempt, undo, redo, groupsOn } = editing
  // a talk is tried in the part of the page Try that has a switch of its own
  const [offersData, offersScripts, hasFiles, hasConnections, hasChat] = (['flw', 'sbx', 'fil', 'cnx', 'cht'] as const).map((group) => groupsOn.has(group))
  // a test holds only made-up files
  const desk = useMemo(() => (hasFiles ? deskOf(null, model) : null), [hasFiles, model])

  // --- What is open ----------------------------------------------------------------------------------------------------------------------

  const query = new URLSearchParams(useShellSearch())
  const workflows = useMemo(() => workflowsOf(files), [files])
  const wantedNote = asFile ? query.get('note') : null
  const wantedFlow = query.get('workflow') ?? workflowOfNote(files, wantedNote)
  const shown = workflows.find(({ id }) => id === wantedFlow) ?? workflows[0]
  const talking = talkingIn(model)
  const shownId = shown?.id
  // The step of another workflow is not opened
  const [wantedStep, wantedThing] = [!wantedFlow || shownId === wantedFlow ? query.get('step') : null, query.get('thing')]
  const path = shown?.path ?? ''
  // A title that is being typed is not said letter by letter
  const savedWorkflows = useMemo(() => workflowsOf(saved), [saved])
  useNameInTitle(savedWorkflows.find(({ id }) => id === shownId)?.title ?? shown?.title ?? null)
  const go = useCallback((place: { workflow?: string; step?: string | null; thing?: Thing | null; note?: string | null }) => {
    navigateShell(studioProjectPath(org.slug, project.id, 'picture', { workflow: place.workflow, step: place.step, thing: place.thing && nameOfThing(place.thing), note: place.note }), { replace: true })
  }, [org.slug, project.id])
  const isApart = useIsApart(client, project.unit)
  const examples = useRef<KeptExamples['current']>(null)
  const tries = useMemo<TriesOf | null>(() => (offersData || offersScripts ? { client, orgId: org.orgId, projectId: project.id, isApart, examples, hrefOf: (tryId) => studioProjectPath(org.slug, project.id, 'try', queryOf({ open: tryId })) } : null), [offersData, offersScripts, client, org.orgId, org.slug, project.id, isApart])
  const hrefOfLine = useCallback((file: string, line?: number) => studioProjectPath(org.slug, project.id, 'code', { file, line: line === undefined ? null : String(line) }), [org.slug, project.id])

  const picture = useMemo(() => pictureOf(path, lookAt(files, path)?.value, findings), [files, path, findings])
  const otherTitles = useOtherTitles(editing.others)
  const context = useMemo(() => contextOf(t, model, picture, files, otherTitles), [t, model, picture, files, otherTitles])
  const notThere = useNotThere(query, workflows, shown, () => picture.steps)
  const notesOf = useNotes({ client, projectId: project.id, files, model, workflows, workflow: shownId, picture, noteId: wantedNote, editing, asFile, go })
  const closeNotes = notesOf?.closePage
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const marks = useJoinedMarks(useJoinedMarks(usePinMarks(usePins(client, params, true), model, shownId), useScoreMarks({ client, projectId: project.id, model, workflow: shownId, picture })), useComputerMarks({ client, projectId: project.id, workflow: shownId, picture, mayStop: true }))
  // The format of a workflow is made ready in a quiet moment. Made when the first step is opened, it keeps a slow computer from answering that press
  useEffect(() => whenIdle([() => void formAt(saved, path, ['title'])]), [saved, path])
  const thing = thingOfName(wantedThing)
  const [panel, setPanel] = useState<Panel | null>(null)
  /** Where the person came from, the last one at the end. */
  const [trail, setTrail] = useState<readonly Thing[]>([])
  const canvas = useRef<CanvasHandle>(null)
  const heading = useRef<HTMLHeadingElement | null>(null)
  /** What gets the focus as soon as it is drawn. */
  const wanted = useRef<{ heading: true } | { step: string } | null>(beginsInForm && wantedThing !== null ? { heading: true } : null)
  useEffect(() => {
    const next = wanted.current
    if (next === null) return
    if ('step' in next) canvas.current?.show(next.step, true)
    else if (heading.current) heading.current.focus({ preventScroll: true })
    else return
    wanted.current = null
  })

  const openStep = useCallback((step: string | null) => {
    closeNotes?.()
    setPanel(null)
    setTrail([])
    go({ workflow: shownId, step })
  }, [go, shownId, closeNotes])
  const openThing = (next: Thing, from: Thing | null = null) => {
    closeNotes?.()
    setTrail(from ? [...trail, from] : [])
    setPanel(null)
    wanted.current = { heading: true }
    go({ workflow: shownId, step: wantedStep, thing: next })
  }
  const closeThing = () => {
    setTrail([])
    setPanel(null)
    if (wantedStep !== null) wanted.current = { step: wantedStep }
    go({ workflow: shownId })
  }
  const openPanel = (next: Panel) => {
    closeNotes?.()
    if (wantedNote !== null) go({ workflow: shownId, step: wantedStep, thing })
    wanted.current = { heading: true }
    setPanel(next)
  }
  const closePanel = () => {
    setPanel(null)
    if (wantedStep !== null) wanted.current = { step: wantedStep }
  }
  const step = picture.steps.find((one) => nameOfStep(picture, one) === wantedStep) ?? null
  const titleOf = (one: PictureStep) => one.title || t('studio.canvas.noTitle')
  const before = trail.at(-1)
  const back = before
    ? { title: titleOfThing(files, before) || partWord(t, before.part), go: () => { setTrail(trail.slice(0, -1)); wanted.current = { heading: true }; go({ workflow: shownId, step: wantedStep, thing: before }) } }
    : step ? { title: titleOf(step), go: () => { wanted.current = { heading: true }; go({ workflow: shownId, step: wantedStep }) } } : null

  // --- Steps -----------------------------------------------------------------------------------------------------------------------------

  const [question, setQuestion] = useState<Question | null>(null)
  const [moving, setMoving] = useState<{ step: string; problem: string | null } | null>(null)
  const [came, setCame] = useState<string | null>(null)
  /** What the person had open when somebody else took it away. */
  const [gone, setGone] = useState<string | null>(null)
  const goneNote = useRef<HTMLDivElement>(null)
  const open = useRef<{ workflow?: { id: string; title: string }; step?: { name: string; title: string } }>({})
  const stepTitle = step && titleOf(step)
  useEffect(() => {
    const before = open.current
    const lost = store.isOwn(files) ? undefined
      : before.workflow && before.workflow.id === wantedFlow && shownId !== wantedFlow ? before.workflow.title
      : before.step && before.step.name === wantedStep && shownId === before.workflow?.id && stepTitle === null ? before.step.title : undefined
    open.current = { ...(shown && { workflow: shown }), ...(wantedStep !== null && stepTitle !== null && { step: { name: wantedStep, title: stepTitle } }) }
    if (lost === undefined) return
    setGone(lost)
    setPanel(null)
    go({ workflow: shownId })
  }, [files, store, wantedFlow, wantedStep, shown, shownId, stepTitle, go])
  // Whoever was writing in its form has the keyboard nowhere now
  useEffect(() => { if (gone !== null && isFocusLost()) goneNote.current?.focus() }, [gone])
  const workflow = shownId ?? ''
  /** The step at this place of the file has another name after a change. */
  const nameAt = (at: readonly (string | number)[] | undefined): string | null => {
    const after = pictureOf(path, lookAt(store.files, path)?.value)
    const found = after.steps.find(({ key }) => key === at?.join('.'))
    return found ? nameOfStep(after, found) : null
  }
  const addStep = (kind: StepKind, title: string, place: StepPlace, language?: ScriptLanguage) => {
    const script = language && newScript(language, title, files, startsOn(files))
    const done = run([...(script ? [script.file] : []), { do: 'addStep', workflow, where: place.where, step: script?.step ?? newStep(kind, title) }], t('studio.edit.did.added', { title }))
    if (!done) return
    wanted.current = { heading: true }
    openStep(nameAt(done.step))
  }
  const move = (one: PictureStep, by: 1 | -1, focus: boolean) => {
    const place = oneUpOrDown(picture, one, by)
    if (!place) return
    const done = run({ do: 'moveStep', workflow, step: stepAt(picture, one), where: place.where }, t(by === 1 ? 'studio.edit.did.movedAfter' : 'studio.edit.did.movedBefore', { title: titleOf(one), other: titleOf(place.beside) }))
    const name = done && nameAt(done.step)
    if (name && focus) wanted.current = { step: name }
    else if (name) requestAnimationFrame(() => canvas.current?.show(name))
    if (name && wantedStep === nameOfStep(picture, one)) go({ workflow: shownId, step: name })
  }
  /** "Move to…" and pulling it there are the same command. */
  const moveTo = (one: PictureStep, place: StepPlace, onRefused: (problem: EditProblem) => void) => {
    const done = attempt({ do: 'moveStep', workflow, step: stepAt(picture, one), where: place.where }, t('studio.edit.did.moved', { title: titleOf(one), place: placeWords(context, picture, place) }))
    if (!done.ok) return onRefused(done.problem)
    setMoving(null)
    const name = nameAt(done.step)
    if (name) requestAnimationFrame(() => canvas.current?.show(name))
    if (name && one === step) go({ workflow: shownId, step: name })
  }
  const copy = (one: PictureStep) => {
    const done = run({ do: 'copyStep', workflow, step: stepAt(picture, one) }, t('studio.edit.did.copied', { title: titleOf(one) }))
    if (!done) return
    wanted.current = { heading: true }
    openStep(nameAt(done.step))
  }
  /** Asks first when others use it. */
  const remove = (command: Extract<Command, { do: 'removeStep' | 'removeThing' }>, title: string, after: () => void) => {
    const words = t('studio.edit.did.removed', { title })
    const done = attempt(command, words)
    if (done.ok) return after()
    if (done.problem.code !== 'is_used') return editing.setRefusal(done.problem)
    setQuestion({ kind: 'remove', title, problem: done.problem, commands: { ...command, anyway: true }, after })
  }
  const removeStep = (one: PictureStep) => {
    const next = neighbourOf(picture, one)
    const name = next && nameOfStep(picture, next)
    remove({ do: 'removeStep', workflow, step: stepAt(picture, one) }, titleOf(one), () => {
      // The places of the others are other ones now, and their ids are not
      wanted.current = name === null ? null : { step: name }
      openStep(null)
    })
  }

  // --- Things ----------------------------------------------------------------------------------------------------------------------------

  const [making, setMaking] = useState<{ part: PartName; use?: (id: string) => void; forWhat?: TemplateFor; kind?: string; problem: string | null } | null>(null)
  /** What of a ready connection is taken into the project (`../ready`). */
  const [taking, setTaking] = useState<{ wanted: Wanted; first?: What; use?: (id: string) => void; problem: string | null } | null>(null)
  const ownFields = useMemo(() => (thing && (thing.part === 'reads' || thing.part === 'actions') ? ownIn(files, valueOfThing(files, thing), editing.systems) : null), [files, thing, editing.systems])
  const [owning, setOwning] = useState<{ thing: Thing; problem: string | null } | null>(null)
  // The assistant proposed it, or the page for services led here
  const wantedReady = hasConnections && !isLocked ? query.get('ready') : null
  useEffect(() => {
    if (wantedReady === null) return
    const first = whatOfName(wantedReady)
    setTaking({ wanted: 'all', problem: null, ...(first && (first.kind === 'action' || shownId !== undefined) && { first }) })
    go({ workflow: shownId, step: wantedStep })
  }, [wantedReady, shownId, wantedStep, go])
  const make = (part: PartName, id: string, title: string, value?: Json) => {
    const own = value ?? newThing(part, id, { title, files, day: startsOn(files), workflow: shownId, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })
    const added: Command = part === 'manifest' ? { do: 'setField', file: filePath('manifest'), path: [], value: own } : { do: 'addThing', part, id, value: own }
    const done = attempt([...(part === 'manifest' ? [] : headFor(files, project.title, startsOn(files))), added], t('studio.edit.did.added', { title }))
    if (!done.ok) return setMaking((last) => last && { ...last, problem: done.problem.message })
    making?.use?.(id)
    setMaking(null)
    if (part === 'workflows') {
      setPanel(null)
      setTrail([])
      wanted.current = { heading: true }
      go({ workflow: id, thing: { part, id } })
    } else showMade({ part, id: part === 'manifest' ? '' : id }, making?.use !== undefined)
  }
  /** The file, its name in the step or the agent, and the values for it are one change. */
  const makeTemplate = (name: string, words: string, given: Record<string, Json> | null) => {
    const forWhat = making?.forWhat
    const done = attempt([
      ...headFor(files, project.title, startsOn(files)), { do: 'addThing', part: 'templates', id: name, value: words },
      ...(forWhat ? [forWhat.set('template', name), ...(given ? [forWhat.set('with', given)] : [])] : []),
    ], t('studio.edit.did.added', { title: name }))
    if (!done.ok) return setMaking((last) => last && { ...last, problem: done.problem.message })
    setMaking(null)
    if (!forWhat) openThing({ part: 'templates', id: name })
  }
  const showMade = (made: Thing, isUsed: boolean) => {
    // The step asks the four questions about its new action, so the person stays there
    if (made.part === 'actions' && isUsed && !thing) wanted.current = { heading: true }
    else openThing(made, thing && !sameThing(thing, made) ? thing : null)
  }
  const take = (adding: Adding) => {
    const done = adding.kind === 'start' ? takeStart(files, adding.facts, adding.taken, workflow) : takeAction(files, adding.facts, adding.taken, startsOn(files))
    if (!done) return
    const title = adding.kind === 'start' ? (adding.facts.starts[adding.taken.id]?.[0]?.title ?? adding.taken.id) : adding.taken.title
    const edited = attempt([...headFor(files, project.title, startsOn(files)), ...done.commands], t('studio.edit.did.added', { title }))
    if (!edited.ok) return setTaking((last) => last && { ...last, problem: edited.problem.message })
    taking?.use?.(done.made.id)
    setTaking(null)
    showMade(done.made, taking?.use !== undefined)
  }
  const removeThing = (gone: Thing) => remove({ do: 'removeThing', part: gone.part, id: gone.id }, titleOfThing(files, gone), () => {
    setTrail([])
    if (gone.part === 'workflows' && gone.id === shownId) go({})
    else {
      wanted.current = { heading: true }
      go({ workflow: shownId, step: wantedStep })
      if (wantedStep === null) setPanel({ kind: 'parts' })
    }
  })
  const renamedThing = (old: Thing, id: string) => go({ workflow: old.part === 'workflows' && old.id === shownId ? id : shownId, step: wantedStep, thing: { ...old, id } })

  // --- Keys and the clipboard ------------------------------------------------------------------------------------------------------------

  const undoKeys = (event: KeyboardEvent | globalThis.KeyboardEvent) => {
    // A text field with words that are not taken over yet has an undo of its own
    if (event.target instanceof HTMLElement && event.target.dataset.written !== undefined) return
    const isRedo = isKey(event, 'z', true) || isKey(event, 'y')
    if (!isRedo && !isKey(event, 'z')) return
    event.preventDefault()
    if (isLocked) return
    if (isRedo) redo()
    else undo()
  }
  useKeysNowhere(undoKeys)
  const isCard = (target: EventTarget) => target instanceof Element && target.closest('[data-step-key]') !== null
  const onKeyDown = (event: KeyboardEvent, one: PictureStep | null) => {
    if (event.defaultPrevented) return
    undoKeys(event)
    if (event.defaultPrevented || !one || isLocked || !isCard(event.target)) return
    const by = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : null
    if (event.altKey && !event.ctrlKey && !event.metaKey && by) {
      event.preventDefault()
      move(one, by, true)
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      removeStep(one)
    }
  }
  const onCopy = (event: ClipboardEvent, focused: Element, one: PictureStep | null) => {
    if (!one || !isCard(focused) || String(window.getSelection() ?? '') !== '') return
    event.preventDefault()
    event.clipboardData?.setData('text/plain', JSON.stringify(clipOf(files, lookAt(files, path)!.value as Record<string, unknown>, stepAt(picture, one))))
  }
  const onPaste = (event: ClipboardEvent, focused: Element, one: PictureStep | null) => {
    if (isWriting(focused) || isLocked) return
    const clip = readClip(event.clipboardData?.getData('text/plain') ?? '')
    if (!clip) return
    event.preventDefault()
    const title = typeof clip.step.title === 'string' ? clip.step.title : t('studio.canvas.noTitle')
    const done = run({ do: 'pasteStep', workflow, clip, where: one ? { after: stepAt(picture, one) } : { endOf: { path: ['steps'] } } }, t('studio.edit.did.pasted', { title }))
    if (!done) return
    const names = (things: readonly Thing[]) => things.map((what) => `${partWord(t, what.part)} “${titleOfThing(done.files, what)}”`).join(', ')
    const { brought = [], different = [] } = done.pasted ?? {}
    setCame([brought.length > 0 && t('studio.edit.paste.brought', { things: names(brought) }), different.length > 0 && t('studio.edit.paste.different', { things: names(different) })].filter(Boolean).join(' ') || null)
    wanted.current = { heading: true }
    openStep(nameAt(done.step))
  }

  // --- Leaving ---------------------------------------------------------------------------------------------------------------------------

  const isStuck = now.code.changes.size > 0 && (isLocked || now.isWaiting || now.secrets.length > 0 || !now.isSaving)
  const [leave, setLeave] = useState<{ go(): void; signsOut: boolean } | null>(null)
  useEffect(() => (isStuck ? guardLeaving((leaveNow, signsOut) => setLeave({ go: leaveNow, signsOut }), LEAVES_WITH) : undefined), [isStuck])

  // --- The page --------------------------------------------------------------------------------------------------------------------------

  const places = useMemo(() => placesIn(picture).map((place) => ({ key: place.key, label: t('studio.edit.insert', { place: placeWords(context, picture, place) }), after: place.after?.key ?? null, lane: place.lane.key })), [picture, context, t])
  /** Drawing asks for the places, and letting go comes later: by then the page may be another one. */
  const pulled = useRef<Pick<Pulling, 'onDrop' | 'onGone'>>(null!)
  pulled.current = {
    onDrop(name, key) {
      const one = picture.steps.find((other) => nameOfStep(picture, other) === name)
      const place = one && placesAround(picture, one).find((other) => other.key === key)
      if (place) moveTo(one, place, editing.setRefusal)
    },
    onGone: setGone,
  }
  const pulling = useMemo<Pulling | null>(() => (isLocked ? null : {
    placesOf: (one) => placesAround(picture, one).map((place) => ({ key: place.key, lane: place.lane.key, after: place.after?.key ?? null, words: placeWords(context, picture, place) })),
    checkOf(one) {
      const check = tryMoves(files, workflow, stepAt(picture, one))
      const places = new Map(placesAround(picture, one).map(({ key, where }) => [key, where]))
      return (key) => check(places.get(key)!)?.message ?? null
    },
    onDrop: (name, key) => pulled.current.onDrop(name, key),
    onGone: (title) => pulled.current.onGone(title),
  }), [isLocked, picture, context, files, workflow])
  const mapHrefOf = ({ part, id }: Thing) => {
    const kind = STUDIO_MAP_FILE_KINDS.find((one) => `${one}s` === part)
    return kind ? studioProjectPath(org.slug, project.id, 'map', { entry: `${kind}/${id}` }) : null
  }
  const onNew: OnNew = (part, use, forWhat, kind) => setMaking({ part, use, forWhat, kind, problem: null })
  const aside = panel?.kind === 'step'
    ? <NewStepPanel key={panel.at} context={context} picture={picture} at={panel.at} disabled={isLocked} hasOthers={offersData} kinds={STEP_KINDS.filter((kind) => isOn(groupsOfStep(kind), groupsOn))} onAdd={addStep} onClose={closePanel} />
    : panel?.kind === 'parts'
      ? <PartsPanel ref={heading} editing={editing} onOpen={(next) => openThing(next)} onNew={(part) => setMaking({ part, problem: null })} onReady={hasConnections ? () => setTaking({ wanted: 'all', problem: null }) : undefined} onClose={closePanel} />
      : thing && (
        <FileDeskContext.Provider value={desk}>
          <ThingPanel
            key={nameOfThing(thing)} ref={heading} editing={editing} thing={thing} back={back} mapHref={mapHrefOf(thing)} onClose={closeThing} onOpen={(part, id) => { if (!sameThing(thing, { part, id })) openThing({ part, id }, thing) }}
            onNew={onNew} onRemove={removeThing} onOwnFields={ownFields ? () => setOwning({ thing, problem: null }) : null} onRenamed={(id) => renamedThing(thing, id)}
          />
        </FileDeskContext.Provider>
      )
  const notes = (
    <>
      <EditNotes editing={editing} projectId={project.id} onOpenStep={openStep} />
      <div role="alert" className="min-w-0 empty:hidden">
        {gone !== null && (
          <div ref={goneNote} tabIndex={-1} className={`${LINE} items-start bg-fill-selected ${FOCUS}`} data-gone="">
            <p dir="auto" className="min-w-0 flex-1 basis-72 wrap-anywhere">{t('studio.edit.gone', { title: gone })}</p>
            <button type="button" onClick={() => setGone(null)} aria-label={t('common.close')} className={`grid size-8 place-items-center rounded-md hover:bg-fill-hover ${FOCUS}`}><X aria-hidden="true" className="size-4" /></button>
          </div>
        )}
      </div>
      <SaidHere>{notThere && <p dir="auto" className={`${LINE} bg-fill-selected wrap-anywhere`} data-link-not-there="">{notThere}</p>}</SaidHere>
      <SaidHere>
        {came && (
          <div className={`${LINE} items-start bg-fill-selected`} data-pasted="">
            <p dir="auto" className="min-w-0 flex-1 basis-72 wrap-anywhere">{came}</p>
            <button type="button" onClick={() => setCame(null)} aria-label={t('common.close')} className={`grid size-8 place-items-center rounded-md hover:bg-fill-hover ${FOCUS}`}><X aria-hidden="true" className="size-4" /></button>
          </div>
        )}
      </SaidHere>
    </>
  )
  const tools = (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {shown && <button type="button" onClick={() => openPanel({ kind: 'step', at: placeAfter(step) })} disabled={isLocked} className={`${PRIMARY_BUTTON_CLASS} gap-1.5`} data-new-step-open=""><Plus aria-hidden="true" className="size-4" />{t('studio.edit.newStep.open')}</button>}
      <button type="button" onClick={() => openPanel({ kind: 'parts' })} className={PANEL_BUTTON} data-parts-open=""><Boxes aria-hidden="true" className="size-4" />{t('studio.edit.parts.open')}</button>
      <EditTools editing={editing} />
    </div>
  )
  /** The place behind the step that is open, or the last one. */
  function placeAfter(one: PictureStep | null): string {
    return (one ? placesIn(picture).find(({ after }) => after === one) : lastPlace(picture))?.key ?? ''
  }
  const canvasEditing: CanvasEditing = {
    picture, tools, notes, aside, places: isLocked ? [] : places, pulling, onKeyDown, onCopy, onPaste,
    onInsert: (key) => openPanel({ kind: 'step', at: key }),
    onStart: () => openThing({ part: 'workflows', id: workflow }),
    renderStep: (one, ref: Ref<HTMLHeadingElement>, onClose) => (
      <StepPanel
        key={nameOfStep(picture, one)} ref={(node) => {
          heading.current = node
          if (typeof ref === 'function') ref(node)
          else if (ref) (ref as { current: HTMLHeadingElement | null }).current = node
        }}
        editing={editing} context={context} picture={picture} step={one} path={path} onClose={onClose} onMove={(by) => move(one, by, false)} onMoveTo={() => setMoving({ step: nameOfStep(picture, one), problem: null })}
        onCopy={() => copy(one)} onRemove={() => removeStep(one)} onOpenThing={(part, id) => openThing({ part, id })} onNewThing={onNew} onRenamed={openStep} tries={(one.known === 'data' && offersData) || (one.known === 'script' && offersScripts) ? tries : null}
        more={marks?.about(one)}
      />
    ),
  }
  const movingStep = moving && picture.steps.find((one) => nameOfStep(picture, one) === moving.step)
  return (
    <InCode hrefOf={hrefOfLine} rules={studioProjectPath(org.slug, project.id, 'map')}>
      {shown
        ? (
            <WorkflowCanvas links={<UseItLink projectId={project.id} kind="workflow" id={shown.id} className={BAR_LINK} />} ref={canvas} key={shown.id} files={files} model={model} path={path} findings={findings} step={wantedStep} onStep={openStep} others={otherTitles} editing={canvasEditing} notes={notesOf?.canvas} {...(marks && { marks })}>
              {/* Between the title of the project and the one of a step at the side. In the picture, so that the focus finds the step behind it when somebody comes from its line */}
              <h2 className="sr-only">{t('studio.canvas.workflow')}</h2>
              {workflows.length > 1 && (
                <div className="flex min-w-0 items-center gap-2">
                  <label htmlFor={choice} className="shrink-0 text-label-sm font-medium">{t('studio.canvas.workflow')}</label>
                  <select id={choice} value={shown.id} onChange={(event) => { setPanel(null); setTrail([]); go({ workflow: event.target.value }) }} className={`h-8 max-w-64 min-w-0 truncate rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm ${FOCUS}`} data-choose-workflow="">
                    {workflows.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
                  </select>
                </div>
              )}
            </WorkflowCanvas>
          )
        : (
            <div className="flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0" onKeyDown={(event) => { if (event.currentTarget.contains(event.target as Node)) undoKeys(event) }}>
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-background px-3 py-2 sm:px-4">{tools}</div>
              {notes}
              <div className="flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0 min-[50rem]:flex-row">
                {talking.length > 0 ? (
                  <TalkInstead agents={talking} tryPath={hasChat ? studioProjectPath(org.slug, project.id, 'try', queryOf({ chat: NEW_CHAT })) : null} projectId={project.id}>
                    {talking.slice(0, MOST_OPENED).map(({ id, title }) => <SecondaryButton key={id} onClick={() => openThing({ part: 'agents', id })} data-talk-open={id}>{t('studio.canvas.talk.open', { name: written(title) })}</SecondaryButton>)}
                    <SecondaryButton onClick={() => setMaking({ part: 'workflows', problem: null })} disabled={isLocked} data-first-workflow="">{t('studio.edit.firstWorkflow')}</SecondaryButton>
                  </TalkInstead>
                ) : <NoWorkflowYet client={client} projectId={project.id} isLocked={isLocked} onFirst={() => setMaking({ part: 'workflows', problem: null })}><Findings findings={findings} /></NoWorkflowYet>}
                {aside && <Aside label={t('studio.edit.aside')} isAbove>{aside}</Aside>}
              </div>
            </div>
          )}
      {movingStep && <MoveToDialog context={context} picture={picture} step={movingStep} problem={moving.problem} onMove={(place) => moveTo(movingStep, place, ({ message }) => setMoving({ step: nameOfStep(picture, movingStep), problem: message }))} onClose={() => setMoving(null)} />}
      {question && (
        <RemoveDialog title={question.title} problem={question.problem} onClose={() => setQuestion(null)} onRemove={() => {
          setQuestion(null)
          if (run(question.commands, t('studio.edit.did.removed', { title: question.title }))) question.after()
        }} />
      )}
      {making && (making.part === 'connections' && (hasConnections || making.kind !== undefined)
        ? <Suspense><NewConnection files={files} kind={making.kind} hasBases={groupsOn.has('kbs')} problem={making.problem} onClose={() => setMaking(null)} onMake={(id, title, value) => make('connections', id, title, value)} /></Suspense>
        : making.part === 'templates'
          ? <Suspense><NewTemplateDialog files={files} systems={editing.systems} forWhat={making.forWhat ?? null} problem={making.problem} onMake={makeTemplate} onClose={() => setMaking(null)} /></Suspense>
        : (
            <NewThingDialog
              part={making.part} files={files} problem={making.problem} onClose={() => setMaking(null)} onMake={(id, title) => make(making.part, id, title)}
              instead={hasConnections && (making.part === 'reads' || making.part === 'actions') && (
                <button type="button" onClick={() => { setTaking({ wanted: making.part as Wanted, use: making.use, problem: null }); setMaking(null) }} className={`${PANEL_BUTTON} self-start`} data-ready-instead="">{t('studio.ready.instead')}</button>
              )}
            />
          ))}
      {taking && (
        <Suspense>
          <ReadyDialog files={files} company={editing.company} wanted={taking.wanted} first={taking.first} hasWorkflow={shown !== undefined} problem={taking.problem} onAdd={take} onClose={() => setTaking(null)} />
        </Suspense>
      )}
      {owning && ownFields && sameThing(owning.thing, thing) && (
        <Suspense>
          <OwnFieldsDialog
            company={editing.company} file={placeOfThing(owning.thing).file} value={valueOfThing(files, owning.thing)} title={titleOfThing(files, owning.thing)} about={ownFields} problem={owning.problem} onClose={() => setOwning(null)}
            onChange={(commands) => {
              const done = attempt(commands, t('studio.edit.did.changed', { field: t('studio.ready.own.title'), title: titleOfThing(files, owning.thing) }))
              setOwning(done.ok ? null : { ...owning, problem: done.problem.message })
            }}
          />
        </Suspense>
      )}
      {leave && (
        <SettingsDialog
          name="leave-canvas" title={t('studio.code.leave.title')} onClose={() => setLeave(null)} onSubmit={() => setLeave(null)}
          description={<p>{t(leave.signsOut ? 'studio.code.leave.signsOut' : now.code.keeps ? 'studio.code.leave.about' : 'studio.code.leave.notKept', { count: now.code.changes.size })}</p>}
          actions={
            <>
              <SecondaryButton onClick={leave.go}>{t('studio.code.leave.go')}</SecondaryButton>
              <PrimaryButton type="submit" ref={focusFirst}>{t('studio.code.leave.stay')}</PrimaryButton>
            </>
          }
        />
      )}
    </InCode>
  )
}
