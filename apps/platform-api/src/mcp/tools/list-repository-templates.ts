/**
 * `list_repository_templates` (SCP-9): what the organisation starts new repositories from, the rule for their names and
 * the accounts they can go to (specs/repository-templates.ts), as the person in the project. With `name`, whether that
 * name follows the rule; with `template` and `name`, the address of the form in the project's settings filled in with
 * both. The agent proposes: a person opens the form, which checks the name with the Git host, and creates the
 * repository on the host's own page. No tool creates one, and this one asks no host.
 *
 * - Every client with `specs:read` has it.
 * - `feature_disabled`, and not listed, while the kill switch `specs.repository_templates` is off.
 * - No name, purpose or rule goes into a log line or an audit entry.
 */
import { isRepositoryName, repositoryNameFits } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { authorizeSpecs, SpecsForbidden, SpecsNotFound } from '../../specs/authz.ts'
import { listTemplates, REPOSITORY_TEMPLATES_FLAG } from '../../specs/repository-templates.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, findOne, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'

/** What the tool answers while `specs.repository_templates` is off. */
export const REPOSITORY_TEMPLATES_OFF = 'New repositories from templates are turned off for now in this organisation: a person creates the repository on the Git host and connects it in the project settings.'

export const repositoryTemplatesOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean =>
  deps.app.flags.isEnabled(REPOSITORY_TEMPLATES_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

export const listRepositoryTemplatesTool = defineSpecsTool('list_repository_templates', async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => repositoryTemplatesOn(deps, ctx, o.id))
  if (orgs.length === 0) throw new McpToolFailure('feature_disabled', REPOSITORY_TEMPLATES_OFF, { flag: REPOSITORY_TEMPLATES_FLAG })
  const found = await findOne(deps, ctx, orgs, 'list_repository_templates', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const { list, mayStart } = await inOrg(deps, ctx, found.org, 'list_repository_templates', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'project.view', { projectId: found.hit.id })
    // the person's own right, not the token's: the form is opened in the web app
    const mayStart = await authorizeSpecs(tx, { userId: ctx.actor.userId, source: ctx.actor.source }, 'repositories.manage', { projectId: found.hit.id }, deps.app.authorizer).then(
      () => true,
      (err: unknown) => {
        if (err instanceof SpecsForbidden || err instanceof SpecsNotFound) return false
        throw err
      },
    )
    return { list: await listTemplates(tx, deps.app.git.github.webUrl, found.org.standing, true), mayStart }
  })
  const templates = list.items.map((t) => ({ id: t.id, repository: t.fullName, host: t.host, purpose: t.purpose, mayUse: t.mayUse && mayStart }))
  const wanted = input.template?.toLowerCase()
  const chosen = wanted === undefined ? null : (templates.find((t) => t.id === wanted || t.repository.toLowerCase() === wanted) ?? null)
  if (wanted !== undefined && !chosen) throw new McpToolFailure('not_found', 'The organisation has no such repository template.')
  const name = input.name === undefined ? null : { name: input.name, fitsRule: isRepositoryName(input.name) && repositoryNameFits(list.nameRule, input.name) }
  const query = new URLSearchParams({ ...(chosen?.mayUse ? { template: chosen.id } : {}), ...(name ? { name: name.name } : {}) }).toString()
  const formUrl = mayStart ? `${projectUrl(deps, found.org.slug, found.hit.key)}/settings/repositories${query ? `?${query}` : ''}#new-repository` : null

  const lines = templates.map((t) => `- **${t.repository}** (${t.host})${t.mayUse ? '' : ' (not for this person)'}: ${oneLine(t.purpose)}`)
  const text = [lines.length > 0 ? 'What the organisation starts new repositories from:' : 'The organisation has no repository templates yet: an owner or admin adds them in its Git settings.', ...lines]
  text.push(list.nameRule === null ? 'New repositories may have any name.' : `New names follow the rule \`${list.nameRule}\` (\`*\` stands for any characters, \`{a,b}\` for one of the words).`)
  if (list.owners.length > 0) text.push(`They can go to ${list.owners.slice(0, SPECS_MCP_LIMITS.repositoryOwners).map((o) => `${o.owner} (${o.host})`).join(', ')}.`)
  if (name) text.push(name.fitsRule ? `The name ${name.name} follows the rule. The form asks the Git host whether it is free.` : `The name does not fit: ${isRepositoryName(name.name) ? 'it does not follow the rule' : 'a repository name has letters, digits, ".", "_" and "-" only'}.`)
  text.push(formUrl ? `A person starts the repository here: ${formUrl}` : 'This person may not add repositories to the project: a project admin can.')
  return {
    result: {
      project: { id: found.hit.id, key: found.hit.key, name: found.hit.name },
      templates,
      nameRule: list.nameRule,
      owners: list.owners.slice(0, SPECS_MCP_LIMITS.repositoryOwners).map((o) => ({ host: o.host, owner: o.owner })),
      name,
      formUrl,
    },
    text: text.join('\n'),
  }
})
