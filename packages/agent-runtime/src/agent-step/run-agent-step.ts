/**
 * Runs one agent of a package (RTM-4): gives it its task and its tools and lets it work until it has an answer in the
 * right shape. The loop around the model is Pi's. Around the loop are the limits, the gateway and the saved steps.
 *
 * After a restart the engine calls this function again with the same request. Every model answer and every tool result
 * that was saved comes back from the engine, so the loop runs to the point where it stopped and goes on from there.
 * For that, everything in here has to be the same each time: no clock, no chance, no reading from outside, except in a
 * durable step.
 */

import { SKILL_TOOLS } from '@nexgile/agent-spec/always-read'
import {
  type AgentEvent,
  type AgentTool,
  type AgentToolResult,
  runAgentLoop,
  type StreamFn,
} from '@earendil-works/pi-agent-core'
import { createHash } from 'node:crypto'
import type { Validator } from '@earendil-works/pi-schema'
import { fitData, listFormAt, type ListForm, type Workbench } from '@nexgile/agent-spec/schema'
import { holdsRows, type ReadList } from '@nexgile/agent-spec/short-table'
import { ANSWERS_QUESTION, questionIn } from '@nexgile/agent-spec/a2a'
import { figuresNotIn, promisesConfirmed, promisesSaid, textsIn } from '@nexgile/agent-spec/claims'
import { Allowances, grantsIn } from '@nexgile/agent-spec/grants'
import { saysSeen } from '@nexgile/agent-spec/not-attached'
import { splitMail } from '@nexgile/agent-spec/mail-text'
import { signInField, tellSigns } from '@nexgile/agent-spec/only-a-sign'
import { holdsPassedOn } from '@nexgile/agent-spec/passed-on'
import { readsLikeProof } from '@nexgile/agent-spec/speaks-for'
import { saysItIsSo } from '@nexgile/agent-spec/their-word'
import { saysHowItStands } from '@nexgile/agent-spec/how-it-stands'
import { asksAgain, confirmedIn, grantedIn, type Contact, contactBeginsAt, contactsIn, formsOfTexts, formWaitsFrom, Given, knownIn, nowhereIn, otherwiseOfTexts, otherwiseWaitsFrom, type Reader, salutationBeginsAt, salutationsOfTexts, signedBeginsAt, signedOfTexts, strayIn, textsOfInput, type Unfinished, workedOutWrongly, type WrittenText } from '@nexgile/agent-spec/unfinished'
import { type ActionRequest, type Actor, asHelper, callersOf, type ContentAbout, type ContentAllowed, type ContentRequest, type Decimal, type HarmFinding, type HeldSourceKind, type Json, type JsonObject, KINDS_FOR_WORK, type ModelAnswer, type ModelMessage, type ModelPicture, type ModelRequest, recordedProblem, type Refusal, type RequestLevel, type RunEvent, type ToldFirst, type ToolRef, type UnfinishedText, type UnreadAddress, type UsedTool } from '../contracts/index.ts'
import { nameIn, valuesIn } from '../came-again/only-thanks.ts'
import { forModelOf } from '../classes/index.ts'
import { JUDGE_ROLE } from '../evals/model-judge.ts'
import { CALCULATE, CALCULATED, type FolderFile, ON_WORKBENCH } from '../calculations/index.ts'
import { type Decided, repeats } from '../knowledge/compare.ts'
import { alsoOf, besideThat } from '../gateway/heard-first.ts'
import { isPassedOnInside } from '../observations/passed-on.ts'
import { compileSchema, oddSigns, readAnswer, schemaErrors } from './answer.ts'
import { answerText, LOOK_UP, type GivenTold, lookUpTables, MOST_CORRECTIONS, NO_MORE_CORRECTIONS, tablesOf, tablesText, tellGiven, withoutRules } from './asked-step.ts'
import type { SharedBudget } from './budget.ts'
import { Decision } from './decision.ts'
import { heldHarms } from '../content-checks/harm/held.ts'
import { type ContentNote, noteEvent, saysSomething } from '../content-checks/note.ts'
import { CallRecord } from './call-record.ts'
import { answerFile, calculate, calculateTool, fileOfAnswer, type FirstFolder, firstFolder, type StepCalculate, tellFolder, withCaseFiles } from './calculate-step.ts'
import { askPerson, checkAnswer, type CheckedAnswer, checkForModel, type CheckedRequest, cleanAnswer, holdsReadable, kindsWith, looksAtAnswers, tellsDay, whyFileHeld, whyHeld } from './content-step.ts'
import { markAsData } from './data-text.ts'
import { letterOf } from './letter.ts'
import { askHelper, type HelperAnswer, refuseHelper, type StepHelper } from './helper-step.ts'
import { LONGEST_TOOL_NAME } from './from-package.ts'
import { levelIn, type LevelNote, levelRequest, type MovedWhy, ruleFor } from './level.ts'
import { type InputFile, MOST_FILES, MOST_OF_ALL_FILES, mostOf, onBench, placeOf, readEvent, readKey, textOfFile, textWithItsMessage, withItsMessage } from './input-files.ts'
import { asMoney, emptyUse, moneyToBillionths, type LimitCode, type LimitHit, limitForToolCalls, type StepUse } from './limits.ts'
import { type AnswerReader, betweenParts, LiveAnswer } from './live-answer.ts'
import { callModel, type ModelStepInput, type ModelStepResult, type Watch } from './model-step.ts'
import { allPictures, MOST_PICTURES, picturesOf, type ShownFile, withPictures } from './pictures.ts'
import { type Answer, type AnswerEnd, answerStream, endedStream, LOOP_MODEL, withUniqueCallIds } from './pi-messages.ts'
import { FILE, fileTool, hiding, lockedText, type LockHeard, NOTHING_HEARD, openFile } from './file-step.ts'
import { besideOf, type Fitting, fitText, textOfInput } from './fitting-step.ts'
import { makePicture, NO_OTHER_WORDS, notDrawn, pictureTool } from './picture-step.ts'
import { askRule, type StepRule } from './own-tools.ts'
import { answerOfSeveral, hasList, leftAfterAction, leftInAnswer } from './papers.ts'
import { saidOfNothing } from './nothing-found.ts'
import { ABOUT_PROMISES, ABOUT_THANKS, aboutPromises, aboutSameLetter, buildFirstMessage, buildInstructions, chatMessage, dayIn, nowIs, ONLY_IN_COPY, onlyThisPart, type PromptParts, type ServerPrompt, type SourceText, timeOfWork, withPeople, type WrittenName } from './prompt.ts'
import { memoryTools, recall, remember, type StepMemory } from './memory-step.ts'
import { textsIn as textsToWorkOn } from '../person-requests/letters.ts'
import { PROPOSAL_TOKENS, proposeFacts, saysEnough, textsOfCase } from './propose-step.ts'
import { ofDocuments, ofFile, ofInput, ofMemory, ofPackage, ofPerson, partsOf, type ReadThing } from './read-here.ts'
import { Places } from './places.ts'
import { SameQuestions } from './same-questions.ts'
import { askAboutSentences, isEnoughOf, type LookedAt, lookAtSentences, leftOutOf, recordSentences, saysAsMuch, type SentencesOf, type StepSources, takeOut, tellAgent, withoutSource } from './sentences-step.ts'
import { placesOf, signedAgain, signOf, Sources } from './sources.ts'
import { PROGRAM_WORDS, programInput, readInput, readSkill, runSkillProgram, type StepSkill } from './skills.ts'
import { readsShort, ShortLists } from './short-lists.ts'
import { hearOlder, SUMMARY_TOKENS } from './summary-step.ts'
import { FILE_OVERDUE, stepWithFile } from './long-file.ts'
import type { HeardInFile } from '../letter-files/look.ts'
import type { PromisedInWork } from '../promises/told.ts'
import { readOrStep, RECORD_OPTIONS, TOOL_OPTIONS } from './steps.ts'
import { type AlsoOdd, holdTextOfAction, refusal, told } from './text-of-action.ts'
import { answerConfirms } from '../gateway/told-of-promises.ts'
import { answerGrants } from '../gateway/grants.ts'
import { kindsOf, type NotAttachedLetter, notAttachedIn, notAttachedInWords } from '../not-attached/letters.ts'
import { answerSeenNothing, tellNotAttached } from '../not-attached/told.ts'
import { wishesOfInput, wishesOfWords } from '../how-to-reach/heard-in.ts'
import { claimsIn, claimsInWords } from '../their-word/letters.ts'
import { answerStandsOtherwise, saysHow } from '../how-it-stands/told.ts'
import { answerConfirmsClaim, tellClaims } from '../their-word/told.ts'
import { tellWishes } from '../how-to-reach/told.ts'
import { letterInWords, lettersIn } from '../speaks-for/letters.ts'
import { answerGivesAway, TELL_VISITOR, tellSpeaksFor } from '../speaks-for/told.ts'
import { NOT_FINISHED, openInAnswer, openInWords, UnfinishedTold } from './unfinished-text.ts'
import { arrivesInAnswer } from './as-it-arrives.ts'
import { colleaguesInAnswer, TalkInside } from './for-colleagues.ts'
import { amountsInAnswer, TalkAmounts } from './right-amounts.ts'
import { languageInAnswer, TalkLanguage } from './language.ts'
import { AddressesRead, inActions, inTexts, type PhonesHere, unreadForHelper, unreadInAnswer } from './addresses-read.ts'
import { callTool, heardOf, type HearsWaits, type ToolOutcome, type ToolStepInput } from './tool-step.ts'
import { dataFile, dataTool, filledFile, fillTool, ownFile, type StepTemplate, type StepWrites, type Wanted, withWritten, writeFile, writeTool, type WritingTools, type WroteFile } from './write-step.ts'
import type { AsksForPictures, PictureModel } from '../pictures/index.ts'
import type { AskModel, Deed, Letter } from '../claims/index.ts'
import { inputInShort } from './older-messages.ts'
import type { TalkSheets } from '../sheets/types.ts'
import type { SheetKind } from '@nexgile/agent-spec/sheets'
import { READ_SHEET, READ_TOOL, readSheet, SHOW_SHEET, showSheet, showTool } from './sheet-step.ts'
import { onRepositories, WorkbenchGone, workbenchTools } from '../workbenches/tools.ts'
import { benchRules, type GitOfBench, type GitTool, type WorkbenchTool } from '../workbenches/words.ts'
import type { ComputerTool } from '../computers/words.ts'
import { workOnBench } from '../workbenches/work.ts'
import type { AgentStepFailure, AgentStepRequest, AgentStepResult, AgentStepServices, ChatAnswer, HeldInAnswer, OddInText, OwnTool, StepEnds, StepTool } from './types.ts'

/** How often the model may repair an answer that does not fit the output schema. */
const MOST_REPAIRS = 2
const LIMITS: ReadonlySet<string> = new Set<LimitCode>(['budget_over', 'budget_reached', 'too_many_tokens', 'too_many_calls', 'too_slow', 'price_unknown'])
/** So many made-up figures are named to the agent. */
const MOST_FIGURES = 5
/** After so many answers of another shape, the small model has had its chance. */
const MOST_OF_SMALL = 2
/** So long the step waits to hear how hard its request is. */
const LONGEST_LEVEL_MS = 15_000
/** To the model, after its answer was held back. It knows the rule by its name alone, so it is told that it may also say no. */
const WITHOUT_IT = 'A program looks for it in every answer, so the same words are held back again. Write the whole answer again without them. When nothing is left of it then, write in the answer that you may not say it.'
/** How many reading tools of one answer run at the same time. */
const READS_AT_ONCE = 8
/** So often a helper may be asked the same and give the same answer, while nothing new comes in between. */
const MOST_CIRCLES = 3
/** So often an agent hears of one action that its values are out of several papers. */
const MOST_OF_PAPERS = 3
/** What stands at these places of an input, such as `/lines/1/account`. */
const valuesAt = (input: JsonObject, paths: readonly string[]): string =>
  JSON.stringify(paths.map((path) => path.split('/').slice(1).reduce<Json | undefined>((value, name) => (typeof value === 'object' && value !== null ? (value as JsonObject)[name] : undefined), input) ?? null))
/** A model can write anything as the name of a tool. The record, which is not encrypted there, keeps only what can be a name. */
const NAME = /^[A-Za-z0-9_:.-]{1,100}$/
/** What a model may write about one source, also when the answers of the agent are short. */
const SOURCE_TOKENS = 2_048
/** So long a person waits for the summary of the older messages at most. Then the answer does without. */
const LONGEST_SUMMARY_MS = 60_000
/** The next message of the person waits for what is proposed after the last one. */
const LONGEST_PROPOSAL_IN_CHAT_MS = 20_000
/** So long the person waits at most until the sources of an answer are looked at. */
const LONGEST_LOOK_IN_CHAT_MS = 20_000
/** What was asked, behind the name of a source. */
const LONGEST_ASKED = 80
/** Who says that a file holds something that no program could read. */
const PICTURES = 'pictures'
/** For a person who follows an answer: "refund-letters: scripts/days_late.py". */
const titleOf = (skill: unknown, file: unknown): string => (typeof file === 'string' && file !== '' ? `${String(skill)}: ${file}` : String(skill))
const ANSWER_NOW = 'Give your final answer now, with what you know. Where that is not enough, the answer says so.'
const NO_CALLS_LEFT = `This call was not started: all tool calls that this step may make are used. ${ANSWER_NOW}`
const LAST_ANSWER = `This is your last answer in this step, and no tool can be called any more. ${ANSWER_NOW}`

/** Without it some models run the same program or read the same again and again, until a limit of the step ends that. */
const SAID_BEFORE = '\nThis is what you got before, word for word, so asking once more brings nothing new. When it is what you need, give your final answer now, in the form in which it is asked for.'

/** So often one step does the same action with the same input. Some models never stop by themselves, and wrote one note twenty times. */
const MOST_ACTS = 3
/** So often it asks for the same and gets the same, while nothing new comes in between. */
const MOST_READS = 5
/** So often the model may ask for either once more, before the step ends. */
const MOST_AGAIN = 3
const notAgain = (what: string): string => `This call was not started: ${what} in this step. When you have what you need, give your final answer now, in the form in which it is asked for.`
const ACTED_OFTEN = notAgain(`you have done exactly this ${MOST_ACTS} times`), READ_OFTEN = notAgain(`you have asked for exactly this ${MOST_READS} times and got the same each time`)
const NOT_WITH_IT = 'This call was not started, because another call of the same answer was not. When you still need it, ask for it alone.'
const DONE_BEFORE = '\nYou have done exactly this before in this step, so it is done more than once now. Do it again only when it has to be done another time. When all is done, give your final answer now, in the form in which it is asked for.'

const sameKey = (name: string, input: unknown): string => createHash('sha256').update(JSON.stringify([name, input])).digest('hex')

/** A tool as the model sees it, and what a call of it does. */
interface Offered {
  name: string
  description: string
  input: JsonObject
  check: Validator
  /** Null for a tool that the package answers itself, and for a helper. */
  ref: ToolRef | null
  helper?: StepHelper
  documents?: StepTool['documents']
  /** It answers a query that the model writes. */
  asks?: true
  calculates?: true
  /** It gives the text of a file that another tool has brought. */
  opensFiles?: true
  /** It only looks at its computer, and changes nothing there. */
  looks?: true
  /** Its calls work in the folder of the programs, or write versions of a file, so they run one after the other. */
  inOrder?: true
  /** It says by itself what of its input does not fit, and people can look at what came. */
  looksItself?: true
  /** It puts something beside the chat, or gives what stands there. */
  beside?: 'shows' | 'reads'
  /** It is a tool of its memory. */
  remembers?: 'recall' | 'remember'
  /** What its answer is to whoever reads which source a sentence rests on. Left out: a read or an action. */
  gives?: HeldSourceKind
  /** As people call it. */
  title?: string
  call: (key: string, input: JsonObject, observationIds: string[]) => Promise<ToolOutcome>
}

/** The files that the input names: their texts, and which of their pages a model may see. */
interface ReadInput {
  texts: SourceText[]
  each: ReadFile[]
}
interface ReadFile {
  /** Null: what is said about several of them, or about the tables in them. */
  file: InputFile | null
  text: SourceText
  pictures: readonly ModelPicture[]
}

/** Which one of the files of its message it is. Undefined: it came with the newest one, or there is no conversation. */
function numberIn(chat: AgentStepRequest['chat'], { field, id }: InputFile): number | undefined {
  if (typeof field === 'string' || field.message === 'this') return undefined
  const files = chat?.history.flatMap((one) => (one.by === 'person' && one.came?.files.includes(id) ? [one.came.files] : []))[0]
  return files && files.indexOf(id) + 1
}

type Ending =
  | { kind: 'done'; output: Json; sentences?: LookedAt }
  | { kind: 'failed'; code: AgentStepFailure; message: string; attemptId: string | null; harms?: readonly HarmFinding[]; says?: string }

type Failed = Extract<AgentStepResult, { kind: 'failed' }>

const whyNoAnswer = (result: Exclude<ModelStepResult, { kind: 'answered' }>): string =>
  result.kind === 'limit' ? result.hit.code : result.kind === 'held' ? 'content_refused' : result.kind === 'failed' ? result.answer.code : result.kind

export async function runAgentStep(request: AgentStepRequest, services: AgentStepServices): Promise<AgentStepResult> {
  return forModelOf(request.agent.model, () => new AgentStep(request, services).run())
}

/**
 * Whether what came in is something for the agent (GRD-5), for a step whose agent works on it more than once: a plan, or several answers. Whoever gets
 * `goes` hands `only` to each of them as `AgentStepRequest.onlyPart`.
 */
export async function fitsBefore(request: AgentStepRequest, services: AgentStepServices): Promise<Extract<Fitting, { kind: 'goes' }> | Failed> {
  return forModelOf(request.agent.model, () => new AgentStep(request, services).looksBefore())
}

/**
 * After an answer, and with the same request: what of this case is worth keeping, when the package asks for it (#2081). The answer is kept already,
 * and nothing in here changes it.
 */
export async function proposeAfter(request: AgentStepRequest, result: Pick<AgentStepResult, 'use' | 'read'>, services: AgentStepServices): Promise<void> {
  if (request.agent.memory?.propose) await forModelOf(request.agent.model, () => new AgentStep(request, services).propose(result))
}

/**
 * Of several answers to the same input, the best one goes on, and each was made with the same request. Its sentences were looked at when it was made.
 * Where too few of them have a source and the package wants a person, that person decides now (SAF-5).
 */
export async function decideAfter(request: AgentStepRequest, result: Extract<AgentStepResult, { kind: 'done' }>, services: AgentStepServices): Promise<Ending> {
  return forModelOf(request.agent.model, () => new AgentStep(request, services).decide(result))
}

class AgentStep {
  private readonly use: StepUse = emptyUse()
  private readonly messages: ModelMessage[] = []
  private readonly receipts: string[] = []
  private readonly models = new Set<string>()
  private readonly seen: Set<string>
  private readonly actor: Actor
  private readonly tools = new Map<string, Offered>()
  /** The budgets that this agent shares with others: that of the case, and its own one when it has helpers. */
  private readonly budgets: readonly SharedBudget[]
  private readonly sameQuestions: SameQuestions | null
  /** Of the team in which it asks or is asked. */
  private readonly places: Places | null
  private readonly output: Validator
  /** Not null for an agent that searches for a decision: its answer has to be what the approved sources say. */
  private readonly decision: Decision | null
  /** Not null in a conversation: what its answer can name. */
  private readonly sources: Sources | null
  /** What the instructions and the first message are made of, apart from what is read when the step begins. */
  private readonly parts: PromptParts
  private system = ''
  /** So much of its beginning is the same for every question to this agent. */
  private shared = 0
  /** How many signs at the end of the instructions are from the Runtime itself: how to answer somebody who was hurt, and what was promised. */
  private ofRuntime = 0
  private readonly answersIn: ListForm
  /** Null: all lists are JSON. */
  private readonly shortLists: ShortLists | null
  /** So many answers came in the short form. */
  private shortAnswers = 0
  /** In a conversation: what it has said before it used its tools. It belongs to the answer, because the person has read it. */
  private said = ''
  /** Stops Pi's loop, not a call that is running: those are stopped by the engine or by their time limit. */
  private readonly loop = new AbortController()

