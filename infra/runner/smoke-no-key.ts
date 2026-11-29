#!/usr/bin/env bun
/**
 * RUN-02 step 7.5 without a model key: talks to a running runner container over its WebSocket RPC with the
 * engine's own client (`WsRpcClient`, @nexgile/server-core/transport) and checks what needs no model:
 * the handshake, `credentials:healthCheck`, `workspaces:get`, a workspace and a session made and deleted,
 * and an XLSX export of a sheet artifact through `artifacts:export` (which runs the bundled xlsx_tool.py with
 * uv and the image's cached Python packages, so it proves the tool environment and the resources together).
 *
 *   bun infra/runner/smoke-no-key.ts --url ws://127.0.0.1:9100 --token-file <file> [--workspace-folder /data/workspace/smoke]
 *
 * Prints one `PASS <check>` or `FAIL <check>: <why>` line per check and exits 1 on any FAIL. Never prints the token.
 */
import { readFileSync } from 'node:fs'
import { WsRpcClient } from '@nexgile/server-core/transport'

interface Options { url: string; tokenFile: string; workspaceFolder: string }

function parseArgs(argv: string[]): Options {
  const get = (name: string) => {
    const i = argv.indexOf(name)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const url = get('--url') ?? 'ws://127.0.0.1:9100'
  const tokenFile = get('--token-file')
  if (!tokenFile) {
    console.error('usage: bun infra/runner/smoke-no-key.ts --url ws://127.0.0.1:9100 --token-file <file> [--workspace-folder <container path>]')
    process.exit(2)
  }
  return { url, tokenFile, workspaceFolder: get('--workspace-folder') ?? `/data/workspace/smoke-${Date.now()}` }
}

/** A small sheet: a header, numbers and a formula. */
export const SMOKE_SHEET = JSON.stringify({
  sheets: [{
    name: 'Smoke',
    cells: {
      A1: { v: 'Item' }, B1: { v: 'Count' },
      A2: { v: 'Apples' }, B2: { v: 3 },
      A3: { v: 'Pears' }, B3: { v: 4 },
      A4: { v: 'Total' }, B4: { f: 'SUM(B2:B3)' },
    },
  }],
})

const results: Array<{ check: string; ok: boolean; detail: string }> = []

async function check(name: string, fn: () => Promise<string>): Promise<boolean> {
  try {
    const detail = await fn()
    results.push({ check: name, ok: true, detail })
    console.log(`PASS ${name}${detail ? ` (${detail})` : ''}`)
    return true
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    results.push({ check: name, ok: false, detail })
    console.log(`FAIL ${name}: ${detail}`)
    return false
  }
}

async function main(): Promise<number> {
  const opts = parseArgs(process.argv.slice(2))
  const token = readFileSync(opts.tokenFile, 'utf8').trim()
  const client = new WsRpcClient(opts.url, { token, autoReconnect: false, connectTimeout: 15_000, requestTimeout: 120_000, mode: 'remote' })
  let workspaceId: string | undefined
  let sessionId: string | undefined
  let artifactId: string | undefined
  try {
    const connected = await check('rpc handshake', async () => {
      client.connect()
      await client.invoke('workspaces:get')
      return `server ${client.getServerVersion() ?? 'unknown'}`
    })
    if (!connected) return 1

    await check('credentials:healthCheck', async () => {
      const health = await client.invoke('credentials:healthCheck') as { healthy?: boolean; issues?: unknown[] }
      if (!health || typeof health !== 'object') throw new Error('no result')
      const issues = Array.isArray(health.issues) ? health.issues.length : 0
      if (health.healthy !== true) throw new Error(`the credential store is not healthy (${issues} issues)`)
      return `healthy, ${issues} issues`
    })

    await check('workspaces:get', async () => {
      const all = await client.invoke('workspaces:get') as unknown[]
      if (!Array.isArray(all)) throw new Error('not a list')
      return `${all.length} workspaces`
    })

    await check('workspaces:create', async () => {
      const ws = await client.invoke('workspaces:create', opts.workspaceFolder, 'runner-smoke') as { id: string; rootPath: string }
      workspaceId = ws.id
      await client.invoke('window:switchWorkspace', ws.id)
      return ws.rootPath
    })

    await check('sessions:create', async () => {
      if (!workspaceId) throw new Error('no workspace')
      const session = await client.invoke('sessions:create', workspaceId, { name: 'runner-smoke' }) as { id: string }
      sessionId = session.id
      return session.id
    })

    await check('sessions:delete', async () => {
      if (!sessionId) throw new Error('no session')
      await client.invoke('sessions:delete', sessionId)
      const sessions = await client.invoke('sessions:get', workspaceId) as Array<{ id: string }>
      if (Array.isArray(sessions) && sessions.some(s => s.id === sessionId)) throw new Error('the session is still listed')
      sessionId = undefined
      return 'deleted'
    })

    await check('artifacts:export xlsx', async () => {
      if (!workspaceId) throw new Error('no workspace')
      const created = await client.invoke('artifacts:create', workspaceId, {
        type: 'sheet', name: 'Runner smoke sheet', description: 'RUN-02 smoke test', icon: 'table', content: SMOKE_SHEET,
      }) as { id: string }
      artifactId = created.id
      const exported = await client.invoke('artifacts:export', workspaceId, { id: created.id, format: 'xlsx', destination: 'download' }) as {
        files: Array<{ name: string; mime: string; sizeBytes: number; base64?: string }>
      }
      const file = exported.files?.[0]
      if (!file?.base64) throw new Error('no bytes in the export')
      const bytes = Buffer.from(file.base64, 'base64')
      if (bytes.length < 1000 || bytes.subarray(0, 4).toString('latin1') !== 'PK\u0003\u0004') throw new Error(`not an XLSX file (${bytes.length} bytes)`)
      return `${file.name}, ${bytes.length} bytes, ${file.mime}`
    })
  } finally {
    if (sessionId) await client.invoke('sessions:delete', sessionId).catch(() => {})
    if (artifactId && workspaceId) await client.invoke('artifacts:delete', workspaceId, artifactId).catch(() => {})
    client.destroy()
  }
  const failed = results.filter(r => !r.ok).length
  console.log(failed === 0 ? `smoke-no-key: ${results.length} checks passed` : `smoke-no-key: ${failed} of ${results.length} checks failed`)
  return failed === 0 ? 0 : 1
}

if (import.meta.main) process.exit(await main())
