/** PRQ-11 (#2325): a team's template read with real git, on each host, and put to use for a description. */
import { afterAll, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { PrTemplate, TemplateHost } from '@nexgile/shared/threads/pr-template'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { runCommand, ThreadGitHub, type CommandRunner, type PrAddress } from './github'
import { cardPrText, changeFacts, descriptionFor, putOpenedUnderTemplate, putUnderTemplate, repositoryTemplate, TemplateProblem } from './pr-template'

const TEMPLATE = '## Summary\n<!-- what -->\n\n## Testing\n\n- [ ] I have added tests\n'
const top = realpathSync(mkdtempSync(join(tmpdir(), 'prq11-')))
afterAll(() => rmSync(top, { recursive: true, force: true }))

let n = 0
let repo: string
const sh = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
const write = (files: Record<string, string | Uint8Array>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true })
    writeFileSync(join(repo, path), text)
  }
}
/** Commits on `branch` and pushes it. */
function commit(branch: string, files: Record<string, string | Uint8Array>, message = 'Change') {
  sh('checkout', '-q', '-B', branch)
  write(files)
  sh('add', '-A')
  sh('commit', '-q', '--allow-empty', '-m', message)
  sh('push', '-q', '-f', 'origin', branch)
}

beforeEach(() => {
  const origin = join(top, `origin-${++n}.git`)
  repo = join(top, `repo-${n}`)
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  sh('init', '-q', '-b', 'main')
  sh('config', 'user.email', 'dev@example.test')
  sh('config', 'user.name', 'Dev')
  sh('config', 'commit.gpgsign', 'false')
  sh('config', 'push.negotiate', 'false')
  sh('config', 'core.autocrlf', 'false')
  sh('remote', 'add', 'origin', origin)
  commit('main', { 'README.md': 'Shop\n' })
  sh('remote', 'set-head', 'origin', 'main')
})

const read = (host: TemplateHost, change: { base?: string; head?: string; title?: string } = {}, cwd = repo) => repositoryTemplate(runCommand, cwd, host, { title: 'Change', ...change })
const problem = async (host: TemplateHost = 'github'): Promise<string> => read(host).then(t => `none: ${t?.from}`, (e: unknown) => (e instanceof TemplateProblem ? e.message : `other: ${String(e)}`))

