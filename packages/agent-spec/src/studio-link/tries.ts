/**
 * What a Runtime tells Studio while somebody tries a draft (STU-10), and what the person in Studio says to it. The order is `try` in
 * `index.ts`. All of it is about a made-up case in an area for tests, on test systems: somebody asked for it, so the values are in it.
 */
import { z } from 'zod'
import { JOB_STATES } from '../plans/index.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import { EmailSchema, ID_PATTERN } from '../schema/text.ts'
import { SheetChangeSchema, SheetContentSchema, SheetViewSchema } from '../sheets/schema.ts'
import { PACKAGES_FROM } from '../schema/workbench.ts'
import { ShownBeforeView } from '../shown-before/index.ts'
import { AskedSource, PutTogetherStep } from './asked-source.ts'
import { NamedWayStep } from './way.ts'

/** So many rows of a table are named that decided together. */
export const MOST_ROWS_SAID = 20

export const TRY_LIMITS = {
  /** The input and the output of a step, as JSON. What is longer comes as its beginning. */
  valueBytes: 100 * 1024,
  /** The input and the output of one read or action. */
  toolValueBytes: 16 * 1024,
  /** Reads, actions, models, rules, programs, answers and questions of one step: the newest are told, with the number of those that are left out. */
  perStep: 100,
  /** Steps of one request. */
  steps: 200,
  /** Signs of a sentence of the Runtime. */
  text: 4_000,
  /** What a person may say while a try runs, and wait for. */
  said: 100,
  progressBytes: 8 * 1024 * 1024,
  /** Files of one input or of one answer. */
  files: 50,
  /** Bytes of one of them. */
  fileBytes: 20 * 1024 * 1024,
  /** What a model was given in a chat, as JSON. */
  toldBytes: 512 * 1024,
  /** One version of a sheet beside a chat, as JSON, with the picture that it shows. */
  sheetBytes: 3.5 * 1024 * 1024,
  /** What a person may change by hand in the sheets of a chat between two messages. */
  sheetChanges: 50,
  /** Characters of an answer in a chat. */
  answer: 400_000,
  /** Roles of the person who is played. */
  roles: 20,
} as const
const L = TRY_LIMITS

const Id = z.string().max(100).regex(ID_PATTERN)
const Text = z.string().max(L.text)
const Name = z.string().max(300)
const At = z.iso.datetime()
/** The key of a step in its run: its id, with the item of an `each`, the round of a `repeat`, and `>` before a step of a run that it started. */
const StepKey = z.string().min(1).max(2_000)
const Usd = z.string().regex(/^\d{1,12}(?:\.\d{1,20})?$/)

const Score = z.string().max(40).regex(/^-?\d+(?:\.\d+)?$/)

/**
 * A file in the input of a try or in an answer to it, at the place `path`. Either it is made up, and only its text is said, as in a test (#1691): without
 * `text`, nothing can be read in it. Or somebody handed it in: then `kept` names it, and the Runtime fetches it from Studio.
 */
export const StudioLinkFile = z.object({
  path: z.array(z.union([z.string().max(200), z.int().min(0).max(1_000)])).min(1).max(20),
  name: z.string().min(1).max(300),
  text: z.string().max(PACKAGE_LIMITS.documentText).optional(),
  /** What lies in a made-up archive, as in the file of a test. A Runtime from before #2153 does not know it, and gives the agent a file that nobody can read. */
  files: z.array(z.object({ name: z.string().min(1).max(PACKAGE_LIMITS.title), text: z.string().max(PACKAGE_LIMITS.documentText).optional() })).min(1).max(100).optional(),
  kept: z.object({ id: z.uuid(), bytes: z.int().min(1).max(L.fileBytes), digest: z.string().regex(/^[0-9a-f]{64}$/) }).optional(),
})
export type StudioLinkFile = z.infer<typeof StudioLinkFile>

