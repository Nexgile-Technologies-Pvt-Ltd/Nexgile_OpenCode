/**
 * A thread's app, screenshots and recordings (THR-14, issue #155), after the Coding Agent's
 * "Running a thread's app", "A thread's screenshots" and "A thread's recordings".
 *
 * - **Run**: when the project has a run command (Project settings > Environment), a thread's card
 *   offers Run, which starts it where the thread works with a port of its own: the **Base port**
 *   (4000 when none is set) plus the thread's number, so the project's first thread gets the base
 *   port, its second the next one, and the apps of two threads run at the same time. The command
 *   reads it as `PORT`. When that port is taken, the app takes the first free port after all the
 *   threads' own ports, and the project chat says which one.
 * - A thread is told its port as it starts and starts the app itself with `run_app`, which does
 *   what Run does and says whether the app answers on its port within 30 seconds.
 * - Screenshots: two of each changed page, at a desktop size and as a phone, listed in its report;
 *   a `finished` report after a change to a page file that lists none is sent back once.
 * - Recordings: the journeys its own `run_journeys` reruns passed, with their video and trace.
 *
 * Pure: no Node imports (the card reads it too).
 */

import { PAGE_FILE } from '../agent/screen-recheck.ts'
import type { ThreadRecord, ThreadRecording } from './types.ts'

/** The Base port when the project's Environment names none (the reference's default). */
export const THREAD_APP_BASE_PORT_DEFAULT = 4000

/** How long `run_app` waits for the app to answer on its port. */
export const THREAD_APP_ANSWER_MS = 30_000

/** Lines of the app's output the card and `run_app` show. */
export const THREAD_APP_OUTPUT_LINES = 40

/** Screenshots a report lists, at most. */
export const THREAD_SCREENSHOTS_MAX = 20

/** Recordings a thread keeps, at most (the newest of each journey and environment). */
export const THREAD_RECORDINGS_MAX = 20

/** Image files a report's screenshots may be. */
export const SCREENSHOT_FILE = /\.(?:png|jpe?g|webp|gif)$/i

/** A thread's app, as the card and `run_app` read it. */
export interface ThreadAppStatus {
  threadId: string
  /** The port it was started with (`PORT`). */
  port: number
  /** The thread's own port, when it was taken and the app moved to `port`. */
  wantedPort?: number
  command: string
  cwd: string
  running: boolean
  exitCode: number | null
  startedAt: number
  /** Who started it: the person's **Run**, or the thread's `run_app`. */
  by: 'person' | 'thread'
  /** The last lines of its output. */
  output: string
}

/** Why a thread's app cannot run now. */
export type ThreadAppRefusal = 'no_run_command' | 'resolved' | 'no_folder' | 'no_host'

/** The project's Base port. */
export function threadAppBasePort(config: { environment?: { basePort?: number | null } | null }): number {
  const port = config.environment?.basePort
  return typeof port === 'number' && Number.isInteger(port) && port > 0 && port < 65536 ? port : THREAD_APP_BASE_PORT_DEFAULT
}

/** The project's run command, or undefined when it has none. */
export function threadAppCommand(config: { environment?: { runCommand?: string | null } | null }): string | undefined {
  return config.environment?.runCommand?.trim() || undefined
}

const READS_ITS_FILES = new RegExp([
  String.raw`--(?:watch|hot|reload|livereload)\b`, String.raw`\bnodemon\b`, String.raw`\bts-node-dev\b`, String.raw`\bvite\b(?!\s+(?:build|preview))`,
  String.raw`\b(?:next|nuxt|nuxi|astro|remix|gatsby|storybook|svelte-kit|vinxi|rsbuild|wrangler|expo|docusaurus|parcel|ng|vue-cli-service|react-scripts|webpack|rails|artisan)\s+(?:dev|develop|start|serve|server|s)\b(?!.*(?:-e|--env|--environment)[= ]production)`,
  String.raw`\bwebpack-dev-server\b`, String.raw`\bmanage\.py\s+runserver\b`, String.raw`\bflask\b.*--debug\b`, String.raw`\buvicorn\b.*--reload\b`, String.raw`\bcargo[- ]watch\b`, String.raw`\bphp\s+-S\b`,
  String.raw`\bhttp\.server\b`, String.raw`\b(?:http-server|live-server|browser-sync|serve)\b`,
].join('|'))
const NEXT_STARTS_BUILT = /\b(?:next|nuxt|nuxi|astro|remix|vinxi|wrangler)\s+start\b/
/** "npm run web": the script "web"; "npm start": "start". */
const SCRIPT = /^\s*(?:[A-Za-z_]\w*=\S*\s+)*(?:npm|pnpm|yarn|bun)\s+(?:run\s+|run-script\s+)?(?:--\S+\s+)*([\w:.-]+)/

/**
 * SHW-2: whether a run command shows changed files by itself, as a development server does. Everything else, such as `next build && next start`, goes on
 * showing what it was started with. `scripts`: those of the folder's package.json. In doubt: no, because starting such an app once more only takes a moment.
 */
