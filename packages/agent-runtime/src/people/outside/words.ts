/**
 * The emails to somebody outside the company: the one that asks, with the words of the package, and those that come after it, and the ones with
 * a code. What stands around the words of the package is in `@nexgile/agent-spec/mails`, because Studio shows it too.
 *
 * An email never holds a button that answers: programs open the links of an email before a person does. The link opens a page, a press there
 * sends a code, and only the code opens the question.
 */
import { standsThere } from '@nexgile/agent-spec/content-rules'
import { type MailToDesign, wordsToDesign } from '@nexgile/agent-spec/mail-designs'
import { AROUND, inMailWidth, MAIL_FONT, mailButton, type MailLanguage, untilWords, withoutLinks } from '@nexgile/agent-spec/mails'
import { firstWords, testSentence } from '../../for-tests/index.ts'
import type { DesignInUse } from '../../mail-designs/index.ts'
import type { OutsideMailKind } from '../../store/index.ts'
import { inDesign } from '../mail/in-design.ts'
import type { Mail } from '../mail/mailer.ts'
import { lastWords, replyFor } from '../mail/reply.ts'

export interface Written {
  subject: string
  text: string
  html: string
  pictures?: NonNullable<Mail['pictures']>
}
interface WithReply extends Written, Pick<Mail, 'reply'> {}
/** The design of the organisation, and the id of the email, which its pictures have too. */
export interface Look {
  used: DesignInUse
  id: string
}
/** The same words in the design. The plain text stays what it was. What the company has below each email can stand in the design already, and then it does not stand there twice. */
function lookingLike(look: Look | null, plain: Written, { below, ...to }: MailToDesign): Written {
  if (look === null) return plain
  const drawn = (more: Pick<MailToDesign, 'below'>) => inDesign(look.used, wordsToDesign({ ...to, ...more }, look.used.front), plain.text, look.id)
  const own = drawn({})
  const words = (own.html ?? '').replace(/<[^>]*>/g, ' ')
  return { ...plain, ...(!below || [below, escaped(below)].some((one) => standsThere(one, words)) ? own : drawn({ below })) }
}

interface Words {
  remind: string
  again: string
  takenBack: { subject(of: string): string; text: string }
  /** Enough of several have answered (STP-3). */
  settled: { subject(of: string): string; text: string }
  /** Where the area does not allow a kind of value that stands in the words of the package. */
  plain: { subject: string; text: string }
  code: { subject(area: string): string; text(code: string, minutes: number): string; notYou: string }
}

const WORDS: Record<MailLanguage, Words> = {
  en: {
    remind: 'we have not heard from you yet. Here is our email once more:',
    again: 'here is a new link. The one in our email of before does not open any more.',
    takenBack: { subject: (of) => `Not needed any more: ${of}`, text: 'we do not need your answer any more. The link in our email does not open any more, and there is nothing that you have to do.' },
    settled: { subject: (of) => `Settled: ${of}`, text: 'this is settled, so we do not need your answer any more. The link in our email does not open any more, and there is nothing that you have to do.' },
    plain: { subject: 'We need an answer from you', text: 'we need an answer from you. What it is about stands on the page behind this link.' },
    code: {
      subject: (area) => `Your code for the page of ${area}`,
      text: (code, minutes) => `Your code is ${code}. It is good for ${minutes} minutes, and only the newest one opens the page.`,
      notYou: 'You did not ask for a code? Then somebody else has opened our email. Give this code to nobody.',
    },
  },
  de: {
    remind: 'wir haben noch nichts von Ihnen gehört. Hier ist unsere E-Mail noch einmal:',
    again: 'hier ist ein neuer Link. Der Link in unserer früheren E-Mail geht nicht mehr auf.',
    takenBack: { subject: (of) => `Nicht mehr nötig: ${of}`, text: 'wir brauchen Ihre Antwort nicht mehr. Der Link in unserer E-Mail geht nicht mehr auf, und Sie müssen nichts tun.' },
    settled: { subject: (of) => `Erledigt: ${of}`, text: 'das ist erledigt, deshalb brauchen wir Ihre Antwort nicht mehr. Der Link in unserer E-Mail geht nicht mehr auf, und Sie müssen nichts tun.' },
    plain: { subject: 'Wir brauchen eine Antwort von Ihnen', text: 'wir brauchen eine Antwort von Ihnen. Worum es geht, steht auf der Seite hinter diesem Link.' },
    code: {
      subject: (area) => `Ihr Code für die Seite von ${area}`,
      text: (code, minutes) => `Ihr Code ist ${code}. Er gilt ${minutes} Minuten, und nur der neueste öffnet die Seite.`,
      notYou: 'Sie haben keinen Code angefordert? Dann hat jemand anderes unsere E-Mail geöffnet. Geben Sie diesen Code niemandem.',
    },
  },
}

