/**
 * Seed `runner-fake-llm` (OPS-01 step 7): the host runner answers chats with the fake model, so
 * tasks run with no API key and no cost.
 *
 * 1. Check that the host runner has its workspace: the runner makes its one engine workspace at start,
 *    in its NEXGILE_WORKSPACE_ROOT (infra/.data/runner-1/workspace), because a client cannot create one
 *    in the cloud (`workspaces:create` is not offered there, RUN-10).
 * 2. Add an "OpenAI Compatible" custom-endpoint connection through `settings:setupLlmConnection`,
 *    with the payload the desktop's Add connection screen builds (`apiSetupMethodToConnectionSetup`),
 *    base URL http://127.0.0.1:4120/v1 and model fake-model, and make it the default with
 *    `LLM_Connection:setDefault`.
 * With `--llm=real` it adds nothing: the developer enters their own key in the web app (WEB-06).
 */
import { FAKE_LLM_MODEL } from '../fake-llm-config.ts'
import type { DevSeed, SeedContext } from './index.ts'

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
    const { CliRpcClient } = await import('../../../apps/test-client/src/client.ts')
    const { apiSetupMethodToConnectionSetup } = await import('@nexgile/app-ui/renderer/hooks/useOnboarding.ts')
    const client = new CliRpcClient(ctx.runnerUrl, { token: ctx.runnerToken, requestTimeout: 60_000, connectTimeout: 15_000 })
    await client.connect()
    try {
      const workspaces = (await client.invoke('workspaces:get')) as Array<{ id: string; name?: string }>
      if (!workspaces?.length) throw new Error('the runner has no workspace, although it makes one at start: see its log (bun run cloud:status)')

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
