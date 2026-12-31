/**
 * Files of 100 MB of connected systems (STP-7, #2175): each goes into the case part by part and never lies in the memory, one byte more is refused before it comes, and a large one goes
 * to a system in parts.
 */
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { asanaToken, CLICKUP_WORKSPACE, clickupToken, DEV_ASANA, DEV_JIRA, DEV_TRELLO, jiraToken, linearKey, notionToken, trelloToken } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject, TakeFile, ToolCall, ToolOutcome } from '../../../../contracts/index.ts'
import { boxWorld } from './box-world.ts'
import { dropboxWorld } from './dropbox-world.ts'
import { AtGithub } from './github-world.ts'
import { googleWorld } from './google-world.ts'
import { microsoftWorld } from './microsoft-world.ts'
import { madeUpWorld } from './world.ts'

setDefaultTimeout(60_000)
const MB = 1024 * 1024
const MOST = 100 * MB
const PIECE = new Uint8Array(256 * 1024).fill(7)

/** A file of so many bytes that is made while somebody reads it. */
function coming(size: number) {
  const source = { made: 0, answer: (headers: Headers) => new Response(new ReadableStream<Uint8Array>({
    pull(to) {
      const part = PIECE.subarray(0, Math.min(PIECE.length, size - source.made))
      source.made += part.length
      if (part.length > 0) to.enqueue(part)
      if (source.made === size) to.close()
    },
  }), { headers: { ...Object.fromEntries(headers), 'content-length': String(size) } }) }
  return source
}
/** The case, as the gateway gives it to a connector: it takes one part after the other. */
function theCase(source: { made: number }) {
  const got = { bytes: 0, ahead: 0, names: [] as Array<string | null>, most: 0 }
  const takeFile: TakeFile = async (about, bytes, most) => {
    got.names.push(about.name)
    got.most = most
    for await (const part of bytes) {
      got.bytes += part.length
      got.ahead = Math.max(got.ahead, source.made - got.bytes)
    }
    return { ...about, taken: 'file-1' }
  }
  return { got, takeFile }
}

interface System {
  name: string
  /** What the file is called over there, and how it is asked for. */
  set(): Promise<{ called: string; input: JsonObject; action?: string }>
  ask(action: string, input: JsonObject, more: Pick<ToolCall, 'takeFile' | 'mostOfAFile'>): Promise<ToolOutcome>
  /** The bytes of the file come from here, and everything else as the copy says it. */
  from(source: ReturnType<typeof coming>, run: () => Promise<void>): Promise<void>
  /** It comes over a real line that does not say its size, so what is too large is seen when so much has come. */
  isUnsaid?: true
}
type Hooked = { onTheWay(what: (asked: any, send: () => Promise<Response>) => Promise<Response>): void }
const swapped = (world: Hooked): System['from'] => async (source, run) => {
  world.onTheWay(async (_, send) => {
    const answer = await send()
    if (answer.status !== 200 || /json/.test(answer.headers.get('content-type') ?? '')) return answer
    await answer.body?.cancel()
    return source.answer(answer.headers)
  })
  await run()
}
const office = (name: string, world: ReturnType<typeof boxWorld> | ReturnType<typeof dropboxWorld> | ReturnType<typeof googleWorld> | ReturnType<typeof microsoftWorld>, set: System['set']): System => ({ name, set, ask: (action, input, more) => world.ask(action, input, more), from: swapped(world) })
const small = (name: string, world: ReturnType<typeof madeUpWorld>, set: System['set']): System => ({ name, set, ask: (action, input, more) => world.connector.read(world.call(action, input, more as JsonObject)), from: swapped(world) })

