/** The mails of the programs that people use, as they write them: what is new is told from the old mail below it, in the page too. */
import { splitMail } from '@nexgile/agent-spec/mail-text'
import { describe, expect, test } from 'bun:test'
import { inParts, type InParts, noteOlder, withoutSeen } from '../texts/mail.ts'
import { textOfPage } from '../texts/page.ts'

const ANNA = 'Anna Meier &lt;<a href="mailto:anna@acme.test">anna@acme.test</a>&gt;'
const NEW = ['Now 7 pieces, please.', 'Ben']
const OLD = ['Please send 5 pieces.', 'Anna']
const wroteIn = (words: string): string => `${words} Anna Meier <anna@acme.test>`

/** The page, and what stands above the old mail. */
const PROGRAMS: ReadonlyArray<[name: string, page: string, head: string]> = [
  ['Gmail', `<div dir="ltr">${NEW[0]}<div><br></div><div>${NEW[1]}</div></div><br><div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">On Sun, 3 Jan 2027 at 10:12, ${ANNA} wrote:<br></div><blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex"><div dir="ltr">${OLD[0]}<div><br></div><div>${OLD[1]}</div></div></blockquote></div>`,
    'On Sun, 3 Jan 2027 at 10:12, Anna Meier <anna@acme.test> wrote:'],
  ['Outlook for Windows', `<html><head><style>p.MsoNormal{margin:0}</style></head><body><div class=WordSection1><p class=MsoNormal>${NEW[0]}<o:p></o:p></p><p class=MsoNormal><o:p>&nbsp;</o:p></p><p class=MsoNormal>${NEW[1]}<o:p></o:p></p><div><div style='border:none;border-top:solid #E1E1E1 1.0pt;padding:3.0pt 0cm 0cm 0cm'><p class=MsoNormal><b><span lang=EN-US>From:</span></b><span lang=EN-US> Anna Meier &lt;anna@acme.test&gt; <br><b>Sent:</b> Sunday, January 3, 2027 10:12 AM<br><b>To:</b> Ben &lt;ben@shop.test&gt;<br><b>Subject:</b> Order<o:p></o:p></span></p></div></div><p class=MsoNormal><o:p>&nbsp;</o:p></p><p class=MsoNormal>${OLD[0]}<o:p></o:p></p><p class=MsoNormal>${OLD[1]}<o:p></o:p></p></div></body></html>`,
    'From: Anna Meier <anna@acme.test>\nSent: Sunday, January 3, 2027 10:12 AM\nTo: Ben <ben@shop.test>\nSubject: Order'],
  ['Outlook in a browser', `<div style="font-family:Calibri">${NEW[0]}</div><div><br></div><div>${NEW[1]}</div><div id="appendonsend"></div><hr style="display:inline-block;width:98%" tabindex="-1"><div id="divRplyFwdMsg" dir="ltr"><font face="Calibri, sans-serif"><b>Von:</b> Anna Meier &lt;anna@acme.test&gt;<br><b>Gesendet:</b> Sonntag, 3. Januar 2027 10:12<br><b>An:</b> Ben &lt;ben@shop.test&gt;<br><b>Betreff:</b> Order</font><div>&nbsp;</div></div><div>${OLD[0]}</div><div>${OLD[1]}</div>`,
    'Von: Anna Meier <anna@acme.test>\nGesendet: Sonntag, 3. Januar 2027 10:12\nAn: Ben <ben@shop.test>\nBetreff: Order'],
  ['Outlook that passed through another Outlook', `<div>${NEW[0]}</div><div>${NEW[1]}</div><div id="x_divRplyFwdMsg"><b>De :</b> Anna Meier &lt;anna@acme.test&gt;<br><b>Envoyé :</b> dimanche 3 janvier 2027 10:12<br><b>À :</b> Ben<br><b>Objet :</b> Order</div><div>${OLD[0]}</div><div>${OLD[1]}</div>`,
    'De : Anna Meier <anna@acme.test>\nEnvoyé : dimanche 3 janvier 2027 10:12\nÀ : Ben\nObjet : Order'],
  ['Mail of Apple', `<html><body>${NEW[0]}<br><br>${NEW[1]}<br><div><br><blockquote type="cite"><div>Am 03.01.2027 um 10:12 schrieb Anna Meier &lt;anna@acme.test&gt;:</div><br class="Apple-interchange-newline"><div>${OLD[0]}<br><br>${OLD[1]}</div></blockquote></div></body></html>`, 'Am 03.01.2027 um 10:12 schrieb Anna Meier <anna@acme.test>:'],
  ['Thunderbird', `<p>${NEW[0]}</p><p>${NEW[1]}</p><div class="moz-cite-prefix">Am 03.01.27 um 10:12 schrieb Anna Meier:<br></div><blockquote type="cite" cite="mid:x@acme.test"><p>${OLD[0]}</p><div><p>${OLD[1]}</p></div></blockquote>`, 'Am 03.01.27 um 10:12 schrieb Anna Meier:'],
  ['Yahoo', `<div>${NEW[0]}</div><div>${NEW[1]}</div><div id="yahoo_quoted_12" class="yahoo_quoted"><div><div>On Sunday, January 3, 2027 at 10:12:00 AM GMT+1, Anna Meier &lt;anna@acme.test&gt; wrote:</div><div><br></div><div><div>${OLD[0]}</div><div>${OLD[1]}</div></div></div></div>`, 'On Sunday, January 3, 2027 at 10:12:00 AM GMT+1, Anna Meier <anna@acme.test> wrote:'],
  ['GMX and web.de', `<div>${NEW[0]}</div><div>${NEW[1]}</div><div name="quote" style="margin:10px 5px 5px 10px; border-left:2px solid #C3D9E5;"><div><b>Gesendet:</b>&nbsp;Sonntag, 3. Januar 2027 um 10:12 Uhr<br/><b>Von:</b>&nbsp;&quot;Anna Meier&quot; &lt;anna@acme.test&gt;<br/><b>An:</b>&nbsp;ben@shop.test<br/><b>Betreff:</b>&nbsp;Order</div><div name="quoted-content"><div>${OLD[0]}</div><div>${OLD[1]}</div></div></div>`,
    'Gesendet: Sonntag, 3. Januar 2027 um 10:12 Uhr\nVon: "Anna Meier" <anna@acme.test>\nAn: ben@shop.test\nBetreff: Order'],
  ['Proton', `<div>${NEW[0]}</div><div>${NEW[1]}</div><div class="protonmail_quote">On Sunday, January 3rd, 2027 at 10:12 AM, Anna Meier &lt;anna@acme.test&gt; wrote:<br><br><blockquote class="protonmail_quote" type="cite"><div>${OLD[0]}</div><div>${OLD[1]}</div></blockquote></div>`, 'On Sunday, January 3rd, 2027 at 10:12 AM, Anna Meier <anna@acme.test> wrote:'],
  ['a program whose words nobody knows', `<p>${NEW[0]}</p><p>${NEW[1]}</p><div style='border:none;border-top:solid #E1E1E1 1.0pt'><p><b>Xyz:</b> Anna<br><b>Uvw:</b> 2027</p></div><p>${OLD[0]}</p><p>${OLD[1]}</p>`, ''],
]

