/** SCN-4: each reader against what the tool itself says is in the project (`fixtures/README.md`): not one package more, less or different. */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { packageFilesOf, pythonName, readPackageFile, throughOf, type LockedFile } from '../index.ts'

const HERE = join(import.meta.dir, 'fixtures')
const filesOf = (folder: string): string[] => readdirSync(join(HERE, folder), { recursive: true, withFileTypes: true }).filter((one) => one.isFile() && one.name !== 'listed.txt').map((one) => relative(join(HERE, folder), join(one.parentPath, one.name)).replace(/\.txt$/, '').replaceAll('\\', '/'))
const textOf = (folder: string, path: string) => readFileSync(join(HERE, folder, `${path}.txt`), 'utf8')
/** As the platform does it: which files count, and each one with those beside it. */
function readAll(folder: string, without: readonly string[] = []): LockedFile[] {
  return packageFilesOf(filesOf(folder).filter((path) => !without.includes(path))).files.map(({ path, beside }) => {
    const read = readPackageFile(path, textOf(folder, path), beside.map((one) => textOf(folder, one)))
    if ('problem' in read) throw new Error(`${folder}/${path}: ${read.problem}`)
    return read
  })
}
const PYTHON = new Set(['pip', 'poetry', 'uv'])
const listed = (folder: string): string[] => readFileSync(join(HERE, folder, 'listed.txt'), 'utf8').trim().split('\n').map((line) => {
  const [name, version] = line.split(' ') as [string, string]
  return `${PYTHON.has(folder) ? pythonName(name) : name} ${version}`
})
const linesOf = (files: readonly LockedFile[]): string[] => [...new Set(files.flatMap((file) => file.packages.map((p) => `${p.name} ${p.version}`)))]

describe('the packages of a project, as its own tool lists them', () => {
  const projects: ReadonlyArray<[folder: string, without?: string[]]> = [
    ['npm'], ['pnpm'], ['yarn1'], ['yarn4'], ['bun'], ['pip'], ['poetry'], ['uv', ['pylock.toml']], ['uv', ['uv.lock']], ['maven'], ['gradle'], ['nuget'], ['go'], ['cargo'], ['composer'], ['bundler'],
  ]
  for (const [folder, without] of projects) test(`${folder}${without ? ` without ${without.join(', ')}` : ''}`, () => {
    const files = readAll(folder, without)
    expect(linesOf(files).toSorted()).toEqual([...new Set(listed(folder))].toSorted())
    expect(files.filter((file) => !file.isWhole || file.named.length > 0).map((file) => file.path)).toEqual(folder === 'maven' ? ['pom.xml', 'web/pom.xml'] : [])
  })
  test('Maven without a list beside it: what the project asks for, with the versions of the parent', () => {
    const files = readAll('maven', ['bom.json', 'core/lockfile.json'])
    const all = new Set(listed('maven'))
    expect(files.map((file) => [file.path, file.isWhole])).toEqual([['pom.xml', false], ['core/pom.xml', false], ['web/pom.xml', false]])
    expect(linesOf(files).filter((line) => !all.has(line))).toEqual([])
    expect(linesOf(files).toSorted()).toMatchInlineSnapshot(`
      [
        "com.fasterxml.jackson.core:jackson-databind 2.12.6.1",
        "junit:junit 4.13.2",
        "org.apache.logging.log4j:log4j-core 2.14.1",
      ]
    `)
  })
})

test('through which package of the project another one came', () => {
  const through = (folder: string, name: string, without?: string[]) => readAll(folder, without).map((file) => throughOf(file.packages)?.get(name) ?? null)
  expect({
    npm: through('npm', 'cookie@0.4.0'), npmMs: through('npm', 'ms@2.0.0'), yarn1: through('yarn1', 'ms@2.0.0'), yarn4: through('yarn4', 'ms@2.0.0'), pnpm: through('pnpm', 'ms@2.0.0'), bun: through('bun', 'ms@2.0.0'),
    pip: through('pip', 'markupsafe@3.0.4'), maven: through('maven', 'com.fasterxml.jackson.core:jackson-core@2.12.6'), gradle: through('gradle', 'org.hamcrest:hamcrest-core@1.3'), go: through('go', 'github.com/leodido/go-urn@1.2.0'),
  }).toMatchInlineSnapshot(`
    {
      "bun": [
        [
          "express",
        ],
      ],
      "go": [
        null,
      ],
      "gradle": [
        null,
      ],
      "maven": [
        [
          "com.fasterxml.jackson.core:jackson-databind",
        ],
        null,
        null,
        null,
      ],
      "npm": [
        [
          "express",
        ],
      ],
      "npmMs": [
        [
          "express",
        ],
      ],
      "pip": [
        [
          "jinja2",
        ],
      ],
      "pnpm": [
        [
          "express",
        ],
      ],
      "yarn1": [
        [
          "express",
        ],
      ],
      "yarn4": [
        [
          "express",
        ],
      ],
    }
  `)
})

test('a package from Git says so, with its commit', () => {
  const git = (folder: string) => readAll(folder).flatMap((file) => file.packages.filter((p) => p.git).map((p) => `${p.name} ${p.version.slice(0, 20)} ${p.git!.commit?.slice(0, 7)}`))
  expect(Object.fromEntries(['npm', 'pnpm', 'yarn1', 'bun', 'poetry', 'uv', 'cargo', 'composer', 'bundler'].map((folder) => [folder, git(folder)]))).toMatchInlineSnapshot(`
    {
      "bun": [
        "csv-lines git+https://git.exam 8eac0d4",
      ],
      "bundler": [],
      "cargo": [],
      "composer": [],
      "npm": [
        "is-number 7.0.0 98e8ff1",
      ],
      "pnpm": [
        "is-number 7.0.0 98e8ff1",
      ],
      "poetry": [],
      "uv": [],
      "yarn1": [
        "csv-lines 2.3.8 8eac0d4",
      ],
    }
  `)
})
