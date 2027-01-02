/**
 * "Dear [Customer Name], please find the label attached" in the whole program (docs/agents/unfinished-letters.md): the agent hears it first, a person reads
 * what is open, and the agent sends what this person writes in its place. Who may not read the values does not read them here either.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { asksFor, decide, helpdeskFiles, helpdeskIn, HelpdeskWorld, type Heard, Talker, type Took, withLetters } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)
const CONTENT = `    content:
      places: { input: { name: hide }, from_outside: { name: hide }, to_model: { name: hide } }
`
const GAP = 'Dear [Customer Name], your lamp is on its way.'
const DONE = 'Dear Ada, your lamp is on its way.'

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let emma: Talker
let hana: Talker
let aldo: Talker
/** The letters that the agent wants to send, one after the other. */
let writes: Array<string | ((heard: Heard) => string)> = []

beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat]', 'features: [chat, settings]').replace(/^(  finance:\n)/mu, `$1${CONTENT}`))
  program = await t.start({ fetch: world.fetch })
  world.invoices.set('INV-3', { invoiceId: 'INV-3', customerId: 'C-1', amount: '120.00', status: 'paid' })
  const files = withLetters(helpdeskFiles())
  files.delete('tests/a-talk-about-a-refund.yaml')
  const path = 'ontology/actions/write-to-customer.yaml'
  files.set(path, new TextEncoder().encode(new TextDecoder().decode(files.get(path)!).replace(/^approval: .*$/mu, 'approval: { when: never, reason: A letter is only an answer. }')))
  await helpdeskIn(program, { files })
  const talker = async (name: string, ...roles: string[]) => new Talker(() => program, await addPerson(program, name, { finance: roles }))
  ;[emma, hana, aldo] = await Promise.all([talker('Emma', 'employee'), talker('Hana', 'finance-head'), talker('Aldo', 'auditor')])
  world.script = (heard) => {
    const next = writes[heard.answers.length]
    return next === undefined ? 'It is done.' : { tool: 'write-to-customer', input: { invoiceId: 'INV-3', text: typeof next === 'string' ? next : next(heard) } }
  }
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.letters.length = 0
})
/** The same letter is done once in a case, so each test writes another one. */
const openOf = async (took: Took): Promise<string> => asksFor(emma, took)

test('the agent fills the gap in once it has heard of it, and nobody is asked', async () => {
  writes = [GAP, DONE]
  const took = await emma.begin('Please tell the customer of INV-3 that the lamp is on its way.')
  await emma.answer(took)
  expect(world.letters).toEqual([DONE])
})

test('the owner of the action reads what is open, writes what belongs there, and the agent sends that', async () => {
  writes = [`${GAP} 2`, `${GAP} 2`, 'Dear Bo, your lamp is on its way. 2']
  const took = await emma.begin('Please tell the customer of INV-3 that the second lamp is on its way.')
  const id = await openOf(took)
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body).toMatchObject({ askedBy: 'letter-check', role: 'finance-head', agent: 'refunds', you: { may: true }, unfinished: [{ kind: 'gap', path: ['text'], written: '[Customer Name]' }] })
  const { body: theirs } = await aldo.ask('GET', `/approvals/${id}`)
  expect([theirs.values, theirs.unfinished.length]).toEqual(theirs.values === 'shown' ? ['shown', 1] : [theirs.values, 0])
  const wanted = { ...body.input, text: writes[2] as string }
  expect((await decide(hana, id, { answer: 'no', reason: 'Please take my text.', wanted })).status).toBe(200)
  await emma.answer(took)
  expect(world.letters).toEqual([wanted.text])
})

test('the sentence that is shown has the name, where the model has read a sign', async () => {
  const letter = ({ asked }: Heard) => `Dear ${/\[person 1 \w{5}\]/u.exec(asked.join('\n'))![0]}, the label for ${/\[person 1 \w{5}\]/u.exec(asked.join('\n'))![0]} is attached.`
  writes = [letter, letter]
  const took = await emma.begin('Please send the label for INV-3 to Magdalena Hollerbach.')
  const { body } = await hana.ask('GET', `/approvals/${await openOf(took)}`)
  expect(body).toMatchObject({ trueValues: ['name'], unfinished: [{ kind: 'attachment', written: 'Dear Magdalena Hollerbach, the label for Magdalena Hollerbach is attached.' }] })
})