/** A value to look at. A long one comes as the beginning of its JSON and its size. */
export const TryValue = z.union([z.object({ cut: z.string(), bytes: z.int().min(1) }), z.object({ value: z.unknown() })])
export type TryValue = z.infer<typeof TryValue>
const Problem = z.object({ code: z.string().max(100), message: Text })
/** What a program printed: its beginning, or of its errors the end, and how much it was. */
const Printed = z.object({ text: z.string().max(L.toolValueBytes), bytes: z.int().min(0) })
const Milliseconds = z.int().min(0)

/** `taken_over`: not done in this try, but in the one before it. `pinned`: not done, because its answer is pinned (`pins.ts`). */
export const TRY_STEP_STATES = ['running', 'waiting', 'done', 'failed', 'skipped', 'canceled', 'taken_over', 'pinned'] as const
export type TryStepState = (typeof TRY_STEP_STATES)[number]

const tool = z.object({
  /** Names the request in its run. */
  key: z.string().max(2_000),
  kind: z.enum(['read', 'action']),
  /** As the agent wrote it. A model can ask for a tool that does not exist, under any name: the gateway refuses it, and the person sees it. */
  id: Name,
  input: TryValue,
  state: z.enum(['asked', 'done', 'refused', 'failed', 'unknown']),
  output: TryValue.nullable(),
  problem: Problem.nullable(),
  /** The system was not asked: the answer of this read is pinned. Not there: it was asked. */
  pinned: z.literal(true).optional(),
  /** How long it worked, without the time for which it waited for a person. Only in a chat, and only when it is over. */
  ms: Milliseconds.optional(),
  /** The number of its answer in the record, as `receipt` of a source of a sheet names it. Only in a chat. */
  receipt: z.string().max(100).optional(),
  /** Of a question about tables: how the database was asked. Not there: it was not, or the Runtime is from before #2007. */
  query: z.object({
    system: z.string().max(40),
    /** What ran, with a sign such as `$1` in the place of each value. A long one is only its beginning. */
    sql: z.string().max(L.toolValueBytes),
    /** The first of them, in the order of the signs. */
    values: z.array(Text).max(L.perStep),
    tables: z.array(Id).max(L.perStep),
    /** The numbers with one meaning that it uses. */
    numbers: z.array(Id).max(L.perStep),
    /** The example of a right answer whose query this is, with other values. Not there: it follows none, or the Runtime is from before #2008. */
    example: Id.optional(),
    /** Those of the tables of which the person may see only some rows. Not there: every row of each, or the Runtime is from before #1965. */
    partly: z.array(Id).max(L.perStep).optional(),
    /** The day that was "today" in it. */
    today: z.iso.date(),
    most: z.object({ rows: z.int().min(0), bytes: z.number().min(0).nullable() }),
    /** Null until the answer is there, and where nobody has written it down. */
    ms: Milliseconds.nullable(),
    readBytes: z.number().min(0).nullable(),
    statedBytes: z.number().min(0).nullable(),
    /** Of a question to documents: its steps in one short line, what each of them did, and so many documents that were looked at. Not there: it is SQL, or the Runtime is from before #2160. */
    brief: z.string().max(L.toolValueBytes).optional(),
    way: z.array(NamedWayStep).max(L.perStep).optional(),
    documents: z.int().min(0).optional(),
    /** Of a question over several sources: each of them. `sql` and `values` above then hold those of all of them, one after the other. Not there: one source was asked, or the Runtime is from before #2459. */
    sources: z.array(AskedSource).max(L.perStep).optional(),
    together: PutTogetherStep.nullable().optional(),
    /** What each of the numbers means, in the package of this try. This and the next two are not there of a Runtime from before #1965. */
    meanings: z.array(z.object({ id: Id, about: Text.nullable(), formula: Text, where: Text.nullable() })).max(L.perStep).optional(),
    /** When the answer had come. */
    at: At.optional(),
    /** What the agent was told beside the lines, such as that the database is a copy which can be some minutes behind. */
    notes: z.array(Text).max(L.perStep).optional(),
  }).optional(),
})

