/**
 * CWK-5: the film on the page of a run and in the box of an item, rendered with the real English strings (`react-dom/server`): what is there
 * while the video comes, while it can be watched, and after its days. How it plays: `e2e/specs/specs-run-film.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import type { CloudRun, CloudRunFilm, CloudRunFilmNote } from '@nexgile/platform-client'
import { ALLOWED, project, render, textOf } from '../../../__tests__/fixtures'
import type { SpecsClient } from '../../../hooks/useSpecsProject'
import { ME, workItem } from '../../__tests__/fixtures'
import { CloudRunBox } from '../CloudRunBox'
import { RunOnPage } from '../CloudRunPage'
import { chaptersOf } from '../film-model'
import { RunFilm } from '../RunFilm'
import { cloudRun, film, FILM_ID, filmNote, FINISHED, finishedRun, NOW, PR_URL, RUN_ID, TRIED_STEP, triedLine, triedOut } from './fixtures'

const noop = () => {}
const text = (html: string) => textOf(html).replace(/\s+/g, ' ')
/** Nothing is asked while a page is drawn on the server. */
const client = { call: () => { throw new Error('not here') } } as unknown as SpecsClient
const STEPS = FINISHED.map((s) => (s.step === 'try' ? TRIED_STEP : s))
const filmed = (note: CloudRunFilmNote | null | undefined, run: Partial<CloudRun> = {}, tried: Parameters<typeof triedOut>[0] = {}) => finishedRun({ steps: STEPS, tries: [triedOut({ film: note, ...tried })], ...run })

const page = (run: CloudRun) =>
  render(
    <RunOnPage org={{ orgId: 'o', slug: 'acme-dev', name: 'Acme' } as never} project={{ ...project(), key: 'SHOP', allowed: [...ALLOWED.editor] }} itemKey="SHOP-2" item={workItem({ key: 'SHOP-2', title: 'Keep the basket' })}
      run={run} now={NOW} me={ME} client={client} isStopping={false} onStop={noop} onAsk={async () => {}} onReload={noop} />,
  )
const box = (run: CloudRun) =>
  render(<CloudRunBox orgId="o" orgSlug="acme-dev" projectKey="SHOP" itemKey="SHOP-2" client={client} runs={[run]} me={ME} allowed={ALLOWED.editor} pullRequest={null} now={NOW} onStop={noop} onRetry={noop} />)
const player = (note: CloudRunFilmNote, read: CloudRunFilm | null, tried: Parameters<typeof triedOut>[0] = {}, prUrl: string | null = null) =>
  render(<RunFilm orgId="o" runId={RUN_ID} note={note} film={read} problem={null} onRetry={noop} chapters={chaptersOf(triedOut(tried), read)} seconds={72} prUrl={prUrl} onChapter={noop} onLost={noop} heading="h2" />)
const chaptersIn = (html: string) => [...html.matchAll(/<button[^>]*class="run-tried-time"[^>]*aria-label="([^"]*)"[^>]*data-run-chapter="([^"]*)"/g)].map((m) => [m[2], m[1]])
const GONE = filmNote({ video: 'gone', until: null })

describe('while there is a video', () => {
  test('it stands above "Done when" with its length, a button in its middle and its place as a slider; nothing plays or loads by itself', () => {
    const html = page(filmed(filmNote()))
    const places = ['data-run-film=', 'data-run-film-play', 'data-run-film-line', '>Watch the agent use it, 1:12<', 'data-run-done-when', 'data-run-about'].map((part) => html.indexOf(part))
    expect(places).not.toContain(-1)
    expect(places).toEqual([...places].sort((a, b) => a - b))
    const video = /<video[^>]*>/.exec(html)![0]
    expect(video).toContain(`src="/api/v1/orgs/o/cloud-runs/${RUN_ID}/films/${FILM_ID}/video"`)
    expect(video).toContain('preload="none"')
    expect(video).not.toContain('autoplay')
    expect(html).toContain('aria-label="Play"')
    expect(/<input type="range"[^>]*>/.exec(html)![0]).toMatch(/min="0" max="72" step="1"[^>]*aria-label="Place in the video" aria-valuetext="0:00 of 1:12"/)
  })
  test('each line has its time as a button that says where it leads; a line that could not be tried has none', () => {
    const html = page(filmed(filmNote(), {}, { lines: [triedLine(1), triedLine(2, 'could_not_try', { second: undefined }), triedLine(3)], extras: [{ what: 'Paying twice', result: 'does_not_hold', sentence: 'It took it twice.', second: 61 }] }))
    expect(chaptersIn(html)).toEqual([
      ['line-1', '0:14, watch it from here: Every item of both baskets is there'], ['line-3', '0:55, watch it from here: A failed merge keeps this basket'], ['extra-0', '1:01, watch it from here: Paying twice'],
    ])
  })
  test('it says that the pull request leads to it, once the step is over; not for the film of an earlier round', () => {
    const told = /<a href="([^"]*)"[^>]*data-run-film-pr=""[^>]*>also in the pull request<\/a>/
    for (const html of [page(filmed(filmNote())), box(filmed(filmNote()))]) expect(told.exec(html)?.[1]).toBe(PR_URL)
    expect(page(filmed(filmNote(), { prUrl: null }))).not.toContain('data-run-film-pr')
    expect(page(filmed(filmNote(), { steps: STEPS.map((s) => (s.step === 'try' ? { ...s, state: 'waits' as const } : s)) }))).not.toContain('data-run-film-pr')
    // the pull request says of these only what was tried
    for (const note of [GONE, filmNote({ video: 'coming', id: null, until: null, pictures: 0 })]) expect(page(filmed(note))).not.toContain('data-run-film-pr')
  })
  test('the page says until when it is kept', () => {
    expect(text(page(filmed(filmNote({ until: '2027-03-28T12:00:00.000Z' }))))).toMatch(/Video ?kept until .*2027, then only its pictures/)
    expect(page(filmed(GONE))).not.toContain('data-run-video-until')
  })
  test('the item has it too, with the lines and their times, also when 12 of them were tried', () => {
    const html = box(filmed(filmNote(), {}, { lines: Array.from({ length: 12 }, (_, i) => triedLine(i + 1)) }))
    expect(html).toContain('<video')
    expect(chaptersIn(html)).toHaveLength(12)
    expect(text(html)).toContain('Holds: Every item of both baskets is there')
    // what was seen stands on the page of the run
    expect(html).not.toContain('data-run-tried-seen')
  })
  test('all of it in words: under each line what was done with the second, what was seen, and the result', () => {
    const said = text(player(filmNote(), film()))
    const parts = ['What is seen, in words', 'At the start', '0:02', 'Opens /sign-in', '0:14', 'Every item of both baskets is there (Holds)', 'Opens /basket', '0:16', 'Presses "Merge"', 'I tried line 1 and saw it.', '0:38', 'The higher number wins', 'Fills in "Number"', '0:55', 'A failed merge']
    const places = parts.reduce<number[]>((at, part) => [...at, said.indexOf(part, at.at(-1) ?? 0)], [])
    expect(places).not.toContain(-1)
  })
  test('two windows: each deed says in which one', () => {
    expect(text(player(filmNote(), film({ steps: [{ second: 15, did: 'phone' }, { second: 15, did: 'click', what: 'Pay', browser: 'phone' }] })))).toContain('Presses "Pay" (phone)')
  })
  test('names of the application stay words', () => {
    const html = player(filmNote(), film({ steps: [{ second: 15, did: 'click', what: '<img src=x onerror=alert(1)>' }] }))
    expect(html).toContain('&lt;img src=x')
    expect(html).not.toContain('<img')
  })
})

