/**
 * OLD-7: the described form of what is published of an old system, as its JSON file has it (docs/specs/publish-old-system.md; the
 * JSON Schema beside it is made from this). The other three forms, pages, Excel and PDF, are written from the same content.
 *
 * Another reader's program depends on it: a member that is taken away or means something else asks for a new `version`; one that is
 * added does not.
 */
import { OLD_SPEC_DIFFERENCE_KINDS, OLD_SPEC_DIFFERENCE_STATES, OLD_SPEC_OUTCOMES, OLD_SYSTEM_FILE_RULES, REQUIREMENT_SOURCE_KINDS, RULE_GRADES, RULE_WISH_KINDS, CODE_TODAY_WHYS } from '@nexgile/platform-client'
import { RULE_CERTAINTIES } from '@nexgile/spec-model/rule-certainty'
import { z } from 'zod'

export const DATA_FORMAT = 'nexgile-old-system'
export const DATA_VERSION = 1

/** What the code of a rule is about (OLD-2). */
export const CODE_KINDS = ['business', 'mixed', 'technical'] as const
/** What came of reading a rule beside its code (OLD-3). */
export const CODE_CHECKS = ['agrees', 'decided', 'waits', 'hidden', 'not_checked'] as const

const Count = z.int().min(0)
const At = z.iso.datetime()
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const PersonName = z.string().describe('The name of a person, or "Expert 1" where the project does not name people in files. The same one is the same person in the whole file.')

const Code = z.strictObject({
  repository: z.string(),
  path: z.string(),
  from: z.int().min(1).describe('The first line.'),
  to: z.int().min(1).describe('The last line.'),
  commit: z.string().nullable().describe('The commit at which the lines were read. Null: they were never compared with their file.'),
  url: z.string().nullable(),
  test: z.boolean().describe('The lines are those of a test.'),
})
const Handbook = z.strictObject({
  file: z.string(),
  heading: z.array(z.string()).describe('The headings above the passage, the highest first.'),
  page: z.int().nullable(),
  quote: z.string().nullable().describe('Word for word as the file has it.'),
})

