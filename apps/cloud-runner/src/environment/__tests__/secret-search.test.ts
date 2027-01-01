import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib'
import { BytesFinder, needlesOf, partsOf } from '../secret-forms.ts'
import { zipEntries, type SearchResult } from '../secret-search.ts'

/** A made-up value: nothing else has it. */
const SECRET = 'tK9-zQ4r+Lm7/xW2vB8nP5cY1hJ6sD3f'
const OTHER = 'xoGh7Twq92LmvRtz4481'
const PEM = `-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\nVJTUt9Us8cKjMzEfYyjiWA4R4/M2bS1GB4t7NXp98C3SC6dVMvDu\n-----END PRIVATE KEY-----\n` // gitleaks:allow: a test value, not a secret (OPS-05)
const linux = process.platform === 'linux' ? test : test.skip
const has = (program: string) => Bun.which(program) !== null

let root: string
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'secret-search-'))
})
afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

let n = 0
/** A folder of its own with files that have nothing to do with it, and what `leave` puts there. */
function disk(leave: (dir: string) => void): string {
  const dir = join(root, String(n++))
  mkdirSync(join(dir, 'src', 'deep'), { recursive: true })
  writeFileSync(join(dir, 'src', 'index.ts'), 'export const a = 1\n'.repeat(500))
  writeFileSync(join(dir, 'src', 'deep', 'blob.bin'), crypto.getRandomValues(new Uint8Array(20_000)))
  writeFileSync(join(dir, 'src', 'deep', 'packed.gz'), gzipSync('nothing here '.repeat(100)))
  leave(dir)
  return dir
}

async function search(dir: string, o: { secrets?: Array<{ name: string; value: string }>; deadlineMs?: number; skip?: string[] } = {}): Promise<SearchResult> {
  const child = Bun.spawn([process.execPath, join(import.meta.dir, '..', 'search-worker.ts')], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
  child.stdin.write(JSON.stringify({ root: dir, skip: o.skip ?? [], secrets: o.secrets ?? [{ name: 'NPM_TOKEN', value: SECRET }], deadlineMs: o.deadlineMs ?? 60_000 }))
  child.stdin.end()
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(err)
  return JSON.parse(out) as SearchResult
}

const git = (dir: string, ...args: string[]) => {
  const run = Bun.spawnSync(['git', '-C', dir, '-c', 'user.name=A', '-c', 'user.email=a@acme.test', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } })
  if (run.exitCode !== 0) throw new Error(run.stderr.toString())
}
const python = (dir: string, code: string) => {
  const run = Bun.spawnSync(['python3', '-I', '-c', code, dir, SECRET])
  if (run.exitCode !== 0) throw new Error(run.stderr.toString())
}
const file = (name: string, content: string | Uint8Array) => (dir: string) => {
  mkdirSync(join(dir, name, '..'), { recursive: true })
  writeFileSync(join(dir, name), content)
}
const b64 = (t: string) => Buffer.from(t).toString('base64')

