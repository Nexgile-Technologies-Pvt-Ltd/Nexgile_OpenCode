/** The files on their way to Studio (FIL-1): the list that one page has, what a field sent, and what happens to one that was taken out before it arrived. */
import { describe, expect, test } from 'bun:test'
import { errorAnswer, fakeFetch, IDS, type Answer, type RecordedRequest } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { MODEL } from '../../try/__tests__/made-up'
import { deskOf, isSending, KeptFiles } from '../kept-files'

const one = (id: string, name = 'damage.jpg') => ({ id, name, type: 'image/jpeg', bytes: 900, addedAt: '2027-03-01T08:00:00.000Z', addedBy: null, goneAt: '2027-03-31T08:00:00.000Z' })
const FIRST = one('00000000-0000-4000-8000-0000000000f1')
const SECOND = one('00000000-0000-4000-8000-0000000000f2', 'letter.pdf')
const made = (handler: (request: RecordedRequest) => Answer | Promise<Answer>) => {
  const { fetch, requests } = fakeFetch(handler)
  return { kept: new KeptFiles(createWebPlatformClient({ onUnauthorized: () => {}, fetch }), { orgId: IDS.acme, projectId: IDS.created }), requests }
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 20))
const file = (name: string, text = 'a') => new File([text], name)

describe('the list', () => {
  test('is read once, whoever asks, and again only when it is asked for', async () => {
    const { kept, requests } = made(() => ({ status: 200, body: { files: [FIRST] } }))
    expect(kept.getSnapshot()).toEqual({ files: null, error: null, sent: [] })
    kept.open(); kept.open()
    await kept.read()
    kept.open()
    expect(kept.getSnapshot().files).toEqual([FIRST])
    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([`GET /api/v1/orgs/${IDS.acme}/studio/projects/${IDS.created}/try-files`])
    await kept.read()
    expect(requests).toHaveLength(2)
  })
  test('is read when the first one asks for it', async () => {
    const { kept } = made(() => ({ status: 200, body: { files: [FIRST] } }))
    kept.open()
    await settled()
    expect(kept.getSnapshot().files).toEqual([FIRST])
  })
  test('has a new one in front of the others, and the same file once', async () => {
    const { kept } = made(({ method }) => (method === 'POST' ? { status: 201, body: SECOND } : { status: 200, body: { files: [FIRST] } }))
    await kept.read()
    for (const name of ['letter.pdf', 'again.pdf']) {
      kept.send('letter', file(name), () => {})
      await settled()
      expect(kept.getSnapshot().files).toEqual([SECOND, FIRST])
    }
  })
  test('that was on its way while a file arrived is read once more, and the file stays in it (#2493)', async () => {
    const lists: ((answer: Answer) => void)[] = []
    const { kept, requests } = made(({ method }) => (method === 'POST' ? { status: 201, body: SECOND } : new Promise<Answer>((resolve) => lists.push(resolve))))
    kept.open()
    await settled()
    kept.send('letter', file('letter.pdf'), () => {})
    await settled()
    lists[0]!({ status: 200, body: { files: [FIRST] } })
    await settled()
    expect(kept.getSnapshot().files).toEqual([SECOND])
    lists[1]!({ status: 200, body: { files: [SECOND, FIRST] } })
    await settled()
    expect(kept.getSnapshot().files).toEqual([SECOND, FIRST])
    expect(requests.filter(({ method }) => method === 'GET')).toHaveLength(2)
  })
  test('that could not be read says so and can be read later', async () => {
    let isWell = false
    const { kept } = made(() => (isWell ? { status: 200, body: { files: [] } } : errorAnswer(503, 'unavailable')))
    await kept.read()
    expect(kept.getSnapshot().files).toBeNull()
    expect(kept.getSnapshot().error).toMatchObject({ code: 'unavailable' })
    isWell = true
    await kept.read()
    expect(kept.getSnapshot()).toEqual({ files: [], error: null, sent: [] })
  })
})