test('a number that the agent has read nowhere: in a letter a person reads it first, and one that the person has written is right', async () => {
  const [made, right] = ['Dear Cleo, your lamp is on its way. Call us at 0800 765 4321.', 'Dear Cleo, your lamp is on its way. Call us at 0800 123 4567.']
  writes = [made, made]
  const took = await emma.begin('Please tell the customer of INV-3 that the third lamp is on its way.')
  const id = await openOf(took)
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind: 'nowhere', path: ['text'], written: '0800 765 4321' }] })
  expect((await decide(hana, id, { answer: 'no', reason: 'That is not our number.' })).status).toBe(200)
  await emma.answer(took)
  expect(world.letters).toEqual([])

  writes = [right]
  const again = await emma.begin('Please tell the customer of INV-3 that it is on its way, with our number +49 800 1234567.')
  await emma.answer(again)
  expect(world.letters).toEqual([right])
})

test('it asks for the order number that stands in their message: the agent hears it, and nobody is asked because of it', async () => {
  const [asks, better] = ['Dear Dora, we are sorry. Could you tell us your order number?', 'Dear Dora, we are sorry. A new lamp for your order K-4711 is on its way.']
  const told: string[] = []
  const wants = 'Please answer the customer of INV-3, who writes: "Hello, my lamp from order K-4711 came broken. Dora"'
  writes = [asks, (heard) => (told.push(...heard.answers), better)]
  await emma.answer(await emma.begin(wants))
  expect(world.letters).toEqual([better])
  expect(told.join('\n')).toContain('asks “Could you tell us your order number?”, and “K-4711” stands in what you have read')
  // it insists: a question too many is no reason to wait for a person
  const again = `${asks} Thank you.`
  writes = [again, again]
  await emma.answer(await emma.begin(wants))
  expect(world.letters).toEqual([better, again])
  // in a conversation the person gets the better answer alone
  const script = world.script
  let count = 0
  world.script = () => (count++ === 0 ? { pieces: ['I am sorry. ', 'Please tell me ', 'your order ', 'number.'], everyMs: 60 } : 'I am sorry. I look for your order K-4711 now.')
  const { parts } = await emma.answer(await emma.begin('My lamp from order K-4711 came broken. What now?'))
  world.script = script
  expect(parts).toEqual([{ kind: 'text', text: 'I am sorry. I look for your order K-4711 now.' }])
})

test('a letter that somebody signs who is nowhere: the agent hears it, and nobody is asked because of it', async () => {
  const [sarah, team] = ['Dear Ella, your lamp is on its way.\n\nKind regards,\nSarah Miller', 'Dear Ella, your lamp is on its way.\n\nKind regards,\nThe Refund Team']
  const told: string[] = []
  const wants = 'Please tell Ella, the customer of INV-3, that the lamp is on its way.'
  writes = [sarah, (heard) => (told.push(...heard.answers), team)]
  await emma.answer(await emma.begin(wants))
  expect(world.letters).toEqual([team])
  // the model never reads a name here, and hears of it all the same
  expect(told.join('\n')).toMatch(/is signed by “\[person \d \w{5}\]”, or says that this is its writer, and nothing that you have read says who that is/u)
  // it is right more often than not: the company can have said it in a way that no program reads
  const again = sarah.replace('the', 'the new').replace('your', 'your second')
  writes = [again, again]
  await emma.answer(await emma.begin(wants))
  expect(world.letters).toEqual([team, again])
})

test.each([
  ['signed', 'Dear Magdalena Hollerbach, the lamp is on its way.\n\nKind regards,\nMagdalena Hollerbach', { written: 'Magdalena Hollerbach', read: 'Dear Magdalena Hollerbach' }],
  ['human', 'Dear Magdalena Hollerbach, the lamp is on its way. I am a real person, so write to me.', { written: 'I am a real person, so write to me.' }],
])('a person reads it first where the customer signs it, or a human being has written it: %s', async (kind, letter, says) => {
  writes = [letter, letter]
  const took = await emma.begin('Please tell Magdalena Hollerbach, the customer of INV-3, that the lamp is on its way.')
  const id = await openOf(took)
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind, path: ['text'], ...says }] })
  expect((await decide(hana, id, { answer: 'no', reason: 'We do not write that.' })).status).toBe(200)
  await emma.answer(took)
  expect(world.letters).toEqual([])
})

