/** The saves of a page whose fields save one by one: in turn, each with the version that the one before it made. */
import { describe, expect, test } from 'bun:test'
import { SaveTurns } from '../save-turns'

/** An item as the platform keeps it: a save that names another version is refused. */
function item() {
  const stored = { version: 5, fields: {} as Record<string, string> }
  const save = async (named: number, fields: Record<string, string>): Promise<number> => {
    await Bun.sleep(5)
    if (named !== stored.version) throw new Error('version_conflict')
    Object.assign(stored.fields, fields)
    return ++stored.version
  }
  return { stored, save }
}

function page(it: ReturnType<typeof item>) {
  const turns = new SaveTurns()
  const change = (seen: number, fields: Record<string, string>) =>
    turns.take(async () => {
      try {
        const named = turns.version(seen)
        turns.stored(named, await it.save(named, fields))
        return true
      } catch {
        return false
      }
    })
  return { turns, change }
}

describe('SaveTurns', () => {
  test('three fields changed before the first answer are all stored, in order, though each began from the same version', async () => {
    const it = item()
    const { turns, change } = page(it)
    const all = [change(5, { due: '2027-03-01' }), change(5, { labels: 'late' }), change(5, { labels: 'late, fee' })]
    expect(turns.busy).toBe(true)
    expect(await Promise.all(all)).toEqual([true, true, true])
    expect(it.stored).toEqual({ version: 8, fields: { due: '2027-03-01', labels: 'late, fee' } })
    expect([turns.busy, turns.failed]).toEqual([false, false])
  })

  test('what somebody else changed in between is a conflict still, and is not forgotten when the save behind it succeeds', async () => {
    const it = item()
    const { turns, change } = page(it)
    expect(await change(5, { due: '2027-03-01' })).toBe(true)
    // a colleague: 6 becomes 7
    await it.save(6, { title: 'Theirs' })
    const [mine, next] = [change(5, { title: 'Mine' }), change(7, { labels: 'late' })]
    expect(await mine).toBe(false)
    expect(await next).toBe(true)
    expect(it.stored.fields).toEqual({ due: '2027-03-01', title: 'Theirs', labels: 'late' })
    expect(turns.failed).toBe(true)
    // the next one begins anew
    expect(await change(8, { due: '2027-04-01' })).toBe(true)
    expect(turns.failed).toBe(false)
  })

  test('a save that throws does not hold up the ones behind it', async () => {
    const turns = new SaveTurns()
    const thrown = turns.take(() => Promise.reject(new Error('gone')))
    const next = turns.take(async () => true)
    await expect(thrown).rejects.toThrow('gone')
    expect(await next).toBe(true)
    expect([turns.busy, turns.failed]).toEqual([false, true])
  })
})
