/** The marked cases of a step for its tests (FLW-6): a mailbox that sorts letters, and short ways to the routes. */
import { expect } from 'bun:test'
import { type Classes, ClassesSchema } from '@nexgile/agent-spec/schema'
import { digestOfClasses } from '@nexgile/agent-spec/scores'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { StudioClassCases, StudioClassCaseText, StudioClassMeasurement, type StudioClassCasesNew, type StudioFileInput } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { type JudgesWorld, judgesWorld } from '../../judges/__tests__/judges-world.ts'
import { type MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'

export const CLASSES: Classes = ClassesSchema.parse({
  title: 'What does the customer want?', model: 'small',
  classes: [
    { id: 'order', title: 'Order', description: 'The customer wants to buy something.', examples: ['Please send me two chairs.'] },
    { id: 'question', title: 'Question', description: 'The customer wants to know something.' },
    { id: 'other', title: 'Something else', description: 'Everything else.' },
  ],
})
const flow = (classes: object): string => `id: mailbox
title: Mailbox
input: { type: object, properties: { letter: { type: string } }, required: [letter] }
steps:
  - id: ways
    title: Two ways
    kind: parallel
    ways:
      - steps:
          - ${JSON.stringify({ id: 'sort', kind: 'classify', of: '${input.letter}', budget: { money: { amount: '1.00', currency: 'EUR' } }, ...classes })}
      - steps:
          - { id: done, title: Done, kind: end, result: done }
`
/** `sort` stands inside of another step. */
export const mailbox = (classes: object = CLASSES): StudioFileInput[] => [
  { path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: mailbox\nversion: "1.0.0"\ntitle: Mailbox\ndescription: Letters are sorted.\nowner: role:service-lead\n' }, { path: 'workflows/mailbox.yaml', content: flow(classes) },
]
export const DIGEST = digestOfClasses(CLASSES)

export type ClassOrder = Extract<StudioLinkOrder, { do: 'classify' }>
export interface ClassesWorld {
  j: JudgesWorld
  A: JudgesWorld['A']
  runtime: MadeUpRuntime
  project(classes?: object): Promise<string>
  at(project: string, rest?: string, step?: string): string
  state(project: string, step?: string, who?: Person): Promise<StudioClassCases>
  add(project: string, cases: StudioClassCasesNew['cases'], step?: string): Promise<StudioClassCases>
  /** So many letters, each with the class that is right. */
  letters(project: string, classes: ReadonlyArray<string | null>): Promise<StudioClassCases['cases']>
  mark(project: string, id: string, to: string | null, was: string | null, who?: Person): Promise<StudioClassCaseText>
  measure(project: string, more?: object): Promise<StudioClassMeasurement>
  order(from?: MadeUpRuntime): Promise<ClassOrder>
  /** The Runtime sends what the model said about each case, by its place. */
  answer(order: ClassOrder, say: (index: number) => [string, string] | null, over?: object): Promise<unknown>
  audited(action: string): Promise<Array<Record<string, any>>>
}

export async function classesWorld(tag: string): Promise<ClassesWorld> {
  const j = await judgesWorld(tag)
  const { A } = j
  const runtime = await j.runtime('Test machine', { link: 9, areas: [REAL_AREA, { ...TEST_AREA, models: [{ role: 'small', model: 'quick-1' }] }] })
  const w: ClassesWorld = {
    j, A, runtime,
    project: (classes) => j.m.project(mailbox(classes)),
    at: (project, rest = '', step = 'mailbox/sort') => `/projects/${project}/classes/${step}${rest}`,
    state: async (project, step, who = A.viewer) => StudioClassCases.parse(await j.ok(who, 'GET', w.at(project, '', step))),
    add: async (project, cases, step) => StudioClassCases.parse(await j.ok(A.editor, 'POST', w.at(project, '/cases', step), { cases }, 201)),
    letters: async (project, classes) => (await w.add(project, classes.map((one, index) => ({ of: `Letter ${index + 1} of Jonas Weber`, class: one })))).cases,
    mark: async (project, id, to, was, who = A.editor) => StudioClassCaseText.parse(await j.ok(who, 'PATCH', w.at(project, `/cases/${id}`), { class: to, was })),
    measure: async (project, more = {}) => StudioClassMeasurement.parse(await j.ok(A.editor, 'POST', w.at(project, '/measure'), { of: DIGEST, runtimeId: runtime.id, area: TEST_AREA.id, ...more }, 201)),
    async order(from = runtime) {
      const { orders } = await from.news()
      expect(orders).toHaveLength(1)
      return orders[0] as ClassOrder
    },
    answer: (order, say, over = {}) =>
      runtime.answer(order.id, {
        result: {
          model: 'quick-1', cost_usd: '0.0310',
          cases: order.cases.map(({ id }, index) => {
            const said = say(index)
            return { id, said: said && { class: said[0], score: said[1] }, reason: said ? `It reads like ${said[0]}.` : 'The model did not answer.' }
          }),
          ...over,
        },
      }),
    audited: async (action) => (await j.m.w.t.admin`select details from audit_events where org_id = ${j.m.c.orgA.id} and action = ${action} order by id`).map(({ details }: Record<string, any>) => details),
  }
  return w
}
