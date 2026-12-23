/**
 * DRD-8 on the web: the button on a file with pictures, a picture with what is known of it (for people who may confirm
 * and for those who read), what the dialog says about the agent (switched off, not allowed, no AI connection, at work,
 * done, failed), when the list is read again, and the organisation's setting.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type AgentJob, type KnowledgeFile, type KnowledgePicture, type KnowledgePictures } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { OrgSwitchView } from '../../../settings/OrgSwitchPanel'
import { DescribeDrawings, lastJobWords, openPictures, PictureItem, pictureSrc, stillChanging, type PictureItemProps } from '../FilePictures'
import { FileRow } from '../KnowledgePanel'
import { knowledgeProblem } from '../model'

const none = () => undefined
const KEY = 'a'.repeat(32)
type Description = NonNullable<KnowledgePicture['description']>
const words = (over: Partial<Description> = {}): Description => ({ state: 'proposed', byAgent: true, text: 'Clerk -> Ledger', inText: false, decidedBy: null, decidedAt: null, ...over })
const picture = (over: Partial<KnowledgePicture> = {}): KnowledgePicture => ({ key: KEY, number: 2, place: 'on slide 5', viewable: true, description: null, ...over })
const job = (over: Partial<AgentJob> = {}) => ({ id: 'j1', kind: 'describe_drawings', status: 'succeeded', errorCode: null, ...over }) as AgentJob
type Agent = NonNullable<KnowledgePictures['agent']>
const agent = (over: Partial<Agent> = {}): Agent => ({ allowed: true, enabled: true, readiness: { ready: true, reason: null, canFix: true, connection: null, hostedModel: null } as unknown as Agent['readiness'], job: null, ...over })
const list = (pictures: KnowledgePicture[], over: Partial<Agent> = {}) => ({ pictures, agent: agent(over) })

const item = (p: KnowledgePicture, over: Partial<PictureItemProps> = {}) => render(<PictureItem picture={p} src="/picture" canManage busy={false} problem={null} onSave={none} onRemove={none} {...over} />)
const drawings = (data: ReturnType<typeof list>, problem: Parameters<typeof DescribeDrawings>[0]['problem'] = null) => render(<DescribeDrawings data={data} settingsHref="/o/acme/settings/ai" busy={false} problem={problem} setup={<p>Set up card</p>} onDescribe={none} />)

describe('a picture with what is known of it', () => {
  test('without a description: the picture under its number and place, and a button to write one', () => {
    const html = item(picture())
    expect(textOf(html)).toBe('Picture 2, on slide 5 Not described Write what it shows')
    expect(html).toContain('src="/picture" alt="Picture 2, on slide 5" loading="lazy"')
    expect(html).not.toContain('<textarea')
    expect(textOf(item(picture({ place: '' })))).toStartWith('Picture 2 Not described')
  })

  test("the agent's proposal stands in a field beside the picture, to confirm or reject", () => {
    const html = item(picture({ description: words() }))
    expect(html).toContain('>Clerk -&gt; Ledger</textarea>')
    expect(textOf(html)).toContain('Proposed, not confirmed')
    expect(textOf(html)).toContain("The agent's proposal: compare it with the picture")
    expect(html).toContain('data-knowledge-picture-confirm=""')
    expect(html).toContain('aria-label="Reject the proposal for Picture 2, on slide 5"')
  })

  test('a confirmed description says who wrote it and, until it is in the text, that search finds it soon', () => {
    const mine = textOf(item(picture({ description: words({ state: 'confirmed', byAgent: false }) })))
    expect(mine).toContain('Described by a person')
    expect(mine).toContain('Search finds it in a few seconds.')
    const done = item(picture({ description: words({ state: 'confirmed', inText: true }) }))
    expect(textOf(done)).toContain('Described by the agent, confirmed')
    expect(textOf(done)).not.toContain('in a few seconds')
    // nothing to save before the words change
    expect(done).not.toContain('data-knowledge-picture-confirm')
    expect(textOf(done)).toEndWith('Remove')
  })

  test('people who only read see the picture and its words, without a field or a button', () => {
    const html = item(picture({ description: words({ state: 'confirmed', inText: true }) }), { canManage: false })
    expect(textOf(html)).toBe('Picture 2, on slide 5 Described by the agent, confirmed Clerk -> Ledger')
    for (const gone of ['<textarea', '<button']) expect(html).not.toContain(gone)
    expect(textOf(item(picture(), { canManage: false }))).toBe('Picture 2, on slide 5 Not described')
  })

  test('one that the browser cannot show says so; words that hold a password are refused in words', () => {
    const html = item(picture({ viewable: false }))
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain("The format of this picture can't be shown here.")
    const problem = knowledgeProblem(new PlatformApiError({ status: 422, code: 'secret_in_description', message: '', requestId: null } as never))
    expect(textOf(item(picture({ description: words() }), { problem }))).toContain('These words look like they hold a password or a key.')
    expect(pictureSrc('o1', 'f1', KEY)).toBe(`/api/v1/orgs/o1/knowledge/f1/pictures/${KEY}`)
  })
})

describe('Describe the drawings', () => {
  test('is offered while a picture is left that the agent can look at', () => {
    expect(textOf(drawings(list([picture()])))).toBe('Describe the drawings')
    expect(openPictures([picture(), picture({ viewable: false }), picture({ description: words() })])).toHaveLength(1)
    expect(textOf(drawings(list([picture({ viewable: false })])))).toBe('The agent has no picture left to describe.')
  })

  test('says what is missing when the agent may not, cannot, or is switched off', () => {
    const refused = drawings(list([picture()], { allowed: false }))
    expect(textOf(refused)).toContain('An owner or admin of the organisation can allow it in the AI settings.')
    expect(refused).toContain('href="/o/acme/settings/ai"')
    expect(textOf(drawings(list([picture()], { enabled: false })))).toBe("The agent can't describe pictures at the moment. You can write the descriptions yourself.")
    expect(textOf(drawings(list([picture()], { readiness: { ready: false } as Agent['readiness'] })))).toBe('Set up card')
    for (const html of [refused]) expect(html).not.toContain('data-knowledge-describe-start')
  })

  test('says that the agent is at work, and what became of it', () => {
    expect(textOf(drawings(list([picture()], { job: job({ status: 'running' }) })))).toStartWith('The agent is looking at the pictures.')
    const proposed = drawings(list([picture({ description: words() })], { job: job() }))
    expect(textOf(proposed)).toBe('1 proposal waits for you. Compare it with its picture, then confirm it.')
    expect(textOf(drawings(list([picture()], { job: job({ status: 'failed', errorCode: 'no_verdict' }) })))).toBe('The agent answered without describing a picture. You can ask it again, or write the descriptions yourself. Describe the drawings')
    for (const errorCode of ['turn_failed', 'timeout', 'feature_disabled', 'a_newer_code'] as const) {
      const said = lastJobWords(list([picture()], { job: job({ status: 'failed', errorCode: errorCode as AgentJob['errorCode'] }) }))!
      expect(en(said.key)).not.toBe(said.key)
    }
    expect(lastJobWords({ pictures: [picture()], agent: null })).toBeNull()
    // it looked at none, as with a model that cannot see images; nothing to say once a person wrote the words
    const none = { job: job({ suggestionCount: 0 }) }
    expect(textOf(drawings(list([picture()], none)))).toStartWith("The agent described none of the pictures. The organisation's AI model may not be able to see images.")
    expect(lastJobWords(list([picture({ description: words({ state: 'confirmed', byAgent: false }) })], none))).toBeNull()
    expect(lastJobWords(list([picture()], { job: job({ suggestionCount: 2 }) }))).toBeNull()
    expect(textOf(drawings(list([picture()]), { key: 'specs.agent.errors.jobRunningBy', values: { name: 'Ada' } }))).toContain('Ada')
  })

  test('the list is read again while the agent works and until confirmed words are in the text', () => {
    expect(stillChanging(list([picture()]))).toBe(false)
    expect(stillChanging(list([picture()], { job: job({ status: 'queued' }) }))).toBe(true)
    expect(stillChanging({ pictures: [picture({ description: words({ state: 'confirmed' }) })], agent: null })).toBe(true)
    expect(stillChanging({ pictures: [picture({ description: words({ state: 'confirmed', inText: true }) }), picture({ description: words() })], agent: null })).toBe(false)
  })
})

describe('around it', () => {
  const file = (pictures: number): KnowledgeFile => ({
    id: 'f1', projectId: null, name: 'way.pptx', kind: 'file', status: 'ready', currentVersion: 1, contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', sizeBytes: 10, description: null, refused: null,
    failedReason: null, readingReport: [], pictures, languages: [], language: null, documentState: { state: 'unknown', by: null, version: null, personName: null, at: null, word: null, found: null }, withdrawn: null, createdBy: null, createdAt: '2026-12-22T10:00:00.000Z', updatedAt: '2026-12-22T10:00:00.000Z', documentId: null, folderId: null, source: null, personalData: null, replacedBy: null, reading: null, attachedTo: null, attachedFiles: 0,
  })
  const row = (pictures: number) => render(<ul><FileRow file={file(pictures)} orgId="o1" canManage={false} locale="en" addedBy="Ada" expanded={false} versions={null} confirmingDelete={false} busy={false} onToggleVersions={none} onRetry={none} onAskDelete={none} onDelete={none} onCancelDelete={none} onPictures={none} /></ul>)

  test('a file with pictures has a button that opens them, for readers too', () => {
    expect(row(3)).toContain('aria-label="3 pictures in way.pptx"')
    expect(textOf(row(1))).toContain('1 picture')
    expect(row(0)).not.toContain('data-knowledge-pictures')
  })

  test('the setting is a switch for owners and admins and a sentence for everyone else', () => {
    const view = (over: object) => render(<OrgSwitchView name="describe-pictures" words={{ help: 'web.settings.ai.pictures.help', label: 'web.settings.ai.pictures.label', onReadOnly: 'web.settings.ai.pictures.onReadOnly', offReadOnly: 'web.settings.ai.pictures.offReadOnly', savedOn: 'web.settings.ai.pictures.savedOn', savedOff: 'web.settings.ai.pictures.savedOff' }} enabled={false} canEdit busy={false} saved={false} problem={null} onChange={none} {...over} />)
    expect(view({})).toContain('data-describe-pictures-switch=""')
    expect(textOf(view({}))).toContain("The pictures then go to your organisation's AI provider.")
    expect(textOf(view({ canEdit: false }))).toEndWith('Off: the agent does not look at pictures in files. Only owners and admins can change this.')
    expect(textOf(view({ enabled: true, saved: true }))).toContain('has the button Describe the drawings.')
  })
})
