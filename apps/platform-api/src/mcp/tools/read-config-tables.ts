/**
 * `read_config_tables` (DBR-2, docs/specs/config-tables.md): tables of the customer's systems whose rows are settings, as an
 * agent reads them. The code says "read the limit from T_LIMITS"; the limit itself is a row that a person exported and
 * imported here. So a rule can say the value, with its table, its row and the day of the export, and name it as its source.
 *
 * - Without `table`: the tables of the project. With it: its rows, all or those that hold some words. `candidates`: which
 *   tables of a connected repository look like settings, each with a `select` that a person can run; the project's agent
 *   machine is asked, and never woken for it.
 * - A table that is a list of feature flags (DBR-5, docs/specs/feature-flags.md) is answered by flag: its state in each
 *   environment, whether the code behind it is live, and the words for its rules. With `candidates` too: where the code of
 *   the repository reads each flag.
 * - A table that is a plan of batch jobs (DBR-6, docs/specs/batch-jobs.md) is answered chain by chain, each job after those
 *   that it waits for; as rows, while the kill switch `specs.job_plans` is off.
 * - Rights: `specs:read` and `specs.project.view`, as the page in the web app. For `candidates` the repository must be one
 *   the person may read (BRN-4).
 * - `feature_disabled`, and not listed, while the kill switch `specs.config_tables` is off.
 * - No name and no value goes into a log line or an audit entry.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import { repositoryNotRead } from '../../specs/agent-jobs/person-scope.ts'
import { connectedCode } from '../../specs/code-uses/machine.ts'
import { candidatesText, rowsShown, tableFacts, tablesShown, tablesText, tableText } from '../../specs/config-tables/agent.ts'
import { askCandidates } from '../../specs/config-tables/ask.ts'
import { jobPlansOn, jobsOf } from '../../specs/config-tables/jobs.ts'
import { jobsShown, jobsText } from '../../specs/config-tables/jobs-agent.ts'
import { flagsShown, flagsText, readsShown, readsText } from '../../specs/config-tables/flags-agent.ts'
import { askFlagReads } from '../../specs/config-tables/flag-reads.ts'
import { flagsNow } from '../../specs/config-tables/flags.ts'
import { CONFIG_TABLES_FLAG } from '../../specs/config-tables/service.ts'
import { rowsPage, tablesNamed, tablesOf, type TableRow } from '../../specs/config-tables/store.ts'
import { McpToolFailure } from '../errors.ts'
import { codeSpan } from './code-span.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { NOT_READ_WHY } from './get-push-changes.ts'
import { authorizeAction, findOne, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'

/** What the tool answers while its switch is off. */
export const CONFIG_TABLES_OFF = 'Configuration tables are turned off for now in this organisation, so their rows cannot be read. When the code reads a value from a table, say which table, and that its value is not known.'

/** `candidates` beside a table that is no list of flags. */
export const notFlagsText = (name: string, kind: TableRow['kind']): string =>
  kind === 'jobs'
    ? `${name} is a plan of batch jobs: name it without candidates for its jobs. Which files the code reads and writes in each job stands in the map of batch jobs, a system design document of the project, when somebody wrote it.`
    : `${name} is a table of settings: name it without candidates for its rows, or ask for candidates without a table.`