/**
 * What the agent of the step "fetch" wants to press on its computer is asked about as `computer:fetch`, and a package that it wants to load on its workbench
 * as `workbench:fetch`. No action of a package has a colon in its name.
 */
const COMPUTER = 'computer:'
const WORKBENCH = 'workbench:'
const isPress = (action: string): boolean => action.startsWith(COMPUTER)
const isLoad = (action: string): boolean => action.startsWith(WORKBENCH)
const stepOrAction = (action: string): string => (isPress(action) ? action.slice(COMPUTER.length) : isLoad(action) ? action.slice(WORKBENCH.length) : action)
const Deed = z.string().max(WORKBENCH.length + 100).refine((action) => Id.safeParse(stepOrAction(action)).success, 'is no action')

/** `input` of such an approval, when it was not cut: what would be pressed, and what stands in the form that would be sent. */
const TryPress = z.object({
  for: z.enum(['send', 'buy', 'delete', 'terms']),
  /** The words on the button. */
  on: z.string(),
  /** A password is never told. */
  fields: z.array(z.object({ name: z.string(), value: z.string() })),
  /** Where it goes, `POST portal.example.com/orders`. Null: nobody knows it before. */
  to: z.string().nullable(),
  /** What the page itself asks, such as "Really?". */
  says: z.array(z.string()),
  address: z.string(),
})
export type TryPress = z.infer<typeof TryPress>

/** `input` of an approval for a package. */
const TryLoad = z.object({ from: z.enum(PACKAGES_FROM), name: z.string(), why: z.string() })
export type TryLoad = z.infer<typeof TryLoad>

/** What a person is asked: whether an action may be done, or a question of the package. */
const asked = z.object({
  id: z.string().max(100),
  /** The role of the package that is asked in an area for real work. */
  role: Name,
  /** Only the person for whom it is done is asked, and nobody else who has the role (`own.only`, or what a business system wants to know from them). */
  own: z.boolean().optional(),
  title: Text,
  until: At,
  state: z.enum(['open', 'given', 'refused', 'answered', 'over', 'withdrawn']),
  about: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('approval'),
      /** An action of the package, `computer:<step>` or `workbench:<step>`. */
      action: Deed,
      /** What would happen, exactly as the action would get it. */
      input: TryValue,
      /** What would come of a yes, as its system says: the finished text, who gets it, who is left out. A Runtime from before #2140 does not say it. */
      shows: ShownBeforeView.optional(),
      amount: z.object({ value: z.string().max(100), currency: z.string().max(10) }).nullable(),
      effect: z.enum(['reversible', 'compensated', 'final']),
      /** The rule or the policy that asks for it, and its condition. */
      askedBy: Name,
      because: Text.nullable(),
      /** How many have said yes, and how many it takes. */
      given: z.int().min(0).max(2),
      needed: z.int().min(1).max(2),
    }),
    /** The form as the package has it: a JSON Schema and what it has no words for (`QuestionFieldDetails` of the Runtime). */
    z.object({ kind: z.literal('question'), text: Text, form: z.record(z.string(), z.unknown()), details: z.record(z.string(), z.unknown()) }),
  ]),
})

const list = <T extends z.ZodType>(entry: T) => z.array(entry).max(L.perStep)

const SheetNumber = z.int().min(1).max(1_000)
export type TrySheetChange = z.infer<typeof SheetChangeSchema>

export const TrySheetsOfPerson = z.object({
  open: z.object({ sheet: SheetNumber, version: SheetNumber, view: SheetViewSchema.optional() }).optional(),
  changes: z.array(z.object({ sheet: SheetNumber, change: SheetChangeSchema })).max(L.sheetChanges).optional(),
})
export type TrySheetsOfPerson = z.infer<typeof TrySheetsOfPerson>

