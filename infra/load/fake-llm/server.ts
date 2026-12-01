#!/usr/bin/env bun
/**
 * The load fake model's entry (OPS-08 step 2): the staging-only service `fake-llm` (image from `Dockerfile`, run by
 * OPS-02's `api-service` module as an internal service with no public route), and the same model on a developer's
 * machine. It imports the model instead of running OPS-01's `infra/dev/fake-llm.ts`, because that script refuses
 * `NEXGILE_ENV=staging`; this one refuses only `production`.
 *
 *   bun infra/load/fake-llm/server.ts [--port 8080] [--host 0.0.0.0] [--scripts <dir>] [--turn-seconds 2-10]
 *
 * `PORT` sets the port when `--port` is not given (default 8080). Answers `GET /healthz`, `GET /v1/models` (one
 * `fake-<name>` per script) and `POST /v1/chat/completions` (model.ts). Holds no data and needs no key.
 */
import { resolve } from 'node:path'
import { loadScripts, SCRIPTS_DIR, startLoadModel } from './model.ts'

export const SERVER_USAGE = 'Usage: bun infra/load/fake-llm/server.ts [--port <n>] [--host <address>] [--scripts <dir>] [--turn-seconds <min>-<max>]'

export interface ServerArgs {
  port: number
  host: string
  scripts: string
  turnSeconds: [number, number]
}

export class ServerUsageError extends Error {}

export function parseServerArgs(argv: readonly string[], env: Record<string, string | undefined> = process.env): ServerArgs {
  const args: ServerArgs = { port: Number(env.PORT ?? 8080), host: '0.0.0.0', scripts: SCRIPTS_DIR, turnSeconds: [2, 10] }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!
    const value = argv[i + 1]
    if (!['--port', '--host', '--scripts', '--turn-seconds'].includes(flag)) throw new ServerUsageError(`unknown option ${flag.slice(0, 40)}`)
    if (value === undefined) throw new ServerUsageError(`${flag} needs a value`)
    i++
    if (flag === '--port') args.port = Number(value)
    else if (flag === '--host') args.host = value
    else if (flag === '--scripts') args.scripts = resolve(value)
    else {
      const m = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(value)
      if (!m || Number(m[1]) > Number(m[2]) || Number(m[2]) > 600) throw new ServerUsageError('--turn-seconds is <min>-<max> in seconds, min <= max <= 600 (0-0 answers at once)')
      args.turnSeconds = [Number(m[1]), Number(m[2])]
    }
  }
  if (!Number.isInteger(args.port) || args.port < 0 || args.port > 65535) throw new ServerUsageError(`port ${args.port} is not a port number`)
  return args
}

/** Exits 1 in production: the load fake model exists in development, test and staging only. */
export function refuseProduction(env: Record<string, string | undefined> = process.env): string | null {
  return env.NEXGILE_ENV === 'production' ? 'the load fake model never runs in production (NEXGILE_ENV=production): it exists in staging, development and test only' : null
}

if (import.meta.main) {
  const refused = refuseProduction()
  if (refused) {
    console.error(`[fake-llm] ${refused}`)
    process.exit(1)
  }
  let args: ServerArgs
  try {
    args = parseServerArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`[fake-llm] ${error instanceof Error ? error.message : String(error)}\n${SERVER_USAGE}`)
    process.exit(64)
  }
  let scripts
  try {
    scripts = loadScripts(args.scripts)
  } catch (error) {
    console.error(`[fake-llm] scripts: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
  const model = startLoadModel({ scripts, port: args.port, host: args.host, turnSeconds: args.turnSeconds })
  console.log(`[fake-llm] listening on ${model.baseUrl}; models ${[...scripts.keys()].map((n) => `fake-${n}`).join(', ')}; a turn takes ${args.turnSeconds[0]} to ${args.turnSeconds[1]} s`)
  const stop = async () => {
    console.log(`[fake-llm] stopping after ${model.served.length} answers`)
    await model.close()
    process.exit(0)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}
