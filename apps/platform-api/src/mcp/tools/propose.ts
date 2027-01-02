/**
 * AGT-2.2: the proposal tools of an Ask the agent turn (`propose_document`, `propose_work_items`, `propose_rename`,
 * `propose_move`, `propose_delete`). Each checks what it names and whether the person who asked may do the change it
 * proposes, then adds the proposal to the turn's streaming answer and answers its id; nothing else changes. The person
 * applies it in the chat (apps/platform-api/src/specs/agent-chat/proposals.ts), where a move or a delete is confirmed
 * first. The right is checked against the person's role only, not the turn token's scopes: the token never makes the
 * change (its `specs:write` allows no spec, document or delete action), and applying checks the role again.
 *
 * They act in the chat's own project: they take no organisation or project, and they answer `forbidden` for any caller
 * but a turn's token (they are not even listed then: `chatOnly`), and like every write of a turn while
 * `specs.agent_writes` is off or once the answer ended (agent-turn.ts).
 *
 * DOC-2.1: `propose_move` also moves a feature document in the project's feature tree (`feature`, `parent`, `before`
 * or `after`). KB-2: and a knowledge file or folder of the project into a knowledge folder (`knowledgeFile` or
 * `knowledgeFolder`, `parent` a folder's id or null), for a person with `knowledge.manage` there, while
 * `specs.knowledge_folders` is on.
 *
 * TST-2 adds `propose_test_cases`: Draft test cases a person creates with **Create drafts**. Unlike the others it is
 * not refused for a role that may not apply it (a Commenter's or Viewer's chat drafts them too, for someone who may);
 * its answer then tells the agent to say so. RUL-8: with `feature` the cases test rules of a feature document, and the
 * answer names the rules and limits that still have no case (testing/rule-drafts.ts).
 * SSK-2.2: a proposal that writes a kind of item with skill rules answers `rules_not_read` (after the other checks)
 * until the turn read the current version of every skill tied to that kind (turn-rules.ts): a new spec is its
 * requirements (or bug report), a system design document is a design, a note is knowledge, work items are work items,
 * a new title is of the kind it names (a design document, a work item), and drafted test cases are test cases. A move
 * or a deletion writes no content.
 *
 * TST-7: `propose_test_cases` with `update` proposes a change of one existing case of the project (by key or id, live)
 * instead of new ones, at the version it has now; with `bug`, the cases (new or updated) are linked to that bug of the
 * project when the person applies the proposal.
 *
 * WI-1: `propose_work_items` takes each item's acceptance and out of scope (with its purpose, the three parts of the
 * work item writing rules) and `source`, the document the items are extracted from (work-items/extract.ts): a spec's
 * design (its items go in that spec), a feature document or a system design document of the project the person can
 * read. An item whose title an item linked to the source already has, or another item of the proposal has, is refused
 * (`invalid_input` naming it), so a second extraction proposes only what is new.
 *
 * BRN-6 adds each item's `link`, the ticket outside Nexgile it comes from (an imported Jira issue): stored normalised as
 * WI-7 stores a web address, and linked to the item as one when the person presses Create.
 * JSY-1.2 adds `status` (work that is under way already keeps its state), and refuses an item for a ticket of a copied Jira
 * project that a work item links already.
 *
 * WI-2 adds `propose_work_item_changes`: a phase or a cancel (a merge, with `duplicateOf`) for several items of the
 * project, each at the version it has now, for the planning skills (work-items/planning.ts). A phase earlier than the
 * phase of an item it waits for is refused (`invalid_input` naming the dependencies), as is a change that changes
 * nothing. WLK-6: or lines that are added to an item's Done when, behind those that stand there.
 * Like `propose_work_items` it needs `workItem.write`; while `specs.agent_work_item_changes` is off it is not
 * listed and a call answers `feature_disabled`.
 *
 * TRC-1: `propose_document` takes `sources` as `suggest_spec_change` does (named-sources.ts): each quote is looked for in
 * its file and each place in the proposed Markdown, and one that is not there refuses the proposal (`source_refused`).
 * They are kept with the proposal, checked again as the person when they press Create, and go with the suggestion that
 * holds their place. A note has none: it is no document of suggestions.
 *
 * RUL-1: and `evidence`, the lines of code each rule rests on, compared with their files before the proposal is made; they
 * go with the suggestions as sources do. The ids of a proposed feature's rules are its own from then on: one that the
 * project gave before becomes the next free one, in the text and its evidence, and the answer says so (rule-ids.ts).
 *
 * SCP-13: in a chat that follows a run about a prototype (specs/agent-chat/workflow-caps.ts `codeRunOfChat`) no
 * feature document and no system design is proposed, since nothing of a prototype is live, and a text with a credential
 * answers `secret_found`, also one of a shape that no rule knows: a key in the prototype's code is told without its value.
 *
 * DOC-7: `propose_document` takes `folder`, the folder of the specification a new spec or product, steering or system design document
 * goes into, by its names from the top. `propose_structure` is in propose-structure.ts.
 *
 * RPO-8: in an automation's run `propose_document` proposes nothing, since nobody reads the answer: its call waits under
 * Needs attention (always Confirm, agent-turn.ts), and the call a person approved makes the system design document as
 * the run-as person, with the text as suggestions, as Create does in a chat. Only system design documents. `beforeHold`
 * makes the checks first and refuses a design whose code links are not in the repositories, while the agent can still
 * correct it.
 *
 * HLP-2: with `change` it is the one card of a new change: a spec without a text yet (specs/agent-chat/new-change.ts), or the spec
 * that is about it already.
 *
 * TIM-1: with `goesOn` the text is the next piece of a page that the answer has on a card, or that an earlier answer of the chat left on one, and
 * joins it (specs/agent-chat/page-pieces.ts); `outline` says which requirements or parts the page will have. With `specs.full_depth` on, a piece that
 * comes without `goesOn` and has none of the page's titles joins it too: what was written is not thrown away by a forgotten word.
 *
 * SOU-2: `flags`: what the sources of the page do not agree on and what is open, each checked at its line (named-flags.ts). They wait with
 * the proposal and become comments at their sentences when the person creates the page (specs/flags).
 *
 * The epic BRN (#615): the answer to a system design proposal names its code links that are no file or folder of the
 * default branch of the project's first connected repository (`designLinksOffBranch`, design-docs/proposal-links.ts),
 * so the agent proposes it again with the right paths; nothing is said when that cannot be told.
 */
import type { OrgTx } from '@nexgile/db'
import {
  AGENT_CHAT_LIMITS,
  FLAG_LIMITS,
  checkTestCaseFields,
  knowledgeNameProblem,
  normalizeExternalUrl,
  TEST_BUG_KEY_PATTERN,
  TEST_CASE_KEY_PATTERN,
  TEST_LIMITS,
  VIEW_LIMITS,
  WORK_ITEM_LIMITS,
  type AgentChatItemChange,
  type AgentChatProposal,
  type AgentChatProposedTestCase,
} from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, type SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import { holdsMixedRun } from '@nexgile/shared/artifacts/secret-patterns'
import { agentChatDocumentSections, agentChatProposalLinkProblem } from '@nexgile/shared/specs/agent-chat-prompt'
import { casedRequirementsOf } from '@nexgile/spec-model/cased-requirements'
import { changedRuleId } from '@nexgile/spec-model/feature-rule-ids'
import { fitToFeatureTemplate, fittedNote, withoutUnusedSections } from '@nexgile/spec-model/feature-template'
import { isSpecFlow } from '@nexgile/spec-model/flows'
import { SPEC_NAME_REGEX } from '@nexgile/spec-model/grammar'
import { projectDocNameOf, starterProjectDocCalled } from '@nexgile/spec-model/project-docs'
import { phaseOrderProblems, phaseOrderProblemText } from '@nexgile/spec-model/phase-order'
import { isAmbiguousAnchor, resolveSourceAnchor, sourceAnchorsOf } from '@nexgile/spec-model'
import { skillRuleActionOfKind, type SkillRuleAction } from '@nexgile/spec-model/skills'
import { isNoSourceNamed } from '@nexgile/spec-model/rule-certainty'
import { slugifySpecName } from '@nexgile/spec-model/spec-names'
import { isWholePageAgain } from '@nexgile/spec-model/written-pieces'
import { ApiError } from '../../http/errors.ts'
import { depthOfCard } from '../../specs/agent-chat/page-depth.ts'
import { isNextPiece, pageSoFar, pieceNote, sourcesOfPieces, takeFromEarlier, withNextPiece, type PageSoFar } from '../../specs/agent-chat/page-pieces.ts'
import { readMessage } from '../../specs/agent-chat/store.ts'
import { notePiece, titlesLeft } from '../../specs/agent-chat/written-pages.ts'
import { fullDepthOn } from '../../specs/full-depth.ts'
import { featureChanged, pageOffered, specBesideFeature } from '../../specs/one-page/agent.ts'
import { criteriaNow, draftedFrom, featureCriteriaNow } from '../../specs/agent-chat/drafted-from.ts'
import { freeFeatureName, namedPages, nearlySame } from '../../specs/agent-chat/new-change.ts'
import { codeRunOfChat } from '../../specs/agent-chat/workflow-caps.ts'
import {
  addTurnProposal,
  assigneeNamed,
  createProposedDocument,
  firstDocumentKind,
  findProposalTarget,
  isFeatureDocument,
  knowledgeNameTaken,
  knowledgeRef,
  mayManageKnowledge,
  phaseNamed,
  proposalSources,
  rightOf,
  suggestSections,
  type DocumentProposal,
  type NewAgentChatProposal,
  type NewDocumentProposal,
  type ProposalServices,
  writtenOf,
  type ProposalSource,
  type TargetRef,
} from '../../specs/agent-chat/proposals.ts'
import { planFeatureMove } from '../../specs/feature-tree.ts'
import { mayOnKnowledgeFile } from '../../knowledge/authz.ts'
import { checkMove } from '../../knowledge/tree/place.ts'
import { isFolderOfItself } from '../../specs/agent-chat/planned-specs.ts'
import { readLiveDocument } from '../../specs/collab/index.ts'
import { raiseFlags } from '../../specs/flags/raise.ts'
import { allFlagsOf, type ProposalFlag, type WithFlags } from '../../specs/flags/stored.ts'
import { rulesWithoutSource } from '../../specs/requirement-sources.ts'
import { featureTemplateOf } from '../../specs/templates.ts'
import { pathInProject } from '../../specs/folders/for-agent.ts'
import { readFolders } from '../../specs/folders/store.ts'
import { FOLDERS_FLAG } from '../../specs/folders/service.ts'
import { issuerOf } from '../../modules/oauth/metadata.ts'
import { isReadOnly, SpecsForbidden, type SpecsAction, type SpecsActor, type SpecsTarget } from '../../specs/authz.ts'
import { linksOfMarkdown } from '../../specs/design-docs/links.ts'
import { designLinkProblems, designLinksNote, REFUSED_AGAIN, REPLACES, unconnectedNamesIn, unconnectedNote } from '../../specs/design-docs/proposal-links.ts'
import { coverageEnv } from '../../specs/design-docs/routes.ts'
import { checkRoom, documentCounts } from '../../specs/project-docs.ts'
import { getSpecBySlug } from '../../specs/reads.ts'
import { getSpecRow, hasLetterOrDigit, liveSpecSlugWithTitle } from '../../specs/store.ts'
import { findItem, keyOf, readItem } from '../../specs/work-items/records.ts'
import { newDoneWhen, tooMuchDoneWhen } from '../../specs/work-items/rules.ts'
import { wordingKey } from '../../specs/rule-certainty.ts'
import { checkParent } from '../../specs/work-items/service.ts'
import { decidedMeanwhile } from '../../specs/recovery/decided.ts'
import { findPages, settledPage } from '../../specs/recovery/branch-pages.ts'
import { withPageLinks } from '../../specs/recovery/page-links.ts'
import { claimDocument, proposedAgain, type RecoveryDocumentKind } from '../../specs/recovery/work-store.ts'
import { asPage, checkPage, isSystemPage, linesNote, pageAddresses, pageWorkOf, refuseWhenThere, type PageWork } from './design-page.ts'
import { asFeatureDesign, refuseWhenDesigned, saidOfDesign } from './feature-design.ts'
import { scopeOn } from '../../specs/scope/flag.ts'
import { extractSourceOf, linkedTitles, plannedTitles, planTitleKey, titleKey } from '../../specs/work-items/extract.ts'
import { chatImports, ticketsAt, ticketsNamed, type LinkedTicket } from '../../trackers/groups.ts'
import { itemByRef, phaseByRef, planItems, projectPhases, withNewPhases, type ProjectPhase } from '../../specs/work-items/planning.ts'
import { isProtectedDocument } from '../../specs/writing-rules.ts'
import { mayOnTests } from '../../testing/authz.ts'
import { readBug } from '../../testing/bug-store.ts'
import { draftableFeature, linksOfFeature, neededBy, neededText, rulesOfDrafts } from '../../testing/rule-drafts.ts'
import { readCase } from '../../testing/store.ts'
import { agentTurnOf, checkTurnWrite, type AgentTurnRef } from '../agent-turn.ts'
import { sourcesNamedInRun } from '../run-reads.ts'
import { requireRulesRead, writingOf } from '../turn-rules.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpOrganisation } from '../store.ts'
import { refuseSecrets } from './create-knowledge-note.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { askedFlags, FLAGS_OFF_NOTE, flagsNote } from './named-flags.ts'
import { askedByNobody, checkedEvidence, checkedNamedSources, concludedNote, EVIDENCE_OFF_NOTE, evidenceOn, namedConclusions, namedSourcesOn, noEvidenceAtAll, noteLinesWritten, reasonWithoutSource, restsOnNothing, sourcesRefused, SOURCES_OFF_NOTE, STATES_OFF_NOTE, uncheckedNote, unnamedNote, withoutEvidenceNote } from './named-sources.ts'
import { documentText } from './answer-markers.ts'
import { requireFeatureTests } from './list-test-cases.ts'
import { ownRuleIds, renumberedNote, ruleIdsOn } from './rule-ids.ts'
import { itemCriteria } from './item-criteria.ts'
import { authorizeAction, documentPlaceOf, documentUrl, findSpec, inOrg, noteScope, organisationsOf } from './lookup.ts'
import { changeActorOf, commentsEnvOf, specsContextOf, suggestionsEnvOf, workItemsContextOf } from './services.ts'

