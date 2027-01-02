/**
 * Starts runs. A person, a program, an event and the clock all come through here, so each of them gets the same checks and the same key
 * against a second start.
 *
 * What makes it safe: the case with its key, the run, and what the run begins with are written in ONE transaction, and only then somebody
 * gets an answer. The engine hears of the run afterwards. When the process stops in between, `StartKeeper` tells it.
 */
import { personNeedOf } from '@nexgile/agent-spec/changes'
import type { InformationClass } from '@nexgile/agent-spec/classes'
import { startOf } from '@nexgile/agent-spec/cut'
import { type CheckedExpression, evaluate, evaluateValue, type ExprValues } from '@nexgile/agent-spec/expr'
import { type AgentPackage, checkData, type DataProblem, fitData, type ObjectData, plainData, withFilesAs } from '@nexgile/agent-spec/schema'
import { asWritten, writerOf } from '@nexgile/agent-spec/no-reply'
import { agentsAtWork } from '@nexgile/agent-spec/one-agent'
import { examplesOf } from '@nexgile/agent-spec/trial'
import { type AskerOfBudget, isOwnOf, OverBudget, toldOf } from '../budgets/index.ts'
import { workFor } from '../clock/index.ts'
import { harmDesk } from '../content-checks/harm/desk.ts'
import { onlyInDanger, wordsForHarms } from '../content-checks/harm/held.ts'
import { saysBroken, saysToWriter } from '../content-checks/judged/words.ts'
import { type ContentNote, saysSomething } from '../content-checks/note.ts'
import { type Chooser, chooserOf, choicesOfStart, choicesToSee, choose, type Chosen, isSameChoice, keysOf, type NamedChoices, type RunConnections, saysWrong } from '../connection-choices/index.ts'
import { type AppEntry, CONTENT_MEANINGS, type HarmFinding, type Json, type JsonObject, type ThingHere } from '../contracts/index.ts'
import { type BroughtFiles, fieldOf, type FileFieldProblem, fileIdsIn, type FilePlace, filePlaces, fileProblems, isWaiting, sameFile, withFilesBeside } from '../files/index.ts'
import { CannotRun, nameOfCase, type RunStart, shortened } from '../interpreter/index.ts'
import { spelled } from '../ledger/key.ts'
import { keyedDigests } from '../ledger/keyed-digest.ts'
import { type SameInput, sameInput } from '../ledger/same-input.ts'
import { againOf, CAME_TOO_OFTEN, type CaseNow, caseNow, changedFields, differences, isOver, lastOfCase, NEWS_KEEPER, NEWS_WAITS, withDigests } from '../came-again/index.ts'
import { isOfSameConnections, type LetterNow, LettersIn } from '../came-again/letters.ts'
import { beginsWithThanks, cameWithThanks, isLetterOfThanks } from '../came-again/only-thanks.ts'
import { letterIn } from '../came-again/same-letter.ts'
import { LettersToAnswer, marksOfLetter } from '../letters-that-wait/index.ts'
import type { MarksOfLetter } from '../letters-that-wait/marks.ts'
import { thingNames } from '../ledger/things.ts'
import { tellOfRefused, tellOfRun } from '../people/harm.ts'
import { colleaguesIn } from '../people/ours.ts'
import { tellOfNotLetIn } from '../people/rules.ts'
import { lettersOfInput, namedLettersOfInput } from '../person-requests/letters.ts'
import { readStoppedForNow } from '../stops/for-new.ts'
import { setStopIn } from '../stops/switches.ts'
import { asJson, lastMoment, seriesOf, type TryAgainSetting, whyNotBegins } from '../series/setting.ts'
import {
  addRun, addSeries, addStart, addStartRounds, addTrouble, type AreaTx, asRuntime, cameAgainOf, countCameAgain, countThanks, endTimeOfCase, endTriggerEvent, type FileGiver, type FileOfField, type FileRow, findCase, findDoneAbout, findDoneThings, findHeldCases, findTriggers, holdSender, MANY_FROM_ONE, forgetHiddenValues, getRun, getTriggerEvent, giveFilesToRun, holdNamedRun, holdRelease, holdRun, IN_CIRCLES, keepTriggerEvent, type Kept, knownTriggerEvents, letGoOfCase, listNamedStarts, lockStops, lookAtYesOfCase, madeFor, MOST_CAME_AGAIN, releaseOfRun, startOfRun, tellAskedOfCase, type NewTrouble, type ReadyTrigger, refuseTriggerEvent, releaseForNewRun, sha256, type StarterKind, takeCase,
  type LetterBefore, type LetterLike, type RepeatOf, RUNTIME_FULL, type SenderDoubt, senderDoubtIn, type TriggerEventRow, type TriggerKind,
} from '../store/index.ts'
import { caseOfPlanned, checkedStart, classOfCase, type CheckedStart, type CheckedTrigger, inputOfPlanned, triggerOf } from './checked-start.ts'
import { fieldCode, type FieldCode } from './field-code.ts'
import { headersOfStart, hiddenHeader, isEmpty, type PassedOn, type WrongHeader } from './passed-on.ts'
import { titleOf } from './list.ts'
import { AUTOMATIC_IN_A_ROW, type Row, rowOf, timeBefore, USUAL_IN_A_ROW, whyHeld } from './rounds.ts'
import { areaPartOf, perSenderOf, hasLimit, inARowOf, isOpenToOne, nameInFile, scheduleOf } from './rows.ts'
import { COUNTED_MS, placeAfter, sameSender, senderOfMail, whyHeldFromOne } from './senders.ts'
import type { AppStart, EventStart, LookedAt, ScheduleStart, StartForm, StartNow, StartRefusal, StartRefused, StartRequest, StartResult, StartsOptions } from './types.ts'

/** A release may become active in the middle of a start. Then it begins anew, with that one. */
const MOST_TRIES = 5
/** Each time that the same letter came in between, somebody else has got on. So this ends, and a flood of the same letter comes to an end too. */
const MOST_LETTER_TRIES = 60
const NOBODY = { forPerson: null, accessKey: null }
/** So long a start waits until somebody has looked at its files. */
const LOOK_MS = 10_000

/** Something changed between a look and the transaction. */
class Again extends Error {}
/** The same letter came in between. */
class LetterAgain extends Again {}

/** Everything about one start that does not change when it begins anew. */
interface Asked {
  areaId: string
  /** The workflow and, when it has several, its start; or the id of the start. */
  find: { workflow: string; package?: string; trigger?: string } | { id: string }
  kind: TriggerKind
  by: { kind: StarterKind; id: string }
  forPerson: string | null
  accessKey: string | null
  input: unknown
  /** The package has the input of a schedule. It and the key of the case are made for the time `plannedAt`. */
  schedule?: Pick<ScheduleStart, 'plannedAt'> & Pick<StartNow, 'row'> & { /** Not there when somebody presses the button of the schedule. */ due?: Date }
  /** What has happened in a ready connection. The package has the input that is made of it. */
  entry?: JsonObject
  /** `AppEntry.personal`: the input may hold these words in any of its fields. */
  personalWords?: AppEntry['personal']
  /** What has happened there is about these things, and when it happened. */
  happened?: { things: readonly ThingHere[]; at: Date | undefined; /** The system says that a program has written it. */ isAutomatic: boolean; /** It is an email, and nothing proves who has sent it. */ mailSender: SenderDoubt | null; /** It is an email to somebody else, and our mailbox stands only in its copy. */ mailInCopy: boolean }
  /** Gets what the operators have to read. Without it, that is written down at once. */
  tells?: (trouble: NewTrouble) => void
  /** Another system sends what it has: a field that the workflow does not know is left out, and never kept. */
  leavesOut?: true
  /** `StartRequest.filesBeside` */
  filesBeside?: StartRequest['filesBeside']
  /** The files that came with an event. */
  brought?: BroughtFiles
  /** `StartRequest.isTrial` */
  isTrial?: true
  /** `StartRequest.takesWordsForFiles` */
  takesWordsForFiles?: true
  /** `StartRequest.openTo` */
  openTo?: readonly string[]
  /** `StartRequest.seesOnlyOwn` */
  seesOnlyOwn?: true
  /** `StartRequest.alsoWrite` */
  alsoWrite?: StartRequest['alsoWrite']
  /** `StartRequest.tryAgain` */
  tryAgain?: StartRequest['tryAgain']
  /** `StartRequest.asksForPerson` */
  asksForPerson?: true
  /** `EventStart` */
  makesInput?: EventStart['makesInput']
  ownCase?: string
  onSameEvent?: EventStart['onSameEvent']
  evenThanks?: boolean
  /** Of `StartRequest.headers`, those that a connection of the area passes on. */
  passOn?: PassedOn
  wrongHeader?: WrongHeader
  /** `StartRequest.connections`, or what the area says for this event. A schedule has its own in its setting. */
  connections?: NamedChoices
  /** `StartRequest.class` */
  class?: InformationClass | undefined
  name: Name | null
}

/** The sender's name for a start. */
interface Name {
  /** As it stands in the database: as it came, or when the area hides something in it, made with a key of the Runtime. The current key first. */
  kept: [string, string, ...string[]]
  /** What to look at for something hidden. Null: the Runtime made the name itself. */
  text: string | null
  /** The input has to be the same the next time. Not for an event: its sender may write the time of the new attempt into it. */
  holdsInput: boolean
}

/** The files that an input names, and where. */
interface GivenFiles {
  places: FilePlace[]
  found: Map<string, FileRow>
}

/** A trigger with its release, opened. */
interface Opened {
  row: ReadyTrigger
  start: CheckedStart
  trigger: CheckedTrigger
  pkg: AgentPackage
}

/** How a run stands in a row of runs, each of which began because of the work of the one before (`rounds.ts`). */
interface Standing extends Row {
  /** What its start says that it is about, as it stands in the database. */
  about: string | null
  /** Why it waits for a person before its first step. Null: it does not. */
  held: string | null
}
const NO_ROW: Standing = { about: null, rounds: 0, levels: 0, held: null }
const KEEPER = { kind: 'server', name: 'rounds' } as const

/** How a start stands among those of the same sender (`senders.ts`). */
interface InLine {
  /** As it stands in the database. */
  from: string
  placeAt: Date | undefined
  /** The sender has begun this many runs within the hour, and a person looks before this one begins. Null: it goes on. */
  over: number | null
}

