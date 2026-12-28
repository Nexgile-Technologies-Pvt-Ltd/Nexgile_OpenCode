/**
 * `propose_test_data` (OLD-8): made-up rows for the rules that a person wants to test. The agent writes the plan (tables, columns and
 * rules); our own code makes the rows from it, the ones beside each limit of a rule too, so no row is a model's. What comes out is a
 * draft on the page Test data: nobody but those who write tests sees it, no test can use it, and it goes by itself after 7 days unless
 * a person keeps it.
 *
 * The form of a plan is long, and few answers need it. So it is not in the tool's list of arguments: a call without a plan answers it.
 * Only from an Ask the agent answer (chat-only), in the chat's project, by a person who may write its test cases. A value of a plan
 * that looks like the one of a real person is refused. Kill switch `specs.test_data`, and `specs.tests` with it.
 */
import type { OrgTx } from '@nexgile/db'
import { TestDataPlan, TEST_DATA_LIMITS, TEST_DATA_PLAN_LIMITS } from '@nexgile/platform-client'
import { findInText } from '@nexgile/shared/personal-data'
import { caseWords, type MadeRows, type PlanProblem } from '@nexgile/shared/test-data'
import { ApiError } from '../../http/errors.ts'
import { SpecsForbidden } from '../../specs/authz.ts'
import { mayOnTests } from '../../testing/authz.ts'
import { testDataEnv } from '../../testing/test-data/routes.ts'
import { madeRows } from '../../testing/test-data/rows.ts'
import { createSet, setPlan, TEST_DATA_FLAG } from '../../testing/test-data/service.ts'
import { readSet, type SetRow } from '../../testing/test-data/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { requireTests } from './list-test-cases.ts'
import { authorizeAction, inOrg, projectUrl } from './lookup.ts'
import { turnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

/** What the tool answers while `specs.test_data` is off. */
export const TEST_DATA_OFF = 'Test data is turned off for now in this organisation: put the rows into your answer instead.'
const FORBIDDEN = 'Only people who may write the test cases of this project make test data: put the rows into your answer instead.'
/** Rows whose purpose the answer names; the page has all of them. */
const NAMED_ROWS = 60

export const testDataToolOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean => {
  const of = { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId }
  return deps.app.flags.isEnabled(TEST_DATA_FLAG, of) && deps.app.flags.isEnabled('specs.tests', of)
}

const EXAMPLE: TestDataPlan = {
  day: '2026-12-28',
  tables: [
    { name: 'policies', columns: [{ name: 'policy', type: 'id', shape: 'P-000' }, { name: 'customer', type: 'link', table: 'customers' }, { name: 'unpaid since', type: 'date' }, { name: 'premium', type: 'decimal', from: 10, to: 300 }] },
    { name: 'customers', columns: [{ name: 'customer', type: 'id', shape: 'C-000' }, { name: 'name', type: 'name' }, { name: 'date of birth', type: 'date', from: '1940-01-01', to: '2005-12-31' }] },
  ],
  rules: [
    {
      text: 'A policy that was unpaid for more than 60 days ends, unless the customer is older than 80.',
      ref: 'BR-4117',
      table: 'policies',
      when: [{ column: 'unpaid since', since: 'days', is: 'over', value: 60 }],
      then: 'ends',
      unless: [{ when: [{ table: 'customers', column: 'date of birth', since: 'years', is: 'over', value: 80 }], then: 'a person decides' }],
      otherwise: 'goes on',
    },
  ],
}

export const PLAN_FORM = `Nothing was made yet. This is how a plan is written:
${JSON.stringify(EXAMPLE)}
- day: the day on which the rows are looked at. Limits in days or years count back from it.
- tables: as in the project's data model (the import of its database, its configuration tables, its documents), with only the columns that the rules read and what a person needs to know the row by. Each has one column of the type id; a link holds the id of another table. The other types: whole, decimal (with decimals), date, choice (with values), text (with values as examples), name, email, phone, street, city, postcode, iban. from and to are the usual values; mayBeEmpty allows empty fields. At most ${TEST_DATA_PLAN_LIMITS.tables} tables. each ({"table":"customers","from":1,"to":3}) gives a table so many rows for each row of another one, rows a number of rows more.
- rules: the rule in its own words (text), its id (ref), the table it is about, when (all of them hold), then, unless (its exceptions, in their order) and otherwise, each in a few words. A condition compares a column with over, at_least, at_most, under, equal, not_equal, empty or filled; since (days or years) compares the time since a date; table names a table that the rule's table links to.
Do not write rows: for every rule the service makes one that meets it, one just beside each limit, one exactly at it, and what fits in the other tables. Write a rule as the document has it, and ask the person where it leaves the limit open ("more than" or "at least"). Never put the data of a real person into it. Then call propose_test_data with a name and the plan.`

const WHY: Readonly<Record<PlanProblem['why'], string>> = {
  no_table: 'there is no table',
  too_many: 'there are too many of them',
  name: 'the name is empty, too long or not in one line',
  name_twice: 'the name is there twice',
  no_id: 'the table needs one column of the type id',
  two_ids: 'the table has two columns of the type id',
  unknown_table: 'the plan has no such table',
  unknown_column: 'the table has no such column',
  not_linked: 'the rule is about a table that does not link to this one',
  circle: 'the tables link to each other in a circle',
  range: 'from is more than to, or one of them is no such value',
  no_values: 'a choice needs its values',
  day: 'this is no day between the years 1000 and 9999, written 2026-12-28',
  value: 'the value does not fit the column',
  comparison: 'this column cannot be compared like this',
  no_condition: 'there is no condition',
  never: 'nothing can meet it: its conditions exclude each other',
  too_many_rows: `more than ${TEST_DATA_PLAN_LIMITS.rows} rows would come out`,
  unknown_row: 'there is no such row',
}

/** The plan of a call, or what is wrong with it, in words that the agent can repair it by. */
function planOf(input: Record<string, unknown>): TestDataPlan {
  const read = TestDataPlan.safeParse(input)
  if (!read.success) {
    const wrong = read.error.issues.slice(0, 10).map((i) => `- ${i.path.map((p, n) => (typeof p === 'number' ? `[${p}]` : n === 0 ? String(p) : `.${String(p)}`)).join('') || 'plan'}: ${i.message}`)
    throw new McpToolFailure('invalid_input', `The plan is not in its form; nothing was made.\n${wrong.join('\n')}\nCall propose_test_data without a plan to read the form.`)
  }
  const values = read.data.tables.flatMap((t, i) => t.columns.flatMap((c, j) => (c.values ?? []).map((value, n) => ({ at: `tables[${i}].columns[${j}].values[${n}]`, value }))))
  const real = values.find(({ value }) => findInText(value).length > 0)
  if (real) throw new McpToolFailure('invalid_input', `${real.at} looks like the data of a person; nothing was made. Use the types name, email, phone, street, city, postcode and iban, whose values are made up.`)
  return read.data
}

/** What the tool answers of a draft: its tables, and what each row is there for. */
export function testDataAnswer(set: Pick<SetRow, 'id' | 'name' | 'seed' | 'plan'>, made: MadeRows, url: string) {
  const plan = set.plan as TestDataPlan
  const rules = plan.rules.map((rule, i) => ({ name: rule.ref ?? `Rule ${i + 1}`, cases: made.cases.filter((c) => c.rule === i) }))
  const tables = made.tables.map((t) => ({ name: t.name, rows: t.rows.length }))
  let room = NAMED_ROWS
  const text = [
    `Made as a draft: ${tables.map((t) => `${t.rows} ${t.name}`).join(', ')}. The person looks at the rows and keeps them on ${url}; nobody else sees them before, and no test uses them.`,
    ...rules.flatMap((rule) => {
      const shown = rule.cases.slice(0, room)
      room -= shown.length
      const left = rule.cases.length - shown.length
      return [`${rule.name}:`, ...shown.map((c) => `- ${c.id} (${c.table}): ${caseWords(c)}; ${c.expected ?? 'nobody can say what happens: ask the person'}`), ...(left > 0 ? [`- and ${left} more`] : [])]
    }),
  ]
  return { result: { set: { id: set.id, name: set.name, seed: set.seed!, url }, tables, rules: rules.map((r) => ({ rule: r.name, rows: r.cases.length })) }, text: text.join('\n') }
}

/** What the service refuses, in words for the agent. */
function refusedBy(error: ApiError): McpToolFailure {
  const details = (error.details ?? {}) as { problems?: PlanProblem[]; reason?: string }
  if (error.code === 'invalid_test_data')
    return new McpToolFailure('invalid_input', ['The plan does not hold together; nothing was made.', ...(details.problems ?? []).slice(0, 20).map((p) => `- ${p.at}${p.name === undefined ? '' : ` (${p.name})`}: ${WHY[p.why]}`)].join('\n'))
  if (error.code === 'limit_reached') return new McpToolFailure('limit_reached', `This project has ${TEST_DATA_LIMITS.sets} sets of test data, the most it can have. Tell the person, who can delete one.`)
  return new McpToolFailure('version_conflict', 'A person kept or changed this test data in the meantime: make a new draft instead.')
}

async function draftOf(tx: OrgTx, projectId: string, setId: string): Promise<SetRow> {
  const set = await readSet(tx, setId)
  if (!set || set.projectId !== projectId || set.way !== 'made_up') throw new McpToolFailure('not_found', 'This project has no such made-up test data.')
  return set
}

export const proposeTestDataTool = defineSpecsTool('propose_test_data', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'propose_test_data')
  requireTests(deps, ctx, place.org)
  if (!testDataToolOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', TEST_DATA_OFF, { flag: TEST_DATA_FLAG })
  if (input.plan === undefined) return { result: { set: null, tables: [], rules: [] }, text: PLAN_FORM }
  const plan = planOf(input.plan)
  if (input.set === undefined && input.name === undefined) throw new McpToolFailure('invalid_input', 'name: say what the test data is called.')
  const env = testDataEnv(deps.app)
  return inOrg(deps, ctx, place.org, 'propose_test_data', async (tx) => {
    try {
      await authorizeAction(deps, tx, ctx.actor, 'document.suggest', { projectId: place.projectId })
    } catch (err) {
      if (err instanceof SpecsForbidden) throw new McpToolFailure('forbidden', FORBIDDEN)
      throw err
    }
    if (!(await mayOnTests(tx, ctx.principal.userId, place.projectId, 'tests.write'))) throw new McpToolFailure('forbidden', FORBIDDEN)
    try {
      const draft = input.set === undefined ? null : await draftOf(tx, place.projectId, input.set)
      const set = draft
        ? await setPlan(tx, env, draft.id, { version: draft.version, plan })
        : (await createSet(tx, env, changeActorOf(ctx), place.projectId, { way: 'made_up', name: input.name!, plan, usedBy: 'project' })).set
      const [project] = await tx.named('mcp.propose_test_data.project')<{ key: string }>`select key from spec_projects where id = ${place.projectId} and org_id = ${tx.orgId}`
      return testDataAnswer(set, madeRows(set), `${projectUrl(deps, place.org.slug, project?.key ?? '')}/tests/data/${set.id}`)
    } catch (error) {
      throw error instanceof ApiError ? refusedBy(error) : error
    }
  })
}, { isTried: true })
