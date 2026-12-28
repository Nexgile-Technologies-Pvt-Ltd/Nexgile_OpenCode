/**
 * The emails to somebody outside the company: the one that asks, with the words of the package, and those that come after it, and the ones with
 * a code. What stands around the words of the package is in `@nexgile/agent-spec/mails`, because Studio shows it too.
 *
 * An email never holds a button that answers: programs open the links of an email before a person does. The link opens a page, a press there
 * sends a code, and only the code opens the question.
 */
import { AROUND, type MailLanguage, untilWords } from '@nexgile/agent-spec/mails'
import type { OutsideMailKind } from '../../store/index.ts'

export interface Written {
  subject: string
  text: string
  html: string
}

interface Words {
  remind: string
  again: string
  takenBack: { subject(of: string): string; text: string }
  /** Where the area does not allow a kind of value that stands in the words of the package. */
  plain: { subject: string; text: string }
  code: { subject(area: string): string; text(code: string, minutes: number): string; notYou: string }
}

const WORDS: Record<MailLanguage, Words> = {
  en: {
    remind: 'we have not heard from you yet. Here is our email once more:',
    again: 'here is a new link. The one in our email of before does not open any more.',
    takenBack: { subject: (of) => `Not needed any more: ${of}`, text: 'we do not need your answer any more. The link in our email does not open any more, and there is nothing that you have to do.' },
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

type Block = { text: string; is?: 'small' | 'code' } | { button: string; before: string; link: string }

/** The same content twice: as plain text, and with a button for whoever reads HTML. Nothing in it is loaded from anywhere. */
function written(language: MailLanguage, subject: string, blocks: readonly Block[]): Written {
  const text = blocks.map((block) => ('button' in block ? `${block.before}\n${block.link}` : block.text)).join('\n\n')
  const html = blocks.map((block) => {
    if ('button' in block) return `<p style="margin:24px 0"><a href="${escaped(block.link)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:600">${escaped(block.button)}</a></p>`
    const style = block.is === 'small' ? 'margin:0 0 12px;font-size:14px;color:#52606d' : block.is === 'code' ? 'margin:0 0 16px;font-size:18px' : 'margin:0 0 16px'
    return `<p style="${style}">${escaped(block.text).replaceAll('\n', '<br>')}</p>`
  })
  return {
    subject,
    text: `${text}\n`,
    html: `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escaped(subject)}</title></head><body style="margin:0;padding:24px 16px;background:#ffffff"><div style="max-width:560px;margin:0 auto;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:#1f2933">${html.join('')}</div></body></html>`,
  }
}

export interface OutsideMail {
  kind: OutsideMailKind
  language: MailLanguage
  name: string | null
  /** The words of the package. Null: an area does not allow what stands in them, so they hold no value. */
  words: { subject: string; text: string } | null
  until: Date
  area: { name: string; timeZone: string }
  /** The title of the package. */
  from: string
}

/** `link` is null for the text that the record keeps: whoever reads it there cannot open the page. */
export function outsideMail({ kind, language, name, words, until, area, from }: OutsideMail, link: string | null): Written {
  const [say, around] = [WORDS[language], AROUND[language]]
  const { subject, text } = words ?? say.plain
  const last: Block[] = [{ text: `${oneLine(from)} · ${oneLine(area.name)}\n${around.program}`, is: 'small' }]
  const greeting = { text: around.greeting(name === null ? null : oneLine(name) || null) }
  if (kind === 'taken_back') return written(language, say.takenBack.subject(subject), [greeting, { text: say.takenBack.text }, ...last])
  const before = kind === 'remind' ? [{ text: say.remind }] : kind === 'again' ? [{ text: say.again }] : []
  return written(language, subject, [
    greeting, ...before, { text }, ...(link === null ? [] : [{ button: around.open, before: around.link, link }]),
    { text: around.only(untilWords(until, language, area.timeZone)), is: 'small' }, ...last,
  ])
}

export function codeMail({ language, code, minutes, area }: { language: MailLanguage; code: string; minutes: number; area: string }): Written {
  const say = WORDS[language].code
  return written(language, say.subject(oneLine(area)), [{ text: say.text(`${code.slice(0, 3)} ${code.slice(3)}`, minutes), is: 'code' }, { text: say.notYou, is: 'small' }, { text: AROUND[language].program, is: 'small' }])
}
