/**
 * The comments of a file that say why (DBR-3.1): those the engine keeps apart, which begin with a mark (`NOTE:`, `WHY:`,
 * `HACK:`, `TODO`) or name an ADR or RFC. The four `nxgraph_*` tools do not show them.
 */
import type { GraphComment } from '@nexgile/code-graph'
import type { CodeGraphAccess } from './answers.ts'

/** The comments of `file` and the commit they are from; null without a finished graph: none is built for this. */
export async function fileComments(access: CodeGraphAccess, folder: string, repository: string | undefined, file: string): Promise<{ comments: GraphComment[]; commit: string | null } | null> {
  const place = access.locate(folder, repository)
  if (!place || typeof place !== 'object' || 'choose' in place || !access.graphs.status(place.root).manifest) return null
  const reply = await access.graphs.ask(place.root, place.root.path, 'comments', { file })
  if (reply.state !== 'answered') return null
  try {
    return { comments: JSON.parse(reply.text) as GraphComment[], commit: reply.manifest.commit }
  } catch {
    return null
  }
}