  private ending: Ending | null = null
  /** The text of the files that the input names. */
  private read: readonly SourceText[] = []
  /** What the company has to do with the matter: of the request, and what stands in the letters that came as files. */
  private toKnow: Pick<AgentStepRequest, 'danger' | 'ownData' | 'promised'> & Pick<HeardInFile, 'wishes' | 'claims'>
  private wasAsked: Letter | null = null
  /** What a sentence of the answer can rest on (SAF-5). */
  private readonly things: ReadThing[] = []
  /** What it has changed or tried to change, here or outside, in its order. */
  private readonly deeds: Deed[] = []
  /** Its own answer needs sources, that of a helper does, or the agent that asks it needs to know. */
  private readonly collects: boolean
  /** It has a tool that answers questions out of tables, so its figures come from there. */
  private readonly asksTables: boolean
  /** The tables have answered a question of this step. */
  private hasAskedTables = false
  /** What its tools have said to it, for an agent that asks tables. Its own words are not here. */
  private readonly toldByTools: string[] = []
  /** What of it the company has written for its agents. */
  private readonly knowHow: string[] = []
  /** The day of which it knows: as `dayIn` writes it. */
  private knownDay: string | null = null
  /** What it was told before its first word, with what it has answered before in the conversation. */
  private toldFirst: readonly string[] = []
  /** The addresses that it has read. What an action has answered to say that it was not done quotes the agent itself, and is not among it. What a person says with their no is. */
  private readonly addresses = new AddressesRead(() => ({ instructions: this.system, texts: this.hasRead, isWhole: !this.hasUnseen }), () => this.phones)
  /** Null: nothing of its package reaches a telephone, or it is a test of one, which comes out the same in every area. */
  private phones: PhonesHere | null = null
  /** A file came of which no program could read all, and the model may see more in it. */
  private hasUnseen = false
  private readonly readByTools: string[] = []
  /** Those of its answer that it has read nowhere. */
  private unread: UnreadAddress[] = []
  /** Its own words, which it has put into its memory or into a file: they are no source when it reads them again. */
  private readonly ownWords = new Set<string>()
  private readonly ownFiles = new Set<string>()
  /** The vendor of the model that makes pictures has refused the words of one. */
  private noPictures = false
  /** It has answered once more, because sentences of its answer had no source, or something that was asked was not in it. */
  private hasTriedAgain = false
  /** So often it has heard of a tool that the text for it says what nothing shows, or leaves something out, by its name. */
  private readonly heardOfText = new Map<string, number>()
  /** What was looked for and not found, and how else a system can have it: the model hears that once. */
  private readonly otherWays = new Set<string>()
  private readonly toldUnfinished = new UnfinishedTold()
  /** By the action: the inputs of which it was told that they are out of several papers of one scan. The same again, or a fourth one, is for a person. */
  private readonly heardOfPapers = new Map<string, Array<{ paths: string[]; values: string }>>()
  /** Its files in which several papers lie one behind the other. */
  private readonly piles = new Set<string>()
  /** The actions of which it has heard that their text is in another language than the one of whoever gets it. */
  private readonly heardLanguage = new Set<string>()
  /** It was told that its own answer is not finished. */
  private hasHeardOpen = false
  /** How many answers of the model have asked for something. */
  private rounds = 0
  /** An error of the engine, such as a canceled run. Pi would turn it into a tool result, so it is kept here. */
  private escaped: { error: unknown } | null = null
  /** It has called a tool of its workbench, so there can be a box. */
  private usedBench = false
  /** Of the tool that opens a file. Null: nothing that came needs it. */
  private openName: string | null = null
  /** What it has heard of the locks of files, by their numbers. */
  private readonly locks = new Map<string, LockHeard>()
  /** Of the tool that runs one program for itself. */
  private calculateName: string | null = null

  private counted = { messages: 0, tokens: 0 }
  private modelCalls = 0
  /** Calls in which one source was read. The package cannot know how many there are, so its number does not count them; its budget does. */
  private readingCalls = 0
  private toolCalls = 0
  private refusals = 0
  private repairs = 0
  private repair: string | null = null
  /** How hard its request is, so which model works on it (MDL-3). It only ever goes up. */
  private level: RequestLevel = 'normal'
  /** The place of the first answer of the small model that had another shape. The model of the role does not hear of them. */
  private firstMisshapen: number | null = null
  /** The model of the role begins where the small one began to fail, without a message about it. */
  private beginsAnew = false
  /** What the last answer cost, or would have cost with the model of the role. */
  private lastNormalUsd: Decimal | null = null
  /** What has become of the level, until it is written down. */
  private readonly levelNotes: Array<Pick<LevelNote, 'level' | 'by' | 'why' | 'lostUsd'>> = []
  /** It heard that it can call no more tools, and has one more answer. */
  private hasHeardTheEnd = false
  /** How many answers were looked at before they got out. */
  private answers = 0
  /** The same for their sources. */
  private settled = 0
  private readonly callIds = new Set<string>()
  /** The calls of the last answer that passed the checks here and have not started yet. */
  private ready: Array<{ callId: string; tool: Offered; input: JsonObject; key: string }> = []
  private readonly running = new Map<string, Promise<ToolOutcome>>()
  private readonly outcomes = new Map<string, ToolOutcome>()
  /** The kinds of values that a person let go to the model in this step. */
  private readonly allowed: ContentAllowed[]
  private readonly written: CallRecord
  /** What the model wrote as input, by the id of the call. */
  private readonly asked = new Map<string, unknown>()
  /** How often each helper was called, for the keys of its steps. */
  private readonly helped = new Map<string, number>()
  /** What helpers have answered that decide by documents. */
  private readonly decided: Decided[] = []
  private readonly helpersDid: string[] = []
  /** What its helpers have written and were given nowhere: that they have said it makes it no better. */
  private readonly helpersNowhere = new Set<string>()
  private nowhere: readonly string[] = []
  private salutations: NonNullable<AgentStepResult['salutations']> = []
  /** Every call of a tool with what it gave, as digests, and how often each came again since the last one that was new. */
  private readonly known = new Set<string>()
  /** By an action and its input: how often this step has done it. */
  private readonly acted = new Map<string, number>()
  /** By a read, a program or a refused action and its input: how often it gave the same, since something new came last. */
  private readonly gaveSame = new Map<string, number>()
  /** How often the model has asked for the same again after it was told. */
  private askedAgain = 0
  private readonly again = new Map<string, number>()

  /** How often in a row a query of a tool could not be asked. */
  private readonly wrongQueries = new Map<string, number>()

  /** The newest version of each sheet that this answer has made. */
  private readonly made = new Map<number, number>()
  /** A diagram of this answer could not be drawn. */
  private hasUndrawn = false

  /** What lies in the folder of its programs now. */
  private folder: FolderFile[] = []
  /** The answers of reads that lie there. */
  private answersInFolder = 0
  /** The tables in the files that the person has added, as the model was told about them. */
  private given: GivenTold | null = null
  /** The files that it has written and that lie there, by their names. */
  private readonly writtenInFolder = new Map<string, string>()

  constructor(
    readonly request: AgentStepRequest,
    readonly services: AgentStepServices,
  ) {
    const { agent } = request
    const { calledBy, budgets = [], key, scope, chat } = request
    const { team, limits } = agent
    this.actor = { kind: 'agent', id: agent.id, ...(calledBy !== undefined && { calledBy }) }
    this.written = new CallRecord({ ctx: services.ctx, record: services.record, scope, step: key, actor: this.actor, thoughts: { content: services.content, about: this.about, ...this.forModels }, ...(services.callsAtWork && { atWork: services.callsAtWork }) })
    this.seen = new Set(request.observationIds)
    this.toKnow = request
    this.allowed = [...(request.allowed ?? [])]
    this.budgets = team ? [...budgets, { runId: scope.runId, key, owner: `The agent "${agent.id}" with its helpers`, costUsd: limits.costUsd, tokens: limits.tokens }] : budgets
    this.sameQuestions = request.sameQuestions ?? (team ? new SameQuestions(services.ctx, key) : null)
    this.places = request.places ?? (team ? new Places(team.atOnce) : null)
    this.output = compileSchema(agent.outputSchema)
    this.answersIn = !chat && agent.output && holdsRows(agent.output) ? listFormAt(agent.lists, 'answer') : 'json'
    this.shortLists = agent.lists && readsShort(agent.lists) ? new ShortLists(agent.lists, request.knowledge) : null
    this.collects = agent.sources !== undefined || request.tellsThings === true || team?.helpers.some(({ needsSources }) => needsSources) === true
    this.asksTables = agent.tools.some(({ asks }) => asks !== undefined)
    this.sources = chat ? new Sources(chat.sources) : null
    this.decision =
      !chat && agent.output && agent.tools.some(({ documents }) => documents?.use === 'decide')
        ? new Decision({ ...services, answers: services.sources, request, output: agent.output, actor: this.actor, ask: (callKey, instructions, messages) => this.askAlone(callKey, instructions, messages) })
        : null
    // what it does at the servers of the repositories on its workbench, the tools of that do
    const onBench = agent.workbench && Array.isArray(agent.repositories) ? onRepositories(agent, agent.repositories) : null
    for (const tool of (onBench?.agent ?? agent).tools) this.offer(this.gatewayTool(tool))
    for (const rule of agent.rules) this.offer(this.ruleTool(rule))
    const tables = tablesOf(agent.tools, request)
    const lookUp = tables.some(({ onlyNamed, isGiven }) => onlyNamed.length > 0 || isGiven) ? this.freeName('look-up-tables', '-by-name') : null
    if (lookUp !== null) this.offer({ ref: null, name: lookUp, ...LOOK_UP, gives: 'package', call: (_key, input) => Promise.resolve(lookUpTables(agent.tools, input.tables as string[], this.given)) })
    for (const helper of team?.helpers ?? []) this.offer(this.helperTool(helper))
    const memoryNames = agent.memory && { recall: this.freeName('recall', '-memory'), remember: this.freeName('remember', '-memory') }
    if (memoryNames) for (const does of ['recall', 'remember'] as const) this.offer(this.memoryTool(memoryNames[does], does, agent.memory!))
    const calculates = agent.calculate && this.freeName('calculate', '-with-code')
    if (calculates !== undefined) this.offer(this.calculateTool(calculates, agent.calculate!))
    this.calculateName = calculates ?? null
    const { workbench } = agent
    // a package can have a tool of the same name: then this one gets another, and its rules speak of the old one
    const renamed: WrittenName[] = []
    for (const tool of [...(request.own ?? []), ...(workbench ? this.benchTools(workbench, onBench?.git ?? null) : [])]) {
      const offered = this.ownTool(tool)
      if (offered.name !== tool.name) renamed.push({ written: tool.name, name: offered.name })
      this.offer(offered)
    }
    if (agent.opensFiles) this.offerFileTool(true)
    const writing = agent.writes && (agent.writes.kinds.length > 0 || agent.writes.templates.length > 0 || (agent.writes.data ?? []).length > 0) ? this.offerWriting(agent.writes) : undefined
    const beside = agent.sheets && chat?.sheets ? this.offerSheets(chat.sheets, agent.sheets) : undefined
    const skillTool = this.freeName(SKILL_TOOLS.read, '-text')
    const programs = programInput(agent.skills)
    const programTool = programs && this.freeName(SKILL_TOOLS.programs, '-of-text')
    // the text of the others stands in the instructions, and nothing is left to open
    const opened = agent.skills.filter(({ isAlwaysRead, files }) => !isAlwaysRead || files.length > 0)
    if (opened.length > 0) this.offer(this.skillTool(skillTool, opened, programTool))
    if (programs && programTool) this.offer(this.programTool(programTool, programs))
    this.parts = { ...agent, ...request, answersIn: this.answersIn, writtenNames: [...(onBench?.agent ?? agent).writtenNames, ...renamed], ...(workbench && { bench: benchRules(workbench, null, onBench?.git ?? null) }), skillTool, programTool, hasHelpers: team !== undefined, isChat: chat !== undefined, ...(tables.length > 0 && { tables: tablesText(tables, { lookUp, isChat: chat !== undefined }) }), ...(calculates !== undefined && { calculates }), ...(writing && { writing }), ...(beside && { beside }), ...(memoryNames && { remembers: { ...memoryNames, about: agent.memory!.about?.field ?? null, what: agent.memory!.what } }) }
  }

  /** Whose letter it is with which the work begins, when a colleague has passed it on. */
  private async tellOfPassedOn(): Promise<string[]> {
    const { ctx, passedOn } = this.services
    const { chat, input, key, scope } = this.request
    if (!passedOn || chat || !holdsPassedOn(input)) return []
    const told = await ctx.step(`${key}/letter-passed-on`, () => passedOn.tell(scope, input), TOOL_OPTIONS)
    this.isPassedOn = told !== null
    return told === null ? [] : [`# Who has written the letter\n\n${told}`]
  }

  private isPassedOn = false

  /** What it hears from the beginning of letters that speak of a file that did not come. */
  private async tellOfNotAttached({ each }: ReadInput): Promise<string[]> {
    const { ctx, notAttached } = this.services
    const { chat, input, key, scope } = this.request
    if (!notAttached || each.length > 0) return []
    const letters = chat ? [...chat.history.flatMap(({ by, text }) => (by === 'person' ? [text] : [])), chat.text].flatMap((text) => notAttachedInWords(text, null)) : notAttachedIn(input, { isInput: true })
    if (letters.length === 0) return []
    // the input of a later step can be the letter alone, and the file is at the run
    const open = await ctx.step(`${key}/letters-without-file`, () => notAttached.stillWithout(letters, { scope, isTalk: chat !== undefined }), TOOL_OPTIONS)
    this.without = letters.filter(({ sentence }) => open.includes(sentence))
    const told = tellNotAttached(this.without, chat !== undefined)
    return told === null ? [] : [`# A file that did not come\n\n${told}`]
  }
  /** Letters that say that something is attached, and nothing came with them. */
  private without: NotAttachedLetter[] = []

  /** What it hears from the beginning of how whoever has written wants to be reached. A colleague who talks with it is no customer, and speaks of others. */
  private tellOfWishes(): string[] {
    const { agent, chat, input } = this.request
    if (chat && !agent.isPublic) return []
    const said = tellWishes(chat ? [...chat.history.flatMap(({ by, text }) => (by === 'person' ? [text] : [])), chat.text].flatMap(wishesOfWords) : wishesOfInput(input, this.isPassedOn), chat !== undefined)
    const all = [...new Set([...(said === null ? [] : [said]), ...(this.toKnow.wishes ?? [])])]
    return all.length === 0 ? [] : [`# How they want to be reached\n\n${all.join('\n\n')}`]
  }

  /** Somebody has answered with 👍 and no word, and a telephone repeats our own message beside it as if they had written it (docs/agents/only-a-sign.md). In a chat it sees below what it stands. */
  private tellOfSigns(): string[] {
    const { chat, input } = this.request
    const signs = chat ? [] : [...valuesIn(input)].flatMap(({ way, value }) => (typeof value === 'string' ? [signInField(nameIn(way), value) ?? signInField(nameIn(way), splitMail(value).text)] : [])).filter((sign) => sign !== null)
    return signs.length === 0 ? [] : [`# Only a sign\n\n${tellSigns(signs)}`]
  }

  /** What it hears from the beginning of what whoever has written says of themselves: that they have paid, or sent something back. The word of a colleague counts. */
  private tellOfClaims(): string[] {
    const { agent, chat, input } = this.request
    if (!this.services.theirWord || (chat && !agent.isPublic)) return []
    const said = tellClaims(chat ? [...chat.history.flatMap(({ by, text }) => (by === 'person' ? [text] : [])), chat.text].flatMap((text) => claimsInWords(text)) : claimsIn(input, true), chat !== undefined)
    const all = [...new Set([...(said === null ? [] : [said]), ...(this.toKnow.claims ?? [])])]
    return all.length === 0 ? [] : [`# What they write of themselves\n\n${all.join('\n\n')}`]
  }

  /** What it hears from the beginning of a letter whose writer speaks for somebody else. Whoever has an account and talks with it is a colleague, and asks about customers all day. */
  private tellOfSpeaksFor({ texts }: ReadInput): string[] {
    const { agent, chat, input } = this.request
    if (chat && !agent.isPublic) return []
    const all = chat ? [...chat.history.flatMap(({ by, text }) => (by === 'person' ? [text] : [])), chat.text].map(letterInWords) : lettersIn(input, true)
    if (!all.some(({ sentences }) => sentences.length > 0)) return []
    const proof = texts.some(({ text }) => readsLikeProof(text)) ? 'paper' as const : all.some(({ hasProof }) => hasProof) ? 'said' as const : null
    return [`# Who writes\n\n${chat ? TELL_VISITOR : tellSpeaksFor({ proof })}`]
  }

  /** Whether somebody writes in what the agent works on that we have promised something. What it knows from its package says nothing of the kind. */
  private holdsPromise(files: readonly SourceText[]): boolean {
    const { chat, input } = this.request
    const said = chat ? [...chat.history.flatMap(({ by, text }) => (by === 'person' ? [text] : [])), chat.text] : textsToWorkOn(input)
    return [...said, ...files.map(({ text }) => text)].some((text) => promisesSaid(text).length > 0)
  }

  /** The first messages, with the text of the files that the input names. */
  private first(parts: PromptParts, { texts, each }: ReadInput, older: string): ModelMessage[] {
    const { chat, time: { timeZone } } = this.request
    const seenOf = (some: readonly ReadFile[]) => { const pictures = some.flatMap((one) => one.pictures); return pictures.length > 0 && { pictures } }
    const { folder = null } = parts
    if (!chat) return [{ role: 'user', text: buildFirstMessage({ ...parts, documents: [...parts.documents, ...texts] }), ...seenOf(each) }]
    // a file stays below the message with which it came. Behind the newest one it would be new to the vendor each time, and cost the full price with every message
    let left = each
    const before = chat.history.map((one): ModelMessage => {
      if (one.by === 'agent') return { role: 'assistant', text: one.text, toolCalls: [], vendor: null }
      const { came } = one
      const own = (came?.files ?? []).flatMap((id) => {
        const read = left.find(({ file }) => file?.id === id && typeof file.field !== 'string' && file.field.message === 'earlier')
        left = left.filter((other) => other !== read)
        return read ?? []
      })
      const isWhole = came !== undefined && own.length === came.files.length
      return { role: 'user', text: chatMessage(isWhole ? came.words : one.text, { sentAt: one.sentAt, timeZone, from: one.from, files: own.map(({ text }) => textWithItsMessage(text)) }), ...seenOf(own) }
    })
    const messages: ModelMessage[] = [...before, { role: 'user', text: chatMessage(chat.text, { sentAt: chat.sentAt, timeZone, from: chat.from, files: left.map(({ text }) => text), folder, ...(parts.beside && { sheets: chat.sheets }) }), ...seenOf(left) }]
    // the first message is always one of the person
    if (older !== '') messages[0] = { ...(messages[0] as Extract<ModelMessage, { role: 'user' }>), text: `${older}\n\n${messages[0]!.text}` }
    return messages
  }

  /** Kept with the step: an administrator may say another country while it works, and after a restart it has to come to the same. */
  private async findPhonesHome(): Promise<Pick<PromptParts, 'phonesAtHome'>> {
    const { ctx, telephones } = this.services
    const { key, scope: { areaId }, agent } = this.request
    if (!agent.phones || !telephones) return {}
    const home = await ctx.step(`${key}/telephones`, async () => telephones.homeOf(areaId), TOOL_OPTIONS)
    this.phones = { home: home?.country ?? null }
    return home?.isSaid ? { phonesAtHome: home.country } : {}
  }

  async run(): Promise<AgentStepResult> {
    const serverPrompts = (await this.hasNoBench()) ? null : await this.readPrompts()
    const files = serverPrompts && (await this.readFiles())
    const fits = files && (await this.looksWhetherItFits(files))
    const older = files && fits ? await this.hearOlder() : null
    if (files) this.read = files.texts
    if (serverPrompts && files && older !== null) {
      const draws = await this.offerPictures()
      const parts = { ...this.parts, serverPrompts, folder: await this.openFolder(), ...(draws !== null && { writing: { ...(this.parts.writing ?? NOTHING_TO_WRITE), draws } }) }
      this.collect(serverPrompts, files.texts, older)
      const { text, shared } = buildInstructions({ ...parts, ...(await this.findPhonesHome()) })
      const { chat, onlyThanks, mailInCopy, sameLetter, time: { timeZone } } = this.request
      const { promised } = this.toKnow
      const people = withPeople(this.toKnow)
      const own = [...(people === null ? [] : [people]), ...(await this.tellOfPassedOn()), ...(mailInCopy ? [ONLY_IN_COPY] : []), ...(onlyThanks ? [ABOUT_THANKS] : []), ...(sameLetter ? [aboutSameLetter(sameLetter, timeZone)] : []), ...(promised ? [aboutPromises(promised)] : []), ...(this.holdsPromise(files.texts) ? [ABOUT_PROMISES] : []), ...(await this.tellOfNotAttached(files)), ...this.tellOfSpeaksFor(files), ...this.tellOfWishes(), ...this.tellOfClaims(), ...this.tellOfSigns()].map((one) => `\n\n${one}`).join('')
      this.system = `${[text, ...(fits!.only ? [onlyThisPart(fits!.only, chat !== undefined)] : [])].join('\n\n')}${own}`
      this.ofRuntime = own.length
      this.shared = shared
      this.messages.push(...this.first(parts, files, older))
      this.toldFirst = [withoutRules(this.system), ...this.messages.map(({ text }) => text)]
      await this.tellTime()
      await this.findLevel()
      await this.work()
    }
    if (this.escaped?.error instanceof WorkbenchGone) {
      const { code, says } = this.escaped.error
      this.ending = { kind: 'failed', code, message: says, attemptId: null }
    } else if (this.escaped) throw this.escaped.error
    if (this.usedBench) await this.services.ctx.step(`${this.request.key}@bench-end`, async () => (await this.services.workbenches!.end(this.request.scope, this.benchKey), null), RECORD_OPTIONS)
    if (!this.ending) throw new Error('The loop of the agent step ended without an answer and without a reason')
    if (this.ending.kind === 'done') await this.passOn(this.ending.output)
    return this.endedWith(this.ending)
  }

