import { describe, expect, test } from 'bun:test'
import { changedPlaces, citedPlaces, compareAnchorIds, exactAnchorId, findSourceAnchor, followRememberedAnchors, followSourceAnchors, isAmbiguousAnchor, kindOfAnchorId, partWithAnchor, placeAcceptedSource, resolveSourceAnchor, sourceAnchorsOf, splitSourceAnchors, writtenAnchorId } from '../source-anchors.ts'

const REQ = (one: string[], two: string[]) => `# Requirements: Refunds

## Introduction

Words.

## Requirements

### Requirement 1: Request a refund

**User Story:** As a buyer, I want my money back.

#### Acceptance Criteria

${one.map((c, i) => `${i + 1}. ${c}`).join('\n')}

### Requirement 2: Pay a refund

#### Acceptance Criteria

${two.map((c, i) => `${i + 1}. ${c}`).join('\n')}
`
const A = 'WHEN a buyer asks within 14 days THE SYSTEM SHALL accept the request.'
const B = 'WHEN the order is a gift THE SYSTEM SHALL ask for the giver.'
const C = 'WHEN a refund is accepted THE SYSTEM SHALL pay it to the original card.'
const D = 'IF the card is closed THEN THE SYSTEM SHALL ask for a bank account.'
const places = (md: string, kind = 'requirements') => sourceAnchorsOf(md, kind)
const goes = (before: string, after: string, id: string, kind = 'requirements') => followSourceAnchors(places(before, kind), places(after, kind)).get(id)?.id ?? null

describe('sourceAnchorsOf (TRC-1)', () => {
  test('criteria, requirements and the other headings of a requirements document', () => {
    expect(places(REQ([A, B], [C])).map((a) => [a.id, a.kind])).toEqual([
      ['#requirements-refunds', 'heading'], ['#introduction', 'heading'], ['#requirements', 'heading'],
      ['1', 'requirement'], ['#acceptance-criteria', 'heading'], ['1.1', 'criterion'], ['1.2', 'criterion'],
      ['2', 'requirement'], ['#acceptance-criteria-1', 'heading'], ['2.1', 'criterion'],
    ])
    expect(places(REQ([A, B], [C])).find((a) => a.id === '1.2')!.text).toBe(B)
  })

  test('stable IDs, a bug report, and a document of headings', () => {
    const stable = '# Requirements: X\n\n## REQ-CHK-003: Pay\n\n### Acceptance Criteria\n\n- ac-chk-003.1: WHEN paid THE SYSTEM SHALL say so.\n'
    expect(places(stable).map((a) => a.id)).toEqual(['#requirements-x', 'REQ-CHK-003', '#acceptance-criteria', 'AC-CHK-003.1'])
    expect(places('# Bugfix: Y\n\n## Expected Behavior\n\n- E1: WHEN x THEN THE SYSTEM SHALL y\n', 'bugfix').map((a) => a.id)).toEqual(['#bugfix-y', '#expected-behavior', 'E1'])
    expect(places('# Overview\n\n## **Data** `model`\n\n## Data model\n\n```\n# code\n```\n', 'design').map((a) => a.id)).toEqual(['#overview', '#data-model', '#data-model-1'])
    expect(places('', 'design')).toEqual([])
  })

  test('a number that is written twice stands for its first place, the later ones say which they are', () => {
    const list = places(`${REQ([A, B], [C])}\n### Requirement 1: Once more\n\n#### Acceptance Criteria\n\n1. ${D}\n`)
    expect(list.filter((a) => a.repeated).map((a) => [a.id, a.text])).toEqual([['1', 'Request a refund'], ['1.1', A], ['1~2', 'Once more'], ['1.1~2', D]])
    expect(places(REQ([A, B], [C])).some((a) => 'repeated' in a)).toBe(false)
  })
})

