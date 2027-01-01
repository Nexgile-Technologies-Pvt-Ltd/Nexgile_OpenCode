/** The tests of a package in code: one case, what people answer, what goes wrong on purpose, and what has to be true at the end. */
import type { AgentEntry } from './agent.ts'
import { alikeIn, type AlikeSpec } from './alike.ts'
import { dataOf, type Duration, type FieldSpec, type HoldsOf, type OptionalNames, type PersonNames, type Shape } from './data.ts'
import { DescriptionError, isGroup, makeEntry, needs, only, said, titleOf, type Compiler, type Entry, type EntryPart, type Ref, type Role, type Sha256 } from './entry.ts'
import { conditionText, describing, passedOn, root, touch, type Condition, type FixedOf, type ObjectExpr, type UnknownExpr } from './expr.ts'
import { checkOf, judgedText, type JudgeCheckSpec, type Judged, type JudgeEntry } from './judges.ts'
import { isKept, type Kept } from './kept.ts'
import type { ActionEntry, ReadEntry, RuleEntry } from './map.ts'
import { otherAnswerOf, type OtherAnswerSpec } from './others.ts'
import type { ProtectedInTest } from './protected.ts'
import type { Step, WorkflowEntry } from './workflow.ts'

export const TEST_FIELDS = ['title', 'description', 'workflow', 'agent', 'rule', 'action', 'madeFrom', 'must', 'at', 'person', 'start', 'memory', 'kept', 'input', 'protect', 'variants', 'talk', 'answers', 'events', 'faults', 'recorded', 'others', 'expect'] as const
export const TEST_PARTS = {
  person: ['account', 'roles', 'name', 'email'],
  memory: ['agent', 'about', 'text'],
  kept: ['name', 'workflow', 'key', 'is', 'has'],
  keptAtEnd: ['name', 'workflow', 'key', 'is', 'has', 'hasNot'],
  said: ['says', 'files', 'answer'],
  saidAnswer: ['has', 'hasNot', 'sources', 'rows', 'inOrder', 'judge'],
  answer: ['step', 'by', 'answer', 'value', 'reason', 'after'],
  event: ['step', 'brings', 'after'],
  fault: ['connection', 'fault', 'tool', 'times', 'delay'],
  recorded: ['read', 'action', 'function', 'with', 'gave', 'refused', 'after'],
  expect: ['result', 'state', 'systems', 'actions', 'output', 'kept', 'judge', 'judges', 'alike', 'otherChanges'],
  system: ['read', 'with', 'expect', 'within'],
  action: ['action', 'times', 'with'],
  judge: ['judge', 'check', 'of', 'known', 'goodFrom'],
  otherChange: ['connection', 'place', 'reason'],
  madeFrom: ['digest', 'test'],
  protect: ['at', 'do', 'of', 'way', 'key', 'moreKeys', 'signWith', 'fields', 'layout', 'boundTo'],
  variants: ['in', 'but'],
  inVariant: ['state', 'output'],
} as const

/** What a test can be about, and the folder of each. */
const TESTED = { workflow: 'workflows', agent: 'agents', rule: 'rules', action: 'actions' } as const satisfies Record<string, EntryPart>

type Fixed = string | number | boolean | null | readonly Fixed[] | { readonly [name: string]: Fixed }

/** A file that a person gives in a test: its name with its ending, and the text that an agent reads. A photo or a scan has none. */
export interface GivenFile {
  readonly name: string
  readonly text?: string
  /** In place of a text, what lies in an archive (`.zip`): each with its name and its folders, `prices/north.csv`. Without a text, a file is empty. */
  readonly files?: ReadonlyArray<{ readonly name: string; readonly text?: string }>
}
/** A fixed value for a field of this kind. A workflow, a rule or an action only hands a file on, so any number of one is enough for them. */
type GivenOf<What> = What extends { file: true } ? GivenFile | string : What extends { kind: 'list'; of: infer Item extends FieldSpec } ? readonly GivenOf<HoldsOf<Item>>[] : FixedOf<What>

/** The input of a test: a fixed value for each needed field. Whoever the run works for stands in `person`. */
export type FixedInput<I extends Shape> = { readonly [Name in Exclude<keyof I, OptionalNames<I> | PersonNames<I>>]: GivenOf<HoldsOf<I[Name]>> } & { readonly [Name in Exclude<OptionalNames<I>, PersonNames<I>>]?: GivenOf<HoldsOf<I[Name]>> }

