/**
 * The epic DOR (#2295): what the card "Ways in for threads" says of one way in, with the English sentences. With the real API and a script:
 * `apps/web/e2e/api-threads.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { CLOSABLE_THREAD_DOORS, type ThreadDoor } from '@nexgile/platform-client'
import { GUIDE_FILES } from '../../guides/guides'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { DOOR_WORDS, DoorRow } from '../pages/ThreadDoorsCard'

const PERSON = { userId: '00000000-0000-4000-8000-000000000005', name: 'Olivia Owner' }
const open = (door: ThreadDoor['door']): ThreadDoor => ({ door, isOpen: true, closedBy: null, closedAt: null })
const closed = (door: ThreadDoor['door'], closedBy: ThreadDoor['closedBy'] = PERSON): ThreadDoor => ({ door, isOpen: false, closedBy, closedAt: '2026-12-31T10:04:40.000Z' })
const markup = (door: ThreadDoor, busy = false) => render(<DoorRow door={door} busy={busy} onPress={() => {}} />)
const text = (html: string) => textOf(html).replaceAll(/\s+/g, ' ')

describe('a way in', () => {
  test('each has its name, what comes through it, and a guide that the app has', () => {
    for (const door of CLOSABLE_THREAD_DOORS) {
      const html = markup(open(door))
      expect(text(html)).toContain(en(DOOR_WORDS[door].name))
      expect(text(html)).toContain(en(DOOR_WORDS[door].hint))
      expect(text(html)).not.toMatch(/web\.settings|undefined|null|Closed/)
      expect(Object.keys(GUIDE_FILES)).toContain(DOOR_WORDS[door].guide)
      // the same words stand three times on the card: a screen reader hears which way in is meant
      expect(html).toContain(`aria-label="How it works: ${en(DOOR_WORDS[door].name)}"`)
    }
  })

  test('the switch stands for "open", has the name of the way in, and is not pressed twice', () => {
    const switchOf = (html: string) => html.match(/<input[^>]*data-thread-door-switch[^>]*>/)![0]
    expect(switchOf(markup(open('api')))).toContain('checked=""')
    expect(switchOf(markup(closed('api')))).not.toContain('checked=""')
    expect(switchOf(markup(open('api'), true))).toContain('aria-disabled="true"')
    const html = markup(open('mcp'))
    const named = switchOf(html).match(/aria-labelledby="([^"]+)"/)![1]!
    expect(html).toContain(`<h3 id="${named}"`)
  })

  test('a closed one says who and when; without the person only when; a name stays a name', () => {
    expect(text(markup(closed('cli')))).toContain('Closed by Olivia Owner on Dec 31, 2026.')
    expect(text(markup(closed('cli', null)))).toContain('Closed on Dec 31, 2026.')
    expect(text(markup(closed('cli', { ...PERSON, name: null })))).toContain('Closed on Dec 31, 2026.')
    expect(markup(closed('cli', { ...PERSON, name: '<b>Olivia</b>' }))).toContain('&lt;b&gt;Olivia&lt;/b&gt;')
  })
})
