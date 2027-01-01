/**
 * What a person does while an answer is on its way (#1618): who keeps the focus, and how something that failed is told on another page. With
 * the pages themselves: apps/web/e2e/studio/slow-answers.e2e.ts.
 */
import { afterEach, describe, expect, mock, test } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import { connectRequestToasts } from '../../notifications/request-toasts'
import { focusLater, tellElsewhere } from '../meanwhile'

const { t } = setupI18n()

describe('the focus after a press', () => {
  const world = globalThis as { document?: unknown }
  const body = { name: 'body' }
  const page = { body, activeElement: body as unknown }
  const before = world.document
  afterEach(() => { world.document = before })
  const heading = () => ({ focus: mock() }) as unknown as HTMLElement & { focus: ReturnType<typeof mock> }
  /** Something that can have the focus. `isAround`: what gets the focus later stands in it. */
  const thing = (isAround = false) => ({ contains: () => isAround })
  /** `from` has the focus at the press, and `now` when the answer is there. */
  const isTaken = (from: unknown, now: unknown, pressed = true) => {
    world.document = page
    page.activeElement = from
    const focus = pressed ? focusLater() : focusLater(null)
    page.activeElement = now
    const place = heading()
    focus(place)
    return place.focus.mock.calls.length === 1
  }

  test('goes on when it stayed at the button, or when the button went away', () => {
    const [button, field] = [thing(), thing()]
    expect([isTaken(button, button), isTaken(button, body), isTaken(button, null), isTaken(body, body)]).toEqual([true, true, true, true])
    // the person writes, or is at another button
    expect([isTaken(button, field), isTaken(body, field)]).toEqual([false, false])
  })

  test('goes on when the page around it has it, as after a second press on the locked button', () => {
    expect([isTaken(thing(), thing(true)), isTaken(thing(), thing(true), false)]).toEqual([true, true])
  })

  test('stays with whoever has it when nobody pressed anything', () => {
    const field = thing()
    expect([isTaken(field, field, false), isTaken(field, body, false)]).toEqual([false, true])
  })
})

describe('what failed after the person went on', () => {
  const MAP = '/o/acme-dev/studio/projects/01a2a000-0000-7000-8000-000000000001/map?entry=rule%2Frefund'
  let disconnect = () => {}
  afterEach(() => disconnect())
  function toaster() {
    const said: { title: string; description: string; action: { label: string; onClick(): void }; duration: number }[] = []
    const error = (title: string, more: Omit<(typeof said)[number], 'title'>) => { said.push({ title, ...more }) }
    disconnect = connectRequestToasts({ error } as unknown as Parameters<typeof connectRequestToasts>[0])
    return said
  }

  test('is told with its name or its page, the reason and the way back, until the person closes it', () => {
    const said = toaster()
    tellElsewhere(t, { code: 'network' }, { to: MAP })
    tellElsewhere(t, { code: 'conflict' }, { to: MAP, what: 'Refunds over 100 euros', problemOf: () => ({ text: 'Somebody else changed it.' }) })
    tellElsewhere(t, { code: 'forbidden', status: 403 }, { to: '/o/acme-dev/studio/runtimes' })
    tellElsewhere(t, { code: 'forbidden', status: 403 }, { to: '/o/acme-dev/studio' })
    expect(said.map(({ title }) => title)).toEqual([
      '“Rules”: no answer came to your last step there.', '“Refunds over 100 euros”: your last step there did not work.', '“Runtimes”: your last step there did not work.', '“Studio”: your last step there did not work.',
    ])
    expect([said[0]!.description, said[1]!.description]).toEqual(['It may have worked all the same. Look there before you do it again.', 'Somebody else changed it.'])
    expect([said[0]!.action.label, said[0]!.duration]).toEqual(['Go there', Infinity])
  })

  test('waits for the place that shows it, and is told once', () => {
    tellElsewhere(t, { code: 'network' }, { to: MAP })
    const said = toaster()
    expect(said).toHaveLength(1)
    disconnect()
    expect(toaster()).toHaveLength(0)
  })

  test('is left to the session when that ended', () => {
    const said = toaster()
    tellElsewhere(t, { code: 'unauthenticated', status: 401 }, { to: MAP })
    expect(said).toEqual([])
  })
})
