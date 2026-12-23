/**
 * DRD-9 on the Knowledge page: a file with hidden lines says so and names each place and what it looks like, a file that was
 * refused for a secret can be read again, and the organisation's setting is a switch for owners and admins.
 */
import { describe, expect, test } from 'bun:test'
import type { KnowledgeFile } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { OrgSwitchView } from '../../../settings/OrgSwitchPanel'
import { FileRow } from '../KnowledgePanel'
import { canRetry, reasonWords } from '../model'
import { ReadingNoteLine, ReadingNoteList } from '../ReadingNotes'
import { SECRET_FILES_WORDS } from '../RefuseSecretFilesPanel'

const note = { code: 'hidden_lines' as const, count: 2, places: ['line 88: an AWS access key', 'lines 120 to 146: a private key block'] }
const none = () => undefined
const knowledgeFile = (over: Partial<KnowledgeFile> = {}): KnowledgeFile => ({
  id: 'f1', projectId: 'p1', name: 'runbook.md', kind: 'file', status: 'ready', currentVersion: 1, contentType: 'text/markdown', sizeBytes: 1024, description: null,
  refused: null, failedReason: null, createdBy: 'u1', createdAt: '2026-12-23T10:00:00.000Z', updatedAt: '2026-12-23T10:00:00.000Z', documentId: null, folderId: null, source: null,
  readingReport: [], reading: null, replacedBy: null, documentState: { state: 'unknown', by: null, version: null, personName: null, at: null, word: null, found: null }, withdrawn: null, pictures: 0, languages: [], language: null, personalData: null, attachedTo: null, attachedFiles: 0,
  ...over,
})

describe('a file with hidden lines (DRD-9)', () => {
  test('its line says how many, its list names them and asks to remove the secret where the file comes from', () => {
    expect(textOf(render(<ReadingNoteLine name="runbook.md" report={[note]} />))).toBe('runbook.md: Places in this file that look like a secret are hidden (2).')
    const list = textOf(render(<ReadingNoteList id="notes" name="runbook.md" report={[note]} />))
    expect(list).toContain('Remove each secret where the file comes from, change it if it is still in use, and upload the file again.')
    expect(list).toContain('anyone who opens or downloads the file does')
    expect(list).toContain('line 88: an AWS access key, lines 120 to 146: a private key block')
  })

  test('a refusal names the line, and the page of a file with pages', () => {
    const words = (refused: { rule: string; line: number; page?: number }) => {
      const reason = reasonWords(knowledgeFile({ status: 'refused', refused }))!
      return en(reason.key, reason.values)
    }
    expect(words({ rule: 'aws', line: 5 })).toBe('Refused: line 5 looks like a secret (aws). Remove it and upload the file again.')
    expect(words({ rule: 'aws', line: 5, page: 3 })).toBe('Refused: line 5 on page 3 looks like a secret (aws). Remove it and upload the file again.')
  })

  test('Retry stands on a file that failed or was refused for a secret, for people who may change it', () => {
    const refused = { status: 'refused', refused: { rule: 'aws', line: 5 } } as const
    expect(canRetry(knowledgeFile(refused))).toBe(true)
    expect(canRetry(knowledgeFile({ status: 'failed', failedReason: 'convert_error' }))).toBe(true)
    for (const over of [{ status: 'ready' }, { ...refused, contentType: 'image/png' }, { ...refused, documentId: 'd1' }, { status: 'refused', refused: { rule: 'personal_data', line: 0 } }, { status: 'failed', failedReason: 'needs_password' }] as const) expect(canRetry(knowledgeFile(over))).toBe(false)
    const row = (canManage: boolean) =>
      render(<ul><FileRow file={knowledgeFile(refused)} orgId="o1" canManage={canManage} locale="en" addedBy="Ada" expanded={false} versions={null} confirmingDelete={false} busy={false} onToggleVersions={none} onRetry={none} onAskDelete={none} onDelete={none} onCancelDelete={none} /></ul>)
    expect(row(true)).toContain('data-knowledge-retry=""')
    expect(row(false)).not.toContain('data-knowledge-retry')
  })
})

describe('Refuse files with secrets', () => {
  const view = (over: object) => render(<OrgSwitchView name="refuse-secret-files" words={SECRET_FILES_WORDS} enabled={false} canEdit busy={false} saved={false} problem={null} onChange={none} {...over} />)

  test('is a switch with its explanation for owners and admins and a sentence for everyone else', () => {
    expect(view({})).toContain('data-refuse-secret-files-switch=""')
    expect(textOf(view({}))).toContain('Refuse files with secrets')
    expect(textOf(view({}))).toContain('anyone who opens or downloads it sees the line')
    expect(view({ canEdit: false })).not.toContain('<input')
    expect(textOf(view({ canEdit: false }))).toEndWith('Off: a line that looks like a secret is hidden, and the rest of the file is read. Only owners and admins can change this.')
    expect(textOf(view({ canEdit: false, enabled: true }))).toEndWith('On: a file with a line that looks like a secret is refused. Only owners and admins can change this.')
  })

  test('a change says from when it counts, and how to read a refused file again', () => {
    expect(textOf(view({ enabled: true, saved: true }))).toContain('From now on, a file with a line that looks like a secret is refused.')
    expect(textOf(view({ saved: true }))).toContain('Press Retry on a refused file to read it again.')
  })
})
