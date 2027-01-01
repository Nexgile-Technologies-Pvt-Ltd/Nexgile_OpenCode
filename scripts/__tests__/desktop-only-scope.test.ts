/**
 * Issue #7: the desktop app ships on its own.
 *
 * Guards against the removed surfaces coming back: the old web UI, the messaging
 * gateway (Telegram / WhatsApp / Lark) and its worker, remote-server
 * workspaces, server mode, and shipping the internal CLI / headless server.
 *
 * The cloud and collaborative-specs products (docs/platform-restructure-plan.md)
 * are separate deployables in apps/web, apps/cloud-runner and apps/platform-api.
 * They must never be bundled into, or depended on by, the desktop app.
 */
import { describe, expect, it } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { RPC_CHANNELS } from '../../packages/protocol/src/channels.ts'
import { SETTINGS_PAGES } from '@nexgile/app-ui/shared/settings-registry'

const ROOT = join(import.meta.dir, '..', '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf-8')
const json = (p: string) => JSON.parse(read(p))

describe('desktop-only product scope (issue #7)', () => {
  it('has no web UI, viewer, messaging packages or server Dockerfile', () => {
    for (const p of [
      'apps/webui',
      'apps/viewer',
      'packages/messaging-gateway',
      'packages/messaging-whatsapp-worker',
      'packages/server-core/src/webui',
      'Dockerfile.server',
      'scripts/build-server.ts',
      'scripts/install-server.sh',
      'scripts/build-wa-worker.ts',
    ]) {
      expect({ path: p, exists: existsSync(join(ROOT, p)) }).toEqual({ path: p, exists: false })
    }
  })

  it('keeps the CLI and headless server private (internal test tools only)', () => {
    for (const p of ['apps/test-client/package.json', 'packages/server/package.json']) {
      const pkg = json(p)
      expect({ p, private: pkg.private }).toEqual({ p, private: true })
      expect({ p, bin: pkg.bin }).toEqual({ p, bin: undefined })
    }
  })

  it('the desktop app does not depend on the messaging gateway, CLI or headless server', () => {
    const pkg = json('apps/electron/package.json')
    const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies }
    for (const name of ['@nexgile/messaging-gateway', '@nexgile/messaging-whatsapp-worker', '@nexgile/server', '@nexgile/test-client']) {
      expect(deps[name]).toBeUndefined()
    }
  })

  it('the desktop app does not depend on the cloud or specs services', () => {
    const pkg = json('apps/electron/package.json')
    const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies }
    for (const name of ['@nexgile/web', '@nexgile/cloud-runner', '@nexgile/platform-api', '@nexgile/db']) {
      expect({ name, dep: deps[name] }).toEqual({ name, dep: undefined })
    }
    const builder = read('apps/electron/electron-builder.yml')
    for (const path of ['apps/web', 'cloud-runner', 'platform-api', 'packages/db']) {
      expect(builder).not.toContain(path)
    }
  })

  it("the desktop's cloud and work items code imports nothing from apps/ (HND-03)", () => {
    const offending: string[] = []
    const walk = (dir: string): void => {
      for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`
        if (entry.isDirectory()) walk(path)
        else if (/\.(ts|tsx)$/.test(entry.name)) {
          const text = read(path)
          // a relative path into apps/, or a package of the cloud services
          const imports = [...text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g)].map(m => m[1]!)
          for (const spec of imports) {
            if (/(^|\/)apps\//.test(spec) || /^@nexgile\/(web|cloud-runner|platform-api|db)(\/|$)/.test(spec)) offending.push(`${path}: ${spec}`)
          }
        }
      }
    }
    for (const dir of ['packages/server-core/src/work-items', 'packages/server-core/src/cloud']) walk(dir)
    expect(offending).toEqual([])
  })

  it('release packaging ships no messaging worker, CLI or headless server', () => {
    const builder = read('apps/electron/electron-builder.yml')
    expect(builder).not.toContain('messaging-whatsapp-worker')
    expect(builder).not.toContain('packages/server/')
    expect(builder).not.toContain('apps/test-client')
    expect(builder).not.toContain('webui')
  })

  it('has no root scripts that build or run the web UI, server releases or the WhatsApp worker', () => {
    const scripts = Object.keys(json('package.json').scripts ?? {})
    expect(scripts.filter(s => s.startsWith('webui:'))).toEqual([])
    expect(scripts.filter(s => /^server:build(?!:subprocess$)/.test(s))).toEqual([])
    expect(scripts).not.toContain('server:prod')
    expect(scripts).not.toContain('build:wa-worker')
  })

  it('has no Messaging or Server pages in Settings', () => {
    const ids = SETTINGS_PAGES.map(p => p.id as string)
    expect(ids).not.toContain('messaging')
    expect(ids).not.toContain('server')
  })

  it('has no messaging, remote-connection or server-mode RPC channels', () => {
    const channels = RPC_CHANNELS as Record<string, Record<string, string>>
    expect(channels.messaging).toBeUndefined()
    expect(channels.remote).toBeUndefined()
    expect(channels.workspaces.UPDATE_REMOTE).toBeUndefined()
    const all = Object.values(channels).flatMap(group => Object.values(group))
    expect(all.filter(c => c.startsWith('messaging:'))).toEqual([])
    expect(all).not.toContain('settings:getServerConfig')
    expect(all).not.toContain('settings:setServerConfig')
  })

  it('offers no "Connect to remote server" step when adding a workspace', () => {
    const dir = 'packages/app-ui/src/renderer/components/workspace'
    expect(readdirSync(join(ROOT, dir)).filter(f => /remote/i.test(f))).toEqual([])
    const choice = read(`${dir}/AddWorkspaceStep_Choice.tsx`)
    expect(choice).not.toMatch(/connectRemote/i)
  })

  // HND-05 (#470): a cloud workspace is opened from Nexgile Cloud's own list, never from an address or a token
  it('opens a cloud workspace with no address or token field, and only for a cloud workspace target', () => {
    const step = read('packages/app-ui/src/renderer/components/workspace/AddWorkspaceStep_OpenCloud.tsx')
    expect(step).not.toMatch(/<input\b|<Input\b/)
    expect(step).not.toMatch(/type="password"/)
    // No form state for an address or a token (its comments may say there is none)
    const code = step.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
    expect(code).not.toMatch(/useState[^\n]*(token|url|address)/i)
    expect(code).not.toMatch(/\b(token|url|address)\b/i)
    expect(step).not.toMatch(/remote/i)

    // The routed client's factory takes a CloudWorkspaceTarget only, and the preload's builds the gateway address from it
    const routed = read('packages/app-ui/src/transport/routed-client.ts')
    expect(routed).toMatch(/export type WorkspaceClientFactory = \(cloud: CloudWorkspaceTarget, onToken: \(expiresAt: number\) => void\) => WsRpcClient/)
    expect(routed.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')).not.toMatch(/RemoteServerConfig|remoteServer/)
    const preload = read('apps/electron/src/preload/bootstrap.ts')
    expect(preload).toMatch(/setClientFactory\(\(cloud: CloudWorkspaceTarget, onToken\) =>/)
    expect(preload).toMatch(/cloudWorkspaceRpcUrl\(cloud\.apiUrl, cloud\.orgId, cloud\.workspaceId\)/)
  })

  it('the desktop app still depends on none of the cloud platform\'s own packages', () => {
    const pkg = json('apps/electron/package.json') as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    for (const name of ['@nexgile/platform-api', '@nexgile/web', '@nexgile/cloud-runner', '@nexgile/db']) {
      expect([name, deps.includes(name)]).toEqual([name, false])
    }
  })
})
