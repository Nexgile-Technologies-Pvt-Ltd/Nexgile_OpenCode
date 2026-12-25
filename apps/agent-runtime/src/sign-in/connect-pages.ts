/** The pages on which a person connects their own account of a business system. */
import { escape, languageOf, smallPage } from './pages.ts'

/** `begin`: the button that leads to the service. */
export type ConnectPage = 'begin' | 'done' | 'denied' | 'ended' | 'down' | 'wrong' | 'unknown'

const STATUS: Record<ConnectPage, number> = { begin: 200, done: 200, denied: 403, ended: 400, down: 503, wrong: 502, unknown: 404 }

const TEXTS = {
  en: {
    begin: ['Connect your account', 'When work is done for you in “{connection}”, it happens with your own account there and with your own rights. On the next page, the sign-in service of “{connection}” asks whether you agree. You can take it back at any time.'],
    done: ['Your account is connected', 'Work that waited for this goes on by itself. You can close this page.'],
    denied: ['Your account is not connected', 'You did not agree, or the sign-in service of “{connection}” does not let you.'],
    ended: ['This took too long', 'It was used already, was begun in another browser, or somebody else signed in here meanwhile.'],
    down: ['The sign-in service does not answer', 'The sign-in service of “{connection}” has a problem at the moment. Try again in a few minutes.'],
    wrong: ['This connection is not set up correctly', 'The sign-in service of “{connection}” and this program do not fit together. Give the people who run this program the number below: their log has more under it.'],
    unknown: ['There is nothing to connect here', 'There is no such connection, or you have no role in its area.'],
    connect: 'Connect my account',
    connected: 'Your account is connected since {date}. You only need this page when you want to use another account.',
    again: 'Try again',
    number: 'Number',
  },
  de: {
    begin: ['Ihr Konto verbinden', 'Wenn in „{connection}“ etwas für Sie erledigt wird, geschieht das mit Ihrem eigenen Konto dort und mit Ihren eigenen Rechten. Auf der nächsten Seite fragt der Anmeldedienst von „{connection}“, ob Sie einverstanden sind. Sie können das jederzeit zurücknehmen.'],
    done: ['Ihr Konto ist verbunden', 'Arbeit, die darauf gewartet hat, geht von selbst weiter. Sie können diese Seite schließen.'],
    denied: ['Ihr Konto ist nicht verbunden', 'Sie haben nicht zugestimmt, oder der Anmeldedienst von „{connection}“ lässt Sie nicht.'],
    ended: ['Das hat zu lange gedauert', 'Es wurde schon benutzt, in einem anderen Browser begonnen, oder inzwischen hat sich hier jemand anderes angemeldet.'],
    down: ['Der Anmeldedienst antwortet nicht', 'Der Anmeldedienst von „{connection}“ hat im Moment ein Problem. Versuchen Sie es in ein paar Minuten noch einmal.'],
    wrong: ['Diese Verbindung ist nicht richtig eingerichtet', 'Der Anmeldedienst von „{connection}“ und dieses Programm passen nicht zusammen. Geben Sie den Leuten, die dieses Programm betreiben, die Nummer unten: Ihr Protokoll sagt dazu mehr.'],
    unknown: ['Hier gibt es nichts zu verbinden', 'Diese Verbindung gibt es nicht, oder Sie haben in ihrem Bereich keine Rolle.'],
    connect: 'Mein Konto verbinden',
    connected: 'Ihr Konto ist seit dem {date} verbunden. Sie brauchen diese Seite nur, wenn Sie ein anderes Konto benutzen wollen.',
    again: 'Noch einmal versuchen',
    number: 'Nummer',
  },
} as const

export function connectPage(
  kind: ConnectPage,
  options: { request: Request; requestId: string; headers: Headers; connection?: string; /** The page with the button. */ again?: string; /** Where the button leads. */ action?: string; formsTo?: string[]; connectedAt: Date | null },
): Response {
  const language = languageOf(options.request.headers.get('accept-language'))
  const texts = TEXTS[language]
  const [title, text] = texts[kind]
  const body = [`<p>${escape(text.replaceAll('{connection}', options.connection ?? ''))}</p>`]
  if (kind === 'begin') {
    if (options.connectedAt) body.push(`<p>${escape(texts.connected.replace('{date}', new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(options.connectedAt)))}</p>`)
    body.push(`<form method="post" action="${escape(options.action!)}"><button>${escape(texts.connect)}</button></form>`)
    // with less, a browser does not say with the form that it comes from this page
    options.headers.set('referrer-policy', 'same-origin')
  } else if (kind !== 'done') {
    if (options.again !== undefined) body.push(`<p><a href="${escape(options.again)}">${escape(texts.again)}</a></p>`)
    body.push(`<p><small>${escape(texts.number)}: ${escape(options.requestId)}</small></p>`)
  }
  if (kind === 'down') options.headers.set('retry-after', '60')
  return smallPage({ request: options.request, title, body: body.join(''), status: STATUS[kind], headers: options.headers, formsTo: options.formsTo })
}