/** The turn's chat: its organisation (as the person's) and project, after the checks of a turn's write (`propose_terms` too). */
export interface TurnPlace {
  turn: AgentTurnRef
  org: McpOrganisation
  projectId: string
}

export async function turnPlace(deps: McpToolDeps, ctx: McpToolContext, name: string): Promise<TurnPlace> {
  const place = await chatPlace(deps, ctx, name, 'Proposals belong to an answer of Ask the agent: only the chat can make them.')
  await checkTurnWrite(deps, ctx, { orgId: place.org.id, projectId: place.projectId })
  // RPL-9: asked here, since a tool that writes for its own run alone asks for no right of its person
  if (await inOrg(deps, ctx, place.org, name, (tx) => isReadOnly(tx, place.projectId))) throw new SpecsForbidden('document.suggest', 'read_only')
  return place
}

/** The same without the checks of a write, for a tool that reads something of the chat's project alone (`read_programme_state`). */
export async function chatPlace(deps: McpToolDeps, ctx: McpToolContext, name: string, withoutTurn: string): Promise<TurnPlace> {
  const turn = agentTurnOf(ctx)
  if (!turn) throw new McpToolFailure('forbidden', withoutTurn)
  const org = (await organisationsOf(deps, ctx)).find((o) => o.id === turn.orgId)
  if (!org) throw new McpToolFailure('forbidden', 'You may change only the project of this chat.')
  const projectId = await inOrg(deps, ctx, org, name, async (tx) => {
    const rows = await tx.named('mcp.propose.chat')<{ projectId: string }>`select project_id as "projectId" from spec_agent_chats where id = ${turn.chatId} and org_id = ${tx.orgId}`
    return rows[0]?.projectId ?? null
  })
  if (!projectId) throw new McpToolFailure('forbidden', 'This answer has ended; nothing more can be changed from it.')
  noteScope(ctx, org, projectId)
  return { turn, org, projectId }
}

const KIND_WORDS: Record<AgentChatProposal['kind'], string> = {
  suggestion: 'change',
  work_items: 'work items',
  document: 'new document',
  rename: 'new title',
  move: 'move',
  delete: 'deletion',
  test_cases: 'set of Draft test cases',
  work_item_changes: 'set of work item changes',
  feedback: 'feedback change',
  contract: 'new API contract',
  structure: 'structure of the specification',
}

/** Adds the proposal in `place`'s project, after `check` (in the same transaction), and answers its id. `instead`: the card of the answer that it is by now. */
export async function propose(deps: McpToolDeps, ctx: McpToolContext, name: string, place: TurnPlace, check: (tx: OrgTx) => Promise<NewAgentChatProposal>, note: (tx: OrgTx, made: AgentChatProposal) => Promise<string> = async () => '', folders?: ReadonlyMap<string, string[]>, instead?: () => string | undefined) {
  const { made, extra } = await inOrg(deps, ctx, place.org, name, async (tx) => {
    const checked = await check(tx)
    const added = await addTurnProposal(tx, place.turn.messageId, checked, folders, instead?.())
    return { made: added, extra: await note(tx, added) }
  })
  const confirm = made.kind === 'move' || made.kind === 'delete' ? ' They confirm it in a dialog before anything happens.' : ''
  return {
    result: { proposal: { id: made.id, kind: made.kind } },
    text: `Proposed a ${made.kind === 'test_cases' && made.update ? `change of TC-${made.update.number}` : KIND_WORDS[made.kind]} as ${made.id}: the person sees it under your answer and decides.${confirm} Nothing has changed yet.${extra}`,
  }
}

/**
 * The refusal of a name in use (GRN-1.2). BRN-1: it sends the agent to the document it means, not to a new name: a real
 * model told only to "choose another name" proposed a feature it had already proposed and the person had created, as a
 * second feature under a longer name.
 */
export function nameTaken(what: 'feature' | 'document', name: string, deleted: boolean): string {
  if (deleted) return `name: the project had a ${what} named "${name}", now deleted, and its name stays taken. Choose another name.`
  return `name: the project has a ${what} named "${name}" already. If it is the ${what} you mean, do not propose it again: read it and suggest your changes to it (suggest_spec_change), and in a guided workflow name it in the state you save (set_workflow_state). Choose another name only for another ${what}.`
}

/** A path of a repository in a code span: segments with a `/`, ending in a file with an extension or in a `/`. */
const CODE_PATH = /^[\w@.-]+(?:\/[\w@.-]+)*\/(?:[\w@-][\w@.-]*\.[A-Za-z0-9]{1,8})?$/

/**
 * BRN-1: what a design proposal's answer adds when the design names repository paths in code spans and links no code
 * (`#[[file:…]]`, `#[[folder:…]]` or a relative link outside code): a path in a code span is no link, so the Code coverage
 * panel and the link check do not read it. A real model wrote nine of its 28 designs so, though the Reverse engineering
 * skill says not to; told at once, it can propose the design again. Empty when the design links anything or names no path.
 */
