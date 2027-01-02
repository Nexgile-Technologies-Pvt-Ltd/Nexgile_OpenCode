#!/usr/bin/env bun
/**
 * What the pages and programs of the release before can no longer do once this checkout is the platform (docs/cloud/rest-api.md, "Versioning and deprecation").
 *
 *   bun scripts/deploy/open-pages.ts --base-ref <previous release sha>
 *
 * The platform is replaced first and the web app some minutes later, and a page that is open stays as it is until somebody loads it again. A workspace that
 * works keeps its runner, and the desktop app and our program for the terminal are updated days later. So they ask and read with the schemas of their own
 * release. This compares the routes of both:
 *
 * - An answer no longer has a field that the older schema needs: the whole answer cannot be read there. Send the field on, and make it `.optional()` in the schema.
 * - A question needs a field that the older one may leave out, or no longer takes one that it may send: the platform refuses it.
 * - A route is gone or has moved without having been `deprecated`.
 *
 * New fields, new values in a list and new kinds in a union are no finding: the older pages leave them out, or say that the app was updated.
 * migrations-forward.ts runs this before each deploy. Exit 0 when there is nothing, 1 otherwise, 2 on wrong usage.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..', '..')
const CLIENT = 'packages/platform-client'

/** What is different on purpose, as a finding says it, and why nobody is hurt by it. An entry goes once every release that has the older way is out of use. */
export const ON_PURPOSE: Readonly<Record<string, string>> = {}

type Schema = Record<string, unknown>
export interface RouteForms {
  method: string
  path: string
  isDeprecated: boolean
  params: Schema | null
  query: Schema | null
  body: Schema | null
  response: Schema | null
}
export type AllForms = Record<string, RouteForms>

/** Runs in the checkout of a release, with its own routes. */
const FORMS_OF = `
import { z } from 'zod'
import { ROUTES } from './packages/platform-client/src/routes.ts'
const form = (schema, io) => (schema && typeof schema === 'object' && '_zod' in schema ? z.toJSONSchema(schema, { io, unrepresentable: 'any' }) : null)
const all = {}
for (const [id, r] of Object.entries(ROUTES)) {
  all[id] = { method: r.method, path: r.path, isDeprecated: !!r.deprecated, params: form(r.params, 'input'), query: form(r.query, 'input'), body: form(r.body, 'input'), response: form(r.response, 'output') }
}
await Bun.write(Bun.stdout, JSON.stringify(all))
`

/** The questions and answers of each route of the release that stands in `root`. */
export function formsOf(root: string): AllForms {
  const run = spawnSync(process.execPath, ['-e', FORMS_OF], { cwd: root, maxBuffer: 512 * 1024 * 1024 })
  if (run.status !== 0) throw new Error(`the routes of ${root} could not be read: ${run.stderr.toString().trim().slice(-600)}`)
  return JSON.parse(run.stdout.toString()) as AllForms
}

/** The routes of a commit, unpacked into a temporary folder; null when it has none yet. */
export function routesAt(ref: string, root = ROOT): string | null {
  if (!/^[0-9a-zA-Z._/~^-]+$/.test(ref) || ref.startsWith('-')) throw new Error(`--base-ref ${JSON.stringify(ref)} is not a git ref`)
  if (spawnSync('git', ['cat-file', '-e', `${ref}:${CLIENT}/src/routes.ts`], { cwd: root }).status !== 0) {
    if (spawnSync('git', ['cat-file', '-e', `${ref}^{commit}`], { cwd: root }).status !== 0) throw new Error(`${ref} is not in this checkout`)
    return null
  }
  const archive = spawnSync('git', ['archive', '--format=tar', ref, `${CLIENT}/src`, `${CLIENT}/package.json`], { cwd: root, maxBuffer: 256 * 1024 * 1024 })
  if (archive.status !== 0) throw new Error(`git archive ${ref} ${CLIENT} failed: ${archive.stderr.toString().trim()}`)
  const out = mkdtempSync(join(tmpdir(), 'routes-base-'))
  const unpack = spawnSync('tar', ['-x', '-C', out], { input: archive.stdout })
  if (unpack.status !== 0) throw new Error(`unpacking the routes of ${ref} failed: ${unpack.stderr.toString().trim()}`)
  lendZod(out, root)
  return out
}

/** The one package that the routes use. */
export function lendZod(to: string, root = ROOT): void {
  const own = join(root, CLIENT, 'node_modules', 'zod')
  mkdirSync(join(to, 'node_modules'), { recursive: true })
  symlinkSync(existsSync(own) ? own : join(root, 'node_modules', 'zod'), join(to, 'node_modules', 'zod'), 'dir')
}

const isSchema = (value: unknown): value is Schema => typeof value === 'object' && value !== null && !Array.isArray(value)
const fieldsOf = (schema: Schema): Record<string, Schema> => (isSchema(schema.properties) ? (schema.properties as Record<string, Schema>) : {})
const neededBy = (schema: Schema): string[] => (Array.isArray(schema.required) ? (schema.required as string[]) : [])
/** The listed values of a field; null: any. */
const valuesOf = (schema: Schema | undefined): unknown[] | null => (!schema ? null : 'const' in schema ? [schema.const] : Array.isArray(schema.enum) ? schema.enum : null)

