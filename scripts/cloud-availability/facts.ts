/**
 * What the code says about each RPC channel, for the cloud channel table's draft rules and report
 * (RUN-10, `packages/shared/src/protocol/cloud-availability.ts`):
 * - its namespace (the `RPC_CHANNELS` key) and whether it is LOCAL_ONLY;
 * - whether `registerCoreRpcHandlers` registers a handler for it (measured with a fake `RpcServer`
 *   and a temporary config folder, as the runner registers them);
 * - whether the renderer calls it (`invoke(...)`) or listens to it (`listener(...)`) in `channel-map.ts`;
 * - whether server-core or the desktop main process names it (where a push comes from).
 *
 * Importing this module sets `NEXGILE_CONFIG_DIR` to a temporary folder before the engine loads, so
 * nothing touches the person's own config.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const ROOT = join(import.meta.dir, '..', '..')

export interface ChannelFacts {
  channel: string
  /** The `RPC_CHANNELS` key it is under, for example `browserPane`. */
  namespace: string
  local: boolean
  handledByCore: boolean
  /** `invoke(...)` in channel-map.ts. */
  rendererInvokes: boolean
  /** `listener(...)` in channel-map.ts. */
  rendererListens: boolean
  /** Named in packages/server-core/src (outside tests). */
  namedInServerCore: boolean
  /** Named in apps/electron/src/main (outside tests). */
  namedInDesktopMain: boolean
}

const configDir = mkdtempSync(join(tmpdir(), 'cloud-availability-'))
process.env.NEXGILE_CONFIG_DIR = configDir
process.on('exit', () => rmSync(configDir, { recursive: true, force: true }))

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '__tests__' || /\.test\.tsx?$/.test(name)) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) sourceFiles(path, out)
    else if (/\.tsx?$/.test(name)) out.push(path)
  }
  return out
}

/** Channels named in a source tree, as `RPC_CHANNELS.<ns>.<KEY>` or as the quoted value. */
function namedIn(dir: string, byRef: Map<string, string>, all: Set<string>): Set<string> {
  const out = new Set<string>()
  for (const file of sourceFiles(dir)) {
    const text = readFileSync(file, 'utf8')
    for (const m of text.matchAll(/RPC_CHANNELS\.([A-Za-z_]+)\.([A-Z0-9_]+)/g)) {
      const value = byRef.get(`${m[1]}.${m[2]}`)
      if (value) out.add(value)
    }
    for (const m of text.matchAll(/['"`]([A-Za-z_-]+:[A-Za-z_:-]+)['"`]/g)) if (all.has(m[1]!)) out.add(m[1]!)
  }
  return out
}

let cached: ChannelFacts[] | undefined

export async function channelFacts(): Promise<ChannelFacts[]> {
  if (cached) return cached
  const protocol = await import('@nexgile/shared/protocol')
  const { registerCoreRpcHandlers } = await import('@nexgile/server-core/handlers/rpc')
  const { createHeadlessPlatform } = await import('@nexgile/server-core/runtime')
  const { CHANNEL_MAP } = await import('@nexgile/app-ui/transport/channel-map')

  const handled = new Set<string>()
  const server = {
    handle: (channel: string) => { handled.add(channel) },
    push() {},
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
  }
  // Registration only: no handler runs, so the session manager answers nothing.
  const sessionManager = new Proxy({}, { get: (_t, p) => (p === 'waitForInit' ? () => new Promise(() => {}) : () => undefined) })
  registerCoreRpcHandlers(server as never, { sessionManager, platform: createHeadlessPlatform(), oauthFlowStore: {} } as never, {} as never)

  const invokes = new Set<string>()
  const listens = new Set<string>()
  for (const entry of Object.values(CHANNEL_MAP) as Array<{ type: string; channel: string }>) {
    ;(entry.type === 'listener' ? listens : invokes).add(entry.channel)
  }

  const byRef = new Map<string, string>()
  const namespaceOf = new Map<string, string>()
  for (const [ns, group] of Object.entries(protocol.RPC_CHANNELS)) {
    for (const [key, value] of Object.entries(group as Record<string, string>)) {
      byRef.set(`${ns}.${key}`, value)
      namespaceOf.set(value, ns)
    }
  }
  const all = new Set(protocol.getAllChannelValues())
  const core = namedIn(join(ROOT, 'packages/server-core/src'), byRef, all)
  const main = namedIn(join(ROOT, 'apps/electron/src/main'), byRef, all)

  cached = [...all].map(channel => ({
    channel,
    namespace: namespaceOf.get(channel)!,
    local: protocol.LOCAL_ONLY_CHANNELS.has(channel),
    handledByCore: handled.has(channel),
    rendererInvokes: invokes.has(channel),
    rendererListens: listens.has(channel),
    namedInServerCore: core.has(channel),
    namedInDesktopMain: main.has(channel),
  }))
  return cached
}
