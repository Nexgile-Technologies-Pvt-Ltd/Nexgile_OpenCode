/** RUL-1: writing the ids of a feature's rules, and settling the ids of a text an agent wrote. */
import { describe, expect, test } from 'bun:test'
import { droppedRuleIds, highestNumbers, idsOfPassage, isTextButNumbers, misplacedRequirements, repeatedRuleIds, replaceRuleIds, ruleIdsOf, rulePrefixFor, rulesWithoutId, settleRuleIds, writeRuleIds } from '../feature-rule-ids.ts'
import { parseFeatureRules } from '../feature-rules.ts'
import { newFeatureMarkdown } from '../features.ts'

const FEATURE = (requirements: string, behaviour: string) => `# Billing\n\n## Overview\n\nInvoices.\n\n## Requirements\n\n${requirements}\n\n## Behaviour and rules\n\n${behaviour}\n\n## Out of scope\n\n- Tax.\n`
const NUMBERED = FEATURE('- REQ-BIL-001: Refunds over 500 need approval.\n- REQ-BIL-002: An invoice has a number.\n  - REQ-BIL-003: The number never changes.', 'REQ-BIL-004: Late fees are 5 % a month.')

const number = (markdown: string, first = 1) => writeRuleIds(markdown, new Map(rulesWithoutId(markdown).map((r, i) => [r.line, `REQ-BIL-${String(first + i).padStart(3, '0')}`])))

