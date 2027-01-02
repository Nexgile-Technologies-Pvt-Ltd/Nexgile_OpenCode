/**
 * The rows of a set of made-up test data (OLD-8): for each rule of the plan the rows that meet it, that just miss it and that
 * lie on its limit, for each of its limits and of its exceptions, one that is far from it, and one with an empty field that
 * the rule reads. The rows of other tables fit to them by their ids. What should happen to a row is worked out from its values,
 * not taken from the plan: when a value that the rule needs is empty, nobody knows.
 *
 * The same plan and seed give the same rows on every machine. A row's values depend on its own table, number and column only,
 * so one more column or row changes no other.
 *
 * Pure and browser-safe.
 */
import { Chance } from './chance.ts';
import { dayOfIso, FIRST_DAY, isoOf, LAST_DAY, yearsBefore, yearsBetween } from './days.ts';
import { madeCity, madeEmail, madeIban, madeName, madePhone, madePostcode, madeStreet } from './made-up-values.ts';
import {
  columnOf,
  decimalsOf,
  idColumn,
  isMeasured,
  limitOf,
  numberText,
  PLAN_LIMITS,
  sameName,
  tableOf,
  tableOfCondition,
  unitsOf,
  type PlanColumn,
  type PlanCondition,
  type PlanProblem,
  type PlanRule,
  type PlanTable,
  type TestDataPlan,
} from './plan.ts';

/** A number or a day as a whole number, a text, or null for an empty field. */
type Value = number | string | null;

/** Where the value of a row stands: beside a limit of the rule, or what else it is there for. */
export const CASE_SIDES = ['over', 'at', 'under', 'equal', 'other', 'ordinary', 'empty'] as const;
export type CaseSide = (typeof CASE_SIDES)[number];
/** `then` and `otherwise` of the rule, one of its exceptions, or nobody knows: a value that the rule reads is empty. */
export type CaseOutcome = 'then' | 'otherwise' | 'unless' | 'unknown';

export interface MadeCase {
  /** The rule by its place in the plan. */
  rule: number;
  table: string;
  /** The id of its row. */
  id: string;
  side: CaseSide;
  /** The column whose value it is about; null for an ordinary row. */
  column: string | null;
  /** The value of the rule it stands beside, as the rule has it. */
  limit: string | null;
  /** It is about an exception, by its place among those of the rule. */
  exception: number | null;
  outcome: CaseOutcome;
  /** What should happen, in the words of the rule; null when nobody knows. */
  expected: string | null;
  /** The values that the rule reads, as it counts them: the days, not the date. In the order of its conditions, each once. */
  reads: Array<{ column: string; since: 'days' | 'years' | null; value: string | null }>;
  /** One more of a row that a person wanted more of. */
  isMore: boolean;
}

export interface MadeTable {
  name: string;
  columns: string[];
  /** The place of the id among the columns. */
  id: number;
  /** The tables that a column links to, by its place. */
  links: Array<{ column: number; table: string }>;
  rows: string[][];
}

export interface MadeRows {
  tables: MadeTable[];
  cases: MadeCase[];
}

export class PlanFault extends Error {
  constructor(readonly problem: PlanProblem) {
    super(problem.why);
  }
}

// ── values ──────────────────────────────────────────────────────────────────

/** The usual values of a column, as whole numbers. */
function usualRange(column: PlanColumn, day: number): { from: number; to: number } {
  const read = (value: string | number | undefined) => (value === undefined ? null : column.type === 'date' ? dayOfIso(String(value)) : unitsOf(value, decimalsOf(column)));
  const [from, to] = [read(column.from), read(column.to)];
  const [least, most] = column.type === 'date' ? [yearsBefore(day, 10), day] : [0, 1_000 * 10 ** decimalsOf(column)];
  if (from !== null && to !== null) return { from, to };
  if (from !== null) return { from, to: Math.max(from, most) };
  if (to !== null) return { from: Math.min(to, least), to };
  return { from: least, to: most };
}

/** A condition with its column, ready to be asked. */
interface Atom {
  /** `table.column`, as the values of a case are kept. */
  key: string;
  table: PlanTable;
  column: PlanColumn;
  condition: PlanCondition;
  limit: number | null;
}

function atomOf(plan: TestDataPlan, table: PlanTable, condition: PlanCondition): Atom {
  const of = tableOfCondition(plan, table, condition)!;
  const column = columnOf(of, condition.column)!;
  return { key: keyOf(of, column), table: of, column, condition, limit: limitOf(column, condition) };
}
const keyOf = (table: PlanTable, column: PlanColumn) => `${table.name}\n${column.name}`;

