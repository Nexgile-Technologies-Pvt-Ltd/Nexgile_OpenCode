/** The pages on which a person of a chat program shows who they are (CHN-1). The bot of the area gives them the link. */
import { escape, languageOf, smallPage } from './pages.ts'

/** `begin`: whose accounts are about to be linked, and the button. `claimed`: the number for the bot. */
export type ChannelPage = 'begin' | 'claimed' | 'ended' | 'no_role'

const STATUS: Record<ChannelPage, number> = { begin: 200, claimed: 200, ended: 400, no_role: 403 }

const TEXTS = {
  en: {
    begin: ['Is this you?', 'If both are you, link them. From then on, the agents answer you there, with the rights that you have here.'],
    claimed: ['Now write this number to the bot', 'Write it in the chat in which the bot gave you the link. Then both are linked, and you can close this page.'],
    ended: ['This link does not work any more', 'It was used already, is older than ten minutes, or you have a newer one. Write anything to the bot, and it gives you a new one.'],
    no_role: ['You cannot be linked with this account', 'The account of {person} has no role in the area to which this bot belongs. Ask an administrator of the area, or sign in with another account.'],
    there: 'In {channel}',
    here: 'Signed in here',
    link: 'Yes, link both',
    other: 'This is not me: sign in as somebody else',
    warning: 'Did somebody else send you this link? Then close this page. It belongs to the person to whom the bot gave it.',
    code: 'It holds until {time} and works once. Give it to nobody: whoever writes it to the bot speaks with your rights.',
    number: 'Number',
  },
  de: {
    begin: ['Sind Sie das?', 'Wenn Sie beides sind, verknüpfen Sie es. Von da an antworten Ihnen die Agenten dort, mit den Rechten, die Sie hier haben.'],
    claimed: ['Schreiben Sie dem Bot jetzt diese Zahl', 'Schreiben Sie sie in dem Chat, in dem der Bot Ihnen den Link gegeben hat. Dann ist beides verknüpft, und Sie können diese Seite schließen.'],
    ended: ['Dieser Link gilt nicht mehr', 'Er wurde schon benutzt, ist älter als zehn Minuten, oder Sie haben einen neueren. Schreiben Sie dem Bot irgendetwas, dann gibt er Ihnen einen neuen.'],
    no_role: ['Mit diesem Konto geht das nicht', 'Das Konto von {person} hat in dem Bereich, zu dem dieser Bot gehört, keine Rolle. Fragen Sie jemanden, der den Bereich verwaltet, oder melden Sie sich mit einem anderen Konto an.'],
    there: 'In {channel}',
    here: 'Hier angemeldet',
    link: 'Ja, beides verknüpfen',
    other: 'Das bin ich nicht: mit einem anderen Konto anmelden',
    warning: 'Hat Ihnen jemand anderes diesen Link geschickt? Dann schließen Sie diese Seite. Er gehört der Person, der ihn der Bot gegeben hat.',
    code: 'Sie gilt bis {time} und nur einmal. Geben Sie sie niemandem: Wer sie dem Bot schreibt, spricht mit Ihren Rechten.',
    number: 'Nummer',
  },
} as const

export interface ChannelPageOptions {
  request: Request
  requestId: string
  /** As people call the chat program and the workspace or tenant in it. */
  there?: { channel: string; place: string | null; name: string }
  here?: { name: string; email: string | null }
  /** Where the button leads. */
  action?: string
  /** The way to sign in as somebody else, and back. */
  other?: string
  code?: { text: string; until: Date; timeZone: string }
}

export function channelPage(kind: ChannelPage, options: ChannelPageOptions): Response {
  const language = languageOf(options.request.headers.get('accept-language'))
  const texts = TEXTS[language]
  const [title, text] = texts[kind]
  const { there, here, code } = options
  const body: string[] = []
  const headers = new Headers()
  // what somebody has chosen as a name keeps to its own place, in whichever direction it is written
  const name = (value: string): string => `<bdi>${escape(value)}</bdi>`
  const say = (sentence: string): string => `<p>${sentence}</p>`
  if (kind === 'begin') {
    body.push(
      `<dl><dt>${escape(texts.there.replace('{channel}', there!.channel))}</dt><dd><strong>${name(there!.name)}</strong>${there!.place === null ? '' : `<br>${name(there!.place)}`}</dd><dt>${escape(texts.here)}</dt><dd><strong>${name(here!.name)}</strong>${here!.email === null ? '' : `<br>${name(here!.email)}`}</dd></dl>`,
      say(escape(text)),
      `<form method="post" action="${escape(options.action!)}"><button>${escape(texts.link)}</button></form>`,
      say(`<a href="${escape(options.other!)}">${escape(texts.other)}</a>`),
      say(`<small>${escape(texts.warning)}</small>`),
    )
    // with less, a browser does not say with the form that it comes from this page
    headers.set('referrer-policy', 'same-origin')
  } else if (kind === 'claimed') {
    const until = new Intl.DateTimeFormat(language === 'de' ? 'de-DE' : 'en-GB', { timeStyle: 'short', timeZone: code!.timeZone }).format(code!.until)
    body.push(say(escape(text)), `<p class="code">${escape(code!.text)}</p>`, say(escape(texts.code.replace('{time}', until))))
  } else {
    body.push(say(escape(text).replace('{person}', name(here?.name ?? ''))))
    if (options.other !== undefined) body.push(say(`<a href="${escape(options.other)}">${escape(texts.other)}</a>`))
    body.push(say(`<small>${escape(texts.number)}: ${escape(options.requestId)}</small>`))
  }
  return smallPage({ request: options.request, title, body: body.join(''), status: STATUS[kind], headers, formsTo: ["'self'"] })
}
