/** The chips of an answer as they are drawn: a file of the code keeps its name and its line where there is no room for its path. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { AgentChatCitation } from '@nexgile/platform-client'
import { render, textOf } from '../../../__tests__/fixtures'
import { AnswerMarkdown } from '../AnswerMarkdown'

const shown = (over: Partial<Extract<AgentChatCitation, { kind: 'code' }>>) => {
  const citation = { kind: 'code', marker: '[code:1]', repository: 'acme/registry', commit: 'a'.repeat(40), path: 'src/main/scala/hooks/WebHookActor.scala', line: 352, url: 'https://github.com/acme/registry/blob/main/src', ...over } as AgentChatCitation
  const html = render(createElement(AnswerMarkdown, { text: 'After one hour [code:1].', citations: [citation], place: null }))
  return { whole: textOf(html.replaceAll(/<\/span><span[^>]*data-citation-file="">/g, '')), file: textOf(/<span[^>]*data-citation-file=""[^>]*>[^<]*<\/span>/.exec(html)?.[0] ?? '') }
}

describe('the chip of a file of the code', () => {
  test('the name with the line stands apart from the folders, and the whole path is still there to read', () => {
    const chip = shown({})
    expect(chip.file).toBe('/WebHookActor.scala:352')
    expect(chip.whole).toContain('acme/registry/src/main/scala/hooks/WebHookActor.scala:352')
  })

  test('a file at the top of its repository, and one without a line', () => {
    expect(shown({ path: 'README.md', line: null }).file).toBe('/README.md')
  })

  test('the name of a release may have a stroke in it', () => {
    expect(shown({ release: 'release/2026/5' }).file).toBe('/WebHookActor.scala:352 · release/2026/5')
  })
})
