/** What an action refuses by its input alone, with words that say what to write instead, and before GitHub hears of it. (docs/agents/work-systems.md#github) */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { AtGithub, filesOf, SHOP } from './github-world.ts'

const hub = new AtGithub()
const ISSUE = { repo: SHOP, issue: 1 }
const commit = (files: JsonObject[], message = 'x') => ['make-commit', { repo: SHOP, branch: 'agent/price', message, files }] as const
const many = (count: number, one: (at: number) => unknown = (at) => `p${at}`) => Array.from({ length: count }, (_, at) => one(at))

const REFUSED: Array<[string, readonly [string, object], RegExp]> = [
  ['nobody to take an issue on or to give it back', ['assign', { ...ISSUE, add: [], remove: [] }], /Say who/],
  ['somebody who takes it on and gives it back at once', ['assign', { ...ISSUE, add: ['octocat'], remove: ['@OctoCat'] }], /in "add" and in "remove"/],
  ['a name with a space for a person', ['assign', { ...ISSUE, add: ['Mia Meier'] }], /"add" has to be the name with which somebody signs in/],
  ['a commit without files', commit([]), /"files" .* at least 1 entry/],
  ['a commit with more files than it takes', commit(many(101, (at) => ({ path: `${at}.md`, text: 'x' })) as JsonObject[]), /at most 100 entries/],
  ['a commit without words', commit([{ path: 'a.md', text: 'x' }], ' \n '), /say in a few words what was changed/],
  ['nobody who is asked for a review', ['ask-for-review', { repo: SHOP, pull: 5, people: [] }], /"people" .* at least 1 entry/],
  ['names of people that are empty', ['ask-for-review', { repo: SHOP, pull: 5, people: [' '] }], /names nobody/],
  ['more inputs than a workflow takes', ['start-workflow', { repo: SHOP, workflow: 'ci.yml', inputs: many(26, (at) => ({ name: `n${at}`, value: 'x' })) }], /"inputs" .* at most 25 entries/],
  ['more words than the search takes', ['find-code', { repo: SHOP, words: 'price '.repeat(50) }], /./],
  ['half an issue', ['read-issue', { repo: SHOP, issue: 1.5 }], /"issue" is of another kind/],
  ['an issue with the number 0', ['read-issue', { repo: SHOP, issue: 0 }], /"issue" has a value that is not possible/],
  ['a time that is none', ['find-issues', { repo: SHOP, changedSince: 'last week' }], /"changedSince" has to be a time with its zone/],
  ['a text that is longer than GitHub takes', ['make-issue', { repo: SHOP, title: 'x', text: 'x'.repeat(60_001) }], /"text" .* at most 60000 characters/],
  ['a title that is longer than GitHub takes', ['make-issue', { repo: SHOP, title: 'x'.repeat(257) }], /"title" .* at most 256 characters/],
  ['half a discussion', ['read-discussion', { repo: SHOP, discussion: 1.5 }], /"discussion" is of another kind/],
  ['a comment without a text in a discussion', ['write-in-discussion', { repo: SHOP, discussion: 1, text: ' ' }], /The text is empty/],
  ['a project without its owner', ['read-project', { project: 'three' }], /with its owner, such as "acme\/3"/],
  ['a number of a project without its owner', ['read-project', { project: '3' }], /"project" .* at least 3 characters/],
  ['an answer without a text', ['answer-review-comment', { repo: SHOP, pull: 5, comment: '1', text: ' ' }], /The text is empty/],
  ['a discussion without a text', ['make-discussion', { repo: SHOP, category: 'Ideas', title: 'x', text: ' ' }], /The text is empty/],
  ['a title of two lines', ['make-issue', { repo: SHOP, title: 'a\nb' }], /"title" has to be one line/],
  ['a description that is too long', ['change-repository', { repo: SHOP, about: 'x'.repeat(351) }], /"about" .* at most 350 characters/],
  ['more topics than GitHub takes', ['change-repository', { repo: SHOP, topics: many(21) }], /"topics" .* at most 20 entries/],
  ['a day that is in no calendar', ['make-milestone', { repo: SHOP, title: 'x', due: '2027-02-30' }], /"due" has to be a date/],
  ['a milestone without a name', ['make-milestone', { repo: SHOP, title: ' ' }], /"title" has to be a name with something in it/],
]

describe('refused by the input alone', () => {
  test.each(REFUSED)('%s', async (_, [action, input], words) => {
    hub.asked()
    await hub.refused(action, input as JsonObject, words)
    expect(hub.asked()).toEqual([])
  })
})

/** GitHub answers this in place of what it has. */
const instead = (path: string, one: JsonObject) => ({ method, path: asked }: { method: string; path: string }) => (method === 'GET' && asked.endsWith(path) ? Response.json(one) : null)

