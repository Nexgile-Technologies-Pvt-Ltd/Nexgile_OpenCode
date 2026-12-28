import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { example, examples } from '../../files/__tests__/helpers.ts'
import { PACKAGE_LIMITS } from '../../schema/index.ts'
import { bytesOf } from '../bytes.ts'
import { digestOfSums, digestPackage } from '../index.ts'
import { large, small } from './helpers.ts'

const digestOf = async (files: Map<string, Uint8Array>) => {
  const result = await digestPackage(files)
  if (!result.ok) throw new Error(JSON.stringify(result.problems))
  return result.digest
}
const problemsOf = async (files: Map<string, Uint8Array>) => {
  const result = await digestPackage(files)
  return result.ok ? [] : result.problems.map(({ file, message }) => `${file}: ${message}`)
}

describe('the digest', () => {
  test('is the same for somebody who knows only the size and the sum of each file', async () => {
    for (const files of [small(), large(), ...examples.map(example)]) {
      const sums = [...files].map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }))
      expect(await digestOfSums(sums)).toBe(await digestOf(files))
      expect(await digestOfSums(sums.toReversed())).toBe(await digestOf(files))
    }
  })

  test('is the same everywhere, for ever: it is compared with stored values', async () => {
    const result = await digestPackage(small())
    expect(result).toEqual({
      ok: true,
      digest: 'ce6cb355e8defbc380209729f2d8b5e16522dd348b753995158af7e894345df6',
      list: [
        '46a7714f79fe488be089a0bebf4db88363fe8cfb2db7c0f9e0461816aeeeb3e7 161 agent-package.yaml\n',
        'f39c7ca2e27bc4dd358739ea048647fc251ace87d783e0cab5fdb3607c8b001b 514 agents/reader.yaml\n',
        '23776bdd72e4e1d23e7c3935caf7a7fcb6121be9397ea67d3315c9863823c690 19 models.yaml\n',
      ].join(''),
    })
    expect(await digestOf(large())).toBe('c3e42ed5842d883cb74b3bea78c2754e34f32c98900d10cfd5bafa34595b9435')
  })

  test.each([
    ['smallest', '1918a88172e7e00bcc91f95a79139983084711ae590b8a61206a0922a51f6417'],
    ['refund', 'a6ae2356e8a2829b58836af111e8557e3f53c6626357a4f89a4ecb4a3d8b35a7'],
    ['complaints', 'f5e5619eb78b5f1b35f4fd4a58e5551105045ca073ccfc3489e6b36a4472a27e'],
    ['credit', '284190ee71ef21b56fbf3b5e667a1da207c2e1fe39bc2fc3c68bfd65d6529c16'],
  ])('%s keeps its digest while the format grows: a new field is shown in "everything" or in a new folder', async (name, digest) => {
    expect(await digestOf(example(`v1/${name}`))).toBe(digest)
  })

  test.each(examples)('%s: another program finds the same digest', async (name) => {
    const files = example(name)
    const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
    const list = [...files].filter(([path]) => !path.startsWith('notes/')).sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b))).map(([path, bytes]) => `${sha(bytes)} ${bytes.length} ${path}\n`)
    expect(await digestOf(files)).toBe(sha(Buffer.from(list.join(''))))
  })

  test('does not depend on the order in which the files come', async () => {
    const files = large()
    expect(await digestOf(new Map([...files].reverse()))).toBe(await digestOf(files))
  })

  test('changes with one byte, with one path, with one file more and one less', async () => {
    const files = small()
    const seen = new Set([await digestOf(files)])
    const changed = async (change: (files: Map<string, Uint8Array>) => void) => {
      const copy = small()
      change(copy)
      const digest = await digestOf(copy)
      expect(seen.has(digest)).toBe(false)
      seen.add(digest)
    }
    await changed((copy) => (copy.get('models.yaml')![3]! ^= 1))
    await changed((copy) => copy.set('models.yaml', copy.get('models.yaml')!.slice(0, -1)))
    await changed((copy) => copy.delete('models.yaml'))
    await changed((copy) => copy.set('policies/a.cedar', new Uint8Array(0)))
    await changed((copy) => {
      copy.set('agents/reeder.yaml', copy.get('agents/reader.yaml')!)
      copy.delete('agents/reader.yaml')
    })
    // Two files that change places have the same bytes and the same paths
    await changed((copy) => {
      const [models, reader] = [copy.get('models.yaml')!, copy.get('agents/reader.yaml')!]
      copy.set('models.yaml', reader).set('agents/reader.yaml', models)
    })
  })

  test('is there for a package with a mistake as well: a test may run on a draft', async () => {
    expect(await digestOf(small().set('models.yaml', bytesOf('models: [')))).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('no digest for', () => {
  test('a name with an umlaut, in both forms of Unicode', async () => {
    for (const form of ['NFC', 'NFD'] as const) {
      const path = 'agents/prüfer.yaml'.normalize(form)
      expect(await problemsOf(small().set(path, bytesOf('x')))).toEqual([`${path}: An id has only small letters a to z, digits and hyphens, and does not begin with a hyphen. For example "pr-fer".`.replace('pr-fer', form === 'NFC' ? 'pr-fer' : 'pru-fer')])
    }
  })

  test('a path that would add a line to the list', async () => {
    expect(await problemsOf(small().set(`policies/a.cedar\n${'0'.repeat(64)} 0 policies/b.cedar`, bytesOf('x')))).toHaveLength(1)
  })

  test('paths that leave the folder, capital letters, no files, too many and too large ones', async () => {
    expect(await problemsOf(new Map())).toEqual([': There are no files here.'])
    expect(await problemsOf(small().set('../x', bytesOf('x')))).toEqual(['../x: A path never leaves the folder of the package: ".." is not possible.'])
    expect((await problemsOf(small().set('agents/Reader.yaml', bytesOf('x')))).at(-1)).toBe('agents/Reader.yaml: "agents/reader.yaml" is there as well. The two are one file on Windows and macOS.')
    const many = small()
    for (let at = 0; many.size <= PACKAGE_LIMITS.files; at++) many.set(`policies/p-${at}.cedar`, new Uint8Array(0))
    expect(await problemsOf(many)).toEqual([': A package has at most 2000 files. Here are 2001.'])
    expect(await problemsOf(small().set('policies/a.cedar', new Uint8Array(PACKAGE_LIMITS.fileBytes + 1)))).toEqual(['policies/a.cedar: A file has at most 1048576 bytes (1 MB). This one has 1048577.'])
    const heavy = small()
    for (let at = 0; at < 20; at++) heavy.set(`policies/p-${at}.cedar`, new Uint8Array(PACKAGE_LIMITS.fileBytes))
    expect((await problemsOf(heavy))[0]).toStartWith(': A package has at most 20971520 bytes (20 MB).')
  })
})
