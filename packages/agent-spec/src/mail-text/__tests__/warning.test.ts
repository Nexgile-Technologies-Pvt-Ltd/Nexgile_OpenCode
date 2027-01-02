/** What the mail server of a company writes above a letter from outside (docs/agents/warnings-above-a-letter.md). */
import { describe, expect, test } from 'bun:test'
import { saysOnlyThanks } from '../../only-thanks/index.ts'
import { languagesOfTalk, theirsIn, languagesOf } from '../../written-in/index.ts'
import { passedIn, splitMail, withoutMark, withoutWarning } from '../index.ts'

const LETTER = 'Hello, the lamp is broken. Please help.\nAnna'

const WARNINGS: Record<string, string> = {
  'the one that most companies take': 'CAUTION: This email originated from outside of the organization. Do not click links or open attachments unless you recognize the sender and know the content is safe.',
  'the same, in a mail without a form': 'CAUTION: This email originated from outside of the organization. Do\nnot click links or open attachments unless you recognize the sender\nand know the content is safe.',
  'in brackets': '[WARNING] This message comes from an external organization. Be careful of embedded links.',
  'in capital letters': '[EXTERNAL EMAIL] DO NOT CLICK links or attachments unless you recognize the sender and know the content is safe.',
  'two words and a piece of advice': 'EXTERNAL EMAIL: Be cautious with links and attachments.',
  'a table with two cells, and a name with a full stop': "| CAUTION: | This email originated from outside St. Mary's University. Exercise caution when opening attachments or clicking links. |",
  'only three words with stars': '*** EXTERNAL EMAIL ***',
  'a sign and two words': '⚠️ External sender',
  'a picture before it': '[image: Warning] CAUTION: This email originated from outside of the organization.',
  'bold, with the sign of a list': '> **CAUTION:** This email came from outside Acme Lamps Inc. and its partners. Think before you click on links.',
  'somebody who has never written': "You don't often get email from anna@globex.test. Learn why this is important (https://aka.ms/LearnAboutSenderIdentification)",
  'the same for a list of people': "Some people who received this message don't often get email from anna@globex.test. Learn why this is important (https://aka.ms/LearnAboutSenderIdentification)",
  'two lines': 'This email was sent by an external sender.\nConfirm you trust this sender before taking any actions.',
  'a sender for the first time': 'This email was sent by a sender that has never sent an email to this recipient before. Confirm you trust this sender before taking any actions.',
  'a title and a sentence': 'This Message Is From an External Sender\nThis message came from outside your organization.',
  'the people who help': 'This is an external email. If you suspect phishing, report it to the IT service desk.',
  'two of them': '[EXTERNAL]\n\nCAUTION: This email originated from outside of the organization.',
  'advice in a paragraph of its own': 'CAUTION: This email originated from outside of the organization.\n\nDo not open attachments unless you know the sender.',
  German: 'ACHTUNG: Diese E-Mail stammt von einem Absender außerhalb des Unternehmens. Klicken Sie nicht auf Links und öffnen Sie keine Anhänge, wenn Sie den Absender nicht kennen.',
  'German, broken in the middle': 'ACHTUNG: Diese E-Mail stammt von außerhalb. Klicken Sie nicht auf\nLinks und öffnen Sie keine Anhänge, wenn Sie den Absender nicht\nkennen.',
  'German, short': 'Externe E-Mail! Bitte seien Sie vorsichtig mit Anhängen und Links.',
  French: "ATTENTION : Cet e-mail provient d'une personne externe à votre organisation. Ne cliquez pas sur les liens et n'ouvrez pas les pièces jointes sauf si vous connaissez l’expéditeur.",
  Spanish: 'PRECAUCIÓN: Este correo electrónico se originó fuera de la organización. No haga clic en enlaces ni abra archivos adjuntos a menos que reconozca al remitente.',
  Italian: "ATTENZIONE: Questa email proviene dall'esterno. Non cliccare sui link e non aprire gli allegati se non conosci il mittente.",
  Dutch: 'LET OP: Deze e-mail is afkomstig van buiten de organisatie. Klik niet op links en open geen bijlagen tenzij je de afzender kent.',
  Portuguese: 'ATENÇÃO: Este e-mail foi enviado por um remetente externo. Não clique em links nem abra anexos se não conhecer o remetente.',
  Polish: 'UWAGA: Ta wiadomość pochodzi spoza organizacji. Nie klikaj w linki i nie otwieraj załączników, jeśli nie znasz nadawcy.',
}