/** One message of a person to an agent, and what its answer has to hold. Without `answer`, any answer will do. */
export interface SaidSpec {
  /** What the person writes. Empty when only a file comes. */
  says: string
  files?: readonly GivenFile[]
  answer?: {
    /** Words that stand in the answer. Large and small letters are the same. */
    has?: readonly string[]
    /** Words that must not stand in it. */
    hasNot?: readonly string[]
    /** What the answer rests on: it names as its source what one of these reads has given. */
    sources?: readonly Ref<ReadEntry>[]
    /** The rows that a question about tables has to give for this answer, each as the list of its values: `[['DE', '300.50'], ['AT', 50]]`. A row may hold more. `[]`: nothing may be found. */
    rows?: readonly (readonly (string | number | boolean | null)[])[]
    /** They have to come in this order too. */
    inOrder?: true
    /** Questions for a model about this answer alone, each to be answered with yes. */
    judge?: readonly string[]
  }
}

interface OfKept {
  /** What is kept, or its name. */
  name: string | Kept
  /** The workflow that keeps it, when it is one that the tested one starts. */
  workflow?: Ref<WorkflowEntry>
  /** Which one, when each key has a value of its own. */
  key?: string
}
/** An entry of a list that a workflow keeps. */
type KeptEntry = string | number

