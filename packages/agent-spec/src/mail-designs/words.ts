/** What stands in an email with a design: the words of the package, and the ones that every email of this kind has. The Runtime writes with it, and Studio shows with it. */
import { AROUND, untilWords } from '../mails/index.ts'
import { MAIL_LANGUAGES, type MailLanguage } from '../schema/asks.ts'
import { MAIL_DESIGN_LIMITS, type MailDesign } from './design.ts'
import { type DesignedWords, sizeOfMail } from './draw.ts'

const MORE: Record<MailLanguage, { asks(who: string): string; noOnPage: string; address: string }> = {
  en: { asks: (who) => `Asked by ${who}`, noOnPage: 'If something is not right, you can say so on the same page.', address: 'The button does not work? Open this address:' },
  de: { asks: (who) => `Anfrage von ${who}`, noOnPage: 'Wenn etwas nicht stimmt, können Sie das auf derselben Seite sagen.', address: 'Der Knopf geht nicht? Öffnen Sie diese Adresse:' },
}

export interface MailToDesign {
  language: MailLanguage
  subject: string
  /** The greeting first. */
  paragraphs: readonly string[]
  /** What the package asks. Null: it says only that something is over, or brings a code, so there is nothing to press. */
  asks: {
    facts: DesignedWords['facts']
    /** The words of the package for the button, and for the way to say no. */
    button?: string | undefined
    no?: string | undefined
    links: { open: string; yes: string; no: string }
    until: { at: Date; timeZone: string }
  } | null
  /** The title of the package and the name of the area. */
  who: string
  /** Who reads an answer by email. Nobody without it. */
  replyTo?: string | null
  /** What the company has below each email (docs/agents/below-emails.md): the last words of it. */
  below?: string | null
}

/** The page of the organization that stands in front of ours gets the way to it behind the #, which no browser sends to a server. */
export const throughFront = (front: string | null, link: string): string => (front === null ? link : `${front}#continue=${encodeURIComponent(link)}`)

/** `front`: the page of the design, when the area allows it. The way to say no and the address in words lead to our page at once, whatever stands in front. */
export function wordsToDesign({ language, subject, paragraphs, asks, who, replyTo = null, below = null }: MailToDesign, front: NonNullable<MailDesign['front']> | null): DesignedWords {
  const [around, more] = [AROUND[language], MORE[language]]
  const isPlain = asks?.button === undefined && asks?.no === undefined
  return {
    language, title: subject, paragraphs, facts: asks?.facts ?? [],
    button: asks && { words: asks.button ?? around.open, link: throughFront(front, isPlain ? asks.links.open : asks.links.yes) },
    no: asks && (asks.no === undefined ? { words: more.noOnPage, link: null } : { words: asks.no, link: asks.links.no }),
    who: [
      ...(asks ? [around.reply(replyTo, true), more.asks(who), around.only(untilWords(asks.until.at, language, asks.until.timeZone)), around.program] : [more.asks(who), `${around.program} ${around.reply(replyTo, false)}`]),
      ...(below ? [below] : []),
    ],
    address: asks && { words: more.address, link: asks.links.open },
  }
}

/** For the preview, the test email and the check of the size: an email as a buyer sends it to a supplier. Everything in it is made up. `page`: where its links lead in place of a made-up page. */
export function sampleToDesign(language: MailLanguage, { now, timeZone, page }: { now: Date; timeZone: string; page?: string }): MailToDesign {
  const link = page ?? 'https://agents.example.com/answer/purchasing#0197f0c2.1.not-a-real-link'
  const isGerman = language === 'de'
  return {
    language, who: isGerman ? 'Preisprüfung · Einkauf' : 'Price check · Purchasing', subject: isGerman ? 'Stimmt dieser Preis?' : 'Is this price right?',
    paragraphs: isGerman ? ['Guten Tag Alex Beispiel,', 'bitte prüfen Sie den neuen Preis, damit wir bestellen können.'] : ['Dear Alex Example,', 'Please check the new price, so that we can order.'],
    asks: {
      facts: isGerman ? [{ label: 'Artikel', value: 'Dichtung A-200' }, { label: 'Neuer Preis', value: '12,40 € je Stück' }, { label: 'Gilt ab', value: '1. Februar 2027' }] : [{ label: 'Item', value: 'Gasket A-200' }, { label: 'New price', value: '€12.40 each' }, { label: 'From', value: '1 February 2027' }],
      button: isGerman ? 'Ja, er stimmt' : 'Yes, it is right', no: isGerman ? 'Nein, etwas ist falsch' : 'No, something is wrong',
      links: page === undefined ? { open: link, yes: `${link}.yes`, no: `${link}.no` } : { open: page, yes: page, no: page }, until: { at: new Date(now.getTime() + 5 * 86_400_000), timeZone },
    },
  }
}

/** What the words of a package can need beyond those of the sample: a long text, ten facts and long names. */
const ROOM_FOR_WORDS = 10_000

/** How large an email in this design gets at the most, about. `isTooLarge`: some mail programs would cut it off, and with it the way to say no. */
export function sizeOfDesign(design: MailDesign): { bytes: number; isTooLarge: boolean } {
  const bytes = ROOM_FOR_WORDS + Math.max(...MAIL_LANGUAGES.map((language) => {
    const mail = sampleToDesign(language, { now: new Date(0), timeZone: 'UTC' })
    return sizeOfMail(design, wordsToDesign(mail, design.front ?? null), mail.paragraphs.join('\n'))
  }))
  return { bytes, isTooLarge: bytes > MAIL_DESIGN_LIMITS.mailBytes }
}
