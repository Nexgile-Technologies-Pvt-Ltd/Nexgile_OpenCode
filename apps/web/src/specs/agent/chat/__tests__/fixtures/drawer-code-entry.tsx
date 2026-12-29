/** Browser fixture of ../drawer-code.browser.test.ts: the agent's drawer beside a text, whose chat arrives, or does not, when the test says so. */
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { AgentDrawerHost, askAgentCode } from '../../AgentDrawer'
import { openAgentDrawer, setAgentProject } from '../../drawer-state'
import type { ChatClient } from '../../store'

setupI18n([initReactI18next])

const chat = import('../../AskAgentPanel')
let asked = 0
let answer: (arrives: boolean) => void = () => {}
askAgentCode.fetch = () => {
  asked += 1
  return new Promise((resolve, reject) => {
    answer = (arrives) => {
      if (arrives) void chat.then((code) => resolve((askAgentCode.there = code)))
      else reject(new TypeError('Failed to fetch dynamically imported module: /assets/AskAgentPanel-1.js'))
    }
  })
}

const answers: Record<string, unknown> = {
  'specs.agentJobs.readiness': { ready: true, reason: null, connection: null },
  'specs.agentChats.list': { items: [], nextCursor: null },
}
const client = {
  // what else the drawer asks is still on its way
  call: (route: string) => (route in answers ? Promise.resolve(answers[route]) : new Promise<never>(() => {})),
  events: async () => new Response(new ReadableStream()),
} as unknown as ChatClient

setAgentProject(
  { orgId: '01a2273d-97a2-7000-9e62-000000000001', orgSlug: 'acme', projectId: '01a2273d-97a2-7000-9e62-000000000002', projectKey: 'AGT' },
  { context: { kind: 'page', page: 'items' }, label: 'Work items' },
)

createRoot(document.getElementById('root')!).render(
  <div style={{ display: 'flex' }}>
    <main style={{ flex: 1 }}>
      <button type="button" id="agent" onClick={() => openAgentDrawer()}>Agent</button>
      <textarea id="text" aria-label="Text" />
    </main>
    <AgentDrawerHost client={client} />
  </div>,
)
Object.assign(window, { asked: () => asked, answer: (arrives: boolean) => answer(arrives) })
