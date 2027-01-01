/**
 * Ask the agent (SAG-09): a chat per person inside a Specs project. The project's agent answers from the specs, the
 * knowledge base and the code, citing each claim; the changes it proposes reach the product only when the person
 * presses **Suggest this change** (SPC-04 suggestions with source `agent`) or **Create** (SPC-10 work items).
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/agent-chats            specs.agentChats.list     specs.project.view (the caller's own chats)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/agent-chats            specs.agentChats.create   specs.project.view (201)
 * GET    /api/v1/orgs/:orgId/agent-chats/:chatId                              specs.agentChats.get      the chat's owner (else 404)
 * POST   /api/v1/orgs/:orgId/agent-chats/:chatId/messages                     specs.agentChats.send     the owner (202 { messageId }; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/agent-chats/:chatId/events                       specs.agentChats.events   the owner (Server-Sent Events)
 * POST   /api/v1/orgs/:orgId/agent-chats/:chatId/cancel                       specs.agentChats.cancel   the owner
 * PATCH  /api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId          specs.agentChats.changeWaiting  the owner, while its answer waits for a workspace (TIM-4)
 * DELETE /api/v1/orgs/:orgId/agent-chats/:chatId/queued/:messageId            specs.agentChats.removeQueued  the owner, while the message waits (204; AGT-9)
 * DELETE /api/v1/orgs/:orgId/agent-chats/:chatId                              specs.agentChats.delete   the owner (204)
 * PATCH  /api/v1/orgs/:orgId/agent-chats/:chatId                              specs.agentChats.update   the owner: title, pinned, archived (AGT-5)
 * POST   /api/v1/orgs/:orgId/agent-chats/:chatId/read                         specs.agentChats.read     the owner (204; AGT-5)
 * GET    /api/v1/orgs/:orgId/agent-chats/:chatId/export.md                    specs.agentChats.export   the owner (text/markdown; AGT-5)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/agent-models            specs.agentModels.list    specs.project.view (AGT-7)
 * POST   /api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/apply    specs.agentChats.apply    the owner, with the right the proposal's change needs
 * GET    /api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/steps    specs.agentChats.steps    the owner (LIV-1)
 * GET    /api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/helpers/:helperId       specs.agentChats.helper      the owner (LIV-3)
 * POST   /api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/helpers/:helperId/stop  specs.agentChats.stopHelper  the owner (LIV-3)
 * GET    /api/v1/orgs/:orgId/agent-chats/:chatId/memory                       specs.agentChats.memory   the owner (LIV-6)
 * POST   /api/v1/orgs/:orgId/agent-chats/:chatId/continue                     specs.agentChats.goOn     the owner (LIV-6)
 * PATCH  /api/v1/orgs/:orgId/agent-chats/:chatId/summary                      specs.agentChats.correctSummary  the owner, before the first question (LIV-6)
 * GET    /api/v1/orgs/:orgId/agent-chats/:chatId/changes                      specs.agentChats.changes  the owner (EDT-1)
 * POST   /api/v1/orgs/:orgId/agent-chats/:chatId/changes/decide               specs.agentChats.decideChanges  the owner, per document with specs.suggestion.decide (EDT-1)
 * POST   /api/v1/orgs/:orgId/agent-chats/:chatId/attachments                  specs.agentChats.createAttachment  the owner (201; Idempotency-Key; AGT-4.2)
 * GET    /api/v1/orgs/:orgId/agent-chats/:chatId/attachments                  specs.agentChats.attachments  the owner: the ones no question took yet
 * GET    /api/v1/orgs/:orgId/agent-chats/:chatId/attachments/:attachmentId    specs.agentChats.attachment  the owner
 * DELETE /api/v1/orgs/:orgId/agent-chats/:chatId/attachments/:attachmentId    specs.agentChats.deleteAttachment  the owner, before a question took it (204)
 * GET    /api/v1/orgs/:orgId/agent-chats/:chatId/attachments/:attachmentId/file  specs.agentChats.readAttachment  the owner (302 to the file)
 * GET    /api/v1/orgs/:orgId/agent-chats/:chatId/attachments/:attachmentId/pages/:page  specs.agentChats.attachmentPage  the owner (a page of a PDF as a picture)
 *
 * Chats are personal: nobody else, not even an Admin, can list, open, stream or apply another person's chat (404).
 *
 * AGT-5: the person keeps their chats in order: **update** renames, pins (at most 10 per project; 422 `limit_reached`
 * with `details.limit` `pinned_chats`) and archives a chat, and their undoing; **list** gives pinned chats first, then
 * the others, each by its last question or answer, and leaves archived ones out unless `archived` asks for them. Each
 * chat says whether it is `unread` (an answer finished since the person last read it: **read**, or a question they
 * sent); `streaming` and GRN-2's `needsInput` are its other marks. **export** downloads it as Markdown. None of these is
 * behind the kill switch: the person can still tidy and download their chats while new answers are switched off.
 *
 * AGT-7: a chat may name the model its answers use (`model`: a shared AI connection's slug and one of its models; null
 * is the default, the organisation's default connection). **agentModels.list** gives the models the project's agent
 * may use: each model of the shared connections that reach the project's agent workspace and that the organisation's
 * **Allowed models** match, and the default. **create** and **update** take `model` only from that list (400
 * `validation_failed` at `body.model` with `specs.agent.chat.model.notAllowed` otherwise); each turn checks it again,
 * and an answer whose model is no longer offered or allowed is made with the default and says so (`modelFallback`).
 * Kill switch `specs.agent_chat_models` (403 `feature_disabled` on the list and on a `model`; turns use the default).
 *
 * NXT-2: a question may be put to several models at once (`several`), which answer without knowing of each other and then judge each other
 * (specs-several-answers.ts). It is one answer of the chat; what is left of it is its text.
 *
 * AGT-1: what the agent reads first. A chat keeps the target it was started on (`AgentChatContext`: a document, a work
 * item, a feedback item, a theme, a knowledge file or a list page of the project), and each question may carry its own
 * (`AgentChatMessageContext`, a document's with the passage the person selected), since the person moves between pages
 * during a chat; `context: null` asks without one. The platform checks that the person may read the target (404
 * otherwise, a forged one alike) and puts it first in the prompt, inside its `<untrusted_…>` tag.
 *
 * EDT-1: a chat's changes are the suggestions (`source: 'agent'`, `sourceRef.agentChatId`) and comments its agent made
 * in the project's documents, and the ones the person applied from its answers. **changes** lists each document with
 * its counts; **decideChanges** accepts or rejects the pending ones across documents, each document through SPC-04's
 * bulk decision (all or nothing in that document; a suggestion someone typed in since is left pending and reported).
 *
 * AGT-4: a question may also point the agent at up to 30 items (`references`: the @ picker and Add to chat): a document,
 * a heading of one, a passage of one (up to 64 KB of its text in all), a work item, a feedback item, a theme, a knowledge
 * file or a member of the project. The platform checks each with the person's rights (404 `reference_not_found`
 * otherwise, nothing stored), keeps what each chip shows (`AgentChatMessageReference`), reads them again as the person
 * when the turn starts and puts their text in the prompt inside `<untrusted_reference>` tags (200,000 characters in all;
 * the agent reads the rest with its tools). Kill switch `specs.agent_chat_references` (403 `feature_disabled`).
 *
 * AGT-4.2: a question may also carry up to 20 files the person attached (`attachmentIds`), each at most 25 MB, of the
 * knowledge formats (PDF, Word, PowerPoint, Excel, CSV, Markdown, text, HTML) or an image (PNG, JPEG, GIF, WebP). The box
 * uploads each one first (**createAttachment**: the attachment `uploading` and PLT-17's signed PUT, then PLT-17's
 * `objects.complete`); the platform converts it with the knowledge module (`processing`, then `ready`, `refused` or
 * `failed`) and a question takes only ready ones of its own chat that no question took yet. The text goes into the
 * prompt inside `<untrusted_attachment>` tags (within the same 200,000 characters as the references); the agent reads
 * the rest, and looks at an image where its model takes images, with the tool `read_chat_attachment`. Attachments are
 * the chat's: they go with it. Kill switch `specs.agent_chat_attachments` (403 `feature_disabled`).
 *
 * AGT-2 (decision SD-2): with `specs.agent_writes` on, the agent also proposes through its Specs tools a new document
 * (`document`: a spec, a product, steering or system design document, or a knowledge note, created with its starter
 * text and the agent's Markdown as suggestions), work items (`work_items`), a new title (`rename`), a new parent
 * (`move`) or a deletion (`delete`). A `move` or `delete` is applied only with `confirm: true`, which the web app sends
 * once the person confirmed in a dialog naming the item (else 409 `confirmation_required`).
 *
 * GRN-2: when the agent needs a decision it asks in a **Questions** card (the Specs tool `ask_questions`, a chat turn's
 * only; the turn ends after it): up to 8 questions, each multiple choice (2 to 6 options, at most one recommended, an
 * optional box for another answer; GRN-3.1: the recommended one may be shown already chosen, `preselected`) or free text. The answer carries them (`questions`) and the chat `needsInput` until
 * the person answers: **send** with `answers` (some or all of them, and a note) or `answers.skipped`, for the chat's last
 * message only and once (else 409 `questions_closed`). The platform writes the answers as the person's message
 * (`text`, what the agent reads as their words) and keeps them as given (`answers`) for the card's read-only state.
 *
 * AGT-3: a question may name a skill of the project (`skillId`: a document of kind `skill`, SSK-1, that the person may
 * read; else 404 `not_found` with `details.reason` `skill_not_found`). The turn's prompt carries its instructions in a
 * `<skill>` section before the question, and lists the project's skills (at most 50) so that the agent loads one with
 * the Specs tool `read_skill` when a request matches its description. Each message says its skills (`skills`): the one
 * a question chose; on an answer, that one once the turn gave it to the agent, then each the agent read, in order. Kill switch `specs.agent_chat_skills`
 * (403 `feature_disabled`).
 *
 * AGT-9: a person may send while an answer streams, with `delivery`. `queue` keeps the message waiting (`status`
 * `queued`): when the answer ends (done, failed or stopped) the oldest waiting message starts its own turn, after the
 * same checks as any question (a refused one is `failed` with `errorCode`: `feature_disabled`, `runner_unavailable` or
 * `limit_reached`). `steer` (text only) is delivered into the running answer: the agent reads it in the same turn and the
 * answer takes it into account (`steeredInto` names that answer); when the answer can no longer take it, it waits as
 * `queue` does. At most 3 messages wait per chat (422 `limit_reached`, `details.limit` `queued_messages`); a waiting one
 * can be removed (**removeQueued**; 409 `not_queued` once it started). Without `delivery` a send while an answer streams
 * is 409 `turn_in_progress`, as before; with it and nothing streaming, the question starts at once (`delivered`
 * `started`). Kill switch `specs.agent_chat_queue` (403 `feature_disabled` on `delivery` while an answer streams).
 *
 * LIV-1: what the agent does while it works on an answer is kept too (specs-agent-chat-steps.ts): each step with its name,
 * target, state and times, and the agent's to-do list. The answer stream sends them as `step` and `todo` events beside the
 * text; an answer carries its list as it is now (`todo`) and how many steps it has (`stepCount`), and **steps** gives the
 * steps themselves, page by page, in their order.
 *
 * LIV-3: an answer may have helpers, which look into parts of the work at the same time (specs-agent-chat-helpers.ts). The
 * answer carries them as they are now (`helpers`), the stream sends each when it changes (`helper`), **helper** gives what one
 * told the agent, and **stopHelper** ends one while the others and the answer go on.
 *
 * LIV-6: the agent gets the newest messages of a chat that fit in `historyChars`. **memory** says how full that is, how much of
 * the chat it still knows and from which message on. **goOn** starts a new chat that goes on from this one: its first answer is a
 * summary of this chat (`summary`: what the person wants, what was decided, what is open, which documents), written by the
 * project's quick model as one of the person's answers of the day. Until the first question the person may correct it
 * (**correctSummary**; 409 `summary_closed` afterwards). Pressed again while nobody asked anything in the new chat, **goOn**
 * answers with that one, and has its summary written again when that failed. 409 `chat_empty` for a chat without an answer,
 * 409 `turn_in_progress` while one streams.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, ExternalUrl, Id, noBidiControls, Page, Timestamp } from './common.ts'
import { AiConnectionSlug, AiModelId } from './ai-settings.ts'
import { KNOWLEDGE_NAME_MAX_CHARS, THEME_STATUSES } from './limits-and-names.ts'
import { AnswerModel, ModelWordChoice } from './model-words.ts'
import { Sha256Hex } from './file-transfers.ts'
import { AgentJobSelection, isStorableText, repairedText } from './specs-agent-jobs.ts'
import { AttachmentMediaType, NewAttachmentName } from './specs-attachments.ts'
import { AcceptRestricted } from './specs-restricted.ts'
import { AGENT_CHAT_HELPER_LIMITS, AgentChatHelper, AgentChatHelperId, SharedAgentChatHelper, StoppedAgentChatHelper } from './specs-agent-chat-helpers.ts'
import { AGENT_CHAT_STEP_LIMITS, AgentChatStep, AgentChatStepsQuery, AgentChatTodo } from './specs-agent-chat-steps.ts'
import { AgentChatWork } from './specs-agent-work.ts'
import { DepthCheck } from './specs-depth.ts'
import { SEVERAL_ANSWERS_MODELS, SeveralAnswersLine } from './specs-several-line.ts'
import { SPEC_CONTENTS_LIMITS } from './specs-contents.ts'
import { KNOWLEDGE_CONTENT_TYPES, KNOWLEDGE_READING_NOTES_MAX, KnowledgeReadingNote } from './specs-knowledge.ts'
import { CONTRACT_LIMITS, ContractFormatSchema } from './specs-contracts.ts'
import { DesignScopeSchema } from './specs-project-docs.ts'
import { ONE_PAGE_OF } from './specs-summaries.ts'
import { RepositoryNotRead } from './git-identities.ts'
import { AgentChatCodeRead } from './specs-code-repositories.ts'
import { KNOWLEDGE_READ_FILES_MAX, KnowledgeRead } from './knowledge-outline.ts'
import { FEEDBACK_LIMITS, FEEDBACK_QUOTE_LIMITS, FEEDBACK_STATUSES, THEME_TYPES } from './specs-feedback.ts'
import { ThemeCaseDraft } from './specs-theme-cases.ts'
import { FindingCounts } from './specs-comments.ts'
import { RaisedFlags } from './specs-flags.ts'
import { AgentChatTaken, AgentChatTakenAnswer } from './specs-taken.ts'
import { BULK_SKIP_REASONS, SUGGESTION_LIMITS } from './specs-suggestions.ts'
import { RULE_TEST_LIMITS, TEST_LIMIT_SIDES } from './specs-rule-tests.ts'
import { TEST_RULE_LIMITS } from './specs-test-rules.ts'
import { TEST_LIMITS } from './specs-tests.ts'
import { RequirementId, WORK_ITEM_KEY_PATTERN, WORK_ITEM_LIMITS, WORK_ITEM_PRIORITIES, WORK_ITEM_TYPES, WorkItemRef, type WorkItemStatus } from './specs-work-items.ts'
import { answersByCard, isAnswered } from '../question-course.ts'
import { SPEC_DOCUMENT_NAME_CHARS, SPEC_MARKDOWN_MEDIA_TYPE, SPEC_STARTER_TEMPLATES, SpecDocumentKindSchema, SpecFlowSchema, SpecTypeSchema } from './specs.ts'

/** Step 7's limits that are not settings (the cost, time and daily turns are `SPECS_AGENT_CHAT_*`, PLT-11 may override). */
export const AGENT_CHAT_LIMITS = {
  /** Characters of a person's message. */
  messageChars: 4000,
  /** Characters of any message as stored (an answer is cut there). */
  textChars: 20_000,
  /** Messages of one chat, questions and answers together: then `409 chat_full`, start a new chat. */
  messagesPerChat: 200,
  /** Characters of the history sent to the runner with a turn (the newest messages, and LIV-6's summary of the chat before). */
  historyChars: 50_000,
  /** LIV-6: from this share of `historyChars`, or of `messagesPerChat`, on (percent) the panel offers once to go on in a new chat. */
  goOnPercent: 80,
  /** LIV-6: characters of the summary with which a chat begins that goes on from another one. */
  summaryChars: 10_000,
  titleChars: 200,
  /** Chats one page of the list holds. */
  listMax: 100,
  /** AGT-5: chats one person may pin in a project (then 422 `limit_reached`, `pinned_chats`). */
  pinnedChats: 10,
  /** Proposals one answer may carry (more are dropped; AGT-2 raised it from 10 for the proposal tools). */
  proposalsPerMessage: 30,
  /** Changes of one Suggest this change. */
  changesPerProposal: 10,
  /** Work items of one Propose work items. */
  workItemsPerProposal: 20,
  /** TST-2: test cases of one Propose test cases. */
  testCasesPerProposal: 20,
  /** RUL-8: the characters a drafted case keeps of each rule it tests. */
  testCaseRuleChars: 500,
  /** WRK-3: the lines of a work item's own that one proposed test case checks. */
  testCaseLines: 20,
  /**
   * WI-2: items one Propose work item changes changes (a plan of the project's open items fits; the bulk edit takes
   * 200), and the characters of the reason given for each change.
   */
  itemChangesPerProposal: 100,
  /** #2231: the phases that a plan makes for its items. */
  newPhasesPerProposal: 10,
  itemChangeReasonChars: 300,
  /**
   * TST-2: characters of one Propose test cases' text in all (its cases' titles, descriptions, preconditions, steps and
   * expected results); each field keeps TST-1's own limit (`TEST_LIMITS`).
   */
  testCasesTextChars: 60_000,
  /** Citations one answer may carry (more stay plain text). */
  citationsPerMessage: 100,
  /** Characters of a work item's purpose an agent proposes. */
  workItemPurposeChars: 4000,
  /**
   * WI-1: acceptance lines of a work item an agent proposes (the work item writing rules split an item past about
   * eight), the characters of each, and of its out of scope.
   */
  workItemAcceptanceLines: 10,
  workItemAcceptanceLineChars: 300,
  workItemOutOfScopeChars: 1000,
  /** JSY-1.2: characters of why a proposed work item starts as Blocked. */
  workItemBlockedReasonChars: 300,
  /** EDT-1: documents one chat's changes list (the first changed first), and one decision goes through. */
  changedDocuments: 200,
  /** AGT-2: characters of the Markdown a new document is proposed with. */
  documentMarkdownChars: 20_000,
  /** TIM-1: a page that an agent hands in piece by piece holds as many times what one piece may (its text, sources and evidence). */
  piecesPerPage: 10,
  pageMarkdownChars: 200_000,
  /** BIG-2: characters of a whole page as a person changed it before it was made: the longest page of an agent, and what the person adds to it. */
  pageTextChars: 300_000,
  /** DOC-7: what a planned spec of a `structure` is about. */
  plannedSpecChars: 1000,
  /**
   * DSI-1: characters of an API contract the agent drafts; a file taken over from the repository is named, not sent.
   * And the routes a proposal lists, with the requirements each may name.
   */
  contractTextChars: 100_000,
  contractRoutes: 200,
  requirementsPerRoute: 20,
  /** AGT-2: top-level sections of that Markdown (each becomes one suggestion when the document is created). */
  sectionsPerDocument: 50,
  /** TRC-1: the sources a proposed document names (its criteria's and sections' files, with their quotes): a page in full depth has seventy criteria, and each names its own. */
  sourcesPerDocument: 200,
  /** RUL-1: the pieces of code it names as evidence for its rules, and the characters of their lines in all. */
  evidencePerDocument: 200,
  evidenceChars: 200_000,
  /** RUL-2: the rules whose state it gives: read, or concluded with a reason. */
  ruleStatesPerDocument: 200,
  /** AGT-2: characters of the label naming what a rename, move or delete is about (a title, an item's key and title). */
  targetLabelChars: 300,
  /** HLP-2: characters of why the agent chose the name, place, kind and template of a new change. */
  changeWhyChars: 400,
  /** AGT-4: items one question points the agent at (the @ picker's chips and Add to chat). */
  referencesPerMessage: 30,
  /** AGT-4: UTF-8 bytes of the passages one question adds, in all (SPC-04's suggestion text limit, `SUGGESTION_LIMITS.textBytes`). */
  passageBytes: SUGGESTION_LIMITS.textBytes,
  /** AGT-4: characters of a passage a sent question's chip shows (its start). */
  passageQuoteChars: 200,
  /**
   * AGT-2.3: what one answer's turn may write through the Specs tools, by default (the settings
   * `SPECS_AGENT_CHAT_SUGGESTIONS_PER_TURN`, `…_DOCUMENTS_PER_TURN` and `…_COMMENTS_PER_TURN` may change them): suggestions,
   * the documents its suggestions and comments are in, and comments (on documents and work items). Its proposals are
   * `proposalsPerMessage`.
   */
  suggestionsPerTurn: 200,
  documentsPerTurn: 30,
  commentsPerTurn: 20,
  /** AGT-2.3: people the agent may mention in one comment (project members only; the others stay plain names). */
  mentionsPerComment: 5,
  /** GRN-2: questions of one Questions card. */
  questionsPerCard: 8,
  /** GRN-2: characters of a question. */
  questionChars: 500,
  /** GRN-2: options of a multiple-choice question, at least and at most. */
  optionsMin: 2,
  optionsMax: 6,
  /** GRN-2: characters of an option. */
  optionChars: 200,
  /** GRN-2: characters of an answer written in a box (a free-text question's, or another answer to a choice). */
  answerChars: 2000,
  /** GRN-2: characters of the note sent with the answers. */
  noteChars: 2000,
  /** EAS-2: characters of what a question is about ("Who decides"), of why it is asked, of what speaks for or against an answer, and of where an answer stands. */
  questionTopicChars: 60,
  questionWhyChars: 500,
  optionSideChars: 200,
  optionFromChars: 120,
  /** EAS-2: the largest number of questions that an agent says are still to come. */
  questionsMore: 20,
  /** AGT-4.2: files one question carries, and files a chat holds that no question took yet. */
  attachmentsPerMessage: 20,
  /** AGT-4.2: bytes of one attached file (25 MB). */
  attachmentMaxBytes: 25 * 1024 * 1024,
  /** AGT-4.2: characters of an attachment's name. */
  attachmentNameChars: 200,
  /** AGT-3: skills one answer records (the one the person chose, then each one the agent read with `read_skill`). */
  skillsPerMessage: 20,
  /** AGT-6: chats shared on one work item (unshare one to share another). */
  sharedChatsPerItem: 20,
  /** AGT-6: characters of one shared chat's copy, its messages together (a longer chat cannot be shared). */
  sharedChatChars: 400_000,
  /** AGT-9: messages one chat holds waiting for the answer that streams (then 422 `limit_reached`, `queued_messages`). */
  queuedPerChat: 3,
} as const

