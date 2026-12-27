/**
 * DOC-7: a spec is on one card of an answer. A real model that was asked for a whole specification at once planned nine specs in its
 * structure (`propose_structure`) and proposed the same nine with their text (`propose_document`): with both created, the project had
 * each of them twice, once empty. So the card with the text keeps the spec, whichever of the two came first, and takes the folder that
 * the structure had planned for it when it names none.
 *
 * And a card can get its folder later: `propose_structure` takes the cards of the same answer as parts of its folders (`inFolders`).
 */
import type { AgentChatProposal } from '@nexgile/platform-client'
import { SPEC_NAME_REGEX } from '@nexgile/spec-model/grammar'
import { slugifySpecName } from '@nexgile/spec-model/spec-names'

type StructureFolders = Extract<AgentChatProposal, { kind: 'structure' }>['folders']

/** What two titles share when a project would have one spec for both: the address, or the words when they give none. */
export function specKey(title: string): string {
  const slug = slugifySpecName(title)
  return SPEC_NAME_REGEX.test(slug) ? slug : `= ${title.trim().toLowerCase()}`
}

/** Whether a folder is called as the one spec or document in it: it would be a second title to open, not a place where several parts stand. */
export const isFolderOfItself = (name: string, title: string): boolean => specKey(name) === specKey(title)

/** The names of a folder of a structure from the top. */
function pathOf(folders: StructureFolders, index: number | null): string[] {
  const folder = index === null ? undefined : folders[index]
  return folder ? [...pathOf(folders, folder.parent), folder.name] : []
}

/** The proposals of an answer with each new spec on one card. What the person created already stays as it is. */
export function eachSpecOnce(proposals: readonly AgentChatProposal[]): AgentChatProposal[] {
  const written = new Set(proposals.flatMap((p) => (p.kind === 'document' && p.documentType === 'spec' && !p.applied ? [specKey(p.title)] : [])))
  const planned = new Map<string, string[]>()
  const out = proposals.flatMap((p): AgentChatProposal[] => {
    if (p.kind !== 'structure' || p.applied) return [p]
    const folders = p.folders.map((folder, i) => ({
      ...folder,
      specs: folder.specs.filter((spec) => {
        const key = specKey(spec.title)
        if (!written.has(key)) return true
        planned.set(key, pathOf(p.folders, i))
        return false
      }),
    }))
    // a structure of these specs or of cards alone, in folders that are there, has nothing left to do
    return folders.some((f) => !f.there || f.entries.length > 0 || f.specs.length > 0) ? [{ ...p, folders }] : []
  })
  return out.map((p) => {
    const folder = p.kind === 'document' && p.documentType === 'spec' && !p.applied && !p.folder ? planned.get(specKey(p.title)) : undefined
    return folder && folder.length > 0 ? { ...p, folder } : p
  })
}

/** A card of a new spec, or of a product, steering or system design document, that is not created yet: these stand in the folders. */
export const isFolderCard = (p: AgentChatProposal): p is Extract<AgentChatProposal, { kind: 'document' }> => p.kind === 'document' && !p.applied && p.documentType !== 'note' && p.documentType !== 'feature'

/**
 * The proposals of an answer with the folder of each card that `folders` names, by the card's id. These cards change places among
 * themselves to stand in the order of `folders`: they are created in the order they are in, and each goes last into its folder.
 */
export function inFolders(proposals: readonly AgentChatProposal[], folders: ReadonlyMap<string, string[]>): AgentChatProposal[] {
  const named = [...folders].flatMap(([id, folder]) => proposals.filter((p) => p.id === id && isFolderCard(p)).map((p) => ({ ...p, folder }) as AgentChatProposal))
  const ids = new Set(named.map((p) => p.id))
  return proposals.map((p) => (ids.has(p.id) ? named.shift()! : p))
}
