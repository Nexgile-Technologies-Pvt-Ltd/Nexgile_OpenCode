/**
 * The step rail (BRW-05): what the agent did in each browser, for the Browser panel.
 *
 * Every browser keeps a `StepLog`. The agent's runtime reports each `browser_tool` command as it
 * starts and ends (`browserStep`, over the remote path too); the browser adds notes for what
 * happens between commands (the user took over or gave it back, the page downloaded a file). After
 * a command that can change the page, a small picture of it hangs on the step. A screenshot command
 * keeps its picture as a file the step links ("Open the screenshot"); later recordings and traces
 * (BRW-08) do the same. The panel opens only files a step of that browser lists.
 *
 * Part of BrowserPaneManager. Functions that take `this: BrowserPaneManager` are the bodies of
 * BrowserPaneManager methods; the class delegates to them.
 */

import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { openFileOutside } from '../open-outside'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import {
  BROWSER_STEP_THUMBNAIL,
  NO_THUMBNAIL_COMMANDS,
  StepLog,
  captionForBrowserCommand,
  displayStepUrl,
  summarizeBrowserStepFailure,
  type BrowserStep,
  type BrowserStepAction,
  type BrowserStepArtifact,
  type BrowserStepArtifactKind,
  type StepNote,
} from '@nexgile/shared/protocol'
import { mainLog } from '../logger'
import type { BrowserInstance } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

/** How often, at most, the Browser panel is told a browser's steps changed. */
const STEPS_EMIT_MS = 150

/** The step log of a new browser: every change reaches the Browser panel. */
export function createStepLog(manager: BrowserPaneManager, instance: () => BrowserInstance | undefined, key: string): StepLog {
  return new StepLog(key, () => {
    const current = instance()
    if (current) scheduleStepsChanged(manager, current)
  })
}

function scheduleStepsChanged(manager: BrowserPaneManager, instance: BrowserInstance): void {
  instance.stepsRevision++
  if (instance.stepsEmitTimer) return
  instance.stepsEmitTimer = setTimeout(() => {
    instance.stepsEmitTimer = null
    manager.emitStateChange(instance)
  }, STEPS_EMIT_MS)
}

/** The page's address as a step shows it: none for the app's own empty page. */
function pageUrlOf(instance: BrowserInstance): string | undefined {
  if (instance.onInternalPage) return undefined
  const url = instance.currentUrl
  if (!url || url === 'about:blank') return undefined
  return displayStepUrl(url)
}

/** Where a browser's step files are kept: the app's own folder, never the project's. */
export function stepArtifactDir(instance: BrowserInstance, kind: BrowserStepArtifactKind): string {
  const owner = (instance.ownerSessionId ?? instance.boundSessionId ?? instance.id).replace(/[^A-Za-z0-9._-]/g, '_')
  return join(CONFIG_DIR, 'browser', 'artifacts', owner, `${kind}s`)
}