/** What comes of a start whose case has its run, and that brings something else than what came last. */
interface SomethingElse {
  /** `begin`: a new run of the case. `keep`: it stands in the record of the run that is there. */
  does: 'begin' | 'keep'
  waits: boolean
  /** All that is new in it is a thank-you: no run begins with it, none waits for it, and nobody has to read it. */
  isThanks: boolean
  /** It is the letter that this case has already, over another way (`../came-again/letters.ts`), so nobody has to read it either. `isOther`: without that it would be a case of its own. */
  sameLetter: { isOther: boolean } | null
  now: CaseNow & { last: JsonObject }
}
const isToRead = ({ isThanks, sameLetter }: SomethingElse): boolean => !isThanks && sameLetter === null
/** Who holds a run for which something else came, until a person has looked at it. */
const KEEPS_NEWS = { kind: 'server', name: NEWS_KEEPER } as const

interface Brought {
  input: JsonObject
  run: NonNullable<ExprValues['run']>
  /** Whether somebody with this address belongs to the company, and passes on what others have written. */
  isColleague: (address: string) => boolean
}
/**
 * What begins the run, with the letter that a form or a colleague has passed on in place of what came. A workflow can take the text of a mail alone, and then only its system says whose
 * letter that is.
 */
function asTheirs({ entry }: Asked, { input, isColleague }: Brought): { input: JsonObject; entry: JsonObject | undefined } {
  const how = { isOurs: isColleague, isWhole: 'noted' } as const
  const letter = entry && asWritten(entry, how)
  const other = new Map(letter === entry ? [] : Object.entries(entry!).flatMap(([name, one]) => (typeof one === 'string' && one !== '' && letter![name] !== one ? [[one as Json, letter![name]!]] : [])))
  const inside = (one: Json): Json =>
    other.get(one) ?? (Array.isArray(one) ? one.map(inside) : typeof one === 'object' && one !== null ? Object.fromEntries(Object.entries(one).map(([name, each]) => [name, inside(each)])) : one)
  const theirs = asWritten(input, how)
  return { input: other.size === 0 ? theirs : (inside(theirs) as JsonObject), entry: letter }
}

/** As the package says it, or as the mail does. Null: nobody knows it. */
function whoWrote(asked: Asked, trigger: Opened['trigger'], brought: Brought): string | null {
  const { entry } = asked
  const { run, isColleague } = brought
  // everybody who uses the form of the website would be one sender, and so would everybody whose letters one colleague passes on
  const said = trigger.from && evaluate(trigger.from, { input: asTheirs(asked, brought).input, run })
  return sameSender(said ? (said.ok ? nameOfCase(said.value) : '') : ((entry && senderOfMail(entry, isColleague)) ?? ''))
}

/** A program has written it, and not only passed on what somebody has typed into a form. */
const isByProgram = ({ happened, entry }: Asked): boolean => happened?.isAutomatic === true && !(entry && writerOf(entry) !== null)

/** The clock and whoever tries a workflow bring nothing for a case, and where each event is a case of its own, no second one comes. */
function bringsNews({ isTrial, schedule, ownCase }: Asked, { workflow }: Pick<CheckedStart, 'workflow'>): boolean {
  const { open, over } = againOf(workflow)
  return !isTrial && !schedule && !ownCase && (open !== 'nothing' || over !== 'nothing')
}

/** What the checks of the content have left of an input. */
interface Checked {
  input: JsonObject
  danger: HarmFinding[] | null
}

export class Starts {
  /** How many callers wait for their answer now. */
  openAnswers = 0

  private readonly same: SameInput
  private readonly nameDigests: ReturnType<typeof keyedDigests>
  private readonly nameOfThing: (name: string) => string
  private readonly letters: LettersIn
  private readonly toAnswer: LettersToAnswer

  constructor(private readonly options: StartsOptions) {
    this.same = sameInput(options.keys)
    this.nameDigests = keyedDigests(options.keys, 'names of starts: digest')
    this.nameOfThing = thingNames(options.keys)
    this.letters = new LettersIn(options.keys)
    this.toAnswer = new LettersToAnswer(options.keys)
  }

  /** For a person who presses a button and for a program that calls the API. */
  async start(request: StartRequest): Promise<StartResult> {
    const { areaId, workflow, package: name, trigger, input, idempotencyKey, by, inTheirName = false, throughKey, isTrial = false, openTo, seesOnlyOwn = false, filesBeside, takesWordsForFiles = false, headers, connections, class: stated, alsoWrite, tryAgain, asksForPerson = false } = request
    // It undoes what protects a company from doing the same thing twice
    if (isTrial && !this.options.isTest) return refused('not_started_this_way', 'A trial is only possible in development, where every run is a test.')
    const asked: Asked = {
      areaId, find: { workflow, ...(name !== undefined && { package: name }), ...(trigger !== undefined && { trigger }) }, by, input, ...NOBODY,
      ...(by.kind === 'person' ? { kind: 'manual', forPerson: inTheirName ? by.id : null, accessKey: throughKey ?? null } : { kind: 'api', accessKey: by.id }),
      // Two callers may use the same names, and do not mean the same
      ...(isTrial && { isTrial }), ...(openTo && { openTo }), ...(seesOnlyOwn && { seesOnlyOwn }), ...(filesBeside && { filesBeside }), ...(takesWordsForFiles && { takesWordsForFiles }), ...(alsoWrite && { alsoWrite }), ...(tryAgain && { tryAgain }), ...(asksForPerson && { asksForPerson }),
      ...this.passedOn(areaId, headers), ...(connections && Object.keys(connections).length > 0 && { connections }), ...(stated && { class: stated }),
      name: idempotencyKey === undefined ? null : this.nameOf(`${by.id} ${idempotencyKey}`, idempotencyKey, true),
    }
    const result = await this.untilDone(asked)
    if (asksForPerson && result.kind === 'started') return this.withHelp(areaId, result, input)
    if (!seesOnlyOwn || result.kind === 'refused' || result.isNew) return result
    return (await this.isOwn(areaId, result.runId, by)) ? result : refused('case_taken', `This case was started before, and not ${by.kind === 'api' ? 'with this access key' : 'in your name'}. Ask an operator of the area about it.`)
  }

  private async isOwn(areaId: string, runId: string, by: Asked['by']): Promise<boolean> {
    return this.options.store.inArea(areaId, async (tx) => (by.kind === 'api' ? (await startOfRun(tx, runId))?.accessKey === by.id : (await madeFor(tx, runId, by.id)) !== null), 'starts.own')
  }

  /** What the check has seen stands with the start, so whoever sends the same thing once more reads it too. */
  private async withHelp(areaId: string, started: StartResult & { kind: 'started' }, input: unknown): Promise<StartResult> {
    const { store, harm = harmDesk() } = this.options
    const seen = (await store.inArea(areaId, (tx) => startOfRun(tx, started.runId), 'starts.help'))?.content as Pick<ContentNote, 'harms'> | null | undefined
    const harms = (seen?.harms ?? []).filter((one) => one.harm === 'self_harm')
    return harms.length > 0 ? { ...started, say: harm.answer(areaId, harms, JSON.stringify(input)) } : started
  }

  /** For an event whose sender has shown who it is: `EventDoor` asks for that. */
  async startByEvent({ areaId, trigger, id, accessKey, input, headers, ...more }: EventStart): Promise<StartResult> {
    const sender = accessKey === null ? '' : `${accessKey} `
    const name = id === null ? null : this.nameOf(`${sender}${id}`, id)
    const asked: Asked = { areaId, find: { id: trigger }, kind: 'event', by: { kind: 'event', id: trigger }, forPerson: null, accessKey, input, leavesOut: true, ...more, ...this.passedOn(areaId, headers), name }
    const { files } = this.options
    const brought = files?.isOn(areaId) ? files.broughtBy(areaId, giverOf(asked)) : null
    let isUsed = false
    try {
      const result = await this.untilDone({ ...asked, ...(brought && { brought }) })
      isUsed = result.kind === 'started' && (result.isNew || result.cameAs !== undefined)
      return result
    } finally {
      if (!isUsed) await brought?.drop()
    }
  }

  /**
   * For the clock. The planned time is the name of the start, so several programs can come with the same one. `trouble`: what the operators have
   * to read about a refusal. Of these programs, the one that moves the schedule on writes it down.
   */
  async startBySchedule({ areaId, trigger, due, plannedAt, alsoWrite }: ScheduleStart): Promise<{ result: StartResult; trouble: NewTrouble | null }> {
    const troubles: NewTrouble[] = []
    const result = await this.untilDone({
      areaId, find: { id: trigger }, kind: 'schedule', by: { kind: 'schedule', id: trigger }, ...NOBODY, input: null, schedule: { due, plannedAt }, name: this.nameOf(plannedAt.toISOString()), tells: (one) => void troubles.push(one), ...(alsoWrite && { alsoWrite }),
    })
    return { result, trouble: troubles.at(-1) ?? null }
  }

  /**
   * Somebody presses the button of a schedule: a run as the clock would make it, with the same input, rights, limits and checks. It is not in the
   * name of this person, who is written down as the one who started it. The clock goes on as before.
   */
  startNow({ areaId, trigger, by, plannedAt, idempotencyKey, alsoWrite, row }: StartNow): Promise<StartResult> {
    return this.untilDone({
      areaId, find: { id: trigger }, kind: 'schedule', by, forPerson: null, accessKey: by.kind === 'api' ? by.id : null, input: null, schedule: { plannedAt, ...(row && { row }) }, alsoWrite,
      name: idempotencyKey === undefined ? null : this.nameOf(`now ${by.id} ${idempotencyKey}`, idempotencyKey),
    })
  }

  /** Which of these entries of a ready connection have not come to this start before. Most of what a system answers is known. */
  async newOf<T extends { name: string }>(areaId: string, trigger: string, entries: readonly T[]): Promise<T[]> {
    if (entries.length === 0) return []
    const names = new Map(entries.map((one) => [one, this.nameOf(one.name).kept]))
    const known = await this.options.store.inArea(areaId, (tx) => knownTriggerEvents(tx, trigger, [...names.values()].flat()), 'starts.known')
    return entries.filter((one) => !names.get(one)!.some((name) => known.has(name)))
  }