describe('a warning above a letter', () => {
  for (const [name, warning] of Object.entries(WARNINGS)) {
    test(`is found: ${name}`, () => {
      for (const between of ['\n', '\n\n', '\n\n \n\n']) {
        const found = withoutWarning(`${warning}${between}${LETTER}`)
        expect(found.text).toBe(LETTER)
        // nothing of it gets lost
        const signs = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, '')
        expect(signs(found.warning ?? '')).toBe(signs(warning))
      }
    })
  }

  test('takes nothing of the letter along, also when the letter speaks of attachments', () => {
    for (const first of ['Please do not open the attachment, I have sent the wrong one.', 'Do not click the link in the last letter.', 'Attention! The lamp is on fire.', 'Bitte öffnen Sie den Anhang nicht.', 'The sender of the parcel is unknown.', 'Report 4711 is attached.']) {
      for (const warning of Object.values(WARNINGS)) expect(withoutWarning(`${warning}\n\n${first}\n${LETTER}`).text).toStartWith(first)
    }
  })

  test('is not there, and the letter stays as it is', () => {
    for (const first of [
      'This email is about my external hard drive.', 'Your external service did not come. Please send somebody.', 'Attention! The lamp is on fire.', 'Achtung: die Lampe brennt.', 'Die Mail an Ihren externen Dienstleister kam zurück.',
      'Die externe Festplatte ist kaputt.', 'Please do not open the attachment, I have sent the wrong one.', 'Warning: do not click the link in the last email, somebody has copied your page.', 'The sender of the parcel is not known to me.',
      'External hard drive 4711 is broken.', 'I got an external email from you, is that real?', 'The message from your external partner was not friendly.', 'Nicht auf Links klicken! Jemand gibt sich als Ihr Shop aus.', 'Ce message concerne la lampe extérieure.',
      'Este correo es para la lámpara exterior del jardín.', 'Questa mail è per la lampada da esterno.', 'Deze mail is voor de buitenlamp.', 'This message is for the person who sells outside lamps.', 'The email that you sent to my external address came back.',
      'You do not often get such a letter from a customer, so read on.', 'The sender is not at home.', 'Der Absender ist nicht zu erreichen.', 'Die Nachricht ist nicht angekommen.', 'Stop! Do not send the lamp.', 'Important: the address has changed.', 'Hinweis: Anhang fehlt.',
    ]) {
      for (const text of [`${first}\n\n${LETTER}`, first, `${first} ${LETTER}`]) expect(withoutWarning(text)).toEqual({ text, warning: null })
    }
    expect(withoutWarning('')).toEqual({ text: '', warning: null })
    expect(withoutWarning('\n\n')).toEqual({ text: '\n\n', warning: null })
    // below the first words of the customer it is their own
    const quoted = `Your colleague wrote this to me:\n\n${WARNINGS.German}`
    expect(withoutWarning(quoted)).toEqual({ text: quoted, warning: null })
  })

  test('with nothing below it leaves an empty letter', () => {
    for (const warning of Object.values(WARNINGS)) expect(withoutWarning(warning).text).toBe('')
  })

  test('in the words of the company, which it has entered', () => {
    const own = 'Stop & think! Diese Nachricht kommt nicht von uns, sondern von *. Fragen? Telefon 4711'
    const shown = '| STOP & THINK! Diese Nachricht kommt\nnicht von uns, sondern von anna@globex.test.\nFragen? Telefon 4711 |'
    expect(withoutWarning(`${shown}\n\n${LETTER}`)).toEqual({ text: `${shown}\n\n${LETTER}`, warning: null })
    expect(withoutWarning(`${shown}\n\n${LETTER}`, own)).toEqual({ text: LETTER, warning: 'STOP & THINK! Diese Nachricht kommt\nnicht von uns, sondern von anna@globex.test.\nFragen? Telefon 4711' })
    // another one is still found by its words, and a text that only begins like it is none
    expect(withoutWarning(`${WARNINGS.German}\n${LETTER}`, own).text).toBe(LETTER)
    for (const text of ['Stop & think! Diese Nachricht kommt von Anna.', `Stop & think! Diese Nachricht kommt nicht von uns, sondern von ${'a '.repeat(300)}. Fragen? Telefon 4711`, LETTER]) expect(withoutWarning(text, own)).toEqual({ text, warning: null })
    // a star at the end is the rest of its line, or the next word where all stands in one line
    const from = 'Stop and think! This mail is from *'
    for (const [above, letter] of [['Stop and think! This mail is from Otto Outside <otto@northwind.test>', `\n\n${LETTER}`], ['Stop and think! This mail is from\notto@northwind.test', `\n${LETTER}`], ['Stop and think! This mail is from otto@northwind.test', ' Hello, two more chairs please.']] as const)
      expect(withoutWarning(`${above}${letter}`, from)).toEqual({ text: letter.trim(), warning: above })
    // what is too short says nothing, and a star alone takes no letter away
    for (const few of ['*', '', ' ', 'Hello', '***', 'Hello*']) expect(withoutWarning(LETTER, few)).toEqual({ text: LETTER, warning: null })
  })

  test('costs nothing, however long the letter is, and whatever stands in it', () => {
    const long = [`${WARNINGS.German}\n\n${'Die Lampe ist kaputt. '.repeat(50_000)}`, 'CAUTION: '.repeat(20_000), 'This email '.repeat(20_000), `This email was sent ${'from a '.repeat(20_000)}`, '| '.repeat(100_000), `${'do not click links '.repeat(20_000)}`, `This email came from outside ${'of a '.repeat(300)}!`, '\n'.repeat(100_000), '('.repeat(50_000), 'You do not often get email from '.repeat(5_000)]
    for (const text of long) {
      const before = performance.now()
      withoutWarning(text, 'Stop & think! * of *')
      withoutMark(text.slice(0, 20_000))
      expect(performance.now() - before).toBeLessThan(500)
    }
  })
})

