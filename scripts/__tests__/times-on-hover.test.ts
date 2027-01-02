/**
 * What a page says when the pointer rests on a time (#2536) is the person's own time, `formatDateTime`, and not what the service sent:
 * "Jan 1, 2027, 7:12 PM" and not "2027-01-02T03:12:43.000Z".
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../..')
const AS_SENT = /(?<![-\w])(?:title|aria-label)=\{((?:[\w$.?!]|\[\d+\]!?)*(?:\bat|At)!?)(?: (?:\?\?|\|\|) [^{}]*)?\}/g

const timesAsSent = (text: string): string[] => [...text.matchAll(AS_SENT)].map((one) => one[1]!)

test('no page shows a moment as the service sent it when the pointer rests on a time', async () => {
  const found: string[] = []
  let seen = 0
  for (const part of ['apps/web', 'apps/agent-console', 'packages/ui', 'packages/app-ui']) {
    for await (const name of new Bun.Glob('**/*.tsx').scan(join(ROOT, part, 'src'))) {
      if (/__tests__/.test(name)) continue
      seen++
      found.push(...timesAsSent(await Bun.file(join(ROOT, part, 'src', name)).text()).map((one) => `${part}/src/${name.replaceAll('\\', '/')} ${one}`))
    }
  }
  expect(seen).toBeGreaterThan(1_000)
  expect(found).toEqual([])
})

test('the check knows one when it sees it', () => {
  expect(timesAsSent('<td title={run.createdAt}>')).toEqual(['run.createdAt'])
  expect(timesAsSent('<td title={e.finishedAt ?? undefined}>')).toEqual(['e.finishedAt'])
  expect(timesAsSent('<time dateTime={event.at} title={event.at}>')).toEqual(['event.at'])
  expect(timesAsSent('<time dateTime={at} title={formatDateTime(at)}>')).toEqual([])
  expect(timesAsSent('<p title={point.title}>')).toEqual([])
})
