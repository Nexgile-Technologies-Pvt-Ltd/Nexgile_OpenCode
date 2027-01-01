/**
 * AUT-8 (#2355): news of workstreams that live in a channel of a chat program. server-core hands over each one (`workstreamTold`,
 * `threads/channel-workstreams.ts`); it goes as the runner event `workstream.news` through the events outbox, which keeps it across restarts and sends
 * in order. platform-api takes it for the runner's own workspace only. Secrets are masked by server-core already; what is too long for an event is cut here.
 */
import { randomUUID } from 'node:crypto'
import { RUNNER_EVENT_DATA_MAX_BYTES, RUNNER_EVENT_TYPES } from '@nexgile/platform-client/internal'
import { newsWithin, type WorkstreamNews } from '@nexgile/shared/threads/outside-workstream'
import type { RunnerEventEntry } from './events-outbox.ts'
import { logEvent } from './log.ts'

export const WORKSTREAM_NEWS_EVENT = 'workstream.news'
/** What goes around the news in the event's data. */
const AROUND = 400

/** The event that some news is sent as, or null (logged) when the platform would refuse it. */
export function workstreamNewsEvent(projectId: string, whole: WorkstreamNews, now: () => number = Date.now): RunnerEventEntry | null {
  const news = newsWithin(whole, RUNNER_EVENT_DATA_MAX_BYTES - AROUND)
  const { success, data } = RUNNER_EVENT_TYPES[WORKSTREAM_NEWS_EVENT].safeParse({ projectId, news })
  if (!success) {
    logEvent('runner.events_outbox', { result: 'workstream_news_not_sent', kind: news.kind }, 'warn')
    return null
  }
  return { id: randomUUID(), type: WORKSTREAM_NEWS_EVENT, at: new Date(now()).toISOString(), data: { ...data } }
}

/** The `workstreamTold` hook. */
export function workstreamNewsNotifier(deps: { emit: (events: RunnerEventEntry[]) => void; now?: () => number }): (told: { projectId: string; news: WorkstreamNews }) => void {
  return ({ projectId, news }) => {
    const event = workstreamNewsEvent(projectId, news, deps.now)
    if (event) deps.emit([event])
  }
}
