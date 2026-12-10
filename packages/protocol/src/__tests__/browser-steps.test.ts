/**
 * BRW-05: the step rail's bookkeeping, words and limits (the Coding Agent's StepLog and
 * captionForBrowserCall, for OpenCode's `browser_tool` commands).
 */
import { describe, expect, it } from 'bun:test'
import {
  BROWSER_STEPS_KEPT,
  StepLog,
  captionForBrowserCommand,
  clampStepSummary,
  displayStepUrl,
  droppedStepCount,
  isBrowserStepCommand,
  stepDurationLabel,
  stepHostLabel,
  summarizeBrowserStepFailure,
  type BrowserStep,
} from '../browser-steps'

describe('StepLog', () => {
  it('numbers steps from the first, finishes them with how long they took, and adds notes', () => {
    const changes: BrowserStep[] = []
    const log = new StepLog('b1', step => changes.push(step))
    const click = log.start('click', 'Click “Sign in”', 1_000)
    expect(click).toMatchObject({ id: 'b1#1', index: 1, status: 'running', command: 'click', startedAt: 1_000 })
    log.finish(click.id, { ok: true, url: 'http://127.0.0.1/app' }, 1_250)
    const note = log.note('You took over the session', {}, 2_000)
    const fill = log.start('fill', 'Fill in “Email”', 3_000)
    log.finish(fill.id, { ok: false, summary: '  Element @e9\n not found  ' }, 3_100)

    expect(log.list().map(s => [s.index, s.status, s.durationMs, s.summary])).toEqual([
      [1, 'ok', 250, undefined],
      [2, 'note', undefined, undefined],
      [3, 'error', 100, 'Element @e9 not found'],
    ])
    expect(note.status).toBe('note')
    expect(changes.map(c => `${c.index}:${c.status}`)).toEqual(['1:running', '1:ok', '2:note', '3:running', '3:error'])
    // A finish for a step no longer kept changes nothing
    expect(log.finish('b1#99', { ok: true })).toBeUndefined()
  })

  it('keeps the latest steps and says how many were dropped; only the newest keep thumbnails', () => {
    const log = new StepLog('b2', () => {}, { kept: 5, thumbnails: 2 })
    for (let i = 0; i < 8; i++) {
      const step = log.start('click', `Click ${i + 1}`)
      log.setThumbnail(step.id, { data: 'x', width: 1, height: 1 })
    }
    const steps = log.list()
    expect(steps.map(s => s.index)).toEqual([4, 5, 6, 7, 8])
    expect(droppedStepCount(steps)).toBe(3)
    expect(steps.filter(s => s.thumbnail).map(s => s.index)).toEqual([7, 8])
    expect(droppedStepCount([])).toBe(0)
    expect(BROWSER_STEPS_KEPT).toBe(300)
  })

  it('lists the files its steps produced', () => {
    const log = new StepLog('b3')
    const shot = log.start('screenshot', 'Take a screenshot')
    log.finish(shot.id, { ok: true, artifact: { kind: 'screenshot', path: '/tmp/a.png' } })
    log.note('The page downloaded report.csv', { artifact: { kind: 'download', path: '/tmp/report.csv' } })
    expect(log.artifactPaths()).toEqual(['/tmp/a.png', '/tmp/report.csv'])
  })
})

