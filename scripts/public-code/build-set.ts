/**
 * Makes the set of fingerprints that new code is compared with (SCN-7, docs/cloud/public-code-check.md):
 *
 *   bun scripts/public-code/build-set.ts [--list scripts/public-code/projects.txt] [--tests] --out public-code.set
 *
 * It fetches each project of the list from its registry, makes the fingerprints and leaves the code away: the file holds numbers, the names of the
 * projects, their licences and paths. `apps/platform-api/scripts/public-code-set.ts put` then lays it where platform-api finds it.
 *
 * The tests of the projects stay out unless `--tests` is given.
 *
 * What many projects share (more than `USUAL` of them) is no sign of a copy, and stays out. So does what a program wrote.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { REPEATED, writeSet, type OpenProject } from '../../packages/shared/src/public-code/compare.ts'
import { languageOf, isGenerated, printsOf, tokensOf } from '../../packages/shared/src/public-code/fingerprints.ts'
import { IS_TEST, fetchProject, readList, type Fetched, type Wanted } from './sources.ts'

const USUAL = 6

export class SetMaker {
  private projects: OpenProject[] = []
  private files: Array<[number, string]> = []
  private hash: number[] = []
  private file: number[] = []
  private from: number[] = []
  private more: number[] = []

  /** Adds the code of one project. Returns how many numbers it gave. */
  add(p: Fetched): number {
    const project = this.projects.push({ name: p.name, version: p.version, from: p.from, licence: p.licence, url: p.url }) - 1
    const before = this.hash.length
    for (const { path, text } of p.files) {
      const language = languageOf(path)
      if (!language || isGenerated(path, text)) continue
      const prints = printsOf(tokensOf(text, language))
      if (!prints.hash.length) continue
      const file = this.files.push([project, path]) - 1
      const times = new Map<number, number>()
      for (let i = 0; i < prints.hash.length; i++) {
        const h = prints.hash[i]!
        const n = times.get(h) ?? 0
        times.set(h, n + 1)
        if (n >= REPEATED) continue
        this.hash.push(h); this.file.push(file); this.from.push(prints.from[i]!); this.more.push(Math.min(255, prints.to[i]! - prints.from[i]!))
      }
    }
    return this.hash.length - before
  }

  bytes(made: string): { bytes: Uint8Array; projects: number; files: number; numbers: number; usual: number } {
    const order = new Uint32Array(this.hash.length).map((_, i) => i)
    const { hash, file } = this
    order.sort((a, b) => hash[a]! - hash[b]! || file[a]! - file[b]!)
    const kept: number[] = []
    for (let i = 0; i < order.length;) {
      let end = i
      const projects = new Set<number>()
      while (end < order.length && hash[order[end]!] === hash[order[i]!]) projects.add(this.files[file[order[end++]!]!]![0])
      if (projects.size <= USUAL) for (let k = i; k < end; k++) kept.push(order[k]!)
      i = end
    }
    const bytes = writeSet({ made, projects: this.projects, files: this.files }, {
      hash: Float64Array.from(kept, (i) => hash[i]!), file: Uint32Array.from(kept, (i) => file[i]!), from: Uint32Array.from(kept, (i) => this.from[i]!), more: Uint8Array.from(kept, (i) => this.more[i]!),
    })
    return { bytes, projects: this.projects.length, files: this.files.length, numbers: kept.length, usual: hash.length - kept.length }
  }
}

/** Fetches the projects side by side and gives them in the order of the list, so that the same list makes the same file. */
export async function* fetchAll(wanted: readonly Wanted[], wants: (path: string) => boolean, width = 4): AsyncGenerator<{ wanted: Wanted; got: Fetched | Error }> {
  const waiting = new Map<number, Promise<Fetched | Error>>()
  for (let i = 0; i < wanted.length; i++) {
    for (let n = i; n < Math.min(wanted.length, i + width); n++) {
      if (!waiting.has(n)) waiting.set(n, fetchProject(wanted[n]!, wants).catch((err: unknown) => (err instanceof Error ? err : new Error(String(err)))))
    }
    const got = await waiting.get(i)!
    waiting.delete(i)
    yield { wanted: wanted[i]!, got }
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { list: { type: 'string', default: join(import.meta.dir, 'projects.txt') }, out: { type: 'string' }, width: { type: 'string', default: '4' }, tests: { type: 'boolean', default: false } } })
  if (!values.out) throw new Error('Say where the set goes: --out <file>')
  const wanted = readList(readFileSync(values.list, 'utf8'))
  const maker = new SetMaker()
  const failed: string[] = []
  for await (const { wanted: w, got } of fetchAll(wanted, (p) => languageOf(p) !== null && (values.tests || !IS_TEST.test(p)), Number(values.width))) {
    if (got instanceof Error) { failed.push(`${w.from}:${w.name}: ${got.message}`); continue }
    console.log(`${String(maker.add(got)).padStart(7)}  ${got.from}:${got.name}@${got.version}  ${got.licence}  ${got.files.length} files`)
  }
  const { bytes, ...numbers } = maker.bytes(new Date().toISOString().slice(0, 10))
  if (!numbers.numbers) throw new Error('No project of the list could be fetched, so there is no set.')
  writeFileSync(values.out, bytes)
  console.log(`${values.out}: ${(bytes.length / 1e6).toFixed(1)} MB, ${numbers.projects} projects, ${numbers.files} files, ${numbers.numbers} fingerprints (${numbers.usual} left out: many projects share them)`)
  for (const f of failed) console.error(`not fetched: ${f}`)
  if (failed.length) process.exitCode = 1
}