describe('reading the template of a repository', () => {
  const PLACES: ReadonlyArray<readonly [TemplateHost, string]> = [
    ['github', '.github/PULL_REQUEST_TEMPLATE.md'], ['github', 'docs/pull_request_template.md'], ['github', 'pull_request_template.txt'],
    ['gitlab', '.gitlab/merge_request_templates/Default.md'],
    ['azure_devops', '.azuredevops/pull_request_template.md'], ['azure_devops', '.vsts/pull_request_template.txt'], ['azure_devops', 'docs/pull_request_template/branches/main.md'],
    ['bitbucket', '.bitbucket/pull_request_template.md'],
  ]
  for (const [host, path] of PLACES) it(`${host}: ${path}, also from a folder below and with nothing of it checked out`, async () => {
    commit('main', { [path]: TEMPLATE, 'src/a.ts': 'a\n' })
    expect(await read(host)).toEqual({ text: TEMPLATE, from: path })
    // the change deletes it, or was begun before it came: what counts is the default branch
    sh('checkout', '-q', '-B', 'work', 'main~1')
    if (host !== 'bitbucket') expect(await read(host, { base: 'main', head: 'work' })).toEqual({ text: TEMPLATE, from: path })
    sh('checkout', '-q', 'main')
    expect(await read(host, {}, join(repo, 'src'))).toEqual({ text: TEMPLATE, from: path })
  })

  it('no template: undefined, also in a repository without commits, without a remote and in no repository', async () => {
    for (const host of ['github', 'gitlab', 'azure_devops', 'bitbucket'] as const) expect(await read(host)).toBeUndefined()
    const plain = mkdtempSync(join(top, 'plain-'))
    expect(await read('github', {}, plain)).toBeUndefined()
    execFileSync('git', ['init', '-q'], { cwd: plain })
    expect(await read('github', { base: 'main' }, plain)).toBeUndefined()
    expect(await read('github', {}, join(top, 'gone'))).toBeUndefined()
  })

  it('the default branch before the base; the base when the default has none; no default branch known: the base', async () => {
    commit('release', { '.github/pull_request_template.md': '## Release\n' })
    expect((await read('github', { base: 'release' }))?.text).toBe('## Release\n')
    sh('checkout', '-q', 'main')
    commit('main', { '.github/pull_request_template.md': TEMPLATE })
    expect((await read('github', { base: 'release' }))?.text).toBe(TEMPLATE)
    sh('remote', 'set-head', 'origin', '--delete')
    expect((await read('github', { base: 'release' }))?.text).toBe('## Release\n')
  })

  it('Bitbucket: from the branch of the change, else as the others', async () => {
    commit('main', { '.bitbucket/pull_request_template.md': TEMPLATE })
    commit('work', { '.bitbucket/pull_request_template.md': '## Mine\n' })
    expect((await read('bitbucket', { base: 'main', head: 'work' }))?.text).toBe('## Mine\n')
    sh('checkout', '-q', 'main')
    expect((await read('bitbucket', { base: 'main', head: 'not-pushed' }))?.text).toBe(TEMPLATE)
  })

  it('Azure DevOps: the template of the branch that the change goes into', async () => {
    commit('main', { 'pull_request_template.md': TEMPLATE, '.azuredevops/pull_request_template/branches/release.md': '## Release\n' })
    expect((await read('azure_devops', { base: 'release/may' }))?.text).toBe('## Release\n')
    expect((await read('azure_devops', { base: 'main' }))?.text).toBe(TEMPLATE)
  })

  it('of three the one for the kind of change, in folders of any letters and with odd names', async () => {
    commit('main', { '.github/Pull_Request_Template/bug fix.md': '## Bug\n', '.github/Pull_Request_Template/feature.md': '## Feature\n', [`.github/Pull_Request_Template/ünïcode ${process.platform === 'win32' ? "'name'" : '"name"'}.md`]: '## Other\n' })
    expect(await read('github', { title: 'Fix the price' })).toEqual({ text: '## Bug\n', from: '.github/Pull_Request_Template/bug fix.md', isChosen: true })
    expect((await read('github', { title: 'Add a button' }))?.text).toBe('## Feature\n')
  })

  it('reads the letters of Western Europe, and letters across two parts of a large file', async () => {
    commit('main', { '.github/pull_request_template.md': Buffer.from('## R\xe9sum\xe9\n', 'latin1') })
    expect((await read('github'))?.text).toBe('## Résumé\n')
    const large = `## Résumé\n${'é→😀 '.repeat(12_000)}\n`
    commit('main', { '.github/pull_request_template.md': large })
    expect((await read('github'))?.text === large).toBe(true)
  })

  it('one that cannot be used is named with the reason', async () => {
    commit('main', { '.github/pull_request_template.md': new Uint8Array([1, 0, 2]) })
    expect(await problem()).toBe('The template `.github/pull_request_template.md` was not used: it is not text.')
    commit('main', { '.github/pull_request_template.md': 'a'.repeat(100_001) })
    expect(await problem()).toBe('The template `.github/pull_request_template.md` was not used: it is too large.')
    commit('main', { '.github/pull_request_template.md': 'a'.repeat(5_000_000) })
    expect(await problem()).toBe('The template `.github/pull_request_template.md` was not used: it is too large.')
  })

  it('follows no link out of the repository, and takes no name for an option', async () => {
    write({ 'x.md': 'x' })
    mkdirSync(join(repo, '.github'), { recursive: true })
    symlinkSync('/etc/passwd', join(repo, '.github/pull_request_template.md'))
    commit('main', {})
    expect(await read('github')).toBeUndefined()
    for (const base of ['--output=x', '-p', 'a b', '../x', 'a..b', 'main:README.md', '@{-1}^']) expect([base, await read('github', { base })]).toEqual([base, undefined])
  })

  it('a git that fails, hangs or prints nothing gives none', async () => {
    const failing: CommandRunner = async () => ({ code: 128, stdout: '', stderr: 'fatal' })
    expect(await repositoryTemplate(failing, repo, 'github', { title: 'x', base: 'main' })).toBeUndefined()
  })
})

