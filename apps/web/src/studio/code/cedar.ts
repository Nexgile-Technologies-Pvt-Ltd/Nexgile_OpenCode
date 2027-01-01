/** Cedar, which reads the policies, in a program beside the page. It is large, so it loads with the first package that has some. Null: it could not be loaded, and the next package asks for it again. */
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { CedarEngine } from '@nexgile/agent-spec/policy'

let engine: Promise<CedarEngine | null> | null = null

async function load(): Promise<CedarEngine | null> {
  try {
    const [cedar, { default: address }] = await Promise.all([import('@cedar-policy/cedar-wasm/web'), import('@cedar-policy/cedar-wasm/web/cedar_wasm_bg.wasm?url')])
    await cedar.default({ module_or_path: address })
    return cedar as unknown as CedarEngine
  } catch {
    engine = null
    return null
  }
}

/** Without it only the heads of policies are read, and the check of a release finds the rest. */
export const cedarFor = async (files: PackageFiles): Promise<CedarEngine | null> => ([...files.keys()].some((path) => path.endsWith('.cedar')) ? (engine ??= load()) : null)