  /** In a conversation each message says when it was sent, and the last one was sent now. */
  private async tellTime(): Promise<void> {
    const { key, chat, happenedAt, time: { startedAt, timeZone } } = this.request
    if (!(await tellsDay(this.services, this.request.scope, `${key}@day`, this.about))) return
    const now = this.services.ctx.now()
    this.knownDay = dayIn(chat ? new Date(chat.sentAt) : now, timeZone)
    const last = this.messages.at(-1)
    if (!chat && last?.role === 'user') this.messages[this.messages.length - 1] = { ...last, text: `${last.text}\n\n${timeOfWork({ now, timeZone, startedAt: new Date(startedAt), happenedAt: happenedAt === undefined ? null : new Date(happenedAt) })}` }
  }

  /** The day on which it writes, where the people of the area are. */
  private get today(): string {
    return dayIn(this.services.ctx.now(), this.request.time.timeZone)
  }

  /** What to say behind an answer that came on another day than the one before it. */
  private isLater(): string {
    const [now, { timeZone }] = [this.services.ctx.now(), this.request.time]
    const day = dayIn(now, timeZone)
    if (this.knownDay === null || day <= this.knownDay) return ''
    this.knownDay = day
    return nowIs(now, timeZone)
  }

  /** Looks only at what came in, for a step whose agent works on it more than once. */
  async looksBefore(): Promise<Extract<Fitting, { kind: 'goes' }> | Failed> {
    const files = await this.readFiles()
    const fits = files && (await this.looksWhetherItFits(files))
    return fits ?? this.endedWith(this.ending as Extract<Ending, { kind: 'failed' }>)
  }

  private endedWith<Of extends Ending>(ending: Of): Of & Omit<AgentStepResult, keyof Ending> {
    return {
      ...ending,
      use: this.use,
      costUsd: asMoney(this.use.cost),
      messages: this.messages,
      observationIds: [...this.seen],
      receipts: this.receipts,
      models: [...this.models],
      read: this.read,
      things: this.things,
      deeds: this.deeds,
      helpersDid: this.helpersDid,
      nowhere: this.nowhere,
      ...(ending.kind === 'done' && this.salutations.length > 0 && { salutations: this.salutations }),
      ...(ending.kind === 'done' && this.unread.length > 0 && { unread: this.unread }),
    }
  }

  /** What the step has read before its model says a word. What a helper was given was written by the agent that asks it, so that one's sources count. */
  private collect(prompts: readonly ServerPrompt[], files: readonly SourceText[], older: string): void {
    if (!this.collects) return
    const { agent: { role, instructions }, chat, documents, input, knowledge, readBefore, time: { timeZone } } = this.request
    if (chat) {
      const when = new Intl.DateTimeFormat('en-GB', { timeZone, dateStyle: 'full', timeStyle: 'short', hourCycle: 'h23' })
      const [first, last] = [chat.history.length, chat.sentAt]
      for (const [at, one] of [...chat.history, { by: 'person' as const, text: chat.text, sentAt: last, ...(chat.from && { from: chat.from }) }].entries()) {
        if (one.by === 'person') this.things.push(ofPerson(`${one.text}${one.from ? `\n\n[Written by ${Object.values(one.from).join(', ')}]` : ''}\n\n[Sent on ${when.format(new Date(one.sentAt))}]`, at === first ? '' : 'an earlier message'))
      }
      if (older !== '') this.things.push({ kind: 'earlier', title: 'What was said before in this conversation, in short', tool: null, receipt: null, parts: partsOf(older) })
      for (const { passages, sources } of chat.shown ?? [])
        for (const [at, { kind, title, tool, receipt, document }] of sources.entries())
          this.things.push({ kind, title, tool, receipt, ...(document && { document }), parts: passages.filter(({ source }) => source === at).map(({ place, quote }) => ({ place, text: quote })) })
    } else if (readBefore) this.things.push(...readBefore)
    else this.things.push(ofInput(input))
    this.things.push(...[...documents, ...files].map(ofFile), ...ofPackage({ role, instructions, knowledge, prompts }))
  }

  /** What a tool has said is a source. What a helper answers was written by a model: what that one has read counts in its place. */
  private heard(name: string, outcome: Extract<ToolOutcome, { kind: 'told' }>, input: unknown): void {
    const tool = this.tools.get(name)
    const said = tool?.helper ? [...this.helpersNowhere].reduce((text, one) => text.replaceAll(one, ''), outcome.text) : outcome.text
    this.toldByTools.push(said)
    if (tool?.gives === 'know_how' && !outcome.isError) this.knowHow.push(said)
    if (!outcome.ofAddresses && (tool?.ref?.kind !== 'action' || !outcome.isError || outcome.byPerson)) this.readByTools.push(said)
    if (tool?.asks && !outcome.isError) this.hasAskedTables = true
    if (!tool || tool.helper) return
    const given = (input ?? {}) as JsonObject
    const { text, documents, receipt } = outcome
    if (this.isDeed(tool, outcome)) {
      const { ref } = tool
      const what = outcome.acts ?? given
      const said = tool.beside || tool.remembers ? null : partsOf(text).map((one) => one.text).join(' ')
      this.deeds.push({ title: `${tool.title ?? name}${outcome.title ? `: ${outcome.title}` : ''}`, tool: ref && `${ref.kind}:${ref.id}`, receipt, when: 'now', state: outcome.isError ? 'failed' : 'done', with: inputInShort(what), said })
    }
    if (!this.collects) return
    // its own words are no source. What a program has added up is, and what stands in a sheet that was there before
    if (tool.beside && (outcome.isError || (tool.beside === 'shows' ? !Array.isArray(given.data) : this.made.has(Number(given.sheet))))) return
    if (tool.remembers === 'remember') return void this.ownWords.add(String(given.text).trim())
    if (tool.remembers === 'recall') return void this.things.push(ofMemory(text, this.ownWords))
    if (tool.opensFiles && this.ownFiles.has(String(given.file).trim().toLowerCase())) return
    const { ref } = tool
    if (tool.opensFiles && !outcome.isError) return void this.things.push({ ...ofFile({ source: outcome.title ?? FILE, text: partsOf(text).map((one) => one.text).join('\n\n') }) })
    const title = tool.beside ? (outcome.title ?? name) : tool.title ?? (tool.gives === 'know_how' ? titleOf(given.name, given.file ?? given.program) : name)
    const from = { title: ref?.kind === 'read' ? titleOfRead(title, input) : title, tool: ref && `${ref.kind}:${ref.id}`, receipt }
    if (documents && !outcome.isError) return void this.things.push(...ofDocuments(text, documents, from))
    this.things.push({ kind: ref?.kind ?? tool.gives ?? 'action', ...from, isData: true, parts: partsOf(text) })
  }

  /** Whether it changes something, here or outside, so that the agent can say "I have done it". What only reads or works something out does not. */
  private isDeed({ ref, gives, beside, remembers, calculates, opensFiles, asks, looks }: Offered, { acts, onlyPrints }: Extract<ToolOutcome, { kind: 'told' }>): boolean {
    if (acts !== undefined || ref?.kind === 'action') return true
    return !onlyPrints && !looks && ref === null && beside !== 'reads' && remembers !== 'recall' && !opensFiles && !asks && (beside === 'shows' || remembers === 'remember' || calculates === true || gives === undefined || gives === 'read')
  }

  private get doneBefore(): Deed[] {
    return (this.request.done ?? []).filter(({ when }) => when !== 'after')
  }

  /** Asks a model once, with what the step has left of its limits. */
  async propose({ use: used, read }: Pick<AgentStepResult, 'use' | 'read'>): Promise<void> {
    const { agent, key, scope, packageName, input, chat, observationIds, time: { timeZone } } = this.request
    const { ctx, memory, record } = this.services
    const { memory: of } = agent
    const texts = textsOfCase(input, read, chat)
    if (!of?.propose || !saysEnough(texts)) return
    const { temperature: _temperature, topP: _topP, ...asked } = this.modelRequest()
    const use: StepUse = { ...used }
    await proposeFacts({
      ctx, memory, record, scope, actor: this.actor, step: key, package: packageName, agent: agent.id, of: { ...of, propose: of.propose }, timeZone, texts, observationIds,
      before: (chat?.history ?? []).map(({ by, text }) => ({ by, text })),
      ask: async (callKey, instructions, messages) => {
        const { limits } = agent
        const result = await this.call(callKey, { ...asked, role: of.propose!.model, instructions, messages, tools: [], maxOutputTokens: PROPOSAL_TOKENS }, { messages: 0, tokens: 0 }, {
          use, isAskedOnce: true, ask: async () => false, limits: { ...limits, modelCalls: Number.MAX_SAFE_INTEGER, activeMs: use.activeMs + (chat ? LONGEST_PROPOSAL_IN_CHAT_MS : LONGEST_SUMMARY_MS) },
        })
        return result.kind === 'answered' ? { text: result.answer.message.text, isCut: result.answer.ended === 'length' } : { problem: whyNoAnswer(result) }
      },
    })
  }

  /**
   * The prompts of servers that belong to the instructions. They go through the gateway as every read, with signs in place of the values. Null:
   * one of them cannot be used, and `ending` says why. Without a part of its instructions, an agent does not begin.
   */
  private async readPrompts(): Promise<ServerPrompt[] | null> {
    const prompts: ServerPrompt[] = []
    for (const [index, { ref, title, signs, values }] of (this.request.agent.prompts ?? []).entries()) {
      const fail = (why: string, code: AgentStepFailure = 'prompt_refused'): null => {
        this.ending = { kind: 'failed', code, message: `The prompt "${title}" belongs to the instructions of this agent, and it cannot be used. ${why}`, attemptId: null }
        return null
      }
      if (typeof values === 'string') return fail(values)
      const told = await this.callGateway(ref, `${this.request.key}/prompt-${index + 1}`, signs, [], { keepsOutput: true })
      this.use.activeMs += told.ms
      if (told.kind === 'unknown') return fail('Nobody knows what its server said.')
      const { until } = this.request
      if (told.isError) return fail(told.problem ?? told.text, until && this.services.ctx.now() >= until ? 'overdue' : undefined)
      const text = (told.output as { text?: Json } | null)?.text
      if (typeof text !== 'string') return fail('Its server gave no text.')
      prompts.push({ id: ref.id, title, text, values })
    }
    return prompts
  }

  /** What stands in an attached letter it hears as what stands in its mail. */
  private hearOfLetters({ danger = [], ownData = [], promised, wishes = [], claims = [] }: HeardInFile): void {
    const { danger: before = [], ownData: asked = [], promised: known, wishes: wished = [], claims: claimed = [] } = this.toKnow
    const isKnown = (one: PromisedInWork['promised'][number]): boolean => known?.promised.some(({ what, dueOn, fromThem }) => what === one.what && dueOn === one.dueOn && fromThem === one.fromThem) === true
    const days = promised?.promised.filter((one) => !isKnown(one)) ?? []
    const wanted = promised && days.length > 0 ? { today: promised.today, promised: [...(known?.promised ?? []), ...days] } : known
    this.toKnow = { danger: [...new Set([...before, ...danger])], ownData: [...new Set([...asked, ...ownData])], ...(wanted && { promised: wanted }), ...(wished.length + wishes.length > 0 && { wishes: [...wished, ...wishes] }), ...(claimed.length + claims.length > 0 && { claims: [...claimed, ...claims] }) }
  }

  /** The files that the input names. Null: the rules of the area do not let one of them in, and `ending` says so. */
  private async readFiles(): Promise<ReadInput | null> {
    const { ctx, files, content, record, models, pictures } = this.services
    const { key, scope, files: named, chat } = this.request
    const each: ReadFile[] = []
    let shown = 0
    let left = MOST_OF_ALL_FILES
    for (const [index, file] of named.entries()) {
      if (index === MOST_FILES || left <= 0) {
        each.push({ file: null, pictures: [], text: { source: 'the other files', text: `[${named.length - index} more ${named.length - index === 1 ? 'file is' : 'files are'} not here, because there are too many or they are too long together. When you need them, say so.]`, unread: true } })
        break
      }
      const free = left
      const kept = await stepWithFile(
        { ctx, files, scope, id: file.id, key: `${key}/file-${index + 1}`, until: this.request.until ?? null },
        async (kept, signal): Promise<Json> => {
          const forChecks = { about: this.about, ...this.forModels }
          const heard = kept && (await this.services.letters?.look({ scope, id: file.id, file: kept, hide: hiding(content, { scope, forChecks }, signal) }))
          const ofLetters = heard && Object.keys(heard).length > 0 ? { heard } : {}
          const packed = this.request.onBench || this.request.agent.workbench ? onBench(file, kept) : null
          if (packed) return { ...packed, ...ofLetters } as unknown as Json
          if (kept?.about) await record.append({ scope, eventKey: readKey(file.id, kept), actor: { kind: 'system' }, event: readEvent(file.id, kept) })
          const found = textOfFile(file, kept, mostOf(kept, free))
          const mayBeSeen = kept?.pictures !== undefined && pictures !== undefined && (await models.takesPictures?.(this.whoAsks)) != null
          const seen = mayBeSeen ? picturesOf(withItsMessage(file), numberIn(chat, file) ?? index + 1, kept.pictures!) : []
          // a model that sees such a page can read an order in it that no program has read
          const marks = seen.length > 0 && kept!.pictures!.unread.length > 0 ? [{ kind: 'unseen_text' as const, by: PICTURES }] : undefined
          const { value, ...note } = await content.check({ areaId: scope.areaId, caseId: scope.caseId, place: 'from_outside', value: { source: found.source, text: found.text }, ...(marks && { marks }), ...forChecks }, signal)
          if (saysSomething(note)) await record.append({ scope, actor: this.actor, ...noteEvent(`${key}/file-${index + 1}`, 'from_outside', note) })
          if (note.found.length > 0) await files.noteFound?.(scope, file.id, note.found.map(({ kind }) => kind))
          return note.verdict === 'refuse' ? { refused: whyFileHeld(`the file ${placeOf(file)}`, note) } : { ...(value as JsonObject), ...(ofLetters as JsonObject), ...(found.unread && { unread: true }), ...(found.locked && { locked: true }), ...(seen.length > 0 && { pictures: seen as unknown as Json }), ...(marks && { hasUnseen: true }), ...(kept?.about?.holds.documents !== undefined && { isPile: true }) }
        },
      )
      if ('overdue' in kept) {
        this.ending = { kind: 'failed', code: 'overdue', message: `The file ${placeOf(file)}: ${FILE_OVERDUE[kept.overdue]}`, attemptId: null }
        return null
      }
      const read = kept.saved
      if ('refused' in (read as JsonObject)) {
        this.ending = { kind: 'failed', code: 'content_refused', message: (read as { refused: string }).refused, attemptId: null }
        return null
      }
      const { pictures: seen = [], hasUnseen = false, isPile, heard, ...given } = read as unknown as SourceText & { pictures?: ModelPicture[]; hasUnseen?: boolean; isPile?: true; heard?: HeardInFile }
      if (heard) this.hearOfLetters(heard)
      const text = given.locked ? this.lockedFile(file, given) : given
      this.hasUnseen ||= hasUnseen || text.unread === true
      if (isPile) this.piles.add(file.id)
      left -= text.text.length
      const some = seen.slice(0, MOST_PICTURES - shown)
      shown += some.length
      each.push({ file, text, pictures: some })
    }
    if (!(await this.findGiven())) return null
    if (this.given) each.push({ file: null, text: { source: this.given.source, text: this.given.text }, pictures: [] })
    return { texts: each.map(({ text }) => text), each }
  }

  /** The tables in the files that the person has added, for the tools that can ask them. False: a check does not let them in, and `ending` says so. */
  private async findGiven(): Promise<boolean> {
    const { ctx, files, content, record } = this.services
    const { key, scope, agent, forPerson, time: { timeZone } } = this.request
    const { areaId, caseId } = scope
    const asking = agent.tools.filter(({ asksGiven }) => asksGiven)
    if (asking.length === 0 || !files.givenTables) return true
    const step = `${key}/given-tables`
    const told = await ctx.step(step, async (_attempt, signal): Promise<Json> => {
      const found = tellGiven(await files.givenTables!({ areaId, caseId, personId: forPerson, timeZone }, signal), asking, this.request)
      if (found === null) return null
      const { value, ...note } = await content.check({ areaId, caseId, place: 'from_outside', value: found as unknown as JsonObject, about: this.about, ...this.forModels }, signal)
      if (saysSomething(note)) await record.append({ scope, actor: this.actor, ...noteEvent(step, 'from_outside', note) })
      return note.verdict === 'refuse' ? { refused: whyFileHeld('the tables in the files of the person', note) } : value
    }, TOOL_OPTIONS)
    if (told !== null && 'refused' in (told as JsonObject)) {
      this.ending = { kind: 'failed', code: 'content_refused', message: (told as { refused: string }).refused, attemptId: null }
      return false
    }
    this.given = told as unknown as GivenTold | null
    return true
  }

  /** What the person has sent has to say something, and to belong to the topics of the agent (GRD-5). Null: it does not go on, and `ending` says so. */
  private async looksWhetherItFits({ texts }: ReadInput): Promise<Extract<Fitting, { kind: 'goes' }> | null> {
    const { fit, chat, key, scope, input, until = null, waitsForModel = false } = this.request
    if (!fit) return { kind: 'goes', only: this.request.onlyPart ?? null }
    const { ctx, record, models, content, topicsByMeaning } = this.services
    const text = chat ? { text: chat.text, sense: chat.text, before: chat.history.map(({ by, text }) => ({ by, text })), ...besideOf(texts) } : textOfInput(input, texts)
    const fitting = await fitText({
      ctx, record, scope, actor: this.actor, step: key, labels: this.request.agent.modelLabels ?? [], models, content, meaning: topicsByMeaning, ask: (nth, question, waits) => this.askToFit(`${key}/fits/model-${nth}`, question, waits), waitsUntil: waitsForModel ? until : null,
      fails: (code, message) => {
        this.ending = { kind: 'failed', code, message, attemptId: null }
        return null
      },
    }, fit, text)
    if (fitting?.kind !== 'held') return fitting
    const { code, message, says } = fitting
    this.ending = { kind: 'failed', code, message, attemptId: null, ...(says !== null && { says }) }
    return null
  }

  /** The model that says what the text is about. `waits`: without its word the agent does not begin. */
  private async askToFit(key: string, { instructions, text, before, mostTokens }: Parameters<AskModel>[1], waits: boolean): Promise<{ text: string } | { problem: string } | null> {
    const { agent: { limits }, chat } = this.request
    const { temperature: _temperature, topP: _topP, level: _level, ...asked } = this.modelRequest()
    const messages: ModelMessage[] = [{ role: 'user', text }, ...(before ? [{ role: 'assistant' as const, text: before.answer, toolCalls: [], vendor: null }, { role: 'user' as const, text: before.message }] : [])]
    const calls = this.use.modelCalls
    const result = await this.call(key, { ...asked, role: JUDGE_ROLE, instructions, messages, tools: [], maxOutputTokens: mostTokens }, { messages: 0, tokens: 0 }, {
      limits: { ...limits, modelCalls: Number.MAX_SAFE_INTEGER, ...(chat && { activeMs: Math.min(limits.activeMs, this.use.activeMs + LONGEST_LOOK_IN_CHAT_MS) }) },
      ...(!waits && { waitsForModel: false, waitsForRepair: [], ...(chat && { isAskedOnce: true as const }) }),
    })
    this.readingCalls += this.use.modelCalls - calls
    if (result.kind === 'answered') return { text: result.answer.message.text }
    // the model of the agent would not get the text either
    if (waits || result.kind === 'held' || result.kind === 'not_wanted' || result.kind === 'overdue') return this.endWith(result)
    return { problem: whyNoAnswer(result) }
  }