export function codeSpanPathsNote(markdown: string, again = `and propose the design again ${REPLACES}`): string {
  const paths = [...new Set([...markdown.matchAll(/`([^`\s]+)`/g)].map((m) => m[1]!).filter((p) => CODE_PATH.test(p)))]
  if (paths.length === 0) return ''
  try {
    if (linksOfMarkdown(markdown, 'system_design').length > 0) return ''
  } catch {
    return ''
  }
  const named = `${paths.slice(0, 3).map((p) => `\`${p}\``).join(', ')}${paths.length > 3 ? ', …' : ''}`
  return ` Note: the design names code only in code spans (${named}) and links none, and a path in a code span is no link: the Code coverage panel and the link check do not read it. Where that code exists, write each path as #[[file:<path>]] or #[[folder:<path>]] in plain text, never in backticks, ${again}`
}

/** DOC-7: what the answer to a proposal without a folder adds. */
const NO_FOLDER_SAID = ' It has no folder yet: once this answer has proposed its documents, call propose_structure and name this id among the parts of a folder.'

/** A project document's file name from its title (null when nothing is left). */
export const docNameOf = projectDocNameOf

/** The person who asked, with their role's rights and none of the token's narrowing: what applying will check. */
export const personOf = (ctx: McpToolContext): SpecsActor => ({ userId: ctx.actor.userId, source: ctx.actor.source })

/** What each refused right means, in the words the agent passes on to the person. */
const RIGHT_WORDS: Partial<Record<SpecsAction, string>> = {
  'spec.create': 'create specs or project documents',
  'workItem.write': 'create or change work items',
  'document.edit': 'rename specs or documents',
  'spec.delete': 'delete specs or documents (a project Admin or Owner may)',
  'workItem.delete': 'delete work items (a project Admin or Owner may)',
  'document.suggest': 'suggest changes',
  'document.comment': 'comment',
}

/**
 * Whether the person may make the change proposed (`personOf`); a refusal says that their role does not allow it, so
 * the answer can tell them instead of proposing it.
 */
export async function checkRight(deps: McpToolDeps, tx: OrgTx, ctx: McpToolContext, action: SpecsAction, on: SpecsTarget): Promise<void> {
  try {
    await authorizeAction(deps, tx, personOf(ctx), action, on)
  } catch (err) {
    if (!(err instanceof SpecsForbidden)) throw err
    throw new McpToolFailure('forbidden', `The person's role in this project does not allow them to ${RIGHT_WORDS[action] ?? 'make this change'}, so you cannot propose it. Tell them so in your answer.`)
  }
}

export const notInProject = (what: string) => new McpToolFailure('not_found', `${what} was not found in the project of this chat, or you cannot open it.`)

/** SSK-2.2: the kind of writing each type of new document is (a spec starts with its requirements or bug report). */
const DOCUMENT_TYPE_RULES: Record<string, SkillRuleAction | null> = {
  spec: 'requirements.write',
  system_design: 'design.write',
  note: 'knowledge.write',
  product: null,
  steering: null,
  // GRN-1.2: a living feature document (DOC-1) has no writing rules of its own; DPH-4: in full depth it has those of requirements
  feature: null,
}

/** SCP-13: the refusal of a document of what is live, for an answer that follows a run about a prototype. */
export const PROTOTYPE_NOT_LIVE =
  "type: this chat's run is about a prototype, which nobody works with yet, so no document says that the product does it. Propose a spec of the first version instead. When the person says that people do work with the code, start a run of another mode (set_workflow_state) first."

/** SCP-13: `secret_found` for a text about a prototype that holds a credential, or what looks like the key of any service. */
export function refuseKeysOfPrototype(text: string): void {
  refuseSecrets(text)
  if (holdsMixedRun(text)) {
    throw new McpToolFailure('secret_found', 'The text holds a long run of letters and digits that looks like a key, so nothing was saved: write the file and the line it is in instead, and what it opens.', { rule: 'mixed_run' })
  }
}

type ProposeDocumentInput = SpecsMcpToolInput<'propose_document'>
/** What the sources of a proposal are kept as, with how many of each kind. */
type KeptSources = Pick<DocumentProposal, 'sources' | 'sourceCount' | 'evidenceCount' | 'concludedCount'>

/** TIM-1: the page as it was before the call, and how the call joined it: as it asked to, or because its text was the next piece; null: it takes its place. */
interface WrittenSoFar {
  page: PageSoFar | null
  joined: 'asked' | 'taken' | null
}
/** How the titles of a proposed page are read. */
const kindOfPage = (p: Pick<NewDocumentProposal, 'documentType' | 'specType' | 'flow'>): string => (p.documentType === 'spec' ? firstDocumentKind(p) : p.documentType)
type CheckedDocument = NewDocumentProposal & WithFlags & { sources?: ProposalSource[]; sourceCount?: number; evidenceCount?: number; concludedCount?: number }

/**
 * The document a call asks for: `check` answers it, or refuses it, in the transaction that keeps it; `said` is what the
 * answer says of its text, rule ids, sources and evidence once it was checked. What asks a Git host is done before.
 * TIM-1: a piece of a page is checked as the whole page with it; `written`: the card that the page is on, once it was checked.
 */
async function askedDocument(
  deps: McpToolDeps,
  ctx: McpToolContext,
  place: TurnPlace,
  given: ProposeDocumentInput,
  /** WHL-7: the feature comes after the first release. */
  isLater = false,
): Promise<{ check: (tx: OrgTx) => Promise<CheckedDocument>; said: () => string; written: () => WrittenSoFar }> {
  /** The call as it is checked: with the page's text so far. */
  let input = given
  let so: WrittenSoFar = { page: null, joined: null }
  const sections = agentChatDocumentSections(input.markdown)
  if (sections.length > SPECS_MCP_LIMITS.proposalSections) {
    throw new McpToolFailure('invalid_input', `The Markdown has ${sections.length} top-level sections; at most ${SPECS_MCP_LIMITS.proposalSections}. Merge some, or propose more than one document.`)
  }
  const evidence = input.evidence ?? []
  if (evidence.length > 0 && input.type === 'note') throw new McpToolFailure('invalid_input', 'evidence: a note has none. Name the files in its text.')
  const evidenceKept = evidence.length > 0 && evidenceOn(deps, ctx, place.org.id)
  const states = namedConclusions(deps, ctx, place.org.id, input.states, input.type === 'feature')
  // RUL-1: the hosts are asked before the transaction that makes the proposal
  // RPO-7.2: an area of a long recovery run is in one repository, which its answer does not have to name; a page of the system's design can be about several
  const area = place.turn.recovery?.area
  const inRepository = area && !area.page ? (area.repositoryId ?? undefined) : undefined
  const lines = evidenceKept ? await checkedEvidence(deps, ctx, { orgId: place.org.id, projectId: place.projectId, ...(inRepository ? { inRepository } : {}) }, evidence, restsOnNothingYet) : { checked: [], unchecked: 0 }
  // SOU-2: what the sources of the page do not agree on goes with it, each at its line
  const flags = input.flags ?? []
  if (flags.length > 0 && input.type === 'note') throw new McpToolFailure('invalid_input', 'flags: a note has none. Say in its text what its sources do not agree on.')
  const flagsKept = flags.length > 0 && !input.change && fullDepthOn(deps.app.flags, place.org.id, ctx.principal.userId)
  const flagged = flagsKept ? await askedFlags(deps, ctx, { orgId: place.org.id, projectId: place.projectId, ...(inRepository ? { inRepository } : {}) }, flags, evidenceKept ? evidence : []) : null
  let ruleIds: Awaited<ReturnType<typeof ownRuleIds>> = { markdown: input.markdown, renumbered: new Map() }
  /** DPH-2: what was changed so that the page follows the project's template for a feature. */
  let formSaid = ''
  /** The rules with evidence, and those it says it concluded. */
  const accounted = new Set<string>()
  let folderSaid = ''
  /** DPH-4: the rules for which it names nothing, so that the page says so beside each. */
  let unnamed: string[] = []
  /** Those of which the answer need not say that they have no evidence: said already, or on a page without any code, where a file says them. */
  let told: string[] = []
  /** DPH-8: which of the lines of pictures and notes have a criterion now. */
  let linesSaid = ''
  const mostChars = () => (so.joined ? AGENT_CHAT_LIMITS.pageMarkdownChars : SPECS_MCP_LIMITS.proposalMarkdownChars)
  return {
    async check(tx) {
      await joinPage(tx)
      ruleIds = { markdown: input.markdown, renumbered: new Map() }
      const made = await documentProposal(tx)
      // the card of a new change writes nothing yet
      if (made.change) return made
      await requireRulesRead(deps, ctx, tx, place.projectId, DOCUMENT_TYPE_RULES[input.type] ?? writingOf(deps, ctx, tx.orgId, input.type))
      const fullDepth = made.documentType === 'feature' && fullDepthOn(deps.app.flags, tx.orgId, ctx.principal.userId)
      if (isLater) refuseRequirements(input.markdown)
      // (the other sections of the template would only say that they are empty)
      else if (fullDepth) ruleIds.markdown = await inFormOfTemplate(tx, made.title)
      if (made.documentType === 'feature' && ruleIdsOn(deps, ctx, place.org.id)) {
        // the answer before the numbers of its rules, as the next piece of a page has them (`joinPage`)
        await readMessage(tx, place.turn.messageId, { lock: true })
        ruleIds = await ownRuleIds(tx, { projectId: place.projectId, chatId: place.turn.chatId, name: made.name ?? '', title: made.title, markdown: ruleIds.markdown, fullDepth })
        if (ruleIds.markdown.length > mostChars()) throw new McpToolFailure('invalid_input', `markdown: is longer than ${mostChars()} characters once its rules have ids of their own. Shorten it.`)
      }
      return { ...made, markdown: ruleIds.markdown, ...(await markedSources(tx, made, ruleIds.markdown)), ...(await keptFlags(tx, made, ruleIds.markdown)) }
    },
    said: () => folderSaid + formSaid + (input.type === 'system_design' ? codeSpanPathsNote(given.markdown) : '') + sourcesSaid() + evidenceSaid() + linesSaid + (flagsKept ? flagsNote(flags.length) : flags.length > 0 && !given.change ? FLAGS_OFF_NOTE : ''),
    written: () => so,
  }

  /** WHL-3: what `askedSources` would refuse next, by the ids of the text as it came. */
  function restsOnNothingYet(): string | null {
    if (given.type !== 'feature' || !place.turn.recovery?.withSources || place.turn.recovery.isNew === true) return null
    const places = sourceAnchorsOf(given.markdown, 'feature')
    const idsOf = (written: readonly string[]) => new Set(written.flatMap((anchor) => resolveSourceAnchor(anchor, places)?.id ?? []))
    return restsOnNothing(given.markdown, idsOf([...evidence.map((e) => e.rule), ...states.concluded.map((c) => c.rule)]), idsOf((given.sources ?? []).map((s) => s.anchor)))
  }

  /** TIM-1: the page that is there already and that this goes on with, or takes the place of. */
  async function joinPage(tx: OrgTx): Promise<void> {
    input = given
    so = { page: null, joined: null }
    if (given.change || (given.goesOn !== true && !fullDepthOn(deps.app.flags, place.org.id, ctx.principal.userId))) return
    const { found, created, titles } = await pageSoFar(tx, place.turn, given, { earlier: given.goesOn === true })
    if (!found) {
      if (given.goesOn !== true) return
      if (created) throw new McpToolFailure('invalid_input', `goesOn: the person created "${given.title}" from your card meanwhile. Suggest this piece at the end of it instead: suggest_spec_change with document "${created}" and no quote.`)
      if (titles.length > 0) throw new McpToolFailure('invalid_input', `goesOn: there is no ${given.type} "${given.title}" to go on with. Proposed and not created yet: ${titles.map((t) => `"${t}"`).join(', ')}. Name one of them with its type, or leave goesOn out for a new page.`)
      return
    }
    const p = found.proposal
    const joined = given.goesOn === true ? 'asked' : given.goesOn === undefined && isNextPiece(p, given.markdown, kindOfPage(p)) ? 'taken' : null
    so = { page: found, joined }
    if (!joined) return
    const next = withNextPiece(p, given.markdown, p.documentType)
    if ('tooLong' in next) {
      throw new McpToolFailure('invalid_input', `markdown: "${p.title}" would have ${next.tooLong} characters with this piece; a page has at most ${AGENT_CHAT_LIMITS.pageMarkdownChars}. Nothing was added. Propose the rest as a page of its own, with a title that says what it holds.`)
    }
    const folder = given.folder ?? p.folder
    const parent = given.parent ?? p.parent ?? p.feature?.name
    // what the first piece said of the page stays, and what this one says anew goes for it; one that is all of the page again also says anew what it does
    input = {
      ...given,
      type: p.documentType,
      title: p.title,
      summary: isWholePageAgain(p.markdown, given.markdown) ? given.summary : p.summary,
      markdown: next.markdown,
      ...(p.name !== null && p.documentType !== 'note' ? { name: p.name } : {}),
      ...(folder ? { folder } : {}),
      ...(parent ? { parent } : {}),
      ...(p.scope !== null && p.scope !== 'feature' && given.scope === undefined ? { scope: p.scope } : {}),
      ...(p.specType !== null && given.specType === undefined ? { specType: p.specType } : {}),
      ...(p.flow !== null && given.flow === undefined ? { flow: p.flow } : {}),
    }
  }

  /** SOU-2: the flags of the page, checked, in the order of its text. */
  async function keptFlags(tx: OrgTx, made: NewDocumentProposal, markdown: string): Promise<WithFlags> {
    const kind = made.documentType === 'spec' ? firstDocumentKind(made) : made.documentType
    if (kind === 'note') return {}
    // TIM-1: those of the pieces before stay, where their line does
    const places = sourceAnchorsOf(markdown, kind)
    const there = so.joined && so.page ? allFlagsOf(so.page.proposal as AgentChatProposal).filter((f) => places.some((p) => p.id === f.anchor && p.text === f.anchorText)) : []
    if (!flagged) return there.length > 0 ? { flags: there } : {}
    const checked = await flagged.check(tx, { projectId: place.projectId, markdown, kind, renumbered: ruleIds.renumbered })
    // an agent that hands in a whole requirement again asks its questions again: each stands there once, in its new words, or as somebody decided it
    const asks = (f: { anchor: string; question: string }) => `${f.anchor}\n${titleKey(f.question)}`
    const decided = new Set(there.filter((f) => f.settled).map(asks))
    const asked = checked.flags.filter((f) => !decided.has(asks(f)))
    const again = new Set(asked.map(asks))
    const before = there.filter((f) => !again.has(asks(f)))
    if (before.length + asked.length > FLAG_LIMITS.perPage) throw new McpToolFailure('invalid_input', `flags: the page has ${before.length} already and may have ${FLAG_LIMITS.perPage}. Give the ones that matter most.`)
    if (place.turn.recovery?.withSources) await sourcesNamedInRun(tx, ctx, place.projectId, checked.read.map((r) => ({ ...r, withCode: false })), new Date(deps.app.now()))
    const at = new Map(places.map((place, index) => [place.id, index]))
    return { flags: [...before, ...asked].sort((a, b) => (at.get(a.anchor) ?? 0) - (at.get(b.anchor) ?? 0)) }
  }

  /** DPH-2: the page under the headings of the project's template and in their order, with the sections that the agent left out. */
  async function inFormOfTemplate(tx: OrgTx, title: string): Promise<string> {
    const template = await featureTemplateOf(tx, place.projectId)
    const fitted = fitToFeatureTemplate(input.markdown, template.markdown, { title, language: template.language })
    // WHL-7: what holds for a whole page stands in its criteria, so on each page of a run a heading Rules with nothing under it would only ask people to look
    const page = place.turn.recovery?.area ? withoutUnusedSections(fitted) : fitted
    const tooMany = agentChatDocumentSections(page.markdown).length
    if (tooMany > SPECS_MCP_LIMITS.proposalSections) {
      throw new McpToolFailure('invalid_input', `markdown: the document has ${tooMany} top-level sections with those of the project's template for a feature; at most ${SPECS_MCP_LIMITS.proposalSections}. Put sections of your own together, or under the template's headings.`)
    }
    if (page.markdown.length > mostChars()) {
      throw new McpToolFailure('invalid_input', `markdown: is longer than ${mostChars()} characters with the headings and the missing sections of the project's template for a feature. Shorten it.`)
    }
    formSaid = fittedNote(page)
    return page.markdown
  }

  /** DPH-4: what `askedSources` answers, and in full depth beside each rule of a feature that rests on nothing that no source was named for it. */
  async function markedSources(tx: OrgTx, made: NewDocumentProposal, markdown: string): Promise<KeptSources> {
    const kept = await askedSources(tx, made, markdown)
    unnamed = told = []
    if (made.documentType !== 'feature') return kept
    const reason = await reasonWithoutSource(deps, ctx, tx, place.projectId)
    if (reason === null) return kept
    // a piece that names a source for a rule of an earlier one says more than that mark
    const named = (kept.sources ?? []).filter((s) => !('concluded' in s && isNoSourceNamed(s.concluded)))
    const without = rulesWithoutSource(markdown, sourceAnchorsOf(markdown, 'feature'), new Set(named.map((s) => s.anchor))).slice(0, AGENT_CHAT_LIMITS.ruleStatesPerDocument * AGENT_CHAT_LIMITS.piecesPerPage)
    unnamed = without.map((a) => a.id)
    told = [...unnamed, ...(named.some((s) => 'code' in s) ? [] : named.map((s) => s.anchor))]
    return without.length === 0 && named.length === (kept.sources?.length ?? 0) ? kept : sourcesOfPieces(named, without.map((a) => ({ anchor: a.id, anchorText: a.text, concluded: reason })))
  }

  /** TRC-1: the proposal's sources, each with the place of the proposed text it is for. RUL-1: and its evidence. RUL-2: and the rules it concluded. */
  async function askedSources(tx: OrgTx, made: NewDocumentProposal, markdown: string): Promise<KeptSources> {
    if (input.type === 'note' && input.sources?.length) throw new McpToolFailure('invalid_input', 'sources: a note has none. Leave them out, and say in the note where its facts come from.')
    const named = namedSourcesOn(deps, ctx, place.org.id) ? (input.sources ?? []) : []
    const pieces = evidenceKept ? evidence : []
    const { concluded } = states
    const places = sourceAnchorsOf(markdown, made.documentType === 'spec' ? firstDocumentKind(made) : made.documentType)
    const before = so.joined ? (so.page?.proposal.sources ?? []).filter((s) => places.some((p) => p.id === s.anchor && p.text === s.anchorText)) : []
    // WHL-7: of a product that nobody built, whoever asks for a criterion is what it rests on
    const isNew = place.turn.recovery?.isNew === true
    for (const s of before) if (isNew || 'code' in s || 'concluded' in s) accounted.add(s.anchor)
    if (named.length + pieces.length + concluded.length === 0) {
      if (before.length > 0) return sourcesOfPieces(before, [])
      if (evidence.length === 0 && made.documentType === 'feature' && evidenceOn(deps, ctx, place.org.id) && (await followsLiveCode(tx))) {
        const refusal = isNew ? askedByNobody(markdown, new Set()) : noEvidenceAtAll(markdown)
        if (refusal) throw new McpToolFailure('invalid_input', refusal)
      }
      return {}
    }
    // WHL-4: a run is told what people decided at an open point, also where that corrects what was assumed there
    const words = await checkedNamedSources(tx, ctx, place.projectId, place.turn.recovery ? named.map((s) => (s.point === undefined ? s : { ...s, decided: true })) : named)
    const now = (id: string) => changedRuleId(id, ruleIds.renumbered)
    const anchors = [...named.map((s) => now(s.anchor)), ...pieces.map((e) => now(e.rule)), ...concluded.map((c) => now(c.rule))]
    const found = anchors.map((anchor) => resolveSourceAnchor(anchor, places))
    const missing = found.flatMap((anchor, index) => (anchor && !isAmbiguousAnchor(anchors[index]!, anchor) ? [] : [{ index, problem: anchor ? ('anchor_repeated' as const) : ('anchor_not_found' as const) }]))
    if (missing.length > 0) throw sourcesRefused({ sources: named, evidence: pieces, concluded }, missing)
    const at = (i: number) => ({ anchor: found[i]!.id, anchorText: found[i]!.text })
    linesSaid = await noteLinesWritten(tx, place.turn.chatId, named.flatMap((s, i) => (s.taken ? [{ line: s.taken, anchor: found[i]!.id }] : [])), { title: made.title, documentId: null })
    for (const place of found.slice(named.length)) accounted.add(place!.id)
    if (place.turn.recovery?.withSources) {
      const told = found.slice(0, named.length).map((anchor) => anchor!.id)
      if (isNew) for (const id of told) accounted.add(id)
      const isFeature = made.documentType === 'feature' && evidenceOn(deps, ctx, place.org.id)
      const refusal = !isFeature ? null : isNew ? askedByNobody(markdown, accounted) : restsOnNothing(markdown, accounted, new Set(told))
      if (refusal) throw new McpToolFailure('invalid_input', refusal)
      const withCode = new Set(found.slice(named.length, named.length + pieces.length).map((anchor) => anchor!.id))
      await sourcesNamedInRun(tx, ctx, place.projectId, words.map((checked, i) => ({ checked, comment: named[i]!.comment ?? null, withCode: withCode.has(told[i]!) })), new Date(deps.app.now()))
    }
    const sources: ProposalSource[] = [
      ...named.map((s, i) => ({ ...at(i), ...(s.point !== undefined ? { point: s.point, ...(words[i]!.kind === 'statement' ? { decided: true as const } : {}) } : s.cell !== undefined ? { cell: s.cell } : s.written !== undefined ? { written: writtenOf(words[i]!) } : s.taken !== undefined ? { taken: { chatId: place.turn.chatId, line: s.taken } } : s.ticket !== undefined ? { ticket: s.ticket, ...(s.comment === undefined ? {} : { comment: s.comment }), quote: s.quote ?? '' } : { fileId: s.fileId!, quote: s.quote ?? '', ...(s.section ? { section: s.section } : {}) }) })),
      ...lines.checked.map(({ code }, i) => ({ ...at(named.length + i), code: { ...code!, checkedAt: code!.checkedAt?.toISOString() ?? null } })),
      ...concluded.map((c, i) => ({ ...at(named.length + pieces.length + i), concluded: c.reason })),
    ]
    if (before.length > 0) return sourcesOfPieces(before, sources)
    return { sources, ...(named.length > 0 ? { sourceCount: named.length } : {}), ...(pieces.length > 0 ? { evidenceCount: pieces.length } : {}), ...(concluded.length > 0 ? { concludedCount: concluded.length } : {}) }
  }

  /**
   * DPH-7: the card of a new change that is a feature: the page of one of which nothing is built, or a new one. Its name is no name that
   * people would take for a page that is there, a feature's or a spec's.
   */
  async function featureCard(tx: OrgTx, { why, existing }: NonNullable<ProposeDocumentInput['change']>): Promise<NewDocumentProposal> {
    const base = { kind: 'document' as const, summary: input.summary, documentType: 'feature' as const, specType: null, flow: null, scope: null, markdown: '' }
    if (existing !== undefined) {
      const offered = await pageOffered(tx, place.projectId, existing)
      if (!offered) throw new McpToolFailure('not_found', `change.existing: this project has no feature "${existing}". Name one from the list in your prompt, or leave it out for a new one.`)
      if ('problem' in offered) throw new McpToolFailure('invalid_input', offered.problem)
      const { id: documentId, name, title } = offered.page
      await checkRight(deps, tx, ctx, 'document.suggest', { projectId: place.projectId, documentId })
      return { ...base, title, name, change: { why, template: null, existing: null, page: { documentId, name } } }
    }
    await checkRight(deps, tx, ctx, 'spec.create', { projectId: place.projectId })
    const same = nearlySame(await namedPages(tx, place.projectId, true), input.title)
    if (same) throw new McpToolFailure('invalid_input', `title: the project has the ${same.kind} "${same.title}" (${same.slug}) already. When it is about the same, offer to change that one: type "${same.kind}" and change.existing "${same.slug}". When it is about something else, give the new one a name that tells the two apart.`)
    checkRoom(specsContextOf(deps, ctx), await documentCounts(tx, place.projectId), 1, 'feature')
    return { ...base, title: input.title, name: await freeFeatureName(tx, place.projectId, input.title), ...(input.parent !== undefined ? { parent: input.parent } : {}), change: { why, template: null, existing: null } }
  }

  /** HLP-2: the card of a new change: the spec that is about it already, or a new one whose name no page has, or nearly. */
  async function changeProposal(tx: OrgTx, change: NonNullable<ProposeDocumentInput['change']>): Promise<NewDocumentProposal> {
    const { why, template, existing } = change
    const fullDepth = fullDepthOn(deps.app.flags, place.org.id, ctx.principal.userId)
    if (input.type !== 'spec' && !(input.type === 'feature' && fullDepth)) throw new McpToolFailure('invalid_input', `type: a new change is a spec${fullDepth ? ', or a feature' : ''}.`)
    if (input.markdown.trim()) throw new McpToolFailure('invalid_input', 'markdown: leave it empty. The person agrees to the card first, and you write the draft after that.')
    if (!hasLetterOrDigit(input.title)) throw new McpToolFailure('invalid_input', `title: a ${input.type} needs a title with letters or digits.`)
    if (input.type === 'feature') return featureCard(tx, change)
    const base = { kind: 'document' as const, summary: input.summary, documentType: 'spec' as const, name: null, scope: null, markdown: '' }
    if (existing !== undefined) {
      const found = await findSpec(tx, place.projectId, existing)
      const spec = found && (await getSpecRow(tx, found.id))
      if (!spec) throw new McpToolFailure('not_found', `change.existing: this project has no spec "${existing}". Name one from the list in your prompt, or leave it out for a new one.`)
      await checkRight(deps, tx, ctx, 'document.suggest', { projectId: place.projectId, specId: spec.id })
      const flow = spec.workflow?.flow
      return { ...base, title: spec.title, specType: spec.type, flow: spec.type !== 'bugfix' && isSpecFlow(flow) ? flow : null, change: { why, template: null, existing: { specId: spec.id, slug: spec.slug } } }
    }
    await checkRight(deps, tx, ctx, 'spec.create', { projectId: place.projectId })
    const same = nearlySame(await namedPages(tx, place.projectId, fullDepth), input.title)
    if (same) throw new McpToolFailure('invalid_input', `title: the project has the ${same.kind} "${same.title}" (${same.slug}) already. When it is about the same, offer to change that one: ${same.kind === 'feature' ? 'type "feature" and ' : ''}change.existing "${same.slug}". When it is about something else, give the new one a name that tells the two apart.`)
    const specType = input.specType ?? 'feature'
    const isFeature = specType === 'feature'
    // DPH-7: the feature that will be different: the new page stands under it
    const changes = input.parent === undefined || !fullDepth ? null : await featureChanged(tx, place.projectId, place.turn.chatId, input.parent, { isBugfix: !isFeature, isCard: true })
    if (changes && 'problem' in changes) throw new McpToolFailure('invalid_input', changes.problem)
    return { ...base, title: input.title, specType, flow: isFeature ? (input.flow ?? 'requirements-first') : null, ...(await folderOf(tx)), ...(changes ? { feature: changes.feature } : {}), change: { why, template: (isFeature && template) || null, existing: null } }
  }

  /** #1443: whether the answer writes down what live code does: an area of a long run, or a chat that follows a Reverse engineering run. */
  async function followsLiveCode(tx: OrgTx): Promise<boolean> {
    return Boolean(place.turn.recovery) || (await codeRunOfChat(tx, { projectId: place.projectId, chatId: place.turn.chatId })) === 'code'
  }

  /** DPH-7: with one page for each feature a project needs no folders, and a change stands under its feature: only a project that has folders is told of them. */
  async function wantsFolder(tx: OrgTx): Promise<boolean> {
    if (!fullDepthOn(deps.app.flags, place.org.id, ctx.principal.userId)) return true
    if (input.parent !== undefined) return false
    return (await readFolders(tx, place.projectId)).length > 0
  }

  /** DOC-7: the folder of the specification the document goes into, named as the folders that are there are; Create makes the others. */
  async function folderOf(tx: OrgTx): Promise<{ folder?: string[] }> {
    if (!input.folder) {
      // an answer that wrote a whole specification forgot the folders, though its instructions name them: it is told while it can still give them
      if (!input.change && input.type !== 'note' && input.type !== 'feature' && !place.turn.recovery && ctx.agentTurn && !ctx.agentTurn.areas && deps.app.flags.isEnabled(FOLDERS_FLAG, { orgId: tx.orgId, userId: ctx.principal.userId }) && (await wantsFolder(tx))) folderSaid = NO_FOLDER_SAID
      return {}
    }
    if (input.type === 'note' || input.type === 'feature') {
      throw new McpToolFailure('invalid_input', `folder: only specs and product, steering and system design documents go into the folders of the specification. ${input.type === 'feature' ? 'A feature goes under another one with parent.' : 'Leave it out for a note.'}`)
    }
    if (!deps.app.flags.isEnabled(FOLDERS_FLAG, { orgId: tx.orgId, userId: ctx.principal.userId })) return {}
    const known = await pathInProject(tx, place.projectId, input.folder)
    if (known.folderId === null && isFolderOfItself(known.names.at(-1)!, input.title)) {
      throw new McpToolFailure('invalid_input', `folder: a folder "${known.names.at(-1)}" for this one document of the same name. A folder holds several parts: ${known.names.length > 1 ? `put it into "${known.names.slice(0, -1).join(' / ')}"` : 'name the part of the product that it belongs to'}.`)
    }
    folderSaid = known.folderId === null ? ` Its folder "${known.names.join(' / ')}" is not there yet: Create makes it.` : ''
    return { folder: known.names }
  }

  /** RUL-1: what the answer says of ids that changed, of evidence, of rules it concluded (RUL-2), and of those with neither. */
  function evidenceSaid(): string {
    const changed = renumberedNote(ruleIds.renumbered)
    const n = states.concluded.length
    const concluded = (states.kept ? concludedNote(n) : STATES_OFF_NOTE) + unnamedNote(unnamed.length, unnamed)
    const others = input.type === 'feature' ? withoutEvidenceNote(ruleIds.markdown, accounted, told) : ''
    if (evidence.length === 0) return changed + concluded + (evidenceOn(deps, ctx, place.org.id) ? others : '')
    if (!evidenceKept) return changed + EVIDENCE_OFF_NOTE + concluded
    const goes = evidence.length === 1 ? ' Its piece of evidence goes with the suggestion that holds its rule.' : ` Its ${evidence.length} pieces of evidence go with the suggestions that hold their rules.`
    return changed + goes + uncheckedNote(lines.unchecked) + concluded + others
  }

  function sourcesSaid(): string {
    const n = input.sources?.length ?? 0
    if (n === 0) return ''
    if (!namedSourcesOn(deps, ctx, place.org.id)) return SOURCES_OFF_NOTE
    return n === 1 ? ' Its source goes with the suggestion that holds its place.' : ` Its ${n} sources go with the suggestions that hold their places.`
  }

  async function documentProposal(tx: OrgTx): Promise<NewDocumentProposal> {
    if (input.change) return changeProposal(tx, input.change)
    const base = { kind: 'document' as const, summary: input.summary, title: input.title, markdown: input.markdown, ...(await folderOf(tx)) }
    // BRN-1.2: a feature goes under another feature, by name
    // DPH-7: and a spec stands under the feature it changes
    const fullDepth = fullDepthOn(deps.app.flags, place.org.id, ctx.principal.userId)
    if (input.parent !== undefined && input.type !== 'feature' && !(input.type === 'spec' && fullDepth)) throw new McpToolFailure('invalid_input', 'parent: only a feature document goes under another feature.')
    if (input.type === 'note') {
      const problem = knowledgeNameProblem(input.title)
      if (problem) throw new McpToolFailure('invalid_input', `title: a note's title is its name, which ${problem}.`)
      if (!input.markdown.trim()) throw new McpToolFailure('invalid_input', 'markdown: a note needs its text.')
      if (!deps.app.flags.isEnabled('specs.knowledge', { orgId: tx.orgId, userId: ctx.principal.userId })) throw new McpToolFailure('forbidden', 'Knowledge files are turned off for this organisation.')
      if (!(await mayManageKnowledge(tx, ctx.principal.userId, place.projectId))) throw new McpToolFailure('forbidden', "The person's role in this project does not allow them to add knowledge files, so you cannot propose a note. Tell them so in your answer.")
      if (await knowledgeNameTaken(tx, place.projectId, input.title)) throw new McpToolFailure('invalid_input', `title: the project has a knowledge file or note named "${input.title}". Choose another title.`)
      // KB-4: a link to a proposed work item names an earlier work items proposal of this answer, and an item it holds
      const earlier = ((await readMessage(tx, place.turn.messageId))?.proposals ?? []).map((p) => ({ id: p.id, kind: p.kind, ...(p.kind === 'work_items' ? { items: p.items.length } : {}) }))
      const links = agentChatProposalLinkProblem(input.markdown, earlier)
      if (links) throw new McpToolFailure('invalid_input', links)
      return { ...base, documentType: 'note', name: input.title, specType: null, flow: null, scope: null }
    }
    await checkRight(deps, tx, ctx, 'spec.create', { projectId: place.projectId })
    // SCP-13: nothing of a prototype is live, and a key that stands in its code is told without its value
    if ((await codeRunOfChat(tx, { projectId: place.projectId, chatId: place.turn.chatId })) === 'prototype') {
      if (input.type === 'feature' || input.type === 'system_design') throw new McpToolFailure('invalid_input', PROTOTYPE_NOT_LIVE)
      refuseKeysOfPrototype(`${input.title}\n${input.summary}\n${input.markdown}`)
    }
    if (input.type === 'spec') {
      const slug = slugifySpecName(input.title)
      const latin = SPEC_NAME_REGEX.test(slug)
      if (!latin && !hasLetterOrDigit(input.title)) throw new McpToolFailure('invalid_input', 'title: a spec needs a title with letters or digits.')
      // a title without Latin letters ("登录") gets the address spec, spec-2…: the same title is the same spec
      const taken = latin ? ((await getSpecBySlug(tx, place.projectId, slug)) ? slug : null) : await liveSpecSlugWithTitle(tx, place.projectId, input.title)
      if (taken) throw new McpToolFailure('invalid_input', `title: the project has a spec named "${latin ? slug : input.title.trim()}". Choose another title.`)
      if (fullDepth) {
        const beside = await specBesideFeature(tx, place.projectId, place.turn.chatId, input.title)
        if (beside) throw new McpToolFailure('invalid_input', beside)
      }
      const specType = input.specType ?? 'feature'
      const changes = input.parent === undefined ? null : await featureChanged(tx, place.projectId, place.turn.chatId, input.parent, { isBugfix: specType === 'bugfix', isCard: false })
      if (changes && 'problem' in changes) throw new McpToolFailure('invalid_input', changes.problem)
      return { ...base, documentType: 'spec', name: null, specType, flow: specType === 'bugfix' ? null : (input.flow ?? null), scope: null, ...(changes ? { feature: changes.feature } : {}) }
    }
    // a document of the starter set is the one there, whatever it is called here: "Problem and goals" without its name
    // `problem` would stand beside it under a second one
    const starter = input.type === 'product' || input.type === 'steering' ? starterProjectDocCalled(input.name ?? input.title) : undefined
    const name = starter?.name ?? input.name ?? docNameOf(input.title)
    if (!name) throw new McpToolFailure('invalid_input', 'name: give the file name (lower-case letters, digits and dashes): the title has none to make it from.')
    // GRN-1.2: a feature's name is unique among the project's features only (0012's index, deleted ones included)
    const feature = input.type === 'feature'
    if (input.parent === name) throw new McpToolFailure('invalid_input', 'parent: a feature cannot go under itself.')
    const taken = await tx.named('mcp.propose.doc_name')<{ deleted: boolean }>`
      select deleted_at is not null as deleted from spec_documents where org_id = ${tx.orgId} and project_id = ${place.projectId} and spec_id is null and name = ${name}
        and (${!feature} or kind = 'feature')
      order by deleted_at is not null limit 1`
    if (taken.length > 0) {
      const { deleted } = taken[0]!
      const inRun = place.turn.recovery && !deleted && (input.type === 'feature' || input.type === 'system_design')
      throw new McpToolFailure('invalid_input', inRun ? takenInRun(input.type as 'feature' | 'system_design', name, 'the project has') : nameTaken(feature ? 'feature' : 'document', name, deleted))
    }
    // BIG-1: nobody could create it; what a long run finds stays proposed until there is room, and its page says so
    if (!place.turn.recovery && (feature || input.type === 'system_design')) checkRoom(specsContextOf(deps, ctx), await documentCounts(tx, place.projectId), 1, feature ? 'feature' : 'design')
    return {
      ...base,
      // and it is what it is there, whichever of the two the agent took it for: `users` as a steering document would go
      // with every chat, and `product` as a product document with none
      documentType: starter?.kind ?? input.type,
      name,
      specType: null,
      flow: null,
      scope: input.type === 'system_design' ? (input.scope ?? 'overview') : null,
      ...(feature && input.parent !== undefined ? { parent: input.parent } : {}),
    }
  }
}

/** WHL-7: a feature for later says what it is for and asks for nothing yet, so that nobody builds it by mistake. */
function refuseRequirements(markdown: string): void {
  if (casedRequirementsOf(markdown, 'feature').length === 0) return
  throw new McpToolFailure('invalid_input', 'markdown: this feature comes after the first release, so its page has no requirement, no criterion and no rule. Nothing was proposed. Say in plain sentences what it is for, who asks for it with their words, and what is known already.')
}

/** What is wrong with the code links of a proposed design (outside a transaction: it may ask the Git hosts); null for any other document. */
async function linksOfDesign(deps: McpToolDeps, ctx: McpToolContext, place: TurnPlace, input: ProposeDocumentInput, page: PageWork | null = null) {
  const name = input.name ?? docNameOf(input.title)
  if (input.type !== 'system_design' || !name) return null
  return designLinkProblems(
    { ...coverageEnv(deps.app), access: { db: deps.app.db, git: deps.app.git } },
    { orgId: place.org.id, projectId: place.projectId, userId: ctx.principal.userId, name, markdown: input.markdown, ...(page ? { documents: await pageAddresses(deps, place.org.id, page) } : {}) },
  )
}

/** RPO-8: what an automation makes is a system design document. */
function requireDesign(input: ProposeDocumentInput): void {
  if (input.type !== 'system_design') throw new McpToolFailure('invalid_input', 'type: an automation can only ask for a system_design document. Put any other text in your answer.')
  if (input.goesOn === true) throw new McpToolFailure('invalid_input', 'goesOn: an automation hands in a document in one call.')
}

/** RPO-8: an automation's call that a person approved: the document as the run-as person, its text as suggestions. */
async function createDesign(deps: McpToolDeps, ctx: McpToolContext, place: TurnPlace, input: ProposeDocumentInput) {
  requireDesign(input)
  const asked = await askedDocument(deps, ctx, place, input)
  const actor = changeActorOf(ctx)
  const services: ProposalServices = {
    // as Create checks it: the person's role, not what the run's token may do
    checkSpecs: (tx, _actor, action, on) => authorizeAction(deps, tx, personOf(ctx), action, on),
    specs: specsContextOf(deps, ctx),
    workItems: workItemsContextOf(deps, ctx),
    suggestions: suggestionsEnvOf(deps),
    foldersEnabled: (who) => deps.app.flags.isEnabled(FOLDERS_FLAG, who),
  }
  const { created, named, flags, where } = await inOrg(deps, ctx, place.org, 'propose_document', async (tx) => {
    const proposal: DocumentProposal & WithFlags = { ...(await asked.check(tx)), id: 'p1', applied: null }
    const made = await createProposedDocument(tx, services, actor, place.projectId, proposal)
    return { created: made, named: await proposalSources(tx, ctx.principal.userId, place.projectId, proposal), flags: proposal.flags ?? [], where: await documentPlaceOf(tx, made.id) }
  })
  const out = await suggestSections(
    services.suggestions,
    actor,
    place.org.id,
    created.id,
    input.markdown,
    (reason) => ctx.log.info('A section of an automation document was not suggested', { event: 'mcp.propose_document_section_skipped', reason }),
    { kind: 'system_design', sources: named.sources },
  )
  // SOU-2: nobody reads the answer of an automation, so what its sources do not agree on stands in the document
  const raised = await flagsOfDesign(deps, ctx, place.org.id, created.id, flags)
  const url = documentUrl(deps, place.org.slug, where!.projectKey, null, 'system_design', created.id, created.name)
  const left = out.skipped > 0 ? ` ${out.skipped} section${out.skipped === 1 ? ' was' : 's were'} not suggested (a limit, or a section that cannot be placed).` : ''
  return {
    result: { proposal: null, document: { id: created.id, name: created.name!, url, suggestions: out.ids.length, skipped: out.skipped } },
    text: `Created the system design document **${input.title}**: your text waits in it as ${out.ids.length} suggestion${out.ids.length === 1 ? '' : 's'} for a person to accept: ${url}.${left}${raised}${asked.said()}`,
  }
}

/** SOU-2: the flags of an automation's document at their lines, and what the answer says of them. */
async function flagsOfDesign(deps: McpToolDeps, ctx: McpToolContext, orgId: string, documentId: string, flags: readonly ProposalFlag[]): Promise<string> {
  if (flags.length === 0) return ''
  const comments = commentsEnvOf(deps)
  try {
    const { made } = await raiseFlags({ db: deps.app.db, comments, now: deps.app.now, readLive: comments.readLiveDocument ?? readLiveDocument }, changeActorOf(ctx), orgId, documentId, `${documentId}:d`, flags)
    return made === 0 ? '' : ` ${made} difference${made === 1 ? ' or open question is a comment at its line' : 's and open questions are comments at their lines'}.`
  } catch (err) {
    ctx.log.warn('The flags of an automation document were not made', { event: 'mcp.propose_document_flags_failed', err })
    return ' Its flags could not be made: name the differences and the open questions in your answer.'
  }
}

/** RPO-7.2: the refusal of a name or a title in use, for an area of a long recovery run: it can neither read nor change the document it means. */
export function takenInRun(kind: RecoveryDocumentKind, name: string, whose: string): string {
  const what = { feature: 'feature', system_design: 'design', product: 'page' }[kind]
  const instead =
    kind === 'feature'
      ? `If you mean the same feature, do not propose it: propose what this area adds to it as a feature of its own, with a title that says what it is and \`parent\`: "${name}". If it is another feature, give it a name and a title that say how they differ.`
      : kind === 'product'
        ? 'Write the other pages that your instructions name.'
        : 'Give the design the name and the title of its own feature.'
  return `name: ${whose} the ${what} \`${name}\` already, with this name or this title. Nothing was proposed. ${instead}`
}

/**
 * RPO-7.2: puts a document that an area of a long recovery run proposes in the run's common list, in the transaction of
 * the proposal: a name or a title that another area (or the project) has is refused, and nothing was proposed then.
 */
async function keepInCommonList(deps: McpToolDeps, tx: OrgTx, turn: AgentTurnRef, made: AgentChatProposal, featureId: string | undefined): Promise<void> {
  const area = turn.recovery?.area
  if (!turn.recovery) {
    // a person goes on in the chat of an area: the run's page creates what was proposed last
    if (made.kind === 'document' && (made.documentType === 'feature' || made.documentType === 'system_design') && made.name !== null) {
      await proposedAgain(tx, turn.chatId, { kind: made.documentType, name: made.name, title: made.title, parent: made.parent ?? null, messageId: turn.messageId, proposalId: made.id }, new Date(deps.app.now()))
    }
    return
  }
  const isOfProduct = made.kind === 'document' && made.documentType === 'product' && area?.branch?.product !== undefined
  if (!area || made.kind !== 'document' || (made.documentType !== 'feature' && made.documentType !== 'system_design' && !isOfProduct) || made.name === null) throw new McpToolFailure('invalid_input', 'type: an area of a long recovery run proposes feature and system_design documents only.')
  const kind = made.documentType as RecoveryDocumentKind
  const taken = (name: string, whose: string) => new McpToolFailure('invalid_input', takenInRun(kind, name, whose))
  // (the title of a branch's page is settled: `asBranchPage` looked at what the project has)
  if (kind === 'feature' && !featureId) {
    const project = await tx.named('mcp.propose.features')<{ name: string; title: string }>`
      select name, title from spec_documents where org_id = ${tx.orgId} and project_id = ${turn.recovery.projectId} and kind = 'feature' and spec_id is null and deleted_at is null`
    const same = project.find((d) => titleKey(d.title) === titleKey(made.title))
    if (same) throw taken(same.name, 'the project has')
  }
  const claim = await claimDocument(
    tx,
    { runId: turn.recovery.runId, areaId: area.id, ...(featureId ? { featureId } : {}), kind, name: made.name, title: made.title, parent: made.parent ?? null, messageId: turn.messageId, proposalId: made.id, isPage: area.page !== null },
    new Date(deps.app.now()),
  )
  if (claim.taken) throw taken(claim.taken.name, claim.taken.areaId === area.id ? 'this area has' : 'another area of this run has')
}

/**
 * WHL-3: a page of a branch as it is settled before anybody writes: its name, its title and the page that it goes under are those of the tree,
 * whatever the call says, and `[[Title]]` is a link to that page. Any other call stays as it is. WHL-7: so is a page of the product itself.
 */
async function asBranchPage(deps: McpToolDeps, ctx: McpToolContext, place: TurnPlace, given: ProposeDocumentInput): Promise<{ input: ProposeDocumentInput; featureId?: string; isLater?: boolean }> {
  const { turn, org, projectId } = place
  const branch = turn.recovery?.area
  const kind = given.type
  const isPage = kind === 'feature' || kind === 'system_design'
  if (!turn.recovery || !branch?.branch || given.change || (!isPage && !branch.branch.product)) return { input: given }
  const run = { id: turn.recovery.runId, projectId, isNew: turn.recovery.isNew }
  return inOrg(deps, ctx, org, 'propose_document', async (tx) => {
    const page = await settledPage(tx, run, branch, { kind: isPage || kind === 'product' ? kind : 'feature', title: given.title, name: given.name, messageId: turn.messageId })
    if ('refused' in page) throw new McpToolFailure('invalid_input', page.refused)
    const { parent: _, ...input } = given
    const markdown = withPageLinks(given.markdown, await findPages(tx, run, issuerOf(deps.app.config.publicUrl)))
    return { input: { ...input, name: page.name, title: page.title, markdown, ...(page.parent === null ? {} : { parent: page.parent }) }, ...(page.featureId === null ? {} : { featureId: page.featureId }), isLater: page.isLater }
  })
}

/** The call of an answer that writes a page of the design or the designs of features: `[[Title]]` is a link to that page there too, wherever an agent writes it. */
async function withLinksToPages(deps: McpToolDeps, ctx: McpToolContext, place: TurnPlace, page: PageWork, given: ProposeDocumentInput): Promise<ProposeDocumentInput> {
  if (![given.markdown, ...(given.open ?? []).flatMap((o) => [o.today, o.otherwise])].some((text) => text.includes('[['))) return given
  const find = await inOrg(deps, ctx, place.org, 'propose_document', (tx) => findPages(tx, { id: page.runId, projectId: page.projectId, isNew: page.isNew }, issuerOf(deps.app.config.publicUrl)))
  const linked = (text: string) => withPageLinks(text, find)
  return { ...given, markdown: linked(given.markdown), ...(given.open ? { open: given.open.map((o) => ({ ...o, today: linked(o.today), otherwise: linked(o.otherwise) })) } : {}) }
}

/** TIM-1: what the answer has written of the page is noted for its person and for its next part; the page leaves the earlier answer that began it. */
async function notedPage(deps: McpToolDeps, tx: OrgTx, ctx: McpToolContext, place: TurnPlace, made: AgentChatProposal, so: WrittenSoFar, { markdown, outline, cases }: Pick<ProposeDocumentInput, 'markdown' | 'outline' | 'cases'>): Promise<string> {
  if (made.kind !== 'document' || made.change) return ''
  const { page, joined } = so
  if (page && page.messageId !== place.turn.messageId) await takeFromEarlier(tx, place.turn.chatId, page)
  const kind = kindOfPage(made)
  const isDeep = fullDepthOn(deps.app.flags, place.org.id, ctx.principal.userId)
  const noted = isDeep
    ? await notePiece(tx, place.turn, { page: { proposalId: made.id, before: page?.proposal.id }, title: made.title, kind, text: made.markdown, given: markdown, whole: true, outline: outline ?? page?.page?.planned })
    : null
  const shallow = isDeep ? await depthOfCard(tx, place.projectId, { markdown: made.markdown, kind, cases, asked: allFlagsOf(made).map((f) => f.anchor) }, page?.proposal.markdown ?? null) : ''
  return pieceNote({ title: made.title, markdown: made.markdown, kind }, joined, noted ? titlesLeft(noted) : []) + shallow
}

export const proposeDocumentTool = defineSpecsTool(
  'propose_document',
  async (deps, given, ctx) => {
    const place = await turnPlace(deps, ctx, 'propose_document')
    const { text: markdown, said: markers } = await documentText(deps, ctx, 'propose_document', place, given.markdown, given.type === 'note')
    // DGN-2: the page of the system's design that this answer writes
    const page = pageWorkOf(place.turn)
    if (given.open !== undefined && (!page || isSystemPage(page))) throw new McpToolFailure('invalid_input', 'open: only an answer that writes the designs of features names what is open about them. Leave it out.')
    const asIs = page ? await withLinksToPages(deps, ctx, place, page, { ...given, markdown }) : { ...given, markdown }
    const { input, featureId, isLater } = page ? { input: isSystemPage(page) ? asPage(asIs, page) : await asFeatureDesign(deps, place.org.id, ctx.principal.userId, page, asIs), featureId: undefined, isLater: false } : await asBranchPage(deps, ctx, place, asIs)
    if (place.turn.automation) return createDesign(deps, ctx, place, input)
    const asked = await askedDocument(deps, ctx, place, input, isLater)
    let pageSaid = ''
    const check = async (tx: OrgTx) => {
      if (page) await (isSystemPage(page) ? refuseWhenThere(tx, page) : refuseWhenDesigned(tx, page, ctx.principal.userId, input.name!))
      const made = await asked.check(tx)
      if (page) pageSaid = await (isSystemPage(page) ? checkPage(tx, page, made.markdown, given.goesOn === true || given.outline !== undefined) : saidOfDesign(tx, page, ctx.principal.userId, made))
      return made
    }
    const proposed = await propose(deps, ctx, 'propose_document', place, check, async (tx, made) => {
      await keepInCommonList(deps, tx, place.turn, made, featureId)
      const decided = place.turn.recovery?.kind === 'area' ? await decidedMeanwhile(tx, place.turn.recovery, { messageId: place.turn.messageId, proposalId: made.id, userId: ctx.principal.userId }) : ''
      return asked.said() + pageSaid + markers + (await notedPage(deps, tx, ctx, place, made, asked.written(), given)) + decided
    }, undefined, () => {
      const { page } = asked.written()
      return page?.messageId === place.turn.messageId ? page.proposal.id : undefined
    })
    // the epic BRN (#615): links off the default branch, told at once
    const problems = await linksOfDesign(deps, ctx, place, input, page)
    const lines = page ? await linesNote(deps, ctx, { orgId: place.org.id, projectId: place.projectId }, input.markdown) : ''
    // RPO-1: links into a repository the project does not connect, in any document but a knowledge note
    const unconnected = input.type === 'note' || input.type === 'system_design' ? null : await deps.app.db.withOrg(place.org.id, (tx) => unconnectedNamesIn(tx, place.projectId, input.markdown), { name: 'mcp.propose_document.repositories' })
    return { ...proposed, text: proposed.text + (problems ? designLinksNote(problems) : unconnectedNote(unconnected)) + lines }
  },
  {
    // RPO-8: what the call would be refused for, and links that lead nowhere, while the agent can still correct them
    async beforeHold(deps, given, ctx) {
      const place = await turnPlace(deps, ctx, 'propose_document')
      const input = { ...given, markdown: (await documentText(deps, ctx, 'propose_document', place, given.markdown, given.type === 'note')).text }
      requireDesign(input)
      const asked = await askedDocument(deps, ctx, place, input)
      await inOrg(deps, ctx, place.org, 'propose_document', asked.check)
      const problems = await linksOfDesign(deps, ctx, place, input)
      const wrong = problems ? designLinksNote(problems, REFUSED_AGAIN) : codeSpanPathsNote(input.markdown, REFUSED_AGAIN)
      if (wrong) throw new McpToolFailure('invalid_input', `markdown:${wrong.replace(/^ Note:/, '')} Nothing was asked for yet.`)
    },
  },
)

/** WI-1: what a call with `source` says while `specs.agent_extract_work_items` is off. */
export const EXTRACT_OFF = 'Extracting work items from a document is turned off for now in this organisation: list the items in your answer instead.'

/** JSY-1.2: what is wrong with proposed items whose ticket has a work item, or another item of the proposal; null: nothing. */
export function ticketTwice(items: ReadonlyArray<{ link?: { url: string } | undefined }>, tickets: ReadonlyMap<string, LinkedTicket>): string | null {
  const there: string[] = []
  const first = new Map<string, number>()
  for (const [n, item] of items.entries()) {
    const ticket = item.link && tickets.get(item.link.url)
    if (!ticket) continue
    if (ticket.workItem) there.push(`items[${n}] (${ticket.workItem})`)
    else if (first.has(ticket.id)) return `items[${n}].link: items[${first.get(ticket.id)}] is for the same ticket. Propose one work item for each ticket.`
    else first.set(ticket.id, n)
  }
  return there.length > 0 ? `${there.join(', ')}: a work item links this ticket already. Leave ${there.length === 1 ? 'it' : 'them'} out and propose the rest.` : null
}

/**
 * What is wrong with items of an import that name a copied ticket and do not link it; null: nothing. Without the link the item
 * neither follows its ticket nor counts as imported, so the next import would make it again.
 */
async function ticketsWithoutLink(tx: OrgTx, place: TurnPlace, items: ReadonlyArray<{ title: string; purpose?: string; outOfScope?: string; link?: { url: string } }>): Promise<string | null> {
  if (items.every((item) => item.link)) return null
  if (!(await chatImports(tx, place.projectId, place.turn.chatId))) return null
  const named = await ticketsNamed(tx, place.projectId, items.map((item) => (item.link ? '' : [item.title, item.purpose, item.outOfScope].join('\n'))))
  if (named.size === 0) return null
  const which = [...named].map(([n, ticket]) => `items[${n}]: { "url": "${ticket.url}", "title": "${ticket.key}" }`)
  return `${named.size === 1 ? 'An item names a copied ticket and does' : `${named.size} items name copied tickets and do`} not link ${named.size === 1 ? 'it' : 'them'}. Without its link a work item does not follow its ticket, and the next import makes it again. Nothing was proposed: propose all again with these as \`link\`. ${which.join('; ')}. When an item is not made from the ticket it names, leave the ticket's key out of its text.`
}

export const proposeWorkItemsTool = defineSpecsTool('propose_work_items', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'propose_work_items')
  // WI-1's kill switch stops extraction (items with a source) only: items proposed without one still go
  if (input.source !== undefined && !deps.app.flags.isEnabled('specs.agent_extract_work_items', { orgId: place.org.id, userId: ctx.principal.userId })) {
    throw new McpToolFailure('feature_disabled', EXTRACT_OFF, { flag: 'specs.agent_extract_work_items' })
  }
  return propose(deps, ctx, 'propose_work_items', place, async (tx) => {
    await checkRight(deps, tx, ctx, 'workItem.write', { projectId: place.projectId })
    let specId: string | null = null
    if (input.spec !== undefined) {
      const spec = await findSpec(tx, place.projectId, input.spec)
      if (!spec) throw notInProject(`The spec ${input.spec}`)
      specId = spec.id
    }
    // GRN-1.3: the members the person chose, each one person who may take work items here
    const assignees = new Map<string, { id: string; name: string }>()
    for (const [n, who] of input.items.map((i, n) => [n, i.assignee] as const)) {
      if (who === undefined || assignees.has(who.toLowerCase())) continue
      const found = await assigneeNamed(tx, place.projectId, who, ctx.principal.userId)
      if (found === 'none') throw new McpToolFailure('invalid_input', `items[${n}].assignee: no member of this project who may take work items is named "${who}". Ask the person, or leave the assignee out.`)
      if (found === 'ambiguous') throw new McpToolFailure('invalid_input', `items[${n}].assignee: more than one member is named "${who}". Use their email.`)
      assignees.set(who.toLowerCase(), found)
    }
    const items = input.items.map((i) => {
      const acceptance = (i.acceptance ?? []).map((line) => line.trim()).filter((line) => line !== '')
      return {
        title: [...i.title].slice(0, WORK_ITEM_LIMITS.titleChars).join(''),
        ...(i.purpose?.trim() ? { purpose: i.purpose.trim() } : {}),
        ...(acceptance.length > 0 ? { acceptance } : {}),
        ...(i.outOfScope?.trim() ? { outOfScope: i.outOfScope.trim() } : {}),
        ...(i.type ? { type: i.type } : {}),
        // JSY-1.2: work that is under way already keeps its state
        ...(i.status ? { status: i.status } : {}),
        ...(i.status === 'blocked' && i.blockedReason ? { blockedReason: i.blockedReason } : {}),
        ...(i.assignee !== undefined ? { assignee: assignees.get(i.assignee.toLowerCase())! } : {}),
        // BRN-6: the ticket it comes from, stored as WI-7 stores a web address (the schema refused any other)
        ...(i.link !== undefined ? { link: { url: normalizeExternalUrl(i.link.url)!, ...(i.link.title ? { title: i.link.title } : {}) } } : {}),
      }
    })
    const unexplained = items.findIndex((item) => item.status === 'blocked' && item.blockedReason === undefined)
    if (unexplained >= 0) throw new McpToolFailure('invalid_input', `items[${unexplained}].blockedReason: say what it waits for, or propose it with another status.`)
    // JSY-1.2: a copied ticket gets one work item, however often it is imported
    const tickets = await ticketsAt(tx, place.projectId, items.flatMap((item) => (item.link ? [item.link.url] : [])))
    const twice = ticketTwice(items, tickets)
    if (twice) throw new McpToolFailure('invalid_input', twice)
    const unlinked = await ticketsWithoutLink(tx, place, items)
    if (unlinked) throw new McpToolFailure('invalid_input', unlinked)
    // WI-1: no two items of one proposal with one title
    const seen = new Map<string, number>()
    for (const [n, item] of items.entries()) {
      const before = seen.get(titleKey(item.title))
      if (before !== undefined) throw new McpToolFailure('invalid_input', `items[${n}].title: items[${before}] has the same title. Merge the two, or give each its own title.`)
      seen.set(titleKey(item.title), n)
    }
    let source: { documentId: string; title: string } | undefined
    let page: string | null = null
    if (input.source !== undefined) {
      const found = await extractSourceOf(tx, ctx.principal.userId, place.projectId, input.source.toLowerCase())
      if (found === 'missing') throw notInProject(`The document ${input.source}`)
      if (found === 'kind') throw new McpToolFailure('invalid_input', "source: work items are extracted from a spec's design, a feature document or a system design document; this document is none of them.")
      if (found.specId !== null) {
        if (specId !== null && specId !== found.specId) throw new McpToolFailure('invalid_input', "spec: the source is the design of another spec; its items go in that spec, so leave spec out or name that spec.")
        specId = found.specId
      }
      if (specId === null && fullDepthOn(deps.app.flags, place.org.id, ctx.principal.userId)) page = found.featureId
      // the duplicate rule: an item linked to the source with the same title is there already
      const linked = await linkedTitles(tx, place.projectId, found.id)
      const taken = items.flatMap((item, n) => {
        const key = linked.get(titleKey(item.title))
        return key ? [`items[${n}] (${key})`] : []
      })
      if (taken.length > 0) {
        throw new McpToolFailure(
          'invalid_input',
          `${taken.join(', ')}: an item linked to this document has this title already. Leave ${taken.length === 1 ? 'it' : 'them'} out and propose the rest, or give an item a title of its own if it is other work.`,
        )
      }
      source = { documentId: found.id, title: [...found.label].slice(0, 300).join('') }
    }
    // the tasks of the spec's plan become its items by themselves: proposed too, they would be there twice
    if (specId !== null) {
      const planned = await plannedTitles(tx, specId)
      const there = items.flatMap((item, n) => {
        const key = planned.get(planTitleKey(item.title))
        return key === undefined ? [] : [`items[${n}]${key ? ` (${key})` : ''}`]
      })
      if (there.length > 0) {
        throw new McpToolFailure(
          'invalid_input',
          `${there.join(', ')}: the spec's plan (tasks.md) has ${there.length === 1 ? 'this task' : 'these tasks'} already. The tasks of a plan become work items when a person approves the plan, or with Create work items above it. Leave out what the plan has, also in other words. When nothing is left, propose nothing and tell the person how the items are made.`,
        )
      }
    }
    // the criteria each item meets, of the spec it goes in (the source's own, when the call names no spec)
    // of the feature's page, for items made from it or from its design
    const pageTexts = page !== null && input.items.some((i) => i.criteria?.length) ? await featureCriteriaNow(tx, page, new Date(deps.app.now())) : null
    const criteria = await itemCriteria(tx, specId === null ? null : await findSpec(tx, place.projectId, specId), input.items.map((i) => i.criteria), (n) => `items[${n}].criteria`, scopeOn(deps.app.flags, place.org.id, ctx.principal.userId), pageTexts)
    // GRN-1.3: an existing phase by its name, or a new one Create makes
    const phase = input.phase === undefined ? undefined : ((await phaseNamed(tx, place.projectId, input.phase)) ?? { id: null, name: input.phase })
    await requireRulesRead(deps, ctx, tx, place.projectId, 'work_items.write')
    return {
      kind: 'work_items',
      summary: input.summary,
      specId,
      ...(source ? { source } : {}),
      items: items.map((item, n) => ({ ...item, ...(criteria[n]!.length > 0 ? { criteria: criteria[n]! } : {}) })),
      ...(phase ? { phase } : {}),
      ...(criteria.some((ids) => ids.length > 0) ? draftedFrom(pageTexts ?? (await criteriaNow(tx, specId!)), criteria.flat()) : {}),
    }
  })
})

