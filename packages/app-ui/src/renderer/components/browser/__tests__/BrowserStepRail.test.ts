/**
 * The Browser panel's step rail (BRW-05): each step with its status, words, page, thumbnail and
 * link, and the line for steps no longer listed. Following the newest step and opening a file are
 * checked in the running app (e2e/browser-steps.e2e.ts). Without the app's i18n set up, t() gives
 * the keys.
 */
import { describe, expect, it } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { BrowserStep } from '@nexgile/shared/protocol'
import { BrowserStepRail } from '../BrowserStepRail'

const render = (steps: BrowserStep[]) => renderToStaticMarkup(createElement(BrowserStepRail, { steps, onOpenArtifact: () => {}, onClose: () => {} }))

describe('BrowserStepRail', () => {
  it('says what it will show before the first step', () => {
    const html = render([])
    expect(html).toContain('data-browser-steps')
    expect(html).toContain('browser.steps.empty')
    expect(html).toContain('browser.steps.close')
  })

  it('shows each step with its status, words, time, page, picture and file', () => {
    const html = render([
      { id: 'b#1', index: 1, command: 'navigate', label: 'Open 127.0.0.1:4780/form', status: 'ok', startedAt: 1, durationMs: 1234, url: 'http://127.0.0.1:4780/form', thumbnail: { data: 'AAAA', width: 200, height: 150 } },
      { id: 'b#2', index: 2, command: 'click', label: 'Click “Send”', status: 'error', startedAt: 2, durationMs: 40, summary: 'Element @e9 not found.' },
      { id: 'b#3', index: 3, label: 'You took over the session', status: 'note', startedAt: 3 },
      { id: 'b#4', index: 4, command: 'screenshot', label: 'Take a screenshot', status: 'running', startedAt: 4, artifact: { kind: 'screenshot', path: '/tmp/s.png' } },
    ])
    expect(html).toContain('aria-label="1. Open 127.0.0.1:4780/form"')
    expect(html).toContain('data-step-status="ok"')
    expect(html).toContain('browser.steps.status.ok')
    expect(html).toContain('browser.steps.status.error')
    expect(html).toContain('browser.steps.status.note')
    expect(html).toContain('browser.steps.status.running')
    expect(html).toContain('1.2 s · 127.0.0.1:4780')
    expect(html).toContain('Element @e9 not found.')
    expect(html).toContain('src="data:image/jpeg;base64,AAAA"')
    expect(html).toContain('browser.steps.open.screenshot')
    expect(html).toContain('title="/tmp/s.png"')
    expect(html).not.toContain('data-steps-dropped')
  })

  it('says which steps are no longer listed', () => {
    const html = render([{ id: 'b#301', index: 301, label: 'Go back', status: 'ok', startedAt: 1 }])
    expect(html).toContain('data-steps-dropped')
    expect(html).toContain('browser.steps.dropped')
  })
})