const [box, dropbox, google, microsoft] = [boxWorld(), dropboxWorld(), googleWorld(), microsoftWorld()]
const github = new AtGithub()
const named = (all: any[], name: string): any => all.find((one) => one.name === name || one.title === name)
const own = (app: string, secretOf: (person: string) => string | null, more: Partial<Parameters<typeof madeUpWorld>[0]> = {}) => madeUpWorld({ app, service: app as never, secretOf, person: 'eddie', ...more })
const BREAKS = 'The menu is broken on phones'
const [trello, asana, clickup, notion, linear] = [own('trello', trelloToken, { fields: { api_key: DEV_TRELLO.key } }), own('asana', asanaToken, { fields: { workspace: DEV_ASANA.workspace } }), own('clickup', clickupToken, { fields: { workspace: CLICKUP_WORKSPACE } }), own('notion', notionToken), own('linear', linearKey, { changesSay: 'mutation' })]
const jira = own('jira', (person) => jiraToken(person, true), { person: 'mia', fields: { cloud: DEV_JIRA.cloud, site: DEV_JIRA.site } })
const plans = { files: new Map([['f1', { id: 'f1', name: 'plans.zip', mediaType: 'application/zip', size: 4, digest: 'x', read: async function* () { yield new Uint8Array(4) } }]]) } as unknown as JsonObject

