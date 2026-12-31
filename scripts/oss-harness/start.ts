/**
 * A place of one's own to test in, made in about a minute: the person's organisation with both systems on the fake
 * GitHub, DeepSeek as its model, and a project for each system. What the product does while somebody signs up, connects a
 * repository or an AI provider is tested by hand, in a second organisation (docs/test-scenarios/open-source/README.md).
 */
import { join } from 'node:path'
import type { PlatformClient } from '@nexgile/platform-client'
import { fakeGithubHelpers, signedInRequestContext } from '../../apps/web/e2e/support/fixtures.ts'
import { platformClient } from '../../apps/web/e2e/support/platform.ts'
import { loadIntoGitHub } from './code.ts'
import { readJson, writeJson } from './coverage.ts'
import { MODELS } from './recorder.ts'
import { assignmentOf, projectKeys } from './repositories.ts'

const OWNER = 'owner@acme.test'
/** The stack's fake model as a runner container reaches it. */
const MODEL_URL = `http://host.docker.internal:${process.env.NEXGILE_DEV_LLM_PORT || 4120}/v1`

export interface Place {
  dev: string
  owner: string
  orgId: string
  orgSlug: string
  account: string
  projects: Record<'main' | 'old', { id: string; key: string; repository: string }>
}

export const placeFile = (dataDir: string, dev: string): string => join(dataDir, 'oss-harness', `${dev}.json`)

/** The recorder's models as the organisation's AI connection, and the default one, which every question gets. */
export async function connectModels(api: Pick<PlatformClient, 'call'>, orgId: string, defaultModel: string = MODELS[0].id): Promise<void> {
  const params = { orgId }
  await api.call('ai.connections.create', {
    params,
    body: {
      slug: 'deepseek', name: 'DeepSeek', presetId: 'custom', providerType: 'pi_compat', baseUrl: MODEL_URL, models: MODELS.map(m => m.id), defaultModel,
      modelDetails: Object.fromEntries(MODELS.map(({ id, prices, limits }) => [id, {
        contextWindow: limits.context, maxOutputTokens: limits.output, readsImages: limits.images, inputPrice: prices.input, cachedInputPrice: prices.cached, outputPrice: prices.output,
      }])),
      apiKey: 'the-recorder-adds-the-real-one', workspaceScope: 'all',
    },
  })
  const { policy } = await api.call('ai.policy.get', { params })
  await api.call('ai.policy.put', {
    params,
    body: {
      expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode,
      allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'deepseek',
    },
  })
}

export async function startPlace(o: { dataDir: string; dev: string; say: (line: string) => void }): Promise<Place> {
  const known = readJson<Place | null>(placeFile(o.dataDir, o.dev), null)
  const { request } = await signedInRequestContext(OWNER)
  const github = fakeGithubHelpers()
  try {
    const api = platformClient(request)
    if (known && await api.call('orgs.get', { params: { orgId: known.orgId } }).then(() => true, () => false)) return known
    const assignment = assignmentOf(o.dev)
    const suffix = Date.now().toString(36).slice(-5)
    const slug = `${o.dev}-${suffix}`
    const { org } = await api.call('orgs.create', { body: { name: `${assignment.company} ${suffix}`, slug } })
    const params = { orgId: org.id }
    await github.helpers.installApp({ id: org.id, slug, name: org.name, owner: { email: OWNER, userId: '' } }, { account: slug, repositories: ['hello-world'] })
    o.say(`organisation ${org.name} (${slug}), the GitHub App installed on ${slug}`)

    const names: Record<'main' | 'old', string> = { main: '', old: '' }
    for (const side of ['main', 'old'] as const) {
      const { upstream } = assignment[side]
      o.say(`cloning ${upstream}`)
      names[side] = await loadIntoGitHub({ dataDir: o.dataDir, repository: assignment[side], account: slug })
    }
    await api.call('repositories.sync', { params, body: {} })
    const ids = await repositoryIds(names)

    await connectModels(api, org.id)
    o.say(`AI connection "DeepSeek": ${MODELS.map(m => `${m.id} is ${m.upstream}`).join(', ')}`)

    const projects = {} as Place['projects']
    for (const side of ['main', 'old'] as const) {
      const key = projectKeys(assignment)[side]
      const project = await api.call('specs.projects.create', { params, body: { name: side === 'main' ? assignment.main.name : `${assignment.old.name} (old)`, key, visibility: 'organisation', description: null } })
      await api.call('specs.repositories.connect', { params: { ...params, projectId: project.id }, body: { gitRepositoryId: ids[side] } })
      projects[side] = { id: project.id, key, repository: names[side] }
      o.say(`project ${key} with ${names[side]}`)
    }
    const place: Place = { dev: o.dev, owner: OWNER, orgId: org.id, orgSlug: slug, account: slug, projects }
    writeJson(placeFile(o.dataDir, o.dev), place)
    return place

    async function repositoryIds(wanted: Record<'main' | 'old', string>): Promise<Record<'main' | 'old', string>> {
      for (const deadline = Date.now() + 60_000; ;) {
        const { items } = await api.call('repositories.list', { params, query: { limit: 100 } })
        const id = (name: string) => items.find(r => r.fullName.toLowerCase() === name.toLowerCase())?.id
        const main = id(wanted.main)
        const old = id(wanted.old)
        if (main && old) return { main, old }
        if (Date.now() > deadline) throw new Error(`the platform did not list ${wanted.main} and ${wanted.old} within a minute`)
        await Bun.sleep(1_000)
      }
    }
  } finally {
    await github.dispose()
    await request.dispose()
  }
}