/** AGT-4.2: what a file attached to a question may be: the knowledge formats and the four image types. */
export const AGENT_CHAT_ATTACHMENT_TYPES = KNOWLEDGE_CONTENT_TYPES

/**
 * AGT-4.2: an attachment's state: `uploading` until its upload is stored and checked, `processing` while it is converted,
 * then `ready`, `refused` (PLT-17 refused the upload, or it holds a credential) or `failed` (it could not be converted).
 */
export const AGENT_CHAT_ATTACHMENT_STATUSES = ['uploading', 'processing', 'ready', 'refused', 'failed'] as const
export type AgentChatAttachmentStatus = (typeof AGENT_CHAT_ATTACHMENT_STATUSES)[number]

export const AGENT_CHAT_MESSAGE_ROLES = ['person', 'agent'] as const
export type AgentChatMessageRole = (typeof AGENT_CHAT_MESSAGE_ROLES)[number]

/**
 * An answer streams, then is done, failed or canceled. A person's message is done; AGT-9: one sent while an answer
 * streamed is `queued` until its turn starts (then done), or `failed` when its start was refused (`errorCode`).
 */
export const AGENT_CHAT_MESSAGE_STATUSES = ['streaming', 'done', 'failed', 'canceled', 'queued'] as const
export type AgentChatMessageStatus = (typeof AGENT_CHAT_MESSAGE_STATUSES)[number]

/** AGT-9: how a message sent while an answer streams reaches the agent: after the answer, or into it. */
export const AGENT_CHAT_DELIVERIES = ['queue', 'steer'] as const
export type AgentChatDelivery = (typeof AGENT_CHAT_DELIVERIES)[number]

/**
 * What a button of the Specs pages asks the agent for ("Have the agent fill the list"), by the tool that hands it in:
 * each goes through the documents of a whole project, so its turn has a workflow's time and cost from the start.
 *
 * HLP-2: `new_change` is no such tool: **Draft it with me** sends what a person wants to build, the agent answers with one card
 * (`change` of a proposed spec), and once they agreed it asks and writes the first draft. It has a turn's own time and cost.
 *
 * TIM-1: nor is `go_on`: **Go on** under an answer whose work ended before all was written.
 */
export const AGENT_CHAT_TASKS = ['propose_closing', 'propose_cutover', 'propose_difference_reasons', 'check_platform_upgrade', 'propose_merge', 'new_change', 'go_on'] as const
export type AgentChatTask = (typeof AGENT_CHAT_TASKS)[number]

/** AGT-9: what a send did: started a turn, waits for the answer that streams, or went into it. */
export const AGENT_CHAT_DELIVERED = ['started', 'queued', 'steered'] as const
export type AgentChatDelivered = (typeof AGENT_CHAT_DELIVERED)[number]

/**
 * Why an answer failed: the turn passed `SPECS_AGENT_CHAT_MAX_COST_USD` or `SPECS_AGENT_CHAT_TIMEOUT_MS`, the runner
 * could not be reached or the turn broke, the kill switch `specs.agent_chat` stopped it, or the instance that held it
 * went away (`lost`). A canceled answer has status `canceled` and no code, except `feature_disabled` when the kill switch
 * stopped it while it streamed. `running_limit`, `runner_time_limit` and `plan_limit`: the agent's workspace could not
 * start, because as many run as the plan allows, because the month's runner time is used, or because of another limit of
 * the plan. `budget_ended`: a budget in money of the person or the organisation is used up. `code_unavailable`: the workspace could not get the one repository that the answer had to read (an area of a
 * long recovery run). `context_full`: what the agent read left the model no room for an answer. `mistakes`: its calls failed again
 * and again, one after another, so it was stopped.
 */
export const AGENT_CHAT_ERROR_CODES = ['cost_limit', 'timeout', 'turn_failed', 'runner_unavailable', 'feature_disabled', 'lost', 'limit_reached', 'running_limit', 'runner_time_limit', 'plan_limit', 'budget_ended', 'code_unavailable', 'context_full', 'model_away', 'mistakes'] as const
export type AgentChatErrorCode = (typeof AGENT_CHAT_ERROR_CODES)[number]

/** The markers an answer cites with, as the prompt asks for them (`item`: a work item of the project, AGT-1; `file`: an attachment of the chat, AGT-4.2). */
export const AGENT_CHAT_CITATION_KINDS = ['doc', 'kb', 'code', 'item', 'file'] as const
export type AgentChatCitationKind = (typeof AGENT_CHAT_CITATION_KINDS)[number]

const Marker = z.string().min(1).max(600)

/** A citation the platform made a link of: the marker as it stands in the answer's text, and where it leads. */
export const AgentChatCitation = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('doc'),
    marker: Marker,
    documentId: Id,
    /** The block's id in the document (the editor scrolls to it); null when the marker named none. */
    blockId: z.string().max(100).nullable(),
    /** The words of the heading `blockId` names, for the chip. Absent without one, and in answers stored before this was kept. */
    heading: z.string().max(300).optional(),
    /** The spec of a spec document (null for a product, steering or system design document). */
    specId: Id.nullable(),
    specName: z.string().max(200).nullable(),
    /** Where the chip leads: the spec's slug (a spec document), or the project document's name (product, steering or
     * system design). Absent in answers stored before SAG-09 M3. */
    specSlug: z.string().max(100).nullable().optional(),
    documentName: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable().optional(),
    /** The document's kind (`requirements`, `design`, …) and its title, for the chip. */
    documentKind: z.string().max(40),
    title: z.string().max(300),
    /** KNW-3: only the person of the chat sees it now: it is in their private area. */
    private: z.literal(true).optional(),
  }),
  z.strictObject({
    kind: z.literal('kb'),
    marker: Marker,
    fileId: Id,
    section: z.string().max(200).nullable(),
    title: z.string().max(300),
    /** TRC-6: the version that was read and the passage in it (`specs.knowledge.text`). Absent when it was not found, and in answers from before. */
    version: z.number().int().min(1).optional(),
    passage: Id.optional(),
    /** KNW-3: only the person of the chat sees it now: it is in their private area. */
    private: z.literal(true).optional(),
  }),
  z.strictObject({
    kind: z.literal('code'),
    marker: Marker,
    /** `<owner>/<name>` of a repository connected to the project. */
    repository: z.string().max(200),
    path: z.string().max(400),
    line: z.number().int().min(1).max(10_000_000).nullable(),
    /** RPO-10: the release whose code it is; absent: the default branch's. */
    release: z.string().max(100).optional(),
    /** The file on GitHub at the commit the turn read (or the default branch when it is not known). */
    url: z.url({ protocol: /^https?$/ }).max(2048),
    /**
     * A code block beside this link quotes the file with lines that are not in it: of how many lines, how many, and the
     * first of them as the answer has them. Absent when every line is in the file, and when nothing was quoted.
     */
    misquoted: z.strictObject({ lines: z.number().int().min(1).max(10_000), missing: z.number().int().min(1).max(10_000), examples: z.array(z.string().max(200)).max(5) }).optional(),
  }),
  z.strictObject({
    kind: z.literal('item'),
    marker: Marker,
    /** A work item of the chat's project (`[item:NC-12]`). */
    itemId: Id,
    key: z.string().regex(WORK_ITEM_KEY_PATTERN),
    title: z.string().max(300),
  }),
  z.strictObject({
    kind: z.literal('file'),
    marker: Marker,
    /** A file the person attached to a question of this chat (`[file:<id>]`, AGT-4.2); the chip opens it. */
    attachmentId: Id,
    name: z.string().max(AGENT_CHAT_LIMITS.attachmentNameChars),
    contentType: z.string().max(100),
  }),
  z.strictObject({
    kind: z.literal('web'),
    marker: Marker,
    /**
     * AGT-8: a web page the answer's search_web listed or read_web_page read (`[web:<address>]`); the chip opens it in
     * a new tab, as an outside link. Only http and https.
     */
    url: z.string().max(2048).regex(/^https?:\/\//),
    /** The page's title as the search page or the page gave it (text by strangers), or its host. */
    title: z.string().max(300),
  }),
])
export type AgentChatCitation = z.infer<typeof AgentChatCitation>

/**
 * LIV-4: a helper of an answer with what it told the agent, in its words (null while it works, and when it told nothing).
 * `citations`: the markers in it that lead somewhere, for whoever reads it now; the others are taken out of the text.
 */
export const AgentChatHelperWithResult = AgentChatHelper.extend({
  result: z.string().max(AGENT_CHAT_HELPER_LIMITS.resultChars).nullable(),
  citations: z.array(AgentChatCitation).max(AGENT_CHAT_LIMITS.citationsPerMessage),
})
export type AgentChatHelperWithResult = z.infer<typeof AgentChatHelperWithResult>

