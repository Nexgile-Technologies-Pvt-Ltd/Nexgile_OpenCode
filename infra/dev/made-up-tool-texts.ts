/** What the fake model of the local stack answers when Studio asks for better texts of tools (TOL-3), without a provider. Development and test only. */
import { messageText, type FakeResponder } from '../../apps/electron/e2e/support/fake-llm-server.ts'
import { toolTextsAnswer } from '../../packages/agent-ontology/bench/tool-texts.ts'

/** The answer to the last such question of a request; undefined for any other request. */
export const playMadeUpToolTexts: FakeResponder = (body) => {
  const messages: unknown[] = Array.isArray(body?.messages) ? body.messages : []
  for (const message of messages.toReversed()) {
    const text = messageText(message)
    const answer = toolTextsAnswer(text)
    if (!answer) continue
    const content = JSON.stringify(answer)
    return { content, usage: { prompt_tokens: Math.ceil(text.length / 4), completion_tokens: Math.ceil(content.length / 4) } }
  }
  return undefined
}
