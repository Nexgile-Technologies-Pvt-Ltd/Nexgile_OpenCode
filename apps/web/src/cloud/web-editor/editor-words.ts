/** The words of the panel of the editor in the browser (SHW-6): what it says of the start, of a problem, and of what came along. */
import type { TFunction } from 'i18next'
import type { WebEditorExtension, WebEditorStatus } from '@nexgile/platform-client'
import type { EditorState } from './editor-store'

const PROBLEMS: Readonly<Record<string, string>> = {
  memory: 'cloud.webEditor.problem.memory',
  disk: 'cloud.webEditor.problem.disk',
  processor: 'cloud.webEditor.problem.processor',
  not_reached: 'cloud.webEditor.problem.notReached',
  damaged: 'cloud.webEditor.problem.damaged',
  ended: 'cloud.webEditor.problem.ended',
  not_started: 'cloud.webEditor.problem.notStarted',
  busy: 'cloud.webEditor.problem.busy',
  switched_off: 'web.flags.disabled',
  feature_disabled: 'web.flags.disabled',
  previews_not_configured: 'cloud.webEditor.problem.notConfigured',
  workspace_not_running: 'cloud.webEditor.problem.asleep',
  workspace_starting: 'cloud.webEditor.problem.asleep',
  workspace_sleeps: 'cloud.webEditor.problem.asleep',
  workspace_outdated: 'cloud.webEditor.problem.outdated',
  forbidden: 'cloud.webEditor.problem.forbidden',
  not_found: 'cloud.webEditor.problem.forbidden',
}
/** An answer that nobody wrote words for says that nothing answered, which is what the person can act on. */
export const problemKey = (problem: string): string => PROBLEMS[problem] ?? 'cloud.webEditor.problem.noAnswer'

/** "Ready in 6 s · 410 MB", as far as it is known. */
export function factsOf({ face, status, tookMs }: Pick<EditorState, 'face' | 'status' | 'tookMs'>, t: TFunction): string {
  if (face !== 'shows' || !status) return ''
  const { memoryMb } = status
  return [
    tookMs === null ? '' : t('cloud.webEditor.readyIn', { seconds: Math.max(1, Math.round(tookMs / 1_000)) }),
    memoryMb === null ? '' : t('cloud.webEditor.memory', { mb: memoryMb }),
  ].filter(Boolean).join(' · ')
}

export const comesAlong = (extensions: readonly WebEditorExtension[], t: TFunction): string => {
  const count = extensions.filter((one) => !one.isMissing).length
  return count === 0 ? t('cloud.webEditor.settingsOnly') : t('cloud.webEditor.cameAlong', { count })
}

/** Extensions that the person has elsewhere, and that could not be installed here. */
export const notHere = (extensions: readonly WebEditorExtension[]): string => extensions.filter((one) => one.isMissing).map((one) => one.name).join(', ')

export const storeName = (host: string): string => (host === 'open-vsx.org' ? 'Open VSX' : host)