describe('the mark before a subject', () => {
  test('is taken out, also behind the sign of an answer', () => {
    for (const [subject, wanted, mark] of [
      ['[EXTERNAL] My lamp', 'My lamp', '[EXTERNAL]'], ['Re: [EXTERNAL] My lamp', 'Re: My lamp', '[EXTERNAL]'], ['[EXTERNAL] Re: My lamp', 'Re: My lamp', '[EXTERNAL]'], ['AW: [EXT] AW: [EXT] Lampe', 'AW: AW: Lampe', '[EXT]'],
      ['#External: Lamp', 'Lamp', '#External:'], ['*** EXTERNAL *** Lamp', 'Lamp', '*** EXTERNAL ***'], ['EXTERNAL: Lamp', 'Lamp', 'EXTERNAL:'], ['(Extern) Lampe', 'Lampe', '(Extern)'], ['[EXTERNE MAIL] Lampe', 'Lampe', '[EXTERNE MAIL]'],
      ['[EXTERNE]Lampe', 'Lampe', '[EXTERNE]'], ['<Externo> Lámpara', 'Lámpara', '<Externo>'], ['[ESTERNO] Lampada', 'Lampada', '[ESTERNO]'], ['[External Sender] Fwd: Order', 'Fwd: Order', '[External Sender]'],
    ] as const) expect(withoutMark(subject)).toEqual({ subject: wanted, mark })
  })
  test('is not there', () => {
    for (const subject of ['External hard drive broken', 'Externe Festplatte: kaputt', 'Re: my external lamp', '[Extension 12] Lamp', '[Ticket 4711] Lamp', '[External]', '', 'Re:', '[EXTERNAL] ', 'Extern gelagert: Lampe', 'The lamp [EXTERNAL]']) expect(withoutMark(subject)).toEqual({ subject, mark: null })
  })
})

