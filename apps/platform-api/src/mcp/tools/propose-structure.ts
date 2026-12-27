/**
 * `propose_structure` (DOC-7): how the specification of the chat's project is divided, as one card the person creates at once: folders
 * in folders, the specs and documents that go into each, and specs that are planned in them (docs/specs/spec-folders.md).
 *
 * - Folders are named by their path. One that is there is used; a folder above it that the call does not name is made too.
 * - Each spec and document goes into one folder. One that is in that folder already is left out, so it keeps its place there.
 * - A planned spec with the title of one that is there is refused, naming it: the agent then puts that one in the folder, or suggests its
 *   change there. A second spec about the same thing is what the folders are to prevent.
 * - Nothing is taken out or deleted, and what the call does not name stays where it is.
 *
 * Only from an Ask the agent answer, for a person who may edit the project's specs. Kill switch `specs.folders`.
 */
import { SPEC_CONTENTS_LIMITS, type AgentChatStructureFolder } from '@nexgile/platform-client'
import { SPEC_NAME_REGEX } from '@nexgile/spec-model/grammar'
import { slugifySpecName } from '@nexgile/spec-model/spec-names'
import { FOLDERS_FLAG } from '../../specs/folders/service.ts'
import { knownPath, specNamed, structureTree } from '../../specs/folders/for-agent.ts'
import { readFolders, readItems } from '../../specs/folders/store.ts'
import { hasLetterOrDigit } from '../../specs/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { findSpec } from './lookup.ts'
import { checkRight, notInProject, propose, turnPlace } from './propose.ts'
import { folderToolsOn } from './read-spec-index.ts'