  /**
   * For something that has happened in a ready connection, whether the system told it by itself or was asked. The same entry gives the same run.
   * `trouble`: what stands in the way of it for now, so whoever calls comes again. An entry that can never start a run is refused once, and the
   * operators have read about it then.
   */
  async startByApp({ areaId, trigger, entry }: AppStart): Promise<{ result: StartResult; trouble: NewTrouble | null }> {
    const troubles: NewTrouble[] = []
    const isColleague = await colleaguesIn(this.options.store, areaId, [entry.output])
    const result = await this.untilDone({
      areaId, find: { id: trigger }, kind: 'app', by: { kind: 'event', id: trigger }, ...NOBODY, input: null, entry: entry.output, happened: { things: entry.things ?? [], at: entry.at, isAutomatic: entry.output.isAutomatic === true, mailSender: senderDoubtIn(entry.output, isColleague), mailInCopy: entry.output.inCopy === true }, ...(entry.personal && { personalWords: entry.personal }), leavesOut: true, name: this.nameOf(entry.name, entry.name), tells: (one) => void troubles.push(one),
    })
    const trouble = troubles.at(-1) ?? null
    if (result.kind !== 'refused' || !isRefusedForGood(result.reason)) return { result, trouble }
    const { kept, text } = this.nameOf(entry.name, entry.name)
    const [row] = text === null ? [] : await this.options.store.inArea(areaId, (tx) => findTriggers(tx, { id: trigger }), 'starts.known')
    const hides = text !== null && (await this.options.hidesInName(areaId, text, row?.releaseDigest ?? null))
    const at = this.options.clock.now()
    await this.options.store.inArea(areaId, async (tx) => {
      const isNew = await refuseTriggerEvent(tx, { id: Bun.randomUUIDv7(), triggerId: trigger, key: kept[hides ? 1 : 0], at })
      if (isNew && trouble) await addTrouble(tx, trouble)
    }, 'starts.refused')
    return { result, trouble: null }
  }

  /** For the form of a page: what the workflow of this start wants to know, as its active release says. `openTo`: as in `start`. `who`: whoever would choose a connection. */
  async form(areaId: string, trigger: string, openTo?: readonly string[], who?: { personId: string | null; accessKey: string | null }): Promise<StartForm | StartRefused> {
    const [row] = await this.options.store.inArea(areaId, (tx) => findTriggers(tx, { id: trigger }), 'starts.form')
    if (!row) return noSuchStart()
    if (openTo && !isOpenToOne(row, openTo)) return refused('not_open', NOT_OPEN)
    const found = await this.read({ areaId, by: { kind: 'person', id: '' } }, row)
    if ('kind' in found) return found
    const { workflow } = found.start
    const choices = choicesOfStart(this.options.choices?.(areaId) ?? {}, found.pkg, { part: 'workflows', id: workflow.id })
    const stoppedNow = await this.options.store.inArea(areaId, readStoppedForNow, 'starts.stopped')
    const chooser: Chooser = who && choices.size > 0 ? await this.options.store.inArea(areaId, (tx) => chooserOf(tx, who), 'starts.chooser') : 'area'
    return {
      connections: choicesToSee(choices, chooser),
      id: row.id, kind: row.kind, title: found.trigger.trigger.title ?? null, package: row.package, packageTitle: found.pkg.manifest.title,
      workflow: workflow.id, workflowTitle: workflow.title, description: workflow.description ?? null, input: workflow.input,
      stopped: stoppedNow({ releaseId: row.releaseId, workflow: workflow.id, agents: agentsAtWork(found.pkg, workflow.id) }),
      needsPerson: this.options.others ? await this.options.others.personNeed(areaId, found.pkg, workflow.id) : personNeedOf(found.pkg, workflow.id), examples: examplesOf(found.pkg).examples.flatMap(({ workflow: of, ...example }) => (of === workflow.id ? [example] : [])),
    }
  }

  /**
   * What a start with each of these inputs would come to, before any of them begins (docs/agents/start-lists.md): what does not fit the workflow, or which case it
   * is and whether that has its run already. Nothing is written down, and no check of the content is asked: that happens when each of them begins. `inputsFor`: makes them for
   * the workflow as its active release has it. `openTo`: as in `start`.
   */
  async lookAt(areaId: string, trigger: string, inputsFor: (workflow: { input: ObjectData; timeZone: string }) => readonly JsonObject[], openTo?: readonly string[]): Promise<StartRefused | { looked: LookedAt[] }> {
    const { store, clock } = this.options
    const [row] = await store.inArea(areaId, (tx) => findTriggers(tx, { id: trigger }), 'starts.look_at')
    if (!row) return noSuchStart()
    if (openTo && !isOpenToOne(row, openTo)) return refused('not_open', NOT_OPEN)
    if (row.kind !== 'manual') return refused('not_started_this_way', `The workflow "${row.workflow}" has no start "${nameInFile(row)}" of the kind "manual".`)
    const found = await this.read({ areaId, by: { kind: 'person', id: '' } }, row)
    if ('kind' in found) return found
    const { workflow } = found.start
    const at = clock.now()
    const all = inputsFor({ input: workflow.input, timeZone: workflow.time_zone }).map((given): { problems: LookedAt['problems']; key: string | null } => {
      const input = plainData(workflow.input, given) as JsonObject
      const problems = checkData(workflow.input, input).map((one) => ({ field: one.path.join('.'), code: fieldCode(workflow.input, input, one) }))
      if (problems.length > 0) return { problems, key: null }
      const run = { id: Bun.randomUUIDv7(), caseId: null, startedAt: at.toISOString(), timeZone: workflow.time_zone }
      const key = evaluate(found.trigger.key, { input, run })
      const text = key.ok ? nameOfCase(key.value) : ''
      if (text !== '') return { problems, key: shortened(text) }
      const empty = emptyFieldsOf(found.trigger.key, input)
      return { problems: empty.length > 0 ? empty.map(({ path }) => ({ field: path.join('.'), code: 'missing' as const })) : [{ field: '', code: 'not_possible' }], key: null }
    })
    const keys = [...new Set(all.flatMap(({ key }) => (key === null ? [] : [key])))]
    // whoever may not see a case hears that it has its run, as from a start by hand
    const held = await asRuntime(() => store.inArea(areaId, (tx) => findHeldCases(tx, { package: row.package, workflow: row.workflow, keys, at }), 'starts.look_at'))
    return { looked: all.map(({ problems, key }) => ({ problems, key, isThere: key !== null && held.has(key) })) }
  }

  /** An event that is not even an input. The operators of the area see it with the other refusals. */
  refuseEvent({ areaId, trigger }: Pick<EventStart, 'areaId' | 'trigger'>, reason: StartRefusal, message: string): Promise<StartRefused> {
    return this.refuse({ areaId, by: { kind: 'event', id: trigger } }, trigger, reason, message)
  }

  private passedOn(areaId: string, headers: StartRequest['headers']): Pick<Asked, 'passOn' | 'wrongHeader'> {
    if (!headers) return {}
    const found = headersOfStart(this.options.passesOn?.(areaId) ?? [], headers)
    return 'wrong' in found ? { wrongHeader: found.wrong } : isEmpty(found.passOn) ? {} : { passOn: found.passOn }
  }

  private nameOf(name: string, text: string | null = null, holdsInput = false): Name {
    const [first, ...others] = this.nameDigests(sha256(name)).map((one) => `hidden:${one.digest}`)
    return { kept: [shortened(name), first!, ...others], text, holdsInput }
  }

  /**
   * The plain digest of the input, to see whether a name came with the same one before. The same file, sent a second time, has another number and is
   * the same input. Null: nobody can say it, because a file of it is not here any more, such as one that was sent a second time and that no run has
   * begun with. Then the name counts alone. A header that goes on to a system belongs to it, and so does the choice of a connection. `wait`: nobody has looked into one of the files yet, so nobody knows which one it is.
   */
  private async digestOfInput(asked: Asked): Promise<InputDigest | null | 'wait'> {
    if (!asked.name?.holdsInput) return null
    const { areaId, filesBeside, passOn, connections } = asked
    const given = filesBeside ? { input: asked.input, files: filesBeside } : asked.input
    const input = passOn || connections ? { given, ...(passOn && { headers: passOn }), ...(connections && { connections: { ...connections } }) } : given
    const { files } = this.options
    const ids = files?.isOn(areaId) ? fileIdsIn(input) : []
    if (ids.length === 0) return digestOf(input, new Map())
    const found = await files!.whenAllLookedAt(areaId, ids, giverOf(asked), LOOK_MS)
    if (found.size < ids.length) return null
    if ([...found.values()].some(({ state }) => state === 'waiting')) return 'wait'
    return digestOf(input, new Map([...found].flatMap(([id, file]) => (file.state === 'ready' ? [[id, `sha256:${sameFile(file)}`]] : []))))
  }

  private async untilDone(asked: Asked): Promise<StartResult> {
    this.openAnswers++
    try {
      for (let [tries, ofLetter] = [1, 1]; ; ) {
        try {
          // as the Runtime: what a person sends can have a class that they may not see, and the case begins all the same
          // thousands of starts of one workflow share their turns, and nobody else waits behind them
          return await workFor(`${asked.areaId}/${'id' in asked.find ? asked.find.id : asked.find.workflow}`, () => asRuntime(() => this.tryStart(asked)))
        } catch (error) {
          if (!(error instanceof Again)) throw error
          if (error instanceof LetterAgain ? ofLetter++ === MOST_LETTER_TRIES : tries++ === MOST_TRIES) return refused('busy', error instanceof LetterAgain ? 'The same letter comes very often right now. Try again in a moment.' : 'The releases of this workflow change right now. Try again in a moment.')
        }
      }
    } finally {
      this.openAnswers--
    }
  }

