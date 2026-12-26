/**
 * SGN-11's web views, rendered with `react-dom/server` and the real English strings: the setting of a policy, the meaning
 * when approving, what is said before somebody signs, the signatures of a document with their check, and where an approval
 * and a release say what was signed. The way through them is in e2e/specs/specs-signatures.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import { ApprovalPolicy, DEFAULT_APPROVAL_POLICY, SignatureCheck, SignatureRule, SigningRequest, SpecApprovals, SpecPhaseApproval, UpdateApprovalPolicyBody, type DocumentSignature } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { ApprovalsHistory, PolicySummary } from '../../approvals/ApprovalsPanel'
import { APPROVAL_CODE_KEYS, approvalProblem } from '../../approvals/model'
import { draftComplete, draftOf, policyChanges, policyOfDraft } from '../../approvals/policy-draft'
import { PolicyFields } from '../../approvals/PolicyFields'
import { signingIdOf } from '../../paths'
import { CheckResult, SignatureList } from '../DocumentSignatures'
import { checkLines, firstMeanings, isState, meaningsAgain, meaningsFault, meaningsOf, printedMoment, signingBody, withoutSigning } from '../model'
import { MeaningField, meaningFor, SignaturePolicyFields } from '../SignatureFields'
import { SigningFacts } from '../SignReturn'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const AT = '2026-12-23T15:26:12.000Z'
const SHA = 'a'.repeat(64)
const RULE: SignatureRule = { meanings: ['Author', 'Approver'] }
const SIGNED: ApprovalPolicy = { ...DEFAULT_APPROVAL_POLICY, signature: RULE }
const refused = (code: string, reason?: string) => Object.assign(new Error(code), { status: 409, code, details: reason ? { reason } : undefined })

describe('the setting of a policy', () => {
  test('one meaning in each line; what the server would not take is said, and the policy cannot be saved', () => {
    expect(meaningsOf('  Author \n\n Approver\r\n')).toEqual(['Author', 'Approver'])
    const faults = { '': 'none', ' \n ': 'none', 'Author\nauthor': 'twice', ['x'.repeat(81)]: 'tooLong', [Array.from({ length: 11 }, (_, i) => `m${i}`).join('\n')]: 'tooMany', 'Author\nApprover': null, ['é'.repeat(80)]: null }
    for (const [text, fault] of Object.entries(faults)) {
      expect([text, meaningsFault(text)]).toEqual([text, fault])
      // the same as the server says
      expect([text, SignatureRule.safeParse({ meanings: meaningsOf(text) }).success]).toEqual([text, fault === null])
      expect(draftComplete({ ...draftOf(SIGNED), signature: text })).toBe(fault === null)
    }
    expect(draftComplete({ ...draftOf(SIGNED), signature: null })).toBe(true)
  })

  test('is sent when it changes, and as null when it goes', () => {
    expect(policyOfDraft(draftOf(SIGNED)).signature).toEqual(RULE)
    expect(policyOfDraft(draftOf(DEFAULT_APPROVAL_POLICY))).not.toHaveProperty('signature')
    expect(policyChanges(SIGNED, policyOfDraft(draftOf(SIGNED)))).toEqual({})
    expect(policyChanges(DEFAULT_APPROVAL_POLICY, SIGNED)).toEqual({ signature: RULE })
    expect(policyChanges(SIGNED, { ...SIGNED, signature: { meanings: ['Approver', 'Author'] } })).toEqual({ signature: { meanings: ['Approver', 'Author'] } })
    const gone = policyChanges(SIGNED, policyOfDraft({ ...draftOf(SIGNED), signature: null }))
    expect(gone).toEqual({ signature: null })
    expect(UpdateApprovalPolicyBody.safeParse(gone).success).toBe(true)
  })

  test('#1118: the box unticked and ticked again brings back what was written, not the standard meanings', () => {
    const t = (key: string) => en(key)
    expect(meaningsAgain('Verfasser\nGeprüft (QA)', t)).toBe('Verfasser\nGeprüft (QA)')
    // nothing was written yet, or only blank lines: the four to start with
    expect(meaningsAgain(null, t)).toBe(firstMeanings(t))
    expect(meaningsAgain(' \n ', t)).toBe(firstMeanings(t))
  })

  test('starts with meanings the server takes; while signatures are switched off it can only go', () => {
    const first = firstMeanings((key) => en(key))
    expect(meaningsOf(first)).toEqual(['Author', 'Reviewer', 'Approver', 'Responsible person'])
    expect(meaningsFault(first)).toBeNull()
    const fields = (meanings: string | null, allowed: boolean) => render(<SignaturePolicyFields meanings={meanings} onChange={() => undefined} allowed={allowed} busy={false} />)
    expect(fields(null, false)).toBe('')
    expect(fields(null, true)).not.toContain('<textarea')
    expect(fields('Author', true)).toMatch(/<textarea(?![^>]*disabled=)[^>]*>Author</)
    const off = fields('Author', false)
    expect(off).toMatch(/<textarea[^>]*disabled=""/)
    expect(off).not.toMatch(/<input[^>]*disabled=""/)
    expect(textOf(off)).toContain('switched off')
    const twice = fields('Author\nauthor', true)
    expect(twice).toContain('data-meanings-fault="twice"')
    expect(twice).toContain('aria-invalid="true"')
  })

  test('is in the fields of a policy and in its summary, with steps too', () => {
    const fields = (policy: ApprovalPolicy, signatures: boolean) => render(<PolicyFields draft={draftOf(policy)} onChange={() => undefined} candidates={[]} phases={['requirements']} short={[]} stepsAllowed peopleHint="" signatures={signatures} />)
    expect(fields(DEFAULT_APPROVAL_POLICY, false)).not.toContain('data-policy-signature')
    expect(fields(DEFAULT_APPROVAL_POLICY, true)).toContain('data-policy-signature="off"')
    expect(fields(SIGNED, true)).toContain('data-policy-signature="on"')
    const summary = (policy: ApprovalPolicy) => textOf(render(<PolicySummary policy={policy} />))
    expect(summary(SIGNED)).toContain('Every approval is signed.')
    expect(summary({ ...SIGNED, steps: [{ id: 'legal', name: 'Legal', order: 1, approverRoles: ['editor'], approvers: [], required: 1 }] })).toContain('Every approval is signed.')
    expect(summary(DEFAULT_APPROVAL_POLICY)).not.toContain('signed')
  })
})

describe('approving with a signature', () => {
  test('several meanings are never chosen for somebody; the only one is', () => {
    expect([meaningFor(RULE, null), meaningFor(RULE, 'Approver'), meaningFor(RULE, 'Gone'), meaningFor({ meanings: ['Approver'] }, null), meaningFor(undefined, 'Approver')]).toEqual([null, 'Approver', null, 'Approver', null])
    const field = (value: string | null, touched: boolean) => render(<MeaningField rule={{ meanings: ['Author', '<b>Approver</b>'] }} value={value} onChange={() => undefined} touched={touched} busy={false} />)
    expect(field(null, false)).not.toContain('checked=""')
    expect(field(null, false)).not.toContain('role="alert"')
    expect(textOf(field(null, true))).toContain('Choose what your signature means.')
    expect(field('Author', true)).not.toContain('role="alert"')
    expect(field('Author', true)).not.toContain('<b>')
  })

  test('comes back to the page it left, once', () => {
    const at = { pathname: '/o/acme/specs/S/s/pay/design', search: `?chat=1&sign=${id(1)}` }
    expect(withoutSigning(at)).toBe('/o/acme/specs/S/s/pay/design?chat=1')
    expect(withoutSigning({ ...at, search: `?sign=${id(1)}` })).toBe('/o/acme/specs/S/s/pay/design')
    const body = signingBody('Approver', at)
    expect([body.meaning, body.returnTo]).toEqual(['Approver', '/o/acme/specs/S/s/pay/design?chat=1'])
    expect(body.timeZone).toMatch(/^[A-Za-z0-9_+\-/]+$/)
    expect([signingIdOf(at.search), signingIdOf('?sign=<b>'), signingIdOf('')]).toEqual([id(1), null, null])
  })

  test('says what will be printed, or why it cannot be signed now', () => {
    const request = (more: Partial<SigningRequest>) => SigningRequest.parse({ id: id(1), state: 'ready', specId: id(2), phase: 'design', meaning: 'Approver', note: null, revision: 7, printedName: 'Kim <i>Example</i>', timeZone: 'Asia/Kolkata', signInUrl: '/api/v1/auth/sign-in', expiresAt: AT, signBy: AT, ...more })
    const html = render(<SigningFacts request={request({ note: 'Two\nlines' })} />)
    expect(html).not.toContain('<i>')
    for (const words of ['Kim', 'Approver', 'design.md, revision 7', 'Asia/Kolkata', 'Two', 'Nobody can change or delete a signature']) expect(textOf(html)).toContain(words)
    expect(render(<SigningFacts request={request({})} />)).not.toContain('data-sign-fact="note"')
    // whom a deputy signs for, and where a guest is from, are printed too
    expect(textOf(render(<SigningFacts request={request({ printedName: 'Dana', signedFor: 'Kim' })} />))).toContain('Dana for Kim')
    expect(textOf(render(<SigningFacts request={request({ printedName: 'Gina', guest: { domain: 'client.test' } })} />))).toContain('Gina (guest, client.test)')
    const said = (state: SigningRequest['state']) => textOf(render(<SigningFacts request={request({ state, signBy: null })} />))
    expect(said('sign_in')).toContain('Sign in again to sign')
    expect(said('old_sign_in')).toContain('without being asked to sign in again')
    expect(said('ended')).toContain('Nothing was signed')
    expect(said('signed')).toContain('You signed this')
    expect(['sign_in', 'old_sign_in', 'signed', 'ended', 'ready', 'toString', undefined].map(isState)).toEqual([true, true, true, true, false, false, false])
  })

  test('each refusal has its sentence, and the page reads the policy again when that changed', () => {
    expect(approvalProblem(refused('signature_required'))).toEqual({ key: APPROVAL_CODE_KEYS.signature_required!, signature: true })
    expect(approvalProblem(refused('conflict', 'meaning_gone'))).toEqual({ key: 'specs.signatures.errors.meaningGone', signature: true })
    expect(approvalProblem(refused('conflict', 'no_signature_asked'))).toEqual({ key: 'specs.signatures.errors.notAsked', signature: true })
    expect(approvalProblem(refused('conflict', 'name_missing'))).toEqual({ key: 'specs.signatures.errors.nameMissing' })
    for (const key of ['specs.approvals.errors.signatureRequired', 'specs.signatures.errors.meaningGone', 'specs.signatures.errors.notAsked', 'specs.signatures.errors.nameMissing']) expect(en(key)).not.toBe(key)
  })
})

describe('the signatures of a document', () => {
  const signature = (more: Partial<DocumentSignature> = {}): DocumentSignature => ({ id: id(1), phase: 'design', printedName: 'Kim <b>Example</b>', meaning: 'Approver', signedAt: AT, signedLocal: '2026-12-23T20:56:12+05:30', timeZone: 'Asia/Kolkata', method: 'account', versionId: id(3), revision: 7, sha256: SHA, sameText: true, withdrawnAt: null, ...more })
  const list = (items: DocumentSignature[], more = false) => render(<SignatureList title="Signatures" list={{ items, more }} check={() => Promise.reject(new Error('not here'))} />)

  test('has the name, the meaning, and the moment as every file prints it', () => {
    expect(printedMoment(signature())).toBe('2026-12-23 20:56:12 +05:30 (Asia/Kolkata)')
    const html = list([signature()])
    expect(html).not.toContain('<b>Example')
    for (const words of ['Approver', '2026-12-23 20:56:12 +05:30 (Asia/Kolkata)', `Revision 7, SHA-256 ${SHA}`, 'Signed in again with their account']) expect(textOf(html)).toContain(words)
    expect(html).not.toContain('data-signature-changed')
    expect(html).not.toContain('data-signature-withdrawn')
    expect(html).toContain('aria-label="Check the signature of Kim')
  })

  test('says of whom a guest is, whom a deputy signed for, that the text changed, and that the approval was withdrawn', () => {
    const text = textOf(list([signature({ guest: { domain: 'client.test' }, method: 'email_code' }), signature({ id: id(2), signedFor: 'Olivia Owner', sameText: false, withdrawnAt: AT, method: 'single_sign_on' })], true))
    for (const words of ['client.test', 'Olivia Owner', 'The text was changed since.', 'The approval was withdrawn on', 'code by email', 'single sign-on', 'Only the newest 200']) expect(text).toContain(words)
  })

  test('of a signed plan it is said that Nexgile itself writes into it: every one is another text as soon as it has work items', () => {
    const plan = textOf(list([signature({ phase: 'tasks', sameText: false })]))
    expect(plan).toContain('The text was changed since. Nexgile itself writes the keys of the work items and the check marks into an approved plan.')
    expect(textOf(list([signature({ sameText: false })]))).not.toContain('Nexgile itself')
    expect(textOf(list([signature({ phase: 'tasks' })]))).not.toContain('Nexgile itself')
  })

  test('a check says that it fits, or each thing that does not', () => {
    const check = (more: Partial<SignatureCheck> & { found?: string | null } = {}) => {
      const { found = SHA, ...rest } = more
      return SignatureCheck.parse({ signatureId: id(1), checkedAt: AT, fits: false, text: { versionId: id(3), revision: 7, signed: SHA, found }, record: 'intact', ...rest })
    }
    const said = (c: SignatureCheck) => textOf(render(<CheckResult check={c} />))
    expect(said(check({ fits: true }))).toBe('The signature fits. Revision 7 is stored as it was signed, and nobody changed the record of this signature.')
    const other = 'b'.repeat(64)
    expect(said(check({ found: other }))).toContain(`The signature does not fit. The stored text of revision 7 is not the one that was signed. Its SHA-256 is ${other} now.`)
    expect(said(check({ found: null }))).toContain('is not stored any more')
    expect(checkLines(check({ others: 1, record: 'changed' })).map((l) => l.key)).toEqual(['specs.signatures.check.textFits', 'specs.signatures.check.others', 'specs.signatures.check.recordChanged'])
    expect(said(check({ others: 1 }))).toContain('1 other file')
    expect(said(check({ others: 2 }))).toContain('2 other files')
    expect(said(check({ record: 'unknown' }))).toContain('the key that sealed it is no longer in use')
  })

  test('the history of the approvals says what was signed', () => {
    const approval = SpecPhaseApproval.parse({ id: id(9), phase: 'design', userId: null, displayName: 'Kim Example', source: 'person', versionId: id(3), revision: 7, note: null, createdAt: AT, withdrawnAt: null, withdrawnBy: null, withdrawReason: null, signature: { id: id(9), meaning: 'Approver', signedLocal: '2026-12-23T20:56:12+05:30', timeZone: 'Asia/Kolkata', method: 'account', sha256: SHA } })
    const approvals = { history: { approvals: [approval], reopens: [], reviewRequests: [], sentBack: [] } } as unknown as SpecApprovals
    const text = textOf(render(<ApprovalsHistory approvals={approvals} now={Date.parse(AT)} />))
    expect(text).toContain('Kim Example')
    expect(text).toContain('Signed as Approver, 2026-12-23 20:56:12 +05:30 (Asia/Kolkata)')
  })
})
