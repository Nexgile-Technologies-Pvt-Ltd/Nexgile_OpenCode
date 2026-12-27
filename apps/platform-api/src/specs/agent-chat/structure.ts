/**
 * DOC-7: **Create** on a structure that the agent proposed (`propose_structure`): its folders are made, the specs and documents go into
 * them, and its planned specs are made with their starter text, all in the transaction of the card's mark: all of it or nothing.
 *
 * What the card named and is gone by then is left out. A planned spec that somebody made meanwhile is put in its folder and not made a
 * second time. So a card that waited for a day still does what it says.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentChatApplied, AgentChatProposal, ArrangeContentsBody } from '@nexgile/platform-client'
import { contentsKey } from '@nexgile/spec-model/spec-contents'
import { specNamed } from '../folders/for-agent.ts'
import { arrangeProject } from '../folders/service.ts'
import { readItems } from '../folders/store.ts'
import { createSpec, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { firstDocumentKind } from './proposals.ts'

export type StructureProposal = Extract<AgentChatProposal, { kind: 'structure' }>
type Made = NonNullable<AgentChatApplied['structure']>

export async function applyStructure(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, proposal: StructureProposal): Promise<Made> {
  const live = new Set((await readItems(tx, projectId)).filter((i) => i.live).map(contentsKey))
  let placed = 0
  const folders: ArrangeContentsBody['folders'] = []
  for (const folder of proposal.folders) {
    const entries = folder.entries.filter((e) => live.has(contentsKey(e))).map(({ kind, id }) => ({ kind, id }))
    const specs: ArrangeContentsBody['folders'][number]['specs'] = []
    for (const spec of folder.specs) {
      const there = await specNamed(tx, projectId, spec.title)
      if (there) entries.push({ kind: 'spec', id: there.id })
      else specs.push({ name: spec.title, type: spec.type, ...(spec.flow ? { flow: spec.flow } : {}), ...(spec.about ? { description: spec.about } : {}) })
    }
    placed += entries.length
    folders.push({ parent: folder.parent, name: folder.name, ...(folder.description ? { description: folder.description } : {}), entries, specs })
  }
  const specs: Made['specs'] = []
  const { foldersMade } = await arrangeProject(tx, ctx, actor, projectId, { to: null, folders }, async (wanted) => {
    const { spec, documents } = await createSpec(tx, ctx, actor, projectId, wanted)
    const kind = firstDocumentKind({ specType: wanted.type, flow: wanted.flow ?? null })
    specs.push({ id: spec.id, slug: spec.slug, title: spec.title, documentId: (documents.find((d) => d.kind === kind) ?? documents[0]!).id })
    return spec
  })
  return { folders: foldersMade, placed, specs }
}
