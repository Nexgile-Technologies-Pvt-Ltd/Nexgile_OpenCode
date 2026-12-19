/**
 * ACC-4: the project home's **Get started** checklist without a browser: where each open step leads (and that the
 * repository step leads nowhere for a person who may not connect one), when the home shows it at all, how the person
 * left it as kept per person and project in this browser (a browser that refuses storage only forgets), and the block
 * as it renders: open, collapsed, hidden with **Show checklist**, done, and with no steps.
 */
import { describe, expect, test } from 'bun:test'
import { PROJECT_CHECKLIST_STEPS, type ProjectChecklistItem, type ProjectChecklistStep } from '@nexgile/platform-client'
import { checklistApplies, checklistKey, doneCount, readChecklistState, STEP_WORDS, stepTarget, writeChecklistState, type ChecklistState } from '../home/checklist'
import { ChecklistBlock, ShowChecklistButton } from '../home/ChecklistBlock'
import { en, render, textOf } from './fixtures'

const PLACE = { orgSlug: 'acme', projectKey: 'NEX' }
const SCOPE = { userId: 'u-1', orgId: 'o-1', projectId: 'p-1' }

class MemoryStorage {
  readonly map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
}

const refusing = {
  getItem(): string | null {
    throw new Error('SecurityError')
  },
  setItem(): void {
    throw new Error('QuotaExceededError')
  },
  removeItem(): void {
    throw new Error('SecurityError')
  },
}

const steps = (done: readonly ProjectChecklistStep[] = []): ProjectChecklistItem[] => PROJECT_CHECKLIST_STEPS.map(step => ({ step, done: done.includes(step) }))

const block = (items: ProjectChecklistItem[] | null, state: ChecklistState = 'open', repositories = true) =>
  render(<ChecklistBlock items={items} place={PLACE} rights={{ repositories }} state={state} onState={() => {}} onNewSpec={() => {}} />)

describe('steps', () => {
  test('each open step leads to the page that completes it; the repository only for people who may connect one; the first feature opens New spec', () => {
    const rights = { repositories: true }
    expect(Object.fromEntries(PROJECT_CHECKLIST_STEPS.map(step => [step, stepTarget(step, PLACE, rights)]))).toEqual({
      knowledge: '/o/acme/specs/NEX/knowledge',
      repository: '/o/acme/specs/NEX/settings/repositories',
      first_feature: 'new_spec',
      work_items: '/o/acme/specs/NEX/items',
      coding_agent: '/o/acme/specs/connect-agent',
    })
    expect(stepTarget('repository', PLACE, { repositories: false })).toBeNull()
  })

  test('every step has its words, in the answer\'s order', () => {
    expect(Object.keys(STEP_WORDS)).toEqual([...PROJECT_CHECKLIST_STEPS])
    for (const words of Object.values(STEP_WORDS)) for (const key of Object.values(words)) expect(en(key)).not.toBe(key)
  })

  test('the home shows it while one step is open; not with every step done, no steps (a viewer), or before the answer', () => {
    expect(checklistApplies(steps())).toBe(true)
    expect(checklistApplies(steps(['knowledge', 'repository', 'first_feature', 'work_items']))).toBe(true)
    expect(checklistApplies(steps([...PROJECT_CHECKLIST_STEPS]))).toBe(false)
    expect(checklistApplies([])).toBe(false)
    expect(checklistApplies(null)).toBe(false)
    expect(doneCount(steps(['knowledge', 'work_items']))).toBe(2)
  })
})

describe('how the person left it, in this browser', () => {
  test('open until changed; kept per person, organisation and project; open again removes the key', () => {
    const s = new MemoryStorage()
    expect(readChecklistState(SCOPE, s)).toBe('open')
    expect(writeChecklistState(SCOPE, 'hidden', s)).toBe(true)
    expect(readChecklistState(SCOPE, s)).toBe('hidden')
    expect(s.map.get(checklistKey(SCOPE))).toBe('hidden')
    expect(checklistKey(SCOPE)).toBe('nexgile.specs.checklist.u-1.o-1.p-1')
    // another person, another project or another organisation still sees it
    expect(readChecklistState({ ...SCOPE, userId: 'u-2' }, s)).toBe('open')
    expect(readChecklistState({ ...SCOPE, projectId: 'p-2' }, s)).toBe('open')
    expect(readChecklistState({ ...SCOPE, orgId: 'o-2' }, s)).toBe('open')
    writeChecklistState(SCOPE, 'collapsed', s)
    expect(readChecklistState(SCOPE, s)).toBe('collapsed')
    writeChecklistState(SCOPE, 'open', s)
    expect(s.map.has(checklistKey(SCOPE))).toBe(false)
    expect(readChecklistState(SCOPE, s)).toBe('open')
  })

  test('a value it did not write reads as open; a browser that refuses storage, or has none, forgets without failing', () => {
    const s = new MemoryStorage()
    s.setItem(checklistKey(SCOPE), '{"hidden":true}')
    expect(readChecklistState(SCOPE, s)).toBe('open')
    expect(readChecklistState(SCOPE, refusing)).toBe('open')
    expect(writeChecklistState(SCOPE, 'hidden', refusing)).toBe(false)
    expect(writeChecklistState(SCOPE, 'hidden', null)).toBe(false)
    expect(readChecklistState(SCOPE, null)).toBe('open')
  })
})

