/** KNW-2: a place's tree through the routes, for the tests of pages inside pages. The people are those of the private areas' world. */
import type { KnowledgeTreeLevel, KnowledgeTreePage, KnowledgeTreeRef } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { privateWorld, type PrivateWorld, type Who } from '../../../specs/private-areas/__tests__/world.ts'

export type Ref = KnowledgeTreeRef | null

export interface TreeWorld extends PrivateWorld {
  tree(placeId: string, path?: string): string
  level(who: Who, inFolder?: string | null, placeId?: string, query?: string): Promise<KnowledgeTreeLevel>
  /** The names of a level, with what is below each in brackets. */
  names(inFolder?: string | null, who?: Who, placeId?: string): Promise<string[]>
  page(name: string, under?: Ref, more?: { after?: Ref; markdown?: string; who?: Who; placeId?: string }): Promise<KnowledgeTreePage>
  folder(name: string, parentId?: string | null, placeId?: string, who?: Who): Promise<string>
  move(item: Exclude<Ref, null>, under: Ref, after?: Ref, who?: Who, placeId?: string): Promise<{ status: number; body: { item: KnowledgeTreeLevel['items'][number]; folderId: string | null }; code: string; reason: string }>
  /** The folder of a page that has others below it. */
  folderOf(fileId: string): Promise<string | null>
  call(who: Who, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): ReturnType<PrivateWorld['app']['call']>
  /** What must hold whatever happened: a folder's page is a live note in that folder, nothing hangs in the air, and nothing goes past five levels. */
  broken(): Promise<string[]>
}

export async function treeWorld(o: Parameters<typeof privateWorld>[0] = {}): Promise<TreeWorld> {
  const p = await privateWorld(o)
  const person = (who: Who): Person => p.P[who]
  const tree = (placeId: string, path = '') => p.org(`/knowledge-places/${placeId}/tree${path}`)
  const call: TreeWorld['call'] = (who, method, path, body) => p.app.call(person(who), method, path, body as object | undefined)
  const level: TreeWorld['level'] = async (who, inFolder = null, placeId = p.project.id, query = '') => {
    const res = await call(who, 'GET', tree(placeId, `?limit=200${inFolder ? `&in=${inFolder}` : ''}${query}`))
    if (res.status !== 200) throw new Error(`level: ${res.status} ${res.text}`)
    return res.body as KnowledgeTreeLevel
  }
  return {
    ...p,
    tree,
    call,
    level,
    names: async (inFolder = null, who = 'pia', placeId = p.project.id) => (await level(who, inFolder, placeId)).items.map((i) => (i.below > 0 ? `${i.name} (${i.below})` : i.name)),
    async page(name, under = null, { after, markdown = `About ${name}`, who = 'pia', placeId = p.project.id } = {}) {
      const res = await call(who, 'POST', tree(placeId, '/pages'), { name, markdown, under, ...(after === undefined ? {} : { after }) })
      if (res.status !== 201) throw new Error(`page ${name}: ${res.status} ${res.text}`)
      return res.body as KnowledgeTreePage
    },
    async folder(name, parentId = null, placeId = p.project.id, who = 'pia') {
      const res = await call(who, 'POST', placeId === 'org' ? p.org('/knowledge-folders') : p.of(placeId, '/knowledge-folders'), { name, parentId })
      if (res.status !== 201) throw new Error(`folder ${name}: ${res.status} ${res.text}`)
      return (res.body as { folder: { id: string } }).folder.id
    },
    async move(item, under, after, who = 'pia', placeId = p.project.id) {
      const res = await call(who, 'POST', tree(placeId, '/moves'), { item, under, ...(after === undefined ? {} : { after }) })
      const error = (res.body as { error?: { code: string; details?: { reason?: string } } } | null)?.error
      return { status: res.status, body: res.body as Awaited<ReturnType<TreeWorld['move']>>['body'], code: error?.code ?? '', reason: error?.details?.reason ?? '' }
    },
    async folderOf(fileId) {
      const [row] = (await p.w.t.admin`select id from knowledge_folders where page_id = ${fileId}`) as Array<{ id: string }>
      return row?.id ?? null
    },
    async broken() {
      const rows = (await p.w.t.admin`
        with recursive down as (
          select id, id as top, 1 as level from knowledge_folders where parent_id is null
          union all
          select k.id, d.top, d.level + 1 from down d join knowledge_folders k on k.parent_id = d.id where d.level < 20
        )
        select 'page elsewhere: ' || k.name as problem from knowledge_folders k left join knowledge_files f on f.id = k.page_id
          where k.page_id is not null and (f.folder_id is distinct from k.id or f.status = 'deleted' or f.kind <> 'note' or f.project_id is distinct from k.project_id)
        union all select 'in a ring: ' || k.name from knowledge_folders k where not exists (select 1 from down d where d.id = k.id)
        union all select 'too deep: ' || k.name from down d join knowledge_folders k on k.id = d.id where d.level > 5
          or (d.level = 5 and k.page_id is not null and exists (select 1 from knowledge_files f where f.folder_id = k.id and f.id <> k.page_id and f.status <> 'deleted'))
        union all select 'other place: ' || f.name from knowledge_files f join knowledge_folders k on k.id = f.folder_id where f.project_id is distinct from k.project_id`) as Array<{ problem: string }>
      return rows.map((r) => r.problem)
    },
  }
}
