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
}

export const AROUND: Record<MailLanguage, Around> = {
  en: {
    greeting: (name) => (name === null ? 'Hello,' : `Dear ${name},`),
    open: 'Open and answer',
    link: 'Open this page and answer:',
    only: (until) => `Only you can open this page, until ${until}. You get a code by email first. Do not pass this email on.`,
    program: 'This email was sent by a program. Answers to it are not read.',
  },
  de: {
    greeting: (name) => (name === null ? 'Guten Tag,' : `Guten Tag ${name},`),
    open: 'Öffnen und antworten',
    link: 'Öffnen Sie diese Seite, und antworten Sie dort:',
    only: (until) => `Nur Sie können diese Seite öffnen, bis ${until}. Vorher bekommen Sie einen Code per E-Mail. Geben Sie diese E-Mail nicht weiter.`,
    program: 'Ein Programm hat diese E-Mail verschickt. Antworten darauf liest niemand.',
  },
}

/** The last moment, with its time zone: whoever reads it may live in another one. */
export const untilWords = (at: Date, language: MailLanguage, timeZone: string): string =>
  new Intl.DateTimeFormat(LOCALE[language], { timeZone, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).format(at)
