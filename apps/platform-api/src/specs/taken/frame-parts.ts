/** DPH-8: where the parts of a frame in Figma are, as they were read last: a line that names one is marked there. */
import type { OrgTx } from '@nexgile/db'
import type { FrameContent } from '../frames/content.ts'

export interface FrameParts {
  width: number
  height: number
  /** Left, top, width and height in percent of the frame; null when no part is called or says so. */
  boxOf(name: string): [number, number, number, number] | null
}

const folded = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()

export function partsOf(content: FrameContent): FrameParts | null {
  const [frame] = content.parts
  const [, , width, height] = frame?.box ?? [0, 0, 0, 0]
  if (width <= 0 || height <= 0) return null
  const corner = (index: number): [number, number] => {
    let [x, y] = [0, 0]
    for (let at = index; at > 0; at = content.parts[at]!.in) {
      x += content.parts[at]!.box[0]
      y += content.parts[at]!.box[1]
    }
    return [x, y]
  }
  const found = new Map<string, number>()
  for (const [index, part] of content.parts.entries()) {
    if (index === 0) continue
    // the word on a button stands in it: the button is what is marked
    const holder = part.in > 0 && content.parts[part.in]!.kind === 'component' ? part.in : index
    for (const name of [part.text, part.name]) if (name && !found.has(folded(name))) found.set(folded(name), holder)
  }
  const percent = (v: number, of: number) => Math.min(100, Math.max(0, (v / of) * 100))
  return {
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
    boxOf(name) {
      const index = found.get(folded(name))
      if (index === undefined) return null
      const [x, y] = corner(index)
      const [, , w, h] = content.parts[index]!.box
      return [percent(x, width), percent(y, height), percent(w, width), percent(h, height)]
    },
  }
}

export async function frameContent(tx: OrgTx, frameId: string): Promise<{ content: FrameContent | null; version: number } | null> {
  const [row] = await tx.named('specs.taken.frame_content')<{ content: FrameContent | null; version: number }>`
    select v.content, f.version from figma_frames f left join figma_frame_versions v on v.org_id = f.org_id and v.frame_id = f.id and v.version = f.version
    where f.org_id = ${tx.orgId} and f.id = ${frameId}`
  return row ?? null
}

export async function frameParts(tx: OrgTx, frameId: string): Promise<FrameParts | null> {
  const content = (await frameContent(tx, frameId))?.content
  return content ? partsOf(content) : null
}
