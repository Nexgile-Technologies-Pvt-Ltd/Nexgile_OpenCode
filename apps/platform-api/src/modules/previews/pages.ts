/**
 * The few pages that the previews door shows itself, at the address of a preview, to a person who may open it: why the app is not there right now
 * (SHW-1). Without the right nobody sees them: the web app's page `/previews/<name>` speaks to them, on our own domain.
 *
 * They have no script, no picture and no link to anything but our own web app.
 */
import { renderPage } from './page-html.ts'

export interface DoorPage {
  status: number
  /** For a script that asked: a word that does not change. */
  code: string
  title: string
  text: string
  /** Shown as code: how the app is started. */
  command?: string | null
  link?: { href: string; text: string }
  /** The page asks again by itself after so many seconds. */
  again?: number
}

/** A person came to look at a page, in contrast to a picture, a script or data that a page asks for. */
export const isPage = ({ method, headers }: Pick<Request, 'method' | 'headers'>): boolean =>
  (method === 'GET' || method === 'HEAD') && (headers.get('sec-fetch-dest') === 'document' || (!headers.has('sec-fetch-dest') && (headers.get('accept') ?? '').includes('text/html')))

export function doorPage(request: Pick<Request, 'method' | 'headers'>, page: DoorPage): Response {
  const headers: Record<string, string> = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', ...(page.again !== undefined && { 'retry-after': String(page.again) }) }
  if (!isPage(request)) return Response.json({ error: { code: page.code, message: `${page.title}. ${page.text}` } }, { status: page.status, headers })
  return new Response(renderPage(page), {
    status: page.status,
    headers: { ...headers, ...(page.again !== undefined && { refresh: String(page.again) }), 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'" },
  })
}

export const PAGES = {
  tooMany: (seconds: number): DoorPage => ({ status: 429, code: 'too_many_requests', title: 'Too many requests', text: 'This preview is asked for more often than it may be. It opens again in a moment.', again: Math.min(seconds, 60) }),
  usedUp: (seconds: number): DoorPage => ({ status: 429, code: 'too_much_data', title: 'This preview sent as much as it may in one day', text: `It opens again in ${seconds > 3_600 ? `${Math.ceil(seconds / 3_600)} hours` : 'less than an hour'}.` }),
  busy: (): DoorPage => ({ status: 503, code: 'busy', title: 'The app is busy', text: 'Many people have it open. This page tries again by itself.', again: 3 }),
  noCookies: (): DoorPage => ({ status: 403, code: 'no_cookies', title: 'Your browser keeps no cookies for this address', text: 'The preview needs one to know that you signed in. Allow cookies for this address, then open it again.' }),
  elsewhere: (): DoorPage => ({ status: 403, code: 'from_elsewhere', title: 'This came from another address', text: 'A preview answers only its own pages.' }),
  badPath: (): DoorPage => ({ status: 400, code: 'bad_request', title: 'This address cannot be read', text: 'Check the address, then open it again.' }),
  noAnswer: (port: number): DoorPage => ({ status: 502, code: 'no_answer', title: `The app on port ${port} gave no answer`, text: 'It closed the connection, or took too long. Look at what it wrote in its terminal, then open this page again.' }),
  noConnection: (): DoorPage => ({ status: 502, code: 'no_connection', title: 'The workspace does not answer right now', text: 'This page tries again by itself.', again: 5 }),
  notNow: (): DoorPage => ({ status: 503, code: 'unavailable', title: 'Previews cannot be opened right now', text: 'This page tries again by itself.', again: 5 }),
  nothingThere: (port: number, may: { start: boolean; command: string | null; workspaceUrl: string; askName: string }): DoorPage => ({
    status: 502,
    code: 'nothing_listens',
    title: `Nothing answers on port ${port}`,
    text: may.start
      ? may.command ? 'The app is not running. Start it in the workspace with this command. This page opens by itself as soon as the app answers.' : 'The app is not running. Start it in the workspace. This page opens by itself as soon as the app answers.'
      : `The app is not running. Ask ${may.askName} to start it. This page opens by itself as soon as the app answers.`,
    ...(may.start && { command: may.command, link: { href: may.workspaceUrl, text: 'Open the workspace' } }),
    again: 5,
  }),
  /** Woken, or somebody started it, or it went away without a word and comes again: nobody here knows which. */
  starts: (): DoorPage => ({ status: 503, code: 'workspace_starting', title: 'The workspace starts', text: 'This page opens by itself in a minute or two.', again: 3 }),
  sleeps: (may: { wake: boolean; url: string; askName: string }): DoorPage => ({
    status: 503,
    code: 'workspace_sleeps',
    title: 'The workspace sleeps',
    text: may.wake ? 'Nobody used it for a while, so it was stopped.' : `Nobody used it for a while, so it was stopped. ${may.askName} can wake it up.`,
    ...(may.wake && { link: { href: may.url, text: 'Wake it up' } }),
  }),
  cannotWake: (): DoorPage => ({ status: 503, code: 'workspace_not_started', title: 'The workspace cannot start right now', text: 'As many workspaces run as may run at once, or the last start failed. Try again later, or open the workspace to see why.' }),
} as const