interface TestBase<I extends Shape> {
  /** A short name for people. Without it, the id with spaces. */
  title?: string
  description?: string
  /**
   * Only in a test that the program made (`nexgile-agents tests make`) from the rule or the action it tests: the digest of what that entry
   * said then, and the digest of the test as the program made it. A test by hand has no such field.
   */
  madeFrom?: { digest: Sha256; test: Sha256 }
  /** This test has to pass in every run before a release. True when nothing is written. */
  must?: boolean
  /** What time it is when the test begins, as a moment with its zone. */
  at?: string
  /** The person for whom the run works. Without it, the agents work as themselves. */
  person?: {
    /** The name of their account at the business systems where each person has an account of their own. */
    account: string
    /** Their roles, when a policy asks for them. */
    roles?: readonly Role[]
    /** What they are called, where the package says something of the person: `run.person.name`, `fromPerson` and `knows` of a chat. Without it, the account. */
    name?: string
    /** Their email address, where the package says something of the person. Without it, the account. */
    email?: string
  }
  /** What each business system holds at the start, by the name of its connection. For a database: the rows of each business object that agents may ask about, `{ warehouse: { order: [{ order_no: 'O-1', net: '100.50' }] } }`. */
  start?: { readonly [connection: string]: Fixed }
  /** What agents remember when the test begins. Without it, they remember nothing. `about` is the value of the field that the memory of the agent is about. */
  memory?: readonly { agent: Ref<AgentEntry>; about?: string; text: string }[]
  /** What the workflow has kept from earlier runs when the test begins: `is` with a value, or `has` with entries of a list. Without it, this is the first run. */
  kept?: readonly (OfKept & ({ is: Fixed; has?: undefined } | { has: readonly KeptEntry[]; is?: undefined }))[]
  /**
   * What of the input somebody outside has encrypted or signed before the case begins, one after the other, with keys that are made up for the test:
   * `[{ at: 'file', do: 'encrypt', way: 'openpgp', key: 'salary-pgp', signWith: 'provider-pgp' }]`. So everybody can read what stands in the test.
   */
  protect?: readonly ProtectedInTest[]
  /** What people answer. */
  answers?: readonly {
    /** The step that asks, or the action step that needs an approval. Also one in a workflow that this one starts. */
    step: string | Step<unknown>
    /** In which role the person answers: the one that is asked, or the stand-in, who is asked when the deadline is over. 'outside': somebody outside the company whom the package asks. */
    by?: Role | 'outside'
    /** For an approval. "none": nobody answers. In the role that was asked first and with an answer of the stand-in after it: only this role does not. */
    answer?: 'yes' | 'no' | 'none'
    /** For a question: the filled form. For a file, its name and its text: `{ name: 'letter.pdf', text: 'I send the lamp back.' }`. */
    value?: { readonly [field: string]: Fixed }
    reason?: string
    /** How long the person takes, counted from the moment when they are asked. A stand-in is asked at the deadline. */
    after?: Duration
  }[]
  /** The events for which the workflow waits. One that is not named here does not come: the step fails at its deadline. */
  events?: readonly {
    /** The step that waits. Also one in a workflow that this one starts. */
    step: string | Step<unknown>
    /** What the event brings, as the `output` of the step says it. For a file, its name and its text. */
    brings?: { readonly [field: string]: Fixed }
    /** How long it takes until it comes, counted from the moment when the step begins to wait. Without it, it comes at once. */
    after?: Duration
  }[]
  /** What goes wrong on purpose. */
  faults?: readonly {
    /** The business system that has the fault. */
    connection: string
    fault: 'slow' | 'lost_answer' | 'late' | 'twice' | 'error_500' | 'limit_429' | 'wrong_shape'
    /** Only calls of this read or action. */
    tool?: Ref<ReadEntry | ActionEntry>
    /** For how many calls. 1 when nothing is written. */
    times?: number
    /** For "slow". */
    delay?: Duration
  }[]
  /**
   * What the business systems answered in a real case, in the order in which it happened. The test then reaches no system, and `start` holds
   * documents alone. Exactly one of `read`, `action` and `function` says what was asked, and `refused` stands in place of `gave` when the
   * system said no.
   */
  recorded?: readonly ({
    /** With what it was asked. A field that is not named here may have any value. */
    with?: { readonly [field: string]: Fixed }
    /** What came back. An action whose system answers nothing has none. */
    gave?: Fixed
    /** The system said no. */
    refused?: { code: string; message: string }
    /** It holds only after the test has waited so long, for an answer of a person or for a day. */
    after?: Duration
  } & (
    | { read: Ref<ReadEntry>; action?: undefined; function?: undefined }
    | { action: Ref<ActionEntry>; read?: undefined; function?: undefined }
    /** The name of a function of a worker, which a step `code` called. */
    | { function: string; read?: undefined; action?: undefined }
  ))[]
  /** What flows and agents of other packages answer: `{ of: checkCustomer, gave: { onAccount: false }, takes: '2h' }`. One without an answer here is asked for real, when the test is given its package. */
  others?: readonly OtherAnswerSpec[]
  /** What is true at the end. It is read from the business systems and the ledger, never from what the agent says. */
  expect: {
    /** The result of the "end" step that was reached. */
    result?: string
    /** How the run stands at the end. */
    state?: 'done' | 'failed' | 'overdue' | 'waiting'
    /** What the business systems show. */
    systems?: readonly {
      read: Ref<ReadEntry>
      with?: { readonly [field: string]: Fixed }
      /** What is true. "output" is what the read gave, "input" the input of the test. */
      expect: string | ((values: { input: ObjectExpr<I>; output: UnknownExpr }) => Condition)
      /** How long the system may need to show it. */
      within?: Duration
    }[]
    /** What the ledger holds: how often an action happened. 0: it must not happen. */
    actions?: readonly { action: Ref<ActionEntry>; times: number; with?: { readonly [field: string]: Fixed } }[]
    /** What is true for the output of the workflow or the agent. */
    output?: readonly (string | ((values: { input: ObjectExpr<I>; output: UnknownExpr }) => Condition))[]
    /** What the workflow has kept at the end. `is: null`: nothing is kept. A value that the run has changed and that is not named here is a failure. */
    kept?: readonly (OfKept & ({ is: Fixed; has?: undefined; hasNot?: undefined } | { has?: readonly KeptEntry[]; hasNot?: readonly KeptEntry[]; is?: undefined }))[]
    /** Questions for a model, each to be answered with yes. A test with nothing else gets a warning. */
    judge?: readonly string[]
    /** Judges of this package, and checks by a program, of what an agent wrote. `known` is the right answer, for a judge that compares with it. */
    judges?: readonly ({ judge: Ref<JudgeEntry>; check?: undefined; of?: Judged; known?: string; goodFrom?: number } | { check: JudgeCheckSpec; judge?: undefined; of?: Judged })[]
    /** Groups of people are treated alike: the cases run once more for each group, with made-up people, and what comes out is compared. */
    alike?: AlikeSpec
    /** Changes that are allowed although no expectation names them. */
    otherChanges?: readonly { connection: string; place: string; reason: string }[]
  }
}

