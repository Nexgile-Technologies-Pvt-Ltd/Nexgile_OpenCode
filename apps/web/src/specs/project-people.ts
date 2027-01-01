/**
 * The people of a project, for the lists of its work items: everybody with a role in it (names, the assignee filter), and
 * who can be given an item, as the server counts it: Editors and above, also those with a role on a part of the project
 * (SGN-7), and the organisation's Owners and Admins, who act as Admin of every project. Whoever deleted their account is named
 * where they are, and is given nothing.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { leadsSpecs, type Member, type SpecProjectDetail, type SpecProjectMember, type SpecProjectPartPerson } from '@nexgile/platform-client'
import { peopleAsKnown } from './areas/model'
import { allMembers } from './every-page'
import { changesPeople, useChoicesRound } from './hooks/use-choices'
import { useAnsweredAgain } from './hooks/use-comes-back'
import { useListNotRead } from './hooks/use-list-not-read'
import { specsCache, type SpecsClient } from './hooks/useSpecsProject'
import { ListStore } from './list-store'
import { loadOrgPeople, readOrgPeople } from './org-people'
import { byPersonName, namesToldApart, peopleToChoose } from './people-order'
import { roleThatCounts, WORK_ITEM_EDITORS } from './permissions'
import { specsProblem } from './specs-errors'

/** 100 a page: SPC-01 allows 500 members in a project. */
const PAGES_MAX = 5

export interface ProjectPerson {
  userId: string
  displayName: string | null
  /** Only with a role on a part of the project (SGN-7): they can be given the items of that part. */
  onPart?: true
}

export interface ProjectPeople {
  people: readonly ProjectPerson[]
  /** Those of `people` who can be given a work item. */
  assignees: readonly ProjectPerson[]
  /** The lists were read, so an empty one means nobody. */
  isRead?: true
  /** Not everybody could be read. */
  isPart?: true
  /** ... because the server was out of reach: they are read once it answers. */
  isUnanswered?: true
  /** Those of one name, for a page that knows them by id and name (`use-told-apart.ts`). */
  apart?: ReadonlyMap<string, { name: string; told: string }>
}

const NOBODY: ProjectPeople = { people: [], assignees: [] }
const plain = ({ userId, displayName }: ProjectPerson): ProjectPerson => ({ userId, displayName })

/** The members, and the people with a role on a part, who may edit work items. A guest never may. */
export function editorsOf(page: { items: readonly SpecProjectMember[]; parts?: readonly SpecProjectPartPerson[] }): ProjectPerson[] {
  return [
    ...page.items.filter((m) => WORK_ITEM_EDITORS.includes(roleThatCounts(m))).map(plain),
    ...(page.parts ?? []).filter((p) => !p.accountDeleted && WORK_ITEM_EDITORS.includes(p.role)).map((p) => ({ ...plain(p), onPart: true as const })),
  ]
}

/** `known`, with the organisation's Owners and Admins who are not among them. By name. */
export function withOrgAdmins(known: readonly ProjectPerson[], people: ReadonlyArray<Pick<Member, 'userId' | 'displayName' | 'role' | 'worksIn'>>): ProjectPerson[] {
  const ids = new Set(known.map((p) => p.userId))
  const admins = people.filter((p) => leadsSpecs(p) && !ids.has(p.userId))
  return [...known, ...admins.map(plain)].sort(byPersonName)
}

/** Whoever manages the project: its Owners and Admins, then those of the organisation, each once. */
export function managersOf(members: readonly SpecProjectMember[], people: ReadonlyArray<Pick<Member, 'userId' | 'displayName' | 'role' | 'worksIn' | 'accountDeleted'>>): ProjectPerson[] {
  const admins = members.filter((m) => ['owner', 'admin'].includes(roleThatCounts(m))).map(plain).sort(byPersonName)
  return [...admins, ...withOrgAdmins([], people.filter((p) => !p.accountDeleted)).filter((one) => !admins.some((other) => other.userId === one.userId))]
}

/** Without those who only have a role on a part of the project: what is chosen for all of its items cannot name them. */
export const ofWholeProject = (people: readonly ProjectPerson[]): ProjectPerson[] => people.filter((p) => !p.onPart)

export type OfProject = Pick<SpecProjectDetail, 'id' | 'guest'>

