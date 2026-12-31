/**
 * `read_repository_wiki` (WIS-3, docs/cloud/repository-wiki.md): the wiki of a repository for the AI tools that a person connected. It
 * lists the wikis, answers one page with the lines behind each sentence, or finds words on all pages.
 *
 * - It gives what the page gives: only repositories of organisations of the person, and where one wants its repositories to be read
 *   only by people who can open them at the Git host (wiki/access.ts), only those that this person can open there. Any other
 *   repository answers `not_found`, as one that does not exist.
 * - Every client with `specs:read` has it; an API token needs `wiki:read` too, as for the routes.
 * - Listed only while `cloud.repository_wiki` is on for an organisation of the caller (`hasWikis`). The chat of Specs has its own ways
 *   into the code of a project, and a chat in a Cowork workspace reads the wikis of its repositories with a tool of its own
 *   (wiki/runner-routes.ts), so neither gets this one.
 * - No word of a page or of a search goes into a log line or an audit entry.
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_MCP_LIMITS, type SpecsMcpToolName, type SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import { WIKI_PAGE_RULES, wikiHitsText, wikiListText, wikiPageText } from '@nexgile/shared/repository-wiki'
import { memberAllows } from '../../authz/policy.ts'
import { issuerOf } from '../../modules/oauth/metadata.ts'
import { mayRead } from '../../wiki/access.ts'
import { WIKI_FLAG } from '../../wiki/env.ts'
import { wikiForAgent } from '../../wiki/for-agents.ts'
import { SPECS_AGENT_CLIENT_ID } from '../client-tools.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpOrganisation } from '../store.ts'
import { callOrgOf, defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { inOrg, noteScope, OrgRefused, organisationsOf, pickOne, requireScope } from './lookup.ts'

export const READ_REPOSITORY_WIKI = 'read_repository_wiki' satisfies SpecsMcpToolName

/** What the tool answers while `cloud.repository_wiki` is off. */
export const WIKIS_OFF = 'Wikis of repositories are turned off in this organisation: read the code.'

type Output = SpecsMcpToolOutput<typeof READ_REPOSITORY_WIKI>
interface WikiRow {
  id: string
  fullName: string
}
interface OrgWikis {
  org: McpOrganisation
  wikis: WikiRow[]
}

const isOn = (deps: McpToolDeps, orgId?: string): boolean => deps.app.flags.isEnabled(WIKI_FLAG, orgId ? { orgId } : {})

/** Whether the caller gets the tool. While the switch is open for some organisations only, theirs are looked up. */
export async function hasWikis(deps: McpToolDeps, ctx: Pick<McpToolContext, 'principal' | 'agentTurn' | 'agentJob' | 'testTurn' | 'programTurn' | 'studioTurn' | 'cowork'>): Promise<boolean> {
  if (ctx.principal.clientId === SPECS_AGENT_CLIENT_ID || ctx.cowork) return false
  const only = callOrgOf(ctx)
  if (only !== null) return isOn(deps, only)
  if (isOn(deps)) return true
  if (deps.app.flags.storedRules(WIKI_FLAG)?.enabled !== true) return false
  return (await deps.store.organisations(ctx.principal.userId, SPECS_MCP_LIMITS.organisations, null)).some((org) => isOn(deps, org.id))
}

/** Pages that the text of an answer names; `wikis[].pages` has all. */
const NAMED_PAGES = 200

const enc = encodeURIComponent
const wikiUrl = (deps: McpToolDeps, org: McpOrganisation, repositoryId: string, page?: string): string =>
  `${issuerOf(deps.app.config.publicUrl)}/o/${enc(org.slug)}/agents/wiki/${enc(repositoryId)}${page === undefined ? '' : `/${enc(page)}`}`

/** The repositories with written pages, those with the newest push first: all, or those of this name or id. */
const withPages = async (tx: OrgTx, only: string | null): Promise<WikiRow[]> =>
  (await tx.named('wiki.with_pages')<WikiRow>`
    select r.id, r.full_name as "fullName" from repositories r
    where r.org_id = ${tx.orgId} and r.removed_at is null and (${only}::text is null or r.id::text = lower(${only}::text) or lower(r.full_name) = lower(${only}::text))
      and exists (select 1 from repository_wiki_pages p where p.org_id = r.org_id and p.repository_id = r.id)
    order by r.pushed_at desc nulls last, r.id limit ${SPECS_MCP_LIMITS.wikis + 1}`).map((row) => ({ ...row }))

/** Those that the person can open. The Git host is asked outside a transaction. */
async function readable(deps: McpToolDeps, ctx: McpToolContext, org: McpOrganisation, only: string | null): Promise<{ wikis: WikiRow[]; isMore: boolean }> {
  if (!memberAllows(org.standing, 'repo.list')) return { wikis: [], isMore: false }
  const all = await inOrg(deps, ctx, org, READ_REPOSITORY_WIKI, (tx) => withPages(tx, only))
  const may = await mayRead(deps.app, org.id, ctx.principal.userId, all.map((one) => one.id))
  return { wikis: all.slice(0, SPECS_MCP_LIMITS.wikis).filter((one) => may.has(one.id)), isMore: all.length > SPECS_MCP_LIMITS.wikis }
}

