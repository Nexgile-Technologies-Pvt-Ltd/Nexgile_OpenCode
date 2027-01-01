/**
 * DGN-2: the rows of the pages that a long run writes of the system's design (pages.ts says which): made once, right after its map is drawn, so that
 * the run shows what is still to come, and so that each page can link to the others by the name that they will have. A part whose page exists keeps it:
 * the row has the name of that document, and what is new is suggested there; it is left out when its code is as the last run read it (pages-before.ts).
 * Whoever makes them holds the run's row.
 */
import type { OrgTx } from '@nexgile/db'
import { projectRepositories } from '../design-docs/coverage.ts'
import { buildMap } from '../design-map/build.ts'
import { boxesOfParts, overviewOf, OVERVIEW_TITLES } from '../design-map/from-code/propose.ts'
import { readMap, type MapOptions } from '../design-map/read.ts'
import { projectWritingStandard } from '../templates.ts'
import { newPageName, pagesOf } from './pages.ts'
import { pagesAsBefore, UNCHANGED } from './pages-before.ts'
import { areaWords } from './source-words.ts'
import { insertAreas, readOrder, readRunMap, writeRunMap, type NewArea, type RunRow } from './store.ts'

/** The names of the repositories that the run writes about; null: all of the project's. */
export const namesOfRun = (run: Pick<RunRow, 'repositoryIds'>, repositories: ReadonlyArray<{ id: string; fullName: string }>): string[] | null =>
  run.repositoryIds && repositories.filter((r) => run.repositoryIds!.includes(r.id)).map((r) => r.fullName)

/** What the run will write of these pages, while they have no rows yet: once its tree is there, it knows what changed (WLK-3). */
export async function countPagesToWrite(tx: OrgTx, run: RunRow, at: Date): Promise<void> {
  const map = await readRunMap(tx, run.id)
  if (!map || map.pages !== undefined) return
  const repositories = await projectRepositories(tx, run.projectId)
  const { pages } = pagesOf(map, namesOfRun(run, repositories))
  const same = await pagesAsBefore(tx, run, pages, repositories)
  if (same.size > 0) await writeRunMap(tx, run.id, { ...map, toWrite: pages.length - same.size }, at)
}

/** Makes the rows; how many there are. A run without a map, or one that has them, gets none. */
export async function makePages(tx: OrgTx, options: MapOptions, run: RunRow, at: Date): Promise<number> {
  const map = await readRunMap(tx, run.id)
  if (!map || map.pages !== undefined) return 0
  const repositories = await projectRepositories(tx, run.projectId)
  const { pages } = pagesOf(map, namesOfRun(run, repositories))
  const same = await pagesAsBefore(tx, run, pages, repositories)
  let toWrite = 0
  if (pages.length > 0) {
    const now = buildMap(await readMap(tx, run.projectId, options))
    const boxes = boxesOfParts(map.parts, now)
    const overview = overviewOf(now)
    const names = await tx.named('specs.recovery.page_names')<{ name: string }>`
      select name from spec_documents where org_id = ${tx.orgId} and project_id = ${run.projectId} and spec_id is null and name is not null`
    const taken = new Set(names.map((r) => r.name))
    const used = new Set<string>()
    const { language } = await projectWritingStandard(tx, run.projectId)
    const first = (await readOrder(tx, run.id)).length + 1
    const rows = pages.map((page, i): NewArea => {
      const own = page.kind === 'overview' ? overview : boxes.get(page.key)?.own
      const exists = own?.name && own.spec === null && !used.has(own.name) ? own.name : null
      const name = exists ?? newPageName(page, (n) => taken.has(n) || used.has(n))
      used.add(name)
      const title = page.title ?? (exists ? own!.title : OVERVIEW_TITLES[language])
      const id = repositories.find((r) => r.fullName.toLowerCase() === page.repository.toLowerCase())?.id ?? null
      const line = map.parts.find((p) => p.key === page.key)?.line ?? ''
      const isSame = exists !== null && same.get(page.key) === exists
      if (!isSame) toWrite += 1
      return {
        id: Bun.randomUUIDv7(),
        position: first + i,
        repositoryId: id,
        repositoryName: page.repository,
        name: title.slice(0, 200),
        paths: page.paths,
        files: 0,
        state: isSame ? 'left_out' : 'waiting',
        reason: null,
        ...(isSame ? { lastError: UNCHANGED } : {}),
        commitSha: null,
        page: { kind: page.kind, key: page.key, name },
        ...(run.withSources ? { words: areaWords({ name: `${title} ${line}`, paths: page.paths }) } : {}),
      }
    })
    await insertAreas(tx, run, rows, at)
  }
  await writeRunMap(tx, run.id, { ...map, toWrite, pages: pages.length }, at)
  return pages.length
}
