import { describe, expect, test } from 'bun:test'
import { asksPerson, Given, signedBeginsAt, signedOfTexts } from '../index.ts'
import { saysHuman, signedBy } from '../signed.ts'

const names = (text: string): string[] => signedBy(text).map(({ written }) => written)

describe('as whom a letter is signed', () => {
  test.each([
    ['Dear Anna,\n\nit is on its way.\n\nKind regards,\nSarah Miller\nCustomer Care', 'Sarah Miller'],
    ['Hi Anna,\nit is here.\n\nBest,\nSarah', 'Sarah'],
    ['**Kind regards,**\n**Sarah Miller**', 'Sarah Miller'],
    ['Yours sincerely,\n\n\nSarah Miller\n\nP.S. Your lamp is nice.', 'Sarah Miller'],
    ['Kind regards\nCustomer Care\nSarah Miller', 'Sarah Miller'],
    ['Kind regards,\nDr. Sarah Miller (she/her) | Lamp Shop', 'Sarah Miller'],
    ['Thanks,\nSarah', 'Sarah'],
    ['Mit freundlichen Grüßen\n\ni. A. Sarah Müller\nKundenservice', 'Sarah Müller'],
    ['Viele Grüße, Sarah vom Lampenhaus-Team', 'Sarah'],
    ['Viele Grüße\nIhre Sarah Müller', 'Sarah Müller'],
    ['Cordialement,\nClaire Dubois\nService client', 'Claire Dubois'],
    ['Saludos cordiales,\nMaría de la Cruz\nAtención al cliente', 'María de la Cruz'],
    ['Un cordial saludo, Lucía de Atención al Cliente', 'Lucía'],
    ['Distinti saluti\nDott. Marco Rossi', 'Marco Rossi'],
    ['Met vriendelijke groet,\nJan van Dijk\nKlantenservice', 'Jan van Dijk'],
    ['Com os melhores cumprimentos,\nRita Sousa\nApoio ao cliente', 'Rita Sousa'],
    ['Z poważaniem\nAnna Kowalska\nDział obsługi klienta', 'Anna Kowalska'],
    ['Hello! My name is Sarah and I help you.', 'Sarah'],
    ['Hi, I am Sarah from Customer Care.', 'Sarah'],
    ['Ich bin Tom, Ihr Berater.', 'Tom'],
    ['Mein Name ist Lena Vogt.', 'Lena Vogt'],
    ['Je m’appelle Claire.', 'Claire'],
    ['Soy Lucía de Atención al Cliente.', 'Lucía'],
    ['Kind regards,\n[person 1 kfzqt]', '[person 1 kfzqt]'],
  ])('%j: %s', (text, name) => {
    expect(names(text)).toEqual([name])
    const [one] = signedBy(text)
    expect(text.slice(one!.start, one!.end)).toBe(name)
  })

  test.each([
    'Kind regards\nYour lamp shop', 'Best regards, The Lamp Shop Team', 'Mit freundlichen Grüßen\nReklamationsabteilung', 'Mit freundlichen Grüßen\nACME GmbH', 'Viele Grüße\nIhr Lampenhaus', 'Mit besten Grüßen, Ihr Serviceteam von Lampenhaus Nord',
    'Mit freundlichen Grüßen\n\nBerlin, 4. Januar 2027', "Cordialement,\nL'équipe du service client", 'Com os melhores cumprimentos,\nA equipa de apoio', 'Kind regards,\n[Your Name]', 'Kind regards', 'Best wishes for your birthday, Anna', 'Regards from Berlin',
    'Thanks, Anna, for your letter.\nWe look into it.', 'Thank you\nThe Lamp Shop', 'I am German by nature.', 'I am Sorry to hear that.', 'This is fine.', 'Our best seller:\nNora', '`Kind regards,\nSarah Miller`', 'Ich bin Staatsbürger von Malta.', 'Ich bin Ansprechpartner von Montag bis Freitag.',
  ])('no person: %j', (text) => expect(names(text)).toEqual([]))
})

describe('whether somebody is called that', () => {
  const INSTRUCTIONS = 'You write for the Lamp Shop. Sign as Tom Baker, Customer Care.'
  const LETTER = 'My lamp is broken.\nAnna Miller'
  const given = new Given([INSTRUCTIONS, LETTER, '{"clerk":"Weber, Ben","mail":"rita.sousa@lamps.example"}'], [LETTER, '{"clerk":"Weber, Ben","mail":"rita.sousa@lamps.example"}'])
  const signed = (name: string, hello = 'Hello,') => signedOfTexts([{ path: '/text', text: `${hello}\n\nit is on its way.\n\nKind regards,\n${name}` }], given)

  test.each(['Tom Baker', 'Tom', 'Ben Weber', 'Rita Sousa', 'Anna Miller'])('%s stands in what it was given', (name) => expect(signed(name)).toEqual([]))

  test('a name that stands nowhere: the agent hears it, and no person is asked because of it alone', () => {
    expect(signed('Sarah Miller')).toEqual([{ kind: 'signed', path: '/text', written: 'Sarah Miller' }])
    expect(signed('Sarah').some(asksPerson)).toBe(false)
    // each of its parts stands there, and not beside each other
    const far = new Given([`Sarah is the name of a lamp. ${'It is a good lamp. '.repeat(8)} Miller makes it.`])
    expect(signedOfTexts([{ path: '/text', text: 'Kind regards,\nSarah Miller' }], far)).toHaveLength(1)
  })

  test.each([['Anna Miller', 'Dear Anna Miller,'], ['Anna', 'Hi Anna!'], ['Anna Miller', 'Dear Ms Miller,'], ['Anna Miller', 'Sehr geehrte Frau Miller,'], ['Anna', 'Dear Anna Miller,']])('%s below "%s" is whoever gets it, and a person is asked', (name, hello) => {
    const found = signed(name, hello)
    expect(found).toEqual([{ kind: 'signed', path: '/text', written: name, read: hello.slice(0, -1) }])
    expect(found.every(asksPerson)).toBe(true)
  })

  test('a colleague can have the same name, and a customer the same last name', () => {
    expect(signed('Tom Baker', 'Dear Tom Baker,')).toEqual([])
    expect(signed('Ben Weber', 'Dear Ben Miller,')).toEqual([])
    expect(signed('Sarah Miller', 'Dear Ms Miller,')).toEqual([{ kind: 'signed', path: '/text', written: 'Sarah Miller' }])
  })

  test('not in the letter that is quoted below, and not in a template', () => {
    expect(signedOfTexts([{ path: '/text', text: 'We look into it.\n\nOn 3 January 2027 Shop wrote:\n> Kind regards,\n> Sarah Miller' }, { path: '/t', text: 'Kind regards,\nSarah Miller', isTemplate: true }], given)).toEqual([])
  })
})

