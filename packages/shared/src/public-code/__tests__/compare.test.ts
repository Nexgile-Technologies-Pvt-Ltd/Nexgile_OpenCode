/** SCN-7: new code against a set: what is a copy, of which project, and what is none. The code here is made up. */
import { describe, expect, it } from 'bun:test'
import { compare, MIN_TOKENS, NotASet, readSet, writeSet, type OpenProject, type PublicCodeSet } from '../compare.ts'
import { languageOf, printsOf, tokensOf } from '../fingerprints.ts'

const QUEUE = `export class WaitingLine {
  constructor(size) {
    this.size = size
    this.items = new Array(size)
    this.head = 0
    this.count = 0
  }
  push(item) {
    if (this.count === this.size) throw new Error('full')
    const at = (this.head + this.count) % this.size
    this.items[at] = item
    this.count += 1
    return this.count
  }
  take() {
    if (this.count === 0) return undefined
    const item = this.items[this.head]
    this.items[this.head] = undefined
    this.head = (this.head + 1) % this.size
    this.count -= 1
    return item
  }
  drain(work) {
    let done = 0
    while (this.count > 0 && done < this.size) {
      work(this.take(), done)
      done += 1
    }
    return done
  }
}
`
const PARSER = `export function readPairs(text, options = {}) {
  const pairs = {}
  const sign = options.sign || '='
  for (const part of text.split(options.between || '&')) {
    const at = part.indexOf(sign)
    const key = at < 0 ? part : part.slice(0, at)
    const value = at < 0 ? '' : part.slice(at + 1)
    if (!key && !options.keepsEmpty) continue
    if (Object.hasOwn(pairs, key)) {
      if (Array.isArray(pairs[key])) pairs[key].push(value)
      else pairs[key] = [pairs[key], value]
    } else pairs[key] = value
  }
  return pairs
}
`
const project = (name: string, licence: string): OpenProject => ({ name, version: '1.0.0', from: 'npm', licence, url: `https://example.test/${name}` })
export function setOf(projects: Array<{ project: OpenProject; files: Record<string, string> }>): PublicCodeSet {
  const files: Array<[number, string]> = []
  const rows: Array<[hash: number, file: number, from: number, more: number]> = []
  projects.forEach((p, n) => {
    for (const [path, text] of Object.entries(p.files)) {
      const prints = printsOf(tokensOf(text, languageOf(path)!))
      prints.hash.forEach((hash, i) => rows.push([hash, files.length, prints.from[i]!, Math.min(255, prints.to[i]! - prints.from[i]!)]))
      files.push([n, path])
    }
  })
  rows.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])
  const column = (i: 0 | 1 | 2 | 3) => rows.map((r) => r[i])
  return readSet(writeSet({ made: '2026-12-31', projects: projects.map((p) => p.project), files }, { hash: Float64Array.from(column(0)), file: Uint32Array.from(column(1)), from: Uint32Array.from(column(2)), more: Uint8Array.from(column(3)) }))
}
const SET = setOf([
  { project: project('lines', 'GPL-3.0-only'), files: { 'src/line.js': `// made up\n\n${QUEUE}`, 'src/other.js': 'export const a = 1\n' } },
  { project: project('pairs', 'MIT'), files: { 'index.js': PARSER } },
])
const hits = (text: string, set = SET, path = 'new.ts') => compare(printsOf(tokensOf(text, languageOf(path)!)), set)

describe('a copy is found', () => {
  it('word for word: which project, which file, which lines, how alike', () => {
    const [hit, ...more] = hits(`import x from 'x'\n\n${QUEUE}`)
    expect(more).toEqual([])
    expect(hit).toMatchObject({ project: { name: 'lines', licence: 'GPL-3.0-only' }, path: 'src/line.js', alike: 100, also: [] })
    expect([hit!.from, hit!.to]).toEqual([expect.any(Number), expect.any(Number)])
    expect(hit!.from).toBeGreaterThanOrEqual(3)
    expect(hit!.from).toBeLessThan(8)
    expect(hit!.to).toBeGreaterThan(26)
    // the same lines there, as far as they are apart in both files
    expect(hit!.theirFrom).toBe(hit!.from)
    expect(hit!.theirTo).toBe(hit!.to)
  })

  it('with changed names and formatting, and with some lines that were added or taken out', () => {
    const names = QUEUE.replaceAll('items', 'cells').replaceAll('head', 'first').replaceAll('WaitingLine', 'Ring').replaceAll('count', 'used').replaceAll('item', 'thing').replaceAll('  ', '\t')
    expect(hits(names)[0]).toMatchObject({ project: { name: 'lines' }, alike: 100 })
    const added = QUEUE.replace("    const at =", "    if (item === undefined) return log.warn('nothing was given')\n    const at =").replace('    this.count += 1\n    return this.count', '    this.count += 1\n    this.changed?.(this.count, item)\n    return this.count')
    const [hit] = hits(added)
    expect(hit).toMatchObject({ project: { name: 'lines' } })
    expect(hit!.alike).toBeGreaterThanOrEqual(60)
    expect(hit!.alike).toBeLessThan(100)
  })

  it('two passages of one file, each with its own project', () => {
    expect(hits(`${QUEUE}\nexport const between = 1\n\n${PARSER}`).map((h) => h.project.name)).toEqual(['lines', 'pairs'])
  })
})