/** Whether the condition holds for a value; null when nobody can tell, because it is empty. */
function holds({ column, condition: { is, since, value: wanted }, limit }: Atom, value: Value, day: number): boolean | null {
  if (is === 'empty') return value === null;
  if (is === 'filled') return value !== null;
  if (value === null) return null;
  if (!isMeasured(column) || typeof value === 'string') return (String(value) === String(wanted)) === (is === 'equal');
  const has = since === 'days' ? day - value : since === 'years' ? yearsBetween(value, day) : value;
  switch (is) {
    case 'over':
      return has > limit!;
    case 'at_least':
      return has >= limit!;
    case 'at_most':
      return has <= limit!;
    case 'under':
      return has < limit!;
    case 'equal':
      return has === limit!;
    case 'not_equal':
      return has !== limit!;
  }
}

/** All of them hold: false when one does not, null when it hangs on an empty value. */
function allHold(atoms: readonly Atom[], values: ReadonlyMap<string, Value>, day: number): boolean | null {
  let known: boolean | null = true;
  for (const atom of atoms) {
    const one = holds(atom, values.get(atom.key) ?? null, day);
    if (one === false) return false;
    if (one === null) known = null;
  }
  return known;
}

interface RuleAtoms {
  when: Atom[];
  unless: Atom[][];
}
interface Outcome {
  outcome: CaseOutcome;
  exception: number | null;
}
function outcomeOf({ when, unless }: RuleAtoms, values: ReadonlyMap<string, Value>, day: number): Outcome {
  const met = allHold(when, values, day);
  if (met === false) return { outcome: 'otherwise', exception: null };
  if (met === null) return { outcome: 'unknown', exception: null };
  for (const [i, group] of unless.entries()) {
    const one = allHold(group, values, day);
    if (one === true) return { outcome: 'unless', exception: i };
    if (one === null) return { outcome: 'unknown', exception: null };
  }
  return { outcome: 'then', exception: null };
}

/** The value that is `measure` as the condition counts it. Of all days with so many years the one beside the limit is taken. */
function valueAt({ column, condition: { since, is }, limit }: Atom, measure: number, day: number): Value | undefined {
  if (measure < 0 && since) return undefined;
  let value = measure;
  if (since === 'days') value = day - measure;
  if (since === 'years') {
    // "over 80" turns at the 81st birthday, "at least 18" at the 18th
    const turns = is === 'over' || is === 'at_most' ? limit! + 1 : limit!;
    value = measure >= turns ? yearsBefore(day, measure) : yearsBefore(day, measure + 1) + 1;
    while (yearsBetween(value, day) < measure) value--;
    while (yearsBetween(value, day) > measure) value++;
  }
  if (column.type === 'date' && (value < FIRST_DAY || value > LAST_DAY)) return undefined;
  return value;
}

/** The values beside a limit, each with its side. */
function besideLimit(atom: Atom, day: number): Array<{ side: CaseSide; value: Value }> {
  const out: Array<{ side: CaseSide; value: Value }> = [];
  const { is, value: wanted } = atom.condition;
  if (is === 'empty' || is === 'filled') {
    const { from, to } = isMeasured(atom.column) ? usualRange(atom.column, day) : { from: 0, to: 0 };
    return [{ side: 'empty', value: null }, { side: 'other', value: isMeasured(atom.column) ? Math.round((from + to) / 2) : (atom.column.values?.[0] ?? 'some text') }];
  }
  if (atom.limit !== null) {
    for (const [side, step] of [['over', 1], ['at', 0], ['under', -1]] as const) {
      const value = valueAt(atom, atom.limit + step, day);
      if (value !== undefined) out.push({ side, value });
    }
    return out;
  }
  out.push({ side: 'equal', value: String(wanted) }, { side: 'other', value: otherText(atom.column, String(wanted)) });
  return out;
}

const otherText = (column: PlanColumn, than: string): string => column.values?.find(v => v !== than) ?? `not ${than}`;

