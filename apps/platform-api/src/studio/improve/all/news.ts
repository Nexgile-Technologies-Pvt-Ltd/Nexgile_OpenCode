/**
 * What of a look somebody hears at once (EVA-8, docs/agents/improve.md#messages): a critical finding that is new, came back or became critical, and any other
 * one that came back. It goes to whoever looks after the finding, to whoever wants to hear of all agents, and to the chats of the unit. A message has the names of the
 * agent and the project, what kind of mistake it is and how often it happened: the sentence of a finding comes out of cases, so it stays on its page.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import type { Notifier } from '../../../notifications/notify.ts'
import { reaches } from '../../access/store.ts'
import { whoHears } from '../../registry/store.ts'
import type { FindingNews, TellNews } from '../findings.ts'
import { keeperOf, titleIn, titleLine } from '../findings-store.ts'
import { textList } from '../../lists.ts'
import { tellChats } from './chats.ts'
import { expectDigests } from './digest-store.ts'

export interface NewsEnv {
  notifier: Pick<Notifier, 'notify'>
  /** `studio.enabled` and `studio.gaps.qua` for the organisation. */
  enabled: (orgId: string) => boolean
}

interface Keeper {
  id: string
  /** Null: nobody was asked to look after it, and whoever made the project is gone. */
  keeper: string | null
  title: string | null
  runs: number
}
/** Who looks after each of them, if they are still there and see the project. */
const keepersOf = (tx: OrgTx, mainId: string, ids: readonly string[]): Promise<Keeper[]> =>
  tx.named('studio.findings.keepers')<Keeper>`
    select one.id, m.user_id as keeper, one.title, one.runs from (
      select f.id, f.org_id, ${keeperOf(tx)} as keeper,
        (select ${titleLine(tx)} from studio_files a where a.org_id = f.org_id and a.project_id = f.project_id and a.path = 'agents/' || f.agent || '.yaml' and a.to_version is null) as title,
        (select coalesce(sum(n.runs), 0)::int from studio_finding_runs n where n.org_id = f.org_id and n.project_id = f.project_id and n.runtime_id = f.runtime_id and n.area = f.area and n.agent = f.agent
          and n.day >= (f.first_at at time zone 'UTC')::date) as runs
      from studio_findings f join studio_projects p on p.org_id = f.org_id and p.id = f.project_id where f.org_id = ${tx.orgId} and f.id::text = any(${textList(tx, ids)})) one
    left join memberships m on m.org_id = one.org_id and m.user_id = one.keeper and (m.ends_at is null or m.ends_at > now()) and ${reaches(tx, mainId, 'look')}`

/** Those who want to hear of all agents that they see. */
async function whoWantsAll(tx: OrgTx, mainId: string): Promise<string[]> {
  return (await tx.named('studio.findings.want_all')<{ id: string }>`
    select c.user_id as id from studio_finding_choices c join memberships m on m.org_id = c.org_id and m.user_id = c.user_id and (m.ends_at is null or m.ends_at > now()) and ${reaches(tx, mainId, 'look')}
    where c.org_id = ${tx.orgId} and c.of_all order by c.user_id`).map(({ id }) => id)
}

/** The worst, and of these the one that happened most often, stands for the others. */
const first = (news: readonly FindingNews[]): FindingNews => news.reduce((a, b) => (b.cases > a.cases ? b : a))

/** One message for each agent and each person, however many findings of it are new. */
export const newsTeller = ({ notifier, enabled }: NewsEnv): TellNews => async (tx, place, news, at) => {
  if (!enabled(tx.orgId)) return
  await forNobody(tx, async () => {
    const [project] = await tx.named('studio.findings.project')<{ title: string; mainId: string }>`
      select title, coalesce(branch_of, id) as "mainId" from studio_projects where org_id = ${tx.orgId} and id = ${place.projectId} and deleted_at is null`
    if (!project) return
    await expectDigests(tx, project.mainId, at)
    if (news.length === 0) return
    const keepers = new Map((await keepersOf(tx, project.mainId, news.map(({ id }) => id))).map((one) => [one.id, one]))
    const all = await whoWantsAll(tx, project.mainId)
    let managers: string[] | null = null
    for (const some of Map.groupBy(news, ({ what, agent }) => `${what} ${agent}`).values()) {
      const { what, agent } = some[0]!
      const heard = new Map<string, FindingNews[]>()
      const hears = (person: string, one: FindingNews): void => {
        const had = heard.get(person)
        if (!had) heard.set(person, [one])
        else if (!had.includes(one)) had.push(one)
      }
      for (const one of some) {
        const keeper = keepers.get(one.id)?.keeper
        if (keeper) hears(keeper, one)
        // nobody looks after it: whoever manages the project does something about that
        else for (const id of (managers ??= (await whoHears(tx, { projects: [project.mainId], outside: 0 })).map((one) => one.id))) hears(id, one)
        for (const id of all) hears(id, one)
      }
      const payload = (those: readonly FindingNews[]) => {
        const { id, severity, kind, cases, isBack } = first(those)
        const { title, runs } = keepers.get(id) ?? { title: null, runs: 0 }
        return {
          projectId: place.projectId, name: project.title.slice(0, 200), findingId: id, agent: (titleIn(title) ?? agent)?.slice(0, 200) ?? null, severity, kind, cases, runs: runs >= cases ? runs : null, more: those.length - 1, isBack,
        }
      }
      // people who hear of the same findings hear the same
      for (const people of Map.groupBy(heard, ([, those]) => those.map(({ id }) => id).join(' ')).values()) {
        const those = people[0]![1]
        await notifier.notify(tx, {
          type: `studio.finding.${what}`, orgId: tx.orgId, recipients: people.map(([id]) => id), actorId: null, dedupeKey: `studio:finding:${what}:${first(those).id}:${at.getTime()}`, payload: payload(those),
        })
      }
      await tellChats(tx, { what, projectId: project.mainId, key: `${first(some).id}:${at.getTime()}`, payload: { what, ...payload(some) }, at })
    }
  })
}