/** A message of a chat with an agent of the draft (#1988). One order for each message and each model that answers it. */
export const TryChat = z.object({
  text: z.string().max(PACKAGE_LIMITS.chatMessage),
  files: z.array(StudioLinkFile.omit({ path: true })).max(PACKAGE_LIMITS.chatFiles).optional(),
  /** The order of the message before this one, of the same chat and the same model. Left out: this is the first one. */
  after: z.uuid().optional(),
  /**
   * Who writes: a made-up person with these roles. One of them has to stand in `open_to` of the agent. What they are called and their address
   * are for a package that says something of the person. Left out: the Runtime makes them up.
   */
  as: z.object({ roles: z.array(Id).min(1).max(L.roles), name: Name.optional(), email: EmailSchema.optional() }),
  /**
   * What the person has done with the sheets of this chat (docs/agents/sheets.md#in-studio). `open`: the one that they look at, and which lines of it. `changes`: what they
   * have changed by hand since the last message, in their order: each becomes the next version, and then the message is answered. A Runtime from before #2176 has no sheets.
   */
  sheets: TrySheetsOfPerson.optional(),
})
export type TryChat = z.infer<typeof TryChat>

/** On what an answer rests: `[source 2]` in its text stands for the one with the number 2. */
const source = z.object({
  number: z.int().min(1),
  title: Name,
  /** `read:get-invoice` */
  tool: Name,
  /** The `key` of the tool of the step that has read it. Null: an answer before this one has. */
  key: z.string().max(2_000).nullable(),
  /** Of a document: where it stands, which version was read, and in which parts of it. */
  document: z.object({ address: z.string().max(2_000), version: Name, places: z.array(Name).max(10) }).nullable(),
})

/** A version of a sheet that this answer has made, or the person by hand just before it, without what stands in it. */
const sheetAbout = z.object({
  sheet: SheetNumber,
  version: SheetNumber,
  /** One of `SHEET_KINDS`, or one that only a newer Runtime knows. */
  kind: z.string().max(40),
  title: Name.nullable(),
  by: z.enum(['agent', 'person']),
  basedOn: SheetNumber.nullable(),
  at: At,
})
export type TrySheetAbout = z.infer<typeof sheetAbout>

/** The answer of a chat, as far as it is written. */
const talk = z.object({
  text: z.string().max(L.answer),
  /** `area`: no model wrote it, because the message can hurt somebody (SAF-4), or because it is nothing for the agent (GRD-5): then `fit` of a step says why. */
  by: z.enum(['agent', 'area']),
  sources: list(source),
  /** From the moment the Runtime had the message until the person could have read the first word, without `waitedMs`. Null: there is none yet. */
  firstWordMs: Milliseconds.nullable(),
  /** How long it waited for what somebody was asked. That time says nothing about the model. */
  waitedMs: Milliseconds,
  /** What stands beside the chat because of it, the newest versions when they are many. Not there: nothing. */
  sheets: list(sheetAbout).optional(),
})
export type TryTalk = z.infer<typeof talk>
export type TrySource = TryTalk['sources'][number]

