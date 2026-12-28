/**
 * LNG-3: the built-in skills in a project whose documents are in German (the fixture `greenfield-german`), with a
 * scripted model. Each turn's prompt says the language of the documents, with the German names of the headings and the
 * keywords, also when the note the agent reads and the person's question are in English; what the agent then drafts,
 * refines and reviews is accepted, and the German text passes the checks of criteria.
 */
import { describe, expect, test } from 'bun:test'
import { analyzeRequirements, parseRequirementsMd } from '@nexgile/spec-model'
import { refusedCalls, scriptedSkillModel, startSkillChat, type SkillChatOptions, type SkillModelStep } from './harness.ts'
import { loadSkillFixture } from './fixtures.ts'
import { reviewLabelOf } from '@nexgile/spec-model/skills/review'

const german = loadSkillFixture('greenfield-german')
const requirements = german.documents.find((d) => d.kind === 'requirements')!
const vouchers = german.knowledge.find((n) => n.name === 'Voucher rules')!

const call = (name: string, args: Record<string, unknown>): SkillModelStep => ({ calls: [{ name, arguments: args }] })
const readRules = call('read_skill', { project: 'KAS', skill: 'requirements-writing-rules' })
const oneAnswer = (...steps: SkillModelStep[]) => scriptedSkillModel([[...steps, { text: 'Fertig.' }]])
const chatOf = (options: Partial<SkillChatOptions> = {}) => startSkillChat({ fixture: german, contextDocumentId: requirements.id, ...options })

/** What the checks say of a requirements document. */
const findings = (markdown: string) => analyzeRequirements(markdown).findings.map((f) => f.message)

const DRAFT = `---
language: de
---

## Einleitung

Kunden lösen einen Gutschein an der Kasse ein.

## Anforderungen

### Anforderung 1: Gutschein einlösen

**User Story:** Als Kunde möchte ich einen Gutschein einlösen, damit ich weniger bezahle.

#### Akzeptanzkriterien

1. WENN der Kunde einen gültigen Gutschein eingibt, MUSS die Kasse den Wert vom Betrag abziehen
2. FALLS der Gutschein abgelaufen ist, DANN MUSS die Kasse den Gutschein ablehnen und das Ablaufdatum anzeigen
3. Die Kasse MUSS je Bestellung einen einzigen Gutschein annehmen
`

describe('a project whose documents are in German (LNG-3)', () => {
  test('the prompt says the language, with the German headings and keywords; a project in English has none of it', async () => {
    const turn = await chatOf().ask('Add a requirement on vouchers', oneAnswer())
    expect(turn.prompt).toContain('The project writes its documents in German (Deutsch).')
    for (const word of ['Akzeptanzkriterien', 'Anforderung', 'WENN', 'MUSS', 'DARF NICHT']) expect(turn.prompt).toContain(word)
    expect(turn.prompt.indexOf('## The language of the documents')).toBeLessThan(turn.prompt.lastIndexOf('Add a requirement on vouchers'))
    const english = await startSkillChat({ fixture: loadSkillFixture('greenfield-lockout') }).ask('Add a requirement', scriptedSkillModel([[{ text: 'Done.' }]]))
    expect(english.prompt).not.toContain('## The language of the documents')
  })

  test('a new spec drafted from an English note: its title and its other documents are in German, and its criteria pass', async () => {
    const chat = chatOf({ contextDocumentId: null })
    const turn = await chat.ask(
      'Write a spec for vouchers, from our note.',
      oneAnswer(call('read_knowledge_file', { fileId: vouchers.id }), readRules, call('propose_document', { type: 'spec', flow: 'requirements-first', title: 'Gutscheine', summary: 'Gutscheine an der Kasse einlösen', markdown: DRAFT })),
    )
    expect(refusedCalls(chat.turns)).toEqual([])
    const [requirementsDoc, designDoc, tasksDoc] = chat.create(turn.proposals[0]!.id)
    expect(requirementsDoc!.markdown).toStartWith('---\nlanguage: de\n---\n\n# Anforderungsdokument: Gutscheine\n\n## Einleitung\n')
    expect(designDoc!.markdown).toStartWith('# Designdokument: Gutscheine\n')
    expect(tasksDoc!.markdown).toStartWith('# Umsetzungsplan: Gutscheine\n')
    expect(findings(requirementsDoc!.markdown)).toEqual([])
    expect(parseRequirementsMd(requirementsDoc!.markdown).requirements[0]!.criteria.map((c) => c.id)).toEqual(['1.1', '1.2', '1.3'])
  })

  test('refining a German document: the vague criterion is found, and its replacement passes', async () => {
    const on = (markdown: string) => findings(markdown).filter((message) => message.includes('1.3'))
    expect(on(requirements.markdown).length).toBeGreaterThan(0)
    const chat = chatOf()
    const vague = 'Die Kasse sollte schnell sein'
    const better = 'WENN der Kunde Bezahlen drückt, MUSS die Kasse das Ergebnis innerhalb von 3 Sekunden anzeigen'
    const turn = await chat.ask(
      'Make criterion 1.3 testable: we agreed on 3 seconds.',
      oneAnswer(call('suggest_spec_change', { document: requirements.id, kind: 'replace', quote: { exact: vague }, text: better, note: 'Drei Sekunden, wie vereinbart' })),
    )
    expect(refusedCalls(chat.turns)).toEqual([])
    expect(turn.suggestions.map((s) => [s.documentId, s.input.kind])).toEqual([[requirements.id, 'replace']])
    expect(on(requirements.markdown.replace(vague, better))).toEqual([])
  })

  test('Review requirements comments on German criteria by their own words', async () => {
    const chat = chatOf()
    const turn = await chat.ask(
      'Review these requirements.',
      oneAnswer(
        call('list_document_comments', { document: requirements.id }),
        call('comment_on_document', { document: requirements.id, quote: { exact: 'Die Kasse sollte schnell sein' }, kind: 'unclear', body: '„Schnell“ hat keine Zahl. Wie viele Sekunden darf es dauern?' }),
        call('comment_on_document', { document: requirements.id, quote: { exact: 'MUSS die Kasse die Karte belasten' }, kind: 'missing', body: 'Kein Kriterium sagt, was geschieht, wenn die Karte abgelehnt wird.' }),
      ),
      { chosen: 'review-requirements' },
    )
    expect(refusedCalls(chat.turns)).toEqual([])
    expect(turn.prompt).toContain('<skill name="review-requirements"')
    // RVW-3: the kind is a field, which the page says in its reader's language, so no English label stands in the German text
    expect(turn.comments.map((c) => [c.kind, c.quote])).toEqual([['unclear', 'Die Kasse sollte schnell sein'], ['missing', 'MUSS die Kasse die Karte belasten']])
    expect(turn.comments.map((c) => reviewLabelOf(c.body))).toEqual([null, null])
  })
})
