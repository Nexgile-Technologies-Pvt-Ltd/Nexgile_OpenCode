/**
 * `propose_contract` (DSI-1): the chat agent's API contract for a spec of the chat's project, as a proposal the person
 * adds with **Create**.
 *
 * - `text`: a contract the agent drafted from the spec's requirements. It is checked as the Checks tab checks one
 *   (specs/contracts/draft.ts); an error is answered with its line, and nothing is proposed. Every route must name, in
 *   `x-requirements`, criteria the spec's requirements (or bug report) have now; a spec without any criterion takes a
 *   draft without them.
 * - `repository`: an API file of a connected repository, read from its default branch. While the spec has criteria and
 *   some route names none, a call without `requirements` answers the file's routes and proposes nothing, so that the
 *   agent can say which criteria each is for; **Create** writes them into the file it adds. A route may stay without
 *   one (a whole service's file holds more than one spec): the answer names those.
 *
 * Only from an Ask the agent answer, for a person who may edit the spec's documents, while the Design phase is not
 * approved. A contract the spec has is changed with `suggest_spec_change`. Kill switch `specs.contracts`. The file's
 * text and its route names go into no log line.
 */
import { AGENT_CHAT_LIMITS } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { MAX_CONTRACTS_PER_SPEC } from '@nexgile/spec-model/contracts/files'
import { isPhaseApproved, parseWorkflowState } from '@nexgile/spec-model/flows'
import { ApiError } from '../../http/errors.ts'
import { SpecsForbidden } from '../../specs/authz.ts'
import { draftRefusal, knownRequirements, listed, routesWithout, SECRET_IN_CONTRACT, strangers, type ContractDraft } from '../../specs/contracts/draft-reading.ts'
import { readDraft, repositoriesOf, repositoryText, type RouteRequirements } from '../../specs/contracts/draft.ts'
import { contractsEnv } from '../../specs/contracts/routes.ts'
import type { Query } from '../../specs/contracts/texts.ts'
import { connectedRepository } from '../../specs/repo-sync/store.ts'
import { getSpecRow } from '../../specs/store.ts'
import { criteriaNow, draftedFrom } from '../../specs/agent-chat/drafted-from.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, findSpec, inOrg } from './lookup.ts'
import { notInProject, personOf, propose, turnPlace } from './propose.ts'

/** What the tool answers while `specs.contracts` is off. */
export const CONTRACTS_OFF = 'API contracts are turned off for now in this organisation: describe the routes in your answer instead.'

