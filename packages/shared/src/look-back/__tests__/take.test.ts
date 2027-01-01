import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { readEnvironment } from '../../environments/index.ts'
import { createProject, loadProject, updateProject } from '../../projects/index.ts'
import { loadSteeringDir } from '../../steering/storage.ts'
import { without, proposed, type Proposal } from '../proposal.ts'
import { finishTake, isThere, knownAt, offeredAt, planTake, TakeError, targetOf, type TakePlace } from '../take.ts'

let root: string
let folder: string
let slug: string
let inWorkstream: TakePlace
let inFolder: TakePlace
let services: Map<string, boolean>

const made = (more: Partial<Proposal>): Proposal => proposed({ kind: 'instructions', at: { step: 3, id: 'm3' }, text: 'Tests need the database: run `npm run db` first.', by: 'model', ...more })
const plan = (proposal: Proposal, place: TakePlace) => planTake(proposal, proposal.text, place, { person: 'mia', now: Date.UTC(2026, 11, 31) })
const put = (path: string, text: string) => { mkdirSync(dirname(join(folder, path)), { recursive: true }); writeFileSync(join(folder, path), text) }
const read = (path: string) => (existsSync(join(folder, path)) ? readFileSync(join(folder, path), 'utf8') : null)
const details = () => loadProject(root, slug)!.config.details ?? ''
/** Everything in the folder and the workspace, as it stands: an empty file or field is none, and how many empty lines stand together says nothing. */
const everything = () => Object.fromEntries([folder, root].flatMap(base => (readdirSync(base, { recursive: true, withFileTypes: true })).filter(one => one.isFile()).map(one => {
  const path = join(one.parentPath, one.name)
  return [path, readFileSync(path, 'utf8').replace(/"updatedAt":\s*\d+/, '').replace(/,\s*"details": ""/, '').replace(/\n{3,}/g, '\n\n')]
})).filter(([, text]) => text))

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'look-ws-'))
  folder = mkdtempSync(join(tmpdir(), 'look-code-'))
  slug = createProject(root, { name: 'Shop' }).slug
  services = new Map()
  const here = { isOn: (kind: string) => services.get(kind) ?? false, set: (kind: string, isOn: boolean) => { services.set(kind, isOn) } }
  inWorkstream = { workspaceRoot: root, project: slug, folder, services: here, hasEnvironments: true }
  inFolder = { workspaceRoot: root, folder, services: here, hasEnvironments: true }
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  rmSync(folder, { recursive: true, force: true })
})

describe('where a proposal goes', () => {
  it('depends on what is there', () => {
    expect(targetOf({ kind: 'instructions' }, inWorkstream)).toBe('workstream')
    expect(targetOf({ kind: 'instructions' }, inFolder)).toBe('folder')
    expect(offeredAt(inFolder)).toEqual(['instructions', 'environment', 'memory', 'skill', 'rule', 'ask'])
    // The desktop app without a folder that is trusted
    expect(offeredAt({ workspaceRoot: root })).toEqual(['memory', 'skill', 'ask'])
    expect(targetOf({ kind: 'environment', service: 'postgres' }, { workspaceRoot: root, folder, hasEnvironments: true })).toBeNull()
    expect(() => plan(made({ kind: 'rule', files: 'a/*' }), { workspaceRoot: root })).toThrow(TakeError)
  })
})

