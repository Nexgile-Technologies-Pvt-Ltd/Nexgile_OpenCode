/**
 * The plan of a set of made-up test data (OLD-8, docs/specs/test-data.md): its tables with their columns, and the rules that
 * the rows are for. The agent or a person writes it; `makeRows` (made-up.ts) makes the rows from it, without a model.
 *
 * A rule says when something happens, unless something else holds: "a policy that was unpaid for more than 60 days ends, unless
 * the customer is older than 80". Its conditions name columns of the table that the rule is about, or of a table that this one
 * links to. Days since a date, and full years since one, are counted up to the plan's `day`.
 *
 * Pure and browser-safe.
 */
import { dayOfIso } from './days.ts';

export const PLAN_COLUMN_TYPES = ['id', 'link', 'whole', 'decimal', 'date', 'choice', 'text', 'name', 'email', 'phone', 'street', 'city', 'postcode', 'iban'] as const;
export type PlanColumnType = (typeof PLAN_COLUMN_TYPES)[number];

export interface PlanColumn {
  name: string;
  type: PlanColumnType;
  /** Of an `id`: `P-000` gives P-001, P-002 and so on. */
  shape?: string | undefined;
  /** Of a `link`: the table whose id it holds. */
  table?: string | undefined;
  /** Of `whole`, `decimal` and `date` (`2020-01-31`): the usual values, both ends included. */
  from?: string | number | undefined;
  to?: string | number | undefined;
  /** Of a `decimal`: the digits after the point, 2 without it. */
  decimals?: number | undefined;
  /** Of a `choice`: its values; of a `text`: examples. */
  values?: readonly string[] | undefined;
  /** It is empty in some rows of the real data. */
  mayBeEmpty?: boolean | undefined;
}

export interface PlanTable {
  name: string;
  columns: readonly PlanColumn[];
  /** So many rows for each row of a table that this one links to: 1 to 3 payments for each policy. */
  each?: { table: string; from: number; to: number } | undefined;
  /** Rows of a table that no rule is about and that no other table brings along; 3 without it. */
  rows?: number | undefined;
}

export const PLAN_COMPARISONS = ['over', 'at_least', 'at_most', 'under', 'equal', 'not_equal', 'empty', 'filled'] as const;
export type PlanComparison = (typeof PLAN_COMPARISONS)[number];

export interface PlanCondition {
  /** The table that the rule's table links to, when the column is there. */
  table?: string | undefined;
  column: string;
  /** Of a date: what is compared are the days, or the full years, from it to the plan's `day`. */
  since?: 'days' | 'years' | undefined;
  is: PlanComparison;
  value?: string | number | undefined;
}

export interface PlanRule {
  /** The rule as a person reads it. */
  text: string;
  /** Its id in the feature document. */
  ref?: string | undefined;
  /** The table whose rows it is about. */
  table: string;
  /** All of them have to hold. */
  when: readonly PlanCondition[];
  /** What happens then, in a few words: "ends". */
  then: string;
  /** Exceptions, in the order in which they count. */
  unless?: ReadonlyArray<{ when: readonly PlanCondition[]; then: string }> | undefined;
  /** What happens to every other one: "goes on". */
  otherwise: string;
}

export interface TestDataPlan {
  /** The day on which the rows are looked at. */
  day: string;
  tables: readonly PlanTable[];
  rules: readonly PlanRule[];
  /** More rows like the one that has this id, as a person asked for them. */
  more?: ReadonlyArray<{ table: string; id: string; rows: number }> | undefined;
}

export const PLAN_LIMITS = {
  tables: 12,
  columns: 60,
  rules: 50,
  conditions: 8,
  exceptions: 5,
  values: 50,
  nameChars: 60,
  valueChars: 200,
  outcomeChars: 120,
  ruleChars: 1_000,
  perRow: 50,
  rows: 5_000,
  more: 50,
  decimals: 6,
  /** Whole numbers and decimals without their point stay exact below it. */
  number: 1e12,
} as const;

/** What is wrong with a plan, by its place in it (`tables[1].columns[0]`). */
export interface PlanProblem {
  at: string;
  why:
    | 'no_table'
    | 'too_many'
    | 'name'
    | 'name_twice'
    | 'no_id'
    | 'two_ids'
    | 'unknown_table'
    | 'unknown_column'
    | 'not_linked'
    | 'circle'
    | 'range'
    | 'no_values'
    | 'day'
    | 'value'
    | 'comparison'
    | 'no_condition'
    | 'never'
    | 'too_many_rows'
    | 'unknown_row';
  /** The name or value that it is about. */
  name?: string;
}

