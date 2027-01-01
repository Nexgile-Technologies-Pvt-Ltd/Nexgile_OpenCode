/**
 * The few pages that the previews door shows itself, at the address of a preview, to a person who may open it: why the app is not there right now
 * (SHW-1). Without the right nobody sees them: the web app's page `/previews/<name>` speaks to them, on our own domain.
 *
 * They speak the language of whoever reads them (EVR-5). They have no script, no picture and no link to anything but our own web app. What an app wrote is shown as text.
 */
import type { AppLanguageCode, WebEditorStatus } from '@nexgile/platform-client'
import { wordsIn } from '../../languages/texts.ts'
import { renderPage } from './page-html.ts'

export interface DoorPage {
  status: number
  language: AppLanguageCode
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

/** Why a person's own editor did not start, in a tab of its own; the web app says it in its own words. */
const EDITOR_PROBLEMS = {
  memory: 'web.preview.door.editorFailed.memory',
  disk: 'web.preview.door.editorFailed.disk',
  processor: 'web.preview.door.editorFailed.processor',
  not_reached: 'web.preview.door.editorFailed.not_reached',
  damaged: 'web.preview.door.editorFailed.damaged',
  ended: 'web.preview.door.editorFailed.ended',
  not_started: 'web.preview.door.editorFailed.not_started',
  busy: 'web.preview.door.editorFailed.busy',
  switched_off: 'web.preview.door.editorFailed.switched_off',
  workspace_not_running: 'web.preview.door.editorFailed.workspace_not_running',
} as const satisfies Record<NonNullable<WebEditorStatus['problem']>, string>

/** The pages in a language. */
export function pagesIn(language: AppLanguageCode) {
  const t = wordsIn(language)
  const page = (of: Omit<DoorPage, 'language'>): DoorPage => ({ language, ...of })
  const byItself = t('web.preview.door.byItself')
  const whom = (name: string | null) => name ?? t('web.preview.door.owner')
  return {
    tooMany: (seconds: number) => page({ status: 429, code: 'too_many_requests', title: t('web.preview.door.tooMany.title'), text: t('web.preview.door.tooMany.text'), again: Math.min(seconds, 60) }),
    usedUp: (seconds: number) => page({ status: 429, code: 'too_much_data', title: t('web.preview.door.usedUp.title'), text: seconds > 3_600 ? t('web.preview.door.usedUp.hours', { count: Math.ceil(seconds / 3_600) }) : t('web.preview.door.usedUp.soon') }),
    busy: () => page({ status: 503, code: 'busy', title: t('web.preview.door.busy.title'), text: `${t('web.preview.door.busy.text')} ${byItself}`, again: 3 }),
    noCookies: () => page({ status: 403, code: 'no_cookies', title: t('web.preview.door.noCookies.title'), text: t('web.preview.door.noCookies.text') }),
    elsewhere: () => page({ status: 403, code: 'from_elsewhere', title: t('web.preview.door.elsewhere.title'), text: t('web.preview.door.elsewhere.text') }),
    badPath: () => page({ status: 400, code: 'bad_request', title: t('web.preview.door.badPath.title'), text: t('web.preview.door.badPath.text') }),
    noAnswer: (port: number) => page({ status: 502, code: 'no_answer', title: t('web.preview.door.noAnswer.title', { port: String(port) }), text: t('web.preview.door.noAnswer.text') }),
    noConnection: () => page({ status: 502, code: 'no_connection', title: t('web.preview.door.noConnection.title'), text: byItself, again: 5 }),
    notNow: () => page({ status: 503, code: 'unavailable', title: t('web.preview.door.notNow.title'), text: byItself, again: 5 }),
    nothingThere: (port: number, may: { start: boolean; command: string | null; workspaceUrl: string; askName: string | null }) => page({
      status: 502,
      code: 'nothing_listens',
      title: t('web.preview.door.nothingThere.title', { port: String(port) }),
      text: may.start
        ? may.command ? t('web.preview.door.nothingThere.command') : t('web.preview.door.nothingThere.start')
        : t('web.preview.door.nothingThere.ask', { name: whom(may.askName) }),
      ...(may.start && { command: may.command, link: { href: may.workspaceUrl, text: t('web.preview.door.nothingThere.open') } }),
      again: 5,
    }),
    /** Woken, or somebody started it, or it went away without a word and comes again: nobody here knows which. */
    starts: () => page({
      status: 503, code: 'workspace_starting', title: t('web.preview.door.step.workspaceStarts'), text: t('web.preview.door.starts.text'), again: 3,
      steps: [{ text: t('web.preview.door.step.workspaceStarts'), state: 'now' }, { text: t('web.preview.door.step.appStarts'), state: 'next' }, { text: t('web.preview.door.step.opens'), state: 'next' }],
    }),
    /** `own`: for the people of the workspace, who may read what the app writes. */
    appStarts: (of: { seconds: number; own: { command: string; output: string } | null }) => page({
      status: 503, code: 'app_starting', title: t('web.preview.door.step.appStarts'),
      text: of.seconds < 90 ? t('web.preview.door.appStarts.seconds', { count: of.seconds }) : t('web.preview.door.appStarts.minutes', { count: Math.round(of.seconds / 60) }), again: 3,
      steps: [{ text: t('web.preview.door.step.workspaceRuns'), state: 'done' }, { text: t('web.preview.door.step.appStarts'), state: 'now' }, { text: t('web.preview.door.step.opens'), state: 'next' }],
      command: of.own?.command, output: of.own?.output,
    }),
    appFailed: (of: { why: 'exited' | 'silent' | 'not_started'; exitCode: number | null; port: number; askName: string | null; own: { command: string; output: string; to: string | null } | null }) => page({
      status: 502, code: 'app_failed', title: t('web.preview.door.appFailed.title'),
      text: [
        of.why === 'exited' ? of.exitCode === null ? t('web.preview.door.appFailed.ended') : t('web.preview.door.appFailed.endedWith', { code: String(of.exitCode) })
          : of.why === 'silent' ? t('web.preview.door.appFailed.silent', { port: String(of.port) }) : t('web.preview.door.appFailed.noWay'),
        of.own ? of.own.to === null ? t('web.preview.door.appFailed.askToStart', { name: whom(of.askName) }) : t('web.preview.door.appFailed.repair') : t('web.preview.door.appFailed.askToLook', { name: whom(of.askName) }),
      ].join(' '),
      command: of.own?.command, output: of.own?.output, ...(of.own?.to != null && { startAgain: { to: of.own.to } }),
    }),
    threadClosed: (askName: string | null) => page({ status: 410, code: 'thread_closed', title: t('web.preview.door.threadClosed.title'), text: t('web.preview.door.threadClosed.text', { name: whom(askName) }) }),
    /** SHW-6, for a person's own editor. */
    signedOut: () => page({ status: 401, code: 'signed_out', title: t('web.preview.door.signedOut.title'), text: t('web.preview.door.signedOut.text') }),
    editorStarts: (percent: number | null) => page({ status: 503, code: 'editor_starting', title: t('web.preview.door.editorStarts.title'), text: percent === null ? t('web.preview.door.editorStarts.soon') : t('web.preview.door.editorStarts.percent', { percent: String(percent) }), again: 2 }),
    editorFailed: (why: NonNullable<WebEditorStatus['problem']>) => page({ status: 503, code: 'editor_failed', title: t('web.preview.door.editorFailed.title'), text: t(EDITOR_PROBLEMS[why]) }),
    sleeps: (url: string) => page({ status: 503, code: 'workspace_sleeps', title: t('web.preview.door.sleeps.title'), text: t('web.preview.door.sleeps.text'), link: { href: url, text: t('web.preview.door.sleeps.wake') } }),
    cannotWake: (askName: string | null) => page({ status: 503, code: 'workspace_not_started', title: t('web.preview.door.cannotWake.title'), text: t('web.preview.door.cannotWake.text', { name: whom(askName) }) }),
  }
}
