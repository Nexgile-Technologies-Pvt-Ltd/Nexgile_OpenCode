/**
 * The page of a runner browser as the workflow recorder's `RecordableContents` (RUN-18 step 6, issue
 * #76 on desktop), so the desktop's `WorkflowRecorder` records a workflow in the cloud unchanged.
 *
 * Each adapter has its own CDP session of the page and its own isolated world, named
 * `nexgile-workflow-<world id>-<random>`, so two members recording the same browser do not take over
 * each other's script, and the page's own scripts see neither.
 *
 * - `executeJavaScriptInIsolatedWorld`: `Page.createIsolatedWorld` on the main frame (the same world
 *   each time for a page: its script keeps its state until the page changes), then `Runtime.evaluate`
 *   with its context id; a script that throws rejects, as Electron's does.
 * - `console-message`: `Runtime.consoleAPICalled` from this adapter's worlds only (the recorder's
 *   signal; the page's own console never reaches it), as Electron's details (`{ message, level }`).
 * - `did-navigate`: `Page.frameNavigated` of the main frame (a new document; a change of the hash or
 *   `pushState` is not, as on desktop), with the address and its hash.
 * - `dom-ready`: `Page.domContentEventFired`.
 * - `page-dialog-answered`: `Page.javascriptDialogClosed`, with the kind that
 *   `Page.javascriptDialogOpening` named before it: the answer to a question of the page, whoever gave
 *   it (the panel's card, the agent's tool) (#1257).
 * - `destroyed`: the page closed or crashed, or `destroy()` (the browser went, or its page was
 *   replaced); the CDP session is let go of then.
 */

import { randomBytes } from 'node:crypto'
import type { CDPSession, Page } from 'playwright-core'
import { PAGE_DIALOG_ANSWERED_EVENT, type RecordableContents } from '@nexgile/server-core/browser/workflow-recorder'
import { type CdpSender, sendThroughNavigation } from './cdp-send'

type Listener = (...args: any[]) => void

/** The start of the isolated worlds' names (the recorder's world id and a random part follow). */
export const WORKFLOW_WORLD_PREFIX = 'nexgile-workflow-'

export interface PageWorkflowContents extends RecordableContents {
  /** The page is gone for the recorder: `destroyed` once, the CDP session let go of. */
  destroy(): void
}

const EVENTS = new Set(['console-message', 'did-navigate', 'dom-ready', 'destroyed', PAGE_DIALOG_ANSWERED_EVENT])

interface ConsoleArg {
  type?: string
  value?: unknown
  description?: string
}

const consoleArgText = (arg: ConsoleArg): string => typeof arg.value === 'string' ? arg.value : arg.value !== undefined ? String(arg.value) : String(arg.description ?? '')

/** Electron's console levels (0 verbose … 3 error) for a console call's type. */
function consoleLevel(type: string): number {
  if (type === 'error' || type === 'assert') return 3
  if (type === 'warning') return 2
  if (type === 'debug') return 0
  return 1
}

/**
 * The adapter over `page`, with its CDP session open and listening. `openSession` is for tests (the
 * page's own `newCDPSession` otherwise).
 */