const SYSTEMS: System[] = [
  office('Box', box, async () => ({ called: '4711.pdf', input: { file: box.idOf('Invoices/2026/4711.pdf') } })),
  office('Dropbox', dropbox, async () => ({ called: '4711.pdf', input: { file: '/Finance/Invoices/2026/4711.pdf' } })),
  office('Google Drive', google, async () => ({ called: 'plans.txt', input: { file: (await google.tell('file', { in: 'mia', name: 'plans.txt', text: 'x' })).id } })),
  office('OneDrive', microsoft, async () => ({ called: 'plans.txt', input: { file: (await microsoft.tell('file', { in: 'mia', path: 'plans.txt', text: 'x' })).id } })),
  office('an old version in SharePoint', microsoft, async () => {
    const { id: file } = await microsoft.tell('file', { in: 'mia', path: 'plans.txt', text: 'x' })
    await microsoft.tell('file', { in: 'mia', path: 'plans.txt', text: 'y' })
    return { called: 'plans.txt', action: 'read-version', input: { file, version: '1.0' } }
  }),
  small('Trello', trello, async () => {
    const card = named(trello.state().cards, BREAKS).id
    return { called: 'menu.png', input: { card, file: (await trello.read('read-card', { card })).files[0].file } }
  }),
  small('Asana', asana, async () => ({ called: 'menu.png', input: { file: (await asana.read('read-task', { task: named(asana.state().tasks, BREAKS).gid })).files[0].file } })),
  small('ClickUp', clickup, async () => {
    const task = named(clickup.state().tasks, BREAKS).id
    return { called: 'menu.png', input: { task, file: (await clickup.read('read-task', { task })).files[0].file } }
  }),
  small('Notion', notion, async () => {
    const page = notion.state().pages.find(({ title }: any) => /menu/i.test(title)).id
    return { called: 'menu.png', input: { page, file: named((await notion.read('read-page', { page })).files, 'menu.png').file } }
  }),
  small('Linear', linear, async () => {
    const issue = linear.state().issues.find((one: any) => /https:\/\/uploads/.test(JSON.stringify(one)))
    return { called: 'plans.png', input: { link: /https:\/\/uploads[^)"\\]+/.exec(JSON.stringify(issue))![0], name: 'plans.png' } }
  }),
  small('Jira', jira, async () => ({ called: 'plans.zip', input: { file: (await jira.done('add-file', { issue: 'PAY-3', file: 'f1' }, plans)).file } })),
  {
    name: 'a release of GitHub', isUnsaid: true, ask: (action, input, more) => github.tried(action, input, more as JsonObject),
    set: async () => {
      const [{ release }] = await github.done('list-releases', { repo: 'acme/tools' })
      return { called: 'tools-1.0.0.txt', action: 'read-release-file', input: { repo: 'acme/tools', file: (await github.done('read-release', { repo: 'acme/tools', release })).files[0].file } }
    },
    from: (source, run) => github.between(({ path }) => (path.includes('release-assets') ? source.answer(new Headers({ 'content-type': 'text/plain' })) : null), run),
  },
]

describe.each(SYSTEMS.map((one) => [one.name, one] as const))('a file of %s', (_, { set, ask, from, isUnsaid }) => {
  test('with 100 MB goes into the case part by part', async () => {
    const { called, input, action = 'read-file' } = await set()
    const source = coming(MOST)
    const { got, takeFile } = theCase(source)
    await from(source, async () => {
      const outcome = await ask(action, input, { takeFile, mostOfAFile: MOST }) as any
      expect(outcome).toMatchObject({ kind: 'done', output: { content: 'came-along:0' }, files: [{ name: called, taken: 'file-1' }] })
      expect(outcome.files[0].bytes).toBeUndefined()
    })
    expect(got).toMatchObject({ bytes: MOST, names: [called] })
    // what lies between the line and the case is a few parts, and never the file
    expect(got.ahead).toBeLessThan(isUnsaid ? 25 * MB : 5 * MB)
  })
  test('is refused before it comes when the area takes less, and with one byte more than 100 MB', async () => {
    const { input, action = 'read-file' } = await set()
    for (const [size, mostOfAFile, words] of [[60 * MB, undefined, '50 MB'], [MOST + 1, 500 * MB, '100 MB']] as const) {
      const source = coming(size)
      const { got, takeFile } = theCase(source)
      await from(source, async () => expect(await ask(action, input, { takeFile, ...(mostOfAFile !== undefined && { mostOfAFile }) })).toMatchObject({ code: 'too_large', message: expect.stringContaining(words) }))
      if (isUnsaid) expect(got.bytes).toBeLessThanOrEqual(mostOfAFile === undefined ? 50 * MB : MOST)
      else expect([got.bytes, source.made < 5 * MB]).toEqual([0, true])
    }
  })
})

describe('a large file goes to', () => {
  const [SIZE, PARTS] = [55 * MB + 3, 7]
  let bytes: Uint8Array
  beforeEach(() => { bytes ??= new Uint8Array(SIZE).map((_, at) => (at * 31) % 251) })
  const sum = (): string => createHash('sha1').update(bytes).digest('hex')
  const put = (): JsonObject => ({ content: box.file('Recording.mp4', bytes, 'video/mp4'), folder: box.idOf('Invoices/2026') })
  const recording = () => box.at('Invoices/2026/Recording.mp4')

  test('Box in the parts that Box says, each with its sum, and is there as it was', async () => {
    box.asked.length = 0
    const { name } = await box.out('put-file', put())
    expect([name, recording()!.sha1, box.asked.filter((one) => one.startsWith('PUT ')).length, box.asked.some((one) => one.endsWith('/files/content'))]).toEqual(['Recording.mp4', sum(), PARTS, false])
    // the name is asked for before the first part goes there
    box.asked.length = 0
    expect(await box.ask('put-file', put())).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('something with the name "Recording.mp4" already') })
    expect(box.asked.filter((one) => one.startsWith('PUT '))).toEqual([])
  })
  test('Box as a new version, while Box takes some time to put the parts together, and not over the one of somebody else', async () => {
    const file = box.idOf('Invoices/2026/4711.pdf')
    await box.tell('assembling', { times: 2 })
    await box.out('replace-file', { file, content: box.file('new.pdf', bytes) })
    expect(box.at('Invoices/2026/4711.pdf')).toMatchObject({ sha1: sum(), versions: 2 })
    box.onTheWay(async ([, url], send) => {
      if (url.pathname.endsWith('/commit')) await box.tell('put', { person: 'olivia', folder: 'Invoices/2026', name: '4711.pdf', text: 'by a colleague' })
      return send()
    })
    expect(await box.ask('replace-file', { file, content: box.file('new.pdf', bytes) })).toMatchObject({ kind: 'refused' })
    expect(box.at('Invoices/2026/4711.pdf')).toMatchObject({ versions: 3, by: 'owner@acme.test' })
  })
  test('Box once, wherever the line breaks between two of its requests', async () => {
    // a part and the commit: before they arrive, and after
    for (const [of, at] of [['PUT', 2], ['commit', 1]] as const) {
      for (const isDone of [false, true]) {
        const where = `${of} ${at} ${isDone}`
        box.apps.reset()
        let [seen, isBroken] = [0, false]
        const { call, written } = box.callOf('put-file', put())
        box.onTheWay(async ([method, url], send) => {
          if (!isBroken && (of === 'PUT' ? method === 'PUT' : url.pathname.endsWith('/commit'))) isBroken = ++seen === at
          if (!isBroken) return send()
          if (isDone) await send()
          throw new TypeError('The line broke.')
        })
        expect([where, (await box.connector.write(call)).kind]).toEqual([where, of === 'PUT' ? 'not_sent' : 'not_known'])
        box.onTheWay((_, send) => send())
        expect([where, (await box.connector.write({ ...call, memory: { ...call.memory!, known: written() } })).kind]).toEqual([where, 'done'])
        expect([where, box.state().items.filter(({ name }) => name.startsWith('Recording')).map(({ name, sha1, versions }) => [name, sha1, versions])]).toEqual([where, [['Recording.mp4', sum(), 1]]])
      }
    }
  })
  test('Dropbox and Google Drive, and is there as it was', async () => {
    await dropbox.out('put-file', { content: dropbox.file('Recording.mp4', bytes, 'video/mp4'), folder: '/Finance/Invoices/2026' })
    expect(dropbox.at('/Finance/Invoices/2026/Recording.mp4')).toMatchObject({ size: SIZE, versions: 1 })
    const { file } = await google.out('put-file', { content: google.file('Recording.mp4', bytes, 'video/mp4') })
    const outcome = await google.done('read-file', { file }, { mostOfAFile: MOST }) as any
    expect(createHash('sha1').update(outcome.files[0].bytes).digest('hex')).toBe(sum())
  })
})

