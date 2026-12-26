/**
 * Settings for the tests of a draft beside a Runtime with real work (STU-8, #1470): the business systems for tests and the models of one of
 * its areas for tests, a new database, a folder that is deleted at the end, and nothing else of what the Runtime has.
 */
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { readRuntimeKeys } from '@nexgile/agent-runtime/record'
import type { Settings } from '../settings.ts'
import { newDatabase, NoTestsHere } from './new-database.ts'

export interface BesideWork {
  settings: Settings
  close(): Promise<void>
}

export async function besideWork(settings: Settings, areaId: string, folder: string): Promise<BesideWork> {
  const { studio, areas } = settings
  const area = areas.find(({ id }) => id === areaId)
  if (!area) throw new NoTestsHere(`This Runtime has no area "${areaId}".`)
  if (!area.forTests) throw new NoTestsHere(`The area "${areaId}" is for real work. Tests of a draft run only in one that the settings mark with "forTests".`)
  // it would have to know the address and the key of a program that is there for a few minutes
  const worker = area.connections.find(({ kind, test }) => kind === 'worker' && test !== undefined)
  if (worker) throw new NoTestsHere(`The connection "${worker.name}" of the area "${areaId}" leads to a worker, and no worker comes to tests that somebody starts in Studio. Run them with "nexgile-agents test" and add the report by hand, or take an area without this connection.`)
  if (!studio?.testDatabase) throw new NoTestsHere('The settings of this Runtime have no "studio.testDatabase".')
  const database = await newDatabase(studio.testDatabase)
  const own = join(folder, 'objects')
  return {
    settings: {
      ...settings,
      address: { origin: 'http://127.0.0.1', path: '', secure: false },
      listen: { host: '127.0.0.1', port: 0 },
      database: { url: database.url, ownerUrl: database.ownerUrl, connections: settings.database.connections },
      objects: { kind: 'folder', folder: own },
      record: { copies: null },
      // what is written in a test opens nothing of the real work, also when it is found
      encryptionKeys: { ...readRuntimeKeys([{ id: 'tests', key: randomBytes(32).toString('base64') }]), lost: [] },
      development: { key: randomBytes(32).toString('base64url'), people: [], endsWithInput: false, recording: null, workerKey: null },
      signIn: null, mail: null, studio: null, telemetry: { record: null, openTelemetry: null },
      areas: [area],
    },
    async close() {
      await database.drop()
      await rm(own, { recursive: true, force: true })
    },
  }
}