export async function pageWorkflowContents(page: Page, options: { openSession?: (page: Page) => Promise<CDPSession> } = {}): Promise<PageWorkflowContents> {
  const session = await (options.openSession ?? (p => p.context().newCDPSession(p)))(page)
  const suffix = randomBytes(6).toString('hex')
  const worldName = (worldId: number) => `${WORKFLOW_WORLD_PREFIX}${worldId}-${suffix}`
  const listeners = new Map<string, Set<Listener>>()
  /** The execution contexts of this adapter's worlds (any document of the page). */
  const worlds = new Set<number>()
  let destroyed = false

  const emit = (event: string, ...args: unknown[]) => {
    for (const listener of [...(listeners.get(event) ?? [])]) {
      try {
        listener(...args)
      } catch {
        // A listener's failure is its own
      }
    }
  }
  const send = (method: string, params?: Record<string, unknown>) => sendThroughNavigation(session as unknown as CdpSender, method, params)

  const onContextCreated = (event: { context?: { id?: number; name?: string } }) => {
    const context = event.context
    if (typeof context?.id === 'number' && typeof context.name === 'string' && context.name.startsWith(`${WORKFLOW_WORLD_PREFIX}`) && context.name.endsWith(`-${suffix}`)) worlds.add(context.id)
  }
  const onContextDestroyed = (event: { executionContextId?: number }) => {
    if (typeof event.executionContextId === 'number') worlds.delete(event.executionContextId)
  }
  const onContextsCleared = () => worlds.clear()
  const onConsole = (event: { type?: string; args?: ConsoleArg[]; executionContextId?: number }) => {
    if (destroyed || typeof event.executionContextId !== 'number' || !worlds.has(event.executionContextId)) return
    const message = (event.args ?? []).map(consoleArgText).join(' ')
    emit('console-message', { message, level: consoleLevel(String(event.type ?? 'log')) })
  }
  const onNavigated = (event: { frame?: { parentId?: string; url?: string; urlFragment?: string } }) => {
    const frame = event.frame
    if (destroyed || !frame || frame.parentId) return
    emit('did-navigate', {}, `${frame.url ?? ''}${frame.urlFragment ?? ''}`)
  }
  const onDomReady = () => {
    if (!destroyed) emit('dom-ready', {})
  }
  /** The kind of the question that is open (the browser names it when it opens, not when it closes). */
  let openDialog: string | undefined
  const onDialogOpening = (event: { type?: string }) => {
    openDialog = String(event.type ?? '')
  }
  const onDialogClosed = (event: { result?: boolean; userInput?: string }) => {
    const kind = openDialog
    openDialog = undefined
    if (destroyed || !kind) return
    emit(PAGE_DIALOG_ANSWERED_EVENT, {}, { kind, accept: event.result === true, text: typeof event.userInput === 'string' ? event.userInput : '' })
  }

  const contents: PageWorkflowContents = {
    getURL: () => (destroyed ? '' : page.url()),
    isDestroyed: () => destroyed || page.isClosed(),
    async executeJavaScriptInIsolatedWorld(worldId, scripts) {
      if (contents.isDestroyed()) throw new Error('That browser tab is closed')
      const tree = await send('Page.getFrameTree')
      const frameId = String(tree?.frameTree?.frame?.id ?? '')
      const world = await send('Page.createIsolatedWorld', { frameId, worldName: worldName(worldId), grantUniveralAccess: false })
      const contextId = Number(world?.executionContextId)
      worlds.add(contextId)
      let value: unknown
      for (const script of scripts) {
        const result = await send('Runtime.evaluate', { expression: script.code, contextId, returnByValue: true, awaitPromise: true })
        if (result?.exceptionDetails) {
          throw new Error(String(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'Script failed to execute').split('\n')[0])
        }
        value = result?.result?.value
      }
      return value
    },
    on(event, listener) {
      if (!EVENTS.has(event)) return contents
      const set = listeners.get(event) ?? new Set<Listener>()
      set.add(listener)
      listeners.set(event, set)
      return contents
    },
    removeListener(event, listener) {
      listeners.get(event)?.delete(listener)
      return contents
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      page.off('close', gone)
      page.off('crash', gone)
      session.off('Runtime.executionContextCreated', onContextCreated)
      session.off('Runtime.executionContextDestroyed', onContextDestroyed)
      session.off('Runtime.executionContextsCleared', onContextsCleared)
      session.off('Runtime.consoleAPICalled', onConsole)
      session.off('Page.frameNavigated', onNavigated)
      session.off('Page.domContentEventFired', onDomReady)
      session.off('Page.javascriptDialogOpening', onDialogOpening)
      session.off('Page.javascriptDialogClosed', onDialogClosed)
      emit('destroyed', {})
      listeners.clear()
      worlds.clear()
      void session.detach().catch(() => {})
    },
  }
  const gone = () => contents.destroy()

  session.on('Runtime.executionContextCreated', onContextCreated)
  session.on('Runtime.executionContextDestroyed', onContextDestroyed)
  session.on('Runtime.executionContextsCleared', onContextsCleared)
  session.on('Runtime.consoleAPICalled', onConsole)
  session.on('Page.frameNavigated', onNavigated)
  session.on('Page.domContentEventFired', onDomReady)
  session.on('Page.javascriptDialogOpening', onDialogOpening)
  session.on('Page.javascriptDialogClosed', onDialogClosed)
  page.on('close', gone)
  page.on('crash', gone)
  try {
    await send('Page.enable')
    await send('Runtime.enable')
  } catch (error) {
    contents.destroy()
    throw error
  }
  if (page.isClosed()) contents.destroy()
  return contents
}
