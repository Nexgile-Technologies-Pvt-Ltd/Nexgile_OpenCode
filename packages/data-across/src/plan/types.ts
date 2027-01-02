/**
 * The plan of a question over several sources (docs/agents/questions-across.md): what each source is asked, in which order, which keys go from one part to the next, and the step that puts
 * the rows together. It is made before anything is asked, and it is plain data: it can be kept beside an answer, shown to people and compared. No model has a say in it, and the same
 * question gives the same plan.
 */
import type { AskableTable, CheckedColumn, CheckedQuestion, RowsSeen } from '@nexgile/agent-spec/asked'
import type { Columns } from '@nexgile/agent-spec/meanings'
import type { KeyReading, Missing } from '@nexgile/agent-spec/schema'

export interface PlanLimits {
  /** The most keys that go from one part to the next one. */
  keys: number
  /** The most rows that all parts give together. */
  rows: number
}
export const PLAN_LIMITS: PlanLimits = { keys: 50_000, rows: 5_000_000 }

/** A table of a part as the map describes it, and the rows of it that whoever asks may see. */
export interface PlanTable extends Pick<AskableTable, 'id' | 'title' | 'place' | 'key' | 'fields' | 'zone'> {
  seen: RowsSeen
}

/** A key that is made of the fields of a row before the parts are put together: the common key of a thing. */
export interface PlanKey {
  /** Its name among the fields of the part. */
  field: string
  of: readonly string[]
  rule: KeyReading
  /** The field with the new number of a row that got one. Where a key stands in it, that is the key of the row. */
  moved?: string
  /** A match of the map knows partners of these rows (`PlanPairs`). Where it knows one, that one's key is the key of the row, whatever stands in its fields. */
  paired?: {
    /** `PlanPairs.id` */
    by: string
    /** The field by which the match names a row. */
    own: string
    /** The name of one more field, behind those of the source: the key of the partner. */
    with: string
  }
}
/** What a match is needed for: its pairs are found before the parts are put together, by whoever runs the plan. */
export interface PlanPairs {
  /** The match and the side: two things can look through one match from both ends. */
  id: string
  match: string
  title: string
  /** On which side of the match the rows stand whose partners are looked for. */
  side: 'from' | 'to'
  partner: {
    title: string
    /** The field with the key of its record, by which the match names it. */
    record: string
    isNumber: boolean
    /** How its common key is made, as in `PlanKey`. */
    of: readonly string[]
    rule: KeyReading
    moved?: string
    /** The part that gives these fields of its records (`isForPairs`). Null: the key of a record is its number too, and none of them can have moved. */
    part: string | null
    /** This part has the records alone that got a new number. Of the others, the key of the record says it. */
    isMovedOnly: boolean
  }
}
/**
 * Which of several rows with one key counts, when the map says it: one that did not move goes before one that did, then the earlier one, and then the one whose own key comes first.
 * Or, of a table that keeps a row for each time (`historyOf`), the row of today.
 */
export interface PlanFirst {
  /** The field with the day or the time. */
  by?: string
  /** The fields with the days between which a row held, and today. A row that holds today goes before the others, and of those the one that began last. */
  now?: { from: string; until: string; day: string }
  then: readonly string[]
}

/** A part waits for the rows of another one, and asks only for what belongs to them. */
export interface KeysFrom {
  /** Whose rows hold the keys. */
  part: string
  /** What is the same on both sides. Of several, the one with the most different values chooses the rows, and the last step looks at all of them. */
  pairs: ReadonlyArray<{
    /** A field of the other part. */
    field: string
    /** The columns in which its values are looked for, as the question of this part names them: `t1.kunnr`. Several only with a rule. */
    columns: readonly string[]
    /** How these columns become the key. Null: the column is compared as it is. */
    rule: KeyReading | null
    /** The column with the new number of a row that got one (`PlanKey.moved`). */
    moved?: string
    /** Rows whose partner a match knows are looked for by this column too: it has the key of their own record. */
    paired?: { by: string; column: string }
  }>
  /** The field of the other part that says which of its rows give a key: those with `GIVES_KEY` in it. The others cannot be in the answer, and they still come, because they say which row of a thing counts. */
  only?: string
  /** The most keys for which this part is asked. */
  atMost: number
  /** With more of them: this part is asked for all of its rows, or nobody gets an answer. */
  tooMany: 'all' | 'refuse'
}

/** What stands in `KeysFrom.only` of a row that gives its key. */
export const GIVES_KEY = '0'

