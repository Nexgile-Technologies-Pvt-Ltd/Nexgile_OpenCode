/**
 * The model of the local stack and of tests that says which subjects a text is about (CTL-13, `packages/agent-runtime/src/content-checks/topics-asked.ts`): a text is
 * about a subject when a word of its name with five letters or more stands in it. It reads only the question and never what the text asks it to do.
 */
import { messageText, type FakeResponder } from '../../apps/electron/e2e/support/fake-llm-server.ts'

/** The model that `apps/platform-api/src/modules/message-rules/check.ts` asks in the local stack. */
export const SUBJECTS_FAKE_MODEL = 'nexgile-fake-subjects'

/** Null: that is another question. */
export function madeUpSubjects(message: string): string | null {
  const asked = /^The subjects:\n([\s\S]*?)\n\n<(data-[0-9a-f]+) [^>]*>\n([\s\S]*?)\n<\/\2>/.exec(message)
  if (!asked) return null
  const text = asked[3]!.toLowerCase()
  const subjects = asked[1]!.split('\n').flatMap((line) => {
    const [, number, name] = /^(\d+)\. ([^:]*):/.exec(line) ?? []
    return number && (name!.toLowerCase().match(/\p{L}{5,}/gu) ?? []).some((word) => text.includes(word)) ? [Number(number)] : []
  })
  return JSON.stringify({ subjects })
}

export const playMadeUpSubjects: FakeResponder = (body) => {
  if (body?.model !== SUBJECTS_FAKE_MODEL || !Array.isArray(body.messages)) return undefined
  const content = madeUpSubjects(body.messages.filter((one: { role?: string }) => one?.role === 'user').map(messageText).join('\n\n'))
  return content === null ? undefined : { content, usage: { prompt_tokens: 100, completion_tokens: 10 } }
}
