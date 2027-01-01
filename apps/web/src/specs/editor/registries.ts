/**
 * The spec page's extension points (SPC-03 step 7), the names later issues use to add to the page without editing it:
 *
 * - `registerSpecSidePanel`: a tab of the side panel (SPC-04 Suggestions, SPC-05 Comments, SPC-06 History, SPC-07
 *   Approvals, SPC-08 Checks).
 * - `registerSpecDocumentAction`: a button of the document toolbar (`placement: 'toolbar'`) or of the selection menu
 *   (`'selection'`), for SAG-01, SAG-08 and SAG-09. In the frame of a document its `place` says where it stands (PGE-2).
 * - `registerSuggestModeController`: what Suggesting does (SPC-04). Until one is registered, Suggesting is shown
 *   disabled with "Coming soon".
 * - `registerSpecDocumentBar`: a bar above the document, in the editor's area (EDT-2's review bar of suggestions). It
 *   draws nothing while it has nothing to show (its component answers null).
 * - `showSpecSidePanel`: an action opens its panel's tab (SAG-01's Draft with agent opens the job panel).
 * - EDT-7: on a document shared with the person (`ctx.shared`), only the panels and actions registered with
 *   `shared: true` show. They read nothing of the project (its members, its events, its other documents), which
 *   answers 404 to someone the document is only shared with.
 * - SGN-7: for somebody with a role on a part of the project only (`ctx.part`), only those registered with `part: true`
 *   show: they read routes whose answers are filtered for the person (docs/specs/areas.md).
 * - SGN-2.2: for a guest (`ctx.guest`), somebody of another organisation, only those registered with `guest: true` show:
 *   the comments. A guest's other routes answer 404 (docs/specs/guests.md).
 *
 * Ids are unique: a second registration of an id throws. Each `register…` returns a function that removes it again
 * (tests, hot reload). The page reads the lists through `useSpecRegistry`, so a registration after the page opened
 * shows at once.
 */
import { useSyncExternalStore } from 'react'
import type { Editor } from '@tiptap/core'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import type { LucideIcon } from 'lucide-react'

export type SpecEditorMode = 'editing' | 'suggesting' | 'viewing'

/** The document in a sentence or a heading of its own: its spec and its title. */
export const nameOfDocument = ({ kind, title, specTitle }: Pick<SpecDocumentContext, 'kind' | 'title' | 'specTitle'>): string => (title && specTitle ? `${specTitle}: ${title}` : (title ?? specTitle ?? kind))

/** What a panel's `visible` and an action's `visible` and `run` are given. */
export interface SpecDocumentContext {
  orgId: string
  projectId: string
  /** Null for a project's product and steering documents (SPC-08). */
  specId: string | null
  documentId: string
  kind: SpecDocumentKind
  /** A project document's name (SPC-08: `product`, `tech`, `structure`, …); null or absent for a spec's document. */
  name?: string | null
  /** The document's title and that of its spec, for a sentence that names the document. */
  title?: string
  specTitle?: string | null
  editor: Editor | null
  /** The selected text, or null without a selection. */
  selection: { from: number; to: number; text: string } | null
  allowed: readonly string[]
  mode: SpecEditorMode
  /** The document is approved (SPC-07): a decision on a suggestion reopens its phase first. */
  locked?: boolean
  /**
   * EDT-7: the document is shared with this person, who has no role in its project (or a smaller one): `allowed` is
   * what the share gives on this document, and the project's own routes answer 404.
   */
  shared?: boolean
  /** SGN-2.2: the person is a guest of the organisation, with rights on single documents only (always `shared` too). */
  guest?: boolean
  /** In a personal space nobody else is there to share it with. */
  alone?: boolean
  /** PGE-7: with `shared`, the document is a one-page summary: who has the project knows it from the list of its summaries. */
  onePage?: boolean
  /** SGN-7: the person has a role on a part of the project only: what is about all of it is not theirs. */
  part?: boolean
  /** PGE-2: there is no agent for this person here, because the organisation keeps it from its guests. */
  withoutAgent?: boolean
  /**
   * KB-3: whom a comment may @-mention on a document opened as `shared` that is not shared with the person (a knowledge
   * note): its project's members, or the organisation's members for one of the organisation's own notes. Without it,
   * the project's members, and nobody on a shared document.
   */
  mentionPeople?: MentionPeopleFrom
  /**
   * KB-3: the project's event stream answers this person although the document is opened as `shared` (a knowledge
   * note, whose project, or the organisation's knowledge project, streams to everyone who reads it): comments,
   * versions and restores of others show at once instead of when read again.
   */
  projectEvents?: boolean
}