const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
/** The name of an area or of a package is one line, whatever somebody typed. */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

type Block = { text: string; is?: 'small' | 'code' } | { button: string; before: string; link: string; /** Below the button, for whoever says no. */ no?: { words: string; link: string } } | { facts: Facts }
/** Which company writes: the last words of the email. */
const ofCompany = (below: string | null): Block[] => (below === null ? [] : [{ text: below, is: 'small' }])
type Facts = ReadonlyArray<{ label: string; value: string }>

/** The same content twice: as plain text, and with a button for whoever reads HTML. Nothing in it is loaded from anywhere. A long word that somebody typed makes no telephone wider. */
export function written(language: MailLanguage, subject: string, blocks: readonly Block[]): Written {
  const text = blocks.map((block) => {
    if ('facts' in block) return block.facts.map(({ label, value }) => `${label}: ${value}`).join('\n')
    return 'button' in block ? [`${block.before}\n${block.link}`, ...(block.no ? [`${block.no.words}:\n${block.no.link}`] : [])].join('\n\n') : block.text
  }).join('\n\n')
  const html = blocks.map((block) => {
    if ('facts' in block) return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;font-size:16px;line-height:1.5;color:#1f2933">${block.facts.map(({ label, value }) => `<tr><td dir="auto" valign="top" style="padding:4px 16px 4px 0;color:#52606d;overflow-wrap:anywhere">${escaped(label)}</td><td dir="auto" valign="top" style="padding:4px 0;overflow-wrap:anywhere">${escaped(value)}</td></tr>`).join('')}</table>`
    if ('button' in block) {
      const no = block.no ? `<p dir="auto" style="margin:0 0 24px"><a href="${escaped(block.no.link)}" style="color:#0f766e">${escaped(block.no.words)}</a></p>` : ''
      return `${mailButton({ link: escaped(block.link), words: escaped(block.button), ground: '#0f766e', letters: '#ffffff', margin: no === '' ? '24px 0' : '24px 0 16px' })}${no}`
    }
    const style = block.is === 'small' ? 'margin:0 0 12px;font-size:14px;color:#52606d' : block.is === 'code' ? 'margin:0 0 16px;font-size:18px' : 'margin:0 0 16px'
    return `<p dir="auto" style="${style}">${escaped(block.text).replaceAll('\n', '<br>')}</p>`
  })
  return {
    subject,
    text: `${text}\n`,
    html: `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escaped(subject)}</title></head><body style="margin:0;padding:24px 16px;background-color:#ffffff">${inMailWidth(560, `<div style="font-family:${MAIL_FONT};font-size:16px;line-height:1.5;color:#1f2933;overflow-wrap:anywhere">${html.join('')}</div>`)}</body></html>`,
  }
}

export interface OutsideMail {
  kind: OutsideMailKind
  language: MailLanguage
  name: string | null
  /** The words of the package. Null: an area does not allow what stands in them, so they hold no value. */
  words: { subject: string; text: string; facts?: Facts; button?: string; no?: string; /** What looks like an address of the web and came with a value of the case. */ foreign?: readonly string[] } | null
  until: Date
  /** `isForTests`: it is there for tests, so nothing is asked in earnest, and the email says so first. `replyTo`: who reads an answer by email. Nobody without it. `below`: what the company has below each email. */
  area: { name: string; timeZone: string; isForTests?: boolean; replyTo?: string; below?: string | null }
  /** The title of the package. */
  from: string
}

/** The page opens with this answer chosen. It is a wish of the reader and no answer: whoever changes it changes what is chosen, and nothing else. */
const toSay = (link: string, answer: 'yes' | 'no'): string => `${link}.${answer}`

