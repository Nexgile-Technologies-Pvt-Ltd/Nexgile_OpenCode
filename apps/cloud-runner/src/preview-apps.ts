/**
 * The apps that were shared (SHW-2, docs/cloud/previews.md): how each was started, so that it can be started again when a visitor comes and it does not run,
 * and which ones run now.
 *
 * - **What is started** is what ran when the app was shared: its own command in its own folder, which somebody of the workspace, or the agent with
 *   their leave, had started there. Platform-api names the app and never a command, and a visitor names nothing at all.
 *   A thread's app and a workstream's Run are started as their buttons do it, with the variables of the workstream; a chat's dev server gets those of
 *   its chat. No value of a variable is kept here.
 * - **Once:** everybody who waits for the same app asks about one start. An app that ended by itself is not started again and again: it waits for
 *   somebody of the workspace who presses the button.
 * - **Stopped by a person** a moment ago: it stays so for `REST_MS`, because a page that somebody left open asks at once.
 *
 * The file with the commands lies in the runner's configuration folder, where no command of the workspace reads.
 */
import { readFileSync } from 'node:fs'
import type { PreviewStartResult } from '@nexgile/platform-client/internal'
import type { DevServerHost, DevServerInfo } from '@nexgile/shared/dev-servers'
import { wasStopped } from '@nexgile/shared/dev-servers/exit-code'
import { atomicWriteJson } from './atomic-json.ts'
import { logEvent } from './log.ts'

/** So long an app may take until it answers. A large one builds for minutes first. */
export const SILENT_MS = 15 * 60_000
/** In the runner's configuration folder. */
export const PREVIEW_APPS_FILE = 'preview-apps.json'
/** After a person stopped it. */
export const REST_MS = 60_000
const KEPT = 200
const OUTPUT_LINES = 60
const OUTPUT_CHARS = 8_000

export interface AppRecipe {
  owner: string
  port: number
  /** As it was typed; `said` is what people see. */
  command: string
  cwd: string
}

/** One way to start an app again, by who owns it. */
export interface AppStarter {
  /** The port that it listens on now, when that is said. */
  start(recipe: AppRecipe | null): Promise<{ port?: number }>
}

export interface PreviewAppsOptions {
  host: Pick<DevServerHost, 'list' | 'output' | 'stop'>
  /** `gone`: the chat or the thread is over. Null: nobody knows how to start an app of this owner, except by its recipe. */
  starterOf(owner: string): AppStarter | 'gone' | null
  answers(owner: string, port: number): Promise<boolean>
  /** When a person stopped a command of this owner last. */
  stoppedAt?(owner: string): number | null
  /** Hides what is secret in a text that people read. */
  redact(text: string): string
  /** Where the recipes are kept, over a restart. */
  file?: string
  now?(): number
}

interface Start {
  at: number
  /** A visitor or a person caused it; else it was running, or ended, when somebody came. */
  isOurs: boolean
  /** It could not be started at all. */
  refused: string | null
}

const keyOf = (owner: string, port: number): string => `${owner}:${port}`

const isRecipe = (value: unknown): value is AppRecipe => {
  const one = value as Partial<AppRecipe> | null
  return typeof one === 'object' && one !== null && typeof one.owner === 'string' && typeof one.port === 'number' && typeof one.command === 'string' && typeof one.cwd === 'string'
}

export class PreviewApps {
  private recipes: AppRecipe[] = []
  private readonly starts = new Map<string, Start>()
  private readonly working = new Map<string, Promise<PreviewStartResult>>()
  /** An app that listens on another port than it was shared on: its own was taken when it started again. */
  private readonly moved = new Map<string, number>()

  constructor(private readonly o: PreviewAppsOptions) {
    try {
      const read: unknown = o.file ? JSON.parse(readFileSync(o.file, 'utf8')) : []
      if (Array.isArray(read)) this.recipes = read.filter(isRecipe).slice(-KEPT)
    } catch {
      // none kept yet
    }
  }

  private now = (): number => (this.o.now ?? Date.now)()

  portOf(owner: string, port: number): number {
    return this.moved.get(keyOf(owner, port)) ?? port
  }

  /** The app's command as it runs, else as it ran last. A chat can have several; which one is the app's is known since it was shared. */
  private async server(owner: string, recipe: AppRecipe | null): Promise<DevServerInfo | undefined> {
    if (!recipe && !isThreadsOwn(owner)) return undefined
    const all = await this.o.host.list(owner)
    return all.filter(one => isThreadsOwn(owner) || (one.command === recipe?.command && one.cwd === recipe.cwd)).sort((a, b) => Number(b.running) - Number(a.running) || b.startedAt - a.startedAt)[0]
  }

  /** Where the app runs, for the branch and the commit that it shows. */
  async folderOf(owner: string, port: number): Promise<string | null> {
    const recipe = this.recipe(owner, port)
    return recipe?.cwd ?? (await this.server(owner, null))?.cwd ?? null
  }

