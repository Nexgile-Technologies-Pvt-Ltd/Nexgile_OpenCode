/**
 * SRC-17 (#920): the line on a spec's page about where it is published (`../SpecPublicationLine.tsx`, `../model.ts`) and what
 * a project's settings say (`../PublishingSettings.tsx`), with the English strings: each state and problem in words, who gets
 * which button, and the refusals. `e2e/specs/specs-publishing.e2e.ts` walks through them in Chromium.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, ProjectPublishing, PUBLICATION_PROBLEMS, PUBLICATION_STATES, PUBLISH_TARGET_PROBLEMS, SpecPublication, type PublicationState } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { actionsOf, ATTENTION_KEYS, DOCUMENT_KEYS, PUBLICATION_STATE_KEYS, failureWords, isShown, publishingProblem } from '../model'
import { ChangedThere, PublishedPageExample } from '../PublishedPage'
import { PublishingNow, PublishingToLookAt } from '../PublishingSettings'
import { PublicationView, type PublicationViewProps } from '../SpecPublicationLine'

const NOW = Date.parse('2026-12-23T12:00:00.000Z')
const PLACE = { id: '00000000-0000-4000-8000-000000000001', kind: 'confluence_cloud', name: 'Wiki', state: 'ok', place: { name: 'Approved specs', url: 'https://fabrikam.atlassian.net/wiki/spaces/SPECS' } } as const
const DOCUMENT = { kind: 'requirements', title: 'Pay by card: Requirements', url: 'https://fabrikam.atlassian.net/wiki/spaces/SPECS/pages/7', version: 12, approvedAt: '2026-12-22T09:00:00.000Z', approvals: 2, newerVersion: false } as const
const publication = (over: Partial<SpecPublication> = {}) => {
  const value = SpecPublication.parse({
    enabled: true, target: PLACE, state: 'published', problem: null, targetProblem: null, nextTryAt: null, limitedSources: 0, edits: null, url: 'https://fabrikam.atlassian.net/wiki/spaces/SPECS/pages/6', publishedAt: '2026-12-22T09:01:00.000Z',
    documents: [DOCUMENT], allowed: ['publish'], ...over,
  })
  if (!isShown(value)) throw new Error('nothing is shown')
  return value
}
const line = (over: Partial<SpecPublication> = {}, props: Partial<PublicationViewProps> = {}) =>
  render(<PublicationView publication={publication(over)} now={NOW} locale="en" acting={null} problem={null} onPublish={() => {}} onStop={() => {}} {...props} />)
const buttons = (html: string) => [...html.matchAll(/<button([^>]*data-publication-action="(\w+)"[^>]*)>([^<]*)/g)].map(([, attrs, action, words]) => `${attrs!.includes('aria-disabled="true"') ? '!' : ''}${action}: ${words}`)
const sentence = expect.stringMatching(/^[A-Z][^{}]*\.$/)

describe('the line on the page of a spec', () => {
  test('published: where, with a link to each page, its version and its day', () => {
    const html = line()
    for (const part of ['Published to Approved specs.', 'Page of the spec', 'Requirements', 'Version 12, approved on Dec 22, 2026']) expect(textOf(html)).toContain(part)
    for (const url of ['/pages/6', '/pages/7']) expect(html).toContain(`href="https://fabrikam.atlassian.net/wiki/spaces/SPECS${url}"`)
    expect(html.match(/rel="noopener noreferrer nofollow"/g)).toHaveLength(2)
    expect(html).not.toContain('data-publication-newer')
    expect(textOf(line({ documents: [{ ...DOCUMENT, newerVersion: true }] }))).toContain('A newer version is being worked on.')
    // a folder of SharePoint has no page for the spec
    expect(line({ url: null })).not.toContain('data-publication-link="spec"')
    for (const key of Object.values(DOCUMENT_KEYS)) expect(en(key)).not.toBe(key)
  })

  test('each state says something of its own', () => {
    const says = PUBLICATION_STATES.map((state) => en(PUBLICATION_STATE_KEYS[state], { place: 'Approved specs' }))
    for (const words of says) expect(words).toEqual(sentence)
    expect(new Set(says).size).toBe(PUBLICATION_STATES.length)
  })

  test('each problem has a sentence, that of the place in the words of its card; when it is tried again is said', () => {
    for (const problem of [...PUBLICATION_PROBLEMS.filter((p) => p !== 'target_failing'), 'something_new']) {
      const { key, values } = failureWords({ problem, targetProblem: null })
      expect([problem, en(key, values)]).toEqual([problem, sentence])
    }
    for (const targetProblem of PUBLISH_TARGET_PROBLEMS) {
      const { key, values } = failureWords({ problem: 'target_failing', targetProblem })
      expect([targetProblem, en(key, values)]).toEqual([targetProblem, sentence])
    }
    const waits = line({ state: 'failed', problem: 'locked', nextTryAt: '2026-12-23T12:05:00.000Z' })
    // #1118: "It is tried again 6:43 AM." lacked a word
    expect(textOf(waits)).toMatch(/Somebody has the file open there\..*It is tried again at \d+:\d5/)
    expect(waits).not.toContain('text-destructive')
    expect(line({ state: 'failed', problem: 'refused' })).toContain('text-destructive')
  })

  test('limited sources: how many, and who would read them', () => {
    expect(textOf(line({ state: 'asks', limitedSources: 1 }))).toContain('1 source of this spec can be read by some people only. Everybody who can open Approved specs would read what the spec says about it.')
    expect(textOf(line({ state: 'asks', limitedSources: 3 }))).toContain('3 sources of this spec')
  })

  test('SRC-18: somebody changed a page there: how many changes wait, and until when', () => {
    const one = line({ state: 'edited', edits: { open: 1, until: '2027-01-06T09:00:00.000Z' } })
    expect(textOf(one)).toContain('Somebody changed a page in Approved specs. Nothing is published before that is decided.')
    expect(textOf(one)).toContain('1 change waits as a suggestion or a comment in the documents of this spec. Without a decision, the page goes back to the approved text on Jan 6, 2027.')
    expect(textOf(line({ state: 'edited', edits: { open: 1200, until: '2027-01-06T09:00:00.000Z' } }))).toContain('1,200 changes wait as suggestions or comments')
    expect(line()).not.toContain('data-publication-edits')
  })

  test('the buttons of an Admin in each state; nobody else has one; with the switch off only stopping is left', () => {
    const of = (state: PublicationState, over: Partial<SpecPublication> = {}) => buttons(line({ state, ...(state === 'failed' ? { problem: 'refused' } : {}), ...over }))
    expect(Object.fromEntries(PUBLICATION_STATES.map((state) => [state, of(state)]))).toEqual({
      off: ['publish: Publish'],
      nothing: ['stop: Stop publishing'],
      waiting: ['stop: Stop publishing'],
      published: ['publish: Publish now', 'stop: Stop publishing'],
      edited: ['stop: Stop publishing'],
      asks: ['publish: Publish it anyway', 'stop: Stop publishing'],
      failed: ['publish: Try again', 'stop: Stop publishing'],
    })
    for (const state of PUBLICATION_STATES) expect(actionsOf({ state, allowed: [], enabled: true })).toEqual({ publish: null, stop: false })
    expect(of('published', { enabled: false })).toEqual(['stop: Stop publishing'])
    expect(of('off', { enabled: false })).toEqual([])
    expect(textOf(line({ enabled: false }))).toContain('Publishing is turned off for now.')
    expect(buttons(line({}, { acting: 'publish' }))).toEqual(['!publish: One moment…', '!stop: Stop publishing'])
  })

  test('nothing is shown where the project publishes nowhere, or a reader would only read that nothing is there', () => {
    const p = publication()
    expect(isShown(null)).toBe(false)
    expect(isShown({ ...p, target: null })).toBe(false)
    expect(isShown({ ...p, state: 'off', documents: [], allowed: [] })).toBe(false)
    expect(isShown({ ...p, state: 'off', documents: [], allowed: ['publish'] })).toBe(true)
    // the page is still there, so its readers are told that it does not change any more
    expect(isShown({ ...p, state: 'off', allowed: [] })).toBe(true)
  })
})

describe('the settings of a project', () => {
  const publishing = (over: Partial<ProjectPublishing> = {}) => ProjectPublishing.parse({ enabled: true, target: PLACE, specs: 'all', published: 1, toLookAt: 0, attention: [], targets: [], allowed: [], ...over })
  const now = (over: Partial<ProjectPublishing> = {}) => render(<PublishingNow publishing={publishing(over)} locale="en" />)
  const toLookAt = (over: Partial<ProjectPublishing> = {}) => render(<PublishingToLookAt publishing={publishing(over)} hrefOf={(slug) => `/s/${slug}`} locale="en" />)

  test('say where, which specs and how many are there', () => {
    for (const part of ['Approved specs of this project are published to:', 'Approved specs', 'Every approved spec', '1 spec is there.']) expect(textOf(now())).toContain(part)
    expect(textOf(now({ specs: 'chosen', published: 1200 }))).toMatch(/Only chosen specs.*1,200 specs are there\./)
    expect(textOf(now({ target: null }))).toBe('Approved specs of this project are not published.')
    expect(textOf(now({ target: { ...PLACE, state: 'failing' } }))).toContain('Nexgile cannot write there now.')
  })

  test('name the specs that somebody should look at, with a link to each', () => {
    const html = toLookAt({ toLookAt: 25, attention: [{ slug: 'pay', title: '<b>Pay</b>', state: 'failed' }, { slug: 'refund', title: 'Refunds', state: 'asks' }, { slug: 'post', title: 'Post', state: 'edited' }] })
    for (const part of ['25 specs to look at', 'Refunds', en(ATTENTION_KEYS.failed), en(ATTENTION_KEYS.asks), en(ATTENTION_KEYS.edited), 'These are the newest 3.']) expect(textOf(html)).toContain(part)
    expect(html).toContain('href="/s/pay"')
    expect(html).not.toContain('<b>Pay')
  })

  test('nothing to look at is no empty card', () => {
    expect(toLookAt()).toBe('')
  })

  test('the example is a page of Confluence with its note, or a PDF, and says that it is one; so does what becomes of a change', () => {
    const shown = (kind: ProjectPublishing['targets'][number]['kind']) => textOf(render(<><PublishedPageExample kind={kind} locale="en" /><ChangedThere kind={kind} /></>))
    for (const kind of ['confluence_cloud', 'confluence_datacenter'] as const) {
      for (const part of ['Example', 'The page in Confluence', 'Published from Specs, version 2, approved on ', 'Do not edit here.', 'comes back as a suggestion']) expect(shown(kind)).toContain(part)
    }
    for (const part of ['Example', 'The PDF in SharePoint', 'The next approval writes over it.']) expect(shown('sharepoint')).toContain(part)
    expect(shown('sharepoint')).not.toContain('Confluence')
  })

  test('a refused change has a sentence', () => {
    const refused = (code: string, details?: object) => publishingProblem(new PlatformApiError({ status: 409, code, message: 'no', details, requestId: 'r' } as never)).key
    for (const reason of ['nothing_approved', 'sources_changed', 'no_target']) expect(en(refused('conflict', { reason }))).toEqual(sentence)
    expect(refused('conflict', { reason: 'sources_changed' })).toBe('specs.publishing.errors.sourcesChanged')
    expect(refused('validation_failed')).toBe('specs.publishing.errors.placeGone')
    expect(refused('feature_disabled')).toBe('specs.publishing.off')
    expect(publishingProblem(new PlatformApiError({ status: 403, code: 'forbidden', message: 'no', requestId: 'r' } as never)).notAllowed).toBe(true)
  })
})
