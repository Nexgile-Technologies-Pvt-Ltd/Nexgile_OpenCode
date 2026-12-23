/**
 * DSI-5: a frame in Figma in the Sources tab and in the form: its picture and its states in words, both pictures and what
 * differs once it changed, what is said while Figma lets Nexgile wait, the link that a person pastes, and the refusals.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { FIGMA_FILE_STATES, FRAME_DIFFERENCES, FRAME_SOURCE_STATES, RequirementSource, type FrameDifference } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { bodyOf, checkAdd, emptyValues, frameLinkOf } from '../add-source'
import { differenceWords, frameStateWords, readAgainIn } from '../frame-model'
import { changedAtOf, groupSources, placesOfList, sourceProblem, toCheck } from '../model'
import { SourcesPanelView, type SourcesPanelViewProps } from '../SourcesPanel'
import { TargetFields } from '../SourceTarget'
import { A, code, FRAME, frame, FRAME_CHANGED, hidden, ORG, places, PROJECT, source, text } from './fixtures'

const noop = () => undefined
const anchors = places(text([1, A]))
const view = (sources: RequirementSource[], extra: Partial<SourcesPanelViewProps> = {}) =>
  render(createElement(SourcesPanelView, { status: 'ready', problem: null, versionName: null, groups: groupSources(sources, placesOfList(sources, new Map(), anchors), anchors), waiting: [], mayEdit: true, locked: false, notice: null, orgId: ORG, projectId: PROJECT, pathname: '/x', onAdd: noop, onPlace: noop, onRemove: noop, onOpenComment: noop, onRetry: noop, ...extra }))
const pictures = (markup: string) => [...markup.matchAll(/data-frame-picture="(\w+)" data-frame-picture-state="(\w+)"/g)].map((m) => `${m[1]}:${m[2]}`)
const said = (markup: string) => [...markup.matchAll(/data-frame-said="(\w+)"/g)].map((m) => m[1])
const LINK = 'https://www.figma.com/design/Made0Up/Checkout?node-id=1-2&t=x'

describe('in the Sources tab', () => {
  test('the fixtures are what the API answers', () => {
    for (const one of [frame(), frame(FRAME_CHANGED)]) expect(RequirementSource.parse(one)).toEqual(one)
  })
  test('one that shows what it showed: its picture with its size and its words for a screen reader, when it was read, and the way to Figma', () => {
    const markup = view([frame()])
    for (const part of ['A frame in Figma', 'Checkout / Pay', 'Read on Dec 2, 2026', 'Open in Figma', 'Download the picture']) expect(textOf(markup)).toContain(part)
    expect(pictures(markup)).toEqual(['was:here'])
    expect(markup).toContain(`src="/api/v1/orgs/${ORG}/spec-projects/${PROJECT}/figma/frames/${FRAME.frameId}/versions/1/picture"`)
    expect(markup).toMatch(/alt="The frame Checkout \/ Pay as it was on Dec 2, 2026" width="360" height="640"/)
    expect(markup).toMatch(/<a href="https:\/\/www\.figma\.com\/design\/Made0Up\?node-id=1-2" target="_blank" rel="noopener noreferrer nofollow"/)
    expect(said(markup)).toEqual([])
    expect(markup).not.toContain('data-source-to-check')
    expect(textOf(view([frame({ ready: true })]))).toContain('Marked as ready for development in Figma.')
  })
  test('one that changed: both pictures, what differs, and "Still right" for who may say so', () => {
    const mine = frame(FRAME_CHANGED)
    expect([toCheck(mine), toCheck(frame()), changedAtOf(mine), changedAtOf(frame())]).toEqual([true, false, FRAME_CHANGED.changedAt!, null])
    const markup = view([mine], { onStillRight: noop })
    expect(pictures(markup)).toEqual(['was:here', 'now:here'])
    for (const part of ['The frame changed (Dec 20, 2026).', 'What is different', 'The text “Pay now” is now “Pay by card”.', 'As it was', 'As it is now', 'the frame as it is now becomes its source']) expect(textOf(markup)).toContain(part)
    expect(markup).toContain('aria-label="Still right: Checkout / Pay"')
    expect(view([mine])).not.toContain('data-source-still-right')
    // the switch is off: nothing can be taken over
    expect(view([mine], { onStillRight: noop, framesOn: false })).not.toContain('data-source-still-right')
  })
  test('one that is gone from its file keeps its last picture, and there is nothing to say yes to', () => {
    const gone = frame({ state: 'gone', changedAt: '2026-12-21T10:00:00.000Z' })
    expect([toCheck(gone), changedAtOf(gone)]).toEqual([true, null])
    const markup = view([gone], { onStillRight: noop })
    expect(textOf(markup)).toContain('The frame is no longer in the file (Dec 21, 2026). This is how it looked last.')
    expect(pictures(markup)).toEqual(['was:here'])
    expect(markup).not.toContain('data-source-still-right')
  })
  test('while Figma lets us wait, and before the first reading', () => {
    const waiting = { state: 'waiting' as const, seen: null, fileState: 'waiting' as const, waitUntil: '2026-12-20T11:30:00.000Z' }
    const markup = view([frame(waiting)])
    expect(said(markup)).toEqual(['waitsFirst'])
    expect(textOf(markup)).toMatch(/This frame was not read yet: Figma asked Nexgile to wait\. It goes on at .*\d.*\./)
    expect(pictures(markup)).toEqual([])
    expect(textOf(view([frame({ ...waiting, fileState: 'followed', waitUntil: null })]))).toContain('This frame is read from Figma in the next minute.')
    // what was read stays, and says that it may be old
    const old = view([frame({ fileState: 'waiting', waitUntil: waiting.waitUntil })])
    expect(said(old)).toEqual(['waits'])
    expect(pictures(old)).toEqual(['was:here'])
  })
  test('a picture that is not made yet, that Figma did not make, and one for a reader without the project', () => {
    const seen = FRAME.seen!
    expect(textOf(view([frame({ seen: { ...seen, picture: 'waiting' } })]))).toContain('Figma is still making the picture.')
    expect(textOf(view([frame({ seen: { ...seen, picture: 'none' } })]))).toContain('There is no picture of this version.')
    const outside = view([frame()], { projectId: null })
    expect(outside).not.toContain('<img')
    expect(textOf(outside)).toContain('Only people of this project see the picture.')
  })
  test('what was read is no longer kept: its name and its address are', () => {
    const markup = view([frame({}, { frame: null })])
    expect(textOf(markup)).toContain('Checkout / Pay')
    expect(markup).toContain('data-frame-open')
    expect(markup).not.toContain('data-frame-state')
    expect(view([hidden()])).not.toContain('data-frame-open')
  })
  test('a long list of differences shows the first ones, and how many are not named at all', () => {
    const differences = Array.from({ length: 9 }, (_, i): FrameDifference => ({ what: 'added', part: `Field ${i + 1}`, before: null, after: null }))
    const markup = view([frame({ ...FRAME_CHANGED, differences, differenceCount: 60 })])
    expect(textOf(markup)).toContain('New: Field 6')
    expect(textOf(markup)).not.toContain('New: Field 7')
    expect(textOf(markup)).toContain('Show 3 more')
    expect(textOf(view([frame({ ...FRAME_CHANGED, differences: differences.slice(0, 2), differenceCount: 5 })]))).toContain('And 3 more.')
  })
  test('names and words from Figma are text', () => {
    const markup = view([frame({ ...FRAME_CHANGED, differences: [{ what: 'text', part: 'x', before: '<img src=x onerror=alert(1)>', after: '{{part}} <b>new</b>' }] }, { name: '<script>x</script>' })])
    expect(markup).not.toContain('<script>x')
    expect(markup).not.toContain('<b>new')
    expect(markup).not.toContain('onerror=alert(1)>')
  })
})

describe('the words', () => {
  const day = () => 'Dec 20, 2026'
  const time = () => '14:05'
  test('every state of a frame and of its file has its sentences, none of them empty', () => {
    for (const state of FRAME_SOURCE_STATES)
      for (const fileState of FIGMA_FILE_STATES) {
        const words = frameStateWords({ ...FRAME, state, fileState, changedAt: '2026-12-20T10:00:00.000Z', waitUntil: fileState === 'waiting' ? '2026-12-20T11:30:00.000Z' : null }, day, time)
        for (const { key, values } of words) expect([state, fileState, en(key, values)]).toEqual([state, fileState, expect.stringMatching(/^[A-Z][^{}]*\.$/)])
        // a reader is told whenever something is not as it seems
        expect([state, fileState, words.length > 0]).toEqual([state, fileState, state !== 'same' || fileState !== 'followed'])
      }
  })
  test('every kind of difference is a sentence with the part, before and after', () => {
    const one = (over: Partial<FrameDifference>) => {
      const words = differenceWords({ what: 'text', part: 'Button', before: 'Old', after: 'New', ...over })
      return en(words.key, words.values)
    }
    expect(FRAME_DIFFERENCES.map((what) => one({ what }))).toEqual([
      'The text “Old” is now “New”.',
      'Button: “Old” is now “New”.',
      'Button: the component “Old” was replaced by “New”.',
      'New: Button, with “New”',
      'Taken away: Button, with “Old”',
      'Button looks different, such as its colour or its border.',
      'Button: its size was Old and is now New.',
      'Button is in another place of the frame.',
    ])
    expect([one({ what: 'added', after: null }), one({ what: 'added', part: 'Pay', after: 'Pay' }), one({ what: 'removed', before: null }), one({ what: 'component', before: null }), one({ what: 'component', after: null })]).toEqual([
      'New: Button',
      'New: Pay',
      'Taken away: Button',
      'Button is now the component “New”.',
      'Button is no longer the component “Old”.',
    ])
  })
  test('a list is read again soon while a frame or a picture is on its way, and after the wait that Figma asked for', () => {
    const now = Date.parse('2026-12-20T10:00:00.000Z')
    const wait = (...frames: Array<Partial<typeof FRAME>>) => readAgainIn(frames.map((over) => frame(over)), now)
    expect([wait(), wait({}), readAgainIn([source(), code()], now)]).toEqual([null, null, null])
    expect(wait({ state: 'waiting', seen: null })).toBe(10_000)
    expect(wait({ seen: { ...FRAME.seen!, picture: 'waiting' } })).toBe(10_000)
    expect(wait({ state: 'waiting', seen: null, fileState: 'waiting', waitUntil: '2026-12-20T10:01:00.000Z' })).toBe(70_000)
    expect(wait({ state: 'waiting', seen: null, fileState: 'waiting', waitUntil: '2026-12-21T10:01:00.000Z' })).toBe(300_000)
    // nothing comes until somebody mends it
    expect(wait({ state: 'waiting', seen: null, fileState: 'paused' })).toBeNull()
  })
})

describe('adding one', () => {
  test('the link of a frame, also without https; a whole file, another site and nonsense are no frame', () => {
    expect(frameLinkOf(` ${LINK} `)).toBe(LINK)
    expect(frameLinkOf('www.figma.com/file/Made0Up/x?node-id=12%3A3')).toBe('https://www.figma.com/file/Made0Up/x?node-id=12%3A3')
    for (const other of ['', 'https://www.figma.com/design/Made0Up/Checkout', 'https://example.com/design/Made0Up?node-id=1-2', 'https://figma.com.example.com/design/Made0Up?node-id=1-2', 'frame 1']) expect([other, frameLinkOf(other)]).toEqual([other, null])
    const values = { ...emptyValues('1.1', 'frame' as const), link: LINK }
    expect(checkAdd(values)).toEqual({})
    expect(bodyOf(values)).toEqual({ anchor: '1.1', target: { kind: 'frame', link: LINK } })
    expect(checkAdd({ ...values, link: 'https://www.figma.com/design/Made0Up' })).toEqual({ link: { key: 'specs.sources.add.linkInvalid' } })
  })
  test('the field with its hint, and its fault under it', () => {
    const values = { ...emptyValues('1.1', 'frame' as const), link: 'x' }
    const markup = render(createElement(TargetFields, { values, kinds: ['web', 'frame'], faults: checkAdd(values), lists: null, change: noop }))
    expect(textOf(markup)).toContain('Link to the frame')
    expect(textOf(markup)).toContain('This is not the link of a frame.')
    expect(markup).toMatch(/data-add-field="link" aria-invalid="true" aria-describedby="[^"]+-link-error [^"]+-link-hint"/)
  })
  test('each refusal of a frame in words', () => {
    const words = (error: unknown) => {
      const problem = sourceProblem(error)
      return en(problem.key, problem.values)
    }
    const refused = (problem: string) => words({ status: 422, code: 'source_refused', details: { problem } })
    expect(refused('figma_file_not_chosen')).toBe('This project does not read that file yet. Add it first in the project’s settings, under Figma.')
    for (const problem of ['link_invalid', 'frame_not_found', 'frame_not_ready', 'frame_not_read', 'frame_too_large']) expect([problem, refused(problem) === en('specs.sources.errors.refused')]).toEqual([problem, false])
    expect(words({ status: 409, code: 'conflict', details: { reason: 'no_frame' } })).toBe('There is nothing new to take over: the frame is no longer in the file.')
    expect(words({ status: 422, code: 'limit_reached', details: { limit: 'figma_frames_per_file', max: 200 } })).toBe('At most 200 frames of one file can be sources. Remove one first, or use another file.')
    expect(words({ status: 422, code: 'limit_reached', details: { limit: 'requirement_sources', max: 50 } })).toBe('No more sources can be added here: at most 50.')
  })
})