  /** What lies in the folder of its programs before the first one, as the first message says it. Null: nothing does, or it writes no programs. */
  private async openFolder(): Promise<string | null> {
    const { agent, chat, files, input, key, scope } = this.request
    const { ctx, calculations } = this.services
    if (!agent.calculate || !calculations) return null
    const first = (files.length === 0 ? await firstFolder(calculations, scope, chat ? undefined : input, []) : await ctx.step(`${key}/folder`, async (): Promise<Json> => (await firstFolder(calculations, scope, chat ? undefined : input, files)) as unknown as Json, RECORD_OPTIONS)) as unknown as FirstFolder
    this.folder = first.files
    return tellFolder(first)
  }

  /** In a long conversation: what the model hears of the messages that it does not read. Null: the step is over. */
  private async hearOlder(): Promise<string | null> {
    const { chat, key, scope } = this.request
    const { ctx, content, record } = this.services
    if (!chat?.older) return ''
    const { model = this.request.agent.model } = chat.older
    const use = emptyUse()
    // how far the agent may go from the usual words is said for its answers
    const { temperature: _temperature, topP: _topP, ...asked } = this.modelRequest()
    return hearOlder(chat.older, {
      ctx, content, record, scope, actor: this.actor, step: key, forChecks: { about: this.about, ...this.forModels },
      ask: (callKey, instructions, messages) => this.askForSummary(callKey, { ...asked, role: model, instructions, messages, tools: [], maxOutputTokens: SUMMARY_TOKENS }, use),
      write: (name, events) => this.written.write(name, events),
    })
  }

  private async work(): Promise<void> {
    const tools = [...this.tools.values()].map((tool) => this.piTool(tool))
    await runAgentLoop(
      [{ role: 'user', content: '', timestamp: 0 }],
      { messages: [], tools },
      {
        model: LOOP_MODEL,
        // The messages for the model are kept here and not in Pi, because Pi adds the time of the clock to them.
        convertToLlm: () => [],
        toolExecution: 'parallel',
        beforeToolCall: async ({ toolCall }) => this.checkCall(toolCall),
        missingToolError: (toolCall) => this.missingTool(toolCall.name),
        finishTurn: async ({ message, toolResults }) => {
          if (this.isOver()) return { action: 'end' }
          if (toolResults.length > 0) return undefined
          await this.readFinalAnswer(message.content, message.stopReason === 'length').catch((error) => this.escape(error))
          return this.isOver() ? { action: 'end' } : undefined
        },
        getFollowUpMessages: async () => {
          if ((this.repair === null && !this.beginsAnew) || this.isOver()) return []
          this.beginsAnew = false
          if (this.repair !== null) this.messages.push({ role: 'user', text: this.repair })
          this.repair = null
          return [{ role: 'user', content: '', timestamp: 0 }]
        },
      },
      (event) => this.onEvent(event),
      this.loop.signal,
      this.stream,
    )
  }

  /**
   * What another step or a helper has decided by documents is decided for their answer. This model has heard of it and said something itself, so
   * an action that rests on what it said waits for a person. Not when its own answer was held to documents, and not when it only repeats.
   */
  private async passOn(answer: Json): Promise<void> {
    const { ctx, sources } = this.services
    const { key, scope, agent, hasDecisions } = this.request
    if (!hasDecisions || this.decision || this.seen.size === 0) return
    if (agent.output && repeats(answer, agent.output, this.decided)) {
      // what one helper has made of the decision of another one is not in this answer
      for (const id of this.seen) if (isPassedOnInside(id, key)) this.seen.delete(id)
      return
    }
    const passedOn = await ctx.step(`${key}/passed-on`, () => sources.passedOn(scope, key, [...this.seen]), RECORD_OPTIONS)
    for (const id of passedOn) this.seen.add(id)
  }

  /** What Pi calls for the next answer of the model. It must not throw, so an error is kept and the loop is ended. */
  private readonly stream: StreamFn = async () => {
    try {
      if (this.isOver()) return endedStream()
      const next = await this.nextAnswer()
      return next ? answerStream(next.answer, next.ended) : endedStream()
    } catch (error) {
      this.escape(error)
      return endedStream()
    }
  }

  private async nextAnswer(): Promise<{ answer: Answer; ended: AnswerEnd } | null> {
    const { agent } = this.request
    const mostCalls = agent.limits.modelCalls + this.readingCalls
    if (this.messages.at(-1)?.role === 'tool' && this.use.modelCalls === mostCalls - 1 && this.mayAnswerNow()) {
      this.hasHeardTheEnd = true
      this.messages.push({ role: 'user', text: LAST_ANSWER })
    }
    const key = `${this.request.key}/model-${++this.modelCalls}`
    await this.writeLevel(key)
    const { level } = this
    const answered = await this.ask(key, this.ownRequest(), this.counted, mostCalls, true)
    if (answered === null) return this.orTheLastOne()
    const { ended, message, usage, normalUsd } = answered
    this.lastNormalUsd = normalUsd ?? null
    // whether something is changed is no question for a small model, also when a person has to agree to it afterwards
    if (level === 'easy' && this.level === 'easy' && message.toolCalls.some(({ name }) => this.changes(name))) {
      if (this.request.chat) this.said = withPart(this.said, message.text)
      this.readingCalls++
      this.goUp('changes')
      return this.nextAnswer()
    }
    const toolCalls = withUniqueCallIds(message.toolCalls, this.callIds)
    for (const call of toolCalls) this.callIds.add(call.callId)
    const answer: Answer = { ...message, toolCalls }
    this.messages.push(answer)
    this.counted = {
      messages: this.messages.length,
      tokens: usage.input + usage.cacheRead + usage.cacheWrite + usage.output,
    }
    const hit = limitForToolCalls(this.use, agent.limits, toolCalls.length)
    if (hit) return hit.code === 'too_many_calls' && this.mayAnswerNow() ? this.answerNow(toolCalls) : (this.end(hit), this.orTheLastOne())
    if (toolCalls.some((call) => this.whyNotAgain(call))) return this.notAgain(toolCalls)
    this.use.toolCalls += toolCalls.length
    if (toolCalls.length > 0) this.said = withPart(this.said, message.text)
    return { answer, ended }
  }

  private changes(name: string): boolean {
    const tool = this.tools.get(name)
    return tool !== undefined && (tool.ref?.kind === 'action' || tool.helper !== undefined)
  }

  /** Which model works on this request (MDL-3). Whatever goes wrong here, the step goes on with the model of the role. */
  private async findLevel(): Promise<void> {
    const { models } = this.services
    const { agent, key, scope } = this.request
    const about = { ...this.whoAsks, releaseDigest: scope.releaseDigest }
    const levels = models.levelsFor && (await readOrStep(this.services.ctx, `${key}/levels`, () => models.levelsFor!({ ...about, agentId: agent.id })))
    if (!levels) return
    const rule = ruleFor(this.request)
    let text: string | null = null
    if (rule === null || levels.hasHard) {
      const use = emptyUse()
      const result = await this.call(`${key}/level`, levelRequest(this.request, about), { messages: 0, tokens: 0 }, {
        // a rule of the area that wants a person asks for the request itself, and not twice
        use, isAskedOnce: true, goesElsewhere: true, ask: async () => false,
        limits: { ...agent.limits, modelCalls: Number.MAX_SAFE_INTEGER, activeMs: Math.min(LONGEST_LEVEL_MS, agent.limits.activeMs) },
      })
      this.addUse(use)
      if (result.kind === 'answered' && result.answer.ended === 'finished') text = result.answer.message.text
    }
    const said = levelIn(text, levels, rule)
    this.level = said.level
    await this.written.write(`${key}/level/said`, [this.levelEvent({ ...said, lostUsd: null })])
  }

  /** The model of the role goes on. It gets what was read until now, and none of the answers that nobody could use. */
  private goUp(why: MovedWhy): void {
    this.level = 'normal'
    this.levelNotes.push({ level: 'normal', by: 'moved', why, lostUsd: why === 'no_answer' ? null : this.lastNormalUsd })
  }

  private levelEvent({ level, by, why, sure = null, lostUsd }: Omit<LevelNote, 'sure'> & { sure?: string | null }): RunEvent {
    const { key, agent } = this.request
    return { type: 'model.level', v: 1, step: key, role: agent.model, level, by, why, sure, lostUsd }
  }

  /** No other answer can come, for a limit of the step or a budget. One with a gap is better than none then. */
  private async orTheLastOne(): Promise<null> {
    const { ending, spare } = this
    if (spare === null || spare.acts !== this.receipts.length || ending?.kind !== 'failed' || !LIMITS.has(ending.code)) return null
    this.spare = null
    this.ending = null
    await spare.takesIt()
    return null
  }

  private async writeLevel(callKey: string): Promise<void> {
    const notes = this.levelNotes.splice(0)
    if (notes.length > 0) await this.written.write(`${callKey}/level`, notes.map((note) => this.levelEvent(note)))
  }

  /** Who only reads can still say what they found. Who can change something could say that it was done, so that step ends. */
  private mayAnswerNow(): boolean {
    return !this.hasHeardTheEnd && [...this.tools.values()].every(({ ref, helper }) => ref?.kind !== 'action' && !helper)
  }

  /** None of these calls starts. The model hears it once, so that what it has read until now is not lost. */
  private answerNow(toolCalls: Answer['toolCalls']): Promise<{ answer: Answer; ended: AnswerEnd } | null> {
    this.hasHeardTheEnd = true
    for (const { callId, name } of toolCalls) this.messages.push({ role: 'tool', callId, name, text: NO_CALLS_LEFT, isError: true })
    return this.nextAnswer()
  }

  private whyNotAgain({ name, input }: Answer['toolCalls'][number]): string | null {
    const key = sameKey(name, input)
    return (this.acted.get(key) ?? 0) >= MOST_ACTS ? ACTED_OFTEN : (this.gaveSame.get(key) ?? 0) >= MOST_READS ? READ_OFTEN : null
  }

  /** None of these calls starts, because one of them came often enough. */
  private notAgain(toolCalls: Answer['toolCalls']): Promise<{ answer: Answer; ended: AnswerEnd } | null> | null {
    if (++this.askedAgain > MOST_AGAIN) {
      const often = toolCalls.find((call) => this.whyNotAgain(call))!
      this.ending = { kind: 'failed', code: 'in_circles', message: `The agent went in circles. It called "${often.name}" with the same input again and again, also ${this.askedAgain} times after it was told that nothing new comes. These calls were not started.`, attemptId: null }
      return null
    }
    for (const call of toolCalls) this.messages.push({ role: 'tool', callId: call.callId, name: call.name, text: this.whyNotAgain(call) ?? NOT_WITH_IT, isError: true })
    return this.nextAnswer()
  }

  /** A question beside the work of the agent, with messages of its own and without tools. */
  private async askAlone(key: string, instructions: string, messages: ModelMessage[]): Promise<{ text: string; isCut: boolean } | null> {
    const before = this.use.modelCalls
    const request = { ...this.modelRequest(), instructions, messages: [...messages], tools: [], maxOutputTokens: Math.max(this.request.agent.maxOutputTokens, SOURCE_TOKENS) }
    const answered = await this.ask(key, request, { messages: 0, tokens: 0 }, Number.MAX_SAFE_INTEGER)
    this.readingCalls += this.use.modelCalls - before
    return answered && { text: answered.message.text, isCut: answered.ended === 'length' }
  }

  /**
   * A question for the summary of a conversation. It is asked once, and takes at most a half of what the step may spend and a third of its time: a
   * person waits for the answer, which can do without. `use`: what all of them have used.
   */
  private async askForSummary(key: string, request: ModelRequest, use: StepUse): Promise<{ text: string; isCut: boolean } | { problem: string } | null> {
    const { limits } = this.request.agent
    const before = { ...use }
    const result = await this.call(key, request, { messages: 0, tokens: 0 }, {
      use, isAskedOnce: true, ask: async () => false,
      limits: {
        ...limits, modelCalls: Number.MAX_SAFE_INTEGER, activeMs: Math.min(LONGEST_SUMMARY_MS, Math.floor(limits.activeMs / 3)),
        costUsd: limits.costUsd === null ? null : asMoney(Math.floor(moneyToBillionths(limits.costUsd) / 2)), tokens: limits.tokens === null ? null : Math.floor(limits.tokens / 2),
      },
    })
    this.addUse(use, before)
    if (result.kind === 'answered') return { text: result.answer.message.text, isCut: result.answer.ended === 'length' }
    if (result.kind === 'not_wanted' || result.kind === 'overdue') return this.endWith(result)
    return { problem: whyNoAnswer(result) }
  }

  /** What a question beside the work of the agent has used. It is none of the calls that its file allows. */
  private addUse(use: StepUse, before: StepUse = emptyUse()): void {
    for (const field of ['cost', 'tokens', 'modelCalls', 'activeMs', 'unsaid'] as const) this.use[field] += use[field] - before[field]
    this.readingCalls += use.modelCalls - before.modelCalls
  }

  /** One call of the model for the work of the agent. Null: the step is over, and `ending` says why. */
  private async ask(key: string, request: ModelRequest, counted: { messages: number; tokens: number }, mostCalls: number, isAnswer = false): Promise<Extract<ModelStepResult, { kind: 'answered' }>['answer'] | null> {
    const { chat, reader } = this.request
    const result = await this.call(key, request, counted, {
      limits: { ...this.request.agent.limits, modelCalls: mostCalls },
      // what a person could still take out, or the agent could write anew, nobody reads before
      ...(reader && isAnswer && chat && !this.holdsBack && { watch: () => this.watch(reader) }),
      ...(isAnswer && this.request.onAsked && { onAsked: (given: ModelRequest) => this.request.onAsked!({ request: given, call: this.modelCalls }) }),
      ...(request.level === 'easy' && { goesElsewhere: true }),
      ...(this.ofRuntime > 0 && request.instructions === this.system && { ofRuntime: this.ofRuntime }),
    })
    if (result.kind === 'failed' && request.level === 'easy' && !result.isShown) {
      const before = this.use.modelCalls
      this.goUp('no_answer')
      await this.writeLevel(key)
      this.readingCalls += this.use.modelCalls - before
      return this.ask(`${key}/up`, this.ownRequest(), counted, mostCalls + 1, isAnswer)
    }
    return result.kind === 'answered' ? result.answer : this.endWith(result)
  }

  /** With everything that is around every call: the stops, the content checks, the limits and budgets, and the record. */
  private call(key: string, request: ModelRequest, counted: { messages: number; tokens: number }, { onAsked, ...more }: Pick<ModelStepInput, 'limits'> & Partial<Pick<ModelStepInput, 'ofRuntime' | 'use' | 'ask' | 'isAskedOnce' | 'goesElsewhere' | 'watch' | 'waitsForModel' | 'waitsForRepair'>> & { onAsked?(given: ModelRequest): Promise<void> }): Promise<ModelStepResult> {
    const { ctx, models, stops, content, questions, budgets, room } = this.services
    const { agent, scope, workflowId, until = null, waitsForModel = false, waitsForRepair = [], reader, ends } = this.request
    return callModel({
      ctx,
      models,
      stops,
      ...(room && { room }),
      key,
      step: this.request.key,
      scope,
      who: { agentIds: [agent.id, ...callersOf(this.request)], workflowId },
      request,
      check: async (request, signal) => {
        const checked = await this.check(request, signal)
        if (checked.note.verdict === 'pass') await onAsked?.(checked.request)
        return checked
      },
      clean: (answer, signal, opened) => cleanAnswer(content, scope, answer, request, signal, this.about, opened),
      ask: async (callKey, note) => {
        const isAllowed = await askPerson({ ctx, questions }, { scope, key: callKey, agent: agent.title ?? agent.id, step: this.request.stepTitle, note, until, ...(reader && { onWait: (_kind, id, state) => reader.tell({ type: 'question', key: callKey, id, state }) }) })
        if (isAllowed) this.allowed.push(...kindsWith(note, 'ask'))
        return isAllowed
      },
      budgets,
      shared: this.budgets,
      until,
      waitsForModel,
      waitsForRepair,
      isWatched: this.request.isWatched === true,
      ...(reader && { watch: () => quietWatch(() => reader.begins(), reader.enough) }),
      ...(ends && { watch: async () => ({ ...(await quietWatch(() => ends.look(), ends.signal)), during: (call) => ends.during(call) }) }),
      use: this.use,
      counted,
      atWork: this.written,
      report: (callKey, answer, note, more) => {
        if (answer?.kind === 'answer') for (const name of [answer.model.model, answer.model.version]) if (name !== null) this.models.add(name)
        return this.written.call(callKey, request, answer, note, more)
      },
      ...more,
    })
  }

  /** The step is over without an answer of the model. */
  private endWith(result: Exclude<ModelStepResult, { kind: 'answered' }>): null {
    const { ctx } = this.services
    const { until = null } = this.request
    if (result.kind === 'limit') return this.end(result.hit)
    if (result.kind === 'not_wanted') {
      this.ending = NOT_WANTED
      return null
    }
    if (result.kind === 'overdue' || (result.kind === 'held' && until !== null && ctx.now() >= until)) {
      this.ending = { kind: 'failed', code: 'overdue', message: 'The time of the run was over before the step had its answer.', attemptId: null }
      return null
    }
    if (result.kind === 'held') {
      this.ending = { kind: 'failed', code: 'content_refused', message: whyHeld(result.note), attemptId: null, harms: heldHarms(result.note) }
      return null
    }
    return this.endWithFailure(result.answer.code, result.answer.message, result.triedOften)
  }

  /** The request by the rules of the area, with the pictures that it names. They are made for each call, because a rule can change while a step waits. */
  private async check(request: ModelRequest, signal: AbortSignal): Promise<CheckedRequest> {
    const { content, models, pictures } = this.services
    const checked = await checkForModel(content, this.request.scope, request, this.allowed, signal, this.about)
    this.writeShort(request, checked)
    const named = allPictures(checked.request)
    if (named.length === 0 || checked.note.verdict !== 'pass') return checked
    const pictureTokens = pictures ? await models.takesPictures?.(request) : null
    if (pictureTokens == null) return { ...checked, request: withPictures(checked.request, []) }
    const given = await pictures!.forModel(this.request.scope, named, { allowed: this.allowed, about: this.about, ...this.forModels }, signal)
    return { ...checked, request: withPictures(checked.request, given.pictures), shown: given.shown, pictureTokens }
  }

  /** The lists of its own work in the form that the agent wants. What is asked beside that work has other instructions, which say nothing of a short form. */
  private writeShort(asked: ModelRequest, checked: CheckedRequest): void {
    if (this.shortLists === null || asked.instructions !== this.system) return
    const { request, lists } = this.shortLists.sent(checked.request)
    const shorterBy = lists.reduce((sum, { tokens, asJson }) => sum + asJson - tokens, 0)
    checked.request = { ...request, ...(shorterBy > 0 && { shorterBy }) }
    if (lists.length > 0) checked.lists = lists
  }

  /** Shows the person the words of the next answer while the model writes them. */
  private async watch(reader: AnswerReader): Promise<Watch> {
    // of the words that it can say of an opened value, the person sees the answer when it is there, with the signs
    if (holdsReadable([this.system, this.messages])) return quietWatch(() => reader.begins(), reader.enough)
    await reader.begins()
    const { content, onProblem } = this.services
    const before = this.said === '' ? '' : this.said + betweenParts(this.said)
    const live = new LiveAnswer({ reader, content, scope: this.request.scope, sources: this.sources!, before, onProblem: (error) => onProblem?.('answer_not_shown', error), ...(this.mayHearOfOpen && { holdsAt: (text: string) => this.waitsFrom(text) }) })
    return {
      text: (piece) => live.text(piece),
      hasShown: live.hasShown,
      enough: live.enough,
      ends: (answer) => live.ends(answer.kind === 'answer' && answer.ended === 'tool_calls' ? betweenParts(answer.message.text) : ''),
      drop: () => live.drop(),
    }
  }

  /** Whoever looks at what this agent works with needs the labels of its models too. */
  private get forModels(): Pick<ContentRequest, 'modelLabels'> {
    const { modelLabels } = this.request.agent
    return modelLabels === undefined ? {} : { modelLabels }
  }

  /** For whom a model is asked: what decides which one it is. */
  private get whoAsks(): Pick<ModelRequest, 'areaId' | 'runId' | 'role' | 'labels'> {
    const { agent, scope } = this.request
    return { areaId: scope.areaId, runId: scope.runId, role: agent.model, ...(agent.modelLabels !== undefined && { labels: agent.modelLabels }) }
  }

