/** What the Runtime writes around the words of a package, for somebody outside the company. Studio shows the same in the preview of an email. */
import type { MailLanguage } from '../schema/asks.ts'

/** For dates, times and numbers. */
export const LOCALE: Record<MailLanguage, string> = { en: 'en-GB', de: 'de-DE' }

export interface Around {
  greeting(name: string | null): string
  /** On the button, which opens the page and answers nothing. */
  open: string
  /** Before the link, for whoever reads no HTML. */
  link: string
  only(until: string): string
  program: string
  /**
   * What becomes of an answer by email. People do answer one, with "Yes, that is fine", and then wait. `to`: who reads it, as the settings of the Runtime name
   * them. Null: nobody. `asks`: this email wants an answer, which counts only on the page.
   */
  reply(to: string | null, asks: boolean): string
  /** In place of a name beside our own address, while somebody writes an answer that nobody will read. */
  nobody: string
}

export const AROUND: Record<MailLanguage, Around> = {
  en: {
    greeting: (name) => (name === null ? 'Hello,' : `Dear ${name},`),
    open: 'Open and answer',
    link: 'Open this page and answer:',
    only: (until) => `Only you can open this page, until ${until}. You get a code by email first. Do not pass this email on.`,
    program: 'This email was sent by a program.',
    reply: (to, asks) =>
      asks ? `Please answer on the page. ${to === null ? 'Nobody reads a reply to this email.' : `A reply to this email goes to ${to}, and does not count as your answer.`}`
      : to === null ? 'Nobody reads a reply to it.' : `A reply to it goes to ${to}.`,
    nobody: 'Nobody reads replies',
  },
  de: {
    greeting: (name) => (name === null ? 'Guten Tag,' : `Guten Tag ${name},`),
    open: 'Öffnen und antworten',
    link: 'Öffnen Sie diese Seite, und antworten Sie dort:',
    only: (until) => `Nur Sie können diese Seite öffnen, bis ${until}. Vorher bekommen Sie einen Code per E-Mail. Geben Sie diese E-Mail nicht weiter.`,
    program: 'Ein Programm hat diese E-Mail verschickt.',
    reply: (to, asks) =>
      asks ? `Bitte antworten Sie auf der Seite. ${to === null ? 'Eine Antwort auf diese E-Mail liest niemand.' : `Eine Antwort auf diese E-Mail geht an ${to} und zählt nicht als Ihre Antwort.`}`
      : to === null ? 'Eine Antwort darauf liest niemand.' : `Eine Antwort darauf geht an ${to}.`,
    nobody: 'Antworten liest niemand',
  },
}

/** The last moment, with its time zone: whoever reads it may live in another one. */
export const untilWords = (at: Date, language: MailLanguage, timeZone: string): string =>
  new Intl.DateTimeFormat(LOCALE[language], { timeZone, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).format(at)