function followed(schema: Schema, whole: Schema): Schema {
  let at = schema
  for (let steps = 0; typeof at.$ref === 'string' && steps < 20; steps++) {
    at = at.$ref.slice(1).split('/').filter(Boolean).reduce<Schema>((holder, step) => holder[step.replaceAll('~1', '/').replaceAll('~0', '~')] as Schema, whole)
  }
  return at
}
/** What a value may be: a union is each of its members. */
function kindsOf(schema: Schema, whole: Schema): Schema[] {
  const at = followed(schema, whole)
  const members = at.anyOf ?? at.oneOf
  return Array.isArray(members) ? (members as Schema[]).flatMap((member) => kindsOf(member, whole)) : [at]
}
/** Whether two members of unions are the same one: no field that names the kind says otherwise. */
const isSameKind = (a: Schema, b: Schema): boolean =>
  a.type === b.type && Object.entries(fieldsOf(a)).every(([name, field]) => {
    const [here, there] = [valuesOf(field), valuesOf(fieldsOf(b)[name])]
    return here === null || there === null || here.some((value) => there.includes(value))
  })

interface Side {
  schema: Schema
  whole: Schema
}
type Differs = (reader: Schema, writer: Schema, at: string) => string[]

/** Goes through what `writer` writes and `reader` reads side by side, and collects what `differs` says of each pair of objects. */
function walk(reader: Side, writer: Side, at: string, differs: Differs, seen: ReadonlyArray<readonly [Schema, Schema]> = []): string[] {
  const readable = kindsOf(reader.schema, reader.whole)
  return kindsOf(writer.schema, writer.whole).flatMap((written) => {
    const same = readable.filter((kind) => isSameKind(kind, written))
    const each = same.map((kind) => {
      if (seen.some(([a, b]) => a === kind && b === written)) return []
      const on = [...seen, [kind, written] as const]
      const into = (a: unknown, b: unknown, to: string) => (isSchema(a) && isSchema(b) ? walk({ ...reader, schema: a }, { ...writer, schema: b }, to, differs, on) : [])
      const found = written.type === 'object' ? differs(kind, written, at) : []
      for (const [name, field] of Object.entries(fieldsOf(written))) found.push(...into(fieldsOf(kind)[name], field, at ? `${at}.${name}` : name))
      found.push(...into(kind.additionalProperties, written.additionalProperties, `${at}.*`), ...into(kind.items, written.items, `${at}[]`))
      return found
    })
    // the member that fits best
    return each.sort((a, b) => a.length - b.length)[0] ?? []
  })
}

const named = (at: string, field: string): string => `\`${at ? `${at}.` : ''}${field}\``
const noLongerThere: Differs = (reader, writer, at) =>
  isSchema(writer.additionalProperties) ? [] : neededBy(reader).filter((name) => !(name in fieldsOf(writer))).map((name) => `no longer answers ${named(at, name)}, which the release before needs`)
const notTaken: Differs = (reader, writer, at) => [
  ...neededBy(reader).filter((name) => !neededBy(writer).includes(name)).map((name) => `needs ${named(at, name)}, which the release before may leave out`),
  ...(reader.additionalProperties === false ? Object.keys(fieldsOf(writer)).filter((name) => !(name in fieldsOf(reader))).map((name) => `no longer takes ${named(at, name)}, which the release before may send`) : []),
]

/** What pages and programs with the routes of `before` cannot do with a platform that has those of `now`, a sentence for each. */
export function brokenFor(before: AllForms, now: AllForms): string[] {
  const found: string[] = []
  for (const [id, was] of Object.entries(before)) {
    const is = now[id]
    if (!is || was.method !== is.method || was.path !== is.path) {
      if (!was.isDeprecated) found.push(`${id}: ${was.method} ${was.path} is gone${is ? `, it is ${is.method} ${is.path} now` : ''}`)
      continue
    }
    const say = (words: string[]) => found.push(...words.map((word) => `${id}: ${word}`))
    if (was.response && is.response) say(walk({ schema: was.response, whole: was.response }, { schema: is.response, whole: is.response }, '', noLongerThere))
    for (const part of ['params', 'query', 'body'] as const) {
      const [asked, taken] = [was[part], is[part]]
      if (asked && taken) say(walk({ schema: taken, whole: taken }, { schema: asked, whole: asked }, part, notTaken))
      else if (taken && neededBy(taken).length > 0) say([`needs a ${part}, which the release before does not send`])
      else if (asked && !taken) say([`no longer takes a ${part}, which the release before sends`])
    }
  }
  return [...new Set(found)]
}

/** The findings against a release, without those that are there on purpose. */
export function openPages(ref: string, root = ROOT): string[] {
  const base = routesAt(ref, root)
  if (!base) return []
  try {
    return brokenFor(formsOf(base), formsOf(root)).filter((finding) => !(finding in ON_PURPOSE))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
}

export function main(argv: string[]): number {
  const at = argv.indexOf('--base-ref')
  const ref = at >= 0 ? argv[at + 1] : undefined
  if (!ref) {
    console.error('usage: bun scripts/deploy/open-pages.ts --base-ref <previous release sha>')
    return 2
  }
  try {
    const found = openPages(ref)
    for (const finding of found) console.error(`problem: ${finding}`)
    console.log(found.length === 0 ? `Pages that were open before, from ${ref}: passed` : `Pages that were open before, from ${ref}: ${found.length} problems`)
    return found.length === 0 ? 0 : 1
  } catch (error) {
    console.error(`error: ${(error as Error).message}`)
    return 1
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