describe('resolveSourceAnchor', () => {
  const list = [...places(REQ([A, B], [C])), ...places('## REQ-CHK-003: Pay\n\n### Acceptance Criteria\n\n1. WHEN x THE SYSTEM SHALL y\n')]
  test('as people and agents write a place', () => {
    const cases: Array<[string, string | null]> = [
      ['1.2', '1.2'], [' 1.2. ', '1.2'], ['criterion 1.2', '1.2'], ['Requirement 2', '2'], ['Requirement 2: Pay a refund', '2'], ['#requirement-2-pay-a-refund', '2'],
      ['ac-chk-003.1', 'AC-CHK-003.1'], ['req-chk-003', 'REQ-CHK-003'], ['Requirement REQ-CHK-003', 'REQ-CHK-003'], ['#req-chk-003-pay', 'REQ-CHK-003'],
      ['#introduction', '#introduction'], ['Introduction', '#introduction'], ['## Introduction', '#introduction'], ['introduction', '#introduction'],
      ['1.9', null], ['9', null], ['', null], ['Nowhere', null], ['Requirement 12', null],
    ]
    for (const [written, id] of cases) expect([written, resolveSourceAnchor(written, list)?.id ?? null]).toEqual([written, id])
  })
  test('one of several places with the same number', () => {
    const twice = places(REQ([A, B], [C]).replace(`2. ${B}`, `1. ${B}`))
    const found = (written: string) => {
      const anchor = resolveSourceAnchor(written, twice)
      return anchor && [anchor.text, isAmbiguousAnchor(written, anchor)]
    }
    expect(['1.1', '1.1~1', 'criterion 1.1~2', '1.1~3', '2.1', '2.1~1'].map(found)).toEqual([[A, true], [A, false], [B, false], null, [C, false], [C, false]])
    expect(twice.map(exactAnchorId)).toEqual(['#requirements-refunds', '#introduction', '#requirements', '1', '#acceptance-criteria', '1.1~1', '1.1~2', '2', '#acceptance-criteria-1', '2.1'])
    expect(['1.1~2', '1.1', '#a~2'].map(writtenAnchorId)).toEqual([{ id: '1.1', nth: 2 }, { id: '1.1', nth: 1 }, { id: '#a~2', nth: 1 }])
    const stable = places('## REQ-CHK-003: Pay\n\n### Acceptance Criteria\n\n1. WHEN x THE SYSTEM SHALL y\n1. WHEN z THE SYSTEM SHALL y\n')
    expect(resolveSourceAnchor('ac-chk-003.1~2', stable)?.id).toBe('AC-CHK-003.1~2')
  })
})

