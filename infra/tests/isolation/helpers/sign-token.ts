#!/usr/bin/env bun
/**
 * Signs one JWT with the platform's active signing key (PLT-09's `signWithPlatformKey`), for the gateway cases of
 * OPS-12 step 4 that send runners tokens built by hand: a runner token for another workspace, an expired one, a
 * `callRunner` token for a channel outside its service. Local runs only: it is started by `signPlatformToken`
 * (world.ts) in `apps/platform-api` with platform-api's environment, as `cloud:dev` gives it, so it reads the same
 * database and master key as the running platform and the runners accept what it signs.
 *
 *   stdin  { "payload": { ... }, "typ": "nexgile-runner-access+jwt", "maxLifetimeSeconds": 60 }
 *   stdout { "issuer": "<PLATFORM_PUBLIC_URL>", "token": "<jwt>" }
 *
 * `iss` is filled with the platform's public URL unless the payload names one. The token is printed only to the
 * parent process's pipe; nothing is logged.
 */
import { loadConfig } from '../../../../apps/platform-api/src/config.ts'
import { connectDatabase } from '../../../../apps/platform-api/src/database.ts'
import { createKeyServices } from '../../../../apps/platform-api/src/modules/keys/index.ts'
import { createLogger } from '../../../../apps/platform-api/src/observability/logger.ts'

interface SignRequest {
  payload: Record<string, unknown>
  typ: string
  maxLifetimeSeconds: number
}

const request = JSON.parse(await Bun.stdin.text()) as SignRequest
const config = loadConfig(process.env)
if (config.env !== 'development' && config.env !== 'test') {
  console.error(`sign-token: development and test only (NEXGILE_ENV is ${config.env})`)
  process.exit(1)
}
const db = await connectDatabase(config)
try {
  const logger = createLogger({ env: config.env, version: config.version, level: 'error', format: 'json', write: (line) => process.stderr.write(line) })
  const keys = createKeyServices({ config, db, logger })
  const payload = { iss: config.publicUrl, ...request.payload }
  const token = await keys.signWithPlatformKey(payload, { typ: request.typ, maxLifetimeSeconds: request.maxLifetimeSeconds })
  process.stdout.write(`${JSON.stringify({ issuer: config.publicUrl, token })}\n`)
} finally {
  await db.close()
}
