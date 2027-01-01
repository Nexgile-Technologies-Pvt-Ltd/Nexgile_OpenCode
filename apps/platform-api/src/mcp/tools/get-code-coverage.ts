/**
 * `get_code_coverage` (BRN-2 step 1): which files of a project's connected repositories its documents' code links
 * cover, as the Design page's Code coverage panel shows it (`projectCoverage`, specs/design-docs/coverage.ts: the same
 * numbers), with the page's address. Needs `specs:read` and a role on the project (`specs.project.view`: Viewers and
 * above), else the project is not found. The reverse engineering skill reads it to scope a run and to write its report.
 *
 * What is not counted is said too, by reason (CIX-1, `leftOut`), with a warning when many files are of a type nothing
 * here reads: a share of the files counted says little about such a repository.
 *
 * RPO-11: a repository's submodules are named, with the reason when their files are not read; a folder of one that is not
 * read counts for nothing here, and is not empty.
 *
 * RPL-4: with `lastChanged` (at most 15 folders or files) it also says when each was last changed, for Get started's list of
 * a product's areas.
 *
 * RUL-2: and how far the rules of its feature documents can be relied on (`rules`), once somebody said anything of them:
 * a run's report takes its numbers from here, so that they are those of the documents and of the project's home.
 * RPO-8: `newCode`, the folders that pushes added and no document links, as the Design page lists them (not those a
 * person left out, nor those of a repository the caller may not read), for the automation Document new code.
 *
 * RPO-7.3: `longRun`, the page of the project's long recovery runs: while one goes on, so that a chat does not write what
 * the run writes, and when many files have no document, so that the skill can offer one. Only to who may plan a run.
 *
 * DBR-8: with `unused`, the code that is probably never used and that a run leaves out (specs/unused-code/agent.ts); not there
 * while the kill switch `specs.unused_code` is off.
 *
 * Folder names come from the repositories (code): the description tells the client to treat them as data, and the
 * text writes each as a code span. While `specs.repo_sync` is off the answer is `paused` with no counts.
 */