  private recipe(owner: string, port: number): AppRecipe | null {
    return this.recipes.find(one => one.owner === owner && one.port === port) ?? null
  }

  /** It was shared now: how it was started is kept. An app that somebody typed into a terminal has no command that is known. */
  async keep(owner: string, port: number, terminalId: string | undefined): Promise<void> {
    const server = (await this.o.host.list(owner)).find(one => one.id === terminalId)
    if (!server) return
    const recipe: AppRecipe = { owner, port, command: server.command, cwd: server.cwd }
    this.recipes = [...this.recipes.filter(one => !(one.owner === owner && one.port === port)), recipe].slice(-KEPT)
    this.moved.delete(keyOf(owner, port))
    this.write()
  }

  forget(owner: string): void {
    if (!this.recipes.some(one => one.owner === owner)) return
    this.recipes = this.recipes.filter(one => one.owner !== owner)
    this.write()
  }

  private write(): void {
    try {
      if (this.o.file) atomicWriteJson(this.o.file, this.recipes)
    } catch (error) {
      logEvent('preview.call', { kind: 'recipes', result: 'error', error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
  }

  /** How far the app is, after it was started when it has to be. */
  start(owner: string, port: number, again: boolean): Promise<PreviewStartResult> {
    const key = keyOf(owner, port)
    const before = this.working.get(key)
    if (before) return before
    const work = this.startNow(owner, port, again).finally(() => this.working.delete(key))
    this.working.set(key, work)
    return work
  }

  private async startNow(owner: string, port: number, again: boolean): Promise<PreviewStartResult> {
    const starter = this.o.starterOf(owner)
    if (starter === 'gone') return { state: 'gone' }
    const key = keyOf(owner, port)
    if (await this.o.answers(owner, this.portOf(owner, port))) return { state: 'running' }
    const recipe = this.recipe(owner, port)
    const now = this.now()
    let server = await this.server(owner, recipe)
    let start = this.starts.get(key)
    // What ran before the runner was asked is taken as it is: a command that works is waited for
    if (server?.running && (!start || start.at < server.startedAt - 1_000)) this.starts.set(key, start = { at: server.startedAt, isOurs: start?.isOurs ?? false, refused: null })

    const said = (command: string | undefined) => this.o.redact(command ?? recipe?.command ?? '').slice(0, 500)
    const told = async (at: number) => ({ command: said(server?.command), startedAt: at, output: server ? await this.outputOf(owner, server) : '' })
    if (start && server?.running) {
      if (now - start.at < SILENT_MS) return { state: 'starting', ...(await told(start.at)) }
      if (!again) return { state: 'failed', ...(await told(start.at)), why: 'silent', exitCode: null }
      await this.o.host.stop(owner, server.id)
    }
    if (!again && start) {
      if (start.isOurs && start.refused !== null) return { state: 'failed', ...(await told(start.at)), output: start.refused, why: 'not_started', exitCode: null }
      const isStopped = server !== undefined && wasStopped(server.exitCode)
      if (start.isOurs && server && !isStopped) return { state: 'failed', ...(await told(start.at)), why: 'exited', exitCode: server.exitCode }
    }
    const stopped = this.o.stoppedAt?.(owner) ?? null
    if (!again && stopped !== null && now - stopped < REST_MS) return { state: 'unknown', command: said(server?.command) || null }
    if (!starter || (!recipe && !isThreadsOwn(owner))) return { state: 'unknown', command: said(server?.command) || null }

    this.starts.set(key, start = { at: now, isOurs: true, refused: null })
    try {
      const { port: next } = await starter.start(recipe)
      if (next !== undefined && next !== port) this.moved.set(key, next)
      else this.moved.delete(key)
      logEvent('preview.call', { kind: 'start', result: 'started', port })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      start.refused = this.o.redact(message).slice(0, 500)
      logEvent('preview.call', { kind: 'start', result: 'refused', port, error: start.refused.slice(0, 200) }, 'warn')
      return { state: 'failed', command: said(recipe?.command), startedAt: now, output: start.refused, why: 'not_started', exitCode: null }
    }
    server = await this.server(owner, recipe)
    if (server && !server.running && !wasStopped(server.exitCode)) return { state: 'failed', ...(await told(now)), why: 'exited', exitCode: server.exitCode }
    return { state: 'starting', ...(await told(now)) }
  }

  private async outputOf(owner: string, server: DevServerInfo): Promise<string> {
    const text = (await this.o.host.output(owner, server.id, { maxLines: OUTPUT_LINES }).catch(() => null))?.text ?? ''
    return this.o.redact(text.trimEnd()).slice(-OUTPUT_CHARS)
  }
}

/** The apps of threads and workstreams are started by their own settings, not by what was seen before. */
const isThreadsOwn = (owner: string): boolean => owner.startsWith('thread-app-') || owner.startsWith('project-')