describe('writing ids', () => {
  test('in front of the words: after the bullet, the number, the checkbox; a paragraph; a nested item; nothing else changes', () => {
    const plain = FEATURE('- Refunds over 500 need approval.\n- [ ] An invoice has a number.\n  - The number never changes.\n1. **Bold** words', 'Late fees are 5 % a month.\n\nThe cases are:\n\n* one case')
    expect(number(plain)).toBe(
      FEATURE('- REQ-BIL-001: Refunds over 500 need approval.\n- [ ] REQ-BIL-002: An invoice has a number.\n  - REQ-BIL-003: The number never changes.\n1. REQ-BIL-004: **Bold** words', 'REQ-BIL-005: Late fees are 5 % a month.\n\nThe cases are:\n\n* REQ-BIL-006: one case'),
    )
    expect(rulesWithoutId(number(plain))).toEqual([])
    expect(parseFeatureRules(number(plain)).map((r) => r.text)).toEqual(parseFeatureRules(plain).map((r) => r.text))
  })
  test('Windows line endings and front matter stay as they are', () => {
    const plain = `---\r\nowner: x\r\n---\r\n${FEATURE('- One rule.', 'Another.').replace(/\n/g, '\r\n')}`
    const out = number(plain)
    expect(out.replace(/REQ-BIL-\d{3}: /g, '')).toBe(plain)
    expect(ruleIdsOf(out)).toEqual(['REQ-BIL-001', 'REQ-BIL-002'])
  })
  test('a new feature document has nothing to number; one with every id neither', () => {
    expect(rulesWithoutId(newFeatureMarkdown('Billing'))).toEqual([])
    expect(rulesWithoutId(NUMBERED)).toEqual([])
    expect(writeRuleIds(NUMBERED, new Map())).toBe(NUMBERED)
  })
  test('other ids: at the start of a rule only, bold ones and headings too, never inside a sentence', () => {
    const text = FEATURE('- **REQ-BIL-001:** Refunds (see REQ-BIL-001).\n\n### REQ-BIL-002: Numbers\n\nREQ-BIL-0010: Other.', 'x')
    expect(replaceRuleIds(text, new Map([['REQ-BIL-001', 'REQ-PAY-007'], ['REQ-BIL-002', 'REQ-PAY-008']]))).toBe(
      FEATURE('- **REQ-PAY-007:** Refunds (see REQ-PAY-007).\n\n### REQ-PAY-008: Numbers\n\nREQ-BIL-0010: Other.', 'x'),
    )
  })
  test('two ids change places at once; paths, addresses and longer names stay', () => {
    const text = FEATURE('- REQ-A-001: One, as REQ-A-002.\n- REQ-A-002: Two (docs/REQ-A-001.md, https://x.test/#REQ-A-001, REQ-A-001-old, REQ-A-001.md).', 'x')
    expect(replaceRuleIds(text, new Map([['REQ-A-001', 'REQ-A-002'], ['REQ-A-002', 'REQ-A-001']]))).toBe(
      FEATURE('- REQ-A-002: One, as REQ-A-001.\n- REQ-A-001: Two (docs/REQ-A-001.md, https://x.test/#REQ-A-001, REQ-A-001-old, REQ-A-001.md).', 'x'),
    )
  })
  test('the ids a passage writes: at the start of its lines, not those it only names', () => {
    expect(idsOfPassage('- REQ-A-001: One (see REQ-A-009).\r\n  - [ ] **req-a-002**: Two\n\n### REQ-A-003: Three\nREQ-A-004: Four\nREQ-A-001: again\nSee REQ-A-010.')).toEqual(['REQ-A-001', 'REQ-A-002', 'REQ-A-003', 'REQ-A-004'])
    expect(idsOfPassage('')).toEqual([])
  })
  test('ids a new text dropped from rules that stay; a rule taken out drops nothing', () => {
    expect(droppedRuleIds(NUMBERED, NUMBERED)).toEqual([])
    expect(droppedRuleIds(NUMBERED, NUMBERED.replace('REQ-BIL-001: Refunds over 500 need', 'Refunds over 700 need'))).toEqual(['REQ-BIL-001'])
    expect(droppedRuleIds(NUMBERED, NUMBERED.replace('REQ-BIL-002: An invoice has a number.', 'REQ-BIL-009: An invoice has a number.'))).toEqual(['REQ-BIL-002'])
    expect(droppedRuleIds(NUMBERED, NUMBERED.replace('- REQ-BIL-001: Refunds over 500 need approval.\n', ''))).toEqual([])
    // a text that had an id twice before says nothing about which one was dropped
    expect(droppedRuleIds(FEATURE('- REQ-A-001: x\n- REQ-A-001: y', 'z'), FEATURE('- x\n- y', 'z'))).toEqual([])
  })
  test('ids written twice, and the highest of each prefix', () => {
    expect(repeatedRuleIds(FEATURE('- REQ-A-001: x\n- req-a-001: y', 'REQ-A-002: z'))).toEqual(['REQ-A-001'])
    expect([...highestNumbers(['REQ-A-009', 'REQ-A-010', 'REQ-B-C-002', 'nothing'])]).toEqual([['A', 10], ['B-C', 2]])
  })
  test('the prefix: the one its rules use, else from the title, with a number while another feature has it', () => {
    const taken = (used: string[]) => (p: string) => used.includes(p)
    expect(rulePrefixFor({ title: 'Password reset', ids: ['REQ-X-001', 'REQ-Y-001', 'REQ-Y-002'], taken: taken([]) })).toBe('Y')
    expect(rulePrefixFor({ title: 'Password reset', ids: [], taken: taken([]) })).toBe('PR')
    expect(rulePrefixFor({ title: 'Pull request', ids: [], taken: taken(['PR', 'PR2']) })).toBe('PR3')
    expect(rulePrefixFor({ title: '登录', ids: [], taken: taken([]) })).toBe('SPEC')
  })
})

