/** With which rules somebody tries a text (SAF-2): a version of the organisation, or its draft, and what the package of a project adds. */
import type { OrganizationRules } from '@nexgile/agent-spec/content-rules'
import { type PackageContentRules, PackageContentRulesSchema } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import type { StudioRuleTried, StudioRuleTry, StudioWhichRules } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { openProject } from '../projects/service.ts'
import { readFiles } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { holdsOf, refuseStep } from './env.ts'
import * as db from './store.ts'

export interface OrganizationRulesToTry {
  /** What the page says of them. */
  shown: StudioRuleTried['rules']
  rules: OrganizationRules | null
}

export async function organizationRules(env: Pick<ReleaseEnv, 'decryptForOrg'>, tx: OrgTx, which: StudioWhichRules): Promise<OrganizationRulesToTry> {
  const row = which === 'draft' ? await db.openVersion(tx) : which === 'newest' ? await db.newestSigned(tx) : await db.findVersion(tx, which)
  if (row) return { shown: { number: row.number, state: row.state === 'signed' ? 'signed' : 'draft' }, rules: await holdsOf(env, tx, row) }
  if (which === 'newest') return { shown: null, rules: null }
  if (which === 'draft') throw refuseStep('changed', 'Nobody is writing a new version any more: somebody signed it, or threw it away. Look at the rules again.', { draft: null })
  throw new ApiError('not_found', 'There is no such version of the rules.')
}

const HEAD = 'agent-package.yaml'
export interface HeadOfProject {
  version: number
  content: string | null
}

export async function headOfProject(tx: OrgTx, projectId: string): Promise<HeadOfProject> {
  const { version } = await openProject(tx, projectId)
  const [file] = await readFiles(tx, projectId, version, [HEAD])
  return { version, content: file?.content ?? null }
}

/** What the package says under `content_rules`. It is read outside of a transaction. `unsaved`: what a person has on their page instead of what the project says. */
export async function rulesOfHead({ content }: HeadOfProject, unsaved?: StudioRuleTry['unsaved']): Promise<PackageContentRules | null> {
  if (content === null) return null
  const [head] = await packageReading().values([{ path: HEAD, content }])
  const written = head && typeof head === 'object' ? (head as { content_rules?: unknown }).content_rules : undefined
  if (head && (written === undefined || written === null)) return unsaved ? withUnsaved({}, unsaved) : null
  const read = PackageContentRulesSchema.safeParse(written)
  if (head && read.success) return unsaved ? withUnsaved(read.data, unsaved) : read.data
  // to try a text without them would show less than a run does
  throw new ApiError('conflict', `The content rules in "${HEAD}" of this project cannot be read. Open the project and repair the file first.`, { details: { reason: 'package_rules' } })
}

function withUnsaved(saved: PackageContentRules, { only_topics, sense }: NonNullable<StudioRuleTry['unsaved']>): PackageContentRules | null {
  const { only_topics: _, sense: __, ...others } = saved
  const now = { ...others, ...(only_topics != null && { only_topics }), ...(sense != null && { sense }) }
  if (Object.keys(now).length === 0) return null
  const read = PackageContentRulesSchema.safeParse(now)
  if (read.success) return read.data
  const [first] = read.error.issues
  throw new ApiError('validation_failed', `These rules cannot be read: ${first!.path.join('.')} ${first!.message}`)
}
