/** What the picture of a workflow says about a step with scores after a try (FLW-6). */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import type { TryStep } from '@nexgile/agent-spec/studio-link'
import { pictureOf } from '@nexgile/agent-picture'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { step } from '../../try/__tests__/made-up'
import { bestLine, scoresOnCard, ScoresOnCard } from '../../try/Scores'
import { classesNow, givesScores, lastScoresOf, scoresOf } from '../last-scores'
import { FILES } from './made-up'

setupI18n()
const FLOW = 'workflows/mailbox.yaml'
const pictureIn = (files: PackageFiles) => pictureOf(FLOW, lookAt(files, FLOW)?.value, [])
const PICTURE = pictureIn(FILES)
const stepIn = ({ steps }: typeof PICTURE, id: string) => steps.find((one) => one.id === id)!
const changed = (from: string, to: string): PackageFiles => {
  const text = new TextDecoder().decode(FILES.get(FLOW))
  if (!text.includes(from)) throw new Error(`The workflow does not hold ${from}`)
  return new Map(FILES).set(FLOW, new TextEncoder().encode(text.replaceAll(from, to)))
}
const said = (score: string) => ({ value: { class: 'order', score, scores: [{ class: 'order', score }, { class: 'question', score: '0.05' }, { class: 'other', score: '0.02' }], reason: 'It asks for a price.' } })
const about = (more: Partial<TryStep> = {}) => step({ key: 'about', kind: 'classify', output: said('0.93'), ...more })
const seen = (steps: TryStep[]) => lastScoresOf({ tryId: 'one', startedAt: '2026-12-28T10:00:00.000Z', steps })
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const card = (scored: TryStep, what = 'What it does') => renderToStaticMarkup(<I18nextProvider i18n={i18n}><ScoresOnCard scored={scored} step={classesNow(stepIn(PICTURE, 'about'))} what={what} /></I18nextProvider>)

test('a workflow without such a step reads no try', () => {
  expect(givesScores(PICTURE)).toBe(true)
  expect(givesScores(pictureIn(changed('classify', 'nothing')))).toBe(false)
})

test('of a loop its first round counts, and steps of another workflow and steps without an outcome do not', () => {
  const { steps } = seen([
    about(), about({ key: 'pay>tone', output: said('0.11') }), about({ key: 'tone/2', id: 'tone', output: said('0.22') }), about({ key: 'tone/1', id: 'tone', output: said('0.33') }),
    about({ key: 'left', id: 'left', state: 'skipped' }), about({ key: 'cut', id: 'cut', output: { cut: '{"class"', bytes: 90_000 } }), step({ key: 'read', kind: 'read', output: { value: { score: '1' } } }),
  ])
  expect([...steps].map(([id, one]) => [id, one.key])).toEqual([['about', 'about'], ['tone', 'tone/1']])
})

test('a step that decides otherwise now shows nothing of the try before', () => {
  const last = seen([about()])
  expect(scoresOf(stepIn(PICTURE, 'about'), last)).toBe(last.steps.get('about')!)
  expect(scoresOf(stepIn(PICTURE, 'tone'), last)).toBeNull()
  // the class has another name in the files, so its score is not one of the step
  expect(scoresOf(stepIn(pictureIn(changed('"id":"question"', '"id":"asks"')), 'about'), last)).toBeNull()
  // another title is the same class, and is shown
  expect(scoresOf(stepIn(pictureIn(changed('"title":"Order"', '"title":"Purchase"')), 'about'), last)).not.toBeNull()
  expect(scoresOf(stepIn(PICTURE, 'about'), seen([about({ kind: 'improve' })]))).toBeNull()
})

test('while somebody changes the step it can hold anything, and the scores stay as long as its classes do', () => {
  const last = seen([about()])
  const now = stepIn(PICTURE, 'about')
  // the rest of the step is not finished: the workflow is not in the model, and its picture still says what came out
  expect(scoresOf(stepIn(pictureIn(changed(',"model":"small"', '')), 'about'), last)).not.toBeNull()
  for (const classes of [undefined, 'order', [null, 7, { id: 3 }]]) expect(scoresOf({ ...now, value: { ...now.value, classes } }, last)).toBeNull()
  expect(classesNow({ ...now, value: { classes: [{ id: 'order', title: { a: 1 } }, { id: 'question', title: '' }, { id: 3 }, null] } })?.classes).toEqual([{ id: 'order', title: 'order' }, { id: 'question', title: 'question' }])
})

test('the card says how sure each class is, a list its first entries, and says that this comes from the newest try', () => {
  expect(words(card(about()))).toBe('In the newest try: Order 0.93 · Question 0.05 · Something else 0.02')
  const entries = ['Miller', 'Weber', 'Kranz', 'Adams'].map((entry, index) => ({ place: index + 1, entry, score: `0.${90 - index}`, reason: '', before: index + 1 }))
  expect(words(card(step({ key: 'order', kind: 'rank', output: { value: { best: 'Miller', entries } } })))).toBe('In the newest try: Miller 0.90 · Weber 0.89 · Kranz 0.88')
  expect(card(step({ key: 'order', kind: 'rank', output: { value: { entries: [] } } }))).toBe('What it does')
})

test('answers stand side by side with their scores before what the step does, and the best one is marked', () => {
  const answers = ['3.8', '4.1', '3.5', '4.6'].map((score, index) => ({ number: index + 1, round: 1, score, reason: '' }))
  const scored = step({ key: 'better', kind: 'improve', output: { value: { best: {}, score: '4.6', most: '5', stopped: 'good', answers: [...answers, { number: 5, round: 3, problem: 'The model is away.' }] } } })
  const html = card(scored)
  expect(words(html)).toBe('In the newest try: 3.8 4.1 3.5 4.6 What it does')
  expect(words(/<span[^>]*data-best="true"[^>]*>[^<]*<\/span>/.exec(html)![0])).toBe('4.6')
  expect(bestLine(i18n.t, scored)).toBe('4.6 of 5')
  expect(bestLine(i18n.t, about())).toBeNull()
  expect(card(step({ key: 'better', kind: 'improve', output: { value: { score: '1', stopped: 'good', answers: [] } } }))).toBe('What it does')
})

test('of many answers the card has the five best in their order, and of two that are the same the earlier one is the best', () => {
  const { shown, more } = scoresOnCard(['1', '5', '2', '5', '3', '-1', '4'].map((score, index) => ({ number: index + 1, score })))
  expect(shown.map(({ number }) => number)).toEqual([2, 3, 4, 5, 7])
  expect(shown.filter(({ isBest }) => isBest).map(({ number }) => number)).toEqual([2])
  expect(more).toBe(2)
})