describe('refused by what GitHub answers', () => {
  test('a folder, and another repository, are no file: not to read, to write or to delete', async () => {
    await hub.do('branch', { branch: 'agent/price' })
    const at = (path: string) => ({ repo: SHOP, branch: 'agent/price', path, message: 'x' })
    await hub.refused('read-file', { repo: SHOP, path: 'docs' }, /is a folder/)
    await hub.refused('write-file', { ...at('docs'), text: 'x' }, /is a folder/)
    await hub.refused('delete-file', at('docs'), /is a folder/)
    // https://docs.github.com/en/rest/repos/contents: "If the content is a submodule"
    const link = { type: 'submodule', submodule_git_url: 'https://github.com/acme/tools.git', size: 0, name: 'tools', path: 'vendor/tools', sha: 'a'.repeat(40), html_url: null, download_url: null }
    await hub.between(instead('/contents/vendor/tools', link), async () => {
      await hub.refused('read-file', { repo: SHOP, path: 'vendor/tools' }, /is another repository/)
      await hub.refused('write-file', { ...at('vendor/tools'), text: 'x' }, /is another repository/)
      await hub.refused('delete-file', at('vendor/tools'), /is another repository/)
    })
  })
  // https://docs.github.com/en/repositories/creating-and-managing-repositories/transferring-a-repository: the old name goes on to the new owner
  test('a repository that belongs to somebody else now is not changed under its old name', async () => {
    const there = { nameWithOwner: 'globex/shop', url: 'https://github.com/globex/shop', isArchived: false, defaultBranchRef: { name: 'main' } }
    await hub.between(({ path }) => (path.endsWith('/graphql') ? Response.json({ data: { viewer: { login: 'eddie' }, repository: there } }) : null), async () => {
      hub.asked()
      await hub.refused('make-branch', { repo: SHOP, branch: 'agent/price' }, /^"acme\/shop" belongs to somebody else now: it is called "globex\/shop"/)
      // the one question was answered above, and nothing came after it
      expect(hub.asked()).toEqual([])
    })
  })
  test('an empty repository has no workflow', () => hub.refused('start-workflow', { repo: 'mia/notes', workflow: 'ci.yml' }, /^"mia\/notes" is empty, so there is no workflow in it/))
  test('a pull request from and into an empty repository', () => hub.refused('make-pull-request', { repo: 'mia/notes', from: 'agent/price', title: 'x' }, /^"mia\/notes" is empty/))
  test('a remark without a text, or about no file', async () => {
    for (const [remark, words] of [[{ path: 'src/checkout.ts', text: ' ' }, /The text is empty/], [{ path: ' ', text: 'x' }, /"path"/]] as const) {
      await hub.refused('write-review-comment', { repo: SHOP, pull: 5, line: 1, ...remark }, words)
      await hub.refused('write-review', { repo: SHOP, pull: 5, text: 'x', remarks: [{ line: 1, ...remark }] }, words)
    }
    await hub.refused('write-review', { repo: SHOP, pull: 5, text: ' ' }, /The text is empty/)
  })
  test('a closed pull request is not brought up to date', async () => {
    await hub.do('branch', { branch: 'agent/price' })
    await hub.do('file', { path: 'a.md', text: 'x', branch: 'agent/price' })
    const { pull } = await hub.do('pull', { title: 'Prices', from: 'agent/price' }) as { pull: string }
    await hub.do('file', { path: 'b.md', text: 'x' })
    await hub.do('close', { pull })
    await hub.refused('bring-up-to-date', { repo: SHOP, pull: Number(pull.split('#')[1]) }, /is closed, so there is nothing to bring up to date/)
  })
  test('a file of a release that is larger than a run takes is not fetched', async () => {
    await hub.between(instead('/releases/assets/7', { id: 7, name: 'all.zip', state: 'uploaded', size: 300_000_000, content_type: 'application/zip' }), async () => {
      hub.asked()
      await hub.refused('read-release-file', { repo: SHOP, file: '7' }, /has 287 MB, and a case takes at most 100 MB. Its link is in "read-release"/)
      expect(hub.asked()).toEqual([])
    })
    await hub.between(instead('/actions/artifacts/7', { id: 7, name: 'report', expired: false, size_in_bytes: 300_000_000 }), async () => {
      await hub.refused('read-artifact', { repo: SHOP, artifact: '7' }, /"report" has 287 MB, and a case takes at most 100 MB/)
      expect(hub.asked()).toEqual([])
    })
  })
  test('a file without a word of what was changed is not sent, and none that is larger than a run takes', async () => {
    await hub.do('branch', { branch: 'agent/price' })
    await hub.refused('write-file', { repo: SHOP, branch: 'agent/price', path: 'a.md', text: 'x', message: ' ' }, /say in a few words what was changed/)
    const { files } = filesOf({ all: new Uint8Array(50_000_001) })
    await hub.refused('write-file', { repo: SHOP, branch: 'agent/price', path: 'all.bin', file: 'all', message: 'x' }, /The file has more than 50 MB/, 'bad_input', { files } as never)
  })
})
