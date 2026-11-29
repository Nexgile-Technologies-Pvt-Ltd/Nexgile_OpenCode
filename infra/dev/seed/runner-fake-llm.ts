/**
 * Seed `runner-fake-llm` (OPS-01 step 7): the host runner answers chats with the fake model, so
 * tasks run with no API key and no cost.
 *
 * 1. When the host runner has no workspace, create `stack-dev` at infra/.data/runner-1/workspace
 *    with the RPC call `workspaces:create` (as the CLI's --validate-server does).
 * 2. Add an "OpenAI Compatible" custom-endpoint connection through `settings:setupLlmConnection`,
 *    with the payload the desktop's Add connection screen builds (`apiSetupMethodToConnectionSetup`),
 *    base URL http://127.0.0.1:4120/v1 and model fake-model, and make it the default with
 *    `LLM_Connection:setDefault`.
 * With `--llm=real` it adds nothing: the developer enters their own key in the web app (WEB-06).
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { FAKE_LLM_MODEL } from '../fake-llm-config.ts'
import type { DevSeed, SeedContext } from './index.ts'

export const STACK_WORKSPACE_NAME = 'stack-dev'
/** The fake model accepts any key; this one is not a secret. */
export const FAKE_LLM_KEY = 'fake-key-for-the-local-stack'

export function fakeLlmBaseUrl(env: Record<string, string>): string {
  return `http://127.0.0.1:${env.NEXGILE_DEV_LLM_PORT ?? '4120'}/v1`
}

interface ConnectionSummary { slug: string; baseUrl?: string }

export const runnerFakeLlm: DevSeed = {
  name: 'runner-fake-llm',
  version: 1,
  services: ['runner', 'fake-llm'],
  async ready(ctx) {
    if (ctx.llm === 'real') return { skip: '--llm=real: enter your own model key in the web app' }
    return true
  },
  async run(ctx: SeedContext) {
    // Loaded here, so cloud:status and cloud:doctor never load the CLI client or the renderer hook.
    const { CliRpcClient } = await import('../../../apps/cli/src/client.ts')
    const { apiSetupMethodToConnectionSetup } = await import('@nexgile/app-ui/renderer/hooks/useOnboarding.ts')
    const client = new CliRpcClient(ctx.runnerUrl, { token: ctx.runnerToken, requestTimeout: 60_000, connectTimeout: 15_000 })
    await client.connect()
    try {
      const workspaces = (await client.invoke('workspaces:get')) as Array<{ id: string; name?: string }>
      if (!workspaces?.length) {
        const dir = join(ctx.dataDir, 'runner-1', 'workspace')
        mkdirSync(dir, { recursive: true })
        const ws = (await client.invoke('workspaces:create', dir, STACK_WORKSPACE_NAME)) as { id: string }
        ctx.log(`created workspace ${STACK_WORKSPACE_NAME} (${ws.id}) at ${dir}`)
      }

      const baseUrl = fakeLlmBaseUrl(ctx.env)
      const connections = ((await client.invoke('LLM_Connection:list')) as ConnectionSummary[] | null) ?? []
      const existing = connections.find(c => c.baseUrl === baseUrl)
      const setup = apiSetupMethodToConnectionSetup('pi_api_key', {
        credential: FAKE_LLM_KEY,
        baseUrl,
        connectionDefaultModel: FAKE_LLM_MODEL,
        models: [FAKE_LLM_MODEL],
        piAuthProvider: 'openai',
        modelSelectionMode: 'userDefined3Tier',
        customEndpoint: { api: 'openai-completions' },
      }, existing?.slug ?? null, new Set(connections.map(c => c.slug)))
      const result = (await client.invoke('settings:setupLlmConnection', setup)) as { success: boolean; error?: string }
      if (!result?.success) throw new Error(`settings:setupLlmConnection failed: ${result?.error ?? 'unknown error'}`)
      await client.invoke('LLM_Connection:setDefault', setup.slug)
      ctx.log(`connection ${setup.slug} (OpenAI Compatible, ${baseUrl}, ${FAKE_LLM_MODEL}) is the default`)
    } finally {
      client.destroy()
    }
  },
}