describe('without a video', () => {
  test('on its way: it says so, in the same room, and the times are no buttons yet', () => {
    for (const html of [page(filmed(filmNote({ id: null, video: 'coming', until: null, pictures: 0 }))), box(filmed(filmNote({ video: 'coming', until: null })))]) {
      expect(text(html)).toContain('The video is on its way.')
      expect(html).not.toContain('<video')
      expect(chaptersIn(html)).toEqual([])
    }
  })
  test('after its days: the pictures instead, one after the other, and why', () => {
    const html = player(GONE, film({ video: 'gone', until: null }))
    expect(html).not.toContain('<video')
    expect(html).toContain(`<img src="/api/v1/orgs/o/cloud-runs/${RUN_ID}/films/${FILM_ID}/pictures/0"`)
    expect(html).toContain('aria-label="Open in full size: Every item of both baskets is there"')
    const said = text(html)
    for (const part of ['1 of 3: Every item of both baskets is there', 'Pictures of how the agent used it', 'The days for which the video is kept are over. Its pictures stay.', 'What is seen, in words']) expect(said).toContain(part)
    // a second in a video that is gone says nothing
    expect(said).not.toContain('0:14')
    expect(html).toMatch(/data-run-film-before=""|disabled=""/)
  })
  test('no room or not made, and no picture either: one line, no player', () => {
    for (const [note, says] of [[filmNote({ video: 'none', noRoom: true, until: null, pictures: 0 }), 'There is no video: the storage of your organisation is full.'], [filmNote({ video: 'none', until: null, pictures: 0 }), 'The video could not be made.']] as const) {
      const html = page(filmed(note))
      expect(html).not.toContain('data-run-film=')
      expect(text(html)).toContain(says)
      expect(text(html)).not.toContain('0:14')
      expect(box(filmed(note))).not.toContain('data-run-tried-in-box')
    }
  })
  test('a try without a film (requests, commands, an older workspace) and a run that nobody tried have no player', () => {
    for (const run of [filmed(null, {}, { kind: 'api' }), finishedRun(), cloudRun()]) {
      expect(page(run)).not.toContain('data-run-film=')
      expect(box(run)).not.toContain('data-run-tried-in-box')
    }
    // an older platform says nothing of a film: the times stay as words
    expect(page(filmed(undefined))).toContain('0:14 in the recording')
  })
})

test('the rounds before: a link to what was tried there, unless it is what is shown', () => {
  const linked = (rounds: number[]) => {
    const steps = [1, 2, 3].flatMap((round) => STEPS.map((s) => ({ ...s, round })))
    const html = page(cloudRun({ round: 3, steps, tries: rounds.map((round) => triedOut({ round, film: filmNote() })) }))
    return [...html.matchAll(/href="([^"]*)"[^>]*data-run-round-tried="(\d)"/g)].map((m) => [m[2], m[1]!.split('/').at(-1)])
  }
  expect(linked([1, 3])).toEqual([['1', `${RUN_ID}?round=1`]])
  expect(linked([1, 2])).toEqual([['1', `${RUN_ID}?round=1`]])
  expect(linked([1])).toEqual([])
})