/** The target a rename or delete names, checked in the chat's project, with the person's right to change it. */
async function checkedTarget(deps: McpToolDeps, ctx: McpToolContext, tx: OrgTx, place: TurnPlace, kind: 'rename' | 'move' | 'delete', ref: TargetRef, what: string) {
  const target = await findProposalTarget(tx, place.projectId, ctx.principal.userId, ref)
  if (!target) throw notInProject(what)
  const right = rightOf(kind, target, place.projectId)
  if (!right) throw new McpToolFailure('invalid_input', `${what} cannot be changed this way.`)
  await checkRight(deps, tx, ctx, right.action, right.on)
  return target
}

function targetRefOf(input: { spec?: string | undefined; document?: string | undefined; item?: string | undefined; comment?: string | undefined }): { ref: TargetRef; what: string } {
  if (input.spec !== undefined) return { ref: { type: 'spec', ref: input.spec }, what: `The spec ${input.spec}` }
  if (input.document !== undefined) return { ref: { type: 'document', id: input.document }, what: `The product, steering or system design document ${input.document} (a spec's own documents go with their spec)` }
  if (input.item !== undefined) return { ref: { type: 'work_item', ref: input.item }, what: `The work item ${input.item}` }
  return { ref: { type: 'comment', id: input.comment ?? '' }, what: `A comment ${input.comment ?? ''} that you made` }
}