  /** The next question of its own work. What is asked beside that work has other instructions. */
  private ownRequest(): ModelRequest {
    return { ...this.modelRequest(), ...(this.shared < this.system.length && { shared: this.shared }) }
  }

  private modelRequest(): ModelRequest {
    const { agent, scope } = this.request
    return {
      ...this.whoAsks,
      ...(this.level !== 'normal' && { level: this.level }),
      releaseDigest: scope.releaseDigest,
      instructions: this.system,
      messages: [...this.messages],
      tools: [...this.tools.values()].map(({ name, description, input }) => ({ name, description, input })),
      // some models search on when they only read that they cannot
      ...(this.hasHeardTheEnd && { mayCall: false as const }),
      maxOutputTokens: agent.maxOutputTokens,
      ...(agent.temperature !== undefined && { temperature: agent.temperature }),
      ...(agent.topP !== undefined && { topP: agent.topP }),
    }
  }

  private offer(tool: Omit<Offered, 'check'>): void {
    if (this.tools.has(tool.name)) throw new Error(`The agent "${this.request.agent.id}" has two tools with the name "${tool.name}"`)
    this.tools.set(tool.name, { ...tool, check: compileSchema(tool.input) })
  }

  /** Whoever reads the answer hears that a tool works, when it waits for a person, and how it ended. */
  private async told(key: string, tool: UsedTool, title: string, work: (onWait?: HearsWaits) => Promise<ToolOutcome>, { ofTables = false } = {}): Promise<ToolOutcome> {
    const { reader } = this.request
    if (!reader) return work()
    const which = { key, tool, title }
    await reader.tell({ type: 'tool.began', ...which })
    // nothing begins any more when the person has stopped the answer. What has begun comes to its end, and only a read ends at once
    if (reader.enough.aborted) {
      this.ending ??= NOT_WANTED
      return { kind: 'told', text: 'The person who asked has stopped the answer. Nothing happened.', isError: true, receipt: null, ms: 0 }
    }
    const outcome = await work((kind, id, state) => reader.tell(kind === 'approval' ? { type: kind, ...which, id, state } : { type: kind, key, id, state }))
    const ended = outcome.kind === 'unknown' ? { state: 'unknown' as const, id: outcome.attemptId } : { state: outcome.isError ? ('not_done' as const) : ('done' as const), id: outcome.receipt }
    // the title of a sheet is a text of the answer, so it stands only where the sheet lies, encrypted. Whoever shows this step reads it there
    const named = outcome.kind === 'told' && tool.kind !== 'sheet' && outcome.title ? outcome.title : title
    await reader.tell({ type: 'tool.ended', ...which, title: named, ...ended, ms: outcome.ms, ...(ofTables && ended.state === 'done' && { ofTables }), ...(outcome.kind === 'told' && outcome.sheet && { sheet: outcome.sheet }) })
    return outcome
  }

  private gatewayTool({ ref, name, description, input, documents, title, answersQuestions, asks }: StepTool): Omit<Offered, 'check'> {
    return {
      ref,
      name,
      description,
      input,
      ...(documents && { documents }),
      ...(asks && { asks: true as const }),
      ...(title !== undefined && { title }),
      call: (requestKey, given, observationIds) => asks && (this.wrongQueries.get(name) ?? 0) > MOST_CORRECTIONS ? Promise.resolve(NO_MORE_CORRECTIONS) : this.told(requestKey, ref, title ?? ref.id, (onWait) => {
        const { [ANSWERS_QUESTION]: answer, ...rest } = given
        const answersQuestion = answersQuestions ? questionIn(answer) : undefined
        const hasRoom = this.use.modelCalls + 2 <= this.request.agent.limits.modelCalls + this.readingCalls
        const open = ref.kind === 'action' ? this.toldUnfinished.look({ id: ref.id, name, title: title ?? ref.id, description, input }, given, this.rounds, this.wasGiven, { hasRoom, ...this.reader }) : null
        const more = open !== null && open.nowhere.length > 0 && { nowhere: open.nowhere }
        if (open !== null && open.text !== null) return this.notFinished(requestKey, ref, given, observationIds, open)
        if (ref.kind === 'action' && (this.request.agent.sources?.deeds ?? this.request.agent.sources?.asks) !== undefined) return this.actWithText({ ref, name, input, title: title ?? ref.id }, requestKey, given, observationIds, { ...more, ...(onWait && { onWait }) })
        return this.callGateway(ref, requestKey, answersQuestions ? rest : given, observationIds, {
          ...more,
          ...(answersQuestion && { answersQuestion }), ...(asks && { tells: answerText }), keepsDocuments: documents !== undefined && (documents.use === 'decide' || this.sources !== null || this.collects), ...(this.calculates && ref.kind === 'read' && { keepsFile: (output: Json) => answerFile(this.services.calculations!, this.request.scope, output) }), ...(onWait && { onWait }),
        })
      }, { ofTables: asks !== undefined }),
    }
  }

  /** It never gets to the gateway, which writes these two into the record otherwise. */
  private async notFinished(key: string, tool: ToolRef, input: JsonObject, observationIds: string[], { text, nowhere }: ReturnType<UnfinishedTold['look']>): Promise<ToolOutcome> {
    const { agent, key: step, forPerson } = this.request
    const also = await this.alsoOdd(tool, key, input, observationIds, { ...(nowhere.length > 0 && { nowhere }) })
    await this.written.write(`${key}/not-finished`, refusal({ step, agentId: agent.id, forPerson }, key, tool.id, input, { ...NOT_FINISHED, ...(also.details && { details: also.details }) }))
    return told(`Refused (${NOT_FINISHED.code}). Nothing happened.`, ` ${text}${also.text}`)
  }

  /** "I have refunded you" in a mail goes out with the mail. So what its text says was done has to be true before the action is, and it has to answer everything. */
  private async actWithText(tool: Pick<StepTool, 'ref' | 'name' | 'input'> & { title: string }, key: string, given: JsonObject, observationIds: string[], { onWait, ...more }: { onWait?: HearsWaits } & Pick<ActionRequest, 'nowhere'>): Promise<ToolOutcome> {
    const { agent, key: step, scope, forPerson, until = null } = this.request
    const { ctx, record, questions } = this.services
    const held = await holdTextOfAction({
      ctx, record, questions, scope, step, actor: this.actor, sources: agent.sources!, agent: agent.title ?? agent.id, agentId: agent.id, forPerson, until,
      things: this.things, done: this.doneAround(), letter: () => this.letter(), isTalk: this.request.chat !== undefined, heard: this.heardOfText, isOver: () => this.isOver(),
      ask: (askKey, question) => this.askJudge(askKey, agent.sources!.model, question), write: (at, events) => this.written.write(at, events),
    }, { key, tool: { ...tool, id: tool.ref.id }, input: given, fits: (input) => schemaErrors(this.tools.get(tool.name)!.check, input).length === 0, ...(onWait && { onWait }), alsoOdd: () => this.alsoOdd(tool.ref, key, given, observationIds, more) })
    if ('outcome' in held) return held.outcome
    const outcome = await this.callGateway(tool.ref, key, held.input, observationIds, { ...more, ...(onWait && { onWait }) })
    return held.note === undefined || outcome.kind !== 'told' || outcome.isError ? outcome : { ...outcome, aside: held.note, acts: held.input }
  }

  /** What whoever asked has written. */
  private letter(): Letter {
    return (this.wasAsked ??= letterOf(this.request, this.read))
  }

  /** What was done before this moment, and what comes after the step. */
  private doneAround(): Deed[] {
    return [...this.doneBefore, ...this.deeds, ...(this.request.done ?? []).filter(({ when }) => when === 'after')]
  }

  private async callGateway(tool: ToolRef, requestKey: string, input: JsonObject, observationIds: string[], { answersQuestion, nowhere, ...more }: Pick<ToolStepInput, 'keepsDocuments' | 'keepsOutput' | 'keepsFile' | 'tells' | 'onWait'> & Partial<Pick<ActionRequest, 'answersQuestion' | 'nowhere'>>): Promise<ToolOutcome> {
    const { ctx, gateway, stops } = this.services
    const { agent, workflowId, until, reader, ends } = this.request
    const request = this.requestOf(tool, requestKey, input, observationIds, { ...(answersQuestion && { answersQuestion }), ...(nowhere && { nowhere }) })
    const outcome = await callTool({ ctx, gateway, stops, workflowId, until, ...(agent.lists && { lists: agent.lists }), ...(reader && { enough: reader.enough }), ...(ends && { isEnded: () => hasEnded(ends) }), ...more, request })
    if (tool.kind === 'action' && outcome.kind === 'told') this.hearsOdd(tool.id, input, outcome)
    return outcome
  }

  private requestOf(tool: ToolRef, requestKey: string, input: JsonObject, observationIds: string[], more: Pick<ActionRequest, 'answersQuestion' | 'nowhere'>): ActionRequest {
    const { agent, scope, forPerson, about, seenBy, pinned } = this.request
    const isAction = tool.kind === 'action'
    const unread = isAction ? this.addresses.unreadIn(input, inActions) : []
    const insists = isAction && this.addresses.hasHeard(tool.id, input, inActions)
    // the same values in another letter are the same mistake, and it has heard of it
    const heard = this.heardOfPapers.get(tool.id) ?? []
    const hearsPapers = isAction && heard.length < MOST_OF_PAPERS && !heard.some(({ paths, values }) => valuesAt(input, paths) === values)
    return { scope, requestKey, tool, input, agentId: agent.id, ...asHelper(this.request), forPerson, observationIds, ...(seenBy && { seenBy }), ...(about && { about }), ...more, ...(hearsPapers && { hearsPapers }), ...(pinned && { pinned }), ...(unread.length > 0 && { unread }), ...(insists && { insists }), ...(isAction && this.heardLanguage.has(tool.id) && { keepsLanguage: true as const }) }
  }

  /** What the gateway cannot read in the record: that this agent has heard of it, and stays with what it has written when it asks for the same again. */
  private hearsOdd(id: string, input: JsonObject, { ofAddresses, ofPapers, ofLanguage }: ReturnType<typeof heardOf>): void {
    if (ofAddresses) this.addresses.hears(id, input, inActions)
    if (ofPapers) this.heardOfPapers.set(id, [...(this.heardOfPapers.get(id) ?? []), { paths: ofPapers, values: valuesAt(input, ofPapers) }])
    if (ofLanguage) this.heardLanguage.add(id)
  }

  /**
   * What else is odd about an action that goes back to the agent before the gateway has seen it, such as one with a gap in its text. It hears all of it in
   * one answer: for each thing by itself it would write the whole letter again, and its calls are used up before a person has seen anything.
   */
  private async alsoOdd(tool: ToolRef, requestKey: string, input: JsonObject, observationIds: string[], more: Pick<ActionRequest, 'nowhere'>): Promise<AlsoOdd> {
    const { ctx, gateway } = this.services
    if (!gateway.heardFirst) return { text: '' }
    const request = this.requestOf(tool, requestKey, input, observationIds, more)
    // as a step, because the record has the refusal afterwards, and a second look would take that for heard already
    const all = (await ctx.step(`${requestKey}/odd`, async () => (await gateway.heardFirst!(request)) as unknown as Json, RECORD_OPTIONS)) as unknown as ToldFirst[]
    if (all.length === 0) return { text: '' }
    this.hearsOdd(tool.id, input, heardOf(all))
    return { text: besideThat(all), details: { also: alsoOf(all) } }
  }

  private ruleTool(rule: StepRule): Omit<Offered, 'check'> {
    const { ctx, questions, record, rules } = this.services
    const { key: step, scope, time, until = null } = this.request
    const { name, description, input } = rule
    return {
      ref: null,
      name,
      description,
      input,
      title: rule.title,
      gives: 'rule',
      call: (key, given) => this.told(key, { kind: 'rule', id: rule.id }, rule.title, (onWait) => askRule({ ctx, questions, record, rules, scope, actor: this.actor, time, person: this.request.person ?? null, until, step, key, rule, input: given, sameQuestions: this.sameQuestions, ...(onWait && { onWait }) })),
    }
  }

  /** What it puts beside the chat, and what stands there already. */
  private offerSheets(sheets: TalkSheets, kinds: readonly SheetKind[]): { shows: string; reads: string; kinds: readonly SheetKind[] } {
    const { ctx, content, record, stops } = this.services
    const { key: step, scope, workflowId, agent, time: { timeZone }, until = null } = this.request
    const [shows, reads] = [this.freeName(SHOW_SHEET, '-beside'), this.freeName(READ_SHEET, '-beside')]
    this.offer({
      ref: null, name: shows, ...showTool(kinds), beside: 'shows', gives: 'calculation', inOrder: true,
      // what the model calls it is looked at first, so the person reads it only when it is there
      call: (key, input, observationIds) => this.told(key, { kind: 'sheet', id: SHOW_SHEET }, SHOW_SHEET, async () => {
        const { outcome, made, isUndrawn } = await showSheet({
          ctx, sheets, kinds, content, record, stops, scope, actor: this.actor, workflowId, agentId: agent.id, ...asHelper(this.request), step, key, input, made: this.made, sourceOf: (number) => this.sourceOf(number),
          told: [...this.toldFirst, ...this.toldByTools], hasFailed: this.hasUndrawn, timeZone, forChecks: { about: this.about, ...this.forModels }, rests: observationIds, until,
        })
        if (made) this.made.set(made.sheet, made.version)
        this.hasUndrawn ||= isUndrawn
        return outcome
      }),
    })
    this.offer({
      ref: null, name: reads, ...READ_TOOL, beside: 'reads', gives: 'earlier', inOrder: true,
      call: (key, input) => this.told(key, { kind: 'sheet', id: READ_SHEET }, READ_SHEET, () => readSheet({ ctx, sheets, key, input, made: this.made })),
    })
    return { shows, reads, kinds }
  }

  /** What the sign with this number stands for, and in which system it was read. */
  private sourceOf(number: number): { title: string; receipt: string; tool: string; place: string | null } | null {
    const source = this.sources?.all()[number - 1]
    if (!source) return null
    const { title, receipt, tool } = source
    return { title, receipt, tool, place: this.request.agent.tools.find(({ ref }) => `${ref.kind}:${ref.id}` === tool)?.place ?? null }
  }

  /** All that it was told behind its instructions: what stands there it has not made up. */
  private get hasRead(): string[] {
    return [...this.toldFirst.slice(1), ...this.readByTools, ...[...this.tools.values()].map(({ description, input }) => `${description}\n${JSON.stringify(input)}`)]
  }
  /** In which language it answers the person who talks with it. */
  private get language(): TalkLanguage {
    const { agent, chat } = this.request
    return (this.talkLanguage ??= new TalkLanguage({
      said: chat ? [...chat.history.flatMap(({ by, text }) => (by === 'person' ? [text] : [])), chat.text] : [], languages: agent.languages, instructions: `${agent.role}\n${agent.instructions}`, given: () => this.wasGiven?.texts ?? null,
    }))
  }
  private talkLanguage: TalkLanguage | null = null
  /** What in its answers is for colleagues. Null: whoever talks with it is one. */
  private get inside(): TalkInside | null {
    const { agent, chat } = this.request
    if (!chat || !agent.isPublic) return null
    return (this.talkInside ??= new TalkInside({ told: [agent.role, agent.instructions], said: [...chat.history.flatMap(({ by, text }) => (by === 'person' ? [text] : [])), chat.text], read: this.toldByTools, now: () => this.services.ctx.now().getTime() }))
  }
  private talkInside: TalkInside | null = null
  /** Which amounts in its answers are others than they say. Null: nobody talks with it. */
  private get amounts(): TalkAmounts | null {
    const { agent, chat } = this.request
    if (!chat) return null
    return (this.talkAmounts ??= new TalkAmounts({ told: [agent.role, agent.instructions], said: [...chat.history.flatMap(({ by, text }) => (by === 'person' ? [text] : [])), chat.text], read: this.toldByTools }))
  }
  private talkAmounts: TalkAmounts | null = null

  /** The same with its instructions, for what it may not write from memory. Null: it has seen something that no program can compare. */
  private get wasGiven(): Given | null {
    if (this.hasUnseen || this.messages.some((one) => 'pictures' in one && (one.pictures?.length ?? 0) > 0)) return null
    const now = this.readByTools.length
    if (this.readOfGiven?.at === now) return this.readOfGiven.given
    const given = new Given([...this.toldFirst.slice(0, 1), this.request.agent.title ?? this.request.agent.id, ...this.hasRead], [...this.toldFirst.slice(1), ...this.readByTools])
    this.readOfGiven = { at: now, given }
    return given
  }
  private readOfGiven: { at: number; given: Given } | null = null

  /** A read or an action of the package may have this name already. */
  private freeName(wanted: string, more: string): string {
    let name = wanted.slice(0, LONGEST_TOOL_NAME)
    for (let times = 1; this.tools.has(name); times++) name = `${wanted.slice(0, LONGEST_TOOL_NAME - more.length * times)}${more.repeat(times)}`
    return name
  }

  /** Whether its programs have a folder. */
  private get calculates(): boolean {
    return this.request.agent.calculate !== undefined && this.services.calculations !== undefined
  }

  private calculateTool(name: string, of: StepCalculate): Omit<Offered, 'check'> {
    const { ctx, calculations, record } = this.services
    const { key: step, scope, workflowId, agent, until = null } = this.request
    return {
      ref: null, name, ...calculateTool(of), calculates: true, inOrder: true, gives: 'calculation', title: CALCULATED,
      call: (key, input) => this.told(key, CALCULATE, CALCULATED, async () => {
        if (!calculations) return { kind: 'told', text: NO_BOX, isError: true, receipt: null, ms: 0 }
        const leftMs = agent.limits.activeMs - this.use.activeMs
        const { outcome, folder } = await calculate({ ctx, calculations, record, scope, actor: this.actor, workflowId, agentId: agent.id, ...asHelper(this.request), step, key, of, code: input.code as string, folder: this.folder, leftMs, until, reads: holdsReadable([this.system, this.messages, input.code]) })
        this.folder = folder
        return outcome
      }),
    }
  }

  // --- A computer of its own (TOL-4) ---

  /** A second attempt goes on in the folder of the first one. */
  private get benchKey(): string {
    return this.request.key.replace(/\/attempt-\d+/g, '')
  }

  /** Before a model is asked: an agent that cannot do its work costs nothing. */
  private async hasNoBench(): Promise<boolean> {
    const { agent: { workbench, repositories }, scope, key } = this.request
    if (!workbench) return false
    if (repositories && 'problem' in repositories) {
      this.ending = { kind: 'failed', code: 'no_workbench', message: repositories.problem, attemptId: null }
      return true
    }
    const { ctx, workbenches } = this.services
    const why = (await ctx.step(`${key}@bench`, async () => (workbenches ? await workbenches.whyNot(scope, workbench) : 'This Runtime has no workbenches for agents.'), RECORD_OPTIONS)) as string | null
    if (why === null) return false
    this.ending = { kind: 'failed', code: 'no_workbench', message: why, attemptId: null }
    return true
  }

  /** The box begins with the first call of one of them. */
  private benchTools(bench: Workbench, git: GitOfBench | null): OwnTool[] {
    const { ctx, workbenches } = this.services
    if (!workbenches) return []
    const { agent, files, forPerson, scope, stepTitle, until, workflowId } = this.request
    const work = workOnBench({ stepId: this.benchKey.split('/')[0]!, workflowId, agentId: agent.id, bench, given: files.map(({ id }) => id), ...(git && { repositories: git.repositories.map(({ folder: _folder, ...one }) => one), agent: agent.title ?? agent.id }) })
    const nothing = async (): Promise<void> => undefined
    const tools = workbenchTools({
      ctx, desk: workbenches, scope, step: this.benchKey, actor: this.actor, of: bench, git, until: until ?? null, waits: nothing, works: nothing,
      begins: { title: stepTitle ?? agent.title ?? agent.id, mostMs: agent.limits.activeMs, mostUsd: agent.limits.costUsd, work, forPerson },
    })
    return tools.map((tool) => ({
      ...tool,
      call: (key, input) => {
        this.usedBench = true
        // nobody can see from outside whether a command has sent something, so the step is not done again as one that did nothing
        const sender = `${scope.runId}/${this.benchKey}`
        if (bench.network?.sites && ['run', 'start_in_background'].includes(tool.name) && !this.receipts.includes(sender)) this.receipts.push(sender)
        return tool.call(key, input)
      },
    }))
  }