describe('what Git knows of a change', () => {
  it('its files, its commits from the oldest, its branches', async () => {
    commit('work', { 'src/a.ts': 'a\n', 'src/a.test.ts': 't\n' }, 'First\n\nMore words.')
    commit('work', { 'ü "x".md': 'x\n' }, 'Second')
    expect(await changeFacts(repo, { base: 'main', head: 'work' })).toEqual({ files: ['src/a.test.ts', 'src/a.ts', 'ü "x".md'], commits: ['First\n\nMore words.', 'Second'], sourceBranch: 'work', targetBranch: 'main' })
    expect((await changeFacts(repo, {})).files).toHaveLength(3)
    expect(await changeFacts(join(top, 'gone'), { base: 'main', head: 'work' })).toEqual({ files: [], commits: [], sourceBranch: 'work', targetBranch: 'main' })
  })
})

const thread = { title: 'Voucher', lastReport: { at: '2026-12-31T10:00:00.000Z', report: { outcome: 'finished', summary: 'Off once.', asked: '', did: 'Moved it.', assumed: [], couldNotReach: [], doneWhen: [] } }, workItem: { key: 'NEX-12', url: 'https://app.example.test/i/12' } } as unknown as ThreadRecord
const own = 'Off once.\n\nWork item: [NEX-12](https://app.example.test/i/12)\n\nOpened by Nexgile OpenCode from the thread "Voucher".'

describe('the description of a pull request that the app opens', () => {
  const host = (prTemplate: () => Promise<PrTemplate | undefined>, by: 'agent' | 'gitlab' | 'azure_devops' = 'agent') => ({ prTemplate, requestsBy: async () => by })

  it('is the template filled in, with what Git knows', async () => {
    commit('work', { 'src/a.test.ts': 't\n' })
    const text = await descriptionFor(host(async () => ({ text: TEMPLATE, from: 'x.md' })), repo, thread, { base: 'main', head: 'work', title: 'Voucher' }, () => {})
    expect(text).toBe(`## Summary\n\nOff once.\n\nMoved it.\n\n## Testing\n\n- [x] I have added tests\n\n${own.split('\n\n').slice(1).join('\n\n')}`)
  })

  it('is as before without one, with an empty one, for a host without templates and when the host fails, which only the log says', async () => {
    const log: string[] = []
    const of = (h: Parameters<typeof descriptionFor>[0]) => descriptionFor(h, repo, thread, { title: 'Voucher' }, text => { log.push(text) })
    expect(await of(host(async () => undefined))).toBe(own)
    expect(await of(host(async () => ({ text: '<!-- nothing -->\n', from: 'x.md' })))).toBe(own)
    expect(await of({})).toBe(own)
    expect(log).toEqual([])
    expect(await of(host(async () => { throw new Error('HTTP 502') }))).toBe(own)
    expect(log).toEqual(['the template for pull requests could not be looked for: HTTP 502'])
  })

  it('does not wait long for a host that does not answer', async () => {
    const log: string[] = []
    expect(await descriptionFor(host(() => new Promise(() => {})), repo, thread, { title: 'Voucher' }, text => { log.push(text) }, 20)).toBe(own)
    expect(log).toEqual(['the template for pull requests could not be looked for: it took too long'])
  })

  it('says why a template that is there was not used', async () => {
    expect(await descriptionFor(host(async () => { throw new TemplateProblem('The template `x.md` was not used: it is not text.') }), repo, thread, { title: 'Voucher' }, () => {})).toBe(`${own}\n\nThe template \`x.md\` was not used: it is not text.`)
  })

  it('stays inside what Azure DevOps takes', async () => {
    const text = await descriptionFor(host(async () => ({ text: `## Summary\n\n## Rules\n${'A rule of the team.\n'.repeat(1_000)}`, from: 'x.md' }), 'azure_devops'), repo, thread, { title: 'Voucher' }, () => {})
    expect(text.length).toBeLessThanOrEqual(4_000)
    expect(text).toContain('NEX-12')
  })
})