/** SSK-2.2: the kind of writing a new title is: a work item's, or a project document's by its kind (a spec's title is none, nor is a feature's). */
async function renameRuleOf(tx: OrgTx, target: { type: string; id: string }): Promise<SkillRuleAction | null> {
  if (target.type === 'work_item') return 'work_items.write'
  if (target.type !== 'document') return null
  const rows = await tx.named('mcp.propose.document_kind')<{ kind: string }>`select kind from spec_documents where org_id = ${tx.orgId} and id = ${target.id}`
  return rows[0] ? skillRuleActionOfKind(rows[0].kind, false) : null
}

export const proposeRenameTool = defineSpecsTool('propose_rename', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'propose_rename')
  const { ref, what } = targetRefOf(input)
  return propose(deps, ctx, 'propose_rename', place, async (tx) => {
    const target = await checkedTarget(deps, ctx, tx, place, 'rename', ref, what)
    await requireRulesRead(deps, ctx, tx, place.projectId, await renameRuleOf(tx, target))
    return { kind: 'rename', summary: input.summary, target, title: input.title }
  })
})

/**
 * DOC-2.1: a feature document under another feature of the project (or at the top), before or after one of the
 * features there: each must be a live feature of the chat's project, and the move must hold in the tree as it is now
 * (`planFeatureMove`: no cycle, at most five levels, `before`/`after` under the same parent); applying checks it again.
 */