describe('an agent answers with a new text', () => {
  test('unchanged lines keep their ids, also when the answer left them out', () => {
    const reply = FEATURE('- Refunds over 500 need approval.\n- REQ-BIL-002: An invoice has a number.\n  - The number never changes.', 'Late fees are 7 % a month.')
    const out = settleRuleIds(NUMBERED, reply)
    expect(out.markdown).toBe(NUMBERED.replace('5 % a month', '7 % a month'))
    expect(out).toMatchObject({ restored: 3, fresh: [] })
    expect(settleRuleIds(NUMBERED, NUMBERED)).toEqual({ markdown: NUMBERED, restored: 0, fresh: [] })
  })
  test('an id the agent made up is taken out, and the new rule waits for one; an id written twice counts once', () => {
    const reply = NUMBERED.replace('- REQ-BIL-002', '- REQ-BIL-099: Every customer has a credit limit.\n- REQ-BIL-002: Dunning letters go out on Mondays.\n- REQ-BIL-002')
    const out = settleRuleIds(NUMBERED, reply)
    expect(out.markdown).toContain('\n- Every customer has a credit limit.\n')
    expect(ruleIdsOf(out.markdown).sort()).toEqual(['REQ-BIL-001', 'REQ-BIL-002', 'REQ-BIL-003', 'REQ-BIL-004'])
    expect(out.markdown).toContain('- REQ-BIL-002: An invoice has a number.')
    const lines = out.markdown.split('\n')
    expect(out.fresh.map((l) => lines[l])).toEqual(['- Every customer has a credit limit.', '- Dunning letters go out on Mondays.'])
  })
  test('an id of its own on nearly the same words is the old rule; on other words it is a new one', () => {
    const same = settleRuleIds(NUMBERED, NUMBERED.replace('REQ-BIL-004: Late fees are 5 %', 'REQ-BIL-040: Late fees are 7 %'))
    expect(same).toMatchObject({ markdown: NUMBERED.replace('are 5 %', 'are 7 %'), restored: 1, fresh: [] })
    const other = settleRuleIds(NUMBERED, NUMBERED.replace('- REQ-BIL-002: An invoice has a number.', '- REQ-BIL-040: An invoice has a colour and a stamp.'))
    expect(ruleIdsOf(other.markdown)).toEqual(['REQ-BIL-001', 'REQ-BIL-003', 'REQ-BIL-004'])
    expect(other.fresh.map((l) => other.markdown.split('\n')[l])).toEqual(['- An invoice has a colour and a stamp.'])
    // without an id of the agent's, the line in its place is the rule in other words
    expect(settleRuleIds(NUMBERED, NUMBERED.replace('- REQ-BIL-002: An invoice has a number.', '- An invoice has a colour and a stamp.')).markdown).toContain('- REQ-BIL-002: An invoice has a colour and a stamp.')
  })
  test('what stands in the place of a rule that a spec replaces is another rule, also when the agent kept the id', () => {
    const gone = [{ ref: 'REQ-BIL-002', text: 'An invoice has a number.' }]
    for (const line of ['- REQ-BIL-002: An invoice has a code.', '- An invoice has a code.', '- REQ-BIL-005: An invoice has a code.']) {
      const out = settleRuleIds(NUMBERED, NUMBERED.replace('- REQ-BIL-002: An invoice has a number.', line), gone)
      expect(ruleIdsOf(out.markdown)).toEqual(['REQ-BIL-001', 'REQ-BIL-003', 'REQ-BIL-004'])
      expect(out.fresh.map((l) => out.markdown.split('\n')[l])).toEqual(['- An invoice has a code.'])
    }
    // the agent did not do it: the line is the rule it was
    expect(settleRuleIds(NUMBERED, NUMBERED, gone)).toEqual({ markdown: NUMBERED, restored: 0, fresh: [] })
    // a rule without an id is known by its words
    const plain = NUMBERED.replace('REQ-BIL-002: ', '')
    expect(settleRuleIds(plain, plain.replace('has a number', 'has a code'), [{ ref: null, text: 'An invoice has a number.' }]).fresh).toHaveLength(1)
  })
  test('ids put on the wrong lines go back to their words', () => {
    const reply = NUMBERED.replace('REQ-BIL-001', 'REQ-BIL-00X').replace('REQ-BIL-002', 'REQ-BIL-001').replace('REQ-BIL-00X', 'REQ-BIL-002')
    expect(settleRuleIds(NUMBERED, reply).markdown).toBe(NUMBERED)
  })
  test('a rule that moves to the other section keeps its id; one that is taken out leaves none behind', () => {
    const reply = FEATURE('- REQ-BIL-002: An invoice has a number.', 'Refunds over 500 need approval.')
    const out = settleRuleIds(NUMBERED, reply)
    expect(out.markdown).toBe(FEATURE('- REQ-BIL-002: An invoice has a number.', 'REQ-BIL-001: Refunds over 500 need approval.'))
  })
  test('a document whose rules have no ids is not numbered by the way', () => {
    const base = FEATURE('- One rule.', 'Another rule.')
    expect(settleRuleIds(base, base.replace('One', 'REQ-ONE-001: One'))).toEqual({ markdown: base, restored: 0, fresh: [] })
    expect(settleRuleIds(base, base)).toEqual({ markdown: base, restored: 0, fresh: [] })
  })
})

