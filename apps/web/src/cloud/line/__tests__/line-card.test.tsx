/** TIM-4: the card of a request in line, and the list "Who is busy?", as they are drawn. What a press does is in the browser tests. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { WorkspaceLine } from '@nexgile/platform-client'
import { render, textOf } from '../../../specs/__tests__/fixtures'
import { LineCard, PlaceLive, type LineCardProps } from '../LineCard'
import { lineStoreFor } from '../line-store'
import { waitsOf } from '../line-words'
import { WhoIsBusyList } from '../WhoIsBusy'
import { WorkInLine } from '../WorkInLine'
import { AT, busy, lineClient, lineOf, ORG, refusal, switchTo, waiting, working } from './fixtures'

const LONG = 'Ü'.repeat(300)
const plain = (s: string) => textOf(s).replace(/[\u2066-\u2069]/g, '').replace(/ :/g, ':')
const waits = waitsOf(lineOf(), waiting())
const card = (over: Partial<LineCardProps> = {}) => render(createElement(LineCard, { of: 'request', waits, locale: 'en', onWho: () => {}, onOut: () => {}, ...over }))

describe('the card', () => {
  test('says the place, how many are busy and in about how long; with its three buttons', () => {
    const html = card({ change: { text: 'a', maxLength: 10, save: async () => null, keep: () => {} } })
    expect(plain(html)).toBe('Your request waits in line: place 2 3 of 3 workspaces are busy. It starts by itself, in about 6 minutes. Who is busy? Change Take it out of the line')
    expect(html).toContain('aria-haspopup="dialog"')
    expect(html).toMatch(/<section aria-labelledby="([^"]+)".*<h3 id="\1"/s)
  })

  test('only the buttons that do something are there, and a run is paused', () => {
    expect(plain(card({ onWho: undefined, onOut: undefined }))).not.toContain('Take it out')
    expect(card({ onWho: undefined, onOut: undefined })).not.toContain('<button')
    expect(plain(card({ outLabel: 'Pause the run' }))).toContain('Pause the run')
    expect(card({ busy: true })).toMatch(/disabled=""[^>]*data-line-out/)
  })

  test('the place is read out by itself, and not the sentences around it', () => {
    expect(render(createElement(PlaceLive, { waits }))).toBe('<p class="sr-only" role="status" data-line-live="">Place 2 of 2 in line</p>')
    expect(plain(render(createElement(PlaceLive, { waits: null })))).toBe('')
    expect(card()).not.toContain('role="status"')
  })
})

async function listed(answer: WorkspaceLine | Error): Promise<string> {
  const { client } = lineClient({ 'workspaces.line': [answer] })
  await lineStoreFor(client, ORG, null).load()
  return render(createElement(WhoIsBusyList, { place: { client, orgId: ORG, projectId: null } }))
}

describe('who is busy', () => {
  test('how many run and wait, own requests with a way out, own work with Stop, and others with a way to ask', async () => {
    const html = await listed(lineOf({
      waiting: 1, mine: [waiting({ place: 1 })],
      busy: [
        busy({ mine: true, work: [working({ mine: true, work: { type: 'job', jobId: AT } as never }), working({ kind: 'run', title: null, mine: true, work: { type: 'recovery', projectId: AT, runId: AT, messageId: AT } })] }),
        busy({ canAsk: true, work: [working({ title: null, project: null, kind: 'chat' })] }),
        busy({ of: 'person', state: 'rests', name: 'checkout', owner: { userId: AT, displayName: 'Mia' } as never, work: [] }),
      ],
    }))
    const text = plain(html)
    expect(text).toContain('3 of 3 workspaces are busy. 1 request waits in line.')
    expect(text).toContain('Question to the agent: How long does an order wait? Place 1 · Shop It starts by itself, in about 6 minutes. Take out')
    expect(text).toContain('Draft: Failed payment retry Shop · You')
    expect(html).toContain('aria-label="Stop: Failed payment retry"')
    expect(html).toContain('aria-label="Pause: Long run"')
    expect(text).toContain('Ask to stop it')
    expect(text).toContain('checkout Mia · It rests, and goes to sleep by itself.')
    expect(html.match(/data-line-stop/g)).toHaveLength(2)
    expect(html.match(/data-line-ask/g)).toHaveLength(1)
  })

  test('a workspace of somebody else has no Stop, and a guest reads numbers only', async () => {
    expect(await listed(lineOf({ busy: [busy()] }))).not.toContain('<button')
    const guest = await listed(lineOf({ busy: null, waiting: 3, mine: [waiting()] }))
    expect(plain(guest)).toContain('What the others work on is not shown to guests.')
    expect(guest).not.toContain('data-line-busy')
    expect(guest).toContain('data-line-mine')
  })

  test('the machine of a thread says whose workspace it is in; only its own people stop it', async () => {
    const machine = busy({ of: 'thread', name: 'checkout', owner: { userId: AT, displayName: 'Mia' } as never, threadOf: AT, mine: true, work: [] })
    expect(plain(await listed(lineOf({ busy: [machine], waiting: 0 })))).toContain('Machine of a thread in checkout You · ')
    expect(await listed(lineOf({ busy: [machine] }))).toContain('data-line-stop')
    const others = await listed(lineOf({ busy: [busy({ of: 'thread', work: [], canAsk: true })] }))
    expect(plain(others)).toContain("Machine of a thread in somebody's workspace")
    expect(others).not.toContain('data-line-stop')
    expect(others).toContain('data-line-ask')
    expect(plain(await listed(lineOf({ mine: [waiting({ kind: 'cowork', title: 'checkout', project: null, work: { type: 'thread_machine', workspaceId: AT, machineId: AT } })] })))).toContain('Machine of a thread: checkout')
  })

  test('nothing runs, no limit, more than a page, and names of 300 letters or with markup', async () => {
    expect(plain(await listed(lineOf({ running: 0, waiting: 0 })))).toBe('0 of 3 workspaces are busy. Nobody waits. Busy now No workspace runs now.')
    expect(plain(await listed(lineOf({ running: 1, max: null, waiting: 0 })))).toContain('1 workspace is busy. Nobody waits.')
    const many = plain(await listed(lineOf({ running: 1_200, max: 1_200, busyMore: 1_100, mineMore: 940, mine: [waiting()], busy: [busy()] })))
    expect(many).toContain('And 1,100 more.')
    expect(many).toContain('And 940 more.')
    const odd = await listed(lineOf({ busy: [busy({ work: [working({ title: LONG, project: { id: AT, key: 'X', name: '<b>x</b>' } })] })] }))
    expect(odd).not.toContain('<b>x')
    expect(plain(odd)).toContain('<b>x</b>')
    expect(plain(odd)).toContain(LONG.slice(0, 200))
  })

  test('until it is read, and when that fails', async () => {
    const { client } = lineClient({})
    expect(render(createElement(WhoIsBusyList, { place: { client, orgId: ORG, projectId: null } }))).toContain('Loading who is busy')
    const failed = await listed(refusal(500, 'internal'))
    expect(failed).toContain('role="alert"')
    expect(plain(failed)).toContain('Try again')
  })
})

describe('the card on the page of a piece of work', () => {
  beforeAll(() => switchTo(true))
  afterAll(() => switchTo(null))
  const work = { type: 'job', jobId: AT } as never
  async function shown(line: WorkspaceLine | Error, over: Record<string, unknown> = {}): Promise<string> {
    const { client } = lineClient({ 'workspaces.line': [line] })
    await lineStoreFor(client, ORG, null).load()
    return plain(render(createElement(WorkInLine, { place: { client, orgId: ORG, projectId: null }, work, ...over }, 'Queued')))
  }

  test('shows for the own work that waits; until then, and for the work of others, the words of the page stay', async () => {
    expect(await shown(lineOf({ mine: [waiting({ kind: 'draft', work })] }))).toContain('This work waits in line: place 2')
    expect(await shown(lineOf({ mine: [waiting()] }))).toBe('Queued')
    expect(await shown(refusal(403, 'feature_disabled'))).toBe('Queued')
  })

  test('a page that knows the place shows it at once; the numbers of the plan come with the line', async () => {
    const at = { id: AT, place: 4, waiting: 7, aboutSeconds: 1_200 }
    const own = { of: 'workspace', at, note: 'Keep this tab open.' }
    expect(await shown(lineOf(), own)).toBe('This workspace waits in line: place 4 3 of 3 workspaces are busy. It starts by itself, in about 20 minutes. Keep this tab open. Who is busy? Take it out of the line Place 4 of 7 in line')
    // the line may not be read, and a viewer may not stop it
    expect(await shown(refusal(403, 'forbidden'), { ...own, canStop: false })).toBe('This workspace waits in line: place 4 All workspaces are busy. It starts by itself, in about 20 minutes. Keep this tab open. Place 4 of 7 in line')
  })

  test('with the switch off nothing is read, and what waits already still says so', async () => {
    switchTo(false)
    const { client, calls } = lineClient({ 'workspaces.line': [lineOf()] })
    expect(plain(render(createElement(WorkInLine, { place: { client, orgId: ORG, projectId: null }, work, at: { id: AT, place: 1, waiting: 1, aboutSeconds: 30 } } as never)))).toBe('This work waits in line: place 1 All workspaces are busy. It starts by itself, in less than a minute. Take it out of the line Place 1 of 1 in line')
    expect(calls).toEqual([])
    switchTo(true)
  })
})
