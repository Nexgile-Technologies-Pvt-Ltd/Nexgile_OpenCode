/** EAS-4: the line of files that are being added, against a server in memory that breaks where the test says so. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { KNOWLEDGE_FILES_AT_ONCE, KNOWLEDGE_IMAGE_MAX_BYTES } from '@nexgile/platform-client'
import { madeUpPhoto } from '@nexgile/shared/utils/photo-testing'
import { SignedPutError } from '../../../host/files/signed-request'
import { AddLine, sentPercent, type AddEntry, type AddOptions } from '../adding/line'
import { countsOf } from '../adding/entry-words'
import { AddingServer, knowledgeFile, large, many, offline, ORG, pick, PROJECT, refusal, until } from './fixtures/adding-server'
import type { Picked } from '../adding/pick'

const HEIC = readFileSync(join(import.meta.dir, '../../../../../../packages/text-recognition/src/__tests__/fixtures/photo.heic'))
const INTO = { projectId: PROJECT, folderId: null }
const setup = (server = new AddingServer()) => {
  const line = new AddLine(server.client as never, ORG, server.deps)
  const add = (files: readonly Picked[], options: Partial<AddOptions> = {}) => line.add(files, INTO, { recordings: false, ...options })
  const states = () => line.snapshot().entries.map((e) => `${e.name} ${e.state}`)
  const count = (state: AddEntry['state']) => line.snapshot().entries.filter((e) => e.state === state).length
  return { server, line, add, states, count, entry: (name: string) => line.snapshot().entries.find((e) => e.name === name)! }
}

describe('the photo of a telephone', () => {
  test('goes without the place where it was taken; its line says what goes', async () => {
    const { server, line, add, count } = setup()
    const photo = await madeUpPhoto({ tells: true })
    add([{ file: new File([photo], 'IMG_1.JPG', { type: 'image/jpeg' }), path: null }])
    await until(() => count('sent') === 1, 'sent')
    expect(server.here).toEqual(['IMG_1.JPG'])
    expect(line.snapshot().entries[0]!.size).toBeLessThan(photo.length)
  })

  test('that is too large and cannot be made smaller is refused like any other picture, before the server is asked', async () => {
    const { server, add, entry } = setup()
    add([{ file: new File([new Uint8Array(KNOWLEDGE_IMAGE_MAX_BYTES + 1)], 'huge.png', { type: 'image/png' }), path: null }])
    await until(() => entry('huge.png')?.state === 'refused', 'refused')
    expect(entry('huge.png').problem?.key).toBe('specs.knowledge.pick.imageSize')
    expect(server.asked).toEqual([])
  })

  test('of an iPhone that cannot be opened stays in the list and says what helps; the others go', async () => {
    const { server, add, count, entry } = setup()
    add([{ file: new File([HEIC], 'IMG_2.HEIC'), path: null }, ...many(1)])
    await until(() => count('sent') === 1 && count('failed') === 1, 'one sent')
    expect(server.here).toEqual(['file 001.md'])
    expect(entry('IMG_2.HEIC').problem).toEqual({ key: 'specs.project.errors.photoUnreadable' })
  })
})

describe('a hundred files', () => {
  test('all of them arrive, four at a time, with their folders, in requests of a few', async () => {
    const { server, line, add, count } = setup()
    const files = [...many(40), ...many(40, ['Old', 'Rules']), ...many(20, ['Old', 'Forms'])]
    add(files)
    await until(() => count('sent') === 100, 'all sent')
    expect(server.here).toHaveLength(100)
    expect(new Set(server.here).size).toBe(100)
    expect(server.here).toContain('Old/Rules/file 040.md')
    expect(server.most.puts).toBe(4)
    expect(server.asked.filter((id) => id.endsWith('.checkFiles'))).toHaveLength(1)
    expect(server.asked.filter((id) => id.endsWith('.upload')).length).toBeLessThanOrEqual(20)
    // the server has a limit for each person: files that arrived together are finished together
    expect(server.asked.filter((id) => id === 'objects.completeMany').length).toBeLessThanOrEqual(30)
    expect(line.isUnsent()).toBe(false)
  })

  test('more of them can join while others are on their way, also in another folder', async () => {
    const { server, line, add, count } = setup()
    add(many(30, ['A']))
    await until(() => count('sending') > 0)
    line.add(many(30, ['B']), { projectId: PROJECT, folderId: 'folder-2' }, { recordings: false })
    add(many(30, ['C']))
    await until(() => count('sent') === 90, 'all sent')
    expect(server.here).toHaveLength(90)
    expect(line.snapshot().entries.map((e) => e.path![0])).toEqual([...Array(30).fill('A'), ...Array(30).fill('B'), ...Array(30).fill('C')])
  })

  test('101 files: the person says once whether the first hundred go, and the rest can follow', async () => {
    const { server, line, add, count } = setup()
    add(many(101))
    await until(() => line.snapshot().question !== null)
    expect(line.snapshot().question).toEqual({ kind: 'many', chosen: 101, most: KNOWLEDGE_FILES_AT_ONCE })
    expect(server.asked).toEqual([])
    line.answerQuestion(true)
    await until(() => count('sent') === 100)
    expect(line.snapshot().later).toBe(1)
    expect(line.isOver()).toBe(false)
    line.addRest()
    await until(() => count('sent') === 101)
    expect(line.snapshot().later).toBe(0)
    expect(server.here).toHaveLength(101)
  })

  test('a folder with 3,000 files: "no" adds none of them; "yes" goes on a hundred at a time', async () => {
    const { server, line, add, count } = setup()
    add(many(3_000))
    await until(() => line.snapshot().question !== null)
    line.answerQuestion(false)
    await until(() => line.snapshot().question === null)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect([line.snapshot().entries.length, line.snapshot().later, server.asked]).toEqual([0, 0, []])
    add(many(3_000))
    await until(() => line.snapshot().question !== null)
    line.answerQuestion(true)
    await until(() => count('sent') === 100)
    expect(line.snapshot().later).toBe(2_900)
    line.addRest()
    // the rest is known to be too much: it is not asked about again
    await until(() => count('sent') === 200)
    expect(line.snapshot().later).toBe(2_800)
    line.dropRest()
    expect(line.snapshot().later).toBe(0)
  })

  test('room for 60 of 80: asked once, and the first 60 go or none', async () => {
    const server = new AddingServer()
    server.room = 60
    const { line, add, count } = setup(server)
    add(many(80))
    await until(() => line.snapshot().question !== null)
    expect(line.snapshot().question).toEqual({ kind: 'room', wanted: 80, fits: 60, most: 60 })
    line.answerQuestion(true)
    await until(() => count('sent') === 60)
    expect(line.snapshot().entries).toHaveLength(60)
    expect(server.here).toHaveLength(60)
    expect(server.here.at(-1)).toBe('file 060.md')
  })

  test('somebody else took the room meanwhile: it is asked about again, and what was sent stays', async () => {
    const server = new AddingServer()
    const { line, add, count } = setup(server)
    server.after = (what) => {
      if (what.endsWith('.checkFiles')) server.room = Math.min(server.room, 20)
    }
    add(many(50))
    await until(() => line.snapshot().question !== null)
    expect(line.snapshot().question).toMatchObject({ kind: 'room' })
    line.answerQuestion(true)
    await until(() => count('sent') === 20 && !line.isUnsent())
    expect(server.here).toHaveLength(20)
    expect(line.snapshot().question).toBeNull()
  })
})

describe('what the server is asked', () => {
  const uploads = (server: AddingServer) => server.requests.filter(({ id }) => id.endsWith('.upload'))
  test('names each file with its type, its size, its fingerprint and its folders, and the folder that it goes in; each question has its own key', async () => {
    const { server, line, count } = setup()
    line.add([{ file: { ...pick(' notes.md ').file, words: 'n' } as never, path: null }], { projectId: PROJECT, folderId: 'f-1' }, { recordings: false })
    line.add([{ file: { ...pick('b.pdf', null, 'b').file, type: 'application/pdf' }, path: ['Old', 'Rules'] }], { projectId: null, folderId: null }, { recordings: false })
    await until(() => count('sent') === 2)
    const [first, second] = uploads(server)
    expect(first).toMatchObject({ id: 'specs.knowledge.project.upload', params: { orgId: ORG, projectId: PROJECT }, body: { files: [{ name: 'notes.md', contentType: 'text/markdown', sizeBytes: 10, sha256: 'n' }], folderId: 'f-1', onlyChanged: true } })
    expect(first!.body.files[0]).not.toHaveProperty('folderPath')
    expect(second).toMatchObject({ id: 'specs.knowledge.org.upload', params: { orgId: ORG }, body: { files: [{ name: 'b.pdf', contentType: 'application/pdf', sizeBytes: 1, sha256: 'b', folderPath: ['Old', 'Rules'] }] } })
    expect(second!.body).not.toHaveProperty('folderId')
    expect(new Set(uploads(server).map(({ key }) => key)).size).toBe(2)
  })

  test('at most eight files in one question, and fewer when they are large: the address of the last one is still good when its turn comes', async () => {
    const { server, add, count } = setup()
    const sized = (mb: number[]) => mb.map((n, i) => ({ file: { ...pick(`${i}.md`).file, size: n * 1024 * 1024 }, path: null }))
    add(sized([...Array(20).fill(1), 48, 48, 1, 1]))
    await until(() => count('sent') === 24)
    const groups = uploads(server).map(({ body }) => body.files.map((f) => f.sizeBytes / 1024 / 1024))
    expect(Math.max(...groups.map((g) => g.length))).toBe(8)
    for (const group of groups) expect(group.slice(0, -1).reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(50)
  })

  test('DRD-14: a recording goes with the word that everyone agreed, and never without it', async () => {
    const { server, add, count, entry } = setup()
    add([pick('talk.mp3'), pick('a.md')], { recordings: true })
    await until(() => count('sent') === 1)
    expect(entry('talk.mp3').refused).toEqual({ for: 'type' })
    expect(server.requests.some(({ body }) => body?.files?.some((f) => f.name === 'talk.mp3'))).toBe(false)
    add([pick('talk.mp3'), pick('b.md')], { recordings: true, recordingsAgreed: true })
    await until(() => count('sent') === 3)
    expect(uploads(server).at(-1)!.body.files).toEqual([
      { name: 'talk.mp3', contentType: 'audio/mpeg', sizeBytes: 8, sha256: 'talk.mp3', recordingAgreed: true },
      { name: 'b.md', contentType: 'text/markdown', sizeBytes: 4, sha256: 'b.md' },
    ] as never)
  })
})

describe('what is here already', () => {
  test('is not sent again, in a list that says so; a click adds it all the same', async () => {
    const { server, line, add, count, entry } = setup()
    server.put('one.md', 'two.md')
    add([pick('one.md'), pick('copy.md', null, 'two.md'), pick('new.md')])
    await until(() => count('sent') === 1 && !line.isUnsent())
    expect(server.puts).toEqual(['new.md'])
    expect(entry('copy.md').sameAs).toEqual({ fileId: 'f2', name: 'two.md' })
    line.addAnyway()
    await until(() => !line.isUnsent() && count('same') === 0)
    // the one of the same name has nothing to send; the copy is a file of its own now
    expect(server.puts).toEqual(['new.md', 'copy.md'])
    expect(server.here.toSorted()).toEqual(['copy.md', 'new.md', 'one.md', 'two.md'])
  })

  test('files that go with somebody\'s own words go in any case', async () => {
    const { server, line, add, count } = setup()
    server.put('one.md')
    add([pick('copy.md', null, 'one.md')], { isAnyway: true })
    await until(() => count('sent') === 1 && !line.isUnsent())
    expect(server.puts).toEqual(['copy.md'])
  })

  test('the next version of a file says so, and two of one name follow each other', async () => {
    const { server, line, add, count, entry } = setup()
    server.put('plan.md')
    add([pick('plan.md', null, 'newer'), pick('twice.md', null, 'first'), pick('twice.md', null, 'second')])
    await until(() => count('sent') === 3 && !line.isUnsent())
    expect(entry('plan.md').isUpdate).toBe(true)
    expect(server.find('twice.md').versions.map((v) => v.sha256)).toEqual(['first', 'second'])
    expect(server.here).toHaveLength(2)
  })
})

describe('what cannot be added', () => {
  test('is told with its reason, each file by itself, and holds up nothing', async () => {
    const { server, line, add, count, entry } = setup()
    server.maxBytes = 1000
    add([{ file: { ...pick('setup.exe').file, type: 'application/x-msdownload' }, path: null }, { file: { ...pick('empty.md').file, size: 0 }, path: null }, pick('good.md'), { file: { ...pick('film.pdf').file, size: 30 * 1024 * 1024 }, path: null }, { file: { ...pick('large.csv').file, size: 1001 }, path: null }])
    await until(() => count('sent') === 1 && !line.isUnsent())
    expect(entry('setup.exe').refused).toEqual({ for: 'type' })
    expect(entry('empty.md').refused).toEqual({ for: 'empty' })
    expect(entry('film.pdf').refused).toEqual({ for: 'size', maxBytes: 1000 })
    expect(entry('large.csv').refused).toEqual({ for: 'size', maxBytes: 1000 })
    expect(server.puts).toEqual(['good.md'])
  })

  test('a very large file is refused before its content is read', async () => {
    const server = new AddingServer()
    server.maxBytes = 1000
    const read: string[] = []
    const line = new AddLine(server.client as never, ORG, { ...server.deps, hash: async (file) => (read.push((file as unknown as { name: string }).name), server.deps.hash!(file)) })
    line.add([{ file: { ...pick('film.pdf').file, size: 2 * 1024 ** 3 }, path: null }, pick('a.md')], INTO, { recordings: false })
    await until(() => line.snapshot().entries.some((e) => e.state === 'sent'))
    expect(read).toEqual(['a.md'])
  })

  test('one that the platform refuses for something else leaves the group, and the others go', async () => {
    const { server, line, add, count, entry } = setup()
    server.before = (what) => {
      const last = line.snapshot().entries.find((e) => e.name === 'taken.md')!
      if (what.endsWith('.upload') && last.state === 'sending') throw refusal('name_taken', 409, { file: line.snapshot().entries.filter((e) => e.state === 'sending').findIndex((e) => e.name === 'taken.md') })
    }
    add([pick('a.md'), pick('taken.md'), pick('b.md')])
    await until(() => count('sent') === 2)
    expect(entry('taken.md').refused).toEqual({ for: 'platform' })
    expect(entry('taken.md').problem?.key).toBeString()
  })

  test('a file that was taken away since it was chosen says so, and the others go', async () => {
    const server = new AddingServer()
    const line = new AddLine(server.client as never, ORG, { ...server.deps, hash: async (file) => ((file as unknown as { name: string }).name === 'gone.md' ? Promise.reject(new Error('NotReadableError')) : server.deps.hash!(file)) })
    line.add([pick('gone.md'), pick('a.md')], INTO, { recordings: false })
    await until(() => line.snapshot().entries.some((e) => e.state === 'sent'))
    expect(line.snapshot().entries[0]).toMatchObject({ state: 'failed', problem: { key: 'specs.knowledge.adding.unreadable' } })
  })

  test('nothing can be added here any more: everything that waits says so, and nothing is asked again and again', async () => {
    const { server, line, add, count } = setup()
    server.before = (what) => {
      if (what.endsWith('.upload')) throw refusal('forbidden', 403)
    }
    add(many(30))
    await until(() => count('failed') === 30)
    expect(server.asked.filter((id) => id.endsWith('.upload'))).toHaveLength(1)
    expect(line.snapshot().entries[29]!.problem?.key).toBe('specs.knowledge.adding.shut')
  })
})

describe('the line breaks', () => {
  test('it waits, says that it waits, and goes on where it was; nothing is there twice', async () => {
    const { server, line, add, count } = setup()
    let isAway = false
    server.before = () => {
      if (isAway) throw offline()
    }
    add(many(60))
    await until(() => count('sent') >= 10)
    isAway = true
    await until(() => line.snapshot().pause === 'away')
    const sent = count('sent')
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(count('failed')).toBe(0)
    expect(count('sent')).toBe(sent)
    expect(line.isUnsent()).toBe(true)
    isAway = false
    await until(() => count('sent') === 60, 'the rest')
    expect(line.snapshot().pause).toBeNull()
    expect(new Set(server.here).size).toBe(60)
    expect(server.stored).toHaveLength(60)
  })

  test('files that are chosen while the server is away stand in the list at once, and go with the others', async () => {
    const { server, line, add, count } = setup()
    let isAway = true
    server.before = () => {
      if (isAway) throw offline()
    }
    add([pick('Ann.md')])
    await until(() => line.snapshot().pause === 'away')
    add([pick('Cy.md'), pick('setup.exe')])
    await until(() => line.snapshot().entries.length === 3)
    expect(line.unsentCount()).toBe(2)
    isAway = false
    await until(() => count('sent') === 2)
    expect(server.here).toEqual(['Ann.md', 'Cy.md'])
  })

  test('two picks that both need an answer: one question after the other', async () => {
    const { server, line, add, count } = setup()
    server.room = 3
    add(many(5, ['A']))
    await until(() => line.snapshot().question?.kind === 'room')
    add(many(101, ['B']))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(line.snapshot().question?.kind).toBe('room')
    line.answerQuestion(true)
    await until(() => line.snapshot().question?.kind === 'many')
    line.answerQuestion(false)
    await until(() => count('sent') === 3)
    expect(server.here).toEqual(['A/file 001.md', 'A/file 002.md', 'A/file 003.md'])
    expect(line.unsentCount()).toBe(0)
  })

  test('one request that got lost is no news', async () => {
    const { server, line, add, count } = setup()
    const pauses = new Set<unknown>()
    line.subscribe(() => pauses.add(line.snapshot().pause))
    let [put, call] = [0, 0]
    server.before = (what) => {
      if (what === 'put' && put++ === 7) throw new SignedPutError(0)
      if (what.endsWith('.upload') && call++ === 2) throw offline()
    }
    add(many(60))
    await until(() => count('sent') === 60)
    expect([...pauses]).toEqual([null])
  })

  test('the storage takes nothing while the server answers: it says so all the time, and asks more and more rarely', async () => {
    const { server, line, add, count } = setup()
    let isAway = true
    server.before = (what) => {
      if (what === 'put' && isAway) throw new SignedPutError(503)
    }
    add(many(12))
    await until(() => line.snapshot().pause === 'away')
    const pauses = new Set<unknown>()
    const end = line.subscribe(() => pauses.add(line.snapshot().pause))
    const before = server.asked.length
    await new Promise((resolve) => setTimeout(resolve, 60))
    end()
    expect([...pauses]).toEqual(['away'])
    // at most every 4 ms here
    expect(server.asked.length - before).toBeLessThan(40)
    isAway = false
    await until(() => count('sent') === 12)
    expect(line.snapshot().pause).toBeNull()
    expect(server.stored).toHaveLength(12)
  })

  test('whoever leaves out what the storage did not take is not told of it any more', async () => {
    const { server, line, add } = setup()
    server.before = (what) => {
      if (what === 'put') throw new SignedPutError(0)
    }
    add(many(2))
    await until(() => line.snapshot().pause === 'away')
    line.leaveOut(line.snapshot().entries.map((e) => e.id))
    await until(() => line.snapshot().pause === null)
  })

  test('all are sent, and the network goes while they are read: it says that it does not know how far they are', async () => {
    const { server, line, add, count } = setup()
    line.subscribe(() => {})
    add(many(5))
    await until(() => count('sent') === 5)
    let isAway = true
    server.before = () => {
      if (isAway) throw offline()
    }
    await until(() => line.snapshot().pause === 'away')
    isAway = false
    line.tryNow()
    await until(() => line.snapshot().pause === null)
    for (const { file } of server.stored) file.status = 'ready'
    await until(() => line.isOver())
  })

  test('a file that is left out does not come back with an answer that was on its way', async () => {
    const { server, line, add, count, entry } = setup()
    const names = new Set<string>()
    add([pick('stays.md'), pick('broken.pdf')])
    await until(() => count('sent') === 2)
    server.becomes('broken.pdf', { status: 'failed', failedReason: 'convert_error' })
    await until(() => entry('broken.pdf').file?.status === 'failed')
    let isLeftOut = false
    server.after = (what) => {
      if (!what.endsWith('.added') || isLeftOut) return
      isLeftOut = true
      line.leaveOut([entry('broken.pdf').id])
      line.subscribe(() => line.snapshot().entries.forEach((e) => names.add(e.name)))
    }
    await until(() => isLeftOut && server.stored.length === 1)
    server.becomes('stays.md', { status: 'ready' })
    await until(() => line.isOver())
    expect([...names]).toEqual(['stays.md'])
  })

  test('a limit is waited for as long as the server says', async () => {
    const { server, line, add, count } = setup()
    let refused = 0
    server.before = (what) => {
      if (what === 'objects.completeMany' && refused++ === 0) throw Object.assign(refusal('rate_limited', 429), { retryAfterSeconds: 0.01 })
    }
    add(many(3))
    await until(() => line.snapshot().pause === 'away')
    line.tryNow()
    await until(() => count('sent') === 3)
  })

  test('the session ended: it goes on after the sign-in', async () => {
    const server = new AddingServer()
    let isIn = true
    let signIn = () => {}
    const line = new AddLine(server.client as never, ORG, { ...server.deps, signedIn: () => new Promise<void>((resolve) => (signIn = resolve)) })
    server.before = (what) => {
      if (!isIn && what !== 'put') throw refusal('unauthenticated', 401)
    }
    line.add(many(40), INTO, { recordings: false })
    await until(() => server.puts.length > 5)
    isIn = false
    await until(() => line.snapshot().pause === 'signedOut')
    isIn = true
    signIn()
    // both questions under way wait for the same sign-in
    await until(() => {
      if (line.snapshot().pause === 'signedOut') signIn()
      return line.snapshot().entries.every((e) => e.state === 'sent')
    }, 'all sent')
    expect(server.here).toHaveLength(40)
  })

  test('twenty times with cuts by chance, before and after everything, and with Stop: all files are here, each once', async () => {
    const once = async (seed: number) => {
      let n = seed * 7919
      const chance = () => ((n = (n * 1103515245 + 12345) % 2 ** 31), n / 2 ** 31)
      const { server, line, add, count, states } = setup()
      const cut = (what: string) => {
        if (chance() > 0.7) throw what === 'put' ? new SignedPutError(chance() > 0.5 ? 0 : 503) : chance() > 0.5 ? offline() : refusal('unavailable', 503)
      }
      server.before = cut
      server.after = cut
      add(many(35, ['A']))
      add(many(35, ['B']))
      // every second time the person stops it somewhere, and goes on
      if (seed % 2 === 0) {
        await until(() => server.puts.length >= seed)
        line.stop()
        await new Promise((resolve) => setTimeout(resolve, seed % 5))
        line.goOn()
      }
      await until(() => !line.isUnsent() && count('sent') === 70, `seed ${seed}: ${states().length} ${states().filter((s) => !s.endsWith('sent')).join(', ')}`)
      expect(server.here.length).toBe(70)
      expect(server.stored.every((s) => s.versions.length === 1)).toBe(true)
    }
    await Promise.all(Array.from({ length: 20 }, (_, i) => once(i + 1)))
  }, 20_000)
})

describe('a large file', () => {
  const wholeOf = (server: AddingServer, name: string) => {
    const { parts, sha256 } = server.find(name).versions.at(-1)!
    return [...parts].sort(([a], [b]) => a - b).map(([, words]) => words).join() === Array.from({ length: parts.size }, (_, i) => `${sha256}:${i * 8 * 1024 * 1024}`).join()
  }

  test('goes in parts, one after another, among the small ones, and says how much of it is sent', async () => {
    const { server, line, add, entry } = setup()
    const seen = new Set<number>()
    server.after = (what) => void (what === 'objects.part' && setTimeout(() => seen.add(entry('Film.mp4.pdf').percent), 0))
    add([large('Film.mp4.pdf', 4), ...many(5)])
    await until(() => line.snapshot().entries.every((e) => e.state === 'sent') && line.snapshot().entries.length === 6)
    expect(server.partsSent).toEqual([1, 2, 3, 4].map((n) => `Film.mp4.pdf ${n}`))
    expect(wholeOf(server, 'Film.mp4.pdf')).toBe(true)
    expect(server.puts.filter((n) => n === 'Film.mp4.pdf')).toEqual([])
    expect([...seen].filter((p) => p > 0 && p < 100).length).toBeGreaterThanOrEqual(2)
    expect(server.here).toHaveLength(6)
  })

  test('after a cut only the part that did not arrive is sent again', async () => {
    const { server, add, count } = setup()
    let cuts = 0
    server.before = (what) => {
      if (what === 'objects.part' && server.partsSent.length === 2 && cuts++ < 3) throw offline()
    }
    add([large('Rules.pdf', 5)])
    await until(() => count('sent') === 1)
    expect(server.partsSent).toEqual([1, 2, 3, 4, 5].map((n) => `Rules.pdf ${n}`))
    expect(wholeOf(server, 'Rules.pdf')).toBe(true)
  })

  test('Stop and "Go on": it goes on after the last part that arrived; chosen again on a new page, too', async () => {
    const { server, line, add, count } = setup()
    server.before = (what) => {
      if (what === 'objects.part' && server.partsSent.length === 2) line.stop()
    }
    add([large('Rules.pdf', 6)])
    await until(() => count('stopped') === 1)
    const before = server.partsSent.length
    expect(before).toBeLessThan(6)
    let isStoppedAgain = false
    server.before = (what) => {
      if (what !== 'objects.part' || server.partsSent.length !== 4) return
      line.stop()
      isStoppedAgain = true
    }
    line.goOn()
    await until(() => isStoppedAgain && count('stopped') === 1)
    server.before = () => {}

    const again = setup(server)
    again.add([large('Rules.pdf', 6)])
    await until(() => again.count('sent') === 1)
    expect(new Set(server.partsSent).size).toBe(6)
    // the parts on their way at the two stops may have come twice, and no other
    expect(server.partsSent.length).toBeLessThanOrEqual(8)
    expect(wholeOf(server, 'Rules.pdf')).toBe(true)
    expect(server.stored).toHaveLength(1)
  })

  test('Stop and "Go on", one right after the other, at every part', async () => {
    const { server, line, add, count } = setup()
    const seen = new Set<number>()
    server.before = (what) => {
      if (what !== 'objects.part' || seen.has(server.partsSent.length)) return
      seen.add(server.partsSent.length)
      line.stop()
      line.goOn()
    }
    const pauses = new Set<unknown>()
    line.subscribe(() => pauses.add(line.snapshot().pause))
    add([large('Rules.pdf', 6), pick('small.md')])
    await until(() => count('sent') === 2)
    expect(pauses.has('away')).toBe(false)
    expect(wholeOf(server, 'Rules.pdf')).toBe(true)
    expect(server.stored).toHaveLength(2)
  })

  test('a part that arrived damaged is sent again, and an upload that the storage forgot begins again', async () => {
    const { server, add, count } = setup()
    const faults = [refusal('checksum_mismatch', 400), refusal('conflict', 409, { reason: 'upload_gone' })]
    server.before = (what) => {
      if (what !== 'objects.part' || server.partsSent.length < 2 || faults.length === 0) return
      const fault = faults.pop()!
      if (fault.code === 'conflict') server.find('Rules.pdf').versions[0]!.parts.clear()
      throw fault
    }
    add([large('Rules.pdf', 3)])
    await until(() => count('sent') === 1)
    expect(wholeOf(server, 'Rules.pdf')).toBe(true)
    expect(server.partsSent.slice(-3)).toEqual(['Rules.pdf 1', 'Rules.pdf 2', 'Rules.pdf 3'])
  })

  test('one that never arrives whole is given up after three times, and "Try again" sends it', async () => {
    const { server, line, add, count, entry } = setup()
    let isBroken = true
    server.before = (what) => {
      if (what === 'objects.part' && isBroken) throw refusal('checksum_mismatch', 400)
    }
    add([large('Rules.pdf', 3), pick('small.md')])
    await until(() => count('failed') === 1 && count('sent') === 1)
    expect(entry('Rules.pdf').problem?.key).toBe('specs.knowledge.adding.notArrived')
    expect(server.asked.filter((id) => id === 'objects.part')).toHaveLength(3)
    isBroken = false
    void line.tryAgain([entry('Rules.pdf').id])
    await until(() => count('sent') === 2)
    expect(wholeOf(server, 'Rules.pdf')).toBe(true)
  })

  test('it is taken away while it is sent: it says so, and the others go', async () => {
    const { server, add, count, entry } = setup()
    const film = large('Film.pdf', 4)
    const { slice } = film.file
    film.file.slice = (from = 0, to) => (from > 0 ? ({ arrayBuffer: () => Promise.reject(new Error('gone')) } as unknown as Blob) : slice(from, to))
    add([film, ...many(3)])
    await until(() => count('failed') === 1 && count('sent') === 3)
    expect(entry('Film.pdf').problem?.key).toBe('specs.project.errors.fileGone')
    expect(server.partsSent).toEqual(['Film.pdf 1'])
  })

  test('another tab finished it meanwhile: it is here, and nothing is sent twice', async () => {
    const { server, add, count } = setup()
    server.before = (what) => {
      if (what !== 'objects.part' || server.partsSent.length !== 1) return
      const version = server.find('Rules.pdf').versions[0]!
      Object.assign(version, { arrived: true, verified: true })
    }
    add([large('Rules.pdf', 3)])
    await until(() => count('sent') === 1)
    expect(server.partsSent).toEqual(['Rules.pdf 1'])
    expect(server.stored).toHaveLength(1)
  })

  test('the next version of a file goes to its end after Stop, all its parts', async () => {
    const { server, line, add, count } = setup()
    server.put('Rules.pdf')
    server.before = (what) => {
      if (what === 'objects.part' && server.partsSent.length === 1) line.stop()
    }
    add([large('Rules.pdf', 4, 'new words')])
    await until(() => count('sent') === 1)
    expect(server.partsSent).toHaveLength(4)
    expect(server.find('Rules.pdf').versions.at(-1)!.verified).toBe(true)
  })
})

describe('Stop', () => {
  test('ends what is on its way, goes on from there, and sends nothing twice', async () => {
    const { server, line, add, count } = setup()
    add(many(50))
    await until(() => server.puts.length >= 8)
    line.stop()
    expect(line.snapshot().pause).toBe('stopped')
    await new Promise((resolve) => setTimeout(resolve, 10))
    const sent = count('sent')
    expect(sent).toBeLessThan(50)
    expect(count('stopped')).toBe(50 - sent)
    expect(line.isUnsent()).toBe(true)
    line.goOn()
    await until(() => count('sent') === 50)
    expect(server.here).toHaveLength(50)
    expect(new Set(server.puts).size).toBe(50)
  })

  test('the next version of a file is sent to its end: without its bytes nobody could read the file any more', async () => {
    const { server, line, add, entry } = setup()
    server.put('plan.md')
    const letGo: Array<() => void> = []
    server.hold = () => new Promise((resolve) => letGo.push(resolve))
    add([pick('plan.md', null, 'newer'), pick('new.md')])
    await until(() => letGo.length === 2)
    expect(entry('plan.md').isUpdate).toBe(true)
    line.stop()
    expect(entry('new.md').state).toBe('stopped')
    expect(entry('plan.md').state).toBe('sending')
    for (const go of letGo) go()
    await until(() => entry('plan.md').state === 'sent')
    expect(server.puts).toEqual(['plan.md'])
  })

  test('who adds more after it means these: they go, and the others wait for "Go on"', async () => {
    const { server, line, add, count } = setup()
    add(many(40, ['A']))
    await until(() => server.puts.length >= 4)
    line.stop()
    const stopped = count('stopped')
    add(many(5, ['B']))
    await until(() => line.snapshot().entries.filter((e) => e.path![0] === 'B' && e.state === 'sent').length === 5)
    expect(count('stopped')).toBe(stopped)
    line.goOn()
    await until(() => count('sent') === 45)
  })

  test('during a question it answers it with no', async () => {
    const { server, line, add } = setup()
    server.room = 1
    add(many(5))
    await until(() => line.snapshot().question !== null)
    line.stop()
    await until(() => line.snapshot().question === null)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(server.puts).toEqual([])
  })
})

describe('what became of them', () => {
  test('is asked about together, and one that was lost on its way can be sent again', async () => {
    const { server, line, add, count, entry } = setup()
    add(many(12))
    await until(() => count('sent') === 12)
    for (const { file } of server.stored) file.status = 'ready'
    server.becomes('file 003.md', { status: 'failed', failedReason: 'upload_rejected' })
    server.stored.splice(4, 1)
    await line.resume(new Map())
    expect(countsOf(line.snapshot().entries)).toMatchObject({ done: 10, need: 1 })
    expect(entry('file 005.md')).toBeUndefined()
    expect(entry('file 001.md').extent).toEqual({ unit: 'pages', count: 3 })
    expect(entry('file 003.md')).toMatchObject({ state: 'failed', problem: { key: 'specs.knowledge.adding.notArrived' } })
    // each question is one request for the whole place
    expect(server.asked.filter((id) => id.endsWith('.added'))).toHaveLength(1)
  })

  test('Try again reads again what could not be read; a limit on that is waited for', async () => {
    const { server, line, add, count } = setup()
    add(many(10))
    await until(() => count('sent') === 10)
    for (const { file } of server.stored) Object.assign(file, { status: 'failed', failedReason: 'convert_error' })
    await line.resume(new Map())
    let refused = 0
    server.before = (what) => {
      if (what === 'specs.knowledge.retry' && refused++ < 3) throw Object.assign(refusal('rate_limited', 429), { retryAfterSeconds: 0.001 })
    }
    await line.tryAgain(line.snapshot().entries.map((e) => e.id))
    expect(server.stored.every((s) => s.file.status === 'processing')).toBe(true)
    expect(line.snapshot().entries.every((e) => e.file?.status === 'processing')).toBe(true)
  }, 15_000)

  test('Try again at what somebody else had read again a moment before: the line shows how it is now, and no failure', async () => {
    const { server, line, add, count } = setup()
    add(many(2))
    await until(() => count('sent') === 2)
    for (const { file } of server.stored) Object.assign(file, { status: 'failed', failedReason: 'convert_error' })
    await line.resume(new Map())
    server.before = (what) => {
      if (what !== 'specs.knowledge.retry') return
      for (const { file } of server.stored) Object.assign(file, { status: 'ready', failedReason: null })
      throw Object.assign(refusal('conflict', 409), { details: { reason: 'not_failed' } })
    }
    await line.tryAgain(line.snapshot().entries.map((e) => e.id))
    expect(line.snapshot().entries.map((e) => [e.file?.status, e.problem])).toEqual([['ready', null], ['ready', null]])
  })

  test('Leave it out deletes what cannot be used, and never a file that was here before', async () => {
    const { server, line, add, count } = setup()
    server.put('plan.md')
    add([pick('plan.md', null, 'newer'), pick('locked.pdf'), pick('good.md')])
    await until(() => count('sent') === 3)
    server.becomes('plan.md', { status: 'failed', failedReason: 'needs_password' })
    server.becomes('locked.pdf', { status: 'failed', failedReason: 'needs_password' })
    server.becomes('good.md', { status: 'ready' })
    await line.resume(new Map())
    line.leaveOut(line.snapshot().entries.map((e) => e.id))
    expect(line.snapshot().entries).toEqual([])
    await until(() => server.stored.length === 2)
    expect(server.here.toSorted()).toEqual(['good.md', 'plan.md'])
  })

  test('a file that could not be deleted is in the list again, with the reason', async () => {
    const { server, line, add, count } = setup()
    add([pick('locked.pdf')])
    await until(() => count('sent') === 1)
    server.becomes('locked.pdf', { status: 'failed', failedReason: 'needs_password' })
    await line.resume(new Map())
    server.before = () => {
      throw refusal('forbidden', 403)
    }
    line.leaveOut(line.snapshot().entries.map((e) => e.id))
    await until(() => line.snapshot().entries.length === 1)
    expect(line.snapshot().entries[0]!.problem).not.toBeNull()
  })

  test('a page that was loaded anew finds them again by the time of the first', async () => {
    const { server, line, add, count } = setup()
    server.put('older.md')
    add(many(20))
    await until(() => count('sent') === 20)
    void line
    const next = new AddLine(server.client as never, ORG, server.deps)
    await next.resume(new Map([[PROJECT, server.find('file 001.md').file.createdAt]]))
    expect(next.snapshot().entries.map((e) => e.name)).toEqual(many(20).map((p) => p.file.name))
    expect(next.isUnsent()).toBe(false)
  })

  test('a few files that are read are news for a moment; a long list stays until it is closed', async () => {
    for (const [n, stays] of [[5, false], [6, true]] as const) {
      const { server, line, add, count } = setup()
      add(many(n))
      await until(() => count('sent') === n)
      line.forgetIfDone()
      expect(line.snapshot().entries).toHaveLength(n)
      for (const { file } of server.stored) file.status = 'ready'
      await line.resume(new Map())
      line.forgetIfDone()
      expect(line.snapshot().entries.length > 0).toBe(stays)
    }
  })
})

test('the part that is sent counts the bytes, not the files', () => {
  const entry = (size: number, state: AddEntry['state'], percent = 0) => ({ size, state, percent, file: knowledgeFile() }) as AddEntry
  expect(sentPercent([entry(100, 'sent'), entry(300, 'sending', 50)])).toBe(62)
  expect(sentPercent([entry(100, 'sent'), entry(300, 'same')])).toBeNull()
  expect(sentPercent([entry(100, 'sent'), entry(300, 'same'), entry(100, 'waits')])).toBe(50)
  expect(sentPercent([])).toBeNull()
})
