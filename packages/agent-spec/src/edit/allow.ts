/** The policy that a new step or a new tool needs: what no policy allows, the gateway refuses. */
import { lookAt } from '../files/look.ts'
import type { PackageFiles } from '../files/read.ts'
import { canEverAllow, policyHeads, rolesIn, type PolicyHead, type PolicyPrincipal } from '../policy/heads.ts'
import { filePath, partOfPath } from '../schema/package.ts'
import { EditError } from './problem.ts'
import { isFields } from './raw.ts'
import type { NewValues } from './things.ts'

export interface Who {
  /** `roles`: whoever has it. An agent that works for a person does only what that person may do too. */
  part: 'agents' | 'workflows' | 'roles'
  id: string
}
/**
 * `nobody`: no policy is about it, so it is refused. `forbidden`: a policy forbids it always. `unknown`: a file with policies cannot be
 * read, so nobody knows. `allowed`: a policy can allow it. Its conditions decide in each call.
 */
export type Right = 'allowed' | 'nobody' | 'forbidden' | 'unknown'

const TYPE = { agents: 'Agent', workflows: 'Workflow' } as const
const principalOf = ({ part, id }: Who): PolicyPrincipal => (part === 'roles' ? { type: 'Person', id: null, roles: [id] } : { type: TYPE[part], id })
const policyFiles = (files: PackageFiles) => [...files.keys()].filter((file) => partOfPath(file)?.part === 'policies').sort()

export function rightOf(files: PackageFiles, who: Who, id: string): Right {
  const heads: PolicyHead[] = []
  for (const file of policyFiles(files)) {
    const text = lookAt(files, file)?.value
    const read = typeof text === 'string' ? policyHeads(text) : null
    if (!read?.ok) return 'unknown'
    // "when principal in Role::…": a condition that names other roles only allows nothing for this one
    const isAboutOthers = ({ effect, hasConditions, offset, end }: PolicyHead) => {
      if (who.part !== 'roles' || effect !== 'permit' || !hasConditions) return false
      const roles = rolesIn((text as string).slice(offset, end))
      return roles.length > 0 && !roles.includes(who.id)
    }
    heads.push(...read.policies.filter((head) => !isAboutOthers(head)))
  }
  const { isRefused, forbiddenBy } = canEverAllow(heads, principalOf(who), id)
  return forbiddenBy !== null ? 'forbidden' : isRefused ? 'nobody' : 'allowed'
}

/** The title of a thing for a line of comment, where a new line would begin the policy. */
function titleIn(files: PackageFiles, file: string, id: string): string {
  const value = lookAt(files, file)?.value
  const title = isFields(value) && typeof value.title === 'string' ? value.title.replace(/\s+/g, ' ').trim() : ''
  return title || id
}

/** Allows one action or read, for each input and without a condition. It goes to the policies that are there, behind the last one. */
export function allow(files: PackageFiles, who: Who, id: string): NewValues {
  const right = rightOf(files, who, id)
  if (right === 'allowed') return new Map()
  const kind = files.has(filePath('actions', id)) ? 'actions' : 'reads'
  const own = who.part === 'roles' ? null : filePath(who.part, who.id)
  if (!files.has(filePath(kind, id)) || (own !== null && !files.has(own))) throw new EditError('not_there', `This package has no "${files.has(filePath(kind, id)) ? who.id : id}" any more.`)
  if (right === 'unknown') throw new EditError('unreadable', 'A file with policies has a mistake that has to be repaired first. It is not written over.')
  if (right === 'forbidden') throw new EditError('by_hand', `A policy forbids "${titleIn(files, filePath(kind, id), id)}" always. Change that policy first.`)
  const [only, ...others] = policyFiles(files)
  const file = only !== undefined && others.length === 0 ? only : filePath('policies', who.part === 'roles' ? id : who.id)
  const text = lookAt(files, file)?.value
  const before = typeof text === 'string' ? text.trimEnd() : ''
  const name = own === null ? `Whoever has the role "${who.id}"` : `"${titleIn(files, own, who.id)}"`
  const policy = `// ${name} may use "${titleIn(files, filePath(kind, id), id)}".
permit (
  principal ${who.part === 'roles' ? `in Role::"${who.id}"` : `== ${TYPE[who.part]}::"${who.id}"`},
  action == Action::"${id}",
  resource
);
`
  return new Map([[file, before === '' ? policy : `${before}\n\n${policy}`]])
}