describe('taking over, and taking back', () => {
  const kinds: [string, () => Proposal, () => TakePlace][] = [
    ['a line for the workstream', () => made({}), () => inWorkstream],
    ['a line for the folder', () => made({}), () => inFolder],
    ['a note of the workstream', () => made({ kind: 'memory' }), () => inWorkstream],
    ['a skill', () => made({ kind: 'skill', text: 'Run the tests that need the database', skill: { name: 'test-with-database', steps: ['Run `npm run db`', 'Wait', 'Run `npm test`'] } }), () => inWorkstream],
    ['a rule', () => made({ kind: 'rule', files: 'src/api/**/*.ts' }), () => inFolder],
    ['a package', () => made({ kind: 'environment', packages: ['jq', 'ripgrep'] }), () => inFolder],
  ]
  for (const [name, proposal, place] of kinds) {
    for (const isFilled of [false, true]) {
      it(`${name}: once, however often it is finished, and back to what stood there${isFilled ? ', beside other texts' : ''}`, () => {
        if (isFilled) {
          updateProject(root, slug, { details: 'We sell books.\n\n- Use pnpm.\n- Tests are in `test/`.' })
          writeFileSync(join(root, 'projects', slug, 'MEMORY.md'), '## 2026-12-01 10:00 — Fix the cart\n\nPrices are in cents.\n')
          put('.nexgile/steering/folder-instructions.md', '---\ninclusion: always\n---\n# Folder instructions\n\n\n\nMine.\n\n## Learned facts\n\n- Use pnpm.\n\n## Other\n\nText.\n')
          put('.nexgile/environment.yaml', '# What we need\npackages:\n  - ffmpeg # for the films\nsteps:\n  - npm ci\n')
        }
        const before = everything()
        const change = plan(proposal(), place())
        expect(everything()).toEqual(before)
        for (let times = 0; times < 3; times++) finishTake(change, false, place())
        const after = everything()
        expect(after).not.toEqual(before)
        expect(Object.keys(after).length - Object.keys(before).length).toBeLessThanOrEqual(1)
        const count = JSON.stringify(after).split(name === 'a package' ? 'ripgrep' : 'npm run db').length - JSON.stringify(before).split(name === 'a package' ? 'ripgrep' : 'npm run db').length
        expect(count).toBe(1)
        for (let times = 0; times < 3; times++) finishTake(change, true, place())
        expect(everything()).toEqual(before)
      })
    }
  }

  it('the line is read by the next chat, and a rule only for its files', () => {
    finishTake(plan(made({}), inFolder), false, inFolder)
    finishTake(plan(made({ kind: 'rule', files: 'src/api/**/*.ts' }), inFolder), false, inFolder)
    const files = loadSteeringDir(join(folder, '.nexgile/steering'), 'workspace')
    expect(files.map(({ inclusion, fileMatchPattern }) => [inclusion, fileMatchPattern])).toEqual([['always', undefined], ['fileMatch', ['src/api/**/*.ts']]])
    expect(files.every(({ body }) => body.includes('- Tests need the database: run `npm run db` first.'))).toBe(true)
    expect(without([made({})], knownAt(inFolder), 3)).toEqual([])
    finishTake(plan(made({}), inWorkstream), false, inWorkstream)
    expect(details()).toBe('- Tests need the database: run `npm run db` first.')
    expect(without([made({ kind: 'memory' })], knownAt({ workspaceRoot: root, project: slug }), 3)).toEqual([])
  })

  it('starts a database with the workspace, and leaves one that was on already', () => {
    const postgres = made({ kind: 'environment', text: 'Start PostgreSQL with the workspace', service: 'postgres' })
    const change = plan(postgres, inFolder)
    finishTake(change, false, inFolder)
    expect([services.get('postgres'), isThere(postgres, inFolder)]).toEqual([true, true])
    finishTake(change, true, inFolder)
    expect(services.get('postgres')).toBe(false)
    services.set('postgres', true)
    const second = plan(postgres, inFolder)
    finishTake(second, true, inFolder)
    expect(services.get('postgres')).toBe(true)
  })

  it('keeps the comments of the environment, which can still be read', () => {
    put('.nexgile/environment.yaml', '# What we need\npackages:\n  - ffmpeg # for the films\nsteps:\n  - npm ci\n')
    finishTake(plan(made({ kind: 'environment', packages: ['jq', 'ffmpeg'] }), inFolder), false, inFolder)
    const text = read('.nexgile/environment.yaml')!
    expect(text).toContain('# for the films')
    expect(readEnvironment({ '.nexgile/environment.yaml': text })).toMatchObject({ problems: [], description: { packages: ['ffmpeg', 'jq'] } })
    // What is left when a file's last package was taken out again
    put('.nexgile/environment.yaml', '{}\n')
    finishTake(plan(made({ kind: 'environment', packages: ['jq'] }), inFolder), false, inFolder)
    expect(readFileSync(join(folder, '.nexgile/environment.yaml'), 'utf8')).toBe('packages:\n  - jq\n')
    put('.nexgile/environment.yaml', 'packages: [a\nsteps')
    expect(() => plan(made({ kind: 'environment', packages: ['jq'] }), inFolder)).toThrow(TakeError)
  })

  it('leaves what somebody wrote there meanwhile', () => {
    const line = plan(made({}), inWorkstream)
    finishTake(line, false, inWorkstream)
    updateProject(root, slug, { details: 'New words.' })
    finishTake(line, true, inWorkstream)
    expect(details()).toBe('New words.')
    const rule = plan(made({ kind: 'rule', files: 'src/api/**/*.ts' }), inFolder)
    finishTake(rule, false, inFolder)
    writeFileSync((rule as { path: string }).path, 'Mine now')
    expect(() => finishTake(rule, true, inFolder)).toThrow('changed since then')
    finishTake(rule, false, inFolder)
    expect(readFileSync((rule as { path: string }).path, 'utf8')).toBe('Mine now')
  })

  it('does not take out a line that stood there before it was taken over', () => {
    updateProject(root, slug, { details: '- Tests need the database: run `npm run db` first.' })
    const change = plan(made({}), inWorkstream)
    finishTake(change, false, inWorkstream)
    finishTake(change, true, inWorkstream)
    expect(details()).toBe('- Tests need the database: run `npm run db` first.')
  })

  it('writes over no skill, and takes a workstream that is gone for done', () => {
    const skill = made({ kind: 'skill', text: 'Run the tests', skill: { name: 'tests', steps: ['One thing', 'Two things', 'Three things'] } })
    finishTake(plan(skill, inFolder), false, inFolder)
    expect(isThere(skill, inFolder)).toBe(true)
    expect(() => plan(skill, inFolder)).toThrow('There is a skill "tests" already.')
    const line = plan(made({}), inWorkstream)
    rmSync(join(root, 'projects', slug), { recursive: true })
    finishTake(line, false, inWorkstream)
    expect(() => plan(made({}), inWorkstream)).toThrow('not there any more')
  })
})
