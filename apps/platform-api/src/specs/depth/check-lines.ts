/** DPH-5: where a requirement and its criteria stand in the live document, what waits there as a suggestion included. */
import { N } from '@nexgile/spec-editor'
import { ruleKey } from '@nexgile/spec-model/feature-rules'
import { splitCriterionId } from '@nexgile/spec-model/requirement-form'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { liveBlocks, type LiveBlock, type LiveDoc } from '../agent-jobs/block-diff.ts'

export interface RequirementLine {
  from: number
  to: number
  text: string
}

export interface RequirementInDoc {
  /** The end of its last block. */
  end: number
  heading: RequirementLine
  /** The texts below the heading, those of its lists among them. */
  lines: RequirementLine[]
}

export const levelOf = (node: LiveBlock['node']): number => (node.type.name === N.heading ? Number(node.attrs.level ?? 1) : 0)
export const isSame = (a: string, b: string): boolean => ruleKey(a) === ruleKey(b)
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

const lineOf = (block: LiveBlock): RequirementLine => ({ from: block.from + 1, to: block.to - 1, text: block.node.textContent })

/** The requirement by its number and its title; when only the numbers moved, by its title. */
export function requirementIn(doc: LiveDoc, requirement: { anchor: string; title: string }): RequirementInDoc | null {
  const blocks = liveBlocks(doc)
  const title = oneLine(requirement.title)
  const heads = blocks.flatMap(({ node }, i) => {
    const level = levelOf(node)
    if (level < 2) return []
    const [place] = sourceAnchorsOf(`${'#'.repeat(level)} ${oneLine(node.textContent)}`, 'requirements')
    return place?.kind === 'requirement' && oneLine(node.textContent).endsWith(title) ? [{ i, id: place.id }] : []
  })
  const start = (heads.find((h) => h.id === requirement.anchor) ?? heads[0])?.i
  if (start === undefined) return null
  const level = levelOf(blocks[start]!.node)
  const next = blocks.findIndex((b, i) => i > start && levelOf(b.node) > 0 && levelOf(b.node) <= level)
  const section = blocks.slice(start + 1, next < 0 ? blocks.length : next)
  const lines: RequirementLine[] = []
  for (const block of section) {
    if (block.node.isTextblock) lines.push(lineOf(block))
    else
      block.node.descendants((node, pos) => {
        if (!node.isTextblock) return true
        const from = block.from + 1 + pos + 1
        lines.push({ from, to: from + node.content.size, text: node.textContent })
        return false
      })
  }
  return { end: section.at(-1)?.to ?? blocks[start]!.to, heading: lineOf(blocks[start]!), lines }
}

/** The last line of the requirement that says this, whatever number it has. */
export const criterionIn = (at: RequirementInDoc, words: string): RequirementLine | null => at.lines.findLast((l) => isSame(splitCriterionId(l.text).rest, words)) ?? null