/** The values worth trying for a column, the likeliest first. */
function candidates(atoms: readonly Atom[], day: number, inWhen: ReadonlySet<string>, wantsUsual: boolean): Value[] {
  const { column, key } = atoms[0]!;
  const beside = atoms.flatMap(atom => besideLimit(atom, day).map(({ value }) => ({ value, met: holds(atom, value, day) === true })));
  const met = beside.filter(b => b.met).map(b => b.value);
  const missed = beside.filter(b => !b.met).map(b => b.value);
  const usual: Value[] = [];
  if (isMeasured(column)) {
    const { from, to } = usualRange(column, day);
    const middle = Math.round((from + to) / 2);
    usual.push(...(column.from !== undefined || column.to !== undefined ? [from, middle, to] : [middle, from, to]));
    // far from every limit, for a column whose usual values all meet it
    for (const atom of atoms) if (atom.limit !== null) for (const far of [10, -10, 1_000, -1_000]) {
      const value = valueAt(atom, atom.limit + far * 10 ** decimalsOf(column), day);
      const limit = valueAt(atom, atom.limit, day);
      // no pieces below none, when neither the usual values nor the limit are
      if (typeof value === 'number' && typeof limit === 'number' && value >= Math.min(from, limit) && value <= Math.max(to, limit)) usual.push(value);
    }
  } else usual.push(...(column.values ?? []));
  const isOfWhen = inWhen.has(key);
  // an age that no exception speaks of is one from the middle of life
  if (!isOfWhen && isMeasured(column)) [usual[0], usual[1]] = [usual[1]!, usual[0]!];
  const list = wantsUsual ? [...usual, ...missed, ...met] : isOfWhen ? [...met, ...usual, ...missed] : [...usual, ...missed, ...met];
  return [...new Set(list)];
}

/** More tries than any rule of the limits needs that can hold at all. */
const TRIES = 50_000;

/** The first values for which the rule ends as wanted; `fixed` ones stay. Null: there are none. */
function find(rule: RuleAtoms, options: ReadonlyMap<string, readonly Value[]>, fixed: ReadonlyMap<string, Value>, day: number, wanted: (o: Outcome, values: ReadonlyMap<string, Value>) => boolean): Map<string, Value> | null {
  const keys = [...options.keys()].filter(key => !fixed.has(key));
  const values = new Map<string, Value>(fixed);
  let tries = 0;
  const walk = (at: number): boolean => {
    if (at === keys.length) return tries++ < TRIES && wanted(outcomeOf(rule, values, day), values);
    for (const value of options.get(keys[at]!)!) {
      values.set(keys[at]!, value);
      if (walk(at + 1)) return true;
      if (tries >= TRIES) return false;
    }
    values.delete(keys[at]!);
    return false;
  };
  return walk(0) ? values : null;
}

interface PlannedCase extends Omit<MadeCase, 'id' | 'table' | 'isMore'> {
  values: ReadonlyMap<string, Value>;
}

/** The rows that a rule needs. */
function casesOf(plan: TestDataPlan, rule: PlanRule, index: number, day: number): PlannedCase[] {
  const table = tableOf(plan, rule.table)!;
  const atoms: RuleAtoms = { when: rule.when.map(c => atomOf(plan, table, c)), unless: (rule.unless ?? []).map(u => u.when.map(c => atomOf(plan, table, c))) };
  const all = [...atoms.when, ...atoms.unless.flat()];
  const inWhen = new Set(atoms.when.map(a => a.key));
  const read = new Map(all.map(atom => [`${atom.key}\n${atom.condition.since ?? ''}`, atom]));
  const byKey = new Map<string, Atom[]>();
  for (const atom of all) byKey.set(atom.key, [...(byKey.get(atom.key) ?? []), atom]);
  const options = new Map([...byKey].map(([key, of]) => [key, candidates(of, day, inWhen, false)]));
  const usual = new Map([...byKey].map(([key, of]) => [key, candidates(of, day, inWhen, true)]));

  const out: PlannedCase[] = [];
  const seen = new Set<string>();
  const same = (values: ReadonlyMap<string, Value>) => JSON.stringify([...options.keys()].map(key => values.get(key) ?? null));
  const add = (values: ReadonlyMap<string, Value>, side: CaseSide, atom: Atom | null, exception: number | null) => {
    if (seen.has(same(values))) return;
    seen.add(same(values));
    const { outcome, exception: ends } = outcomeOf(atoms, values, day);
    const expected = outcome === 'then' ? rule.then : outcome === 'otherwise' ? rule.otherwise : outcome === 'unless' ? rule.unless![ends!]!.then : null;
    const reads = [...read.values()].map(({ key, column, condition: { since = null } }) => {
      const value = values.get(key) ?? null;
      const said = typeof value !== 'number' ? value : since === 'days' ? String(day - value) : since === 'years' ? String(yearsBetween(value, day)) : textOf(column, value);
      return { column: column.name, since, value: said };
    });
    out.push({ rule: index, reads, side, column: atom?.column.name ?? null, limit: atom?.condition.value === undefined ? null : String(atom.condition.value), exception, outcome, expected, values });
  };

  const met = find(atoms, options, new Map(), day, o => o.outcome === 'then') ?? find(atoms, options, new Map(), day, o => o.outcome === 'unless');
  if (!met) throw new PlanFault({ at: `rules[${index}].when`, why: 'never', name: rule.text });
  const aroundLimits = (group: readonly Atom[], base: ReadonlyMap<string, Value>, exception: number | null) => {
    for (const atom of group) for (const { side, value } of besideLimit(atom, day)) add(new Map(base).set(atom.key, value), side, atom, exception);
  };
  aroundLimits(atoms.when, met, null);
  for (const [i, group] of atoms.unless.entries()) {
    // as near as it can be to the row that meets the rule
    const kept = new Map([...met].filter(([key]) => !group.some(a => a.key === key)));
    const excepted = find(atoms, options, kept, day, o => o.exception === i) ?? find(atoms, options, new Map(), day, o => o.exception === i);
    if (!excepted) throw new PlanFault({ at: `rules[${index}].unless[${i}].when`, why: 'never', name: rule.text });
    aroundLimits(group, excepted, i);
  }
  const far = find(atoms, usual, new Map(), day, (o, values) => o.outcome === 'otherwise' && !seen.has(same(values)));
  if (far) add(far, 'ordinary', null, null);
  for (const [key, [atom]] of byKey) if (atom!.column.mayBeEmpty) add(new Map(met).set(key, null), 'empty', atom!, atoms.when.some(a => a.key === key) ? null : atoms.unless.findIndex(g => g.some(a => a.key === key)));
  return out;
}