describe('the description of a pull request that an agent opened', () => {
  const pr: PrAddress = { number: 7, url: 'https://github.com/acme/shop/pull/7', repo: 'acme/shop' }
  function fake(body: string, template: PrTemplate | undefined = { text: TEMPLATE, from: 'x.md' }) {
    const state = { body, edits: 0 }
    return { state, prTemplate: async () => template, prBody: async () => state.body, prEditBody: async (_cwd: string, _pr: PrAddress, text: string) => { state.body = text; state.edits++ } }
  }
  const put = (h: ReturnType<typeof fake>) => putUnderTemplate(h, { cwd: repo, pr, change: { title: 'x' }, facts: thread, isOurs: body => body.includes('Written by') })

  it('goes under the template once, and its words stay', async () => {
    const h = fake('It is off once.\n\nWritten by Nexgile OpenCode.')
    expect(await put(h)).toBe('x.md')
    expect(h.state.body).toBe('## Summary\n\nIt is off once.\n\nWritten by Nexgile OpenCode.\n\nMoved it.\n\n## Testing\n\n- [ ] I have added tests\n\nWork item: [NEX-12](https://app.example.test/i/12)'.replace('\n\nMoved it.', ''))
    expect(await put(h)).toBeUndefined()
    expect(h.state.edits).toBe(1)
  })

  it('stays when a person wrote it, when there is no template and when it follows it', async () => {
    for (const h of [fake('My own words.'), fake('x\nWritten by', { text: '', from: 'x.md' }), fake('## Summary\n\n## Testing\n\nWritten by')]) {
      expect(await put(h)).toBeUndefined()
      expect(h.state.edits).toBe(0)
    }
  })

  it('killed at 30 places: after the next try it stands there once', async () => {
    for (let at = 0; at < 30; at++) {
      const h = fake('It is off once.\n\nWritten by Nexgile OpenCode.')
      let steps = 0
      const dies = <A extends unknown[], T>(f: (...a: A) => Promise<T>, after: boolean) => async (...a: A): Promise<T> => {
        if (!after && steps++ === at % 6) throw new Error('killed')
        const value = await f(...a)
        if (after && steps++ === at % 6) throw new Error('killed')
        return value
      }
      const once = { ...h, prTemplate: dies(h.prTemplate, at % 2 === 0), prBody: dies(h.prBody, at % 2 === 0), prEditBody: dies(h.prEditBody, at % 2 === 0) }
      await put(once).catch(() => {})
      await put(h)
      await put(h)
      expect([at, h.state.body.split('It is off once.').length, h.state.body.split('## Summary').length, h.state.edits]).toEqual([at, 2, 2, 1])
    }
  }, 30_000) // 30 runners, one after the other: about 4 s on a free machine

  it('of a chat: only for the repository of the folder', async () => {
    const h = fake('Done.')
    sh('remote', 'set-url', 'origin', 'https://github.com/acme/shop.git')
    expect(await putOpenedUnderTemplate(h, repo, 'https://github.com/other/shop/pull/7')).toBeUndefined()
    expect(await putOpenedUnderTemplate(h, repo, 'https://github.com/acme/shop/issues/7')).toBeUndefined()
    expect(h.state.edits).toBe(0)
    expect(await putOpenedUnderTemplate(h, repo, 'https://github.com/Acme/Shop/pull/7')).toBe('x.md')
    expect(h.state.body).toContain('## Summary\n\nDone.')
  })
})

