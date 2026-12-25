/**
 * Makes a project with two versions and 30 changes between them in Acme Dev on the local stack, one of them a raised limit, and prints its
 * address: for somebody from finance who does not know the product and tries to find it in under a minute (STU-7, docs/agents/versions-page.md).
 *
 *   bun run cloud:dev --detach --only=platform-api,web,dev-oidc
 *   bun apps/web/e2e/scripts/thirty-changes.ts
 */
import { refund, thirtyChanges } from '../../src/studio/changes/__tests__/made-up.ts'
import { makeProject } from '../studio/support/projects.ts'
import { openStudio, studioPaths } from '../studio/support/studio.ts'
import { signedInRequestContext, signInPath } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { stack } from '../support/stack.ts'

const OWNER = 'owner@acme.test'
const { request } = await signedInRequestContext(OWNER)
const client = platformClient(request)
const org = (await client.call('orgs.list', {})).items.find(({ slug }) => slug === 'acme-dev')
if (!org) throw new Error('This stack has no organisation acme-dev. Start it with bun run cloud:dev.')
await openStudio(request, org)
const list = (files: Record<string, string>) => Object.entries(files).map(([path, content]) => ({ path, content }))
const project = await makeProject(request, org, 'Refund a customer', list(refund()))
const changed = list(thirtyChanges(refund())).filter(({ path, content }) => refund()[path] !== content)
await client.call('studio.versions.save', { params: { orgId: org.id, projectId: project.id }, body: { base: 1, message: '', files: changed, deleted: [] } })
await request.dispose()
console.log(`${stack.web}${signInPath(OWNER, `${studioPaths.home(org.slug)}/projects/${project.id}/versions?from=1&to=2`)}`)