describe('a page', () => {
  test.each(PROGRAMS)('%s', (_, page, head) => {
    const { text, older } = splitMail(textOfPage(page, { marksOlder: true }), 'Re: Order')
    expect(text.split(/\n+/)).toEqual(NEW)
    expect(older).toHaveLength(1)
    const first = head === '' ? ['Xyz: Anna', 'Uvw: 2027'] : []
    expect([older[0]!.head ?? '', older[0]!.text.split(/\n+/)]).toEqual([head, [...first, ...OLD]])
    // without being asked, the page is read as ever
    expect(textOfPage(page)).not.toMatch(/^(>|-----Original)/m)
  })
  test('a part that is only further in, and a quote that somebody has made, are no old mail', () => {
    expect(splitMail(textOfPage('<div>Our offer:</div><blockquote style="margin:0 0 0 40px;border:none;padding:0px"><div>5 pieces for EUR 100</div></blockquote><div>Ben</div>', { marksOlder: true }))).toEqual({ text: 'Our offer:\n5 pieces for EUR 100\n\nBen', older: [], passesOn: false })
    expect(textOfPage('<blockquote>Said once</blockquote>', { marksOlder: true })).toBe('Said once')
  })
  test('answers between the lines stand with what they answer', () => {
    const page = '<div>Hi,</div><blockquote type="cite"><div>How many?</div></blockquote><div>7</div><blockquote type="cite"><div>Where to?<blockquote type="cite">older</blockquote></div></blockquote><div>Hamburg</div>'
    expect(splitMail(textOfPage(page, { marksOlder: true }))).toEqual({ text: 'Hi,\n\n> How many?\n\n7\n\n> Where to?\n>\n>> older\n\nHamburg', older: [{ head: null, text: 'How many?\n\nWhere to?' }, { head: null, text: 'older' }], passesOn: false })
  })
  test('a page that somebody has broken, or made to take long, is read in time', () => {
    for (const page of ['<blockquote type="cite">'.repeat(50_000), '</blockquote>'.repeat(50_000), `${'<div class="yahoo_quoted">'.repeat(20_000)}x`, `<blockquote ${'class="'.repeat(50_000)}>x`, `<div id="${'x_'.repeat(100_000)}">y</div>`, '<div style="border-top:solid '.repeat(20_000)]) {
      const began = performance.now()
      splitMail(textOfPage(page, { marksOlder: true }), 'Re: x')
      expect([page.slice(0, 30), performance.now() - began < 2_000]).toEqual([page.slice(0, 30), true])
    }
  })
})

