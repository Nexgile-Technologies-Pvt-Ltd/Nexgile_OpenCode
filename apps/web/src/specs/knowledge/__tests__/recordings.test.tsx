/**
 * DRD-14 on the web: which picked files are recordings and that none is sent without the word that everyone agreed, what a
 * row says of one, which names of speakers are sent, the words of each refusal, and the organisation's setting. The dialogs
 * themselves are tried in the browser (e2e/specs/specs-knowledge-recordings.e2e.ts).
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_RECORDING_REASONS, PlatformApiError, type KnowledgeFile, type KnowledgeFileRecording } from '@nexgile/platform-client'
import { OrgSwitchView } from '../../../settings/OrgSwitchPanel'
import { en, render, textOf } from '../../__tests__/fixtures'
import { FileRow, StatusBadge, type FileRowProps } from '../FileRow'
import { KEEP_RECORDINGS_WORDS } from '../KeepRecordingsPanel'
import { canRetry, KNOWLEDGE_ACCEPT, reasonWords } from '../model'
import { changedNames, hasSpeakers, isBeingWrittenDown, minutesOf, RECORDINGS_ACCEPT, recordingStatus, recordingTypeOf, recordingUploadProblem, speakersOnceRead, speakersProblem, unusableNames } from '../recordings-model'
import { checkPick, KnowledgePickError, uploadKnowledgeFiles, type PickedFile } from '../upload'

const none = () => undefined
const picked = (name: string, type = '', size = 10) => ({ name, type, size, slice: () => new Blob([]) }) as unknown as PickedFile
const recording = (over: Partial<KnowledgeFileRecording> = {}): KnowledgeFileRecording => ({ state: 'waiting', seconds: null, doneSeconds: 0, isKept: true, agreedBy: 'ada', agreedAt: '2026-12-23T10:00:00.000Z', ...over })
const knowledgeFile = (over: Partial<KnowledgeFile> = {}): KnowledgeFile => ({
  id: 'f1', projectId: 'p1', name: 'kickoff.mp4', kind: 'file', status: 'processing', currentVersion: 1, contentType: 'video/mp4', sizeBytes: 1024, description: null,
  refused: null, failedReason: null, createdBy: 'u1', createdAt: '2026-12-23T10:00:00.000Z', updatedAt: '2026-12-23T10:00:00.000Z', documentId: null, folderId: null, source: null,
  readingReport: [], reading: null, replacedBy: null, documentState: { state: 'unknown', by: null, version: null, personName: null, at: null, word: null, found: null }, withdrawn: null, pictures: 0, languages: [], language: null, personalData: null, attachedTo: null, attachedFiles: 0,
  recording: recording(),
  ...over,
})
const written = (over: Partial<KnowledgeFileRecording> = {}) => knowledgeFile({ status: 'ready', contentType: 'text/markdown', recording: recording({ state: 'written', seconds: 2880, doneSeconds: 2880, isKept: false, ...over }) })
const row = (file: KnowledgeFile, over: Partial<FileRowProps> = {}) =>
  render(
    <ul>
      <FileRow file={file} orgId="o1" canManage locale="en" addedBy="Ada" expanded={false} versions={null} confirmingDelete={false} busy={false} onToggleVersions={none} onRetry={none} onAskDelete={none} onDelete={none} onCancelDelete={none} person={(id) => (id === 'ada' ? 'Ada Lovelace' : 'Deleted user')} onNameSpeakers={none} onDeleteRecording={none} {...over} />
    </ul>,
  )

describe('picking recordings', () => {
  test('the end of the name says what a file is; without one the browser does', () => {
    expect(['a.mp3', 'a.M4A', 'my talk.wav', 'x.y.Mp4 '].map((name) => recordingTypeOf(picked(name, 'application/octet-stream')))).toEqual(['audio/mpeg', 'audio/mp4', 'audio/wav', 'video/mp4'])
    expect(recordingTypeOf(picked('talk', 'audio/mpeg; codecs=mp3'))).toBe('audio/mpeg')
    for (const [name, type] of [['notes.txt', 'audio/mpeg'], ['a.ogg', 'audio/ogg'], ['a.webm', 'video/webm'], ['talk', ''], ['a.constructor', ''], ['mp4', '']] as const) expect(recordingTypeOf(picked(name, type))).toBeNull()
    expect(RECORDINGS_ACCEPT.split(',')).toEqual(['audio/mpeg', 'audio/mp4', 'audio/wav', 'video/mp4', '.mp3', '.m4a', '.wav', '.mp4'])
    for (const part of RECORDINGS_ACCEPT.split(',')) expect(KNOWLEDGE_ACCEPT.split(',')).not.toContain(part)
  })

  test('is a type like any other that is not taken, while recordings are off', () => {
    const reason = (files: PickedFile[], recordings?: boolean) => {
      try {
        checkPick(files, recordings === undefined ? {} : { recordings })
        return null
      } catch (error) {
        return error instanceof KnowledgePickError ? [error.reason, error.index] : error
      }
    }
    const files = [picked('a.pdf'), picked('b.mp3')]
    expect(reason(files)).toEqual(['type', 1])
    expect(reason(files, true)).toBeNull()
    expect(reason([picked('b.mp3', '', 0)], true)).toEqual(['empty', 0])
    expect(reason([picked('b.ogg')], true)).toEqual(['type', 0])
  })

  test('nothing is sent without the word that everyone agreed; with it only the recording says so', async () => {
    const bodies: unknown[] = []
    const client = {
      call: async (_route: string, input: { body?: unknown }) => {
        bodies.push(input.body)
        return { files: [], uploads: [] }
      },
    } as never
    const deps = { client, hash: async () => 'ab', newKey: () => 'k' }
    const files = [picked('a.pdf'), picked('b.mp3')]
    await expect(uploadKnowledgeFiles(deps, { orgId: 'o', projectId: 'p' }, files)).rejects.toBeInstanceOf(KnowledgePickError)
    expect(bodies).toEqual([])
    await uploadKnowledgeFiles(deps, { orgId: 'o', projectId: 'p' }, files, { recordingsAgreed: true })
    expect(bodies).toEqual([
      {
        files: [
          { name: 'a.pdf', contentType: 'application/pdf', sizeBytes: 10, sha256: 'ab' },
          { name: 'b.mp3', contentType: 'audio/mpeg', sizeBytes: 10, sha256: 'ab', recordingAgreed: true },
        ],
      },
    ])
  })
})

describe('the row of a recording', () => {
  test('says how far it is written down', () => {
    const badge = (over: Partial<KnowledgeFileRecording>, status: KnowledgeFile['status'] = 'processing') => textOf(render(<StatusBadge file={knowledgeFile({ status, recording: recording(over) })} />))
    expect(badge({})).toBe('Waiting to be written down')
    expect(badge({ seconds: 2880 })).toBe('Waiting to be written down')
    expect(badge({ seconds: 2880, doneSeconds: 899 })).toBe('Written down: 14 of 48 min')
    expect(badge({ seconds: 40, doneSeconds: 40 })).toBe('Written down: 0 of 1 min')
    expect(badge({}, 'uploading')).toBe('Uploading')
    expect(badge({}, 'failed')).toBe('Failed')
    // its text is there and is being read
    expect(badge({ state: 'written', seconds: 60, doneSeconds: 60 })).toBe('Processing')
    expect([20, 30, 89, 91, 10_800].map(minutesOf)).toEqual([1, 1, 1, 2, 180])
    expect([knowledgeFile(), written(), knowledgeFile({ status: 'failed' }), knowledgeFile({ recording: undefined })].map(isBeingWrittenDown)).toEqual([true, false, false, false])
    expect(recordingStatus({ status: 'processing' })).toBeNull()
  })

  test('says who said that everyone agreed, and that nobody can open the recording yet', () => {
    const text = textOf(row(knowledgeFile()))
    expect(text).toContain('Ada Lovelace said that everyone in the recording agreed (Dec 23,')
    expect(text).toContain('Nobody can open the recording before its text is there. If that never works, it is deleted after 7 days.')
    for (const mark of ['data-knowledge-speakers', 'data-knowledge-recording-download', 'data-knowledge-recording-delete']) expect(row(knowledgeFile())).not.toContain(mark)
    expect(textOf(row(knowledgeFile({ recording: recording({ agreedBy: null }) })))).toContain('Deleted user said that everyone')
    expect(row(knowledgeFile({ recording: undefined, contentType: 'application/pdf' }))).not.toContain('data-knowledge-recording')
  })

  test('its speakers are named by people who may change files; a kept recording is opened by everyone who reads the text', () => {
    expect(textOf(row(written()))).toContain('The recording was deleted; its text is here.')
    expect(row(written())).toContain('data-knowledge-speakers=""')
    expect(row(written(), { canManage: false })).not.toContain('data-knowledge-speakers')
    expect(row(written())).not.toContain('data-knowledge-recording-download')
    const kept = written({ isKept: true })
    expect(row(kept)).toContain('href="/api/v1/orgs/o1/knowledge/f1/recording"')
    expect(row(kept)).toContain('data-knowledge-recording-delete=""')
    expect(row(kept, { canManage: false })).toContain('data-knowledge-recording-download=""')
    expect(row(kept, { canManage: false })).not.toContain('data-knowledge-recording-delete')
    // its text waits for a decision about personal data: neither can be opened
    expect(row({ ...kept, status: 'held' })).not.toContain('data-knowledge-recording-download')
    expect([hasSpeakers(written()), hasSpeakers(knowledgeFile()), hasSpeakers({ status: 'ready' })]).toEqual([true, false, false])
  })

  test('says why there is no text; a deleted recording cannot be read again', () => {
    const words = KNOWLEDGE_RECORDING_REASONS.map((failedReason) => en(reasonWords(knowledgeFile({ status: 'failed', failedReason }))!.key))
    expect(new Set(words).size).toBe(KNOWLEDGE_RECORDING_REASONS.length)
    // the row says "Failed" itself, so its reason does not say it again
    for (const w of words) expect(w).toMatch(/^(?!Failed)[A-Z].*\.$/)
    expect(textOf(row(knowledgeFile({ status: 'failed', failedReason: 'no_speech' })))).toMatch(/Failed.*Nobody could be heard speaking/)
    expect(KNOWLEDGE_RECORDING_REASONS.map((failedReason) => canRetry(knowledgeFile({ status: 'failed', failedReason })))).toEqual([true, true, false])
    expect(textOf(row(knowledgeFile({ status: 'failed', failedReason: 'no_speech' })))).toContain('The recording itself is deleted after 7 days.')
    expect(textOf(row(knowledgeFile({ status: 'failed', failedReason: 'recording_deleted', recording: recording({ isKept: false }) })))).not.toContain('is deleted after')
  })

  test('its version cannot be downloaded before it is written down, and says that', () => {
    const version = { version: 1, contentType: 'video/mp4', sizeBytes: 10, sha256: 'a', uploadedBy: null, uploadedAt: '2026-12-23T10:00:00.000Z', downloadable: false, comparable: false, personalData: null } as const
    expect(textOf(row(knowledgeFile(), { expanded: true, versions: [version] }))).toContain('Not written down yet')
    expect(textOf(row(knowledgeFile(), { expanded: true, versions: [{ ...version, contentType: 'application/pdf' }] }))).toContain('Not stored')
  })
})

describe('the words of a refusal', () => {
  const problem = (status: number, code: string, details: object = {}, files = [picked('a.mp4', '', 600)]) => {
    const { key, values } = recordingUploadProblem(new PlatformApiError({ status, code, message: 'x', details } as never), files, 'en')
    return en(key, values)
  }

  test('each says what to do', () => {
    expect(problem(422, 'recording_not_agreed')).toStartWith('Say first that everyone in the recording agreed.')
    expect(problem(415, 'unsupported_media_type', { reason: 'cannot_write_down_here' })).toContain('(.vtt or .srt)')
    expect(problem(415, 'unsupported_media_type', { reason: 'cannot_read_here' })).toStartWith('Old Office')
    expect(problem(422, 'limit_reached', { limit: 'knowledge_recordings_waiting', max: 20 })).toStartWith('20 recordings wait')
    expect(problem(422, 'limit_reached', { limit: 'knowledge_files' })).toStartWith('There are as many knowledge files')
    expect(problem(413, 'payload_too_large', { maxBytes: 512 })).toStartWith('a.mp4 is larger than the 512 B a recording may be.')
    // another file of the pick is too large
    expect(problem(413, 'payload_too_large', { maxBytes: 700 })).toBe('A file is larger than knowledge files may be: 50 MB, and 200 MB for a PDF or a .docx file.')
  })

  test('of the names of speakers', () => {
    const words = (status: number, code: string, details: object = {}) => en(speakersProblem(new PlatformApiError({ status, code, message: 'x', details } as never)).key)
    expect(words(409, 'conflict', { reason: 'changed' })).toStartWith('Somebody else changed this text meanwhile.')
    expect(words(409, 'conflict', { reason: 'held' })).not.toStartWith('Somebody else changed this text')
    expect(words(409, 'conflict', { reason: 'processing' })).toStartWith('This text is being read again.')
    expect(words(400, 'validation_failed')).toBe('Use a name with at least one letter or number.')
  })
})

test('the speakers are asked for until their text was read again, and not for ever', async () => {
  const conflict = (reason: string) => new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason } } as never)
  const asked = async (answers: Array<PlatformApiError | string>) => {
    const seen = { asks: 0, waits: 0 }
    const answer = await speakersOnceRead(
      async () => {
        const next = answers[Math.min(seen.asks++, answers.length - 1)]!
        if (typeof next !== 'string') throw next
        return next
      },
      async () => void seen.waits++,
    ).catch((error: PlatformApiError) => (error.details as { reason: string }).reason)
    return [answer, seen.asks, seen.waits]
  }
  expect(await asked(['speakers'])).toEqual(['speakers', 1, 0])
  expect(await asked([conflict('processing'), conflict('processing'), 'speakers'])).toEqual(['speakers', 3, 2])
  expect(await asked([conflict('processing'), conflict('held')])).toEqual(['held', 2, 1])
  expect(await asked([conflict('processing')])).toEqual(['processing', 10, 9])
})

test('only names that a person typed, and that are others, are sent', () => {
  const speakers = ['Speaker 1', 'Speaker 2', 'Anna', 'Speaker 4'].map((label) => ({ label, turns: 1, at: '00:00:01', example: '' }))
  const typed = new Map([
    ['Speaker 1', ' Ben Weber '],
    ['Speaker 2', '   '],
    ['Anna', 'Anna'],
    ['Speaker 9', 'gone meanwhile'],
  ])
  expect(changedNames(speakers, typed)).toEqual([{ label: 'Speaker 1', name: 'Ben Weber' }])
  const names = ['Ben', '—', '田中', '4', '\u202eneB'].map((name) => ({ label: name, name }))
  expect([...unusableNames(names)]).toEqual(['—', '\u202eneB'])
})

describe('Keep recordings', () => {
  const view = (over: object) => textOf(render(<OrgSwitchView name="keep-recordings" words={KEEP_RECORDINGS_WORDS} enabled={false} canEdit busy={false} saved={false} problem={null} onChange={none} {...over} />))
  test('is a switch for owners and admins, and a sentence for everyone else', () => {
    expect(view({})).toContain('everyone who can read the text can then also listen to the recording')
    expect(view({ canEdit: false })).toEndWith('Off: a recording is deleted as soon as its text is there. Only owners and admins can change this.')
    expect(view({ canEdit: false, enabled: true })).toEndWith('On: a recording is kept beside its text. Only owners and admins can change this.')
    expect(view({ saved: true })).toContain('The recordings that are here already stay until somebody deletes them.')
    expect(view({ saved: true, enabled: true })).toContain('From now on, a recording is kept beside its text.')
  })
})
