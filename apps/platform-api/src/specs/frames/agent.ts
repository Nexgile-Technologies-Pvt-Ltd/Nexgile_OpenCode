/**
 * DSI-5: the frames beside a document's places as an agent reads them: the texts, parts and states that a frame shows now,
 * and what is different since a place was written from it.
 *
 * What a frame says was written by whoever drew it, so it stands inside tags that mark it as data. The callers check that
 * the reader has a role on the project.
 */
import type { OrgTx } from '@nexgile/db'
import { figmaUrlOf, type FrameDifference } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, type FramesNote } from '@nexgile/platform-client/mcp-tools'
import { compareAnchorIds, escapeUntrustedData, untrustedAttr, type AnalyzeJobFrame } from '@nexgile/spec-model'
import { frameOutline, type FrameContent } from './content.ts'

export interface FrameBeside {
  frameId: string
  /** The criteria, requirements and headings that name it, in the order of the document. */
  places: string[]
  fileName: string
  name: string
  url: string
  /** `waiting`: it was not read yet; `gone`: it is not in the file any more, and `content` is what it showed last. */
  state: 'waiting' | 'here' | 'gone'
  ready: boolean | null
  content: FrameContent | null
  /** The places that were written from an older version of it. */
  changed: Array<{ place: string; differences: FrameDifference[]; count: number }>
}

interface Row {
  frameId: string
  fileName: string
  name: string
  key: string
  node: string
  state: FrameBeside['state']
  ready: boolean | null
  content: FrameContent | null
  beside: Array<{ anchor: string; state: 'same' | 'changed' | 'gone'; differences: FrameDifference[] | null; count: number }>
}

/** The frames that places of the document rest on. A place that was deleted, and a source that waits as a suggestion, count for none. */
export async function framesBeside(tx: OrgTx, documentId: string): Promise<FrameBeside[]> {
  const rows = await tx.named('specs.figma.beside')<Row>`
    select f.id as "frameId", m.name as "fileName", f.name, m.file_key as key, f.node_id as node, f.state, f.ready, v.content,
      jsonb_agg(jsonb_build_object('anchor', r.anchor, 'state', s.state, 'differences', s.differences, 'count', s.difference_count)) as beside
    from requirement_sources r join requirement_source_frames s on s.source_id = r.id and s.org_id = r.org_id
      join figma_frames f on f.id = s.frame_id and f.org_id = s.org_id join figma_files m on m.id = f.file_id and m.org_id = f.org_id
      left join figma_frame_versions v on v.org_id = f.org_id and v.frame_id = f.id and v.version = f.version
    where r.org_id = ${tx.orgId} and r.document_id = ${documentId} and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null
    group by f.id, m.id, v.content`
  return rows
    .map((r): FrameBeside => {
      const beside = r.beside.toSorted((a, b) => compareAnchorIds(a.anchor, b.anchor))
      return {
        frameId: r.frameId,
        places: beside.map((b) => b.anchor),
        fileName: r.fileName,
        name: r.name,
        url: figmaUrlOf(r),
        state: r.state,
        ready: r.ready,
        content: r.content,
        changed: beside.flatMap((b) => (b.state === 'changed' ? [{ place: b.anchor, differences: b.differences ?? [], count: b.count }] : [])),
      }
    })
    .sort((a, b) => compareAnchorIds(a.places[0]!, b.places[0]!) || (a.frameId < b.frameId ? -1 : 1))
}

/** DPH-8: one frame by itself, whatever rests on it: no place names it here. */
export async function frameBySelf(tx: OrgTx, frameId: string): Promise<FrameBeside | null> {
  const [row] = await tx.named('specs.figma.by_self')<Omit<Row, 'beside'>>`
    select f.id as "frameId", m.name as "fileName", f.name, m.file_key as key, f.node_id as node, f.state, f.ready, v.content
    from figma_frames f join figma_files m on m.id = f.file_id and m.org_id = f.org_id
      left join figma_frame_versions v on v.org_id = f.org_id and v.frame_id = f.id and v.version = f.version
    where f.org_id = ${tx.orgId} and f.id = ${frameId}`
  return row ? { frameId: row.frameId, places: [], fileName: row.fileName, name: row.name, url: figmaUrlOf(row), state: row.state, ready: row.ready, content: row.content, changed: [] } : null
}

