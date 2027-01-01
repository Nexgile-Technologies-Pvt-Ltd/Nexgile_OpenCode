/**
 * DRD-13: a locked file on the Knowledge page: why it was not read, who gets **Enter the password**, that Retry is not
 * offered for it, the form (a password field that nobody keeps or fills), and the sentences of a password not taken.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_LOCKED_REASONS, PlatformApiError, type KnowledgeFile } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { fileStatusKey } from '../../agent/chat/references'
import { FilePassword, FilePasswordForm, type FilePasswordFormProps } from '../FilePassword'
import { FileRow } from '../FileRow'
import { isLocked, knowledgeProblem, reasonWords } from '../model'

const none = () => undefined
const file = (overrides: Partial<KnowledgeFile> = {}): KnowledgeFile => ({
  id: '00000000-0000-4000-8000-000000000f01', projectId: null, name: 'Offer <b>.pdf', kind: 'file', status: 'failed', currentVersion: 1, contentType: 'application/pdf', sizeBytes: 2048,
  description: null, refused: null, failedReason: 'needs_password', createdBy: null, createdAt: '2026-12-03T10:00:00.000Z', updatedAt: '2026-12-03T11:00:00.000Z', documentId: null, folderId: null,
  source: null, readingReport: [], pictures: 0, languages: [], language: null, documentState: { state: 'unknown', by: null, version: null, personName: null, at: null, word: null, found: null }, withdrawn: null, personalData: null, replacedBy: null, reading: null, attachedTo: null, attachedFiles: 0, ...overrides,
})
const row = (f: KnowledgeFile, canManage = true) =>
  render(
    <FileRow file={f} orgId="o" canManage={canManage} locale="en" addedBy="Ann" expanded={false} versions={null} confirmingDelete={false} busy={false} onToggleVersions={none} onRetry={none} onAskDelete={none} onDelete={none} onCancelDelete={none} onPassword={async () => null} />,
  )
const form = (props: Partial<FilePasswordFormProps> = {}) => render(<FilePasswordForm file={file()} busy={false} error={null} onSend={none} onCancel={none} {...props} />)

describe('a locked file', () => {
  test('says why it was not read, in words of its own for each reason', () => {
    const words = KNOWLEDGE_LOCKED_REASONS.map((failedReason) => en(reasonWords(file({ failedReason }))!.key))
    expect(words[0]).toBe('This file needs a password to open, so it could not be read.')
    expect(words[1]).toContain('The password was not right')
    expect(words[2]).toContain('rights management')
    expect(words[2]).toContain('Upload an unprotected copy')
    expect(new Set(words).size).toBe(3)
    expect(en(reasonWords(file({ contentType: 'application/msword' }))!.key)).toContain('Save a copy without the password')
    expect(KNOWLEDGE_LOCKED_REASONS.map((failedReason) => isLocked(file({ failedReason })))).toEqual([true, true, true])
    expect([isLocked(file({ failedReason: 'timeout' })), isLocked(file({ status: 'ready', failedReason: null }))]).toEqual([false, false])
  })

  test('the password can be entered by people who may change files, and Retry is not offered', () => {
    for (const failedReason of ['needs_password', 'wrong_password'] as const) {
      const own = row(file({ failedReason }))
      expect(own).toMatch(/<button[^>]*aria-label="Enter the password of Offer &lt;b&gt;\.pdf"/)
      expect(own).not.toContain('data-knowledge-retry')
    }
    const viewer = row(file(), false)
    expect(textOf(viewer)).toContain('This file needs a password to open')
    expect(viewer).not.toContain('data-knowledge-password')
  })

  test('nothing to enter for rights management, an old Office file and one that failed for another reason', () => {
    for (const f of [file({ failedReason: 'rights_protected' }), file({ contentType: 'application/vnd.ms-excel' }), file({ failedReason: 'convert_error' })]) expect(row(f)).not.toContain('data-knowledge-password')
    expect(row(file({ failedReason: 'convert_error' }))).toContain('data-knowledge-retry')
    expect(render(<FilePassword file={file()} busy onSend={async () => null} />)).toMatch(/<button[^>]*disabled=""/)
  })

  test('the form: a labelled password field that the browser does not keep, and what happens to the password', () => {
    const html = form()
    const [, id] = html.match(/<label for="([^"]+)"/) ?? []
    const input = html.match(/<input[^>]*>/)![0]
    for (const part of [`id="${id}"`, 'type="password"', 'autoComplete="new-password"', 'maxLength="255"', 'data-1p-ignore=""', 'data-lpignore="true"']) expect(input).toContain(part)
    expect(textOf(html)).toContain('It is used once to read the file and is not kept.')
    // nothing to send yet
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""/)
    expect(html).not.toContain('role="alert"')
    const failed = form({ error: 'Try again later.' })
    const [, alert] = failed.match(/<p id="([^"]+)" role="alert"/) ?? []
    expect(failed).toMatch(new RegExp(`<input[^>]*aria-describedby="[^"]*${alert}"`))
    expect(failed).toMatch(/<input[^>]*aria-invalid="true"/)
    expect(textOf(form({ busy: true }))).toContain('Sending…')
  })

  test('a password that was not taken: too often, a newer version, not needed any more, turned off', () => {
    const words = (status: number, code: 'rate_limited' | 'conflict' | 'feature_disabled', details: Record<string, unknown>) => {
      const problem = knowledgeProblem(new PlatformApiError({ status, code, message: 'x', details, ...(status === 429 ? { retryAfterSeconds: 300 } : {}) }))
      return en(problem.key, problem.values)
    }
    expect(words(429, 'rate_limited', { reason: 'password_tries' })).toBe("This file's password was entered too often. Try again in 5 minutes.")
    expect(words(429, 'rate_limited', {})).toContain('Too many requests')
    expect(words(409, 'conflict', { reason: 'no_password_needed' })).toBe('This file does not need a password by now.')
    expect(words(409, 'conflict', { reason: 'newer_version' })).toBe('There is a newer version of this file by now.')
    expect(words(403, 'feature_disabled', { flag: 'specs.knowledge_passwords' })).toContain("Entering a file's password is turned off")
  })

  test('attached to a chat, it says what to do instead', () => {
    expect(en(fileStatusKey({ status: 'failed', reason: 'needs_password' }))).toContain('attach a copy without the password')
    expect(en(fileStatusKey({ status: 'failed', reason: 'rights_protected' }))).toContain('attach an unprotected copy')
  })
})