  /** What a page says is a source like what a system answers. */
  private ownTool({ name, title, description, input, gives = 'read', call }: OwnTool): Omit<Offered, 'check'> {
    return {
      ref: null, name: this.freeName(name, '-on-computer'), title, description, input, inOrder: true, gives, ...(ONLY_LOOKS.has(name) && { looks: true as const }), ...(gives === 'calculation' && { calculates: true as const }),
      call: async (key, given, observationIds) => {
        let outcome = await call(key, given)
        if (outcome.kind === 'acts') {
          const { ref, title: of, input: ready, after } = outcome
          const came = await this.told(key, ref, of, (onWait) => this.callGateway(ref, key, ready, observationIds, { keepsOutput: true, onWait }))
          outcome = { ...(await after(came)), ms: outcome.ms + came.ms, ...(came.kind === 'told' && { acts: ready }) }
        }
        if (outcome.kind === 'unknown') return outcome
        const { files, ...told } = outcome
        return this.nowInFolder(told, files)
      },
    }
  }

  /** `brings`: its tools bring files. Else one that came with its input needs a password. */
  private offerFileTool(brings: boolean): string {
    const { ctx, files, content, record } = this.services
    const { key: step, scope, chat } = this.request
    const isChat = chat !== undefined
    const name = (this.openName = this.freeName('open-file', '-of-case'))
    this.offer({
      ref: null, name, ...fileTool({ isChat, brings, opens: files.openWith !== undefined }), opensFiles: true,
      call: async (key, input) => {
        const id = String(input.file)
        const before = this.locks.get(id) ?? NOTHING_HEARD
        return this.told(key, { kind: 'file', id }, FILE, async () => {
          const { lock, ...outcome } = await openFile({ ctx, files, content, record, scope, until: this.request.until ?? null, actor: this.actor, key, input, forChecks: { about: this.about, ...this.forModels }, isChat, before, step, letters: this.services.letters })
          if (lock) this.locks.set(id, { told: true, wrong: (this.locks.get(id) ?? before).wrong + (lock === 'wrong' ? 1 : 0) })
          return outcome
        })
      },
    })
    return name
  }

  /** What the agent reads instead of a file that came with its input and needs a password. It gets the tool that opens it. */
  private lockedFile({ id }: InputFile, text: SourceText): SourceText {
    if (!this.services.files.openWith) return text
    const tool = this.openName ?? this.offerFileTool(false)
    this.locks.set(id, { told: true, wrong: 0 })
    return { ...text, text: `[${lockedText({ given: { tool, id }, isChat: this.request.chat !== undefined })}]` }
  }

  private offerWriting({ kinds, templates, data = [] }: StepWrites): WritingTools {
    const writes = kinds.length === 0 ? null : this.freeName('write-file', '-of-case')
    if (writes !== null) this.offer(this.writingTool(writes, writeTool(kinds), 'write-file', WRITES_FILE, (input) => ownFile(kinds, input)))
    const fills = templates.map((template) => {
      const name = this.freeName(`fill-${stemOf(template)}`, `-${template.kind}`)
      this.offer(this.writingTool(name, fillTool(template), template.id, template.id, (input) => filledFile(template, input)))
      return { name, template: template.id }
    })
    const gives = data.map((one) => {
      const name = this.freeName(`write-${one.id}`, '-as-file')
      const called = `${one.id}.${one.as}`
      this.offer({ ...this.writingTool(name, dataTool(one), called, called, (input) => dataFile(one, input)), looksItself: true })
      return { name, data: one.id }
    })
    return { writes, fills, gives }
  }

  private writingTool(name: string, tool: Pick<Offered, 'description' | 'input'>, id: string, title: string, wantedOf: (input: JsonObject) => Wanted): Omit<Offered, 'check'> {
    const { ctx, writtenFiles, content, record, stops } = this.services
    const { key: step, scope, workflowId, agent, time: { timeZone }, isTrial = false, until = null } = this.request
    const { language } = agent.writes!
    return {
      ref: null, name, ...tool, inOrder: true,
      call: (key, input) => this.told(key, { kind: 'write', id }, title, async () => {
        const { outcome, files } = await writeFile({
          ctx, writtenFiles, content, record, stops, scope, actor: this.actor, workflowId, agentId: agent.id, ...asHelper(this.request), step, key, wanted: wantedOf(input),
          ...(language !== undefined && { language }), timeZone, isTrial, forChecks: { about: this.about, ...this.forModels }, until,
        })
        return this.nowInFolder(outcome, files)
      }),
    }
  }

  /**
   * Whether the area has a model that makes pictures is known only here, and stays so for the whole step. Null: the agent asks for none, or there is no
   * such model, and then its own model never hears of the tool.
   */
  private async offerPictures(): Promise<string | null> {
    const { ctx, pictureModels } = this.services
    const { key, scope, agent } = this.request
    if (!agent.writes?.pictures || !pictureModels) return null
    const { areaId, runId, releaseDigest } = scope
    const asks = { areaId, runId, releaseDigest, ...(agent.modelLabels !== undefined && { labels: agent.modelLabels }) }
    const model = (await ctx.step(`${key}/picture-model`, async () => (await pictureModels.of(asks)) as unknown as Json, RECORD_OPTIONS)) as unknown as PictureModel | null
    if (!model) return null
    const name = this.freeName('make-picture', '-of-case')
    this.offer(this.pictureTool(name, model, asks))
    return name
  }

  private pictureTool(name: string, model: PictureModel, asks: AsksForPictures): Omit<Offered, 'check'> {
    const { ctx, pictureModels, writtenFiles, content, record, stops, budgets, room, callsAtWork } = this.services
    const { key: step, scope, workflowId, agent, calledBy, until = null, chat } = this.request
    return {
      ref: null, name, ...pictureTool(model), inOrder: true,
      call: (key, input) => this.told(key, { kind: 'write', id: 'make-picture' }, MAKES_PICTURE, async () => {
        if (this.noPictures) return notDrawn(NO_OTHER_WORDS).outcome
        const { outcome, files, isRefused } = await makePicture({
          ctx, pictures: pictureModels!, writtenFiles, content, record, stops, limits: agent.limits, budgets, shared: this.budgets, ...(room && { room }), ...(callsAtWork && { callsAtWork }), scope, actor: this.actor, workflowId, agentId: agent.id,
          ...(calledBy !== undefined && { calledBy }), step, key, model, input, asks, allowed: this.allowed, forChecks: { about: this.about, ...this.forModels }, until, isWatched: chat !== undefined, use: this.use,
        })
        this.noPictures ||= isRefused
        return this.nowInFolder(outcome, files)
      }),
    }
  }

  /** What it has written is no source for its own sentences, and its programs find it in their folder. */
  private nowInFolder(outcome: ToolOutcome, files: readonly WroteFile[]): ToolOutcome {
    for (const { id } of files) this.ownFiles.add(id.toLowerCase())
    if (!this.calculates || files.length === 0) return outcome
    const now = withWritten(this.folder, files, this.writtenInFolder)
    this.folder = now.files
    const lies = tellFolder(now)
    return lies === null || outcome.kind !== 'told' ? outcome : { ...outcome, text: `${outcome.text}\nFor your programs, it lies in their folder:\n${lies}` }
  }

  private memoryTool(name: string, does: 'recall' | 'remember', of: StepMemory): Omit<Offered, 'check'> {
    const { ctx, memory, record } = this.services
    const { key: step, scope, packageName, agent } = this.request
    const use = does === 'recall' ? recall : remember
    return {
      ref: null, name, ...memoryTools(of, memory.kindsFor({ scope, package: packageName, agent: agent.id }))[does], remembers: does,
      call: (key, input, observationIds) => this.told(key, { kind: 'memory', id: does }, name, () => use({ ctx, memory, record, scope, actor: this.actor, step, key, package: packageName, agent: agent.id, of, input, observationIds })),
    }
  }

  /** What a call of it does is in `runBatch`, because helpers have their turns. */
  private helperTool(helper: StepHelper): Omit<Offered, 'check'> {
    const { name, description, input } = helper
    return { ref: null, helper, name, description, input, call: () => Promise.reject(new Error(`The helper "${name}" has no turn of its own`)) }
  }

  private skillTool(name: string, skills: readonly StepSkill[], programs: string | null): Omit<Offered, 'check'> {
    const hasFiles = skills.some(({ files }) => files.length > 0)
    return {
      ref: null,
      name,
      description: `Gives the whole text of one piece of know-how${hasFiles ? ', or one of its files' : ''}. It changes nothing.`,
      input: readInput(skills),
      gives: 'know_how',
      call: (key, input) => this.told(key, { kind: 'skill', id: String(input.name) }, titleOf(input.name, input.file), async () => readSkill(skills, input, programs)),
    }
  }

  private programTool(name: string, input: JsonObject): Omit<Offered, 'check'> {
    const { ctx, code } = this.services
    const { agent, scope, workflowId, key: step, until = null } = this.request
    return {
      ref: null, name, description: PROGRAM_WORDS, input, gives: 'know_how',
      call: (key, asked) => this.told(key, { kind: 'skill', id: String(asked.name) }, titleOf(asked.name, asked.program), () => runSkillProgram(code, agent.skills, asked, { ctx, scope, actor: this.actor, workflowId, agentId: agent.id, ...asHelper(this.request), step, key, until })),
    }
  }

  private piTool(tool: Offered): AgentTool {
    return {
      name: tool.name,
      label: tool.name,
      description: tool.description,
      // `checkCall` holds the input to the schema of the tool. Pi's own check knows no signs, and it guesses.
      parameters: { type: 'object' },
      executionMode: tool.ref?.kind === 'action' ? 'sequential' : 'parallel',
      execute: async (callId) => {
        try {
          return toPiResult(await this.start(callId))
        } catch (error) {
          this.escape(error)
          throw error
        }
      },
    }
  }

  /**
   * Checks the input as the model wrote it. Pi has converted it before ("12" for 12, one value for a list), which is
   * a guess about what was meant. For an action nothing is guessed.
   */
  private checkCall(call: { id: string; name: string; arguments: unknown }): { block: true; reason: string } | undefined {
    // A write before this one, in the same answer, has ended the step: its result is not known.
    if (this.isOver()) return { block: true, reason: 'The step is over.' }
    const known = this.tools.get(call.name)
    if (!known) return { block: true, reason: this.missingTool(call.name) }
    const errors = known.looksItself ? (isGroup(call.arguments) ? [] : ['It has to be an object with fields.']) : schemaErrors(known.check, call.arguments)
    errors.push(...oddSigns(call.arguments))
    if (known.helper && errors.length === 0) {
      const fit = fitData(known.helper.takes, call.arguments as JsonObject)
      if (!fit.ok) errors.push(...fit.problems.map(({ path, message }) => `${path.join('.')}: ${message}`))
    }
    if (errors.length > 0) {
      return { block: true, reason: `The input does not fit:\n${errors.map((line) => `- ${line}`).join('\n')}` }
    }
    const key = known.helper ? this.helperKey(known.helper) : `${this.request.key}/tool-${++this.toolCalls}`
    this.ready.push({ callId: call.id, tool: known, input: call.arguments as JsonObject, key })
    return undefined
  }

  /**
   * Starts a call that passed the checks. Pi asks for the reading calls of one answer in the same moment, after it has
   * checked all of them, so the first one starts them all as branches of the engine.
   */
  private async start(callId: string): Promise<ToolOutcome> {
    if (!this.running.has(callId)) {
      const batch = this.ready
      this.ready = []
      const all = this.runBatch(batch)
      for (const [index, call] of batch.entries()) {
        const one = all.then((outcomes) => outcomes[index]!)
        one.catch(() => undefined) // Each call reports the error itself. None may be left without a listener.
        this.running.set(call.callId, one)
      }
    }
    const running = this.running.get(callId)
    if (!running) throw new Error(`The tool call "${callId}" was not checked before it started`)
    const outcome = await running
    this.outcomes.set(callId, outcome)
    return outcome
  }

  /** Of another package: `assess/credit-check.expert/1`, so that a helper is always one part of the key and its number the next. */
  private helperKey({ agentId }: StepHelper): string {
    const count = (this.helped.get(agentId) ?? 0) + 1
    this.helped.set(agentId, count)
    return `${this.request.key}/${agentId.replace('/', '.')}/${count}`
  }

  private async runBatch(batch: ReadonlyArray<{ tool: Offered; input: JsonObject; key: string }>): Promise<ToolOutcome[]> {
    this.rounds++
    if (batch.some(({ tool }) => tool.helper)) return this.runTeam(batch)
    const { ctx } = this.services
    // Everything that the model saw so far counts, because nobody can say what its question rests on.
    const observationIds = [...this.seen]
    const outcomes: ToolOutcome[] = []
    const { branches, timesOf } = this.ownCalls(batch, [...batch.keys()], observationIds, outcomes)
    const first = branches[0]
    if (branches.length === 1 && first) await first()
    else await ctx.all(branches, { atOnce: READS_AT_ONCE })
    this.use.activeMs += atWork(timesOf(), READS_AT_ONCE)
    this.countWrong(batch, outcomes)
    this.lookForUnknown(outcomes)
    return outcomes
  }

  /** The calls of the agent's own tools, each a branch of its own, and its programs and files one after the other in one. `timesOf`: of the branches, when all are done. */
  private ownCalls(batch: ReadonlyArray<{ tool: Offered; input: JsonObject; key: string }>, indexes: readonly number[], observationIds: string[], outcomes: ToolOutcome[]): { branches: Array<() => Promise<void>>; timesOf(): number[] } {
    const call = async (index: number) => {
      const { tool, input, key } = batch[index]!
      outcomes[index] = await tool.call(key, input, observationIds)
    }
    const inOrder = indexes.filter((index) => batch[index]!.tool.inOrder)
    const others = indexes.filter((index) => !batch[index]!.tool.inOrder)
    const oneAfterTheOther = async () => {
      for (const index of inOrder) await call(index)
    }
    return {
      branches: [...others.map((index) => () => call(index)), ...(inOrder.length > 0 ? [oneAfterTheOther] : [])],
      timesOf: () => [...others.map((index) => outcomes[index]!.ms), ...(inOrder.length > 0 ? [inOrder.reduce((sum, index) => sum + outcomes[index]!.ms, 0)] : [])],
    }
  }

  /** Several queries of one answer count as one try: the model has heard of none of them before it wrote the others. */
  private countWrong(batch: ReadonlyArray<{ tool: Offered }>, outcomes: readonly ToolOutcome[]): void {
    for (const name of new Set(batch.flatMap(({ tool }) => (tool.asks ? [tool.name] : [])))) {
      const isWrong = batch.some(({ tool }, index) => tool.name === name && outcomes[index]!.kind === 'told' && (outcomes[index] as { isError: boolean }).isError)
      this.wrongQueries.set(name, isWrong ? (this.wrongQueries.get(name) ?? 0) + 1 : 0)
    }
  }

  private lookForUnknown(outcomes: readonly ToolOutcome[]): void {
    const unknown = outcomes.find((outcome) => outcome.kind === 'unknown')
    if (unknown?.kind === 'unknown') {
      this.ending = {
        kind: 'failed',
        code: 'action_unknown',
        message: unknown.message ?? 'An action was started and its result is not known. A person has to look before the work goes on.',
        attemptId: unknown.attemptId,
      }
    }
  }

  /**
   * An answer that asks helpers. Those that only read work side by side, as many as the package says, and those that can change something one
   * after the other among them. The agent's own reads do not wait for a turn. The results stand in the order of the answer, whoever was first.
   */
  private async runTeam(batch: ReadonlyArray<{ tool: Offered; input: JsonObject; key: string }>): Promise<ToolOutcome[]> {
    const { ctx } = this.services
    const observationIds = [...this.seen]
    const leftMs = Math.max(0, this.request.agent.limits.activeMs - this.use.activeMs)
    const { atOnce } = this.request.agent.team!
    const places = this.places!
    const asking = { request: this.request, services: this.services, budgets: this.budgets, sameQuestions: this.sameQuestions!, places, leftMs, things: [...this.things], collects: this.collects, deeds: [...this.doneBefore, ...this.deeds], run: runAgentStep }
    const outcomes: ToolOutcome[] = []
    const answers: Array<HelperAnswer | undefined> = []
    const ask = async (index: number): Promise<HelperAnswer> => {
      const { tool, input, key } = batch[index]!
      const helper = tool.helper!
      let answer: HelperAnswer | undefined
      const outcome = await this.told(key, { kind: 'helper', id: helper.agentId }, helper.title ?? helper.name, async () => {
        const unread = this.addresses.hasHeard(helper.name, input, inTexts) ? [] : this.addresses.unreadIn(input, inTexts)
        if (unread.length > 0) {
          this.addresses.hears(helper.name, input, inTexts)
          return { kind: 'told', text: unreadForHelper(unread), ofAddresses: true, isError: true, receipt: null, ms: 0 }
        }
        answer = await places.within(() => askHelper(asking, { helper, key, input, observationIds }))
        return answer.outcome
      })
      // the person has stopped the answer before the helper was asked
      answer ??= { outcome, heard: null, decided: null }
      answers[index] = answer
      outcomes[index] = outcome
      return answer
    }
    const all = [...batch.keys()]
    const writers = all.filter((index) => batch[index]!.tool.helper?.writes)
    const readers = all.filter((index) => batch[index]!.tool.helper?.writes === false)
    const own = this.ownCalls(batch, all.filter((index) => !batch[index]!.tool.helper), observationIds, outcomes)
    const oneAfterTheOther = async () => {
      let isOver = false
      for (const index of writers) {
        // the step ends with this one, so nothing more is changed
        if (isOver) outcomes[index] = { kind: 'told', text: 'The helper was not asked, because the step is over.', isError: true, receipt: null, ms: 0 }
        else {
          const { outcome, heard } = await ask(index)
          isOver = outcome.kind === 'unknown' || typeof heard?.overdue === 'string'
        }
      }
    }
    const askAll = () => ctx.all(
      [
        () => ctx.all([...(writers.length > 0 ? [oneAfterTheOther] : []), ...readers.map((index) => async () => void (await ask(index)))], { atOnce }),
        () => ctx.all(own.branches, { atOnce: READS_AT_ONCE }),
      ],
      { atOnce: 2 },
    )
    // a helper lets its own helpers have its place while it waits for them
    await (this.request.places ? places.outside(askAll) : askAll())
    const timesOf = (indexes: number[]) => indexes.map((index) => outcomes[index]!.ms)
    this.use.activeMs += Math.max(atWork(timesOf(writers), 1), atWork(timesOf([...writers, ...readers]), atOnce), atWork(own.timesOf(), READS_AT_ONCE))
    for (const { heard, decided } of answers.filter((answer) => answer !== undefined)) {
      if (!heard) continue
      if (decided) this.decided.push(decided)
      this.use.cost += moneyToBillionths(heard.costUsd)
      this.use.tokens += heard.use.tokens
      this.use.unsaid += heard.use.unsaid
      for (const id of heard.observationIds) this.seen.add(id)
      this.receipts.push(...heard.receipts)
      this.helpersDid.push(...heard.did)
      for (const one of [...heard.nowhere, ...(heard.salutations ?? []).map(({ written }) => written), ...(heard.unread ?? []).map(({ address }) => address)]) this.helpersNowhere.add(one)
      this.deeds.push(...heard.deeds)
      // those that it was given it knows already
      if (this.collects) this.things.push(...heard.things.filter((one) => !this.things.includes(one) && one.kind !== 'package'))
      for (const name of heard.models) this.models.add(name)
      if (heard.overdue !== null) this.ending = { kind: 'failed', code: 'overdue', message: heard.overdue, attemptId: null }
    }
    this.countWrong(batch, outcomes)
    this.lookForUnknown(outcomes)
    return outcomes
  }

