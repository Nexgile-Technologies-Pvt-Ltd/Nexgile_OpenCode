/**
 * KNW-4: the made-up shop of the three made-up meetings (`packages/spec-model/src/__tests__/fixtures/meetings.ts`) on the local stack: its
 * pages in their folders, its phases, and a meeting that somebody uploaded. `putFound` leaves what an agent finds there as the platform
 * keeps it, without a runner: what makes it from an agent's answer is tested in `specs/meetings/__tests__/meetings.integration.ts`.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { MeetingPoints, SpecProjectDetail } from '@nexgile/platform-client'
import { passagesOf, SHOP_PAGES, SHOP_PHASES, vttOf, type MadeUpMeeting } from '../../../../../packages/spec-model/src/__tests__/fixtures/meetings.ts'
import { literal, systemSql } from './chat-turns.ts'
import { seedDocuments } from './spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, specsPaths, type SpecsTeam } from './specs-fixtures.ts'

export { PRICES_MEETING, RETURNS_MEETING, WEEKLY_MEETING } from '../../../../../packages/spec-model/src/__tests__/fixtures/meetings.ts'

export interface MeetingShop {
  team: SpecsTeam
  project: SpecProjectDetail
  params: { orgId: string; projectId: string }
  /** The requirements of each page, by its name. */
  pages: Record<string, { documentId: string; slug: string; path: string }>
  phases: Record<string, string>
  filePath(fileId: string): string
}

const pageText = ({ title, statements }: (typeof SHOP_PAGES)[number]): string => {
  const lines = [`# ${title}`, '', '## Requirements']
  for (const s of statements ?? []) lines.push(...(s.isHeading ? ['', `### Requirement ${s.id}: ${s.text}`, '', '#### Acceptance Criteria', ''] : [`${s.id.split('.')[1]}. ${s.text}`]))
  return `${lines.join('\n')}\n`
}

export async function meetingShop(team: SpecsTeam, people: Record<string, 'editor' | 'commenter' | 'viewer'> = {}, key = 'SHOP'): Promise<MeetingShop> {
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Storefront checkout', key })
  for (const [email, role] of Object.entries(people)) await addProjectMember(team, project.id, email, role)
  const params = { orgId: team.orgId, projectId: project.id }
  const shop: MeetingShop = { team, project, params, pages: {}, phases: {}, filePath: (fileId) => `${specsPaths.project(team.orgSlug, key)}/knowledge/${fileId}` }
  const folders = new Map<string, string>()
  const texts: Array<{ document: string; markdown: string }> = []
  for (const page of SHOP_PAGES) {
    const spec = await createSpec(team, project.id, { name: page.title, type: 'feature' })
    const documentId = spec.documents.find((d) => d.kind === 'requirements')!.id
    shop.pages[page.title] = { documentId, slug: spec.slug, path: specsPaths.spec(team.orgSlug, key, spec.slug, 'requirements') }
    texts.push({ document: documentId, markdown: pageText(page) })
    let parentId: string | null = null
    for (const [i, name] of page.folder.entries()) {
      const path = page.folder.slice(0, i + 1).join('/')
      const known: string | undefined = folders.get(path)
      parentId = known ?? (await client.call('specs.contents.addFolder', { params, body: { name, parentId, entries: [] } })).folderId
      folders.set(path, parentId)
    }
    await client.call('specs.contents.move', { params, body: { entries: [{ kind: 'spec', id: spec.id }], to: parentId } })
  }
  await seedDocuments(team, texts)
  for (const { name, from, to } of SHOP_PHASES) shop.phases[name] = (await client.call('specs.phases.create', { params, body: { name, startDate: from, targetDate: to } })).id
  return shop
}

/** A file of the project whose text is there. */
export async function uploadFile({ team, params }: Pick<MeetingShop, 'team' | 'params'>, name: string, bytes: Uint8Array, contentType: string, { isRead = true, folderId }: { isRead?: boolean; folderId?: string } = {}): Promise<string> {
  const client = clientOf(team)
  const file = { name, contentType, sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }
  const made = (await client.call('specs.knowledge.project.upload', { params, body: { files: [file], ...(folderId && { folderId }) } }, { idempotencyKey: randomUUID() })).uploads[0]!
  const put = await fetch(made.url, { method: 'PUT', headers: made.headers, body: Buffer.from(bytes) })
  expect(put.ok, `the PUT answered ${put.status}`).toBe(true)
  await client.call('objects.complete', { params: { orgId: team.orgId, objectId: made.objectId } })
  if (isRead) await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: made.fileId } })).file.status, { timeout: 120_000, intervals: [500] }).toBe('ready')
  return made.fileId
}

