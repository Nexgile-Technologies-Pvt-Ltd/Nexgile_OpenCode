/**
 * GRN-1.3: **Get started** and the drawer's progress strip without a browser: the strip's steps from the run's step
 * (knowledge and product are Product overview; areas has a strip of its own; done marks every step done), when the strip shows, the project's copy
 * of the skill, what a press does to the drawer's chat (a new chat with the skill chosen and "Get started" sent; left in
 * the box when chips, the person's own words, a question being sent or no copy of the skill would go with it, or when
 * the send is refused; nothing at all when the drawer was closed meanwhile; one press at a time per project), and the
 * block and strip as they render (offered or not, the current step marked for screen readers).
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { AgentChatMessageContext, SpecWorkflowView } from '@nexgile/platform-client'
import { GET_STARTED_STEPS, type GetStartedStep } from '@nexgile/platform-client/schemas/specs-workflows'
import { GET_STARTED_SOURCE as CATALOGUE_SOURCE } from '@nexgile/spec-model/skills/rubric-checks'
import { ALLOWED, en, render, textOf } from '../../../__tests__/fixtures'
import type { DrawerCloseWatch } from '../../../tests/draft-with-agent'
import {
  GET_STARTED_SOURCE,
  GET_STARTED_STAGES,
  getStartedDraft,
  getStartedSkillOf,
  resetGetStarted,
  runUnderWay,
  sendsGetStarted,
  stageOf,
  STAGE_KEYS,
  startGetStarted,
  stripOf,
  type GetStartedChat,
} from '../get-started'
import { WritesIn } from '../WritesIn'
import { createWorkflowViewStore, GetStartedBlock, GetStartedStrip, goesOn, GoOnWithPlan, resetWorkflowViews, workflowViewStoreFor } from '../GetStarted'
import { chatSkillOf, type ChatSkill } from '../skill-menu'

const ORG = '00000000-0000-4000-8000-0000000000a1'
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let projectN = 700
const aProject = () => ID(++projectN)
const WORDS = en('specs.agent.getStarted.words')

afterEach(() => resetGetStarted())

const skill = (n: number, name: string, source: string | null): ChatSkill =>
  chatSkillOf({ id: ID(n), name, title: name, description: 'A skill', category: 'general', source })
const GET_STARTED = skill(1, 'get-started', GET_STARTED_SOURCE)

const run = (step: GetStartedStep): SpecWorkflowView['run'] => ({ step, updatedAt: '2026-12-19T10:05:00.000Z' })

describe('the strip', () => {
  test("the run's steps: knowledge and product are Product overview, then one step each; done is past the last", () => {
    expect(GET_STARTED_STAGES.map((s) => en(STAGE_KEYS[s]))).toEqual(['Product overview', 'Features', 'Requirements', 'Design', 'Work items'])
    expect(GET_STARTED_STEPS.map(stageOf)).toEqual(['overview', 'areas', 'overview', 'features', 'requirements', 'design', 'work_items', 'done'])
  })

  test('RPL-4: while the agent asks about the areas of a product partly built, partly new, the strip has steps of its own', () => {
    expect(stripOf('areas').map((s) => [en(STAGE_KEYS[s.stage]), s.mark])).toEqual([['Areas of the product', 'current'], ['Next steps', 'todo']])
    expect(textOf(render(<GetStartedStrip step="areas" />))).toContain('Areas of the product (current step) › Next steps')
    expect(runUnderWay({ run: run('areas') })).toEqual({ step: 'areas' })
  })

  test('the steps before the run is at are done, its own is current, the rest to do; at done every step is done', () => {
    const marks = (step: GetStartedStep) => stripOf(step).map((s) => s.mark)
    expect(marks('knowledge')).toEqual(['current', 'todo', 'todo', 'todo', 'todo'])
    expect(marks('product')).toEqual(['current', 'todo', 'todo', 'todo', 'todo'])
    expect(marks('features')).toEqual(['done', 'current', 'todo', 'todo', 'todo'])
    expect(marks('design')).toEqual(['done', 'done', 'done', 'current', 'todo'])
    expect(marks('work_items')).toEqual(['done', 'done', 'done', 'done', 'current'])
    expect(marks('done')).toEqual(['done', 'done', 'done', 'done', 'done'])
  })

  test('shows while a Get started run is under way: not before it starts, not once it is done, not at a step it does not know', () => {
    expect(runUnderWay(null)).toBeNull()
    expect(runUnderWay({ run: null })).toBeNull()
    expect(runUnderWay({ run: run('knowledge') })).toEqual({ step: 'knowledge' })
    expect(runUnderWay({ run: run('design') })).toEqual({ step: 'design' })
    expect(runUnderWay({ run: run('done') })).toBeNull()
    // a step a newer server knows and this page does not (or another workflow's): no strip rather than a wrong one
    expect(runUnderWay({ run: { step: 'launch', updatedAt: '2026-12-19T10:05:00.000Z' } })).toBeNull()
    expect(runUnderWay({ run: { step: 'feature_tree', updatedAt: '2026-12-19T10:05:00.000Z' } })).toBeNull()
  })

  test('renders the five steps in order, the current one marked for screen readers, done ones ticked', () => {
    const html = render(<GetStartedStrip step="design" />)
    expect(textOf(html)).toContain('Product overview')
    expect(html).toContain('data-get-started-strip=""')
    expect(html).toContain('data-step="design"')
    expect([...html.matchAll(/data-stage="([a-z_]+)" data-mark="([a-z]+)"/g)].map((m) => `${m[1]}:${m[2]}`)).toEqual(['overview:done', 'features:done', 'requirements:done', 'design:current', 'work_items:todo'])
    expect(html.match(/aria-current="step"/g)?.length).toBe(1)
    expect(html).toMatch(/aria-current="step"[^>]*data-stage="design"/)
    expect(textOf(html)).toContain(`Design (${en('specs.agent.getStarted.strip.current')})`)
    expect(textOf(html)).toContain(`Product overview (${en('specs.agent.getStarted.strip.done')})`)
    expect(textOf(html)).toContain('continue Get started')
    // an ordered list named by its label
    expect(html).toMatch(/<ol aria-labelledby="[^"]+"/)
  })
})

describe('the button', () => {
  test('WLK-1: when what was added is in another language than the pages will be, it says so; whoever runs the project changes it with one press', () => {
    const writes = (allowed: readonly string[], language: { sources: 'de' | 'fr' | 'en'; documents: 'de' | 'fr' | 'en' } | undefined) =>
      render(<WritesIn client={{} as never} orgId={ORG} project={{ id: aProject(), allowed } as never} language={language} onChanged={async () => undefined} />)
    const german = { sources: 'de', documents: 'en' } as const
    const [mayChange, mayNot] = [writes(ALLOWED.admin, german), writes(ALLOWED.editor, german)]
    expect(textOf(mayChange)).toContain('What you added is in German, but the agent will write in English, the language of this project.')
    expect(mayChange).toMatch(/data-writes-in-change="">Write in German</)
    expect(textOf(mayNot)).toContain('Whoever runs the project can change it in the settings.')
    expect(mayNot).not.toContain('data-writes-in-change')
    expect(textOf(writes(ALLOWED.admin, undefined))).toBe('')
    expect(render(<GetStartedBlock view={{ run: null, offer: true }} onStart={() => Promise.resolve()} note={<b>note</b>} />)).toContain('<b>note</b>')
  })

  test("shows only when the route offers it; says so when a run is under way", () => {
    const noop = async () => {}
    expect(render(<GetStartedBlock view={null} onStart={noop} />)).toBe('')
    expect(render(<GetStartedBlock view={{ run: null, offer: false }} onStart={noop} />)).toBe('')
    expect(render(<GetStartedBlock view={{ run: run('features'), offer: false }} onStart={noop} />)).toBe('')
    const html = render(<GetStartedBlock view={{ run: null, offer: true }} onStart={noop} />)
    expect(html).toContain('data-get-started=""')
    expect(html).not.toContain('data-get-started-resumes')
    expect(render(<GetStartedBlock view={{ run: run('product'), offer: true }} onStart={noop} />)).toContain('data-get-started-resumes=""')
  })

  test('"Get started" is the name of the first steps, so this one says what it does', () => {
    const noop = async () => {}
    const html = render(<GetStartedBlock view={{ run: null, offer: true }} onStart={noop} />)
    expect(textOf(html)).toContain('Plan the whole product with the agent')
    expect(html).toMatch(/<button[^>]*data-get-started=""[^>]*>Start planning<\/button>/)
    expect(html).not.toContain('Get started')
    const resumes = render(<GetStartedBlock view={{ run: run('product'), offer: true }} onStart={noop} />)
    expect(textOf(resumes)).toContain('The plan is under way in this project')
    // WLK-1: it is no second start
    expect(resumes).toMatch(/<button[^>]*data-get-started=""[^>]*>Go on with the plan<\/button>/)
    expect(resumes).not.toContain('Get started')
  })

  test('where the pages of a plan were taken over it goes on, while one is under way and offered to the person (WLK-1)', () => {
    expect([null, { run: null, offer: true }, { run: run('features'), offer: false }, { run: run('done'), offer: true }].map(goesOn)).toEqual([false, false, false, false])
    expect((['knowledge', 'product', 'areas', 'features', 'design'] as const).map((step) => goesOn({ run: run(step), offer: true }))).toEqual([true, true, true, true, true])
    expect(render(<GoOnWithPlan onStart={async () => {}} />)).toMatch(/<button[^>]*data-plan-goes-on=""[^>]*>Go on with the plan<\/button>/)
  })

  test("the project's copy of the skill is found by its catalogue source (a team may rename it)", () => {
    expect(GET_STARTED_SOURCE).toBe(CATALOGUE_SOURCE)
    expect(getStartedSkillOf([skill(2, 'house-rules', null), skill(3, 'our-start', GET_STARTED_SOURCE)])?.name).toBe('our-start')
    expect(getStartedSkillOf([skill(4, 'get-started', null)])).toBeNull()
    expect(getStartedSkillOf([])).toBeNull()
  })

  test('"Get started" goes before what the person typed, once', () => {
    expect(getStartedDraft(WORDS, '')).toBe(WORDS)
    expect(getStartedDraft(WORDS, '  ')).toBe(WORDS)
    expect(getStartedDraft(WORDS, 'A tool library for neighbours 🔧')).toBe(`${WORDS}\n\nA tool library for neighbours 🔧`)
    expect(getStartedDraft(WORDS, getStartedDraft(WORDS, 'ツール'))).toBe(`${WORDS}\n\nツール`)
  })

  test('sends at once only with the skill and nothing else in the box', () => {
    const idle = { busy: false, references: [], draft: '' }
    expect(sendsGetStarted(idle, WORDS, GET_STARTED)).toBe(true)
    expect(sendsGetStarted({ ...idle, draft: WORDS }, WORDS, GET_STARTED)).toBe(true)
    // a second Enter that reached the box once the drawer took the focus
    expect(sendsGetStarted({ ...idle, draft: `${WORDS}\n` }, WORDS, GET_STARTED)).toBe(true)
    expect(sendsGetStarted({ ...idle, draft: `  ${WORDS}\n\n` }, WORDS, GET_STARTED)).toBe(true)
    expect(sendsGetStarted({ ...idle, draft: `${WORDS}!` }, WORDS, GET_STARTED)).toBe(false)
    expect(sendsGetStarted(idle, WORDS, null)).toBe(false)
    expect(sendsGetStarted({ ...idle, busy: true }, WORDS, GET_STARTED)).toBe(false)
    expect(sendsGetStarted({ ...idle, draft: `${WORDS}\n\nmine` }, WORDS, GET_STARTED)).toBe(false)
    expect(sendsGetStarted({ ...idle, references: [{ key: 'document:x' }] as never }, WORDS, GET_STARTED)).toBe(false)
  })
})

/** A drawer chat store that records what was done to it. */
function fakeChat(over: { draft?: string; references?: unknown[]; busy?: boolean; sends?: boolean } = {}) {
  const log: string[] = []
  let state = { busy: over.busy ?? false, references: (over.references ?? []) as never[], draft: over.draft ?? '', skill: null as ChatSkill | null }
  let sentContext: AgentChatMessageContext | null | undefined
  const chat: GetStartedChat & { state(): typeof state } = {
    snapshot: () => state,
    state: () => state,
    async open(id) {
      log.push(`open:${id}`)
      await Promise.resolve()
    },
    setDraft(text) {
      log.push(`draft:${text}`)
      state = { ...state, draft: text }
    },
    chooseSkill(s) {
      log.push(`skill:${s?.name ?? 'none'}`)
      state = { ...state, skill: s }
    },
    async send(opts) {
      log.push('send')
      sentContext = opts?.context
      if (over.sends === false) return false
      state = { ...state, draft: '', skill: null }
      return true
    },
  }
  return { chat, log, sent: () => sentContext }
}