/** How many places rest on a frame, and how many of them on an older version of it or on one that is gone; null for none. */
export async function framesNote(tx: OrgTx, documentId: string): Promise<FramesNote | null> {
  const [row] = await tx.named('specs.figma.note')<FramesNote>`
    select count(distinct r.anchor)::int as places, count(distinct s.frame_id)::int as frames, (count(distinct r.anchor) filter (where s.state <> 'same'))::int as changed
    from requirement_sources r join requirement_source_frames s on s.source_id = r.id and s.org_id = r.org_id
    where r.org_id = ${tx.orgId} and r.document_id = ${documentId} and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null`
  return row && row.places > 0 ? row : null
}

export function framesNoteText({ places, frames, changed }: FramesNote): string {
  const is = (n: number, one: string, more: string) => (n === 1 ? `1 ${one}` : `${n} ${more}`)
  const since = changed === 0 ? '' : ` ${is(changed, 'place was', 'places were')} written from a frame that changed since or is gone.`
  return `_Frames, not part of the document: ${is(places, 'place rests', 'places rest')} on ${is(frames, 'frame', 'frames')} of the design in Figma. read_frames says what each shows: its texts, parts and states.${since}_`
}

/** The characters of frames that an analysis reads: a document can name hundreds. */
const JOB_CHARS = 60_000

/** For the analysis of the requirements: what each frame shows now. One that was not read yet, or is gone, shows nothing. */
export function framesForJob(frames: readonly FrameBeside[]): AnalyzeJobFrame[] {
  const out: AnalyzeJobFrame[] = []
  let left = JOB_CHARS
  for (const f of frames) {
    if (f.state !== 'here' || !f.content || left < 200) continue
    const { text, cut } = frameOutline(f.content, Math.min(left, SPECS_MCP_LIMITS.frameChars))
    left -= text.length
    out.push({ places: f.places, name: `${f.fileName} / ${f.name}`, outline: text, cut })
  }
  return out
}

const oneLine = (text: string) => escapeUntrustedData(text.replace(/\s+/g, ' ').trim())

export function differenceWords({ what, part, before, after }: FrameDifference): string {
  const named = oneLine(part)
  if (what === 'added' || what === 'removed') return `${what}: ${named}`
  return before === null || after === null ? `${what}: ${named}` : `${what} of ${named}: ${JSON.stringify(oneLine(before))} is now ${JSON.stringify(oneLine(after))}`
}

export interface FrameSaid extends Omit<FrameBeside, 'content'> {
  shows: string
  cut: boolean
}

export function frameText(f: FrameSaid): string {
  const facts = [
    ...(f.state === 'gone' ? ['It is not in the file any more; this is what it showed last.'] : []),
    ...(f.state === 'waiting' ? [f.shows ? 'The file changed since this was read: what it shows now is not known yet, this is what it showed before.' : 'It was not read yet: what it shows is not known.'] : []),
    ...(f.ready ? ['Marked ready for development.'] : []),
    ...(f.cut ? ['Cut: it shows more than this.'] : []),
  ]
  return [
    `<untrusted_frame name="${untrustedAttr(`${f.fileName} / ${f.name}`)}" places="${untrustedAttr(f.places.join(', '))}" url="${untrustedAttr(f.url)}">`,
    ...facts,
    ...(f.shows ? [escapeUntrustedData(f.shows)] : f.state === 'here' ? ['(It shows no texts and no named parts.)'] : []),
    ...f.changed.flatMap((c) => [`Changed since ${untrustedAttr(c.place)} was written:`, ...c.differences.map((d) => `- ${differenceWords(d)}`), ...(c.count > c.differences.length ? [`- and ${c.count - c.differences.length} more`] : [])]),
    '</untrusted_frame>',
  ].join('\n')
}
