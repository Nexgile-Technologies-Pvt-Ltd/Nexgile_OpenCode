/**
 * Dictation in the person's language on the desktop (EVR-3, docs/cloud/dictation.md): at the AI connections of the workspace that the window shows, or with
 * a model on this computer, which comes from its publisher. Behind NEXGILE_FEATURE_DICTATION_LANGUAGES; without it the microphone of before stays.
 */
import { dictationModelAddress, dictationModelFiles } from '@nexgile/shared/dictation'
import type { ElectronAPI } from '../../../shared/types'
import { BrowserSpeech, workerPort, type ModelChoice } from '../../dictation/browser-speech'
import type { HostDictation } from '../../dictation/source'
import { workspaceSource } from '../../dictation/workspace-source'
import { hostRoleAllows, peekAppHost } from '..'

const addressesOf = async ({ model, device }: ModelChoice): Promise<Record<string, string[]>> =>
  Object.fromEntries(dictationModelFiles(model, device).map((file) => [file.sha256, [dictationModelAddress(model, file)]]))

export function createDesktopDictation(api: Pick<ElectronAPI, 'isDictationOn'>): HostDictation | undefined {
  if (!api.isDictationOn) return undefined
  return {
    useOn: () => true,
    sourceFor: (folder) => workspaceSource(folder, { maySend: () => hostRoleAllows(peekAppHost(), 'input:transcribeVoice') }),
    speech: new BrowserSpeech(async () => workerPort(new Worker(new URL('../../dictation/speech-model.worker.ts', import.meta.url), { type: 'module', name: 'speech-model' })), addressesOf),
  }
}