describe('captionForBrowserCommand', () => {
  const names: Record<string, string> = { '@e3': 'Sign in', '@e5': 'Password' }
  const nameOf = (ref: string) => names[ref]

  it('names elements from the last snapshot and never shows a typed value', () => {
    expect(captionForBrowserCommand(['click', '@e3'], nameOf)).toBe('Click “Sign in”')
    expect(captionForBrowserCommand(['click', '@e7'], nameOf)).toBe('Click @e7')
    expect(captionForBrowserCommand(['fill', '@e5', 'hunter2'], nameOf)).toBe('Fill in “Password”')
    expect(captionForBrowserCommand(['type', 'secret text'])).toBe('Type into the focused field')
    expect(captionForBrowserCommand(['paste', 'secret'])).toBe('Paste into the focused field')
    expect(captionForBrowserCommand(['set-clipboard', 'secret'])).toBe('Write to the clipboard')
    expect(captionForBrowserCommand(['evaluate', 'document.cookie'])).toBe('Run JavaScript in the page')
    expect(captionForBrowserCommand(['select', '@e3', 'gold'], nameOf)).toBe('Choose an option in “Sign in”')
  })

  it('shows a URL by host and path, without credentials or query', () => {
    expect(captionForBrowserCommand(['navigate', 'https://user:pw@example.com/a/b?token=1'])).toBe('Open example.com/a/b')
    expect(captionForBrowserCommand(['navigate', 'http://127.0.0.1:4780/'])).toBe('Open 127.0.0.1:4780')
    expect(captionForBrowserCommand(['navigate'])).toBe('Open a page')
  })

  it('words every other command', () => {
    expect(captionForBrowserCommand(['open'])).toBe('Open the browser')
    expect(captionForBrowserCommand(['snapshot'])).toBe('Read the page')
    expect(captionForBrowserCommand(['find', 'login', 'button'])).toBe('Find “login button”')
    expect(captionForBrowserCommand(['click-at', '350', '200'])).toBe('Click at 350, 200')
    expect(captionForBrowserCommand(['drag', '1', '2', '3', '4'])).toBe('Drag from 1, 2 to 3, 4')
    expect(captionForBrowserCommand(['upload', '@e3', '/a.pdf', '/b.pdf'])).toBe('Upload 2 files')
    expect(captionForBrowserCommand(['screenshot', '--annotated'])).toBe('Take an annotated screenshot')
    expect(captionForBrowserCommand(['screenshot-region', '--ref', '@e3'], nameOf)).toBe('Take a screenshot of “Sign in”')
    expect(captionForBrowserCommand(['window-resize', '1440', '900'])).toBe('Resize to 1440 × 900')
    expect(captionForBrowserCommand(['wait', 'text', 'Welcome', '5000'])).toBe('Wait for “Welcome”')
    expect(captionForBrowserCommand(['wait', 'network-idle'])).toBe('Wait until the network is quiet')
    expect(captionForBrowserCommand(['key', 'k', 'meta'])).toBe('Press Meta+k')
    expect(captionForBrowserCommand(['key', 'Enter'])).toBe('Press Enter')
    expect(captionForBrowserCommand(['key', 'a b c'])).toBe('Press a key')
    expect(captionForBrowserCommand(['downloads', 'wait'])).toBe('Wait for a download')
    expect(captionForBrowserCommand(['scroll', 'down', '800'])).toBe('Scroll down')
    expect(captionForBrowserCommand(['back'])).toBe('Go back')
    expect(captionForBrowserCommand(['windows'])).toBe('List the browser windows')
    expect(captionForBrowserCommand(['frobnicate'])).toBe('Run “frobnicate”')
  })

  it('help is no step', () => {
    expect(isBrowserStepCommand(['--help'])).toBe(false)
    expect(isBrowserStepCommand([])).toBe(false)
    expect(isBrowserStepCommand(['snapshot'])).toBe(true)
  })
})

describe('step helpers', () => {
  it('summarizes a failure in one line, the failing command of a batch first', () => {
    expect(summarizeBrowserStepFailure('Error: Element @e9 not found.\nMore detail')).toBe('Element @e9 not found.')
    expect(summarizeBrowserStepFailure('Filled @e1\nClicked @e2\n\nCommand 3 of 3 failed: Timed out waiting for text')).toBe('Timed out waiting for text')
    expect(summarizeBrowserStepFailure(undefined)).toBeUndefined()
    expect(clampStepSummary('x'.repeat(400))!.length).toBe(160)
  })

  it('formats durations and hosts like the Coding Agent', () => {
    expect(stepDurationLabel(1_234)).toBe('1.2 s')
    expect(stepDurationLabel(45_000)).toBe('45 s')
    expect(stepDurationLabel(125_000)).toBe('2 min 05 s')
    expect(stepHostLabel('http://127.0.0.1:4780/form')).toBe('127.0.0.1:4780')
    expect(stepHostLabel(undefined)).toBeUndefined()
    expect(displayStepUrl('https://a:b@example.com/x')).toBe('https://example.com/x')
  })
})
