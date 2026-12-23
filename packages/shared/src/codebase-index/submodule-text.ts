/**
 * What an agent is told of a repository's submodules (RPO-11), in English: which of them are not read and why, and whose
 * files the read ones are. Said by the tools `get_code_index_status` and `get_code_coverage`, and in the instructions of the
 * agent's chats and jobs, so that no agent takes a folder that is empty here for an empty part of the system.
 *
 * Folders and names come from the repository: `span` writes them as data. Browser-safe.
 */
import { SUBMODULE_LIMITS, type Submodule, type SubmoduleState } from './git-pointers.ts'

/** Submodules named in one text; the rest are counted. */
export const SUBMODULES_NAMED = 20

const REASONS: Record<Exclude<SubmoduleState, 'read'>, string> = {
  not_connected: 'not connected to the project',
  other_host: 'on another Git host',
  refused: 'its address is none that is followed',
  no_address: '.gitmodules does not say which repository it is',
  too_deep: `a submodule more than ${SUBMODULE_LIMITS.depth} levels down`,
  commit_missing: 'its repository does not have the pinned commit any more',
  unavailable: 'its repository could not be read this time',
}

/** `owner/name`, with the host when it is another one than the parent's. */
export const submoduleRepository = (s: Pick<Submodule, 'repository' | 'host'>): string | null => (s.repository && s.host ? `${s.host}/${s.repository}` : s.repository)

const named = (items: string[]) => items.slice(0, SUBMODULES_NAMED).join(', ') + (items.length > SUBMODULES_NAMED ? ` and ${items.length - SUBMODULES_NAMED} more` : '')

/** The sentences about `submodules`; empty for none. */
export function submodulesText(submodules: readonly Submodule[], span: (text: string) => string): string {
  const of = (s: Submodule) => {
    const repository = submoduleRepository(s)
    return repository ? `${span(repository)}, ` : ''
  }
  const unread = submodules.flatMap(s => (s.state === 'read' ? [] : [`${span(s.path)} (${of(s)}${REASONS[s.state]})`]))
  const read = submodules.flatMap(s => (s.state === 'read' ? [`${span(s.path)}${s.repository ? ` (${span(submoduleRepository(s)!)})` : ''}`] : []))
  const out: string[] = []
  if (unread.length > 0) {
    out.push(
      unread.length === 1
        ? `1 submodule is not read: ${unread[0]}. That folder is not empty in the product: its code is in another repository.`
        : `${unread.length} submodules are not read: ${named(unread)}. Those folders are not empty in the product: their code is in other repositories.`,
      'Never call such a folder empty or guess what is in it; say that it was not read, and why.',
    )
    if (submodules.some(s => s.state === 'not_connected')) out.push("An admin of the project connects a repository in the project's settings, under Repositories.")
  }
  if (read.length > 0) out.push(`Submodules that are read: ${named(read)}. Their files belong to those repositories: name the repository, and the path in it, when you cite or link one.`)
  return out.join(' ')
}
