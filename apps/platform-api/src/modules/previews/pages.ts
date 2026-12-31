/**
 * The few pages that the previews door shows itself, at the address of a preview, to a person who may open it: why the app is not there right now
 * (SHW-1). Without the right nobody sees them: the web app's page `/previews/<name>` speaks to them, on our own domain.
 *
 * They have no script, no picture and no link to anything but our own web app. What an app wrote is shown as text.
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
  /** The end of what the app wrote, for the people of its workspace. */
  output?: string | null
  /** What happens until the app is there, in this order. */
  steps?: Array<{ text: string; state: 'done' | 'now' | 'next' }>
  /** A button that starts the app once more, then comes back to this path. */
  startAgain?: { to: string }
  link?: { href: string; text: string }
  /** The page asks again by itself after so many seconds. */
  again?: number
}

/** A person came to look at a page, in contrast to a picture, a script or data that a page asks for. */
export const isPage = ({ method, headers }: Pick<Request, 'method' | 'headers'>): boolean =>
  (method === 'GET' || method === 'HEAD') && (headers.get('sec-fetch-dest') === 'document' || (!headers.has('sec-fetch-dest') && (headers.get('accept') ?? '').includes('text/html')))

/** A page with a form sends its referrer to its own address: without one the browser names the origin `null`, and the door takes a form only from itself. */
export function doorPage(request: Pick<Request, 'method' | 'headers'>, page: DoorPage): Response {
  const headers: Record<string, string> = { 'cache-control': 'no-store', 'referrer-policy': page.startAgain ? 'same-origin' : 'no-referrer', 'x-content-type-options': 'nosniff', ...(page.again !== undefined && { 'retry-after': String(page.again) }) }
  if (!isPage(request)) return Response.json({ error: { code: page.code, message: `${page.title}. ${page.text}` } }, { status: page.status, headers })
  return new Response(renderPage(page), {
    status: page.status,
    headers: { ...headers, ...(page.again !== undefined && { refresh: String(page.again) }), 'content-type': 'text/html; charset=utf-8', 'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; form-action ${page.startAgain ? "'self'" : "'none'"}; base-uri 'none'; frame-ancestors 'none'` },
  })
}

const lasting = (seconds: number): string => (seconds < 90 ? `${seconds} ${seconds === 1 ? 'second' : 'seconds'}` : `${Math.round(seconds / 60)} minutes`)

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
  starts: (): DoorPage => ({
    status: 503, code: 'workspace_starting', title: 'The workspace starts', text: 'This page opens by itself in a minute or two.', again: 3,
    steps: [{ text: 'The workspace starts', state: 'now' }, { text: 'The app starts', state: 'next' }, { text: 'This page opens', state: 'next' }],
  }),
  /** `own`: for the people of the workspace, who may read what the app writes. */
  appStarts: (of: { seconds: number; own: { command: string; output: string } | null }): DoorPage => ({
    status: 503, code: 'app_starting', title: 'The app starts', text: `It was started ${lasting(of.seconds)} ago. This page opens by itself as soon as the app answers.`, again: 3,
    steps: [{ text: 'The workspace runs', state: 'done' }, { text: 'The app starts', state: 'now' }, { text: 'This page opens', state: 'next' }],
    command: of.own?.command, output: of.own?.output,
  }),
  appFailed: (of: { why: 'exited' | 'silent' | 'not_started'; exitCode: number | null; port: number; askName: string; own: { command: string; output: string; to: string | null } | null }): DoorPage => ({
    status: 502, code: 'app_failed', title: 'The app did not start',
    text: `${of.why === 'exited' ? `It ended by itself${of.exitCode === null ? '' : ` with code ${of.exitCode}`}.` : of.why === 'silent' ? `It runs, but nothing answers on port ${of.port}.` : 'There was no way to start it now.'} ${of.own ? (of.own.to === null ? `Ask ${of.askName} to start it again.` : 'Read what it wrote, repair it, then start it again.') : `Ask ${of.askName} to look at it.`}`,
    command: of.own?.command, output: of.own?.output, ...(of.own?.to != null && { startAgain: { to: of.own.to } }),
  }),
  threadClosed: (askName: string): DoorPage => ({ status: 410, code: 'thread_closed', title: 'The work on this app is finished', text: `Its thread was closed, and the folder that the app ran in is gone. Ask ${askName} where to see it now.` }),
  /** SHW-6, for a person's own editor. */
  signedOut: (): DoorPage => ({ status: 401, code: 'signed_out', title: 'The way in has ended', text: 'Open the editor again from the workspace.' }),
  editorStarts: (percent: number | null): DoorPage => ({ status: 503, code: 'editor_starting', title: 'The editor starts', text: percent === null ? 'This page opens by itself in a few seconds.' : `The workspace gets the editor first: ${percent} %. This page opens by itself.`, again: 2 }),
  editorFailed: (text: string): DoorPage => ({ status: 503, code: 'editor_failed', title: 'The editor cannot start', text }),
  sleeps: (url: string): DoorPage => ({ status: 503, code: 'workspace_sleeps', title: 'The workspace sleeps', text: 'Nobody used it for a while, so it was stopped.', link: { href: url, text: 'Wake it up' } }),
  cannotWake: (askName: string): DoorPage => ({ status: 503, code: 'workspace_not_started', title: 'The workspace cannot start right now', text: `As many workspaces run as may run at once, or the last start failed. Try again later, or ask ${askName}, who sees why.` }),
} as const