function fakeSkills(skills: ChatSkill[] | 'failed') {
  let loads = 0
  return {
    loads: () => loads,
    source: {
      async load() {
        loads++
      },
      snapshot: () => (skills === 'failed' ? { status: 'failed' as const, skills: [] } : { status: 'ready' as const, skills }),
    },
  }
}

const watchOpen = (): DrawerCloseWatch & { close(): void } => {
  let closed = false
  return { closed: () => closed, stop() {}, close: () => (closed = true) }
}

describe('a press', () => {
  const CONTEXT: AgentChatMessageContext = { page: 'specs' } as AgentChatMessageContext

  test('opens the drawer on a new chat, chooses the skill and sends "Get started" with the page as context', async () => {
    const { chat, log, sent } = fakeChat()
    const skills = fakeSkills([skill(5, 'house-rules', null), GET_STARTED])
    const opened: string[] = []
    const out = await startGetStarted({ orgId: ORG, projectId: aProject(), words: WORDS, chat, skills: skills.source, watch: watchOpen(), openDrawer: () => opened.push('drawer'), context: () => CONTEXT })
    expect(out).toBe('sent')
    expect(log).toEqual(['open:null', `draft:${WORDS}`, 'skill:get-started', 'send'])
    expect(opened).toEqual(['drawer'])
    expect(sent()).toEqual(CONTEXT)
  })

  test('WLK-1: the agent of the plan waits for an answer in a chat: that one opens, and nothing is sent or written into the box', async () => {
    const { chat, log } = fakeChat({ draft: 'mine' })
    const opened: string[] = []
    const press = (watch: DrawerCloseWatch) => startGetStarted({ orgId: ORG, projectId: aProject(), words: WORDS, chat, skills: fakeSkills([GET_STARTED]).source, watch, openDrawer: () => opened.push('drawer'), asks: 'chat-1' })
    expect(await press(watchOpen())).toBe('opened')
    expect([log, opened]).toEqual([['open:chat-1'], ['drawer']])
    const closed = watchOpen()
    const going = press(closed)
    closed.close()
    expect([await going, opened]).toEqual(['closed', ['drawer']])
  })

  test('no copy of the skill, or the skills could not be read: the words wait in the box, nothing is sent', async () => {
    for (const list of [[skill(6, 'get-started', null)], 'failed' as const]) {
      const { chat, log } = fakeChat()
      const out = await startGetStarted({ orgId: ORG, projectId: aProject(), words: WORDS, chat, skills: fakeSkills(list).source, watch: watchOpen(), openDrawer: () => {} })
      expect(out).toBe('filled')
      expect(log).toEqual(['open:null', `draft:${WORDS}`])
      expect(chat.state().draft).toBe(WORDS)
    }
  })

  test("the person's own words or chips in the box: filled with the skill chosen, not sent", async () => {
    const typed = fakeChat({ draft: 'Only the borrowing part' })
    expect(await startGetStarted({ orgId: ORG, projectId: aProject(), words: WORDS, chat: typed.chat, skills: fakeSkills([GET_STARTED]).source, watch: watchOpen(), openDrawer: () => {} })).toBe('filled')
    expect(typed.chat.state().draft).toBe(`${WORDS}\n\nOnly the borrowing part`)
    expect(typed.log).not.toContain('send')
    expect(typed.log).toContain('skill:get-started')
    const chips = fakeChat({ references: [{ key: 'document:1' }] })
    expect(await startGetStarted({ orgId: ORG, projectId: aProject(), words: WORDS, chat: chips.chat, skills: fakeSkills([GET_STARTED]).source, watch: watchOpen(), openDrawer: () => {} })).toBe('filled')
    expect(chips.log).not.toContain('send')
  })

  test('a new line added to the words meanwhile (a second Enter in the box) is dropped: the words themselves go', async () => {
    const { chat, log } = fakeChat()
    const skills = { load: async () => void chat.setDraft(`${WORDS}\n`), snapshot: () => ({ status: 'ready' as const, skills: [GET_STARTED] }) }
    expect(await startGetStarted({ orgId: ORG, projectId: aProject(), words: WORDS, chat, skills, watch: watchOpen(), openDrawer: () => {} })).toBe('sent')
    expect(log.slice(-2)).toEqual([`draft:${WORDS}`, 'send'])
  })

  test('while the skills are read the box does not have the words yet, so a second Enter that reaches it sends nothing without the skill', async () => {
    const { chat, log } = fakeChat()
    const seen: string[] = []
    const skills = {
      load: async () => {
        await Promise.resolve()
        await Promise.resolve()
        seen.push(chat.state().draft)
      },
      snapshot: () => ({ status: 'ready' as const, skills: [GET_STARTED] }),
    }
    const opened: string[] = []
    expect(await startGetStarted({ orgId: ORG, projectId: aProject(), words: WORDS, chat, skills, watch: watchOpen(), openDrawer: () => opened.push(chat.state().draft) })).toBe('sent')
    expect([seen, opened]).toEqual([[''], ['']])
    expect(log).toEqual(['open:null', `draft:${WORDS}`, 'skill:get-started', 'send'])
  })

  test('a refused send leaves the words in the box (the drawer says why)', async () => {
    const { chat } = fakeChat({ sends: false })
    expect(await startGetStarted({ orgId: ORG, projectId: aProject(), words: WORDS, chat, skills: fakeSkills([GET_STARTED]).source, watch: watchOpen(), openDrawer: () => {} })).toBe('filled')
    expect(chat.state().draft).toBe(WORDS)
  })

  test('the drawer closed before or while the chat is set up: it stays closed and nothing is sent', async () => {
    const before = watchOpen()
    before.close()
    const a = fakeChat()
    expect(await startGetStarted({ orgId: ORG, projectId: aProject(), words: WORDS, chat: a.chat, skills: fakeSkills([GET_STARTED]).source, watch: before, openDrawer: () => {} })).toBe('closed')
    expect(a.log).toEqual([])
    // closed while the skills were read: the drawer had opened, the words wait, nothing goes
    const during = watchOpen()
    const b = fakeChat()
    const skills = { load: async () => void during.close(), snapshot: () => ({ status: 'ready' as const, skills: [GET_STARTED] }) }
    expect(await startGetStarted({ orgId: ORG, projectId: aProject(), words: WORDS, chat: b.chat, skills, watch: during, openDrawer: () => {} })).toBe('closed')
    expect(b.log).not.toContain('send')
  })

  test('a double click: the second press while the first sets the chat up does nothing more; a later press starts again', async () => {
    const projectId = aProject()
    const { chat, log } = fakeChat()
    const skills = fakeSkills([GET_STARTED])
    const input = { orgId: ORG, projectId, words: WORDS, chat, skills: skills.source, watch: watchOpen(), openDrawer: () => {} }
    const first = startGetStarted(input)
    const second = startGetStarted(input)
    expect(second).toBe(first)
    expect(await first).toBe('sent')
    expect(log.filter((l) => l === 'send').length).toBe(1)
    expect(await startGetStarted(input)).toBe('sent')
    expect(log.filter((l) => l === 'send').length).toBe(2)
    // another project's press is its own
    expect(await startGetStarted({ ...input, projectId: aProject() })).toBe('sent')
  })
})

