/** Loaded before the real converter (`bun --preload`): any way out to the network ends the process, so a test that passes used none. */
import http from 'node:http'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'
import net from 'node:net'
import tls from 'node:tls'

const refuse = (): never => {
  process.stderr.write('the converter opened a network connection\n')
  process.exit(9)
}
globalThis.fetch = refuse as unknown as typeof fetch
globalThis.WebSocket = refuse as unknown as typeof WebSocket
Object.assign(Bun, { connect: refuse, udpSocket: refuse })
net.Socket.prototype.connect = refuse
for (const [module, names] of [
  [net, ['connect', 'createConnection']],
  [tls, ['connect']],
  [http, ['request', 'get']],
  [https, ['request', 'get']],
] as Array<[Record<string, unknown>, string[]]>)
  for (const name of names) module[name] = refuse
syncBuiltinESMExports()