export const TryStep = z.object({
  key: StepKey,
  /** Of the file. A helper of an agent, and a worker of a plan, has the id of its agent here. */
  id: Name,
  kind: z.string().max(40),
  state: z.enum(TRY_STEP_STATES),
  startedAt: At.nullable(),
  endedAt: At.nullable(),
  input: TryValue.nullable(),
  output: TryValue.nullable(),
  problem: Problem.nullable(),
  costUsd: Usd,
  rules: list(z.object({
    rule: Id,
    by: z.enum(['expressions', 'table', 'person']),
    /** The row of the table that decided, or `otherwise`. */
    row: z.string().max(300).nullable(),
    /** Of a table in which several rows may fit: the first ones of those that did, and how many they are. */
    rows: z.object({ first: z.array(z.string().max(300)).max(MOST_ROWS_SAID), count: z.int().min(0) }).optional(),
    /** Of a table with variants: the id of the one that decided, or null when that was the basis. */
    variant: Id.nullable().optional(),
    output: TryValue,
  })),
  /** How an agent used what it remembers from one case for the next one. A Runtime from before #1773 does not say it. */
  memory: list(z.object({
    does: z.enum(['recall', 'remember']),
    /** Of the entries that it got or wrote, as `3.1`. */
    entries: z.array(z.string().max(30)).max(L.perStep),
    /** Why nothing was kept, or null. */
    refused: z.string().max(40).nullable(),
    input: TryValue,
    output: TryValue,
  })).optional(),
  /** What a model found worth keeping after the answer of an agent. In a try nobody is asked, and nothing of it is kept. A Runtime from before #2081 does not say it. */
  proposed: z.object({
    /** Why nothing was looked for, or could be read. Null: the model answered. */
    without: z.string().max(40).nullable(),
    /** `sentence`: of the case, which says it. `as`: what would become of it, such as `try` or `left_out` with `why`. */
    facts: z.array(z.object({ kind: Name, text: Text, sentence: Text, as: z.string().max(40), why: z.string().max(40).nullable() })).max(10),
  }).optional(),
  /** Whether what came in was something for the agent (GRD-5). Never a word of it: the topics are named as the rules name them. A Runtime from before #2183 does not say it. */
  fit: z.object({
    /** `goes_on`, `part`: the agent worked on what belongs to its topics alone, `held`: it was not asked. */
    became: z.string().max(40),
    /** Null: nothing that looks like a text without sense. `why`: `random`, `repeated`, `broken`, `signs`, `pictures` */
    sense: z.object({ why: z.string().max(40), sure: z.string().max(10) }).nullable(),
    /** Null: no rule names topics. `is`: `talk`, `all`, `part`, `none`, `unknown`. `by`: `program`, `model`, `meaning`. `without`: why the model that judges has not said it. */
    topics: z.object({ is: z.string().max(40), names: z.array(Name).max(40), by: z.string().max(40).nullable(), sure: z.string().max(10).nullable(), without: z.string().max(100).nullable() }).nullable(),
  }).optional(),
  /** Whether a source says each sentence of the newest answer of an agent. A Runtime from before #2037 does not say it. */
  sentences: z.object({
    /** Which answer of the step it is. */
    answer: z.int().min(1),
    claims: z.int().min(0),
    held: z.int().min(0),
    percent: z.int().min(0).max(100),
    least: z.string().max(10),
    /** `enough`, `said`, `again`, `asks`, `let_go`, `taken_out`, `stopped` */
    became: z.string().max(40),
    /** Why no model has compared the meaning. Null: one has, or a program was enough. */
    without: z.string().max(100).nullable(),
    /** So many sentences say that something was done, or that somebody will do it, and so many of these are true. Null: nobody could look. Left out: nobody had to. */
    deeds: z.object({ said: z.int().min(0), held: z.int().min(0) }).nullable().optional(),
    /** So many things were asked for, and so many of them the answer deals with. Null: nobody could look. Left out: nobody had to. */
    asks: z.object({ asked: z.int().min(0), answered: z.int().min(0) }).nullable().optional(),
    /** Each of them: the words of whoever asked, what is meant, `answered`, `put_off` or `left_out`, and the sentences of the answer that deal with it. */
    asked: list(z.object({ quote: Text, says: Name, is: z.string().max(40), by: z.array(Text).max(8) })).optional(),
    lines: list(z.object({
      field: Name, text: Text, is: z.enum(['held', 'none', 'nothing', 'unknown']), missing: z.array(Name).max(20), says: Text,
      /** It says that something was done (`did`), or that somebody is going to do it (`will`). */
      deed: z.string().max(40).optional(),
      by: z.array(z.object({ kind: z.string().max(40), title: Name, tool: Name.nullable(), place: Name, quote: Text, /** Of an action or a step: how it stood, such as `done` or `open`. */ state: z.string().max(40).optional() })).max(8),
    })),
    /** So many more sentences than those in `lines`. */
    more: z.int().min(0),
  }).optional(),
  /** How the lists stood in what a model of the step read, and in its answers (#2172). Never a value of them. A Runtime from before does not say it. */
  lists: z.object({
    /** Each list once: `source` as `read list-invoices`, how many entries it has, and its tokens, as they went out and as JSON. */
    sent: list(z.object({ source: Name, setting: z.string().max(40), form: z.string().max(40), rows: z.int().min(0), tokens: z.int().min(0), asJson: z.int().min(0) })),
    /** What the short form was worth in all calls of the step. `savedUsd` null: a model has no price. */
    saved: z.object({ calls: z.int().min(0), tokens: z.int().min(0), usd: Usd.nullable() }),
    /** Answers that came in the short form, and how many entries they had. `isRead` false: such an answer had a mistake, and the model was asked again. */
    answers: list(z.object({ rows: z.int().min(0), isRead: z.boolean() })),
  }).optional(),
  models: list(z.object({ role: Name, model: z.string().max(2_100).nullable(), inputTokens: z.int().min(0), outputTokens: z.int().min(0), costUsd: Usd.nullable(), failure: z.string().max(100).nullable() })),
  tools: list(tool),
  asks: list(asked),
  /** The programs that ran in a sealed box. A Runtime from before #2073 does not say it. */
  code: list(z.object({
    /** Names the call in its run. */
    key: z.string().max(2_000),
    language: z.string().max(40),
    /** `broke_off`: it came to `limit`. `lost`: its box died. `refused`: it did not run. */
    state: z.enum(['asked', 'done', 'failed', 'broke_off', 'lost', 'refused']),
    limit: z.string().max(40).nullable(),
    refusal: z.string().max(40).nullable(),
    /** What it had at most. Null: it did not run. */
    limits: z.object({ seconds: z.number().min(0), memoryBytes: z.int().min(0) }).nullable(),
    /** For a free place, for its box, and of the program itself. */
    times: z.object({ waitedMs: Milliseconds, startMs: Milliseconds, tookMs: Milliseconds }).nullable(),
    output: Printed,
    errors: Printed,
    /** Of the script of the package, or of what an agent wrote: the line where it failed. Null: its errors do not say it. */
    line: z.int().min(1).nullable(),
    /** What an agent wrote and let run. Null: it is a script of the package. A Runtime from before #2074 does not say it. */
    program: Printed.nullable().optional(),
    /** The files that the program of an agent wrote. A script gives its result in another way. A Runtime from before #2074 does not say it. */
    files: list(z.object({ name: z.string().max(300), bytes: z.int().min(0) })).optional(),
  })).optional(),
  /** The answers of a step that tries until one is good enough, with their scores, in the order in which they were scored. A Runtime from before #2067 does not say it. */
  answers: list(z.object({
    number: z.int().min(1),
    round: z.int().min(1),
    /** As a text: `4.6`. */
    score: Score,
    /** Null: the rule that scored it names no highest one. */
    most: Score.nullable(),
    reason: Text,
    output: TryValue,
  })).optional(),
  /** The newest version of the plan of a step whose agent shares its work out, with what has become of each job. A Runtime from before #2068 does not say it. */
  plan: z.object({
    version: z.int().min(1),
    /** When the first plan was made, and how often it was changed since. */
    madeAt: At,
    changed: z.int().min(0),
    /** Why it is as it is, in the words of the planner. */
    why: Text,
    /** Nobody else begins: the results are put together, or were. */
    isOver: z.boolean(),
    jobs: list(z.object({ id: Name, title: Name, state: z.enum(JOB_STATES), /** That have begun on it so far. */ workers: z.int().min(0) })),
    /** So many more jobs than those in `jobs`. */
    more: z.int().min(0),
  }).optional(),
  /** What the agent of a step does on its computer. The pictures stay with the Runtime: this is the text that the agent itself reads. A Runtime from before #2075 does not say it. */
  computer: z.object({
    /** `asks`: a person has to say yes, to sign in or to enter a code. `taken`: a person works on it with their own hands. `waits`: nobody works on it for another reason. */
    state: z.enum(['works', 'waits', 'asks', 'taken', 'over']),
    /** So long it has worked, without the time in which it waited for a person. With `since`, it works now, and the time goes on from there. */
    workedMs: Milliseconds,
    since: At.nullable(),
    acts: z.int().min(0),
    /** What stands in its browser. Null: nothing yet. `lines`: the last ones of the page. */
    page: z.object({ site: Name, address: Text, title: Name, lines: z.array(Name).max(3) }).nullable(),
    /** The newest act: what it is, on what, why, and how it ended. */
    act: z.object({ does: z.string().max(40), on: Name.nullable(), why: Text.nullable(), end: z.string().max(40) }).nullable(),
    /** Those that it has written, loaded or got. */
    files: list(z.object({ name: Name })),
  }).optional(),
  /** What the agent of a step does on its workbench. A Runtime from before #2153 does not say it. */
  workbench: z.object({
    /** As of `computer`. */
    state: z.enum(['works', 'waits', 'asks', 'taken', 'over']),
    workedMs: Milliseconds,
    since: At.nullable(),
    /** So many commands have begun, and so many may. */
    commands: z.int().min(0),
    most: z.int().min(0),
    /** The newest acts, the last one at the end: a command or a path, how it ended, and the last lines that it printed. */
    acts: list(z.object({ does: z.string().max(40), on: Name.nullable(), end: z.string().max(40), code: z.int().nullable(), lines: z.array(Name).max(3) })),
    /** Those that it has handed out. */
    files: list(z.object({ name: Name })),
  }).optional(),
  /**
   * The files that the step or its agent wrote, the last ones when they are many: a page, a letter, data for a program. They stay with the Runtime, and `run` and `file` name
   * the place in its Console where somebody looks at one. A file with a newer version is there once, as its newest. A Runtime from before #2215 does not say it.
   */
  written: list(z.object({ run: z.string().max(100), file: z.string().max(100), name: Name })).optional(),
  /** The names of the files whose numbers stand in the input or the output, by their number. A Runtime from before #2022 does not say it. */
  files: z.record(z.string().max(100), Name).optional(),
  /** Of the step that answers in a chat. */
  talk: talk.optional(),
  /** How many of `rules`, `memory`, `models`, `tools`, `asks`, `code` and `answers` are left out. */
  leftOut: z.int().min(0),
  /** What it waits for beside people. Somebody who tries a draft can say "go on now". */
  waits: z.discriminatedUnion('for', [
    z.object({ for: z.literal('time') }),
    z.object({ for: z.literal('event'), event: Name, brings: z.record(z.string(), z.unknown()) }),
  ]).nullable(),
})
export type TryStep = z.infer<typeof TryStep>
/**
 * The key of an entry that is no step: `input` is what the model of a chat was given for its last call (`TryToldInput`), after the content checks. So
 * it comes once, and not again with each word of the answer.
 */
