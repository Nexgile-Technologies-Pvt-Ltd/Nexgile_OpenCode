/** The saves of a page whose fields save one by one: in turn, each with the version that the one before it made. */
import { describe, expect, test } from 'bun:test'
import { SaveTurns, toAnswer } from '../save-turns'

interface Refusal {
  key: string
  conflict?: boolean
}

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

interface Change {
  title?: string
  due?: string
  status?: string
  statusId?: string
  reason?: string
  labels?: string[]
  description?: { purpose?: string; outOfScope?: string }
}

describe('why it was not stored', () => {
  test('is said of what is still not stored, not of what was refused last', () => {
    const turns = new SaveTurns<Change, string>()
    turns.refused({ title: 'Mine', labels: ['late'] }, 7, 'too many labels')
    turns.refused({ due: '2020-01-01' }, 7, 'in the past')
    expect(turns.reasons).toEqual(['too many labels', 'in the past'])
    turns.settled({ due: '2027-03-20' })
    expect(turns.reasons).toEqual(['too many labels'])
    turns.settled({ title: 'Mine' })
    expect(turns.reasons).toEqual(['too many labels'])
    turns.refused({ labels: ['later'] }, 8, 'no such label')
    expect(turns.reasons).toEqual(['no such label'])
    turns.settled({ labels: [] })
    expect(turns.reasons).toEqual([])
    turns.refused({ due: '2020-01-01' }, 9, 'in the past')
    turns.forget()
    expect(turns.reasons).toEqual([])
  })

  test('a conflict is answered first, for its answer sends the others too', () => {
    const conflict: Refusal = { key: 'conflict', conflict: true }
    const refused: Refusal = { key: 'refused' }
    const again: Refusal = { key: 'refused again' }
    expect(toAnswer([conflict, refused])).toBe(conflict)
    expect(toAnswer([refused, again])).toBe(again)
    expect(toAnswer([])).toBeNull()
  })
})

describe('what was not stored', () => {
  test('is kept while other fields are stored, until its own field is stored or it is given up', () => {
    const turns = new SaveTurns<Change>()
    turns.refused({ due: '2027-03-16' }, 7)
    turns.settled({ labels: ['late'] })
    expect(turns.unstored).toEqual({ change: { due: '2027-03-16' }, version: 7 })
    turns.settled({ due: '2027-03-20' })
    expect(turns.unstored).toBeNull()
    turns.refused({ title: 'Mine' }, 9)
    turns.forget()
    expect(turns.unstored).toBeNull()
  })

  test('is one change to send again: the later one wins in a field that both name, and the version is the first one', () => {
    const turns = new SaveTurns<Change>()
    turns.refused({ title: 'Mine', description: { purpose: 'Why' } }, 7)
    turns.refused({ title: 'Mine, later', labels: ['late'], description: { outOfScope: 'Not this' } }, 9)
    expect(turns.unstored).toEqual({ change: { title: 'Mine, later', labels: ['late'], description: { purpose: 'Why', outOfScope: 'Not this' } }, version: 7 })
    turns.settled({ title: 'Theirs', description: { purpose: 'Why' } })
    expect(turns.unstored?.change).toEqual({ labels: ['late'], description: { outOfScope: 'Not this' } })
    // sent again and stored
    turns.settled({ labels: ['late'], description: { outOfScope: 'Not this' } })
    expect(turns.unstored).toBeNull()
  })

  test('fields that are one choice are set anew together', () => {
    const turns = new SaveTurns<Change>([['status', 'statusId', 'reason']])
    turns.refused({ status: 'blocked', reason: 'Waits for the court', due: '2027-03-16' }, 7)
    turns.refused({ statusId: 'review' }, 7)
    expect(turns.unstored?.change).toEqual({ statusId: 'review', due: '2027-03-16' })
    turns.settled({ status: 'done' })
    expect(turns.unstored?.change).toEqual({ due: '2027-03-16' })
  })
})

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
