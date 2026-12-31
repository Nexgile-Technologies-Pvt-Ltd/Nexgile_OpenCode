/** DGN-3: what an answer about the design of a feature becomes, with what nobody decided at its beginning. */
import { describe, expect, test } from 'bun:test'
import type { Unsettled } from '@nexgile/spec-model/unsettled'
import { plannedOf } from '../kind.ts'

const FRONT = '---\ninclusion: manual\nkind: system-design\nscope: feature\nfeature: saved-basket\n---\n\n'
const BASE = `${FRONT}# Saved basket\n\n## How it works\n\nThe basket is kept in the page.\n`
const reply = (markdown: string) => `\`\`\`\`markdown\n${markdown}\n\`\`\`\`\n`
const open: Unsettled = { question: 'How long is it kept?', page: { title: 'Saved basket', address: '/specs/features/saved-basket.md' }, number: null, today: 'For ever', otherwise: 'We will add a job that takes it away' }
const said = (base: string, answer: string, flags: Unsettled[]) => plannedOf(base, reply(answer), [], false, { flags, language: 'en' }).suggestions.map((s) => s.markdown)

describe('what nobody decided comes into the design with the answer', () => {
  test('an answer that changes nothing else suggests the section alone', () => {
    const [one, ...more] = said(BASE, BASE, [open])
    expect(one).toContain('## Not settled yet')
    expect(one).toContain('For ever.')
    expect(more).toEqual([])
  })

  test('what would change is no word about a change: it is not left out for it', () => {
    expect(said(BASE, BASE, [open])[0]).toContain('We will add a job that takes it away.')
    const plan = plannedOf(BASE, reply(BASE.replace('The basket is kept in the page', 'We will move the basket into the database')), [], false, { flags: [open], language: 'en' })
    expect(plan.suggestions.map((s) => s.markdown).join('\n')).not.toContain('We will move')
    expect(plan.skipped).toBe(1)
  })

  test('without an open flag it is as it was, and the front matter is not the answer\'s to change', () => {
    expect(said(BASE, BASE, [])).toEqual([])
    expect(said(BASE, BASE.replace('feature: saved-basket', 'feature: other'), [])).toEqual([])
  })

  test('a design that names the point already gets nothing about it', () => {
    const [section] = said(BASE, BASE, [open])
    const has = BASE.replace('## How it works', `${section}\n\n## How it works`)
    expect(said(has, has, [open])).toEqual([])
  })
})
