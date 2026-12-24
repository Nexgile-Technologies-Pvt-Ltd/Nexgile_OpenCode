/**
 * RUN-18 step 6: the page of a runner browser as the workflow recorder's `RecordableContents`, on a fake
 * page and a fake CDP session (no Chromium; `browser-features.integration.test.ts` records on Chromium).
 *
 * - The script runs in an isolated world of the main frame named for this adapter, never with universal
 *   access, in that world's context; a script that throws rejects with its first line.
 * - `console-message` comes only from this adapter's worlds (the page's own console, and another member's
 *   world, never reach it), as Electron's details.
 * - `did-navigate` only for the main frame, with the hash; `dom-ready` on DOMContentLoaded.
 * - `destroyed` once when the page closes or crashes, or on `destroy()`; the session is let go of, the
 *   listeners dropped, the address empty and a script refused.
 * - The desktop's `WorkflowRecorder` records through it unchanged.
 */

import { describe, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import type { CDPSession, Page } from 'playwright-core'
import { STOP_CAPTURE_SCRIPT, WORKFLOW_RECORDER_WORLD_ID } from '@nexgile/server-core/browser/workflow-recorder/capture-script'
import { WorkflowRecorder } from '@nexgile/server-core/browser/workflow-recorder'
import { pageWorkflowContents, WORKFLOW_WORLD_PREFIX } from '../workflow-contents'

class FakeSession extends EventEmitter {
  sent: Array<{ method: string; params?: Record<string, unknown> }> = []
  detached = 0
  nextContext = 40
  failOn: string | null = null
  evaluate: (params: Record<string, unknown>) => unknown = () => ({ result: { value: 'done' } })
  /** The world each name was given (the same name, the same world, as Chromium does). */
  worlds = new Map<string, number>()

  async send(method: string, params?: Record<string, unknown>): Promise<unknown> {
    this.sent.push({ method, ...(params ? { params } : {}) })
    if (method === this.failOn) throw new Error(`${method} failed`)
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main-frame' } } }
    if (method === 'Page.createIsolatedWorld') {
      const name = String(params?.worldName)
      const id = this.worlds.get(name) ?? this.nextContext++
      this.worlds.set(name, id)
      return { executionContextId: id }
    }
    if (method === 'Runtime.evaluate') return this.evaluate(params ?? {})
    return {}
  }

  async detach(): Promise<void> {
    this.detached++
  }
}

class FakePage extends EventEmitter {
  closed = false
  address = 'https://staging.example.com/tasks'
  url(): string {
    return this.address
  }
  isClosed(): boolean {
    return this.closed
  }
}

async function setup() {
  const session = new FakeSession()
  const page = new FakePage()
  const contents = await pageWorkflowContents(page as unknown as Page, { openSession: async () => session as unknown as CDPSession })
  const seen: Array<[string, unknown[]]> = []
  for (const event of ['console-message', 'did-navigate', 'dom-ready', 'destroyed', 'page-dialog-answered']) contents.on(event, (...args: unknown[]) => seen.push([event, args]))
  return { session, page, contents, seen }
}

const consoleCall = (executionContextId: number, text: string, type = 'debug') => ({ type, executionContextId, args: [{ type: 'string', value: text }] })

describe('pageWorkflowContents (RUN-18 step 6)', () => {
  test('listens on its own CDP session: Page and Runtime are enabled once', async () => {
    const { session } = await setup()
    expect(session.sent.map(s => s.method)).toEqual(['Page.enable', 'Runtime.enable'])
  })

  test('runs scripts in an isolated world of the main frame, named for this adapter, without universal access', async () => {
    const { session, contents } = await setup()
    session.evaluate = (params) => ({ result: { value: `ran ${String(params.expression)}` } })
    expect(await contents.executeJavaScriptInIsolatedWorld(WORKFLOW_RECORDER_WORLD_ID, [{ code: 'one' }, { code: 'two' }])).toBe('ran two')
    const world = session.sent.find(s => s.method === 'Page.createIsolatedWorld')!.params!
    expect(world.frameId).toBe('main-frame')
    expect(world.grantUniveralAccess).toBe(false)
    expect(String(world.worldName)).toMatch(new RegExp(`^${WORKFLOW_WORLD_PREFIX}${WORKFLOW_RECORDER_WORLD_ID}-[0-9a-f]{12}$`))
    const evaluated = session.sent.filter(s => s.method === 'Runtime.evaluate').map(s => s.params)
    expect(evaluated).toEqual([
      { expression: 'one', contextId: 40, returnByValue: true, awaitPromise: true },
      { expression: 'two', contextId: 40, returnByValue: true, awaitPromise: true },
    ])
    // The same world again for the same page
    await contents.executeJavaScriptInIsolatedWorld(WORKFLOW_RECORDER_WORLD_ID, [{ code: 'three' }])
    expect(session.sent.filter(s => s.method === 'Page.createIsolatedWorld').map(s => s.params!.worldName)).toEqual([world.worldName, world.worldName])
  })

  test('two adapters of one page get worlds of their own (two members recording)', async () => {
    const session = new FakeSession()
    const page = new FakePage()
    const open = { openSession: async () => session as unknown as CDPSession }
    const a = await pageWorkflowContents(page as unknown as Page, open)
    const b = await pageWorkflowContents(page as unknown as Page, open)
    await a.executeJavaScriptInIsolatedWorld(WORKFLOW_RECORDER_WORLD_ID, [{ code: 'x' }])
    await b.executeJavaScriptInIsolatedWorld(WORKFLOW_RECORDER_WORLD_ID, [{ code: 'x' }])
    const names = session.sent.filter(s => s.method === 'Page.createIsolatedWorld').map(s => s.params!.worldName)
    expect(new Set(names).size).toBe(2)
  })

  test('a script that throws rejects with its first line, as Electron\'s does', async () => {
    const { session, contents } = await setup()
    session.evaluate = () => ({ exceptionDetails: { text: 'Uncaught', exception: { description: 'ReferenceError: nope is not defined\n    at <anonymous>:1:1' } } })
    await expect(contents.executeJavaScriptInIsolatedWorld(1, [{ code: 'nope' }])).rejects.toThrow(/^ReferenceError: nope is not defined$/)
    session.evaluate = () => ({ exceptionDetails: { text: 'Uncaught' } })
    await expect(contents.executeJavaScriptInIsolatedWorld(1, [{ code: 'x' }])).rejects.toThrow('Uncaught')
  })

  test('console messages come only from its own worlds, as Electron\'s details', async () => {
    const { session, contents, seen } = await setup()
    await contents.executeJavaScriptInIsolatedWorld(WORKFLOW_RECORDER_WORLD_ID, [{ code: 'inject' }])
    const own = [...session.worlds.values()][0]!
    // The page's own console (its main world, context 1) never reaches the recorder
    session.emit('Runtime.consoleAPICalled', consoleCall(1, 'from the page'))
    session.emit('Runtime.consoleAPICalled', consoleCall(own, 'from the recorder'))
    session.emit('Runtime.consoleAPICalled', { type: 'error', executionContextId: own, args: [{ type: 'string', value: 'a' }, { type: 'number', value: 2 }, { type: 'object', description: 'Object' }] })
    // The world in the next document (after a navigation) is still its own; another member's is not
    const name = String(session.sent.find(s => s.method === 'Page.createIsolatedWorld')!.params!.worldName)
    session.emit('Runtime.executionContextCreated', { context: { id: 77, name, auxData: { frameId: 'main-frame', type: 'isolated' } } })
    session.emit('Runtime.executionContextCreated', { context: { id: 78, name: `${WORKFLOW_WORLD_PREFIX}${WORKFLOW_RECORDER_WORLD_ID}-000000000000`, auxData: { type: 'isolated' } } })
    session.emit('Runtime.consoleAPICalled', consoleCall(77, 'next page', 'log'))
    session.emit('Runtime.consoleAPICalled', consoleCall(78, 'another member'))
    // A world that went (its document closed) is not listened to any more
    session.emit('Runtime.executionContextDestroyed', { executionContextId: 77 })
    session.emit('Runtime.consoleAPICalled', consoleCall(77, 'gone'))
    expect(seen.filter(([event]) => event === 'console-message').map(([, args]) => args[0])).toEqual([
      { message: 'from the recorder', level: 0 },
      { message: 'a 2 Object', level: 3 },
      { message: 'next page', level: 1 },
    ])
    // Every context cleared (a crash of the renderer): none is listened to
    session.emit('Runtime.executionContextsCleared', {})
    session.emit('Runtime.consoleAPICalled', consoleCall(own, 'after clear'))
    expect(seen.filter(([event]) => event === 'console-message')).toHaveLength(3)
  })

  test('did-navigate only for the main frame, with the hash; dom-ready on DOMContentLoaded', async () => {
    const { session, seen } = await setup()
    session.emit('Page.frameNavigated', { frame: { id: 'main-frame', url: 'https://staging.example.com/tasks', urlFragment: '#new' }, type: 'Navigation' })
    session.emit('Page.frameNavigated', { frame: { id: 'ad', parentId: 'main-frame', url: 'https://ads.example.net/' }, type: 'Navigation' })
    session.emit('Page.frameNavigated', { frame: { id: 'main-frame', url: 'https://staging.example.com/done' }, type: 'Navigation' })
    session.emit('Page.domContentEventFired', { timestamp: 1 })
    expect(seen).toEqual([
      ['did-navigate', [{}, 'https://staging.example.com/tasks#new']],
      ['did-navigate', [{}, 'https://staging.example.com/done']],
      ['dom-ready', [{}]],
    ])
  })

  test('page-dialog-answered when the browser says a question of the page was answered, with the kind it named when it opened (#1257)', async () => {
    const { session, seen, contents } = await setup()
    session.emit('Page.javascriptDialogOpening', { type: 'confirm', message: 'Really delete?', url: 'https://staging.example.com/tasks' })
    expect(seen).toEqual([])
    session.emit('Page.javascriptDialogClosed', { result: true, userInput: '' })
    session.emit('Page.javascriptDialogOpening', { type: 'prompt', message: 'Name?', defaultPrompt: 'x' })
    session.emit('Page.javascriptDialogClosed', { result: true, userInput: 'Anna' })
    session.emit('Page.javascriptDialogOpening', { type: 'beforeunload', message: '' })
    session.emit('Page.javascriptDialogClosed', { result: false, userInput: '' })
    // A close without an opening that this adapter saw says nothing
    session.emit('Page.javascriptDialogClosed', { result: true, userInput: '' })
    expect(seen).toEqual([
      ['page-dialog-answered', [{}, { kind: 'confirm', accept: true, text: '' }]],
      ['page-dialog-answered', [{}, { kind: 'prompt', accept: true, text: 'Anna' }]],
      ['page-dialog-answered', [{}, { kind: 'beforeunload', accept: false, text: '' }]],
    ])
    // The recorder makes steps of them
    let at = 1_000
    const recorder = new WorkflowRecorder(() => at++)
    recorder.start('browser-1', contents, 'test')
    session.emit('Page.javascriptDialogOpening', { type: 'confirm', message: 'Really?' })
    session.emit('Page.javascriptDialogClosed', { result: false, userInput: '' })
    expect(recorder.stop().at(-1)).toEqual({ type: 'dialog', kind: 'confirm', accept: false, at: 1_000 })
    contents.destroy()
    expect(session.listenerCount('Page.javascriptDialogClosed')).toBe(0)
  })

  test('removeListener stops a listener; events the recorder does not use are not kept', async () => {
    const { session, contents } = await setup()
    const calls: unknown[] = []
    const listener = (...args: unknown[]) => calls.push(args)
    contents.on('dom-ready', listener)
    contents.on('did-start-loading', listener)
    session.emit('Page.domContentEventFired', {})
    contents.removeListener('dom-ready', listener)
    session.emit('Page.domContentEventFired', {})
    expect(calls).toHaveLength(1)
  })

  test('a listener that throws does not keep the others from the event', async () => {
    const { session, contents, seen } = await setup()
    contents.on('dom-ready', () => { throw new Error('boom') })
    session.emit('Page.domContentEventFired', {})
    session.emit('Page.domContentEventFired', {})
    expect(seen.filter(([event]) => event === 'dom-ready')).toHaveLength(2)
  })

  for (const how of ['close', 'crash', 'destroy'] as const) {
    test(`the page ${how === 'destroy' ? 'given up by the host' : how === 'close' ? 'closing' : 'crashing'} is destroyed once: session let go of, nothing more heard`, async () => {
      const { session, page, contents, seen } = await setup()
      if (how === 'destroy') contents.destroy()
      else {
        page.closed = how === 'close'
        page.emit(how)
      }
      contents.destroy()
      page.emit('close')
      expect(seen.filter(([event]) => event === 'destroyed')).toHaveLength(1)
      expect(contents.isDestroyed()).toBe(true)
      expect(contents.getURL()).toBe('')
      await Bun.sleep(0)
      expect(session.detached).toBe(1)
      expect(session.listenerCount('Runtime.consoleAPICalled')).toBe(0)
      expect(page.listenerCount('close')).toBe(0)
      session.emit('Page.domContentEventFired', {})
      expect(seen.filter(([event]) => event === 'dom-ready')).toHaveLength(0)
      await expect(contents.executeJavaScriptInIsolatedWorld(1, [{ code: '1' }])).rejects.toThrow('That browser tab is closed')
    })
  }

  test('a page that cannot be listened to is not given: the session is let go of', async () => {
    const session = new FakeSession()
    session.failOn = 'Runtime.enable'
    const page = new FakePage()
    await expect(pageWorkflowContents(page as unknown as Page, { openSession: async () => session as unknown as CDPSession })).rejects.toThrow('Runtime.enable failed')
    await Bun.sleep(0)
    expect(session.detached).toBe(1)
    expect(page.listenerCount('close')).toBe(0)
  })

  test('a page already closed is given destroyed', async () => {
    const session = new FakeSession()
    const page = new FakePage()
    page.closed = true
    const contents = await pageWorkflowContents(page as unknown as Page, { openSession: async () => session as unknown as CDPSession })
    expect(contents.isDestroyed()).toBe(true)
  })

  test('the desktop\'s WorkflowRecorder records through it: the page it starts on, a step from its script, a navigation; Stop ends the script', async () => {
    const { session, contents } = await setup()
    let at = 1_000
    const recorder = new WorkflowRecorder(() => at++)
    const status = recorder.start('browser-1', contents, 'test')
    expect(status.steps).toEqual([{ type: 'navigate', url: 'https://staging.example.com/tasks', at: 0 }])
    await Bun.sleep(0)
    // The capture script went into the adapter's world, with this recording's signal
    const injected = session.sent.find(s => s.method === 'Runtime.evaluate')!.params!
    const signal = /const SIGNAL = "([^"]+)"/.exec(String(injected.expression))![1]!
    const world = Number(injected.contextId)
    session.emit('Runtime.consoleAPICalled', consoleCall(world, `${signal}${JSON.stringify({ type: 'click', target: { role: 'button', name: 'New task' } })}`))
    // The page can log the prefix, but not this recording's signal, and not from the recorder's world
    session.emit('Runtime.consoleAPICalled', consoleCall(1, `${signal}${JSON.stringify({ type: 'click', target: { role: 'button', name: 'Forged' } })}`))
    session.emit('Page.frameNavigated', { frame: { id: 'main-frame', url: 'https://staging.example.com/tasks/new' } })
    expect(recorder.status().steps.map(step => step.type === 'click' ? `click ${step.target.name}` : step.type === 'navigate' ? `navigate ${step.url}` : step.type)).toEqual([
      'navigate https://staging.example.com/tasks',
      'click New task',
      'navigate https://staging.example.com/tasks/new',
    ])
    const steps = recorder.stop()
    expect(steps).toHaveLength(3)
    await Bun.sleep(0)
    expect(session.sent.at(-1)).toEqual({ method: 'Runtime.evaluate', params: { expression: STOP_CAPTURE_SCRIPT, contextId: world, returnByValue: true, awaitPromise: true } })
    // Its listeners are gone with the recording
    session.emit('Runtime.consoleAPICalled', consoleCall(world, `${signal}${JSON.stringify({ type: 'key', key: 'Enter' })}`))
    expect(recorder.status().steps).toEqual([])
  })

  test('the recorder stops when the page goes', async () => {
    const { page, contents } = await setup()
    const recorder = new WorkflowRecorder()
    recorder.start('browser-1', contents)
    page.closed = true
    page.emit('close')
    expect(recorder.isRecording).toBe(false)
  })
})