export const uploadMeeting = (shop: Pick<MeetingShop, 'team' | 'params'>, meeting: MadeUpMeeting): Promise<string> => uploadFile(shop, meeting.file, Buffer.from(vttOf(meeting)), 'text/vtt')

/** So many seconds of silence as an MP3: frames of 72 ms, which hold nothing. */
export function silence(seconds: number): Uint8Array {
  const frame = Buffer.alloc(72)
  // MPEG 2.5, layer III, 8 kbit/s, 8 kHz, one channel
  frame.set([0xff, 0xe3, 0x18, 0xc4])
  return Buffer.concat(Array.from({ length: Math.ceil(seconds / 0.072) }, () => frame))
}

/** The recording behind a transcript, as an organisation keeps it that keeps recordings: without the models that write one down. */
export async function keepRecording(shop: Pick<MeetingShop, 'team' | 'params'>, fileId: string, seconds: number): Promise<void> {
  const audio = silence(seconds)
  const holder = await uploadFile(shop, 'sound.txt', audio, 'text/plain', { isRead: false })
  await systemSql([
    `insert into knowledge_recordings (org_id, file_id, version, content_type, size_bytes, agreed_by, seconds, done_seconds, finished_at, object_id)
     select f.org_id, f.id, f.current_version, 'audio/mpeg', ${audio.byteLength}, f.created_by, ${seconds}, ${seconds}, now(), (select object_id from knowledge_versions where file_id = ${literal(holder)} and object_id is not null limit 1)
     from knowledge_files f where f.id = ${literal(fileId)}`,
    // what only brought the bytes goes again
    `update knowledge_versions set object_id = null where file_id = ${literal(holder)}`,
    `delete from knowledge_files where id = ${literal(holder)}`,
  ])
}

export interface FoundOptions {
  /** Of its parts, so many were read. */
  parts?: number
  partsRead?: number
  /** Why it stopped before the end; without it a reading with parts left goes on. */
  refusal?: { code: string; reason: string | null }
  /** Only these decisions. */
  only?(short: string): boolean
  /** What a page says now; without it a page of the made-up shop. */
  statementOf?(page: string, id: string | null): string | null
}

const text = (value: string | null | undefined) => (value == null ? 'null' : literal(value))
const array = (values: readonly string[]) => `array[${values.map(literal).join(', ')}]::text[]`

const saysInShop = (page: string, id: string | null) => SHOP_PAGES.find((p) => p.title === page)?.statements?.find((s) => s.id === id)?.text ?? null