/** Where the people a comment may mention come from (KB-3); with a document, the guests who may open it too (SGN-2). */
export type MentionPeopleFrom = { projectId: string; documentId?: string } | { org: true }

/** The project whose event stream the document's panels follow: none on a document only shared with the person. */
export function eventsProjectOf(ctx: Pick<SpecDocumentContext, 'shared' | 'projectEvents' | 'projectId'>): string | null {
  return ctx.shared && !ctx.projectEvents ? null : ctx.projectId
}

export interface SpecSidePanel {
  id: string
  /** The i18n key of the tab's name. */
  titleKey: string
  /** Where the tab goes: lower first, then in registration order (100 when absent). The first shown tab opens. */
  order?: number
  component: (props: { ctx: SpecDocumentContext }) => unknown
  visible(ctx: SpecDocumentContext): boolean
  /** Whether the page's address asks for this tab when the page opens (`location.search`; SAG-06's `?drift=<id>`). */
  openOnLoad?(search: string): boolean
  /**
   * LIV-5: whether the address that asks for this tab leaves what stands beside the text of a `DocumentFrame` as it is: the tab is
   * chosen, and seen once the person opens the panel.
   */
  openBehind?(search: string): boolean
  /** As at an action: an agent fills it, so it is not there on a page without one (`ctx.withoutAgent`). */
  needsAgent?: boolean
  /** EDT-7: also shown on a document shared with the person (`ctx.shared`): it reads only the document's own routes. */
  shared?: boolean
  /** SGN-2.2: also shown to a guest (`ctx.guest`): it reads only routes that let guests in. */
  guest?: boolean
  /** SGN-7: also shown to somebody with a role on a part of the project (`ctx.part`): it reads only routes that are filtered for them. */
  part?: boolean
}

/**
 * PGE-2: where an action stands in the frame of a document.
 *
 * - `bar`: a button of the bar. There is room for two on each document (a test counts them).
 * - `menu`: an entry behind the three dots. An action that names no place goes there.
 * - `selection`: the small bar at selected text.
 * - `slash`: adds something at the caret: in the list that `/` opens in the text, and in the menu under Add to the text.
 * - `panel`: the panel beside the text has it already, so it is a button nowhere else.
 */
export const DOCUMENT_ACTION_PLACES = ['bar', 'menu', 'selection', 'slash', 'panel'] as const
export type DocumentActionPlace = (typeof DOCUMENT_ACTION_PLACES)[number]

/** The groups of the menu behind the three dots, in their order. */
export const DOCUMENT_MENU_GROUPS = ['work', 'insert', 'agent', 'see', 'take', 'place', 'repository', 'danger'] as const
export type DocumentMenuGroup = (typeof DOCUMENT_MENU_GROUPS)[number]

export interface SpecDocumentAction {
  id: string
  /** The i18n key of the button's name. */
  labelKey: string
  /** Where it stands in a document without the frame. Without it, it is in the frame only. */
  placement?: 'toolbar' | 'selection'
  /** Where it stands in the frame of a document. */
  place?: DocumentActionPlace
  /** Its group in the menu; without one it goes to Work on it. An action with the place `slash` is under Add to the text. */
  group?: DocumentMenuGroup
  icon?: LucideIcon
  /** Other words for the menu, where the button's name does not say enough beside the others. */
  menuKey?: string
  /** Lower first, in the bar over the document and in the one at selected text (there bold has 30 and link 40); 100 without one. */
  order?: number
  /** At selected text: behind More, because the small bar has room for a few. */
  isMore?: boolean
  /** PGE-2: it asks the agent, so it is not there on a page without one (`ctx.withoutAgent`). */
  needsAgent?: boolean
  /** The keys that do the same, as the person reads them. The one who registers it listens for them. */
  keys?(mac: boolean): string
  /** EDT-7: also shown on a document shared with the person (`ctx.shared`): it reads only the document's own routes. */
  shared?: boolean
  /** SGN-2.2: also shown to a guest (`ctx.guest`): it reads only routes that let guests in. */
  guest?: boolean
  /** SGN-7: also shown to somebody with a role on a part of the project (`ctx.part`): it reads only routes that are filtered for them. */
  part?: boolean
  visible(ctx: SpecDocumentContext): boolean
  run(ctx: SpecDocumentContext): void | Promise<void>
}