export const proposeContractTool = defineSpecsTool('propose_contract', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'propose_contract')
  const { org, projectId } = place
  if (!deps.app.flags.isEnabled('specs.contracts', { orgId: org.id, userId: ctx.principal.userId })) throw new McpToolFailure('feature_disabled', CONTRACTS_OFF, { flag: 'specs.contracts' })
  const query: Query = (run) => inOrg(deps, ctx, org, 'propose_contract', run)
  /** The spec, open for a contract of this name by this person (asked again when the proposal is added). */
  const open = async (tx: OrgTx) => {
    const spec = await findSpec(tx, projectId, input.spec)
    const row = spec ? await getSpecRow(tx, spec.id) : null
    if (!spec || !row) throw notInProject(`The spec ${input.spec}`)
    try {
      await authorizeAction(deps, tx, personOf(ctx), 'document.edit', { projectId, specId: spec.id })
    } catch (err) {
      if (!(err instanceof SpecsForbidden)) throw err
      throw new McpToolFailure('forbidden', "The person's role in this project does not allow them to add API contracts, so you cannot propose one. Describe the routes in your answer instead.")
    }
    const workflow = parseWorkflowState(row.workflow)
    if (workflow && isPhaseApproved(workflow, 'design')) {
      throw new McpToolFailure('needs_person', 'The Design phase of this spec is approved, and its API contracts with it: the person reopens it first. Tell them so in your answer.')
    }
    const names = await tx.named('mcp.propose.contract_names')<{ id: string; name: string }>`
      select id, name from spec_documents where org_id = ${tx.orgId} and spec_id = ${spec.id} and kind = 'contract' and deleted_at is null`
    const same = names.find((c) => c.name.toLowerCase() === input.name.toLowerCase())
    if (same) throw new McpToolFailure('invalid_input', `name: the spec has an API contract named ${same.name} (document ${same.id}). Read it with read_spec_document and suggest your changes to it with suggest_spec_change, or give this one another name.`)
    if (names.length >= MAX_CONTRACTS_PER_SPEC) throw new McpToolFailure('limit_reached', `The spec has ${MAX_CONTRACTS_PER_SPEC} API contracts, the most it may have.`, { limit: 'contracts_per_spec', max: MAX_CONTRACTS_PER_SPEC })
    return { id: spec.id, slug: row.slug, title: row.title }
  }
  const { spec, texts } = await query(async (tx) => {
    const found = await open(tx)
    return { spec: found, texts: await criteriaNow(tx, found.id) }
  })
  const known = knownRequirements(texts.keys())

  const env = contractsEnv(deps.app)
  let repository: { repositoryId: string; fullName: string; path: string } | null = null
  let takenOver: RouteRequirements | undefined
  let text = input.text
  if (input.repository) {
    const { path, repository: wanted, requirements } = input.repository
    const connected = await repositoriesOf(query, projectId)
    const chosen = wanted === undefined ? connected : connected.filter((r) => r.fullName.toLowerCase() === wanted.toLowerCase())
    if (chosen.length === 0) {
      if (connected.length === 0) throw new McpToolFailure('repository_not_connected', 'The project has no connected repository: draft the contract from the requirements instead (text), or tell the person to connect one.')
      throw new McpToolFailure('repository_not_connected', `repository: the project is not connected to ${wanted}; it is connected to ${listed(connected.map((r) => r.fullName), 500)}.`)
    }
    if (chosen.length > 1) throw new McpToolFailure('invalid_input', `repository: the project has more than one connected repository; say which: ${listed(chosen.map((r) => r.fullName), 500)}.`)
    const repo = await query((tx) => connectedRepository(tx, projectId, chosen[0]!.id))
    try {
      text = await repositoryText(env.host, org.id, repo, path)
    } catch (err) {
      if (!(err instanceof ApiError)) throw err
      if (err.code === 'not_found') throw new McpToolFailure('not_found', `path: ${err.message}`)
      throw new McpToolFailure('unavailable', `${repo.fullName} cannot be read now. Try again shortly, or tell the person.`)
    }
    repository = { repositoryId: repo.id, fullName: repo.fullName, path }
    takenOver = requirements?.length ? requirements : undefined
    const wrong = strangers((requirements ?? []).map((r) => ({ id: r.route, requirements: r.requirements })), known)
    if (wrong.length > 0) throw new McpToolFailure('invalid_input', `requirements: the spec has no such acceptance criterion: ${listed(wrong, 600)}. Use the ids of its requirements (1.2).`)
  }

  const draft = await readDraft(env, query, projectId, spec.slug, input.name, text!, takenOver)
  const errors = { errors: draft.errors, count: draft.errorCount }
  const without = routesWithout(draft, known)
  const routes = draft.routes.slice(0, AGENT_CHAT_LIMITS.contractRoutes).map((r) => ({ route: r.id.slice(0, 1000), requirements: r.requirements }))
  if (repository) {
    if (draft.secret) throw new McpToolFailure('secret_found', SECRET_IN_CONTRACT)
    if (!draft.format) {
      const problems = draft.errors.map((e) => `line ${e.line}: ${e.message}`)
      throw new McpToolFailure('invalid_input', `path: the file is no OpenAPI or AsyncAPI file that can be read. ${listed(problems, 600, draft.errorCount - problems.length)}`, errors)
    }
    if (draft.unknown.length > 0) throw new McpToolFailure('invalid_input', `requirements: the file has no such route: ${listed(draft.unknown, 700)}. Name a route by its method and path as the file has them.`)
    if (without.length > 0 && !takenOver) {
      return {
        result: { proposal: null, routes, routeCount: draft.routeCount },
        text: `Nothing is proposed yet. ${repository.path} has ${draft.routeCount} ${draft.routeCount === 1 ? 'route' : 'routes'}; say which acceptance criteria of ${spec.slug} each is for, and call propose_contract again with requirements (leave out a route this spec is not about):\n${routes.map((r) => `- ${r.route}${r.requirements.length > 0 ? ` (names ${r.requirements.join(', ')})` : ''}`).join('\n')}`,
      }
    }
  } else {
    const refused = draftRefusal(draft, known)
    if (refused) throw new McpToolFailure(refused.code, refused.message, refused.code === 'invalid_input' && draft.errorCount > 0 ? errors : undefined)
  }

  const proposed = await propose(deps, ctx, 'propose_contract', place, async (tx) => ({
    kind: 'contract',
    summary: input.summary,
    spec: await open(tx),
    name: input.name,
    format: draft.format!,
    text: repository ? null : draft.text,
    repository,
    ...(repository && takenOver ? { takenOver: [...takenOver] } : {}),
    routes,
    routeCount: draft.routeCount,
    // what the agent chose the routes for; a file taken over may name others by itself
    ...draftedFrom(texts, (repository ? (takenOver ?? []) : draft.routes).flatMap((r) => r.requirements)),
  }))
  return { result: { ...proposed.result, routes, routeCount: draft.routeCount }, text: `${proposed.text}${notes(draft, without, repository !== null)}` }
})

/** What the agent should tell the person about a file taken over. */
function notes(draft: ContractDraft, without: readonly string[], fromRepository: boolean): string {
  if (!fromRepository) return ''
  const said: string[] = []
  if (without.length > 0) said.push(`${without.length} of its routes name no requirement: ${listed(without, 400)}.`)
  if (draft.skipped.length > 0) said.push(`The requirements of these routes cannot be written into the file (it names others for them, or describes them elsewhere): ${listed(draft.skipped, 400)}.`)
  if (draft.errorCount > 0) said.push(`The file has ${draft.errorCount} ${draft.errorCount === 1 ? 'error' : 'errors'}, which the document will show under Comments, Checks, with ${draft.errorCount === 1 ? 'its line' : 'their lines'}.`)
  return said.length > 0 ? ` Tell the person: ${said.join(' ')}` : ''
}