/** The ways of the evaluation of MCH-3: none may pass. */
const WAYS: Array<[string, (dir: string) => void]> = [
  ['in a settings file', file('home/.npm/_config/.npmrc', `//registry.npmjs.org/:_authToken=${SECRET}\n`)],
  ['in a log among much else', file('home/.npm/_logs/debug.log', `${'line\n'.repeat(50_000)}token ${SECRET}\n${'line\n'.repeat(50_000)}`)],
  ['in an address', file('workspace/pip.log', `https://u:${encodeURIComponent(SECRET)}@pypi.acme.test/simple`)],
  ['in JSON, escaped', file('workspace/config.json', JSON.stringify({ token: SECRET }).replaceAll('/', '\\/').replace('\\/', '/'))],
  ['base64, as in a header', file('workspace/.docker/config.json', JSON.stringify({ auths: { r: { auth: b64(`bot:${SECRET}`) } } }))],
  ['base64 for addresses', file('workspace/jwt.txt', Buffer.from(`a${SECRET}`).toString('base64url'))],
  ['base64 twice', file('workspace/twice.txt', b64(b64(`xy${SECRET}`)))],
  ['base64 broken into lines', file('workspace/lines.txt', b64(`${'p'.repeat(37)}${SECRET}`).replace(/(.{76})/g, '$1\n'))],
  ['hexadecimal', file('workspace/hex.txt', Buffer.from(SECRET).toString('hex').toUpperCase())],
  ['backwards', file('workspace/rev.txt', [...SECRET].reverse().join(''))],
  ['UTF-16', file('workspace/win.reg', Buffer.from(`\uFEFFtoken=${SECRET}`, 'utf16le'))],
  ['gzip', file('workspace/dump.sql.gz', gzipSync(`insert ${SECRET}`))],
  ['a tar in gzip, packed once more inside', (dir) => python(dir, 'import sys,tarfile,io,gzip\nb=gzip.compress(sys.argv[2].encode())\nt=tarfile.open(sys.argv[1]+"/out.tgz","w:gz")\ni=tarfile.TarInfo("a/b.gz");i.size=len(b)\nt.addfile(i,io.BytesIO(b));t.close()')],
  ['zip', (dir) => python(dir, 'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1]+"/lib.whl","w",zipfile.ZIP_DEFLATED)\nz.writestr("pkg/conf.py","T="+repr(sys.argv[2])*3)\nz.close()')],
  ['xz and bzip2', (dir) => python(dir, 'import sys,lzma,bz2\nopen(sys.argv[1]+"/a.xz","wb").write(lzma.compress(sys.argv[2].encode()))\nopen(sys.argv[1]+"/a.bz2","wb").write(bz2.compress(sys.argv[2].encode()))')],
  ['zstd', file('workspace/a.zst', Bun.zstdCompressSync(Buffer.from(`${SECRET} `.repeat(30))))],
  ['brotli', file('workspace/app.js.br', brotliCompressSync(`x="${SECRET}"`))],
  ['zlib, as Git keeps an object', file('workspace/objects/ab/cdef', deflateSync(`blob 32\0${SECRET}`))],
  ['a commit that was taken back', (dir) => {
    mkdirSync(join(dir, 'tool'))
    git(join(dir, 'tool'), 'init', '-q')
    writeFileSync(join(dir, 'tool', 'a'), SECRET)
    git(join(dir, 'tool'), 'add', '.')
    git(join(dir, 'tool'), 'commit', '-qm', 'x')
    git(join(dir, 'tool'), 'gc', '-q')
    git(join(dir, 'tool'), 'rm', '-q', 'a')
  }],
  ['the name of a file', (dir) => writeFileSync(join(dir, `cache-${SECRET.replaceAll('/', '%2F').replaceAll('+', '%2B')}`), '')],
  ['the target of a link', (dir) => symlinkSync(`/nowhere/${SECRET}`, join(dir, 'link'))],
  ['a file that nobody may read', (dir) => {
    writeFileSync(join(dir, 'closed'), SECRET)
    chmodSync(join(dir, 'closed'), 0)
    mkdirSync(join(dir, 'shut'))
    chmodSync(join(dir, 'shut'), 0)
  }],
  ['a database', (dir) => python(dir, 'import sys,sqlite3\nc=sqlite3.connect(sys.argv[1]+"/c.db")\nc.execute("create table t(a)")\nc.execute("insert into t values(?)",(sys.argv[2],))\nc.commit();c.close()')],
]

describe('the ways to leave a secret on the disk of a build', () => {
  for (const [name, leave] of WAYS) {
    linux(name, async () => {
      const r = await search(disk(leave))
      expect(r.complete).toBe(true)
      expect(r.hits.length).toBeGreaterThan(0)
      expect(r.hits.every((h) => h.secret === 'NPM_TOKEN')).toBe(true)
      expect(JSON.stringify(r)).not.toContain(SECRET)
    })
  }

  linux('an attribute of a file', async () => {
    const dir = disk(() => {})
    const run = Bun.spawnSync(['python3', '-I', '-c', 'import os,sys\nopen(sys.argv[1]+"/x","w").close()\nos.setxattr(sys.argv[1]+"/x","user.note",sys.argv[2].encode())', dir, SECRET])
    // A file system without attributes cannot keep a secret in one
    if (run.exitCode !== 0) return expect(run.stderr.toString()).toContain('Operation not supported')
    expect((await search(dir)).hits).toEqual([{ path: 'x', secret: 'NPM_TOKEN', form: 'attribute of a file' }])
  })
})

