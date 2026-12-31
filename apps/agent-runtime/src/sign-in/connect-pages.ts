/** The pages on which a person connects their own account of a business system, or an administrator the account of an area. */
import type { Lacking } from '@nexgile/agent-runtime/connectors'
import { escape, languageFor, smallPage } from './pages.ts'

/** `begin`: the button that leads to the service. `admin`: only an administrator over there may agree to one of the rights. `lacks`: the person agreed, and their account may not do everything that the connection needs. */
export type ConnectPage = 'begin' | 'done' | 'denied' | 'admin' | 'lacks' | 'ended' | 'down' | 'wrong' | 'unknown'
/** Who uses the account: the person who agrees, or everything that runs in the area. */
export type Whose = 'person' | 'area'

const STATUS: Record<ConnectPage, number> = { begin: 200, done: 200, denied: 403, admin: 403, lacks: 403, ended: 400, down: 503, wrong: 502, unknown: 404 }

const TEXTS = {
  en: {
    begin: ['Connect your account', 'When work is done for you in “{connection}”, it happens with your own account there and with your own rights. On the next page, the sign-in service of “{connection}” asks whether you agree. You can take it back at any time.'],
    done: ['Your account is connected', 'Work that waited for this goes on by itself. You can close this page.'],
    denied: ['Your account is not connected', 'You did not agree, or the sign-in service of “{connection}” does not let your account in.'],
    admin: ['An administrator has to agree first', '“{connection}” asks for a right that only an administrator of your company can give in Microsoft Entra ID. Send them these words: under “App registrations” they open the program of this connection, and under “API permissions” they choose “Grant admin consent”. Then try again. Nothing was connected.'],
    ended: ['This took too long', 'It was used already, was begun in another browser, or somebody else signed in here meanwhile.'],
    down: ['The sign-in service does not answer', 'The sign-in service of “{connection}” has a problem at the moment. Try again in a few minutes.'],
    wrong: ['This connection is not set up correctly', 'The sign-in service of “{connection}” and this program do not fit together. Give the people who run this program the number below: their log has more under it.'],
    unknown: ['There is nothing to connect here', 'There is no such connection, or you have no role in its area.'],
    connect: 'Connect my account',
    connected: 'Your account is connected since {date}. You only need this page when you want to use another account.',
    lacks: ['Your account may not do enough', 'You agreed, but your account in “{connection}” lacks rights that the work for you needs. Nothing was connected. If you left one out while you agreed, try again and leave it in. Otherwise somebody who looks after {system} has to give them to you first. These are missing:'],
    rights: 'The rights are given here:',
    again: 'Try again',
    number: 'Number',
    area: {
      begin: ['Connect an account for the area “{area}”', 'Everything that this area does in “{connection}” will happen with the account that you choose on the next page, and with its rights. So take an account that belongs to this work, and not your own. An administrator can take it back at any time.'],
      done: ['The account is connected', 'The area “{area}” uses it in “{connection}” from now on. You can close this page.'],
      denied: ['No account is connected', 'You did not agree, or the sign-in service of “{connection}” does not let this account in.'],
      unknown: ['There is nothing to connect here', 'There is no such connection, or you are no administrator of its area.'],
      connect: 'Choose the account',
      connected: 'An account is connected since {date}. You only need this page when the area should use another one, or when rights were added.',
      lacking: 'This account lacks rights that the connection allows, so the steps that need them fail. Somebody who looks after {system} gives them:',
    },
  },
  de: {
    begin: ['Ihr Konto verbinden', 'Wenn in „{connection}“ etwas für Sie erledigt wird, geschieht das mit Ihrem eigenen Konto dort und mit Ihren eigenen Rechten. Auf der nächsten Seite fragt der Anmeldedienst von „{connection}“, ob Sie einverstanden sind. Sie können das jederzeit zurücknehmen.'],
    done: ['Ihr Konto ist verbunden', 'Arbeit, die darauf gewartet hat, geht von selbst weiter. Sie können diese Seite schließen.'],
    denied: ['Ihr Konto ist nicht verbunden', 'Sie haben nicht zugestimmt, oder der Anmeldedienst von „{connection}“ lässt Ihr Konto nicht herein.'],
    admin: ['Zuerst muss die Verwaltung zustimmen', '„{connection}“ fragt nach einem Recht, das in Microsoft Entra ID nur die Administration Ihres Unternehmens geben kann. Schicken Sie ihr diese Sätze: Unter „App-Registrierungen“ öffnet sie das Programm dieser Verbindung und wählt unter „API-Berechtigungen“ die Administratorzustimmung. Versuchen Sie es dann noch einmal. Es wurde nichts verbunden.'],
    ended: ['Das hat zu lange gedauert', 'Es wurde schon benutzt, in einem anderen Browser begonnen, oder inzwischen hat sich hier jemand anderes angemeldet.'],
    down: ['Der Anmeldedienst antwortet nicht', 'Der Anmeldedienst von „{connection}“ hat im Moment ein Problem. Versuchen Sie es in ein paar Minuten noch einmal.'],
    wrong: ['Diese Verbindung ist nicht richtig eingerichtet', 'Der Anmeldedienst von „{connection}“ und dieses Programm passen nicht zusammen. Geben Sie den Leuten, die dieses Programm betreiben, die Nummer unten: Ihr Protokoll sagt dazu mehr.'],
    unknown: ['Hier gibt es nichts zu verbinden', 'Diese Verbindung gibt es nicht, oder Sie haben in ihrem Bereich keine Rolle.'],
    connect: 'Mein Konto verbinden',
    connected: 'Ihr Konto ist seit dem {date} verbunden. Sie brauchen diese Seite nur, wenn Sie ein anderes Konto benutzen wollen.',
    lacks: ['Ihr Konto darf nicht genug', 'Sie haben zugestimmt, aber Ihrem Konto in „{connection}“ fehlen Rechte, die für Ihre Arbeit nötig sind. Es wurde nichts verbunden. Wenn Sie beim Zustimmen eines weggelassen haben, versuchen Sie es noch einmal und lassen Sie es stehen. Sonst muss jemand, der {system} betreut, sie Ihnen zuerst geben. Es fehlen:'],
    rights: 'Die Rechte werden hier vergeben:',
    again: 'Noch einmal versuchen',
    number: 'Nummer',
    area: {
      begin: ['Ein Konto für den Bereich „{area}“ verbinden', 'Alles, was dieser Bereich in „{connection}“ tut, geschieht mit dem Konto, das Sie auf der nächsten Seite wählen, und mit dessen Rechten. Nehmen Sie deshalb ein Konto, das zu dieser Arbeit gehört, und nicht Ihr eigenes. Die Verwaltung des Bereichs kann es jederzeit zurücknehmen.'],
      done: ['Das Konto ist verbunden', 'Der Bereich „{area}“ benutzt es ab jetzt in „{connection}“. Sie können diese Seite schließen.'],
      denied: ['Es ist kein Konto verbunden', 'Sie haben nicht zugestimmt, oder der Anmeldedienst von „{connection}“ lässt dieses Konto nicht herein.'],
      unknown: ['Hier gibt es nichts zu verbinden', 'Diese Verbindung gibt es nicht, oder Sie gehören nicht zur Verwaltung ihres Bereichs.'],
      connect: 'Konto wählen',
      connected: 'Seit dem {date} ist ein Konto verbunden. Sie brauchen diese Seite nur, wenn der Bereich ein anderes benutzen soll oder Rechte dazugekommen sind.',
      lacking: 'Diesem Konto fehlen Rechte für das, was die Verbindung erlaubt. Schritte, die sie brauchen, schlagen fehl. Jemand, der {system} betreut, vergibt sie:',
    },
  },
} as const