  private async tryStart(asked: Asked): Promise<StartResult> {
    const { areaId } = asked
    const opened = await this.open(asked)
    if ('kind' in opened) return opened
    const { row, start, trigger } = opened
    if (asked.wrongHeader) return this.refuse(asked, row.id, 'header_wrong', asked.wrongHeader.message)
    const chosen = await this.chosen(asked, opened)
    if ('wrong' in chosen) return this.refuse(asked, row.id, 'choice_wrong', `This start has to say which connection it works with. ${saysWrong(chosen.wrong)}`, chosen.wrong.map(({ connection, message }) => ({ path: ['connections', ...(connection === null ? [] : [connection])], message, code: 'wrong_value', word: 'choice' })))
    const at = this.options.clock.now()
    const run: ExprValues['run'] = { id: Bun.randomUUIDv7(), caseId: null, startedAt: (asked.schedule?.plannedAt ?? at).toISOString(), timeZone: start.workflow.time_zone }
    let { input } = asked
    if ((trigger.input || (asked.schedule && row.byArea)) && !asked.isTrial) {
      const made = asked.schedule ? inputOfPlanned(trigger, row, run, asked.schedule.plannedAt) : evaluateValue(trigger.input!, asked.entry ? { output: asked.entry } : { run })
      if (!made.ok) return this.refuse(asked, row.id, 'input_wrong', `The input of this ${asked.entry ? 'start' : 'schedule'} cannot be made: ${made.problem.message}`)
      input = made.value
    }
    if (asked.makesInput) input = asked.makesInput(start.workflow.input)
    if (asked.filesBeside) {
      const filled = withFilesBeside(start.workflow.input, input as JsonObject, asked.filesBeside)
      if (filled.problems.length > 0) return this.refuseFiles(asked, row, filled.problems)
      input = filled.input
    }
    if (asked.brought) {
      const result = await asked.brought.into(input as JsonObject, filePlaces(start.workflow.input, input as JsonObject))
      if (result.kind === 'refused') return this.refuseFiles(asked, row, result.problems)
      if (result.kind === 'away') return this.refuse(asked, row.id, 'files_wait', 'A file of this event could not be fetched now. Send the event again in a moment.', result.problems.map(asWrongField))
      input = result.input
    }
    input = plainData(start.workflow.input, input as JsonObject)
    let problems: DataProblem[]
    if (asked.leavesOut) {
      const fitted = fitData(start.workflow.input, input)
      if (fitted.ok) input = fitted.value
      problems = fitted.ok ? [] : fitted.problems
      if (fitted.ok) this.options.answers?.fits({ areaId, connection: '', package: row.package, kind: 'start', tool: row.id }, start.workflow.input, fitted.value)
    } else problems = checkData(start.workflow.input, input)
    if (problems.length > 0) return this.refuse(asked, row.id, 'input_wrong', `The input does not fit the workflow "${row.workflow}".`, problems.map((one) => ({ ...one, word: fieldCode(start.workflow.input, input, one) })))
    const { files } = this.options
    const places = files?.isOn(areaId) ? filePlaces(start.workflow.input, input as JsonObject) : []
    const found = places.length === 0 ? new Map<string, FileRow>() : await files!.whenAllLookedAt(areaId, places.map(({ id }) => String(id)), giverOf(asked), LOOK_MS)
    return this.begin(asked, opened, { input: input as JsonObject, run, at, connections: chosen.connections, files: { places: asked.takesWordsForFiles ? places.filter(({ id }) => found.has(String(id))) : places, found } })
  }

  /** Which connections the run works with, where the area has several under one name. Decided before anything else, and never again for this run. */
  private async chosen(asked: Asked, { pkg, row }: Opened): Promise<Chosen> {
    const all = this.options.choices?.(asked.areaId) ?? {}
    const named = asked.schedule ? areaPartOf(row)?.connections : asked.connections
    // what somebody named and what is not there any more is refused, also of a schedule: else the run would work with another account
    if (Object.keys(all).length === 0 && !named) return { connections: null }
    return choose(all, pkg, { part: 'workflows', id: row.workflow }, named, await this.chooserOf(asked), row.id)
  }

  /** A person with their roles of now, a program with its key. What an administrator has written for a schedule or an address needs no other right. */
  private async chooserOf({ areaId, by, accessKey }: Asked): Promise<Chooser> {
    if (by.kind !== 'person' && by.kind !== 'api') return 'area'
    return this.options.store.inArea(areaId, (tx) => chooserOf(tx, { personId: by.kind === 'person' ? by.id : null, accessKey }), 'starts.chooser')
  }

  /** The case is open. Whoever named a choice gets its run only when it works with this one: else they would take the one for the other. */
  private async openCase(asked: Asked, triggerId: string, runId: string): Promise<StartResult> {
    if (asked.connections) {
      const run = await this.options.store.inArea(asked.areaId, (tx) => getRun(tx, runId), 'starts.same-choice')
      if (run && !isSameChoice(asked.connections, run.connections)) return this.refuse(asked, triggerId, 'other_choice', 'This case is open, and its run works with another choice than this start names. Wait until it is over, or leave "connections" out to get the run that is there.')
    }
    return { kind: 'started', runId, isNew: false }
  }