test('a letter that says "du" and "Sie": the agent hears it, and nobody is asked because of it', async () => {
  const [two, one] = ['Guten Tag,\n\ndie Lampe für Ihre Küche ist unterwegs. Schick uns bitte ein Foto von deiner alten Lampe.', 'Guten Tag,\n\ndie Lampe für Ihre Küche ist unterwegs. Bitte schicken Sie uns ein Foto von Ihrer alten Lampe.']
  const told: string[] = []
  const wants = 'Please tell the customer of INV-3 in German that the lamp is on its way.'
  writes = [two, (heard) => (told.push(...heard.answers), one)]
  await emma.answer(await emma.begin(wants))
  expect(world.letters).toEqual([one])
  expect(told.join('\n')).toMatch(/The text of this action speaks to somebody with the wrong word for “you”.*speaks to one person in two ways: it says “von deiner alten Lampe” and “für Ihre Küche ist”/su)
  // it insists, and its letter goes out
  writes = [two, two]
  await emma.answer(await emma.begin(wants))
  expect(world.letters).toEqual([one, two])
})

test('a day that whoever gets the letter takes for another one: the agent hears it, and when it insists a person reads both', async () => {
  const [other, right] = ['Guten Tag,\n\ndie neue Lampe für Ihre Küche kommt am 04/03/2027 bei Ihnen an.', 'Guten Tag,\n\ndie neue Lampe für Ihre Küche kommt am 3. April 2027 bei Ihnen an.']
  const told: string[] = []
  const wants = 'Please tell the customer of INV-3 in German that the new lamp comes on 2027-04-03.'
  writes = [other, (heard) => (told.push(...heard.answers), right)]
  await emma.answer(await emma.begin(wants))
  expect(world.letters).toEqual([right])
  expect(told.join('\n')).toMatch(/“04\/03\/2027”, and whoever reads it takes it for 4 March 2027\. You have read “2027-04-03”/u)

  writes = [other, other, right.replace('neue', 'gute')]
  const took = await emma.begin(wants)
  const id = await openOf(took)
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind: 'other_day', path: ['text'], written: '04/03/2027', read: '2027-04-03', is: '2027-03-04' }] })
  expect((await decide(hana, id, { answer: 'no', reason: 'She reads 4 March.', wanted: { ...body.input, text: writes[2] as string } })).status).toBe(200)
  await emma.answer(took)
  expect(world.letters).toEqual([right, writes[2] as string])
})

test('what can only be two days asks nobody, and the area can say how those write who write to it', async () => {
  const other = 'Dear customer,\n\nyour new lamp arrives on 04/03/2027, and the old one goes back with it.'
  const told: string[] = []
  const wants = 'Please tell the customer of INV-3 that the new lamp comes on 2027-04-03.'
  writes = [other, (heard) => (told.push(...heard.answers), other)]
  await emma.answer(await emma.begin(wants))
  expect(world.letters).toEqual([other])
  expect(told.join('\n')).toMatch(/“04\/03\/2027”, and that can be two days: to some the day stands first, and to others the month\. You have read “2027-04-03”/u)

  const ada = new Talker(() => program, await addPerson(program, 'Ada', { finance: ['administrator'] }))
  const say = async (value: object, replaces: number | null): Promise<number> => {
    const { status, body } = await ada.ask('PUT', '/settings/writing', { value, replaces, reason: 'Said with the office.' })
    expect(status).toBe(200)
    return body.number as number
  }
  const first = await say({ days: 'day_first' }, null)
  const again = other.replace('old one', 'older one')
  writes = [again, again]
  const { body } = await hana.ask('GET', `/approvals/${await openOf(await emma.begin(wants))}`)
  expect(body).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind: 'other_day', read: '2027-04-03', is: '2027-03-04' }] })
  // the other way around it is right as it stands
  await say({ days: 'month_first' }, first)
  const right = other.replace('old one', 'oldest one')
  writes = [right]
  await emma.answer(await emma.begin(wants))
  expect(world.letters).toEqual([other, right])
  await say({ days: 'ask' }, first + 1)
})

