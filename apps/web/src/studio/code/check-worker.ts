/**
 * The check of a package beside the page (STU-6). Cedar, which reads the policies, is large, so it loads with the first package that has
 * some. Without it only their heads are read, and the check of a release finds the rest.
 */
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { CedarEngine } from '@nexgile/agent-spec/policy'
import type { CheckReply, CheckRequest } from './check-client'
import { answerFor, filesAfter } from './checking'

const scope = self as unknown as { onmessage: ((event: { data: CheckRequest }) => void) | null; postMessage(reply: CheckReply): void }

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

let files: PackageFiles = new Map()
scope.onmessage = async ({ data }) => {
  try {
    files = filesAfter(files, data)
    const now = files
    const hasPolicies = [...now.keys()].some((path) => path.endsWith('.cedar'))
    const cedar = hasPolicies ? await (engine ??= loadCedar()) : null
    scope.postMessage({ id: data.id, ok: true, answer: answerFor(now, cedar) })
  } catch {
    scope.postMessage({ id: data.id, ok: false })
  }
}
