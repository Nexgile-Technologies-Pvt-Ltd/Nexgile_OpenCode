/**
 * `link_pull_request` (HND-01 step 4): link a GitHub pull request to an item through SPC-10's `addLink` with origin
 * `mcp`. Its repository must be connected to the item's project (`repository_not_connected`); the same pull request
 * linked again answers the existing link. SPC-12 reads its title and state later.
 */
import { ApiError } from '../../http/errors.ts'
import { projectRepositories } from '../../specs/design-docs/project-repositories.ts'
import { addLink } from '../../specs/work-items/service.ts'
import { keyOf, readItem } from '../../specs/work-items/records.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, findOne, findVisibleItem, inOrg, organisationsOf } from './lookup.ts'
import { changeActorOf, workItemsContextOf } from './services.ts'

const listed = (names: readonly string[]) => `${names.slice(0, 10).join(', ')}${names.length > 10 ? ` and ${names.length - 10} more` : ''}`

type PrState = 'open' | 'draft' | 'merged' | 'closed'

export const linkPullRequestTool = defineSpecsTool('link_pull_request', async (deps, input, ctx) => {
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'link_pull_request', `The work item ${input.item}`, (tx) => findVisibleItem(deps, tx, ctx.actor, input.item))
  const { link, key, version, created } = await inOrg(deps, ctx, found.org, 'link_pull_request', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'workItem.write', { projectId: found.hit.projectId })
    const out = await addLink(tx, workItemsContextOf(deps, ctx), changeActorOf(ctx), found.hit.id, { kind: 'pull_request', url: input.url }, 'mcp').catch(async (err: unknown) => {
      if (!(err instanceof ApiError) || err.code !== 'repository_not_connected') throw err
      const names = (await projectRepositories(tx, found.hit.projectId)).map((r) => r.fullName)
      const { repo } = err.details as { repo: string }
      throw new McpToolFailure(
        'repository_not_connected',
        `The repository ${repo} is not connected to the project, which is connected to ${names.length === 0 ? 'none' : listed(names)}. An Admin or Owner of the project connects it in the project's Settings, Repositories. Until then, write the address in a comment with add_comment.`,
        { repo },
      )
    })
    const row = await readItem(tx, found.hit.id)
    if (!row) throw new McpToolFailure('not_found', `The work item ${input.item} was not found, or you cannot open it.`)
    return { ...out, key: keyOf(row), version: row.version }
  })
  const ref = link.ref as { url: string; state?: PrState | null }
  const result = { link: { id: link.id, url: ref.url, state: ref.state ?? null }, version }
  return { result, text: `${created ? 'Linked' : 'Already linked:'} ${ref.url} to **${key}**.` }
})