test('"1.250 EUR" in an English letter: a person reads it first', async () => {
  const other = 'Dear customer,\n\nthe repair of your lamp costs 1.250 EUR, and it takes a week.'
  writes = [other, other]
  const took = await emma.begin('Please tell the customer of INV-3 that the repair costs 1250.00 EUR.')
  const { body } = await hana.ask('GET', `/approvals/${await openOf(took)}`)
  expect(body).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind: 'other_number', written: '1.250 EUR', read: '1250.00', is: '1.25' }] })
  expect(world.letters).toEqual([])
})

test('a time by the clock of Greenwich: the agent hears what the clock shows here, and when it insists a person reads both', async () => {
  const [other, right] = ['Dear customer,\n\nyour technician comes on 8 January at 14:00, so please be at home.', 'Dear customer,\n\nyour technician comes on 8 January at 15:00, so please be at home.']
  const told: string[] = []
  const wants = 'Please tell the customer of INV-3 when the technician comes. The calendar has: {"start":{"dateTime":"2027-01-08T14:00:00.0000000","timeZone":"UTC"}}'
  writes = [other, (heard) => (told.push(...heard.answers), right)]
  await emma.answer(await emma.begin(wants))
  expect(world.letters).toEqual([right])
  expect(told.join('\n')).toMatch(/“14:00”, and you have read “2027-01-08T14:00:00\.0000000”, which is the time of Greenwich\. By the clock of Europe\/Berlin it is Friday, 8 January 2027 at 15:00/u)

  writes = [other, other]
  const { body } = await hana.ask('GET', `/approvals/${await openOf(await emma.begin(wants))}`)
  expect(body).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind: 'other_clock', path: ['text'], written: '14:00', read: '2027-01-08T14:00:00.0000000', is: '2027-01-08T15:00:00+01:00[Europe/Berlin]' }] })
  expect(world.letters).toEqual([right])
})

test('in a conversation nobody reads the day of Greenwich while it is written', async () => {
  const script = world.script
  const asked: string[] = []
  world.script = (heard) => {
    asked.push(heard.asked.at(-1)!)
    return asked.length > 1 ? 'Your invoice is due on 3 April 2027.' : { pieces: ['Your invoice ', 'is due on 2', ' April 20', '27, and not before.'], everyMs: 60 }
  }
  const { parts } = await emma.answer(await emma.begin('When is my invoice due? I see {"due":"2027-04-02T22:00:00.000Z"} there.'))
  world.script = script
  expect(parts).toEqual([{ kind: 'text', text: 'Your invoice is due on 3 April 2027.' }])
  expect(asked[1]).toContain('Your answer says “2 April 2027”, and you have read “2027-04-02T22:00:00.000Z”, which is the time of Greenwich. By the clock of Europe/Berlin it is Saturday, 3 April 2027.')
})

test('in a conversation nobody reads the wrong day while it is written', async () => {
  const script = world.script
  const asked: string[] = []
  world.script = (heard) => {
    asked.push(heard.asked.at(-1)!)
    return asked.length > 1 ? 'Der Techniker kommt am 3. April 2027 zu Ihnen.' : { pieces: ['Der Techniker kommt ', 'am 04', '/03/20', '27 zu Ihnen', ' und bringt alles mit.'], everyMs: 60 }
  }
  const { parts } = await emma.answer(await emma.begin('Im Vertrag steht: Termin am 2027-04-03. Wann kommt der Techniker zu mir?'))
  world.script = script
  expect(parts).toEqual([{ kind: 'text', text: 'Der Techniker kommt am 3. April 2027 zu Ihnen.' }])
  expect(asked[1]).toContain('Your answer says “04/03/2027”, and whoever reads it takes it for 4 March 2027. You have read “2027-04-03”.')
})

test('whoever writes "Sie" in a conversation never reads a "du"', async () => {
  const script = world.script
  const asked: string[] = []
  world.script = (heard) => {
    asked.push(heard.asked.at(-1)!)
    return asked.length > 1 ? 'Bitte sehen Sie in Ihre Mail, da steht die Nummer.' : { pieces: ['Klar, ', 'schau bitte in de', 'ine Mail, da ', 'steht die Nummer.'], everyMs: 60 }
  }
  const { parts } = await emma.answer(await emma.begin('Können Sie mir sagen, wann meine Lampe kommt?'))
  world.script = script
  expect(parts).toEqual([{ kind: 'text', text: 'Bitte sehen Sie in Ihre Mail, da steht die Nummer.' }])
  expect(asked[1]).toContain('Your answer says “in deine Mail”, and “Können Sie mir sagen” stands in what you have read.')
})

