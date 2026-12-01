/**
 * What a load scenario does inside one workspace through the gateway, the same locally and in staging: the model
 * connection the runner's turns use, and the repository checkout a session works in, trusted by the workspace's owner
 * as the web app's trust step does (RUN-05), so the agent's commands run without asking.
 */
import type { GatewayRpc } from './gateway.ts'

/** The fake model key; not a secret (the fake models accept any). */
export const LOAD_MODEL_KEY = 'load-fake-model-key'

/** Makes an "OpenAI Compatible" connection to the load model the workspace's default, as the runner-fake-llm seed does. */
export async function useLoadModel(rpc: Pick<GatewayRpc, 'invoke'>, baseUrl: string, modelId: string): Promise<string> {
  const { apiSetupMethodToConnectionSetup } = await import('@nexgile/app-ui/renderer/hooks/useOnboarding.ts')
  const connections = ((await rpc.invoke('LLM_Connection:list')) as Array<{ slug: string; baseUrl?: string }> | null) ?? []
  const existing = connections.find((c) => c.baseUrl === baseUrl)
  const setup = apiSetupMethodToConnectionSetup(
    'pi_api_key',
    { credential: LOAD_MODEL_KEY, baseUrl, connectionDefaultModel: modelId, models: [modelId], piAuthProvider: 'openai', modelSelectionMode: 'userDefined3Tier', customEndpoint: { api: 'openai-completions' as const } },
    existing?.slug ?? null,
    new Set(connections.map((c) => c.slug)),
  )
  const result = (await rpc.invoke('settings:setupLlmConnection', setup)) as { success: boolean; error?: string }
  if (!result?.success) throw new Error(`settings:setupLlmConnection failed: ${result?.error ?? 'unknown error'}`)
  await rpc.invoke('LLM_Connection:setDefault', setup.slug)
  return setup.slug
}

interface CloudStatus {
  repositories: Array<{ nameWithOwner: string; path: string; state: string; trusted: unknown }>
}

/**
 * The path of the workspace's first repository checkout, waiting until it is cloned, and trusted at the HEAD its
 * trust summary shows (`cloud-workspace:trust-repository`, the owner's step); the caller must be the owner.
 */
export async function trustedCheckout(rpc: Pick<GatewayRpc, 'invoke'>, timeoutMs = 120_000, pollMs = 2_000): Promise<string> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const status = await rpc.invoke<CloudStatus>('cloud-workspace:get-status')
    const repo = status?.repositories?.find((r) => r.state === 'ready')
    if (repo) {
      if (!repo.trusted) {
        const summary = await rpc.invoke<{ headSha?: string }>('cloud-workspace:get-trust-summary', repo.path)
        if (!summary?.headSha) throw new Error(`${repo.nameWithOwner}: its trust summary has no HEAD`)
        await rpc.invoke('cloud-workspace:trust-repository', repo.path, summary.headSha)
      }
      return repo.path
    }
    if (Date.now() > deadline) throw new Error(`no repository of the workspace is cloned after ${timeoutMs / 1000} s (${JSON.stringify(status?.repositories?.map((r) => [r.nameWithOwner, r.state]) ?? [])})`)
    await Bun.sleep(pollMs)
  }
}