const L = PLAN_LIMITS;
export const sameName = (a: string, b: string): boolean => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();
export const tableOf = (plan: Pick<TestDataPlan, 'tables'>, name: string): PlanTable | undefined => plan.tables.find(t => sameName(t.name, name));
export const columnOf = (table: PlanTable, name: string): PlanColumn | undefined => table.columns.find(c => sameName(c.name, name));
export const idColumn = (table: PlanTable): PlanColumn | undefined => table.columns.find(c => c.type === 'id');
export const decimalsOf = (column: PlanColumn): number => (column.type === 'decimal' ? (column.decimals ?? 2) : 0);

/** A number as whole units of its last digit (`12.5` with 2 decimals is 1250), or null for one with more digits, or none. */
export function unitsOf(value: string | number | undefined, decimals: number): number | null {
  const text = typeof value === 'number' ? (Number.isFinite(value) ? value.toFixed(Math.max(decimals, L.decimals)).replace(/\.?0+$/, '') : '') : (value ?? '').trim();
  const parts = /^([-+−])?(\d{1,15})(?:\.(\d+))?$/.exec(text);
  if (!parts) return null;
  const rest = (parts[3] ?? '').replace(/0+$/, '');
  if (rest.length > decimals) return null;
  const units = Number(parts[2]! + rest.padEnd(decimals, '0'));
  return units > L.number ? null : parts[1] === '-' || parts[1] === '−' ? 0 - units : units;
}