  /** The case, its key, the checks, and the rows. */
  private async begin(asked: Asked, { row, start, trigger, pkg }: Opened, { input, run, at, connections, files }: { input: JsonObject; run: NonNullable<ExprValues['run']>; at: Date; connections: RunConnections | null; files: GivenFiles }): Promise<StartResult> {
    const { store } = this.options
    const { areaId } = asked
    const { id: runId } = run
    if (asked.tryAgain) {
      const why = asked.isTrial ? 'goes with no trial' : this.options.triesAgain?.(areaId) ? whyNotBegins(asked.tryAgain.begins, start.workflow.safe_again) : 'is a part that this area does not use'
      if (why) return refused('tries_wrong', `"tryAgain" ${why}.`)
    }
    const allProblems = fileProblems(files.places, files.found, this.options.files?.sizesOf(areaId))
    // the same start again names a file that its run has already, and gets this run
    if (allProblems.some(({ code }) => asked.isTrial || code !== 'file_used')) return this.refuseFiles(asked, row, allProblems)
    // the number of a file is another one each time that it is sent
    const ownCase = asked.schedule ? caseOfPlanned(row, asked.schedule.plannedAt) : (asked.ownCase ?? null)
    const given = ownCase === null ? evaluate(trigger.key, { input: withFiles(start.workflow.input, input, files, (_id, file) => sameFile(file) ?? file.id), run }) : { ok: true as const, value: ownCase }
    if (!given.ok) return this.refuse(asked, row.id, 'no_case_key', `This start has no key for its case: ${given.problem.message}`, emptyFieldsOf(trigger.key, input))
    const text = nameOfCase(given.value)
    if (text === '') return this.refuse(asked, row.id, 'no_case_key', 'The key of the case is empty, and all cases would become one. Give the fields that it is made of a value.', emptyFieldsOf(trigger.key, input))
    const own = { package: row.package, workflow: row.workflow, key: shortened(text) }
    // a package seldom gives a workflow to whom the mail went, so somebody has to know who a colleague is
    const isColleague = await colleaguesIn(store, areaId, [input, asked.entry])
    const letter = this.letterOf(asked, { row, trigger, start }, { input: withDigests(input, digestsIn(files)), run, at, isColleague })

    const [ofKey, before] = await store.inArea(areaId, async (tx) => {
      // The run before goes on when it is open, with a case of its own. When the same request was faster by a moment, the case is that one's
      if (asked.isTrial && !(asked.name && (await getTriggerEvent(tx, row.id, asked.name.kept)))) await letGoOfCase(tx, { ...own, at })
      return [await findCase(tx, { ...own, at }), letter && (await this.letters.find(tx, letter, at))] as const
    }, 'starts.look')
    const twin = before?.twin && (await this.standsWith(asked, { trigger, connections }, before.twin, ofKey)) ? before.twin : null
    // the case that its key says, or the one of the same letter when that came to another address of ours
    const [there, place] = twin && !ofKey?.isHeld ? [{ caseId: twin.caseId, runId: twin.now.runId, isHeld: true }, { ...own, key: twin.key }] : [ofKey, own]
    const news = there?.isHeld ? await this.somethingElse(asked, start, there.runId, withDigests(input, digestsIn(files)), twin && { isOther: !ofKey?.isHeld }) : null
    if (there?.isHeld && !news && !asked.name) return this.openCase(asked, row.id, there.runId)
    if (news?.does === 'keep') {
      const open = await this.openCase(asked, row.id, there!.runId)
      if (open.kind === 'refused') return open
    }
    /** The run that is there stays the only one of its case. */
    const isJoined = there?.isHeld === true && news?.does !== 'begin'
    const { trigger: said } = trigger
    if (!isJoined && !asked.evenThanks && 'thanks' in said && said.thanks === 'nothing' && (asked.entry ? isLetterOfThanks(asked.entry) : beginsWithThanks(input))) return this.leaveOut(asked, row, at)
    if (!isJoined && this.options.room?.hasRoom() === false) return this.refuse(asked, row.id, RUNTIME_FULL.reason, RUNTIME_FULL.message)
    // a file that came before for this case can come with the next thing too
    const problems = allProblems.filter(({ code, path }) => code !== 'file_used' || !there || fileAt(files, path)?.caseId !== there.caseId)
    if (!isJoined || news) {
      if (problems.length > 0) return this.refuseFiles(asked, row, problems)
      if (isWaiting(files.places, files.found)) return FILES_WAIT
    }
    const inputDigest = await this.digestOfInput(asked)
    if (inputDigest === 'wait') return FILES_WAIT
    const letterBefore = before?.last ? { runId: before.last.runId, at: before.last.writtenAt } : null

    // The signs of what the area hides belong to the case, so its id has to be known before
    const caseId = there?.caseId ?? Bun.randomUUIDv7()
    const checked = isJoined && !news ? null : await this.checkContent(asked, row, start, { caseId, input, files, key: this.keyWithoutFiles(trigger, start.workflow.input, { input, run, files }) ?? text })
    // Of a case that did not come into being, nothing stays
    const forget = async (): Promise<void> => {
      if (!there && checked?.hides) await store.inArea(areaId, (tx) => forgetHiddenValues(tx, caseId), 'starts.forget')
    }
    if (checked && 'refusal' in checked) {
      await forget()
      return checked.refusal
    }
    const kept = checked && !isJoined ? await store.keep(areaId, `runs/${runId}`, checked.input) : null
    // what a clock or a program has written asks nothing, unless it has passed on what somebody has typed into a form, and nobody has written what somebody tries
    const isNobodys = !checked || asked.isTrial || asked.schedule || isByProgram(asked)
    const cameAt = asked.happened?.at ?? at
    const asksOwn = isNobodys ? [] : (this.options.ownData?.find(areaId, () => namedLettersOfInput(checked.input, input, cameAt, isColleague)) ?? [])
    const dangers = isNobodys ? [] : (this.options.dangers?.find(areaId, () => namedLettersOfInput(checked.input, input, cameAt, isColleague)) ?? [])
    const wanted = isNobodys ? [] : (this.options.wanted?.find(areaId, () => lettersOfInput(checked.input, input, cameAt, isColleague)) ?? [])
    const toAnswer = isNobodys || (news && !isToRead(news)) || asked.happened?.mailInCopy ? null : marksOfLetter({ ...asTheirs(asked, { input, run, isColleague }), from: whoWrote(asked, trigger, { input, run, isColleague }) })
    const writtenAt = new Date(Math.min(cameAt.getTime(), at.getTime()))
    const standing = checked && !isJoined && (await this.standing(asked, { row, trigger }, { input, run, at }))
    const from = checked && !isJoined ? this.senderOf(asked, { row, trigger }, { input, run, isColleague }) : null
    const { budgets } = this.options
    const budgetsNow = await budgets?.ready(areaId)
    const other = await budgets?.othersOf(areaId, pkg, row.workflow)
    const isInLine = hasLimit(row)
    let [waits, isHeld] = [isInLine, false]
    const hidesName = asked.name?.text ? await this.options.hidesInName(areaId, asked.name.text, row.releaseDigest) : false
    const result = await store.inArea(areaId, async (tx): Promise<StartResult> => {
      const release = row.callRelease === null ? await releaseForNewRun(tx, row.package) : { kind: 'ready' as const, release: await holdRelease(tx, row.callRelease) }
      if (release.kind === 'none' || release.release?.id !== row.releaseId || release.release.state !== row.releaseState) throw new Again()
      // before all that a start holds of a case: two programs that bring the same letter wait here for each other
      if (letter) {
        await this.letters.hold(tx, letter)
        if ((await this.letters.find(tx, letter, at)).twin?.caseId !== before?.twin?.caseId) throw new LetterAgain()
      }
      const eventId = Bun.randomUUIDv7()
      // the approvals of a run, the stops and then the run itself: always in this order
      if (isJoined && news && isToRead(news)) await lookAtYesOfCase(tx, caseId, at)
      if (isJoined && news?.waits) await lockStops(tx)
      if (asked.name) {
        const { kept: names } = asked.name
        // when the case is there already, nobody has looked whether the input holds something that the area hides
        const known = await keepTriggerEvent(tx, { id: eventId, triggerId: row.id, key: names[hidesName ? 1 : 0], digest: inputDigest && this.same.write(inputDigest.now, checked?.hides !== false), at })
        if (known) {
          asked.onSameEvent?.()
          return this.sameAgain(known, inputDigest)
        }
      }
      // the same event once more names the run that has the case, and that run can be over by now
      if (there?.isHeld) {
        if (news) await this.stillSo(tx, there.runId, news)
        else await holdNamedRun(tx, there.runId)
      }
      if (news?.does === 'begin' && !(await endTimeOfCase(tx, there!, at))) throw new Again()
      const taken = await takeCase(tx, { ...place, caseId, runId, until: new Date(at.getTime() + start.keepMs), at })
      if (taken.isTaken) {
        if (!checked || taken.caseId !== caseId) throw new Again()
        const mayWait = isInLine || (budgets?.stops(areaId) ?? false)
        const inLine = from === null ? null : await this.lookAtSender(tx, row, from, { mayWait, at })
        isHeld = inLine !== null && inLine.over !== null
        await this.write(tx, asked, { row, start, run, caseId, at, connections, input: kept!, whole: checked.input, content: checked.content, waits: mayWait || isHeld, inLine, letterBefore })
        if (letter) await this.letters.keep(tx, letter, { runId, number: 0, caseId, at })
        if (toAnswer) await this.toAnswer.keep(tx, toAnswer, { runId, number: 0, writtenAt, at })
        await this.options.ownData?.write(tx, { areaId, caseId, runId }, asksOwn)
        await this.options.dangers?.write(tx, { areaId, caseId, runId }, dangers)
        await this.options.wanted?.write(tx, { areaId, caseId, runId }, wanted)
        if (checked.danger) await tellOfRun(tx, { runId, caseId, harms: checked.danger, tells: (this.options.harm ?? harmDesk()).tells(areaId), at })
        await this.keepStanding(tx, row, { runId, at }, standing || NO_ROW, inLine)
        await asked.alsoWrite?.(tx, runId)
        // another start was faster with one of them, or its time was over just now
        if (!(await giveFilesToRun(tx, unusedIn(files), { runId, caseId }))) throw new Again()
      }
      // another start of the case was faster, and began with something else perhaps
      if (!isJoined && !taken.isTaken && bringsNews(asked, start)) throw new Again()
      // its time was over just now, or somebody has repeated its run
      if (isJoined && news && (taken.isTaken || taken.runId !== there!.runId)) throw new Again()
      // a second letter of the case can ask it too, and nobody works on that one
      if (isJoined && news && !news.sameLetter) {
        await this.options.ownData?.write(tx, { areaId, caseId, runId: taken.runId }, asksOwn)
        await this.options.dangers?.write(tx, { areaId, caseId, runId: taken.runId }, dangers)
        await this.options.wanted?.write(tx, { areaId, caseId, runId: taken.runId }, wanted)
      }
      const cameAs = isJoined && news && checked ? await this.keepNews(tx, asked, { row, start, run: { ...run, id: taken.runId }, caseId, at, news, files, checked, letter, toAnswer, writtenAt }) : null
      if (asked.name) await endTriggerEvent(tx, eventId, { runId: taken.runId, at })
      // the last thing: all starts of the area come through here one after the other
      if (taken.isTaken && budgetsNow) {
        const personId = asked.forPerson ?? (asked.by.kind === 'person' ? asked.by.id : null)
        const may = await budgets!.enter(tx, { runId, pkg, other, workflow: row.workflow, personId, accessKey: asked.accessKey, at, until: new Date(at.getTime() + start.deadlineMs) }, { isInLine: isInLine || isHeld })
        if (may.kind === 'refused') throw new OverBudget(may.stop)
        waits = may.kind === 'waits'
        if (may.kind === 'waits' && may.stop) return { kind: 'started', runId, isNew: true, waitsFor: toldOf(may.stop, { timeZone: budgetsNow.timeZone, does: 'waits', isTheirs: isOwnOf(may.stop, askerOf(asked)) }) }
        if (may.kind === 'begins' && may.own && asked.by.kind === 'api') return { kind: 'started', runId, isNew: true, own: may.own }
      }
      return { kind: 'started', runId: taken.runId, isNew: taken.isTaken, ...(cameAs !== null && { cameAs }) }
    }, 'starts.begin').catch(async (error: unknown) => {
      await forget()
      if (error instanceof OverBudget) return error
      if (error instanceof Again && kept && !('inline' in kept)) await store.objects.deleteUnder(`${areaId}/runs/${runId}/`)
      throw error
    })

    if (result instanceof OverBudget) {
      const { stop } = result
      if (kept && !('inline' in kept)) await store.objects.deleteUnder(`${areaId}/runs/${runId}/`)
      await budgets!.noteRefused(areaId, stop)
      const told = toldOf(stop, { timeZone: budgetsNow!.timeZone, does: 'refused', isTheirs: isOwnOf(stop, askerOf(asked)) })
      return { ...(await this.refuse(asked, row.id, 'budget_over', told.message)), stop: told }
    }
    if (result.kind !== 'started' || !result.isNew) {
      // Another start of the same case was faster
      await forget()
      if (kept && !('inline' in kept)) await store.objects.deleteUnder(`${areaId}/runs/${runId}/`)
      if (result.kind === 'refused') return result
      if (result.cameAs !== undefined) return result
      return this.openCase(asked, row.id, result.runId)
    }
    await this.options.onNew?.({ areaId, runId, caseId, workflow: row.workflow, input, at })
    // a person lets it go on, or cancels it (`SenderDesk`)
    if (isHeld) return result
    if (waits) this.options.onWaits()
    else this.options.onReady(runStart({ areaId, runId, caseId, workflow: row.workflow, releaseDigest: row.releaseDigest, startedBy: asked.by, forPerson: asked.forPerson, input: checked!.input, content: checked!.content, createdAt: at, happenedAt: asked.happened?.at, mailInCopy: asked.happened?.mailInCopy, letterBefore, passOn: asked.passOn, connections }))
    return result
  }

  /** A letter that says nothing but thanks begins no run, as the package says of this start. It is counted, once however often it comes. */
  private async leaveOut({ areaId, name }: Asked, { id: triggerId, releaseDigest }: ReadyTrigger, at: Date): Promise<StartRefused> {
    const { store, hidesInName } = this.options
    const key = name && name.kept[name.text !== null && (await hidesInName(areaId, name.text, releaseDigest)) ? 1 : 0]
    await store.inArea(areaId, async (tx) => {
      if (!key || (await refuseTriggerEvent(tx, { id: Bun.randomUUIDv7(), triggerId, key, at }))) await countThanks(tx, triggerId, at)
    }, 'starts.only_thanks')
    return ONLY_THANKS
  }

  /**
   * Whether this start brings something else for its case than what came last, and what becomes of that. Null: it is the same once more, or nobody has to hear of it.
   */
  private async somethingElse(asked: Asked, { workflow }: Pick<CheckedStart, 'workflow'>, runId: string, input: JsonObject, sameLetter: SomethingElse['sameLetter']): Promise<SomethingElse | null> {
    const { areaId, seesOnlyOwn, by } = asked
    const { open, over, ...counts } = againOf(workflow)
    if (!sameLetter?.isOther && !bringsNews(asked, { workflow })) return null
    const now = await caseNow(this.options, areaId, runId)
    if (sameLetter?.isOther) {
      // its data was deleted just now, and nobody knows the letter again after that
      if (!now?.last) throw new Again()
      return { does: 'keep', waits: false, isThanks: false, sameLetter, now: { ...now, last: now.last } }
    }
    if (!now?.last || (now.isOver ? over : open) === 'nothing') return null
    const differs = differences(now.last, input, counts)
    if (differs.length === 0 || (now.thanks && changedFields(now.thanks, input, counts).length === 0)) return null
    // whoever sees only their own runs hears that it is somebody else's, and puts nothing into it
    if (seesOnlyOwn && !(await this.isOwn(areaId, runId, by))) return null
    if (sameLetter) return { does: 'keep', waits: false, isThanks: false, sameLetter, now: { ...now, last: now.last } }
    // a person of the company has a reason to enter it, whatever it says
    const isThanks = by.kind !== 'person' && cameWithThanks(input, differs, counts.ignore)
    return { does: now.isOver && over === 'begin' && !isThanks ? 'begin' : 'keep', waits: !now.isOver && open === 'wait' && !isThanks, isThanks, sameLetter: null, now: { ...now, last: now.last } }
  }

