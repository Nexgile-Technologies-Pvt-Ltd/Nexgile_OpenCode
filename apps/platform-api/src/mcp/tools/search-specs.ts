/**
 * `search_specs` (SPC-14 step 4): the search of the web app's box, as the person (`searchSpecs`, the same query and
 * permissions as the REST route `specs.search.query`), so a client finds exactly what its person would. With `project`,
 * that project (as `projectId` on the route); without it, every project the person can view, in `organisation` or in
 * each of their organisations (the results of each in turn, up to `limit`). Nothing is found in an organisation whose
 * kill switch `specs.enabled` is off. Counted with the route: 120 searches a minute per grant or personal API token.
 *
 * BRN-1.3: the text names the document of each document and comment hit (its id, and a project document's name), so
 * an agent can read it or comment on it: a real model looking for the feature documents a person had just created
 * searched a hundred times for ids the text did not give.
 *
 * IMP-3: a hit in a document of a spec that changes rules and is not finished says so (`specState`): what it says is
 * not in the code yet.
 * IMP-11: and a hit in a feature that is retired or will be says so (`retirement`).
 *
 * QAL-2: and a hit whose words are a rule that the code does not follow today says what is known of the code (`codeToday`).
 *
 * PAS-2: and a hit in a work item that was finished before the project was planned here says when, and in which pull requests (`doneBefore`).
 *
 * RPL-7: with `place` (a country, customer or site of the project) each hit in a feature document says the feature's state there.
 */
import type { OrgTx } from '@nexgile/db'
import { codeTodayWords, parseSpecsSearchQuery, type SpecsSearchResult } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, type SpecsMcpRetirementNote } from '@nexgile/platform-client/mcp-tools'
import { issuerOf } from '../../modules/oauth/metadata.ts'
import { McpToolFailure } from '../errors.ts'
import { callerKeyOf } from '../actor.ts'
import { sayTodayOfHits } from '../../specs/code-today/search.ts'
import { translator } from '../../specs/doc-files/words.ts'
import { openRuleSpecsBySlug, type OpenSpecState } from '../../specs/feature-rules-agent.ts'
import { FEATURE_RULES_FLAG } from '../../specs/feature-rules.ts'
import { placeNamed } from '../../specs/places/agent.ts'
import { namesShown } from '../../specs/places/service.ts'
import { readPlaces } from '../../specs/places/store.ts'
import { doneBefore, doneBeforeText, type DoneBefore } from '../../specs/past-work/agent.ts'
import { retirementMark, retirementNotes } from '../../specs/retirement/agent.ts'
import { hiddenSearchTypes, searchSpecs, SpecsSearchNotFound } from '../../specs/search/query.ts'
import { countSearch, isSearchTimeout, SEARCHES_PER_TOKEN } from '../../specs/search/routes.ts'
import { defineSpecsTool } from './define.ts'
import { findOne, findVisibleProject, inOrg, noteScope, organisationsOf, requireScope } from './lookup.ts'

/** What stands above passages that hold only some of the words: an agent must not take them for the answer to all of them. */
export const SOME_OF_THE_WORDS = 'Nothing has all of these words in one place. These hold the most of them; read them before you rely on them, or look for other words, also in the language that the documents are written in.'

/** One line of text for the summary. */
const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

/**
 * What an agent reads when nothing was found. Every word of a query has to be in one section, and a query of filters alone
 * searches nothing: an agent that was only told that nothing matches took both for "it is not written anywhere", and asked
 * thirty more times in the same way.
 */
export function nothingFound(query: string, noWords: boolean): string {
  if (noWords) return 'Nothing was searched: beside filters such as kind: or in:, a query needs a word to look for.'
  const words = parseSpecsSearchQuery(query).text.split(/\s+/).filter((w) => w && !w.startsWith('-'))
  return words.length > 1 && !words.some((w) => w.toLowerCase() === 'or')
    ? 'Nothing has all of these words in one place. Look for one word at a time, or put "or" between them; also in the language that the documents are written in.'
    : 'Nothing matches. Try another word, also in the language that the documents are written in.'
}

const PLACE_WORDS = { not_yet: 'not live yet', pilot: 'in pilot', live: 'live', off: 'no longer live', not_planned: 'not planned' } as const

/** The id of the place somebody named; its name only for a person who sees the names. */
async function placeOf(tx: OrgTx, projectId: string, wanted: string, userId: string): Promise<string> {
  const { place } = placeNamed(await readPlaces(tx, projectId), wanted, await namesShown(tx, userId, projectId))
  if (!place) throw new McpToolFailure('not_found', 'The project has no such place, or this person may not see its name: list_live_features without place answers them all.')
  return place.id
}