describe('whoever reads the letter', () => {
  test('sees the older mail below it, and whether it is passed on', () => {
    const below = `${WARNINGS.German}\n\nYes, please.\n\nOn Mon, 3 Jan 2027 at 10:12, Kim <kim@acme.test> wrote:\n> Shall we send it?`
    expect(splitMail(below, '[EXTERNAL] Re: Lamp')).toEqual({ text: 'Yes, please.', older: [{ head: 'On Mon, 3 Jan 2027 at 10:12, Kim <kim@acme.test> wrote:', text: 'Shall we send it?' }], passesOn: false, warning: WARNINGS.German! })
    // without a word of their own. Before, the warning was taken for one, and the order stood among the older mails
    const order = '---------- Forwarded message ---------\nFrom: Tom <tom@globex.test>\nDate: Mon, 3 Jan 2027\nSubject: Order\nTo: Anna <anna@globex.test>\n\nFive lamps, please.'
    for (const subject of ['[EXTERNAL] Fwd: Order', '[EXTERNAL] Order', '']) {
      expect(splitMail(`${WARNINGS.German}\n\n${order}`, subject)).toEqual({ text: order, older: [], passesOn: true, warning: WARNINGS.German! })
    }
    expect(splitMail(LETTER, 'Lamp')).toEqual({ text: LETTER, older: [], passesOn: false })
  })

  test('knows the language of the customer, and not that of the mail server', () => {
    const [german, english] = ['Guten Tag,\nmeine neue Lampe ist leider schon kaputt. Was soll ich jetzt tun?\nAnna Weber', 'Hello,\nmy new lamp is broken already. What shall I do now with it?\nAnna Weber']
    expect(languagesOfTalk([`${WARNINGS['the one that most companies take']}\n\n${german}`])).toEqual(['de'])
    expect(languagesOfTalk([`${WARNINGS.German}\n\n${english}`])).toEqual(['en'])
    const around = { who: new Set(['anna@globex.test']), isOurs: () => false }
    const theirs = (mail: object) => languagesOf(theirsIn({ from: 'anna@globex.test', ...mail }, around))
    expect(theirs({ text: `${WARNINGS.German}\n\n${english}` })).toEqual(['en'])
    // the words of the company in a field of their own are none of the customer
    expect(theirs({ text: 'Danke!', mailWarning: 'Stop and think! This letter does not come from us, and nobody has looked at it.' })).toEqual([])
  })

  test('finds the letter that somebody has passed on, with a warning above it, or above theirs', () => {
    const head = ['---------- Forwarded message ---------', 'From: Anna Weber <anna@globex.test>', 'Date: Mon, 30 Nov 2026 at 10:12', 'Subject: [EXTERNAL] My lamp', 'To: Ben <ben@acme.test>', '', ''].join('\n')
    const passed = { note: 'Please have a look.', text: LETTER, head: expect.objectContaining({ from: 'Anna Weber <anna@globex.test>' }) }
    expect(passedIn(`Please have a look.\n\n${head}${WARNINGS.German}\n\n${LETTER}`, 'Fwd: [EXTERNAL] My lamp')).toEqual(passed)
    expect(passedIn(`${WARNINGS.German}\n\nPlease have a look.\n\n${head}${LETTER}`, '[EXTERNAL] Fwd: My lamp')).toEqual(passed)
  })

  test('sees that it says nothing but thanks', () => {
    for (const warning of Object.values(WARNINGS)) expect(saysOnlyThanks(`${warning}\n\nDanke!\nAnna Weber`)).toBe(true)
    for (const warning of Object.values(WARNINGS)) expect(saysOnlyThanks(`${warning}\n\nThank you, and where is my lamp`)).toBe(false)
    expect(saysOnlyThanks(WARNINGS.German!)).toBe(false)
  })
})
