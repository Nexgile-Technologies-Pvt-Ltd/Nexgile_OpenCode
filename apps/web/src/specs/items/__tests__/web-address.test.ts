import { expect, test } from 'bun:test'
import { isExternalUrl } from '@nexgile/platform-client'
import { addressOf } from '../web-address'

test('an address as people type and paste it', () => {
  const typed: [string, string][] = [
    ['https://example.com/a?b=1#c', 'https://example.com/a?b=1#c'],
    ['  https://example.com/a \n', 'https://example.com/a'],
    ['https://example.com/Plan for March.pdf?v=1 2', 'https://example.com/Plan%20for%20March.pdf?v=1%202'],
    ['example.com', 'https://example.com'],
    ['tickets.example.com:8443/browse/ABC-1', 'https://tickets.example.com:8443/browse/ABC-1'],
    ['www.müller.example/straße', 'https://www.müller.example/straße'],
    // what Windows puts before a path or an address that is copied out of one of its windows
    ['\u202Ahttps://example.com/x\u202C', 'https://example.com/x'],
  ]
  expect(typed.map(([from]) => addressOf(from))).toEqual(typed.map(([, to]) => to))
  expect(typed.map(([, to]) => isExternalUrl(to))).toEqual(typed.map(() => true))
})

test('what is no https address stays one that is refused', () => {
  for (const typed of ['http://example.com', 'javascript:alert(1)', 'data:text/html,x', 'ftp://example.com/x', '//example.com', 'ABC-1', 'a ticket', 'olivia@example.com', 'https://olivia:secret@example.com', 'https://', 'example.com\nother.com', 'mailto:a@example.com']) {
    expect([typed, isExternalUrl(addressOf(typed))]).toEqual([typed, false])
  }
})