export function readsItsFiles(command: string, scripts: Readonly<Record<string, unknown>> = {}): boolean {
  const name = SCRIPT.exec(command)?.[1]
  const script = name !== undefined ? scripts[name] : undefined
  // What the script is called says nothing about what it does
  const text = typeof script === 'string' ? `${command.replace(SCRIPT, '')} ; ${script}` : command
  return READS_ITS_FILES.test(text.replace(new RegExp(NEXT_STARTS_BUILT, 'g'), ''))
}

/** The threads in the order they were made: a thread keeps its number, resolved or not. */
function inOrder(threads: readonly Pick<ThreadRecord, 'id' | 'createdAt'>[]): Pick<ThreadRecord, 'id' | 'createdAt'>[] {
  return [...threads].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
}

/** A thread's number in its project: 1 for the first thread made, and so on (0: not one of them). */
export function threadNumber(threadId: string, threads: readonly Pick<ThreadRecord, 'id' | 'createdAt'>[]): number {
  return inOrder(threads).findIndex(t => t.id === threadId) + 1
}

/** A thread's own port: the Base port plus its number, counted from 0, so the first thread gets the base port. */
export function threadAppPort(
  config: { environment?: { basePort?: number | null } | null },
  threadId: string,
  threads: readonly Pick<ThreadRecord, 'id' | 'createdAt'>[],
): number {
  return threadAppBasePort(config) + Math.max(0, threadNumber(threadId, threads) - 1)
}

/** Where a thread whose own port is taken looks for a free one: after all the threads' own ports. */
export function threadAppFallbackStart(config: { environment?: { basePort?: number | null } | null }, threads: readonly unknown[]): number {
  return threadAppBasePort(config) + threads.length
}

/** The dev-server owner a thread's app runs under, apart from any session's and the project's own Run. */
export function threadAppOwner(threadId: string): string {
  return `thread-app-${threadId}`
}

/** Why a thread's app may not start now, or undefined when it may. */
export function threadAppRefusal(
  config: { environment?: { runCommand?: string | null } | null },
  thread: Pick<ThreadRecord, 'resolvedAt'>,
  folder: string | undefined,
): ThreadAppRefusal | undefined {
  if (!threadAppCommand(config)) return 'no_run_command'
  if (thread.resolvedAt) return 'resolved'
  if (!folder || folder === 'none') return 'no_folder'
  return undefined
}

/** What `run_app` tells a thread when its app cannot start. */
export function threadAppRefusalText(refusal: ThreadAppRefusal): string {
  switch (refusal) {
    case 'no_run_command':
      return 'The project has no run command (Workstream settings > Environment), so there is no app to run.'
    case 'resolved':
      return 'This thread is resolved: it runs nothing.'
    case 'no_folder':
      return 'This thread has no folder to run its app in.'
    case 'no_host':
      return 'Apps run only in the desktop app.'
  }
}

/**
 * Whether the person asked for accessibility: their own message or the project instructions name
 * WCAG, a WCAG level (level AA), a screen reader or keyboard use. The coordinator's words, project
 * memory or a file never count, so its task is not read here.
 */
export function accessibilityAsked(texts: readonly (string | null | undefined)[]): boolean {
  return texts.some(text => !!text && /\bWCAG\b|\blevel\s+A{1,3}\b|\bscreen[- ]?readers?\b|\bkeyboard(?:[- ]only)?\s+(?:use|users?|navigation|access|accessible)\b|\bkeyboard[- ]accessible\b/i.test(text))
}

/**
 * What the thread's first message says about its app and screenshots, and the checks each changed
 * page it opens adds to its report: **Page health of** _path_ always, **Accessibility of** _path_
 * when the person asked for accessibility (`accessibilityAsked`).
 */
export function threadAppSection(input: { port: number; command: string; accessibilityAsked?: boolean }): string {
  const address = `http://localhost:${input.port}`
  return [
    '## Your app',
    `Your app's port is ${input.port}; start it with the project's run command (\`${input.command}\`) where you work, with PORT=${input.port}: call \`run_app\`, which does that and says whether the app answers at ${address} within 30 seconds, with the end of its output. Fix an app that stops at once. Never start the run command or another thread's app yourself.`,
    `- When you change what a page shows, take two screenshots of each changed page with the browser at ${address} after your last change: one at a desktop size and one as a phone (\`navigate <url> --device phone\`), each with \`screenshot --name <page>-desktop\` or \`--name <page>-phone\` so it is kept as a file. List the files it saved under \`screenshots\` in your report.`,
    '- Look at all of each one, not only at what you changed: fix text cut off, a control covered, an image that does not show or a page wider than the screen, then take that screenshot again.',
    `- ${PAGE_HEALTH_CHECK_RULE}`,
    `- ${input.accessibilityAsked ? ACCESSIBILITY_CHECK_ASKED : ACCESSIBILITY_CHECK_NOT_ASKED}`,
    '- Never change the app to remove an error or a finding unless your task asks for it: the check tells the person, and the fix is theirs to ask for.',
  ].join('\n')
}