/** The wiki that the call names. */
async function named(deps: McpToolDeps, ctx: McpToolContext, orgs: readonly McpOrganisation[], repository: string): Promise<OrgWikis> {
  const { org, hit } = await pickOne(orgs, `A wiki of the repository ${repository}`, async (one) => {
    const { wikis } = await readable(deps, ctx, one, repository)
    return wikis.length > 0 ? wikis : null
  })
  if (hit.length > 1) throw new McpToolFailure('ambiguous_item', `${org.slug} has several repositories of this name (${hit.map((one) => one.id).join(', ')}): pass one of these ids as repository.`, { repositories: hit.map((one) => one.id) })
  return { org, wikis: hit }
}

/** The wikis of all organisations of the person. One whose gate refuses is left out, unless it is the only one. */
async function everyWiki(deps: McpToolDeps, ctx: McpToolContext, orgs: readonly McpOrganisation[]): Promise<{ found: OrgWikis[]; isMore: boolean }> {
  const found: OrgWikis[] = []
  let refused: OrgRefused | null = null
  let isMore = false
  let room: number = SPECS_MCP_LIMITS.wikis
  for (const org of orgs) {
    try {
      const here = await readable(deps, ctx, org, null)
      isMore ||= here.isMore || here.wikis.length > room
      const wikis = here.wikis.slice(0, room)
      room -= wikis.length
      if (wikis.length > 0) found.push({ org, wikis })
    } catch (err) {
      if (!(err instanceof OrgRefused)) throw err
      refused ??= err
    }
  }
  if (found.length === 0 && refused) throw refused
  return { found, isMore }
}

export const readRepositoryWikiTool = defineSpecsTool(READ_REPOSITORY_WIKI, async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  if (ctx.principal.kind === 'api_token' && !ctx.principal.scopes.includes('wiki:read')) throw new McpToolFailure('forbidden', 'This API token may not read wikis: create one with the scope wiki:read.', { scope: 'wiki:read' })
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((org) => isOn(deps, org.id))
  if (orgs.length === 0) throw new McpToolFailure('feature_disabled', WIKIS_OFF, { flag: WIKI_FLAG })
  const { found, isMore } = input.repository === undefined ? await everyWiki(deps, ctx, orgs) : { found: [await named(deps, ctx, orgs, input.repository)], isMore: false }
  const count = found.reduce((sum, one) => sum + one.wikis.length, 0)
  if (count === 0) return { result: { wikis: [], isMore: false, page: null, hits: input.query === undefined ? null : [] }, text: 'No repository that this person can open has a wiki yet. Somebody who may change repositories starts one in Nexgile, on the page Wiki.' }
  if (input.page !== undefined && count > 1) throw new McpToolFailure('invalid_input', 'There are several wikis: pass the repository whose page this is.')
  if (found.length === 1) noteScope(ctx, found[0]!.org)

  // the pages of one wiki; of several only their names, or where the words stand
  const single = count === 1
  const wikis: Output['wikis'] = []
  const hits: NonNullable<Output['hits']> = []
  let page: Output['page'] = null
  const texts: string[] = []
  for (const { org, wikis: here } of found) {
    if (!single && input.query === undefined) {
      wikis.push(...here.map((one) => ({ organisation: org.slug, repositoryId: one.id, repository: one.fullName, url: wikiUrl(deps, org, one.id), pages: null })))
      continue
    }
    const answers = await inOrg(deps, ctx, org, READ_REPOSITORY_WIKI, async (tx) => {
      const out: Array<{ one: WikiRow; answer: Awaited<ReturnType<typeof wikiForAgent>> }> = []
      for (const one of here) out.push({ one, answer: await wikiForAgent(tx, [one], { page: input.page, query: input.query }) })
      return out
    })
    for (const { one, answer } of answers) {
      const wiki = answer.wikis[0]
      if (!wiki) continue
      wikis.push({ organisation: org.slug, repositoryId: one.id, repository: one.fullName, url: wikiUrl(deps, org, one.id), pages: single ? wiki.pages : null })
      const read = answer.pages[0]
      if (read) page = { ...read, url: wikiUrl(deps, org, one.id, read.slug) }
      for (const hit of answer.hits ?? []) if (hits.length < SPECS_MCP_LIMITS.wikiHits) hits.push({ ...hit, url: wikiUrl(deps, org, one.id, hit.page) })
      if (single) {
        if (input.page !== undefined && !read) throw new McpToolFailure('not_found', `The wiki of ${one.fullName} has no page "${input.page}". ${wikiListText(wiki, NAMED_PAGES)}`)
        if (read) texts.push(wikiPageText(read), WIKI_PAGE_RULES)
        if (input.query === undefined) texts.push(wikiListText(wiki, NAMED_PAGES))
      }
    }
  }
  if (input.query !== undefined) texts.push(wikiHitsText(hits, input.query))
  else if (!single) texts.push(['The repositories with a wiki:', ...wikis.map((one) => `- ${one.organisation}: ${one.repository}`), ...(isMore ? ['- and more: name the repository'] : [])].join('\n'))
  return { result: { wikis, isMore, page, hits: input.query === undefined ? null : hits }, text: texts.join('\n\n') }
})