const Rule = z.strictObject({
  id: z.uuid().describe('Stays the same when the words of the rule change.'),
  ref: z.string().nullable().describe('The id that the document shows, for example REQ-BIL-014.'),
  area: z.uuid().describe('`areas[].id`'),
  heading: z.string().nullable(),
  text: z.string(),
  kind: z.enum(CODE_KINDS).nullable().describe('What its code is about. Null: it has none, or that was not sorted.'),
  state: z.enum(RULE_CERTAINTIES).describe('confirmed: by a person. read: from lines of code. concluded: by the agent. observed: on a screen. without_evidence: neither code nor a screen shows it; `sources` says what else it rests on.'),
  reason: z.string().nullable().describe('Of a concluded rule why, of an observed one what was seen.'),
  confirmed: z.strictObject({ by: PersonName.nullable(), at: At }).nullable(),
  checked: z.enum(CODE_CHECKS).nullable().describe('What came of reading the rule beside its code again. agrees: the code says so. decided: a person decided. waits: for a person, who decides, or (`newWords`) accepts other words. hidden: agents may not read the code. Null: it has no code.'),
  newWords: z.literal(true).optional().describe('`text` is not what the check of its code came to. It found new words, which the code bears out or a person chose. They wait in the document, and nobody accepted them yet. Missing: it is not so.'),
  codeToday: z
    .array(
      z.strictObject({
        why: z
          .enum(CODE_TODAY_WHYS)
          .describe('code_is_wrong: a person decided it, and the code was not changed since. undecided: nobody said yet which is right. new_words: the check of the rule beside its code came to other words, and nobody accepted them yet. changed: its lines were changed, and nobody compared them with the rule since.'),
        does: z.string().nullable().describe('What the code does today. Null: it is not written down in a few words. Always null of new_words: words that nobody accepted are not in the file.'),
        right: z.string().nullable().describe('What is right, of a rule that says what the code does and that a person called wrong. Null: the rule says what is right, or nobody decided it.'),
        projectDifferences: z.array(z.int().min(1)).describe('The numbers of the differences between documents and code in the project, on its page Code and documents. They are not `differences[].number`.'),
        openPoint: z.int().min(1).nullable().describe('The number of the open point where it was decided.'),
        at: At.nullable().describe('When it was decided, or when the lines were changed.'),
        work: z.array(z.strictObject({ key: z.string(), title: z.string() })).describe('The cards and bugs that will change the code and are not done.'),
      }),
    )
    .describe('Why the rule is not to be read as what the code does today. Empty: nothing speaks against it.'),
  otherwise: z
    .array(z.strictObject({ by: PersonName.nullable(), at: At, right: z.string().nullable().describe('What is right in their words.'), codeWrong: z.boolean().describe('The rule is what the code does, and the code does it wrong.') }))
    .describe('Who said that the rule is not right as it stands. Empty: nobody, or it was decided since. What is said in a sample stands here once nobody grades it any more.'),
  code: z.array(Code),
  codeRead: z
    .strictObject({ text: z.string().nullable().describe('What the rule said then. Null: that was not kept.'), code: z.array(Code) })
    .nullable()
    .describe('What the rule said when its code was read, and the lines of that code, while it says something else now and none are named for these words: the code may still do what it said then. Null: `code` is for the words it has, or it never had any.'),
  handbook: Handbook.nullable().describe('Where the old handbook says the same.'),
  handbookLeftOut: z.boolean().describe('The handbook says the same in a file that whoever published this may not open.'),
  differences: z.array(z.int().min(1)).describe('`differences[].number`'),
  sources: z
    .array(z.strictObject({ kind: z.enum(REQUIREMENT_SOURCE_KINDS), count: z.int().min(1) }))
    .describe('What else the document names for it, such as a meeting, a file or a decision: of each kind how many. Their words are not in this file; the page of the rule has them, for whoever may read them.'),
  askedBy: z
    .strictObject({
      kind: z.enum(RULE_WISH_KINDS).describe('ticket: of the ticket system. request: an entry of a file of change requests. change: merged work.'),
      name: z.string().describe('What people call it, for example SHP-77.'),
      title: z.string(),
      askedOn: z.string().nullable().describe('YYYY-MM-DD'),
      doneOn: z.string().nullable().describe('YYYY-MM-DD'),
      url: z.string().nullable(),
      fit: Count.nullable().describe('How well it fits, 0 to 100, as it was compared. Null: a person named it, and it was not compared.'),
      kept: z.boolean().describe('A person said that it is the reason. false: it was compared, and nobody looked at it.'),
    })
    .optional()
    .describe('Why the rule is as it is: who asked for it. Absent: nothing was compared, or nobody wrote it down.'),
  tests: z.array(z.strictObject({ key: z.string(), title: z.string() })),
})
export type DataRule = z.output<typeof Rule>

const Difference = z.strictObject({
  number: z.int().min(1),
  kind: z.enum(OLD_SPEC_DIFFERENCE_KINDS),
  state: z.enum(OLD_SPEC_DIFFERENCE_STATES),
  title: z.string().nullable(),
  amount: z.number().nullable().describe('The largest amount of money that is named.'),
  rule: z.uuid().nullable().describe('`rules[].id`. Null: it is about no rule, or about one that is not in this file.'),
  area: z.uuid().nullable(),
  today: z
    .strictObject({
      text: z.string().nullable(),
      code: z.array(Code.omit({ test: true })),
      changed: z.boolean().describe('The rule has other words by now, which are in `rules[].text`: these are the ones that were compared.'),
      other: z.boolean().describe('The code does something else by now than the rule says, or nobody can say that it does not: `rules[].codeToday` of `rule` says why.'),
    })
    .describe('What the documents and the code said when they were compared.'),
  handbook: z.array(Handbook).describe('What the old handbook says. Empty: nothing, or it is left out.'),
  leftOut: z.boolean().describe('The handbook says it in files that whoever published this may not open.'),
  decision: z
    .strictObject({ outcome: z.enum(OLD_SPEC_OUTCOMES), reason: z.string().nullable(), by: PersonName.nullable(), at: At })
    .nullable()
    .describe('What a person decided.'),
  openPoint: z.int().nullable().describe('The number of the open point that asks about it.'),
})
export type DataDifference = z.output<typeof Difference>

