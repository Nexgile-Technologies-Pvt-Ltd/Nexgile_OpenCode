/** The example "figures" over a real MongoDB (KNW-6): the same company, whose program keeps the lines of an order inside of the order. */
import { randomBytes } from 'node:crypto'
import { type FigureDocuments, type FigureRows, figureRows, type FigureTable, startMongo, type TestMongo } from '@nexgile/agent-runtime/testing'
import { parse, stringify } from 'yaml'
import { Figures } from './figures-world.ts'

export class FigureDocumentsWorld extends Figures {
  private constructor(readonly server: TestMongo, readonly database: string, readonly reader: string, password: string, rows: FigureRows) { super(password, rows) }

  static async open(keep: (rows: FigureRows) => FigureDocuments, { orders = 300 } = {}): Promise<FigureDocumentsWorld> {
    const server = await startMongo()
    const [database, reader, password] = [`figures_${randomBytes(4).toString('hex')}`, `figures_reader_${randomBytes(4).toString('hex')}`, crypto.randomUUID()]
    const rows = figureRows(orders)
    const { documents, indexes } = keep(rows)
    const db = server.admin.db(database)
    for (const [name, all] of Object.entries(documents)) {
      await db.collection(name).insertMany(all)
      for (const path of indexes[name] ?? []) await db.collection(name).createIndex({ [path]: 1 }, { unique: name === 'orders' && path === 'no' })
    }
    await server.admin.db('admin').command({ createUser: reader, pwd: password, roles: [{ role: 'read', db: database }] })
    return new FigureDocumentsWorld(server, database, reader, password, rows)
  }

  get address(): { host: string; port: number } {
    return { host: this.server.host, port: this.server.port }
  }
  protected get place(): { system: string; database: string; user: string } {
    return { system: 'mongodb', database: this.database, user: this.reader }
  }
  protected async drop(): Promise<void> {
    await this.server.admin.db(this.database).dropDatabase()
    await this.server.admin.db('admin').command({ dropUser: this.reader })
    await this.server.stop()
  }
}

/** The files of the package with the places of these documents: the object of a table that is a list names the list. */
export const placedIn = ({ places }: FigureDocuments) => (path: string, text: string): string => {
  const [, table] = /^ontology\/objects\/([\w-]+)\.yaml$/.exec(path) ?? []
  if (table === undefined || !Object.hasOwn(places, table)) return text
  const { of, list, paths = {} } = places[table as FigureTable]
  const object = parse(text) as { table: string; fields: Record<string, object>; source: { place: string } }
  const place = list ? `${of}.${list}` : of
  const fields = Object.fromEntries(Object.entries(object.fields).map(([name, field]) => [name, { ...field, column: paths[name] ?? name }]))
  return stringify({ ...object, table: place, source: { ...object.source, place }, fields })
}