/** One text change of a Suggest this change: `find` is text of the document (its only occurrence), `replace` its new text ('' deletes it). */
export const AgentChatChange = z.strictObject({
  find: z.string().min(1).max(SUGGESTION_LIMITS.quoteExact),
  replace: z.string().max(SUGGESTION_LIMITS.textBytes),
})
export type AgentChatChange = z.infer<typeof AgentChatChange>

/** JSY-1.2: the states a proposed item may start in. Done and Canceled are none: such work gets no item. */
export const PROPOSED_ITEM_STATUSES = ['backlog', 'ready', 'blocked', 'in_progress', 'in_review'] as const satisfies readonly WorkItemStatus[]

export const AgentChatProposedItem = z.strictObject({
  title: z.string().min(1).max(WORK_ITEM_LIMITS.titleChars),
  purpose: z.string().max(AGENT_CHAT_LIMITS.workItemPurposeChars).optional(),
  /** WI-1: the item's acceptance checks and its out of scope, the other two parts of its description. */
  acceptance: z.array(z.string().min(1).max(AGENT_CHAT_LIMITS.workItemAcceptanceLineChars)).max(AGENT_CHAT_LIMITS.workItemAcceptanceLines).optional(),
  outOfScope: z.string().max(AGENT_CHAT_LIMITS.workItemOutOfScopeChars).optional(),
  /** The acceptance criteria of the proposal's spec the item meets (`1.2`): Create gives them to the item, whose line in tasks.md then names them. */
  criteria: z.array(RequirementId).max(WORK_ITEM_LIMITS.requirementIds).optional(),
  type: z.enum(WORK_ITEM_TYPES).optional(),
  /** JSY-1.2: the state it starts in, for work that is under way already (a ticket of another tool); absent: the project's own first one. */
  status: z.enum(PROPOSED_ITEM_STATUSES).optional(),
  /** Why, when `status` is `blocked`. */
  blockedReason: z.string().min(1).max(AGENT_CHAT_LIMITS.workItemBlockedReasonChars).optional(),
  /** GRN-1.3: the project member the person chose to take it (their name as it was when proposed). */
  assignee: z.strictObject({ id: Id, name: z.string().max(200) }).optional(),
  /** BRN-6: the ticket it comes from (an imported Jira issue), stored as WI-7 stores a web address; Create links it to the item. */
  link: z.strictObject({ url: ExternalUrl, title: z.string().max(200).optional() }).optional(),
})
export type AgentChatProposedItem = z.infer<typeof AgentChatProposedItem>

/**
 * TST-2: a test case the agent proposes: TST-1's fields (title, description, preconditions, steps each with an
 * expected result) and the ids of the acceptance criteria of the proposal's spec it checks (`2.3`). **Create drafts**
 * makes it a Draft case with source `agent`.
 */
export const AgentChatProposedTestCase = z.strictObject({
  // TST-1's limits count code points (`checkTestCaseFields`, checked by the tool); a code point is at most two UTF-16 units
  title: z.string().min(1).max(TEST_LIMITS.titleChars * 2),
  description: z.string().max(TEST_LIMITS.descriptionChars * 2).optional(),
  preconditions: z.string().max(TEST_LIMITS.preconditionsChars * 2).optional(),
  steps: z
    .array(z.strictObject({ action: z.string().min(1).max(TEST_LIMITS.stepChars * 2), expected: z.string().min(1).max(TEST_LIMITS.stepChars * 2) }))
    .min(1)
    .max(TEST_LIMITS.stepsPerCase),
  criteria: z.array(z.string().min(1).max(TEST_LIMITS.criterionIdChars)).max(TEST_LIMITS.criteriaPerCase),
  /** WRK-3: the lines of the proposal's work item that it checks, in the item's words: those of its own, which have no id. */
  lines: z.array(z.string().min(1).max(4000)).max(AGENT_CHAT_LIMITS.testCaseLines).optional(),
  /** RUL-8: the rules of the proposal's feature that it tests, as they were when it was drafted, each with the limit it is on a side of. */
  rules: z
    .array(
      z.strictObject({
        ruleId: Id,
        ref: z.string().max(64).nullable(),
        text: z.string().max(AGENT_CHAT_LIMITS.testCaseRuleChars * 2),
        /** The key of its words then: a rule that says something else when the drafts are created marks its cases. */
        key: z.string().regex(/^[0-9a-f]{64}$/),
        limit: z.string().min(1).max(RULE_TEST_LIMITS.limitChars).optional(),
        side: z.enum(TEST_LIMIT_SIDES).optional(),
      }),
    )
    .max(TEST_RULE_LIMITS.rulesPerCase)
    .optional(),
})
export type AgentChatProposedTestCase = z.infer<typeof AgentChatProposedTestCase>

/** AGT-2: what a `document` proposal creates; GRN-1.2 added `feature`, a living feature document (DOC-1), and BRN-1.2 its parent. */
export const AGENT_CHAT_DOCUMENT_TYPES = ['spec', 'product', 'steering', 'system_design', 'note', 'feature'] as const
export type AgentChatDocumentType = (typeof AGENT_CHAT_DOCUMENT_TYPES)[number]

/** AGT-2: what a `rename`, `move` or `delete` proposal is about. */
/** KB-2: a knowledge file or folder of the project is only moved (into a knowledge folder, or out of every one). */
export const AGENT_CHAT_TARGET_TYPES = ['spec', 'document', 'work_item', 'comment', 'knowledge_file', 'knowledge_folder'] as const
export type AgentChatTargetType = (typeof AGENT_CHAT_TARGET_TYPES)[number]

/**
 * WI-2: one change of a Propose work item changes, about one item of the chat's project (its key and title when the
 * agent proposed, and the version it had then: applying it once the item changed answers 409 `version_conflict`). It
 * either moves the item to another phase (`phase`; null: no phase) or cancels it (`cancel`), never both; a cancel with
 * `duplicateOf` merges the item into that one (it is canceled as its duplicate, and each item's discussion names the
 * other). Or it adds lines to the item's Done when (`addDoneWhen`, WLK-6): what stands there stays. `reason` is the agent's
 * one sentence on why.
 */
export const AgentChatItemChange = z.strictObject({
  item: z.strictObject({ id: Id, key: z.string().regex(WORK_ITEM_KEY_PATTERN), title: z.string().max(WORK_ITEM_LIMITS.titleChars * 2) }),
  version: z.number().int().min(1),
  phase: z.strictObject({ id: Id, name: z.string().max(100) }).nullable().optional(),
  cancel: z.literal(true).optional(),
  duplicateOf: z.strictObject({ id: Id, key: z.string().regex(WORK_ITEM_KEY_PATTERN), title: z.string().max(WORK_ITEM_LIMITS.titleChars * 2) }).optional(),
  addDoneWhen: z.array(z.string().min(1).max(AGENT_CHAT_LIMITS.workItemAcceptanceLineChars)).min(1).max(AGENT_CHAT_LIMITS.workItemAcceptanceLines).optional(),
  reason: z.string().max(AGENT_CHAT_LIMITS.itemChangeReasonChars * 2),
})
export type AgentChatItemChange = z.infer<typeof AgentChatItemChange>

/** Every kind of proposal. */
export const AGENT_CHAT_PROPOSAL_KINDS = ['suggestion', 'work_items', 'document', 'rename', 'move', 'delete', 'test_cases', 'work_item_changes', 'feedback', 'contract', 'structure'] as const
export type AgentChatProposalKind = (typeof AGENT_CHAT_PROPOSAL_KINDS)[number]

/** The proposals that change nothing until the person confirmed in a dialog naming the item (`confirm: true`). */
export const AGENT_CHAT_CONFIRMED_KINDS: readonly AgentChatProposalKind[] = ['move', 'delete']

/** An item a proposal names, as the card and the confirmation name it (its label is from when the agent proposed). */
export const AgentChatTarget = z.strictObject({
  type: z.enum(AGENT_CHAT_TARGET_TYPES),
  id: Id,
  /** A spec's or document's title, a work item's key and title, a comment's first words. */
  label: z.string().max(AGENT_CHAT_LIMITS.targetLabelChars),
})
export type AgentChatTarget = z.infer<typeof AgentChatTarget>

/** HLP-2: what the card of a new change says beside the name, the kind and the folder, which every new spec has. */
export const AgentChatNewChange = z.strictObject({
  /** What the agent chose, and which of the person's words made it do so. */
  why: z.string().max(AGENT_CHAT_LIMITS.changeWhyChars),
  /** What the documents start from; null: the usual templates. */
  template: z.enum(SPEC_STARTER_TEMPLATES).nullable(),
  /** The spec that is about it already: the agent would change that one, and no second one is made. */
  existing: z.strictObject({ specId: Id, slug: z.string().max(100) }).nullable(),
  /** DPH-7: the page of a feature of which nothing is built yet: what the person wants goes into it. Nothing is made. */
  page: z.strictObject({ documentId: Id, name: z.string().max(64) }).optional(),
})
export type AgentChatNewChange = z.infer<typeof AgentChatNewChange>

/** How long what a card made or changed can be taken back in one press (`specs.agentChats.takeBack`). */
export const AGENT_CHAT_TAKE_BACK_MS = 24 * 60 * 60_000

/**
 * What the last press of **Take back** did (#1865): `gone` things that the card made went, or have again what they had before the card. The
 * ones that somebody worked on since `stay` as they are, each with its name (`NEX-13`, `TC-4`).
 */
export const AgentChatTakenBack = z.strictObject({
  at: Timestamp,
  gone: z.number().int().min(0),
  stays: z.array(z.strictObject({ id: Id, name: z.string().max(40) })).max(AGENT_CHAT_LIMITS.itemChangesPerProposal),
})
export type AgentChatTakenBack = z.infer<typeof AgentChatTakenBack>

/** What happened when the person pressed the proposal's button (each proposal is applied at most once, unless it is taken back). */
export const AgentChatApplied = z.strictObject({
  at: Timestamp,
  /** Until when it can be taken back. Absent: it cannot. */
  backUntil: Timestamp.optional(),
  /**
   * Suggest this change: the suggestions made, and how many changes found no unique place in the document. A new
   * document (AGT-2): the suggestions its sections became, and how many could not be made.
   */
  suggestionIds: z.array(Id).max(AGENT_CHAT_LIMITS.sectionsPerDocument).optional(),
  skipped: z.number().int().min(0).max(AGENT_CHAT_LIMITS.sectionsPerDocument).optional(),
  /** BIG-2: the new document was made with its text, so that no suggestion waits; `skipped` then counts the sections that no page of its kind can hold. */
  withText: z.literal(true).optional(),
  /** BIG-2: the person changed the text before they created the page. */
  textChanged: z.literal(true).optional(),
  /** TRC-1: a new document: how many of the sources the agent named were not kept (a file changed or deleted since). */
  sourcesLeft: z.number().int().min(1).max((AGENT_CHAT_LIMITS.sourcesPerDocument + AGENT_CHAT_LIMITS.evidencePerDocument + AGENT_CHAT_LIMITS.ruleStatesPerDocument) * AGENT_CHAT_LIMITS.piecesPerPage).optional(),
  /** SOU-2: a new document: what became of its flags. */
  flags: RaisedFlags.optional(),
  /** Create: the work items made, by id and key. */
  workItems: z.array(z.strictObject({ id: Id, key: z.string().max(40) })).max(AGENT_CHAT_LIMITS.workItemsPerProposal).optional(),
  /**
   * WI-1: Create of items extracted from a document: those left out because an item linked to that document had the
   * same title by then (the item's key, and the title).
   */
  duplicates: z.array(z.strictObject({ key: z.string().max(40), title: z.string().max(WORK_ITEM_LIMITS.titleChars) })).max(AGENT_CHAT_LIMITS.workItemsPerProposal).optional(),
  /**
   * WI-2: Apply changes: the items the changes were made to, by id and key, in the proposal's order (an item that
   * already had the change counts too: nothing of it needed to change).
   */
  changed: z.array(z.strictObject({ id: Id, key: z.string().max(40) })).max(AGENT_CHAT_LIMITS.itemChangesPerProposal).optional(),
  /** TST-2: Create drafts: the Draft test cases made, by id and number (`TC-<number>`), in the proposal's order. */
  testCases: z.array(z.strictObject({ id: Id, number: z.number().int().min(1) })).max(AGENT_CHAT_LIMITS.testCasesPerProposal).optional(),
  /**
   * The acceptance criteria that what was made is for, and that somebody worded anew after the agent proposed it (`1.2`), in their
   * order: to be looked at. One that was taken out refuses the proposal (409 `conflict`, `criterion_gone`).
   */
  reworded: z.array(z.string().max(TEST_LIMITS.criterionIdChars)).optional(),
  /** FB-3: the feedback theme a `feedback` proposal made or changed (a triage's theme, a merge's `into`), for its link. */
  theme: z.strictObject({ id: Id, number: z.number().int().min(1) }).optional(),
  /** FDB-1: the themes that quote the item for its further wishes. */
  alsoThemes: z.array(z.strictObject({ id: Id, number: z.number().int().min(1) })).max(FEEDBACK_LIMITS.furtherWishes).optional(),
  /** FB-3: a merge: how many feedback items and quotes moved. */
  moved: z.strictObject({ items: z.number().int().min(0), quotes: z.number().int().min(0) }).optional(),
  /** DSI-1: the API contract a `contract` proposal made, and where its page is. */
  contract: z.strictObject({ id: Id, specSlug: z.string().max(100), name: z.string().max(CONTRACT_LIMITS.nameChars) }).optional(),
  /** AGT-2: the document, spec or knowledge note a `document` proposal created, and where its page is. */
  created: z
    .strictObject({
      type: z.enum(AGENT_CHAT_DOCUMENT_TYPES),
      /** The document's id (the first document of a spec), or the knowledge file's. */
      id: Id,
      specId: Id.nullable(),
      specSlug: z.string().max(100).nullable(),
      /** A project document's or knowledge note's name. */
      name: z.string().max(KNOWLEDGE_NAME_MAX_CHARS).nullable(),
    })
    .optional(),
  /** DOC-7: a structure: the folders that were made, how many specs and documents went into folders, and the specs that were made, each with its first document. */
  structure: z
    .strictObject({
      folders: z.number().int().min(0),
      placed: z.number().int().min(0),
      specs: z.array(z.strictObject({ id: Id, slug: z.string().max(100), title: z.string().max(200), documentId: Id })).max(SPEC_CONTENTS_LIMITS.arrangeSpecs),
    })
    .optional(),
})
export type AgentChatApplied = z.infer<typeof AgentChatApplied>

const ProposalId = z.string().regex(/^p[0-9]{1,2}$/)

/** FB-3: a feedback item or theme a `feedback` proposal names, as it was when the agent proposed. */
const FeedbackRefOfProposal = z.strictObject({ id: Id, number: z.number().int().min(1), title: z.string().max(FEEDBACK_LIMITS.titleChars * 4) })
/** FB-3: a feature document a theme concerns (FB-2), as it was when proposed. */
const FeedbackFeatureOfProposal = z.strictObject({ id: Id, name: z.string().max(64), title: z.string().max(200) })

/** A theme to make, with the feature document it concerns (null: none). */
const FeedbackNewThemeOfProposal = z.strictObject({
  title: z.string().min(1).max(FEEDBACK_LIMITS.themeTitleChars * 4),
  description: z.string().max(FEEDBACK_LIMITS.themeDescriptionChars * 4).nullable(),
  feature: FeedbackFeatureOfProposal.nullable(),
})
/** The words quoted, with their place in the item's text (UTF-16 code units, as FB-1 keeps them). */
const FeedbackQuoteOfProposal = z.strictObject({ text: z.string().min(1).max(FEEDBACK_QUOTE_LIMITS.textChars * 4), start: z.number().int().min(0), end: z.number().int().min(1) })

/**
 * FB-3: what a `feedback` proposal changes, by the tool the agent called (the same change an automation's call makes once
 * a person approved it): one item triaged (into a theme or a new one, with a quote of its words and a work item that
 * covers it), one theme's fields, or themes merged into one.
 */
