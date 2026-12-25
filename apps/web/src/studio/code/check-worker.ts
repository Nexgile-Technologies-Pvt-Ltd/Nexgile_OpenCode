/**
 * The program of the check beside the page (STU-6). Cedar, which reads the policies, is large, so it loads with the first package that has
 * some. Without it only their heads are read, and the check of a release finds the rest.
 */
import type { CedarEngine } from '@nexgile/agent-spec/policy'
import { answerFor, type CheckAnswer } from './checking'
import { answerQuestions } from './files-worker'

let engine: Promise<CedarEngine | null> | null = null
async function loadCedar(): Promise<CedarEngine | null> {
  try {
    const [cedar, { default: address }] = await Promise.all([import('@cedar-policy/cedar-wasm/web'), import('@cedar-policy/cedar-wasm/web/cedar_wasm_bg.wasm?url')])
    await cedar.default({ module_or_path: address })
    return cedar as unknown as CedarEngine
  } catch {
    return null
  }
}

answerQuestions<undefined, CheckAnswer>(async (files) => {
  const hasPolicies = [...files.keys()].some((path) => path.endsWith('.cedar'))
  return answerFor(files, hasPolicies ? await (engine ??= loadCedar()) : null)
})
