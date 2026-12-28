/**
 * 50 letters with personal data while the program is killed again and again (SAF-3). Each letter goes out once, with the name and the address of
 * whoever wrote it, and neither the model nor a table ever has a name.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { KilledLetters, LETTERS } from './killed-letters.ts'

setDefaultTimeout(240_000)
const FIRST = ['Magdalena', 'Oliver', 'Chiara', 'Tobias', 'Eleanor']
const FAMILY = ['Hollerbach', 'Whitcombe', 'Zimmermann', 'Fernández', 'Lefebvre', 'Kowalczyk', 'Brandstetter', 'Ashworth', 'Moreau', 'Steinbrück']
/** Fifty people, no two with the same name. */
const nameOf = (i: number) => `${FIRST[i % 5]} ${FAMILY[Math.floor(i / 5) % 10]}`
const addressOf = (i: number) => `Lindenstraße ${i + 1}, 10117 Berlin`
const letterOf = (i: number) => `Good morning,\n\nMy name is ${nameOf(i)}. I was born on 9 November ${1940 + i}. I live at ${addressOf(i)}.\nPlease send my contract to my new address.\n\n${nameOf(i)}`

const letters = new KilledLetters()
const HIDES = '{ name: hide, address: hide, birth_date: hide }'
beforeAll(() => letters.open({ area: `    content:\n      places: { input: ${HIDES}, from_outside: ${HIDES}, to_model: ${HIDES} }\n` }))
afterAll(() => letters.close())

test('50 letters, and the program is killed at random moments: each goes out once with the right name, and no name stays anywhere', async () => {
  const program = await letters.killedAgain(letterOf, Number(process.env.KILLED_SEED ?? 2035))
  // each once, and to the right person
  expect(letters.given.map(({ number }) => number).sort()).toEqual(Array.from({ length: LETTERS }, (_, i) => `L-${i}`).sort())
  for (const { number, body } of letters.given) {
    const i = Number(number.slice(2))
    expect(body).toEqual({ to: nameOf(i), address: addressOf(i), born: `9 November ${1940 + i}`, text: `Dear ${nameOf(i)},\n\nwe have changed your address to ${addressOf(i)}.\n\nYour service` })
  }

  const secrets = [...FAMILY, 'Lindenstraße', '9 November']
  const holdsNone = (what: string, text: string) => expect([what, secrets.filter((secret) => text.includes(secret))]).toEqual([what, []])
  for (const one of letters.heard) holdsNone('the model', one)
  holdsNone('the log', JSON.stringify(program.lines))
  for await (const { table, text } of letters.rows()) holdsNone(table, text)
  await letters.stop(program)
})
