/**
 * Each index of a company for the check of a connection (RDY-4): our made-up copy, or the program of `NEXGILE_INDEX_PROGRAMS`. Either with the index of
 * a small handbook in it, which is only read, or empty and with leave to make one.
 */
import { handbook } from '../../../connectors/company-index/__tests__/handbook.ts'
import { MADE_UP } from '../../../connectors/company-index/__tests__/made-up-stores.ts'
import { PLACES, PROGRAMS } from '../../../connectors/company-index/__tests__/programs.ts'
import { CompanyIndexLines, type CompanyIndexSettings, type StoreName } from '../../../connectors/company-index/index.ts'
import { indexDoor } from '../../../connectors/company-index/proof.ts'
import type { IndexDoor } from '../../indexes/plan.ts'

export interface IndexToProve {
  with: 'program' | 'made_up'
  door: IndexDoor
  /** How many numbers its vectors have. */
  size: number
  close(): Promise<void>
}
const SIZE = 384
const PAGES = 60
const MODEL = 'text-embedding-005'

export async function openIndexToProve(store: StoreName, use: 'read' | 'write'): Promise<IndexToProve> {
  const isProgram = PLACES[store] !== undefined
  const about = (isProgram ? PROGRAMS : MADE_UP.filter(({ also }) => also === undefined)).find((one) => one.store === store)
  if (!about) throw new Error(`There is no made-up copy of ${store}. Name the place of its program in NEXGILE_INDEX_PROGRAMS.`)
  const size = Math.min(SIZE, about.most ?? SIZE)
  const opened = await about.open(size)
  if (store === 'arangodb') await databaseInArango(opened.settings.url!, isProgram ? 'root:local-word' : 'reader:made-up-word')
  if ((store === 'pgvector' || store === 'yugabytedb') && isProgram) await withVectors(PLACES[store]!)
  if (store === 'singlestore' && isProgram) await databaseInSingleStore(PLACES[store]!)
  const filled = use === 'read' ? await opened.fill({ name: 'handbook', parts: handbook(PAGES, size), size, element: 'float32' }) : null
  const settings = { base: 'handbook', use, ...(filled && { index: filled.index, fields: filled.fields }), ...opened.settings } as CompanyIndexSettings
  const lines = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings, secret: opened.secret }) })
  return {
    with: isProgram ? 'program' : 'made_up', door: indexDoor(lines, { areaId: 'sales', connection: 'to-prove', settings, filesModel: MODEL }), size,
    close: async () => { lines.close(); await opened.close?.() },
  }
}

/** An administrator allows the vectors in a database once. */
async function withVectors(url: string): Promise<void> {
  const { default: pg } = await import('pg')
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  await client.query('create extension if not exists vector')
  await client.end()
}
async function databaseInSingleStore(url: string): Promise<void> {
  const { default: mysql } = await import('mysql2/promise')
  const client = await mysql.createConnection(url)
  await client.query('create database if not exists handbooks')
  await client.end()
}
/** Nothing makes the database of a connection for it, and this server begins without one. */
async function databaseInArango(url: string, account: string): Promise<void> {
  await fetch(`${url}/_db/_system/_api/database`, { method: 'POST', headers: { authorization: `Basic ${btoa(account)}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'handbooks' }) })
}
