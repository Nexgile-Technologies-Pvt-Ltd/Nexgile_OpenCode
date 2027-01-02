/**
 * Ask the agent (SAG-09 step 8): the agent drawer beside every page of a project (AGT-1, `AgentDrawer.tsx`) and the
 * project's Agent page (`AskAgentPage.tsx`, the chat list beside the chat). Both draw `AskAgentView`:
 * the chats, the open chat's messages, the streaming answer with Cancel (reachable with Tab while it streams), the
 * answer's citation chips and its proposals with **Suggest this change** and **Create**, Delete chat, and the question
 * box. The streaming answer is announced in an `aria-live="polite"` region one whole sentence at a time.
 *
 * Chats are personal: the server answers only the person's own. Nothing here changes a document unless the person
 * presses a button, with their own permissions: a proposal becomes SPC-04 suggestions or SPC-10 work items, and the
 * Agent changes box decides suggestions after a confirmation.
 * AGT-2.2: a new document (**Create**, its proposed text shown first), a new title (**Rename**), a move or a deletion;
 * **Move…** and **Delete…** open a dialog naming the item, and only its button applies them.
 * EDT-1.2: above the question box, the documents that the chat's agent changed (`AgentChangesCard.tsx`), with
 * **Accept all** and **Reject all** across them.
 * GRN-2: an answer that asked shows its Questions card (`QuestionsCard.tsx`), and a chat waiting for its answers has an
 * amber dot in the list ("Needs your input").
 * AGT-2.4: under an answer, what it changed, per document (its suggestions and comments), each linking to the document.
 * AGT-4.3: the question box takes chips: items from the `@` picker (the **@ Add item** button, or `@` typed at the start
 * of a word: documents and their headings, work items, knowledge files, feedback items, themes and members) and from
 * **Add to chat** (`add-to-chat.ts`), and files (**Attach files**, dropped anywhere on the chat, or pasted), each with
 * its progress and ×. What the box refuses it says in a sentence (`aria-live`). A sent question shows its chips, each
 * opening its item (a file: its download).
 * AGT-3.2: skills (`SkillPicker.tsx`): "/" in the question box opens the project's skills, the page's suggested skills
 * stand above it, the chosen one goes with the next question, and a question and an answer name their skills ("Used
 * skill: …"). Hidden while `specs.agent_chat_skills` is off.
 * AGT-6: **Share on work item…** beside Delete (`ShareChatDialog.tsx`): a read-only copy of the chat on a work item, for
 * everyone who can open it; only by the chat's owner, once an answer is finished, while `specs.agent_chat_sharing` is on
 * and the person's role may comment.
 * AGT-5: the list is the person's history (`ChatHistory.tsx`): Pinned, Today, Yesterday and earlier days, each chat
 * with its mark (working, needs your input, unread) and its menu (Rename…, Pin, Archive, Download), **Show archived**
 * and **Show more**; the open chat's header has the same menu, and says when the chat is archived.
 * AGT-7: **Model** beside the question box's buttons (`ModelPicker.tsx`): the open chat's model, or the one a new chat
 * starts with, among the models the organisation's shared connections offer the project's agent (Default first). An
 * answer names the model it was made with, and says when the chat's model was no longer allowed and the default
 * answered. Hidden while `specs.agent_chat_models` is off.
 * GRN-7: **Plan first** beside the question box's buttons: while it is checked, each question makes the agent read only,
 * offer options and ask which one to carry out (a question sent so is marked "Plan first"); picking an option on its
 * card lets the next answer write. Remembered per chat (store.ts). Hidden while `specs.agent_plan_first` is off.
 * LIV-6: the ring at the chat's menu says how much of the chat the agent still knows, a line stands where that
 * begins (`ChatMemory.tsx`), and **Go on in a new chat** makes one that begins with a summary of this one (`SummaryCard.tsx`).
 * RPO-13: under the answer in which a recovery run ended, the offer to keep its documents in step with the code
 * (`automations/DriftOffer.tsx`), while no automation does; read again each time an answer ends.
 */
