/**
 * The program of the check beside the page (STU-6). Cedar, which reads the policies, is large, so it loads with the first package that has
 * some. Without it only their heads are read, and the check of a release finds the rest.
 */
import { factsFor } from '@nexgile/agent-connectors/catalogue'
import { appsNamed } from '@nexgile/agent-spec/apps'
import { readPackage } from '@nexgile/agent-spec/files'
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
  const read = readPackage(files)
  const [cedar, apps] = await Promise.all([hasPolicies ? (engine ??= loadCedar()) : null, factsFor(appsNamed(read.package.model)).catch(() => null)])
  return answerFor(read, cedar, apps)
})