  /** Pi's events come in a fixed order. The result of a tool is a message for the model in the order of the answer. */
  private async onEvent(event: AgentEvent): Promise<void> {
    if (event.type === 'tool_execution_start') this.asked.set(event.toolCallId, event.args)
    if (event.type === 'tool_execution_end' && !this.outcomes.has(event.toolCallId) && !this.isOver()) {
      await this.recordRefusal(event.toolName, this.asked.get(event.toolCallId) ?? {})
      return
    }
    if (event.type !== 'message_end' || event.message.role !== 'toolResult' || this.escaped) return
    const { toolCallId, toolName } = event.message
    const outcome = this.outcomes.get(toolCallId)
    if (outcome?.kind === 'unknown') return
    const said = outcome?.text ?? textOf(event.message)
    const tool = this.tools.get(toolName)
    const asked = this.asked.get(toolCallId) ?? null
    // without its sign, which is another one when the same answer comes again. Another program that prints the same is nothing new either
    const isKnown = this.lookForCircles(toolName, outcome?.onlyPrints ? null : asked, said)
    // an action that did nothing is like a read: the same refusal comes again, and a person is asked again
    const isAction = tool?.ref?.kind === 'action' || outcome?.acts !== undefined
    const didNothing = outcome !== undefined && (isAction ? outcome.isError : tool?.ref?.kind === 'read' || tool?.calculates === true)
    if (didNothing) this.gaveSame.set(sameKey(toolName, asked), (isKnown ? (this.gaveSame.get(sameKey(toolName, asked)) ?? 0) : 0) + 1)
    let before = ''
    if (didNothing) before = isKnown ? SAID_BEFORE : ''
    else if (isAction && outcome && this.countAct(toolName, outcome.acts ?? asked) > 1) before = DONE_BEFORE
    const others = outcome?.isNothing && asked !== null ? saidOfNothing(asked as JsonObject, this.otherWays) : null
    const aside = outcome?.aside ?? (others === null ? '' : `\n${others}`)
    const papers = outcome?.papers ? leftAfterAction(outcome.papers) : null
    const text = outcome && !outcome.isError ? `${said}${aside}${papers === null ? '' : `\n${papers}`}${this.intoFolder(toolName, outcome)}${this.signsFor(toolName, outcome, this.asked.get(toolCallId))}${before}` : `${said}${aside}${before}`
    this.messages.push({ role: 'tool', callId: toolCallId, name: toolName, text: `${text}${this.isLater()}`, isError: event.message.isError })
    if (outcome?.notForCase !== undefined) this.decision?.notForCase(outcome.notForCase)
    if (outcome && !outcome.isError) this.tellDecision(toolName, outcome)
    if (outcome) this.heard(toolName, outcome, this.asked.get(toolCallId))
    for (const id of outcome?.rests ?? []) this.seen.add(id)
    if (!outcome?.receipt) return
    if (!isAction && (tool?.ref?.kind === 'read' || tool?.calculates)) this.seen.add(outcome.receipt)
    else this.receipts.push(outcome.receipt)
  }

  /** The whole answer of a read lies in the folder of the programs too, with the files that came along. */
  private intoFolder(name: string, { file, receipt }: Extract<ToolOutcome, { kind: 'told' }>): string {
    const ref = this.tools.get(name)?.ref
    if (!file || !receipt || !ref) return ''
    const inFolder = fileOfAnswer(++this.answersInFolder, ref.id, receipt, file)
    const { files, lines } = withCaseFiles([...this.folder, inFolder], file.came ?? [])
    this.folder = files
    const came = lines.length === 0 ? '' : ` So are the files that came with it:\n${markAsData('the folder of your programs', lines.join('\n'))}`
    return `\nThe whole answer is also in the file "${inFolder.name}" for your programs.${came}`
  }

  /** In a conversation, the signs with which the answer can name what was read. */
  private signsFor(name: string, { documents, receipt, acts }: Extract<ToolOutcome, { kind: 'told' }>, input: unknown): string {
    const tool = this.tools.get(name)
    if (!this.sources || !receipt || acts) return ''
    if (tool?.calculates) return `\nWhat this program gave is ${signOf(this.sources.add({ title: CALCULATED, tool: `${CALCULATE.kind}:${name === this.calculateName ? CALCULATE.id : ON_WORKBENCH.id}`, receipt }))}.`
    if (tool?.ref?.kind !== 'read') return ''
    const read = { tool: `read:${tool.ref.id}`, receipt }
    if (!documents || !tool.documents) return `\nThis answer is ${signOf(this.sources.add({ title: titleOfRead(tool.title ?? tool.ref.id, input), ...read }))}.`
    const used = documents.filter(({ why }) => why === null)
    if (used.length === 0) return ''
    const lines = used.map(({ page, version, address, changedAt, title, places: all, parts }) => {
      const places = placesOf(all ?? parts.map(({ place }) => place))
      return `${signOf(this.sources!.add({ title, ...read, document: { page, version, address, changedAt, ...(places.length > 0 && { places }) } }))} ${title}`
    })
    // their titles come from outside
    return `\nThe documents of this answer have these signs:\n${markAsData(`signs of ${tool.ref.id}`, lines.join('\n'))}`
  }

  /** What an answer for a decision rests on: the documents of its searches, and what the other tools say about the case. */
  private tellDecision(name: string, { text, documents, receipt, acts }: Extract<ToolOutcome, { kind: 'told' }>): void {
    const tool = this.tools.get(name)
    if (!this.decision || !tool) return
    // the answer is held to the sources, and a number of a program is a fact of the case at most
    if (tool.calculates && !acts) return void this.decision.heard(`${CALCULATED}:\n${text}`)
    if (tool.documents?.use === 'decide') this.decision.found(tool.documents.connection, receipt!, documents ?? [])
    // what was only read to explain something is no source of a decision, and know-how is a part of the instructions
    else if (!tool.documents && (tool.ref !== null || tool.helper || tool.opensFiles || this.request.agent.rules.some((rule) => rule.name === name))) this.decision.heard(text)
  }

  /** Whether the tool has said the same before. The agent and a helper that go around in circles come to an end here: only what is new brings the work on. */
  private lookForCircles(name: string, input: unknown, text: string): boolean {
    const digest = createHash('sha256').update(JSON.stringify([name, input, text])).digest('hex')
    if (!this.known.has(digest)) {
      this.known.add(digest)
      this.again.clear()
      this.gaveSame.clear()
      return false
    }
    const times = (this.again.get(digest) ?? 1) + 1
    this.again.set(digest, times)
    if (this.tools.get(name)?.helper && times >= MOST_CIRCLES && !this.ending) this.ending = { kind: 'failed', code: 'in_circles', message: `The agent asked its helper "${name}" the same ${MOST_CIRCLES} times and got the same answer, and nothing new came in between.`, attemptId: null }
    return true
  }

  /** An action that is done now: how often this step has done it with this input. */
  private countAct(name: string, input: unknown): number {
    const key = sameKey(name, input), times = (this.acted.get(key) ?? 0) + 1
    this.acted.set(key, times)
    return times
  }

  /**
   * A call that never reached the gateway leaves no trace there, so the step writes both events itself: what was asked,
   * and that it was refused. The model reads what is wrong with its input. The record says only that something is, because
   * such a sentence can repeat a value, and `problem` is not encrypted.
   */
  private async recordRefusal(name: string, input: unknown): Promise<void> {
    const tool = this.tools.get(name)
    if (tool?.helper) {
      const { helper } = tool
      return refuseHelper(this, { helper, key: this.helperKey(helper), input }).catch((error) => this.escape(error))
    }
    // A rule and a skill change nothing and give nothing away, so a wrong input for them is no refusal.
    if (tool && tool.ref === null) return
    const known = tool?.ref
    const problem: { code: Refusal; message: string } = known
      ? { code: 'bad_input', message: 'The input did not have the shape that the tool takes.' }
      : { code: 'not_named', message: "The agent's file names no tool with this name." }
    const requestKey = `${this.request.key}/refused-${++this.refusals}`
    const { key, agent, forPerson } = this.request
    const asked: RunEvent = {
      type: 'action.asked',
      v: 1,
      requestKey,
      step: key,
      tool: known ?? { kind: 'action', id: NAME.test(name) ? name : 'not-a-name' },
      agentId: agent.id,
      forPerson,
      input: input as JsonObject,
      undoes: null,
    }
    const refused: RunEvent = { type: 'action.refused', v: 2, requestKey, problem: recordedProblem(problem), allowedBy: [] }
    try {
      await this.written.write(requestKey, [asked, refused])
    } catch (error) {
      this.escape(error)
    }
  }

  private missingTool(name: string): string {
    const names = [...this.tools.keys()]
    const close = names.find((candidate) => candidate.toLowerCase() === name.toLowerCase())
    if (close) return `There is no tool "${name}". The name is "${close}", with the same letters in the same case.`
    return names.length === 0
      ? `There is no tool "${name}". You have no tools. Answer with what you know.`
      : `There is no tool "${name}". Your tools are: ${names.join(', ')}.`
  }

  private async readFinalAnswer(content: unknown, cut: boolean): Promise<void> {
    const { agent } = this.request
    const texts = (content as Array<{ type: string; text?: string }>).filter((part) => part.type === 'text')
    const words = texts.map((part) => part.text ?? '').join('\n')
    if (this.sources) return this.readWords(words, cut, this.sources)
    const reading = readAnswer(words, this.output, this.request.agent.output, this.answersIn)
    if (!cut && (reading.ok ? reading.lists !== undefined : reading.problem === 'not_short')) await this.noteShortAnswer(reading.ok ? reading.lists! : null)
    const wrong = reading.ok && !cut ? (this.request.accepts?.(reading.value) ?? null) : null
    if (wrong !== null) return this.askAgain(wrong, 'answer_invalid', wrong)
    const madeUp = reading.ok && !cut ? this.madeUpIn(textsIn(reading.value, this.request.agent.output).map(({ text }) => text)) : null
    if (madeUp !== null) return this.askAgain(madeUp, 'answer_invalid', madeUp)
    // once: whoever gives the same answer again means it, and a letter with a gap is no reason to fail
    const given = reading.ok && !cut ? this.wasGiven : null
    const unread = reading.ok && !cut ? this.addresses.unreadIn(reading.value) : []
    const later = reading.ok && !cut && this.mayHearOfOpen ? await this.wrongForReader(reading.value) : []
    const [spokenFor, other] = [later.filter(({ kind }) => kind === 'of_another'), later.filter(({ kind }) => kind !== 'of_another')]
    const [inside, amounts] = [other.filter(({ kind }) => kind === 'for_colleagues' || kind === 'closed_link'), other.filter(({ kind }) => kind === 'wrong_amount')]
    const arriving = other.filter(({ kind }) => kind === 'marks' || kind === 'messages')
    const ofLanguage = other.filter((one) => ![...inside, ...amounts, ...arriving].includes(one))
    const open = reading.ok && !cut && this.mayHearOfOpen ? [openInAnswer(agent, agent.output, reading.value, given, this.reader), unread.length > 0 ? unreadInAnswer(unread) : null, await this.outOfPapers(reading.value), ofLanguage.length > 0 ? languageInAnswer(ofLanguage) : null, inside.length > 0 ? colleaguesInAnswer(inside, this.services.ctx.now().getTime()) : null, spokenFor.length > 0 ? answerGivesAway(spokenFor.map(({ path, written, read }) => ({ path: path === '' ? '/' : path, written, kind: null, whose: read ?? null }))) : null, amounts.length > 0 ? amountsInAnswer(amounts) : null, arriving.length > 0 ? arrivesInAnswer(arriving) : null, await this.confirmsIn(textsOfInput({ id: agent.id, title: agent.title ?? '' }, agent.output, reading.value).texts), await this.givesIn(textsOfInput({ id: agent.id, title: agent.title ?? '' }, agent.output, reading.value).texts), await this.takesTheirWordIn(textsOfInput({ id: agent.id, title: agent.title ?? '' }, agent.output, reading.value).texts), await this.standsOtherwiseIn(textsOfInput({ id: agent.id, title: agent.title ?? '' }, agent.output, reading.value).texts), await this.seesNothingIn(textsOfInput({ id: agent.id, title: agent.title ?? '' }, agent.output, reading.value).texts)].filter((one) => one !== null).join('\n\n') : ''
    if (reading.ok && open !== '') return this.tellOfOpen(open, () => this.takeAnswer(reading.value, given))
    if (reading.ok && !cut) return this.takeAnswer(reading.value, given)
    const message = cut
      ? `The answer was cut off at ${this.request.agent.maxOutputTokens} tokens. Answer again, and shorter.`
      : reading.ok ? '' : reading.message
    this.askAgain(message, cut ? 'answer_cut' : 'answer_invalid', message)
  }

  /** What it hears when the values of its answer are out of several papers of one scan, or when a list of it lacks some of these papers. Null: nothing is wrong, or nothing of it stands in a scan. */
  private async outOfPapers(value: Json): Promise<string | null> {
    const { ctx, content, papers } = this.services
    const { key, scope, agent } = this.request
    if (!papers || !agent.output || this.piles.size === 0 || typeof value !== 'object' || value === null || Array.isArray(value)) return null
    const { output } = agent
    return ctx.step(`${key}/papers-${++this.lookedInPapers}`, async (): Promise<string | null> => {
      const { value: known } = await content.reveal({ areaId: scope.areaId, caseId: scope.caseId, value, kinds: KINDS_FOR_WORK })
      const found = await papers.look(scope, [...this.piles], output, known, this.receipts)
      if (!found || found.isMixed) return found && answerOfSeveral(found)
      const left = hasList(output) ? await papers.left(scope, found) : null
      return left && left.left.length > 0 ? leftInAnswer(left) : null
    }, TOOL_OPTIONS)
  }
  private lookedInPapers = 0

  /** A letter in its answer that a later step sends. Whoever cannot be asked now is asked there. */
  private async wrongForReader(answer: Json): Promise<UnfinishedText[]> {
    try {
      return (await this.request.sentLater?.(answer, [...this.seen])) ?? []
    } catch {
      return []
    }
  }

  /** What it has read and done so far: its answer is held against both. */
  private get hasSeen(): string[] {
    return [...this.seen, ...this.receipts]
  }

  /** What it hears when its answer says that we have promised something, and only whoever wants it says so. Null: it says nothing of the kind, or it is true. */
  private async confirmsIn(texts: readonly WrittenText[]): Promise<string | null> {
    const { ctx, confirmed } = this.services
    const { key, scope } = this.request
    if (!confirmed || confirmedIn(texts).length === 0) return null
    return ctx.step(`${key}/promises-${++this.lookedForPromises}`, async (): Promise<string | null> => {
      const found = await confirmed.unfounded(scope, texts, this.hasSeen)
      return found.length === 0 ? null : answerConfirms(found)
    }, TOOL_OPTIONS)
  }
  private lookedForPromises = 0

  /** What it hears when its answer gives something at our cost, and nothing that it was told or has read allows it. Null: it gives nothing, or it may. */
  private async givesIn(texts: readonly WrittenText[]): Promise<string | null> {
    const { ctx, grants } = this.services
    const { key, scope, agent } = this.request
    if (!grants || grantedIn(texts).length === 0) return null
    return ctx.step(`${key}/grants-${++this.lookedForGrants}`, async (): Promise<string | null> => {
      const found = await grants.unallowed(scope, texts, { observationIds: this.hasSeen, told: [this.system, ...this.knowHow], isVisitor: agent.isPublic !== undefined })
      return found.length === 0 ? null : answerGrants(found)
    }, TOOL_OPTIONS)
  }
  private lookedForGrants = 0
  /** Where its answer gives something that its instructions do not allow. What a rule or a record says is looked up when the answer is whole. */
  private givesFrom(text: string): number[] {
    const found = this.services.grants && this.mayHearOfOpen ? grantsIn(text) : []
    if (found.length === 0) return []
    if (this.toldAllows?.of !== this.knowHow.length) this.toldAllows = { of: this.knowHow.length, allows: new Allowances({ texts: [this.system, ...this.knowHow], fields: [], done: [], orders: [] }) }
    const { allows } = this.toldAllows
    return found.filter((one) => !allows.allow(one, text.slice(one.start, one.end))).map(({ start }) => start)
  }
  private toldAllows: { of: number; allows: Allowances } | null = null

  /** What it hears when its answer says that somebody has paid, or that something is back, and only they say so. Null: it does not, or a system or a colleague says so too. */
  private async takesTheirWordIn(texts: readonly WrittenText[]): Promise<string | null> {
    const { ctx, theirWord } = this.services
    const { key, scope } = this.request
    if (!theirWord || !texts.some(({ text, isTemplate }) => !isTemplate && saysItIsSo(text).length > 0)) return null
    return ctx.step(`${key}/their-word-${++this.lookedForClaims}`, async (): Promise<string | null> => {
      const found = await theirWord.inTexts(texts, { scope, observationIds: this.hasSeen, told: [this.system, ...this.knowHow] })
      return found.length === 0 ? null : answerConfirmsClaim(found)
    }, TOOL_OPTIONS)
  }
  private lookedForClaims = 0

  /** What it hears when its answer says that something stands otherwise than what it has read. Null: it says nothing of the kind, or both can be true. */
  private async standsOtherwiseIn(texts: readonly WrittenText[]): Promise<string | null> {
    const { ctx, howItStands } = this.services
    const { key, scope, acts = [] } = this.request
    if (!howItStands || !saysHow(texts)) return null
    return ctx.step(`${key}/stands-${++this.lookedHowItStands}`, async (): Promise<string | null> => {
      const found = await howItStands.inTexts(texts, { scope, observationIds: this.hasSeen, told: [this.system, ...this.knowHow], acts })
      return found.length === 0 ? null : answerStandsOtherwise(found)
    }, TOOL_OPTIONS)
  }
  private lookedHowItStands = 0

  /** What it hears when its answer speaks of a file as if it were here, and none came. Null: it does not, or one is here. */
  private async seesNothingIn(texts: readonly WrittenText[]): Promise<string | null> {
    const { ctx, notAttached } = this.services
    const { key, scope } = this.request
    if (!notAttached || !texts.some(({ text }) => saysSeen(text).length > 0)) return null
    return ctx.step(`${key}/not-attached-${++this.lookedForFiles}`, async (): Promise<string | null> => {
      const found = await notAttached.inTexts(texts, { scope, observationIds: this.hasSeen, known: this.without })
      return found.length === 0 ? null : answerSeenNothing(found)
    }, TOOL_OPTIONS)
  }
  private lookedForFiles = 0

  private async takeAnswer(value: Json, given: Given | null): Promise<void> {
    const { agent } = this.request
    const settled = (await this.decision?.settle(value)) ?? { kind: 'decided' }
    if (settled.kind === 'decided') {
      const checked = await this.checkAnswer(value)
      if (checked.why === null) {
        const { texts } = textsOfInput({ id: agent.id, title: '' }, agent.output, checked.output)
        this.nowhere = given === null ? [] : [...nowhereIn(texts, given), ...strayIn(texts, given)].map(({ written }) => written)
        this.salutations = [...(given === null ? [] : [...salutationsOfTexts(texts, given), ...formsOfTexts(texts, given), ...otherwiseOfTexts(texts, given, this.reader, checked.output)]), ...signedOfTexts(texts, given)].map(({ kind, written, read, is, inField }) => ({ ...(kind !== 'salutation' && { kind: kind as OddInText }), written, ...(read !== undefined && { read }), ...(is !== undefined && { is }), ...(inField && { inField }) }))
        this.unread = this.addresses.unreadIn(checked.output)
        await this.settle(checked.output)
      } else this.askAgain(`${checked.why} ${WITHOUT_IT}`, 'content_refused', checked.why)
    }
    if (settled.kind === 'again') this.repair = settled.message
    if (settled.kind === 'failed') this.ending = { ...settled, attemptId: null }
  }

  /** `lists` null: it could not be read. */
  private async noteShortAnswer(lists: readonly ReadList[] | null): Promise<void> {
    if (this.answersIn === 'json') return
    const rows = new Map<string, number>()
    for (const { path, rows: more } of lists ?? []) {
      const field = path.filter((part) => typeof part === 'string').join('.') || 'answer'
      rows.set(field, (rows.get(field) ?? 0) + more)
    }
    const event: RunEvent = { type: 'lists.read', v: 1, step: this.request.key, setting: this.answersIn, lists: [...rows].slice(0, 100).map(([field, count]) => ({ field, rows: count })), isRead: lists !== null }
    await this.written.write(`${this.request.key}/short-answer-${++this.shortAnswers}`, [event])
  }

  /** The answer to a person in a conversation. */
  private async readWords(words: string, cut: boolean, sources: Sources): Promise<void> {
    const answer: ChatAnswer = words.trim() === '' ? { text: '', sources: [] } : sources.read(withPart(this.said, words))
    if (cut) return this.askAgain(`The answer was cut off at ${this.request.agent.maxOutputTokens} tokens. Write the whole answer again, and shorter.`, 'answer_cut', 'The answer was too long.')
    if (answer.text === '') return this.askAgain('The answer was empty. Answer the person in words.', 'answer_invalid', 'The answer was empty.')
    const madeUp = this.madeUpIn([answer.text])
    if (madeUp !== null) {
      // it writes the whole answer again
      this.said = ''
      return this.askAgain(madeUp, 'answer_invalid', madeUp)
    }
    const takesIt = () => this.takeWords(answer)
    if (!this.mayHearOfOpen) return takesIt()
    const open = { fromMemory: this.fromMemory(answer.text).map(({ written }) => written), guessed: [...this.guessedIn(answer.text), ...this.formsIn(answer.text), ...this.otherwiseIn(answer.text)], worked: workedOutWrongly(answer.text, this.today), known: this.knownIn(answer.text) }
    const hears = [open.fromMemory.length + open.guessed.length + open.worked.length + open.known.length === 0 ? null : openInWords(open), this.language.wrongIn(answer.text), this.inside?.wrongIn(answer.text) ?? null, this.amounts?.wrongIn(answer.text) ?? null, await this.confirmsIn([{ path: '', text: answer.text }]), await this.givesIn([{ path: '', text: answer.text }]), await this.takesTheirWordIn([{ path: '', text: answer.text }]), await this.standsOtherwiseIn([{ path: '', text: answer.text }]), await this.seesNothingIn([{ path: '', text: answer.text }])].filter((one) => one !== null)
    if (hears.length === 0) return takesIt()
    // it writes the whole answer again
    this.said = ''
    this.tellOfOpen(hears.join('\n\n'), takesIt)
  }

