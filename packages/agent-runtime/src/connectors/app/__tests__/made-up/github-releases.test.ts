/** Releases of GitHub: reading one with its files, a draft with its text and files, and what a person sees before it goes out. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { AtGithub, filesOf } from './github-world.ts'

const hub = new AtGithub()
const repo = 'acme/tools'
const releases = (): any[] => hub.state().releases[repo]
const release = (number: string) => releases().find((one) => one.release === number)
const draft = async (more: JsonObject = {}): Promise<string> => (await hub.do('release', { tag: 'v1.1.0', title: 'Wide labels', text: 'Labels are wide now.', draft: true, person: 'eddie', ...more })).release
const head = (): string => hub.state().branches[repo].main
const comes = (input: JsonObject, action = 'publish-release') => hub.connector.shows!({ ...hub.call(action, input) } as never)

describe('reading', () => {
  test('the list: the newest first, with drafts only for whoever may write', async () => {
    const number = await draft()
    const all = await hub.done('list-releases', { repo })
    expect(all.map(({ tag, isDraft, files }: any) => [tag, isDraft, files])).toEqual([['v1.1.0', true, 0], ['v1.0.0', false, 1]])
    expect(all[0]).toMatchObject({ release: number, title: 'Wide labels', isPreview: false, from: 'main', by: 'eddie', publishedAt: null })
    expect(await hub.done('list-releases', { repo, state: 'published' })).toHaveLength(1)
    expect((await hub.done('list-releases', { repo, words: 'WIDE v1' }))[0].tag).toBe('v1.1.0')
    expect(await hub.done<unknown>('list-releases', { repo: 'acme/shop' })).toEqual([])
    hub.be('victor')
    expect((await hub.done('list-releases', { repo })).map(({ tag }: any) => tag)).toEqual(['v1.0.0'])
    expect(await hub.tried('read-release', { repo, release: number })).toMatchObject({ code: 'not_found' })
  })
  test('more than one page', async () => {
    for (let n = 0; n < 130; n++) await hub.do('release', { tag: `v2.0.${n}`, draft: true })
    expect(await hub.done('list-releases', { repo }, { limit: 200 })).toHaveLength(131)
    expect((await hub.answered('list-releases', { repo }, { limit: 20 })).output).toHaveLength(20)
  })
  test('one with its text and files, and a file as it is', async () => {
    const [{ release: number }] = await hub.done('list-releases', { repo })
    const one = await hub.done('read-release', { repo, release: number })
    expect(one).toMatchObject({ tag: 'v1.0.0', text: 'It prints labels.', isDraft: false, files: [{ name: 'tools-1.0.0.txt', bytes: 25, type: 'text/plain', downloads: 0 }] })
    const { output, files } = (await hub.answered('read-release-file', { repo, file: one.files[0].file })) as any
    expect(output).toMatchObject({ name: 'tools-1.0.0.txt', bytes: 25 })
    expect(Buffer.from(files[0].bytes).toString()).toBe('The tools, version 1.0.0\n')
    expect((await hub.done('read-release', { repo, release: number })).files[0].downloads).toBe(1)
    expect(await hub.tried('read-release-file', { repo, file: '1' })).toMatchObject({ code: 'not_found' })
    await hub.refused('read-release-file', { repo, file: '../1' }, /number of a file of a release/)
    await hub.refused('read-release', { repo, release: 'v1.0.0' }, /number of a release/)
  })
  test('an upload that has broken off is no file', async () => {
    const number = await draft({ files: { 'half.zip': null, 'whole.txt': 'x' } })
    const { files }: any = await hub.done('read-release', { repo, release: number })
    expect(files.map(({ name }: any) => name)).toEqual(['whole.txt'])
    const { assets: all }: any = await (await hub.direct(`/repos/${repo}/releases/${number}`)).json()
    await hub.refused('read-release-file', { repo, file: String(all[0].id) }, /has broken off/)
  })
})

describe('the text of a release', () => {
  test('from the pull requests that came in since the one before, and nothing over there is another one', async () => {
    const before = hub.everything()
    const notes = await hub.done('write-release-notes', { repo, tag: 'v1.1.0' })
    expect(notes.title).toBe('v1.1.0')
    expect(notes.text).toContain("## What's Changed\n* Wide labels by @mia in https://github.com/acme/tools/pull/1")
    expect(notes.text).toContain('compare/v1.0.0...v1.1.0')
    expect(hub.everything()).toBe(before)
    expect((await hub.done('write-release-notes', { repo, tag: 'v1.1.0', from: 'wide', since: 'v1.0.0' })).text).toContain('Wide labels')
  })
  test('what is not there', async () => {
    expect(await hub.tried('write-release-notes', { repo, tag: 'v1.1.0', since: 'v0.9.0' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('previous_tag') })
    expect(await hub.tried('write-release-notes', { repo, tag: 'v1.1.0', from: 'none' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('target_commitish') })
    await hub.refused('write-release-notes', { repo, tag: 'refs/tags/v1' }, /name of a tag/)
  })
})

describe('a draft', () => {
  test('holds to the commit at which the branch stands, and there is no tag yet', async () => {
    const commit = head()
    const made = await hub.done('make-release', { repo, tag: 'v1.1.0', title: 'Wide labels', text: 'For [Mia](mention:mia).' })
    expect(made).toMatchObject({ repo, tag: 'v1.1.0', commit })
    expect(release(made.release)).toMatchObject({ isDraft: true, target: commit, text: 'For @mia.', by: 'eddie' })
    expect(await hub.done('list-tags', { repo })).toHaveLength(1)
    // the branch goes on, and the release does not
    await hub.do('file', { repository: repo, path: 'new.md', text: 'x' })
    hub.be('olivia')
    await hub.done('publish-release', { repo, release: made.release })
    expect((await hub.done('list-tags', { repo })).find(({ tag }: any) => tag === 'v1.1.0').commit).toBe(commit)
  })
  test('from another branch, a commit or a tag that is there', async () => {
    const wide = hub.state().branches[repo].wide
    expect((await hub.done('make-release', { repo, tag: 'v2', title: 'x', from: 'wide', isPreview: true })).commit).toBe(wide)
    expect((await hub.done('make-release', { repo, tag: 'v3', title: 'x', from: wide })).commit).toBe(wide)
    expect(releases().find(({ tag }) => tag === 'v2').isPreview).toBeTrue()
    // the tag of the first release stands at an older commit
    await hub.refused('make-release', { repo, tag: 'v1.0.0', title: 'x', from: 'main' }, /has the tag "v1\.0\.0" already, and it stands at another commit/)
    await hub.refused('make-release', { repo, tag: 'v1.0.0', title: 'x' }, /is published already: release \d+/)
  })
  test('one for each tag', async () => {
    const number = await draft()
    await hub.refused('make-release', { repo, tag: 'v1.1.0', title: 'x' }, new RegExp(`draft for "v1\\.1\\.0" already: release ${number}`))
  })
  test('a tag with the name of a branch would stand in its place', async () => {
    await hub.refused('make-release', { repo, tag: 'main', title: 'x' }, /has a branch "main"/, 'not_allowed')
    await hub.refused('make-release', { repo, tag: 'wide', title: 'x' }, /has a branch "wide"/, 'not_allowed')
    const number = await draft()
    await hub.refused('change-release', { repo, release: number, tag: 'main' }, /has a branch "main"/, 'not_allowed')
    // a branch that somebody has made since
    await hub.do('branch', { repository: repo, branch: 'v1.1.0' })
    await hub.refused('publish-release', { repo, release: number }, /has a branch "v1\.1\.0"/, 'not_allowed')
  })
  test('what cannot be one', async () => {
    for (const tag of ['a b', 'refs/tags/x', 'x..y', '-x', 'x.lock']) await hub.refused('make-release', { repo, tag, title: 'x' }, /name of a tag/)
    await hub.refused('make-release', { repo, tag: 'v9', title: 'a\nb' }, /one line/)
    await hub.refused('make-release', { repo, tag: 'v9', title: 'x', from: 'none' }, /no branch, tag or commit "none"/)
    await hub.refused('make-release', { repo: 'mia/notes', tag: 'v9', title: 'x' }, /is empty/)
    await hub.do('repository', { repository: repo, archived: true })
    await hub.refused('make-release', { repo, tag: 'v9', title: 'x' }, /archived/)
  })
  test('whoever may not write there', async () => {
    hub.be('victor')
    expect(await hub.tried('make-release', { repo, tag: 'v9', title: 'x' })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    hub.be('eddie')
    await hub.do('rights', { contents: 'read' })
    expect(await hub.tried('make-release', { repo, tag: 'v9', title: 'x' })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(releases()).toHaveLength(1)
  })
  test('an answer that was lost: there is one draft, and it is found', async () => {
    const found = await hub.lost('make-release', { repo, tag: 'v1.1.0', title: 'Wide labels' }, 'POST', '/releases')
    expect(found).toMatchObject({ kind: 'found', times: 1, output: { tag: 'v1.1.0', release: releases().at(-1).release } })
    expect(releases()).toHaveLength(2)
  })
  test('a request that never came is not taken for done', async () => {
    const call = hub.call('make-release', { repo, tag: 'v1.1.0', title: 'x' })
    expect(await hub.connector.findWrite!(call as never)).toMatchObject({ kind: 'not_found' })
  })
})

describe('changing a draft', () => {
  test('only what is named', async () => {
    const number = await draft()
    await hub.done('change-release', { repo, release: number, title: 'Wider labels' })
    expect(release(number)).toMatchObject({ title: 'Wider labels', text: 'Labels are wide now.', isDraft: true, target: 'main' })
    await hub.done('change-release', { repo, release: number, text: '', isPreview: true, tag: 'v1.2.0', from: 'wide' })
    expect(release(number)).toMatchObject({ text: '', isPreview: true, tag: 'v1.2.0', target: hub.state().branches[repo].wide })
    await hub.refused('change-release', { repo, release: number }, /nothing here does/)
    await draft({ tag: 'v5' })
    await hub.refused('change-release', { repo, release: number, tag: 'v5' }, /draft for "v5" already/)
  })
  test('somebody has changed it since it was read', async () => {
    const number = await draft()
    const { version } = (await hub.answered('read-release', { repo, release: number })) as any
    expect(version).toBeString()
    hub.later(5_000)
    await hub.done('change-release', { repo, release: number, title: 'By somebody else' })
    await hub.refused('change-release', { repo, release: number, title: 'x' }, /changed this draft since it was read/, 'version_changed', { expectVersion: version })
  })
  test('what is published stays as others have read it', async () => {
    const [{ release: number }] = releases()
    for (const [action, input] of [['change-release', { title: 'x' }], ['delete-release-draft', {}], ['add-release-file', { text: 'x', name: 'a.txt' }], ['delete-release-file', { file: '1' }], ['publish-release', {}]] as const) await hub.refused(action, { repo, release: number, ...input }, /is published, and others may have read or installed it/, 'not_allowed')
  })
  test('somebody publishes it between our look and our change: it stays published', async () => {
    const number = await draft()
    await hub.between(async ({ method }) => { if (method === 'PATCH') await hub.do('release', { publish: number }); return null }, async () => { await hub.tried('change-release', { repo, release: number, title: 'x' }) })
    expect(release(number).isDraft).toBeFalse()
  })
  test('an answer that was lost', async () => {
    const number = await draft()
    expect(await hub.lost('change-release', { repo, release: number, text: 'New', from: 'wide' }, 'PATCH')).toMatchObject({ kind: 'found' })
    expect(await hub.lost('delete-release-draft', { repo, release: number }, 'DELETE')).toMatchObject({ kind: 'found' })
    expect(release(number)).toBeUndefined()
  })
  test('one of a colleague is not deleted', async () => {
    await hub.refused('delete-release-draft', { repo, release: await draft({ person: 'mia' }) }, /"mia" has made this draft/, 'not_allowed')
  })
})

describe('its files', () => {
  const zip = new Uint8Array(3_000).map((_, n) => (n * 7) % 256)
  test('a file of the case, and a text', async () => {
    const number = await draft()
    const added = await hub.answered('add-release-file', { repo, release: number, file: 'tools 1.1 (wide).zip', title: 'All of it' }, filesOf({ 'tools 1.1 (wide).zip': zip }))
    expect(added.output).toMatchObject({ name: 'tools.1.1.wide.zip', bytes: 3_000 })
    expect(added.notes!.join()).toContain('GitHub has called the file "tools.1.1.wide.zip"')
    await hub.done('add-release-file', { repo, release: number, text: 'ä\n', name: 'sums.txt' })
    const { files } = await hub.done('read-release', { repo, release: number })
    expect(files.map(({ name, title, bytes }: any) => [name, title, bytes])).toEqual([['tools.1.1.wide.zip', 'All of it', 3_000], ['sums.txt', null, 3]])
    const read = (await hub.answered('read-release-file', { repo, file: files[0].file })) as any
    expect(Buffer.from(read.files[0].bytes).equals(Buffer.from(zip))).toBeTrue()
    await hub.done('delete-release-file', { repo, release: number, file: files[0].file })
    expect(release(number).files).toEqual(['sums.txt'])
    await hub.refused('delete-release-file', { repo, release: number, file: files[0].file }, /has no file/)
  })
  test('the same name twice, nothing in it, no name, a key in it', async () => {
    const number = await draft({ files: { 'tools.wide.zip': 'x' } })
    await hub.refused('add-release-file', { repo, release: number, text: 'x', name: 'tools wide.zip' }, /has a file "tools\.wide\.zip" already/)
    await hub.refused('add-release-file', { repo, release: number, text: '', name: 'a.txt' }, /is empty/)
    await hub.refused('add-release-file', { repo, release: number, text: 'x' }, /name of a file/)
    await hub.refused('add-release-file', { repo, release: number, text: 'x', name: '../a' }, /name of a file/)
    await hub.refused('add-release-file', { repo, release: number, name: 'a' }, /one of the two/)
    await hub.refused('add-release-file', { repo, release: number, text: `a\nghp_${'a1B2'.repeat(9)}\n`, name: 'a.txt' }, /In line 2 of "a\.txt" stands a key/)
  })
  test('what is left of an upload that broke off makes room', async () => {
    const number = await draft({ files: { 'tools.zip': null } })
    await hub.done('add-release-file', { repo, release: number, file: 'tools.zip' }, filesOf({ 'tools.zip': zip }))
    expect(release(number).files).toEqual(['tools.zip'])
  })
  test('an answer that was lost: the file is there once', async () => {
    const number = await draft()
    expect(await hub.lost('add-release-file', { repo, release: number, text: 'x', name: 'my sums.txt' }, 'POST', '/assets')).toMatchObject({ kind: 'found', output: { name: 'my.sums.txt', bytes: 1 } })
    expect(release(number).files).toEqual(['my.sums.txt'])
    // another file with this name is not ours
    const other = await draft({ tag: 'v7', files: { 'a.txt': 'other' } })
    expect(await hub.connector.findWrite!(hub.call('add-release-file', { repo, release: other, text: 'x', name: 'a.txt' }) as never)).toMatchObject({ kind: 'not_found' })
  })
})

describe('publishing', () => {
  test('a person sees the text, each file with its sum, the tag, its commit and who can see it', async () => {
    const number = await draft({ files: { 'tools.txt': 'The tools\n' } })
    const shown = (await comes({ repo, release: number })) as any
    expect(shown).toMatchObject({
      kind: 'done', output: {
        parts: [{ to: repo, title: 'Wide labels', text: 'Labels are wide now.' }, { title: 'tools.txt', text: expect.stringMatching(/^10 bytes, sha256:[0-9a-f]{64}$/) }],
        facts: [{ kind: 'makes', value: 'Tag v1.1.0' }, { kind: 'belongs_to', value: head() }, { kind: 'seen_by', value: repo }],
      },
    })
    // the same question gives the same answer, and another file another one
    expect(await comes({ repo, release: number })).toEqual(shown)
    await hub.done('add-release-file', { repo, release: number, text: 'x', name: 'b.txt' })
    expect(((await comes({ repo, release: number })) as any).output.parts).toHaveLength(3)
  })
  test('it asks a person first, because everybody can see it', () => {
    expect(hub.connector.asksFirst!({ operation: { app: 'github', action: 'publish-release', version: '1' }, input: { repo, release: '1' } })).toEqual(['public'])
    expect(hub.connector.asksFirst!({ operation: { app: 'github', action: 'delete-release-draft', version: '1' }, input: { repo, release: '1' } })).toEqual(['deletes'])
    expect(hub.connector.asksFirst!({ operation: { app: 'github', action: 'make-release', version: '1' }, input: { repo, tag: 'v2', title: 'x' } })).toEqual([])
  })
  test('goes out with everything, once', async () => {
    const number = await draft({ files: { 'tools.txt': 'x' } })
    const out = await hub.done('publish-release', { repo, release: number, isLatest: true })
    expect(out).toMatchObject({ repo, release: number, tag: 'v1.1.0', link: 'https://github.com/acme/tools/releases/tag/v1.1.0' })
    expect(release(number)).toMatchObject({ isDraft: false, isLatest: true, files: ['tools.txt'] })
    expect((await hub.done('list-releases', { repo, words: 'v1.1.0' }))[0].publishedAt).toBeString()
    await hub.refused('publish-release', { repo, release: number }, /is published/, 'not_allowed')
  })
  test('a preview is never the latest one, and half a file does not go out', async () => {
    await hub.refused('publish-release', { repo, release: await draft({ preview: true }), isLatest: true }, /preview is never the latest/)
    const number = await draft({ tag: 'v8', files: { 'half.zip': null } })
    await hub.refused('publish-release', { repo, release: number }, /upload of "half\.zip" has broken off/)
  })
  test('an answer that was lost', async () => {
    const number = await draft()
    expect(await hub.lost('publish-release', { repo, release: number }, 'PATCH')).toMatchObject({ kind: 'found', output: { tag: 'v1.1.0' } })
    expect(hub.state().changes.filter(({ said }: any) => said.startsWith('published'))).toHaveLength(2)
  })
})
