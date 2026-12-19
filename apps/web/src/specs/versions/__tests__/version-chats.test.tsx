/**
 * AGT-2.4: a version that took in suggestions of the reader's own Ask the agent chat names it in the history: one chat
 * is **Open the chat**, several are **Chat 1**, **Chat 2**, each opening on the project's Agent page; nothing for a
 * version without (or from a server before AGT-2.4).
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { en, render, textOf } from '../../__tests__/fixtures'
import { VersionChats } from '../parts'
import { version } from './fixtures'

const C1 = '01a2273d-97a2-7000-9e62-0000000000c1'
const C2 = '01a2273d-97a2-7000-9e62-0000000000c2'
const draw = (agentChats?: string[]) => render(createElement(VersionChats, { version: version(agentChats === undefined ? {} : { agentChats }), orgSlug: 'acme', projectKey: 'AGT' }))
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])

describe("the reader's own chats of a version", () => {
  test('one chat: Open the chat, to the Agent page with that chat open', () => {
    const html = draw([C1])
    expect(hrefs(html)).toEqual([`/o/acme/specs/AGT/ask?chat=${C1}`])
    expect(textOf(html)).toBe(en('specs.versions.chat.open'))
    expect(html).toContain(`aria-label="${en('specs.versions.chat.label')}"`)
    expect(html).toContain(`data-history-chat="${C1}"`)
  })

  test('several: Chat 1, Chat 2, each with its own label', () => {
    const html = draw([C1, C2])
    expect(hrefs(html)).toEqual([`/o/acme/specs/AGT/ask?chat=${C1}`, `/o/acme/specs/AGT/ask?chat=${C2}`])
    expect(textOf(html)).toContain(en('specs.versions.chat.openN', { n: 1 }))
    expect(textOf(html)).toContain(en('specs.versions.chat.openN', { n: 2 }))
    expect(html).toContain(`aria-label="${en('specs.versions.chat.labelN', { n: 2 })}"`)
  })

  test('none, or a server before AGT-2.4: nothing', () => {
    expect(draw([])).toBe('')
    expect(draw()).toBe('')
  })
})
