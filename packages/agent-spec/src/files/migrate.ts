/** Raises a package of an older format to the newest one. Version 1 is the first one, so there is no step yet. */
import { PACKAGE_FORMAT, filePath } from '../schema/index.ts'
import { editYaml } from './edit.ts'
import { readPackage, type FileProblem, type PackageFiles } from './read.ts'
import { decode, encode } from './text.ts'
import { readYaml } from './yaml.ts'

export interface Migration {
  /** `nexgile.agents/v1` */
  from: string
  to: string
  /** What a person reads about it: "limit has a field per". */
  title: string
  /** The changed files. The line `format:` is changed for it. Use `editYaml`, so that comments stay. */
  change(files: ReadonlyMap<string, Uint8Array>): ReadonlyMap<string, Uint8Array>
}

/** In their order. A step that is here stays here, because a customer may have a package of any age. */
export const MIGRATIONS: readonly Migration[] = []

export type MigrateResult =
  /** `steps` is empty when the package already had the newest format: then `files` are the same bytes. */
  | { ok: true; files: Map<string, Uint8Array>; from: string; steps: Migration[] }
  | { ok: false; problems: FileProblem[] }

const HEAD = filePath('manifest')

function formatOf(files: PackageFiles): string | null {
  const bytes = files.get(HEAD)
  const decoded = bytes && decode(bytes)
  const value = decoded?.ok ? (readYaml(decoded.file.text).value as { format?: unknown } | null | undefined) : null
  return typeof value?.format === 'string' ? value.format : null
}

function withFormat(files: ReadonlyMap<string, Uint8Array>, format: string): Map<string, Uint8Array> {
  const decoded = decode(files.get(HEAD)!)
  if (!decoded.ok) throw new Error(decoded.message)
  const { value } = readYaml(decoded.file.text)
  return new Map(files).set(HEAD, encode(editYaml(decoded.file.text, { ...(value as object), format }), decoded.file))
}

/**
 * The files in the newest format. It checks nothing else: give the result to `readPackage`. Problems come from a head that is missing or
 * cannot be read, and from a format that this program does not know, because it is newer or was never one.
 */
export function migratePackage(files: PackageFiles, migrations: readonly Migration[] = MIGRATIONS): MigrateResult {
  const from = formatOf(files)
  const steps: Migration[] = []
  let now = new Map(files)
  for (let format = from; format !== PACKAGE_FORMAT; format = steps.at(-1)!.to) {
    const step = migrations.find((other) => other.from === format && !steps.includes(other))
    if (!step) {
      const problems = readPackage(now).problems.filter(({ file }) => file === HEAD)
      return { ok: false, problems: problems.length > 0 ? problems : [{ file: HEAD, path: ['format'], code: 'wrong_value', message: `Nothing leads from the format "${format}" to "${PACKAGE_FORMAT}".` }] }
    }
    now = withFormat(step.change(now), step.to)
    steps.push(step)
  }
  return { ok: true, files: now, from: from!, steps }
}
