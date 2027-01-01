/** In a file of its own, without the app's texts: whoever reads a rule file needs it, and so does a browser test, which runs in Node. */
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath } from '@nexgile/agent-spec/schema'

/** Who is responsible for the project, as its head says. */
export function ownerOf(files: PackageFiles): string | undefined {
  const { owner } = (lookAt(files, filePath('manifest'))?.value ?? {}) as { owner?: unknown }
  return typeof owner === 'string' ? owner : undefined
}