  /** Holds the run of the case. What was decided about it holds only as long as it is as far as it was. */
  private async stillSo(tx: AreaTx, runId: string, { now }: SomethingElse): Promise<void> {
    await holdRun(tx, runId)
    if ((await isOver(tx, runId)) !== now.isOver) throw new Again()
  }

  /** What came stands with the case. Null: it is the same once more, or so much has come already that nothing more is kept. */
  private async keepNews(
    tx: AreaTx, asked: Asked,
    { row, start, run, caseId, at, news, files, checked, letter, toAnswer, writtenAt }: { row: ReadyTrigger; start: CheckedStart; run: NonNullable<ExprValues['run']>; caseId: string; at: Date; news: SomethingElse; files: GivenFiles; checked: Checked; letter: LetterNow | null; toAnswer: MarksOfLetter | null; writtenAt: Date },
  ): Promise<number | null> {
    const { id: runId } = run
    const { record, classes, clock, harm = harmDesk() } = this.options
    const { came } = (await cameAgainOf(tx, runId))!
    // something else has come since the look, and this one is compared with it
    const { last, thanks } = came === news.now.came ? news.now : await lastOfCase(this.options, tx, runId)
    // where the area hides something, only its signs say that it is the same once more
    const [now, again] = [withDigests(checked.input, digestsIn(files)), againOf(start.workflow)]
    const changed = last && changedFields(last, now, again)
    if (!changed || (!news.sameLetter?.isOther && (changed.length === 0 || (thanks && changedFields(thanks, now, again).length === 0)))) return null
    // what came meanwhile can say that it was no answer to this, or that more is new in it. What waits for it is held before the run is
    if (news.isThanks && came !== news.now.came && !cameWithThanks(now, differences(last, now, again), again.ignore)) throw new Again()
    if (checked.danger && !news.sameLetter) await tellOfRun(tx, { runId, caseId, harms: checked.danger, tells: harm.tells(asked.areaId), at })
    const number = await countCameAgain(tx, caseId, !isToRead(news))
    if (number === null) {
      await addTrouble(tx, { code: CAME_TOO_OFTEN, about: { trigger: row.id, run: runId }, message: `${MOST_CAME_AGAIN} more things came over "${row.id}" for the case of the run ${runId}, and what comes now is not kept any more. Look whether the key of the case is right: it may stand for more than one case.`, at })
      return null
    }
    if (letter) await this.letters.keep(tx, letter, { runId, number, caseId, at })
    if (toAnswer) await this.toAnswer.keep(tx, toAnswer, { runId, number, writtenAt, at })
    if (!(await giveFilesToRun(tx, unusedIn(files), { runId, caseId }))) throw new Again()
    await classes?.stateIn(tx, { caseId, runId }, classOfCase(start, checked.input, { ...run, caseId }), 'workflow')
    if (news.waits) await setStopIn(tx, clock, { covers: 'run', id: runId, form: 'pause', reason: NEWS_WAITS }, KEEPS_NEWS)
    const { kind, id } = asked.by
    await record.appendIn(tx, {
      scope: { areaId: asked.areaId, runId, caseId, releaseDigest: (await releaseOfRun(tx, runId))! }, eventKey: `case.came_again:${number}`, actor: kind === 'person' ? { kind, id } : { kind: 'system' },
      event: { type: 'case.came_again', ...(news.isThanks ? { v: 2, waits: false } : news.sameLetter ? { v: 3, waits: false } : { v: 1, waits: news.waits }), number, start: row.id, startedBy: { kind: kind as 'person' | 'event' | 'api', id }, input: checked.input, changed },
    })
    if (isToRead(news)) await tellAskedOfCase(tx, caseId)
    return number
  }

  /** Null: nothing says what the run is about, or whoever started it has done that by hand. */
  private async standing({ areaId, happened, isTrial }: Asked, { row, trigger }: Pick<Opened, 'row' | 'trigger'>, { input, run, at }: { input: JsonObject; run: NonNullable<ExprValues['run']>; at: Date }): Promise<Standing | null> {
    if (isTrial) return null
    const said = trigger.about && evaluate(trigger.about, { input, run })
    const text = said?.ok ? nameOfCase(said.value) : ''
    // the workflows of one package mean the same with the number of an order, whichever of them hears of it
    const about = text === '' ? null : this.nameOfThing(JSON.stringify(['about', row.package, text]))
    const things = new Map<string, Pick<ThingHere, 'isItself'>>((happened?.things ?? []).map(({ name, isItself }) => [this.nameOfThing(name), { isItself }]))
    if (things.size === 0 && about === null) return null
    const then = happened?.at ?? at
    const done = await this.options.store.inArea(areaId, async (tx) => [
      ...(things.size > 0 ? await findDoneThings(tx, [...things.keys()], timeBefore(then)) : []), ...(about === null ? [] : await findDoneAbout(tx, about, timeBefore(then))),
    ], 'starts.rounds')
    const inRow = rowOf(things, done, then)
    return { about, ...inRow, held: whyHeld(inRow, inARowOf(row) ?? (happened?.isAutomatic ? AUTOMATIC_IN_A_ROW : USUAL_IN_A_ROW)) }
  }

  /** Who has sent what begins the run, as a digest. Null: nobody knows it, or somebody tries it. */
  private senderOf(asked: Asked, { row, trigger }: Pick<Opened, 'row' | 'trigger'>, brought: Brought): string | null {
    const from = asked.isTrial ? null : whoWrote(asked, trigger, brought)
    return from === null ? null : this.nameOfThing(JSON.stringify(['from', row.id, from]))
  }

  /** The letter that it is. Null: no person outside has written one, or nobody could know it again. */
  private letterOf(asked: Asked, { row, trigger, start }: Pick<Opened, 'row' | 'trigger' | 'start'>, { at, ...brought }: Brought & { at: Date }): LetterNow | null {
    const { isTrial, schedule, by, happened } = asked
    if (isTrial || schedule || by.kind === 'person' || isByProgram(asked)) return null
    // what the form of the website has passed on is the letter of whoever has filled it in, and so is what a colleague has passed on without a word of their own
    const letter = letterIn({ ...asTheirs(asked, brought), from: whoWrote(asked, trigger, brought), start: row.id, ignore: start.workflow.case.again?.ignore, isOurs: !happened?.mailInCopy })
    return letter && { letter, workflow: { package: row.package, workflow: row.workflow }, writtenAt: happened?.at ?? at, isEvent: asked.kind === 'event' }
  }

  /** Whether the letter stands with the run that has it already. It is not asked where each one begins a run, or where this one would work with other accounts or belongs to somebody else. */
  private async standsWith(asked: Asked, { trigger: { trigger }, connections }: Pick<Opened, 'trigger'> & { connections: RunConnections | null }, twin: LetterLike, ofKey: { caseId: string; isHeld: boolean } | null): Promise<boolean> {
    if (ofKey?.isHeld) return ofKey.caseId === twin.caseId
    const { areaId, kind, ownCase, seesOnlyOwn, by } = asked
    if ((kind !== 'event' && kind !== 'app') || ownCase || ('same_letter' in trigger && trigger.same_letter === 'begin')) return false
    return isOfSameConnections(twin.now.connections, connections) && (!seesOnlyOwn || this.isOwn(areaId, twin.now.runId, by))
  }

  /** In the transaction that writes the run. Null: nothing waits at this start, and nothing counts its senders. */
  private async lookAtSender(tx: AreaTx, row: ReadyTrigger, from: string, { mayWait, at }: { mayWait: boolean; at: Date }): Promise<InLine | null> {
    const most = perSenderOf(row)
    if (most === null && !mayWait) return null
    const { lately, lastPlace } = await holdSender(tx, from, { since: new Date(at.getTime() - COUNTED_MS), most: most ?? 0 })
    return { from, placeAt: placeAfter(lastPlace, at), over: most !== null && lately >= most ? most : null }
  }

  /** In the transaction that writes the run. One that has to wait for a person is there, so nothing is lost, and waits before its first step. */
  private async keepStanding(tx: AreaTx, row: ReadyTrigger, { runId, at }: { runId: string; at: Date }, { about, rounds, levels, held }: Standing, inLine: InLine | null): Promise<void> {
    if (about === null && rounds === 0 && levels === 0 && inLine === null) return
    // what it does after a person has let it go on begins a new row
    await addStartRounds(tx, { runId, about, from: inLine?.from ?? null, rounds: held === null ? rounds : 0, levels: held === null ? levels : 0, letGo: held !== null, at })
    if (inLine && inLine.over !== null) await addTrouble(tx, { code: MANY_FROM_ONE, about: { trigger: row.id }, message: whyHeldFromOne(titleOf(row) ?? row.id, inLine.over), at })
    if (held === null) return
    await setStopIn(tx, this.options.clock, { covers: 'run', id: runId, form: 'pause', reason: held }, KEEPER)
    await addTrouble(tx, { code: IN_CIRCLES, about: { trigger: row.id }, message: `The run ${runId} of "${row.id}" waits for you. ${held}`, at })
  }

