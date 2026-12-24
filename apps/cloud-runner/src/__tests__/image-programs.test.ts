/**
 * The programs that Pi's own tools call are in the runner image (#1144). Pi looks for them on PATH and downloads them
 * from GitHub where they are not, which a runner behind the egress gateway cannot do: the agent's Find tool then answered
 * "fd is not available and could not be downloaded".
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../../../..')
/** The Debian package of each program, and the name it installs it under. */
const PACKAGES = { rg: { package: 'ripgrep', command: 'rg' }, fd: { package: 'fd-find', command: 'fdfind' } } as const

const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

describe('the programs of Pi’s tools', () => {
  const manager = read('node_modules/@earendil-works/pi-coding-agent/dist/utils/tools-manager.js')
  const table = manager.slice(manager.indexOf('const TOOLS = {'), manager.indexOf('// Check if a command exists'))

  test('are the two this image is made for', () => {
    expect([...table.matchAll(/^ {4}(\w+): \{$/gm)].map(match => match[1]).sort()).toEqual(Object.keys(PACKAGES).sort())
  })

  for (const [name, { package: debian, command }] of Object.entries(PACKAGES)) {
    test(`${name} is installed under a name that Pi looks for`, () => {
      const entry = table.slice(table.indexOf(`    ${name}: {`))
      expect(entry.slice(0, entry.indexOf('\n    },'))).toContain(`"${command}"`)
      const install = read('infra/Dockerfile.runner').match(/apt-get install -y --no-install-recommends (ca-certificates .*);/)?.[1] ?? ''
      expect(install.split(' ')).toContain(debian)
      expect(read('infra/runner/smoke-test.sh')).toContain(`"${command} --version"`)
    })
  }
})

/**
 * Everything the runner starts (the agent's commands, dev servers, its browser) works in UTF-8 (#1113): in the C locale the
 * runner's Chromium named the download "Verspätung.csv" just "download", and Java 8 to 17 took sources for ASCII.
 */
describe("the image's locale", () => {
  test('is a UTF-8 one that Debian has without the locales package', () => {
    const dockerfile = read('infra/Dockerfile.runner')
    const runtime = dockerfile.slice(dockerfile.lastIndexOf('\nFROM '))
    expect(runtime).toMatch(/^ENV LANG=C\.UTF-8 /m)
    expect(read('infra/runner/smoke-test.sh')).toContain('locale charmap')
  })
})
