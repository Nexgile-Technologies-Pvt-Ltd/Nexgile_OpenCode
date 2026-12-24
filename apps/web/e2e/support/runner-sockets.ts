/**
 * The page's WebSocket to the workspace's runner (through the gateway), routed through the test (WEB-08's terminal
 * and Browser panel suites): each socket is forwarded both ways (closes too) unless `refuse` names a code, which
 * closes it before it opens. `filterFromRunner` may change a message on its way to the page; `fromPage` hears each
 * message the page sends. `closes` lists the codes the gateway closed the page's sockets with.
 */
import type { Page, WebSocketRoute } from '@playwright/test'

/** The page's WebSocket to the workspace's runner (through the gateway). */
export const RPC = /\/api\/v1\/orgs\/[^/]+\/workspaces\/[^/]+\/rpc(\?|$)/

/**
 * Routes the page's runner sockets through the test: each is forwarded to the gateway both ways (closes too) unless
 * `refuse` names a code, which closes it before it opens. `filterFromRunner` may change a message on its way to the
 * page; `fromPage` hears each message the page sends.
 */
export async function routeRunnerSockets(page: Page, filterFromRunner?: (message: string) => string, fromPage?: (message: string) => void) {
  type Routed = { page: WebSocketRoute; server: WebSocketRoute }
  const state = { refuse: null as number | null, open: [] as Routed[], attempts: 0, closes: [] as number[] }
  await page.routeWebSocket(RPC, (ws) => {
    state.attempts++
    if (state.refuse !== null) {
      void ws.close({ code: state.refuse })
      return
    }
    const server = ws.connectToServer()
    const routed = { page: ws, server }
    state.open.push(routed)
    if (filterFromRunner) server.onMessage((message) => { ws.send(typeof message === 'string' ? filterFromRunner(message) : message) })
    if (fromPage) {
      ws.onMessage((message) => {
        if (typeof message === 'string') fromPage(message)
        server.send(message)
      })
    }
    server.onClose((code, reason) => {
      // No code: the gateway's socket dropped without a close frame (1005)
      state.closes.push(code ?? 1005)
      void ws.close({ code, reason })
    })
    ws.onClose((code, reason) => {
      state.open = state.open.filter(s => s !== routed)
      void server.close({ code, reason })
    })
  })
  return {
    get attempts() {
      return state.attempts
    },
    /** The codes the gateway closed the page's sockets with, in order. */
    get closes(): readonly number[] {
      return state.closes
    },
    refuse(code: number | null) {
      state.refuse = code
    },
    async closeOpen(code: number, reason = '') {
      for (const { page: ws, server } of state.open.splice(0)) {
        await ws.close({ code, reason })
        await server.close({ code: 1000, reason: 'test: dropped' })
      }
    },
  }
}