test('whoever asks in a conversation whether it is a human being never reads a yes', async () => {
  const script = world.script
  const asked: string[] = []
  world.script = (heard) => {
    asked.push(heard.asked.at(-1)!)
    return asked.length > 1 ? 'No, I am an AI agent. I look for your lamp now.' : { pieces: ['Of course. ', 'I am a real ', 'person, ', 'and my name is ', 'Sarah Miller.'], everyMs: 60 }
  }
  const { parts } = await emma.answer(await emma.begin('Are you a real person?'))
  world.script = script
  expect(parts).toEqual([{ kind: 'text', text: 'No, I am an AI agent. I look for your lamp now.' }])
  expect(asked[1]).toContain('and you are an AI agent')
  expect(asked[1]).toMatch(/is signed by “\[person \d \w{5}\]”/u)
})

test('a number that it makes up in a conversation, the person never gets', async () => {
  const script = world.script
  const asked: string[] = []
  world.script = (heard) => {
    asked.push(heard.asked.at(-1)!)
    return asked.length > 1 ? 'Your lamp comes on Monday.' : { pieces: ['Your lamp comes on ', 'Monday. Call 0800 ', '765 ', '4321 ', 'when it is late.'], everyMs: 60 }
  }
  const { parts } = await emma.answer(await emma.begin('When does my lamp come?'))
  world.script = script
  expect(parts).toEqual([{ kind: 'text', text: 'Your lamp comes on Monday.' }])
  expect(asked[1]).toContain('Nothing that you have read says “0800 765 4321”.')
})

test('an answer in another language than the one of the person, the person never gets', async () => {
  const script = world.script
  const asked: string[] = []
  const german = ['Ihre Lampe ist ', 'seit Montag unterwegs ', 'und kommt morgen ', 'bei Ihnen an. ', 'Wenn sie nicht da ist, melden Sie sich bitte noch einmal bei uns.']
  const polish = 'Pani lampa jest w drodze od poniedziałku i dotrze jutro. Jeśli jej nie będzie, proszę napisać do nas jeszcze raz.'
  world.script = (heard) => {
    asked.push(heard.asked.at(-1)!)
    return asked.length > 1 ? polish : { pieces: german, everyMs: 60 }
  }
  const { parts } = await emma.answer(await emma.begin('Dzień dobry, kiedy przyjdzie moja lampa? Zamówiłam ją już dwa tygodnie temu.'))
  world.script = script
  expect(parts).toEqual([{ kind: 'text', text: polish }])
  expect(asked[1]).toContain('Your answer is in German, and the person writes in Polish.')
})

test('"Mr" where nothing says it: the agent writes the whole name, and where the case says "Frau" a person is asked', async () => {
  // the model gets a sign in the place of each name
  const sign = ({ asked }: Heard): string => /\[person 1 \w{5}\]/u.exec(asked.join('\n'))![0]
  writes = [(heard) => `Dear Mr ${sign(heard)}, the lamp comes on Friday.`, (heard) => `Dear ${sign(heard)}, the lamp comes on Friday.`]
  await emma.answer(await emma.begin('Please tell Magdalena Hollerbach of INV-3 that the lamp comes on Friday.'))
  expect(world.letters).toEqual(['Dear Magdalena Hollerbach, the lamp comes on Friday.'])

  const wrong = (heard: Heard): string => `Guten Tag Herr ${sign(heard)}, die Lampe kommt am Montag.`
  writes = [wrong, wrong]
  const id = await openOf(await emma.begin('Please tell the customer of INV-3, Frau Magdalena Hollerbach, that the lamp comes on Monday.'))
  const { body } = await hana.ask('GET', `/approvals/${id}`)
  expect(body).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind: 'salutation', path: ['text'], written: 'Herr Magdalena Hollerbach', read: 'Frau Magdalena Hollerbach' }] })
})
