/** Reads the descriptions of `packages/agent-connectors/apps` from their files, with what is wrong in one in words for whoever writes it. */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse } from 'yaml'
import type { z } from 'zod'
import { AppDescriptionSchema, ExamplesSchema, type AppDescription, type Examples } from '../src/schema/index.ts'

export const APPS = resolve(import.meta.dir, '..', 'apps')

export const appIds = (folder = APPS): string[] => readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => name).sort()

export class BadDescription extends Error {}

function read<T>(path: string, schema: z.ZodType<T>): T {
  if (!existsSync(path)) throw new BadDescription(`${path} is not there.`)
  let value: unknown
  try {
    value = parse(readFileSync(path, 'utf8'), { merge: true, maxAliasCount: 1_000 })
  } catch (error) {
    throw new BadDescription(`${path}: ${(error as Error).message}`)
  }
  const result = schema.safeParse(value)
  if (result.success) return result.data
  throw new BadDescription(result.error.issues.map((issue) => `${path}: ${issue.path.join('.')}: ${issue.message}`).join('\n'))
}

export function readApp(id: string, folder = APPS): AppDescription {
  const app = read(join(folder, id, 'app.yaml'), AppDescriptionSchema)
  if (app.id !== id) throw new BadDescription(`${join(folder, id, 'app.yaml')}: id: The folder has the name "${id}", and this is "${app.id}".`)
  return app
}
export const readExamples = (id: string, folder = APPS): Examples => read(join(folder, id, 'examples.yaml'), ExamplesSchema)