/** A report row's line for a changed page's health (`Page health of /broken`). */
export function pageHealthCheckLine(path: string): string {
  return `Page health of ${path}`
}

/** A report row's line for a changed page's accessibility (`Accessibility of /a11y`). */
export function accessibilityCheckLine(path: string): string {
  return `Accessibility of ${path}`
}

const PAGE_HEALTH_CHECK_RULE = 'Each changed page you open is also a row of your report\'s `done_when`: "Page health of <path>" (for example "Page health of /broken"), read from the "Page health" line every browser result ends with. It is not met when that line names an uncaught page error or a failed request to the app\'s own address (a status of 400 or more, or no answer), unless your task or the person\'s words expect that error (what the app\'s own code or pages say about their errors does not count, nor do the coordinator\'s words alone); your summary then names what failed. The app\'s own address is the page\'s, any localhost, 127.0.0.1 or [::1] address on any port, and the project\'s environments. A console error that is not an uncaught error, a failed request to another site, a request the site rules blocked, and one your own mock answered or that failed while you were offline are listed, never failed. The line also ends with the page\'s speed when it is not good: a speed never fails the row, and your summary names a poor one.'

const ACCESSIBILITY_CHECK_ASKED = 'The person asked for accessibility: on each changed page, run `check-accessibility` once at the desktop size (not again as a phone), and add a row "Accessibility of <path>" (for example "Accessibility of /a11y") to `done_when`. It is not met while a serious or critical violation is left on the page; your summary names its rule and element.'

const ACCESSIBILITY_CHECK_NOT_ASKED = 'On each changed page, run `check-accessibility` once at the desktop size (not again as a phone). Nobody asked for accessibility, so add no "Accessibility of" row, whatever your task says: name the page\'s serious or critical findings in one sentence of your summary.'

/** Folders a package manager fills: a page file in one belongs to a dependency, nobody changed it by hand. */
const DEPENDENCY_FOLDER = /(?:^|[\\/])(?:node_modules|bower_components|site-packages|\.venv|vendor[\\/]bundle)[\\/]/

/** The files a page shows among `paths` (markup, styles, components, templates), but for those of dependencies. */
export function pageFiles(paths: readonly string[]): string[] {
  return paths.filter(path => PAGE_FILE.test(path) && !DEPENDENCY_FOLDER.test(path))
}

/** What a thread is told when its finished report lists no screenshots after it changed page files. */
export function screenshotsSentBackMessage(files: readonly string[], port: number): string {
  const shown = files.slice(0, 5).map(file => `\`${file}\``).join(', ') + (files.length > 5 ? ` and ${files.length - 5} more` : '')
  return [
    `Your report lists no screenshots, but you changed ${shown}, which a page shows.`,
    `Start your app with \`run_app\` if it is not running, open each changed page at http://localhost:${port}, and take two screenshots of it after your last change: one at a desktop size and one as a phone (\`navigate <url> --device phone\`), each with \`screenshot --name <name>\`. Then report again with \`report_to_project\`, listing the files under \`screenshots\`. If the app cannot run here, say why under \`could_not_reach\` and report again.`,
    'This note is the app\'s, not the person\'s words. It is sent once.',
  ].join('\n')
}

/**
 * THR-14: the recordings a thread keeps after one of its own `run_journeys` reruns: each journey
 * and environment that passed with a video or a trace replaces the one it had; one whose newest
 * rerun did not pass has none. Newest first, at most `THREAD_RECORDINGS_MAX`.
 */
export function nextRecordings(
  previous: readonly ThreadRecording[] | undefined,
  run: { columns: readonly { key: string; environment: string; device: string; browser: string }[]; journeys: readonly { file: string; title: string; cells: Readonly<Record<string, { status: string; trace?: string; video?: string }>> }[] },
  at: string,
): ThreadRecording[] {
  const key = (r: Pick<ThreadRecording, 'journey' | 'environment'>) => `${r.journey}\u0000${r.environment}`
  const fresh: ThreadRecording[] = []
  const dropped = new Set<string>()
  for (const journey of run.journeys) {
    for (const column of run.columns) {
      const cell = journey.cells[column.key]
      if (!cell) continue
      const environment = [column.environment, column.device, column.browser !== 'chromium' ? column.browser : ''].filter(Boolean).join(' · ')
      const recording: ThreadRecording = { journey: journey.title || journey.file, environment, at }
      if (cell.status === 'pass' && (cell.video || cell.trace)) {
        fresh.push({ ...recording, ...(cell.video ? { video: cell.video } : {}), ...(cell.trace ? { trace: cell.trace } : {}) })
      } else if (cell.status === 'fail') {
        dropped.add(key(recording))
      }
    }
  }
  const replaced = new Set(fresh.map(key))
  const kept = (previous ?? []).filter(r => !replaced.has(key(r)) && !dropped.has(key(r)))
  return [...fresh, ...kept].slice(0, THREAD_RECORDINGS_MAX)
}
