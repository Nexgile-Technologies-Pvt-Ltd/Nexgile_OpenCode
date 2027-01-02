/** "Please see the attached letter" (docs/agents/letters-in-files.md), for the browser tests: an agent of a run reads the letter that came as a file with its mail. */
import { LetterDangers } from '@nexgile/agent-runtime/danger'
import { LettersInFiles } from '@nexgile/agent-runtime/letter-files'
import { StoredObservations } from '@nexgile/agent-runtime/observations'
import { LetterAsks } from '@nexgile/agent-runtime/person-requests'
import { WantedDays } from '@nexgile/agent-runtime/promises'
import { getRun } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'

export interface LetterRead {
  run: string
  file: string
  /** What stands on each page of it. */
  lines: string[][]
  /** With which the run began, besides the file. */
  mail: Record<string, string>
}

/** Gives what people find of it: the numbers of the report, of what somebody asks, and of the day. */
export async function letterRead({ runtime }: Program, sql: Bun.SQL, area: string, { run, file, lines, mail }: LetterRead): Promise<{ danger: string | null; ask: string | null; day: string | null }> {
  const { store, clock, settings, content } = runtime
  const timeZone = settings.areas.find(({ id }) => id === area)!.timeZone
  await sql`update runs set input = ${JSON.stringify({ inline: { ...mail, letter: file } })}::text::jsonb where area_id = ${area} and id = ${run}`
  const parts = { store, clock, keys: settings.encryptionKeys, isOn: () => true, countsTests: true, timeZoneOf: () => timeZone, worksOn: () => true }
  const letters = new LettersInFiles({ ...parts, content, observations: new StoredObservations({ store, keys: settings.encryptionKeys }), dangers: new LetterDangers(parts), ownData: new LetterAsks(parts), wanted: new WantedDays(parts) })
  const { caseId } = (await store.inArea(area, (tx) => getRun(tx, run)))!
  await letters.look({
    scope: { areaId: area, runId: run, caseId, releaseDigest: '' }, id: file, hide: async (texts) => texts,
    file: { kind: 'text', name: 'letter', parts: lines.map((page, at) => ({ place: `Page ${at + 1}`, text: page.join('\n') })), notes: [] },
  })
  const idIn = async (table: string): Promise<string | null> => ((await sql.unsafe(`select id from ${table} where area_id = $1 and run_id = $2 and in_file = $3`, [area, run, file])) as unknown as Array<{ id: string }>)[0]?.id ?? null
  return { danger: await idIn('danger_reports'), ask: await idIn('person_asks'), day: await idIn('promises') }
}
