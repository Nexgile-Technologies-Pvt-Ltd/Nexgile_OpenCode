/** TRC-8: under an answer, the long knowledge files it read in part, with the names of the chapters it did not read. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { KnowledgeRead as Read } from '@nexgile/platform-client'
import { render, textOf } from '../../../__tests__/fixtures'
import { KnowledgeRead } from '../KnowledgeRead'

const FILE = '01a2273d-97a2-7000-9e62-000000000001'
const place = { orgSlug: 'acme', projectKey: 'NEX' }
const read = (over: Partial<Read> = {}): Read => ({ fileId: FILE, name: 'Returns.docx', version: 2, chapters: 10, read: 2, partly: 0, unread: ['Germany', 'France'], unreadMore: 6, ...over })
const shown = (knowledgeRead: Read[] | undefined, at: typeof place | null = place) => render(createElement(KnowledgeRead, { message: { knowledgeRead }, place: at }))

describe('what an answer read of a long file', () => {
  test('nothing for an answer that read no long file in part', () => {
    expect(shown(undefined)).toBe('')
    expect(shown([])).toBe('')
  })

  test('how many of its chapters, and the names of those that were not read, with how many more there are', () => {
    const html = shown([read()])
    expect(textOf(html)).toContain('Returns.docx : the answer read 2 of 10 chapters.')
    expect(html).toContain('data-answer-chapters-unread="8"')
    expect(textOf(html)).toContain('8 chapters not read')
    expect(textOf(html)).toContain('Germany')
    expect(textOf(html)).toContain('and 6 more')
    expect(html).toContain(`/${FILE}`)
    expect(html).not.toContain('in part')
  })

  test('a chapter read in part is counted by itself; one without a name counts under the rest', () => {
    const html = shown([read({ read: 0, partly: 1, unread: ['', 'France'], unreadMore: 0 })])
    expect(textOf(html)).toContain('read 0 of 10 chapters')
    expect(textOf(html)).toContain('It read 1 more in part.')
    expect(html).toContain('data-answer-chapters-unread="2"')
    expect(textOf(html)).toContain('and 1 more')
  })

  test('every chapter touched: no list; a chat without a project: the name without a link', () => {
    const html = shown([read({ read: 9, partly: 1, unread: [], unreadMore: 0 })], null)
    expect(html).not.toContain('<details')
    expect(html).not.toContain('<a ')
    expect(textOf(html)).toContain('Returns.docx')
  })

  test('the name of a file and of a chapter is text, never markup', () => {
    const html = shown([read({ name: '<b>x</b>.docx', unread: ['<img src=x>'] })])
    expect(html).not.toContain('<b>')
    expect(html).not.toContain('<img')
  })
})
