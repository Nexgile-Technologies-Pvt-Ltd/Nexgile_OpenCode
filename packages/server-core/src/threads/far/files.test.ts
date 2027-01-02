/** MCH-2: what a thread made on its own machine, found there and placed in the workspace. Both stores are real, on two folders. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { basename, dirname, join, resolve } from 'path'
import { createArtifact, listArtifactVersions, readArtifactConfig, readArtifactVersion, updateArtifact } from '@nexgile/shared/artifacts/store'
import { addProjectLibraryFiles, createProject, getProjectAssetsPath, listProjectLibrary, replaceProjectLibraryItem } from '@nexgile/shared/projects'
import { getSessionFilePath, getSessionPath } from '@nexgile/shared/sessions'
import { filesChanged, inside, placeFiles, stampsOf, type FilePlaces } from './files'
import { writePack } from './pack'
import { tryFilmsPath } from '../work-item-events'
import type { FarFile } from './protocol'

const CHAT = '261231-fair-oak'
let dir: string
let there: FilePlaces
let here: FilePlaces
const placesIn = (name: string): FilePlaces => {
  const workspaceRoot = join(dir, name, 'root')
  mkdirSync(workspaceRoot, { recursive: true })
  return { workspaceRoot, slug: createProject(workspaceRoot, { name: 'Shop' }).slug, browserFolder: join(dir, name, 'browser'), threadId: 'thr_1' }
}
const put = (file: string, text: string) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  return file
}
/** What is new there, sent and placed here. */
const send = async (known: Record<string, string> = {}, isItsChat: (chat: string) => boolean = chat => chat === CHAT) => {
  const { entries, stamps } = filesChanged(there, [CHAT], known)
  const pack = await writePack(join(dir, 'a.pack'), entries)
  return { stamps: { ...known, ...stamps }, sent: entries.map(entry => entry.head), ...await placeFiles(pack.file, here, join(dir, 'scratch'), isItsChat, async () => {}) }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'far-files-'))
  there = placesIn('there')
  here = placesIn('here')
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('the files of a thread elsewhere', () => {
  it('come once, from the folders of its chats, its browser and its film, but never the chat itself', async () => {
    const chat = getSessionPath(there.workspaceRoot, CHAT)
    put(join(chat, 'attachments/a.png'), 'png')
    put(getSessionFilePath(there.workspaceRoot, CHAT), 'the chat')
    put(join(chat, 'data/half.txt.tmp'), 'half')
    put(join(there.browserFolder, CHAT, 'shots/1.webp'), 'shot')
    put(join(there.browserFolder, 'another-chat/2.webp'), 'not its own')
    put(join(tryFilmsPath(there.workspaceRoot, there.slug, 'thr_1'), 'try.webm'), 'film')
    const first = await send()
    expect(first.files).toBe(3)
    expect(readFileSync(join(getSessionPath(here.workspaceRoot, CHAT), 'attachments/a.png'), 'utf-8')).toBe('png')
    expect(readFileSync(join(here.browserFolder, CHAT, 'shots/1.webp'), 'utf-8')).toBe('shot')
    expect(readFileSync(join(tryFilmsPath(here.workspaceRoot, here.slug, 'thr_1'), 'try.webm'), 'utf-8')).toBe('film')
    expect(existsSync(getSessionFilePath(here.workspaceRoot, CHAT))).toBe(false)
    expect((await send(first.stamps)).sent).toEqual([])
    // One that changed comes again, one that came with the thread never did
    const file = join(chat, 'attachments/a.png')
    writeFileSync(file, 'new')
    utimesSync(file, new Date(), new Date(Date.now() + 5_000))
    expect((await send(first.stamps)).sent).toEqual([{ place: 'chat', chat: CHAT, path: 'attachments/a.png' }])
    expect(filesChanged(there, [CHAT], stampsOf(there, [CHAT])).entries).toEqual([])
  })

  it('go nowhere else: not into another chat, not over the chat, not out of their folder', async () => {
    const chatFile = basename(getSessionFilePath('/', CHAT))
    const heads: FarFile[] = [
      { place: 'chat', chat: '261231-other-chat', path: 'x' }, ...['', './', 'x/../'].map((before): FarFile => ({ place: 'chat', chat: CHAT, path: `${before}${chatFile}` })), { place: 'chat', chat: CHAT, path: chatFile.toUpperCase() }, { place: 'chat', chat: CHAT, path: `${chatFile}.tmp` },
      { place: 'browser', chat: '261231-other-chat', path: 'x' }, { place: 'artifact', artifact: '../../x', path: 'artifact.json' },
    ]
    const pack = await writePack(join(dir, 'a.pack'), heads.map(head => ({ head, text: 'x' })))
    expect((await placeFiles(pack.file, here, join(dir, 'scratch'), chat => chat === CHAT, async () => {})).artifacts).toEqual([])
    expect([existsSync(getSessionPath(here.workspaceRoot, '261231-other-chat')), existsSync(getSessionPath(here.workspaceRoot, CHAT)), existsSync(here.browserFolder)]).toEqual([false, false, false])
    for (const path of ['../../../out', '/etc/out', '', 'a\0b']) {
      const bad = await writePack(join(dir, 'bad.pack'), [{ head: { place: 'chat', chat: CHAT, path }, text: 'x' }])
      await expect(placeFiles(bad.file, here, join(dir, 'scratch'), () => true, async () => {})).rejects.toThrow('not in its folder')
    }
    expect(inside('/a/b', 'c/../d')).toBe(resolve('/a/b/d'))
    expect(existsSync(join(dir, 'scratch'))).toBe(false)
  })

  it('an artifact that both went on with keeps the versions of both', async () => {
    const { config: artifact } = await createArtifact(there.workspaceRoot, { name: 'Shop plan', type: 'doc', icon: 'chart', description: 'What the shop will be.', content: 'one', provenance: { createdBy: 'agent', sessionId: CHAT, turnId: 'turn-1' }, owner: { kind: 'user' } } as unknown as Parameters<typeof createArtifact>[1])
    const first = await send()
    expect(first.artifacts).toEqual([artifact.id])
    expect((await readArtifactVersion(here.workspaceRoot, artifact.id)).content).toBe('one')
    // The same message writes it once more: it is still the first version
    await updateArtifact(there.workspaceRoot, artifact.id, { content: 'one, better', author: 'agent', base: 1, sessionId: CHAT, turnId: 'turn-1', fold: true })
    const better = await send(first.stamps)
    expect((await listArtifactVersions(here.workspaceRoot, artifact.id)).length).toBe(1)
    expect((await readArtifactVersion(here.workspaceRoot, artifact.id)).content).toBe('one, better')
    // A person here, and the thread there, each write a second version
    const update = (root: string, content: string) => updateArtifact(root, artifact.id, { content, author: 'agent', base: 1 })
    await update(here.workspaceRoot, 'two, by hand')
    await update(there.workspaceRoot, 'two, by the thread')
    const second = await send(better.stamps)
    expect(second.artifacts).toEqual([artifact.id])
    const versions = await listArtifactVersions(here.workspaceRoot, artifact.id)
    expect(versions.map(version => version.n).sort()).toEqual([1, 2, 3])
    const contents = await Promise.all([1, 2, 3].map(async n => (await readArtifactVersion(here.workspaceRoot, artifact.id, n)).content))
    expect(contents).toEqual(['one, better', 'two, by hand', 'two, by the thread'])
    expect((await readArtifactConfig(here.workspaceRoot, artifact.id)).currentVersion).toBe(3)
    // The same again changes nothing
    const pack = filesChanged(there, [CHAT], better.stamps)
    await placeFiles((await writePack(join(dir, 'a.pack'), pack.entries)).file, here, join(dir, 'scratch'), () => true, async () => {})
    expect((await listArtifactVersions(here.workspaceRoot, artifact.id)).length).toBe(3)
  })

  it('a file of the Library keeps its id, gets a free name, and its versions follow those that are here', async () => {
    const source = put(join(dir, 'report.txt'), 'one')
    addProjectLibraryFiles(here.workspaceRoot, here.slug, [put(join(dir, 'mine/report.txt'), 'mine')])
    addProjectLibraryFiles(there.workspaceRoot, there.slug, [source])
    const [item] = listProjectLibrary(there.workspaceRoot, there.slug)
    const first = await send()
    expect(first.hasLibrary).toBe(true)
    const names = () => listProjectLibrary(here.workspaceRoot, here.slug).map(entry => entry.name).sort()
    expect(names().length).toBe(2)
    const known = listProjectLibrary(here.workspaceRoot, here.slug).find(entry => entry.id === item!.id)!
    expect(readFileSync(join(getProjectAssetsPath(here.workspaceRoot, here.slug), known.name), 'utf-8')).toBe('one')
    writeFileSync(source, 'two')
    utimesSync(source, new Date(), new Date(Date.now() + 5_000))
    replaceProjectLibraryItem(there.workspaceRoot, there.slug, item!.id)
    await send(first.stamps)
    expect(names().length).toBe(2)
    expect(readFileSync(join(getProjectAssetsPath(here.workspaceRoot, here.slug), known.name), 'utf-8')).toBe('two')
  })
})
