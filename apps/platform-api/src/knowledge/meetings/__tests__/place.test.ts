import { describe, expect, test } from 'bun:test'
import { beside, isOfMeeting } from '../place.ts'

const at = (time: string) => new Date(`2026-12-28T${time}:00Z`)
const entry = (externalId: string, from: string, to: string) => ({ externalId, startedAt: at(from), endedAt: at(to) })
const [nine, half, eleven] = [entry('nine', '09:00', '09:30'), entry('half', '09:30', '10:00'), entry('eleven', '11:00', '11:30')]
const all = [nine, half, eleven]

describe('one address for several meetings', () => {
  test.each([
    ['in the time of one', '09:05', '09:28', 'nine'],
    ['a little too long', '09:02', '09:41', 'nine'],
    ['people come two minutes early, while the one before still has its time', '09:28', '10:02', 'half'],
    ['the end of the one before, after somebody came back', '09:20', '09:33', 'nine'],
    ['it is not known when it ended, or it goes on', '09:28', null, 'nine'],
    ['the second in which one ends and the next begins', '09:30', null, 'half'],
    ['between two, nearer to the one before', '10:10', '10:15', 'half'],
    ['between two, nearer to the one after', '10:50', '10:55', 'eleven'],
    ['before all', '08:40', '08:50', 'nine'],
    ['after all', '11:50', '12:10', 'eleven'],
  ])('%s', (_, from, to, whose) => {
    const stretch = { startedAt: at(from), endedAt: to === null ? null : at(to) }
    expect(all.filter((m) => isOfMeeting(stretch, m, all.filter((o) => o !== m))).map((m) => m.externalId)).toEqual([whose])
  })

  test('of two at the same time it is the one that began later; alone, everything is its own', () => {
    const long = entry('long', '08:00', '12:00')
    expect([isOfMeeting({ startedAt: at('09:05'), endedAt: at('09:20') }, nine, [long]), isOfMeeting({ startedAt: at('09:05'), endedAt: at('09:20') }, long, [nine])]).toEqual([true, false])
    expect(isOfMeeting({ startedAt: at('23:00'), endedAt: null }, nine, [])).toBe(true)
  })

  test('asks for the entries around the meeting, without itself and without other addresses', async () => {
    const asked: string[] = []
    const found = await beside(nine, async (from, to) => { asked.push(from.toISOString(), to.toISOString()); return all }, (m) => m !== eleven)
    expect(found).toEqual([half])
    expect(asked).toEqual(['2026-12-28T08:00:00.000Z', '2026-12-28T11:30:00.000Z'])
  })
})