/** The text, in which a mail program makes no link of the addresses that came with a value: a name that somebody typed leads nobody anywhere in our email. */
export const withoutForeignLinks = (text: string, foreign: readonly string[] = []): string => foreign.toSorted((a, b) => b.length - a.length).reduce((said, address) => said.replaceAll(address, () => withoutLinks(address)), text)

/** `link` is null for the text that the record keeps: whoever reads it there cannot open the page. `look`: the design. Null: there is none. */
export function outsideMail({ kind, language, name, words, until, area, from }: OutsideMail, link: string | null, look: Look | null = null): WithReply {
  const [say, around, replyTo] = [WORDS[language], AROUND[language], area.replyTo ?? null]
  const reply = replyFor(replyTo, language)
  const { subject: own, button, no, ...said }: NonNullable<OutsideMail['words']> = words ?? say.plain
  const subject = firstWords(area.isForTests, own)
  // before the greeting, because what comes after it goes on in the same sentence
  const test = testSentence(area.isForTests, language, 'outside')
  // the record keeps what was written, without the signs that take a link away
  const apart = (one: string): string => (link === null ? one : withoutForeignLinks(one, said.foreign))
  const [text, facts] = [apart(said.text), (said.facts ?? []).map(({ label, value }) => ({ label, value: apart(value) }))]
  const who = `${oneLine(from)} · ${oneLine(area.name)}`
  const { below = null } = area
  const called = name === null ? '' : oneLine(name)
  const greeting = around.greeting((link === null ? called : withoutLinks(called)) || null)
  const over = kind === 'taken_back' ? say.takenBack : kind === 'settled' ? say.settled : null
  if (over) {
    const ending = firstWords(area.isForTests, over.subject(own))
    return { ...lookingLike(look, written(language, ending, [...[...test, greeting, over.text].map((one) => ({ text: one })), { text: `${who}\n${lastWords(replyTo, language)}`, is: 'small' }, ...ofCompany(below)]), { language, subject: ending, paragraphs: [...test, greeting, over.text], asks: null, who, replyTo }), reply }
  }
  const before = kind === 'remind' ? [say.remind] : kind === 'again' ? [say.again] : []
  const plain = written(language, subject, [
    ...[...test, greeting, ...before, text].map((one) => ({ text: one })), ...(facts.length > 0 ? [{ facts }] : []),
    ...(link === null ? [] : [button === undefined && no === undefined ? { button: around.open, before: around.link, link } : { button: button ?? around.open, before: button === undefined ? around.link : `${button}:`, link: toSay(link, 'yes'), ...(no !== undefined && { no: { words: no, link: toSay(link, 'no') } }) }]),
    { text: around.reply(replyTo, true) }, { text: around.only(untilWords(until, language, area.timeZone)), is: 'small' }, { text: `${who}\n${around.program}`, is: 'small' }, ...ofCompany(below),
  ])
  if (link === null) return { ...plain, reply }
  return { reply, ...lookingLike(look, plain, {
    language, subject, paragraphs: [...test, greeting, ...before, text], who, replyTo, below,
    asks: { facts, button, no, links: { open: link, yes: toSay(link, 'yes'), no: toSay(link, 'no') }, until: { at: until, timeZone: area.timeZone } },
  }) }
}

export function codeMail({ language, code, minutes, area: { name, isForTests, replyTo, below = null } }: { language: MailLanguage; code: string; minutes: number; area: Omit<OutsideMail['area'], 'timeZone'> }, look: Look | null = null): WithReply {
  const say = WORDS[language].code
  const to = replyTo ?? null
  const test = testSentence(isForTests, language, 'outside')
  const [subject, words] = [firstWords(isForTests, say.subject(oneLine(name))), say.text(`${code.slice(0, 3)} ${code.slice(3)}`, minutes)]
  const plain = written(language, subject, [...test.map((text) => ({ text })), { text: words, is: 'code' }, { text: say.notYou, is: 'small' }, { text: lastWords(to, language), is: 'small' }, ...ofCompany(below)])
  return { ...lookingLike(look, plain, { language, subject, paragraphs: [...test, words, say.notYou], asks: null, who: oneLine(name), replyTo: to, below }), reply: replyFor(to, language) }
}