interface WithInput<I extends Shape> {
  /** The input of what is tested. For a file, its name and its text: `{ name: 'letter.pdf', text: 'I send the lamp back.' }`. */
  input: FixedInput<I>
  talk?: undefined
}
interface WithTalk {
  /**
   * A person talks with the agent, which has `chat`: their messages, one after the other. The next one goes when the agent has answered. One that
   * says more than its text has files, or what its answer has to hold. In a conversation the agent gets no input. What is expected at the end is
   * about the whole conversation. Without `person`, somebody with the first role of `openTo` writes.
   */
  talk: readonly (string | SaidSpec)[]
  input?: Readonly<Record<string, never>>
}

/**
 * One case for several variants of a decision table: the same input, and what differs. The field that chooses the variant gets a value of each of
 * them. Without it, the input says which variant it is.
 */
export interface InVariants<I extends Shape> {
  /** "all", or a list with the ids of variants. "basis" is the table without its variants. */
  in: 'all' | readonly string[]
  /** What is expected in single variants in place of `expect`, by the id of the variant. */
  but?: {
    readonly [variant: string]: {
      /** "failed": the table gives an error for this variant. */
      state?: 'done' | 'failed'
      output?: readonly (string | ((values: { input: ObjectExpr<I>; output: UnknownExpr }) => Condition))[]
    }
  }
}

/** A test is about one workflow, or about one agent, one rule or one action alone. */
export type TestSpec<I extends Shape> = TestBase<I> &
  (
    | ({ workflow: Ref<WorkflowEntry<I>>; agent?: undefined; rule?: undefined; action?: undefined } & WithInput<I>)
    | ({ agent: Ref<AgentEntry<I, Shape>>; workflow?: undefined; rule?: undefined; action?: undefined } & (WithInput<I> | WithTalk))
    | ({ rule: Ref<RuleEntry<I, Shape>>; workflow?: undefined; agent?: undefined; action?: undefined; variants?: InVariants<I> } & WithInput<I>)
    | ({ action: Ref<ActionEntry<I, Shape>>; workflow?: undefined; agent?: undefined; rule?: undefined } & WithInput<I>)
  )

/**
 * One test of the package: `tests/<id>.yaml`. It is called `testCase`, so that it can stand beside the `test` of a test runner.
 *
 * @example
 * export const largeRefund = testCase('large-refund', {
 *   title: 'Above 500 euros it is booked after a person has agreed', workflow: refund,
 *   start: { ledgerly: { invoices: [{ id: 'inv-1', customerId: 'cus-1', total: '900.00' }] } },
 *   input: { letterId: 'letter-1', letter: 'The sofa (inv-1) arrived broken.' },
 *   answers: [{ step: 'book', by: role('finance-lead'), answer: 'yes', after: '3h' }],
 *   expect: { result: 'booked', actions: [{ action: bookRefund, times: 1, with: { amount: '900.00' } }] },
 * })
 */
