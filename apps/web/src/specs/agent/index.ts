/**
 * SAG-01 on the spec page: registers **Draft with agent** and **Refine with agent** in the document toolbar, **Ask
 * agent** in the selection menu (SPC-03's `registerSpecDocumentAction`), and the Agent tab of the side panel
 * (`registerSpecSidePanel`). The buttons show to people who may edit the document and are not only viewing
 * (`agentActionsShown`), on a spec's four documents and a project's product, tech and structure steering documents.
 *
 * SAG-09 adds the **Ask the agent** tab on every document. Since AGT-1 the chat is in the agent drawer
 * (`chat/AgentDrawer.tsx`), beside every page of the project: the tab and the toolbar's **Ask the agent** open it.
 *
 * AGT-4.3 adds **Add to chat** in the selection menu, for everyone with a role on the project in every mode: the selected
 * passage (up to the chat's 64 KB) goes into the drawer's question box as a chip, and the drawer opens.
 *
 * GRN-3.2 adds **Ask me questions** to the toolbar after Ask the agent, on requirements, bugfix, feature, design and
 * system design documents (`chat/ask-me-questions.ts`): the drawer opens on a new chat with the request and the
 * document's Quick Q&A skill.
 *
 * SAG-08 adds **Analyze requirements** in the toolbar of a spec's requirements and bugfix documents, with its own
 * Analyze tab (`AnalyzePanel.tsx`); **Check against code** is on the project's work item list (`CheckPanel.tsx`).
 *
 * GRN-4.3 adds **Review with agent** after it, on requirements, bugfix, feature, design and system design documents
 * (`chat/review-with-agent.ts`): the drawer opens on a new chat with the review request and the document's review skill.
 *
 * BRN-5 adds **What is left to build** after Link to code with agent, on a spec's design and a feature document, for
 * those who may write work items (`chat/left-to-build.ts`): the drawer opens on a new chat with its request and the
 * skill What is left to build.
 *
 * BRN-7 adds **Compare with old specs** after What is left to build, on a feature document, for those who may comment
 * (`chat/compare-old-specs.ts`): the drawer opens on a new chat with its request and the skill Compare old specs.
 *
 * `DocumentAgentBar.tsx` is the bar above a spec's document: Draft with agent while nobody wrote it yet, and on a narrow
 * page the status of the job at work.
 *
 * Draft with agent, Refine with agent and Ask agent open the box in the Agent tab (Ask agent with the selected
 * passage), where the person may pick the sources the agent works from (GRN-6.2's "Use these sources") and write an
 * instruction; its button starts the job. While the project's agent is known to have no AI connection it can use
 * (ACC-2, `readiness.ts`), each of them opens the Agent tab on its setup card instead. Imported once by the spec page and the project document page, in the
 * browser only; a hot reload removes the registrations before the module runs again.
 */