/** What an agent found in a meeting, as the platform keeps it after its answer. A reading that somebody started has it from now on. */
export async function putFound(shop: Pick<MeetingShop, 'params' | 'pages' | 'phases'>, fileId: string, meeting: MadeUpMeeting, { parts = 1, partsRead = parts, refusal, only = () => true, statementOf = saysInShop }: FoundOptions = {}): Promise<void> {
  const { orgId, projectId } = shop.params
  const lengthOf = meeting.lines.at(-1)![0].split(':').reduce((sum, n) => sum * 60 + Number(n), 0)
  const headings = passagesOf(meeting).map((p) => p.headingPath[0]!)
  const headingAt = (second: number) => headings.filter((h) => h.split(' ')[0]!.split(':').reduce((sum, n) => sum * 60 + Number(n), 0) <= second).at(-1) ?? headings[0]!
  const secondOf = (quote: string) => {
    const [at, who] = meeting.lines.find(([, , words]) => words.includes(quote)) ?? meeting.lines[0]!
    return { second: at.split(':').reduce((sum, n) => sum * 60 + Number(n), 0), speaker: who }
  }
  const rows = [
    ...meeting.decisions.map((d) => ({ kind: d.what as string, page: d.what === 'page' ? null : d.page, at: d.at, title: d.what === 'page' ? d.page : null, folder: d.folder ?? [], was: d.what === 'page' || d.what === 'add' ? null : statementOf(d.page, d.at), text: d.text, short: d.short, when: d.when ?? null, phase: d.phase ?? null, who: null as string | null, quote: d.quote, second: d.second, speaker: d.who })),
    ...meeting.todos.map((t) => ({ kind: 'todo', page: null, at: null, title: null, folder: [], was: null, text: t.text, short: t.short, when: null, phase: null, who: t.who, quote: t.quote, ...secondOf(t.quote) })),
    ...meeting.discussed.map((t) => ({ kind: 'discussed', page: null, at: null, title: null, folder: [], was: null, text: t.text, short: t.short, when: null, phase: null, who: null, quote: t.quote, ...secondOf(t.quote) })),
  ].filter((r) => only(r.short))
  await systemSql([
    `delete from spec_meeting_points where org_id = ${literal(orgId)} and project_id = ${literal(projectId)} and file_id = ${literal(fileId)}`,
    `insert into spec_meeting_readings (id, org_id, project_id, file_id, file_version, words_hash, parts, parts_read, until_second, of_second, refusal, started_by, started_at, updated_at)
     select gen_random_uuid(), ${literal(orgId)}, ${literal(projectId)}, f.id, f.current_version, repeat('0', 64), ${parts}, ${partsRead}, ${partsRead === 0 ? 'null' : Math.round((lengthOf * partsRead) / parts)}, ${lengthOf}, ${refusal ? `${literal(JSON.stringify(refusal))}::jsonb` : 'null'}, f.created_by, now(), now()
     from knowledge_files f where f.id = ${literal(fileId)}
     on conflict (org_id, project_id, file_id) do update set parts = excluded.parts, parts_read = excluded.parts_read, until_second = excluded.until_second, of_second = excluded.of_second, refusal = excluded.refusal, job_id = null, updated_at = now()`,
    ...rows.map(
      (r, i) => `insert into spec_meeting_points (id, org_id, project_id, reading_id, file_id, part, position, kind, document_id, at, title, folder, was, text, short, not_before, phase_id, who, quote, heading, second, speaker)
     select gen_random_uuid(), r.org_id, r.project_id, r.id, r.file_id, 0, ${i + 1}, ${literal(r.kind)}, ${text(r.page && shop.pages[r.page]!.documentId)}, ${text(r.at)}, ${text(r.title)}, ${array(r.folder)}, ${text(r.was)}, ${literal(r.text)}, ${literal(r.short)}, ${text(r.when)}, ${text(r.phase && shop.phases[r.phase]!)}, ${text(r.who)}, ${literal(r.quote)}, ${literal(headingAt(r.second))}, ${r.second}, ${text(r.speaker)}
     from spec_meeting_readings r where r.org_id = ${literal(orgId)} and r.project_id = ${literal(projectId)} and r.file_id = ${literal(fileId)}`,
    ),
  ])
}

/** What the server says of a file, as `email` sees it. */
export const meetingOf = ({ team, params }: Pick<MeetingShop, 'team' | 'params'>, fileId: string, email?: string): Promise<MeetingPoints> =>
  clientOf(team, email === undefined ? undefined : team.people[email]!).call('specs.meetings.get', { params: { ...params, fileId } })

// ---- the page ----

export const panelOf = (page: Page) => page.locator('[data-meeting]')
export const cards = (page: Page) => panelOf(page).locator('[data-meeting-card]:not([data-meeting-kind="todo"])')
export const cardOf = (page: Page, words: string) => panelOf(page).locator('[data-meeting-card]').filter({ hasText: words })
/** Page, change, place and minute of every card, as a person reads them. */
export const cardLines = (page: Page): Promise<string[]> =>
  cards(page).evaluateAll((all) =>
    all.map((card) => [card.querySelector('[id$="-title"]'), card.querySelector('[data-meeting-change]'), card.querySelector('[data-meeting-place]'), card.querySelector('[data-meeting-minute]')].map((part) => part?.textContent?.trim() ?? '').join(' | ')),
  )
