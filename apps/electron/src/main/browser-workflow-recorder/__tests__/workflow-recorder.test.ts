/**
 * Workflow recording (issue #76): merging reported steps, the recorder's handling of a tab, and
 * the skill it saves. The capture script itself runs against a real page in the e2e test.
 */

import { afterEach, describe, expect, it } from 'bun:test'
import { EventEmitter } from 'events'
import { mkdtempSync, readFileSync, rmSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import matter from 'gray-matter'
import type { RecordedStep } from '@nexgile/app-ui/shared/browser-workflow-types'
import { WorkflowRecorder, buildWorkflowSkill, isAppPageUrl, isRecordablePageUrl, describeStep, mergeStep, parseDialogAnswer, parseReportedStep, saveWorkflowSkill, workflowSlug, type RecordableContents } from '..'
import { WORKFLOW_SIGNAL_PREFIX } from '../capture-script'

const button = { role: 'button', name: 'Search', selector: '#go' }
const field = { role: 'text box', name: 'Query', selector: 'input[name="q"]' }

describe('merging steps', () => {
  it('keeps the final value typed in a field', () => {
    let steps: RecordedStep[] = []
    steps = mergeStep(steps, { type: 'fill', target: field, value: 'ca', at: 1 })
    steps = mergeStep(steps, { type: 'fill', target: field, value: 'cats', at: 2 })
    expect(steps).toEqual([{ type: 'fill', target: field, value: 'cats', at: 2 }])
  })

  it('treats a page change right after a click as part of the click', () => {
    let steps: RecordedStep[] = [{ type: 'navigate', url: 'https://a.example/', at: 0 }]
    steps = mergeStep(steps, { type: 'click', target: button, at: 10_000 })
    steps = mergeStep(steps, { type: 'navigate', url: 'https://a.example/results', at: 10_500 })
    expect(steps.map(s => s.type)).toEqual(['navigate', 'click'])
    // Typed in the address bar later: a step of its own
    steps = mergeStep(steps, { type: 'navigate', url: 'https://b.example/', at: 30_000 })
    expect(steps.at(-1)).toEqual({ type: 'navigate', url: 'https://b.example/', at: 30_000 })
  })

  it('ignores reloads, folds redirects and skips non-web pages', () => {
    let steps: RecordedStep[] = [{ type: 'navigate', url: 'https://a.example/', at: 1_000 }]
    steps = mergeStep(steps, { type: 'navigate', url: 'https://a.example/', at: 3_000 })
    expect(steps).toHaveLength(1)
    steps = mergeStep(steps, { type: 'navigate', url: 'https://a.example/home', at: 3_500 })
    expect(steps).toEqual([{ type: 'navigate', url: 'https://a.example/home', at: 3_500 }])
    expect(mergeStep(steps, { type: 'navigate', url: 'about:blank', at: 20_000 })).toBe(steps)
  })
})

describe('describing steps', () => {
  it('says each step the way the agent should repeat it', () => {
    expect(describeStep({ type: 'navigate', url: 'https://a.example/', at: 0 })).toBe('Go to https://a.example/')
    expect(describeStep({ type: 'click', target: button, at: 0 })).toBe('Click the button "Search" (`#go`)')
    expect(describeStep({ type: 'fill', target: field, value: 'say "hi"', at: 0 })).toBe('Type "say \\"hi\\"" in the text box "Query" (`input[name="q"]`)')
    expect(describeStep({ type: 'select', target: { role: 'list', name: 'Colour' }, value: 'Blue', at: 0 })).toBe('Choose "Blue" in the list "Colour"')
    expect(describeStep({ type: 'check', target: { role: 'checkbox', name: 'Remember me' }, checked: true, at: 0 })).toBe('Tick the checkbox "Remember me"')
    expect(describeStep({ type: 'key', key: 'Enter', target: field, at: 0 })).toContain('Press Enter in the text box "Query"')
    expect(describeStep({ type: 'click', target: button, at: 0 }, { hints: false })).toBe('Click the button "Search"')
  })

  it('never writes a password, only that one is needed', () => {
    const text = describeStep({ type: 'fill', target: { role: 'password field', name: 'Password' }, value: '', secret: true, at: 0 })
    expect(text).toContain('Enter the password or code in the password field "Password"')
    expect(text).toContain('ask the user')
  })
})

describe('the saved skill', () => {
  const dirs: string[] = []
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

  const steps: RecordedStep[] = [
    { type: 'navigate', url: 'https://shop.example/', at: 0 },
    { type: 'fill', target: field, value: 'socks', at: 1 },
    { type: 'key', key: 'Enter', target: field, at: 2 },
    { type: 'fill', target: { role: 'password field', name: 'Password' }, value: '', secret: true, at: 3 },
  ]

  it('is a skill with a name, a description and numbered steps', () => {
    const md = buildWorkflowSkill({ name: 'Find socks', description: 'Search the shop for socks', steps }, new Date('2026-11-09T10:00:00Z'))
    const parsed = matter(md)
    expect(parsed.data).toMatchObject({ name: 'Find socks', description: 'Search the shop for socks', icon: '⏺️' })
    expect(parsed.content).toContain('recorded in the browser on 2026-11-09')
    expect(parsed.content).toContain('1. Go to https://shop.example/\n2. Type "socks" in the text box "Query"')
    expect(parsed.content).toContain('3. Press Enter')
    expect(parsed.content).toContain('snapshot')
  })

  it('describes itself when the user gave no description', () => {
    const parsed = matter(buildWorkflowSkill({ name: 'Find socks', steps }))
    expect(parsed.data.description).toBe('Repeats a browser workflow recorded on shop.example (4 steps).')
  })

  it('is saved in its own folder without replacing another skill', () => {
    const skillsDir = mkdtempSync(join(tmpdir(), 'nexgile-workflow-'))
    dirs.push(skillsDir)
    mkdirSync(join(skillsDir, 'find-socks'))
    const result = saveWorkflowSkill(skillsDir, { name: '  Find   socks ', steps })
    expect(result).toEqual({ slug: 'find-socks-2', name: 'Find socks', path: join(skillsDir, 'find-socks-2', 'SKILL.md') })
    expect(readFileSync(result.path, 'utf8')).toContain('# Find socks')
    expect(() => saveWorkflowSkill(skillsDir, { name: 'x', steps: [] })).toThrow('no steps')
    expect(() => saveWorkflowSkill(skillsDir, { name: ' ', steps })).toThrow('name')
  })

  it('makes folder names from any name', () => {
    expect(workflowSlug('Réserver une table!')).toBe('reserver-une-table')
    expect(workflowSlug('日本語')).toBe('recorded-workflow')
    expect(workflowSlug('a', new Set(['a', 'a-2']))).toBe('a-3')
  })
})

class FakeTab extends EventEmitter implements RecordableContents {
  scripts: string[] = []
  destroyed = false
  constructor(public url: string) { super() }
  getURL() { return this.url }
  isDestroyed() { return this.destroyed }
  async executeJavaScriptInIsolatedWorld(_world: number, scripts: Array<{ code: string }>) {
    this.scripts.push(...scripts.map(s => s.code))
    return undefined
  }
  /** What the capture script would print for a step */
  report(signal: string, step: unknown) {
    this.emit('console-message', {}, 0, signal + JSON.stringify(step), 1, 'page')
  }
  signal(): string {
    const match = /const SIGNAL = "([^"]+)"/.exec(this.scripts.at(-1) ?? '')
    return JSON.parse(`"${match?.[1] ?? ''}"`)
  }
}

