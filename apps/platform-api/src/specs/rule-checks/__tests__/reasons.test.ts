/** QAL-1: the reason of a suggestion that comes from what an expert said, without the name of somebody whose account is deleted (rule-checks/reasons.ts). */
import { expect, test } from 'bun:test'
import { confirmedBy, reasonWithoutName, saidBy } from '../reasons.ts'

const AT = new Date('2026-12-01T10:00:00Z')
const LATER = new Date('2026-12-02T10:00:00Z')

test('it says who, when and with which words', () => {
  expect(saidBy('Ben Beck', AT, 'By email.')).toBe('Said by Ben Beck on 2026-12-01: “By email.”')
  expect(saidBy(null, AT, 'By email.')).toBe('Said by someone who has left on 2026-12-01: “By email.”')
  expect(confirmedBy([{ name: 'Ben Beck', at: AT }, { name: null, at: LATER }], 'By email.')).toBe('Confirmed by Ben Beck on 2026-12-01. Confirmed by someone who has left on 2026-12-02: “By email.”')
})

test('the name goes out and everything else stays, also twice', () => {
  for (const name of ['Ben Beck', 'Beck, Ben', 'Dr. Beck: Ben', '$& (Ben) [x]*', 'Ben by Beck on 5', '贝克', '👩‍💻', 'x'.repeat(200)]) {
    const said = reasonWithoutName(saidBy(name, AT, `Ask ${name} on Monday.`), name)
    expect(said).toBe(saidBy(null, AT, `Ask ${name} on Monday.`))
    expect(reasonWithoutName(said, name)).toBe(said)
    // somebody who has another name from today
    expect(reasonWithoutName(saidBy(name, AT, `Ask ${name} on Monday.`), name, 'Bea $& New')).toBe(saidBy('Bea $& New', AT, `Ask ${name} on Monday.`))
    const people = [{ name: 'Anna Arndt', at: AT }, { name, at: LATER }]
    expect(reasonWithoutName(`${confirmedBy(people, 'By email.')} The code changed since.\n${name} wrote it.`, name)).toBe(`${confirmedBy([people[0]!, { name: null, at: LATER }], 'By email.')} The code changed since.\n${name} wrote it.`)
  }
})

test('only the whole name at that place counts: what somebody typed is left alone', () => {
  for (const reason of [saidBy('Ben Beckmann', AT, 'Yes.'), saidBy('Dr. Ben Beck', AT, 'Yes.'), 'Said by Ben Beck on the phone', 'As Ben Beck said: “yes”', 'Ben Beck', '', `We asked.\n${saidBy('Ben Beck', AT, 'Yes.')}`]) expect(reasonWithoutName(reason, 'Ben Beck')).toBe(reason)
  expect(reasonWithoutName(saidBy('Ben Beck', AT, 'Yes.'), '')).toBe(saidBy('Ben Beck', AT, 'Yes.'))
})

test('a reason that was cut in the middle of the words loses the name too', () => {
  const cut = saidBy('Ben Beck', AT, 'word '.repeat(2000)).slice(0, 600)
  expect(reasonWithoutName(cut, 'Ben Beck')).toBe(`Said by someone who has left${cut.slice('Said by Ben Beck'.length)}`)
  // and never gets longer than a reason may be
  const longest = saidBy('Bo', AT, 'x'.repeat(2_000)).slice(0, 2_000)
  expect(reasonWithoutName(longest, 'Bo')).toBe(`Said by someone who has left${longest.slice('Said by Bo'.length)}`.slice(0, 1_999) + '…')
})
