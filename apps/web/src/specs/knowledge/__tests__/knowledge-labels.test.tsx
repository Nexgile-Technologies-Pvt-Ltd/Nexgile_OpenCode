/**
 * SRC-15 on the web: the rules of the confidentiality labels as an Admin and as a Member see them, a file's labels on its row,
 * what a person may choose, the place a label moves to, and the words for each refusal. The forms at work are in
 * `e2e/specs/specs-knowledge-labels.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_LABEL_RULES, PlatformApiError, type KnowledgeFile, type KnowledgeFileLabels, type KnowledgeLabel, type KnowledgeLabelList } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { agentProblem } from '../../agent/model'
import { FileLabels, type FileLabelsProps } from '../FileLabels'
import { LabelList, TakesContents, UndecidedLabels, type LabelListProps } from '../KnowledgeLabels'
import { givenLabel, inOrder, isWhole, labelProblem, LABEL_SEARCH_FROM, mayGive, ORIGINS, placeAfterMove, ruleBody, RULES, takesContents, undecidedOf } from '../label-model'
import { knowledgeProblem } from '../model'

const label = (name: string, over: Partial<KnowledgeLabel> = {}): KnowledgeLabel => ({ id: `id-${name}`, name, origin: 'microsoft', rule: null, connections: [], asks: true, added: false, files: 0, decided: null, ...over })
const listOf = (labels: KnowledgeLabel[], over: Partial<KnowledgeLabelList> = {}): KnowledgeLabelList => ({
  labels,
  defaultRule: 'search_only',
  everyConfluenceLabel: false,
  mayDecide: true,
  connections: [{ id: 'c1', name: 'Berlin' }, { id: 'c2', name: 'Ohio' }],
  ...over,
})
const never = () => Promise.reject(new Error('not in a drawing'))
const draw = (list: KnowledgeLabelList, over: Partial<LabelListProps> = {}) => render(<LabelList list={list} canAdd onAdd={never} onChange={never} onMove={never} onDelete={never} onSettings={never} {...over} />)
const names = (html: string) => [...html.matchAll(/data-knowledge-label="id-([^"]+)"/g)].map((m) => m[1])
const refused = (status: number, code: string, details: Record<string, unknown> = {}) => new PlatformApiError({ status, code: code as never, message: 'x', details })

describe('the rules', () => {
  const decided = { personName: 'Olivia Owner', at: '2026-12-03T11:00:00.000Z' }
  const four = [
    label('Secret', { rule: 'no_copy', files: 3, decided }),
    label('new-one', { origin: 'confluence', files: 1 }),
    label('Internal', { rule: 'connections', connections: ['c2', 'gone'] }),
    label('Mine', { origin: 'own', rule: 'allow', added: true }),
  ]

  test('those nobody decided on stand first; each says where it is from, what holds, who decided and on how many files it is', () => {
    const html = draw(listOf(four))
    expect(names(html)).toEqual(['new-one', 'Secret', 'Internal', 'Mine'])
    const text = textOf(html)
    for (const words of ['new-one From Confluence On 1 file', 'Nobody decided yet: Not for AI', 'Secret From Microsoft On 3 files Not copied', 'Decided by Olivia Owner on Dec 3, 2026.', 'Only for some AI connections: Ohio', 'Mine Your own']) expect(text).toContain(words)
    expect(undecidedOf(four)).toBe(1)
    expect(inOrder(four).map((l) => l.name)).toEqual(['new-one', 'Secret', 'Internal', 'Mine'])
  })

  test('only a label that a person added and no file has can be deleted; at the ends of the order one button is off', () => {
    const html = draw(listOf(four))
    expect(html.match(/data-knowledge-label-delete=/g)).toHaveLength(1)
    expect(html).toContain('aria-label="Delete Mine"')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Move Secret up"/)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Move Mine down"/)
    expect(html).not.toMatch(/aria-label="Move new-one/)
  })

  test('a connection that was deleted leaves none: no model gets the files', () => {
    expect(textOf(draw(listOf([label('Internal', { rule: 'connections', connections: ['gone'] })])))).toContain('none is left, so no AI model gets the files')
  })

  test('who decides nothing reads the rules, without names of connections, counts or buttons', () => {
    const html = draw(listOf(four.map((l) => ({ ...l, files: null, connections: [], decided: null })), { mayDecide: false, connections: [] }))
    expect(html).not.toMatch(/<button|<input|<form/)
    expect(textOf(html)).toContain('New labels that nobody decided on: Not for AI. Only Owners and Admins change the rules.')
    expect(textOf(html)).not.toMatch(/none is left|On \d/)
  })

  test('nothing yet, and while labels are switched off: rules can be changed and none is added', () => {
    expect(textOf(draw(listOf([])))).toContain('There are no labels yet.')
    expect(draw(listOf(four))).toContain('data-knowledge-label-add')
    const off = draw(listOf(four), { canAdd: false })
    expect(off).not.toContain('data-knowledge-label-add')
    expect(off).toContain('aria-label="Change Secret"')
  })

  test('a long list has a field to find a label', () => {
    const many = (n: number) => draw(listOf(Array.from({ length: n }, (_, i) => label(`l${i}`, { rule: 'allow' }))))
    expect([many(LABEL_SEARCH_FROM - 1).includes('data-knowledge-labels-search'), many(LABEL_SEARCH_FROM).includes('data-knowledge-labels-search')]).toEqual([false, true])
  })

  test('names are text, the label for all others has words, and one known by its ID says what it is called at its source', () => {
    const html = draw(listOf([label('<b>x</b>'), label('*'), label('2a6d', { seenAs: '<i>Board</i>' })]))
    expect(html).not.toMatch(/<b>|<i>/)
    expect(textOf(html)).toContain('All other labels')
    expect(textOf(html)).toContain('At their source the same files are labelled “<i>Board</i>”.')
  })

  test('how many wait for a decision, and how many files lose their text and stored copies', () => {
    expect(render(<UndecidedLabels count={0} />)).toBe('')
    expect(textOf(render(<UndecidedLabels count={2} />))).toContain('2 confidentiality labels wait for a decision.')
    expect(textOf(render(<TakesContents files={1} />))).toBe('The text and the stored copy of 1 file are removed for good. You can’t undo this here.')
    expect(textOf(render(<TakesContents files={1200} />))).toContain('1,200 files')
  })

  test('every rule and every origin has its words', () => {
    expect(Object.keys(RULES)).toEqual([...KNOWLEDGE_LABEL_RULES])
    for (const key of [...Object.values(RULES).flatMap((r) => Object.values(r)), ...Object.values(ORIGINS)]) expect(en(key)).not.toBe(key)
  })
})

test('a label changes places with the next one that has a rule, counted among all', () => {
  const labels = [label('a', { rule: 'allow' }), label('new'), label('b', { rule: 'allow' }), label('c', { rule: 'allow' })]
  expect([placeAfterMove(labels, 'id-a', -1), placeAfterMove(labels, 'id-a', 1), placeAfterMove(labels, 'id-b', -1), placeAfterMove(labels, 'id-b', 1), placeAfterMove(labels, 'id-c', 1)]).toEqual([null, 2, 0, 3, null])
})

test('what the form sends: connections only with the rule for them, and never without one', () => {
  expect(ruleBody('connections', ['c1'])).toEqual({ rule: 'connections', connections: ['c1'] })
  expect(ruleBody('allow', ['c1'])).toEqual({ rule: 'allow' })
  expect([isWhole({ rule: 'connections', connections: [] }), isWhole({ rule: 'connections', connections: ['c1'] }), isWhole({ rule: null, connections: [] })]).toEqual([false, true, true])
})

test('an Editor gives a stricter label or another equally strict one; an Owner or Admin gives any', () => {
  const labels = [label('secret', { rule: 'no_copy' }), label('staff', { rule: 'search_only' }), label('new'), label('eu', { rule: 'connections', connections: ['c1'] }), label('us', { rule: 'connections', connections: ['c2'] }), label('open', { rule: 'allow' })]
  const editor = listOf(labels, { mayDecide: false })
  const from = (given: string | null) => [null, ...labels.map((l) => l.name)].filter((name) => mayGive(editor, given && `id-${given}`, name && `id-${name}`))
  expect(from(null)).toEqual([null, 'secret', 'staff', 'new', 'eu', 'us', 'open'])
  // nobody decided on `new`: the rule for such labels holds, as strict as the one of `staff`
  expect(from('staff')).toEqual(['secret', 'staff', 'new'])
  expect(from('eu')).toEqual(['secret', 'staff', 'new', 'eu'])
  expect(from('open')).toEqual(['secret', 'staff', 'new', 'eu', 'us', 'open'])
  expect(mayGive(listOf(labels), 'id-secret', null)).toBe(true)
})

describe("a file's labels on its row", () => {
  const labels = (over: Partial<KnowledgeFileLabels> = {}): KnowledgeFileLabels => ({ rule: 'search_only', labels: [{ id: 'id-a', name: 'Secret', from: 'source' }], set: null, ...over }) as KnowledgeFileLabels
  const row = (file: FileLabelsProps['file'], over: Partial<FileLabelsProps> = {}) => render(<FileLabels file={file} busy={false} locale="en" load={never} onSet={never} {...over} />)

  test('a file without one: a button for who may change files, and nothing for others', () => {
    expect(textOf(row({ name: 'pay.md' }))).toBe('Give it a label')
    expect(render(<FileLabels file={{ name: 'pay.md' }} busy={false} locale="en" />)).toBe('')
  })

  test('the names, what they let happen, and who gave one', () => {
    const html = row({ name: 'pay.md', labels: labels({ labels: [{ id: 'id-b', name: 'Board', from: 'person' }, { id: 'id-a', name: 'Secret', from: 'source' }], set: { personName: null, at: '2026-12-03T11:00:00.000Z' } } as never) })
    expect(textOf(html)).toBe('Board Secret Not for AI: people can find and read it, and the agent does not get it. Given by Someone on Dec 3, 2026. Change')
    expect(html).toContain('aria-label="Change the confidentiality label of pay.md"')
    expect(givenLabel(labels({ labels: [{ id: 'id-b', name: 'Board', from: 'person' }] } as never))).toBe('id-b')
    expect([givenLabel(labels()), givenLabel(undefined)]).toEqual([null, null])
  })

  test('what is attached to a file says that the label is that file’s; each rule has its sentence', () => {
    expect(textOf(row({ name: 'x', labels: labels({ labels: [{ id: 'id-a', name: 'Secret', from: 'attached_to' }] } as never) }))).toContain('It has the label of what it is attached to.')
    expect(new Set(KNOWLEDGE_LABEL_RULES.map((rule) => textOf(row({ name: 'x', labels: labels({ rule }) })))).size).toBe(4)
  })

  test('a file whose contents a label took away: after another rule nothing says that the agent may use it', () => {
    const emptied = { name: 'x', refused: { rule: 'label' } } as FileLabelsProps['file']
    expect(textOf(row({ ...emptied, labels: labels({ rule: 'no_copy' }) }))).toContain('Not copied: nothing of it is kept here.')
    for (const rule of KNOWLEDGE_LABEL_RULES.filter((r) => r !== 'no_copy')) expect(textOf(row({ ...emptied, labels: labels({ rule }) }))).toBe('Secret Change')
  })
})

test('a sentence for each refusal', () => {
  const say = (error: unknown) => {
    const { key, values } = labelProblem(error)
    return en(key, values)
  }
  expect(say(refused(409, 'name_taken'))).toBe('There is a label with this name already.')
  expect(say(refused(422, 'limit_reached', { limit: 'knowledge_labels', max: 100 }))).toBe('You can add up to 100 labels. Delete one that no file has.')
  expect(say(refused(403, 'feature_disabled', { flag: 'specs.knowledge_labels' }))).toBe('Confidentiality labels are turned off for now.')
  expect(say(refused(403, 'forbidden', { reason: 'label_needs_admin' }))).toBe('Only an Owner or Admin gives a less strict label, or takes a label away.')
  expect(say(refused(409, 'conflict', { reason: 'label_in_use' }))).toContain('Files have this label now')
  expect(say(refused(409, 'conflict', { reason: 'label_of_source' }))).toContain('A source sent this label')
  expect(say(refused(400, 'validation_failed'))).toContain('Something here changed meanwhile')
  expect(labelProblem(refused(403, 'forbidden')).key).toBe(knowledgeProblem(refused(403, 'forbidden')).key)
  expect([takesContents(refused(409, 'conflict', { reason: 'takes_contents', files: 4 })), takesContents(refused(409, 'conflict', { reason: 'label_in_use' })), takesContents(new Error('x'))]).toEqual([4, null, null])
})

test('a drafting job about a file that a label keeps from the agent says why', () => {
  expect(en(agentProblem(refused(400, 'invalid_target', { reason: 'kept_by_label' })).key)).toBe("The agent doesn't get this file, because of its confidentiality label.")
})
