/**
 * The pull request of a repair says which entries of other scanners it closes (SCN-3). The agent is asked to write it, and the platform makes sure: a part of its
 * own at the end of the text, which it alone writes and replaces. Whatever else stands there stays.
 */
import type { Db } from '@nexgile/db'
import type { RunPullRequests } from '../../handoff/pull-requests.ts'

const [START, END] = ['<!-- nexgile:closes -->', '<!-- /nexgile:closes -->']
const MOST = 60

export interface NamedEntry {
  source: string
  number: string | null
  url: string | null
}

/** Nothing of a scanner may become more than a word and a link: no markup, no line of its own, no mention of a person. */
const plain = (text: string): string => text.replace(/\s+/g, ' ').replace(/[\\`*_{}[\]()<>#+!|~@]/g, (sign) => (sign === '@' ? '@\u200b' : `\\${sign}`)).trim()
const link = (url: string): string => url.replace(/[()<>\s]/g, (sign) => encodeURIComponent(sign).replace(/[()]/g, (one) => (one === '(' ? '%28' : '%29')))

export function withEntries(body: string, entries: readonly NamedEntry[]): string {
  const at = body.indexOf(START)
  const end = body.indexOf(END)
  const rest = (at === -1 || end < at ? body : `${body.slice(0, at)}${body.slice(end + END.length)}`).trimEnd()
  if (entries.length === 0) return rest
  const lines = [...Map.groupBy(entries, ({ source }) => source)].map(([source, of]) => `- ${plain(source)}: ${of.slice(0, MOST).map(({ number, url }) => { const word = plain(number ?? 'entry'); return url ? `[${word}](${link(url)})` : word }).join(', ')}${of.length > MOST ? `, and ${of.length - MOST} more` : ''}`)
  return `${rest}${rest ? '\n\n' : ''}${START}\n**Closes these entries of other scanners:**\n\n${lines.join('\n')}\n${END}`
}

export interface NamesEnv {
  db: Db
  pullRequests: RunPullRequests
}

/** Answers whether the text was changed. */
export async function nameEntries(env: NamesEnv, orgId: string, repairId: string): Promise<boolean> {
  const about = await env.db.withOrg(
    orgId,
    async (tx) => {
      const [repair] = await tx.named('security.repair_to_name')<{ repositoryId: string; number: number }>`
        select repository_id as "repositoryId", pr_number as number from security_repairs where org_id = ${tx.orgId} and id = ${repairId} and pr_number is not null and ended_at is null`
      const repository = repair ? await env.pullRequests.repository(tx, repair.repositoryId) : null
      if (!repair || !repository) return null
      const entries = await tx.named('security.repair_entries')<NamedEntry>`
        select c.name as source, e.number, e.url from security_repair_findings l join security_source_entries e on e.org_id = l.org_id and e.finding_id = l.finding_id
          join security_source_projects p on p.org_id = e.org_id and p.id = e.project_id join security_sources c on c.org_id = p.org_id and c.id = p.source_id
        where l.org_id = ${tx.orgId} and l.repair_id = ${repairId} order by c.name, e.number, e.key limit 1000`
      return { number: repair.number, repository, entries }
    },
    { name: 'security.repair_to_name' },
  )
  if (!about || about.entries.length === 0) return false
  const { number, repository, entries } = about
  const body = (await env.pullRequests.read(orgId, repository, number))?.body
  if (body === undefined) return false
  const next = withEntries(body, entries)
  // a text that is full already stays as the agent wrote it
  if (next === body.trimEnd() || next.length > repository.maxBodyChars) return false
  await env.pullRequests.write(orgId, repository, number, next)
  return true
}