/** EDT-2: a bar above the document. */
export interface SpecDocumentBar {
  id: string
  component: (props: { ctx: SpecDocumentContext }) => unknown
  /** PGE-2: as at an action. */
  needsAgent?: boolean
  visible(ctx: SpecDocumentContext): boolean
  /** EDT-7: also shown on a document shared with the person (`ctx.shared`): it reads only the document's own routes. */
  shared?: boolean
  /** SGN-2.2: also shown to a guest of the document (`ctx.guest`). */
  guest?: boolean
  /** SGN-7: also shown to somebody with a role on a part of the project (`ctx.part`): it reads only routes that are filtered for them. */
  part?: boolean
}

/** What Suggesting is turned on with. */
export interface SuggestModeContext {
  orgId: string
  documentId: string
  kind: SpecDocumentKind
  /** `write` while the socket lets this person write (marks go straight into the shared document), else `read`. */
  access: 'write' | 'read'
  userId: string
  t: (key: string, values?: Record<string, unknown>) => string
  /** A sentence (an i18n key) the page shows and says aloud, such as why a change cannot be suggested. */
  notify: (key: string) => void
}

export interface SuggestModeController {
  enable(editor: Editor, ctx: SuggestModeContext): void
  disable(editor: Editor): void
}

/** The ids of side panels and document actions: lower-case words with dots or hyphens (checked at registration). */
export const REGISTRY_ID = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/
const ID = REGISTRY_ID

class Registry<T extends { id: string }> {
  private items: readonly T[] = []
  private listeners = new Set<() => void>()

  constructor(private readonly what: string) {}

  register(item: T): () => void {
    if (!ID.test(item.id)) throw new Error(`${this.what} id "${item.id}" must be lower-case words with dots or hyphens`)
    if (this.items.some(existing => existing.id === item.id)) throw new Error(`${this.what} "${item.id}" is already registered`)
    this.items = [...this.items, item]
    this.emit()
    return () => {
      const before = this.items
      this.items = this.items.filter(existing => existing !== item)
      if (this.items !== before) this.emit()
    }
  }

  list = (): readonly T[] => this.items