  private async write(
    tx: AreaTx, asked: Asked,
    { row, start, run, caseId, at, connections, input, whole, content, waits, inLine, letterBefore }: { row: ReadyTrigger; start: CheckedStart; run: NonNullable<ExprValues['run']>; caseId: string; at: Date; connections: RunConnections | null; input: Kept; whole: JsonObject; content: ContentNote | null; waits: boolean; inLine: InLine | null; letterBefore: LetterBefore | null },
  ): Promise<void> {
    const { by, forPerson, accessKey, passOn } = asked
    const { id: runId } = run
    await addRun(tx, { id: runId, caseId, releaseId: row.releaseId, package: row.package, workflow: row.workflow, state: 'queued', startedBy: by, isTest: this.options.isTest ?? false, input, whole, forPerson, passOn, connections, mailSender: asked.happened?.mailSender ?? null, mailInCopy: asked.happened?.mailInCopy ?? false, at, deadlineAt: new Date(at.getTime() + start.deadlineMs) })
    await addStart(tx, { runId, triggerId: row.id, forPerson, accessKey, content: content as unknown as Json, at, waits, placeAt: inLine?.placeAt, heldFrom: inLine && inLine.over !== null ? inLine.from : undefined, ...(asked.happened?.at && { happenedAt: asked.happened.at }), letterBefore })
    await this.options.classes?.stateIn(tx, { caseId, runId }, classOfCase(start, whole, run), 'workflow')
    await this.options.classes?.stateIn(tx, { caseId, runId }, asked.class, 'person', by.kind === 'person' ? by.id : undefined)
    const tries = seriesOf(this.triesOf(asked, row), start.workflow.safe_again)
    if (!tries) return
    const plannedAt = asked.schedule?.plannedAt ?? at
    await addSeries(tx, { id: runId, triggerId: row.id, plannedAt, setting: asJson(tries, start.workflow.title), notAfter: lastMoment(tries.notAfter, plannedAt, row.kind === 'schedule' ? scheduleOf(row).timeZone : start.workflow.time_zone), at })
  }

  /** What was said about tries: by the request, by the area for a schedule, or by the package. Whoever tries a workflow by hand sees a failure at once. */
  private triesOf({ areaId, isTrial, tryAgain }: Asked, { kind, settings, byArea }: ReadyTrigger): TryAgainSetting | null {
    if (isTrial || !this.options.triesAgain?.(areaId)) return null
    return tryAgain ?? (kind === 'schedule' ? areaPartOf({ byArea })?.tryAgain : undefined) ?? (settings.tryAgain as TryAgainSetting | undefined) ?? null
  }

  /** For the look whether the key of the case shows something hidden: a digest of a file shows nothing, and its signs can look like the number of a card. */
  private keyWithoutFiles(trigger: CheckedTrigger, shape: ObjectData, { input, run, files }: { input: JsonObject; run: NonNullable<ExprValues['run']>; files: GivenFiles }): string | null {
    if (files.places.length === 0) return null
    const key = evaluate(trigger.key, { input: withFiles(shape, input, files, () => 'file'), run })
    return key.ok ? nameOfCase(key.value) : null
  }

  // --- Which release and which start ------------------------------------------------------------------------------------------------------

  private async open(asked: Asked): Promise<Opened | StartResult> {
    const { areaId, find, kind, name } = asked
    const [all, before] = await this.options.store.inArea(areaId, async (tx) => [await findTriggers(tx, find), name ? await listNamedStarts(tx, find, name.kept) : []] as const, 'starts.find')
    // The same request again gets the run of the first one, whatever has become of the release since then: its sender got no answer, and
    // would take a refusal for the answer
    const again = async (event: TriggerEventRow): Promise<StartResult> => {
      asked.onSameEvent?.()
      const digest = await this.digestOfInput(asked)
      return digest === 'wait' ? FILES_WAIT : this.sameAgain(event, digest)
    }
    if (before.length === 1) return again(before[0]!)
    if ('id' in find) {
      // Between the look at the clock and this one, another program was faster, or a release came that has other times
      if (asked.schedule?.due && all[0] && (all[0].pausedAt || all[0].nextAt?.getTime() !== asked.schedule.due.getTime())) return refused('busy', 'This time of the schedule is over.')
      const row = asked.schedule?.row ?? all[0]
      if (row) return this.read(asked, row)
      // A schedule goes with its release. Whoever sends an event does not know that
      return kind === 'schedule' ? refused('no_such_workflow', GONE) : this.refuse(asked, find.id, 'no_such_workflow', GONE)
    }
    if (all.length === 0) return noSuchWorkflow(find.workflow)
    const open = asked.openTo ? all.filter((row) => isOpenToOne(row, asked.openTo!)) : all
    if (open.length === 0) return refused('not_open', NOT_OPEN)
    const named = open.filter((row) => find.trigger === undefined || nameInFile(row) === find.trigger)
    const fitting = asked.isTrial ? forTrial(named) : named.filter((row) => row.kind === kind)
    if (fitting.length === 0) return refused('not_started_this_way', find.trigger === undefined ? `The workflow "${find.workflow}" is not started ${WAYS[kind]}. Its file has to name a start of the kind "${kind}".` : `The workflow "${find.workflow}" has no start "${startOf(find.trigger, 100)}" of the kind "${kind}".`)
    if (fitting.length > 1) {
      const packages = new Set(fitting.map((row) => row.package))
      return packages.size > 1
        ? refused('say_which', `Several packages have a workflow "${find.workflow}": ${[...packages].join(', ')}. Name one of them as "package".`)
        : refused('say_which', `The workflow "${find.workflow}" has several starts of the kind "${kind}": ${fitting.map(nameInFile).join(', ')}. Name one of them as "trigger".`)
    }
    // The sender gave this name to several starts of the workflow, and now it is clear which one is meant
    const same = before.find(({ triggerId }) => triggerId === fitting[0]!.id)
    return same ? again(same) : this.read(asked, fitting[0]!)
  }

  private async read(asked: Pick<Asked, 'areaId' | 'by' | 'tells'>, row: ReadyTrigger): Promise<Opened | StartRefused> {
    if (row.releaseState !== 'installed') return this.refuse(asked, row.id, 'release_revoked', `Nobody trusts the key any more that signed the active release of "${row.package}".`)
    const pkg = await this.options.releases.load(asked.areaId, row.releaseDigest)
    const start = pkg && opened(pkg, row.workflow)
    const trigger = start && triggerOf(start, row)
    if (!start || !trigger) return this.refuse(asked, row.id, 'release_unusable', `The active release of "${row.package}" cannot be read any more.`)
    return { row, start, trigger, pkg }
  }

  // --- Content ----------------------------------------------------------------------------------------------------------------------------

  /** `hides`: the case may have signs now, and what stands behind them. `danger`: whoever writes may hurt themselves, and wants a person. */
  private async checkContent(
    asked: Asked, row: ReadyTrigger, { workflow }: CheckedStart, { caseId, input, files, key }: { caseId: string; input: JsonObject; files: GivenFiles; key: string },
  ): Promise<{ hides: boolean } & ({ input: JsonObject; content: ContentNote | null; danger: HarmFinding[] | null } | { refusal: StartRefused })> {
    const { content } = this.options
    const { areaId, personalWords } = asked
    const personal = personalWords && { personalWords }
    // the number of a file says nothing about anybody. What stands in the file is checked when an agent reads it
    const looked = withFiles(workflow.input, input, files, () => 'file')
    const { value: checked, ...looksAt } = await content.check({ areaId, caseId, place: 'input', release: row.releaseDigest, value: looked, about: { workflow: row.workflow }, ...personal })
    const danger = asked.asksForPerson ? onlyInDanger(looksAt) : null
    const note: ContentNote = danger ? { ...looksAt, verdict: 'pass', harms: looksAt.harms!.map((one) => ({ ...one, rule: 'note' as const })) } : looksAt
    const value = withNumbers(workflow.input, checked, files)
    const hides = note.found.length > 0
    if (note.verdict === 'refuse') {
      const harms = (note.harms ?? []).filter(({ rule }) => rule === 'refuse')
      const broken = harms.length > 0 ? null : saysBroken(note)
      const why = broken ?? (harms.length > 0 ? `The rules of the area do not let this input in, because it has ${wordsForHarms(harms)}.` : 'The rules of the area do not let this input in.')
      const refusal = await this.refuse(asked, row.id, 'content_refused', note.refusedBy ? `The check "${note.refusedBy.name}" does not let this input in: ${note.refusedBy.reason}` : why)
      const { store, clock, harm = harmDesk() } = this.options
      if (!asked.isTrial) await store.inArea(areaId, (tx) => tellOfNotLetIn(tx, { start: row.id, package: row.package }, note, clock.now()), 'starts.rules')
      if (harms.length === 0) {
        // the sentence goes to whoever wrote it alone, and never into the list of the problems
        const say = note.refusedBy ? null : saysToWriter(note, JSON.stringify(input))
        return { hides, refusal: { ...refusal, ...(say !== null && { say }) } }
      }
      // a trial is of whoever tries it, and nobody is in danger
      if (!asked.isTrial) await store.inArea(areaId, (tx) => tellOfRefused(tx, { from: { trigger: row.id }, by: asked.by.kind === 'person' ? asked.by.id : null, harms, tells: harm.tells(areaId), at: clock.now() }), 'starts.harm')
      return { hides, refusal: { ...refusal, say: harm.answer(areaId, harms, JSON.stringify(input)) } }
    }
    // Lists, logs and searches show the key of a case to people who may not see its values. What the input gives away counts for the key too: "Summer Rain, 4 pieces" alone says nothing
    const beside = note.found.some(({ kind }) => (CONTENT_MEANINGS as readonly string[]).includes(kind)) ? [looked] : []
    const { value: seen } = await content.check({ areaId, caseId, place: 'input', release: row.releaseDigest, value: [key, ...beside], onlyHere: true, ...personal })
    // what a service of the company found alone is hidden in the input by now, and nobody asks the service about the key: this is looked up
    if ((seen as Json[])[0] !== key || (hides && (await content.knownIn({ areaId, caseId, value: key })).length > 0)) {
      return { hides: true, refusal: await this.refuse(asked, row.id, 'case_key_hidden', 'The key of the case would show something that the rules of this area hide. Make it of another field, such as the number of an order.') }
    }
    const hidden = asked.passOn ? await hiddenHeader(content, { areaId, caseId, release: row.releaseDigest }, asked.passOn) : null
    if (hidden) return { hides: true, refusal: await this.refuse(asked, row.id, 'header_wrong', hidden.message) }
    // Where a number was, there may be a sign now, and a sign is a text
    const problems = checkData(workflow.input, value)
    if (problems.length > 0) return { hides, refusal: await this.refuse(asked, row.id, 'input_wrong', 'The area hides values of this input, and what is left does not fit the workflow any more.', problems.map((one) => ({ ...one, word: 'hidden' }))) }
    return { hides, input: value, content: saysSomething(note) ? note : null, danger }
  }

