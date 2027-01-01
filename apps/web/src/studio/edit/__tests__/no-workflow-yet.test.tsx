/** What a project without a workflow says (#2126): to somebody for whom the assistant has written a draft, that it waits. In a browser: apps/web/e2e/studio/assistant.e2e.ts. */
import { expect, test } from 'bun:test'
import type { ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { idOf, summary } from '../../assistant/__tests__/made-up'
import { chatThatWaits, NoWorkflow } from '../NoWorkflowYet'

setupI18n()
const page = (more: Partial<ComponentProps<typeof NoWorkflow>> = {}) =>
  renderToStaticMarkup(<I18nextProvider i18n={i18n}><NoWorkflow waits={null} assistantPath={(chat) => `/assistant/${chat ?? 'new'}`} isLocked={false} onFirst={() => {}} {...more} /></I18nextProvider>)
/** The words of the button that stands first and is the filled one. */
const main = (html: string) => /<(?:a|button)[^>]*bg-accent-solid[^>]*>(.*?)<\/(?:a|button)>/.exec(html)![1]!.replaceAll(/<[^>]+>/g, '')

test('without a chat: how to make a workflow', () => {
  const html = page()
  expect(html).toContain('No workflow yet')
  expect(main(html)).toBe('Make a workflow')
  expect(html).toContain('href="/assistant/new"')
  expect(html).not.toContain('data-assistant-waits')
})

test('a draft that waits comes first, with the number of its files, and leads to its chat', () => {
  const html = page({ waits: summary({ draftFiles: 12 }), children: '2 things to repair' })
  for (const words of ['A draft of the assistant waits for you', 'Nothing of it is in the project before you take it.', 'Make a workflow', '2 things to repair']) expect(html).toContain(words)
  expect(html).not.toContain('No workflow yet')
  expect(main(html)).toBe('Look at the draft with 12 files')
  expect(main(page({ waits: summary({ draftFiles: 1 }) }))).toBe('Look at the draft with 1 file')
  expect(html).toContain(`href="/assistant/${summary().id}"`)
})

test('while the assistant still writes, the page says so', () => {
  const html = page({ waits: summary({ busy: true, draftFiles: 3 }) })
  expect(html).toContain('The assistant is writing a draft')
  expect(main(html)).toBe('Look at the chat')
})

test('which chat waits: the newest draft that can be decided, else the one that is being written', () => {
  const [talk, busy, older, newer] = [summary({ id: idOf(1) }), summary({ id: idOf(2), busy: true, draftFiles: 4 }), summary({ id: idOf(3), draftFiles: 1 }), summary({ id: idOf(4), draftFiles: 2 })]
  expect(chatThatWaits([talk, busy, newer, older])).toBe(newer)
  expect(chatThatWaits([talk, busy])).toBe(busy)
  expect(chatThatWaits([talk])).toBeNull()
  expect(chatThatWaits([])).toBeNull()
})