async function proposeFeatureMove(deps: McpToolDeps, ctx: McpToolContext, tx: OrgTx, place: TurnPlace, input: { feature: string; parent: string | null; before?: string | undefined; after?: string | undefined; summary: string }): Promise<NewAgentChatProposal> {
  const what = `The feature document ${input.feature}`
  const target = await checkedTarget(deps, ctx, tx, place, 'move', { type: 'document', id: input.feature }, what)
  const feature = async (id: string, label: string) => {
    const found = await findProposalTarget(tx, place.projectId, ctx.principal.userId, { type: 'document', id })
    if (!found || !(await isFeatureDocument(tx, found.id))) throw notInProject(`${label} ${id}`)
    return found
  }
  if (!(await isFeatureDocument(tx, target.id))) throw new McpToolFailure('invalid_input', `feature: ${input.feature} is not a feature document; only work items and feature documents move.`)
  const to = input.parent === null ? null : await feature(input.parent, 'parent: the feature document')
  const before = input.before === undefined ? undefined : await feature(input.before, 'before: the feature document')
  const after = input.after === undefined ? undefined : await feature(input.after, 'after: the feature document')
  try {
    await planFeatureMove(tx, target.id, { parentId: to?.id ?? null, ...(before ? { before: before.id } : {}), ...(after ? { after: after.id } : {}) }, { lock: false })
  } catch (err) {
    if (err instanceof ApiError && err.code === 'tree_invalid') {
      const reason = (err.details as { reason?: string } | undefined)?.reason
      const why =
        reason === 'cycle'
          ? `${input.parent} is ${input.feature} itself or one of its own sub-features; a feature cannot go under itself.`
          : reason === 'too_deep'
            ? 'there the feature and its sub-features would be more than 5 levels deep.'
            : `${input.before ?? input.after} is not under the same parent as where the feature goes.`
      throw new McpToolFailure('invalid_input', `${reason === 'not_sibling' ? (input.before !== undefined ? 'before' : 'after') : 'parent'}: ${why}`)
    }
    throw err
  }
  return { kind: 'move', summary: input.summary, target, to, ...(before ? { before } : {}), ...(after ? { after } : {}) }
}

