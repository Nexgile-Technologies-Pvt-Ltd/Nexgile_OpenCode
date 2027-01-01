/** Large bodies come in a few at a time, so that many at the same moment do not fill the memory (#1650). */
import { expect, test } from 'bun:test'
import { MAX_BODY, type Places, readFile, readJson } from '../http/body.ts'

const LARGE = 10 * MAX_BODY
/** Requests whose bodies come only when somebody reads them. `begun`: how many somebody has begun to read. */
function requests(count: number, text: string, headers: Record<string, string>) {
  const seen = { begun: 0, over: 0 }
  const all = Array.from({ length: count }, () => {
    const places: Places = []
    const body = new ReadableStream({
      pull(stream) {
        seen.begun++
        stream.enqueue(new TextEncoder().encode(text))
        stream.close()
      },
    }, { highWaterMark: 0 })
    return { request: new Request('http://localhost/', { method: 'POST', headers, body }), places }
  })
  const end = ({ places }: (typeof all)[number]) => {
    for (const give of places.splice(0)) give()
  }
  return { all, seen, end }
}
const json = { 'content-type': 'application/json' }
const settled = () => Bun.sleep(20)

test('of thirty large ones twelve come in, and three are read and worked on; whoever is answered lets the next one in', async () => {
  const { all, seen, end } = requests(30, '{"output":7}', { ...json, 'content-length': String(2 * MAX_BODY) })
  const done: Array<(typeof all)[number]> = []
  const reading = all.map(async (one) => {
    expect(await readJson(one.request, LARGE, one.places)).toEqual({ output: 7 })
    done.push(one)
  })
  await settled()
  expect([seen.begun, done.length]).toEqual([12, 3])
  end(done[0]!)
  await settled()
  expect([seen.begun, done.length]).toEqual([13, 4])
  for (let at = 1; at < 30; at++) {
    end(done[at]!)
    await settled()
  }
  await Promise.all(reading)
  expect([seen.begun, done.length]).toEqual([30, 30])
})

test('small ones never wait, wherever they go. One that does not say how long it is counts as large', async () => {
  const large = requests(12, '1', { ...json, 'content-length': String(2 * MAX_BODY) })
  for (const { request, places } of large.all) void readJson(request, LARGE, places)
  await settled()
  const small = requests(20, '1', { ...json, 'content-length': '1' })
  expect(await Promise.all(small.all.map(({ request, places }) => readJson(request, LARGE, places)))).toHaveLength(20)
  const elsewhere = requests(20, '1', json)
  expect(await Promise.all(elsewhere.all.map(({ request, places }) => readJson(request, MAX_BODY, places)))).toHaveLength(20)
  const silent = requests(1, '1', json)
  let isRead = false
  const reading = readJson(silent.all[0]!.request, LARGE, silent.all[0]!.places).then(() => (isRead = true))
  await settled()
  expect(isRead).toBe(false)
  for (let round = 0; round < 12; round++) {
    for (const one of large.all) large.end(one)
    await settled()
  }
  await reading
  silent.end(silent.all[0]!)
})

test('files come in a few at a time too, and one that is looked at for long holds up no answer of a worker', async () => {
  const type = 'application/gzip'
  const files = requests(11, 'x', { 'content-type': type, 'content-length': String(2 * MAX_BODY) })
  expect(await Promise.all(files.all.map(({ request, places }) => readFile(request, { type, max: LARGE }, places)))).toHaveLength(11)
  const answer = requests(1, '1', { ...json, 'content-length': String(2 * MAX_BODY) })
  expect(await readJson(answer.all[0]!.request, LARGE, answer.all[0]!.places)).toBe(1)
  const next = requests(1, 'x', { 'content-type': type, 'content-length': String(2 * MAX_BODY) })
  let isRead = false
  const reading = readFile(next.all[0]!.request, { type, max: LARGE }, next.all[0]!.places).then(() => (isRead = true))
  await settled()
  expect(isRead).toBe(false)
  answer.end(answer.all[0]!)
  await reading
  for (const one of files.all) files.end(one)
  next.end(next.all[0]!)
})

test('one that is too large is sent away without a wait', async () => {
  const { all } = requests(14, '1', { ...json, 'content-length': String(2 * LARGE) })
  for (const { request, places } of all) {
    expect(await readJson(request, LARGE, places).then(() => null, (error: { code: string }) => error.code)).toBe('too_large')
    expect(places).toEqual([])
  }
})

test('a line that breaks in the middle is an error of the line, and none of the Runtime', async () => {
  const body = new ReadableStream({
    pull(stream) {
      stream.enqueue(new TextEncoder().encode('{"reason":'))
      stream.error(new DOMException('The connection was closed.', 'AbortError'))
    },
  }, { highWaterMark: 0 })
  const reading = readJson(new Request('http://localhost/', { method: 'POST', headers: { ...json, 'content-length': '1000' }, body }), MAX_BODY, [])
  await expect(reading).rejects.toMatchObject({ code: 'bad_request', more: { reason: 'line_broken' } })
})