  /** The request came before, and its run is the answer. */
  private sameAgain(event: TriggerEventRow, inputDigest: InputDigest | null): StartResult {
    if (inputDigest !== null && event.digest !== null && !this.same.is(event.digest, inputDigest.now) && !this.same.is(event.digest, inputDigest.asWritten)) return refused('other_input', 'This Idempotency-Key came with another input before. A new request needs a new one.')
    return { kind: 'started', runId: event.runId, isNew: false }
  }

  // --- Refusals ---------------------------------------------------------------------------------------------------------------------------

  private refuseFiles(asked: Asked, row: ReadyTrigger, problems: readonly FileFieldProblem[]): Promise<StartRefused> {
    return this.refuse(asked, row.id, 'input_wrong', `The files do not fit the workflow "${row.workflow}".`, problems.map(asWrongField))
  }

  /** A person reads the answer. Of a program nobody may read it, so the operators of the area see it too, without a value of the input. */
  private async refuse({ areaId, by, tells }: Pick<Asked, 'areaId' | 'by' | 'tells'>, triggerId: string, reason: StartRefusal, message: string, problems: readonly WrongField[] = []): Promise<StartRefused> {
    if (by.kind !== 'person') {
      const places = [...new Set(problems.map((problem) => (problem.ofFile ? `"${problem.path.join('.')}": ${problem.message.replace(/\.$/, '')}` : placeWithoutNames(problem))))]
      const words = `${message}${places.length > 0 ? ` ${places.slice(0, 10).join('; ')}.` : ''}`
      const trouble: NewTrouble = { code: 'start.refused', about: { trigger: triggerId, reason }, message: `"${triggerId}" could not start a run. ${words}`, at: this.options.clock.now() }
      if (tells) tells(trouble)
      else await this.options.store.inArea(areaId, (tx) => addTrouble(tx, trouble), 'starts.refused')
    }
    return { kind: 'refused', reason, message, ...(problems.length > 0 && { fields: problems.map(({ path, message: words, word }) => ({ field: path.join('.') || 'input', message: words, code: word })) }) }
  }
}

/** For whoever only tries it, the kind of the start does not matter. One by hand comes first. */
function forTrial(all: readonly ReadyTrigger[]): ReadyTrigger[] {
  const best = (one: ReadyTrigger): number => KINDS.indexOf(one.kind)
  return [...Map.groupBy(all, (one) => one.package).values()].map((ones) => ones.toSorted((a, b) => best(a) - best(b))[0]!)
}
const KINDS: ReadonlyArray<ReadyTrigger['kind']> = ['manual', 'api', 'event', 'app', 'schedule']

const WAYS: Record<TriggerKind, string> = { manual: 'by hand', api: 'by a program', event: 'by an event', app: 'by a ready connection', schedule: 'by the clock' }
const NEVER: ReadonlySet<StartRefusal> = new Set<StartRefusal>(['input_wrong', 'no_case_key', 'case_key_hidden', 'content_refused', 'only_thanks'])
/** Of something that has happened: it can start no run, also not later. Every other reason passes. */
export const isRefusedForGood = (reason: StartRefusal): boolean => NEVER.has(reason)
const refused = (reason: StartRefusal, message: string): StartRefused => ({ kind: 'refused', reason, message })
const FILES_WAIT = refused('files_wait', 'Nobody has looked into these files yet, and no run begins before that. Try again in a moment.')
const ONLY_THANKS = refused('only_thanks', 'This says nothing but thanks, and the workflow begins no run with it.')
const GONE = 'No active release has this start any more.'
const NOT_OPEN = 'This start is for operators and builders, and for the roles that its workflow names. You have none of them in this area.'
export const noSuchWorkflow = (workflow: string): StartRefused => refused('no_such_workflow', `No active release of this area has a workflow "${startOf(workflow, 100)}" that can be started.`)
export const noSuchStart = (): StartRefused => refused('no_such_workflow', GONE)

type WrongField = DataProblem & { word: FieldCode; /** Its words hold nothing of the input, so the operators read them as they are. */ ofFile?: true }
const asWrongField = ({ path, code, message }: FileFieldProblem): WrongField => ({ path, message, code: 'wrong_value', word: code, ofFile: true })

/** The fields that the key of the case is made of, as far as they have no value: `${input.customer.id}`. */
function emptyFieldsOf(key: CheckedExpression, input: JsonObject): WrongField[] {
  const paths = [...key.types.keys()].flatMap((reference) => {
    const fields = /^\$\{input\.(.+)\}$/.exec(reference)?.[1]
    return fields === undefined ? [] : [fields.split('.')]
  })
  const valueAt = (path: readonly string[]): unknown => path.reduce<unknown>((value, name) => (value as JsonObject | null | undefined)?.[name], input)
  const isEmpty = (value: unknown): boolean => value === undefined || value === null || (typeof value === 'string' && spelled(value) === '')
  return paths.filter((path) => isEmpty(valueAt(path))).map((path) => ({ path, code: 'missing', word: 'missing', message: 'The key of the case is made of this field.' }))
}

/** The way to a field that the workflow names, and what is wrong with it. A name that the sender made up is not repeated: it can hold anything. */
const PROBLEMS: Record<DataProblem['code'], string> = { missing: 'is missing', wrong_type: 'has another type', wrong_value: 'has a value that is not possible', unknown_field: 'has a field that the workflow does not know' }
const placeWithoutNames = ({ path, code }: DataProblem): string => {
  const known = code === 'unknown_field' ? path.slice(0, -1) : path
  return `${known.length === 0 ? 'The input' : `"${known.join('.')}"`} ${PROBLEMS[code]}`
}

function opened(pkg: AgentPackage, workflow: string): CheckedStart | null {
  try {
    return checkedStart(pkg, workflow)
  } catch (error) {
    if (error instanceof CannotRun) return null
    throw error
  }
}

interface InputDigest {
  /** The same for each order of the names in an object: JSON has none, and some languages write a map in another one each time. */
  now: string
  /** Of the text as it came. So the Runtime wrote it down before 29 December 2026, and a name holds for 30 days. */
  asWritten: string
}
/** `undefined` cannot come over the network, but a caller in this process may forget the input. `files`: what stands in place of the numbers of files. */
function digestOf(input: unknown, files: ReadonlyMap<string, string>): InputDigest {
  const withoutFiles = (value: unknown): unknown => (typeof value === 'string' ? (files.get(value) ?? value) : value)
  const inOrder = (value: unknown): unknown =>
    typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : withoutFiles(value)
  const of = (change: (value: unknown) => unknown): string => sha256(JSON.stringify(input, (_name, value: unknown) => change(value)) ?? '')
  return { now: of(inOrder), asWritten: of(withoutFiles) }
}

/** Who has to have given the files of a start. A run in the name of a person who sends it through a program is still started by that person. */
/** Who hears of a budget: a person of their own one, and a program of that of its key. */
const askerOf = ({ by, accessKey }: Pick<Asked, 'by' | 'accessKey'>): AskerOfBudget => (by.kind === 'person' ? { personId: by.id } : accessKey !== null ? { accessKey } : null)
const giverOf = ({ by, accessKey }: Pick<Asked, 'by' | 'accessKey'>): FileGiver => (by.kind === 'person' ? { kind: 'person', id: by.id } : accessKey !== null ? { kind: 'api', id: accessKey } : { kind: 'event', id: by.id })

/** Each file once, with the first field that names it. */
/** The digests of the files that an input names, by their numbers. */
const digestsIn = ({ found }: GivenFiles): Map<string, string | null> => new Map([...found].map(([id, file]) => [id, sameFile(file)]))

const fileAt = ({ places, found }: GivenFiles, path: readonly (string | number)[]): FileRow | undefined => {
  const place = places.find((one) => JSON.stringify(one.path) === JSON.stringify(path))
  return place && found.get(String(place.id))
}

/** Without those that the case has already: a run of it has begun with them, or they came later. */
const unusedIn = (files: GivenFiles): FileOfField[] => ofRun(files).filter(({ id }) => files.found.get(id)?.runId == null)

const ofRun = ({ places }: GivenFiles): FileOfField[] => [...new Map(places.map((place) => [String(place.id), place] as const).reverse())].map(([id, place]) => ({ id, field: fieldOf(place), ...(place.reading && { reading: place.reading }) }))

/** The input with something else in the places of its files. */
const withFiles = (shape: ObjectData, input: JsonObject, { places, found }: GivenFiles, change: (id: string, file: FileRow) => string): JsonObject =>
  places.length === 0 ? input : (withFilesAs(shape, input, (id) => (typeof id === 'string' && found.has(id) ? change(id, found.get(id)!) : id)) as JsonObject)

/** And back: what the checks of the content left there gives way to the numbers. */
function withNumbers(shape: ObjectData, value: JsonObject, { places }: GivenFiles): JsonObject {
  if (places.length === 0) return value
  const ids = new Map(places.map(({ path, id }) => [JSON.stringify(path), id]))
  return withFilesAs(shape, value, (word, path) => ids.get(JSON.stringify(path)) ?? word) as JsonObject
}

/** What the program of a run begins with. */
export function runStart(from: {
  areaId: string; runId: string; caseId: string; workflow: string; releaseDigest: string; startedBy: RunStart['startedBy']; forPerson: string | null; input: JsonObject; content: ContentNote | null; createdAt: Date; passOn?: PassedOn | null; connections?: RunConnections | null
  repeats?: RepeatOf | null
  happenedAt?: Date | null | undefined
  mailInCopy?: boolean | undefined
  letterBefore?: LetterBefore | null | undefined
}): RunStart {
  const { areaId, runId, caseId, releaseDigest, createdAt, happenedAt, mailInCopy, letterBefore, passOn, connections, repeats, ...rest } = from
  return {
    ...rest, ...(passOn && { passOn }), ...(connections && { connections: keysOf(connections) }), scope: { areaId, runId, caseId, releaseDigest }, startedAt: (repeats?.origin.at ?? createdAt).toISOString(), ...(happenedAt && { happenedAt: happenedAt.toISOString() }), ...(mailInCopy && { mailInCopy }), ...(letterBefore && { letterBefore: { runId: letterBefore.runId, at: letterBefore.at.toISOString() } }), level: 1, parentRunId: null,
    ...(repeats && { begunAt: createdAt.toISOString(), repeats: { runId: repeats.runId, origin: repeats.origin.runId, askedIn: runId, ...(repeats.from && { from: repeats.from }) } }),
  }
}
