/** #1113: a chat given an own agent (`/agent-id`, or the default for new chats) kept it, and no place said so or could end it. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { ChatAgentChip } from '../ChatAgentChip'

// a provider, and not `initReactI18next`: every file runs in one process, and others show the keys of their texts
setupI18n()
const shown = (chip: React.ReactElement) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{chip}</I18nextProvider>)

const agent = { id: 'timetable-checker', name: 'Timetable checker <b>', icon: '🚆' }

describe('the chip of the agent a chat uses', () => {
  test('names the agent, and its button ends it', () => {
    const html = shown(<ChatAgentChip agent={agent} onRemove={() => {}} />)
    expect(html).toContain('Agent: Timetable checker &lt;b&gt;')
    expect(html).toContain('🚆')
    expect(html).toContain('aria-label="Stop using Timetable checker &lt;b&gt; in this chat"')
  })

  test('without the right to change the agent it only says which one it is', () => {
    const html = shown(<ChatAgentChip agent={agent} />)
    expect(html).toContain('Agent: Timetable checker')
    expect(html).not.toContain('<button')
  })

  test('the message box gives it the chat\'s agent, and goes back to the default one', () => {
    const box = readFileSync(join(import.meta.dir, '../FreeFormInput.tsx'), 'utf8')
    expect(box).toContain('agent={slashAgents.find(agent => agent.id === agentId)}')
    expect(box).toContain('onRemoveAgent={onAgentChange ? () => onAgentChange(null) : undefined}')
  })
})
