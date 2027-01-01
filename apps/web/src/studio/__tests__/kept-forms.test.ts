/**
 * A tab that is open since before an update gives a page what another version of it has kept (`../unsent.ts`). What the page does not understand it has to leave
 * alone: a page that stops on it stops each time, until somebody closes the tab. Each form as this version keeps it, and then with every one of its parts of another
 * kind, and without every one that it needs.
 */
import { describe, expect, test } from 'bun:test'
import { isJudgeDraft } from '../judges/kept-draft'
import { isDesign } from '../mail-designs/use-design'
import { isMine } from '../ontology/content/own-rules'
import { isWayForm, newStep } from '../promotions/way-form'

type Path = (string | number)[]
const pathsOf = (value: unknown, at: Path = []): Path[] => (typeof value === 'object' && value !== null ? Object.entries(value).flatMap(([name, one]) => [[...at, Array.isArray(value) ? Number(name) : name], ...pathsOf(one, [...at, name])]) : [])
/** A copy in which `change` has changed what holds the last part of the path. */
function changed(form: unknown, path: Path, change: (holder: any, last: string | number) => void): unknown {
  const copy = structuredClone(form)
  change(path.slice(0, -1).reduce((one: any, name) => one[name], copy), path.at(-1)!)
  return copy
}

const PICTURE = { type: 'image/png', data: 'AAAA', alt: 'Our sign', width: 120 }
const TOPICS = { topics: [{ name: 'Orders', about: 'Where an order is', examples: ['Where is my order?'] }], says: { en: 'I know only orders.' } }
const FORMS: { name: string; is(kept: unknown): boolean; form: object; /** Parts that a form can be without, and those of any kind, by their names. */ maybe: string[]; any?: string[] }[] = [
  {
    name: 'a judge that is a model', is: isJudgeDraft, maybe: ['description', 'question', 'scale', 'good_from', 'severity', 'critical', 'sees', 'real_work', 'model', 'judges', 'own_model', 'examples', 'because', 'of'],
    form: {
      title: 'Is polite', description: 'How it writes', question: 'Is it polite?', scale: { points: ['It greets', 'It thanks'] }, good_from: 1, severity: { critical: 0 }, sees: ['input'], real_work: ['run'], model: 'strong', judges: 3,
      own_model: 'allowed', examples: [{ answer: 'No.', result: 0, because: 'No greeting' }], of: 'answer',
    },
  },
  { name: 'a judge that is a check', is: isJudgeDraft, maybe: ['check', 'text'], any: ['text'], form: { title: 'Names the order', check: { kind: 'contains', text: 'order' } } },
  { name: 'a judge that is a program', is: isJudgeDraft, maybe: ['code', 'values', 'tolerance', 'limits', 'seconds', 'scale'], any: ['tolerance', 'seconds'], form: { title: 'Sums', scale: 'percent', code: { language: 'python', script: 'sums', values: { tolerance: '0.01' }, limits: { seconds: 5 } } } },
  { name: 'a way into use', is: isWayForm, maybe: [], form: { name: 'To live', isDefault: true, steps: [{ ...newStep('a'), id: 's1', name: 'Test', people: ['p1'], places: ['r1 shop'] }] } },
  {
    name: 'a look for emails', is: isDesign, maybe: ['logo', 'en', 'header', 'footer', 'html', 'pictures', 'map', 'front', 'width'], any: ['width'],
    form: { colours: { header: '#123456', button: '#654321' }, logo: PICTURE, texts: { en: { header: 'The shop', footer: 'Street 1' } }, html: '<p>{{text}}</p>', pictures: { map: PICTURE }, front: 'https://shop.test/approve' },
  },
  { name: 'the rules of an agent for what fits', is: isMine, maybe: ['examples', 'says', 'en', 'then', 'least'], any: ['then', 'least'], form: { was: { onlyTopics: null, sense: null }, is: { onlyTopics: TOPICS, sense: { least: '0.5', then: 'say', says: 'Say it once more.' } } } },
]

describe.each(FORMS)('$name', ({ is, form, maybe, any = [] }) => {
  const paths = pathsOf(form)
  test('comes back as it was kept', () => expect(is(form)).toBe(true))
  test('is left alone when a part is of another kind', () => {
    const taken = paths.filter((path) => !any.includes(String(path.at(-1)))).filter((path) => is(changed(form, path, (holder, last) => { holder[last] = typeof holder[last] === 'object' ? 7 : { newer: true } })))
    expect(taken.map((path) => path.join('.'))).toEqual([])
  })
  test('is left alone when a part is missing that it needs', () => {
    const needed = paths.filter((path) => typeof path.at(-1) === 'string' && !maybe.includes(path.at(-1) as string))
    expect(needed.filter((path) => is(changed(form, path, (holder, last) => { delete holder[last] }))).map((path) => path.join('.'))).toEqual([])
  })
  test('nothing at all is no form', () => { for (const nothing of [null, undefined, 'text', 7, [], {}]) expect(is(nothing)).toBe(false) })
})