function timestampName(): string {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

/** The last screenshot command's picture, kept as a file for its step. */
function saveScreenshot(instance: BrowserInstance): BrowserStepArtifact | undefined {
  const shot = instance.lastScreenshot
  if (!shot) return undefined
  instance.lastScreenshot = null
  try {
    const dir = stepArtifactDir(instance, 'screenshot')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `screenshot-${timestampName()}.${shot.format === 'jpeg' ? 'jpg' : 'png'}`)
    writeFileSync(file, shot.buffer)
    return { kind: 'screenshot', path: file }
  } catch (error) {
    mainLog.warn(`[browser-pane] could not keep a screenshot for the step rail id=${instance.id}: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}

/** The command's words, with the names the page's last snapshot gave its element refs. */
function captionFor(instance: BrowserInstance, command: string[]): string {
  return captionForBrowserCommand(command, ref => instance.cdp.describeRef?.(ref)?.name)
}

/**
 * The agent's runtime: a command starts or ended on one of the session's browser sessions. A start
 * answers the step's id (null without a browser yet: `open` is listed when it finishes).
 */
export function browserStep(this: BrowserPaneManager, sessionId: string, browserSession: string | undefined, action: BrowserStepAction): { id: string } | null {
  const instance = this.findBrowserSessionInstance(sessionId, browserSession)
  if (!instance || !Array.isArray(action?.command)) return null
  const command = action.command.map(String)
  const name = command[0]?.toLowerCase()

  if (action.op === 'start') {
    // A screenshot or file left over from an earlier command is not this command's
    instance.lastScreenshot = null
    instance.pendingStepArtifact = null
    const step = instance.steps.start(name, captionFor(instance, command))
    return { id: step.id }
  }

  let id = action.id && instance.steps.find(action.id) ? action.id : undefined
  if (!id) {
    // The command had no browser when it started (`open`), or its step was dropped
    id = instance.steps.start(name, captionFor(instance, command), Number.isFinite(action.startedAt) ? action.startedAt : Date.now()).id
  }
  const produced = instance.pendingStepArtifact ?? undefined
  instance.pendingStepArtifact = null
  const artifact = produced ?? (action.ok && (name === 'screenshot' || name === 'screenshot-region') ? saveScreenshot(instance) : undefined)
  const finished = instance.steps.finish(id, {
    ok: !!action.ok,
    url: pageUrlOf(instance),
    ...(action.ok ? {} : { summary: summarizeBrowserStepFailure(action.error) }),
    ...(artifact ? { artifact } : {}),
  })
  if (name && !NO_THUMBNAIL_COMMANDS.has(name)) void captureStepThumbnail(this, instance, id)
  // While tracing (BRW-08), the step is kept with a picture of the page
  if (finished && instance.trace) this.traceStep(instance, finished)
  return { id }
}

/** Something happened to a browser between the agent's commands. */
export function noteStep(this: BrowserPaneManager, instance: BrowserInstance, label: string, extra: StepNote = {}): BrowserStep {
  const step = instance.steps.note(label, { url: pageUrlOf(instance), ...extra })
  if (instance.trace) this.traceStep(instance, step)
  return step
}

/** A browser's steps for the Browser panel, oldest first. */
export function getSteps(this: BrowserPaneManager, id: string): BrowserStep[] {
  return this.instances.get(id)?.steps.list() ?? []
}

/** Open a file a step of this browser produced; any other path is refused. */
export async function openStepArtifact(this: BrowserPaneManager, id: string, filePath: string): Promise<void> {
  const instance = this.instances.get(id)
  if (!instance || !instance.steps.artifactPaths().includes(filePath)) {
    throw new Error('This file is not one of the browser’s steps.')
  }
  const failure = await openFileOutside(filePath, { window: instance.window })
  if (failure) throw new Error(failure)
}

/**
 * A small JPEG of the page after a step. Taken without showing a hidden browser; a page that is
 * not painting has no picture, and the step keeps its words.
 */
async function captureStepThumbnail(manager: BrowserPaneManager, instance: BrowserInstance, stepId: string): Promise<void> {
  try {
    if (instance.window.isDestroyed() || instance.onInternalPage) return
    const wc = instance.pageView.webContents
    if (wc.isDestroyed()) return
    const image = await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })
    if (image.isEmpty()) return
    const size = image.getSize()
    const scale = Math.min(BROWSER_STEP_THUMBNAIL.width / size.width, BROWSER_STEP_THUMBNAIL.height / size.height, 1)
    const width = Math.max(1, Math.round(size.width * scale))
    const height = Math.max(1, Math.round(size.height * scale))
    const small = scale < 1 ? image.resize({ width, height, quality: 'good' }) : image
    const jpeg = small.toJPEG(70)
    if (!jpeg.length || !manager.instances.has(instance.id)) return
    instance.steps.setThumbnail(stepId, { data: jpeg.toString('base64'), width, height })
  } catch (error) {
    mainLog.info(`[browser-pane] no thumbnail for step ${stepId}: ${error instanceof Error ? error.message : String(error)}`)
  }
}
