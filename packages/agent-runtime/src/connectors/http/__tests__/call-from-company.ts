/**
 * A program of its own for `network.test.ts`: it opens the network as the Runtime does at its start, reads and writes once with the
 * connector, and prints what came of both. It is a process of its own because `openNetwork` changes the whole process.
 */
import { readFile } from 'node:fs/promises'
import { networkSettings, openNetwork } from '../../../http/index.ts'
import { callOf, connected } from './world.ts'

const { network: settings, connection, secret } = JSON.parse(await Bun.stdin.text()) as { network: unknown; connection: { url: string }; secret: string }
const network = await openNetwork({ settings: networkSettings.parse(settings), secret: async (place) => process.env['env' in place ? place.env : ''] ?? '', readFile: (path) => readFile(path, 'utf8') })
const { connector } = connected(connection, secret, { fetch: network.fetch })
const read = await connector.read(callOf({ method: 'GET', path: '/invoices/{id}' }, { id: 'inv-1' }))
const write = await connector.write(callOf({ method: 'POST', path: '/refunds' }, { invoiceId: 'inv-1' }))
console.log(JSON.stringify({ read, write }))