import { coveredPercent, type CodeCoverage, type ReleaseCoverageError, type NewCode, type RuleCertaintyCounts, type SpecsRepositoryProvider } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, type SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import { submodulesText } from '@nexgile/shared/codebase-index/submodule-text'
import { ruleCountsText } from '@nexgile/spec-model/rule-certainty'
import { allowedSpecsActions, findLiveProject } from '../../specs/authz.ts'
import { connectedCode, type ConnectedCode } from '../../specs/code-uses/machine.ts'
import { projectCoverage, projectLastChanges, type LastChange } from '../../specs/design-docs/coverage.ts'
import { personScopeCheck } from '../../specs/agent-jobs/person-scope.ts'
import { coverageEnv } from '../../specs/design-docs/routes.ts'
import { markedRules } from '../../specs/feature-rules.ts'
import { NEW_CODE_FLAG } from '../../specs/new-code/store.ts'
import { newCodeView } from '../../specs/new-code/view.ts'
import { RECOVERY_FLAG } from '../../specs/recovery/service.ts'
import { readActiveRun } from '../../specs/recovery/store.ts'
import { HOST_NAMES } from '../../specs/repo-sync/host-error-types.ts'
import { RULE_CERTAINTY_FLAG } from '../../specs/rule-certainty.ts'
import { unusedForAgent, unusedText, type UnusedForAgent } from '../../specs/unused-code/agent.ts'
import { UNUSED_CODE_FLAG } from '../../specs/unused-code/service.ts'
import { codeSpan } from './code-span.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { indexedFiles, indexedPartText } from './indexed-part-text.ts'
import { asTextText, leftOutText } from './left-out-text.ts'
import { findOne, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'

/** Folder lines in the text answer at most (the structured result has every row). */
const TEXT_FOLDERS = 100

/** Why a repository was not counted, in the text answer; `{host}` is its Git host. */
const NOT_COUNTED: Record<ReleaseCoverageError, string> = {
  paused: 'reading it is switched off for the organisation',
  not_supported: 'only repositories on GitHub, GitLab, Azure DevOps and Bitbucket are counted',
  github_unavailable: 'GitHub did not answer; try again later',
  host_unavailable: '{host} did not answer; try again later',
  rate_limited: "{host}'s rate limit was reached; try again later",
  installation_suspended: 'the GitHub App installation is suspended',
  installation_removed: 'the GitHub App was uninstalled',
  repository_removed: 'the repository has no commit yet, is no longer in its Git connection, its default branch is gone, or it is turned off at the Git host',
  access_refused: "{host} refuses the connection's token: an admin of the organisation enters a new one in Settings, Git",
  missing_scope: "the connection's credential may not read it (GitLab: the scope read_api or api; Azure DevOps: the permission Read; Bitbucket: the scope repository)",
  reading_files: 'its list of files is being read for the first time, which takes some minutes; ask again then',
  release_not_found: 'the branch, tag or commit of the release is not there any more',
  release_without_code: 'the release names no code in it',
}

/** The words for a repository's Git host. */
export const hostWords = (provider: SpecsRepositoryProvider | undefined): string => (provider === 'import' ? 'The imported repository' : provider === 'generic' ? 'The Git host' : HOST_NAMES[provider ?? 'github'])

/** BRN-4: the repositories a tool did not read for the caller, by name. */
export function notReadLine(notRead: ReadonlyArray<{ fullName: string }>): string {
  return `Not read for you: ${notRead.map((n) => n.fullName).join(', ')} (the organisation lets the agent read only the repositories you can open at their Git host).`
}

const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`
const documents = (n: number) => `${n} document${n === 1 ? '' : 's'}`

/**
 * The Markdown answer: per repository its counts, the uncovered folders by name and its folders, then the Code coverage
 * page's address when there is one (BRN-2.2: a run's report gives it; a model that sees none makes one up).
 */
export function coverageText(projectKey: string, coverage: CodeCoverage, url?: string): string {
  if (coverage.paused) return `Code coverage of ${projectKey} is paused: repository sync is switched off for the organisation.`
  if (coverage.repositories.length === 0) return `${projectKey} has no connected repository, so there is no code to cover.`
  const out = [`Code coverage of ${projectKey} by its documents' code links (the files the code index takes, at each default branch head):`]
  for (const r of coverage.repositories) {
    if (r.error !== null) {
      out.push(`- ${r.fullName}: not counted: ${NOT_COUNTED[r.error].replace('{host}', hostWords(r.provider))}.`)
      continue
    }
    const at = r.commitSha ? ` at ${r.commitSha.slice(0, 7)}` : ''
    const counts = r.files === 0 ? '0 files counted' : `${r.covered} of ${files(r.files!)} covered (${coveredPercent(r.covered!, r.files!)}%) by ${documents(r.documents!)}`
    out.push(`- ${r.fullName} (${r.defaultBranch ?? 'default branch'}${at}): ${counts}.${r.truncated ? ' Only part of the repository was listed: these are the files of that part.' : ''}`)
    const left = leftOutText(r.leftOut, 'counted')
    if (left) out.push(`  ${left}`)
    const asText = asTextText(r.leftOut)
    if (asText) out.push(`  ${asText}`)
    if (r.partlyIndexed) out.push(`  The code search holds ${indexedFiles(r.partlyIndexed)} of it. ${indexedPartText(r.partlyIndexed)}`)
    const submodules = submodulesText(r.submodules ?? [], codeSpan)
    if (submodules) out.push(`  ${submodules}`)
    if (r.leftOut?.manyUnknown) out.push('  Many files of this repository are of a type the code index does not read, so this percentage says less than it seems: name those types in your answer, and read such files one by one when they matter.')
    if (r.uncovered.length > 0) out.push(`  Not covered: ${r.uncovered.map(codeSpan).join(', ')}${r.uncoveredTruncated ? ', and more' : ''}.`)
    if (r.folders.length > 0) {
      out.push('  Folders (covered of files):')
      for (const f of r.folders.slice(0, TEXT_FOLDERS)) out.push(`${f.depth === 2 ? '    ' : '  '}- ${codeSpan(f.path)}: ${f.covered} of ${f.files}`)
      const more = r.folders.length - TEXT_FOLDERS
      if (more > 0) out.push(`  - ${more} more in the structured result.`)
      if (r.foldersTruncated) out.push(`  - The repository has more folders than the ${r.folders.length} listed.`)
    }
  }
  if (coverage.notCounted) out.push(`Not counted: ${coverage.notCounted} more connected repositor${coverage.notCounted === 1 ? 'y' : 'ies'}. The first ${coverage.repositories.length} connected ones are counted, so say that the figure is not of the whole project.`)
  out.push(`In all: ${coverage.totals.covered} of ${files(coverage.totals.files)} covered by ${documents(coverage.totals.documents)}.`)
  if (url) out.push(`The Code coverage page (on the project's Design page): ${url}`)
  return out.join('\n')
}