import { serverNow } from '../../../server-clock'
import { LoadingStatus } from '../../../shell/LoadingState'
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent, type DragEvent, type MouseEvent, type ReactNode, type Ref, type SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUp, AtSign, ChevronDown, Info, Lock, Paperclip } from 'lucide-react'
import { AGENT_CHAT_LIMITS, externalUrlHost, isKnowledgeImageType, testCaseKey, type AgentChat, type AgentChatCitation, type AgentChatDelivery, type AgentChatMessage, type AgentChatProposal, type MentionTargetKind, type PlatformClient, type SkillCategoryName } from '@nexgile/platform-client'
import { agentChatProposalLinks } from '@nexgile/shared/specs/agent-chat-prompt'
import { copiedFiles } from '@nexgile/ui/copied-files'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatBytes, formatNumber } from '../../../format'
import { useFlag, useSetFlag } from '../../../shell/flags'
import { useOptionalCurrentOrg } from '../../../shell/OrgRoute'
import { useSession } from '../../../shell/session'
import { MentionPickerDialog, type MentionPerson } from '../../design-docs/MentionPicker'
import { startsMention, typedAfterAt } from '../../design-docs/mentions-model'
import { allMembers } from '../../every-page'
import { NotRead, useChoices, type Choices } from '../../components/choices'
import { KNOWLEDGE_ACCEPT } from '../../knowledge/model'
import { ReadingNoteLine } from '../../knowledge/ReadingNotes'
import { pasteQuestion } from '../../markdown-paste'
import { KeepQuestions } from '../../open-points/KeepQuestions'
import { PersonalDataHint } from '../../personal-data/PersonalDataHint'
import { DangerButton, Notice, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../components/parts'
import { STATUS_KEYS } from '../../items/model'
import { automationRunPath, openPointPath, takeOverPath, workItemPath } from '../../paths'
import { CommentMarkdown } from '../../comments/markdown'
import { askForDraft } from '../../new-change/ask-agent'
import { isChange } from '../../new-change/change-card'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import { driftCardAnswer, useDriftOffer } from '../../automations/drift-offer'
import { DriftOfferCard } from '../../automations/DriftOffer'
import { uncoverText } from '../../editor/document-frame'
import type { SpecDocumentContext } from '../../editor/registries'
import { HeldTexts } from '../../restricted/HeldTexts'
import { CreateAllPages } from '../../take-over/CreateAllPages'
import { AgentChangesCard } from './AgentChangesCard'
import { AnswerMarkdown } from './AnswerMarkdown'
import { AnswerCost, AnswerProgress, useAnswerProgressWords, useWorkWords, type ChatProgress } from './AnswerProgress'
import { AnswerWaiting } from './AnswerWaiting'
import { ChatFull, GoOnOffer, MemoryLine, MemoryRing, WentOn, type ChatMemoryPart } from './ChatMemory'
import { isChatFull, shownSummary } from './chat-memory'
import { SummaryCard } from './SummaryCard'
import { sentencesOf, visibleAnswerText, type ChatPlace } from './answer'
import { moveToHeading } from './cited-heading'
import { AgentSetupCard } from '../AgentSetupCard'
import { OrConnectAi } from '../missing-ai'
import { NOT_READY_PROBLEMS, type AgentProblem } from '../model'
import { isReadinessOnTheWay, needsSetup, readinessStoreFor, useAgentReadiness, useBecameReady, type ReadinessClient } from '../readiness'
import { useWithoutPrice } from '../without-price'
import { ConnectionTrouble } from './ConnectionTrouble'
import { useLineInChat, type LineInChat } from './LineInChat'
import { askAgain } from './ask-again'
import type { PointHref } from './AnswerWords'
import { useAssigneesApart } from './assignees-apart'
import { AskSeveral, type AskSeveralProps } from '../several/AskSeveral'
import { SeveralCard, useSeveralWords } from '../several/SeveralCard'
import { mayConnect } from '../missing-ai'
import { answerProblemKey, isEmptyAnswer, problemIsAt, problemPlace, questionToAskAgain, SEVERAL_FLAG, toolsNoteKey } from './model'
import type { ChangesClient } from './changes'
import { changeCounts, changeHref, changeLabel, plainClick } from './answer-changes'
import { appliedLine, applyLabel, confirmCopy, createdHref, isWrittenPage, itemChangeLine, itemChangesNote, linkedParts, madeLinks, mayApply, mayTakeBack, pressProposal, proposalLine, takenBackLine, type ConfirmedProposal, type FeedbackProposal } from './proposals'
import { ProposalFlags } from './ProposalFlags'
import { ProposedStructure } from './ProposedStructure'
import { standOf, wentOnWith } from './course'
import { Decided } from './Decided'
import type { AskPeople } from './OneQuestion'
import { cardStanding, type CardAnswers } from './questions'
import { QuestionsCard } from './QuestionsCard'
import { fileStatusKey, referenceKindKey, refOfMember, refOfTarget } from './references'
import { filesBusy, filesFailed, memoryKey, steerable, streamingAnswer, waitingMessages, type ChatState, type ChatStore, type DraftFile, type SendOptions } from './store'
import type { CodeReads } from '../../code/CodeReadState'
import { useReads } from '../../code/use-code-reads'
import { codeReadKey, isGettingCode, isInLine, linkOpensIt, namesInSentence, openingLiveWords, useCodeRepositories, type CodeRepositoriesState } from './code-repositories'
import { AnswerCode, CodeRepositoriesLine } from './CodeRepositories'
import { useDockSpace, useKeepPlace } from './keep-place'
import { KnowledgeRead } from './KnowledgeRead'
import { PersonMessage } from './PersonMessage'
import { QuotedCode } from './QuotedCode'
import { ChatHistoryList, ChatMenu, RenameChatDialog, type ChatAction, type ChatMenuItem } from './ChatHistory'
import { isOnTheWay, QuestionBox, SuggestedSkills, type SkillOffer } from './SkillPicker'
import { draftLines } from '../../feedback/case-model'
import { skillsSourceFor, skillTitles, suggestedSkills, useSkills, type ChatSkill, type SkillsClient } from './skill-menu'
import { SpecStarters } from './SpecStarters'
import { begunAt } from './progress'
import { cardsInOrder, createdTogether } from './structure'
import { canShareChat } from './share'
import { writtenOf } from './written-documents'
import { ShareChatDialog, type ShareSource } from './ShareChatDialog'
import { modelsSourceFor, useModels, type ModelsClient, type ModelsState } from './chat-models'
import { ChatModelChoice, type ChatModelPick, type ModelOffer } from './ChatModelChoice'
import { ModelDetails } from './ModelDetails'
import { MODEL_WORD_NAMES } from '../../model-words/model-words'
import { useModelWordsRead } from '../../model-words/use-model-words'
import { workOfQuestion } from '@nexgile/spec-model/question-work'
import { BlindModel, blindModel } from '../../taken/BlindModel'
import { NothingWritten } from './NothingWritten'
import { UseSign } from '../../../budgets/OwnUse'
import { WorkEnd } from './WorkCard'
import { LookLine } from '../../depth-check/LookLine'
import { useLookOfChat, type ChatLook } from '../../depth-check/useLookOfChat'
import { endedEarly, endWords, isNothingWritten, workNow } from './work'

export const CHAT_PANEL_ID = 'agent-chat'

const NO_ANSWER_STEPS = {}
const NO_HELPER_NOTES = {}

export interface AskAgentViewProps {
  state: ChatState
  /** SGN-7: the person asks about a part of the project, without its code. */
  part?: boolean
  /** DPH-8: the person may add files to the project's Knowledge. */
  mayKeep?: boolean
  place: ChatPlace | null
  locale: string
  /** The chat's id waiting for the person to confirm Delete chat. */
  confirmingDelete: string | null
  onOpen(chatId: string | null): void
  onDraft(text: string): void
  /** AGT-9: `delivery` while an answer streams (Queue, Steer). */
  onSend(delivery?: AgentChatDelivery): void
  /** NXT-2: several models may be asked, and what that needs; absent while it is switched off. */
  several?: Pick<AskSeveralProps, 'client' | 'orgId' | 'projectId' | 'settingsHref' | 'onAsk'> & { context(): SendOptions['context'] }
  onCancel(): void
  onAskDelete(chatId: string | null): void
  onDelete(chatId: string): void
  onApply(messageId: string, proposalId: string): void
  /** DOC-7: **Create all**: these proposals of an answer one after the other, until one is refused. */
  /** Resolves to false when one of them was refused: those after it wait. */
  onApplyAll?(messageId: string, proposalIds: readonly string[]): Promise<boolean>
  /** BIG-3: where the pages of one answer are made with one press, and taken back. */
  takes?: AgentChangesSource | undefined
  /** BIG-2 (`specs.full_depth`): Create makes a new page with its text, and the page can be read whole before that. */
  withText?: boolean
  /** EAS-2: who can be asked in the person's place, null where they may not ask, and where an open point is. */
  askPeople?: AskPeople | null
  pointHref?: PointHref
  /** DPH-5: what a person can do about the check of an answer's pages; absent: its line is read only. */
  look?: ChatLook | undefined
  /** Takes back what a card made or changed, where nobody worked on it since. */
  onTakeBack?(messageId: string, proposalId: string): void
  /** DOC-7: sends this request of a button of an answer. */
  onAsk?(text: string): void
  /** TIM-1: brings the person to the question box, to say what the agent should do differently. */
  onTell?(): void
  /** DOC-7: a new chat offers to write, order or update the specification. */
  starters?: boolean
  /** GRN-2: the answers to the open Questions card, or its skip. */
  onAnswer?(answers: CardAnswers): void
  /** AGT-2.2: a move or a delete asks first (the dialog is `AskAgent`'s). */
  onAskConfirm?(messageId: string, proposal: ConfirmedProposal): void
  onCiteHere?(citation: Extract<AgentChatCitation, { kind: 'doc' }>): boolean
  /** ACC-2: the setup card, instead of the question box, while the agent has no AI connection it can use. */
  setup?: ReactNode
  /** QAL-1: below the newest answer, when it failed: what the AI connection reported, for who may look after it. */
  trouble?(message: AgentChatMessage): ReactNode
  /** ACC-2: the card went away on this page: "The agent is ready." */
  setupDone?: boolean
  /** Nobody knows yet whether that card is needed. */
  isSetupOnTheWay?: boolean
  /** AGT-1: the drawer's context chip, above the question box. */
  chip?: ReactNode
  /** EDT-1.2: the open chat's Agent changes box, above the chip and the question box. */
  changes?: ReactNode
  /** TRC-9: the chat's texts from restricted sources that wait for the person. */
  held?: ReactNode
  /** REG-4: the open chat's questions that nobody answered, to keep as assumptions, above the question box. */
  keepQuestions?: ReactNode
  /** RPO-13: a card for the end of one answer, by the answer's id. */
  answerCard?: { messageId: string; card: ReactNode } | null
  /**
   * AGT-2.4: a link of an answer to a document (what it changed, a document it created) was followed; they move within
   * the app, and the drawer closes where it lies over the page, as for the box's links.
   */
  onFollow?(): void
  /** AGT-1: the drawer puts the focus in the question box. */
  questionRef?: Ref<HTMLTextAreaElement>
  /**
   * AGT-1: `split` (the project's Agent page) puts the chat list beside the chat from 768 px; `stack` (the drawer) above it. PGE-3: `dock` (the
   * panel of a document page) is that of the drawer, with the question box at the lower end of the panel from the first question on.
   */
  layout?: 'stack' | 'split' | 'dock'
  /** AGT-4.3: the organisation (a sent file's link names it). */
  orgId?: string
  /** AGT-4.3: the `@` picker (`at`: where the typed `@` is in the question, removed once an item is chosen). */
  onOpenPicker?(at: number | null): void
  onRemoveReference?(key: string): void
  onAddFiles?(files: File[]): void
  onRemoveFile?(key: string): void
  /** AGT-4.3: the kill switches' answers; off, the box offers no `@` or no files. */
  referencesOn?: boolean
  filesOn?: boolean
  /** AGT-3.2: the project's skills for the "/" menu and the page's suggestions; absent while skills are off. */
  skills?: SkillOffer | null
  onChooseSkill?(skill: ChatSkill | null): void
  /** AGT-6: opens the Share dialog of the open chat; absent where the person may not share (or sharing is off). */
  onShare?(): void
  /** AGT-5: the chat menu's Rename…, Pin, Archive and Download (absent: no menu). */
  onChatAction?(chat: AgentChat, action: ChatAction): void
  /** AGT-5: Download is offered (the client can download). */
  canDownload?: boolean
  /** AGT-5: items a later story adds to the chat menu (AGT-6's Share). */
  chatMenuItems?(chat: AgentChat): readonly ChatMenuItem[]
  onShowArchived?(on: boolean): void
  onLoadMore?(): void
  /** Reads the list of the chats again after it could not be read. */
  onReadChats?(): void
  /** AGT-5: the drawer's tabs, above the list. */
  tabs?: ReactNode
  /** AGT-7: the Model picker's list and what it shows; absent while choosing a model is off. */
  models?: ModelOffer | null
  onChooseModel?(pick: ChatModelPick): void
  /** RPO-5.1: which of the project's repositories the agent reads, as the line above the question box says. */
  code?: CodeRepositoriesState
  /** HLP-4: what the person can do about the reading. */
  codeReads?: CodeReads | null
  onRetryCode?(): void
  /** AGT-9: the kill switch's answer: on, a question may be queued or steered while an answer streams. */
  queueOn?: boolean
  /** AGT-9: Remove on a message that waits for the answer, or one that could not start. */
  onRemoveQueued?(messageId: string): void
  /** Puts the question of an answer that failed back into the box, with its skill and items. */
  onAskAgain?(question: AgentChatMessage): void
  /** GRN-7: the **Plan first** switch; absent while `specs.agent_plan_first` is off. */
  onPlanFirst?(on: boolean): void
  /** LIV-2: what each answer does and did, over it. */
  progress?: ChatProgress | undefined
  /** LIV-6: how much of the chat the agent still knows, and going on in a new one. */
  memory?: ChatMemoryPart | undefined
  /** TIM-4: the place in line of what waits for a workspace. */
  line?: LineInChat | undefined
}

/** AGT-7: what the Model picker needs. */
/** AGT-4.3: a file's chip in the box: its name, size and state (with its progress while it uploads), and ×. */
function FileChip({ file, locale, onRemove }: { file: DraftFile; locale: string; onRemove?(key: string): void }) {
  const { t } = useTranslation()
  const bad = file.status === 'refused' || file.status === 'failed' || file.status === 'interrupted'
  return (
    <li
      className={`inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md border px-2 py-0.5 text-label-sm ${bad ? 'border-destructive' : 'border-border bg-foreground/[0.04]'}`}
      data-chat-file={file.status}
    >
      <span className="min-w-0 max-w-[14rem] truncate font-medium" title={file.name} data-chat-file-name="">
        {file.name}
      </span>
      <span className="text-foreground/65">{formatBytes(file.sizeBytes, { locale })}</span>
      {/* what went wrong is a sentence: a line of its own under the name, and the × stays beside the name */}
      <span className={bad ? 'order-1 basis-full text-destructive' : 'text-foreground/70'} data-chat-file-status="">
        {t(fileStatusKey(file), { percent: formatNumber(file.percent, { locale }) })}
      </span>
      {file.status === 'uploading' && <progress max={100} value={file.percent} aria-label={t('specs.agent.chat.files.progress', { name: file.name })} className="h-1.5 w-16 accent-[var(--color-accent)]" />}
      {onRemove && (
        <button
          type="button"
          onClick={() => onRemove(file.key)}
          aria-label={t('specs.agent.chat.files.remove', { name: file.name })}
          className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-foreground/70 hover:bg-foreground/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${bad ? 'ml-auto' : ''}`}
          data-chat-file-remove=""
        >
          <span aria-hidden="true">×</span>
        </button>
      )}
      <ReadingNoteLine name={file.name} report={file.readingReport} className="basis-full" />
    </li>
  )
}

/** AGT-4.3: the next question's chips: the items it points the agent at, then its files. */
function BoxChips({ state, locale, onRemoveReference, onRemoveFile }: { state: ChatState; locale: string; onRemoveReference?(key: string): void; onRemoveFile?(key: string): void }) {
  const { t } = useTranslation()
  if (state.references.length === 0 && state.files.length === 0) return null
  return (
    // many files scroll here, so that the question and Ask stay in sight
    <ul className="chat-chips -m-0.5 flex max-h-[30dvh] min-w-0 flex-wrap gap-1.5 overflow-y-auto p-0.5" aria-label={t('specs.agent.chat.refs.list')} data-chat-chips="">
      {state.references.map((r) => (
        <li
          key={r.key}
          className={`inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border px-2 py-0.5 text-label-sm ${r.gone ? 'border-destructive' : 'border-border bg-foreground/[0.04]'}`}
          data-chat-ref={r.ref.kind}
          {...(r.gone ? { 'data-chat-ref-gone': '' } : {})}
        >
          <span className="shrink-0 text-foreground/65">{t(referenceKindKey(r.kind))}</span>
          <span className="min-w-0 max-w-[16rem] truncate" title={r.label}>
            {r.label}
          </span>
          {r.gone && <span className="shrink-0 text-destructive">{t('specs.agent.chat.refs.gone')}</span>}
          {onRemoveReference && (
            <button
              type="button"
              onClick={() => onRemoveReference(r.key)}
              aria-label={t('specs.agent.chat.refs.remove', { label: r.label })}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-foreground/70 hover:bg-foreground/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              data-chat-ref-remove=""
            >
              <span aria-hidden="true">×</span>
            </button>
          )}
        </li>
      ))}
      {state.files.map((f) => (
        <FileChip key={f.key} file={f} locale={locale} {...(onRemoveFile ? { onRemove: onRemoveFile } : {})} />
      ))}
    </ul>
  )
}

/** AGT-5: the person's chats, grouped by day, with their marks and menus (`ChatHistory.tsx`). */
function ChatList({ props, tall = false }: { props: AskAgentViewProps; tall?: boolean }) {
  const { state } = props
  return (
    <ChatHistoryList
      chats={state.chats}
      failed={state.chatsFailed ?? false}
      {...(props.onReadChats ? { onReadAgain: props.onReadChats } : {})}
      open={state.chatId}
      locale={props.locale}
      showArchived={state.showArchived ?? false}
      nextCursor={state.nextCursor ?? null}
      loadingMore={state.loadingMore ?? false}
      canDownload={props.canDownload ?? false}
      onOpen={props.onOpen}
      {...(props.onShowArchived ? { onShowArchived: props.onShowArchived } : {})}
      {...(props.onLoadMore ? { onLoadMore: props.onLoadMore } : {})}
      {...(props.onChatAction ? { onAction: props.onChatAction } : {})}
      {...(props.chatMenuItems ? { extraItems: props.chatMenuItems } : {})}
      tall={tall}
      place={props.place}
    />
  )
}

/** Where the text of something larger is read before it is made. */
const PROPOSED_TEXT = 'mt-1 max-h-60 overflow-auto rounded bg-foreground/[0.04] p-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** Text that begins on a line of its own: a list, a heading, code, or several lines. */
const BLOCK = /^\s*(?:[-*+>#|]|\d+[.)]\s|```)|\n/

/** What the agent proposes for a field of Markdown, as the page of the thing will show it. */
const Drawn = ({ text }: { text: string }) => <CommentMarkdown body={text} mentionLabel={(name) => name} />

/**
 * The items of a Propose work items: each title, and (WI-1) the purpose, acceptance, out of scope and criteria of the
 * spec it will be created with, under a disclosure so a list of twenty stays short. BRN-6: an item imported from a ticket shows the ticket it
 * will link to (its title or address, and its host), opened in a new tab as WI-7's web addresses are.
 */
function ProposedWorkItems({ proposal }: { proposal: Extract<AgentChatProposal, { kind: 'work_items' }> }) {
  const { t } = useTranslation()
  return (
    <ol className="flex min-w-0 flex-col gap-1 pl-4 text-label-sm" style={{ listStyleType: 'decimal' }} data-proposal-items="">
      {proposal.items.map((item, i) => {
        const described = Boolean(item.purpose) || Boolean(item.acceptance?.length) || Boolean(item.outOfScope) || Boolean(item.criteria?.length) || Boolean(item.blockedReason)
        // GRN-1.3: who the person chose to take it
        const assignee = item.assignee && (
          <span className="text-foreground/70" data-proposal-assignee={item.assignee.id}>
            {' '}
            {t('specs.agent.chat.proposal.assignee', { name: item.assignee.name })}
          </span>
        )
        // JSY-1.2: the state it starts in, for work that is under way already
        const status = item.status && (
          <span className="text-foreground/70" data-proposal-item-status={item.status}>
            {' '}
            {t('specs.agent.chat.proposal.itemStatus', { status: t(STATUS_KEYS[item.status]) })}
          </span>
        )
        const host = item.link ? externalUrlHost(item.link.url) : null
        const ticket = item.link && (
          // real spaces between the parts (not a flex gap), so that copied text and a screen reader keep the words apart
          <p className="break-words text-foreground/70" data-proposal-item-link="">
            {t('specs.agent.chat.proposal.itemLink')}{' '}
            {host ? (
              <a href={item.link.url} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-foreground underline underline-offset-2" data-proposal-item-link-url="">
                {item.link.title ?? item.link.url}
              </a>
            ) : (
              <span className="break-all">{item.link.title ?? item.link.url}</span>
            )}
            {host && (
              <>
                {' '}
                <span data-proposal-item-link-host="">({host})</span>
              </>
            )}
          </p>
        )
        return (
          <li key={i} className="min-w-0 break-words" data-proposal-item={i}>
            {described ? (
              <details>
                <summary className="min-h-6 cursor-pointer py-0.5 break-words">
                  {item.title}
                  {assignee}
                  {status}
                </summary>
                {item.blockedReason && (
                  <div className="mt-1" data-proposal-item-blocked="">
                    <p className="text-foreground/70">{t('specs.agent.chat.proposal.itemBlocked')}</p>
                    <p className="break-words">{item.blockedReason}</p>
                  </div>
                )}
                {item.purpose && (
                  <div className="mt-1" data-proposal-item-purpose="">
                    <p className="text-foreground/70">{t('specs.agent.chat.proposal.itemPurpose')}</p>
                    <Drawn text={item.purpose} />
                  </div>
                )}
                {item.acceptance && item.acceptance.length > 0 && (
                  <div className="mt-1" data-proposal-item-acceptance="">
                    <p className="text-foreground/70">{t('specs.agent.chat.proposal.itemAcceptance')}</p>
                    <ul className="list-disc pl-4">
                      {item.acceptance.map((line, j) => (
                        <li key={j}><Drawn text={line} /></li>
                      ))}
                    </ul>
                  </div>
                )}
                {item.outOfScope && (
                  <div className="mt-1" data-proposal-item-out-of-scope="">
                    <p className="text-foreground/70">{t('specs.agent.chat.proposal.itemOutOfScope')}</p>
                    <Drawn text={item.outOfScope} />
                  </div>
                )}
                {item.criteria && item.criteria.length > 0 && (
                  <div className="mt-1" data-proposal-item-criteria="">
                    <p className="text-foreground/70">{t('specs.agent.chat.proposal.itemCriteria')}</p>
                    <p className="break-words">{item.criteria.join(', ')}</p>
                  </div>
                )}
              </details>
            ) : (
              <>
                {item.title}
                {assignee}
                {status}
              </>
            )}
            {ticket}
          </li>
        )
      })}
    </ol>
  )
}

/** RUL-8: a rule of a feature that a drafted case tests, and where the case is by the rule's limit. */
const SIDE_KEYS = { below: 'specs.tests.rules.side.below', at: 'specs.tests.rules.side.at', above: 'specs.tests.rules.side.above' } as const

/** TST-2: the Draft test cases a proposal holds: each title, the criteria or the rules it checks, and its preconditions and steps. */
function ProposedTestCases({ proposal }: { proposal: Extract<AgentChatProposal, { kind: 'test_cases' }> }) {
  const { t } = useTranslation()
  const itemKey = proposal.item?.key ?? ''
  /** What the case checks, in a few words: the criteria, the rules of a feature, or how many lines of a work item (WRK-3). */
  const checks = (c: (typeof proposal.cases)[number]) => {
    const ids = c.criteria.length > 0
      ? [...c.criteria]
      : (c.rules ?? []).map((r) => `${r.ref ?? t('specs.agent.chat.proposal.testCaseRule')}${r.limit && r.side ? ` (${t(SIDE_KEYS[r.side], { limit: r.limit })})` : ''}`)
    if (c.lines?.length) ids.push(t('specs.agent.chat.proposal.testCaseLines', { count: c.lines.length, key: itemKey }))
    return ids.length > 0 ? t('specs.agent.chat.proposal.testCaseCriteria', { ids: ids.join(', ') }) : t('specs.agent.chat.proposal.testCaseNoCriteria')
  }
  return (
    <ol className="flex min-w-0 flex-col gap-1 pl-4 text-label-sm" style={{ listStyleType: 'decimal' }} data-proposal-cases="">
      {proposal.cases.map((c, i) => (
        <li key={i} className="min-w-0" data-proposal-case={i}>
          <details>
            <summary className="min-h-6 cursor-pointer py-0.5 break-words">
              <span className="font-medium">{c.title}</span>{' '}
              <span className="text-foreground/70" data-proposal-case-criteria="">
                {checks(c)}
              </span>
            </summary>
            {c.rules && c.rules.length > 0 && (
              <ul className="mt-1 flex flex-col gap-0.5" aria-label={t('specs.agent.chat.proposal.testCaseRules')} data-proposal-case-rules={c.rules.length}>
                {c.rules.map((r) => (
                  <li key={r.ruleId} className="break-words border-l-2 border-border pl-2" dir="auto">
                    {r.ref && <span className="font-medium">{r.ref} </span>}
                    {r.text}
                  </li>
                ))}
              </ul>
            )}
            {c.lines && c.lines.length > 0 && (
              <ul className="mt-1 flex flex-col gap-0.5" aria-label={t('specs.agent.chat.proposal.testCaseLinesOf', { key: itemKey })} data-proposal-case-lines={c.lines.length}>
                {c.lines.map((line) => <li key={line} className="break-words border-l-2 border-border pl-2" dir="auto">{line}</li>)}
              </ul>
            )}
            {c.description && <div className="mt-1"><Drawn text={c.description} /></div>}
            {c.preconditions && (
              <div className="mt-1">
                <p className="text-foreground/70">{t('specs.agent.chat.proposal.testCasePreconditions')}</p>
                <Drawn text={c.preconditions} />
              </div>
            )}
            <ol className="mt-1 flex flex-col gap-0.5 pl-4" style={{ listStyleType: 'decimal' }} aria-label={t('specs.agent.chat.proposal.testCaseSteps', { count: c.steps.length })}>
              {c.steps.map((step, j) => (
                <li key={j} className="break-words" data-proposal-step={j}>
                  <Drawn text={step.action} />
                  <div className="text-foreground/70"><Drawn text={t('specs.agent.chat.proposal.testCaseExpected', { text: BLOCK.test(step.expected) ? `\n\n${step.expected}` : step.expected })} /></div>
                </li>
              ))}
            </ol>
          </details>
        </li>
      ))}
    </ol>
  )
}

/**
 * WI-2: the changes of a planning proposal, one row per item: its key (a link to it) and title, what happens to it (the
 * phase it goes in, out of its phase, canceled, or merged into the item kept) and the agent's reason. WLK-6: lines for its Done when
 * stand below, each as it will be written, so that a person reads them before they press.
 */
function ProposedItemChanges({ proposal, place, onFollow }: { proposal: Extract<AgentChatProposal, { kind: 'work_item_changes' }>; place: ChatPlace | null; onFollow?(): void }) {
  const { t } = useTranslation()
  return (
    <ul className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-proposal-changes="">
      {proposal.changes.map((c) => (
        <li key={c.item.id} className="min-w-0 break-words" data-proposal-change={c.item.key}>
          <span className="font-medium">
            {place ? (
              <ShellLink href={workItemPath(place.orgSlug, place.projectKey, c.item.key)} className="text-accent underline-offset-2 hover:underline" onClick={(event) => plainClick(event) && onFollow?.()}>
                {c.item.key}
              </ShellLink>
            ) : (
              c.item.key
            )}
          </span>{' '}
          {c.item.title}{' '}
          <span className={c.cancel ? 'font-medium text-destructive' : 'font-medium'} data-proposal-change-what="">
            {itemChangeLine(c, t)}
          </span>
          {c.addDoneWhen ? (
            <ul className="my-1 flex min-w-0 list-disc flex-col gap-0.5 pl-5" data-proposal-change-lines="">
              {c.addDoneWhen.map((line, i) => (
                <li key={i} className="break-words">
                  {line}
                </li>
              ))}
            </ul>
          ) : (
            <br />
          )}
          <span className="text-foreground/70" data-proposal-change-reason="">
            {c.reason}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** The words a triage quotes from the item. People outside the team may have written them: shown as text, never as Markdown. */
function ProposedQuote({ label, text }: { label: string; text: string }) {
  return (
    <figure className="flex min-w-0 flex-col gap-0.5 text-label-sm" data-proposal-quote="">
      <figcaption className="text-foreground/70">{label}</figcaption>
      <blockquote className="whitespace-pre-wrap break-words border-l-2 border-border pl-2">{text}</blockquote>
    </figure>
  )
}

/**
 * FB-3: what a feedback proposal adds to its line: the words it quotes from the item, the new brief, and the agent's
 * reason.
 */
function ProposedFeedbackChange({ proposal, applied }: { proposal: FeedbackProposal; applied: boolean }) {
  const { t } = useTranslation()
  const c = proposal.change
  return (
    <>
      {c.tool === 'triage_feedback' && c.quote && <ProposedQuote label={t('specs.agent.chat.proposal.feedback.quote')} text={c.quote.text} />}
      {c.tool === 'triage_feedback' &&
        c.also?.map((w, i) => (
          <ProposedQuote key={i} label={t('specs.agent.chat.proposal.feedback.quoteFor', { theme: w.theme ? `THM-${w.theme.number}` : `“${w.newTheme?.title ?? ''}”` })} text={w.quote.text} />
        ))}
      {c.tool === 'update_feedback_theme' && typeof c.brief === 'string' && !applied && (
        <details className="text-label-sm" data-proposal-brief="">
          <summary className="cursor-pointer text-foreground/70">{t('specs.agent.chat.proposal.feedback.briefText')}</summary>
          <div role="group" aria-label={t('specs.agent.chat.proposal.feedback.briefText')} tabIndex={0} className={PROPOSED_TEXT}><Drawn text={c.brief} /></div>
        </details>
      )}
      {c.tool === 'update_feedback_theme' && c.case && !applied && (
        <details open className="text-label-sm" data-proposal-case="">
          <summary className="cursor-pointer text-foreground/70">{t('specs.agent.chat.proposal.feedback.caseText')}</summary>
          <dl className="mt-1 flex flex-col gap-1.5 rounded bg-foreground/[0.04] p-1.5">
            {draftLines(c.case, t).map((line) => (
              <div key={line.field} data-proposal-case-field={line.field}>
                <dt className="font-medium">{line.label}</dt>
                <dd className="whitespace-pre-wrap break-words">{line.text}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {c.tool === 'merge_feedback_themes' && !applied && (
        <p className="text-label-sm text-foreground/70" data-proposal-note="">
          {t('specs.agent.chat.proposal.feedback.mergeNote', { theme: `THM-${c.into.number}` })}
        </p>
      )}
      {proposal.reason && (
        <p className="whitespace-pre-wrap break-words text-label-sm text-foreground/70" data-proposal-reason="">
          {t('specs.agent.chat.proposal.feedback.reason', { reason: proposal.reason })}
        </p>
      )}
    </>
  )
}

type ContractProposal = Extract<AgentChatProposal, { kind: 'contract' }>

/** The routes listed at once; the rest open below them. */
const CONTRACT_ROUTES_SHOWN = 12

/** DSI-1: the routes of a proposed API contract with the requirements each is for, and the file's text. */
function ProposedContract({ proposal, applied }: { proposal: ContractProposal; applied: boolean }) {
  const { t } = useTranslation()
  const shown = proposal.routes.slice(0, CONTRACT_ROUTES_SHOWN)
  const rest = proposal.routes.slice(CONTRACT_ROUTES_SHOWN)
  const uncovered = proposal.routes.filter((r) => r.requirements.length === 0).length
  const row = (r: ContractProposal['routes'][number]) => (
    <li key={r.route} className="min-w-0 break-words" data-proposal-route={r.route}>
      <code className="font-mono">{r.route}</code>{' '}
      <span className={r.requirements.length > 0 ? 'text-foreground/70' : 'text-foreground'} data-proposal-route-requirements={r.requirements.join(' ')}>
        {r.requirements.length > 0 ? t('specs.agent.chat.proposal.contractFor', { ids: r.requirements.join(', ') }) : t('specs.agent.chat.proposal.contractForNone')}
      </span>
    </li>
  )
  return (
    <>
      {proposal.routes.length > 0 && (
        <>
          <p className="text-label-sm" data-proposal-route-count={proposal.routeCount}>
            {t('specs.agent.chat.proposal.contractRoutes', { count: proposal.routeCount })}
            {uncovered > 0 && <> {t('specs.agent.chat.proposal.contractUncovered', { count: uncovered })}</>}
          </p>
          <ul className="flex min-w-0 flex-col gap-0.5 text-label-sm" data-proposal-routes="">
            {shown.map(row)}
          </ul>
          {rest.length > 0 && (
            <details className="text-label-sm">
              <summary className="cursor-pointer text-foreground/70">{t('specs.agent.chat.proposal.contractMoreRoutes', { count: rest.length })}</summary>
              <ul className="flex min-w-0 flex-col gap-0.5">{rest.map(row)}</ul>
            </details>
          )}
          {proposal.routeCount > proposal.routes.length && (
            <p className="text-label-sm text-foreground/70">{t('specs.agent.chat.proposal.contractRoutesCut', { count: proposal.routeCount - proposal.routes.length })}</p>
          )}
        </>
      )}
      {proposal.text !== null && !applied && (
        <details className="text-label-sm" data-proposal-text="">
          <summary className="cursor-pointer text-foreground/70">{t('specs.agent.chat.proposal.documentText')}</summary>
          <pre dir="ltr" tabIndex={0} className="mt-1 max-h-60 overflow-auto whitespace-pre rounded bg-foreground/[0.04] p-1.5 font-mono">
            {proposal.text}
          </pre>
        </details>
      )}
      {!applied && (
        <p className="text-label-sm text-foreground/70" data-proposal-note="">
          {t(proposal.repository ? 'specs.agent.chat.proposal.contractNoteRepository' : 'specs.agent.chat.proposal.contractNote')}
        </p>
      )}
    </>
  )
}

/** Why the chat's last action was refused, where the person pressed it. */
function ChatProblem({ problem }: { problem: AgentProblem }) {
  const { t } = useTranslation()
  return (
    <div data-chat-problem={problem.key}>
      <OrConnectAi problem={problem}><Notice>{t(problem.key, problem.values)}</Notice></OrConnectAi>
    </div>
  )
}

const NO_LINKS: ReadonlyMap<string, string> = new Map()

const SAID = 'rounded text-label-sm text-foreground/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** A sentence whose names (`NEX-12`, `TC-4`) open their pages. */
function LinkedNames({ text, links, onFollow }: { text: string; links: ReadonlyMap<string, string>; onFollow?(): void }) {
  return linkedParts(text, links).map((part, i) =>
    part.href ? (
      <ShellLink key={i} href={part.href} className="text-accent underline underline-offset-2" onClick={(event) => plainClick(event) && onFollow?.()} data-proposal-made={part.text}>
        {part.text}
      </ShellLink>
    ) : (
      <Fragment key={i}>{part.text}</Fragment>
    ),
  )
}

function ProposalCard({
  message,
  proposal,
  busy,
  place,
  testsWrite,
  problem,
  locale,
  orgId,
  onApply,
  onTakeBack,
  onAskConfirm,
  onFollow,
  onWrite,
  withText = false,
}: {
  message: AgentChatMessage
  proposal: AgentChatProposal
  busy: boolean
  withText?: boolean | undefined
  /** Why this proposal's button was refused just now. */
  problem?: AgentProblem | null
  place: ChatPlace | null
  /** TST-2: the person may create test cases (Create drafts). */
  testsWrite?: boolean | null | undefined
  locale: string
  orgId?: string | undefined
  onApply(messageId: string, proposalId: string): void
  onTakeBack?: AskAgentViewProps['onTakeBack']
  onAskConfirm?: AskAgentViewProps['onAskConfirm']
  onFollow?(): void
  /** DOC-7: asks the agent to write the specs a structure made. */
  onWrite?: (() => void) | undefined
}) {
  const { t } = useTranslation()
  const applied = proposal.applied
  const line = useMemo(() => proposalLine(proposal, t, withText), [proposal, t, withText])
  const href = createdHref(proposal, place)
  const readHref = withText && place && !applied && isWrittenPage(proposal) ? takeOverPath(place.orgSlug, place.projectKey, { chat: message.chatId, answer: message.id }, { messageId: message.id, proposalId: proposal.id }) : null
  const back = takenBackLine(proposal, t, locale)
  const backId = useId()
  const links = place ? madeLinks(proposal, place) : NO_LINKS
  // the pressed button goes away with what it did: whoever pressed it goes on at the sentence that says so, and hears it
  const said = useRef<HTMLParagraphElement>(null)
  const isPressed = useRef(false)
  const state = applied ? 'applied' : back
  useEffect(() => {
    if (isPressed.current) said.current?.focus()
    isPressed.current = false
  }, [state])
  // an answer can propose twenty documents: each "Create" says of which proposal it is
  const aboutId = useId()
  const Button = proposal.kind === 'delete' ? DangerButton : PrimaryButton
  /** The second click of a double click may land on the button that stands there by then, and would do the opposite. */
  const once = (go: () => void) => (event: MouseEvent) => {
    if (event.detail > 1) return
    isPressed.current = true
    go()
  }
  const press = once(() =>
    pressProposal(
      proposal,
      () => onApply(message.id, proposal.id),
      (p) => onAskConfirm?.(message.id, p),
    ),
  )
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border p-2" data-chat-proposal={proposal.id} data-proposal-kind={proposal.kind}>
      <p id={line === null ? aboutId : undefined} className="break-words text-label-sm font-medium">
        {proposal.summary}
      </p>
      {line !== null && (
        <p id={aboutId} className="break-words text-label-sm text-foreground/70">
          {line}
        </p>
      )}
      {proposal.kind === 'work_items' && proposal.phase && (
        <p className="break-words text-label-sm text-foreground/70" data-proposal-phase={proposal.phase.id ? 'existing' : 'new'}>
          {t(proposal.phase.id ? 'specs.agent.chat.proposal.phase' : 'specs.agent.chat.proposal.newPhase', { name: proposal.phase.name })}
        </p>
      )}
      {proposal.kind === 'document' && proposal.feature && (
        <p className="break-words text-label-sm text-foreground/70" data-proposal-feature={proposal.feature.id}>
          {t('specs.agent.chat.proposal.changesFeature', { feature: proposal.feature.title })}
        </p>
      )}
      {proposal.kind === 'document' && proposal.folder && !proposal.change && (
        <p className="break-words text-label-sm text-foreground/70" data-proposal-folder="">
          {t('specs.agent.chat.proposal.inFolder', { path: proposal.folder.join(' / ') })}
        </p>
      )}
      {proposal.kind === 'structure' && <ProposedStructure proposal={proposal} proposals={message.proposals} place={place} busy={busy} onWrite={onWrite} {...(onFollow ? { onFollow } : {})} />}
      {proposal.kind === 'work_items' && <ProposedWorkItems proposal={proposal} />}
      {proposal.kind === 'test_cases' && <ProposedTestCases proposal={proposal} />}
      {proposal.kind === 'work_item_changes' && <ProposedItemChanges proposal={proposal} place={place} {...(onFollow ? { onFollow } : {})} />}
      {proposal.kind === 'work_item_changes' && !applied && (
        <p className="text-label-sm text-foreground/70" data-proposal-note="">
          {itemChangesNote(proposal, t, locale)}
        </p>
      )}
      {proposal.kind === 'feedback' && <ProposedFeedbackChange proposal={proposal} applied={applied !== null} />}
      {proposal.kind === 'contract' && <ProposedContract proposal={proposal} applied={applied !== null} />}
      {proposal.kind === 'test_cases' && !applied && (
        <p className="text-label-sm text-foreground/70" data-proposal-note="">
          {proposal.update
            ? t(testsWrite === false ? 'specs.agent.chat.proposal.testCaseUpdateNotAllowed' : 'specs.agent.chat.proposal.testCaseUpdateNote', { key: testCaseKey(proposal.update.number) })
            : t(testsWrite === false ? 'specs.agent.chat.proposal.testCasesNotAllowed' : 'specs.agent.chat.proposal.testCasesNote')}
        </p>
      )}
      {proposal.kind === 'document' && proposal.markdown.trim() !== '' && !applied && (
        <details className="text-label-sm" data-proposal-text="">
          <summary className="cursor-pointer text-foreground/70">{t('specs.agent.chat.proposal.documentText')}</summary>
          <p className="mt-1 text-foreground/70">{t(proposal.documentType === 'note' ? 'specs.agent.chat.proposal.noteTextNote' : proposal.onePage ? 'specs.agent.chat.proposal.onePageTextNote' : withText && isWrittenPage(proposal) ? 'specs.agent.chat.proposal.pageTextNote' : 'specs.agent.chat.proposal.documentTextNote')}</p>
          <div role="group" aria-label={t('specs.agent.chat.proposal.documentText')} tabIndex={0} className={PROPOSED_TEXT}>
            <AnswerMarkdown text={proposal.markdown} citations={[]} place={place} diagrams files="words" />
          </div>
        </details>
      )}
      {proposal.kind === 'document' && !applied && orgId && <ProposalFlags message={message} proposal={proposal} orgId={orgId} />}
      {/* KB-4: a note that links work items proposed with it: they are created first for the links to open them */}
      {proposal.kind === 'document' && proposal.documentType === 'note' && !applied && agentChatProposalLinks(proposal.markdown).length > 0 && (
        <p className="text-label-sm text-foreground/70" data-proposal-links="">
          {t('specs.agent.chat.proposal.noteLinksNote')}
        </p>
      )}
      {back !== null && (
        <p ref={said} tabIndex={-1} className={`${SAID} break-words`} data-proposal-taken-back="">
          <LinkedNames text={back} links={links} {...(onFollow ? { onFollow } : {})} />
        </p>
      )}
      {applied ? (
        <p ref={said} tabIndex={-1} className={SAID} data-proposal-applied="">
          <LinkedNames text={appliedLine(proposal, applied, t)} links={links} {...(onFollow ? { onFollow } : {})} />
          {href && (
            <>
              {' '}
              <ShellLink href={href} className="text-accent underline underline-offset-2" onClick={(event) => plainClick(event) && onFollow?.()} data-proposal-created="">
                {t('specs.agent.chat.proposal.open')}
              </ShellLink>
            </>
          )}
        </p>
      ) : mayApply(proposal, testsWrite) ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button className="h-7 px-2 text-label-sm" disabled={busy || message.status === 'streaming'} onClick={press} aria-describedby={aboutId} data-proposal-apply={proposal.id}>
            {applyLabel(proposal, t)}
          </Button>
          {readHref && (
            <ShellLink href={readHref} className={`${SECONDARY_BUTTON_CLASS} h-7 px-2 text-label-sm`} aria-describedby={aboutId} onClick={(event) => plainClick(event) && onFollow?.()} data-proposal-read={proposal.id}>
              {t('specs.agent.chat.proposal.readPage')}
            </ShellLink>
          )}
        </div>
      ) : null}
      {onTakeBack && mayTakeBack(proposal, serverNow(), testsWrite) && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <SecondaryButton className="h-7 px-2 text-label-sm" disabled={busy} onClick={once(() => onTakeBack(message.id, proposal.id))} aria-describedby={`${aboutId} ${backId}`} data-proposal-take-back={proposal.id}>
            {t('specs.agent.chat.proposal.takeBack')}
          </SecondaryButton>
          <span id={backId} className="min-w-0 text-label-sm text-foreground/70">
            {t('specs.agent.chat.proposal.takeBackNote')}
          </span>
        </div>
      )}
      {/* a long answer is several screens high: above the chat nobody who pressed this button would see the sentence */}
      {problem && <ChatProblem problem={problem} />}
    </div>
  )
}

/** AGT-2.4: the documents the answer suggested or commented in, with how much and a link to each. */
function AnswerChanges({ message, place, onFollow }: { message: AgentChatMessage; place: ChatPlace | null; onFollow?(): void }) {
  const { t } = useTranslation()
  const headingId = useId()
  const changes = message.changes ?? []
  if (changes.length === 0) return null
  return (
    <section className="flex min-w-0 flex-col gap-1 rounded-md border border-border p-2" aria-labelledby={headingId} data-answer-changes="">
      <h3 id={headingId} className="text-label-sm font-medium">
        {t('specs.agent.chat.answerChanges.title')}
      </h3>
      <ul className="flex min-w-0 flex-col gap-0.5">
        {changes.map((c) => {
          const href = changeHref(c, message.chatId, place)
          const label = changeLabel(c)
          return (
            <li key={c.documentId} className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-label-sm" data-answer-change={c.documentId}>
              {href ? (
                <ShellLink
                  href={href}
                  className="min-w-0 break-words py-1 text-accent underline-offset-2 hover:underline"
                  onClick={(event) => {
                    if (!plainClick(event)) return
                    onFollow?.()
                  }}
                  data-answer-change-link=""
                >
                  {label}
                </ShellLink>
              ) : (
                <span className="min-w-0 break-words">{label}</span>
              )}
              <span className="text-foreground/70" data-answer-change-counts="">
                {changeCounts(c, t)}
              </span>
            </li>
          )
        })}
      </ul>
      {changes.some((c) => c.suggestions > 0) && <p className="text-label-sm text-foreground/70">{t('specs.agent.chat.answerChanges.note')}</p>}
    </section>
  )
}

/**
 * AGT-9: the chat as the person reads it: a steer right before the answer that read it (it was sent while that answer
 * was written, so it comes after the answer began), as the export and the agent's own conversation have it; and the
 * messages that wait at the end, in the order they are asked. The answer to the first of them starts while the next
 * ones still wait: these are older than that question's new place, and stood above it.
 */
export function inChatOrder(messages: readonly AgentChatMessage[]): AgentChatMessage[] {
  const present = new Set(messages.map((m) => m.id))
  const steers = new Map<string, AgentChatMessage[]>()
  for (const m of messages) if (m.steeredInto && present.has(m.steeredInto)) steers.set(m.steeredInto, [...(steers.get(m.steeredInto) ?? []), m])
  const out: AgentChatMessage[] = []
  for (const m of messages) {
    if (m.status === 'queued' || (m.steeredInto && present.has(m.steeredInto))) continue
    out.push(...(steers.get(m.id) ?? []), m)
  }
  const waiting = messages.filter((m) => m.status === 'queued').sort((a, b) => (a.queuedAt ?? a.createdAt).localeCompare(b.queuedAt ?? b.createdAt))
  return [...out, ...waiting]
}

/** What the agent did already stays in sight, whatever it waits for now. An answer that only waits, for the code or in line, says that alone. */
const isProgressShown = (message: AgentChatMessage): boolean =>
  !(message.status === 'streaming' && isGettingCode(message)) || message.todo != null || (message.stepCount ?? 0) > 0 || (message.helpers?.length ?? 0) > 0

function Message({ message, props }: { message: AgentChatMessage; props: AskAgentViewProps }) {
  const { t } = useTranslation()
  const pressAll = useRef<(() => void) | null>(null)
  if (message.role === 'person') return <PersonMessage message={message} props={props} />
  const streaming = message.status === 'streaming'
  // NXT-2: the card of several models says how it ended, and its page asks them again
  const { several } = message
  const problem = endedEarly(message) === null && !several ? answerProblemKey(message) : null
  const note = toolsNoteKey(message)
  // TIM-1: a request to write says itself why it ended, and has its own way on
  const isEarly = endedEarly(message) !== null
  const again = props.onAskAgain && !props.setup && !isEarly && !several ? questionToAskAgain(props.state.messages, message.id) : null
  const text = visibleAnswerText(message.text, streaming)
  const gettingCode = streaming && isGettingCode(message)
  const lineCard = streaming && isInLine(message) ? props.line?.own : null
  const hasProgress = isProgressShown(message)
  const together = createdTogether(message)
  const pages = props.withText && props.place ? message.proposals.filter(isWrittenPage).length : 0
  const waitingPages = pages > 1 ? together.filter((id) => message.proposals.some((p) => p.id === id && isWrittenPage(p))) : []
  const createAll = ((together.length > 0 && props.onApplyAll) || pages > 1) && (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {pages > 1 && props.onApplyAll && props.takes && props.place ? (
        <CreateAllPages
          client={props.takes.client} orgId={props.takes.orgId} projectId={props.takes.projectId} place={props.place} message={message} pages={waitingPages} others={together.length - waitingPages.length} isBusy={props.state.busy}
          onOthers={() => props.onApplyAll!(message.id, together.filter((id) => !waitingPages.includes(id)))} pressRef={pressAll}
        />
      ) : together.length > 0 && props.onApplyAll && (
        <PrimaryButton className="h-7 px-2 text-label-sm" disabled={props.state.busy} onClick={() => void props.onApplyAll?.(message.id, together)} data-proposals-create-all="">
          {t('specs.agent.chat.proposal.createAll', { count: together.length })}
        </PrimaryButton>
      )}
      {pages > 1 && props.place && (
        <ShellLink href={takeOverPath(props.place.orgSlug, props.place.projectKey, { chat: message.chatId, answer: message.id })} className={`${SECONDARY_BUTTON_CLASS} h-7 px-2 text-label-sm`} onClick={(event) => plainClick(event) && props.onFollow?.()} data-proposals-read-all={pages}>
          {t('specs.agent.chat.proposal.readPages', { count: pages, pages: formatNumber(pages) })}
        </ShellLink>
      )}
    </div>
  )
  return (
    <li className={`flex flex-col gap-1.5 ${lineCard && !hasProgress ? '' : 'rounded-md border border-border px-2 py-1.5'}`} data-chat-message="agent" data-answer-status={message.status} aria-busy={streaming || undefined}>
      <span className="sr-only">{t('specs.agent.chat.agent')}</span>
      {several && <SeveralCard line={several} place={props.place} locale={props.locale} busy={props.state.busy} onStop={streaming && !props.setup ? props.onCancel : undefined} onFollow={props.onFollow} />}
      {props.progress && hasProgress && (
        <AnswerProgress message={message} messages={props.state.messages} hasText={text.trim() !== ''} progress={props.setup ? { ...props.progress, onGoOn: undefined } : props.progress} place={props.place} busy={props.state.busy} locale={props.locale} onFollow={props.onFollow} />
      )}
      {text.trim() ? (
        <AnswerMarkdown text={text} citations={streaming ? [] : message.citations} place={props.place} diagrams={!streaming} {...(props.onCiteHere ? { onCiteHere: props.onCiteHere } : {})} />
      ) : streaming && !gettingCode && !props.progress && !several ? (
        <AnswerWaiting since={begunAt(message)} />
      ) : null}
      {isEmptyAnswer(message) && !isEarly && !several && <p className="text-label-sm text-foreground" data-answer-empty="">{t('specs.agent.chat.noAnswer')}</p>}
      {message.status === 'canceled' && !problem && !isEarly && !several && <p className="text-label-sm text-foreground/65">{t('specs.agent.chat.canceled')}</p>}
      {problem && (
        <p className="text-label-sm text-destructive" data-answer-problem={message.errorCode ?? ''}>
          {t(problem)}
        </p>
      )}
      {(problem || message.work?.endedWhy === 'failed') && props.state.messages.at(-1)?.id === message.id && props.trouble?.(message)}
      {isEarly && (
        <WorkEnd
          message={message}
          busy={props.state.busy}
          locale={props.locale}
          onGoOn={props.setup || props.state.messages.at(-1)?.id !== message.id ? undefined : props.progress?.onGoOnWork}
          onTell={props.setup || props.state.messages.at(-1)?.id !== message.id ? undefined : props.onTell}
        />
      )}
      {!streaming && !isEarly && !!(message.nothingWritten ?? message.lastWritesFailed) && (
        <NothingWritten messageId={message.id} tries={message.nothingWritten ?? message.lastWritesFailed!} isPart={!message.nothingWritten} hasSteps={!!props.progress} />
      )}
      {again && (
        <SecondaryButton className="h-7 self-start px-2 text-label-sm" disabled={props.state.busy} onClick={() => props.onAskAgain?.(again)} data-answer-ask-again="">
          {t('specs.agent.chat.askAgain')}
        </SecondaryButton>
      )}
      {note && (
        <p className="text-label-sm text-foreground/70" data-answer-tools-note="">
          {t(note)}
        </p>
      )}
      {lineCard || <AnswerCode message={message} locale={props.locale} />}
      <QuotedCode message={message} />
      <KnowledgeRead message={message} place={props.place} />
      {(message.keptFiles ?? 0) > 0 && (
        <p className="text-label-sm text-foreground/70" data-answer-kept-files={message.keptFiles}>
          {t('specs.agent.chat.keptFiles', { count: message.keptFiles })}
        </p>
      )}
      {(message.privateFiles ?? 0) > 0 && (
        <p className="flex gap-1.5 text-label-sm text-foreground/70" data-answer-private-files={message.privateFiles}>
          <Lock aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          <span>{t('specs.agent.chat.privateFiles', { count: message.privateFiles })}</span>
        </p>
      )}
      {message.repositoriesNotRead && message.repositoriesNotRead.length > 0 && (
        <p className="text-label-sm text-foreground/70" data-answer-not-read={message.repositoriesNotRead.map(r => r.fullName).join(',')}>
          {t('specs.agent.chat.notRead', { count: message.repositoriesNotRead.length, repositories: namesInSentence(message.repositoriesNotRead.map(r => r.fullName), t, props.locale) })}
          {message.repositoriesNotRead.some(r => linkOpensIt(r.reason)) && (
            <>
              {' '}
              <a href="/account/git-accounts" className="font-medium underline" data-answer-not-read-link="">{t('specs.agent.chat.notReadLink')}</a>
            </>
          )}
        </p>
      )}
      {!streaming && !props.withText && message.modelFallback && (
        <p className="text-label-sm text-foreground/70" data-answer-model-fallback="">
          {t('specs.agent.chat.model.fallback')}
        </p>
      )}
      {!streaming && !props.withText && message.model && (
        <p className="text-label-sm text-foreground/65" data-answer-model="">
          {t('specs.agent.chat.model.answeredWith', { model: message.model })}
        </p>
      )}
      {props.progress && <AnswerCost message={message} locale={props.locale} />}
      {!streaming && props.withText && <ModelDetails of={message.id} model={message.model ?? null} by={message.answerModel} isFallback={message.modelFallback === true} hadHelpers={(message.helpers?.length ?? 0) > 0} />}
      {!streaming && message.skills && message.skills.length > 0 && (
        <p className="text-label-sm text-foreground/70" data-answer-skills="">
          {t('specs.agent.chat.skills.used', { count: message.skills.length, titles: skillTitles(message.skills, (title) => t('specs.agent.chat.skills.deleted', { title })).join(', ') })}
        </p>
      )}
      {!streaming && message.depth && <LookLine check={message.depth} actions={props.look?.(message.id)} locale={props.locale} />}
      {!streaming && <AnswerChanges message={message} place={props.place} {...(props.onFollow ? { onFollow: props.onFollow } : {})} />}
      {cardsInOrder(message.proposals).map((p) => (
        <Fragment key={p.id}>
          <ProposalCard
            message={message}
            proposal={p}
            busy={props.state.busy}
            place={props.place}
            testsWrite={props.state.testsWrite}
            problem={problemIsAt(props.state.problem, message.id, p.id) ? props.state.problem : null}
            locale={props.locale}
            orgId={props.orgId}
            onApply={props.onApply}
            onTakeBack={props.onTakeBack}
            onAskConfirm={props.onAskConfirm}
            withText={props.withText}
            onWrite={props.onAsk && props.state.messages.at(-1)?.id === message.id ? () => props.onAsk?.(t('specs.agent.chat.proposal.structureWriteRequest')) : undefined}
            {...(props.onFollow ? { onFollow: props.onFollow } : {})}
          />
          {/* a long answer has it at the structure too, which names all that it makes */}
          {p.id === together[0] && p.kind === 'structure' && together.length > 3 && (pages > 1 && props.takes ? (
            <PrimaryButton className="h-7 self-start px-2 text-label-sm" disabled={props.state.busy} onClick={() => pressAll.current?.()} data-proposals-create-all="">{t('specs.agent.chat.proposal.createAll', { count: together.length })}</PrimaryButton>
          ) : createAll)}
        </Fragment>
      ))}
      {createAll}
      {!streaming && props.answerCard?.messageId === message.id && props.answerCard.card}
      {((message.questions?.length ?? 0) > 0 || message.taken) && !streaming && (
        <QuestionsCard
          message={message}
          questions={message.questions ?? []}
          {...(message.taken ? { taken: { lists: message.taken, orgId: props.orgId ?? null, chatId: message.chatId, mayKeep: props.mayKeep === true } } : {})}
          standing={cardStanding(props.state.messages, message)}
          busy={props.state.busy}
          locale={props.locale}
          onAnswer={(answers) => props.onAnswer?.(answers)}
          {...(props.withText
            ? { course: { stand: (at) => standOf(props.state.messages, message, at), isPlan: message.planOnly === true, ask: props.askPeople ?? null, pointHref: props.pointHref ?? (() => null), closedBy: wentOnWith(props.state.messages, message) } }
            : {})}
        />
      )}
    </li>
  )
}

/**
 * Delete chat, which asks in its own place. The button pressed goes away with each step, so the focus moves on: to Keep it
 * when it asks, and back to Delete chat when the chat is kept. `children` stand before the button while it does not ask.
 */
function DeleteChat(props: { confirming: boolean; busy: boolean; onAsk(): void; onKeep(): void; onDelete(): void; children: ReactNode }) {
  const { t } = useTranslation()
  const keep = useRef<HTMLButtonElement>(null)
  const ask = useRef<HTMLButtonElement>(null)
  const shown = useRef(props.confirming)
  useEffect(() => {
    if (shown.current === props.confirming) return
    shown.current = props.confirming
    ;(props.confirming ? keep : ask).current?.focus()
  }, [props.confirming])
  if (!props.confirming)
    return (
      <>
        {props.children}
        <SecondaryButton ref={ask} className="h-7 px-2 text-label-sm" disabled={props.busy} onClick={props.onAsk} data-chat-delete="">
          {t('specs.agent.chat.delete')}
        </SecondaryButton>
      </>
    )
  return (
    <span role="group" aria-label={t('specs.agent.chat.deleteConfirm')} className="flex items-center gap-1.5" data-chat-delete-confirm="">
      <span className="text-label-sm">{t('specs.agent.chat.deleteConfirm')}</span>
      <DangerButton className="h-7 shrink-0 whitespace-nowrap px-2 text-label-sm" disabled={props.busy} onClick={props.onDelete} data-chat-delete-yes="">
        {t('specs.agent.chat.deleteYes')}
      </DangerButton>
      <SecondaryButton ref={keep} className="h-7 shrink-0 whitespace-nowrap px-2 text-label-sm" onClick={props.onKeep} data-chat-delete-no="">
        {t('specs.agent.chat.deleteNo')}
      </SecondaryButton>
    </span>
  )
}

/**
 * AGT-9: the second live region's words: that the message sent last waits, or went into the answer being written. A
 * region reads its words again only when they change, so a second one of a kind differs by a no-break space.
 */
export function queueWords(messages: readonly AgentChatMessage[], t: (key: string, values?: Record<string, unknown>) => string): string {
  const streaming = streamingAnswer(messages)
  if (!streaming) return ''
  const sent = [...waitingMessages(messages), ...messages.filter((m) => m.steeredInto === streaming.id)]
  const last = [...sent].sort((a, b) => (a.queuedAt ?? a.createdAt).localeCompare(b.queuedAt ?? b.createdAt)).at(-1)
  return last ? `${t(last.steeredInto ? 'specs.agent.chat.queue.steeredLive' : 'specs.agent.chat.queue.queuedLive')}${sent.length % 2 === 0 ? '\u00a0' : ''}` : ''
}

function summaryWords(summary: AgentChatMessage, t: (key: string) => string): string {
  if (summary.status === 'streaming') return t('specs.agent.chat.summary.writing')
  if (summary.status === 'done') return t('specs.agent.chat.summary.written')
  return t(summary.status === 'canceled' ? 'specs.agent.chat.summary.stopped' : 'specs.agent.chat.summary.failed')
}

/** The live region's words: the last whole sentence of the streaming answer, then that it ended. */
export function liveWords(messages: readonly AgentChatMessage[], t: (key: string, values?: Record<string, unknown>) => string, locale = 'en'): string {
  const last = [...messages].reverse().find((m) => m.role === 'agent')
  if (!last) return ''
  // LIV-6: a summary is read whole once it is there, and not as it is written
  if (last.summary) return summaryWords(last, t)
  // TIM-1: longer work is read out once a minute (`useWorkWords`)
  if (workNow(last)) return ''
  const early = endedEarly(last)
  if (early && last.work) return `${isNothingWritten(last) ? `${t('specs.agent.chat.work.nothing')} ` : ''}${endWords(early, last.work, { organisation: null }, t, locale)}`
  if (last.status === 'streaming') return sentencesOf(visibleAnswerText(last.text, true), false).at(-1) ?? ''
  const problem = answerProblemKey(last)
  if (problem) return t(problem)
  // GRN-2: an answer that asked says how many questions wait
  const asked = last.status === 'done' && messages.at(-1)?.id === last.id ? (last.questions?.length ?? 0) : 0
  // DPH-8: and one that showed what it took says so first
  const took = last.status === 'done' && messages.at(-1)?.id === last.id ? (last.taken ?? []).reduce((sum, list) => sum + list.lines.length, 0) : 0
  if (took > 0) return `${t('specs.taken.card.asked', { count: took })}${asked > 0 ? ` ${t('specs.agent.chat.questions.asked', { count: asked })}` : ''}`
  if (asked > 0) return t('specs.agent.chat.questions.asked', { count: asked })
  return last.status === 'done' ? t('specs.agent.chat.answered') : t('specs.agent.chat.canceled')
}

export function AskAgentView(props: AskAgentViewProps) {
  const { t } = useTranslation()
  const { state } = props
  const streaming = streamingAnswer(state.messages)
  const chars = [...state.draft].length
  const tooLong = chars > AGENT_CHAT_LIMITS.messageChars
  // AGT-4.3: the files go once they are ready; one that did not arrive and an item that is gone are removed first
  const waiting = filesBusy(state.files)
  const failed = filesFailed(state.files)
  const gone = state.references.some((r) => r.gone)
  // AGT-9: while an answer streams, Queue (the default) and Steer, while they are on and fewer than 3 wait
  const queuing = !!streaming && props.queueOn === true
  const queueFull = queuing && waitingMessages(state.messages).length >= AGENT_CHAT_LIMITS.queuedPerChat
  // LIV-6: a question closes the summary, so one that is being corrected is kept or left first
  const isCorrecting = props.memory != null && props.memory.draft !== null && shownSummary(state.messages)?.isOpen === true
  const canSend = !state.busy && (!streaming || (queuing && !queueFull)) && state.draft.trim().length > 0 && !tooLong && !waiting && !failed && !gone && !isCorrecting
  // NXT-2: nothing goes into what several models read alike
  const canSteer = canSend && queuing && steerable(state) && !streaming?.several
  // AGT-4.3: files dropped anywhere on the chat (not only on the box): a drop beside it would open the file instead
  const [dropping, setDropping] = useState(false)
  const takesFiles = !!props.onAddFiles && props.filesOn !== false && !props.setup
  const withFiles = (e: DragEvent) => takesFiles && Array.from(e.dataTransfer?.types ?? []).includes('Files')
  const drop = {
    onDragOver: (e: DragEvent) => {
      if (!withFiles(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      if (!dropping) setDropping(true)
    },
    onDragLeave: (e: DragEvent) => {
      if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return
      setDropping(false)
    },
    onDrop: (e: DragEvent) => {
      setDropping(false)
      if (!withFiles(e)) return
      e.preventDefault()
      const files = Array.from(e.dataTransfer.files)
      if (files.length > 0) props.onAddFiles?.(files)
    },
  }
  const submit = (e: SyntheticEvent) => {
    e.preventDefault()
    if (canSend) props.onSend(streaming ? 'queue' : undefined)
  }
  const open = (state.current?.id === state.chatId ? state.current : null) ?? state.chats?.find((c) => c.id === state.chatId) ?? null
  // the drawer and a page may both show the view: ids of their own
  const id = useId()
  const headingId = `${id}-heading`
  const questionId = `${id}-question`
  const hintId = `${id}-hint`
  const split = props.layout === 'split'
  const chat = (
    <ChatBody
      props={props}
      streaming={streaming}
      open={open}
      canSend={canSend}
      queue={{ on: queuing, full: queueFull, canSteer }}
      chars={chars}
      tooLong={tooLong}
      waiting={waiting}
      failed={failed}
      gone={gone}
      dropping={dropping}
      isCorrecting={isCorrecting}
      submit={submit}
      ids={{ questionId, hintId }}
    />
  )
  const help = (
    <details className="group text-label-sm text-secondary" data-chat-help="">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-1 py-1 hover:text-accent">
        <Info aria-hidden className="size-4 text-accent" />
        {t('specs.agent.drawer.help')}
        <ChevronDown aria-hidden className="ms-auto size-3.5 group-open:rotate-180" />
      </summary>
      <p className="mt-1 rounded-lg border border-border bg-raised p-3 leading-relaxed">{t(props.part ? 'specs.agent.chat.introPart' : 'specs.agent.chat.intro')}</p>
    </details>
  )
  // the page has its name in its bar, and begins with the chats; who sees them and what the agent may do stands at the end
  return (
    <section className={`flex min-w-0 flex-col ${split ? '' : 'gap-4'}`} aria-labelledby={headingId} data-agent-chat="" data-agent-chat-layout={split ? 'split' : 'stack'} {...drop}>
      <h2 id={headingId} className="sr-only">{t('specs.agent.chat.title')}</h2>
      {!split && help}
      {split ? (
        <div className="flex min-w-0 flex-col md:grid md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]" data-chat-split="">
          <div className="min-w-0 border-b border-border bg-sunken md:rounded-es-xl md:border-e md:border-b-0">
            <div className="min-w-0 md:sticky md:top-0">
              <ChatList props={props} tall />
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-3 p-4 sm:p-5" data-chat-column="">
            {chat}
            {help}
          </div>
        </div>
      ) : (
        <>
          {props.tabs}
          <ChatList props={props} />
          <div className="flex min-w-0 flex-col gap-3" data-chat-column="">{chat}</div>
        </>
      )}
    </section>
  )
}

/** The open chat: its setup card or problem, its title and Delete, its messages, Cancel, the chip and the question box. */
function ChatBody({ props, streaming, open, canSend, queue, chars, tooLong, waiting, failed, gone, dropping, isCorrecting, submit, ids }: {
  props: AskAgentViewProps
  streaming: AgentChatMessage | null
  open: AgentChat | null
  canSend: boolean
  /** AGT-9: Queue and Steer while the answer streams; the queue full; Steer possible (text only). */
  queue: { on: boolean; full: boolean; canSteer: boolean }
  chars: number
  tooLong: boolean
  waiting: boolean
  failed: boolean
  gone: boolean
  dropping: boolean
  /** LIV-6: the person corrects the summary with which the chat begins. */
  isCorrecting: boolean
  submit(e: SyntheticEvent): void
  ids: { questionId: string; hintId: string }
}) {
  const { t } = useTranslation()
  const { state } = props
  const { questionId, hintId } = ids
  const keepsPlace = useKeepPlace(props.progress !== undefined)
  const linesDone = useAnswerProgressWords(state.messages, props.progress !== undefined)
  const minutes = useWorkWords(state.messages, props.locale)
  const severalSteps = useSeveralWords(state.messages)
  const fileInput = useRef<HTMLInputElement>(null)
  const refsOn = !!props.onOpenPicker && props.referencesOn !== false
  const filesOn = !!props.onAddFiles && props.filesOn !== false
  // AGT-4.3: `@` typed where a word starts opens the picker; an address such as ana@example.com does not
  const onQuestion = (value: string, caret: number | null) => {
    const before = state.draft
    props.onDraft(value)
    const at = (caret ?? value.length) - 1
    if (!refsOn || value.length !== before.length + 1 || value[at] !== '@') return
    if (value.slice(0, at) + value.slice(at + 1) !== before) return
    if (startsMention(value.slice(0, at).split('\n').pop() ?? '')) props.onOpenPicker?.(at)
  }
  // a pasted screenshot is attached; pasted text (which may come with a picture of itself) is text
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = filesOn ? copiedFiles(e.clipboardData) : []
    if (files.length === 0) return pasteQuestion(e)
    e.preventDefault()
    props.onAddFiles?.(files)
  }
  const onChooseSkill = props.onChooseSkill
  const offer: SkillOffer | null = onChooseSkill ? (props.skills ?? null) : null
  // the setup card says in its own words that the agent is not ready
  const problem = props.setup && state.problem && NOT_READY_PROBLEMS.has(state.problem.key) ? null : state.problem
  const where = problemPlace(state.problem, state.messages)
  const { memory } = props
  const summary = memory ? shownSummary(state.messages) : null
  const messages = inChatOrder(summary ? state.messages.filter((m) => !m.summary) : state.messages)
  const goOn = memory && state.chatId !== null && !state.opening ? { chatId: state.chatId, part: memory, busy: state.busy, isAnswering: streaming !== null } : null
  const isFull = goOn !== null && isChatFull(state.messages)
  // #1854: the box of a chat that is under way keeps its place at the lower end of the panel, with Cancel (agent-drawer.css).
  // Beside a document (PGE-3) that of a new chat stands there too
  const isUnderWay = state.messages.length > 0
  const isDocked = !props.setup && !isFull && (props.layout === 'dock' || (props.progress !== undefined && props.layout !== 'split' && isUnderWay))
  const dockSpace = useDockSpace(isDocked)
  // there it says what is wrong and how much room is left, and what everybody read before the first question is for screen readers
  const isQuiet = isDocked && isUnderWay && !tooLong && !waiting && !failed && !gone && chars < AGENT_CHAT_LIMITS.messageChars * 0.8
  // TIM-4: the card of an answer that waits in line has the way to end it
  const inLine = streaming !== null && isInLine(streaming) && !!props.line?.own
  // TIM-1: the card of longer work says it, with its own Stop right above the box. Once there is text under the card it may have scrolled away
  const isSaidOnCard = streaming !== null && ((workNow(streaming) !== null && isProgressShown(streaming) && props.progress?.onStop !== undefined && streaming.text === '') || streaming.several !== undefined) && !props.progress?.connectingAgain
  const working = streaming && !isSaidOnCard && !(inLine && !props.progress?.connectingAgain) && (
    <div className="flex items-center gap-2" data-chat-streaming="">
      <span className="text-label-sm text-foreground/70" role={props.progress ? 'status' : undefined} data-chat-connecting-again={props.progress?.connectingAgain || undefined}>
        {t(props.progress?.connectingAgain ? 'specs.agent.chat.progress.connectingAgain' : streaming.summary ? 'specs.agent.chat.summary.writing' : 'specs.agent.chat.answering')}
      </span>
      <SecondaryButton className="h-7 px-2 text-label-sm" disabled={state.busy} onClick={props.onCancel} data-chat-cancel="">
        {t(workNow(streaming) ? 'specs.agent.chat.work.stop' : 'specs.agent.chat.cancel')}
      </SecondaryButton>
    </div>
  )
  // in a chat that is under way they stand over the box, and scroll away with the answer
  const onSuggested = (skill: ChatSkill | null) => {
    onChooseSkill?.(skill)
    // the question is still to be written
    if (skill) document.getElementById(questionId)?.focus()
  }
  const suggestions = isDocked && offer && onChooseSkill && <SuggestedSkills skills={suggestedSkills(offer.state.skills, offer.categories)} isLoading={isOnTheWay(offer)} chosen={state.skill} onChoose={onSuggested} />
  // DPH-8: a picture that the model cannot look at
  const work = state.skill ? 'build' : workOfQuestion(state.draft)
  const holdsPicture = state.files.some((f) => isKnowledgeImageType(f.contentType) && f.status !== 'failed' && f.status !== 'refused')
  const blind = props.withText && props.onChooseModel && holdsPicture ? blindModel(props.models ?? null, work) : null
  return (
    <>
      {props.isSetupOnTheWay && <div data-answer-waits="" />}
      {props.setup}
      {props.setupDone && !props.setup && (
        <div data-agent-setup-done="">
          <Notice tone="info">{t('specs.agent.setup.ready')}</Notice>
        </div>
      )}
      {problem !== null && where === 'top' && <ChatProblem problem={problem} />}
      {state.chatId !== null && (
        <div className="flex flex-wrap items-center gap-1.5">
          {/* where there is no room for all, the buttons go to a line of their own before the name is cut to a word */}
          <span className="min-w-0 grow basis-36 truncate text-label-sm font-medium" data-chat-title="">
            {/* a chat that is not in the list (an area's of a recovery run) has no title here until it was read */}
            {open ? open.title || t('specs.agent.chat.untitled') : null}
          </span>
          {open?.archivedAt && (
            <span className="shrink-0 rounded border border-border px-1 text-label-sm text-foreground/65" data-chat-title-archived="">
              {t('specs.agent.chat.history.archived')}
            </span>
          )}
          {goOn && state.messages.length > 0 && <MemoryRing key={goOn.chatId} {...goOn} messageCount={state.messages.length} locale={props.locale} />}
          {open && props.onChatAction && <ChatMenu chat={open} canDownload={props.canDownload ?? false} onAction={props.onChatAction} extraItems={props.chatMenuItems?.(open) ?? []} place="header" />}
          <DeleteChat
            confirming={props.confirmingDelete === state.chatId}
            busy={state.busy}
            onAsk={() => props.onAskDelete(state.chatId)}
            onKeep={() => props.onAskDelete(null)}
            onDelete={() => props.onDelete(state.chatId!)}
          >
            {props.onShare && canShareChat(state.messages) && (
              <SecondaryButton className="h-7 px-2 text-label-sm" aria-haspopup="dialog" disabled={state.busy} onClick={props.onShare} data-chat-share="">
                {t('specs.agent.chat.share.open')}
              </SecondaryButton>
            )}
          </DeleteChat>
        </div>
      )}
      {/* AUTO-1.3: a chat an automation's run started (as this person), with its run */}
      {state.chatId !== null && open?.automation && (
        <p className="flex flex-wrap items-center gap-x-2 text-label-sm text-foreground/70" data-chat-automation={open.automation.id}>
          <span>{t('specs.agent.chat.fromAutomation', { name: open.automation.name })}</span>
          {open.automation.runId && props.place && (
            <ShellLink href={automationRunPath(props.place.orgSlug, props.place.projectKey, open.automation.runId)} className="underline underline-offset-2" data-chat-automation-run="">
              {t('specs.agent.chat.openRun')}
            </ShellLink>
          )}
        </p>
      )}
      {state.opening ? (
        <LoadingStatus>{t('specs.agent.chat.loading')}</LoadingStatus>
      ) : (
        <ol ref={keepsPlace} className="flex flex-col gap-2" aria-label={t('specs.agent.chat.messages')} data-chat-messages="">
          {summary && memory && (
            <SummaryCard
              key={summary.answer.id}
              summary={summary}
              part={memory}
              busy={state.busy}
              place={props.place}
              locale={props.locale}
              isCorrecting={isCorrecting}
              onOpen={props.onOpen}
              onCiteHere={props.onCiteHere}
            />
          )}
          {messages.map((m) => (
            <Fragment key={m.id}>
              {memory?.memory?.firstKnownMessageId === m.id && <MemoryLine />}
              <Message message={m} props={props} />
            </Fragment>
          ))}
        </ol>
      )}
      {/* before the long list of an empty chat, else nobody sees it there */}
      {props.line?.below}
      {props.starters && !props.setup && !state.opening && state.chatId === null && state.messages.length === 0 && (
        <SpecStarters
          draft={state.draft}
          place={props.place ?? null}
          onDraft={(text) => {
            props.onDraft(text)
            // the box has the request once this press was rendered: the caret goes to its end, where the person goes on
            requestAnimationFrame(() => {
              const box = document.getElementById(questionId)
              if (!(box instanceof HTMLTextAreaElement)) return
              box.focus()
              box.setSelectionRange(box.value.length, box.value.length)
            })
          }}
        />
      )}
      <p className="sr-only" aria-live="polite" data-chat-live="">
        {liveWords(state.messages, t, props.locale)}
      </p>
      <p className="sr-only" aria-live="polite" data-chat-queue-live="">
        {queueWords(state.messages, t)}
      </p>
      <p className="sr-only" aria-live="polite" data-chat-todo-live="">
        {linesDone}
      </p>
      <p className="sr-only" aria-live="polite" data-chat-work-live="">
        {minutes || severalSteps}
      </p>
      <p className="sr-only" aria-live="polite" data-chat-code-live="">
        {/* the place in line is read out from beside its card */}
        {inLine ? '' : openingLiveWords(state.messages, t)}
      </p>
      {/* #2500: on the page of its own the box stands at the lower end of the window while the chat is short, and an answer that grows takes this room instead of pushing it down (project-frame.css) */}
      {props.layout === 'split' && isUnderWay && !props.setup && !isFull && <div className="project-ask-room -mt-3 grow" data-chat-room="" />}
      {!isDocked && working}
      {props.withText && !state.opening && (
        <Decided
          key={`decided ${state.chatId}`}
          messages={state.messages}
          isWaiting={state.busy || state.messages.some((m) => m.status === 'streaming' || m.status === 'queued')}
          isClosed={!props.onAnswer || isFull || Boolean(props.setup)}
          locale={props.locale}
          pointHref={props.pointHref ?? (() => null)}
          onAnswer={(answers) => props.onAnswer?.(answers)}
        />
      )}
      {goOn && memory?.memory?.continuedIn && <WentOn chat={memory.memory.continuedIn} onOpen={props.onOpen} />}
      {goOn && !isFull && <GoOnOffer {...goOn} messageCount={state.messages.length} locale={props.locale} />}
      {props.held}
      {props.changes}
      {!props.setup && props.code && <CodeRepositoriesLine state={props.code} reads={props.codeReads} locale={props.locale} onRetry={props.onRetryCode} />}
      {props.keepQuestions}
      {isDocked && <div data-chat-end="" />}
      {isUnderWay && !streaming && suggestions}
      {/* one element for both places: the box keeps its focus and its caret when the first question is asked */}
      <div ref={dockSpace} className={isDocked ? 'chat-dock' : 'contents'} {...(isDocked ? { 'data-chat-dock': '' } : {})}>
      {isDocked && working}
      {!isUnderWay && suggestions}
      {!props.setup && props.chip}
      {problem !== null && where === 'question' && <ChatProblem problem={problem} />}
      {!props.setup && isFull && <ChatFull {...goOn} locale={props.locale} />}
      {!props.setup && !isFull && (
        <form
          className={`flex min-w-0 flex-col gap-1.5 ${props.layout === 'split' ? 'rounded-md' : 'rounded-xl border border-border bg-raised p-3'} ${dropping ? 'outline-dashed outline-2 outline-offset-4 outline-accent' : ''}`}
          onSubmit={submit}
          data-chat-form=""
          {...(dropping ? { 'data-chat-dropping': '' } : {})}
        >
          <label htmlFor={questionId} className={isDocked ? 'sr-only' : 'text-label-sm font-medium'}>
            {t('specs.agent.chat.questionLabel')}
          </label>
          <BoxChips state={state} locale={props.locale} {...(props.onRemoveReference ? { onRemoveReference: props.onRemoveReference } : {})} {...(props.onRemoveFile ? { onRemoveFile: props.onRemoveFile } : {})} />
          {blind && <BlindModel blind={blind} disabled={state.busy || state.opening || props.models?.changing === true} onChoose={(model) => props.onChooseModel?.({ model })} />}
          <QuestionBox
            id={questionId}
            hintId={hintId}
            value={state.draft}
            onDraft={onQuestion}
            onPaste={onPaste}
            onSubmit={submit}
            placeholder={state.skill ? t('specs.agent.chat.skills.placeholder', { title: state.skill.title }) : t(refsOn ? 'specs.agent.chat.questionPlaceholderRefs' : 'specs.agent.chat.questionPlaceholder')}
            tooLong={tooLong}
            offer={offer}
            isDocked={isDocked}
            chosen={state.skill}
            {...(onChooseSkill ? { onChoose: onChooseSkill } : {})}
            {...(props.questionRef ? { questionRef: props.questionRef } : {})}
          />
          <PersonalDataHint text={state.draft} onHide={(next) => onQuestion(next, next.length)} />
          <div className="flex flex-col gap-0.5 text-label-sm text-destructive empty:hidden" aria-live="polite" data-chat-notices="">
            {state.notices.map((n, i) => (
              <p key={i} data-chat-notice={n.key}>
                {t(n.key, n.values)}
              </p>
            ))}
          </div>
          <p id={hintId} className={isQuiet ? 'sr-only' : `text-label-sm ${tooLong ? 'text-destructive' : 'text-foreground/65'}`} data-chat-hint="">
            {t(tooLong ? 'specs.agent.chat.tooLong' : props.layout === 'split' ? 'specs.agent.chat.hint' : 'specs.agent.drawer.hint', { count: formatNumber(chars, { locale: props.locale }), max: formatNumber(AGENT_CHAT_LIMITS.messageChars, { locale: props.locale }) })}
            {waiting && <> {t('specs.agent.chat.files.wait')}</>}
            {failed && <span data-chat-files-failed=""> {t('specs.agent.chat.files.removeFailed')}</span>}
            {gone && <> {t('specs.agent.chat.refs.removeGone')}</>}
            {offer && !tooLong && <span data-chat-skill-hint="">{` ${t('specs.agent.chat.skills.hint')}`}</span>}
          </p>
          {props.onPlanFirst && state.planFirst && (
            <p id={`${hintId}-plan`} className="text-label-sm text-foreground/70" data-chat-plan-first-hint="">
              {t('specs.agent.chat.planFirst.hint')}
            </p>
          )}
          {isCorrecting && (
            <p id={`${hintId}-correcting`} className="text-label-sm text-foreground/70" data-chat-correcting="">
              {t('specs.agent.chat.summary.editFirst')}
            </p>
          )}
          {queue.on && (
            <p id={`${ids.hintId}-queue`} className={isDocked && chars === 0 && !queue.full && !streaming?.summary ? 'sr-only' : 'text-label-sm text-foreground/70'} data-chat-queue-hint="">
              {queue.full
                ? t('specs.agent.chat.queue.full', { max: formatNumber(AGENT_CHAT_LIMITS.queuedPerChat, { locale: props.locale }) })
                : streaming?.summary
                ? t('specs.agent.chat.summary.queueHint')
                : inLine
                ? t('specs.agent.chat.line.queueHint')
                : streaming?.several
                ? t('specs.severalAnswers.queueHint')
                : `${t('specs.agent.chat.queue.hint')}${!steerable(state) ? ` ${t('specs.agent.chat.queue.steerTextOnly')}` : ''}`}
            </p>
          )}
          <div className="flex flex-wrap items-start gap-1.5" data-chat-actions="">
            {queue.on ? (
              <>
                <PrimaryButton type="submit" className="h-7 px-2 text-label-sm" disabled={!canSend} aria-describedby={`${ids.hintId}-queue`} data-chat-queue="">
                  {t('specs.agent.chat.queue.queue')}
                </PrimaryButton>
                {!streaming?.summary && !streaming?.several && !inLine && (
                  <SecondaryButton className="h-7 px-2 text-label-sm" disabled={!queue.canSteer} aria-describedby={`${ids.hintId}-queue`} onClick={() => props.onSend('steer')} data-chat-steer="">
                    {t('specs.agent.chat.queue.steer')}
                  </SecondaryButton>
                )}
              </>
            ) : (
              <PrimaryButton type="submit" className="h-7 px-2 text-label-sm" disabled={!canSend} data-chat-send="">
                {props.layout !== 'split' && <ArrowUp aria-hidden className="size-4" />}
                {state.busy && !streaming ? t('specs.agent.chat.sending') : t('specs.agent.chat.send')}
              </PrimaryButton>
            )}
            {refsOn && (
              <SecondaryButton className="h-7 px-2 text-label-sm" aria-haspopup="dialog" {...(isDocked ? { title: t('specs.agent.chat.refs.add') } : {})} onClick={() => props.onOpenPicker?.(null)} data-chat-mention="">
                {isDocked ? <><AtSign aria-hidden className="size-4" /><span className="sr-only">{t('specs.agent.chat.refs.add')}</span></> : t('specs.agent.chat.refs.add')}
              </SecondaryButton>
            )}
            {filesOn && (
              <>
                <SecondaryButton className="h-7 px-2 text-label-sm" {...(isDocked ? { title: t('specs.agent.chat.files.attach') } : {})} onClick={() => fileInput.current?.click()} data-chat-attach="">
                  {props.layout !== 'split' && <Paperclip aria-hidden className={isDocked ? 'size-4' : 'size-3.5'} />}
                  {isDocked ? <span className="sr-only">{t('specs.agent.chat.files.attach')}</span> : t('specs.agent.chat.files.attach')}
                </SecondaryButton>
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  accept={KNOWLEDGE_ACCEPT}
                  hidden
                  tabIndex={-1}
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? [])
                    // the same file can be picked again after its chip was removed
                    e.target.value = ''
                    if (files.length > 0) props.onAddFiles?.(files)
                  }}
                  data-chat-file-input=""
                />
              </>
            )}
            {props.onPlanFirst && (
              <label htmlFor={`${questionId}-plan`} className="flex h-7 items-center gap-1.5 text-label-sm text-foreground/80">
                <input
                  id={`${questionId}-plan`}
                  type="checkbox"
                  checked={state.planFirst === true}
                  onChange={(e) => props.onPlanFirst?.(e.target.checked)}
                  className="size-4 accent-[var(--color-accent)]"
                  {...(state.planFirst ? { 'aria-describedby': `${hintId}-plan` } : {})}
                  data-chat-plan-first-switch=""
                />
                {t('specs.agent.chat.planFirst.label')}
              </label>
            )}
            {((props.models && props.onChooseModel) || props.several) && (
              <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-start justify-end gap-x-1" data-chat-model-wrap="">
                {props.several && (
                  <AskSeveral
                    {...props.several}
                    question={() => ({ text: state.draft, ...withContext(props.several!.context()), ...(state.references.length > 0 ? { references: state.references.map((r) => r.ref) } : {}) })}
                    notNow={streaming ? t('specs.severalAnswers.ask.streaming') : state.draft.trim() === '' ? t('specs.severalAnswers.ask.noText') : tooLong ? t('specs.severalAnswers.ask.tooLong') : waiting || failed || gone ? t('specs.severalAnswers.ask.files') : isCorrecting ? t('specs.agent.chat.summary.editFirst') : null}
                    leavesOut={state.skill !== null || state.planFirst === true}
                    locale={props.locale}
                    disabled={state.busy || state.opening}
                  />
                )}
                {props.models && props.onChooseModel && (
                  <ChatModelChoice
                    offer={props.models}
                    work={work}
                    isTyped={state.draft.trim() !== ''}
                    disabled={state.busy || state.opening || props.models.changing}
                    onChoose={props.onChooseModel}
                  />
                )}
              </div>
            )}
            {props.orgId && props.place && <UseSign orgId={props.orgId} slug={props.place.orgSlug} works={['specs']} isWorking={state.busy} className="ms-auto" />}
          </div>
        </form>
      )}
      </div>
    </>
  )
}

const withContext = (context: SendOptions['context']) => (context === undefined ? {} : { context })

/** The store's state for React. */
function useChatState(store: ChatStore): ChatState {
  return useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
}

export interface AskAgentProps {
  store: ChatStore
  /** SGN-7: the person has a role on a part of the project only: its skills and its code are not offered. */
  part?: boolean
  /** DPH-8: the person may add files to the project's Knowledge: a picture that criteria rest on is kept there. */
  mayKeep?: boolean
  /** DOC-7: a new chat offers to write, order or update the specification (`SpecStarters.tsx`). */
  starters?: AskAgentViewProps['starters']
  place: ChatPlace | null
  onCiteHere?: AskAgentViewProps['onCiteHere']
  /** ACC-2: the project whose agent's readiness decides between the question box and the setup card. */
  readiness?: { client: ReadinessClient; orgId: string; orgSlug: string; projectId: string }
  /** AGT-1: what each question carries, read when it is sent (the drawer's chip). */
  sendOptions?: () => SendOptions
  chip?: ReactNode
  questionRef?: Ref<HTMLTextAreaElement>
  layout?: AskAgentViewProps['layout']
  /** EDT-1.2: where the open chat's Agent changes box reads and decides; without it, no box. */
  changes?: AgentChangesSource
  /** AGT-4.3: where the `@` picker searches and whose members it offers; without it, no `@` and no files. */
  pick?: PickSource
  /** AGT-3.2: where the project's skills are read, and the categories the page suggests. */
  skills?: AgentSkillsSource
  /** AGT-6: where the open chat is shared on work items; without it, no Share. */
  share?: ShareSource
  /** AGT-5: the drawer's tabs, above the list. */
  tabs?: ReactNode
  /** AGT-5: Download is offered (the client can download). */
  canDownload?: boolean
  /** AGT-5: items a later story adds to the chat menu (AGT-6's Share). */
  chatMenuItems?(chat: AgentChat): readonly ChatMenuItem[]
  /** AGT-7: where the models a chat may name are read; without it, no Model picker. */
  models?: AgentModelsSource
}

/** AGT-7: the project whose agent's models the Model picker offers. */
export interface AgentModelsSource {
  client: ModelsClient
  orgId: string
  projectId: string
}

/** AGT-7: the project's models while `specs.agent_chat_models` is on (null otherwise), read once the view shows. */
function useModelsList(s: AgentModelsSource | undefined): { state: ModelsState; load(opts?: { force?: boolean }): void } | null {
  const on = useFlag('specs.agent_chat_models', s?.orgId ?? null)
  const client = s?.client
  const orgId = s?.orgId
  const projectId = s?.projectId
  const source = useMemo(() => (client && orgId && projectId && on ? modelsSourceFor(client, orgId, projectId) : null), [client, orgId, projectId, on])
  const state = useModels(source)
  useEffect(() => void source?.load(), [source])
  const load = useCallback((opts?: { force?: boolean }) => void source?.load(opts), [source])
  return useMemo(() => (source ? { state, load } : null), [source, state, load])
}

/** AGT-5: what Pin, Archive and their undoing change, as the menu's buttons send it. */
export const CHAT_ACTION_CHANGES = {
  pin: { pinned: true },
  unpin: { pinned: false },
  archive: { archived: true },
  unarchive: { archived: false },
} as const satisfies Partial<Record<ChatAction, { pinned?: boolean; archived?: boolean }>>

/** AGT-5: the sentence a screen reader hears once a menu action is done. */
const ACTION_SAID: Record<keyof typeof CHAT_ACTION_CHANGES, string> = {
  pin: 'specs.agent.chat.history.said.pinned',
  unpin: 'specs.agent.chat.history.said.unpinned',
  archive: 'specs.agent.chat.history.said.archived',
  unarchive: 'specs.agent.chat.history.said.unarchived',
}

export interface PickSource {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  projectId: string
}

/** AGT-4.3: what the chat's `@` offers: what a question can point at (not a design component). */
export const CHAT_PICK_KINDS: readonly MentionTargetKind[] = ['document', 'work_item', 'knowledge', 'feedback', 'theme']

/** Sets a ref of either kind (the drawer's callback, a test's object). */
function setRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') ref(value)
  else if (ref) (ref as { current: T | null }).current = value
}

/** AGT-4.3: the project's members the picker offers, read when it first opens, by name. The items can still be picked where they could not be read. */
function usePeople(pick: PickSource | undefined, wanted: boolean): Choices<MentionPerson> {
  const [hasAsked, setHasAsked] = useState(wanted)
  if (wanted && !hasAsked) setHasAsked(true)
  const { client, orgId, projectId } = pick ?? {}
  return useChoices<MentionPerson>(
    'people',
    useMemo(
      () =>
        hasAsked && client && orgId && projectId
          ? async () => (await allMembers(client, { orgId, projectId })).flatMap((m) => (m.displayName && !m.accountDeleted ? [{ userId: m.userId, name: m.displayName }] : []))
          : null,
      [hasAsked, client, orgId, projectId],
    ),
  )
}

export interface AgentSkillsSource {
  client: SkillsClient
  orgId: string
  projectId: string
  categories?: readonly SkillCategoryName[]
}

const NO_CATEGORIES: readonly SkillCategoryName[] = []

/** AGT-3.2: the project's skills while `specs.agent_chat_skills` is on (null otherwise). */
function useSkillOffer(s: AgentSkillsSource | undefined): AskAgentViewProps['skills'] {
  const on = useFlag('specs.agent_chat_skills', s?.orgId ?? null)
  const client = s?.client
  const orgId = s?.orgId
  const projectId = s?.projectId
  const source = useMemo(() => (client && orgId && projectId && on ? skillsSourceFor(client, orgId, projectId) : null), [client, orgId, projectId, on])
  const state = useSkills(source)
  const categories = s?.categories ?? NO_CATEGORIES
  const load = useCallback((opts?: { force?: boolean }) => void source?.load(opts), [source])
  return useMemo(() => (source ? { state, categories, load } : null), [source, state, categories, load])
}

export interface AgentChangesSource {
  client: ChangesClient
  orgId: string
  projectId: string
  /** A document's link in the box was followed. */
  onFollow?(): void
}

/** The id and status of the chat's last answer: the box reads its counts again when it changes. */
export function lastAnswerKey(messages: readonly AgentChatMessage[]): string {
  const last = [...messages].reverse().find((m) => m.role === 'agent')
  return last ? `${last.id}:${last.status}` : ''
}

/** ACC-2: the setup card while the project's agent has no AI connection it can use, and whether it just went away. */
function useSetupCard(r: AskAgentProps['readiness']): { setup: ReactNode; setupDone: boolean; isSetupOnTheWay: boolean } {
  const state = useAgentReadiness(r?.client ?? null, r?.orgId ?? '', r?.projectId ?? '')
  const setupDone = useBecameReady(state, 'chat')
  const setup =
    r && needsSetup(state, 'chat') && state.readiness ? (
      <AgentSetupCard client={r.client} orgId={r.orgId} orgSlug={r.orgSlug} readiness={state.readiness} onChanged={() => readinessStoreFor(r.client, r.orgId, r.projectId).reload()} />
    ) : null
  return { setup, setupDone, isSetupOnTheWay: r !== undefined && r !== null && isReadinessOnTheWay(state) }
}

/** The view with its store: the editor's tab and the project page. */
export function AskAgent({ store, place, onCiteHere, readiness, sendOptions, chip, questionRef, layout, changes, pick, skills, share, tabs, canDownload, chatMenuItems, models, part = false, mayKeep = false, starters = false }: AskAgentProps) {
  const { i18n, t } = useTranslation()
  const state = useChatState(store)
  // AGT-5: answers that end while this view shows the chat are read
  useEffect(() => store.attach(), [store])
  const [renaming, setRenaming] = useState<AgentChat | null>(null)
  const [said, setSaid] = useState('')
  // the sentence of a menu action that was refused or failed: the next action takes it away (it would read as its own)
  const actionProblem = useRef<AgentProblem | null>(null)
  const showActionProblem = useCallback(
    (problem: AgentProblem) => {
      actionProblem.current = problem
      store.showProblem(problem)
    },
    [store],
  )
  const clearActionProblem = useCallback(() => {
    if (actionProblem.current !== null && store.snapshot().problem === actionProblem.current) store.showProblem(null)
    actionProblem.current = null
  }, [store])
  const onChatAction = useCallback(
    (chat: AgentChat, action: ChatAction) => {
      const title = chat.title || t('specs.agent.chat.untitled')
      clearActionProblem()
      if (action === 'rename') {
        setRenaming(chat)
        return
      }
      setSaid('')
      if (action === 'download') {
        void store.download(chat.id).then((out) => {
          if (out.ok) setSaid(t('specs.agent.chat.history.said.downloaded', { title }))
          else if (out.problem) showActionProblem(out.problem)
        })
        return
      }
      // a chat that is pinned stands elsewhere in the list, and its menu button is another one: the focus goes along. The row of a chat archived out
      // of the list goes away with its button: the focus goes to New chat
      const view = document.activeElement instanceof Element ? document.activeElement.closest('[data-agent-chat]') : null
      void store.update(chat.id, CHAT_ACTION_CHANGES[action]).then((out) => {
        if (!out.ok) {
          if (out.problem) showActionProblem(out.problem)
          return
        }
        setSaid(t(ACTION_SAID[action], { title }))
        if (view?.isConnected && isFocusLost()) (view.querySelector<HTMLElement>(`[data-chat-row="${chat.id}"] [data-chat-menu-button]`) ?? view.querySelector<HTMLElement>('[data-chat-new]'))?.focus()
      })
    },
    [store, t, clearActionProblem, showActionProblem],
  )
  // AGT-4.3: the picker, the files and the box's own hold of the question (the focus goes back to it)
  const referencesOn = useFlag('specs.agent_chat_references', pick?.orgId ?? null) && !!pick
  const filesOn = useFlag('specs.agent_chat_attachments', pick?.orgId ?? null) && !!pick
  // AGT-9: Queue and Steer while an answer streams
  const queueOn = useFlag('specs.agent_chat_queue', readiness?.orgId ?? pick?.orgId ?? share?.orgId ?? null)
  // GRN-7: the Plan first switch while its kill switch is on
  const planOn = useFlag('specs.agent_plan_first', readiness?.orgId ?? pick?.orgId ?? share?.orgId ?? null)
  // AGT-6: Share, for a person whose role may comment, while sharing is on
  // BIG-2: a page arrives with its text
  const withText = useSetFlag('specs.full_depth', changes?.orgId ?? pick?.orgId ?? null)
  // NXT-2: Ask several; a guest asks as usual
  const org = useOptionalCurrentOrg()
  const hasSeveral = useSetFlag(SEVERAL_FLAG, pick?.orgId ?? null) && !!pick && !org?.guest
  const several: AskAgentViewProps['several'] = hasSeveral
    ? {
        client: pick.client, orgId: pick.orgId, projectId: pick.projectId, settingsHref: org && mayConnect(org) ? `/o/${encodeURIComponent(org.slug)}/settings/ai` : null,
        context: () => sendOptions?.().context,
        onAsk: (asked) =>
          void store.send({ ...sendOptions?.(), several: { models: asked } }).then((sent) => {
            // the button that was pressed went with its list
            if (sent) question.current?.focus()
          }),
      }
    : undefined
  // EAS-2: one question at a time, and who else can be asked: by an editor, while open points are on
  const pointsOn = useFlag('specs.open_points', changes?.orgId ?? null)
  const userId = useSession().session?.user.id ?? null
  const mayAsk = withText && pointsOn && share?.canAsk === true
  const askPeople = useMemo(() => (mayAsk && userId && changes ? { client: changes.client, orgId: changes.orgId, projectId: changes.projectId, userId } : null), [mayAsk, userId, changes])
  const pointHref = useMemo(() => (place ? (number: number) => openPointPath(place.orgSlug, place.projectKey, number) : undefined), [place])
  const look = useLookOfChat(store, state, withText ? changes?.client : undefined, changes?.orgId ?? null)
  const sharingOn = useFlag('specs.agent_chat_sharing', share?.orgId ?? null) && !!share?.canShare
  const [sharing, setSharing] = useState<string | null>(null)
  const [picking, setPicking] = useState<{ at: number | null } | null>(null)
  const people = usePeople(pick, picking !== null)
  const messages = useAssigneesApart(pick, state.messages)
  const shown = useMemo(() => (messages === state.messages ? state : { ...state, messages }), [state, messages])
  const question = useRef<HTMLTextAreaElement | null>(null)
  const boxRef = useCallback(
    (node: HTMLTextAreaElement | null) => {
      question.current = node
      setRef(questionRef, node)
    },
    [questionRef],
  )
  /** What was typed after the `@` before the picker had the keyboard. */
  const typedAhead = useRef('')
  const typedSoFar = () => (typedAhead.current = picking?.at == null ? '' : typedAfterAt(store.snapshot().draft, picking.at, question.current?.selectionStart ?? 0))
  const closePicker = (chosen: boolean) => {
    const at = picking?.at ?? null
    setPicking(null)
    // an item chosen takes the place of the typed `@`, and of what was typed after it; Escape leaves it as typed
    const draft = store.snapshot().draft
    const caret = chosen && at !== null && draft[at] === '@' ? at : null
    if (caret !== null) store.setDraft(draft.slice(0, caret) + draft.slice(caret + 1 + typedAhead.current.length))
    setTimeout(() => {
      const el = question.current
      if (!el || !el.isConnected) return
      el.focus()
      if (caret !== null) el.setSelectionRange(caret, caret)
    }, 0)
  }
  const offer = useSkillOffer(part ? undefined : skills)
  // a send refused because its skill is gone: the menu reads the list again at once instead of after a minute
  const skillGone = state.problem?.key === 'specs.agent.chat.errors.skillGone'
  const loadSkills = offer?.load
  useEffect(() => {
    if (skillGone) loadSkills?.({ force: true })
  }, [skillGone, loadSkills])
  // AGT-7: the Model picker: the open chat's model (or the next new chat's), a change on its way shown at once
  const modelsList = useModelsList(models)
  const [modelChange, setModelChange] = useState<{ chatId: string | null; choice: ChatModelPick } | null>(null)
  const openChat = state.chatId === null ? null : ((state.current?.id === state.chatId ? state.current : null) ?? state.chats?.find((c) => c.id === state.chatId) ?? null)
  const chatModel = state.chatId === null ? (state.model ?? null) : (openChat?.model ?? null)
  const modelChanging = modelChange !== null && modelChange.chatId === state.chatId
  // TIM-2: or its word, which a chat has in place of a name
  const modelWords = useModelWordsRead(modelsList ? models?.client : undefined, models?.orgId ?? null, models?.projectId ?? null, 'agent')
  const wordsOn = useFlag('specs.model_words', models?.orgId ?? null) && withText
  const chatWord = state.chatId === null ? (state.modelWord ?? null) : (openChat?.modelWord ?? null)
  const chosenNow = modelChanging ? modelChange.choice : null
  const modelOffer: ModelOffer | null = modelsList
    ? {
        state: modelsList.state,
        value: chosenNow ? ('model' in chosenNow ? chosenNow.model : null) : chatModel,
        words: wordsOn ? modelWords : null,
        word: chosenNow ? ('word' in chosenNow ? chosenNow.word : null) : chatWord,
        changing: modelChanging,
        load: modelsList.load,
      }
    : null
  const loadModels = modelsList?.load
  const onChooseModel = useCallback(
    (choice: ChatModelPick) => {
      clearActionProblem()
      setSaid('')
      const chatId = store.snapshot().chatId
      setModelChange({ chatId, choice })
      void ('word' in choice ? store.chooseWord(choice.word) : store.chooseModel(choice.model)).then((out) => {
        setModelChange((now) => (now?.chatId === chatId && now.choice === choice ? null : now))
        if (out.ok) {
          const name = 'word' in choice ? t(MODEL_WORD_NAMES[choice.word]) : choice.model?.model
          setSaid(name ? t('specs.agent.chat.model.said', { model: name }) : t('specs.agent.chat.model.saidDefault'))
          return
        }
        if (out.problem) showActionProblem({ ...out.problem, at: 'question' })
      })
    },
    [store, t, clearActionProblem, showActionProblem],
  )
  // a model refused (no longer allowed, when chosen or when a new chat started with it): the list is read again at once
  const modelRefused = state.problem?.key === 'specs.agent.chat.model.notAllowed'
  useEffect(() => {
    if (modelRefused) loadModels?.({ force: true })
  }, [modelRefused, loadModels])
  const { setup, setupDone, isSetupOnTheWay } = useSetupCard(readiness)
  // LIV-2: what an answer does while it is written
  const progress: ChatProgress | undefined = { steps: state.steps ?? NO_ANSWER_STEPS, onRead: store.readSteps, helpers: { notes: state.helperNotes ?? NO_HELPER_NOTES, onRead: store.readHelper, onStop: store.stopHelper }, onGoOn: (request) => void store.ask(request), onGoOnWork: () => void store.ask(t('specs.agent.chat.work.goOnRequest'), { task: 'go_on' }), onStop: () => void store.cancel(), connectingAgain: state.connectingAgain === true }
  // LIV-6: how much of the chat the agent knows, read again when the chat changes
  const memoryState = memoryKey(state)
  useEffect(() => {
    if (memoryState !== null) void store.readMemory()
  }, [store, memoryState])
  const goOn = useCallback(
    (chatId: string, at?: 'question') => {
      clearActionProblem()
      // the button that was pressed goes away with its chat
      void store.goOn(chatId, at).then((isOpen) => {
        if (isOpen && isFocusLost()) question.current?.focus()
      })
    },
    [store, clearActionProblem],
  )
  const line = useLineInChat(readiness ? { client: readiness.client, orgId: readiness.orgId, projectId: readiness.projectId } : null, store, state, () => question.current?.focus())
  const memory: ChatMemoryPart | undefined = {
      memory: state.memory,
      goingOnFrom: state.goingOnFrom ?? null,
      onGoOn: goOn,
      onNotNow: () => {
        void store.declineGoOn()
        // the button goes away with the offer
        question.current?.focus()
      },
      draft: (state.chatId === null ? undefined : state.summaryDrafts?.[state.chatId]) ?? null,
      onDraft: (text) => store.setSummaryDraft(text),
      onCorrect: async (text) => {
        const out = await store.correctSummary(text)
        return out.ok ? null : (out.problem ?? '')
      },
    }
  const goOnItem = (chat: AgentChat): ChatMenuItem => ({ key: 'go-on', label: t('specs.agent.chat.memory.goOn'), run: () => goOn(chat.id) })
  // RPO-5.1: which repositories the agent reads, read again when an answer starts, opens one or ends
  const code = useCodeRepositories(part ? null : (readiness ?? null), codeReadKey(state.messages), state.messages.some((m) => m.status === 'streaming'))
  const codeReads = useReads(code.state, code.source, readiness ? { orgSlug: readiness.orgSlug, projectKey: place?.projectKey ?? null } : null)
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<{ messageId: string; proposal: ConfirmedProposal } | null>(null)
  const onDelete = useCallback(
    (chatId: string) => {
      void store.remove(chatId).then(() => {
        setConfirmingDelete(null)
        // the chat's header is gone with its buttons: a new chat's question comes next
        if (store.snapshot().chatId === null) question.current?.focus()
      })
    },
    [store],
  )
  const copy = confirming ? confirmCopy(confirming.proposal, t) : null
  const answerKey = lastAnswerKey(state.messages)
  const box =
    changes && state.chatId !== null ? (
      <AgentChangesCard key={state.chatId} client={changes.client} orgId={changes.orgId} projectId={changes.projectId} chatId={state.chatId} place={place} answerKey={answerKey} written={writtenOf(state.messages, state.steps)} {...(changes.onFollow ? { onFollow: changes.onFollow } : {})} />
    ) : null
  // TRC-9: Create on a card whose sources were left out makes nothing, and what waited goes: the agent writes again without them
  const writeAgain = () => void store.ask(t('specs.restricted.writeAgain'))
  const create = async (messageId: string, proposalId: string, confirm?: boolean): Promise<boolean> => {
    const proposal = await store.apply(messageId, proposalId, confirm)
    if (proposal && !proposal.applied) writeAgain()
    // HLP-2: the page is there, or was: the agent goes on with its first draft
    if (proposal?.applied?.created && isChange(proposal)) void askForDraft(store, proposal, proposal.applied.created, t)
    return Boolean(proposal?.applied)
  }
  const createAll = async (messageId: string, proposalIds: readonly string[]): Promise<boolean> => {
    for (const id of proposalIds) if (!(await create(messageId, id))) return false
    return true
  }
  const held =
    changes && state.chatId !== null ? (
      <HeldTexts key={`held ${state.chatId}`} client={changes.client} orgId={changes.orgId} projectId={changes.projectId} chatId={state.chatId} refreshKey={answerKey} onDecided={(choice) => choice === 'leave_out' && writeAgain()} />
    ) : null
  // REG-4: questions of this chat's cards that nobody answered can be kept as assumptions, by people who may comment
  const keepQuestions =
    changes && state.chatId !== null && share?.canShare && !state.messages.some((m) => m.status === 'streaming') ? (
      <KeepQuestions key={`keep ${state.chatId}`} client={changes.client} orgId={changes.orgId} projectId={changes.projectId} chatId={state.chatId} messages={state.messages} place={place} />
    ) : null
  // RPO-13: the offer under the answer that ended a recovery run, read again when an answer ends
  const drift = useDriftOffer(part ? null : (pick ?? null), state.messages.findLast((m) => m.role === 'agent' && m.status !== 'streaming')?.id)
  const driftAnswer = driftCardAnswer(drift.state)
  const isUnpriced = useWithoutPrice(driftAnswer ? (pick?.projectId ?? null) : null)
  const answerCard =
    driftAnswer && drift.store && place
      ? { messageId: driftAnswer, card: <DriftOfferCard state={drift.state} store={drift.store} orgSlug={place.orgSlug} projectKey={place.projectKey} isUnpriced={isUnpriced} {...(changes?.onFollow ? { onFollow: changes.onFollow } : {})} /> }
      : null
  return (
    <>
      {picking && pick && (
        <MentionPickerDialog
          orgId={pick.orgId}
          projectId={pick.projectId}
          documentId={null}
          client={pick.client}
          kinds={CHAT_PICK_KINDS}
          people={people.items}
          peopleNotRead={<NotRead choices={people} />}
          title={t('specs.agent.chat.refs.pickerTitle')}
          typedSoFar={typedSoFar}
          onChoose={(target, heading, tell) => {
            const ref = refOfTarget(target, heading, tell)
            if (ref) store.addReferences([ref])
            closePicker(true)
          }}
          onChoosePerson={(person) => {
            store.addReferences([refOfMember(person)])
            closePicker(true)
          }}
          onClose={() => closePicker(false)}
        />
      )}
      {sharing !== null && share && (
        <ShareChatDialog
          source={share}
          chatId={sharing}
          place={place}
          now={serverNow()}
          locale={i18n.language}
          onClose={() => setSharing(null)}
          {...(changes?.onFollow ? { onFollow: changes.onFollow } : {})}
        />
      )}
      {renaming && (
        <RenameChatDialog
          chat={renaming}
          locale={i18n.language}
          onClose={() => setRenaming(null)}
          onSave={async (title) => {
            const out = await store.update(renaming.id, { title })
            if (out.ok) {
              setRenaming(null)
              setSaid(t('specs.agent.chat.history.said.renamed', { title: title.trim() }))
              return null
            }
            return out.problem ?? { key: 'specs.agent.errors.unexpected' }
          }}
        />
      )}
      <p className="sr-only" role="status" data-chat-history-said="">
        {said}
      </p>
      {confirming && copy && (
        <ConfirmDialog
          name="agent-chat-proposal"
          danger={copy.danger}
          title={copy.title}
          description={<p>{copy.description}</p>}
          confirmLabel={copy.confirm}
          busyLabel={copy.busy}
          onClose={() => setConfirming(null)}
          onConfirm={async () => {
            // a refusal shows in the panel (the store's problem), as every button's does
            await create(confirming.messageId, confirming.proposal.id, true)
            setConfirming(null)
          }}
        />
      )}
      <AskAgentView
        state={shown}
        part={part}
        mayKeep={mayKeep}
        place={place}
        locale={i18n.language}
        confirmingDelete={confirmingDelete}
        onOpen={(id) => {
          setConfirmingDelete(null)
          void store.open(id)
        }}
        onDraft={store.setDraft}
        onSend={(delivery) =>
          void store.send(sendOptions?.(), delivery).then((sent) => {
            // AGT-9: Queue and Steer are disabled once the box is empty: the focus goes back to the box
            if (sent && delivery) question.current?.focus()
          })
        }
        queueOn={queueOn}
        {...(several ? { several } : {})}
        {...(planOn ? { onPlanFirst: store.setPlanFirst } : {})}
        onRemoveQueued={(messageId) =>
          void store.removeQueued(messageId).then(() => {
            // the message (and its button) went away
            question.current?.focus()
          })
        }
        onAskAgain={(asked) => {
          void askAgain(store, asked, { skills: offer?.state.skills ?? null, hasReferences: referencesOn, options: sendOptions?.() })
          question.current?.focus()
        }}
        onCancel={() => void store.cancel()}
        onAskDelete={setConfirmingDelete}
        onDelete={onDelete}
        onApply={(messageId, proposalId) => void create(messageId, proposalId)}
        onApplyAll={createAll}
        takes={changes}
        withText={withText}
        askPeople={askPeople}
        {...(pointHref ? { pointHref } : {})}
        look={look}
        onTakeBack={(messageId, proposalId) => void store.takeBack(messageId, proposalId)}
        onAsk={(text) => void store.ask(text)}
        onTell={() => question.current?.focus()}
        starters={starters}
        onAnswer={(answers) => void store.answer(answers)}
        progress={progress}
        memory={memory}
        line={line}
        onAskConfirm={(messageId, proposal) => setConfirming({ messageId, proposal })}
        {...(onCiteHere ? { onCiteHere } : {})}
        setup={setup}
        setupDone={setupDone}
        isSetupOnTheWay={isSetupOnTheWay}
        {...(readiness ? { trouble: (message: AgentChatMessage) => <ConnectionTrouble {...readiness} message={message} /> } : {})}
        chip={chip}
        code={code.state}
        codeReads={codeReads}
        onRetryCode={() => void code.refresh?.()}
        held={held}
        changes={box}
        keepQuestions={keepQuestions}
        answerCard={answerCard}
        {...(changes?.onFollow ? { onFollow: changes.onFollow } : {})}
        questionRef={boxRef}
        {...(layout ? { layout } : {})}
        {...(pick || changes ? { orgId: (pick ?? changes)!.orgId } : {})}
        referencesOn={referencesOn}
        filesOn={filesOn}
        onOpenPicker={(at) => setPicking({ at })}
        onRemoveReference={store.removeReference}
        onAddFiles={(files) => void store.addFiles(files, sendOptions?.())}
        onRemoveFile={(key) => void store.removeFile(key)}
        skills={offer}
        onChooseSkill={store.chooseSkill}
        {...(sharingOn ? { onShare: () => state.chatId && setSharing(state.chatId) } : {})}
        onChatAction={onChatAction}
        canDownload={canDownload ?? false}
        chatMenuItems={(chat: AgentChat) => [...(chatMenuItems?.(chat) ?? []), goOnItem(chat)]}
        onShowArchived={(on) => void store.setShowArchived(on)}
        onLoadMore={() => void store.loadMore()}
        onReadChats={() => void store.load()}
        {...(tabs ? { tabs } : {})}
        models={modelOffer}
        onChooseModel={onChooseModel}
      />
    </>
  )
}

/** Moves the editor to the heading a doc citation names, when it is the document open; false otherwise. */
export function scrollToCitedHeading(ctx: Pick<SpecDocumentContext, 'documentId' | 'editor'>, citation: Extract<AgentChatCitation, { kind: 'doc' }>): boolean {
  const editor = ctx.editor
  if (citation.documentId !== ctx.documentId || !editor || editor.isDestroyed || !citation.blockId) return false
  uncoverText()
  return moveToHeading(editor, citation.blockId, { focus: true })
}