export const searchSpecsTool = defineSpecsTool('search_specs', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  await countSearch(deps.app, SEARCHES_PER_TOKEN, callerKeyOf(ctx.principal))
  if (input.place !== undefined && input.project === undefined) throw new McpToolFailure('invalid_input', 'place goes with project: the places are those of one project.')
  let orgs = await organisationsOf(deps, ctx, input.organisation)
  let projectId: string | undefined
  if (input.project !== undefined) {
    const ref = input.project
    const project = await findOne(deps, ctx, orgs, 'search_specs', `The project ${ref}`, (tx) => findVisibleProject(deps, tx, ctx.actor, ref))
    orgs = [project.org]
    projectId = project.hit.id
  } else if (orgs.length === 1) {
    noteScope(ctx, orgs[0]!)
  }
  const limit = input.limit ?? SPECS_MCP_LIMITS.searchResultsDefault
  // the page's route answers paths of the web app; a coding agent stands outside it and needs the whole address, as every other tool gives it
  const publicUrl = issuerOf(deps.app.config.publicUrl)
  let noWords = false
  const results: Array<SpecsSearchResult & { organisation: string; specState?: OpenSpecState; retirement?: SpecsMcpRetirementNote; doneBefore?: DoneBefore }> = []
  // what holds all of the words, in any of the organisations, goes before what holds only some of them
  const tries = [false, true].flatMap((partly) => orgs.map((org) => ({ org, partly })))
  let partlyFound = false
  for (const { org, partly } of tries) {
    if (results.length >= limit || (partly && !partlyFound && results.length > 0)) break
    if (!deps.app.flags.isEnabled('specs.enabled', { orgId: org.id, userId: ctx.principal.userId })) continue
    try {
      const { items, open, retirements, earlier, skipped } = await inOrg(deps, ctx, org, 'search_specs', async (tx) => {
        const placeId = input.place === undefined || projectId === undefined ? undefined : await placeOf(tx, projectId, input.place, ctx.principal.userId)
        const answer = await searchSpecs(
          tx,
          { userId: ctx.principal.userId, orgRole: org.role },
          {
            q: input.query,
            ...(projectId ? { projectId } : {}),
            ...(input.type ? { type: input.type } : {}),
            ...(placeId ? { placeId } : {}),
            limit: limit - results.length,
            partly,
            // no test case and no open point while its kill switch is off
            without: hiddenSearchTypes((flag) => deps.app.flags.isEnabled(flag, { orgId: org.id, userId: ctx.principal.userId })),
          },
          { languages: deps.app.flags.isEnabled('specs.search_languages', { orgId: org.id }) },
        )
        const ofSpecs = answer.items.flatMap((r) => (r.objectType !== 'work_item' && r.specSlug ? [{ projectId: r.projectId, slug: r.specSlug }] : []))
        const told = deps.app.flags.isEnabled(FEATURE_RULES_FLAG, { orgId: org.id, userId: ctx.principal.userId })
        const ofFeatures = answer.items.flatMap((r) => (r.documentKind === 'feature' && r.documentId ? [r.documentId] : []))
        if (answer.partly) partlyFound = true
        await sayTodayOfHits(tx, ctx.principal.userId, answer.items)
        const earlier = await doneBefore(tx, answer.items.flatMap((r) => (r.objectType === 'work_item' ? [r.objectId] : [])))
        return { items: answer.items, skipped: answer.skipped, earlier, retirements: await retirementNotes(tx, ofFeatures), open: told ? await openRuleSpecsBySlug(tx, ofSpecs) : new Map<string, OpenSpecState>() }
      })
      if (skipped === 'no_words') noWords = true
      for (const r of items) {
        const state = r.objectType !== 'work_item' && r.specSlug ? open.get(`${r.projectId}/${r.specSlug}`) : undefined
        const retirement = r.documentId ? retirements.get(r.documentId) : undefined
        const before = r.objectType === 'work_item' ? earlier.get(r.objectId) : undefined
        results.push({ ...r, url: `${publicUrl}${r.url}`, organisation: org.slug, ...(state ? { specState: state } : {}), ...(retirement ? { retirement } : {}), ...(before ? { doneBefore: before } : {}) })
      }
    } catch (err) {
      if (err instanceof SpecsSearchNotFound) throw new McpToolFailure('not_found', 'The project was not found, or you cannot open it.')
      if (isSearchTimeout(err)) {
        deps.app.metrics.specsSearchTimeouts.inc({ route: 'mcp' })
        ctx.log.warn('Specs search took too long', { event: 'specs.search.timeout', org_id: org.id, route: 'mcp.search_specs' })
        throw new McpToolFailure('timeout', 'Search took too long. Try more specific words.')
      }
      throw err
    }
  }
  const t = translator()
  if (results.length === 0) deps.app.metrics.specsSearchResultsEmpty.inc({ route: 'mcp' })
  const where = (r: (typeof results)[number]) =>
    r.objectType === 'work_item'
      ? `work item ${r.anchor.key}${r.doneBefore ? `, ${doneBeforeText(r.doneBefore)}` : ''}`
      : r.objectType === 'test_case'
        ? `test case ${r.anchor.key} in ${r.projectKey}`
        : r.objectType === 'open_point'
          ? `open point ${r.anchor.key} in ${r.projectKey}`
          : `${r.objectType === 'comment' ? `comment on ${r.documentKind}` : r.documentKind}${r.documentName ? ` \`${r.documentName}\`` : ''}${r.specSlug ? ` of spec ${r.specSlug}` : ''}${r.specState ? `, ${r.specState === 'planned' ? 'planned' : 'in work'}: not in the code yet` : ''}${r.place ? `, ${PLACE_WORDS[r.place.state]} in that place` : ''}${r.retirement ? retirementMark(r.retirement) : ''} in ${r.projectKey}${r.documentId ? `, document \`${r.documentId}\`` : ''}${r.headingPath ? ` › ${flat(r.headingPath)}` : ''}`
  const text =
    results.length === 0
      ? nothingFound(input.query, noWords)
      : [...(partlyFound ? [SOME_OF_THE_WORDS] : []), ...results.flatMap((r) => [`- **${flat(r.title)}** (${where(r)}): ${flat(r.snippet.text)}`, ...(r.codeToday ?? []).map((c) => `  - ${flat(c.place)} is not what the code does today: ${flat(c.known.map((k) => codeTodayWords(k, t, (at) => at.slice(0, 10))).join(' '))}`)])].join('\n')
  return { result: { results, ...(partlyFound ? { partly: true as const } : {}) }, text }
})