/** RUL-2: the rules of the project's features, in the words of its report. */
export const rulesText = (rules: { features: number; counts: RuleCertaintyCounts }): string => `Rules of ${rules.features} feature document${rules.features === 1 ? '' : 's'}: ${ruleCountsText(rules.counts)}.`

/** RPL-4: the last change of each folder asked for, one a line. */
export function lastChangesText(changes: readonly LastChange[]): string {
  const said = (c: LastChange) => (c.changedAt ? `last changed on ${c.changedAt.slice(0, 10)}` : c.repository ? 'the day of its last change is not known' : 'not found in a connected repository that is read')
  return ['Last changes (at each default branch head):', ...changes.map((c) => `- ${codeSpan(c.path)}: ${said(c)}.`)].join('\n')
}

type NewCodeOut = NonNullable<SpecsMcpToolOutput<'get_code_coverage'>['newCode']>

/**
 * RPO-8: the Design page's list as this tool answers it, of the connections in `readable` only; undefined while there is
 * none (no document links code, or it is off). Pure.
 */
export function newCodeOut(view: NewCode, readable: ReadonlySet<string>): NewCodeOut | undefined {
  if (view.state !== 'ready') return undefined
  const folders = view.folders.filter((f) => readable.has(f.repositoryId))
  const shown = folders.slice(0, SPECS_MCP_LIMITS.newCodeFolders)
  return {
    folders: shown.map((f) => ({ repository: f.repository, folder: f.folder, files: f.files, names: f.names.slice(0, SPECS_MCP_LIMITS.newCodeNames), commit: f.firstCommit, since: f.firstSeenAt })),
    more: folders.length - shown.length + (folders.length === view.folders.length ? view.more : 0),
  }
}

/** RPO-8: the folders of new code, one a line; the files at a repository's root by name. */
export function newCodeText(newCode: NewCodeOut): string {
  if (newCode.folders.length === 0) return 'New code without a document: none.'
  const named = (f: NewCodeOut['folders'][number]) => `${f.names.map(codeSpan).join(', ')}${f.files > f.names.length ? ', and more' : ''}`
  const line = (f: NewCodeOut['folders'][number]) =>
    `- ${f.folder === '' ? `the root of ${f.repository} (${named(f)})` : `${codeSpan(f.folder)} in ${f.repository}`}: ${files(f.files)}, since ${f.since.slice(0, 10)} (commit ${f.commit.slice(0, 7)}).`
  return [
    'New code without a document (folders that came with a push and that no document links), the longest waiting first:',
    ...newCode.folders.map(line),
    ...(newCode.more > 0 ? [`- And ${newCode.more} more.`] : []),
  ].join('\n')
}

type LongRunOut = NonNullable<SpecsMcpToolOutput<'get_code_coverage'>['longRun']>

/** RPO-7.3: a run that goes on, or the offer to plan one. */
export const longRunText = (longRun: LongRunOut, uncovered: number): string =>
  longRun.state === null
    ? `This is much for a chat: ${files(uncovered)} that no document covers. A long recovery run plans them all in areas, with what they may cost, and works through them without anyone saying "continue". The person plans it on this page: ${longRun.url}`
    : `A long recovery run of this project has not ended (${longRun.state}): it writes the documents of the areas in its plan. Its page: ${longRun.url}`

/** With `unused`, the agent's machine may look through the code: the runner's calls end this long after the call began, below the endpoint's 30 s. */
const UNUSED_UNTIL_MS = 25_000
const TIMEOUT_MS = 28_000

/** DBR-8: of the repositories that were counted for the caller, since these are the ones they may read. */
async function unusedOf(deps: McpToolDeps, ctx: McpToolContext, { org, hit }: { org: Parameters<typeof inOrg>[2] & { slug: string }; hit: { id: string; key: string } }, coverage: CodeCoverage, until: number): Promise<UnusedForAgent> {
  const { userId } = ctx.principal
  const { repositories, mayLook } = await inOrg(deps, ctx, org, 'get_code_coverage', async (tx) => {
    const repositories: Array<ConnectedCode & { connectionId: string }> = []
    for (const { repositoryId } of coverage.repositories) for (const repo of await connectedCode(tx, hit.id, repositoryId)) if (!repo.removed) repositories.push({ ...repo, connectionId: repositoryId })
    const project = await findLiveProject(tx, hit.id)
    return { repositories, mayLook: project !== null && (await allowedSpecsActions(tx, { userId }, project)).allowed.includes('document.edit') }
  })
  return unusedForAgent(deps.app, { orgId: org.id, projectId: hit.id, userId }, repositories, { url: `${projectUrl(deps, org.slug, hit.key)}/unused-code`, mayLook, until })
}