export interface ConnectPageOptions {
  request: Request
  requestId: string
  headers: Headers
  whose: Whose
  area?: string
  connection?: string
  /** The page with the button. */
  again?: string
  /** Where the button leads. */
  action?: string
  formsTo?: string[]
  connectedAt: Date | null
  /** What the account may not do. */
  lacks?: Lacking | null
}

export function connectPage(kind: ConnectPage, options: ConnectPageOptions): Response {
  const language = languageFor(options.request)
  const texts = TEXTS[language]
  const { area: ofArea } = texts
  // what is the same for both stands only once
  const said = options.whose === 'area' ? { ...texts, ...ofArea } : texts
  const [title, text] = said[kind]
  const { lacks = null } = options
  const names: Record<string, string> = { area: options.area ?? '', connection: options.connection ?? '', system: lacks?.system ?? '' }
  const fill = (words: string): string => words.replaceAll(/\{(area|connection|system)\}/g, (_, name: string) => names[name]!)
  const paragraph = (words: string): string => `<p>${escape(fill(words))}</p>`
  const body = [paragraph(text)]
  if (lacks) {
    if (kind === 'done') body.push(paragraph(ofArea.lacking))
    body.push(`<ul>${lacks.rights.map(({ right, title }) => `<li>${escape(title[language])} (<code>${escape(right)}</code>)</li>`).join('')}</ul>`)
    // the page comes from the catalogue, never from a settings file or a person
    body.push(`<p>${escape(texts.rights)} <a href="${escape(lacks.page)}" rel="noreferrer">${escape(lacks.page)}</a></p>`)
  }
  if (kind === 'begin') {
    if (options.connectedAt) body.push(`<p>${escape(said.connected.replace('{date}', new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(options.connectedAt)))}</p>`)
    body.push(`<form method="post" action="${escape(options.action!)}"><button>${escape(said.connect)}</button></form>`)
    // with less, a browser does not say with the form that it comes from this page
    options.headers.set('referrer-policy', 'same-origin')
  } else if (kind !== 'done') {
    if (options.again !== undefined) body.push(`<p><a href="${escape(options.again)}">${escape(texts.again)}</a></p>`)
    body.push(`<p><small>${escape(texts.number)}: ${escape(options.requestId)}</small></p>`)
  }
  if (kind === 'down') options.headers.set('retry-after', '60')
  return smallPage({ request: options.request, title: fill(title), body: body.join(''), status: STATUS[kind], headers: options.headers, formsTo: options.formsTo })
}