/** Why the tree refuses a move, for the agent that proposes it. */
const MOVE_REFUSED: Partial<Record<string, string>> = {
  cycle: 'parent: that folder is the one to move, or is below it; it cannot go into itself.',
  too_deep: 'parent: there it would be more than 5 levels deep, with what is below it.',
  connected: 'A connected source keeps this, or the folder it should go to, as it is there, so nothing of it is moved and nothing is put in it here.',
  would_open: 'It is below a page that only some people may open, and others could open it where it would go. Only a person moves it there, in Knowledge.',
}

/**
 * KB-2: a knowledge file or folder of the chat's project into a knowledge folder of the project, or out of every folder
 * (`parent: null`). KNW-2: a page that has others below it goes with them. Both must be the project's now, the move must hold in the tree
 * as it is (no cycle, at most five levels, nothing of a connected source), and the person must have `knowledge.manage`; applying checks it
 * all again.
 */
async function proposeKnowledgeMove(deps: McpToolDeps, ctx: McpToolContext, tx: OrgTx, place: TurnPlace, input: { knowledgeFile?: string | undefined; knowledgeFolder?: string | undefined; parent: string | null; summary: string }): Promise<NewAgentChatProposal> {
  if (!deps.app.flags.isEnabled('specs.knowledge_folders', { orgId: tx.orgId, userId: ctx.principal.userId })) {
    throw new McpToolFailure('feature_disabled', 'Knowledge folders are turned off for now in this organisation: say in your answer where the files should go instead.', { flag: 'specs.knowledge_folders' })
  }
  if (!(await mayManageKnowledge(tx, ctx.principal.userId, place.projectId))) {
    throw new McpToolFailure('forbidden', "The person's role in this project does not allow them to move knowledge files, so you cannot propose it. Tell them so in your answer.")
  }
  const isFile = input.knowledgeFile !== undefined
  // SRC-6.3: asks its source, when that was long ago
  if (isFile && !(await mayOnKnowledgeFile(tx, ctx.principal.userId, input.knowledgeFile!, 'knowledge.manage'))) throw notInProject(`The knowledge file ${input.knowledgeFile}`)
  const id = (input.knowledgeFile ?? input.knowledgeFolder)!
  const what = isFile ? `The knowledge file ${id}` : `The knowledge folder ${id}`
  const target = await findProposalTarget(tx, place.projectId, ctx.principal.userId, isFile ? { type: 'knowledge_file', id } : { type: 'knowledge_folder', id })
  if (!target) throw notInProject(what)
  const to = input.parent === null ? null : await findProposalTarget(tx, place.projectId, ctx.principal.userId, { type: 'knowledge_folder', id: input.parent })
  if (input.parent !== null && !to) throw notInProject(`parent: the knowledge folder ${input.parent}`)
  const { moves } = await checkMove(tx, place.projectId, { item: knowledgeRef(target), under: to ? { folderId: to.id } : null }).catch((err: unknown) => {
    const { reason } = (err instanceof ApiError && (err.details as { reason?: string } | undefined)) || {}
    const why = reason === undefined ? undefined : MOVE_REFUSED[reason]
    throw why === undefined ? err : new McpToolFailure('invalid_input', why)
  })
  if (!moves) throw new McpToolFailure('invalid_input', `parent: ${target.label} is ${to ? `in the folder ${to.label}` : 'in no folder'} already; nothing would move.`)
  return { kind: 'move', summary: input.summary, target, to }
}

export const proposeMoveTool = defineSpecsTool('propose_move', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'propose_move')
  if (input.knowledgeFile !== undefined || input.knowledgeFolder !== undefined) {
    return propose(deps, ctx, 'propose_move', place, (tx) => proposeKnowledgeMove(deps, ctx, tx, place, input))
  }
  if (input.feature !== undefined) {
    const feature = input.feature
    return propose(deps, ctx, 'propose_move', place, (tx) => proposeFeatureMove(deps, ctx, tx, place, { ...input, feature }))
  }
  return propose(deps, ctx, 'propose_move', place, async (tx) => {
    const target = await checkedTarget(deps, ctx, tx, place, 'move', { type: 'work_item', ref: input.item! }, `The work item ${input.item}`)
    let to = null
    if (input.parent !== null) {
      to = await findProposalTarget(tx, place.projectId, ctx.principal.userId, { type: 'work_item', ref: input.parent })
      if (!to) throw notInProject(`The work item ${input.parent}`)
      if (to.id === target.id) throw new McpToolFailure('invalid_input', 'parent: a work item cannot go under itself.')
      try {
        await checkParent(tx, target.id, to.id)
      } catch (err) {
        if (err instanceof ApiError && err.code === 'validation_failed') throw new McpToolFailure('invalid_input', `parent: ${input.parent} is under ${input.item}; a work item cannot go under one of its own sub-items.`)
        throw err
      }
    }
    return { kind: 'move', summary: input.summary, target, to }
  })
})

export const proposeDeleteTool = defineSpecsTool('propose_delete', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'propose_delete')
  const { ref, what } = targetRefOf(input)
  return propose(deps, ctx, 'propose_delete', place, async (tx) => {
    const target = await checkedTarget(deps, ctx, tx, place, 'delete', ref, what)
    // SSK-2: a writing-rules skill is renamed and edited, never deleted (applying would answer skill_protected)
    if (target.type === 'document' && (await isProtectedDocument(tx, target.id))) {
      throw new McpToolFailure('invalid_input', `"${target.label}" is one of this project's writing-rules skills: it can be renamed and edited, but not deleted, so you cannot propose deleting it. Tell the person so in your answer.`)
    }
    // it goes for good: a change of it until the person presses Delete refuses that
    const item = target.type === 'work_item' ? await readItem(tx, target.id) : null
    return { kind: 'delete', summary: input.summary, target, ...(item ? { version: item.version } : {}) }
  })
})

/** WI-2: what a call says while `specs.agent_work_item_changes` is off (the tool is not listed then). */
export const ITEM_CHANGES_OFF =
  'Proposing work item changes is turned off for now in this organisation: list the changes in your answer instead, for the person to make in the work item views.'

/**
 * WI-2: a phase or a cancel for several work items of the chat's project, resolved against the project now: each item
 * live and named once, a phase of the project, a duplicate kept and not canceled, nothing that changes nothing, and no
 * item in an earlier phase than an item it waits for once the changes are made (the dependencies of the changed items
 * only: a project's older problems are Review current phase's). Every refusal is `invalid_input` (`not_found` for an
 * item or a duplicate that is not in the project) naming the change, and nothing is proposed.
 */
export const proposeWorkItemChangesTool = defineSpecsTool('propose_work_item_changes', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'propose_work_item_changes')
  if (!deps.app.flags.isEnabled('specs.agent_work_item_changes', { orgId: place.org.id, userId: ctx.principal.userId })) {
    throw new McpToolFailure('feature_disabled', ITEM_CHANGES_OFF, { flag: 'specs.agent_work_item_changes' })
  }
  for (const [n, c] of input.changes.entries()) {
    const cancel = c.cancel === true
    if (c.addDoneWhen !== undefined && (c.phase !== undefined || cancel)) throw new McpToolFailure('invalid_input', `changes[${n}]: give addDoneWhen alone, without phase or cancel.`)
    if (c.phase === undefined && !cancel && c.addDoneWhen === undefined) throw new McpToolFailure('invalid_input', `changes[${n}]: give the phase it goes in, cancel: true, or the lines to add to its Done when (addDoneWhen).`)
    if (c.phase !== undefined && cancel) throw new McpToolFailure('invalid_input', `changes[${n}]: give phase or cancel, not both: a canceled item is in no plan.`)
    if (c.duplicateOf !== undefined && !cancel) throw new McpToolFailure('invalid_input', `changes[${n}].duplicateOf: only with cancel: true (the duplicate is canceled and merged into the item kept).`)
  }
  return propose(deps, ctx, 'propose_work_item_changes', place, async (tx) => {
    await checkRight(deps, tx, ctx, 'workItem.write', { projectId: place.projectId })
    const [items, there] = await Promise.all([planItems(tx, place.projectId), projectPhases(tx, place.projectId)])
    const newPhases = newPhasesOf(input.newPhases ?? [], there)
    const phases = withNewPhases(there, newPhases)
    const label = (i: { id: string; key: string; title: string }) => ({ id: i.id, key: i.key, title: i.title })
    const seen = new Map<string, number>()
    const changes: AgentChatItemChange[] = []
    for (const [n, c] of input.changes.entries()) {
      const item = itemByRef(items, c.item)
      if (!item) throw notInProject(`changes[${n}]: the work item ${c.item}`)
      const before = seen.get(item.id)
      if (before !== undefined) throw new McpToolFailure('invalid_input', `changes[${n}].item: changes[${before}] changes ${item.key} already; give each item one change.`)
      seen.set(item.id, n)
      if (item.canceled) throw new McpToolFailure('invalid_input', `changes[${n}]: ${item.key} is canceled; a person restores it before it is planned or canceled again.`)
      const change: AgentChatItemChange = { item: label(item), version: item.version, reason: c.reason }
      if (c.addDoneWhen !== undefined) {
        change.addDoneWhen = await linesToAdd(tx, item, c.addDoneWhen, `changes[${n}].addDoneWhen`)
      } else if (c.phase !== undefined) {
        if (c.phase === null) {
          if (item.phaseId === null) throw new McpToolFailure('invalid_input', `changes[${n}]: ${item.key} is in no phase already.`)
          change.phase = null
        } else {
          const phase = phaseByRef(phases, c.phase)
          if (!phase) {
            const names = phases.filter((p) => !p.fromPast).map((p) => p.name)
            const listed = names.length === 0 ? 'it has no phases yet: name the ones to make in newPhases' : `its phases are ${names.slice(0, 50).join(', ')}${names.length > 50 ? ', …' : ''}`
            throw new McpToolFailure('invalid_input', `changes[${n}].phase: ${c.phase} is not a phase of this project (${listed}).`)
          }
          if (phase.fromPast) throw new McpToolFailure('invalid_input', `changes[${n}].phase: ${phase.name} holds work from before this project was planned here: nothing new goes in it.`)
          if (item.phaseId === phase.id) throw new McpToolFailure('invalid_input', `changes[${n}]: ${item.key} is in ${phase.name} already; leave it out.`)
          change.phase = { id: phase.id, name: phase.name }
        }
      } else {
        change.cancel = true
        if (c.duplicateOf !== undefined) {
          const kept = itemByRef(items, c.duplicateOf)
          if (!kept) throw notInProject(`changes[${n}].duplicateOf: the work item ${c.duplicateOf}`)
          if (kept.id === item.id) throw new McpToolFailure('invalid_input', `changes[${n}].duplicateOf: an item is not a duplicate of itself; name the item that is kept.`)
          if (kept.canceled) throw new McpToolFailure('invalid_input', `changes[${n}].duplicateOf: ${kept.key} is canceled; merge into an item that is kept.`)
          change.duplicateOf = label(kept)
        }
      }
      changes.push(change)
    }
    const unused = newPhases.findIndex((p) => !changes.some((c) => c.phase?.id === p.id))
    if (unused >= 0) throw new McpToolFailure('invalid_input', `newPhases[${unused}]: no change puts an item in ${newPhases[unused]!.name}. Leave it out, or put the items in it that belong there.`)
    // a duplicate is merged into an item the same proposal keeps
    for (const [n, c] of changes.entries()) {
      const at = c.duplicateOf ? changes.findIndex((o) => o.cancel === true && o.item.id === c.duplicateOf!.id) : -1
      if (at >= 0) throw new McpToolFailure('invalid_input', `changes[${n}].duplicateOf: changes[${at}] cancels ${c.duplicateOf!.key}; merge into an item that is kept.`)
    }
    // the phase order: never earlier than an item it waits for (of the changed items' dependencies)
    const problems = phaseOrderProblems(
      items,
      phases,
      changes.map((c) => ({ itemId: c.item.id, ...(c.phase !== undefined ? { phaseId: c.phase?.id ?? null } : {}), ...(c.cancel ? { cancel: true } : {}) })),
      new Set(changes.filter((c) => c.phase !== undefined).map((c) => c.item.id)),
    )
    if (problems.length > 0) {
      throw new McpToolFailure(
        'invalid_input',
        `These phases put an item before an item it waits for: ${problems.slice(0, 20).map(phaseOrderProblemText).join('; ')}${problems.length > 20 ? '; …' : ''}. An item goes in the phase of the last item it waits for, or a later one: correct them and propose again; nothing was proposed.`,
      )
    }
    // they are the text of a work item, which the project may have writing rules for
    if (changes.some((c) => c.addDoneWhen)) await requireRulesRead(deps, ctx, tx, place.projectId, 'work_items.write')
    return { kind: 'work_item_changes', summary: input.summary, changes, ...(newPhases.length > 0 ? { newPhases } : {}) }
  })
})

