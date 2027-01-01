/** AUT-8: news of a workstream that lives in a channel, as the event that the platform takes. */
import { expect, test } from 'bun:test'
import { RUNNER_EVENT_DATA_MAX_BYTES, RunnerEvent } from '@nexgile/platform-client/internal'
import type { WorkstreamNews } from '@nexgile/shared/threads/outside-workstream'
import { workstreamNewsEvent, workstreamNewsNotifier } from '../workstream-news.ts'

const SAID: WorkstreamNews = { kind: 'said', id: 'm1', conversation: 'c1', text: 'The cache helped.' }
const at = () => Date.parse('2026-12-30T08:00:00Z')

test('news goes as one event that the platform takes, also when it is very long', () => {
  const sent: unknown[] = []
  const tell = workstreamNewsNotifier({ emit: (events) => void sent.push(...events), now: at })
  tell({ projectId: 'prj_1', news: SAID })
  tell({ projectId: 'prj_1', news: { ...SAID, text: '速い 🛠️ '.repeat(800) } })
  expect(sent).toHaveLength(2)
  expect(sent[0]).toMatchObject({ type: 'workstream.news', at: '2026-12-30T08:00:00.000Z', data: { projectId: 'prj_1', news: SAID } })
  for (const event of sent as Array<{ data: unknown }>) {
    expect(RunnerEvent.safeParse(event).success).toBe(true)
    expect(new TextEncoder().encode(JSON.stringify(event.data)).length).toBeLessThanOrEqual(RUNNER_EVENT_DATA_MAX_BYTES)
  }
  expect(sent[1]).toMatchObject({ data: { news: { isCut: true } } })
})

test('what the platform would refuse is not sent', () => {
  expect(workstreamNewsEvent('prj_1', { ...SAID, kind: 'whatever' } as never, at)).toBeNull()
  expect(workstreamNewsEvent('', SAID, at)).toBeNull()
})