export const AgentChatFeedbackChange = z.discriminatedUnion('tool', [
  z.strictObject({
    tool: z.literal('triage_feedback'),
    /** The item, with its status and theme when proposed: applying once someone triaged it otherwise answers 409 `stale`. */
    item: FeedbackRefOfProposal.extend({ status: z.enum(FEEDBACK_STATUSES), themeId: Id.nullable() }),
    theme: FeedbackRefOfProposal.nullable(),
    newTheme: FeedbackNewThemeOfProposal.nullable(),
    quote: FeedbackQuoteOfProposal.nullable(),
    /** FDB-1: the further wishes of the message: each is quoted in a theme of its own (absent: the message has one wish). */
    also: z.array(z.strictObject({ theme: FeedbackRefOfProposal.nullable(), newTheme: FeedbackNewThemeOfProposal.nullable(), quote: FeedbackQuoteOfProposal })).min(1).max(FEEDBACK_LIMITS.furtherWishes).optional(),
    coveredBy: z.strictObject({ id: Id, key: z.string().regex(WORK_ITEM_KEY_PATTERN), title: z.string().max(WORK_ITEM_LIMITS.titleChars * 4) }).nullable(),
  }),
  z.strictObject({
    tool: z.literal('update_feedback_theme'),
    theme: FeedbackRefOfProposal,
    brief: z.string().max(FEEDBACK_LIMITS.themeBriefBytes).nullable().optional(),
    feature: FeedbackFeatureOfProposal.nullable().optional(),
    type: z.enum(THEME_TYPES).nullable().optional(),
    priority: z.enum(WORK_ITEM_PRIORITIES).optional(),
    status: z.enum(THEME_STATUSES).optional(),
    /** SCP-8: a draft of the theme's business case, on the version of it the agent read (null: none yet): applying it on another answers 409 `stale`. */
    case: ThemeCaseDraft.optional(),
    caseSeen: Timestamp.nullable().optional(),
    /** A digest of what the other fields it changes held when it was proposed: applying it on other values answers 409 `stale`. */
    seen: z.string().max(64).optional(),
  }),
  z.strictObject({
    tool: z.literal('merge_feedback_themes'),
    into: FeedbackRefOfProposal,
    themes: z.array(FeedbackRefOfProposal).min(1).max(10),
  }),
])
export type AgentChatFeedbackChange = z.infer<typeof AgentChatFeedbackChange>

/** DSI-1: a route of a contract (`GET /orders/{id}`, `sends orders.created`) and the requirements it is for (`1.2`). */
const ContractRouteRequirements = z.strictObject({ route: z.string().min(1).max(1000), requirements: z.array(z.string().min(1).max(64)).max(50) })

/** DOC-7: a folder of a `structure` proposal. */
const StructureFolder = z.strictObject({
  /** The folder it is in: its index among those before it; null at the top. */
  parent: z.number().int().min(0).nullable(),
  name: z.string().min(1).max(SPEC_CONTENTS_LIMITS.nameChars),
  description: z.string().max(SPEC_CONTENTS_LIMITS.descriptionChars).nullable(),
  /** It was there when the agent proposed. */
  there: z.boolean(),
  /** The specs and documents that go into it, with their titles then. */
  entries: z.array(z.strictObject({ kind: z.enum(['spec', 'document']), id: Id, title: z.string().max(200) })).max(SPEC_CONTENTS_LIMITS.entries),
  /** The specs that are made in it, with what each is about. */
  specs: z
    .array(z.strictObject({ title: z.string().min(1).max(200), type: SpecTypeSchema, flow: SpecFlowSchema.nullable(), about: z.string().max(AGENT_CHAT_LIMITS.plannedSpecChars).nullable() }))
    .max(SPEC_CONTENTS_LIMITS.arrangeSpecs),
})
export type AgentChatStructureFolder = z.infer<typeof StructureFolder>

export const AgentChatProposal = z.discriminatedUnion('kind', [
  z.strictObject({
    /** `p1`, `p2`, … in the answer's order. */
    id: ProposalId,
    kind: z.literal('suggestion'),
    documentId: Id,
    /** The document's title, for the button (null when the person cannot read it any more). */
    documentTitle: z.string().max(300).nullable(),
    summary: z.string().max(300),
    changes: z.array(AgentChatChange).min(1).max(AGENT_CHAT_LIMITS.changesPerProposal),
    applied: AgentChatApplied.nullable(),
  }),
  z.strictObject({
    id: ProposalId,
    kind: z.literal('work_items'),
    summary: z.string().max(300),
    /** The spec the items belong to (null: the project's backlog). */
    specId: Id.nullable(),
    /**
     * WI-1: the document the items were extracted from (a spec's design, a feature document or a system design
     * document): **Create** links each item to it, and leaves out an item whose title an item linked to it has already.
     * Absent on proposals made before WI-1 and on those without a source.
     */
    source: z.strictObject({ documentId: Id, title: z.string().max(300) }).optional(),
    /**
     * GRN-1.3: the phase the items go in: one of the project's phases when proposed (`id`), or a new one that **Create**
     * makes with this name (`id` null). Absent: no phase.
     */
    phase: z.strictObject({ id: Id.nullable(), name: z.string().min(1).max(100) }).optional(),
    items: z.array(AgentChatProposedItem).min(1).max(AGENT_CHAT_LIMITS.workItemsPerProposal),
    applied: AgentChatApplied.nullable(),
    takenBack: AgentChatTakenBack.optional(),
  }),
  z.strictObject({
    id: ProposalId,
    /** AGT-2: a new document of the chat's project: **Create** makes it with its starter text and the Markdown as suggestions. */
    kind: z.literal('document'),
    summary: z.string().max(300),
    documentType: z.enum(AGENT_CHAT_DOCUMENT_TYPES),
    /** The spec's or document's title (a knowledge note's is its name). */
    title: z.string().min(1).max(200),
    /** A project document's file name (`product`, `tech`, …) or a knowledge note's name; null for a spec. */
    name: z.string().max(KNOWLEDGE_NAME_MAX_CHARS).nullable(),
    /** A spec's type and flow (null for the other types; a null flow is the type's default). */
    specType: SpecTypeSchema.nullable(),
    flow: SpecFlowSchema.nullable(),
    /** A system design document's scope (null for the other types). */
    scope: DesignScopeSchema.nullable(),
    /** BRN-1.2: a feature document's parent in the feature tree, by name (absent or null: the top). */
    parent: z.string().max(64).nullable().optional(),
    /** DPH-7: a spec only: the feature of the project that it changes. The spec stands under that feature's page. */
    feature: z.strictObject({ id: Id, name: z.string().max(64), title: z.string().max(300) }).optional(),
    /**
     * DOC-7: the folders of the specification it goes into, from the top (`['Shop', 'Checkout']`). **Create** makes those that are not
     * there, as a structure does. Absent: in no folder. A spec, a product, steering or system design document only.
     */
    folder: z.array(z.string().max(SPEC_CONTENTS_LIMITS.nameChars)).min(1).max(SPEC_CONTENTS_LIMITS.depth).optional(),
    /**
     * HLP-2: the card of a new change, which comes before anything is written (`markdown` is empty): the agent writes once the person
     * agreed. A spec; DPH-7: or a feature, a new one or the page of one that is there (`change.page`).
     */
    change: AgentChatNewChange.optional(),
    /**
     * PGE-7: a product document only: the one-page summary of the product, of a folder or of a spec, with its words and how many sources
     * it rests on. **Create** makes the page with its text, a draft until a person says that it is right.
     */
    onePage: z
      .strictObject({ of: z.strictObject({ kind: z.enum(ONE_PAGE_OF), id: Id.nullable() }), words: z.number().int().min(0), sources: z.number().int().min(0) })
      .optional(),
    /** The agent's text: a spec's first document or the document's sections, as suggestions; a note's whole text. */
    markdown: z.string().max(AGENT_CHAT_LIMITS.pageMarkdownChars),
    /** TRC-1: how many sources the agent named for its text; they go with the suggestions that **Create** makes. */
    sourceCount: z.number().int().min(1).max(AGENT_CHAT_LIMITS.sourcesPerDocument * AGENT_CHAT_LIMITS.piecesPerPage).optional(),
    /** RUL-1: how many pieces of code it named as evidence; they go with the suggestions as its sources do. */
    evidenceCount: z.number().int().min(1).max(AGENT_CHAT_LIMITS.evidencePerDocument * AGENT_CHAT_LIMITS.piecesPerPage).optional(),
    /** RUL-2: how many of its rules the agent concluded: no line of code says them, so they are looked at first. */
    concludedCount: z.number().int().min(1).max(AGENT_CHAT_LIMITS.ruleStatesPerDocument * AGENT_CHAT_LIMITS.piecesPerPage).optional(),
    /** SOU-2: how many flags wait with it, by kind (`specs.flags.proposed` reads them); **Create** makes each a comment at its place in the text. */
    flagCounts: FindingCounts.optional(),
    applied: AgentChatApplied.nullable(),
  }),
  z.strictObject({
    id: ProposalId,
    /** AGT-2: a new title for a spec, a project document or a work item. */
    kind: z.literal('rename'),
    summary: z.string().max(300),
    target: AgentChatTarget,
    title: z.string().min(1).max(200),
    applied: AgentChatApplied.nullable(),
  }),
  z.strictObject({
    id: ProposalId,
    /**
     * AGT-2: a work item under another parent (`to`), or at the top (`to: null`). DOC-2.1: a feature document under
     * another feature or at the top, before or after one of the features there (`before`, `after`; neither: last).
     * KB-2: a knowledge file or folder of the project into a knowledge folder (`to`, a `knowledge_folder`), or out of
     * every folder (`to: null`).
     */
    kind: z.literal('move'),
    summary: z.string().max(300),
    target: AgentChatTarget,
    to: AgentChatTarget.nullable(),
    before: AgentChatTarget.optional(),
    after: AgentChatTarget.optional(),
    applied: AgentChatApplied.nullable(),
  }),
  z.strictObject({
    id: ProposalId,
    /** AGT-2: a spec, a project document, a work item, or a comment the agent made, deleted once the person confirmed. */
    kind: z.literal('delete'),
    summary: z.string().max(300),
    target: AgentChatTarget,
    /** A work item, which goes for good, as it was when proposed: applying it once the item changed answers 409 `version_conflict`. */
    version: z.number().int().min(1).optional(),
    applied: AgentChatApplied.nullable(),
  }),
  z.strictObject({
    id: ProposalId,
    /**
     * TST-2: test cases drafted from a spec's acceptance criteria (or from cases the person pasted or attached):
     * **Create drafts** makes them as Draft cases of the chat's project, with source `agent`, linked to their criteria.
     * Never Active: a person reviews and activates each one.
     */
    kind: z.literal('test_cases'),
    summary: z.string().max(300),
    /** The spec whose criteria the cases check (null: cases without criteria, such as pasted ones). */
    specId: Id.nullable(),
    /** The spec's title when the agent proposed, for the card (null without a spec). */
    specTitle: z.string().max(300).nullable(),
    /** RUL-8: the feature document whose rules the cases test, with its title when the agent proposed. */
    feature: z.strictObject({ id: Id, title: z.string().max(300) }).optional(),
    /** WRK-3: the work item whose own lines of Done when the cases check, as it was when the agent proposed. */
    item: z.strictObject({ id: Id, key: z.string().regex(WORK_ITEM_KEY_PATTERN), title: z.string().max(300) }).optional(),
    cases: z.array(AgentChatProposedTestCase).min(1).max(AGENT_CHAT_LIMITS.testCasesPerProposal),
    /**
     * TST-7: an update of a case that covers it already, instead of a new one: the one case of `cases` is its new title,
     * steps and the fields given (its criteria are added to the case's own). The case as it was when proposed: applying
     * it once the case changed answers 409 `version_conflict`.
     */
    update: z.strictObject({ caseId: Id, number: z.number().int().min(1), version: z.number().int().min(1), title: z.string().max(TEST_LIMITS.titleChars * 4) }).optional(),
    /** TST-7: the bug the cases guard against: applying links each case to it (the bug's page lists them). */
    bug: z.strictObject({ id: Id, number: z.number().int().min(1) }).optional(),
    applied: AgentChatApplied.nullable(),
    takenBack: AgentChatTakenBack.optional(),
  }),
  z.strictObject({
    id: ProposalId,
    /**
     * WI-2: changes of several work items of the chat's project, from the planning skills (Phase planning, Duplicate
     * check): **Apply changes** makes them all or none, as the person, through the bulk edit of the work item views
     * (a phase) and the cancel of one item (a cancel or a merge), each item at the version it had when proposed.
     */
    kind: z.literal('work_item_changes'),
    summary: z.string().max(300),
    changes: z.array(AgentChatItemChange).min(1).max(AGENT_CHAT_LIMITS.itemChangesPerProposal),
    /** #2231: the phases that Apply makes for these changes, in their order, behind those that are there. A change names one by this id, which is the card's own. */
    newPhases: z.array(z.strictObject({ id: Id, name: z.string().min(1).max(100) })).min(1).max(AGENT_CHAT_LIMITS.newPhasesPerProposal).optional(),
    applied: AgentChatApplied.nullable(),
    takenBack: AgentChatTakenBack.optional(),
  }),
  z.strictObject({
    id: ProposalId,
    /**
     * FB-3: a change to the project's feedback (Triage feedback, Groom themes): **Apply** makes it as the person, who
     * needs the right to triage feedback.
     */
    kind: z.literal('feedback'),
    summary: z.string().max(300),
    change: AgentChatFeedbackChange,
    /** Why the agent proposes it (its words), or null. */
    reason: z.string().max(4000).nullable(),
    applied: AgentChatApplied.nullable(),
  }),
  z.strictObject({
    id: ProposalId,
    /**
     * DSI-1: an API contract for a spec, drafted from its requirements (`text`) or taken over from an API file of a
     * connected repository (`repository`; **Create** reads the file then, and writes the requirements of `takenOver`
     * into it). Nothing is added to the spec before the person presses Create.
     */
    kind: z.literal('contract'),
    summary: z.string().max(300),
    spec: z.strictObject({ id: Id, slug: z.string().max(100), title: z.string().max(300) }),
    name: z.string().max(CONTRACT_LIMITS.nameChars),
    format: ContractFormatSchema,
    text: z.string().max(AGENT_CHAT_LIMITS.contractTextChars * 2).nullable(),
    repository: z.strictObject({ repositoryId: Id, fullName: z.string().max(512), path: z.string().max(CONTRACT_LIMITS.pathChars) }).nullable(),
    /** The requirements to write into a file taken over, by route. */
    takenOver: z.array(ContractRouteRequirements).max(AGENT_CHAT_LIMITS.contractRoutes).optional(),
    /** The file's first routes with the requirements each names, and how many routes it has in all. */
    routes: z.array(ContractRouteRequirements).max(AGENT_CHAT_LIMITS.contractRoutes),
    routeCount: z.number().int().min(0),
    applied: AgentChatApplied.nullable(),
  }),
  z.strictObject({
    id: ProposalId,
    /**
     * DOC-7: how the specification is divided: folders in folders, the specs and documents that go into each, and specs that are
     * planned in them. **Create** does all of it or nothing, as **Set up folders** does: a folder of the same name in the same place
     * is used, and nothing is taken out of the project.
     */
    kind: z.literal('structure'),
    summary: z.string().max(300),
    folders: z.array(StructureFolder).min(1).max(SPEC_CONTENTS_LIMITS.arrangeFolders),
    applied: AgentChatApplied.nullable(),
  }),
])
export type AgentChatProposal = z.infer<typeof AgentChatProposal>

/** What the agent reads first (AGT-1): a target of the chat's project the person may read, or a list page's name. */
export const AGENT_CHAT_CONTEXT_KINDS = ['document', 'workItem', 'feedbackItem', 'theme', 'knowledgeFile', 'page', 'testBug'] as const
export type AgentChatContextKind = (typeof AGENT_CHAT_CONTEXT_KINDS)[number]

