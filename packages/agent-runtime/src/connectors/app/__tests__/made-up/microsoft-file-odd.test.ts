/** What the actions on files say when something is no file, belongs to somebody else, goes away in between, or when Graph gives half an answer (ACT-3, #2137). */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, microsoftWorld } from './microsoft-world.ts'

const w = microsoftWorld()
const site = 'https://fabrikam.sharepoint.com/sites/finance'
const contracts = async (): Promise<string> => (await w.out('find-libraries', { site })).find(({ name }: any) => name === 'Contracts').library
const lies = async (path: string, more: JsonObject = {}): Promise<string> => (await w.tell('file', { in: 'Finance/Contracts', path, text: 'Some words', by: 'adam', ...more })).id
/** One answer comes otherwise. */
const instead = (of: RegExp, change: (body: any) => unknown) => w.onTheWay(async ([, { pathname }], send) => {
  const answer = await send()
  return of.test(pathname) ? Response.json(change(await answer.json()), { status: answer.status }) : answer
})

describe('something that is no file', () => {
  test('is not checked out, has no versions, and is said to be one', async () => {
    const library = await contracts()
    await w.done('make-folder', { library, name: 'Folder' })
    for (const [action, more] of Object.entries<JsonObject>({ 'check-out-file': {}, 'check-in-file': {}, 'undo-check-out': {}, 'read-version': { version: '1.0' }, 'go-back-to-version': { version: '1.0' } }))
      for (const agreed of action === 'go-back-to-version' ? [undefined, {}] : [undefined]) await w.refused(action, { library, file: 'Folder', ...more }, /"Folder" is no file/, 'bad_input', { agreed } as never)
  })
})

test('a version that is not there is named before a person is asked', async () => {
  await w.notShown('go-back-to-version', { library: await contracts(), file: await lies('Loan.txt'), version: '7.0' }, /"Loan\.txt" has no version 7\.0/)
})

describe('checked out by somebody else', () => {
  test('nothing is sent, and nobody is asked for a yes', async () => {
    const [library, file] = [await contracts(), await lies('Loan.txt')]
    await w.notShown('undo-check-out', { library, file }, /Nobody has "Loan\.txt" checked out/)
    await w.tell('check_out', { in: 'Finance/Contracts', path: 'Loan.txt', by: 'adam' })
    // it can be checked out again once they are done, and then there is nothing of ours to check in
    for (const [action, code] of [['check-out-file', 'in_use'], ['check-in-file', 'bad_input'], ['undo-check-out', 'bad_input']] as const) await w.refused(action, { library, file }, new RegExp(`checked out by ${ADAM}`), code)
  })
})

describe('the whole drive', () => {
  test('has no other place and no copy', async () => {
    const [library] = [await contracts(), await lies('Loan.txt')]
    await w.done('make-folder', { library, name: 'Folder' })
    for (const file of ['/', '']) {
      for (const [action, more] of [['move-file', { toFolder: 'Folder' }], ['copy-file', { name: 'All' }]] as Array<[string, JsonObject]>) {
        const outcome = await w.ask(action, { library, file, ...more })
        expect(outcome).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringMatching(/whole drive/) })
      }
    }
  })
})

describe('somebody is faster', () => {
  /** Right before the change arrives, somebody puts a file there. */
  const meanwhile = (path: string) => {
    let isDone = false
    w.onTheWay(async ([method], send) => {
      if (method !== 'GET' && !isDone) { isDone = true; await lies(path) }
      return send()
    })
  }
  test('something with this name is there a moment before: it stays, and nothing is moved or copied over it', async () => {
    const [library, file] = [await contracts(), await lies('Loan.txt')]
    await w.done('make-folder', { library, name: 'Folder' })
    for (const [action, more, path] of [['move-file', { toFolder: 'Folder' }, 'Folder/Loan.txt'], ['copy-file', { name: 'Copy.txt' }, 'Copy.txt'], ['rename-file', { name: 'New.txt' }, 'New.txt']] as Array<[string, JsonObject, string]>) {
      meanwhile(path)
      expect(await w.ask(action, { library, file, ...more })).toMatchObject({ kind: expect.stringMatching(/refused|not_sent/), message: expect.stringMatching(/already/) })
    }
    expect(w.state().drives['Finance/Contracts'].items.filter(({ size }: any) => size !== null).map(({ path }: any) => path).sort()).toEqual(['Copy.txt', 'Folder/Loan.txt', 'Loan.txt', 'New.txt'])
  })
})

describe('between two questions', () => {
  test('a file that has just been deleted is named', async () => {
    const [library, file] = [await contracts(), await lies('Loan.txt')]
    w.onTheWay(async ([, { search }], send) => {
      const isSecond = search.includes('publication')
      return isSecond ? Response.json({ error: { code: 'itemNotFound', message: 'The resource could not be found.' } }, { status: 404 }) : send()
    })
    await w.refused('check-out-file', { library, file }, /"Loan\.txt" has just been deleted/)
  })
})