export const STRUCTURE_OFF = 'The folders of the specification are turned off for now in this organisation: describe the structure in your answer instead.'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const proposeStructureTool = defineSpecsTool('propose_structure', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'propose_structure')
  const { projectId } = place
  if (!folderToolsOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', STRUCTURE_OFF, { flag: FOLDERS_FLAG })
  let said = ''
  return propose(
    deps,
    ctx,
    'propose_structure',
    place,
    async (tx) => {
      await checkRight(deps, tx, ctx, 'document.edit', { projectId })
      if (input.folders.some((f) => f.specs?.length)) await checkRight(deps, tx, ctx, 'spec.create', { projectId })
      const [there, items] = [await readFolders(tx, projectId), (await readItems(tx, projectId)).filter((i) => i.live)]
      const tree = structureTree(input.folders)
      if (tree.length > SPEC_CONTENTS_LIMITS.arrangeFolders) throw new McpToolFailure('invalid_input', `folders: one proposal makes at most ${SPEC_CONTENTS_LIMITS.arrangeFolders} folders, with those above them; this has ${tree.length}. Propose the upper levels first.`)
      /** Where each part of the call goes, by its id, to refuse a second place. */
      const placed = new Map<string, string>()
      const planned = new Map<string, string>()
      let inPlace = 0
      const words = (path: readonly string[]) => path.join(' / ')

      const partNamed = async (ref: string, path: readonly string[]) => {
        const spec = await findSpec(tx, projectId, ref)
        if (spec) return { kind: 'spec' as const, id: spec.id, title: spec.title }
        const document = UUID.test(ref) ? items.find((i) => i.kind === 'document' && i.id === ref.toLowerCase()) : undefined
        if (document) return { kind: 'document' as const, id: document.id, title: document.title }
        if (UUID.test(ref)) {
          const rows = await tx.named('mcp.propose_structure.other')<{ kind: string; slug: string | null }>`
            select d.kind, s.slug from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
            where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = ${ref} and d.deleted_at is null`
          if (rows[0]?.slug) throw new McpToolFailure('invalid_input', `folders "${words(path)}": ${ref} is a document of the spec ${rows[0].slug}, and a spec goes into a folder as a whole: name ${rows[0].slug}.`)
          if (rows[0]) throw new McpToolFailure('invalid_input', `folders "${words(path)}": ${ref} is a ${rows[0].kind} document, which has a place of its own in the product. Only specs and product, steering and system design documents go into folders.`)
        }
        throw notInProject(`folders "${words(path)}": the spec or document ${ref}`)
      }

      const folders: AgentChatStructureFolder[] = []
      for (const node of tree) {
        const known = knownPath(there, node.path)
        const entries: AgentChatStructureFolder['entries'] = []
        const specs: AgentChatStructureFolder['specs'] = []
        for (const given of node.given) {
          for (const ref of given.parts ?? []) {
            const part = await partNamed(ref, node.path)
            const before = placed.get(part.id)
            if (before !== undefined && before !== words(node.path)) throw new McpToolFailure('invalid_input', `folders "${words(node.path)}": "${part.title}" goes into "${before}" already. A spec or document is in one folder: choose the one where people look for it.`)
            if (before !== undefined) continue
            placed.set(part.id, words(node.path))
            if (known.folderId !== null && items.some((i) => i.kind === part.kind && i.id === part.id && i.folderId === known.folderId)) {
              inPlace++
              continue
            }
            entries.push(part)
          }
          for (const spec of given.specs ?? []) {
            const slug = slugifySpecName(spec.title)
            const latin = SPEC_NAME_REGEX.test(slug)
            if (!latin && !hasLetterOrDigit(spec.title)) throw new McpToolFailure('invalid_input', `folders "${words(node.path)}": the spec "${spec.title}" needs a title with letters or digits.`)
            const same = (await specNamed(tx, projectId, spec.title))?.slug
            if (same) throw new McpToolFailure('invalid_input', `folders "${words(node.path)}": the project has the spec ${same} already. Put it in the folder (parts: ["${same}"]) in place of planning it again; what it lacks you suggest in it.`)
            const key = latin ? slug : spec.title.trim()
            const before = planned.get(key)
            if (before !== undefined) throw new McpToolFailure('invalid_input', `folders "${words(node.path)}": "${spec.title}" is planned in "${before}" already. Plan each spec once.`)
            planned.set(key, words(node.path))
            const type = spec.type ?? 'feature'
            specs.push({ title: spec.title, type, flow: type === 'bugfix' ? null : (spec.flow ?? null), about: spec.about || null })
          }
        }
        if (planned.size > SPEC_CONTENTS_LIMITS.arrangeSpecs) throw new McpToolFailure('invalid_input', `folders: one proposal plans at most ${SPEC_CONTENTS_LIMITS.arrangeSpecs} new specs. Propose the rest in a second one.`)
        folders.push({ parent: node.parent, name: known.names.at(-1)!, description: node.given.map((g) => g.description).find(Boolean) ?? null, there: known.folderId !== null, entries, specs })
      }
      const made = folders.filter((f) => !f.there).length
      if (there.length + made > SPEC_CONTENTS_LIMITS.folders) throw new McpToolFailure('invalid_input', `folders: a project has at most ${SPEC_CONTENTS_LIMITS.folders} folders; it has ${there.length} and this makes ${made} more.`)
      if (made === 0 && folders.every((f) => f.entries.length === 0 && f.specs.length === 0)) throw new McpToolFailure('invalid_input', 'folders: all of this is so already; nothing would change.')
      const left = items.filter((i) => i.folderId === null && !placed.has(i.id))
      said = [
        inPlace > 0 ? ` ${inPlace} of the parts ${inPlace === 1 ? 'is' : 'are'} in ${inPlace === 1 ? 'its' : 'their'} folder already and keep${inPlace === 1 ? 's its' : ' their'} place.` : '',
        left.length > 0 ? ` In no folder still: ${left.slice(0, 20).map((i) => `"${i.title}"`).join(', ')}${left.length > 20 ? ` and ${left.length - 20} more` : ''}. Say so in your answer, or propose again with a folder for ${left.length === 1 ? 'it' : 'them'}.` : '',
      ].join('')
      return { kind: 'structure', summary: input.summary, folders }
    },
    async () => said,
  )
})