export const TRY_TOLD = 'answer@told'
/** What `input` of that entry is, when it was not cut. */
export const TryToldInput = z.object({
  /** The role of the model, and how often one was asked for this answer until now. */
  role: Name,
  call: z.int().min(1),
  instructions: z.string(),
  messages: z.array(z.object({
    by: z.enum(['person', 'agent', 'tool']), text: z.string(),
    /** What the agent asked for in this message, or the tool whose answer this is. */
    tools: z.array(z.object({ name: z.string(), input: z.unknown() })).optional(),
    pictures: z.int().min(1).optional(),
  })),
  tools: z.array(z.object({ name: z.string(), description: z.string(), input: z.unknown() })),
})
export type TryToldInput = z.infer<typeof TryToldInput>
/**
 * The key of another entry that is no step: `output` is one version of a sheet (`TrySheet`). It comes once. What stands in a sheet can be long, so whoever shows a chat
 * leaves these entries out, and asks for one when somebody opens it.
 */
const TRY_SHEET = 'answer@sheet/'
export const trySheetKey = ({ sheet, version }: Pick<TrySheetAbout, 'sheet' | 'version'>): string => `${TRY_SHEET}${sheet}/${version}`
/** Whether it says what a model was told or what stands in a sheet, and nothing of what the agent did. */
export const isBesideSteps = (key: string): boolean => key === TRY_TOLD || key.startsWith(TRY_SHEET)
/** What `output` of that entry is, when it was not cut. `picture`: the bytes of the file that a sheet of the kind `picture` shows, as Base64. */
export const TrySheet = z.object({ content: SheetContentSchema, picture: z.string().optional() })
export type TrySheet = z.infer<typeof TrySheet>
export type TryAsk = TryStep['asks'][number]
/** Whether it is about something that an agent wants to press on its computer. */
export const asksToPress = ({ about }: Pick<TryAsk, 'about'>): boolean => about.kind === 'approval' && isPress(about.action)
/** What the agent wants to press. Null: it is no such question, or it is so long that only its beginning was told. */
export function pressOf(ask: Pick<TryAsk, 'about'>): TryPress | null {
  if (ask.about.kind !== 'approval' || !asksToPress(ask) || 'cut' in ask.about.input) return null
  return TryPress.safeParse(ask.about.input.value).data ?? null
}
/** The package that the agent wants to load. Null: it is no such question, or it is so long that only its beginning was told. */
export function loadOf({ about }: Pick<TryAsk, 'about'>): TryLoad | null {
  if (about.kind !== 'approval' || !isLoad(about.action) || 'cut' in about.input) return null
  return TryLoad.safeParse(about.input.value).data ?? null
}
export type TryMemory = NonNullable<TryStep['memory']>[number]
export type TryProposed = NonNullable<TryStep['proposed']>
export type TryFit = NonNullable<TryStep['fit']>
export type TryLists = NonNullable<TryStep['lists']>
export type TrySentences = NonNullable<TryStep['sentences']>
export type TryComputer = NonNullable<TryStep['computer']>
export type TryWorkbench = NonNullable<TryStep['workbench']>
export type TryPlan = NonNullable<TryStep['plan']>
export type TryTool = TryStep['tools'][number]
export type TryCode = NonNullable<TryStep['code']>[number]
export type TryAnswer = NonNullable<TryStep['answers']>[number]

