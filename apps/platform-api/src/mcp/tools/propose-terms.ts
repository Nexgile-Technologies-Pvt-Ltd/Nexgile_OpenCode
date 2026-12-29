/**
 * `propose_terms` (DSI-4): words the chat's agent collected for its project's list of terms. Each is a row of the list
 * in state `proposed`, written by the person through their agent: nothing uses it (no check, no prompt, no export) until
 * a person agrees to it in Project settings, Terms. A word that the project's or the organisation's list already has (in
 * that language, where the agent says one) is left as it is, whatever the agent says about it.
 *
 * Only from an Ask the agent answer (chat-only), in the chat's project, with the token's `specs.document.suggest` (a
 * proposal) and by a person whose role may edit the project's documents, as for a term they add themselves. The list's
 * 500 terms bound it. Kill switch `specs.terms`.
 */
import { SpecsForbidden } from '../../specs/authz.ts'
import type { SpecsContext } from '../../specs/store.ts'
import { proposeTerms, TERMS_FLAG } from '../../specs/terms.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { TERMS_OFF, termsOn } from './list-terms.ts'
import { authorizeAction, inOrg, projectUrl } from './lookup.ts'
import { turnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

const FORBIDDEN = 'Only people who may edit the documents of this project add terms to its list: put the words and their meanings in your answer instead.'

export const proposeTermsTool = defineSpecsTool('propose_terms', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'propose_terms')
  if (!termsOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', TERMS_OFF, { flag: TERMS_FLAG })
  const app = deps.app
  const service: SpecsContext = {
    audit: app.auditSink,
    limits: app.config.specs,
    now: app.now,
    onLimit: (limit) => app.metrics.specsLimitReached.inc({ limit }),
    onActivityJob: (subscriber) => app.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
  }
  const { key, done } = await inOrg(deps, ctx, place.org, 'propose_terms', async (tx) => {
    const { scopes: _tokenScopes, ...person } = ctx.actor
    try {
      await authorizeAction(deps, tx, ctx.actor, 'document.suggest', { projectId: place.projectId })
      await authorizeAction(deps, tx, person, 'document.edit', { projectId: place.projectId })
    } catch (err) {
      if (err instanceof SpecsForbidden) throw new McpToolFailure('forbidden', FORBIDDEN)
      throw err
    }
    const [project] = await tx.named('mcp.propose_terms.project')<{ key: string }>`select key from spec_projects where id = ${place.projectId} and org_id = ${tx.orgId}`
    return {
      key: project?.key ?? '',
      done: await proposeTerms(
        tx,
        service,
        changeActorOf(ctx),
        place.projectId,
        input.terms.map((t) => ({ term: t.term, meaning: t.meaning, allowed: t.allowed ?? [], avoid: t.avoid ?? [], exceptions: t.exceptions ?? [], codeName: t.codeName ?? null, language: t.language })),
      ),
    }
  })
  const url = `${projectUrl(deps, place.org.slug, key)}/settings/terms`
  const of = (result: (typeof done)[number]['result']) => done.filter((t) => t.result === result).map((t) => t.term)
  const [added, exists, full, several] = [of('added'), of('exists'), of('full'), of('several')]
  const text = [
    added.length > 0 ? `Proposed ${added.length} term${added.length === 1 ? '' : 's'}: ${added.join(', ')}. Nothing uses ${added.length === 1 ? 'it' : 'them'} until a person agrees: ${url}` : `No term was added: ${url}`,
    ...(exists.length > 0 ? [`Already in the list, and left as they are: ${exists.join(', ')}.`] : []),
    ...(several.length > 0
      ? [`Not added, because one term names one thing: ${several.map((term) => `"${term}"`).join(', ')}. Propose each word in it as a term of its own, with its own meaning; another word for the same thing goes in allowed.`]
      : []),
    ...(full.length > 0 ? [`The list is full (500 terms), so these were not added: ${full.join(', ')}.`] : []),
  ].join('\n')
  return { result: { terms: done, url }, text }
}, { isTried: true })