describe('the text on a card', () => {
  const PR: PrAddress = { number: 7, url: 'https://github.com/acme/shop/pull/7', repo: 'acme/shop' }
  const bug: PrTemplate = { text: '## Bug\n\n## Cause\n', from: 'bug.md', isChosen: true }
  const general: PrTemplate = { text: TEMPLATE, from: 'default.md', isChosen: true }

  it('is read once, and held against the template that either title chooses', async () => {
    const log: string[] = []
    const asked: string[] = []
    let read = 0
    const host = (body: string) => ({
      prBody: async () => { read++; return body },
      prTemplate: async (_cwd: string, change: { title: string; base?: string }) => { asked.push(`${change.title} into ${change.base}`); return change.title.includes('Fix') ? bug : general },
    })
    const text = (body: string, titles: string[]) => cardPrText(host(body), repo, PR, { titles, base: 'main' }, t => log.push(t))
    expect(await text('## Bug\nx\n## Cause\ny', ['Voucher', 'Fix the voucher'])).toMatchObject({ template: 'bug.md' })
    expect(asked).toEqual(['Voucher into main', 'Fix the voucher into main'])
    expect(await text('## Summary\nx\n## Testing\ny', ['Voucher', 'Fix the voucher'])).toMatchObject({ template: 'default.md' })
    expect(await text('Mine', ['Voucher', 'Voucher'])).toEqual({ text: 'Mine' })
    expect(await text('', ['Voucher'])).toEqual({ text: '' })
    expect(asked).toHaveLength(4)
    expect(read).toBe(4)
    expect(log).toEqual([])
  })

  it('is there without its template when that cannot be read, and an error when the text cannot', async () => {
    const log: string[] = []
    expect(await cardPrText({ prBody: async () => 'Mine', prTemplate: async () => { throw new Error('no answer') } }, repo, PR, { titles: ['a'] }, t => log.push(t))).toEqual({ text: 'Mine' })
    expect(log.join()).toContain('no answer')
    await expect(cardPrText({ prBody: async () => { throw new Error('Could not read the description of #7') } }, repo, PR, { titles: ['a'] }, () => {})).rejects.toThrow('of #7')
  })
})

describe('GitHub: the template of the owner', () => {
  const gh = (answer: unknown, calls: string[][] = []): CommandRunner => async (command, args, options) => {
    if (command === 'git') return runCommand(command, args, options)
    calls.push([...args])
    return typeof answer === 'string' ? { code: 1, stdout: '', stderr: answer } : { code: 0, stdout: JSON.stringify(answer), stderr: '' }
  }
  const templates = (...files: Array<[string, string]>) => ({ data: { repository: { pullRequestTemplates: files.map(([filename, body]) => ({ filename, body })) } } })
  const of = (run: CommandRunner) => new ThreadGitHub(run).prTemplate(repo, { title: 'Fix the price' })
  beforeEach(() => { sh('remote', 'set-url', 'origin', 'https://github.com/acme/shop.git') })

  it('is asked for only when the repository has none', async () => {
    const calls: string[][] = []
    const run = gh(templates(['pull_request_template.md', TEMPLATE]), calls)
    expect(await of(run)).toEqual({ text: TEMPLATE, from: '.github/pull_request_template.md of acme/.github' })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain('owner=acme')
    expect(calls[0]).not.toContain('--hostname')
    write({ '.github/pull_request_template.md': '## Ours\n' })
    sh('add', '-A'); sh('commit', '-q', '-m', 'x'); sh('update-ref', 'refs/remotes/origin/main', 'HEAD')
    expect((await of(run))?.text).toBe('## Ours\n')
    expect(calls).toHaveLength(1)
  })

  it('of several the one for the change; none, and answers of another shape', async () => {
    expect(await of(gh(templates(['feature.md', 'f'], ['bug.md', 'b'])))).toEqual({ text: 'b', from: '.github/PULL_REQUEST_TEMPLATE/bug.md of acme/.github', isChosen: true })
    for (const answer of [templates(), {}, { data: null }, { data: { repository: null } }, { data: { repository: { pullRequestTemplates: null } } }, { data: { repository: { pullRequestTemplates: [{ filename: 1, body: null }] } } }]) expect(await of(gh(answer))).toBeUndefined()
    expect(await of(gh('HTTP 403')).catch((e: Error) => e.message)).toContain('HTTP 403')
  })

  it('on a server of its own is asked there', async () => {
    sh('remote', 'set-url', 'origin', 'https://git.example.test/acme/shop.git')
    const calls: string[][] = []
    await of(gh(templates(), calls))
    expect(calls[0]!.join(' ')).toContain('--hostname git.example.test')
    for (const address of ['ssh://git@git.example.test:2222/acme/shop.git', 'git@git.example.test:acme/shop.git']) {
      sh('remote', 'set-url', 'origin', address)
      await of(gh(templates(), calls))
      expect(calls.at(-1)!.join(' ')).toContain('--hostname git.example.test')
    }
    sh('remote', 'set-url', 'origin', 'http://git.example.test:4110/acme/shop.git')
    await of(gh(templates(), calls))
    expect(calls.at(-1)).not.toContain('--hostname')
  })
})