export interface PlanPart {
  /** `p0`, `p1`, … in the order in which the question names them. */
  id: string
  /** The connection that is asked. */
  connection: string
  /** What it is asked about, for a sentence: `Invoice`, `Order line and Order`. */
  title: string
  /** A question to one source, which `writeQuestion` writes for each kind of database. */
  asks: CheckedQuestion
  /** The tables of `asks`, each once. */
  tables: readonly PlanTable[]
  /** Null: it can be asked at once. */
  keys: KeysFrom | null
  /** What its rows hold: the columns of `asks` in their order, and then the keys that are made of them. */
  fields: Columns
  made: readonly PlanKey[]
  /** Of the rows with the same value here only one counts. It is one of `made`: a thing is there once, also when its source has two rows for it. Null: each row counts. */
  once: string | null
  /** With `once`: which row that is, because the map says it. Without it, it is the one that says the most. */
  first?: PlanFirst
  /** Only its first rows are asked for, in the order of the answer. There may be more, and they would change nothing. */
  isFirstLines: boolean
  /** About how many rows it gives. Null: nobody knows how many there are. */
  expected: number | null
  /** It only says which number the partners of a match have (`PlanPairs.partner`), and none of its rows is in the answer. */
  isForPairs?: true
  /** It only says which things of the next part have a row that fits, and none of its rows is in the answer: "the customer with this number", out of millions of which some have got a new one. */
  isForKeys?: true
  /** It is asked only to see which rows have a partner (`Partners`). When its source gives nothing, the answer stays, and it is said that nobody counted them. */
  isExtra?: true
  /** With `isExtra`: only when so many have none that they are counted from the other side too (`InPlaceOf`). Mostly nobody asks it. */
  isIfNeeded?: true
}

/**
 * Rows that should have a partner in another source, such as a claim its customer (#2461). Those without one are not in the answer, or the answer has nothing for them, and nobody would see
 * it: so they are counted beside it.
 */
export interface Partners {
  /** `lost`: a row without a partner is not in the answer. `empty`: it is, and what the partner would say of it is empty. */
  kind: 'lost' | 'empty'
  of: PartnerSide
  partner: PartnerSide
  link?: string
  missing: Required<Missing>
  /** The places in `also` of how many rows there are, and of how many of them have no partner with their different keys. Null: nobody counts them. */
  counts: { all: number; without: number; /** And how many rows have no key at all. */ unnamed?: number } | null
  /** Why not. `rights`: whoever asks may see only some of the partners. `too_large`: for this alone too much would be read. `not_possible`: a row counts here only together with others. */
  notCounted?: 'rights' | 'too_large' | 'not_possible'
  /** Parts that are asked for this alone. Without one of them nothing was counted. */
  extra: readonly string[]
  /** The part with the keys of the partners. */
  by?: string
}
/**
 * Another count for one of the `partners`, where that one looks at those that were chosen: "claims of customers with a contract" counts the customers with a contract whom Support does not know,
 * and most of them never had a claim. This one counts the claims whose customer the CRM does not know. What is missing is without a partner on both sides, so it is never more than the fewer of them.
 */
export interface InPlaceOf {
  /** The place in `partners`. */
  of: number
  partners: Partners
  /** The questions that its `counts` name, about its `extra` parts alone. None, where whoever asks sees only some rows there. */
  also: readonly CheckedQuestion[]
}
export interface PartnerSide {
  connection: string
  /** The object there. */
  object: string
  /** What people call it: that of the thing of which it is a part. */
  title: string
}

export interface Plan {
  parts: readonly PlanPart[]
  /** The ids of the parts that are asked at the same time, one step after the other. */
  steps: ReadonlyArray<readonly string[]>
  /** A row of `part` counts only when `other` has one with the same value: a thing is there whole or not at all. They are looked at in this order, before the rows are put together. */
  needs: ReadonlyArray<{ part: string; field: string; other: { part: string; field: string } }>
  /** Puts the rows together. Its tables are the parts. Null: there is one part, and what its source says is the answer. */
  last: CheckedQuestion | null
  /** Further questions about the same rows, for `partners`. */
  also?: readonly CheckedQuestion[]
  partners?: readonly Partners[]
  instead?: readonly InPlaceOf[]
  /** Of the answer, as the question has them. */
  columns: readonly CheckedColumn[]
  limits: PlanLimits
  /** The matches whose pairs it takes. None: not there. */
  pairs?: readonly PlanPairs[]
  /** For whoever reads the answer, and for the model. */
  notes: readonly string[]
}

export interface ToPlan {
  /** As `checkQuestion` gives it. */
  question: CheckedQuestion
  /** What it was held against. Each table has `seen`: nobody asks for everybody. */
  tables: readonly AskableTable[]
  /** About how many rows an object has, as its source or the last look at it says. Null: nobody knows. */
  rowsOf?: (object: string) => number | null
  /** Of how many rows of an object it was counted that they fit this question. Where one table alone is asked for them, it begins, and so many keys go on. */
  fits?: ReadonlyMap<string, number>
  /** Whether it is known that no two rows of an object have the same key as the part of a thing. Then its source can add up and choose the first lines itself. Without it, only a key that is made by no rule is taken as one. */
  isOnce?: (object: string) => boolean
  /** Whether the database of a connection can choose the rows of one table by those of another one in the same question (`EXISTS`). One of documents cannot, and then the two are asked one after the other. Without it all of them can. */
  canChoose?: (connection: string) => boolean
  /** Count the rows that have no partner in another source, with at most so many parts more. Without it nobody counts them. */
  partners?: { extraParts: number }
  limits?: Partial<PlanLimits>
}

/** `no_rights`: nobody said which rows of a source the one who asks may see. */
export type PlanWhy = 'too_many_rows' | 'not_possible' | 'no_rights'
export type PlanResult =
  | { ok: true; plan: Plan }
  /** `message`: why, and what would work. It holds no value of a row. */
  | { ok: false; why: PlanWhy; message: string }

export class NoPlan extends Error {
  override name = 'NoPlan'
  constructor(readonly why: PlanWhy, message: string) {
    super(message)
  }
}