export async function loadPeopleOfProject(client: Pick<SpecsClient, 'call'>, orgId: string, { id: projectId, guest }: OfProject): Promise<ProjectPeople> {
  // a guest of the project (SGN-10) does not see who is in the organisation, so nothing asks for it: the project's own people then
  let isPart = false
  let isUnanswered = false
  const noteFailure = (error: unknown) => {
    isPart = true
    isUnanswered ||= specsProblem(error).unanswered === true
  }
  const orgPeople = guest ? Promise.resolve([]) : readOrgPeople(client, orgId).then((answer) => answer.people, (error: unknown) => {
    noteFailure(error)
    return []
  })
  const people: ReturnType<typeof peopleAsKnown> = []
  const editors: ProjectPerson[] = []
  let cursor: string | undefined
  try {
    for (let page = 0; page < PAGES_MAX; page++) {
      const answer = await client.call('specs.members.list', { params: { orgId, projectId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
      people.push(...peopleAsKnown(answer))
      editors.push(...editorsOf(answer))
      if (!answer.nextCursor || answer.nextCursor === cursor) break
      cursor = answer.nextCursor
    }
  } catch (error) {
    // the choices stay as read; an item still shows its own assignee
    noteFailure(error)
  }
  const all = await orgPeople
  // two of one name are told apart by what they are in the project, and the same in both lists
  const everybody = [...all, ...people]
  const told = namesToldApart([...people, ...all])
  const apart = new Map(everybody.flatMap(({ userId, displayName }) => (told.has(userId) && displayName ? [[userId, { name: displayName, told: told.get(userId)! }] as const] : [])))
  const named = (list: readonly ProjectPerson[]) => list.map((p) => (told.has(p.userId) ? { ...p, displayName: told.get(p.userId)! } : p))
  return { people: named(withOrgAdmins(people.map(plain), all)), assignees: named(withOrgAdmins(editors, all.filter((p) => !p.accountDeleted))), ...(isPart ? { isPart } : {}), ...(isUnanswered ? { isUnanswered } : {}), ...(apart.size > 0 ? { apart } : {}) }
}

/** So many of them are named to somebody who has to ask one. */
export const MANAGERS_NAMED = 3

/** Their names, for somebody who has to ask one of them; none while they are not read. */
export function useManagerNames(client: SpecsClient, orgId: string, { id: projectId, guest }: OfProject): readonly string[] {
  const [names, setNames] = useState<readonly string[]>([])
  useEffect(() => {
    let live = true
    const members = allMembers(client, { orgId, projectId }).catch(() => [])
    const people = guest ? Promise.resolve([]) : loadOrgPeople(client, orgId).then((answer) => answer.people, () => [])
    void Promise.all([members, people]).then(([inProject, inOrg]) => {
      if (live) setNames(managersOf(inProject, inOrg).flatMap((one) => one.displayName ?? []))
    })
    return () => {
      live = false
    }
  }, [client, orgId, projectId, guest])
  return names
}

const SERVER_AWAY = { unanswered: true }

export function useProjectPeople(client: SpecsClient, orgId: string, { id, guest }: OfProject): ProjectPeople {
  const [read, setRead] = useState<{ id: string; value: ProjectPeople }>({ id, value: NOBODY })
  const round = useChoicesRound(orgId, id, changesPeople)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let live = true
    void loadPeopleOfProject(client, orgId, { id, guest }).then((people) => {
      // read again, a list that lacks somebody takes nobody out of the one that stands there
      if (live) setRead((now) => (people.isPart && now.id === id && now.value.isRead && !now.value.isPart ? now : { id, value: { ...people, isRead: true } }))
    })
    return () => {
      live = false
    }
  }, [client, orgId, id, guest, round, tries])
  const value = read.id === id ? read.value : NOBODY
  useAnsweredAgain(value.isUnanswered ? SERVER_AWAY : null, useCallback(() => setTries((n) => n + 1), []))
  return value
}

const NO_MEMBERS: readonly SpecProjectMember[] = []

/** One list for all that offer the people of a project: the page, and the window it opens. */
export const membersStore = (client: Pick<SpecsClient, 'call'>, orgId: string, projectId: string): ListStore<SpecProjectMember> =>
  specsCache.get(`members:${orgId}:${projectId}`, () => new ListStore<SpecProjectMember>(
    (cursor) => client.call('specs.members.list', { params: { orgId, projectId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } }),
    PAGES_MAX,
  ))

/**
 * Everybody with a role in the project by name, for a list to choose from: each page of them, and again when somebody comes, leaves or gets
 * another role. What was read before stays when it cannot be read now; a form says in the place of the choice when nobody could be read
 * (`PeopleNotRead`), which is not "nobody is there".
 */
export function useProjectMembers(client: Pick<SpecsClient, 'call'>, orgId: string, projectId: string): readonly SpecProjectMember[] {
  const store = useMemo(() => membersStore(client, orgId, projectId), [client, orgId, projectId])
  const { items } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const round = useChoicesRound(orgId, projectId, changesPeople)
  useEffect(() => {
    void store.start()
  }, [store, round])
  useListNotRead(store, 'people')
  return useMemo(() => peopleToChoose(items), [items])
}