/** The project's list pages a `page` context names (the project tabs of the web app; the agent gets the name only). */
export const AGENT_CHAT_CONTEXT_PAGES = ['specs', 'items', 'feedback', 'product', 'design', 'skills', 'knowledge', 'automations', 'history', 'settings'] as const
export type AgentChatContextPage = (typeof AGENT_CHAT_CONTEXT_PAGES)[number]

/** A heading of a document, as its slug (`agentChatHeadingSlug`, the `#<heading>` of a `[doc:…]` citation). */
const HeadingSlug = z.string().regex(/^[\p{L}\p{N}-]{1,100}$/u)

const DocumentContextFields = {
  kind: z.literal('document'),
  documentId: Id,
  /** The heading the person is at (dropped when the document has no such heading). */
  headingId: HeadingSlug.optional(),
}
const OtherContexts = [
  z.strictObject({ kind: z.literal('workItem'), itemId: Id }),
  z.strictObject({ kind: z.literal('feedbackItem'), itemId: Id }),
  z.strictObject({ kind: z.literal('theme'), themeId: Id }),
  z.strictObject({ kind: z.literal('knowledgeFile'), fileId: Id }),
  z.strictObject({ kind: z.literal('page'), page: z.enum(AGENT_CHAT_CONTEXT_PAGES) }),
  /** TST-7: a bug of the project's Tests (its page: **Find covering case**). */
  z.strictObject({ kind: z.literal('testBug'), bugId: Id }),
] as const

/** The target a chat was started on: the agent reads it first, unless a question carries its own. */
export const AgentChatContext = z.discriminatedUnion('kind', [z.strictObject(DocumentContextFields), ...OtherContexts])
export type AgentChatContext = z.infer<typeof AgentChatContext>

/** A question's context: the chat's kinds, and on a document the passage the person selected (a quote as SPC-04 anchors it). */
export const AgentChatMessageContext = z.discriminatedUnion('kind', [z.strictObject({ ...DocumentContextFields, selection: AgentJobSelection.optional() }), ...OtherContexts])
export type AgentChatMessageContext = z.infer<typeof AgentChatMessageContext>

/** The context as chats were created before AGT-1 (`{ documentId? }`); still taken, and stored as a `document` context. */
export const LegacyAgentChatContext = z.strictObject({ documentId: Id.optional() })

/** AGT-4: what a question may point the agent at. */
export const AGENT_CHAT_REFERENCE_KINDS = ['document', 'workItem', 'feedbackItem', 'theme', 'knowledgeFile', 'member'] as const
export type AgentChatReferenceKind = (typeof AGENT_CHAT_REFERENCE_KINDS)[number]

const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length

/** A passage a person adds with Add to chat: text PostgreSQL can store, at most `passageBytes` in UTF-8. */
const Passage = z
  .string()
  .min(1)
  .max(AGENT_CHAT_LIMITS.passageBytes)
  .overwrite(repairedText)
  .refine((t) => t.trim().length > 0, { message: 'must not be empty' })
  .refine(isStorableText, 'must not contain NUL')
  .refine((t) => utf8Bytes(t) <= AGENT_CHAT_LIMITS.passageBytes, { message: `must be at most ${AGENT_CHAT_LIMITS.passageBytes} bytes` })

/**
 * AGT-4: an item a question points the agent at. A `document` is the whole document, or the section under `headingId`
 * (a heading's slug, as citations name it), or `passage`: text the person selected in it (Add to chat). The others name
 * a work item, a feedback item, a theme, a knowledge file, or a member of the project (a person with a role on it), by id.
 */
export const AgentChatReference = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('document'), id: Id, headingId: HeadingSlug.optional(), passage: Passage.optional() }),
  z.strictObject({ kind: z.literal('workItem'), id: Id }),
  z.strictObject({ kind: z.literal('feedbackItem'), id: Id }),
  z.strictObject({ kind: z.literal('theme'), id: Id }),
  z.strictObject({ kind: z.literal('knowledgeFile'), id: Id }),
  z.strictObject({ kind: z.literal('member'), id: Id }),
])
export type AgentChatReference = z.infer<typeof AgentChatReference>

/**
 * AGT-4: a reference of a sent question as its chip shows it: what the item was called when the question was sent, and
 * what its link needs. A document's `passage` is the start of the text the person added (`quote`) and its length.
 */
export const AgentChatMessageReference = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('document'),
    id: Id,
    /** The section's heading: its slug and its text (null: the whole document). */
    headingId: HeadingSlug.nullable(),
    heading: z.string().max(300).nullable(),
    title: z.string().max(300),
    documentKind: z.string().max(40),
    /** A spec document's spec, and where its page is; a project document's name (product, steering, system design). */
    specId: Id.nullable(),
    specSlug: z.string().max(100).nullable(),
    documentName: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(),
    passage: z.strictObject({ quote: z.string().max(AGENT_CHAT_LIMITS.passageQuoteChars), chars: z.number().int().min(1) }).nullable(),
  }),
  z.strictObject({ kind: z.literal('workItem'), id: Id, key: z.string().regex(WORK_ITEM_KEY_PATTERN), title: z.string().max(300) }),
  z.strictObject({ kind: z.literal('feedbackItem'), id: Id, number: z.number().int().min(1), title: z.string().max(300) }),
  z.strictObject({ kind: z.literal('theme'), id: Id, number: z.number().int().min(1), title: z.string().max(300) }),
  z.strictObject({ kind: z.literal('knowledgeFile'), id: Id, name: z.string().max(KNOWLEDGE_NAME_MAX_CHARS) }),
  z.strictObject({ kind: z.literal('member'), id: Id, name: z.string().max(200) }),
])
export type AgentChatMessageReference = z.infer<typeof AgentChatMessageReference>

/** AGT-4.2: a file of the chat, as the box shows it while it uploads and is converted. */
export const AgentChatAttachment = z.strictObject({
  id: Id,
  chatId: Id,
  name: z.string().max(AGENT_CHAT_LIMITS.attachmentNameChars),
  contentType: z.string().max(100),
  sizeBytes: z.number().int().min(1),
  status: z.enum(AGENT_CHAT_ATTACHMENT_STATUSES),
  /**
   * Why it is `refused` (`upload_rejected`, `secret_in_attachment`) or `failed` (`timeout`, `too_large`,
   * `convert_error`, `needs_password`, `rights_protected`); null otherwise.
   */
  reason: z.string().max(40).nullable(),
  /** An image's size in pixels, when its header says. */
  width: z.number().int().min(0).nullable(),
  height: z.number().int().min(0).nullable(),
  /** The question that took it (null: none yet). */
  messageId: Id.nullable(),
  createdAt: Timestamp,
  /** DRD-1: what was found while it was read (no text, little text), as a knowledge file's; empty when there is nothing to say. */
  readingReport: z.array(KnowledgeReadingNote).max(KNOWLEDGE_READING_NOTES_MAX),
})
export type AgentChatAttachment = z.infer<typeof AgentChatAttachment>

/** AGT-4.2: a file a sent question carries, as its chip shows it (read it with `specs.agentChats.readAttachment`). */
export const AgentChatMessageAttachment = z.strictObject({
  id: Id,
  name: z.string().max(AGENT_CHAT_LIMITS.attachmentNameChars),
  contentType: z.string().max(100),
  sizeBytes: z.number().int().min(1),
  width: z.number().int().min(0).nullable(),
  height: z.number().int().min(0).nullable(),
  /** DRD-1: what was found while it was read; absent when there is nothing to say. */
  readingReport: z.array(KnowledgeReadingNote).min(1).max(KNOWLEDGE_READING_NOTES_MAX).optional(),
})
export type AgentChatMessageAttachment = z.infer<typeof AgentChatMessageAttachment>

/** GRN-2: a question's id in its card (`q1` … `q8`), and an option's in its question (`a` … `f`). */
const QuestionId = z.string().regex(/^q[1-8]$/)
const OptionId = z.string().regex(/^[a-f]$/)
const questionText = z.string().min(1).max(AGENT_CHAT_LIMITS.questionChars)

/** EAS-2: what stands with a question while Specs in full depth is on; absent on any other. */
const questionAround = {
  /** What it is about, in two or three words. A question that is only about going on has none, and its answer is no decision about the product. */
  topic: z.string().min(1).max(AGENT_CHAT_LIMITS.questionTopicChars).optional(),
  /** Why it is asked: what the sources say or leave open, and what the answer decides. */
  why: z.string().min(1).max(AGENT_CHAT_LIMITS.questionWhyChars).optional(),
  /** About how many questions come after this one, those of its card not counted. */
  more: z.number().int().min(0).max(AGENT_CHAT_LIMITS.questionsMore).optional(),
}

/** An answer to choose. EAS-2: with what speaks for and against it, and the source that says it. */
export const AgentChatQuestionOption = z.strictObject({
  id: OptionId,
  label: z.string().min(1).max(AGENT_CHAT_LIMITS.optionChars),
  pro: z.string().min(1).max(AGENT_CHAT_LIMITS.optionSideChars).optional(),
  con: z.string().min(1).max(AGENT_CHAT_LIMITS.optionSideChars).optional(),
  from: z.string().min(1).max(AGENT_CHAT_LIMITS.optionFromChars).optional(),
})
export type AgentChatQuestionOption = z.infer<typeof AgentChatQuestionOption>

/** GRN-2: one question of a Questions card, as the platform stored it from the agent's `ask_questions`. */
export const AgentChatQuestion = z.discriminatedUnion('kind', [
  z.strictObject({
    id: QuestionId,
    kind: z.literal('choice'),
    text: questionText,
    ...questionAround,
    options: z
      .array(AgentChatQuestionOption)
      .min(AGENT_CHAT_LIMITS.optionsMin)
      .max(AGENT_CHAT_LIMITS.optionsMax),
    /** The option the agent recommends (at most one), or null. */
    recommended: OptionId.nullable(),
    /** The card offers a box for another answer. */
    other: z.boolean(),
    /**
     * GRN-3.1: the recommended option is shown already chosen (a simple question's default answer), so the person
     * changes it only when they disagree. Present only when true; a card stored before it has none.
     */
    preselected: z.literal(true).optional(),
  }),
  z.strictObject({ id: QuestionId, kind: z.literal('text'), text: questionText, ...questionAround }),
])
export type AgentChatQuestion = z.infer<typeof AgentChatQuestion>

/** GRN-2: the questions of one card, in order. */
export const AgentChatQuestions = z.array(AgentChatQuestion).min(1).max(AGENT_CHAT_LIMITS.questionsPerCard)
export type AgentChatQuestions = z.infer<typeof AgentChatQuestions>

const answerText = z
  .string()
  .max(AGENT_CHAT_LIMITS.answerChars * 2)
  .refine((t) => [...t].length <= AGENT_CHAT_LIMITS.answerChars, { message: `must be at most ${AGENT_CHAT_LIMITS.answerChars} characters` })

/**
 * EAS-2: what a person can say to every question instead of answering it: nobody knows (`unknown`), the agent takes its own recommendation
 * (`decide`), or somebody else is asked (`ask`), who gets the question as an assumption to check.
 */
export const AGENT_CHAT_ANSWER_WAYS = ['unknown', 'decide', 'ask'] as const
export type AgentChatAnswerWay = (typeof AGENT_CHAT_ANSWER_WAYS)[number]

/**
 * GRN-2: the person's answer to one question: an option, another answer in the box (`text`, when the question offers
 * one), or the text of a free-text question. A question left out was not answered.
 */
export const AgentChatAnswer = z.strictObject({
  questionId: QuestionId,
  optionId: OptionId.optional(),
  text: answerText.optional(),
  /** EAS-2: in place of an answer. With `ask`, `text` is what the person adds for the one who is asked. */
  as: z.enum(AGENT_CHAT_ANSWER_WAYS).optional(),
  /** EAS-2: with `as: ask`: who is asked. */
  personId: Id.optional(),
  /** EAS-2: with `as: ask`, as the platform stored it: the number of the open point that waits for them (`OP-<number>`). Not read of a request. */
  point: z.number().int().min(1).optional(),
})
export type AgentChatAnswer = z.infer<typeof AgentChatAnswer>

/** GRN-2: the answers to one card (`messageId`: the agent's answer that asked), or `skipped`. */
export const AgentChatAnswers = z.strictObject({
  messageId: Id,
  skipped: z.boolean().default(false),
  /** EAS-2: the person was asked enough: the agent writes now, with what it has. Stands alone, or with answers. */
  enough: z.literal(true).optional(),
  /** EAS-2: other answers to a card that is answered already; the newest answer to a question holds. */
  changed: z.literal(true).optional(),
  answers: z.array(AgentChatAnswer).max(AGENT_CHAT_LIMITS.questionsPerCard).default([]),
  note: z
    .string()
    .max(AGENT_CHAT_LIMITS.noteChars * 2)
    .refine((t) => [...t].length <= AGENT_CHAT_LIMITS.noteChars, { message: `must be at most ${AGENT_CHAT_LIMITS.noteChars} characters` })
    .optional(),
  /** DPH-8: what the person made of the lists of what was taken from pictures and notes: absent for a card without any, and when it was skipped. */
  taken: AgentChatTakenAnswer.optional(),
})
export type AgentChatAnswers = z.infer<typeof AgentChatAnswers>

/**
 * AGT-2.4: what one answer changed in one document: the suggestions and comment threads its turn made there through the
 * Specs tools (and the suggestions a document it proposed got when the person pressed **Create**), for the list under
 * the answer. Counted from the suggestions and comments that name the answer (`sourceRef.agentChatMessageId`), whatever
 * became of them since.
 */
export const AgentChatTurnChange = z.strictObject({
  documentId: Id,
  /** The spec, its slug and name, for the link; null for a project document (product, steering, system design). */
  specSlug: z.string().max(200).nullable(),
  specName: z.string().max(200).nullable(),
  kind: SpecDocumentKindSchema,
  /** A project document's name (its file); null for a spec's document. */
  name: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(),
  title: z.string().max(200),
  suggestions: z.number().int().min(0),
  comments: z.number().int().min(0),
  /** The first comment thread the answer started there (where the link goes when it made no suggestion there). */
  threadId: Id.nullable(),
})
export type AgentChatTurnChange = z.infer<typeof AgentChatTurnChange>

/** AGT-3: a skill of a message (SSK-1's project skill), as it is named now. */
export const AgentChatMessageSkill = z.strictObject({
  id: Id,
  /** Its name (its folder in a repository, `.nexgile/skills/<name>/SKILL.md`). */
  name: z.string().max(64),
  title: z.string().max(200),
  /** Deleted since the message used it (its page is gone). */
  deleted: z.boolean(),
})
export type AgentChatMessageSkill = z.infer<typeof AgentChatMessageSkill>