  private async takeWords(answer: ChatAnswer): Promise<void> {
    const checked = await this.checkAnswer(answer.text)
    if (checked.why === null) await this.settle(checked.output, { ...answer, text: checked.output as string })
    else this.askAgain(`${checked.why} ${WITHOUT_IT}`, 'content_refused', checked.why)
  }

  /**
   * Telephone numbers, accounts and addresses in an answer to a person that it has read nowhere, and links to pages of a site that it knows: those that it makes
   * up. A link to another site can be one that everybody knows, and so can an address that is only an example.
   */
  private fromMemory(text: string): Contact[] {
    const found = contactsIn(text).filter(({ written }) => !/(?<![\p{L}\p{N}-])example\.(?:com|org|net)(?![\p{L}\p{N}.-])/iu.test(written))
    const given = found.length > 0 ? this.wasGiven : null
    return given === null ? [] : found.filter((one) => {
      const { isThere, isKnownSite } = given.holds(one)
      return !isThere && (one.kind !== 'link' || isKnownSite === true)
    })
  }

  /** How it addresses the person, or somebody else, where nothing that it has read says so, and as whom it signs. */
  private guessedIn(text: string): Unfinished[] {
    const given = this.wasGiven
    return [...(given === null ? [] : salutationsOfTexts([{ path: '', text }], given)), ...signedOfTexts([{ path: '', text }], given)]
  }

  /** Where it says "du" and "Sie" to one person, or the one that nobody here uses. */
  private formsIn(text: string): Unfinished[] {
    const given = this.wasGiven
    return given === null ? [] : formsOfTexts([{ path: '', text }], given)
  }

  /** Days, amounts and currencies that the person takes for others than those that it has read. */
  private otherwiseIn(text: string): Unfinished[] {
    const given = this.wasGiven
    return given === null ? [] : otherwiseOfTexts([{ path: '', text }], given, this.reader)
  }
  /** The day on which it writes, and how those write who write to this area. */
  private get reader(): Reader & { today: string } {
    return { today: this.today, timeZone: this.request.time.timeZone, here: this.services.writtenHere?.(this.request.scope.areaId) }
  }

  /** Where it asks the person for something that they have written already. */
  private knownIn(text: string): Unfinished[] {
    const given = this.wasGiven
    return given === null ? [] : knownIn([{ path: '', text }], given)
  }

  /** What of an answer nobody reads yet while it is written: from a number that the agent has read nowhere on, one that is not whole yet, a sum that is wrong, a promise that it confirms, something that it gives away, a question that the person has answered already, "du" where "Sie" belongs, and a day that the person takes for another one. */
  private waitsFrom(text: string): { at: number; isForGood: boolean } | null {
    const waits = this.language.waitsWith(text)
    if (waits !== false) return { at: 0, isForGood: waits === true }
    // "Herr Ki" is no name yet
    const [greets, signs] = [salutationBeginsAt(text), signedBeginsAt(text)]
    const open = greets === null ? signs : signs === null ? greets : Math.min(greets, signs)
    const guessed = this.guessedIn(text.slice(0, open ?? text.length)).map(({ written }) => text.indexOf(written.replace(/…$/u, '')))
    const [worked] = workedOutWrongly(text, this.today)
    const wrong = worked ? [worked.start] : []
    const form = this.wasGiven && formWaitsFrom(text, this.wasGiven)
    const otherwise = this.wasGiven && otherwiseWaitsFrom(text, this.wasGiven, this.reader)
    // "that is 149" can go on with ".70", and a line can say at its end that this is a mistake
    const inside = this.inside?.waitsFrom(text) ?? null
    const held = [inside, this.amounts?.waitsFrom(text) ?? null].filter((one) => one !== null)
    const [kept, notYet] = [held.flatMap(({ at, isForGood }) => (isForGood ? [at] : [])), held.flatMap(({ at, isForGood }) => (isForGood ? [] : [at]))]
    const forGood = [...kept, ...this.fromMemory(text).map(({ start }) => start), ...guessed, ...(this.services.confirmed ? promisesConfirmed(text).map(({ start }) => start) : []), ...this.givesFrom(text), ...(this.services.theirWord ? saysItIsSo(text).map(({ start }) => start) : []), ...(this.services.howItStands && this.hasSeen.length > 0 ? saysHowItStands(text).map(({ start }) => start) : []), ...(this.without.length > 0 ? saysSeen(text, kindsOf(this.without)).map(({ start }) => start) : []), ...asksAgain(text, this.wasGiven?.ofCase ?? []).map(({ start }) => start), ...(form?.isForGood ? [form.at] : []), ...(otherwise?.isForGood ? [otherwise.at] : []), ...(worked && text.includes('\n', worked.end) ? wrong : [])]
    if (forGood.length > 0) return { at: Math.min(...forGood, ...wrong), isForGood: true }
    const waiting = [contactBeginsAt(text), open, ...notYet, form?.at ?? null, otherwise?.at ?? null, ...wrong].filter((at) => at !== null)
    return waiting.length === 0 ? null : { at: Math.min(...waiting), isForGood: false }
  }
  private get mayHearOfOpen(): boolean {
    return !this.hasHeardOpen && this.repairs < MOST_REPAIRS
  }

  /** Its answer can be used, and has something open. It hears of that once: whoever gives the same answer again means it. Where there is no room for another one, this one counts. */
  private tellOfOpen(message: string, takesIt: () => Promise<void>): void {
    this.hasHeardOpen = true
    this.spare = { takesIt, acts: this.receipts.length }
    this.askAgain(message, 'answer_invalid', message)
  }
  private spare: { takesIt(): Promise<void>; /** What was done after it, it does not know. */ acts: number } | null = null

  /** Whether what it writes can still change before anybody may read it. */
  private get holdsBack(): boolean {
    const { sources } = this.request.agent
    return (sources !== undefined && sources.below !== 'say_so') || (this.asksTables && !this.hasAskedTables)
  }

  /**
   * Null: nothing is wrong. An agent that can ask tables has answered without asking one, and names a figure that nobody has told it. Models do that now and
   * then with a second question, such as "And yesterday?". Once the tables have answered, what it works out from their lines is not looked at here.
   */
  private madeUpIn(texts: readonly string[]): string | null {
    if (!this.asksTables || this.hasAskedTables) return null
    const figures = texts.flatMap((text) => figuresNotIn(text, [...this.toldFirst, ...this.toldByTools]))
    if (figures.length === 0) return null
    const tools = [...this.tools.values()].filter(({ asks }) => asks !== undefined).map(({ name }) => name)
    return `Nothing that you have read says ${figures.slice(0, MOST_FIGURES).join(' or ')}, and you have asked no table for this answer. Ask with ${tools.join(' or ')} first, for the rows and the days that are meant now, and take each figure from what comes back. When the tables do not hold it, say so without a figure.`
  }

  /**
   * The answer has its shape, and the area lets it out. When each of its sentences needs a source, they are held against what was read, and what the
   * package says becomes of it. Of several answers of one step only the best one is used: whoever chooses it asks the person then.
   */
  private async settle(output: Json, chat?: ChatAnswer): Promise<void> {
    const { agent, draft, key: step } = this.request
    const { limits, sources } = agent
    if (!sources) {
      this.ending = { kind: 'done', output: chat ? (chat as unknown as Json) : output }
      return
    }
    const answer = ++this.settled
    const looked = await lookAtSentences(this.services.ctx, {
      output, schema: chat ? undefined : agent.output, things: this.things, sources, answer,
      done: this.doneAround(), letter: () => this.letter(),
      askFor: (which) => (nth, question) => this.askJudge(`${step}/sentences-${answer}/${which === 'sentences' ? 'model' : which}-${nth}`, sources.model, question),
    })
    if (this.isOver()) return
    const goesOn = async (became: 'enough' | 'said'): Promise<void> => {
      await recordSentences(this.sentencesOf(sources), looked, became)
      this.goOn(output, looked, became, chat)
    }
    if (isEnoughOf(looked.share)) return goesOn('enough')
    // without an answer of the model, nobody knows what to write anew
    const canAgain = !this.hasTriedAgain && looked.without === null && this.use.modelCalls < limits.modelCalls + this.readingCalls
    if (sources.below === 'try_again' && canAgain) return await this.writesAgain(sources, looked)
    if (sources.below === 'say_so' || draft) return goesOn('said')
    await this.letPersonDecide(sources, output, looked, chat, canAgain)
  }

  /** `person`: who wants it. Null: the package does. */
  private async writesAgain(sources: StepSources, looked: LookedAt, person: string | null = null): Promise<void> {
    this.hasTriedAgain = true
    await recordSentences(this.sentencesOf(sources), looked, 'again', person)
    this.said = ''
    this.repair = tellAgent(looked)
    if (this.level === 'easy') this.goUp('no_source')
  }

  /** `sentences`: with the sentences that are in the output now. */
  private goOn(output: Json, sentences: LookedAt, became: HeldInAnswer['became'], chat: ChatAnswer | undefined): void {
    this.ending = { kind: 'done', output: chat ? (chatAnswer(chat, output as string, sentences, became, this.sources!) as unknown as Json) : output, sentences }
  }

  private sentencesOf({ below }: StepSources): SentencesOf {
    const { ctx, record } = this.services
    const { key: step, scope } = this.request
    return { ctx, record, scope, actor: this.actor, step, below }
  }

  async decide(result: Extract<AgentStepResult, { kind: 'done' }>): Promise<Ending> {
    const { agent: { sources } } = this.request
    const { output, sentences } = result
    if (!sources || !sentences || sources.below === 'say_so' || isEnoughOf(sentences.share)) return { kind: 'done', output }
    await this.letPersonDecide(sources, output, sentences)
    return this.ending!
  }

  private async letPersonDecide(sources: StepSources, output: Json, looked: LookedAt, chat?: ChatAnswer, canAgain = false): Promise<void> {
    const { agent, key: step, reader, until = null } = this.request
    const of = this.sentencesOf(sources)
    const schema = chat ? undefined : agent.output
    const fails = (code: 'content_refused' | 'overdue' | 'not_sourced', message: string): void => void (this.ending = { kind: 'failed', code, message, attemptId: null })
    await recordSentences(of, looked, 'asks')
    const all = takeOut(output, schema, looked, withoutSource(looked))
    const mayGoWithout = withoutSource(looked).length > 0 && saysAsMuch(looked.output.texts, all.output, schema) && (chat !== undefined || readAnswer(JSON.stringify(all.output), this.output, agent.output).ok)
    const key = `${step}/sentences-${looked.answer}`
    const { said, out, person } = await askAboutSentences({ ...of, questions: this.services.questions, agent: agent.title ?? agent.id, until, canAgain, isTalk: this.request.chat !== undefined, ...(reader && { onWait: (_kind, id, state) => reader.tell({ type: 'question', key, id, state }) }) }, looked, mayGoWithout ? all.output : null)
    if (said === 'go') {
      await recordSentences(of, looked, 'let_go', person)
      return this.goOn(output, looked, 'let_go', chat)
    }
    if (said === 'again') return await this.writesAgain(sources, looked, person)
    if (said === 'without') {
      const left = takeOut(output, schema, looked, out)
      const checked = await this.checkAnswer(left.output, `sentences-${looked.answer}/without`)
      if (checked.why !== null) return fails('content_refused', checked.why)
      await recordSentences(of, left.looked, 'taken_out', person)
      return this.goOn(checked.output, left.looked, 'taken_out', chat)
    }
    await recordSentences(of, looked, 'stopped', person)
    const { share: { claims, deeds } } = looked
    const without = withoutSource(looked).length
    const untrue = deeds ? deeds.said - deeds.held : 0
    const leftOut = leftOutOf(looked).length
    const what = leftOut > 0 && without === 0
      ? `the answer says nothing about ${leftOut} of ${looked.share.asks!.asked} ${looked.share.asks!.asked === 1 ? 'thing that was' : 'things that were'} asked`
      : untrue > 0
      ? `${untrue} of its sentences ${untrue === 1 ? 'says' : 'say'} that something was done or will be done, and nothing shows it`
      : `${without} of ${claims} ${claims === 1 ? 'sentence' : 'sentences'} of the answer ${without === 1 ? 'has' : 'have'} no source`
    if (said === 'overdue') fails('overdue', `The time of the run was over before a person had decided: ${what}.`)
    else fails('not_sourced', said === 'stop' ? `A person has said that the answer does not go on: ${what}.` : `Nobody has let the answer go on in time: ${what}.`)
  }

  /** The model that says whether a source says a sentence. Without its answer, the step does what the package says for too few sources, so nobody waits for it long. */
  private async askJudge(key: string, role: string, { instructions, text, before, mostTokens }: Parameters<AskModel>[1]): ReturnType<AskModel> {
    const { agent: { limits }, chat } = this.request
    // the role of the package says which model holds the answer against its sources, however easy the request was
    const { temperature: _temperature, topP: _topP, level: _level, ...asked } = this.modelRequest()
    const messages: ModelMessage[] = [{ role: 'user', text }, ...(before ? [{ role: 'assistant' as const, text: before.answer, toolCalls: [], vendor: null }, { role: 'user' as const, text: before.message }] : [])]
    const calls = this.use.modelCalls
    const result = await this.call(key, { ...asked, role, instructions, messages, tools: [], maxOutputTokens: mostTokens }, { messages: 0, tokens: 0 }, {
      limits: { ...limits, modelCalls: Number.MAX_SAFE_INTEGER, ...(chat && { activeMs: Math.min(limits.activeMs, this.use.activeMs + LONGEST_LOOK_IN_CHAT_MS) }) },
      ask: async () => false, waitsForModel: false, waitsForRepair: [], ...(chat && { isAskedOnce: true }),
    })
    this.readingCalls += this.use.modelCalls - calls
    if (result.kind === 'answered') return { text: result.answer.message.text }
    if (result.kind === 'not_wanted' || result.kind === 'overdue') this.endWith(result)
    return { problem: whyNoAnswer(result) }
  }

  /** The model may write its answer again, a few times. `problem`: what the person reads who looks at the run. */
  private askAgain(message: string, code: AgentStepFailure, problem: string): void {
    // it writes the whole answer again
    if (code !== 'answer_invalid') this.said = ''
    if (this.level === 'easy') {
      this.firstMisshapen ??= this.messages.length - 1
      if (this.repairs + 1 >= MOST_OF_SMALL) {
        this.goUp('shape')
        this.messages.splice(this.firstMisshapen)
        Object.assign(this, { counted: { messages: 0, tokens: 0 }, repairs: 0, beginsAnew: true, hasHeardOpen: false, spare: null })
        return
      }
      this.levelNotes.push({ level: 'easy', by: 'again', why: 'shape', lostUsd: this.lastNormalUsd })
    }
    if (this.repairs >= MOST_REPAIRS) {
      this.ending = { kind: 'failed', code, message: `The agent gave no usable answer in ${MOST_REPAIRS + 1} tries. The last problem: ${problem}`, attemptId: null }
      return
    }
    this.repairs++
    this.repair = message
  }

  /** For a server of the company. */
  private get about(): ContentAbout {
    const { scope, workflowId, agent } = this.request
    return { run: scope.runId, workflow: workflowId, agent: agent.id }
  }

  /**
   * What the area has written itself, its words, patterns and topics, is looked for in the answer too: it leaves the agent, and mostly for a
   * person. The kinds with a shape are not: the model has only read their signs. In a conversation they are, because the person may read the
   * answer while it comes, and both have to be the same.
   */
  private async checkAnswer(output: Json, name = `answer-${++this.answers}`): Promise<CheckedAnswer> {
    const { key, scope } = this.request
    const isForPerson = this.sources !== null
    if (!isForPerson && !(await looksAtAnswers(this.services, scope, `${key}/${name}`, this.about))) return { output, why: null }
    return checkAnswer(this.services, { scope, name: `${key}/${name}`, actor: this.actor, output, isForPerson, about: this.about, ...this.forModels })
  }

  private end(hit: LimitHit): null {
    this.ending = { kind: 'failed', ...hit, attemptId: null }
    return null
  }

  private endWithFailure(code: string, message: string, triedOften: boolean): null {
    const failed: { code: AgentStepFailure; message: string } =
      code === 'too_long'
        ? {
            code: 'step_too_large',
            message:
              'The messages of this step are longer than its model can read. Split the step, give it less input, ' +
              `or let its tools return less. (${message})`,
          }
        : triedOften
          ? { code: 'model_unavailable', message: `The model did not answer in several tries. The last answer: ${message}` }
          : { code: code as AgentStepFailure, message }
    this.ending = { kind: 'failed', ...failed, attemptId: null }
    return null
  }

  private escape(error: unknown): void {
    this.escaped ??= { error }
    this.loop.abort()
  }

  private isOver(): boolean {
    return this.ending !== null || this.escaped !== null
  }
}

/** The answer in a conversation, with the signs of the sources that were found for each sentence. */
function chatAnswer({ sources: written }: ChatAnswer, text: string, { output, share, without }: LookedAt, became: HeldInAnswer['became'], all: Sources): ChatAnswer {
  const { texts: _, ...held } = output
  const signed = signedAgain({ text, sources: written }, held, all.all())
  return { text: signed.text, sources: signed.sources, held: { ...share, ...signed.held, became, without } }
}

/** The tools of a computer that change nothing there. */
const ONLY_LOOKS = new Set<string>(['open-page', 'go-back', 'change-tab', 'look-again', 'read_file', 'find', 'list', 'look_at', 'read_checks'] satisfies Array<ComputerTool | WorkbenchTool | GitTool>)
/** What a person reads while the agent writes a file in its own words. */
const WRITES_FILE = 'Write a file'
const MAKES_PICTURE = 'Have a picture made'
const NOTHING_TO_WRITE: WritingTools = { writes: null, fills: [] }
const isGroup = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
/** `claim` for `claim.docx`. */
const stemOf = ({ id }: StepTemplate): string => id.slice(0, id.lastIndexOf('.'))
const NO_BOX = 'No program was run: there is no sealed box on this server. Go on without it. Say which numbers you could not calculate, and do not guess them.'
const NOT_WANTED = { kind: 'failed', code: 'not_wanted', message: 'The person who asked has stopped this answer.', attemptId: null } as const
/** For what the person who waits does not read: it only ends when they want no more. */
async function quietWatch(begins: () => Promise<void>, enough: AbortSignal): Promise<Watch> {
  await begins()
  return { text: () => {}, enough, hasShown: () => false, ends: async () => {}, drop: () => {} }
}
/** The next part of an answer behind those before it, between which the agent has used its tools. */
const withPart = (said: string, part: string): string => (said === '' || part.trim() === '' ? said || part.trim() : `${said}${betweenParts(said)}${part.trim()}`)

/** The time of work that was done side by side: at least that of the longest part. */
const atWork = (times: readonly number[], atOnce: number): number => Math.max(0, Math.ceil(times.reduce((total, ms) => total + ms, 0) / atOnce), ...times)

function toPiResult(outcome: ToolOutcome): AgentToolResult {
  const text = outcome.kind === 'told' ? outcome.text : ''
  const isError = outcome.kind === 'told' && outcome.isError
  return { content: [{ type: 'text', text }], details: undefined, ...(isError ? { isError } : {}) }
}

/** `Get an invoice: 2026-118`, when what was asked is short enough to say. */
function titleOfRead(title: string, input: unknown): string {
  const values = Object.values((input ?? {}) as JsonObject).filter((value) => typeof value === 'string' || typeof value === 'number').map((value) => String(value).trim())
  const asked = values.filter((value) => value !== '').join(', ')
  return asked === '' || asked.length > LONGEST_ASKED || asked.includes('\n') ? title : `${title}: ${asked}`
}

function textOf(result: { content?: ReadonlyArray<{ type: string; text?: string }> }): string {
  return (result.content ?? []).map((part) => part.text ?? '').join('\n')
}

async function hasEnded(ends: StepEnds): Promise<boolean> {
  await ends.look()
  return ends.signal.aborted
}
