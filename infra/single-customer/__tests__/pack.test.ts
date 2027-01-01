/** CTL-10 (#2390): what a version brings into the folder of an installation, and what it leaves alone. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BUILT } from '../names.ts'
import { composeFor, otherImages, pack, versionIn } from '../pack.ts'

const dir = mkdtempSync(join(tmpdir(), 'pack-'))
const [web, to] = [join(dir, 'web'), join(dir, 'cowork')]
const at = (name: string) => join(to, name)
const digest = (letter: string) => `sha256:${letter.repeat(64)}`
const images = (letter = 'a') => ({ platform: `registry.acme.test/platform@${digest(letter)}`, machine: `registry.acme.test/machine@${digest(letter)}`, runner: `registry.acme.test/runner@${digest(letter)}`, ...otherImages() })
const version = (name: string, letter?: string) => pack({ to, web, version: name, commit: 'c0ffee', images: images(letter) })

beforeAll(() => {
  for (const folder of ['dist', 'dist-frames']) {
    mkdirSync(join(web, folder, 'assets'), { recursive: true })
    writeFileSync(join(web, folder, '_headers.json'), JSON.stringify({ frames: BUILT.frames }))
    writeFileSync(join(web, folder, 'index.html'), folder)
    writeFileSync(join(web, folder, 'assets/app.js'), '1')
    writeFileSync(join(web, folder, 'assets/app.js.map'), 'ours')
  }
  writeFileSync(join(web, 'dist/bundle-report.json'), 'ours')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

test('a version is a folder of its own, its images stand with their digest, and nothing that is ours goes along', async () => {
  await version('2026.12.0')
  expect(readdirSync(to).sort()).toEqual(['.env.example', 'compose.yaml', 'database', 'platform.env.example', 'update.sh', 'versions'])
  expect(readdirSync(at('versions/2026.12.0')).sort()).toEqual(['COMMIT', 'compose.yaml', 'installation.js', 'web'])
  expect(readdirSync(at('versions/2026.12.0/web/app')).sort()).toEqual(['_headers.json', 'assets', 'index.html'])
  expect(readdirSync(at('versions/2026.12.0/web/app/assets'))).toEqual(['app.js'])
  const compose = readFileSync(at('compose.yaml'), 'utf8')
  expect(compose).toBe(readFileSync(at('versions/2026.12.0/compose.yaml'), 'utf8'))
  const parsed = Bun.YAML.parse(compose) as { services: Record<string, { image: string; command?: string[]; volumes?: string[]; environment?: Record<string, string> }> }
  for (const [name, { image }] of Object.entries(parsed.services)) expect([name, image]).toEqual([name, expect.stringMatching(/:-[^@\s]+@sha256:[0-9a-f]{64}\}$/)])
  expect(parsed.services.machine!.environment!.NEXGILE_MACHINE_IMAGE).toContain(`registry.acme.test/runner@${digest('a')}`)
  // what is mounted or started is there
  for (const { command = [], volumes = [] } of Object.values(parsed.services)) {
    for (const volume of volumes.filter((one) => one.startsWith('./') && !one.startsWith('./machine'))) expect([volume, existsSync(at(volume.split(':')[0]!))]).toEqual([volume, true])
    const program = command.find((word) => word.startsWith('/cowork/versions/'))
    if (program) expect([program, existsSync(program.replace('/cowork', to))]).toEqual([program, true])
  }
}, 60_000)

test('the next one is unpacked beside the one that runs; the one before stays, older ones go, and nothing of the installation is touched', async () => {
  for (const name of ['secrets', 'machine']) mkdirSync(at(name), { recursive: true })
  const own = ['.env', 'platform.env', 'secrets/site.key', 'machine/settings.json']
  for (const name of own) writeFileSync(at(name), `own ${name}`)
  const keep = statSync(at('database/keep.sh')).ino
  const before = statSync(at('versions/2026.12.0/installation.js')).ino

  await version('2026.12.1', 'b')
  expect(readdirSync(at('versions')).sort()).toEqual(['2026.12.0', '2026.12.1'])
  // it is there, and nothing runs it
  expect(versionIn(to)).toBe('2026.12.0')
  // what the running containers have open: the same files
  expect([statSync(at('database/keep.sh')).ino, statSync(at('versions/2026.12.0/installation.js')).ino]).toEqual([keep, before])

  // what update.sh does
  copyFileSync(at('versions/2026.12.1/compose.yaml'), at('compose.yaml'))
  await version('2027.1.0', 'c')
  copyFileSync(at('versions/2027.1.0/compose.yaml'), at('compose.yaml'))
  expect(readdirSync(at('versions')).sort()).toEqual(['2026.12.1', '2027.1.0'])
  // the same version once more, such as after a disk that was full
  await version('2027.1.0', 'd')
  expect(readFileSync(at('compose.yaml'), 'utf8')).toContain(digest('d'))
  expect(readdirSync(at('versions')).sort()).toEqual(['2026.12.1', '2027.1.0'])
  for (const name of own) expect(readFileSync(at(name), 'utf8')).toBe(`own ${name}`)
}, 60_000)

test('a folder with something else, a web app of one environment and a name that is none are refused before anything is written', async () => {
  const other = join(dir, 'other')
  mkdirSync(other)
  writeFileSync(join(other, 'compose.yaml'), 'services: {}\n')
  await expect(pack({ to: other, web, version: '2027.1.0', commit: 'c0ffee', images: images() })).rejects.toThrow('holds something else than an installation')
  expect(readdirSync(other)).toEqual(['compose.yaml'])
  const fresh = join(dir, 'fresh')
  for (const name of ['../2027.1.0', '', '.', 'a b', 'x"y']) await expect(pack({ to: fresh, web, version: name, commit: 'c0ffee', images: images() })).rejects.toThrow('is not the name of a version')
  writeFileSync(join(web, 'dist/_headers.json'), '{"frames":"https://frames.nexgile.test"}')
  await expect(pack({ to: fresh, web, version: '2027.1.0', commit: 'c0ffee', images: images() })).rejects.toThrow('was built for one environment')
  await expect(pack({ to: fresh, web: join(dir, 'nowhere'), version: '2027.1.0', commit: 'c0ffee', images: images() })).rejects.toThrow('build the web app for installations first')
  expect(existsSync(fresh)).toBe(false)
})

test('a place in compose.yaml that nobody fills is an error and not an image of that name', () => {
  expect(() => composeFor('2027.1.0', images(), 'image: @other@')).toThrow('nothing stands for @other@')
})