export const AgentChatMessage = z.strictObject({
  id: Id,
  chatId: Id,
  role: z.enum(AGENT_CHAT_MESSAGE_ROLES),
  /** The text; an answer's markers that became citations stay in it (`citations[].marker`), others were removed. */
  text: z.string().max(AGENT_CHAT_LIMITS.textChars),
  status: z.enum(AGENT_CHAT_MESSAGE_STATUSES),
  errorCode: z.enum(AGENT_CHAT_ERROR_CODES).nullable(),
  /** Bumped on every text delta of a streaming answer (the `Last-Event-ID` of the stream is `<messageId>:<seq>`). */
  seq: z.number().int().min(0),
  citations: z.array(AgentChatCitation).max(AGENT_CHAT_LIMITS.citationsPerMessage),
  proposals: z.array(AgentChatProposal).max(AGENT_CHAT_LIMITS.proposalsPerMessage),
  /** The answer was made without the Specs MCP tools (from the documents in the prompt only). */
  toolsUnreachable: z.boolean(),
  /**
   * AGT-1: a question's context as the platform took it (null: asked without one). Absent on answers and on questions
   * asked before AGT-1.
   */
  context: AgentChatMessageContext.nullable().optional(),
  /** AGT-4: what a question pointed the agent at, as its chips show it. Absent on answers and on questions without any. */
  references: z.array(AgentChatMessageReference).max(AGENT_CHAT_LIMITS.referencesPerMessage).optional(),
  /** GRN-2: an answer's Questions card (absent when it asked nothing). */
  questions: AgentChatQuestions.optional(),
  /** DPH-8: what the answer took from pictures and notes, before it writes (absent when it showed no such list). */
  taken: AgentChatTaken.optional(),
  /** GRN-2: a person's message that answered or skipped a card: the answers as given (absent on any other). */
  answers: AgentChatAnswers.optional(),
  /**
   * AGT-2.4: the documents the answer suggested or commented in, the first changed first (deleted documents and specs
   * left out). Absent on questions and on answers that changed no document.
   */
  changes: z.array(AgentChatTurnChange).max(AGENT_CHAT_LIMITS.changedDocuments).optional(),
  /** AGT-4.2: the files a question carries. Absent on answers and on questions without any. */
  attachments: z.array(AgentChatMessageAttachment).max(AGENT_CHAT_LIMITS.attachmentsPerMessage).optional(),
  /**
   * AGT-3: the skill a question chose; on an answer, the skills that reached the agent: the chosen one once the turn
   * started with it, then each skill the agent read with `read_skill`, in order.
   * Absent when there is none. A skill deleted since says so; one purged since is left out.
   */
  skills: z.array(AgentChatMessageSkill).max(AGENT_CHAT_LIMITS.skillsPerMessage).optional(),
  costUsd: z.number().min(0).nullable(),
  model: z.string().max(100).nullable(),
  /**
   * AGT-7: the model the chat names was no longer offered or allowed when this answer's turn started, so the default
   * made it. Absent otherwise (and on questions).
   */
  modelFallback: z.literal(true).optional(),
  /** TIM-2: how the answer came to its model, when a word stood for it (absent: a named model, the default, or an answer from before the words). */
  answerModel: AnswerModel.optional(),
  /**
   * BRN-4: the project's repositories this answer did not read, because the organisation lets the agent read only the
   * repositories the person can open on GitHub (with why). Absent when it read every one (and on questions).
   */
  repositoriesNotRead: z.array(RepositoryNotRead).max(1000).optional(),
  /**
   * RPO-5.1: an answer of a project with repositories that are opened on demand: how many were in the agent's folder,
   * how many it could open, and the ones it opened. Absent for a project without any (and on questions).
   */
  codeRead: AgentChatCodeRead.optional(),
  /** LIV-1: the agent's to-do list as it is now, or as it was when the answer ended. Absent when it made none (and on questions). */
  todo: AgentChatTodo.optional(),
  /** LIV-1: how many steps the answer took so far, also the ones that are not kept (`AGENT_CHAT_STEP_LIMITS.steps`). Absent for none. */
  stepCount: z.number().int().min(1).optional(),
  /** QAL-1: how many of the steps that are kept did not work, so that the line of an answer says it before anybody opens it. Absent for none. */
  failedSteps: z.number().int().min(1).max(AGENT_CHAT_STEP_LIMITS.steps).optional(),
  /**
   * QAL-1: a finished answer that tried to write something in the project (a suggestion, a proposal, a comment), this many times, and
   * not one of them worked: whatever its words say, nothing of it is there. Absent for any other answer.
   */
  nothingWritten: z.number().int().min(1).max(AGENT_CHAT_STEP_LIMITS.steps).optional(),
  /**
   * QAL-1: a finished answer that wrote something, and whose last tries to write did not work, this many of them: what they were to write
   * may be missing. A try that failed and was made again with success is none of them. Absent for any other answer.
   */
  lastWritesFailed: z.number().int().min(1).max(AGENT_CHAT_STEP_LIMITS.steps).optional(),
  /** QAL-1: a question that a button for something long sent (`task` of the send), so that asking it again asks the same. Absent for any other. */
  task: z.enum(AGENT_CHAT_TASKS).optional(),
  /** LIV-3: the helpers of the answer as they are now, in the order they were asked. Absent for none (and on questions). */
  helpers: z.array(AgentChatHelper).max(AGENT_CHAT_HELPER_LIMITS.perAnswer).optional(),
  /** TIM-1: an answer that writes, over several parts when it needs them: how far it is, or how it ended. Absent for any other answer. */
  work: AgentChatWork.optional(),
  /** DPH-5: how the second agent's look at the requirements of the answer stands. Absent for an answer that wrote none. */
  depth: DepthCheck.optional(),
  /** NXT-2: the answer comes from several models that judge each other: how that stands. The whole is in `specs.severalAnswers.get`. */
  several: SeveralAnswersLine.optional(),
  /** TRC-8: the knowledge files of which the answer read some chapters and not others. Absent when there is none (and on questions). */
  knowledgeRead: z.array(KnowledgeRead).max(KNOWLEDGE_READ_FILES_MAX).optional(),
  /** SRC-15: how many knowledge files the answer did not get because of their labels. */
  keptFiles: z.number().int().min(1).optional(),
  /**
   * LIV-6: the question and the answer with which a chat begins that goes on from another one: the answer is the summary of that
   * chat. Asked for again after it failed, there are more of them: the last one counts. Absent on any other message.
   */
  summary: z.literal(true).optional(),
  /** LIV-6: when the person last corrected the summary. Absent when they did not. */
  editedAt: Timestamp.optional(),
  /** KNW-3: how many pages the answer read that only its person sees now (their private area). Absent for none (and on questions). */
  privateFiles: z.number().int().min(1).optional(),
  /**
   * GRN-7: a question sent with **Plan first**, and the answer to it: that turn read only. Absent on any other message
   * (the answers to a plan's card are not: their turn may write).
   */
  planOnly: z.literal(true).optional(),
  /** AGT-9: on a person's message sent while an answer streamed, how it was to reach the agent. Absent on any other. */
  delivery: z.enum(AGENT_CHAT_DELIVERIES).optional(),
  /** AGT-9: a steer the agent read in that answer's turn. Absent otherwise. */
  steeredInto: Id.optional(),
  /** AGT-9: when a message sent while an answer streamed was sent (`createdAt` is when its turn started). */
  queuedAt: Timestamp.optional(),
  createdAt: Timestamp,
  finishedAt: Timestamp.nullable(),
})
export type AgentChatMessage = z.infer<typeof AgentChatMessage>

/**
 * AUTO-1: the automation whose `agent_prompt` run started the chat (its run-as person owns it). `runId` is null once the
 * run was deleted (after 90 days). Null for a chat a person started, and once the automation was deleted.
 */
export const AgentChatAutomation = z.strictObject({ id: Id, name: z.string().max(200), runId: Id.nullable() })
export type AgentChatAutomation = z.infer<typeof AgentChatAutomation>

/** AGT-7: a model of a shared AI connection, as a chat names it (`agentModels.list` gives the ones it may name). */
export const AgentChatModelChoice = z.strictObject({
  /** The shared connection's slug (the organisation's AI settings; its runner calls it `org-<slug>`). */
  connection: AiConnectionSlug,
  model: AiModelId,
})
export type AgentChatModelChoice = z.infer<typeof AgentChatModelChoice>

export const AgentChat = z.strictObject({
  id: Id,
  projectId: Id,
  /** The start of the first question; '' until there is one. An automation's chat: the automation's name. */
  title: z.string().max(AGENT_CHAT_LIMITS.titleChars),
  /** The target the chat was started on (null: none). */
  context: AgentChatContext.nullable(),
  automation: AgentChatAutomation.nullable(),
  messageCount: z.number().int().min(0),
  /** True while an answer streams. */
  streaming: z.boolean(),
  /** GRN-2: the chat's last message is a Questions card nobody answered or skipped yet. */
  needsInput: z.boolean(),
  /** AGT-5: an answer finished (done or failed) since the person last read the chat (`read`, or a question they sent). */
  unread: z.boolean(),
  /** AGT-5: when the person pinned it (the list shows pinned chats first), or null. */
  pinnedAt: Timestamp.nullable(),
  /** AGT-5: when the person archived it (the list leaves it out unless `archived` asks for it), or null. */
  archivedAt: Timestamp.nullable(),
  /** AGT-7: the model the chat's answers use, or null for the default. */
  model: AgentChatModelChoice.nullable(),
  /** TIM-2: Recommended, Strong or Quick, as its person chose it: the word is kept, never the model behind it. Null or absent: nobody chose, which works as Recommended. */
  modelWord: ModelWordChoice.nullable().optional(),
  createdAt: Timestamp,
  /** The last question or answer (renaming, pinning and archiving leave it). */
  updatedAt: Timestamp,
})
export type AgentChat = z.infer<typeof AgentChat>

export const AgentChatDetail = z.strictObject({
  chat: AgentChat,
  /** Every message of the chat, oldest first (at most `messagesPerChat`). */
  messages: z.array(AgentChatMessage).max(AGENT_CHAT_LIMITS.messagesPerChat),
})
export type AgentChatDetail = z.infer<typeof AgentChatDetail>

/** LIV-6: another chat of the same person: the one that a chat goes on from, or the one that went on from it. */
export const AgentChatLink = z.strictObject({ id: Id, title: z.string().max(AGENT_CHAT_LIMITS.titleChars) })
export type AgentChatLink = z.infer<typeof AgentChatLink>

/** LIV-6: how much of a chat its agent still knows, worked out as the prompt of the next answer is made. */
export const AgentChatMemory = z.strictObject({
  /** How much of what the agent can hold of a conversation is taken, in percent; 100 once older messages no longer fit. */
  usedPercent: z.number().int().min(0).max(100),
  /** How much of the conversation it gets with the next question, in percent; 100 only while it gets everything. */
  knownPercent: z.number().int().min(0).max(100),
  /** The first message it gets, once the ones before it no longer fit; null while it gets everything. */
  firstKnownMessageId: Id.nullable(),
  /** The panel offers to go on in a new chat: the chat is `goOnPercent` full, and its person did not answer that offer yet. */
  offer: z.boolean(),
  /** The chat it goes on from; null for none, and for one that was deleted since. */
  continuedFrom: AgentChatLink.nullable(),
  /** The newest chat that goes on from it; null for none. */
  continuedIn: AgentChatLink.nullable(),
})
export type AgentChatMemory = z.infer<typeof AgentChatMemory>

/** LIV-6: the summary with which a chat begins, as its person corrects it: Markdown with the markers of its links. */
export const CorrectAgentChatSummaryBody = z.strictObject({
  text: z
    .string()
    .max(AGENT_CHAT_LIMITS.summaryChars)
    .refine((t) => t.trim().length > 0, { message: 'must not be empty' }),
})
export type CorrectAgentChatSummaryBody = z.infer<typeof CorrectAgentChatSummaryBody>

/** AGT-5: which chats the list holds: without the archived ones (the default), with them, or only them. */
export const AGENT_CHAT_ARCHIVED_FILTERS = ['exclude', 'include', 'only'] as const
export type AgentChatArchivedFilter = (typeof AGENT_CHAT_ARCHIVED_FILTERS)[number]

export const AgentChatsQuery = z.strictObject({
  /** Only chats started on this document (the editor's panel). */
  documentId: Id.optional(),
  /** AGT-5: archived chats are left out unless asked for. */
  archived: z.enum(AGENT_CHAT_ARCHIVED_FILTERS).default('exclude'),
  limit: z.coerce.number().int().min(1).max(AGENT_CHAT_LIMITS.listMax).default(30),
  cursor: z.string().min(1).max(512).optional(),
})

/** AGT-5: a chat's title as the person writes it: one line once its line breaks are spaces, 1 to 200 characters. */
const ChatTitle = z
  .string()
  .max(AGENT_CHAT_LIMITS.titleChars * 2)
  .refine((t) => t.trim().length > 0, { message: 'must not be empty' })
  .refine((t) => [...t.trim()].length <= AGENT_CHAT_LIMITS.titleChars, { message: `must be at most ${AGENT_CHAT_LIMITS.titleChars} characters` })

/** TIM-2: a chat has a word or a named model, never both. */
const oneWayToChoose = (b: { model?: unknown; modelWord?: unknown }): boolean => !b.model || !b.modelWord
const ONE_WAY_TO_CHOOSE = { message: 'a chat has a word or a named model, not both', path: ['modelWord'] }

/**
 * AGT-5: Rename, Pin and Archive of the chat's menu, one or more at once. Archiving unpins; pinning an archived chat
 * brings it back from the archive. `pinned: true` with `archived: true` is refused (400).
 */
export const UpdateAgentChatBody = z
  .strictObject({
    title: ChatTitle.optional(),
    pinned: z.boolean().optional(),
    archived: z.boolean().optional(),
    /** AGT-7: the model of the chat's next answers (null: the default). */
    model: AgentChatModelChoice.nullable().optional(),
    /** TIM-2: the word for the next answers, in place of a named model. */
    modelWord: ModelWordChoice.nullable().optional(),
    /** LIV-6: the person does not want to go on in a new chat: the offer is not made again in this one. */
    goOnDeclined: z.literal(true).optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: 'names nothing to change' })
  .refine((b) => !(b.pinned === true && b.archived === true), { message: 'a chat cannot be pinned and archived at once', path: ['pinned'] })
  .refine(oneWayToChoose, ONE_WAY_TO_CHOOSE)
export type UpdateAgentChatBody = z.infer<typeof UpdateAgentChatBody>

export const CreateAgentChatBody = z
  .strictObject({
    context: z.union([AgentChatContext, LegacyAgentChatContext]).optional(),
    /** AGT-7: the model of the chat's answers (absent or null: the default). */
    model: AgentChatModelChoice.nullable().optional(),
    /** TIM-2: the word for the chat's answers, in place of a named model. */
    modelWord: ModelWordChoice.nullable().optional(),
  })
  .refine(oneWayToChoose, ONE_WAY_TO_CHOOSE)
export type CreateAgentChatBody = z.infer<typeof CreateAgentChatBody>

