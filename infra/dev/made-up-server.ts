/**
 * What the made-up products of the local stack share (`fake-azure-devops.ts`, RPO-3; `fake-bitbucket.ts`, RPO-4). Each
 * answers for a product's real hosts, which a request names in `x-fake-host`, and under its own name:
 *
 * - `GET /healthz`: `{ ok: true }`;
 * - `GET /_dev`: what is in it, and the commands;
 * - `GET /_dev/requests`: the last 200 requests (never a credential) and the number of them all;
 * - `POST /_dev/<command>` with JSON: changes what is in it.
 *
 * Development and tests only; it listens on 127.0.0.1, calls nothing, and what is in it is gone when it stops.
 */
import type { FaultMatch, SourceFake, SourceFault, SourceServer } from '../../apps/platform-api/test/fakes/source-server.ts'
import { refuseOutsideDevelopment } from './guard.ts'

export type Input = Record<string, any>
export type Commands = Record<string, { takes: string; run(input: Input): unknown }>

export class BadCommand extends Error {}

export const need = <T>(value: T | null | undefined, what: string): T => {
  if (value === undefined || value === null || value === '') throw new BadCommand(`${what} is missing`)
  return value
}

/** The command that orders failures. */
export const failCommand = (server: () => SourceServer): Commands['fail'] => ({
  takes: '{ match: { method?, host?, path?, skip?, times? }, fault: { kind: "status", status, retryAfter? } | { kind: "slow", ms } | { kind: "cut", afterBytes? } } orders a failure; { clear: true } takes every one back',
  run(i) {
    if (i.clear) return server().clearFaults()
    const fault = need(i.fault, 'fault') as SourceFault
    if (!['status', 'slow', 'cut'].includes(fault.kind)) throw new BadCommand('fault.kind is status, slow or cut')
    server().fail((i.match ?? {}) as FaultMatch, fault)
  },
})

/** The server under its own name. `holds`: what `GET /_dev` says is in it; `done` runs after each command. */
export function ownPages(made: { server(): SourceServer; holds(): object; commands: Commands; done?(): void }): SourceFake {
  const json = (status: number, body: object) => ({ status, body })
  const mine = (host: string) => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)
  return {
    answersFor: mine,
    failure: status => json(status, { error: 'ordered' }),
    handle(request) {
      const { pathname } = request.url
      if (pathname === '/healthz') return json(200, { ok: true })
      if (pathname === '/_dev' && request.method === 'GET') return json(200, { ...made.holds(), commands: Object.fromEntries(Object.entries(made.commands).map(([name, c]) => [`POST /_dev/${name}`, c.takes])) })
      if (pathname === '/_dev/requests' && request.method === 'GET') return json(200, { requests: made.server().requests, last: made.server().seen.filter(s => !mine(s.host)).slice(-200) })
      const command = made.commands[/^\/_dev\/(\w+)$/.exec(pathname)?.[1] ?? '']
      if (!command) return json(404, { error: 'not here: GET /_dev lists the commands' })
      if (request.method !== 'POST') return json(405, { error: `POST ${pathname} takes ${command.takes}` })
      try {
        const answer = (command.run(JSON.parse(Buffer.from(request.body).toString() || '{}') as Input) as object | undefined) ?? { ok: true }
        made.done?.()
        return json(200, answer)
      } catch (error) {
        return json(400, { error: (error as Error).message, takes: command.takes })
      }
    },
  }
}

/** `--port`, else the variable's, else the usual one. */
export function portOf(argv: readonly string[], fromEnv: string | undefined, usual: number): { port: number } {
  let port = Number(fromEnv || usual)
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== '--port') throw new Error(`unknown option ${argv[i]}`)
    port = Number(argv[++i])
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port ${port} is not a port number`)
  return { port }
}

/** The process: refuses staging and production, starts, says where, and stops with the terminal. */
export function runMadeUp(name: string, start: () => Promise<{ server: SourceServer; says: string }>): void {
  const main = async () => {
    refuseOutsideDevelopment(name)
    const { server, says } = await start()
    console.log(`[${name}] listening on ${server.url}: ${says}; what to enter in Nexgile and the commands: ${server.url}/_dev`)
    const stop = async () => {
      await server.stop()
      process.exit(0)
    }
    process.on('SIGINT', stop)
    process.on('SIGTERM', stop)
  }
  main().catch((error) => {
    console.error(`[${name}] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