/** #2231: the phases that a plan makes, each with an id that only the card knows; none that is there already, and no more than a project may have. */
function newPhasesOf(names: readonly string[], there: readonly ProjectPhase[]): Array<{ id: string; name: string }> {
  const made: Array<{ id: string; name: string }> = []
  for (const [n, name] of names.entries()) {
    const known = phaseByRef(there, name)
    if (known) throw new McpToolFailure('invalid_input', `newPhases[${n}]: the project has the phase ${known.name} already. Leave it out here, and name it in the changes.`)
    if (phaseByRef(withNewPhases([], made), name)) throw new McpToolFailure('invalid_input', `newPhases[${n}]: ${name} is named twice.`)
    made.push({ id: Bun.randomUUIDv7(), name })
  }
  const room = VIEW_LIMITS.phasesPerProject - there.filter((p) => !p.fromPast).length
  if (made.length > room) throw new McpToolFailure('invalid_input', `newPhases: a project has at most ${VIEW_LIMITS.phasesPerProject} phases, and this one has room for ${Math.max(0, room)} more.`)
  return made
}

/** WLK-6: the lines for an item's Done when, which it does not have yet and has room for. */
async function linesToAdd(tx: OrgTx, item: { id: string; key: string }, lines: readonly string[], at: string): Promise<string[]> {
  const row = await readItem(tx, item.id)
  if (!row) throw notInProject(`The work item ${item.key}`)
  const fresh = newDoneWhen(row.acceptance, lines)
  const known = lines.findIndex((_, n) => !fresh.includes(n))
  if (known >= 0) throw new McpToolFailure('invalid_input', `${at}[${known}]: ${item.key} has this line already, or it is given twice. Leave it out.`)
  const problem = tooMuchDoneWhen([...row.acceptance, ...lines])
  if (problem) throw new McpToolFailure('invalid_input', `${at}: with these lines the Done when of ${item.key} ${problem}. Propose fewer lines, or say in your answer that the item is too large.`)
  return [...lines]
}

/** Characters of a proposed case's text, as TST-1 counts them (code points). */
const caseChars = (c: AgentChatProposedTestCase): number =>
  [c.title, c.description ?? '', c.preconditions ?? '', ...c.steps.flatMap((st) => [st.action, st.expected])].reduce((n, text) => n + [...text].length, 0)

/** TST-2: what a call says while `specs.agent_test_cases` is off (the tool is not listed then). */
export const TEST_CASES_OFF = 'Drafting test cases is turned off for now in this organisation: put the cases in your answer instead.'

/**
 * TST-2: Draft test cases, from a spec's acceptance criteria or from cases the person pasted. Every case passes TST-1's
 * field limits (`invalid_input` naming the field); every criterion id is one of the spec's now (`invalid_input` naming
 * the unknown ids and the spec's, so the agent corrects them; nothing is proposed). Anyone of the project may have the
 * agent draft them (a proposal changes nothing): **Create drafts** needs `tests.write`, so for a person without it the
 * answer says that they cannot create them themselves. `feature_disabled` while `specs.agent_test_cases` or TST-1's
 * `specs.tests` is off, and with a feature while `specs.rule_tests` is.
 */
export const proposeTestCasesTool = defineSpecsTool('propose_test_cases', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'propose_test_cases')
  const flagCtx = { orgId: place.org.id, userId: ctx.principal.userId }
  if (!deps.app.flags.isEnabled('specs.agent_test_cases', flagCtx)) throw new McpToolFailure('feature_disabled', TEST_CASES_OFF, { flag: 'specs.agent_test_cases' })
  if (!deps.app.flags.isEnabled('specs.tests', flagCtx)) throw new McpToolFailure('feature_disabled', 'Tests are turned off for now in this organisation.', { flag: 'specs.tests' })
  const cases: AgentChatProposedTestCase[] = input.cases.map((c) => ({
    title: c.title.trim(),
    ...(c.description?.trim() ? { description: c.description } : {}),
    ...(c.preconditions?.trim() ? { preconditions: c.preconditions } : {}),
    steps: c.steps.map((st) => ({ action: st.action.trim(), expected: st.expected.trim() })),
    criteria: c.criteria ?? [],
    ...(c.lines?.length ? { lines: c.lines } : {}),
  }))
  for (const [i, c] of cases.entries()) {
    const problem = checkTestCaseFields(c, `cases[${i}]`)[0]
    if (problem) throw new McpToolFailure('invalid_input', `${problem.field.replace(/\.(\d+)\./g, '[$1].')}: ${CASE_RULE_WORDS[problem.rule](problem.max)}`)
  }
  const total = cases.reduce((n, c) => n + caseChars(c), 0)
  if (total > SPECS_MCP_LIMITS.proposalTestCasesChars) {
    throw new McpToolFailure('invalid_input', `The cases have ${total} characters of text in all; one proposal holds at most ${SPECS_MCP_LIMITS.proposalTestCasesChars}. Propose them in two or more proposals.`)
  }
  if (input.workItem === undefined && cases.some((c) => c.lines)) throw new McpToolFailure('invalid_input', 'workItem: name the work item whose lines the cases check.')
  if (input.feature !== undefined) {
    if (input.workItem !== undefined) throw new McpToolFailure('invalid_input', 'feature: give workItem for the lines of a work item or feature for the rules of a feature document, not both; propose the others in another proposal.')
    if (input.spec !== undefined) throw new McpToolFailure('invalid_input', 'feature: give spec for acceptance criteria or feature for the rules of a feature document, not both; propose the others in another proposal.')
    requireFeatureTests(deps, ctx, place.org)
  } else if (input.cases.some((c) => c.rules?.length)) throw new McpToolFailure('invalid_input', 'feature: name the feature document whose rules the cases test.')
  if (input.spec === undefined && cases.some((c) => c.criteria.length > 0)) throw new McpToolFailure('invalid_input', 'spec: name the spec whose acceptance criteria the cases check.')
  if (input.update !== undefined && cases.length !== 1) throw new McpToolFailure('invalid_input', `update: give exactly one case, the new title, steps and fields of ${input.update.toUpperCase()}; propose new cases in another proposal.`)
  return propose(
    deps,
    ctx,
    'propose_test_cases',
    place,
    async (tx) => {
      if (!(await mayOnTests(tx, ctx.principal.userId, place.projectId, 'tests.read'))) throw notInProject('The project of this chat')
      // TST-7: the case it updates (as it is now) and the bug the cases guard against, of this project
      const target = input.update !== undefined ? await proposedCase(tx, place.projectId, input.update) : null
      const bug = input.bug !== undefined ? await proposedBug(tx, place.projectId, input.bug) : null
      const item = input.workItem !== undefined ? await proposedLines(tx, place.projectId, input.workItem, cases) : null
      const extra = { ...(target ? { update: target } : {}), ...(bug ? { bug } : {}), ...(item ? { item } : {}) }
      if (input.feature !== undefined) {
        const feature = await draftableFeature(tx, place.projectId, input.feature, new Date())
        if (!feature) throw notInProject(`The feature document ${input.feature}`)
        const named = rulesOfDrafts(feature.rules, feature.title, input.cases)
        if ('problem' in named) throw new McpToolFailure('invalid_input', named.problem)
        await requireRulesRead(deps, ctx, tx, place.projectId, 'tests.write')
        return { kind: 'test_cases', summary: input.summary, specId: null, specTitle: null, feature: { id: feature.id, title: feature.title }, cases: cases.map((c, i) => ({ ...c, rules: named.rules[i]! })), ...extra }
      }
      // SSK-2.2: test cases are drafted once the team's rules for test cases are read in this answer
      if (input.spec === undefined) {
        await requireRulesRead(deps, ctx, tx, place.projectId, 'tests.write')
        return { kind: 'test_cases', summary: input.summary, specId: null, specTitle: null, cases, ...extra }
      }
      const spec = await findSpec(tx, place.projectId, input.spec)
      if (!spec) throw notInProject(`The spec ${input.spec}`)
      const known = await criteriaNow(tx, spec.id)
      // a criterion named as TST-1 references it (`sign-in:2.3`) is the spec's `2.3`
      const own = `${spec.slug}:`
      for (const c of cases) c.criteria = [...new Set(c.criteria.map((id) => (id.startsWith(own) ? id.slice(own.length) : id)))]
      const unknown = cases.flatMap((c, i) => c.criteria.filter((id) => !known.has(id)).map((id) => `${id} (cases[${i}])`))
      if (unknown.length > 0) {
        const ids = [...known.keys()]
        const listed = ids.length === 0 ? 'it has no acceptance criteria yet' : `its criteria are ${ids.slice(0, 200).join(', ')}${ids.length > 200 ? ', …' : ''}`
        throw new McpToolFailure('invalid_input', `criteria: ${unknown.slice(0, 20).join(', ')} ${unknown.length === 1 ? 'is not a criterion' : 'are not criteria'} of the spec ${spec.slug} (${listed}). Correct them and propose again: nothing was proposed.`)
      }
      await requireRulesRead(deps, ctx, tx, place.projectId, 'tests.write')
      return { kind: 'test_cases', summary: input.summary, specId: spec.id, specTitle: [...spec.title].slice(0, 300).join(''), cases, ...extra, ...draftedFrom(known, cases.flatMap((c) => c.criteria)) }
    },
    async (tx) => {
      const may = await mayOnTests(tx, ctx.principal.userId, place.projectId, 'tests.write')
      const feature = input.feature === undefined ? null : await draftableFeature(tx, place.projectId, input.feature, new Date())
      const left = feature ? neededText(neededBy(feature.rules, await linksOfFeature(tx, feature.id, place.turn.chatId))) : ''
      if (input.update !== undefined) {
        return may
          ? ` When they press Update case, the case is changed (its history keeps the old version) and no case is created.${left}`
          : ` Their role in this project does not let them change test cases, so they cannot press Update case: tell them so, and that a project Editor, Admin or Owner can.${left}`
      }
      return may
        ? ` When they press Create drafts, the cases are made as Draft.${left}`
        : ` Their role in this project does not let them create test cases, so they cannot press Create drafts: tell them so, and that a project Editor, Admin or Owner can create such cases.${left}`
    },
  )
})

/** TST-7: the live case of the project `ref` names (`TC-12` or an id), as it is now; `not_found` otherwise. */
async function proposedCase(tx: OrgTx, projectId: string, ref: string): Promise<{ caseId: string; number: number; version: number; title: string }> {
  const key = ref.toUpperCase()
  let id: string | null = ref
  if (TEST_CASE_KEY_PATTERN.test(key)) {
    const [row] = await tx.named('mcp.propose.case_by_number')<{ id: string }>`
      select id from test_cases where org_id = ${tx.orgId} and project_id = ${projectId} and number = ${Number(key.slice(3))} and deleted_at is null`
    id = row?.id ?? null
  }
  const row = id ? await readCase(tx, id) : null
  if (!row || row.projectId !== projectId) throw notInProject(`The test case ${ref} (search with list_test_cases)`)
  return { caseId: row.id, number: row.number, version: row.version, title: [...row.title].slice(0, TEST_LIMITS.titleChars).join('') }
}

/** WRK-3: the work item of the project `ref` names, whose own lines the cases check; each line in the item's words, `invalid_input` for one that it has not. */
async function proposedLines(tx: OrgTx, projectId: string, ref: string, cases: AgentChatProposedTestCase[]): Promise<{ id: string; key: string; title: string }> {
  const found = await findItem(tx, ref)
  const row = found?.projectId === projectId ? await readItem(tx, found.id) : null
  if (!row) throw notInProject(`The work item ${ref}`)
  const own = new Map(row.acceptance.map((text) => [wordingKey(text), text]))
  const unknown = cases.flatMap((c, i) => (c.lines ?? []).filter((text) => !own.has(wordingKey(text))).map((text) => `"${text.slice(0, 200)}" (cases[${i}])`))
  if (unknown.length > 0) {
    const listed = own.size === 0 ? 'it has no lines of its own' : `its lines are: ${[...own.values()].slice(0, 50).map((text) => `"${text.slice(0, 200)}"`).join('; ')}`
    throw new McpToolFailure('invalid_input', `lines: ${unknown.slice(0, 10).join(', ')} ${unknown.length === 1 ? 'is not a line' : 'are not lines'} of ${keyOf(row)} (${listed}). Correct them and propose again: nothing was proposed.`)
  }
  for (const c of cases) if (c.lines) c.lines = [...new Set(c.lines.map((text) => own.get(wordingKey(text))!))]
  return { id: row.id, key: keyOf(row), title: [...row.title].slice(0, 300).join('') }
}

/** TST-7: the live bug of the project `ref` names (`BUG-3` or an id); `not_found` otherwise. */
async function proposedBug(tx: OrgTx, projectId: string, ref: string): Promise<{ id: string; number: number }> {
  const key = ref.toUpperCase()
  let id: string | null = ref
  if (TEST_BUG_KEY_PATTERN.test(key)) {
    const [row] = await tx.named('mcp.propose.bug_by_number')<{ id: string }>`
      select id from test_bugs where org_id = ${tx.orgId} and project_id = ${projectId} and number = ${Number(key.slice(4))} and deleted_at is null`
    id = row?.id ?? null
  }
  const row = id ? await readBug(tx, id) : null
  if (!row || row.projectId !== projectId) throw notInProject(`The bug ${ref}`)
  return { id: row.id, number: row.number }
}

/** What TST-1's field rules mean, in words the agent passes on. */
const CASE_RULE_WORDS: Record<ReturnType<typeof checkTestCaseFields>[number]['rule'], (max?: number) => string> = {
  required: () => 'is required (not blank)',
  max_chars: (max) => `has more than ${max} characters`,
  control_characters: () => 'must not contain control characters',
  single_line: () => 'must be one line',
  min_items: () => 'needs at least one step',
  max_items: (max) => `has more than ${max} steps`,
}
