/** What the files of a release say: read once for everybody, and a large package in a process of its own. */
import { packPackage, type ReleaseFiles } from '@nexgile/agent-spec/release'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createArchiveReader } from '../read-archive.ts'
import { refundFiles } from '../testing/index.ts'

const bytes = (text: string) => new TextEncoder().encode(text)

async function archive(...more: Array<[path: string, text: string]>): Promise<Uint8Array> {
  const packed = await packPackage(new Map([...refundFiles(), ...more.map(([path, text]) => [path, bytes(text)] as const)]))
  if (!packed.ok) throw new Error(packed.problems[0]!.message)
  return packed.archive
}

const folder = mkdtempSync(join(tmpdir(), 'read-archive-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const HERE = { large: Number.POSITIVE_INFINITY }
const BESIDE = { large: 0 }
const READER = fileURLToPath(new URL('../read-child.ts', import.meta.url))

/** The real process, which also counts how often it runs. */
function counted() {
  const [ran, path] = [join(folder, `ran-${crypto.randomUUID()}`), join(folder, `child-${crypto.randomUUID()}.ts`)]
  writeFileSync(ran, '')
  writeFileSync(path, `import { appendFileSync } from 'node:fs'; appendFileSync(${JSON.stringify(ran)}, 'x'); await import(${JSON.stringify(READER)})\nexport {}\n`)
  return { child: path, count: () => readFileSync(ran, 'utf8').length }
}
function child(code: string): string {
  const path = join(folder, `child-${crypto.randomUUID()}.ts`)
  writeFileSync(path, `${code}\nexport {}\n`)
  return path
}
const skill = (name: string, text = 'More.\n'): [path: string, text: string] => [`skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: More about letters.\n---\n${text}`]
const good = (files: ReleaseFiles) => {
  if (!files.ok) throw new Error(JSON.stringify(files))
  return files
}

let refund: Uint8Array
beforeAll(async () => {
  refund = await archive()
})

describe('what the files of a release say', () => {
  test('is the same from here and from a process of its own, to the last letter', async () => {
    // what a way through JSON could change. Numbers that it has no words for are in no package
    const odd = await archive(['tests/odd.yaml', `id: odd
title: "Ünï \\ud83d\\ude00 \\"quoted\\" </script>"
workflow: refund
start: { ledgerly: { customers: [] } }
input: { zeta: "1.10", alpha: "One line\\u2028and more", large: 123456789012345, below: -5, day: 2026-01-31, list: [1, [], {}, "", true, null] }
expect: { result: booked }
`])
    for (const one of [refund, odd]) {
      const [here, beside] = [good(await createArchiveReader(HERE)(one, null)), good(await createArchiveReader(BESIDE)(one, null))]
      expect(beside).toEqual(here)
      expect(JSON.stringify(beside)).toBe(JSON.stringify(here))
    }
  })

  test('nobody can change it, wherever it was read', async () => {
    for (const where of [HERE, BESIDE]) {
      const { model } = good(await createArchiveReader(where)(refund, null))
      const parts: unknown[] = [model]
      for (let part = parts.pop(); part !== undefined; part = parts.pop()) {
        if (typeof part !== 'object' || part === null) continue
        expect(Object.isFrozen(part)).toBe(true)
        parts.push(...Object.values(part))
      }
    }
  })

  test('what is wrong with an archive is said in the same words', async () => {
    const invalid = await archive(['workflows/refund.yaml', 'id: refund\ntitle: 7\n'])
    const { digest } = good(await createArchiveReader(HERE)(refund, null))
    for (const [one, asked, why] of [[bytes(''), null, 'damaged'], [bytes('no archive'), null, 'damaged'], [refund.slice(0, 900), digest, 'damaged'], [refund, 'sha256:other', 'other_files'], [invalid, null, 'invalid'], [invalid, digest, 'other_files']] as const) {
      const [here, beside] = [await createArchiveReader(HERE)(one, asked), await createArchiveReader(BESIDE)(one, asked)]
      expect(here).toMatchObject({ ok: false, why })
      expect(beside).toEqual(here)
    }
  })
})

describe('the same archive', () => {
  test('is read once for everybody who asks at the same time, and for whoever asks later', async () => {
    const { child, count } = counted()
    const read = createArchiveReader({ child, ...BESIDE })
    const [first, second] = (await Promise.all([read(refund, null), read(refund, null)])).map(good)
    expect(second!.model).toBe(first!.model)
    expect(good(await read(refund.slice(), first!.digest)).model).toBe(first!.model)
    expect(count()).toBe(1)
    // the digest that somebody asks for is compared all the same
    expect(await read(refund, 'sha256:other')).toEqual({ ok: false, why: 'other_files' })
    expect(count()).toBe(1)
    const other = good(await read(await archive(skill('more')), null))
    expect(other.digest).not.toBe(first!.digest)
    expect(count()).toBe(2)
    // somebody still has the first one, although it is not the last that was read
    expect(good(await read(refund, null)).model).toBe(first!.model)
    expect(count()).toBe(2)
  })

  test('is read again when it could not be read', async () => {
    const { child, count } = counted()
    const read = createArchiveReader({ child, ...BESIDE })
    for (const times of [1, 2]) {
      expect(await read(bytes('no archive'), null)).toMatchObject({ why: 'damaged' })
      expect(count()).toBe(times)
    }
  })

  test('leaves the memory when nobody has it any more and another one came', async () => {
    const { child, count } = counted()
    const read = createArchiveReader({ child, ...BESIDE })
    await read(refund, null)
    await read(await archive(skill('more')), null)
    // an object that was asked for lives until the work of this moment is over
    for (let round = 0; round < 5; round++) {
      await Bun.sleep(10)
      Bun.gc(true)
    }
    await read(refund, null)
    expect(count()).toBe(3)
  })
})

describe('a process of its own', () => {
  test('is for a large package only: a small one is read before it has begun', async () => {
    const { child, count } = counted()
    await createArchiveReader({ child })(refund, null)
    expect(count()).toBe(0)
    // 700 KB, which are 10 KB in the archive
    const large = await archive(...Array.from({ length: 10 }, (_, number) => skill(`skill-${number}`, 'One more sentence about letters.\n'.repeat(2_200))))
    const files = await createArchiveReader({ child })(large, null)
    expect(files).toMatchObject({ ok: true })
    expect(count()).toBe(1)
  })

  test('leaves the Runtime free meanwhile', async () => {
    const slow = child(`await Bun.sleep(500); await import(${JSON.stringify(READER)})`)
    let turns = 0
    const turning = setInterval(() => turns++, 10)
    good(await createArchiveReader({ child: slow, ...BESIDE })(refund, null))
    clearInterval(turning)
    expect(turns).toBeGreaterThan(20)
  })

  test('that breaks down, takes too long or cannot begin keeps nobody from the package', async () => {
    const here = good(await createArchiveReader(HERE)(refund, null))
    for (const options of [{ child: child('process.exit(3)') }, { child: child('for (;;) {}'), mostMs: 500 }, { child: join(folder, 'not-there.ts') }]) {
      expect(good(await createArchiveReader({ ...options, ...BESIDE })(refund, null))).toEqual(here)
    }
  })
})
