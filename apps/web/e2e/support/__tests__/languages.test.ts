/** EVR-5: what counts as English that was left on a page in another language. An English text that nobody has translated yet does not. */
import { describe, expect, it } from 'bun:test'
import { withoutWaiting } from '../languages.ts'

describe('withoutWaiting', () => {
  const english = {
    'web.a.title': 'The check of a task does not work',
    'web.a.back': 'Back',
    'web.a.left_one': '{{count}} message was not read by {{name}}',
    'web.a.left_other': '{{count}} messages were not read by {{name}}',
    'web.a.marked': 'Read <b>the whole page</b> before you go on (or <i>not</i>)',
    'web.b.title': 'The name of this thing',
    'web.b.ready_one': '{{count}} thing is ready for you',
    'web.b.ready_other': '{{count}} things are ready for you',
    'specs.c.title': 'This is a text of Specs and has no turn yet',
  }
  const german = { 'web.b.title': 'Der Name dieses Dings', 'web.b.ready_one': '{{count}} Ding ist für dich bereit', 'web.b.ready_other': '{{count}} Dinge sind für dich bereit' }
  const left = withoutWaiting('de', german, english)

  it('a text without a translation is no mistake, also inside of another text, with its variables and without its tags', () => {
    for (const text of ['The check of a task does not work', 'Back', '3 messages were not read by Olivia', '1 message was not read by Olivia Owner', 'Read the whole page before you go on (or not)']) expect(left(text), text).toBe('')
    expect(left('In der App: The check of a task does not work')).toBe('In der App:')
  })

  it('everything else stays: what has a translation, a short text inside of another one, and what the page wrote without a key', () => {
    for (const text of ['The name of this thing', '2 things are ready for you', 'Back to the list', 'The check works', 'This is a text of Specs and has no turn yet']) expect(left(text), text).toBe(text)
  })

  it('nothing is let through once everything is translated', () => {
    const all = withoutWaiting('de', english, english)
    for (const text of Object.values(english)) expect(all(text)).toBe(text)
  })
})