/** `1250` with 2 decimals is `12.50`. */
export function numberText(units: number, decimals: number): string {
  if (decimals === 0) return String(units);
  const digits = String(Math.abs(units)).padStart(decimals + 1, '0');
  return `${units < 0 ? '-' : ''}${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}

const isNumber = (column: PlanColumn) => column.type === 'whole' || column.type === 'decimal';
/** What a condition compares, as a whole number: a number, a day, or the days or years since one. Null: it is no number, or no such value. */
export function limitOf(column: PlanColumn, condition: PlanCondition): number | null {
  if (isNumber(column)) return condition.since ? null : unitsOf(condition.value, decimalsOf(column));
  if (column.type !== 'date') return null;
  return condition.since ? unitsOf(condition.value, 0) : dayOfIso(String(condition.value ?? ''));
}
/** Whether a condition compares by more and less. */
export const isMeasured = (column: PlanColumn): boolean => isNumber(column) || column.type === 'date';

/** Every problem of a plan, in its order; none for one that rows can be made from (but a rule that never holds: made-up.ts). */
export function planProblems(plan: TestDataPlan): PlanProblem[] {
  const out: PlanProblem[] = [];
  const say = (at: string, why: PlanProblem['why'], name?: string) => out.push({ at, why, ...(name === undefined ? {} : { name }) });
  const named = (at: string, name: string, before: readonly { name: string }[]) => {
    if (name.trim() === '' || name !== name.trim() || Array.from(name).length > L.nameChars || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)) say(at, 'name', name);
    else if (before.some(b => sameName(b.name, name))) say(at, 'name_twice', name);
  };
  if (dayOfIso(plan.day) === null) say('day', 'day', plan.day);
  if (plan.tables.length === 0) say('tables', 'no_table');
  if (plan.tables.length > L.tables) say('tables', 'too_many');
  if (plan.rules.length > L.rules) say('rules', 'too_many');

  for (const [t, table] of plan.tables.entries()) {
    const at = `tables[${t}]`;
    named(`${at}.name`, table.name, plan.tables.slice(0, t));
    if (table.columns.length > L.columns) say(`${at}.columns`, 'too_many');
    const ids = table.columns.filter(c => c.type === 'id').length;
    if (ids !== 1) say(`${at}.columns`, ids === 0 ? 'no_id' : 'two_ids', table.name);
    for (const [c, column] of table.columns.entries()) columnProblems(plan, table, column, `${at}.columns[${c}]`, say, () => named(`${at}.columns[${c}].name`, column.name, table.columns.slice(0, c)));
    if (table.each) {
      const parent = tableOf(plan, table.each.table);
      if (!parent) say(`${at}.each.table`, 'unknown_table', table.each.table);
      else if (!table.columns.some(c => c.type === 'link' && c.table !== undefined && sameName(c.table, table.each!.table))) say(`${at}.each.table`, 'not_linked', table.each.table);
      const { from, to } = table.each;
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > L.perRow) say(`${at}.each`, 'range');
    }
    if (table.rows !== undefined && (!Number.isInteger(table.rows) || table.rows < 0 || table.rows > L.rows)) say(`${at}.rows`, 'range');
  }
  if (out.length === 0) for (const name of circles(plan)) say('tables', 'circle', name);

  for (const [r, rule] of plan.rules.entries()) {
    const at = `rules[${r}]`;
    const table = tableOf(plan, rule.table);
    if (!table) {
      say(`${at}.table`, 'unknown_table', rule.table);
      continue;
    }
    if (rule.when.length === 0) say(`${at}.when`, 'no_condition');
    if ((rule.unless?.length ?? 0) > L.exceptions) say(`${at}.unless`, 'too_many');
    const groups = [{ at: `${at}.when`, when: rule.when }, ...(rule.unless ?? []).map((u, i) => ({ at: `${at}.unless[${i}].when`, when: u.when }))];
    for (const group of groups) {
      if (group.when.length > L.conditions) say(group.at, 'too_many');
      if (group.when.length === 0 && group.at !== `${at}.when`) say(group.at, 'no_condition');
      for (const [i, condition] of group.when.entries()) conditionProblem(plan, table, condition, `${group.at}[${i}]`, say);
    }
  }
  return out;
}

type Say = (at: string, why: PlanProblem['why'], name?: string) => void;

function columnProblems(plan: TestDataPlan, table: PlanTable, column: PlanColumn, at: string, say: Say, named: () => void): void {
  named();
  if (column.type === 'link') {
    if (column.table === undefined || !tableOf(plan, column.table)) say(`${at}.table`, 'unknown_table', column.table ?? '');
  } else if (isMeasured(column)) {
    const decimals = decimalsOf(column);
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > L.decimals) return say(`${at}.decimals`, 'range');
    const read = (value: string | number) => (column.type === 'date' ? dayOfIso(String(value)) : unitsOf(value, decimals));
    const [from, to] = [column.from === undefined ? null : read(column.from), column.to === undefined ? null : read(column.to)];
    if (column.from !== undefined && from === null) say(`${at}.from`, 'value', String(column.from));
    else if (column.to !== undefined && to === null) say(`${at}.to`, 'value', String(column.to));
    else if (from !== null && to !== null && to < from) say(at, 'range', column.name);
  } else if (column.type === 'choice' && !column.values?.length) say(`${at}.values`, 'no_values', column.name);
  if ((column.values?.length ?? 0) > L.values) say(`${at}.values`, 'too_many');
  if (table.columns.length > 0 && column.type === 'id' && column.mayBeEmpty) say(`${at}.mayBeEmpty`, 'value', column.name);
}

/** The columns that a rule of `table` can speak of under `name`: its own table's, or those of one that it links to. */
export function tableOfCondition(plan: TestDataPlan, table: PlanTable, condition: PlanCondition): PlanTable | undefined {
  if (condition.table === undefined || sameName(condition.table, table.name)) return table;
  const linked = tableOf(plan, condition.table);
  return linked && table.columns.some(c => c.type === 'link' && c.table !== undefined && sameName(c.table, linked.name)) ? linked : undefined;
}

function conditionProblem(plan: TestDataPlan, table: PlanTable, condition: PlanCondition, at: string, say: Say): void {
  const of = tableOfCondition(plan, table, condition);
  if (!of) return say(`${at}.table`, tableOf(plan, condition.table!) ? 'not_linked' : 'unknown_table', condition.table!);
  const column = columnOf(of, condition.column);
  if (!column) return say(`${at}.column`, 'unknown_column', condition.column);
  if (column.type === 'id' || column.type === 'link') return say(`${at}.column`, 'comparison', condition.column);
  if (condition.is === 'empty' || condition.is === 'filled') return;
  if (condition.value === undefined || String(condition.value).trim() === '') return say(`${at}.value`, 'value', '');
  if (condition.since && column.type !== 'date') return say(`${at}.since`, 'comparison', condition.column);
  if (isMeasured(column)) {
    const limit = limitOf(column, condition);
    if (limit === null || (condition.since && (limit < 0 || limit > (condition.since === 'years' ? 1_000 : 366_000)))) say(`${at}.value`, 'value', String(condition.value));
  } else if (condition.is !== 'equal' && condition.is !== 'not_equal') say(`${at}.is`, 'comparison', condition.column);
  else if (column.type === 'choice' && !column.values?.some(v => v === String(condition.value))) say(`${at}.value`, 'value', String(condition.value));
}

/** The tables that link to themselves by way of others. One that links to itself (whose boss is whose) is no circle. */
function circles(plan: TestDataPlan): string[] {
  const found: string[] = [];
  const state = new Map<PlanTable, 'open' | 'done'>();
  const walk = (table: PlanTable): void => {
    state.set(table, 'open');
    for (const column of table.columns) {
      const next = column.type === 'link' && column.table !== undefined ? tableOf(plan, column.table) : undefined;
      if (!next || next === table) continue;
      if (state.get(next) === 'open') found.push(next.name);
      else if (!state.has(next)) walk(next);
    }
    state.set(table, 'done');
  };
  for (const table of plan.tables) if (!state.has(table)) walk(table);
  return [...new Set(found)];
}
