/** What the lines under a thread's card and its button call a request: "merge request !12" on GitLab, "pull request #12" on GitHub. */
import { describe, expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ThreadPrNews, ThreadRecord } from '@nexgile/shared/threads/types'
import { THREAD_PR_NEWS_KEYS } from '@nexgile/shared/threads/pr-watch'
import { requestHostName, threadPrButtonKeys } from '@nexgile/shared/threads/pull-requests'
import { prNewsText } from '../pr-news-text'

setupI18n()
const t = (key: string, values?: Record<string, unknown>) => String(i18n.t(key, values))

const GITLAB = 'https://gitlab.example.com/rail/timetable/-/merge_requests/12'
const GITHUB = 'https://github.com/rail/timetable/pull/12'
const AZURE = 'https://dev.azure.com/rail/Trains/_git/timetable/pullrequest/12'

const line = (news: ThreadPrNews, url: string) => {
  const thread = { title: 'Delay rules', base: 'origin/main', pr: { number: 12, url } } as unknown as ThreadRecord
  return prNewsText({ news, number: 12 }, thread, t)
}

describe('a request in the words of its host', () => {
  test('no line under the card of a merge request speaks of a pull request', () => {
    for (const news of Object.keys(THREAD_PR_NEWS_KEYS) as ThreadPrNews[]) {
      expect(line(news, GITLAB)).toMatch(/merge request !12/i)
      expect(line(news, GITLAB)).not.toMatch(/pull request|#12|\{\{/i)
    }
    expect(line('merged', GITLAB)).toBe('Merge request !12 was merged, so this thread is resolved.')
  })

  test('GitHub and Azure DevOps keep their own', () => {
    expect(line('ready', GITHUB)).toContain('Pull request #12 is ready for review')
    expect(line('merge_waits', GITHUB)).toContain('Merge when ready: pull request #12 is ready')
    expect(line('ready', AZURE)).toContain('Pull request !12 is ready for review')
  })

  test('a request in another repository of the thread takes that one\'s host and base', () => {
    const thread = {
      title: 'Delay rules',
      base: 'origin/main',
      pr: { number: 12, url: GITHUB },
      repos: [{ folder: '/data/timetable', base: 'origin/develop', pr: { number: 3, url: GITLAB } }],
    } as unknown as ThreadRecord
    expect(prNewsText({ news: 'conflict', number: 3, folder: '/data/timetable' }, thread, t)).toStartWith('Merge request !3 conflicts with develop.')
  })

  test('#2305: a merge queue is a train on GitLab, and its line says why a request left it', () => {
    const left = (detail: string | undefined, url: string) => prNewsText({ news: 'left_queue', number: 12, detail }, { title: 'Delay rules', base: 'origin/main', pr: { number: 12, url } } as unknown as ThreadRecord, t)
    expect(line('queued', GITHUB)).toMatch(/merge queue/i)
    expect(line('queued', GITLAB)).toMatch(/merge train/i)
    for (const url of [GITHUB, GITLAB]) {
      const said = ['checks', 'conflict', 'person', 'unknown'].map(why => left(why, url))
      expect(new Set(said).size).toBe(4)
      // A word of a newer host, and none at all, are said as "we do not know why".
      expect(left('something new', url)).toBe(said[3]!)
      expect(left(undefined, url)).toBe(said[3]!)
      for (const text of said) expect(text).not.toMatch(/\{\{|undefined|threads\.pr/)
    }
  })

  test('#2305: what a rule still wants is said by name, and without a name as a rule', () => {
    const thread = { title: 'Delay rules', base: 'origin/main', pr: { number: 12, url: GITHUB } } as unknown as ThreadRecord
    const held = (wants?: Parameters<typeof prNewsText>[0]['wants']) => prNewsText({ news: 'merge_held', number: 12, wants }, thread, t)
    expect(held([{ what: 'checks', names: ['licences'] }])).toContain('licences')
    expect(held([])).toBe(held(undefined))
    for (const text of [held([{ what: 'conversations' }, { what: 'signatures' }]), held()]) expect(text).not.toMatch(/\{\{|undefined|threads\.pr|\.\./)
  })

  test('the button that opens it names the host', () => {
    const hint = (url: string) => t(threadPrButtonKeys('review_pr', url).hint, { host: requestHostName(url) })
    expect(t(threadPrButtonKeys('review_pr', GITLAB).label)).toBe('Review MR')
    expect(hint(GITLAB)).toBe('Open the merge request on GitLab')
    expect(hint(GITHUB)).toBe('Open the pull request on GitHub')
    expect(hint(AZURE)).toBe('Open the pull request on Azure DevOps')
  })
})