// ── rows ────────────────────────────────────────────────────────────────────

class Rows {
  private readonly tables = new Map<PlanTable, { rows: string[][]; name: string[] }>();
  private count = 0;

  constructor(
    private readonly plan: TestDataPlan,
    private readonly seed: string,
    private readonly day: number,
  ) {
    for (const table of plan.tables) this.tables.set(table, { rows: [], name: [] });
  }

  rowsOf(table: PlanTable): string[][] {
    return this.tables.get(table)!.rows;
  }

  /** Adds a row, and one in each table it links to that `linked` does not name; answers its id. */
  add(table: PlanTable, values: ReadonlyMap<string, Value>, linked: ReadonlyMap<PlanTable, string> = new Map()): string {
    if (++this.count > PLAN_LIMITS.rows) throw new PlanFault({ at: 'tables', why: 'too_many_rows', name: String(PLAN_LIMITS.rows) });
    const number = this.rowsOf(table).length + 1;
    // its place first: a row that it brings along is another table's
    const row: string[] = [];
    this.rowsOf(table).push(row);
    let id = '';
    // several columns that link to one table have the same row of it
    const links = new Map(linked);
    const person = { name: '' };
    for (const column of table.columns) {
      if (column.type === 'id') {
        id = idText(column, table, number);
        row.push(id);
      } else if (column.type === 'link') {
        const to = tableOf(this.plan, column.table!)!;
        if (!links.has(to) && to !== table) links.set(to, this.add(to, values));
        row.push(links.get(to) ?? '');
      } else {
        const key = keyOf(table, column);
        const value = values.has(key) ? values.get(key)! : this.usual(table, column, number, person);
        row.push(value === null ? '' : textOf(column, value));
      }
    }
    return id;
  }

  private usual(table: PlanTable, column: PlanColumn, number: number, person: { name: string }): Value {
    const chance = new Chance(`${this.seed}\n${table.name}\n${column.name}\n${number}`);
    switch (column.type) {
      case 'choice':
        return chance.pick(column.values!);
      case 'text':
        return column.values?.length ? chance.pick(column.values) : `Text ${number}`;
      case 'name':
        return (person.name = madeName(chance));
      case 'email':
        return madeEmail(person.name || madeName(chance), number);
      case 'phone':
        return madePhone(chance);
      case 'street':
        return madeStreet(chance);
      case 'city':
        return madeCity(chance);
      case 'postcode':
        return madePostcode(chance);
      case 'iban':
        return madeIban(chance);
      default: {
        const { from, to } = usualRange(column, this.day);
        return chance.between(from, to);
      }
    }
  }
}