describe('recording a tab', () => {
  it('collects what the page reports and the pages it goes to', () => {
    let now = 100_000
    const recorder = new WorkflowRecorder(() => now)
    const tab = new FakeTab('https://shop.example/')
    recorder.start('tab-1', tab)
    expect(tab.scripts).toHaveLength(1)
    const signal = tab.signal()
    expect(signal.startsWith(WORKFLOW_SIGNAL_PREFIX)).toBe(true)

    tab.report(signal, { type: 'fill', target: field, value: 'socks' })
    tab.report(signal, { type: 'key', key: 'Enter', target: field })
    now += 300
    tab.emit('did-navigate', {}, 'https://shop.example/search?q=socks')
    tab.emit('dom-ready')
    expect(tab.scripts).toHaveLength(2) // injected again on the new page
    now += 20_000
    tab.emit('did-navigate', {}, 'https://shop.example/cart')
    // Not the recorder's: another signal, plain page logs, junk
    tab.report(`${WORKFLOW_SIGNAL_PREFIX}forged:`, { type: 'click', target: button })
    tab.emit('console-message', {}, 0, 'hello from the page', 1, 'page')
    tab.report(signal, { type: 'teleport' })

    expect(recorder.status()).toMatchObject({ recording: true, instanceId: 'tab-1' })
    const steps = recorder.stop()
    expect(steps.map(step => describeStep(step))).toEqual([
      'Go to https://shop.example/',
      'Type "socks" in the text box "Query" (`input[name="q"]`)',
      'Press Enter in the text box "Query" (`input[name="q"]`)',
      'Go to https://shop.example/cart',
    ])
    expect(recorder.status()).toEqual({ recording: false, instanceId: null, steps: [] })
    expect(tab.listenerCount('console-message')).toBe(0)
    expect(tab.scripts.at(-1)).toContain('= null')
  })

  it('records the answer to a page\'s question, which the tab reports and not the page (#1257)', () => {
    let now = 100_000
    const recorder = new WorkflowRecorder(() => now)
    const tab = new FakeTab('https://shop.example/orders')
    recorder.start('tab-1', tab, 'test')
    const signal = tab.signal()
    tab.report(signal, { type: 'click', target: button })
    now += 30_000 // the person reads the question first
    tab.emit('page-dialog-answered', {}, { kind: 'confirm', accept: true, text: '' })
    now += 200
    tab.emit('did-navigate', {}, 'https://shop.example/orders?deleted=1')
    tab.report(signal, { type: 'click', target: button })
    tab.emit('page-dialog-answered', {}, { kind: 'prompt', accept: true, text: 'x'.repeat(3_000) })
    tab.emit('page-dialog-answered', {}, { kind: 'prompt', accept: false, text: 'typed, then cancelled' })
    // Not an answer: an unknown kind, no answer, junk
    tab.emit('page-dialog-answered', {}, { kind: 'print', accept: true })
    tab.emit('page-dialog-answered', {}, { kind: 'confirm' })
    tab.emit('page-dialog-answered', {}, 'yes')
    const steps = recorder.stop()
    expect(steps.map(step => step.type)).toEqual(['navigate', 'click', 'dialog', 'navigate', 'click', 'dialog', 'dialog'])
    expect(steps[2]).toEqual({ type: 'dialog', kind: 'confirm', accept: true, at: 130_000 })
    expect(steps[3]).toMatchObject({ url: 'https://shop.example/orders?deleted=1', caused: true })
    expect(steps[5]).toMatchObject({ kind: 'prompt', accept: true })
    expect((steps[5] as { value: string }).value).toHaveLength(2_000)
    expect(steps[6]).toEqual({ type: 'dialog', kind: 'prompt', accept: false, at: 130_200 })
    expect(tab.listenerCount('page-dialog-answered')).toBe(0)
    expect(parseDialogAnswer({ kind: 'beforeunload', accept: false, text: 'ignored' }, 7)).toEqual({ type: 'dialog', kind: 'beforeunload', accept: false, at: 7 })
    expect(parseDialogAnswer({ kind: 'alert', accept: 'yes' }, 7)).toBeNull()
    expect(parseDialogAnswer(null, 7)).toBeNull()
  })

  it('leaves a typed password out of the address of the page that follows (#1121)', () => {
    const now = 100_000
    const recorder = new WorkflowRecorder(() => now)
    const tab = new FakeTab('https://shop.example/reset?token=made-up-link-token')
    recorder.start('tab-1', tab, 'test')
    const signal = tab.signal()
    tab.report(signal, { type: 'fill', target: field, value: 'Canal St' })
    // The word the person typed never reaches the recorder; the form's own name for the field does
    tab.report(signal, { type: 'fill', target: { role: 'password field', name: 'Geheimwort' }, value: '', secret: true, field: 'gw' })
    tab.report(signal, { type: 'click', target: button })
    tab.emit('did-navigate', {}, 'https://shop.example/thanks?q=Canal+St&gw=made-up-word&page=2')
    const steps = recorder.stop()
    expect(JSON.stringify(steps)).not.toContain('made-up')
    expect(steps[0]).toEqual({ type: 'navigate', url: 'https://shop.example/reset?token=', withheld: ['token'], at: 0 })
    expect(steps.at(-1)).toEqual({ type: 'navigate', url: 'https://shop.example/thanks?q=Canal+St&gw=&page=2', withheld: ['gw'], caused: true, at: now })
    expect(describeStep(steps.at(-1)!)).toBe('The page goes to https://shop.example/thanks?q=Canal+St&gw=&page=2 (recorded without the value of "gw")')
    expect(describeStep(steps[0]!)).toBe('Go to https://shop.example/reset?token=. It was recorded without the value of "token": ask the user for a complete address')
  })

  it('stops when the tab closes, and one recording at a time', () => {
    const recorder = new WorkflowRecorder()
    const first = new FakeTab('about:blank')
    recorder.start('tab-1', first)
    expect(recorder.status().steps).toEqual([])
    const second = new FakeTab('https://b.example/')
    recorder.start('tab-2', second)
    expect(first.listenerCount('did-navigate')).toBe(0)
    second.emit('destroyed')
    expect(recorder.isRecording).toBe(false)
  })

  it('leaves out the app\'s own new-tab page (QA 2026-11-10 item 18)', () => {
    const recorder = new WorkflowRecorder()
    // A new tab shows the app's empty page, from its files in a build or the dev server
    const tab = new FakeTab('file:///C:/Program%20Files/Nexgile%20Code/resources/app.asar/dist/renderer/browser-empty-state.html')
    recorder.start('tab-1', tab)
    expect(recorder.status().steps).toEqual([])
    expect(tab.scripts).toHaveLength(0) // nothing listens on the app's page
    tab.report(tab.signal(), { type: 'click', target: button })
    tab.url = 'https://shop.example/'
    tab.emit('did-navigate', {}, tab.url)
    tab.emit('dom-ready')
    tab.report(tab.signal(), { type: 'click', target: button })
    // Back to a new tab page and its clicks: not recorded
    tab.url = 'http://localhost:5173/browser-empty-state.html'
    tab.emit('did-navigate', {}, tab.url)
    tab.report(tab.signal(), { type: 'click', target: field })
    expect(recorder.stop().map(step => describeStep(step))).toEqual([
      'Go to https://shop.example/',
      'Click the button "Search" (`#go`)',
    ])
  })

  it('tells the app\'s pages from the user\'s', () => {
    expect(isAppPageUrl('file:///opt/Nexgile%20Code/resources/app.asar/dist/renderer/browser-empty-state.html')).toBe(true)
    expect(isAppPageUrl('http://localhost:5173/browser-empty-state.html')).toBe(true)
    expect(isAppPageUrl('https://example.com/browser-empty-state.html.backup')).toBe(false)
    expect(isRecordablePageUrl('https://example.com/')).toBe(true)
    expect(isRecordablePageUrl('file:///home/me/report.html')).toBe(true)
    expect(isRecordablePageUrl('about:blank')).toBe(false)
    expect(isRecordablePageUrl('data:text/html,hi')).toBe(false)
    // The handler adds the app's renderer folder
    const recorder = new WorkflowRecorder(Date.now, url => url.startsWith('file:///app/dist/renderer/'))
    const tab = new FakeTab('file:///app/dist/renderer/other-page.html')
    recorder.start('tab-1', tab)
    expect(recorder.status().steps).toEqual([])
    recorder.stop()
  })

  it('accepts only well-formed steps', () => {
    expect(parseReportedStep({ type: 'click', target: { role: 'button' } }, 5)).toEqual({ type: 'click', target: { role: 'button', name: '' }, at: 5 })
    expect(parseReportedStep({ type: 'click' }, 5)).toBeNull()
    expect(parseReportedStep({ type: 'fill', target: field, value: 'secret', secret: true }, 5)).toEqual({ type: 'fill', target: field, value: '', secret: true, at: 5 })
    expect(parseReportedStep('click', 5)).toBeNull()
  })
})
