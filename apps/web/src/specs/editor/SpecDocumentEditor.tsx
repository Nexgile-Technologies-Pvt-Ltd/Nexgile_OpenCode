/**
 * One spec document, edited live (SPC-03 steps 3 to 9): the mode picker, the status line, presence, banners, the
 * collaborative editor on SPC-15's schema bound to SPC-02's provider, the selection menu, the outline and the side
 * panel; above the document, the bars registered for it (EDT-2's review bar).
 *
 * - The browser never decides rights: the modes mirror the project's `allowed`, the document's `lock`, the ticket's
 *   `access`, the socket's `read-only` reasons and OPS-16's `specs.coediting` (`modes.ts`). A role change or a lock
 *   pushed by the server moves the person out of Editing at once, with the reason shown.
 * - The editor is created again when the provider starts from the server's copy (`generation`), and paused with
 *   `specs.editor.status.contentError` when the shared document holds content this version of the schema cannot
 *   (y-tiptap's `onInvalidContent`: the content is kept for the others and nothing is written while it is there).
 *   An editor that cannot be created or drawn shows "This document could not be opened." with a link to its Markdown.
 * - Ctrl+Alt+E, S, V (Cmd+Alt on macOS) switch modes; mode and status changes and where others edit are announced
 *   politely (others at most once per 10 s).
 * - A project's product and steering documents (SPC-08, `specId` null) use the same editor: their limit is 256 KB,
 *   their front matter changes only through the Front matter panel, and a long `always` or `fileMatch` document says
 *   how much of it reaches a chat (`SteeringPromptNotice`).
 * - Access lost (`denied`: the project archived, the person removed, the spec deleted) gives no rights here. When the
 *   person had edits the server never got, the page stays on the document, read-only, with "Copy my unsent text",
 *   and reads the project again only once they dismiss it (so the page does not turn to "Page not found" first;
 *   `onUnsent` tells it, because it hears of a deletion from the project's events too).
 * - A document shared with the person (EDT-7, `shared`): `allowed` is what the share gives; only the panels and
 *   actions made for it show, and nothing of the project is read (its checks, links, members and events answer 404).
 * - A guest (SGN-2.2, `guest` with `shared`) has rather less: the comments and the text. No versions, suggestions,
 *   sources or downloads are asked for, and a link they could not open is text (`guest-links.ts`).
 * - An API contract (DSI-1, kind `contract`) is source text: no outline, spelling, images or links in it. Its page puts
 *   its own bar `above` the text and other views of it (`instead`) in the editor's place.
 * - A knowledge note (KB-3, kind `knowledge`, opened as `shared`): at most 200 KB, and text only: images are not
 *   uploaded into it (a pasted image is left out, a dropped file ignored).
 */