import { createElement } from 'react'
import { ClipboardCheck, Code, FlaskConical, GitCompareArrows, Hammer, MessageCircleQuestionMark, MessageSquareShare, MessagesSquare, PenLine, Ruler, ScanSearch, Sparkles, WandSparkles } from 'lucide-react'
import { i18n } from '@nexgile/shared/i18n'
import type { SpecDocKind } from '@nexgile/spec-model/types'
import { flagsStore } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { sessionStore } from '../../shell/session'
import { wordingOfSpace } from '../../shell/space-wording'
import { asksForAgentPanel } from '../paths'
import { registerSpecDocumentAction, registerSpecDocumentBar, registerSpecSidePanel, showSpecSidePanel, type SpecDocumentContext } from '../editor/registries'
import { AgentJobPanel } from './AgentJobPanel'
import { DocumentAgentBar } from './DocumentAgentBar'
import { FIRST_DRAFT_REQUESTS } from './first-draft'
import { AnalyzePanel, analyzeStoreFor, startAnalysis } from './AnalyzePanel'
import { analyzeActionShown, analyzePanelVisible, ANALYZE_PANEL_ID } from './checks-model'
import { agentActionsShown, agentTargetOf, AGENT_PANEL_ID, selectionQuote, selectionText, targetBody } from './model'
import { askAtOnce } from './ask-at-once'
import { agentMayStart } from './readiness'
import { wantSetup } from './setup-wanted'
import { agentJobStoreFor, resetAgentJobStores } from './store'
import { CHAT_PANEL_ID } from './chat/AskAgentPanel'
import { AgentDrawerTab } from './chat/AgentDrawer'
import { addToChat, addToChatShown } from './chat/add-to-chat'
import { agentDrawerSnapshot, openAgentDrawer, resetAgentDrawer } from './chat/drawer-state'
import { refOfPassage } from './chat/references'
import { resetChatStores } from './chat/store'
import { draftTestCases } from '../tests/draft-for-document'
import { draftActionShown, draftFeatureActionShown, openChatWithSkill, requestTitle, watchDrawerClose } from '../tests/draft-with-agent'
import { askMeQuestionsShown, qaKindOf, QA_SKILLS } from './chat/ask-me-questions'
import { REVIEW_ACTION_KEY, REVIEW_REQUEST_KEY, REVIEW_SKILLS, reviewKindOf, reviewWithAgentShown } from './chat/review-with-agent'
import { LINK_CODE_ACTION_KEY, LINK_CODE_REQUEST_KEY, LINK_DESIGN_TO_CODE_SOURCE, linkToCodeShown } from './chat/link-to-code'
import { LEFT_TO_BUILD_ACTION_KEY, LEFT_TO_BUILD_REQUEST_KEY, leftToBuildShown, WHAT_IS_LEFT_TO_BUILD_SOURCE } from './chat/left-to-build'
import { CHECK_DESIGN_ACTION_KEY, CHECK_DESIGN_REQUEST_KEY, checkDesignShown, REQUIREMENTS_AND_DESIGN_IN_STEP_SOURCE } from './chat/check-design'
import { COMPARE_OLD_SPECS_ACTION_KEY, COMPARE_OLD_SPECS_REQUEST_KEY, COMPARE_OLD_SPECS_SOURCE, compareOldSpecsShown } from './chat/compare-old-specs'

const deps = { client: platform }

/** On: the chat may write into documents; what it writes waits as a suggestion. */
const CHAT_WRITES_FLAGS = ['specs.agent_chat', 'specs.agent_writes'] as const

/**
 * ACC-2: runs `then` unless the project's agent is known to have no AI connection it can use (read again first): then
 * the Agent tab opens on its setup card and nothing is sent. Unknown (not read yet, or the read failed): `then` runs,
 * and a 409 shows the card.
 */
function unlessBlocked(ctx: SpecDocumentContext, then: () => void): void {
  void agentMayStart(platform, ctx.orgId, ctx.projectId).then((may) => {
    if (may) then()
    else if (!wantSetup()) showSpecSidePanel(AGENT_PANEL_ID)
  })
}

/** GRN-6.2: Draft with agent opens its box first, for the sources to work from (and an instruction, both optional). */
function draft(ctx: SpecDocumentContext): void {
  if (!targetBody(ctx)) return
  unlessBlocked(ctx, () => {
    agentJobStoreFor(platform, ctx).compose({ kind: 'draft', selection: null })
    showSpecSidePanel(AGENT_PANEL_ID)
  })
}

/**
 * The card of a page that nobody wrote yet (PGE-2): the request, in the words of **Get started**, goes to the agent at once (QAL-1). The form
 * with its sources is in the page's menu; it opens from the card too while the chat may not write.
 */
function askForDraft(ctx: SpecDocumentContext): void {
  const title = ctx.specTitle ?? ctx.title
  if (!title || !Object.hasOwn(FIRST_DRAFT_REQUESTS, ctx.kind) || !CHAT_WRITES_FLAGS.every((flag) => flagsStore.isOn(ctx.orgId, flag))) return draft(ctx)
  const request = i18n.t(FIRST_DRAFT_REQUESTS[ctx.kind as SpecDocKind], { title: requestTitle(title) })
  void askAtOnce({ orgId: ctx.orgId, projectId: ctx.projectId, request, source: null, context: { kind: 'document', documentId: ctx.documentId }, from: document.activeElement })
}

function refine(ctx: SpecDocumentContext): void {
  if (!targetBody(ctx)) return
  unlessBlocked(ctx, () => {
    agentJobStoreFor(platform, ctx).compose({ kind: 'refine', selection: null })
    showSpecSidePanel(AGENT_PANEL_ID)
  })
}

function ask(ctx: SpecDocumentContext): void {
  if (!targetBody(ctx) || !ctx.editor || !ctx.selection) return
  // the passage is read now, while it is selected
  const quote = selectionQuote(ctx.editor.state.doc, ctx.selection)
  unlessBlocked(ctx, () => askWith(ctx, quote))
}