describe('a copy that takes long', () => {
  const slow = async () => {
    const [library, file] = [await contracts(), await lies('Large.zip')]
    await w.tell('sharepoint', { copy_takes: 50 })
    const input = { library, file, name: 'Large 2.zip' }
    const first = await w.ask('copy-file', input)
    expect(first.kind).toBe('not_known')
    return { input, known: first.written }
  }
  const forgotten = () => w.onTheWay(async ([, { href }], send) => (/monitor|operations/i.test(href) ? new Response(null, { status: 404 }) : send()))
  test('SharePoint has forgotten how far it is: the folder says it', async () => {
    const { input, known } = await slow()
    forgotten()
    // it is not there yet, so nobody says that it is done, and nobody orders a second one
    w.asked.length = 0
    expect(await w.ask('copy-file', input, { known })).toMatchObject({ kind: 'not_known', message: expect.stringMatching(/has not shown the copy "Large 2\.zip" yet/) })
    expect(w.asked.filter((one) => one.startsWith('POST '))).toEqual([])
    w.onTheWay((_, send) => send())
    await w.tell('sharepoint', { copy_takes: 0 })
    await w.out('copy-file', input, { known })
    forgotten()
    expect(await w.out('copy-file', input, { known })).toMatchObject({ name: 'Large 2.zip' })
  }, 60_000)
})

describe('half an answer of Graph', () => {
  test('without the folder of a file, without its drive, or without the place that tells how far a copy is', async () => {
    const file = (await w.tell('file', { in: 'mia', path: 'Loan.txt', text: 'x' })).id
    await w.done('make-folder', { name: 'Folder' })
    instead(/\/items\/|\/root/, ({ parentReference: _, ...body }) => body)
    await w.refused('move-file', { file, toFolder: 'Folder' }, /./, 'bad_answer')
    instead(/\/items\/|\/root/, ({ parentReference, ...body }) => ({ ...body, ...(parentReference && { parentReference: { ...parentReference, driveId: undefined } }) }))
    await w.refused('copy-file', { file, name: 'Copy.txt' }, /./, 'bad_answer')
    w.onTheWay(async ([, { pathname }], send) => (pathname.endsWith('/copy') ? (await send(), new Response(null, { status: 202 })) : send()))
    expect(await w.ask('copy-file', { file, name: 'Copy.txt' })).toMatchObject({ kind: 'not_known', message: expect.stringMatching(/did not say where it tells/) })
  })
  test('without the place of a version, or without any version, is no good answer, and nothing is changed', async () => {
    const [library, file] = [await contracts(), await lies('Loan.txt')]
    await lies('Loan.txt', { text: 'Two' })
    w.onTheWay(async ([, { pathname }], send) => {
      if (/\/versions\/[^/]+\/content$/.test(pathname)) return new Response(null, { status: 302 })
      const answer = await send()
      if (!pathname.endsWith('/versions')) return answer
      const { value, ...rest } = (await answer.json()) as any
      return Response.json({ ...rest, value: value.map(({ '@microsoft.graph.downloadUrl': _, ...one }: any) => one) })
    })
    await w.refused('read-version', { library, file, version: '1.0' }, /./, 'bad_answer')
    instead(/\/versions$/, (body) => ({ ...body, value: [] }))
    await w.refused('go-back-to-version', { library, file, version: '1.0' }, /./, 'bad_answer', { agreed: {} } as never)
  })
})

test('an old version that is too large for a case is not begun, and the size is named', async () => {
  const library = await contracts()
  const file = await lies('Recording.mp4', { seems: 190 * 1024 * 1024 })
  await lies('Recording.mp4', { text: 'Shorter' })
  const versions = await w.out('list-versions', { library, file })
  await w.refused('read-version', { library, file, version: versions.at(-1).version }, /This version of "Recording\.mp4" has 190 MB, and a case takes at most 100 MB/)
  expect((await w.ask('read-version', { library, file, version: versions[0].version })).kind).toBe('done')
})

test('somebody takes the same thing out of the bin first', async () => {
  const library = await contracts()
  await lies('Loan.txt')
  await w.out('delete-file', { library, file: 'Loan.txt' })
  w.onTheWay(async ([, { pathname }], send) => {
    if (/restore\(\)$/i.test(pathname)) await send()
    return send()
  })
  expect(await w.ask('bring-back-file', { site, thrown: 'Loan.txt' })).toMatchObject({ kind: expect.stringMatching(/not_sent|refused/), message: expect.stringMatching(/just taken it out of the bin/) })
})

test('somebody takes the name while the copy is asked for, and a version goes while a person says yes', async () => {
  const library = await contracts()
  const file = await lies('Loan.txt')
  w.onTheWay(async ([, { pathname }], send) => {
    if (pathname.endsWith('/copy')) await lies('Second.txt', { text: 'Faster' })
    return send()
  })
  expect(await w.ask('copy-file', { library, file, name: 'Second.txt' })).toMatchObject({ code: 'bad_input', message: expect.stringMatching(/"Second\.txt"/) })
  w.onTheWay((_, send) => send())
  expect(await w.ask('go-back-to-version', { library, file, version: '7.0' }, { agreed: {} } as never)).toMatchObject({ code: 'bad_input', message: expect.stringMatching(/"Loan\.txt" has no version 7\.0/) })
})