describe('a file of 100 MB is read while it leaves, and never lies in the memory', () => {
  /** Of a request: how much of the file had been read and had not left, at its worst. */
  let source: { made: number }
  const file = (id = 'large') => ({ id, name: 'Plans.zip', mediaType: 'application/zip', size: MOST, digest: 'd'.repeat(64), async *read() {
    source = { made: 0 }
    for (; source.made < MOST; source.made += PIECE.length) yield PIECE
  } })
  const files = new Map([['large', file()]])
  const cases: Array<[string, Hooked, (more: { files: typeof files }) => Promise<unknown>]> = [
    ['as a part of a form: Jira', jira, (more) => jira.write('add-file', { issue: 'PAY-3', file: 'large' }, more as never)],
    ['as the body of a request: Dropbox', dropbox, (more) => dropbox.ask('put-file', { content: 'large', folder: '/Finance/Invoices/2026' }, more as never)],
    ['as the body of a request: a list of SharePoint', microsoft, async (more) => {
      const { id: item } = await microsoft.tell('list_item', { list: 'Approvals', fields: { Title: 'One' } })
      return microsoft.ask('add-item-file', { list: 'https://fabrikam.sharepoint.com/sites/Finance/Lists/Approvals', item: String(item), content: 'large' }, more as never)
    }],
  ]
  test.each(cases)('%s', async (_, world, put) => {
    const seen = { bytes: 0, ahead: 0, length: 0 }
    world.onTheWay(async ([, , { body, headers }], send) => {
      if (!(body instanceof ReadableStream)) return send()
      source = { made: 0 }
      seen.length = Number(new Headers(headers).get('content-length'))
      for await (const part of body) {
        seen.bytes += part.length
        seen.ahead = Math.max(seen.ahead, source.made - seen.bytes)
      }
      return new Response(null, { status: 503 })
    })
    await put({ files })
    // the length is said before the first byte leaves, because many systems take nothing without it
    expect([seen.length >= MOST, seen.bytes === seen.length]).toEqual([true, true])
    expect(seen.ahead).toBeLessThan(MB)
  })
})