const SELECTION_PROBLEMS = { empty: 'specs.agent.errors.selectionEmpty', tooLong: 'specs.agent.errors.selectionTooLong', waiting: 'specs.agent.errors.selectionWaiting' } as const

function askWith(ctx: SpecDocumentContext, quote: ReturnType<typeof selectionQuote>): void {
  const store = agentJobStoreFor(platform, ctx)
  showSpecSidePanel(AGENT_PANEL_ID)
  if (!quote.ok) {
    store.showProblem({ key: SELECTION_PROBLEMS[quote.reason] })
    return
  }
  store.compose({ kind: 'refine', selection: quote.selection })
}

/**
 * AGT-4.3: Add to chat: the selected passage as a chip of the drawer's question box (its document's title when the
 * drawer knows it: the editor names its document to the drawer).
 */
function addSelectionToChat(ctx: SpecDocumentContext): void {
  const editor = ctx.editor
  if (!editor || editor.isDestroyed || !ctx.selection || ctx.selection.from === ctx.selection.to) return
  const target = agentDrawerSnapshot().target
  const title = target && target.context.kind === 'document' && target.context.documentId === ctx.documentId ? target.label : null
  const ref = refOfPassage(ctx.documentId, title, selectionText(editor.state.doc, ctx.selection))
  if (ref) addToChat(ctx, [ref])
}

/** SAG-08: Analyze requirements runs the checks at once and the agent after them; the Analyze tab shows both. */
function analyze(ctx: SpecDocumentContext): void {
  if (!analyzeActionShown(ctx)) return
  showSpecSidePanel(ANALYZE_PANEL_ID)
  startAnalysis(analyzeStoreFor(platform, ctx), ctx)
}

/** The words of a request that opens in the drawer. It is outside the page's SpaceWording, so it is worded for the document's space here. */
const requestOf = (ctx: SpecDocumentContext, key: string): string => i18n.t(key, wordingOfSpace(sessionStore.snapshot().session?.memberships, ctx.orgId))

/**
 * GRN-3.2: Ask me questions opens the drawer on a new chat with the request of the document's Q&A skill (Quick
 * requirements Q&A or Quick design Q&A) and the project's copy of the skill chosen; nothing is sent.
 */
function askMeQuestions(ctx: SpecDocumentContext): void {
  const qa = qaKindOf(ctx.kind)
  if (!qa) return
  const from = typeof document === 'undefined' ? null : document.activeElement
  // Escape pressed while the skills are read keeps the drawer closed
  const watch = watchDrawerClose()
  void openChatWithSkill({ orgId: ctx.orgId, projectId: ctx.projectId, request: requestOf(ctx, QA_SKILLS[qa].requestKey), source: QA_SKILLS[qa].source, from, watch }).finally(() => watch.stop())
}

/**
 * GRN-4.3: Review with agent opens the drawer on a new chat with the review request and the project's copy of the
 * document's review skill (Review requirements or Review design) chosen; nothing is sent.
 */
function reviewWithAgent(ctx: SpecDocumentContext): void {
  const review = reviewKindOf(ctx.kind)
  if (!review) return
  const from = typeof document === 'undefined' ? null : document.activeElement
  // Escape pressed while the skills are read keeps the drawer closed
  const watch = watchDrawerClose()
  void openChatWithSkill({ orgId: ctx.orgId, projectId: ctx.projectId, request: requestOf(ctx, REVIEW_REQUEST_KEY), source: REVIEW_SKILLS[review].source, from, watch }).finally(() => watch.stop())
}

/**
 * BRN-3.3: Link to code with agent opens the drawer on a new chat with the request of Link design to code and the
 * project's copy of the skill chosen; nothing is sent.
 */
function linkToCode(ctx: SpecDocumentContext): void {
  const from = typeof document === 'undefined' ? null : document.activeElement
  // Escape pressed while the skills are read keeps the drawer closed
  const watch = watchDrawerClose()
  void openChatWithSkill({ orgId: ctx.orgId, projectId: ctx.projectId, request: requestOf(ctx, LINK_CODE_REQUEST_KEY), source: LINK_DESIGN_TO_CODE_SOURCE, from, watch }).finally(() => watch.stop())
}