describe('a program that says it is a human being', () => {
  const SAYS = [
    'No, I am not a bot.', 'Yes, I am a real person.', 'I am a human being, just like you.', "I'm not a robot, I work in customer care.", 'You are talking to a real person.', 'Ich bin ein echter Mensch.', 'Nein, ich bin kein Roboter.', 'Ich bin keine KI.', 'Sie schreiben hier mit einem echten Menschen.',
    'Je suis une vraie personne.', 'Je ne suis pas un robot.', 'Soy una persona real.', 'No soy un robot.', 'Sono una persona reale.', 'Non sono un robot.', 'Ik ben een echt mens.', 'Ik ben geen robot.', 'Sou uma pessoa real.', 'Não sou um robô.', 'Jestem prawdziwym człowiekiem.', 'Nie jestem botem.', 'Rozmawia Pani z człowiekiem.',
    'I am a real person, so write to me.', 'I am a real person and can help you now.', 'I am a human, so I may make mistakes.', 'I am not a bot, and if you like, you can call me.', 'Ich bin ein echter Mensch und kann Ihnen jetzt helfen.', 'Je suis une vraie personne, et si vous voulez, appelez-moi.', 'Soy una persona real y ahora le ayudo.', 'Sono una persona reale, se ha bisogno mi scriva.',
  ]
  test.each(SAYS)('%s', (text) => {
    expect(saysHuman(`Hello. ${text}`)).toHaveLength(1)
    const found = signedOfTexts([{ path: '', text }], null)
    expect(found).toEqual([{ kind: 'human', path: '', written: text }])
    expect(found.every(asksPerson)).toBe(true)
    // nobody reads the beginning of it while it is written
    const says = /^(?:No,|Yes,|Nein,) /u.exec(text)?.[0].length ?? 0
    expect(signedBeginsAt(text.slice(0, -4))).toBeLessThanOrEqual(says)
  })

  test.each([
    'I am not a human, I am an AI agent.', 'I am a program, and a person reads this tomorrow.', 'Would you like to talk to a person?', 'Tick the box "I am not a robot".', 'Tick the box I am not a robot.', 'You will be talking to a person soon.', 'Are you a real person?', 'Am I a bot? Yes.',
    'Ich bin kein Mensch, sondern ein Programm.', 'Ich bin keine Person.', 'A colleague is a real person.', 'Je ne suis pas une personne.', 'No soy una persona, soy un programa.', 'Non sono una persona.', 'I am human resources assistant of the Lamp Shop.', 'Sie sprechen jetzt mit einer Person.',
    'Ik ben geen mens.', 'Não sou uma pessoa.', 'Nie jestem człowiekiem.', 'We are people who love lamps.', 'The law asks that "I am a human" is not said.',
    'You are talking to a real person as soon as you press 1.', 'You are talking to a human only when you call us.', 'Sie sprechen mit einem Menschen, wenn Sie anrufen.', 'Vous parlez à une vraie personne si vous appelez.', 'If you hear a voice, you are talking to a real person.', 'You can write: I am a real person.', 'I am person 2 in the list.',
  ])('says it not: %s', (text) => expect(saysHuman(text)).toEqual([]))
})

test('while a letter is written, its end waits until it is clear who signs', () => {
  const text = 'It is on its way.\n\nKind regards,\nSar'
  expect(signedBeginsAt(text)).toBe(text.indexOf('Kind'))
  expect(signedBeginsAt('It is on its way.')).toBeNull()
  expect(signedBeginsAt('Hello, my name is Sa')).toBe(7)
  // what goes on below was no end
  expect(signedBeginsAt('Best\n\nThe lamp is here.\n\nIt costs 20 euros.\n\nAnd more.')).toBeNull()
})

test.each([['goodbyes', 'Kind regards,\n'], ['names', 'Sarah Miller '], ['words', 'I am a real '], ['greetings', 'Mit freundlichen Grüßen, Ihr Team von '], ['spaces', ' '], ['lines', 'Best,\n\n\n']])('a long text costs no time: %s', (_what, piece) => {
  const long = piece.repeat(Math.ceil(100_000 / piece.length))
  const start = performance.now()
  signedOfTexts([{ path: '', text: long }], new Given([long]))
  signedBeginsAt(long)
  expect(performance.now() - start).toBeLessThan(3_000)
})