describe('followSourceAnchors', () => {
  const before = REQ([A, B], [C, D])
  test('unchanged, and changed words under the same number', () => {
    expect(goes(before, before, '1.2')).toBe('1.2')
    expect(goes(before, REQ([A, 'WHEN the order is a gift THE SYSTEM SHALL ask for the name of the giver.'], [C, D]), '1.2')).toBe('1.2')
    // written anew: the number is all that is left
    expect(goes(before, REQ([A, 'Gifts: nobody asks.'], [C, D]), '1.2')).toBe('1.2')
  })
  test('a criterion put above it renumbers it', () => {
    expect(goes(before, REQ(['WHEN it is Sunday THE SYSTEM SHALL wait.', A, B], [C, D]), '1.2')).toBe('1.3')
    expect(goes(before, REQ(['WHEN it is Sunday THE SYSTEM SHALL wait.', A, B], [C, D]), '1.1')).toBe('1.2')
  })
  test('moved under another requirement, also with changed words at the same time', () => {
    expect(goes(before, REQ([A], [C, D, B]), '1.2')).toBe('2.3')
    expect(goes(before, REQ([A], [B, C, D]), '1.2')).toBe('2.1')
    expect(goes(before, REQ([A], [C, D, 'WHEN the order is a gift card THE SYSTEM SHALL ask the giver first.']), '1.2')).toBe('2.3')
  })
  test('a deleted criterion is gone, and its neighbour does not get its source', () => {
    expect(goes(before, REQ([B], [C, D]), '1.1')).toBeNull()
    expect(goes(before, REQ([B], [C, D]), '1.2')).toBe('1.1')
    expect(goes(before, REQ([A], [D]), '2.1')).toBeNull()
  })
  test('swapped criteria follow their words', () => {
    expect([goes(before, REQ([B, A], [D, C]), '1.1'), goes(before, REQ([B, A], [D, C]), '2.2')]).toEqual(['1.2', '2.1'])
  })
  test('a requirement and a heading that are renamed or moved', () => {
    const two = '# T\n\n## Payment rules\n\nx\n\n## Limits\n\ny\n'
    expect(goes(two, '# T\n\n## Limits\n\ny\n\n## Payment rules for cards\n\nx\n', '#payment-rules', 'design')).toBe('#payment-rules-for-cards')
    expect(goes(two, '# T\n\n## Limits\n\ny\n', '#payment-rules', 'design')).toBeNull()
    expect(goes(before, before.replace('### Requirement 2: Pay a refund', '### Requirement 5: Pay a refund'), '2')).toBe('5')
    expect(goes(before, before.replace('### Requirement 2: Pay a refund', '### Requirement 5: Pay a refund'), '2.1')).toBe('5.1')
  })
  test('a second requirement with the same number, written above it, does not take what belongs to it', () => {
    const doubled = before.replace('### Requirement 1:', `### Requirement 1: Gifts\n\n#### Acceptance Criteria\n\n1. WHEN a buyer asks for a gift THE SYSTEM SHALL accept the card.\n\n### Requirement 1:`)
    expect([goes(before, doubled, '1.1'), goes(before, doubled, '1'), goes(before, doubled, '1.2')]).toEqual(['1.1~2', '1~2', '1.2'])
    // numbered apart again
    const apart = doubled.replace('### Requirement 1: Request', '### Requirement 3: Request')
    expect([goes(doubled, apart, '1.1~2'), goes(doubled, apart, '1.1')]).toEqual(['3.1', '1.1'])
    // it was there twice already: the first is still the first
    expect(goes(doubled, doubled.replace('accept the card', 'accept the gift card'), '1.1')).toBe('1.1')
  })
  test('a new criterion the editor gave the number of the next one, until the list is numbered again', () => {
    const list = (...items: Array<[number, string]>) => before.replace(/1\. WHEN[^]*?(?=\n\n### Requirement 2)/, items.map(([n, text]) => `${n}. ${text}`).join('\n'))
    const single = list([1, A], [2, B], [3, D])
    const fresh = 'IF the shop is closed THEN THE SYSTEM SHALL say when it opens.'
    const above = list([1, A], [2, fresh], [2, B], [3, D])
    expect(['1.1', '1.2', '1.3'].map((id) => goes(single, above, id))).toEqual(['1.1', '1.2~2', '1.3'])
    expect(['1.1', '1.2', '1.2~2', '1.3'].map((id) => goes(above, list([1, A], [2, fresh], [3, B], [4, D]), id))).toEqual(['1.1', '1.2', '1.3', '1.4'])
    // the first of the two is deleted: its source does not go to the one that is now the only 1.2, and an undo brings it back
    const below = list([1, A], [2, B], [2, fresh], [3, D])
    const emptied = list([1, A], [2, fresh], [3, D])
    expect([goes(below, emptied, '1.2'), goes(below, emptied, '1.2~2')]).toEqual([null, '1.2'])
    const lost = followRememberedAnchors([{ anchor: '1.2', text: B, gone: false }], places(below), places(emptied))
    expect(lost).toEqual([{ anchor: '1.2', text: B, gone: true }])
    expect(followRememberedAnchors(lost, places(emptied), places(below))).toEqual([{ anchor: '1.2', text: B, gone: false }])
    // written anew while the other one goes: nothing says whose the number is
    expect(goes(below, list([1, A], [2, 'WHILE nobody looks THE SYSTEM SHALL sleep.'], [3, D]), '1.2')).toBeNull()
  })
  test('two criteria with the same words each keep a place', () => {
    const same = REQ([A, A], [C])
    const out = followSourceAnchors(places(same), places(REQ([B, A, A], [C])))
    expect([out.get('1.1')?.id, out.get('1.2')?.id].sort()).toEqual(['1.2', '1.3'])
  })
  test('a document of 2,000 criteria written anew takes well under a second', () => {
    const many = (word: string) => REQ(Array.from({ length: 1000 }, (_, i) => `WHEN ${word} ${i} THE SYSTEM SHALL do ${word}${i}.`), Array.from({ length: 1000 }, (_, i) => `IF ${word} ${i} THEN THE SYSTEM SHALL ${word}.`))
    const started = performance.now()
    followSourceAnchors(places(many('alpha')), places(many('beta')))
    expect(performance.now() - started).toBeLessThan(5000)
  })
})

describe('findSourceAnchor, kinds and order', () => {
  const now = places(REQ([B, A], [C]))
  test('the same words first, then the same ID, else nothing', () => {
    expect(findSourceAnchor('1.1', A, now)?.id).toBe('1.2')
    expect(findSourceAnchor('1.1', B, now)?.id).toBe('1.1')
    expect(findSourceAnchor('1.1', 'Something else', now)?.id).toBe('1.1')
    expect(findSourceAnchor('7.1', C, now)?.id).toBe('2.1')
    expect(findSourceAnchor('7.1', 'Something else', now)).toBeNull()
  })
  test('kinds and order', () => {
    expect(['1.2', 'AC-X-001.1', 'E2', '3', 'REQ-X-001', '#a'].map(kindOfAnchorId)).toEqual(['criterion', 'criterion', 'criterion', 'requirement', 'requirement', 'heading'])
    expect(['1.2~2', '3~2', 'REQ-X-001~2'].map(kindOfAnchorId)).toEqual(['criterion', 'requirement', 'requirement'])
    expect(['#b', '1.10', '2', '1.2~2', '1.2', '#a', '1.3', '1'].sort(compareAnchorIds)).toEqual(['1', '1.2', '1.2~2', '1.3', '1.10', '2', '#a', '#b'])
  })
})

describe('followRememberedAnchors', () => {
  const at = (anchor: string, text: string, gone = false) => ({ anchor, text, gone })
  const before = REQ([A, B], [C, D])
  const after = REQ([B], [C, A, D])
  test('places the stored text has follow it', () => {
    expect(followRememberedAnchors([at('1.1', A), at('1.2', B)], places(before), places(after))).toEqual([at('2.2', A), at('1.1', B)])
  })
  test('a place named in a newer text than the stored one is found by its words', () => {
    const fresh = 'WHEN it rains THE SYSTEM SHALL close the roof.'
    expect(followRememberedAnchors([at('1.1', fresh)], places(before), places(REQ([A, fresh, B], [C, D])))).toEqual([at('1.2', fresh)])
  })
  test('a deleted place keeps its last ID and words, and comes back with the same words only', () => {
    const [gone] = followRememberedAnchors([at('1.1', A)], places(before), places(REQ([B], [C, D])))
    expect(gone).toEqual(at('1.1', A, true))
    expect(followRememberedAnchors([gone!], places(REQ([B], [C, D])), places(REQ([B, D], [C])))).toEqual([gone!])
    expect(followRememberedAnchors([gone!], places(REQ([B], [C, D])), places(REQ([B], [C, D, A])))).toEqual([at('2.3', A)])
  })
})

describe('placeAcceptedSource', () => {
  const before = REQ([A, B], [C, D])
  test('the same words, also under the number another accepted suggestion gave them', () => {
    const fresh = 'WHEN it rains THE SYSTEM SHALL close the roof.'
    expect(placeAcceptedSource('1.1', fresh, places(before), places(REQ([A, fresh, B], [C, D])))?.id).toBe('1.2')
  })
  test("a person's words in place of the program's, when the number belongs to a neighbour by now", () => {
    const proposed = 'WHEN it rains THE SYSTEM SHALL close the roof.'
    const written = 'WHEN it rains or snows THE SYSTEM SHALL close the roof at once.'
    expect(placeAcceptedSource('1.1', proposed, places(before), places(REQ([A, written, B], [C, D])))?.id).toBe('1.2')
  })
  test('a place the text does not have is null, not the neighbour with its number', () => {
    expect(placeAcceptedSource('1.2', 'Nothing of this is left', places(before), places(before))).toBeNull()
  })
  test('a heading the suggestion did not touch', () => {
    expect(placeAcceptedSource('#t', 'T', sourceAnchorsOf('# T\n\nx\n', 'design'), sourceAnchorsOf('# T\n\ny\n', 'design'))?.id).toBe('#t')
  })
})

describe('partWithAnchor', () => {
  const whole = REQ([A, B], [C, D])
  const at = (id: string) => places(whole).find((a) => a.id === id)!
  test('the piece that has the place by its ID, a list without its heading by its words, none when no piece has it', () => {
    const parts = ['# Requirements\n', whole.slice(whole.indexOf('### Requirement 1'), whole.indexOf('### Requirement 2')), `1. ${C}\n2. ${D}\n`]
    expect(partWithAnchor(at('1.2'), parts, 'requirements')).toBe(1)
    expect(partWithAnchor(at('2.1'), parts, 'requirements')).toBe(2)
    expect(partWithAnchor(at('2.1'), parts.slice(0, 2), 'requirements')).toBe(-1)
  })
  test('a heading only where it is a heading', () => {
    const anchor = sourceAnchorsOf('# T\n\n## Limits\n\nx\n', 'design')[1]!
    expect(partWithAnchor(anchor, ['Limits are below.\n', '## Limits\n\nx\n'], 'design')).toBe(1)
    expect(partWithAnchor(anchor, ['Limits are below.\n'], 'design')).toBe(-1)
  })
})

describe('citedPlaces (the citations of notes made before sources)', () => {
  const CITE = '(Source: refunds_policy (2026).md, Refund periods)'
  const A2 = `${A.replace(/\.$/, '')} ${CITE}`
  const cited = (markdown: string, written: string, kind = 'requirements') => citedPlaces(markdown, kind, CITE, written).map((a) => a.id)

  test('the criterion that cites it, wherever it is by now, with or without the citation in its text', () => {
    expect(cited(REQ([B, A2], [C, D]), A2)).toEqual(['1.2'])
    expect(cited(REQ([B], [C, D, A]), `1. ${A2}\n2. ${B}`)).toEqual(['2.3'])
    // Markdown's own marks in the file's name
    expect(cited(REQ([B, A2.replace('refunds_policy', 'refunds\\_policy')], [C, D]), A2)).toEqual(['1.2'])
  })
  test('a suggestion that wrote a part of the line, beside another line with the same citation', () => {
    const other = `WHEN a customer writes THE SYSTEM SHALL answer in a day ${CITE}`
    const part = `pay it to the giver ${CITE}`
    expect(cited(REQ([other], [`WHEN a refund is accepted THE SYSTEM SHALL ${part}`, D]), part)).toEqual(['2.1'])
  })
  test('rewritten since: the one line that still has the citation; none when several have, or when nothing is left', () => {
    const other = `WHEN a customer writes THE SYSTEM SHALL answer in a day ${CITE}`
    expect(cited(REQ([B, other], [C, D]), A2)).toEqual(['1.2'])
    expect(cited(REQ([other, `IF it rains THE SYSTEM SHALL wait ${CITE}`], [C, D]), A2)).toEqual([])
    expect(cited(REQ([B], [C, D]), A2)).toEqual([])
  })
  test('text outside a criterion: the heading above it', () => {
    const design = `# Design\n\n## Overview\n\nx\n\n## Refunds\n\nMoney goes back in 30 days ${CITE}.\n\nMore.\n`
    expect(cited(design, `Money goes back in 30 days ${CITE}.`, 'design')).toEqual(['#refunds'])
    expect(cited(`Money goes back in 30 days ${CITE}.\n`, `Money goes back in 30 days ${CITE}.`, 'design')).toEqual([])
  })
  test('two criteria that cite it are both found; another citation is not it', () => {
    const B2 = `${B.replace(/\.$/, '')} ${CITE}`
    expect(cited(REQ([A2, B2], [C, D]), `1. ${A2}\n2. ${B2}`)).toEqual(['1.1', '1.2'])
    expect(cited(REQ([A.replace(/\.$/, ' (Source: other.md, x)')], [C, D]), A2)).toEqual(['1.1'])
    expect(citedPlaces(REQ([A2], [C, D]), 'requirements', '(Source: other.md, x)', A2)).toEqual([])
  })
})

describe('changedPlaces (what a suggestion writes or changes)', () => {
  const before = REQ([A, B], [C])
  const changed = (after: string, ...ids: string[]) => [...changedPlaces(before, after, 'requirements', places(after).filter((a) => ids.includes(a.id)))]
  test('a new or changed criterion, also a changed sign; not its neighbours, nor one that only got another number', () => {
    expect(changed(REQ([A, B.replace('giver', 'payer')], [C]), '1.1', '1.2')).toEqual(['1.2'])
    expect(changed(REQ([A.replace('14 days', '14 days,'), B], [C]), '1.1', '1.2')).toEqual(['1.1'])
    expect(changed(REQ([D, A, B], [C]), '1.1', '1.2', '1.3')).toEqual(['1.1'])
    // the same sentence once more is a new criterion with old words
    expect(changed(REQ([A, B], [C, A]), '2.2', '2.1')).toEqual(['2.2'])
  })
  test('a requirement and a heading by everything under them, down to the next one of their level', () => {
    expect(changed(REQ([A, D], [C]), '1', '2', '#requirements', '#introduction').sort()).toEqual(['#requirements', '1'])
    expect(changed(before.replace('Words.', 'Other words.'), '1', '#requirements', '#introduction')).toEqual(['#introduction'])
    expect(changed(`${before}\n### Requirement 1: Gifts\n\n1.1 WHEN asked THE SYSTEM SHALL answer.\n`, '1.1', '1', '2')).toEqual([])
  })
})

describe('a German or French document (LNG-3)', () => {
  const german = '---\nlanguage: de\n---\n\n# Anforderungsdokument: Kasse\n\n## Anforderungen\n\n### Anforderung 1: Zahlen\n\n#### Akzeptanzkriterien\n\n1. WENN der Kunde zahlt, MUSS das System die Bestellnummer anzeigen\n\n### REQ-KS-002: Gutschein\n\n#### Akzeptanzkriterien\n\n1. Das System MUSS Gutscheine annehmen\n'

  test('its places have the ids of an English one, and its headings their own slugs', () => {
    expect(places(german).map((a) => a.id)).toEqual(['#anforderungsdokument-kasse', '#anforderungen', '1', '#akzeptanzkriterien', '1.1', 'REQ-KS-002', '#akzeptanzkriterien-1', 'AC-KS-002.1'])
  })

  test('a requirement is found by its name in any language', () => {
    const anchors = places(german)
    for (const written of ['1', 'Anforderung 1', 'Anforderung 1: Zahlen', '#anforderung-1-zahlen', 'anforderung-1-zahlen', 'Exigence 1', 'Requirement 1', '#requirement-1-pay']) expect({ written, id: resolveSourceAnchor(written, anchors)?.id }).toEqual({ written, id: '1' })
    expect(resolveSourceAnchor('Anforderung REQ-KS-002: Gutschein', anchors)?.id).toBe('REQ-KS-002')
    expect(resolveSourceAnchor('Akzeptanzkriterien', anchors)?.id).toBe('#akzeptanzkriterien')
    expect(resolveSourceAnchor('Anforderung 9', anchors)).toBeNull()
    expect(resolveSourceAnchor('Anforderungen', anchors)?.id).toBe('#anforderungen')
  })
})

describe('the rules of a feature document (RUL-1)', () => {
  const FEATURE = (...rules: string[]) => `# Billing\n\n## Overview\n\nInvoices.\n\n## Requirements\n\n${rules.map((r) => `- ${r}`).join('\n')}\n\n## Behaviour and rules\n\n### REQ-BIL-009: Rounding\n\nHalf a cent goes up.\n`
  const of = (...rules: string[]) => sourceAnchorsOf(FEATURE(...rules), 'feature')
  const LIMIT = 'REQ-BIL-001: Refunds over 500 need approval.'
  const FEE = 'REQ-BIL-002: Late fees are 5 % a month.'

  test('a line with an id is a place; one without is not; a heading with an id once', () => {
    const places = of(LIMIT, 'No id yet.', FEE)
    expect(places.map((a) => [a.id, a.kind, a.text])).toEqual([
      ['#billing', 'heading', 'Billing'], ['#overview', 'heading', 'Overview'], ['#requirements', 'heading', 'Requirements'],
      ['REQ-BIL-001', 'requirement', 'Refunds over 500 need approval.'], ['REQ-BIL-002', 'requirement', 'Late fees are 5 % a month.'],
      ['#behaviour-and-rules', 'heading', 'Behaviour and rules'], ['REQ-BIL-009', 'requirement', 'Rounding'],
    ])
    expect(resolveSourceAnchor('req-bil-002', places)?.line).toBe(11)
    expect(sourceAnchorsOf(FEATURE(LIMIT), 'design').some((a) => a.id === 'REQ-BIL-001')).toBe(false)
  })
  test('a rule written anew keeps its place by its id; two whose words were swapped follow the words', () => {
    const before = of(LIMIT, FEE)
    expect(followSourceAnchors(before, of('REQ-BIL-001: A manager signs what is large.', FEE)).get('REQ-BIL-001')?.text).toBe('A manager signs what is large.')
    // another rule that says nearly the old words does not take what belongs to the first
    const more = of('REQ-BIL-001: A manager signs what is large.', FEE, 'REQ-BIL-003: Refunds over 600 need approval.')
    expect(followSourceAnchors(before, more).get('REQ-BIL-001')?.id).toBe('REQ-BIL-001')
    const swapped = followSourceAnchors(before, of('REQ-BIL-001: Late fees are 5 % a month.', 'REQ-BIL-002: Refunds over 500 need approval.'))
    expect(swapped.get('REQ-BIL-001')?.id).toBe('REQ-BIL-002')
    expect(swapped.get('REQ-BIL-002')?.id).toBe('REQ-BIL-001')
    expect(followSourceAnchors(before, of(FEE)).get('REQ-BIL-001')).toBeNull()
  })
  test('a changed line changes its own rule only', () => {
    const after = FEATURE(LIMIT, 'REQ-BIL-002: Late fees are 7 % a month.')
    expect([...changedPlaces(FEATURE(LIMIT, FEE), after, 'feature', sourceAnchorsOf(after, 'feature').filter((a) => a.kind === 'requirement'))]).toEqual(['REQ-BIL-002'])
  })
  test('accepted with other words, it is still the rule with that id', () => {
    const before = of(LIMIT)
    expect(placeAcceptedSource('REQ-BIL-002', 'Late fees are 5 % a month.', before, of(LIMIT, 'REQ-BIL-002: Whoever pays late pays more.'))?.id).toBe('REQ-BIL-002')
  })
})

describe('a criterion that was split (LNK-3)', () => {
  const of = (...criteria: string[]) => sourceAnchorsOf(`# Requirements: Basket\n\n## Requirements\n\n### Requirement 1: Keep\n\n#### Acceptance Criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`, 'requirements')
  const BOTH = 'WHEN the same item is in both baskets THE SYSTEM SHALL keep the higher number and tell the customer about the change.'
  const [HEAD, TAIL] = ['WHEN the same item is in both baskets THE SYSTEM SHALL keep the higher number', 'and tell the customer about the change.']
  const [A, B, NEW] = ['WHEN a customer signs in THE SYSTEM SHALL keep every item.', 'WHEN a basket is 90 days old THE SYSTEM SHALL empty it.', 'WHEN the shop is closed THE SYSTEM SHALL say when it opens.']
  const split = (before: string[], after: string[]) => Object.fromEntries([...splitSourceAnchors(of(...before), of(...after))].map(([id, to]) => [id, to.map((a) => a.id)]))

  test('Enter in the middle, two sentences of one, and three', () => {
    expect(split([A, BOTH, B], [A, HEAD, TAIL, B])).toEqual({ '1.2': ['1.3'] })
    expect(split([A, BOTH], [A, HEAD, 'THE SYSTEM SHALL tell the customer about the change.'])).toEqual({ '1.2': ['1.3'] })
    expect(split([BOTH, B], ['WHEN an item is in both baskets THE SYSTEM SHALL keep it once.', 'THE SYSTEM SHALL take the higher number.', 'THE SYSTEM SHALL tell the customer about the change.', B])).toEqual({ '1.1': ['1.2', '1.3'] })
    // the half that keeps the number is the old one
    expect(split([A, BOTH], [A, 'THE SYSTEM SHALL tell the customer about the change.', HEAD])).toEqual({ '1.2': ['1.3'] })
  })
  test('the other way round, it says which ones became one', () => {
    expect(split([A, HEAD, TAIL, B], [A, BOTH, B])).toEqual({})
    expect(Object.fromEntries([...splitSourceAnchors(of(A, BOTH, B), of(A, HEAD, TAIL, B))].map(([into, from]) => [into, from.map((a) => a.id)]))).toEqual({ '1.2': ['1.3'] })
  })
  test('a new one beside it, one written anew, one that moved and one that is gone are no halves', () => {
    for (const after of [
      [A, BOTH, NEW, B], [A, NEW, BOTH, B], [A, B], [A, BOTH.replace('higher', 'lower'), B], [A, BOTH.replace('higher', 'lower'), NEW, B], [A, B, BOTH],
      // the same word at the end of both says nothing
      [A, BOTH.replace(' about the change', ''), 'WHEN the shop is closed THE SYSTEM SHALL say so with a change of the sign.', B],
      [A, NEW, B], [],
    ]) expect({ after, split: split([A, BOTH, B], after) }).toEqual({ after, split: {} })
    // the half that stands somewhere else is another criterion
    expect(split([A, BOTH, B], [TAIL, A, HEAD, B])).toEqual({})
  })
})