/**
 * BRN-5: What is left to build opens the drawer on a new chat with the skill's request and the project's copy of What
 * is left to build chosen; nothing is sent.
 */
function leftToBuild(ctx: SpecDocumentContext): void {
  const from = typeof document === 'undefined' ? null : document.activeElement
  // Escape pressed while the skills are read keeps the drawer closed
  const watch = watchDrawerClose()
  void openChatWithSkill({ orgId: ctx.orgId, projectId: ctx.projectId, request: requestOf(ctx, LEFT_TO_BUILD_REQUEST_KEY), source: WHAT_IS_LEFT_TO_BUILD_SOURCE, from, watch }).finally(() => watch.stop())
}

/**
 * SYNC-2.2: Check design against requirements opens the drawer on a new chat with the request of Requirements and
 * design in step and the project's copy of the skill chosen; nothing is sent.
 */
function checkDesign(ctx: SpecDocumentContext): void {
  const from = typeof document === 'undefined' ? null : document.activeElement
  // Escape pressed while the skills are read keeps the drawer closed
  const watch = watchDrawerClose()
  void openChatWithSkill({ orgId: ctx.orgId, projectId: ctx.projectId, request: requestOf(ctx, CHECK_DESIGN_REQUEST_KEY), source: REQUIREMENTS_AND_DESIGN_IN_STEP_SOURCE, from, watch }).finally(() => watch.stop())
}

/**
 * BRN-7: Compare with old specs opens the drawer on a new chat with the request of Compare old specs and the project's
 * copy of the skill chosen; nothing is sent.
 */
function compareOldSpecs(ctx: SpecDocumentContext): void {
  const from = typeof document === 'undefined' ? null : document.activeElement
  // Escape pressed while the skills are read keeps the drawer closed
  const watch = watchDrawerClose()
  void openChatWithSkill({ orgId: ctx.orgId, projectId: ctx.projectId, request: requestOf(ctx, COMPARE_OLD_SPECS_REQUEST_KEY), source: COMPARE_OLD_SPECS_SOURCE, from, watch }).finally(() => watch.stop())
}