describe('a requirement outside the sections of rules (DPH-7)', () => {
  const REQUIREMENT = "### REQ-BSK-001: Find the basket again\n\n**User Story:** As a customer, I want it, so that I go on.\n\n#### Acceptance Criteria\n\n1. WHEN a customer signs in THEN the shop SHALL show the basket.\n"
  test('is found where nothing would count it: on a page without sections, under another heading, and as a section of its own', () => {
    expect(misplacedRequirements('# Basket\n', `# Basket\n\n${REQUIREMENT}`)).toEqual(['REQ-BSK-001: Find the basket again'])
    expect(misplacedRequirements('', `# Basket\n\n## Open points\n\n${REQUIREMENT}`)).toEqual(['REQ-BSK-001: Find the basket again'])
    expect(misplacedRequirements('', `# Basket\n\n## Requirements\n\n${REQUIREMENT.replace('###', '##')}`)).toEqual(['REQ-BSK-001: Find the basket again'])
    expect(misplacedRequirements('', '# Basket\n\n### Requirement 1: Find the basket again\n')).toEqual(['Requirement 1: Find the basket again'])
  })
  test('is none in the sections, in each language and also under "Not live", in a code block, or when it stood there before', () => {
    for (const heading of ['Requirements', 'Anforderungen', 'Behaviour and rules', 'Regeln']) expect(misplacedRequirements('', `# Basket\n\n## ${heading}\n\n${REQUIREMENT}`), heading).toEqual([])
    expect(misplacedRequirements('', `# Basket\n\n## Requirements\n\n### Not live\n\n#${REQUIREMENT}`)).toEqual([])
    expect(misplacedRequirements('', `# Basket\n\n\`\`\`md\n${REQUIREMENT}\`\`\`\n`)).toEqual([])
    expect(misplacedRequirements(`# Basket\n\n${REQUIREMENT}`, `# Basket\n\n${REQUIREMENT}\nMore words.\n`)).toEqual([])
    expect(misplacedRequirements('', '# Basket\n\n## Overview\n\nSee REQ-BSK-001: it says how.\n\n- REQ-BSK-001: how\n\n### What a requirement is\n')).toEqual([])
  })
})

describe('the same text but for the numbers that the platform gives', () => {
  const page = (heading: string, more = '') => `# Basket\n\n## Requirements\n\n### ${heading}\n\nSee REQ-PAY-001.\n\n#### Acceptance Criteria\n\n1. WHEN somebody leaves THE SYSTEM SHALL keep it.\n1. AC-BSK-001.1 IF it is empty THEN THE SYSTEM SHALL say so, see AC-BSK-001.1.\n${more}`
  const given = page('REQ-BSK-007: Keep it').replace('\n1. AC-BSK-001.1 IF', '\n2. AC-BSK-007.1 IF').replace('see AC-BSK-001.1', 'see AC-BSK-007.1')

  test('a heading that had none, one of a change, or one twice; what names it below goes with it, and the list counts on', () => {
    for (const was of ['Keep it', 'Requirement 3: Keep it']) expect(isTextButNumbers(page(was).replaceAll('AC-BSK-001.1', 'the first'), page('REQ-BSK-007: Keep it').replaceAll('AC-BSK-001.1', 'the first').replace('\n1. the', '\n2. the'))).toBe(true)
    expect(isTextButNumbers(page('REQ-BSK-001: Keep it'), given)).toBe(true)
    expect(isTextButNumbers(given, given)).toBe(true)
    // a criterion that had the number of another one
    expect(isTextButNumbers('- AC-BSK-001.1 WHEN one', '- AC-BSK-001.2 WHEN one')).toBe(true)
  })

  test('any word, another number that a text names, a line more, a heading that lost its number: somebody wrote', () => {
    const was = page('REQ-BSK-001: Keep it')
    for (const now of [given.replace('leaves', 'goes'), given.replace('REQ-PAY-001', 'REQ-PAY-002'), page('REQ-BSK-007: Keep all of it'), `${given}\nMore.\n`, given.replace('#### ', '### '), page('Keep it'), given.replace('see AC-BSK-007.1', 'see AC-BSK-007.2')])
      expect(isTextButNumbers(was, now)).toBe(false)
    expect(isTextButNumbers('1. One', '1) One')).toBe(false)
    expect(isTextButNumbers('1. One', '- One')).toBe(false)
  })
})