export const SendAgentChatMessageBody = z
  .strictObject({
    /** The question; absent with `answers` (the platform writes the answers as the message). */
    text: z
      .string()
      .max(AGENT_CHAT_LIMITS.messageChars * 2)
      .refine((t) => t.trim().length > 0, { message: 'must not be empty' })
      .refine((t) => [...t].length <= AGENT_CHAT_LIMITS.messageChars, { message: `must be at most ${AGENT_CHAT_LIMITS.messageChars} characters` })
      .optional(),
    /** AGT-1: what this question is about; absent: the chat's own context; null: none (the person removed the chip). */
    context: AgentChatMessageContext.nullable().optional(),
    /** AGT-4: the items the question points the agent at (the same one twice counts once); their passages `passageBytes` in all. */
    references: z
      .array(AgentChatReference)
      .max(AGENT_CHAT_LIMITS.referencesPerMessage)
      .refine((refs) => refs.reduce((n, r) => n + (r.kind === 'document' && r.passage ? utf8Bytes(r.passage) : 0), 0) <= AGENT_CHAT_LIMITS.passageBytes, {
        message: `the passages must be at most ${AGENT_CHAT_LIMITS.passageBytes} bytes in all`,
      })
      .optional(),
    /** AGT-4.2: ready files of this chat that no question took yet (`createAttachment`), each once. */
    attachmentIds: z
      .array(Id)
      .max(AGENT_CHAT_LIMITS.attachmentsPerMessage)
      .refine((ids) => new Set(ids).size === ids.length, { message: 'must not name a file twice' })
      .optional(),
    /** GRN-2: the answers to the chat's open Questions card, or its skip (with no text, no references and no files). */
    answers: AgentChatAnswers.optional(),
    /** AGT-3: a skill of the chat's project whose instructions the turn follows (the "/" menu). */
    skillId: Id.optional(),
    /**
     * GRN-7: **Plan first**: the question's turn reads only (its token holds `specs:read`, whatever the skill), and its
     * answer ends with options and a question card. The answers to that card run a turn that may write. With a question
     * only (not with answers, not a steer); 403 `feature_disabled` while `specs.agent_plan_first` is off.
     */
    planOnly: z.boolean().optional(),
    /** The request of a button for something long, sent as that button wrote it (words may follow it); not with answers, not a steer. */
    task: z.enum(AGENT_CHAT_TASKS).optional(),
    /**
     * AGT-9: while an answer streams, `queue` (wait for it) or `steer` (into it; text only). Absent: 409
     * `turn_in_progress` while one streams. Nothing streaming: the question starts as usual.
     */
    delivery: z.enum(AGENT_CHAT_DELIVERIES).optional(),
    /** NXT-2: these models answer, each alone, and then judge each other (`specs.severalAnswers.offer` lists them). With a question only; 409 `turn_in_progress` while an answer streams. */
    several: z.strictObject({ models: z.array(AgentChatModelChoice).min(SEVERAL_ANSWERS_MODELS.least).max(SEVERAL_ANSWERS_MODELS.most) }).optional(),
  })
  .superRefine((body, ctx) => {
    if (body.several !== undefined) {
      for (const key of ['answers', 'skillId', 'planOnly', 'task', 'delivery'] as const) {
        if (body[key] !== undefined && body[key] !== false) ctx.addIssue({ code: 'custom', path: [key], message: 'several models answer a question only' })
      }
    }
    if ((body.text === undefined) === (body.answers === undefined)) ctx.addIssue({ code: 'custom', path: ['text'], message: 'send either text or answers' })
    if (body.answers !== undefined && body.references !== undefined) ctx.addIssue({ code: 'custom', path: ['references'], message: 'send references with a question, not with answers' })
    if (body.answers !== undefined && body.attachmentIds !== undefined) ctx.addIssue({ code: 'custom', path: ['attachmentIds'], message: 'send files with a question, not with answers' })
    if (body.answers !== undefined && body.skillId !== undefined) ctx.addIssue({ code: 'custom', path: ['skillId'], message: 'choose a skill with a question, not with answers' })
    if (body.answers !== undefined && body.delivery !== undefined) ctx.addIssue({ code: 'custom', path: ['delivery'], message: 'answers go to their card, not into an answer that streams' })
    if (body.answers !== undefined && body.planOnly === true) ctx.addIssue({ code: 'custom', path: ['planOnly'], message: 'plan with a question, not with answers' })
    if (body.answers !== undefined && body.task !== undefined) ctx.addIssue({ code: 'custom', path: ['task'], message: 'send a task with a question, not with answers' })
    if (body.delivery === 'steer') {
      // GRN-7: nor Plan first (a steer goes into a turn that runs); `planOnly: false` asks for no plan, so it may come
      for (const key of ['context', 'references', 'attachmentIds', 'skillId', 'planOnly', 'task'] as const) {
        if (body[key] !== undefined && body[key] !== false) ctx.addIssue({ code: 'custom', path: [key], message: 'a steer is text only' })
      }
    }
  })
export type SendAgentChatMessageBody = z.infer<typeof SendAgentChatMessageBody>

/** TIM-4: other words for a question whose answer waits in line for a workspace. `was`: the words that the person changed; 409 `conflict` when they are others by now. */
export const ChangeWaitingAgentChatMessageBody = z.strictObject({
  text: z
    .string()
    .max(AGENT_CHAT_LIMITS.messageChars * 2)
    .refine((t) => t.trim().length > 0, { message: 'must not be empty' })
    .refine((t) => [...t].length <= AGENT_CHAT_LIMITS.messageChars, { message: `must be at most ${AGENT_CHAT_LIMITS.messageChars} characters` }),
  was: z.string().max(AGENT_CHAT_LIMITS.textChars * 2),
})

/** AGT-4.2: one file to attach, as its upload will carry it (PLT-17 checks the bytes against it). */
export const CreateAgentChatAttachmentBody = z.strictObject({
  name: NewAttachmentName,
  /** One of `AGENT_CHAT_ATTACHMENT_TYPES` (415 `unsupported_media_type` otherwise). */
  contentType: AttachmentMediaType,
  /** At most `attachmentMaxBytes`; a larger size is 413 `payload_too_large` with `details.maxBytes`. */
  sizeBytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  sha256: Sha256Hex,
})
export type CreateAgentChatAttachmentBody = z.infer<typeof CreateAgentChatAttachmentBody>

/** AGT-4.2: the attachment (`uploading`) and PLT-17's signed `PUT`; after the PUT the box calls PLT-17's `objects.complete`. */
export const AgentChatAttachmentUpload = z.strictObject({
  attachment: AgentChatAttachment,
  upload: z.strictObject({
    url: z.string().max(8192),
    method: z.literal('PUT'),
    headers: z.record(z.string().max(64), z.string().max(1024)),
    expiresAt: Timestamp,
  }),
  objectId: Id,
})
export type AgentChatAttachmentUpload = z.infer<typeof AgentChatAttachmentUpload>

export const SentAgentChatMessage = z.strictObject({
  /** The agent's answer, streaming (AGT-9: for a message that waits or steers, the answer that streams now). */
  messageId: Id,
  question: AgentChatMessage,
  answer: AgentChatMessage,
  /** AGT-9: what the send did (absent before AGT-9 clients asked: `started`). */
  delivered: z.enum(AGENT_CHAT_DELIVERED).optional(),
  /** How many messages the chat has with these: more than a page shows, when the person asked on another device meanwhile (absent from an older server). */
  messageCount: z.number().int().min(0).optional(),
})
export type SentAgentChatMessage = z.infer<typeof SentAgentChatMessage>

export const CanceledAgentChatTurn = z.strictObject({
  /** False when no answer was streaming. */
  canceled: z.boolean(),
  message: AgentChatMessage.nullable(),
})

