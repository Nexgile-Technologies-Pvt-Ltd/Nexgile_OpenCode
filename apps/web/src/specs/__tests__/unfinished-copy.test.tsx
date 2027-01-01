/** #2408: what the home of a copy that is not whole says, for each way it can stand, and how it ends. What it does when somebody presses is in `e2e/specs/specs-project-copy.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import { COPY_INTERRUPTED, PROJECT_COPY_PARTS, type ProjectCopy, type UnfinishedProjectCopy } from '@nexgile/platform-client'
import { CopyEnded, endOf, UnfinishedCopyView } from '../home/UnfinishedCopy'
import { en, render, textOf } from './fixtures'

const nothing = () => {}
const copy = (overrides: Partial<UnfinishedProjectCopy> = {}): UnfinishedProjectCopy => ({
  state: 'failed',
  done: ['product', 'steering'],
  left: ['features', 'labels'],
  failedPart: 'features',
  error: COPY_INTERRUPTED,
  source: { key: 'SHOP', name: 'Shop' },
  rest: 'yes',
  ...overrides,
})
const shown = (state: UnfinishedProjectCopy, props: Partial<Parameters<typeof UnfinishedCopyView>[0]> = {}) =>
  render(<UnfinishedCopyView copy={state} isRunning={state.state === 'running'} problem={null} className="" onRest={nothing} onKeep={nothing} onArchive={nothing} {...props} />)
const buttons = (html: string) => ['rest', 'keep', 'archive'].filter(name => html.includes(`data-copy-${name}=""`))

describe('a copy that stopped', () => {
  test('at which part and why, what is missing and what is there, and the three ways on', () => {
    const html = shown(copy())
    const text = textOf(html)
    expect(html).toContain('data-unfinished-copy="failed"')
    for (const words of [en('specs.project.copy.rest.title'), en('specs.project.copy.rest.stoppedOf', { name: 'Shop', part: 'Feature documents' }), en('specs.project.copy.interrupted'), 'Feature documents and Labels', 'Product documents and Steering documents', en('specs.project.copy.rest.how', { name: 'Shop' })]) expect(text).toContain(words)
    expect(buttons(html)).toEqual(['rest', 'keep', 'archive'])
  })

  test('says why with the words of its code: no room, a limit, and one that nobody knows', () => {
    expect(textOf(shown(copy({ error: 'quota_exceeded' })))).toContain(en('specs.project.copy.noRoom'))
    expect(textOf(shown(copy({ error: 'limit_reached' })))).toContain(en('specs.project.errors.limitReached'))
    expect(textOf(shown(copy({ error: 'internal' })))).toContain(en('specs.project.errors.unexpected'))
    expect(textOf(shown(copy({ error: null })))).toContain(en('specs.project.errors.unexpected'))
  })

  test('before its first part: nothing was copied', () => {
    const text = textOf(shown(copy({ done: [], left: [...PROJECT_COPY_PARTS], failedPart: 'product' })))
    expect(text).toContain(en('specs.project.copy.nothingCopied'))
    for (const part of PROJECT_COPY_PARTS) expect(text).toContain(en(`specs.project.copy.parts.${part}`))
  })

  test('the old project is gone, or closed to the person: no Copy the rest, no name, and why', () => {
    const html = shown(copy({ source: null, rest: 'noSource' }))
    expect(buttons(html)).toEqual(['keep', 'archive'])
    expect(textOf(html)).toContain(en('specs.project.copy.rest.stopped', { part: 'Feature documents' }))
    expect(textOf(html)).toContain(en('specs.project.copy.rest.noSource'))
    expect(textOf(html)).not.toContain('undefined')
    expect(html).not.toContain('{{')
  })

  test('whoever may make no project cannot copy the rest either', () => {
    const html = shown(copy({ rest: 'notAllowed' }))
    expect(buttons(html)).toEqual(['keep', 'archive'])
    expect(textOf(html)).toContain(en('specs.project.copy.rest.notAllowed'))
  })

  test('a refusal stands above the buttons', () => {
    const html = shown(copy(), { problem: { key: 'specs.project.copy.noRoom' } })
    expect(html.indexOf('data-specs-problem')).toBeGreaterThan(-1)
    expect(html.indexOf('data-specs-problem')).toBeLessThan(html.indexOf('data-copy-rest=""'))
  })
})

describe('a copy that goes on', () => {
  test('says how many parts are there, and offers nothing to press', () => {
    for (const html of [shown(copy({ state: 'running', failedPart: null, error: null })), shown(copy(), { isRunning: true })]) {
      expect(html).toContain('data-unfinished-copy="running"')
      expect(textOf(html)).toContain(en('specs.project.copy.rest.running'))
      expect(textOf(html)).toContain(en('specs.project.copy.rest.progress', { count: 4, done: '2', all: '4' }))
      expect(html).toMatch(/role="status"[^>]*data-copy-progress="2"/)
      expect(buttons(html)).toEqual([])
    }
  })
})

describe('how it ends', () => {
  const answer = (overrides: Partial<ProjectCopy> = {}) => ({ status: 'done' as const, failedPart: null, error: null, done: ['product', 'steering', 'features', 'labels'] as ProjectCopy['done'], counts: [], ...overrides })

  test('whole, with what was there already and the automations left out', () => {
    expect(endOf(answer(), ['features', 'labels'])).toEqual({ kind: 'whole', outcome: expect.objectContaining({ skipped: 0, stayed: 0 }) })
    const end = endOf(answer({ counts: [{ part: 'labels', copied: 7, skipped: 1 }, { part: 'automations', copied: 0, skipped: 2 }] }), ['features', 'labels'])!
    const text = textOf(render(<CopyEnded end={end} className="" />))
    expect(text).toContain(en('specs.project.copy.rest.whole'))
    expect(text).toContain(en('specs.project.copy.stayed', { count: 1 }))
    expect(text).toContain(en('specs.project.copy.skipped', { count: 2 }))
  })

  test('not yet, when it stopped again', () => {
    expect(endOf(answer({ status: 'failed', failedPart: 'labels', error: 'limit_reached', done: ['product', 'steering', 'features'] }), ['features', 'labels'])).toBeNull()
  })

  test('kept as it is by somebody else in the same moment: nothing says that everything is there', () => {
    const end = endOf(answer({ done: ['product', 'steering'] }), ['features', 'labels'])
    expect(end).toEqual({ kind: 'kept' })
    expect(textOf(render(<CopyEnded end={end!} className="" />))).toBe(en('specs.project.copy.rest.kept'))
  })
})