describe('two halves that are far apart there', () => {
  it('are two passages, not one over everything between them', () => {
    const between = Array.from({ length: 60 }, (_, i) => `export const setting${i} = ${i}`).join('\n')
    const [first, second] = [QUEUE, PARSER]
    const found = hits(`${first}\n${second}`, setOf([{ project: project('apart', 'GPL-3.0-only'), files: { 'all.js': `${first}\n${between}\n${second}` } }]))
    expect(found).toHaveLength(2)
    for (const hit of found) expect(hit.theirTo - hit.theirFrom).toBeLessThan(40)
    expect(found[1]!.theirFrom).toBeGreaterThan(80)
  })
})

describe('what is no copy', () => {
  it('own code, a usual loop, a part of a few lines', () => {
    expect(hits('export function sum(list) {\n  let all = 0\n  for (const n of list) all += n\n  return all\n}\n')).toEqual([])
    expect(hits(QUEUE.split('\n').slice(7, 12).join('\n'))).toEqual([])
    expect(hits('')).toEqual([])
  })

  it('a passage of twelve short lines, though every word of it is there', () => {
    // eight fingerprints of the project, over fewer words than many people write the same
    const short = QUEUE.split('\n').slice(0, 12).join('\n')
    expect(tokensOf(short, 'js').count).toBeLessThan(MIN_TOKENS)
    expect(printsOf(tokensOf(short, 'js')).hash.length).toBeGreaterThanOrEqual(6)
    expect(hits(short)).toEqual([])
    expect(hits(QUEUE.split('\n').slice(0, 18).join('\n'))).toHaveLength(1)
  })

  it('a passage of which less than half stands there', () => {
    // a line of our own after each four of theirs: a chain of the same numbers goes over all of it, and most numbers are others
    const mixed = QUEUE.split('\n').flatMap((line, i) => (i % 5 === 4 ? [line, '    if (!row.id) return'] : [line])).join('\n')
    expect(hits(mixed)).toEqual([])
  })

  it('an empty set gives nothing', () => expect(hits(QUEUE, setOf([]))).toEqual([]))
})

describe('the same passage in several projects', () => {
  it('counts for the one whose licence asks for least, and names the others', () => {
    const set = setOf([
      { project: project('copyleft', 'GPL-3.0-only'), files: { 'a.js': QUEUE } },
      { project: project('free', 'MIT'), files: { 'b.js': QUEUE, 'c.js': QUEUE } },
      { project: project('nobody-knows', 'Custom'), files: { 'd.js': QUEUE } },
    ])
    const [hit, ...more] = hits(QUEUE, set)
    expect(more).toEqual([])
    expect(hit!.project.name).toBe('free')
    expect(hit!.also.map((a) => a.project.name)).toEqual(['copyleft', 'nobody-knows'])
  })

  it('a project with two licences to choose from counts by the one that asks for less', () => {
    const [hit] = hits(QUEUE, setOf([{ project: project('strict', 'GPL-2.0-only'), files: { 'a.js': QUEUE } }, { project: project('either', 'MIT OR GPL-2.0-only'), files: { 'a.js': QUEUE } }]))
    expect(hit!.project.name).toBe('either')
  })

  it('but not for one that has only a part of it', () => {
    const half = QUEUE.split('\n').slice(0, 22).join('\n')
    const [hit] = hits(QUEUE, setOf([{ project: project('whole', 'GPL-3.0-only'), files: { 'a.js': QUEUE } }, { project: project('part', 'MIT'), files: { 'b.js': half } }]))
    expect(hit!.project.name).toBe('whole')
  })
})

describe('the file of a set', () => {
  const bytes = writeSet(SET, SET)

  it('is read as it was written, also from the middle of another buffer', () => {
    const wide = new Uint8Array(bytes.length + 3)
    wide.set(bytes, 3)
    for (const at of [bytes, wide.subarray(3)]) {
      const set = readSet(at)
      expect([set.projects, set.files, [...set.hash], [...set.more]]).toEqual([SET.projects, SET.files, [...SET.hash], [...SET.more]])
    }
  })

  it('is refused in words when it is something else, cut off, changed or of another way', () => {
    const changed = (change: (copy: Uint8Array) => void) => { const copy = bytes.slice(); change(copy); return copy }
    expect(() => readSet(new Uint8Array(3))).toThrow('too short')
    expect(() => readSet(new Uint8Array(64))).toThrow('no set of fingerprints')
    expect(() => readSet(bytes.subarray(0, bytes.length - 1))).toThrow('cut off or changed')
    expect(() => readSet(changed((c) => { c[4] = 9 }))).toThrow('made in way 9')
    expect(() => readSet(changed((c) => { c[16] = 0xff }))).toThrow('cannot be read')
    expect(() => readSet(changed((c) => { c[4] = 9 }))).toThrow(NotASet)
  })
})