describe('the view the home and the drawer share', () => {
  const view = (offer: boolean, step: GetStartedStep | null): SpecWorkflowView => ({ run: step ? run(step) : null, offer })

  test("one store per project: a read by the drawer shows on the home; the last read wins; 404 or 403 clears it, another failure keeps it", async () => {
    resetWorkflowViews()
    const answers: Array<SpecWorkflowView | Error> = []
    const client = { call: async () => { const next = answers.shift()!; if (next instanceof Error) throw next; return next } } as unknown as Parameters<typeof workflowViewStoreFor>[0]
    const projectId = aProject()
    const home = workflowViewStoreFor(client, ORG, projectId)
    expect(workflowViewStoreFor(client, ORG, projectId)).toBe(home)
    expect(workflowViewStoreFor(client, ORG, aProject())).not.toBe(home)
    let heard = 0
    home.subscribe(() => heard++)
    answers.push(view(true, null))
    await home.refresh()
    expect(home.snapshot()).toEqual(view(true, null))
    // the drawer's read after an answer ended: the home hears it
    answers.push(view(true, 'product'))
    await workflowViewStoreFor(client, ORG, projectId).refresh()
    expect(runUnderWay(home.snapshot())).toEqual({ step: 'product' })
    expect(heard).toBe(2)
    // a failed read keeps what was shown; switched off (404) or gone (403) clears it
    answers.push(Object.assign(new Error('offline'), { status: 503 }))
    await home.refresh()
    expect(runUnderWay(home.snapshot())).toEqual({ step: 'product' })
    answers.push(Object.assign(new Error('off'), { status: 404 }))
    await home.refresh()
    expect(home.snapshot()).toBeNull()
    // whoever waits to know whether there is a plan hears the end of the first read, also when it failed
    const broken = createWorkflowViewStore({ call: async () => { throw new Error('offline') } } as unknown as Parameters<typeof workflowViewStoreFor>[0], ORG, aProject())
    const told: boolean[] = []
    broken.subscribe(() => told.push(broken.isRead()))
    expect(broken.isRead()).toBe(false)
    await broken.refresh()
    expect([told, broken.snapshot()]).toEqual([[true], null])
    // two reads at once: the later one wins even when the earlier answers last
    const pending: Array<(v: SpecWorkflowView) => void> = []
    const slow = { call: () => new Promise<SpecWorkflowView>((resolve) => pending.push(resolve)) } as unknown as Parameters<typeof workflowViewStoreFor>[0]
    const raced = createWorkflowViewStore(slow, ORG, aProject())
    const earlier = raced.refresh()
    const later = raced.refresh()
    pending[1]!(view(false, 'design'))
    await later
    pending[0]!(view(true, null))
    await earlier
    expect(raced.snapshot()).toEqual(view(false, 'design'))
  })
})