describe('the block', () => {
  test('a new project: five open steps with their links and words, 0 of 5 done', () => {
    const html = block(steps())
    expect(html).toContain('data-home-checklist=""')
    expect(html).toContain('data-checklist-state="open"')
    expect(html).toContain('aria-expanded="true"')
    expect((html.match(/data-checklist-step="/g) ?? []).length).toBe(5)
    expect((html.match(/data-done="false"/g) ?? []).length).toBe(5)
    expect(html).toContain('href="/o/acme/specs/NEX/knowledge"')
    expect(html).toContain('href="/o/acme/specs/NEX/settings/repositories"')
    expect(html).toContain('href="/o/acme/specs/NEX/items"')
    expect(html).toContain('href="/o/acme/specs/connect-agent"')
    expect(html).toMatch(/<button[^>]*data-checklist-action="first_feature"/)
    expect(html).toContain('aria-valuenow="0"')
    const text = textOf(html)
    expect(text).toContain(en('specs.project.checklist.title'))
    expect(text).toContain(en('specs.project.checklist.progress', { done: 0, total: 5 }))
    for (const step of PROJECT_CHECKLIST_STEPS) expect(text).toContain(en(STEP_WORDS[step].title))
    expect(text).toContain(en('specs.project.checklist.hide'))
  })

  test('done steps are marked and lead nowhere; the open ones keep their links', () => {
    const html = block(steps(['knowledge', 'first_feature']))
    expect(html).toContain('data-checklist-done="2"')
    expect(html).toMatch(/data-checklist-step="knowledge" data-done="true"/)
    expect(html).not.toContain('data-checklist-action="knowledge"')
    expect(html).not.toContain('data-checklist-action="first_feature"')
    expect(html).toContain('data-checklist-action="work_items"')
    const text = textOf(html)
    expect(text).toContain(`${en('specs.project.checklist.stepDone')}: ${en('specs.project.checklist.knowledge')}`)
    expect(text).toContain(`${en('specs.project.checklist.stepOpen')}: ${en('specs.project.checklist.workItems')}`)
    expect(text).not.toContain(en('specs.project.checklist.knowledgeDetail'))
    expect(text).toContain(en('specs.project.checklist.progress', { done: 2, total: 5 }))
  })

  test('a person who may not connect a repository reads who does, without a link', () => {
    const html = block(steps(), 'open', false)
    expect(html).not.toContain('settings/repositories')
    expect(html).toContain('data-checklist-no-action="repository"')
    expect(textOf(html)).toContain(en('specs.project.checklist.repositoryAdmin'))
  })

  test('collapsed: the heading and progress stay, the steps are hidden', () => {
    const html = block(steps(['repository']), 'collapsed')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toMatch(/<ol[^>]*hidden=""[^>]*data-checklist-steps=""/)
    expect(textOf(html)).toContain(en('specs.project.checklist.progress', { done: 1, total: 5 }))
  })

  test('hidden: no block, and Show checklist instead; nothing at all once every step is done, for no steps, or before the answer', () => {
    expect(block(steps(), 'hidden')).toBe('')
    const show = render(<ShowChecklistButton items={steps()} state="hidden" onShow={() => {}} />)
    expect(show).toContain('data-checklist-show=""')
    expect(textOf(show)).toBe(en('specs.project.checklist.show'))
    expect(render(<ShowChecklistButton items={steps()} state="open" onShow={() => {}} />)).toBe('')
    expect(render(<ShowChecklistButton items={steps([...PROJECT_CHECKLIST_STEPS])} state="hidden" onShow={() => {}} />)).toBe('')
    expect(block(steps([...PROJECT_CHECKLIST_STEPS]))).toBe('')
    expect(block([])).toBe('')
    expect(block(null)).toBe('')
  })
})
