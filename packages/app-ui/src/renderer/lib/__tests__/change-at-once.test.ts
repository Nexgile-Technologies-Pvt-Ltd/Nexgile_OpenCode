import { describe, expect, test } from 'bun:test'
import { changeAtOnce } from '../change-at-once'

interface Card { column?: string; name: string; archivedAt?: number }

function shown(card: Card | null) {
  const screen = { card, history: [] as Partial<Card>[] }
  return {
    screen,
    read: () => screen.card,
    show: (values: Partial<Card>) => {
      screen.history.push(values)
      if (screen.card) screen.card = { ...screen.card, ...values }
    },
  }
}

describe('a change shown before the server has it', () => {
  test('is on the screen at once and stays when the server takes it', async () => {
    const { screen, read, show } = shown({ column: 'todo', name: 'Table' })
    let sent = (): void => {}
    const done = changeAtOnce(read, show, { column: 'done' }, () => new Promise<void>(resolve => { sent = resolve }))
    expect(screen.card?.column).toBe('done')
    sent()
    expect(await done).toBe(true)
    expect(screen.card).toEqual({ column: 'done', name: 'Table' })
  })

  test("is taken back when it is refused, as a viewer's is, a field that was not set included", async () => {
    const { screen, read, show } = shown({ name: 'Table' })
    expect(await changeAtOnce(read, show, { column: 'done', archivedAt: 5 }, () => Promise.reject(new Error('You can only view this workspace')))).toBe(false)
    expect(screen.card).toEqual({ column: undefined, name: 'Table', archivedAt: undefined })
  })

  test('leaves what somebody else changed meanwhile, and a thing that is gone', async () => {
    const { screen, read, show } = shown({ column: 'todo', name: 'Table' })
    await changeAtOnce(read, show, { column: 'done', name: 'Mine' }, async () => {
      screen.card = { ...screen.card!, column: 'review' }
      throw new Error('refused')
    })
    expect(screen.card).toEqual({ column: 'review', name: 'Table' })
    await changeAtOnce(read, show, { name: 'Late' }, async () => {
      screen.card = null
      throw new Error('refused')
    })
    expect(screen.card).toBeNull()
  })
})