export function testCase<const I extends Shape>(id: string, spec: TestSpec<I>): Entry<'tests'> {
  return makeEntry('tests', id, {}, (compiler: Compiler) => {
    if ((spec as { talk?: unknown }).talk === undefined) needs(spec, 'input', 'expect')
    else needs(spec, 'expect')
    only(spec, 'A test', TEST_FIELDS)
    const given = spec as unknown as Record<keyof typeof TESTED, Ref<Entry> | undefined>
    const kinds = (Object.keys(TESTED) as (keyof typeof TESTED)[]).filter((kind) => given[kind] !== undefined)
    if (kinds.length !== 1) throw new DescriptionError(`A test says what is tested: exactly one of "workflow", "agent", "rule" and "action". ${kinds.length === 0 ? 'None is there.' : `Here are ${kinds.map((kind) => `"${kind}"`).join(' and ')}.`}`)
    const kind = kinds[0]!
    const tested = compiler.use(given[kind]!, kind, TESTED[kind]) as Entry & { input?: Shape }
    if (spec.madeFrom !== undefined) {
      if (kind !== 'rule' && kind !== 'action') throw new DescriptionError('"madeFrom" stands only in a test that the program made from a rule or an action. Take it out of a test by hand.')
      only(spec.madeFrom, '"madeFrom"', TEST_PARTS.madeFrom)
    }
    if (spec.person !== undefined) only(spec.person, '"person"', TEST_PARTS.person)
    const input = () => root('input', tested.input ?? {}, `the input of the test "${id}"`)
    if (!isGroup(spec.expect)) throw new DescriptionError('"expect" says what is true at the end: { result: \'booked\', actions: [{ action: bookRefund, times: 1 }] }.')
    only(spec.expect, '"expect"', TEST_PARTS.expect)
    const condition = (value: unknown, where: string, output: unknown, of: string) =>
      typeof value === 'function' ? conditionText(describing(() => (value as (values: object) => unknown)({ input: input(), output: root('output', output as never, of) }), touch), where) : conditionText(value, where)
    const { expect } = spec
    const outputs = (given: readonly unknown[] | undefined, where: string) => given?.map((one, index) => condition(one, `${where}[${index}]`, undefined, `the output of the ${kind} "${tested.id}"`))
    const { variants } = spec as { variants?: InVariants<I> }
    if (variants !== undefined) {
      if (kind !== 'rule') throw new DescriptionError(`Only a decision table has variants. Take "variants" out of the test "${id}", or let it test the rule alone: "rule".`)
      only(variants, '"variants"', TEST_PARTS.variants)
      needs(variants, 'in')
    }
    return said({
      id,
      title: spec.title ?? titleOf(id),
      description: spec.description,
      [kind]: tested.id,
      made_from: spec.madeFrom && { entry: `${kind}:${tested.id}`, digest: spec.madeFrom.digest, test: spec.madeFrom.test },
      must: spec.must,
      at: spec.at,
      person: spec.person && said({ account: spec.person.account, roles: spec.person.roles && [...spec.person.roles], name: spec.person.name, email: spec.person.email }),
      start: spec.start === undefined ? undefined : passedOn(spec.start, 'start'),
      memory: spec.memory?.map((one, index) => {
        only(one, `memory[${index}]`, TEST_PARTS.memory)
        return said({ agent: compiler.use(one.agent, `memory[${index}].agent`, 'agents').id, about: one.about, text: one.text })
      }),
      kept: spec.kept?.map((one, index) => keptIn(compiler, one, `kept[${index}]`, TEST_PARTS.kept)),
      input: passedOn(spec.input ?? {}, 'input'),
      protect: spec.protect?.map((one, index) => {
        only(one, `protect[${index}]`, TEST_PARTS.protect)
        const { at, do: does, of, way, key, moreKeys, signWith, fields, layout, boundTo } = one
        return said({ at, do: does, of, way, key, more_keys: moreKeys, sign_with: signWith, fields, layout, bound_to: boundTo })
      }),
      variants:
        variants &&
        said({
          in: typeof variants.in === 'string' ? variants.in : [...variants.in],
          but:
            variants.but &&
            Object.fromEntries(
              Object.entries(variants.but).map(([variant, one]) => {
                only(one, `What is expected in the variant "${variant}"`, TEST_PARTS.inVariant)
                return [variant, said({ state: one.state, output: outputs(one.output, `variants.but.${variant}.output`) })]
              }),
            ),
        }),
      talk: spec.talk?.map((one, index) => (typeof one === 'string' ? one : saidIn(compiler, one, `talk[${index}]`))),
      answers: spec.answers?.map((answer, index) => {
        only(answer, `answers[${index}]`, TEST_PARTS.answer)
        return said({ step: typeof answer.step === 'string' ? answer.step : answer.step?.id, by: answer.by, answer: answer.answer, value: answer.value === undefined ? undefined : passedOn(answer.value, `answers[${index}].value`), reason: answer.reason, after: answer.after })
      }),
      events: spec.events?.map((event, index) => {
        only(event, `events[${index}]`, TEST_PARTS.event)
        return said({ step: typeof event.step === 'string' ? event.step : event.step?.id, brings: event.brings === undefined ? undefined : passedOn(event.brings, `events[${index}].brings`), after: event.after })
      }),
      faults: spec.faults?.map((fault, index) => {
        only(fault, `faults[${index}]`, TEST_PARTS.fault)
        return said({ connection: fault.connection, fault: fault.fault, tool: fault.tool === undefined ? undefined : compiler.use(fault.tool, `faults[${index}].tool`, 'reads', 'actions').id, times: fault.times, delay: fault.delay })
      }),
      recorded: spec.recorded?.map((one, index) => {
        const where = `recorded[${index}]`
        only(one, where, TEST_PARTS.recorded)
        return said({
          read: one.read === undefined ? undefined : compiler.use(one.read, `${where}.read`, 'reads').id,
          action: one.action === undefined ? undefined : compiler.use(one.action, `${where}.action`, 'actions').id,
          function: one.function,
          with: one.with === undefined ? undefined : passedOn(one.with, `${where}.with`),
          gave: one.gave === undefined ? undefined : passedOn(one.gave, `${where}.gave`),
          refused: one.refused && { code: one.refused.code, message: one.refused.message },
          after: one.after,
        })
      }),
      others: spec.others?.map((one, index) => otherAnswerOf(one, `others[${index}]`)),
      expect: said({
        result: expect.result,
        state: expect.state,
        systems: expect.systems?.map((system, index) => {
          only(system, `expect.systems[${index}]`, TEST_PARTS.system)
          const read = compiler.use(system.read, `expect.systems[${index}].read`, 'reads')
          return said({ read: read.id, with: system.with === undefined ? undefined : passedOn(system.with, `expect.systems[${index}].with`), expect: condition(system.expect, `expect.systems[${index}].expect`, dataOf(read.output), `the output of the read "${read.id}"`), within: system.within })
        }),
        actions: expect.actions?.map((one, index) => {
          only(one, `expect.actions[${index}]`, TEST_PARTS.action)
          return said({ action: compiler.use(one.action, `expect.actions[${index}].action`, 'actions').id, times: one.times, with: one.with === undefined ? undefined : passedOn(one.with, `expect.actions[${index}].with`) })
        }),
        output: outputs(expect.output, 'expect.output'),
        kept: expect.kept?.map((one, index) => keptIn(compiler, one, `expect.kept[${index}]`, TEST_PARTS.keptAtEnd)),
        judge: expect.judge && [...expect.judge],
        judges: expect.judges?.map((one, index) => {
          const where = `expect.judges[${index}]`
          only(one, where, TEST_PARTS.judge)
          const { judge, check, of, known, goodFrom } = one as { judge?: Ref<JudgeEntry>; check?: JudgeCheckSpec; of?: Judged; known?: string; goodFrom?: number }
          return said({ judge: judge === undefined ? undefined : compiler.use(judge, `${where}.judge`, 'judges').id, check: check === undefined ? undefined : checkOf(compiler, check, `${where}.check`), of: judgedText(of, `${where}.of`), known, good_from: goodFrom })
        }),
        alike: expect.alike && alikeIn(compiler, expect.alike, 'expect.alike'),
        other_changes: expect.otherChanges?.map((change, index) => {
          only(change, `expect.otherChanges[${index}]`, TEST_PARTS.otherChange)
          return { ...change }
        }),
      }),
    })
  })
}

