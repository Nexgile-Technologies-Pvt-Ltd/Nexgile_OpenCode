/**
 * What a person reads when an address that they open in a browser does not work: the page to print of a decision, a file, or a page of the
 * sign-in. A browser says that it opens a page (`accept`). Programs, and the pages of the Console, do not say so and get JSON.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { escape, languageFor, smallPage } from '../sign-in/pages.ts'
import { HTTP_ERRORS, type HttpError, type HttpErrorCode } from './errors.ts'

type Words = readonly [title: string, text: string]
const TEXTS = {
  en: {
    signIn: ['Sign in to see this page', 'After the sign-in it opens.'],
    forbidden: ['Your role does not allow this', 'Ask an administrator of this Runtime for the role, or somebody who has it for what you need.'],
    elsewhere: ['This did not come from a page of this program', 'Open the page once more and press the button there. If it stays like this, tell the people who run this program: their settings may have another address than your browser.'],
    nothing: ['There is no such page', 'The address is wrong, what stood there is gone, or you may not see it.'],
    incomplete: ['This address is not complete', 'A part of it is missing or wrong. Open the link once more where you have it from, or ask for a new one.'],
    notNow: ['This does not work yet', 'What you look for is not ready, or somebody else was faster. Try again later.'],
    away: ['The Runtime cannot answer at the moment', 'Try again in a few minutes. If it stays like this, tell the people who run it.'],
    toSignIn: 'Sign in',
    toStart: 'Go to the first page',
    more: 'What the program says about it',
    number: 'Number',
  },
  de: {
    signIn: ['Melden Sie sich an, um diese Seite zu sehen', 'Nach der Anmeldung öffnet sie sich.'],
    forbidden: ['Ihre Rolle erlaubt das nicht', 'Bitten Sie eine Administratorin oder einen Administrator dieser Runtime um die Rolle, oder jemanden, der sie hat, um das, was Sie brauchen.'],
    elsewhere: ['Das kam nicht von einer Seite dieses Programms', 'Öffnen Sie die Seite noch einmal und drücken Sie dort auf die Schaltfläche. Wenn es so bleibt, sagen Sie es den Leuten, die dieses Programm betreiben: In ihren Einstellungen steht vielleicht eine andere Adresse als in Ihrem Browser.'],
    nothing: ['Diese Seite gibt es nicht', 'Die Adresse stimmt nicht, was dort stand, ist nicht mehr da, oder Sie dürfen es nicht sehen.'],
    incomplete: ['Diese Adresse ist nicht vollständig', 'Ein Teil von ihr fehlt oder stimmt nicht. Öffnen Sie den Link noch einmal dort, wo Sie ihn herhaben, oder bitten Sie um einen neuen.'],
    notNow: ['Das geht noch nicht', 'Was Sie suchen, ist noch nicht fertig, oder jemand anderes war schneller. Versuchen Sie es später noch einmal.'],
    away: ['Die Runtime kann im Moment nicht antworten', 'Versuchen Sie es in ein paar Minuten noch einmal. Wenn es so bleibt, sagen Sie es den Leuten, die sie betreiben.'],
    toSignIn: 'Anmelden',
    toStart: 'Zur ersten Seite',
    more: 'Was das Programm dazu sagt (auf Englisch)',
    number: 'Nummer',
  },
} as const satisfies Record<'en' | 'de', Record<string, string | Words>>
const KINDS: Record<HttpErrorCode, 'signIn' | 'forbidden' | 'nothing' | 'incomplete' | 'notNow' | 'away'> = {
  bad_request: 'incomplete', not_signed_in: 'signIn', forbidden: 'forbidden', not_found: 'nothing', method_not_allowed: 'nothing', conflict: 'notNow', gone: 'nothing', too_large: 'incomplete', wrong_type: 'incomplete', unprocessable: 'incomplete', too_many: 'away', internal: 'away', unavailable: 'away',
}

/** A request with many wrong fields has a long one. */
const LONGEST_MESSAGE = 500

/** Whether a person has opened this address in a browser, or sent the form of a page. */
export const isOpenedByPerson = (request: Request): boolean => /\btext\/html\b/.test(request.headers.get('accept') ?? '')

/** `base`: the path of this Runtime's address. `wanted`: what stands below it, with its question, to come back to after a sign-in. */
export function errorPage(error: HttpError, options: { request: Request; requestId: string; base: string; wanted: string }): Response {
  const { request, requestId, base, wanted } = options
  const texts = TEXTS[languageFor(request)]
  const isForm = request.method === 'POST'
  // a person who may not is told so before a form is shown to them. What refuses the form itself is where it came from
  const kind = error.code === 'forbidden' && isForm ? 'elsewhere' : KINDS[error.code]
  const [title, text] = texts[kind]
  // a link does not send a form a second time
  const back = isForm ? '' : `?to=${encodeURIComponent(wanted)}`
  const [way, name] = kind === 'signIn' ? [`${base}/sign-in${back}`, texts.toSignIn] : [`${base}/`, texts.toStart]
  const more = kind === 'signIn' ? '' : `<p><small>${escape(texts.more)}: <span lang="en">${escape(startOf(error.message, LONGEST_MESSAGE))}</span></small></p>`
  const body = `<p>${escape(text)}</p><p><a href="${escape(way)}">${escape(name)}</a></p>${more}<p><small>${escape(texts.number)}: ${escape(requestId)}</small></p>`
  return smallPage({ request, title, body, status: HTTP_ERRORS[error.code], headers: new Headers(error.more.headers) })
}