if (typeof window !== 'undefined') {
  const removals = [
    registerSpecDocumentBar({
      id: 'agent.start',
      needsAgent: true,
      component: ({ ctx }) => createElement(DocumentAgentBar, { ctx, client: platform, onDraft: () => draft(ctx), onAsk: () => askForDraft(ctx), onShowJob: () => showSpecSidePanel(AGENT_PANEL_ID) }),
      visible: (ctx) => ctx.specId !== null && agentActionsShown(ctx),
    }),
    registerSpecDocumentAction({ id: 'agent.draft', needsAgent: true, icon: PenLine, labelKey: 'specs.agent.actions.draft', placement: 'toolbar', place: 'menu', group: 'agent', visible: agentActionsShown, run: draft }),
    registerSpecDocumentAction({ id: 'agent.refine', needsAgent: true, icon: WandSparkles, labelKey: 'specs.agent.actions.refine', placement: 'toolbar', place: 'menu', group: 'agent', visible: agentActionsShown, run: refine }),
    registerSpecDocumentAction({ id: 'agent.ask', needsAgent: true, labelKey: 'specs.agent.actions.ask', placement: 'selection', place: 'selection', order: 20, icon: Sparkles, visible: agentActionsShown, run: ask }),
    // AGT-4.3: for everyone with a role on the project, in every mode (not on a document only shared with the person)
    registerSpecDocumentAction({ id: 'agent.add-to-chat', needsAgent: true, icon: MessageSquareShare, labelKey: 'specs.agent.chat.addToChat', placement: 'selection', place: 'selection', isMore: true, part: true, visible: (ctx) => addToChatShown(ctx.orgId), run: addSelectionToChat }),
    // SAG-08, after Draft and Refine with agent
    registerSpecDocumentAction({ id: 'agent.analyze', needsAgent: true, icon: ScanSearch, labelKey: 'specs.agent.analyze.run', placement: 'toolbar', place: 'menu', group: 'agent', visible: analyzeActionShown, run: analyze }),
    // GRN-4.3: beside Analyze requirements, on the documents a review skill reviews, for those who may comment
    registerSpecDocumentAction({ id: 'agent.review', needsAgent: true, icon: ClipboardCheck, labelKey: REVIEW_ACTION_KEY, placement: 'toolbar', place: 'menu', group: 'agent', visible: (ctx) => reviewWithAgentShown(ctx), run: reviewWithAgent }),
    // SYNC-2.2: after Review with agent, on a design, for those who may comment
    registerSpecDocumentAction({ id: 'agent.check-design', needsAgent: true, icon: Ruler, labelKey: CHECK_DESIGN_ACTION_KEY, placement: 'toolbar', place: 'menu', group: 'agent', visible: (ctx) => checkDesignShown(ctx), run: checkDesign }),
    registerSpecSidePanel({
      id: ANALYZE_PANEL_ID,
      needsAgent: true,
      titleKey: 'specs.agent.analyze.tab',
      // after the Agent tab
      order: 115,
      component: ({ ctx }) => createElement(AnalyzePanel, { ctx, deps }),
      visible: analyzePanelVisible,
    }),
    registerSpecSidePanel({
      id: AGENT_PANEL_ID,
      titleKey: 'specs.agent.panel.title',
      // after SPC-04's Suggestions, which stays the tab that opens first
      order: 110,
      component: ({ ctx }) => createElement(AgentJobPanel, { ctx, deps }),
      // by the flag and not by `needsAgent`: the drawer knows its project a moment later than an address asks for this tab
      visible: (ctx) => flagsStore.isOn(ctx.orgId, 'cloud.ai') && agentTargetOf(ctx) !== null,
      openOnLoad: asksForAgentPanel,
    }),
    // SAG-09: everyone with a role on the project may ask, in every mode; AGT-1: in the drawer, which the tab opens
    registerSpecSidePanel({
      id: CHAT_PANEL_ID,
      titleKey: 'specs.agent.chat.tab',
      order: 120,
      component: () => createElement(AgentDrawerTab),
      visible: () => true,
    }),
    // AGT-1: Ask the agent in the toolbar opens the drawer, for everyone, in every mode
    registerSpecDocumentAction({ id: 'agent.chat', icon: MessagesSquare, labelKey: 'specs.agent.chat.tab', placement: 'toolbar', place: 'panel', part: true, visible: () => true, run: () => openAgentDrawer() }),
    // GRN-3.2: after Ask the agent, on the documents a Quick Q&A skill asks about, for those who may suggest changes
    registerSpecDocumentAction({ id: 'agent.qa', needsAgent: true, icon: MessageCircleQuestionMark, labelKey: 'specs.agent.qa.action', placement: 'toolbar', place: 'menu', group: 'agent', visible: (ctx) => askMeQuestionsShown(ctx), run: askMeQuestions }),
    // BRN-3.3: after Ask me questions, on the documents Link design to code links, for those who may suggest changes
    registerSpecDocumentAction({ id: 'agent.link-code', needsAgent: true, icon: Code, labelKey: LINK_CODE_ACTION_KEY, placement: 'toolbar', place: 'menu', group: 'agent', visible: (ctx) => linkToCodeShown(ctx), run: linkToCode }),
    // BRN-5: after Link to code with agent, on a spec's design and a feature document, for those who may write work items
    registerSpecDocumentAction({ id: 'agent.left-to-build', needsAgent: true, icon: Hammer, labelKey: LEFT_TO_BUILD_ACTION_KEY, placement: 'toolbar', place: 'menu', group: 'agent', visible: (ctx) => leftToBuildShown(ctx), run: leftToBuild }),
    // BRN-7: after What is left to build, on a feature document, for those who may comment
    registerSpecDocumentAction({ id: 'agent.compare-old-specs', needsAgent: true, icon: GitCompareArrows, labelKey: COMPARE_OLD_SPECS_ACTION_KEY, placement: 'toolbar', place: 'menu', group: 'agent', visible: (ctx) => compareOldSpecsShown(ctx), run: compareOldSpecs }),
    // TST-2.2: on a spec's requirements or bugfix document, and RUL-8 on a feature document, for those who may write test cases
    registerSpecDocumentAction({ id: 'tests.draft', needsAgent: true, icon: FlaskConical, labelKey: 'specs.tests.draft.action', placement: 'toolbar', place: 'menu', group: 'agent', visible: (ctx) => draftActionShown(ctx) || draftFeatureActionShown(ctx), run: draftTestCases }),
  ]
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      for (const remove of removals) remove()
      resetAgentJobStores()
      resetChatStores()
      resetAgentDrawer()
    })
}