/** A name that a person gives on the card of a new change: one line, and nothing that turns the direction of the text around it. */
const agreedName = (max: number) =>
  z.string().trim().min(1).max(max).refine((v) => !/\p{Cc}/u.test(v), { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

export const ApplyAgentChatProposalBody = z.strictObject({
  proposalId: ProposalId,
  /** AGT-2: the person confirmed a `move` or `delete` in the dialog naming the item (409 `confirmation_required` without it). */
  confirm: z.literal(true).optional(),
  /**
   * TRC-9: the card's text rests on restricted sources (409 `confirmation_required` with `details.reason` `restricted_sources`): the
   * `mark` that the person was told of, for Send anyway;
   */
  acceptRestricted: AcceptRestricted,
  /** or Leave out: the card is not carried out, and the agent of the chat does not get these files any more. */
  leaveOutRestricted: z.literal(true).optional(),
  /** HLP-2: what the person changed on the card of a new change before they agreed; the card then says it (422 on any other card). */
  change: z
    .strictObject({
      title: agreedName(200),
      specType: SpecTypeSchema,
      /** Of a feature; a bug report has its own. */
      flow: SpecFlowSchema.nullable(),
      /** Names from the top; null: in no folder. */
      folder: z.array(agreedName(SPEC_CONTENTS_LIMITS.nameChars)).min(1).max(SPEC_CONTENTS_LIMITS.depth).nullable(),
      template: z.enum(SPEC_STARTER_TEMPLATES).nullable(),
    })
    .optional(),
  /**
   * BIG-2: the whole page as the person changed it in the preview (`specs.pagesToTake.get`); without it the page gets the agent's text. 422
   * for any other card, for a text with nothing in it, and while `specs.full_depth` is off.
   */
  text: z.string().max(AGENT_CHAT_LIMITS.pageTextChars).optional(),
})
export type ApplyAgentChatProposalBody = z.infer<typeof ApplyAgentChatProposalBody>

export const TakeBackAgentChatProposalBody = z.strictObject({ proposalId: ProposalId })
export type TakeBackAgentChatProposalBody = z.infer<typeof TakeBackAgentChatProposalBody>

export const AppliedAgentChatProposal = z.strictObject({ message: AgentChatMessage, proposal: AgentChatProposal })
export type AppliedAgentChatProposal = z.infer<typeof AppliedAgentChatProposal>

/** The events of `specs.agentChats.events` (each `data:` is one JSON object). */
export const AgentChatDeltaEvent = z.strictObject({
  messageId: Id,
  seq: z.number().int().min(0),
  /** Where `text` starts in the answer (0 after a reconnect: the whole text so far). */
  offset: z.number().int().min(0),
  text: z.string().max(AGENT_CHAT_LIMITS.textChars),
  /** RPO-5.1: what the answer read of the code so far, when that changed (the text may then be ''). */
  codeRead: AgentChatCodeRead.optional(),
  /** TIM-1: how the work of a longer answer stands, and all of its cards, each when it changed. */
  work: AgentChatWork.optional(),
  proposals: z.array(AgentChatProposal).max(AGENT_CHAT_LIMITS.proposalsPerMessage).optional(),
})
export type AgentChatDeltaEvent = z.infer<typeof AgentChatDeltaEvent>
export const AgentChatDoneEvent = z.strictObject({ message: AgentChatMessage })
export type AgentChatDoneEvent = z.infer<typeof AgentChatDoneEvent>

/** EDT-1: what a chat's agent changed in one document, for the Agent changes box. */
export const AgentChatChangedDocument = z.strictObject({
  documentId: Id,
  /** The spec, its slug and name, for the link; null for a project document (product, steering, system design). */
  specId: Id.nullable(),
  specSlug: z.string().max(200).nullable(),
  specName: z.string().max(200).nullable(),
  kind: SpecDocumentKindSchema,
  /** A project document's name (its file); null for a spec's document. */
  name: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(),
  title: z.string().max(200),
  /** Approved (SPC-07): a decision there may be refused with `document_locked`. */
  locked: z.boolean(),
  /** The chat's suggestions in the document by status. */
  suggestions: z.strictObject({
    pending: z.number().int().min(0),
    accepted: z.number().int().min(0),
    rejected: z.number().int().min(0),
    withdrawn: z.number().int().min(0),
    outdated: z.number().int().min(0),
  }),
  /**
   * LIV-5: the pending ones by what they do to the text: `adds` only bring something new ("+3"), `takes` delete or replace what is
   * there ("−1"). Together they are the pending ones.
   */
  adds: z.number().int().min(0),
  takes: z.number().int().min(0),
  /** The comments the chat's agent wrote in the document (deleted ones not counted). */
  comments: z.number().int().min(0),
  firstChangeAt: Timestamp,
  lastChangeAt: Timestamp,
})
export type AgentChatChangedDocument = z.infer<typeof AgentChatChangedDocument>

export const AgentChatChanges = z.strictObject({
  chatId: Id,
  /** The documents the chat changed, the first changed first; deleted documents and specs are left out. */
  documents: z.array(AgentChatChangedDocument).max(AGENT_CHAT_LIMITS.changedDocuments),
  /** More documents than listed. */
  truncated: z.boolean(),
  /** Whether the person's role in the project may accept and reject suggestions (`specs.suggestion.decide`). */
  canDecide: z.boolean(),
})
export type AgentChatChanges = z.infer<typeof AgentChatChanges>

/** Accept or reject the chat's pending suggestions, in these documents or in every document it changed. */
export const DecideAgentChatChangesBody = z.strictObject({
  decision: z.enum(['accept', 'reject']),
  documentIds: z.array(Id).min(1).max(AGENT_CHAT_LIMITS.changedDocuments).optional(),
  /** When the person was asked. What the agent suggested after it stays as it is: nobody has read it. */
  until: Timestamp.optional(),
})
export type DecideAgentChatChangesBody = z.input<typeof DecideAgentChatChangesBody>

/**
 * Why nothing was decided in a document: `forbidden` (the person's role cannot decide there), `document_locked` (an
 * approved document), `not_found` (not a document the chat changed, or deleted meanwhile), `unavailable` (the change
 * could not be stored; every suggestion there is still pending).
 */
export const AGENT_CHAT_DECIDE_CODES = ['forbidden', 'document_locked', 'not_found', 'unavailable'] as const
export type AgentChatDecideCode = (typeof AGENT_CHAT_DECIDE_CODES)[number]

export const AgentChatDocumentDecision = z.strictObject({
  documentId: Id,
  outcome: z.enum(['decided', 'refused', 'failed']),
  code: z.enum(AGENT_CHAT_DECIDE_CODES).nullable(),
  /** The suggestions decided, and the ones left as they were with why (SPC-04's bulk decision). */
  decided: z.array(Id).max(SUGGESTION_LIMITS.bulkMax),
  skipped: z.array(z.strictObject({ id: Id, reason: z.enum(BULK_SKIP_REASONS) })).max(SUGGESTION_LIMITS.bulkMax),
})
export type AgentChatDocumentDecision = z.infer<typeof AgentChatDocumentDecision>

export const DecideAgentChatChangesResult = z.strictObject({
  decision: z.enum(['accept', 'reject']),
  /** One entry per document with pending suggestions of the chat (or named in `documentIds`), in the list's order. */
  documents: z.array(AgentChatDocumentDecision).max(AGENT_CHAT_LIMITS.changedDocuments),
})
export type DecideAgentChatChangesResult = z.infer<typeof DecideAgentChatChangesResult>

/**
 * AGT-6: one message of a chat shared on a work item, as it was when it was shared: its text (an answer's citation
 * markers stay, with `citations`), the skills it used by title, and a Questions card's questions or the answers to
 * one. Streaming messages are left out.
 */
export const SharedAgentChatMessage = z.strictObject({
  role: z.enum(AGENT_CHAT_MESSAGE_ROLES),
  text: z.string().max(AGENT_CHAT_LIMITS.textChars),
  status: z.enum(['done', 'failed', 'canceled']),
  citations: z.array(AgentChatCitation).max(AGENT_CHAT_LIMITS.citationsPerMessage),
  skills: z.array(z.string().max(200)).max(AGENT_CHAT_LIMITS.skillsPerMessage),
  /** An answer's Questions card (GRN-2): each question with its options (none: a free-text question). */
  questions: z
    .array(z.strictObject({ text: z.string().max(AGENT_CHAT_LIMITS.questionChars * 2), options: z.array(z.string().max(AGENT_CHAT_LIMITS.optionChars * 2)).max(AGENT_CHAT_LIMITS.optionsMax) }))
    .max(AGENT_CHAT_LIMITS.questionsPerCard)
    .optional(),
  /** A person's answers to a card: each question with the option or text given, or skipped, and the note. */
  answers: z
    .strictObject({
      skipped: z.boolean(),
      items: z.array(z.strictObject({ question: z.string().max(AGENT_CHAT_LIMITS.questionChars * 2), answer: z.string().max(AGENT_CHAT_LIMITS.answerChars * 2) })).max(AGENT_CHAT_LIMITS.questionsPerCard),
      note: z.string().max(AGENT_CHAT_LIMITS.noteChars * 2).nullable(),
    })
    .optional(),
  /** LIV-1: an answer's to-do list, how many steps it took, and the first of them, named and linked for whoever reads the copy. */
  todo: AgentChatTodo.optional(),
  stepCount: z.number().int().min(1).optional(),
  steps: z.array(AgentChatStep).max(AGENT_CHAT_STEP_LIMITS.steps).optional(),
  /** LIV-3: the answer's helpers. */
  helpers: z.array(SharedAgentChatHelper).max(AGENT_CHAT_HELPER_LIMITS.perAnswer).optional(),
  /** LIV-6: it is the summary of the chat that this one goes on from. */
  summary: z.literal(true).optional(),
  createdAt: Timestamp,
})
export type SharedAgentChatMessage = z.infer<typeof SharedAgentChatMessage>

/**
 * AGT-6: a chat its owner shared on a work item: a read-only copy that everyone who may open the item reads, until the
 * owner unshares it (or the item's project Admins and Owners remove it). The copy is the project's: it stays when the
 * chat is deleted and is not part of the owner's personal export.
 */
export const SharedAgentChatSummary = z.strictObject({
  id: Id,
  /** The chat it copies (only its owner can open the chat itself). */
  chatId: Id,
  item: z.strictObject({ id: Id, key: z.string().max(40), title: z.string().max(WORK_ITEM_LIMITS.titleChars * 4) }),
  title: z.string().max(AGENT_CHAT_LIMITS.titleChars),
  messageCount: z.number().int().min(0).max(AGENT_CHAT_LIMITS.messagesPerChat),
  /** Who shared it; null once their account was deleted. */
  sharedBy: Id.nullable(),
  sharedByName: z.string().max(200).nullable(),
  /** When it was shared, or shared again (which takes a new copy). */
  sharedAt: Timestamp,
  /** The reader may unshare it: they shared it, or they manage the project. */
  canUnshare: z.boolean(),
})
export type SharedAgentChatSummary = z.infer<typeof SharedAgentChatSummary>

export const SharedAgentChat = SharedAgentChatSummary.extend({
  messages: z.array(SharedAgentChatMessage).max(AGENT_CHAT_LIMITS.messagesPerChat),
})
export type SharedAgentChat = z.infer<typeof SharedAgentChat>

/** AGT-6: share a chat on a work item of its project, by the item's key (NEX-12) or id. */
export const ShareAgentChatBody = z.strictObject({
  item: WorkItemRef,
  /** TRC-9: the `mark` of the restricted sources that the person was told of (409 `confirmation_required`, `details.reason` `restricted_sources`). */
  acceptRestricted: AcceptRestricted,
})
export type ShareAgentChatBody = z.infer<typeof ShareAgentChatBody>

export const SharedAgentChatList = z.strictObject({ items: z.array(SharedAgentChatSummary).max(AGENT_CHAT_LIMITS.sharedChatsPerItem * 50) })
export type SharedAgentChatList = z.infer<typeof SharedAgentChatList>

/** AGT-7: one model a chat may name, with its connection's name. */
export const AgentModelOption = z.strictObject({
  connection: AiConnectionSlug,
  connectionName: z.string().max(100),
  model: AiModelId,
  /** DPH-8: whether it can look at a picture; absent when nobody knows. */
  seesPictures: z.boolean().optional(),
})
export type AgentModelOption = z.infer<typeof AgentModelOption>

/** AGT-7: what the project's agent may answer with. */
export const AgentModels = z.strictObject({
  /**
   * The default: the organisation's default shared connection and the model it answers with (its default model when
   * allowed, else its first allowed one; null when none of its models is listed or allowed, and the runner picks).
   * Null when there is no default connection that reaches the project's agent.
   */
  default: z.strictObject({ connection: AiConnectionSlug, connectionName: z.string().max(100), model: AiModelId.nullable(), seesPictures: z.boolean().optional() }).nullable(),
  /** Every model a chat may name, by connection name then in the connection's order (at most 50 connections × 100). */
  models: z.array(AgentModelOption).max(5000),
})
export type AgentModels = z.infer<typeof AgentModels>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const HelperParams = z.strictObject({ orgId: Id, chatId: Id, messageId: Id, helperId: AgentChatHelperId })
const ChatParams = z.strictObject({ orgId: Id, chatId: Id })
const ItemShareListParams = z.strictObject({ orgId: Id, key: WorkItemRef })
const ItemShareParams = z.strictObject({ orgId: Id, key: WorkItemRef, shareId: Id })
const AttachmentParams = z.strictObject({ orgId: Id, chatId: Id, attachmentId: Id })
const AttachmentPageParams = AttachmentParams.extend({ page: z.coerce.number().int().min(1).max(99_999) })
const AttachmentAnswer = z.strictObject({ attachment: AgentChatAttachment })

export const SPECS_AGENT_CHAT_ROUTES = {
  'specs.agentChats.list': defineRoute({
    id: 'specs.agentChats.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/agent-chats',
    params: ProjectParams,
    query: AgentChatsQuery,
    response: Page(AgentChat),
    auth: 'session',
    scope: 'org',
  }),
  /** AGT-7: the models a chat of the project may name (anyone who may ask). */
  'specs.agentModels.list': defineRoute({
    id: 'specs.agentModels.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/agent-models',
    params: ProjectParams,
    response: AgentModels,
    auth: 'session',
    scope: 'org',
  }),
  'specs.agentChats.create': defineRoute({
    id: 'specs.agentChats.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/agent-chats',
    params: ProjectParams,
    body: CreateAgentChatBody,
    response: z.strictObject({ chat: AgentChat }),
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
    maxBodyBytes: 4096,
  }),
  'specs.agentChats.get': defineRoute({
    id: 'specs.agentChats.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId',
    params: ChatParams,
    response: AgentChatDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.agentChats.send': defineRoute({
    id: 'specs.agentChats.send',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/messages',
    params: ChatParams,
    body: SendAgentChatMessageBody,
    response: SentAgentChatMessage,
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
    /** AGT-4: 30 references with 64 KB of passages, even when JSON writes each character of them as six (`\u0001`). */
    maxBodyBytes: 524_288,
  }),
  'specs.agentChats.events': defineRoute({
    id: 'specs.agentChats.events',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/events',
    params: ChatParams,
    /** Where to resume when the `Last-Event-ID` header cannot be sent (`<messageId>:<seq>`, a new EventSource after an error). */
    query: z.strictObject({ lastEventId: z.string().regex(/^[0-9a-fA-F-]{36}:[0-9]{1,9}$/).optional() }),
    response: { kind: 'sse' },
    auth: 'session',
    scope: 'org',
  }),
  'specs.agentChats.cancel': defineRoute({
    id: 'specs.agentChats.cancel',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/cancel',
    params: ChatParams,
    response: CanceledAgentChatTurn,
    auth: 'session',
    scope: 'org',
  }),
  /** AGT-9: the owner removes a message that waits for the answer that streams (409 `not_queued` once it started). */
  'specs.agentChats.removeQueued': defineRoute({
    id: 'specs.agentChats.removeQueued',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/queued/:messageId',
    params: z.strictObject({ orgId: Id, chatId: Id, messageId: Id }),
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  /** TIM-4: the owner changes a question whose answer waits in line for a workspace; it keeps its place (409 `not_queued` once the agent has begun). */
  'specs.agentChats.changeWaiting': defineRoute({
    id: 'specs.agentChats.changeWaiting',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId',
    params: z.strictObject({ orgId: Id, chatId: Id, messageId: Id }),
    body: ChangeWaitingAgentChatMessageBody,
    response: z.strictObject({ message: AgentChatMessage }),
    auth: 'session',
    scope: 'org',
    maxBodyBytes: 524_288,
  }),
  'specs.agentChats.delete': defineRoute({
    id: 'specs.agentChats.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId',
    params: ChatParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  /** AGT-5: Rename, Pin, Archive (and their undoing) of the owner's chat; the chat as it is now. */
  'specs.agentChats.update': defineRoute({
    id: 'specs.agentChats.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId',
    params: ChatParams,
    body: UpdateAgentChatBody,
    response: z.strictObject({ chat: AgentChat }),
    auth: 'session',
    scope: 'org',
    maxBodyBytes: 4096,
  }),
  /** LIV-6: how much of the chat the agent still knows, and the chats before and after it. */
  'specs.agentChats.memory': defineRoute({
    id: 'specs.agentChats.memory',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/memory',
    params: ChatParams,
    response: AgentChatMemory,
    auth: 'session',
    scope: 'org',
  }),
  /** LIV-6: a new chat that goes on from this one with a summary of it, or the one that did and was not used yet. */
  'specs.agentChats.goOn': defineRoute({
    id: 'specs.agentChats.goOn',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/continue',
    params: ChatParams,
    response: z.strictObject({ chat: AgentChat }),
    auth: 'session',
    scope: 'org',
  }),
  /** LIV-6: the summary with which the chat begins, as its owner corrects it before their first question. */
  'specs.agentChats.correctSummary': defineRoute({
    id: 'specs.agentChats.correctSummary',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/summary',
    params: ChatParams,
    body: CorrectAgentChatSummaryBody,
    response: z.strictObject({ message: AgentChatMessage }),
    auth: 'session',
    scope: 'org',
    maxBodyBytes: 65_536,
  }),
  /** AGT-5: the owner read the chat: every answer finished so far is read (the chat is no longer `unread`). */
  'specs.agentChats.read': defineRoute({
    id: 'specs.agentChats.read',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/read',
    params: ChatParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  /**
   * AGT-5: the owner's chat as one Markdown file (`text/markdown`, attachment `chat-<title>.md`): its title, then every
   * message in order with its time, each answer's citations as links into the app, the files of a question by name.
   */
  'specs.agentChats.export': defineRoute({
    id: 'specs.agentChats.export',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/export.md',
    params: ChatParams,
    /** The person's IANA time zone for the messages' times (UTC when absent or not one the platform knows). */
    query: z.strictObject({ timeZone: z.string().min(1).max(64).regex(/^[A-Za-z0-9_+\-/]+$/).optional() }),
    response: { kind: 'stream', contentTypes: [SPEC_MARKDOWN_MEDIA_TYPE] },
    auth: 'session',
    scope: 'org',
  }),
  'specs.agentChats.apply': defineRoute({
    id: 'specs.agentChats.apply',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/apply',
    params: z.strictObject({ orgId: Id, chatId: Id, messageId: Id }),
    body: ApplyAgentChatProposalBody,
    response: AppliedAgentChatProposal,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
    // BIG-2: a whole page that the person changed (`text`)
    maxBodyBytes: 1024 * 1024,
  }),
  /**
   * Takes back what a card of work items, of changes to work items or of test cases did, within a day (`applied.backUntil`): what nobody
   * touched since goes, or has again what it had; the rest stays and is named (`takenBack`). The card can be applied again afterwards.
   * 409 `conflict` with `details.reason` `not_kept` later than that; pressed twice it is done once.
   */
  'specs.agentChats.takeBack': defineRoute({
    id: 'specs.agentChats.takeBack',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/take-back',
    params: z.strictObject({ orgId: Id, chatId: Id, messageId: Id }),
    body: TakeBackAgentChatProposalBody,
    response: AppliedAgentChatProposal,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
    maxBodyBytes: 1024,
  }),
  /** LIV-1: the steps of one of the chat's answers, in their order (404 for a message that is not one of its answers). */
  'specs.agentChats.steps': defineRoute({
    id: 'specs.agentChats.steps',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/steps',
    params: z.strictObject({ orgId: Id, chatId: Id, messageId: Id }),
    query: AgentChatStepsQuery,
    response: Page(AgentChatStep),
    auth: 'session',
    scope: 'org',
  }),
  /** LIV-3: one helper of an answer, with what it told the agent (404 for a helper that the answer does not have). */
  'specs.agentChats.helper': defineRoute({
    id: 'specs.agentChats.helper',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/helpers/:helperId',
    params: HelperParams,
    response: AgentChatHelperWithResult,
    auth: 'session',
    scope: 'org',
  }),
  /** LIV-3: ends one helper; one that has ended stays as it is (`stopped: false`), so pressing twice does it once. */
  'specs.agentChats.stopHelper': defineRoute({
    id: 'specs.agentChats.stopHelper',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/helpers/:helperId/stop',
    params: HelperParams,
    response: StoppedAgentChatHelper,
    auth: 'session',
    scope: 'org',
  }),
  'specs.agentChats.changes': defineRoute({
    id: 'specs.agentChats.changes',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/changes',
    params: ChatParams,
    response: AgentChatChanges,
    auth: 'session',
    scope: 'org',
  }),
  'specs.agentChats.decideChanges': defineRoute({
    id: 'specs.agentChats.decideChanges',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/changes/decide',
    params: ChatParams,
    body: DecideAgentChatChangesBody,
    response: DecideAgentChatChangesResult,
    auth: 'session',
    scope: 'org',
    maxBodyBytes: 16_384,
  }),
  'specs.agentChats.createAttachment': defineRoute({
    id: 'specs.agentChats.createAttachment',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/attachments',
    params: ChatParams,
    body: CreateAgentChatAttachmentBody,
    response: AgentChatAttachmentUpload,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
    maxBodyBytes: 4096,
  }),
  'specs.agentChats.attachments': defineRoute({
    id: 'specs.agentChats.attachments',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/attachments',
    params: ChatParams,
    response: z.strictObject({ attachments: z.array(AgentChatAttachment).max(AGENT_CHAT_LIMITS.attachmentsPerMessage * 2) }),
    auth: 'session',
    scope: 'org',
  }),
  'specs.agentChats.attachment': defineRoute({
    id: 'specs.agentChats.attachment',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/attachments/:attachmentId',
    params: AttachmentParams,
    response: AttachmentAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.agentChats.deleteAttachment': defineRoute({
    id: 'specs.agentChats.deleteAttachment',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/attachments/:attachmentId',
    params: AttachmentParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.agentChats.readAttachment': defineRoute({
    id: 'specs.agentChats.readAttachment',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/attachments/:attachmentId/file',
    params: AttachmentParams,
    response: { kind: 'redirect' },
    status: 302,
    auth: 'session',
    scope: 'org',
  }),
  /** DPH-8: a page of an attached PDF as a picture: what a criterion of a page rests on is marked on it. */
  'specs.agentChats.attachmentPage': defineRoute({
    id: 'specs.agentChats.attachmentPage',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/attachments/:attachmentId/pages/:page',
    params: AttachmentPageParams,
    response: { kind: 'stream', contentTypes: ['image/png'] },
    auth: 'session',
    scope: 'org',
  }),
  /** AGT-6: the work items the caller's own chat is shared on. */
  'specs.agentChats.shares': defineRoute({
    id: 'specs.agentChats.shares',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/shares',
    params: ChatParams,
    response: SharedAgentChatList,
    auth: 'session',
    scope: 'org',
  }),
  /** AGT-6: share the caller's own chat on a work item of its project (again: a new copy replaces the old one). */
  'specs.agentChats.share': defineRoute({
    id: 'specs.agentChats.share',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/shares',
    params: ChatParams,
    body: ShareAgentChatBody,
    response: z.strictObject({ share: SharedAgentChatSummary }),
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
    maxBodyBytes: 1024,
  }),
  /** AGT-6: the chats shared on a work item, for everyone who may open it. */
  'specs.agentChats.itemShares': defineRoute({
    id: 'specs.agentChats.itemShares',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/work-items/:key/shared-chats',
    params: ItemShareListParams,
    response: SharedAgentChatList,
    auth: 'session',
    scope: 'org',
  }),
  /** AGT-6: one chat shared on a work item, with its messages as they were shared. */
  'specs.agentChats.itemShare': defineRoute({
    id: 'specs.agentChats.itemShare',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/work-items/:key/shared-chats/:shareId',
    params: ItemShareParams,
    response: SharedAgentChat,
    auth: 'session',
    scope: 'org',
  }),
  /** AGT-6: remove a shared chat from a work item: the person who shared it, or the project's Admins and Owners. */
  'specs.agentChats.unshare': defineRoute({
    id: 'specs.agentChats.unshare',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/work-items/:key/shared-chats/:shareId',
    params: ItemShareParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const

/**
 * REG-4: the questions of a chat's cards that a person skipped or left out, in the order they were asked. A card that
 * still waits for its answers, and one that a later message closed without them, holds none: nobody passed over them.
 * EAS-2: so is one to which they said that they do not know, or that the agent decides.
 */
export function unansweredQuestions(messages: ReadonlyArray<{ id: string; questions?: readonly AgentChatQuestion[] | null | undefined; answers?: AgentChatAnswers | null | undefined }>): AgentChatQuestion[] {
  const given = answersByCard(messages)
  return messages.flatMap((m) => {
    const now = given.get(m.id)
    if (!m.questions || !now) return []
    return m.questions.filter((q) => !isAnswered(now.answers.get(q.id)))
  })
}