function idText(column: PlanColumn, table: PlanTable, number: number): string {
  const shape = column.shape ?? `${Array.from(table.name).slice(0, 3).join('').toUpperCase()}-000`;
  return /0+/.test(shape) ? shape.replace(/(?<!0)0+(?=[^0]*$)/, zeros => String(number).padStart(zeros.length, '0')) : `${shape}${number}`;
}
const textOf = (column: PlanColumn, value: number | string): string => (typeof value === 'string' ? value : column.type === 'date' ? isoOf(value) : numberText(value, decimalsOf(column)));

/** The tables in an order in which each comes after those it links to. */
function parentsFirst(plan: TestDataPlan): PlanTable[] {
  const out: PlanTable[] = [];
  const walk = (table: PlanTable) => {
    if (out.includes(table)) return;
    for (const column of table.columns) {
      const to = column.type === 'link' ? tableOf(plan, column.table!) : undefined;
      if (to && to !== table) walk(to);
    }
    if (!out.includes(table)) out.push(table);
  };
  plan.tables.forEach(walk);
  return out;
}

/**
 * Makes the rows of a plan that has no problem (`planProblems`). Throws `PlanFault` for a rule that can never hold, for more rows
 * than are allowed, and for more of a row that is not there.
 */
export function makeRows(plan: TestDataPlan, seed: string): MadeRows {
  const day = dayOfIso(plan.day)!;
  const rows = new Rows(plan, seed, day);
  const cases: MadeCase[] = [];
  const valuesOf = new Map<MadeCase, ReadonlyMap<string, Value>>();
  const addCase = (planned: Omit<MadeCase, 'id'>, values: ReadonlyMap<string, Value>) => {
    const made: MadeCase = { ...planned, id: rows.add(tableOf(plan, planned.table)!, values) };
    cases.push(made);
    valuesOf.set(made, values);
  };
  for (const [i, rule] of plan.rules.entries()) for (const { values, ...planned } of casesOf(plan, rule, i, day)) addCase({ ...planned, table: tableOf(plan, rule.table)!.name, isMore: false }, values);
  // after all others, so that no row gets another id
  const first = [...cases];
  for (const [i, more] of (plan.more ?? []).entries()) {
    const like = first.find(c => sameName(c.table, more.table) && c.id === more.id);
    if (!like) throw new PlanFault({ at: `more[${i}].id`, why: 'unknown_row', name: more.id });
    if (!Number.isInteger(more.rows) || more.rows < 1 || more.rows > PLAN_LIMITS.more) throw new PlanFault({ at: `more[${i}].rows`, why: 'range' });
    const { id: _id, ...planned } = like;
    for (let n = 0; n < more.rows; n++) addCase({ ...planned, isMore: true }, valuesOf.get(like)!);
  }

  for (const table of parentsFirst(plan)) {
    if (plan.rules.some(rule => sameName(rule.table, table.name))) continue;
    if (table.each) {
      const parent = tableOf(plan, table.each.table)!;
      const id = parent.columns.indexOf(idColumn(parent)!);
      const chance = new Chance(`${seed}\n${table.name}`);
      for (const row of [...rows.rowsOf(parent)]) {
        const count = chance.between(table.each.from, table.each.to);
        for (let n = 0; n < count; n++) rows.add(table, new Map(), new Map([[parent, row[id]!]]));
      }
    } else if (rows.rowsOf(table).length === 0) for (let n = 0; n < (table.rows ?? 3); n++) rows.add(table, new Map());
  }

  return {
    tables: plan.tables.map(table => ({
      name: table.name,
      columns: table.columns.map(c => c.name),
      id: table.columns.indexOf(idColumn(table)!),
      links: table.columns.flatMap((c, column) => (c.type === 'link' ? [{ column, table: tableOf(plan, c.table!)!.name }] : [])),
      rows: rows.rowsOf(table),
    })),
    cases,
  };
}

/** What a row tests, in English, for a file and for the agent. */
export function caseWords(made: Pick<MadeCase, 'side' | 'column' | 'limit' | 'exception'>): string {
  const of = made.exception === null ? '' : 'the exception: ';
  const about = made.column ?? '';
  switch (made.side) {
    case 'over':
      return `${of}${about} just over ${made.limit}`;
    case 'at':
      return `${of}${about} exactly ${made.limit}`;
    case 'under':
      return `${of}${about} just under ${made.limit}`;
    case 'equal':
      return `${of}${about} is ${made.limit}`;
    case 'other':
      return made.limit === null ? `${of}${about} is filled` : `${of}${about} is not ${made.limit}`;
    case 'empty':
      return `${of}${about} is empty`;
    case 'ordinary':
      return 'an ordinary one';
  }
}