describe('a file on its way', () => {
  test('stands there with the field that sent it, and in the list when it has arrived', async () => {
    const { kept, requests } = made(() => ({ status: 201, body: SECOND }))
    const arrived: string[] = []
    let calls = 0
    const stop = kept.subscribe(() => calls++)
    kept.send('letter', file('letter.pdf'), ({ id }) => arrived.push(id))
    expect(kept.getSnapshot().sent).toMatchObject([{ owner: 'letter', name: 'letter.pdf', error: null }])
    expect(isSending(kept.getSnapshot())).toBe(true)
    await settled()
    expect([arrived, kept.getSnapshot().files, kept.getSnapshot().sent, isSending(kept.getSnapshot())]).toEqual([[SECOND.id], [SECOND], [], false])
    expect(requests[0]).toMatchObject({ method: 'POST', path: `/api/v1/orgs/${IDS.acme}/studio/projects/${IDS.created}/try-files?name=letter.pdf`, headers: { 'content-type': 'application/octet-stream' } })
    expect(calls).toBe(2)
    stop()
  })
  test('that is refused stays with its reason until somebody takes it out, and holds nothing back', async () => {
    const { kept } = made(() => errorAnswer(422, 'limit_reached', { limit: 'studio_try_files' }))
    kept.send('letter', file('letter.pdf'), () => { throw new Error('it did not arrive') })
    await settled()
    const { sent } = kept.getSnapshot()
    expect(sent).toMatchObject([{ name: 'letter.pdf', error: { code: 'limit_reached' } }])
    expect(isSending({ sent })).toBe(false)
    kept.drop(sent[0]!.key)
    expect(kept.getSnapshot().sent).toEqual([])
  })
  test('that is taken out before it arrived does not come into the field, and Studio does not keep it', async () => {
    let answer = (_: Answer) => {}
    const { kept, requests } = made(({ method }) => (method === 'POST' ? new Promise<Answer>((resolve) => { answer = resolve }) : { status: 204 }))
    const arrived: string[] = []
    kept.send('letter', file('letter.pdf'), ({ id }) => arrived.push(id))
    await settled()
    kept.drop(kept.getSnapshot().sent[0]!.key)
    expect(kept.getSnapshot().sent).toEqual([])
    answer({ status: 201, body: SECOND })
    await settled()
    expect([arrived, kept.getSnapshot().files]).toEqual([[], null])
    expect(requests.map(({ method, path }) => `${method} ${path.split('/try-files')[1]}`)).toEqual(['POST ?name=letter.pdf', `DELETE /${SECOND.id}`])
  })
  test('goes with its field, and the ones of other fields stay', async () => {
    const { kept } = made(() => new Promise<Answer>(() => {}))
    kept.send('letter', file('a.pdf'), () => {})
    kept.send('photo', file('b.jpg'), () => {})
    kept.leave('letter')
    expect(kept.getSnapshot().sent.map(({ name }) => name)).toEqual(['b.jpg'])
  })
  test('has a name of one line that is not too long', async () => {
    const { kept, requests } = made(() => ({ status: 201, body: SECOND }))
    kept.send('letter', file(`  ${'a'.repeat(400)}.pdf`), () => {})
    await settled()
    expect(new URL(requests[0]!.path, 'http://x').searchParams.get('name')).toBe('a'.repeat(300))
  })
})

test('one that is deleted is gone from the list, also when somebody else was faster', async () => {
  const { kept, requests } = made(({ method, path }) => (method === 'GET' ? { status: 200, body: { files: [FIRST, SECOND] } } : path.endsWith(FIRST.id) ? { status: 204 } : errorAnswer(404, 'not_found')))
  await kept.read()
  await kept.delete(FIRST.id)
  expect(kept.getSnapshot().files).toEqual([SECOND])
  await kept.delete(SECOND.id)
  expect(kept.getSnapshot().files).toEqual([])
  expect(requests.map(({ method }) => method)).toEqual(['GET', 'DELETE', 'DELETE'])
})

test('a form asks the project for its files only when a field needs them, and once', () => {
  let asked = 0
  const model = { ...MODEL, get tests() { asked++; return MODEL.tests } } as typeof MODEL
  const desk = deskOf(null, model)
  expect(asked).toBe(0)
  const before = desk.ofProject()
  const count = asked
  expect(desk.ofProject()).toBe(before)
  expect([asked, desk.kept]).toEqual([count, null])
})