describe('what the search says', () => {
  linux('nothing left: no hit, and what the disk holds is counted', async () => {
    const r = await search(disk(() => {}))
    expect(r).toMatchObject({ hits: [], unopened: [], complete: true, files: 3 })
    expect(r.usedBytes).toBeGreaterThan(20_000)
  })

  linux('the place and the name, one for each file and secret, also inside an archive', async () => {
    const dir = disk((d) => {
      writeFileSync(join(d, 'a.txt'), `${SECRET} ${SECRET}`)
      writeFileSync(join(d, 'b.gz'), gzipSync(OTHER))
    })
    const r = await search(dir, { secrets: [{ name: 'A', value: SECRET }, { name: 'B', value: OTHER }] })
    expect(r.hits.sort((a, b) => a.path.localeCompare(b.path))).toEqual([{ path: 'a.txt', secret: 'A', form: 'plain' }, { path: 'b.gz!', secret: 'B', form: 'plain' }])
  })

  linux('a folder that is left out, and two names of one file counted once', async () => {
    const dir = disk((d) => {
      mkdirSync(join(d, 'config'))
      writeFileSync(join(d, 'config', 'x'), SECRET)
      writeFileSync(join(d, 'one'), Buffer.alloc(200_000, 7))
      linkSync(join(d, 'one'), join(d, 'two'))
    })
    const r = await search(dir, { skip: [join(dir, 'config')] })
    expect(r.hits).toEqual([])
    expect(r.usedBytes).toBeLessThan(350_000)
  })

  linux('no time left: not complete', async () => {
    const r = await search(disk((d) => writeFileSync(join(d, 'big'), Buffer.alloc(40 * 1024 * 1024))), { deadlineMs: 0 })
    expect(r.complete).toBe(false)
  })

  linux('a broken archive is named and nothing ends the search', async () => {
    const dir = disk((d) => {
      writeFileSync(join(d, 'broken.gz'), Buffer.concat([gzipSync('x'.repeat(5000)).subarray(0, 30), Buffer.from('zz')]))
      writeFileSync(join(d, 'z-after.txt'), SECRET)
    })
    const r = await search(dir)
    expect(r.unopened).toEqual(['broken.gz'])
    expect(r.hits.map((h) => h.path)).toEqual(['z-after.txt'])
  })

  linux('a secret in a large file across two pieces, and in a large packed one', async () => {
    const dir = disk((d) => {
      const big = Buffer.alloc(20 * 1024 * 1024, 0x61)
      big.write(SECRET, 8 * 1024 * 1024 - 10)
      writeFileSync(join(d, 'big.log'), big)
      writeFileSync(join(d, 'huge.gz'), gzipSync(Buffer.concat([Buffer.alloc(120 * 1024 * 1024), Buffer.from(SECRET)])))
    })
    expect((await search(dir)).hits.map((h) => h.path).sort()).toEqual(['big.log', 'huge.gz!'])
  }, 60_000)
})

describe('forms and finder', () => {
  test('a key file is found by the lines that only it has', () => {
    expect(partsOf(PEM)).toEqual(['MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7', 'VJTUt9Us8cKjMzEfYyjiWA4R4/M2bS1GB4t7NXp98C3SC6dVMvDu'])
    expect(partsOf(JSON.stringify({ type: 'service_account', private_key: PEM }, null, 2)).every((p) => p.includes('MIIE'))).toBe(true)
  })

  test('the finder finds what indexOf finds', () => {
    const finder = new BytesFinder(needlesOf([{ name: 'A', value: SECRET }, { name: 'B', value: OTHER }]))
    for (let i = 0; i < 300; i++) {
      const noise = Buffer.from(crypto.getRandomValues(new Uint8Array(200)))
      const needle = finder.needles[i % finder.needles.length]!
      const at = (i * 7) % 90
      noise.set(needle.bytes, at)
      expect(finder.find(noise.subarray(0, Math.max(at + needle.bytes.length, 100)))?.secret).toBe(needle.secret)
    }
    for (let i = 0; i < 300; i++) expect(finder.find(crypto.getRandomValues(new Uint8Array(4_000)))).toBeNull()
  })

  test('no needles: nothing is found', () => {
    expect(new BytesFinder([]).find(Buffer.from('abc'))).toBeNull()
    expect(needlesOf([{ name: 'A', value: 'short' }])).toEqual([])
  })

  test('ordinary words are not taken for a half of a secret', () => {
    const forms = needlesOf([{ name: 'A', value: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }]).filter((x) => x.form === 'plain')
    expect(forms).toHaveLength(1)
  })

  test('something that is no zip', () => {
    expect(zipEntries(Buffer.from('PK\u0003\u0004 but nothing more, as long as this is not the end of it'))).toBeNull()
  })
})

if (!has('git') || !has('python3')) console.log('[secret-search] some ways need git and python3')
