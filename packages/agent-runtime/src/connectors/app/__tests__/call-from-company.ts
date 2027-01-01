/**
 * A program of its own for `own-server.test.ts`: it opens the network as the Runtime does at its start, reads and writes once with a system of the catalogue, and prints what came of
 * both. It is a process of its own because `openNetwork` changes the whole process.
 */
import { readFile } from 'node:fs/promises'
import { attemptOf } from '@nexgile/agent-connectors/testing'
import type { JsonObject } from '../../../contracts/index.ts'
import { networkSettings, openNetwork } from '../../../http/index.ts'
import { NO_PAUSES } from '../../http/__tests__/paces-world.ts'
import { createAppConnector } from '../index.ts'

interface Asked { network: unknown; settings: JsonObject & { app: string }; secret: string; read: [string, JsonObject]; write: [string, JsonObject] }
const { network: ofRuntime, settings, secret, read, write } = JSON.parse(await Bun.stdin.text()) as Asked
const network = await openNetwork({ settings: networkSettings.parse(ofRuntime), secret: async () => process.env.PROXY_LOGIN ?? '', readFile: (path) => readFile(path, 'utf8') })
const connector = createAppConnector({ paces: NO_PAUSES, connectionOf: async () => ({ settings, secret }), fetch: network.fetch } as never)
const call = ([action, input]: [string, JsonObject], attemptId: string | null) => ({
  areaId: 'office', connection: 'mine', operation: { app: settings.app, action, version: '1' }, input, outputSchema: null, forPerson: null, attemptId, key: null, expectVersion: null, timeoutMs: 20_000,
  ...(attemptId && { memory: { known: null, write: async () => {} } }),
}) as never
console.log(JSON.stringify({ read: await connector.read(call(read, null)), write: await connector.write(call(write, attemptOf(1, new Date()))) }))
