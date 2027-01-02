/**
 * How people come in when the settings have `development` (ADK-3): there is no sign-in service, and whoever has the key of the settings
 * picks which of its made-up people they are. `nexgile-agents dev` shows a link with the key. Another person at the same machine, and a
 * page of another site, do not have it. In every other installation these routes do not exist.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { route, type RouteContext } from '../http/routes.ts'
import { isOwnPage } from '../http/handler.ts'
import type { Settings } from '../settings.ts'
import { pathAfter } from '../sign-in/attempts.ts'
import { keyMissingPage, peoplePage } from '../sign-in/development-pages.ts'
import { cookie, cookieName, readCookie } from '../sign-in/session.ts'
import { beginSession } from './sign-in.ts'

const PATH = '/sign-in/development'
/** The issuer of the made-up people. It is no address, so it is that of no sign-in service. */
export const DEVELOPMENT_ISSUER = 'development'
const KEY_DAYS = 30
/** A form with a person and a page. */
const LARGEST_FORM = 10_000

const keyCookie = (address: Settings['address']): string => `${cookieName(address)}-key`

const digest = (text: string): Buffer => createHash('sha256').update(text).digest()
/** Takes the same time for every wrong key. */
const isKey = (given: string | null, { development }: Settings): boolean => given !== null && timingSafeEqual(digest(given), digest(development!.key))

const redirect = (to: string, ...cookies: string[]): Response => {
  // 303: after a form, the browser opens the page and does not send the form again
  const headers = new Headers({ location: to })
  for (const line of cookies) headers.append('set-cookie', line)
  return new Response(null, { status: 303, headers })
}

const pageOf = ({ request, requestId, runtime }: Pick<RouteContext, 'request' | 'requestId' | 'runtime'>) => ({ request, requestId, action: `${runtime.settings.address.path}${PATH}` })

export const DEVELOPMENT_ROUTES = [
  route({
    id: 'development.people',
    method: 'GET',
    path: PATH,
    who: { kind: 'anyone', why: 'it shows the made-up people only to a browser that has brought the key of the settings' },
    summary: 'In development: a page on which somebody picks who they are. `key` is taken from the link once, and kept in a cookie.',
    query: z.object({ key: z.string().max(300).optional(), to: z.string().optional() }),
    answer: { own: 'The page', type: 'text/html', or: { 303: 'The same page without `key` in its address', 403: 'A page: the key is missing' } },
    handle: async (ctx) => {
      const { settings } = ctx.runtime
      const { address, development } = settings
      const { key, to } = ctx.query
      if (key === undefined) return isKey(readCookie(ctx.request, keyCookie(address)), settings) ? peoplePage(pageOf(ctx), development!.people, to ?? '') : keyMissingPage(pageOf(ctx))
      if (!isKey(key, settings)) return keyMissingPage(pageOf(ctx))
      // without the key: an address is easily shown to others, and it stays in the list of the browser
      return redirect(`${address.path}${PATH}${to === undefined ? '' : `?to=${encodeURIComponent(to)}`}`, cookie(address, keyCookie(address), key, KEY_DAYS * 86_400))
    },
  }),
  route({
    id: 'development.sign_in',
    method: 'POST',
    path: PATH,
    who: { kind: 'anyone', why: 'it takes only the key of the settings, in the form or in the cookie that the link has set' },
    summary: 'In development: signs in as one of the made-up people. `person` is the address, `key` the key for a program without the cookie, `to` the page to open.',
    answer: { own: 'The way to the page that the person wanted', status: 303, or: { 200: 'The page again: nobody has this address', 403: 'A page: the key is missing' } },
    handle: async (ctx) => {
      const { runtime, request } = ctx
      const { settings } = runtime
      const { address, development } = settings
      const text = await request.text()
      const form = new URLSearchParams(text.length > LARGEST_FORM ? '' : text)
      const given = form.get('key')
      // the cookie also comes with a form of another program on this machine, which has the same host and another port
      const hasKey = given === null ? isKey(readCookie(request, keyCookie(address)), settings) && isOwnPage(request, runtime) : isKey(given, settings)
      const person = development!.people.find(({ email }) => email === form.get('person'))
      if (!hasKey) return keyMissingPage(pageOf(ctx))
      if (!person) return peoplePage(pageOf(ctx), development!.people, form.get('to') ?? '')
      const session = await beginSession(ctx, DEVELOPMENT_ISSUER, { subject: person.email, name: person.name, email: person.email, groups: [], namesGroups: false, groupsLeftOut: false, refreshToken: null }, KEY_DAYS * 86_400_000)
      return redirect(pathAfter(address, form.get('to') ?? undefined), ...('cookie' in session ? [session.cookie] : []))
    },
  }),
]