import { LoadingRows } from '../../shell/LoadingState'
import { formatDate } from '../../format'
import type { EditorState } from '@tiptap/pm/state'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import { relativePositionToAbsolutePosition, ySyncPluginKey } from '@tiptap/y-tiptap'
import { memo, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { PanelRightClose, PanelRightOpen } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from '@/lib/host-toast'
import { isMac } from '@/lib/platform'
import * as Y from 'yjs'
import { kindIsSource, SPEC_COLLAB_FIELD, type CollabProvider, type SpecDocumentKind } from '@nexgile/spec-editor'
import { Notice } from '../../pages/page-parts'
import { SteeringPromptNotice } from '../product-docs/SteeringPromptNotice'
import { flagsStore, useFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { useShellHash } from '../../shell/router'
import { ConnectionStatus } from './ConnectionStatus'
import { DocumentToolbar, SelectionMenu, type MenuPlace } from './DocumentActions'
import { useClosedAlert } from './closed-alerts'
import { useDocumentAlerts } from './DocumentAlerts'
import { DocumentPageBar, type DocumentBar } from './DocumentPageBar'
import { followChosenWords } from './chosen-words'
import { placeOfSelection, SelectionBar } from './SelectionBar'
import { SlashMenu } from './SlashMenu'
import { TextMenu } from './TextMenu'
import { useTellsRights } from '../hooks/use-own-rights'
import { useUnsavedInTab } from '../hooks/useUnsaved'
import { DocumentBars } from './DocumentBars'
import { PageCasesProvider } from '../depth/use-page-cases'
import { InFrame, useDocumentFrame, useFrameTabs } from './DocumentFrame'
import { followPlace, tellGonePlace } from './follow-place'
import { usePlaceAsked } from './place-asked'
import { StoredText } from './StoredText'
import { TableMenu } from './tables/TableMenu'
import { DocumentOpenFailed, EditorBoundary } from './EditorBoundary'
import { markSyncedPaint, measureInputToPaint, specEditorPerf } from './editor-perf'
import { LARGE_DOCUMENT_BLOCKS, specPageExtensions } from './extensions'
import { MODE_LABEL_KEYS, ModePicker, shortcutText } from './ModePicker'
import { availableModes, defaultMode, editingWithheldBecause, isSaveShortcut, modeOfShortcut, nextMode, rememberedMode, rememberMode, usableModes, type ModeFacts } from './modes'
import { Outline } from './Outline'
import { PresenceBar } from './PresenceBar'
import { createAnnouncer, firstHeadingOf, nextAnnouncement, outlineOf, presentPeople, sectionAt, ANNOUNCE_EVERY_MS, type OutlineEntry, type PresentPerson } from './presence'
import { useUnderTitle } from './under-title'
import { eventsProjectOf, useSuggestModeController, type MentionPeopleFrom, type SpecDocumentContext, type SpecEditorMode } from './registries'
import { revealRange } from './reveal'
import { useSuggestionOfAddress } from '../suggestions/in-view'
import { installSuggestionMarks } from '../suggestions/marks-view'
import { useOnScreen } from '../approvals/on-screen'
import { CheckCard } from '../checks/CheckCard'
import { CheckAtCaret } from '../checks/ChecksPanel'
import { InsertEarsHost } from '../checks/InsertEarsMenu'
import { AiBehaviorHost } from '../ai/AiBehaviorHost'
import { QualityTargetsHost } from '../quality/QualityTargetsHost'
import { SharedRequirementsHost } from '../shared-requirements/SharedRequirementsHost'
import { DesignDocsHost } from '../design-docs/DesignDocsHost'
import { ShareDialogHost } from '../shares/ShareDialog'
import { useSpecChecks } from '../checks/useSpecChecks'
import { useCriterionTests } from '../tests/useCriterionTests'
import { TermsToggle } from '../terms/TermsToggle'
import { MapWordCards } from '../terms/MapWordCards'
import { useTermMeanings } from '../terms/useTermMeanings'
import type { ProjectMapWords } from '../terms/map-words'
import { useRuleMarks } from '../feature-rules/useRuleMarks'
import { useDocumentDemands } from '../demands/useDocumentDemands'
import { useDocumentScope } from '../scope/useDocumentScope'
import { GoalsChangedNotice } from '../goals/GoalsChangedNotice'
import { GoalsHost } from '../goals/GoalsHost'
import { useDocumentGoals } from '../goals/useDocumentGoals'
import { useRequirementSources } from '../sources/useRequirementSources'
import { NO_RECORDS, suggestionRecordsFor } from '../suggestions/records'
import { OpenQuestions } from '../comments/OpenQuestions'
import { CompleteCard } from '../depth-check/CompleteCard'
import { attachComments } from '../comments/attach'
import { PlaceFollower } from '../connections/PlaceFollower'
import { useHasAgent } from '../agent/chat/drawer-state'
import { useEditorAgentContext } from '../agent/chat/editor-target'
import { useRecordOpened } from '../home/recent'
import { followSearchBlock } from '../search/jump-in-text'
import { platform } from '../../shell/platform'
import { reportEditorProblem } from './report'
import { useBeforePaint } from '../components/before-paint'
import { OnlyRead } from '../components/only-read'
import { closeSheetOver } from '../components/sheet-address'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { SidePanel, goToPanel, panelOutOfSight } from './SidePanel'
import { SideSections } from './SideSections'
import { frontMatterRefusalKey, isProjectDocKind, pasteRefusalKey, readOnlyReasonKey, statusLine } from './status'
import { UnsentChangesBanner } from './UnsentChangesBanner'
import { WorkItemsInDocument } from '../items/CreateWorkItemsBar'
import { useCollabDocument } from './useCollabDocument'
import { RestoreNotice } from '../versions/RestoreNotice'
import { useLinkedVersion } from '../versions/linked-version'
import { setVersionView, useVersionView } from '../versions/store'
import { VersionStage } from '../versions/VersionStage'
import { useToldApart } from '../use-told-apart'
import { useProjectVariants } from '../variants/project-variants'
import { RuleVariantsHost } from '../variants/RuleVariantsHost'
import { hasVariantTexts } from '../variants/kinds'
import { useShownVariant, VariantReading } from '../variants/VariantReading'
import { ensureWebFrames } from '../../host/frames'
import { webCrashReporter } from '../../host/shell-host'

/** What a page's own parts around the editor get (`above`, `instead`). */
export interface EditorParts {
  ctx: SpecDocumentContext
  /** The editor holds the document's text (synced, or its offline copy). */
  ready: boolean
}

export interface SpecDocumentEditorProps {
  /** Optional guidance beside the live save status. */
  statusHint?: string
  /** Group document actions in menus and allow the reader to collapse the outline and side panel. */
  groupedControls?: boolean
  orgId: string
  projectId: string
  /** The project's `allowed` (SPC-01, PLT-04's matrix for the person's role). */
  allowed: readonly string[]
  /** The spec of the document; null for a project's product and steering documents (SPC-08). */
  specId: string | null
  /** `fileName`: what the document is called in a repository (`requirements.md`, `tech.md`); `<kind>.md` when absent. */
  document: { id: string; kind: SpecDocumentKind; lock: 'none' | 'approved'; title: string; fileName?: string; name?: string }
  /** The title of the document's spec (`SpecDocumentContext`). */
  specTitle?: string
  /** AGT-1: the agent drawer's chip for this document (the spec's title with the document's); the title when absent. */
  agentLabel?: string
  /** When the document's phase was approved (the locked banner). */
  approvedAt: string | null
  /** Who approved it (SPC-07), named in the locked banner; empty when not known. */
  approvedBy?: readonly string[]
  /** The person on the page is one of them; null: not read yet. */
  isOwnApproval?: boolean | null
  user: { id: string; name: string }
  /** The organisation's slug, for links out of the document (SPC-10's work item chips); without it they are not shown. */
  orgSlug?: string
  /** The project's key, for links to the project's pages (TST-1.3's test counts); without it they are not shown. */
  projectKey?: string
  /**
   * The server changed what this person may do here (a role change, access lost or given): the page reads the
   * project's `allowed` again, so the modes follow the new role and not only the socket's read-only.
   */
  onRightsChanged?: () => void
  /** True while the editor holds words of this person that the server does not have (`unsent-hold.ts`). */
  onUnsent?: (unsent: boolean) => void
  /** EDT-7: the document is shared with this person (see the header). */
  shared?: boolean
  /** SGN-2.2: the person is a guest of the organisation (with `shared`; see the header). */
  guest?: boolean
  /** USE-5: with `guest`, what the words of the company map in it mean. */
  mapWords?: ProjectMapWords | undefined
  /** The guest's page of the document that a link of this text leads to (`guest-links.ts`). */
  guestPathOf?: (href: string) => string | null
  /** PGE-7: with `shared`, it is a one-page summary (`SpecDocumentContext`). */
  onePage?: boolean
  /** SGN-7: the person has a role on a part of the project only (`SpecDocumentContext`). */
  part?: boolean
  /** KB-3: whom comments may mention on a `shared` document that is a knowledge note (`SpecDocumentContext`). */
  mentionPeople?: MentionPeopleFrom
  /** KB-3: the project's event stream answers although `shared` (a knowledge note; `SpecDocumentContext`). */
  projectEvents?: boolean
  /** The project whose home remembers that the document was opened, where it is not `projectId` (a knowledge note, `NoteEditor.tsx`). */
  openedIn?: string
  /** PGE-1: what the bar over the document says, on a page with a `DocumentFrame`; the people here are added to it. */
  bar?: DocumentBar
  /** PGE-1: the level 1 heading that the text begins with, or null; a page that writes the document's name above the text leaves it out then. */
  onFirstHeading?: (words: string | null) => void
  /** What stands under the document's name. `isInText`: the text begins with that name (`onFirstHeading`), so it stands after its first line. */
  underTitle?: { isInText: boolean; children: ReactNode } | undefined
  /** Shown above the document, in every view of it but an old version. */
  above?: (parts: EditorParts) => ReactNode
  /** Shown in place of the editor, which stays connected underneath; null for the editor itself. */
  instead?: (parts: EditorParts) => ReactNode
}

/** The largest selection handed to actions as text. */
const SELECTION_TEXT_MAX = 20_000

/** What a person may do in a document they no longer have access to. */
const NO_RIGHTS: readonly string[] = []

export function SpecDocumentEditor(props: SpecDocumentEditorProps) {
  const { orgId, projectId, allowed: projectAllowed, specId, document: documentInfo, approvedAt, approvedBy = [], isOwnApproval = false, user, orgSlug, projectKey, onRightsChanged, onUnsent, shared = false, guest = false, part = false, specTitle, agentLabel, mentionPeople, projectEvents = false, openedIn, bar, onFirstHeading, underTitle, above, instead } = props
  const { t, i18n } = useTranslation()
  const frame = useDocumentFrame()
  const { hasOutline } = useFrameTabs()
  const hasAgent = useHasAgent()
  const collab = useCollabDocument({ orgId, documentId: documentInfo.id, kind: documentInfo.kind, userId: user.id })
  const [isStored, setStored] = useState(false)
  const denied = collab.status === 'denied'
  const allowed = denied ? NO_RIGHTS : projectAllowed
  // an organisation's flags are its members' to read; the server says so on the connection when editing is off there
  const flagOn = useFlag('specs.coediting', guest ? null : orgId)
  const suggest = useSuggestModeController()
  const [contentError, setContentError] = useState(false)
  const sidebarId = useId()
  const [collapsed, setCollapsed] = useState(false)
  const expand = useCallback(() => setCollapsed(false), [])
  // the button shows and hides the panels; where they stand below the document (a phone, the open agent) it goes to them
  const sidebar = useRef<HTMLDivElement>(null)
  const togglePanels = () => {
    if (closeSheetOver(sidebar.current)) return setCollapsed(false)
    if (!collapsed && !panelOutOfSight(sidebar.current)) return setCollapsed(true)
    setCollapsed(false)
    requestAnimationFrame(() => goToPanel(panelOutOfSight(sidebar.current)))
  }
  const PanelIcon = collapsed ? PanelRightOpen : PanelRightClose
  const [unsentDismissed, setUnsentDismissed] = useState<string | null>(null)
  const [removedDismissed, setRemovedDismissed] = useState<string | null>(null)
  const [refusal, setRefusal] = useState<{ key: string; words: string } | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [editor, setEditor] = useState<Editor | null>(null)
  const [selection, setSelection] = useState<SpecDocumentContext['selection']>(null)
  const mac = isMac
  // SPC-06: a version or a compare shows in place of the live editor, which stays connected underneath
  const view = useVersionView(documentInfo.id)
  // before the effect below: leaving the page is not looking at something else
  useLinkedVersion(documentInfo.id, documentInfo.kind)
  useEffect(() => () => setVersionView(documentInfo.id, { kind: 'live' }), [documentInfo.id])

  const featureOff = !flagOn || collab.readOnlyReason === 'feature_disabled'
  const locked = documentInfo.lock === 'approved' || collab.readOnlyReason === 'locked'
  // nobody approves these two: a design document that is locked is the record of a switch-over (RPL-5), a feature is retired (IMP-11)
  useTellsRights(!locked && !featureOff)
  const record = locked && (documentInfo.kind === 'system_design' || documentInfo.kind === 'feature')
  const facts: ModeFacts = {
    allowed,
    locked,
    record,
    readOnlyReason: collab.readOnlyReason,
    // before the first ticket the server has not said: the role decides until it does
    canWrite: collab.access !== 'read',
    featureOff,
    suggestReady: suggest !== null,
  }
  const factsKey = `${allowed.join(',')}|${facts.locked}|${facts.readOnlyReason}|${facts.canWrite}|${facts.featureOff}|${facts.suggestReady}`
  const remembered = useMemo(() => rememberedMode(user.id, documentInfo.id), [user.id, documentInfo.id])
  const [lastMode, setModeState] = useState<SpecEditorMode>(() => defaultMode(facts, remembered))
  const [chosen, setChosen] = useState<SpecEditorMode | null>(null)
  // in the drawing that shows the change too: an approval moves whoever writes from Editing to Suggesting. A drawing
  // between the two, in which nobody can write, takes the focus from the text, and the next words are lost
  const mode = nextMode(lastMode, facts, chosen ?? remembered)
  const options = availableModes(facts)
  const usable = usableModes(facts)

  useEffect(() => {
    setModeState(current => nextMode(current, facts, chosen ?? remembered))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the facts are compared by their key
  }, [factsKey, remembered, chosen])

  // what the server last said this person may do; a change after the first answer reads the project again, and so does a
  // first answer that refuses: the page was read a moment before, so the person was taken out in between
  const rights = collab.access === null ? (denied ? 'refused' : null) : `${collab.access}|${collab.readOnlyReason === 'rights_changed' || collab.readOnlyReason === 'role'}|${collab.status === 'denied'}`
  const lastRights = useRef<string | null>(null)
  const rightsChanged = useRef(onRightsChanged)
  rightsChanged.current = onRightsChanged
  // access lost with edits unsent: the page reads the project again (which may now answer "Page not found") only
  // after the person has had the chance to copy them
  const unsent = collab.unsentText !== null && collab.unsentText !== unsentDismissed ? collab.unsentText : null
  const holdReload = denied && unsent !== null
  // without an offline copy they are on this page only
  useUnsavedInTab(!collab.keepsCopy && collab.pending > 0)
  const removed = collab.removedText !== removedDismissed ? collab.removedText : null
  const heldReload = useRef(false)
  useEffect(() => {
    if (rights === null) return
    const before = lastRights.current
    lastRights.current = rights
    if (before === rights || (before === null && rights !== 'refused')) return
    if (holdReload) heldReload.current = true
    else rightsChanged.current?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a change of rights decides; holdReload is read as it is then
  }, [rights])
  useEffect(() => {
    if (holdReload || !heldReload.current) return
    heldReload.current = false
    rightsChanged.current?.()
  }, [holdReload])

  // typed and not sent, or refused by the server and offered to copy: the page does not let the document go
  const holdsUnsent = unsent !== null || (!denied && collab.pending > 0)
  const tellUnsent = useRef(onUnsent)
  tellUnsent.current = onUnsent
  useEffect(() => {
    tellUnsent.current?.(holdsUnsent)
  }, [holdsUnsent])
  useEffect(() => () => tellUnsent.current?.(false), [])

  const announce = useCallback((text: string) => {
    // the same words twice in a row are still read: clear first
    setAnnouncement('')
    requestAnimationFrame(() => setAnnouncement(text))
  }, [])

  const chooseMode = useCallback((next: SpecEditorMode) => {
    setModeState(next)
    setChosen(next)
    rememberMode(user.id, documentInfo.id, next)
    announce(t('specs.editor.mode.changed', { mode: t(MODE_LABEL_KEYS[next]) }))
  }, [announce, documentInfo.id, t, user.id])

  // Ctrl+Alt+E, S, V (Cmd+Alt on macOS)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const wanted = modeOfShortcut(event, mac)
      if (!wanted) return
      event.preventDefault()
      if (usable.includes(wanted)) chooseMode(wanted)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [chooseMode, mac, usable])

  // Ctrl+S out of habit: the browser would offer to store the web page as a file, and somebody would think that it holds their work
  const mayWrite = usable.some((one) => one !== 'viewing')
  const savedKey = collab.status !== 'synced' ? null : collab.isStoredLate ? statusLine('synced', null, 0, documentInfo.kind, collab.keepsCopy, false, true).key : collab.pending > 0 ? 'specs.editor.status.saving' : 'specs.editor.status.savesItself'
  useEffect(() => {
    if (!mayWrite) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isSaveShortcut(event, mac)) return
      event.preventDefault()
      // without a connection the line of the page says what becomes of the words
      if (savedKey && !event.repeat) toast.info(t(savedKey), { id: 'document-saves-itself' })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mac, mayWrite, savedKey, t])

  const withheld = editingWithheldBecause(facts)
  const isOnlyRead = useContext(OnlyRead)
  const reasonKey = withheld === 'locked' ? 'specs.editor.readOnly.locked' : withheld === 'rights' ? 'specs.editor.readOnly.rightsChanged' : withheld === 'featureOff' ? null : collab.status === 'read-only' ? readOnlyReasonKey(collab.readOnlyReason, { maySuggest: usable.includes('suggesting'), isOnlyRead }) : null
  // the notice of a record says it already
  const shownReason = mode === 'editing' || record ? null : reasonKey

  // A role change or a lock is said aloud as well as shown
  const lastReason = useRef<string | null>(null)
  useEffect(() => {
    const last = lastReason.current
    if (shownReason && shownReason !== last) announce(t(shownReason))
    // it is over: who reads through the page must not find the sentence there any more
    else if (!shownReason && last) setAnnouncement((said) => (said === t(last) ? '' : said))
    lastReason.current = shownReason
  }, [announce, shownReason, t])

  // SGN-7: with a role on a part of the project, what the page adds from all of it is left out, as on a shared document
  const outside = shared || part
  const alone = useOptionalCurrentOrg()?.personal === true
  const ctx: SpecDocumentContext = {
    orgId,
    projectId,
    specId,
    documentId: documentInfo.id,
    kind: documentInfo.kind,
    name: documentInfo.name ?? null,
    title: documentInfo.title,
    specTitle: specTitle ?? null,
    editor,
    selection,
    allowed,
    mode,
    locked: facts.locked,
    ...(shared ? { shared: true } : {}),
    ...(guest ? { guest: true } : {}),
    ...(alone ? { alone: true } : {}),
    ...(props.onePage ? { onePage: true } : {}),
    ...(part ? { part: true } : {}),
    ...(!hasAgent ? { withoutAgent: true } : {}),
    ...(mentionPeople ? { mentionPeople } : {}),
    ...(projectEvents ? { projectEvents: true } : {}),
  }
  useFirstHeading(editor, onFirstHeading)
  const underName = useUnderTitle(editor, underTitle ? underTitle.isInText : null)
  // AGT-1: the agent drawer reads this document first, with the passage selected and the heading at the caret
  useEditorAgentContext({ documentId: documentInfo.id, title: agentLabel ?? documentInfo.title, kind: documentInfo.kind, editor, selection })
  // ACC-3: the project home's Continue where you left off (this browser's list); not a document shared from outside
  useRecordOpened(!shared || documentInfo.kind === 'knowledge' ? { userId: user.id, orgId, projectId: openedIn ?? projectId } : null, { kind: 'document', id: documentInfo.id, label: agentLabel ?? documentInfo.title })

  // SPC-08: the checks of the document as it is typed (underlines, the Checks tab), from when the editor first holds
  // the document (synced, or its offline copy), so the first run never competes with opening it
  const contentReady = collab.status !== 'connecting' && collab.status !== 'connected' && collab.status !== 'denied' && collab.status !== 'signed-out'
  const [checkedEditor, setCheckedEditor] = useState<Editor | null>(null)
  useEffect(() => {
    if (editor && contentReady) setCheckedEditor(editor)
  }, [editor, contentReady])
  // what of it was on the screen, for whoever approves it
  useOnScreen(checkedEditor === editor && !outside && !kindIsSource(documentInfo.kind) ? editor : null, documentInfo.id, documentInfo.kind)
  // a shared document is not checked: the checks read its spec and project (EDT-7)
  useSpecChecks(checkedEditor === editor && !shared ? editor : null, { orgId, projectId, specId, documentId: documentInfo.id, kind: documentInfo.kind, part })
  // a link that names one of the document's suggestions brings it into view (the sources to check, What changed, the variants)
  useSuggestionOfAddress(kindIsSource(documentInfo.kind) ? null : editor)
  // TST-1.3: each acceptance criterion's count of Active test cases (the checks place the criteria); not on a shared one
  useCriterionTests(checkedEditor === editor && !outside ? editor : null, { orgId, projectId, specId: specId ?? undefined, orgSlug, projectKey, kind: documentInfo.kind })
  // IMP-3: which rules of a feature an open spec changes; not on a shared one (they name the project's specs)
  useRuleMarks(checkedEditor === editor && !outside ? editor : null, { orgId, projectId, documentId: documentInfo.id, kind: documentInfo.kind })

  // DSI-4: the project's terms underlined thinly while reading, with their meaning; a person can turn it off. On a shared document only what came with it
  const termMeanings = useTermMeanings(checkedEditor === editor && (!outside || props.mapWords) ? editor : null, { orgId, projectId, userId: user.id, kind: documentInfo.kind, reading: mode === 'viewing' && view.kind === 'live', given: props.mapWords })

  // TRC-1.3: a mark after each place that has sources, followed as the text changes
  useRequirementSources(checkedEditor === editor ? editor : null, { orgId, projectId: eventsProjectOf(ctx), documentId: documentInfo.id, kind: documentInfo.kind, guest: guest || part })

  // SCP-1: a mark after each requirement that answers a demand of a tender or a contract; not on a shared one
  useDocumentDemands(checkedEditor === editor ? editor : null, { orgId, projectId, documentId: documentInfo.id, kind: documentInfo.kind, shared: outside, guest })

  // SCP-11: a mark with the importance and the effort of each requirement somebody sorted; not on a shared one
  useDocumentScope(checkedEditor === editor ? editor : null, { orgId, orgSlug, projectId, projectKey, specId, documentId: documentInfo.id, kind: documentInfo.kind, shared, guest })

  // SCP-14: a mark with the goals each requirement serves; not on a shared one, and nothing in a project without goal IDs
  const goals = useDocumentGoals(checkedEditor === editor ? editor : null, { orgId, projectId, documentId: documentInfo.id, kind: documentInfo.kind, shared, guest })

  // SCP-10: the text of one variant in place of the editor; the project's list is read by its people only
  const variants = useProjectVariants(orgId, outside || guest || !hasVariantTexts(documentInfo.kind) ? null : projectId)
  const shownVariant = useShownVariant(variants)

  const source = kindIsSource(documentInfo.kind)
  const parts: EditorParts = { ctx, ready: editor !== null && checkedEditor === editor }
  const other = view.kind === 'live' ? (instead?.(parts) ?? null) : null
  const canShowVariant = variants.length > 0 && view.kind === 'live' && other === null

  const lockedDate = approvedAt ? formatDate(approvedAt, { locale: i18n.language || 'en' }) : null
  const returnTo = typeof window === 'undefined' ? '/' : `${window.location.pathname}${window.location.search}`

  const refusedAt = useRef({ at: 0, words: '' })
  const showRefusal = useCallback((key: string, files?: string) => {
    const said = files ? t('specs.editor.attachments.ofFile', { name: files, reason: t(key) }) : t(key)
    // one paste can leave out several things: hidden text and pictures
    const { at, words: before } = refusedAt.current
    const words = Date.now() - at < 100 && !before.includes(said) ? `${before} ${said}` : said
    refusedAt.current = { at: Date.now(), words }
    setRefusal({ key, words })
    announce(words)
  }, [announce, t])
  useEffect(() => {
    if (!refusal) return
    // as long as a slow reader needs (`toast-time.ts`)
    const timer = setTimeout(() => setRefusal(null), Math.max(8_000, refusal.words.length * 70))
    return () => clearTimeout(timer)
  }, [refusal])

  const isLiveShown = view.kind === 'live' && other === null && !(canShowVariant && shownVariant.codes.length > 0)
  // The pieces of the page. The page of today puts them on top of each other; PGE-1's frame puts what is not the text beside it
  const mayBeTermed = termMeanings.offered && <TermsToggle on={termMeanings.on} onChange={termMeanings.setOn} />
  const status = (
    <ConnectionStatus
      status={collab.status}
      reason={collab.readOnlyReason}
      pending={collab.pending}
      keepsCopy={collab.keepsCopy}
      noChanges={collab.noChanges || collab.isStoredLate}
      onlyReads={mode === 'viewing' || isStored}
      featureOff={featureOff}
      contentError={contentError}
      staleSince={collab.staleSince}
      returnTo={returnTo}
      kind={documentInfo.kind}
      onlyTrouble={frame !== null || guest}
      onSendStale={() => collab.provider?.sendStale()}
      onDiscardStale={() => collab.provider?.discardStale()}
    />
  )
  // In the frame the approval is a card for whoever may write here, and the bar says it to everybody
  const isSaid = (frame && (withheld !== null || shownReason === 'specs.editor.readOnly.locked')) || (guest && shownReason === 'specs.editor.readOnly.role')
  const quietReason = isSaid ? null : shownReason
  const readOnlyReason = quietReason && <span className="text-label-sm text-foreground/70" data-read-only-reason={withheld ?? collab.readOnlyReason ?? ''}>{t(quietReason)}</span>
  const approvedWords = record
    ? t(documentInfo.kind === 'feature' ? 'specs.retirement.editorBanner' : 'specs.editor.recordBanner')
    : lockedDate && approvedBy.length > 0
    ? t('specs.editor.approvedByBanner', { names: approvedBy.join(', '), date: lockedDate })
    : lockedDate ? t('specs.editor.approvedBanner', { date: lockedDate }) : t('specs.editor.approvedBannerNoDate')
  const approvedBanner = facts.locked && (
    <div data-approved-banner="">
      <Notice tone="info">{approvedWords}</Notice>
    </div>
  )
  const restored = <RestoreNotice client={platform} orgId={orgId} projectId={shared && !projectEvents ? null : projectId} documentId={documentInfo.id} userId={user.id} />
  const unsentBanners = (
    <>
      {unsent !== null && <UnsentChangesBanner text={unsent} reason={denied ? 'noAccess' : 'changed'} onDismiss={() => setUnsentDismissed(unsent)} />}
      {removed !== null && <UnsentChangesBanner text={removed} reason="removed" onDismiss={() => setRemovedDismissed(removed)} />}
    </>
  )
  const besideText = (
    <>
      {isProjectDocKind(documentInfo.kind) && <SteeringPromptNotice editor={editor} />}
      {isProjectDocKind(documentInfo.kind) && !outside && orgSlug && projectKey && <GoalsChangedNotice goals={goals} orgSlug={orgSlug} projectKey={projectKey} mayDecide={allowed.includes('document.edit')} />}
      {orgSlug && !shared && documentInfo.kind === 'tasks' && specId && <WorkItemsInDocument ctx={ctx} editor={editor} orgSlug={orgSlug} />}
    </>
  )
  const inPlaceOfText = (
    <>
      {view.kind !== 'live' && (
        <VersionStage client={platform} orgId={orgId} documentId={documentInfo.id} kind={documentInfo.kind} view={view} allowed={allowed} locked={facts.locked} withoutSources={guest || part} onAnnounce={announce} />
      )}
      {!frame && unsentBanners}
      {above && <div className={view.kind === 'live' ? 'contents' : 'hidden'}>{above(parts)}</div>}
      {other}
      {canShowVariant && <VariantReading client={platform} editor={checkedEditor === editor ? editor : null} orgId={orgId} projectId={projectId} documentId={documentInfo.id} kind={documentInfo.kind} title={documentInfo.title} variants={variants} shown={shownVariant} />}
    </>
  )
  const text = collab.status === 'unreadable' ? (
    // the server cannot read the document's stored state: it cannot be opened, but its Markdown copy downloads
    <DocumentOpenFailed orgId={orgId} documentId={documentInfo.id} fileName={documentInfo.fileName ?? `${documentInfo.kind}.md`} guest={guest} />
  ) : collab.provider && collab.doc ? (
    <EditorBoundary key={collab.generation} documentId={documentInfo.id} fallback={<DocumentOpenFailed orgId={orgId} documentId={documentInfo.id} fileName={documentInfo.fileName ?? `${documentInfo.kind}.md`} guest={guest} />}>
    <LiveEditor
      provider={collab.provider}
      doc={collab.doc}
      kind={documentInfo.kind}
      title={documentInfo.title}
      user={user}
      mode={mode}
      usable={usable}
      synced={collab.status === 'synced' || collab.status === 'read-only'}
      isStored={isStored}
      onStored={setStored}
      waitsFor={collab.status === 'connecting' || collab.status === 'connected' ? 'server' : collab.status === 'offline' ? 'network' : null}
      contentError={contentError}
      suggest={suggest}
      access={collab.access === null ? null : collab.access === 'write' && collab.readOnlyReason === null ? 'write' : 'read'}
      ctx={ctx}
      onEditor={setEditor}
      onSelection={setSelection}
      onRefused={showRefusal}
      onContentError={() => setContentError(true)}
      onAnnounce={announce}
      isInFrame={frame !== null}
      guestPathOf={props.guestPathOf}
    />
    </EditorBoundary>
  ) : (
    <LoadingRows rows={5} label={t('specs.project.spec.loading')} data-editor-loading="" />
  )
  const hosts = (
    <>
      {underTitle && underName && createPortal(underTitle.children, underName)}
      <CheckAtCaret editor={editor} />
      <MapWordCards card={termMeanings.card} map={termMeanings.map} orgId={orgId} orgSlug={orgSlug ?? ''} />
      <OpenQuestions ctx={ctx} client={platform} />
      <CompleteCard ctx={ctx} client={platform} />
      {!source && <PlaceFollower editor={editor} ctx={ctx} isOpen={checkedEditor === editor} />}
      {!source && <InsertEarsHost documentId={documentInfo.id} editor={editor} />}
      {!outside && !source && <QualityTargetsHost ctx={ctx} orgSlug={orgSlug} />}
      {!outside && !source && documentInfo.kind === 'requirements' && <AiBehaviorHost ctx={ctx} orgSlug={orgSlug} projectKey={projectKey} />}
      {!outside && !source && documentInfo.kind === 'requirements' && <SharedRequirementsHost ctx={ctx} orgSlug={orgSlug} projectKey={projectKey} />}
      <RuleVariantsHost ctx={ctx} variants={variants} />
      {documentInfo.kind === 'requirements' && <GoalsHost ctx={ctx} goals={goals} orgSlug={orgSlug} projectKey={projectKey} />}
      {!shared && !source && <DesignDocsHost orgId={orgId} projectId={projectId} documentId={documentInfo.id} editor={editor} part={part} isDesign={documentInfo.kind === 'design' || documentInfo.kind === 'system_design'} mayDecide={projectAllowed.includes('document.edit') && !guest} />}
      {!outside && <ShareDialogHost orgId={orgId} projectId={projectId} specId={specId} documentId={documentInfo.id} title={agentLabel ?? documentInfo.title} kind={documentInfo.kind} />}
    </>
  )
  const refused = refusal && <Notice>{refusal.words}</Notice>
  // Whoever approved the document hears that, and not also that it can be read only now
  const said = <div className="sr-only" role="status" data-aside={shownReason && announcement === t(shownReason) ? '' : undefined} data-editor-announcement="">{announcement}</div>

  // DPH-6: what is open on a page of requirements, for its bar and its panel
  const withCases = (page: ReactNode) => <PageCasesProvider client={platform} ctx={ctx} editor={checkedEditor === editor ? editor : null}>{page}</PageCasesProvider>

  if (frame) return withCases(
    <div className="flex min-w-0 flex-col gap-3" data-spec-editor={documentInfo.kind} data-editor-mode={mode}>
      {bar && (
        <InFrame part="bar">
          <BarWithPeople bar={bar} ctx={ctx} provider={collab.provider} generation={collab.generation} user={user} />
        </InFrame>
      )}
      {/* Editing is what everybody expects of a text; that it is something else has to be seen before somebody types */}
      <InFrame part="phases">{mode !== 'editing' && <span className="frame-mode" title={t('specs.editor.mode.shortcut', { shortcut: shortcutText(mode, mac) })} data-frame-mode={mode}>{t(MODE_LABEL_KEYS[mode])}</span>}</InFrame>
      <TextMenu
        ctx={ctx}
        options={options}
        mode={mode}
        onMode={chooseMode}
        withheld={withheld && t(reasonKey ?? 'specs.editor.status.off')}
        terms={termMeanings}
        onOutline={source ? null : () => {
          frame.showOutline(true)
          focusSoon(() => document.querySelector<HTMLElement>('.frame-outline button'))
        }}
      />
      <WithheldAlert
        why={record || featureOff ? null : withheld}
        approval={{ words: approvedWords, key: `approved:${documentInfo.id}:${approvedAt ?? ''}`, isOwn: isOwnApproval }}
        onSuggest={mode !== 'suggesting' && usable.includes('suggesting') ? () => chooseMode('suggesting') : null}
      />
      <InFrame part="outline">{!source && hasOutline && <EditorOutline editor={editor} kind={ctx.kind} onClose={() => frame.showOutline(false)} />}</InFrame>
      {/* they hold for the text itself, not for an old version of it */}
      <InFrame part="work">{isLiveShown && besideText}</InFrame>
      <SideSections ctx={ctx} />
      <InFrame part="foot">
        {status}
        {readOnlyReason}
        {record && approvedBanner}
        {restored}
        {unsentBanners}
        {/* EDT-2: the review bar of suggestions */}
        <div className={isLiveShown ? 'contents' : 'hidden'}><DocumentBars ctx={ctx} /></div>
        {refused && <div data-paste-refused="" data-edit-refused={refusal.key}>{refused}</div>}
      </InFrame>
      {inPlaceOfText}
      <div className={isLiveShown ? 'contents' : 'hidden'} data-live-editor-area="">
        {text}
        {hosts}
      </div>
      {said}
    </div>,
  )
  return withCases(
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start" data-spec-editor={documentInfo.kind} data-editor-mode={mode} data-grouped-editor={props.groupedControls ? '' : undefined}>
      <section aria-label={documentInfo.title} className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3" data-editor-controls="">
          <div className="flex flex-wrap items-center gap-3" data-editor-control-actions="">
            {/* a guest who only reads has nothing to choose, and the page says above the text what they may do */}
            {!(guest && options.length === 1) && <ModePicker options={options} mode={mode} onChange={chooseMode} mac={mac} />}
            {mayBeTermed}
            <DocumentToolbar ctx={ctx} grouped={props.groupedControls} />
          </div>
          <Presence provider={collab.provider} generation={collab.generation} user={user} />
          {props.groupedControls && (
            <button type="button" aria-expanded={!collapsed} aria-controls={sidebarId} title={t('specs.editor.sidePanel.label')}
              aria-label={t('specs.editor.sidePanel.label')} onClick={togglePanels}
              className="grid size-9 shrink-0 place-items-center rounded-lg border border-border text-muted-foreground hover:bg-accent-tint hover:text-accent">
              <PanelIcon aria-hidden className="size-4" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1" data-editor-status="">
          {status}
          {readOnlyReason}
          {props.statusHint && collab.status === 'synced' && !featureOff && !contentError && (
            <span className="text-label-sm text-muted-foreground">{props.statusHint}</span>
          )}
        </div>
        {approvedBanner}
        {restored}
        {inPlaceOfText}
        <div className={isLiveShown ? 'contents' : 'hidden'} data-live-editor-area="">
        {/* EDT-2: the review bar of suggestions (registered by the suggestions module) */}
        <DocumentBars ctx={ctx} />
        {besideText}
        {text}
        {hosts}
        </div>
        {/* at the caret's height nobody sees the ends of a long document: the notice stays in sight, at the bottom because
            the review bar holds the top (it would cover the notice there) */}
        {refusal && (
          <div className="sticky bottom-4 z-20 rounded-md bg-background" data-paste-refused="" data-edit-refused={refusal.key}>
            {refused}
          </div>
        )}
      </section>
      {/* it stays beside a long text and scrolls on its own: the end of a long panel is reached from anywhere in the text */}
      <div
        ref={sidebar}
        id={sidebarId}
        hidden={collapsed}
        className="flex w-full shrink-0 flex-col gap-4 lg:sticky lg:top-4 lg:-mx-1 lg:max-h-[calc(100dvh-5.5rem)] lg:w-[16.5rem] lg:overflow-y-auto lg:px-1 lg:pb-1 lg:[&>*]:shrink-0"
        data-editor-sidebar=""
      >
        {!source && <EditorOutline editor={editor} kind={ctx.kind} />}
        <SidePanel ctx={ctx} onReveal={expand} />
      </div>
      {said}
    </div>,
  )
}

/**
 * Tells the page which heading the text begins with, as soon as there is a text and before it is drawn. Once only: a page
 * that wrote the name above the text, or took it away, while somebody types in that heading would move the line they are in.
 */
function useFirstHeading(editor: Editor | null, onFirstHeading: SpecDocumentEditorProps['onFirstHeading']): void {
  useBeforePaint(() => {
    if (!editor || !onFirstHeading) return
    let isGone = false
    const heading = () => (editor.isDestroyed ? undefined : firstHeadingOf(editor.state.doc))
    const read = () => {
      const words = heading()
      if (words === undefined) return
      editor.off('update', read)
      // The text has just come over the line. React would draw the page in a task of its own, and the browser the text before it
      queueMicrotask(() => {
        if (!isGone) flushSync(() => onFirstHeading(words))
      })
    }
    const words = heading()
    if (words === undefined) editor.on('update', read)
    else onFirstHeading(words)
    return () => {
      isGone = true
      editor.off('update', read)
    }
  }, [editor, onFirstHeading])
}

interface PresenceProps {
  provider: CollabProvider | null
  generation: number
  user: { id: string; name: string }
}

/** The people here, from the provider's awareness (they change rarely; carets move often and do not re-render this). */
function usePeopleHere({ provider, generation, user }: PresenceProps): PresentPerson[] {
  const [people, setPeople] = useState<PresentPerson[]>([])
  useEffect(() => {
    const self = { id: user.id, name: user.name, color: '#4b5563' }
    if (!provider) {
      setPeople([{ ...self, self: true }])
      return
    }
    const awareness = provider.awareness
    let last = ''
    const read = () => {
      const next = presentPeople(awareness.getStates(), awareness.clientID, self)
      const key = next.map(p => `${p.id}:${p.name}:${p.color}`).join('|')
      if (key === last) return
      last = key
      setPeople(next)
    }
    read()
    awareness.on('change', read)
    return () => awareness.off('change', read)
  }, [provider, generation, user.id, user.name])
  return people
}

function Presence(props: PresenceProps) {
  return <PresenceBar people={usePeopleHere(props)} />
}

/** PGE-1: the bar over the document. Who is alone here is not told so. */
function BarWithPeople({ bar, ctx, ...of }: PresenceProps & { bar: DocumentBar; ctx: SpecDocumentContext }) {
  const here = usePeopleHere(of)
  const named = useToldApart(platform, ctx.orgId, ctx.shared ? null : { id: ctx.projectId, ...(ctx.guest ? { guest: true as const } : {}) }, useMemo(() => here.map(({ id, name }) => ({ userId: id, name })), [here]))
  const people = useMemo(() => here.map((person, at) => (named[at]?.userId === person.id ? { ...person, name: named[at].name } : person)), [here, named])
  return (
    <div className="contents" data-presence={people.length}>
      <DocumentPageBar bar={bar} ctx={ctx} people={people.length > 1 ? people : []} />
    </div>
  )
}

/** So long the card waits for who approved the document. */
const WHO_APPROVED_MS = 5_000

/**
 * PGE-2: somebody whose role lets them write cannot, and what they can do instead. Who may only read anyway is not told: the
 * bar says that the document is approved. It stays closed until there is another approval. Nor is who approved it told so (QAL-1): they
 * did it themselves, and the card would stand over their chat with the agent. It is there for them only while it leads on to suggesting.
 */
function WithheldAlert({ why, approval, onSuggest }: { why: 'locked' | 'rights' | 'featureOff' | null; approval: { words: string; key: string; isOwn: boolean | null }; onSuggest: (() => void) | null }) {
  const { t } = useTranslation()
  const [isApprovalClosed, closeApproval] = useClosedAlert(approval.key)
  const [isRightsClosed, setRightsClosed] = useState(false)
  useEffect(() => {
    if (why !== 'rights') setRightsClosed(false)
  }, [why])
  // who approved it is read a moment after the lock is seen; if it does not come, the card is there without it
  const isUnknown = why === 'locked' && approval.isOwn === null
  const [isWaitedFor, setWaitedFor] = useState(false)
  useEffect(() => {
    setWaitedFor(false)
    if (!isUnknown) return
    const timer = setTimeout(() => setWaitedFor(true), WHO_APPROVED_MS)
    return () => clearTimeout(timer)
  }, [isUnknown])
  const isForOthers = approval.isOwn === false || (isUnknown && isWaitedFor)
  const understood = t('specs.frame.alert.understood')
  useDocumentAlerts('withheld', [
    why === 'locked' && !isApprovalClosed && (isForOthers || onSuggest !== null) && {
      id: 'locked',
      // that somebody else approved what they may be writing in is not put aside for the way on or for a missing test
      weight: isForOthers ? 62.3 : 30,
      kind: 'info',
      title: t('specs.frame.alert.locked.title'),
      text: approval.words,
      main: onSuggest ? { label: t('specs.frame.alert.locked.main'), onPress: onSuggest } : { label: understood, onPress: closeApproval },
      quiet: onSuggest ? { label: understood, onPress: closeApproval } : undefined,
    },
    why === 'rights' && !isRightsClosed && {
      id: 'rights',
      weight: 85,
      kind: 'warning',
      title: t('specs.frame.alert.rights.title'),
      text: t('specs.editor.readOnly.rightsChanged'),
      main: { label: understood, onPress: () => setRightsClosed(true) },
    },
  ])
  return null
}

/**
 * The outline, read again 300 ms after the document changes (at once while it is empty). It re-renders only when a
 * heading's level or text changes, not when typing moves the headings below the caret; a heading's position is read
 * when it is chosen.
 */
const EditorOutline = memo(function EditorOutline({ editor, kind, onClose }: { editor: Editor | null; kind: string; onClose?: () => void }) {
  const [entries, setEntries] = useState<OutlineEntry[]>([])
  useEffect(() => {
    if (!editor) {
      setEntries([])
      return
    }
    let timer: ReturnType<typeof setTimeout> | null = null
    let last = ''
    const read = () => {
      timer = null
      if (editor.isDestroyed) return
      const next = outlineOf(editor.state.doc, kind)
      const key = next.map(e => `${e.level}:${e.text}`).join('\n')
      if (key === last) return
      last = key
      setEntries(next)
    }
    // while no outline is shown (the document's text is still arriving, or it has no heading yet) a change is read at
    // once: the outline then comes with the text, instead of 300 ms later, when it would move the side panel below it
    // down under a pointer already on one of its tabs (a click lost that way, in Firefox and WebKit, #818). It reads
    // the top-level nodes only, so this costs little on a long document without headings
    const onUpdate = () => {
      if (last === '') read()
      else if (timer === null) timer = setTimeout(read, 300)
    }
    read()
    editor.on('update', onUpdate)
    return () => {
      editor.off('update', onUpdate)
      if (timer !== null) clearTimeout(timer)
    }
  }, [editor, kind])
  const go = useCallback(
    (index: number) => {
      if (!editor || editor.isDestroyed) return
      const entry = outlineOf(editor.state.doc, kind)[index]
      if (!entry) return
      const inside = Math.min(entry.pos + 1, editor.state.doc.content.size)
      revealRange(editor, { from: inside, to: inside }, { toTop: true })
    },
    [editor, kind],
  )
  return <Outline entries={entries} onGo={go} onClose={onClose} />
})

interface LiveEditorProps {
  provider: CollabProvider
  doc: Y.Doc
  kind: SpecDocumentKind
  title: string
  user: { id: string; name: string }
  mode: SpecEditorMode
  usable: readonly SpecEditorMode[]
  synced: boolean
  /** While the text is not here: what it waits for; null where the page says itself why there is none. */
  waitsFor: 'server' | 'network' | null
  /** What the server stored last stands in its place, to read (`StoredText`). */
  isStored: boolean
  onStored: (isStored: boolean) => void
  contentError: boolean
  suggest: ReturnType<typeof useSuggestModeController>
  access: 'write' | 'read' | null
  ctx: SpecDocumentContext
  onEditor: (editor: Editor | null) => void
  onSelection: (selection: SpecDocumentContext['selection']) => void
  /** `files`: the names of the files the sentence is about. */
  onRefused: (key: string, files?: string) => void
  onContentError: () => void
  onAnnounce: (text: string) => void
  /** The page has a `DocumentFrame`: what can be done with the text stands at the text. */
  isInFrame: boolean
  guestPathOf: ((href: string) => string | null) | undefined
}

function LiveEditor({ provider, doc, kind, title, user, mode, usable, synced, waitsFor, isStored, onStored, contentError, suggest, access, ctx, onEditor, onSelection, onRefused, onContentError, onAnnounce, isInFrame, guestPathOf }: LiveEditorProps) {
  const { t } = useTranslation()
  const guest = ctx.guest === true
  const area = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<MenuPlace | null>(null)
  const [chosenByPage, setChosenByPage] = useState(0)
  const [hasContent, setHasContent] = useState(() => doc.getXmlFragment(SPEC_COLLAB_FIELD).length > 0)
  const callbacks = useRef({ onRefused, onContentError, guestPathOf, documentId: ctx.documentId, t })
  callbacks.current = { onRefused, onContentError, guestPathOf, documentId: ctx.documentId, t }

  // Typing waits for the server's copy or a non-empty offline copy: nothing is typed into an empty page that the
  // document's real text then lands around
  useEffect(() => {
    if (hasContent) return
    const fragment = doc.getXmlFragment(SPEC_COLLAB_FIELD)
    let isGone = false
    // The text of the copy on this device is drawn: the page opens it for writing in the same step (useCollabDocument.ts says why)
    const check = () => {
      if (fragment.length > 0) queueMicrotask(() => {
        if (!isGone) flushSync(() => setHasContent(true))
      })
    }
    void provider.whenLoaded().then(check, () => undefined)
    doc.on('update', check)
    return () => {
      isGone = true
      doc.off('update', check)
    }
  }, [doc, hasContent, provider])

  // made once per editor: TipTap reads the extensions when it creates the editor, not on later renders
  const extensions = useMemo(
    () =>
      specPageExtensions({
        kind,
        t,
        doc,
        provider,
        user: { name: user.name, color: '#4b5563' },
        selfId: user.id,
        documentId: ctx.documentId,
        fullDepth: () => flagsStore.isSetOn(ctx.orgId, 'specs.full_depth'),
        // SPC-17: pasted, dropped and inserted images are uploaded; attachment images load once known to be this project's.
        // KB-3: a knowledge note holds text only (images are knowledge files of their own): pasted images are left out;
        // so does an API contract (DSI-1).
        ...(kind === 'knowledge' || kindIsSource(kind) ? {} : { attachments: { orgId: ctx.orgId, projectId: ctx.projectId, documentId: ctx.documentId, deps: { client: platform }, onMessage: (key: string, files?: string) => callbacks.current.onRefused(key, files), frames: () => ensureWebFrames({ crash: webCrashReporter }) } }),
        ...(guest ? { guest: { orgId: ctx.orgId, pathOf: (href: string) => callbacks.current.guestPathOf?.(href) ?? null } } : {}),
        onRefused: reason => callbacks.current.onRefused(reason === 'frontMatter' ? frontMatterRefusalKey(kind) : reason === 'hiddenLeftOut' ? 'specs.editor.pasteHidden' : reason === 'picturesLeftOut' ? 'specs.editor.attachments.leftOut' : reason === 'picturesEditingOnly' ? 'specs.editor.embeds.editingOnly' : pasteRefusalKey(kind)),
        // a pressed link that leads nowhere says why, where a refused paste does; the links of a document of no project are not looked up
        onLink: key => callbacks.current.onRefused(key === 'specs.editor.link.unread' && ctx.shared ? 'specs.editor.link.shared' : key),
        // editing pauses (the binding writes nothing while the content does not fit); say why, and reload to go on
        onInvalidContent: error => {
          reportEditorProblem(error, 'contentError', callbacks.current.documentId)
          callbacks.current.onContentError()
        },
      }),
    [doc, guest, kind, provider, t, user.id, user.name, ctx.documentId, ctx.orgId, ctx.projectId, ctx.shared],
  )
  const attributes = useMemo(
    () => ({
      class: 'spec-editor-content',
      role: 'textbox',
      'aria-multiline': 'true',
      'aria-label': t('specs.editor.editorLabel', { title }),
      'data-spec-editor-content': kind,
      spellcheck: kindIsSource(kind) ? 'false' : 'true',
    }),
    [kind, t, title],
  )
  // One editor for the document (`[doc]`). Without that list TipTap hands the editor its options again after every render of
  // this component, and ProseMirror then draws the text from its own state: what the browser had just written (an input
  // method, a correction of the spelling, dictation) and ProseMirror had not read yet was gone.
  const editor = useEditor({ extensions, editable: false, editorProps: { attributes }, immediatelyRender: true, shouldRerenderOnTransaction: false }, [doc])
  const drawnAttributes = useRef(attributes)
  useEffect(() => {
    if (!editor || editor.isDestroyed || drawnAttributes.current === attributes) return
    drawnAttributes.current = attributes
    editor.view.setProps({ attributes })
  }, [editor, attributes])

  // Before the text of a copy on this device is drawn: what stands at its name is put into it, and the page reads whether it writes the name
  useBeforePaint(() => {
    onEditor(editor)
    return () => onEditor(null)
  }, [editor, onEditor])

  const ready = synced || hasContent
  // Once a try to open it live came to nothing, each further one waits behind what stands there already
  const [isAway, setAway] = useState(false)
  const staysAway = !ready && waitsFor !== null && (isAway || waitsFor === 'network')
  if (isAway !== staysAway) setAway(staysAway)
  const wait = ready ? null : staysAway ? 'network' : waitsFor
  useEffect(() => {
    if (wait === 'network') return () => onStored(false)
  }, [onStored, wait])
  const showStored = useCallback(() => onStored(true), [onStored])
  // The editor draws the text before this component hears that it is there. What stands for the text goes in that moment:
  // it lies after the text, which would push it down the page first.
  useEffect(() => {
    if (!editor || editor.isDestroyed || !wait) return
    const onText = () => {
      if (!editor.isEmpty) for (const one of area.current?.querySelectorAll<HTMLElement>('[data-editor-loading], [data-editor-not-here]') ?? []) one.hidden = true
    }
    editor.on('transaction', onText)
    return () => {
      editor.off('transaction', onText)
    }
  }, [editor, wait])
  const suggesting = mode === 'suggesting' && suggest !== null && usable.includes('suggesting')
  const mayWrite = !contentError && ((mode === 'editing' && usable.includes('editing')) || suggesting)
  const editable = ready && mayWrite
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    if (editor.isEditable !== editable) editor.setEditable(editable, false)
  }, [editor, editable, ready, contentError])
  // A text that comes is opened for writing just before it is drawn. After it, the browser would work out the look of every line a
  // second time: a tenth of a second in 512 KB. The effect above has the last word, once this component heard of the text
  useEffect(() => {
    if (!editor || editor.isDestroyed || ready || !mayWrite) return
    const onText = ({ nextState }: { nextState: EditorState }) => {
      if (!editor.isEditable && nextState.doc.childCount > LARGE_DOCUMENT_BLOCKS) editor.setEditable(true, false)
    }
    editor.on('beforeTransaction', onText)
    return () => {
      editor.off('beforeTransaction', onText)
    }
  }, [editor, mayWrite, ready])

  // Suggesting hands the editor to SPC-04's controller while it is on: writing straight into the shared document
  // while the socket lets this person write, else through the API. Only a change of these turns it off and on: a part of
  // the app's texts that loads later (another `t`) came while the person typed, and cut their first words in two.
  const suggestAccess = access ?? 'read'
  useEffect(() => {
    if (!editor || !suggesting || !suggest) return
    suggest.enable(editor, {
      orgId: ctx.orgId,
      documentId: ctx.documentId,
      kind,
      access: suggestAccess,
      userId: user.id,
      t: (key, values) => callbacks.current.t(key, values),
      notify: key => callbacks.current.onRefused(key),
    })
    return () => suggest.disable(editor)
  }, [ctx.documentId, ctx.orgId, editor, kind, suggest, suggestAccess, suggesting, user.id])

  // Pending suggestions are drawn in every mode, with who proposed each (SPC-04)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    // SGN-2.2: a guest sees the marks, not who made each: the list of suggestions is not theirs to read
    return installSuggestionMarks(editor, { records: guest ? NO_RECORDS : suggestionRecordsFor(platform, ctx.orgId, ctx.documentId), t })
  }, [ctx.documentId, ctx.orgId, editor, guest, t])

  // Comment highlights and markers, Ctrl+Alt+M and a `?thread=` link, in every mode (SPC-05)
  const allowedKey = ctx.allowed.join(',')
  const eventsProject = eventsProjectOf(ctx)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    return attachComments(editor, { client: platform, orgId: ctx.orgId, projectId: eventsProject, documentId: ctx.documentId, kind, allowed: allowedKey.split(','), t, mac: isMac })
  }, [allowedKey, ctx.documentId, ctx.orgId, eventsProject, editor, kind, t])

  // `#<part>` of the tree beside the document (PGE-4), or of an Ask the agent citation (SAG-09): the document opens at that part
  // once its text arrives, and goes to another one without loading the page again
  const hash = useShellHash()
  const asked = usePlaceAsked()
  const openedAt = useRef<Editor | null>(null)
  useEffect(() => {
    if (!editor || editor.isDestroyed || typeof window === 'undefined') return
    const isOpening = openedAt.current !== editor
    openedAt.current = editor
    // on a phone the focus would bring up the keyboard over the place
    return followPlace(editor, { kind, hash, isOpening, takesFocus: !isOpening && !window.matchMedia('(pointer: coarse)').matches })
  }, [asked, ctx.documentId, editor, hash, kind])
  useEffect(() => {
    if (!editor || !synced) return
    return tellGonePlace(editor, { kind, hash, onGone: ({ number, isCriterion }) => toast.info(t(isCriterion ? 'specs.editor.placeGone.criterion' : 'specs.editor.placeGone.requirement', { number }), { id: 'document-place-gone' }) })
  }, [asked, ctx.documentId, editor, hash, kind, synced, t])

  // `?block=<n>` of a search result: the document opens at that block once its text arrives, with the words marked
  // for 3 s; so does a result of this document chosen while it is open (SPC-14)
  useEffect(() => {
    if (!editor || editor.isDestroyed || typeof window === 'undefined') return
    return followSearchBlock(editor, { documentId: ctx.documentId, search: window.location.search, url: `${window.location.pathname}${window.location.search}` })
  }, [ctx.documentId, editor])

  // The selection, for the selection menu and the actions' `ctx.selection` (state changes only when text is selected)
  useEffect(() => {
    if (!editor) return
    let had = false
    let shown = false
    const words = followChosenWords(editor)
    const putMenu = () => {
      shown = true
      setChosenByPage(words.turn())
      if (area.current) setPlace(placeOfSelection(editor, area.current) ?? { top: 0, left: 0 })
    }
    const hideMenu = () => {
      shown = false
      setPlace(null)
    }
    const read = () => {
      const { from, to, empty } = editor.state.selection
      if (empty) {
        if (had) {
          had = false
          onSelection(null)
          hideMenu()
        }
        return
      }
      had = true
      onSelection({ from, to, text: editor.state.doc.textBetween(from, to, '\n', ' ').slice(0, SELECTION_TEXT_MAX) })
      putMenu()
    }
    // the menu lies on the text: it goes while the person writes elsewhere, such as the comment on these words, and comes back with the caret
    const elsewhere = (event: FocusEvent) => {
      if (!(event.target instanceof Element) || area.current?.contains(event.target)) return
      // what stands behind More is drawn at the end of the page
      if (!event.target.closest('[data-selection-more-entries]')) hideMenu()
    }
    // what loads later (the marks behind the rules, a picture) moves the selected text, such as the suggestion that a
    // link opens: the menu goes with it, below the words and not on them
    const moved = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (shown && !editor.isDestroyed) putMenu()
    })
    if (area.current) moved?.observe(area.current)
    editor.on('selectionUpdate', read)
    editor.on('focus', read)
    document.addEventListener('focusin', elsewhere)
    return () => {
      words.stop()
      editor.off('selectionUpdate', read)
      editor.off('focus', read)
      document.removeEventListener('focusin', elsewhere)
      moved?.disconnect()
    }
  }, [editor, onSelection])

  // Where others edit, said politely at most once per 10 s
  useEffect(() => {
    if (!editor) return
    const awareness = provider.awareness
    const announcer = createAnnouncer()
    const onChange = () => {
      if (Date.now() - announcer.lastAt < ANNOUNCE_EVERY_MS || editor.isDestroyed) return
      const ystate = ySyncPluginKey.getState(editor.state) as { doc: Y.Doc; type: Y.XmlFragment; binding: { mapping: Map<unknown, unknown> } | null } | undefined
      if (!ystate?.binding) return
      // read for the caret of somebody else only: one's own moves with every key
      let outline: readonly OutlineEntry[] | null = null
      const carets: Array<{ id: string; name: string; section: string | null }> = []
      for (const [clientId, state] of awareness.getStates()) {
        if (clientId === awareness.clientID) continue
        const person = (state as { user?: { id?: unknown; name?: unknown }; cursor?: { head?: unknown } | null }) ?? {}
        if (typeof person.user?.id !== 'string' || person.user.id === user.id || !person.cursor?.head) continue
        let pos: number | null = null
        try {
          pos = relativePositionToAbsolutePosition(ystate.doc, ystate.type, Y.createRelativePositionFromJSON(person.cursor.head), ystate.binding.mapping as never)
        } catch {
          pos = null
        }
        if (pos === null) continue
        carets.push({ id: person.user.id, name: typeof person.user.name === 'string' ? person.user.name : '?', section: sectionAt((outline ??= outlineOf(editor.state.doc, kind)), pos) })
      }
      const next = nextAnnouncement(announcer, carets, Date.now())
      if (next) onAnnounce(t('specs.editor.presence.editingIn', next))
    }
    awareness.on('change', onChange)
    return () => awareness.off('change', onChange)
  }, [editor, onAnnounce, provider, t, user.id, kind])

  // ?perf=1: input-to-paint and the first synced paint
  useEffect(() => {
    const perf = specEditorPerf()
    if (!perf || !editor) return
    // tiptap mounts the view after the editor exists ('create' follows the mount); its element is there only then
    let stop: (() => void) | null = null
    const start = () => {
      if (stop === null && !editor.isDestroyed) stop = measureInputToPaint(editor.view.dom, perf)
    }
    if (editor.isInitialized) start()
    else editor.on('create', start)
    return () => {
      editor.off('create', start)
      stop?.()
    }
  }, [editor])
  useEffect(() => {
    const perf = specEditorPerf()
    if (perf && synced && editor) markSyncedPaint(perf)
  }, [editor, synced])

  return (
    <div ref={area} className={wait ? 'spec-editor spec-editor-waits relative min-h-[max(50vh,22rem)]' : 'spec-editor relative'} aria-busy={wait === 'server'} data-editor-editable={editable} data-editor-ready={ready}>
      <EditorContent editor={editor} className={wait === 'network' && isStored ? 'hidden' : undefined} />
      {/* A page without a word looks like one that nobody wrote yet. This lies over the empty line of the text, under the line of facts, so that the text stands where it stays when it comes */}
      {wait === 'server' && <LoadingRows rows={5} label={t('specs.project.spec.loading')} className="absolute inset-x-0 -mt-8" data-editor-loading="" />}
      {wait === 'network' && <StoredText client={platform} orgId={ctx.orgId} documentId={ctx.documentId} kind={kind} title={title} onShown={showStored} />}
      {/* EDT-4: the table menu while the caret is in a table, in Editing only */}
      {!kindIsSource(kind) && <TableMenu editor={editor} area={area} enabled={editable && !suggesting} />}
      {isInFrame ? <SelectionBar ctx={ctx} place={place} chosenByPage={chosenByPage} /> : <SelectionMenu ctx={ctx} place={place} />}
      {isInFrame && <SlashMenu ctx={ctx} area={area} enabled={editable} />}
      <CheckCard editor={editor} area={area} />
    </div>
  )
}