export const getCodeCoverageTool = defineSpecsTool('get_code_coverage', async (deps, input, ctx) => {
  const began = performance.now()
  requireScope(ctx, 'project.view')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'get_code_coverage', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  // BRN-4: with the organisation's setting on, only the repositories the caller can open on GitHub are read
  const scope = await personScopeCheck({ db: deps.app.db, git: deps.app.git })({ orgId: found.org.id, projectId: found.hit.id, userId: ctx.principal.userId })
  const skip = new Set(scope?.notRead.map((n) => n.id.toLowerCase()) ?? [])
  const coverage = await projectCoverage(coverageEnv(deps.app), found.org.id, found.hit.id, { skip })
  const lastChanges = input.lastChanged ? await projectLastChanges(coverageEnv(deps.app), found.org.id, found.hit.id, input.lastChanged, { skip }) : null
  // RPO-8: the list of the Design page; the switch is the organisation's and the person's
  const on = !coverage.paused && deps.app.flags.isEnabled(NEW_CODE_FLAG, { orgId: found.org.id, userId: ctx.principal.userId })
  const readable = new Set(coverage.repositories.map((r) => r.repositoryId))
  const newCode = on ? newCodeOut(await inOrg(deps, ctx, found.org, 'get_code_coverage', (tx) => newCodeView(tx, found.hit.id, true)), readable) : undefined
  // MAP-2: as documents, not as a map: the coverage stands there
  const url = `${projectUrl(deps, found.org.slug, found.hit.key)}/design?view=text`
  const rules = deps.app.flags.isEnabled(RULE_CERTAINTY_FLAG, { orgId: found.org.id, userId: ctx.principal.userId })
    ? await inOrg(deps, ctx, found.org, 'get_code_coverage', (tx) => markedRules(tx, found.hit.id, new Date(deps.app.now())))
    : null
  const uncovered = coverage.totals.files - coverage.totals.covered
  const longRun = deps.app.flags.isEnabled(RECOVERY_FLAG, { orgId: found.org.id, userId: ctx.principal.userId })
    ? await inOrg(deps, ctx, found.org, 'get_code_coverage', async (tx): Promise<LongRunOut | null> => {
        const project = await findLiveProject(tx, found.hit.id)
        if (!project || !(await allowedSpecsActions(tx, { userId: ctx.principal.userId }, project)).allowed.includes('document.edit')) return null
        const run = await readActiveRun(tx, found.hit.id)
        return run || uncovered >= SPECS_MCP_LIMITS.longRunFiles ? { url: `${projectUrl(deps, found.org.slug, found.hit.key)}/recovery`, state: run?.state ?? null } : null
      })
    : null
  const unused = input.unused && deps.app.flags.isEnabled(UNUSED_CODE_FLAG, { orgId: found.org.id, userId: ctx.principal.userId }) ? await unusedOf(deps, ctx, found, coverage, began + UNUSED_UNTIL_MS) : null
  const result = { project: { id: found.hit.id, key: found.hit.key, name: found.hit.name }, ...coverage, url, ...(rules ? { rules } : {}), ...(lastChanges ? { lastChanges } : {}), ...(newCode ? { newCode } : {}), ...(longRun ? { longRun } : {}), ...(unused ? { unused } : {}) }
  const notRead = scope && scope.notRead.length > 0 ? `\n${notReadLine(scope.notRead)}` : ''
  const more = [...(rules ? [rulesText(rules)] : []), ...(lastChanges ? [lastChangesText(lastChanges)] : []), ...(newCode ? [newCodeText(newCode)] : []), ...(longRun ? [longRunText(longRun, uncovered)] : []), ...(unused ? [unusedText(unused)] : [])]
  return { result, text: [coverageText(found.hit.key, coverage, url), ...more].join('\n') + notRead }
}, { timeoutMs: TIMEOUT_MS })