export const TRY_ENDS = ['done', 'failed', 'overdue', 'canceled'] as const

/** What is new: whole steps, in the order in which they began. A step that comes again takes the place of the one before. */
export const TryProgress = z.object({
  steps: z.array(TryStep).max(L.steps),
  /** What became of what the person said: null, or why it was not taken. */
  said: z.array(z.object({ number: z.int().min(1), problem: Text.nullable() })).max(L.said),
  costUsd: Usd,
})
export type TryProgress = z.infer<typeof TryProgress>

/** The `result` of an answer to the order: how the run ended. */
export const TryResult = z.object({
  state: z.enum(TRY_ENDS),
  output: TryValue.nullable(),
  /** `step`: null when the run failed before its first step, or after its last one. */
  problem: Problem.extend({ step: StepKey.nullable() }).nullable(),
  costUsd: Usd,
  startedAt: At,
  endedAt: At,
})
export type TryResult = z.infer<typeof TryResult>

/** What the person says to a try that runs. It reaches made-up people of the try and no approval of real work. */
export const TrySaid = z.discriminatedUnion('do', [
  /** Whether an action of the try may be done. A no needs a reason. */
  z.object({ do: z.literal('decide'), ask: z.string().max(100), answer: z.enum(['yes', 'no']), reason: z.string().max(2_000).nullable() }),
  /** `files`: those of the form, whose fields are empty in `answer`. */
  z.object({ do: z.literal('answer'), ask: z.string().max(100), answer: z.record(z.string(), z.unknown()), files: z.array(StudioLinkFile).max(L.files).optional() }),
  /** The step waits no more. `brings`: what the event has with it, for a step that waits for one, and `files` those in it. */
  z.object({ do: z.literal('go_on'), step: StepKey, brings: z.record(z.string(), z.unknown()).optional(), files: z.array(StudioLinkFile).max(L.files).optional() }),
])
export type TrySaid = z.infer<typeof TrySaid>