export const configTablesToolOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean => deps.app.flags.isEnabled(CONFIG_TABLES_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

/** Names a refusal lists. */
const NAMED = 30
/** The runner's own 20 seconds and the reads around it, below the endpoint's 30 s. */
const TIMEOUT_MS = 28_000

export const readConfigTablesTool = defineSpecsTool(
  'read_config_tables',
  async (deps, input, ctx): Promise<{ result: SpecsMcpToolOutput<'read_config_tables'>; text: string }> => {
    requireScope(ctx, 'project.view')
    const all = await organisationsOf(deps, ctx, input.organisation)
    const orgs = all.filter((o) => configTablesToolOn(deps, ctx, o.id))
    // somebody who is in no organisation here (any more) finds nothing, whatever is switched on
    if (orgs.length === 0 && all.length > 0) throw new McpToolFailure('feature_disabled', CONFIG_TABLES_OFF, { flag: CONFIG_TABLES_FLAG })
    const found = await findOne(deps, ctx, orgs, 'read_config_tables', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
    const { id: projectId, key: project } = found.hit
    const { userId } = ctx.principal
    const from = Number(input.cursor ?? 0)
    const head = { project, url: `${projectUrl(deps, found.org.slug, project)}/config-tables` }

    /** The table that a call names. */
    const named = async (tx: OrgTx): Promise<TableRow> => {
      const all = await tablesOf(tx, projectId)
      const [table, second] = tablesNamed(all, input.table!, input.system)
      if (!table) {
        const names = all.slice(0, NAMED).map((t) => codeSpan(t.name)).join(', ')
        throw new McpToolFailure('not_found', `No table ${codeSpan(input.table!)}${input.system === undefined ? '' : ` of the system ${codeSpan(input.system)}`} was imported in ${project}${names === '' ? '' : ` (imported: ${names}${all.length > NAMED ? ` and ${all.length - NAMED} more` : ''})`}. What stands in it is not known: say so, never guess a value, and ask the person to export and import it (${head.url}). candidates: true gives the statement for it.`)
      }
      if (second) throw new McpToolFailure('invalid_input', `Tables of several systems have the name ${codeSpan(input.table!)}. Name one with system: ${tablesNamed(all, input.table!).slice(0, NAMED).map((t) => codeSpan(t.system ?? '')).join(', ')}.`)
      return table
    }

    if (input.candidates) {
      const list = input.table === undefined ? null : await inOrg(deps, ctx, found.org, 'read_config_tables', async (tx) => (await authorizeAction(deps, tx, ctx.actor, 'project.view', { projectId }), await named(tx)))
      if (list && list.kind !== 'flags') throw new McpToolFailure('invalid_input', notFlagsText(codeSpan(list.name), list.kind))
      const repositories = (await inOrg(deps, ctx, found.org, 'read_config_tables', (tx) => connectedCode(tx, projectId))).filter((r) => !r.removed)
      const repository = input.repository === undefined ? repositories[0] : repositories.find((r) => r.fullName.toLowerCase() === input.repository!.toLowerCase())
      if (!repository) throw new McpToolFailure('not_found', repositories.length === 0 ? `The project ${project} has no connected repository.` : `The repository ${codeSpan(input.repository!)} is not connected to ${project}. Connected: ${repositories.slice(0, NAMED).map((r) => codeSpan(r.fullName)).join(', ')}.`)
      const notRead = await repositoryNotRead({ db: deps.app.db, git: deps.app.git }, { orgId: found.org.id, userId, repositoryId: repository.gitRepositoryId })
      if (notRead) throw new McpToolFailure('forbidden', `The person you work for may not read ${codeSpan(repository.fullName)}: ${NOT_READ_WHY[notRead.reason]}.`)
      if (list) {
        const { reads, next } = readsShown(await askFlagReads(deps.app, { orgId: found.org.id, projectId, userId, tableId: list.id }, repository), from)
        return { result: { ...head, reads, total: list.rowCount, next }, text: readsText(reads, { table: list.name, next, first: from === 0 }) }
      }
      const candidates = await askCandidates(deps.app, { orgId: found.org.id, projectId, userId }, repository)
      const names = candidates.state === 'answered' && candidates.items.some((c) => c.tableId) ? await inOrg(deps, ctx, found.org, 'read_config_tables', (tx) => tablesOf(tx, projectId)) : []
      return { result: { ...head, candidates, total: candidates.state === 'answered' ? candidates.items.length + candidates.more : 0, next: null }, text: candidatesText(candidates, new Map(names.map((t) => [t.id, t.name]))) }
    }

    return inOrg(deps, ctx, found.org, 'read_config_tables', async (tx) => {
      await authorizeAction(deps, tx, ctx.actor, 'project.view', { projectId })
      if (input.table === undefined) {
        const all = await tablesOf(tx, projectId)
        const { tables, next } = tablesShown(all, from)
        return { result: { ...head, tables, total: all.length, next }, text: tablesText(tables, all.length, next) }
      }
      const table = await named(tx)
      if (table.kind === 'flags') {
        const words = input.search?.toLowerCase()
        const all = (await flagsNow(tx, table)).filter((flag) => words === undefined || flag.name.toLowerCase().includes(words))
        const { flags, next } = flagsShown(all, from)
        return { result: { ...head, flags, total: all.length, next }, text: flagsText(tableFacts(table), flags, { total: all.length, next, search: input.search ?? null }) }
      }
      if (table.kind === 'jobs' && jobPlansOn(deps.app.flags, found.org.id, userId)) {
        const search = input.search ?? null
        const { jobs, total, next } = jobsShown(await jobsOf(tx, table), from, search)
        return { result: { ...head, jobs, total, next }, text: jobsText(tableFacts(table), jobs, { total, next, search }) }
      }
      const { rows, total } = await rowsPage(tx, table, input.search ?? '', from, 1_000)
      const { page, next } = rowsShown(rows.map((r) => r.cells), from, total)
      const shown = { ...tableFacts(table), page }
      return { result: { ...head, table: shown, total, next }, text: tableText(shown, { total, next, search: input.search ?? null }) }
    })
  },
  { timeoutMs: TIMEOUT_MS },
)
