/**
 * A page that lists tries to get around our walls: what somebody tried, what happened, and the test that tries it again with each change of the code. A line without its test would only be
 * a story, so each one names a test that is there, and a threat of its threat model. `docs/security/agent-tries.md` and `docs/security/company-map-tries.md` are held to it.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')

export interface TriesPage {
  page: string
  /** The threat model whose rules the lines name. */
  model: string
  /** The parts of the page, and how many lines each has at least. */
  doors: readonly string[]
  ofADoor: number
  /** So many lines there are at least. */
  tries: number
}

export const readPage = (path: string): string | undefined => {
  const at = join(ROOT, path)
  return existsSync(at) ? readFileSync(at, 'utf8') : undefined
}

export function problemsOfTries({ page: path, doors: names, ofADoor, tries }: TriesPage, page: string, model: string, fileOf: (path: string) => string | undefined = readPage): string[] {
  const problems: string[] = []
  const threats = new Set([...model.matchAll(/^#### ([A-Z]\d+)\. /gm)].map(m => m[1]!))
  const files = new Map<string, string | undefined>()
  let count = 0
  const doors = new Map<string, number>()
  for (const part of page.split('\n### ').slice(1)) {
    const [door = '', ...lines] = part.split('\n')
    for (const line of lines.filter(one => /^\| \d/.test(one))) {
      count++
      doors.set(door, (doors.get(door) ?? 0) + 1)
      const say = (text: string) => problems.push(`line ${count} (${door}): ${text}`)
      const [number, threat, tried, happened, proof, ...more] = line.slice(2, -2).split(/(?<!\\) \| /)
      if (more.length > 0 || proof === undefined) {
        say('has not the five parts of the table')
        continue
      }
      if (Number(number) !== count) say(`has the number ${number}`)
      if (!threats.has(threat!)) say(`names the threat ${threat}, which is not in the threat model`)
      if (tried!.trim().length < 5 || happened!.trim().length < 5) say('does not say what was tried and what happened')
      const [, link, name] = proof.match(/^\[[a-z0-9-]+\]\(([^)]+)\) "(.+)"$/) ?? []
      if (!link || !name) {
        say('names no test as [file](path) "title of the test"')
        continue
      }
      const file = normalize(join(dirname(path), link)).replaceAll('\\', '/')
      if (!files.has(file)) files.set(file, fileOf(file))
      const text = files.get(file)
      if (text === undefined) say(`names the file ${file}, which is not there`)
      else if (!text.includes(name.replaceAll('\\|', '|'))) say(`names the test "${name}", which ${file} does not have`)
    }
  }
  for (const door of names) if ((doors.get(door) ?? 0) < ofADoor) problems.push(`"${door}" has ${doors.get(door) ?? 0} lines, and at least ${ofADoor} belong there`)
  if (count < tries) problems.push(`there are ${count} lines, and the walk has at least ${tries}`)
  if (Number(page.match(/^# (\d+) tries/)?.[1]) !== count) problems.push(`the title does not say that there are ${count}`)
  return problems
}