const Figure = z.strictObject({
  share: z.number().min(0).max(1).describe('The share of right rules.'),
  from: z.number().min(0).max(1),
  to: z.number().min(0).max(1).describe('from and to: the range that holds the share of all rules in 95 of 100 samples.'),
})
const Sample = z.strictObject({
  number: z.int().min(1),
  drawnAt: At,
  endedAt: At.nullable().describe('Null: rules are still graded, and no single grade is in this file.'),
  seed: z.string().describe('What the draw follows from: with the same rules it gives the same sample again.'),
  population: Count.describe('Business rules with code that it was drawn from.'),
  size: Count.describe('Rules to grade.'),
  graded: Count,
  goal: z.strictObject({ share: z.number(), within: z.number() }),
  figure: Figure.nullable().describe('Null: too few rules are graded to say one.'),
  layers: z.array(z.strictObject({ area: z.string().nullable().describe('Null: small areas together.'), money: z.boolean(), rules: Count, graded: Count, figure: Figure.nullable() })),
  grades: z.array(
    z.strictObject({
      place: z.int().min(1),
      rule: z.uuid().nullable(),
      ref: z.string().nullable(),
      area: z.string(),
      text: z.string().describe('As it was when it was graded.'),
      now: z.enum(['same', 'words', 'code', 'gone']).describe('What became of the rule since: other words, other code, or it is gone.'),
      answers: z.array(z.strictObject({ by: PersonName.nullable(), answer: z.enum(RULE_GRADES), right: z.string().nullable(), at: At, counts: z.boolean().describe('It is the answer that the figure counts.') })),
    }),
  ),
})
export type DataSample = z.output<typeof Sample>

export const OldSystemData = z
  .strictObject({
    format: z.literal(DATA_FORMAT),
    version: z.literal(DATA_VERSION),
    check: Sha256.describe('SHA-256 of this object as JSON without `check` and `madeAt`, its members in the order of their names and without spaces. The same content has the same one.'),
    madeAt: At.describe('When this content was published first.'),
    system: z.strictObject({ id: z.uuid(), name: z.string(), project: z.string().describe('The key of the project.') }),
    choice: z.strictObject({ rules: z.enum(OLD_SYSTEM_FILE_RULES), areas: z.array(z.uuid()).nullable().describe('Null: all.') }),
    people: z.enum(['named', 'numbered']).describe('Whether the project names people in its files; numbered: each is "Expert 1" and so on.'),
    counts: z.strictObject({
      rules: Count.describe('Rules in this file.'),
      all: Count.describe('Rules of the whole system.'),
      states: z.strictObject({ confirmed: Count, read: Count, concluded: Count, observed: Count, without_evidence: Count }).describe('The rules in this file by `state`.'),
      differences: Count,
      leftOut: Count.describe('Passages of the handbook that are left out, because whoever published this may not open their files.'),
    }),
    repositories: z.array(z.strictObject({ name: z.string(), commits: z.array(z.strictObject({ commit: z.string(), places: Count })).describe('The commits at which its lines were read, those of the most places first.') })),
    areas: z.array(z.strictObject({ id: z.uuid(), name: z.string(), title: z.string(), version: z.int(), rules: Count, confirmed: Count, differences: Count })),
    rules: z.array(Rule),
    differences: z.array(Difference),
    sample: Sample.nullable().describe('The newest sample of rules that people graded.'),
  })
  .describe('What an old system does: its rules with their proof, as Nexgile publishes them.')
export type OldSystemData = z.output<typeof OldSystemData>
/** Everything but when it was published first, and its number. */
export type Content = Omit<OldSystemData, 'check' | 'madeAt'>

/** The JSON Schema of the file, as it stands in docs/specs/publish-old-system.schema.json. */
export const dataSchema = (): Record<string, unknown> => z.toJSONSchema(OldSystemData, { target: 'draft-2020-12' }) as Record<string, unknown>
