/** Browser fixture of ../keep-place.browser.test.ts: a chat in a box that scrolls, whose last answer the test changes. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { initReactI18next } from 'react-i18next'
import type { AgentChatMessage, AgentChatStep } from '@nexgile/platform-client'
import { setupI18n } from '@nexgile/shared/i18n'
import { AskAgentView } from '../../AskAgentPanel'
import { NO_STEPS } from '../../progress'
import type { ChatState } from '../../store'

setupI18n([initReactI18next])

const nothing = () => {}
const base: ChatState = { chats: [], chatId: 'chat', messages: [], opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [], testsWrite: null }

let show: (messages: AgentChatMessage[], steps: Record<string, AgentChatStep[]>) => void = nothing
/** As a chat of the list that the person opens: first read, then there with all its messages. */
let openChat: (messages: AgentChatMessage[]) => void = nothing

function Page() {
  const [chat, setChat] = useState<{ messages: AgentChatMessage[]; steps: Record<string, AgentChatStep[]>; opening?: boolean }>({ messages: [], steps: {} })
  show = (messages, steps) => flushSync(() => setChat({ messages, steps }))
  openChat = (messages) => {
    flushSync(() => setChat({ messages: [], steps: {}, opening: true }))
    flushSync(() => setChat({ messages, steps: {} }))
  }
  return (
    <div id="box" style={{ height: 500, width: 340, overflowY: 'auto', font: '14px/20px sans-serif' }}>
      <AskAgentView
        state={{ ...base, messages: chat.messages, opening: chat.opening === true }}
        place={{ orgSlug: 'acme', projectKey: 'SHOP' }}
        locale="en"
        confirmingDelete={null}
        onOpen={nothing}
        onDraft={nothing}
        onSend={nothing}
        onCancel={nothing}
        onAskDelete={nothing}
        onDelete={nothing}
        onApply={nothing}
        withText={chat.messages.some((message) => message.questions?.some((q) => q.why))}
        progress={{ steps: Object.fromEntries(Object.entries(chat.steps).map(([id, items]) => [id, { ...NO_STEPS, items }])), onRead: nothing, onGoOn: nothing, connectingAgain: false }}
      />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Page />)
Object.assign(window, {
  show: (messages: AgentChatMessage[], steps: Record<string, AgentChatStep[]>) => show(messages, steps),
  openChat: (messages: AgentChatMessage[]) => openChat(messages),
})