  /** The same items as a new list: whoever reads it asks each `visible` again. */
  refresh(): void {
    this.items = [...this.items]
    this.emit()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

export const sidePanels = new Registry<SpecSidePanel>('Side panel')
export const documentActions = new Registry<SpecDocumentAction>('Document action')
export const documentBars = new Registry<SpecDocumentBar>('Document bar')

let suggestController: SuggestModeController | null = null
const suggestListeners = new Set<() => void>()

export function registerSpecSidePanel(panel: SpecSidePanel): () => void {
  return sidePanels.register(panel)
}

/** A panel whose `visible` depends on something it reads (DSI-2) says that the answer is in: the tabs are drawn again. */
export function refreshSpecSidePanels(): void {
  sidePanels.refresh()
}

export function registerSpecDocumentAction(action: SpecDocumentAction): () => void {
  if (action.placement !== 'toolbar' && action.placement !== 'selection' && !(action.placement === undefined && action.place)) throw new Error(`Document action "${action.id}" needs placement toolbar or selection, or a place in the frame of a document`)
  if (action.place !== undefined && !DOCUMENT_ACTION_PLACES.includes(action.place)) throw new Error(`Document action "${action.id}" has no place "${String(action.place)}"`)
  return documentActions.register(action)
}

/** EDT-2: a bar above the document, in registration order. */
export function registerSpecDocumentBar(bar: SpecDocumentBar): () => void {
  return documentBars.register(bar)
}

/** SPC-04 registers what Suggesting does; a second controller throws. */
export function registerSuggestModeController(controller: SuggestModeController): () => void {
  if (suggestController) throw new Error('A suggest mode controller is already registered')
  suggestController = controller
  for (const listener of [...suggestListeners]) listener()
  return () => {
    if (suggestController !== controller) return
    suggestController = null
    for (const listener of [...suggestListeners]) listener()
  }
}

export function suggestModeController(): SuggestModeController | null {
  return suggestController
}

/** The last request to open a side panel tab (`seq` grows with each), for the page's side panel. */
export interface SidePanelRequest {
  id: string
  seq: number
  /** The page stays where it is, also when the panel is out of sight: the person is shown a place of the text. */
  isQuiet: boolean
  /** The link that led to the page asked, not something the person pressed in it. */
  isByLink?: boolean
  /** PGE-3: what is shown belongs to a line of the text, and stands beside that where the page has room. */
  isAtLine?: boolean
  /** The person is shown a place of the text at the same time: the panel stands beside the text where there is room, and never comes over it. */
  isBeside?: boolean
}

let panelRequest: SidePanelRequest | null = null
const panelRequestListeners = new Set<() => void>()

/** Opens the side panel's tab `id` on the page (an action shows its result there). An id not shown is ignored. */
export function showSpecSidePanel(id: string, { isQuiet = false, isByLink = false, isAtLine = false, isBeside = false }: Partial<Omit<SidePanelRequest, 'id' | 'seq'>> = {}): void {
  panelRequest = { id, seq: (panelRequest?.seq ?? 0) + 1, isQuiet, ...(isByLink ? { isByLink } : {}), ...(isAtLine ? { isAtLine } : {}), ...(isBeside ? { isBeside } : {}) }
  for (const listener of [...panelRequestListeners]) listener()
}

function subscribePanelRequest(listener: () => void): () => void {
  panelRequestListeners.add(listener)
  return () => panelRequestListeners.delete(listener)
}

const currentPanelRequest = (): SidePanelRequest | null => panelRequest

export function useSpecSidePanelRequest(): SidePanelRequest | null {
  return useSyncExternalStore(subscribePanelRequest, currentPanelRequest, currentPanelRequest)
}

function subscribeSuggest(listener: () => void): () => void {
  suggestListeners.add(listener)
  return () => suggestListeners.delete(listener)
}

export function useSpecSidePanels(): readonly SpecSidePanel[] {
  return useSyncExternalStore(sidePanels.subscribe, sidePanels.list, sidePanels.list)
}

export function useSpecDocumentActions(): readonly SpecDocumentAction[] {
  return useSyncExternalStore(documentActions.subscribe, documentActions.list, documentActions.list)
}

export function useSpecDocumentBars(): readonly SpecDocumentBar[] {
  return useSyncExternalStore(documentBars.subscribe, documentBars.list, documentBars.list)
}

export function useSuggestModeController(): SuggestModeController | null {
  return useSyncExternalStore(subscribeSuggest, suggestModeController, suggestModeController)
}

/**
 * Whether a panel or action shows in `ctx`: its `visible`, where one that throws hides it and is reported (never a
 * blank page). On a shared document (EDT-7) only those registered with `shared: true`, for a guest (SGN-2.2) only those
 * registered with `guest: true`, with a role on a part of the project (SGN-7) only those with `part: true`.
 */
export function isShown(item: { id: string; shared?: boolean; guest?: boolean; part?: boolean; visible(ctx: SpecDocumentContext): boolean; needsAgent?: boolean }, ctx: SpecDocumentContext, report: (error: unknown, id: string) => void): boolean {
  if (ctx.shared === true && item.shared !== true) return false
  if (ctx.guest === true && item.guest !== true) return false
  if (ctx.part === true && item.part !== true) return false
  if (ctx.withoutAgent === true && item.needsAgent === true) return false
  try {
    return item.visible(ctx) === true
  } catch (error) {
    report(error, item.id)
    return false
  }
}

/** The actions of a placement that show in `ctx`, in registration order. */
export function shownActions(actions: readonly SpecDocumentAction[], placement: 'toolbar' | 'selection', ctx: SpecDocumentContext, report: (error: unknown, id: string) => void): SpecDocumentAction[] {
  return actions.filter(action => action.placement === placement && (placement !== 'selection' || ctx.selection !== null) && isShown(action, ctx, report))
}

/** PGE-2: the actions of a place of the frame that show in `ctx`, in registration order. */
export function actionsAt(actions: readonly SpecDocumentAction[], place: DocumentActionPlace, ctx: SpecDocumentContext, report: (error: unknown, id: string) => void): SpecDocumentAction[] {
  return actions.filter(action => (action.place ?? 'menu') === place && (place !== 'selection' || ctx.selection !== null) && isShown(action, ctx, report))
}

/**
 * Development and test builds put the three `register…` functions on `window.__nexgileSpecRegistries`, so the
 * end-to-end tests can register a test panel, action or controller (AC11). A production build has none.
 */
export const SPEC_REGISTRIES_GLOBAL = '__nexgileSpecRegistries'
if ((Boolean(import.meta.env?.DEV) || import.meta.env?.MODE === 'test') && typeof window !== 'undefined') {
  ;(window as unknown as Record<string, unknown>)[SPEC_REGISTRIES_GLOBAL] = { registerSpecSidePanel, registerSpecDocumentAction, registerSuggestModeController }
}