/** One message, and what its answer has to hold. */
function saidIn(compiler: Compiler, one: SaidSpec, where: string): unknown {
  only(one, where, TEST_PARTS.said)
  const { says, files, answer } = one
  if (answer !== undefined) only(answer, `${where}.answer`, TEST_PARTS.saidAnswer)
  return said({
    says,
    files: files && passedOn(files, `${where}.files`),
    answer: answer && said({
      has: answer.has && [...answer.has],
      has_not: answer.hasNot && [...answer.hasNot],
      sources: answer.sources?.map((read, index) => `read:${compiler.use(read, `${where}.answer.sources[${index}]`, 'reads').id}`),
      rows: answer.rows?.map((row) => [...row]),
      in_order: answer.inOrder,
      judge: answer.judge && [...answer.judge],
    }),
  })
}

/** A value that a workflow keeps, in a test: what it is, or which entries stand in the list. */
function keptIn(compiler: Compiler, one: OfKept & { is?: Fixed; has?: readonly KeptEntry[]; hasNot?: readonly KeptEntry[] }, where: string, fields: readonly string[]): unknown {
  only(one, where, fields)
  return said({
    name: isKept(one.name) ? one.name.name : one.name,
    workflow: one.workflow === undefined ? undefined : compiler.use(one.workflow, `${where}.workflow`, 'workflows').id,
    key: one.key,
    is: one.is === undefined ? undefined : passedOn(one.is, `${where}.is`),
    has: one.has && [...one.has],
    has_not: one.hasNot && [...one.hasNot],
  })
}
