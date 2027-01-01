/**
 * The settings of the service that opens files of old Office programs (FIL-3): a file of its own, `/etc/nexgile-agents/office.yaml`. It is
 * another program than the Runtime, so that a file which takes LibreOffice over finds no case and no secret beside it. docs/agents/files.md
 * explains each field.
 */
import { dirname, resolve } from 'node:path'
import { z } from 'zod'
import { listenAt, readGroups, secretsFrom, serviceKey, SettingsError, type SettingsSource, settingsText } from './settings.ts'

export const OFFICE_SETTINGS = '/etc/nexgile-agents/office.yaml'
export const OFFICE_PORT = 4170

export interface OfficeSettings {
  listen: { host: string; port: number }
  /** The Runtime sends it with each file. */
  key: string
  /** The one before, which counts as well while the programs of the Runtime get the new one. Null: there is none. */
  oldKey: string | null
  /** So many files it opens at the same time. Each takes a processor and up to a gigabyte. */
  atOnce: number
  /** It stops when its standard input ends. For whoever starts it from another program, so that none is left over when that one is killed. */
  endsWithInput: boolean
}

const schemas = (source: SettingsSource) => ({
  listen: listenAt(OFFICE_PORT),
  key: serviceKey(secretsFrom(source)),
  oldKey: serviceKey(secretsFrom(source)).optional().transform((v) => v ?? null),
  atOnce: z.int().min(1).max(32).default(2),
  endsWithInput: z.boolean().default(false),
})

/** Throws a `SettingsError` with everything that is wrong. */
export function parseOfficeSettings(text: string, source: SettingsSource): OfficeSettings {
  const { found, problems } = readGroups(text, schemas(source))
  if (problems.length > 0) throw new SettingsError(problems)
  return found as unknown as OfficeSettings
}

export function readOfficeSettings(path: string, env: Record<string, string | undefined>): OfficeSettings {
  return parseOfficeSettings(settingsText(path), { file: resolve(path), folder: dirname(resolve(path)), env })
}