describe('as an action gives it', () => {
  const read = (plain: string, pages: string[], most = 1_000, subject = 'Re: Order') => {
    const notes: string[] = []
    return { ...inParts({ plain, pages }, subject, most, (text) => notes.push(text), 'The mail of today'), notes }
  }
  const page = PROGRAMS[0]![1]
  test('the text alone comes first, and the page where only that one marks the old mail', () => {
    expect(read(`${NEW.join('\n')}\n\n> ${OLD[0]}`, [page]).older).toEqual([{ head: null, text: OLD[0]! }])
    expect(read(`${NEW.join('\n')}\n${OLD.join('\n')}`, [page])).toMatchObject({ text: NEW.join('\n\n'), older: [{ head: wroteIn('On Sun, 3 Jan 2027 at 10:12,') + ' wrote:', text: OLD.join('\n\n') }] })
    // and with no old mail in either, the text stays as its program wrote it
    expect(read('We need  5\n> 3 pieces', ['<p>We need 5<br>&gt; 3 pieces</p>'])).toEqual({ text: 'We need  5\n> 3 pieces', older: [], passesOn: false, notes: [] })
    expect(read('', ['<p>One</p>', '<p>Two</p>']).text).toBe('One\n\nTwo')
  })
  test('one that is passed on is whole, as its page shows it', () => {
    const passed = `<div>Please book it.</div><div class="gmail_quote"><div class="gmail_attr">---------- Forwarded message ---------<br>From: ${ANNA}<br>Date: Sun, 3 Jan 2027 at 10:12<br>Subject: Order<br>To: Ben</div><blockquote type="cite">${OLD[0]}</blockquote></div>`
    expect(read('', [passed], 1_000, 'Fwd: Order')).toMatchObject({ older: [], passesOn: true, text: expect.not.stringMatching(/^>/m) })
  })
  test('a long one is cut, both parts on their own, and never in the middle of a sign', () => {
    const long = read(`${'🧾'.repeat(700)}\n\n> ${'a'.repeat(600)}\n>> ${'b'.repeat(600)}\n>>> c`, [], 1_001)
    expect([long.text, long.older.map(({ text }) => text.length)]).toEqual(['🧾'.repeat(500), [600, 401]])
    expect(long.notes).toEqual(['The mail of today is longer: its first 1,001 signs stand here.', 'The mail of today carries more of older mails along than stands here.'])
  })
  test('in a conversation a mail names only the older ones that do not stand there', () => {
    const mail = (text: string, ...older: string[]): InParts => ({ text, older: older.map((one) => ({ head: null, text: one })), passesOn: false })
    const all = withoutSeen([mail('We pay EUR 500.'), mail('Thanks', 'We pay\nEUR 500.'), mail('So you owe us EUR 5,000.', 'Thanks', 'We pay EUR 5,000.'), mail('?', 'So you owe us EUR 5,000.', 'For nobody else')])
    expect(all.map(({ older }) => (older as Array<{ text: string }>).map(({ text }) => text))).toEqual([[], [], ['We pay EUR 5,000.'], ['For nobody else']])
  })
  test('an agent hears once what the older ones are, and nothing where there are none', () => {
    const notes: string[] = []
    const parts = { note: (text: string) => void notes.push(text) }
    noteOlder(parts, [{ text: 'a', older: [] }, { text: 'b' }])
    expect(notes).toEqual([])
    noteOlder(parts, [{ older: [{ head: null, text: 'x' }] }, { older: [{ head: null, text: 'y' }] }])
    expect(notes).toEqual([expect.stringContaining('what was written then, and not what the sender wants now')])
  })
})
