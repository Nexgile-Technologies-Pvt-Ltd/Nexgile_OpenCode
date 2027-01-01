/** The files of each format in this folder, and the tables of the made-up shop as the product reads them from a database. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TableDescription } from '../../src/from-sql/describe.ts'
import type { KnownTable, ModelDrafts, ModelFile } from '../../src/from-models/index.ts'
import { SHOP } from './rows.ts'

export const MODELS = import.meta.dir

export const filesIn = (folder: string, root = MODELS): ModelFile[] =>
  (readdirSync(join(root, folder), { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name)).sort()
    .map((path) => ({ path: path.slice(join(root, folder).length + 1).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }))

export const SHOP_TABLES: readonly TableDescription[] = Object.entries(SHOP).map(([name, { columns }]) => ({
  schema: 'public', name, kind: 'table', columns: Object.entries(columns).map(([column, { kind, type, isFilled }]) => ({ name: column, kind, type, nullable: !isFilled })),
  primaryKey: ['id'], uniqueKeys: [], foreignKeys: [], rows: { count: null, how: 'unknown' }, readable: true,
}))
export const shopSource = (source = 'shop'): KnownTable[] => SHOP_TABLES.map((table) => ({ source, table }))

/** The numbers that came in, by the name that the file has for them. Two with one name get the name of their file in front. */
export function numbersByName({ numbers, finds }: ModelDrafts) {
  const nameOf = (at: string) => at.split('.').at(-1)!
  const count = Map.groupBy(numbers, ({ place }) => nameOf(place.at))
  return new Map(numbers.map((number) => {
    const name = nameOf(number.place.at)
    const content = finds[number.find]!.content as { object: string; formula: string; where?: string; day?: string; title: string }
    const object = finds.find(({ kind, content: { id } }) => kind === 'object' && id === content.object)!.content as unknown as { title: string; fields: Record<string, { column?: string }>; table: string }
    return [count.get(name)!.length > 1 ? `${number.place.file.split('/').at(-1)} ${name}` : name, { ...number, content, object, columnOf: (field: string) => object.fields[field]?.column ?? field }]
  }))
}
