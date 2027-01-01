/** What a workspace answers the page, for the walks where it is slow or has a problem. */
import type { Page } from '@playwright/test'

/** The page's socket to the workspace, whose answers to these channels come late, or are a failure. Before the page is opened. */
export async function answersTo(page: Page, ...channels: string[]) {
  const state = { answer: 'comes' as 'comes' | 'fails' | 'slow', asked: 0 }
  await page.routeWebSocket(/\/workspaces\/[^/]+\/rpc(\?|$)/, (ws) => {
    const server = ws.connectToServer()
    ws.onMessage((message) => {
      const text = String(message)
      const channel = channels.find(one => text.includes(`"${one}"`))
      if (channel) {
        state.asked++
        const { id } = JSON.parse(text) as { id: string }
        if (state.answer === 'fails') return ws.send(JSON.stringify({ id, type: 'response', channel, error: { code: 'HANDLER_ERROR', message: 'The disk is full.' } }))
        if (state.answer === 'slow') return void setTimeout(() => server.send(message), 5_000)
      }
      server.send(message)
    })
  })
  return state
}
