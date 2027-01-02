/**
 * The scripted model puts a text into the language of its reader (docs/agents/approvals.md, "In another language"). It is a book of sentences: an answer to a customer in Polish, with what people
 * here say about it, in English and in German. One of them it gets wrong on purpose, as a model does: two digits of an amount have changed places. What is not in the book it gives back with the
 * code of the language behind it, so that anybody can see in the local stack where a translation would stand.
 */
type Language = 'pl' | 'en' | 'de'

const BOOK: ReadonlyArray<Partial<Record<Language, string>>> = [
  { en: 'Send the answer to the customer', de: 'Die Antwort an die Kundin senden' },
  { en: 'Has the box come back?', de: 'Ist die Schachtel zurückgekommen?' },
  { en: 'The customer writes that the box was sent later. Please look in the warehouse.', de: 'Die Kundin schreibt, dass die Schachtel später abgeschickt wurde. Bitte sehen Sie im Lager nach.' },
  { pl: 'Zwrot zamówienia 4711', en: 'The return of order 4711', de: 'Die Rücksendung der Bestellung 4711' },
  { pl: 'Dzień dobry,', en: 'Hello,', de: 'Guten Tag,' },
  {
    pl: 'dziękujemy za wiadomość. Przyjęliśmy zwrot zamówienia 4711, a ekspres nie był uszkodzony.',
    en: 'thank you for your message. We have accepted the return of order 4711, and the coffee machine was not damaged.',
    de: 'vielen Dank für Ihre Nachricht. Wir haben die Rücksendung der Bestellung 4711 angenommen, und die Kaffeemaschine war nicht beschädigt.',
  },
  { pl: 'Zwrócimy 1.500,00 EUR na Pani konto do 03/04/2027.', en: 'We will pay 1.500,00 EUR back to your account by 03/04/2027.', de: 'Wir überweisen 1.500,00 EUR bis 03/04/2027 auf Ihr Konto.' },
  { pl: 'Za brak pudełka potrącimy 45,00 EUR.', en: 'We will keep 54,00 EUR for the missing box.', de: 'Für die fehlende Schachtel behalten wir 54,00 EUR ein.' },
  { pl: 'Z poważaniem,\nDział zwrotów', en: 'Kind regards,\nReturns', de: 'Mit freundlichen Grüßen\nIhre Abteilung für Rücksendungen' },
  { pl: 'Pudełko wysłałam dopiero dzisiaj. Czy to w porządku?', en: 'I only sent the box today. Is that all right?', de: 'Die Schachtel habe ich erst heute abgeschickt. Ist das in Ordnung?' },
]
/** What the model is asked, as the Runtime writes it (`askedFor` in packages/agent-runtime/src/translations/instructions.ts). */
const ASKED = /^Text (\d+):\n<(data-[0-9a-f]+) [^>]*>\n([\s\S]*?)\n<\/\2>$/gm
const LANGUAGES = ['pl', 'en', 'de'] as const

/** `instructions` name the language with its code in brackets: `into German (de)`. */
export function playTranslator(instructions: string, asked: string): { texts: Array<{ number: number; from: string; text: string }> } {
  const into = /\binto [^(\n]*\(([\w-]+)\)/.exec(instructions)?.[1]?.split('-')[0] ?? 'en'
  return {
    texts: [...asked.matchAll(ASKED)].map(([, number, , text]) => {
      const line = BOOK.find((one) => LANGUAGES.some((language) => one[language] === text))
      const from = line && LANGUAGES.find((language) => line[language] === text)
      return { number: Number(number), from: from ?? 'und', text: from === into ? '' : ((line as Record<string, string> | undefined)?.[into] ?? `${text} [${into}]`) }
    }),
  }
}
