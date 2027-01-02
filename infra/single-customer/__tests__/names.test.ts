/** The names of an installation in the web app that was built once for all of them (CTL-10, ../names.ts). */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BUILT, placed, placeSite, problemsWith } from '../names.ts'
import { readWebEnv } from '../../../scripts/deploy/web-env.ts'

const NAMES = { app: 'cowork.acme.test', frames: 'cowork.acme-frames.test', storage: 'files.acme.test', previews: 'acme-previews.test' }
const folder = mkdtempSync(join(tmpdir(), 'names-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

describe('the names', () => {
  test('what is no name of a host is said in words, and a good set has nothing to say', () => {
    expect(problemsWith(NAMES)).toEqual([])
    for (const wrong of ['', 'cowork', 'https://cowork.acme.test', 'cowork.acme.test:443', 'Cowork.acme.test', '-a.acme.test', 'a_b.acme.test', `${'a'.repeat(64)}.test`, `${'a.'.repeat(130)}test`, 'a.test/x', '10.0.0.1']) {
      expect(problemsWith({ ...NAMES, app: wrong }).join(), wrong).toContain('is not the name of a host')
    }
  })

  test('each has one of its own, and the frames stand on another site than the app', () => {
    expect(problemsWith({ ...NAMES, storage: NAMES.app }).join()).toContain('a name each')
    expect(problemsWith({ ...NAMES, frames: `frames.${NAMES.app}` }).join()).toContain('must not stand below')
    expect(problemsWith({ ...NAMES, app: `app.${NAMES.frames}` }).join()).toContain('must not stand below')
  })

  test('the previews stand on a site of their own, or there are none', () => {
    expect(problemsWith({ ...NAMES, previews: null })).toEqual([])
    for (const previews of ['previews.acme.test', 'acme.test', 'previews.acme-frames.test', 'previews.files.acme.test']) expect(problemsWith({ ...NAMES, previews }).join(), previews).toContain('registered for nothing else')
    expect(problemsWith({ ...NAMES, previews: 'https://acme-previews.test' }).join()).toContain('previews: "https://acme-previews.test" is not the name of a host')
  })

  test('the names of the build are those of its file, and nobody can have them', () => {
    const env = Object.values(readWebEnv('installation')).filter(Boolean).map((url) => new URL(url).host)
    expect(new Set(env)).toEqual(new Set(Object.values(BUILT)))
    for (const name of Object.values(BUILT)) expect(name.endsWith('.invalid')).toBe(true)
  })
})

describe('a placed site', () => {
  const from = join(folder, 'built')
  for (const [name, text] of Object.entries({
    'dist/_headers.json': `{"csp":"connect-src https://${BUILT.storage}; frame-src https://${BUILT.frames} https://*.${BUILT.previews}"}`, 'dist/index.html': '<html></html>', 'dist/assets/a.js': `const a="https://${BUILT.app}",b="https://${BUILT.frames}"`,
    'dist-frames/_headers.json': `{"csp":"frame-ancestors https://${BUILT.app}"}`, 'dist-frames/f.html': BUILT.app,
    'dist/assets/a.js.map': BUILT.app, 'dist/bundle-report.json': '{}', 'dist/.vite/manifest.json': '{}',
  })) {
    mkdirSync(join(from, name, '..'), { recursive: true })
    writeFileSync(join(from, name), text)
  }
  // a picture in which the bytes of a name stand by chance
  writeFileSync(join(from, 'dist/assets/p.png'), Buffer.from(`\x89PNG\xff${BUILT.app}`, 'latin1'))

  test('has the real names everywhere, in its headers too, and the build stays as it was', () => {
    const to = join(folder, 'placed')
    expect(placeSite(from, to, NAMES)).toEqual({ files: 6, changed: 4 })
    expect(readFileSync(join(to, 'app/_headers.json'), 'utf8')).toBe('{"csp":"connect-src https://files.acme.test; frame-src https://cowork.acme-frames.test https://*.acme-previews.test"}')
    expect(readFileSync(join(to, 'app/assets/a.js'), 'utf8')).toBe('const a="https://cowork.acme.test",b="https://cowork.acme-frames.test"')
    expect(readFileSync(join(to, 'frames/_headers.json'), 'utf8')).toBe('{"csp":"frame-ancestors https://cowork.acme.test"}')
    expect(readFileSync(join(from, 'dist/assets/a.js'), 'utf8')).toContain(BUILT.app)
    expect(readFileSync(join(to, 'app/assets/p.png')).equals(readFileSync(join(from, 'dist/assets/p.png')))).toBe(true)
    // what the build wrote for us stays with us
    for (const ours of ['assets/a.js.map', 'bundle-report.json', '.vite']) expect(existsSync(join(to, 'app', ours)), ours).toBe(false)
    // what was packed can be placed as well, from the other names of its folders
    expect(placeSite(to, join(folder, 'again'), NAMES).changed).toBe(0)
  })

  test('without previews a name that leads nowhere stays in their place', () => {
    const to = join(folder, 'without')
    placeSite(from, to, { ...NAMES, previews: null })
    expect(readFileSync(join(to, 'app/_headers.json'), 'utf8')).toContain(`https://*.${BUILT.previews}`)
  })

  test('is not written for wrong names, and not from a folder without a build', () => {
    const to = join(folder, 'never')
    expect(() => placeSite(from, to, { ...NAMES, app: 'x' })).toThrow('is not the name of a host')
    expect(() => placeSite(folder, to, NAMES)).toThrow('build the web app first')
    expect(existsSync(to)).toBe(false)
  })

  test('no name of an installation is taken for another one', () => {
    expect(placed(Object.values(BUILT).join(' '), { app: BUILT.storage.replace('invalid', 'test'), frames: 'f.test', storage: 's.test', previews: 'p.test' })).toBe('storage.installation.test f.test s.test p.test')
  })
})
