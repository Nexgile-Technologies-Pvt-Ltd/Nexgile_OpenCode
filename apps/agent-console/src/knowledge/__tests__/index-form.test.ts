/** The form that connects a base with an index of the company (KBS-7, #2000): what it sends, when a test still holds, and what the page says about what was found. */
import { describe, expect, test } from 'bun:test'
import { draftOf, settingsOf } from '../../http-services/form.ts'
import { hintIn } from '../../http-services/words.ts'
import { textsOf } from '../../i18n/all.ts'
import {
  aboutOf, beginning, fieldText, type Found, formOfStore, isOnlyProposed, foundText, type IndexTest, inOrderOfUse, type Matched, missingIn, noteText, placeAsked, resultText, rightsText, secondFor, shownOf, sizeText, testedAs, toKeep, toTest, useText, waysOfStore, whyText, withAbout, withField, withFound, wordsOf,
} from '../index-form.ts'
import { atText, type Doing, type IndexNow, type Store, storesCompared, storesShown } from '../index-names.ts'
import { nameOfIndex } from '../name-of-index.ts'
import { partsOfName } from '../pages/ModelOfVectors.tsx'

const [en, de] = [textsOf('en'), textsOf('de')]
const ENTRA: IndexNow['entra'] = { token_url: 'https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token', signed: { as: 'private_key_jwt', algorithm: 'PS256', certificate_as: 'x5c' } }
const text = (name: string, isRequired = false) => ({ name, type: 'text' as const, isRequired, longest: 200 })
const wayIn = (way: Store['signIn'][number]['way'], fields: Store['signIn'][number]['fields'] = [], hasUser = false) => ({ way, hasUser, fields, parts: [] })
const does = (more: Partial<Doing> = {}): Doing => ({ words: 'there', meaning: 'there', filter: 'there', rights: 'there', ...more })
const DOES: Store['does'] = { read: does(), write: does({ words: 'here', filter: 'here' }) }
const QDRANT: Store = { store: 'qdrant', title: 'Qdrant', example: 'https://vectors.example.com', signsAs: null, isOnlyMadeUp: false, writes: true, does: DOES, lists: false, asPerson: false, byQuestion: false, texts: null, fields: [text('url', true)], signIn: [wayIn('key'), wayIn('none')] }
const PGVECTOR: Store = { store: 'pgvector', title: 'PostgreSQL', example: 'db.example.com', signsAs: null, isOnlyMadeUp: false, writes: true, does: DOES, lists: false, asPerson: false, byQuestion: false, texts: null, fields: [text('host', true), text('database', true)], signIn: [wayIn('password', [], true), wayIn('machine', [text('audience')], true)] }
const AZURE: Store = { store: 'azure-ai-search', title: 'Azure AI Search', example: '', signsAs: null, isOnlyMadeUp: false, writes: true, does: DOES, lists: false, asPerson: false, byQuestion: false, texts: null, fields: [text('url', true)], signIn: [wayIn('machine', [text('identity')]), wayIn('oauth', [text('token_url', true), text('client_id', true), { name: 'signed', type: 'group', isRequired: false, fields: [text('as', true)] }]), wayIn('key')] }

const form = formOfStore(QDRANT, ENTRA)
const typed = (about: Parameters<typeof withAbout>[1] = {}, url = 'https://vectors.example.com') => withAbout({ ...beginning(form, 'read'), values: { url } }, { index: 'help-desk', ...about })
const FOUND: Found = {
  parts: 1_200_000, documents: null, of: null, isPersonal: false, notes: [], examples: [], read: 10, rights: 'groups', readers: null, can: { words: 'found', meaning: true, question: false }, questions: { asked: 3, found: 3, ms: 84 },
  fields: [{ name: 'content', kind: 'text', size: null }, { name: 'groups', kind: 'texts', size: null }, { name: 'embedding', kind: 'vector', size: 1_536 }, { name: 'a_number', kind: 'number', size: null }, { name: 'changed', kind: 'day', size: null }],
  matched: [
    { ours: 'text', field: 'content', kind: 'text', size: null, filled: 10, problem: null, isUsable: true }, { ours: 'vector', field: 'embedding', kind: 'vector', size: 1_536, filled: 10, problem: null, isUsable: true },
    { ours: 'title', field: null, kind: null, size: null, filled: 0, problem: null, isUsable: true }, { ours: 'rights', field: 'groups', kind: 'texts', size: null, filled: 10, problem: null, isUsable: true },
  ],
  model: { name: 'made-up', size: 1_536, problem: null, tried: 10, found: 10, fits: true },
}
const TESTED: IndexTest = { ok: true, code: null, message: null, found: FOUND, wrote: null, tooMuch: null }

describe('the settings that the form writes', () => {
  test('are those of the store, and come back into the form as they were', () => {
    const draft = typed({ fields: { text: 'content', rights: 'acl' }, rights: 'emails', everybody: 'all' })
    const settings = settingsOf(form, draft)
    expect(settings).toMatchObject({ store: 'qdrant', url: 'https://vectors.example.com', sign_in: 'key', use: 'read', index: 'help-desk', fields: { text: 'content', rights: 'acl' }, rights: 'emails', everybody: 'all' })
    const again = draftOf(form, { base: 'help-desk', ...settings }, false)
    expect(aboutOf(again)).toEqual(aboutOf(draft))
    expect(settingsOf(form, again)).toEqual(settings)
  })
  test('name the account beside the way to sign in, for a store that is asked with one', () => {
    const its = formOfStore(PGVECTOR, ENTRA)
    const written = { store: 'pgvector', use: 'read', host: 'db.example.com', database: 'help', user: 'reader', sign_in: { machine: { audience: 'db' } }, index: 'public.parts', fields: { text: 'content' }, open_to_all: { reason: 'Only the price lists' } }
    const draft = draftOf(its, written, false)
    expect([draft.way, draft.values['machine.user'], draft.values['machine.audience']]).toEqual(['machine', 'reader', 'db'])
    expect(settingsOf(its, draft)).toEqual(written)
    // without anything inside, only the name of the way
    expect(settingsOf(its, { ...draft, values: { ...draft.values, 'machine.audience': '' } })).toEqual({ ...written, sign_in: 'machine' })
  })
  test('a store of AWS begins with the name with which nearly everybody signs, and another one can be written over it', () => {
    const its = formOfStore({ ...QDRANT, store: 'opensearch', signsAs: 'es', signIn: [wayIn('aws', [text('service', true), text('region', true)]), wayIn('none')] }, ENTRA)
    const begun = beginning(its, 'write', 'es')
    const filled = { ...begun, values: { ...begun.values, url: 'https://search.example.com', 'aws.region': 'eu-central-1' } }
    expect(settingsOf(its, filled)).toEqual({ store: 'opensearch', url: 'https://search.example.com', use: 'write', sign_in: { aws: { service: 'es', region: 'eu-central-1' } } })
    expect(settingsOf(its, { ...filled, values: { ...filled.values, 'aws.service': 'aoss' } }).sign_in).toEqual({ aws: { service: 'aoss', region: 'eu-central-1' } })
    // whoever chooses another way sends nothing of it
    expect(settingsOf(its, { ...filled, way: 'none' }).sign_in).toBe('none')
    expect([en, de].map((texts) => hintIn(texts.t, wordsOf('opensearch').field('aws.service')))).toEqual([expect.stringContaining('aoss'), expect.stringContaining('aoss')])
  })
  test('an index of our own says nothing about fields, rights or a model: whatever somebody has chosen before', () => {
    const draft = withAbout(typed({ fields: { text: 'content' }, model: { connection: 'own', model: 'm', dimensions: '3' } }), { use: 'write' })
    expect(settingsOf(form, draft)).toEqual({ store: 'qdrant', url: 'https://vectors.example.com', sign_in: 'key', use: 'write' })
    expect(missingIn(draft, 'keep', QDRANT).size).toBe(0)
  })
  test('a field for the rights and the confirmation that there is none are never sent together', () => {
    const open = typed({ fields: { text: 'content' }, openReason: 'Only the public price lists' })
    expect(settingsOf(form, open).open_to_all).toEqual({ reason: 'Only the public price lists' })
    const held = withField(open, 'rights', 'acl')
    expect(settingsOf(form, held)).toMatchObject({ rights: 'groups', fields: { rights: 'acl' } })
    expect(settingsOf(form, held)).not.toHaveProperty('open_to_all')
    // and without the field again, what stood in it says nothing any more
    const none = settingsOf(form, withField(held, 'rights', ''))
    expect(none).not.toHaveProperty('rights')
    expect(none).not.toHaveProperty('everybody')
  })
  test('the numbers of another model are a number, and what is none is sent as it was written, so that the page can say it', () => {
    const with_ = (dimensions: string) => typed({ model: { connection: 'own', model: 'm', dimensions } })
    expect(settingsOf(form, with_('1536')).model).toEqual({ connection: 'own', model: 'm', dimensions: 1536 })
    expect(settingsOf(form, with_('')).model).toEqual({ connection: 'own', model: 'm' })
    expect(missingIn(with_('many'), 'test', QDRANT).get('model.dimensions')).toBe('connect.problem.noNumber')
    expect(missingIn(typed({ model: { connection: '', model: ' ', dimensions: '' } }), 'test', QDRANT)).toEqual(new Map([['model.connection', 'connect.problem.missing'], ['model.model', 'connect.problem.missing']]))
    // under which name the price list has it is not lost, although the form does not ask for it
    expect(settingsOf(form, withAbout(typed({ model: { connection: 'own', model: 'm', dimensions: '', known_as: 'text-embedding-3-small' } }), { index: 'other' })).model).toEqual({ connection: 'own', model: 'm', known_as: 'text-embedding-3-small' })
  })
  test('Microsoft Entra stands before the way of which it is one, and the usual way first', () => {
    expect(waysOfStore(formOfStore(AZURE, ENTRA))).toEqual(['machine', 'entra', 'oauth', 'key'])
    expect(waysOfStore(form)).toEqual(['key', 'none'])
  })
})

describe('what is missing', () => {
  test('a test needs the index alone, and to keep it somebody has said where the text is and who may see it', () => {
    expect(missingIn(typed({ index: '  ' }), 'test', QDRANT)).toEqual(new Map([['index', 'connect.problem.missing']]))
    expect(missingIn(typed(), 'test', QDRANT).size).toBe(0)
    expect(missingIn(typed(), 'keep', QDRANT)).toEqual(new Map([['fields.text', 'bases.index.problem.noText'], ['open_to_all', 'bases.index.problem.notOpened']]))
    const said = (openReason: string | null) => missingIn(typed({ fields: { text: 'content' }, openReason }), 'keep', QDRANT).get('open_to_all')
    expect([null, '', '  short  ', '123456789 ', '1234567890'].map(said)).toEqual(['bases.index.problem.notOpened', 'bases.index.problem.reason', 'bases.index.problem.reason', 'bases.index.problem.reason', undefined])
  })
})

describe('whether what was tested still stands there', () => {
  const now = (about: Parameters<typeof withAbout>[1] = {}) => testedAs(settingsOf(form, typed({ fields: { text: 'content' }, ...about })), { key: 'k' })
  test('the reason why all may see it changes nothing about the test, and spaces around a name neither', () => {
    expect(now({ openReason: 'Only the public price lists' })).toBe(now())
    expect(now({ index: ' help-desk ' })).toBe(now())
  })
  test('everything else does', () => {
    for (const about of [{ index: 'other' }, { fields: { text: 'title' } }, { fields: { text: 'content', rights: 'groups' }, rights: 'groups' as const }, { model: { connection: 'own', model: 'm', dimensions: '' } }]) expect(now(about)).not.toBe(now())
    expect(testedAs(settingsOf(form, typed({ fields: { text: 'content' } })), { key: 'another' })).not.toBe(now())
    expect(testedAs(settingsOf(form, typed({ fields: { text: 'content' } }, 'https://other.example.com')), { key: 'k' })).not.toBe(now())
  })
  test('the reason goes with what is kept, and not with what is tested', () => {
    const settings = settingsOf(form, typed({ index: ' help-desk ', openReason: 'Only the public price lists' }))
    expect([toTest(settings), toKeep(settings)].map(({ index, open_to_all: open }) => [index, open])).toEqual([['help-desk', undefined], ['help-desk', { reason: 'Only the public price lists' }]])
  })
})

describe('the fields that a test proposes', () => {
  test('stand in the form where nobody has chosen any, and never over what somebody has', () => {
    expect(aboutOf(withFound(typed(), TESTED))).toMatchObject({ fields: { text: 'content', vector: 'embedding', rights: 'groups' }, rights: 'groups' })
    const own = typed({ fields: { text: 'title' } })
    expect(withFound(own, TESTED)).toBe(own)
    const write = withAbout(typed(), { use: 'write' })
    expect(withFound(write, TESTED)).toBe(write)
    const nothing = typed()
    expect(withFound(nothing, { ...TESTED, found: null })).toBe(nothing)
    expect(withFound(nothing, { ...TESTED, found: { ...FOUND, matched: FOUND.matched.map((one) => ({ ...one, field: null })) } })).toBe(nothing)
  })
  test('those whose kind fits come first, and all of them can be chosen', () => {
    expect(inOrderOfUse(FOUND.fields, 'vector').map(({ name }) => name)).toEqual(['embedding', 'a_number', 'changed', 'content', 'groups'])
    expect(inOrderOfUse(FOUND.fields, 'date').map(({ name }) => name)).toEqual(['a_number', 'changed', 'content', 'embedding', 'groups'])
    expect(inOrderOfUse(FOUND.fields, 'rights').map(({ name }) => name)).toEqual(['content', 'groups', 'a_number', 'changed', 'embedding'])
  })
})

describe('a second administrator', () => {
  const held = typed({ fields: { text: 'content', rights: 'groups' }, rights: 'groups', everybody: 'all' })
  const open = typed({ fields: { text: 'content' }, openReason: 'Only the public price lists' })
  test('agrees when other people could see other parts', () => {
    expect(secondFor(held, withField(held, 'rights', 'acl'))).toBe('bases.index.second')
    expect(secondFor(held, withAbout(held, { rights: 'roles' }))).toBe('bases.index.second')
    expect(secondFor(held, withAbout(held, { everybody: 'everyone' }))).toBe('bases.index.second')
    expect(secondFor(held, open)).toBe('bases.index.second')
    expect(secondFor(open, withAbout(open, { index: 'another' }))).toBe('bases.index.second')
    expect(secondFor(held, withAbout(held, { use: 'write' }))).toBe('bases.index.second')
  })
  test('agrees when a check may make something in the store from now on, and nobody has to when it may not any more', () => {
    expect(secondFor(held, { ...held, test: true })).toBe('bases.index.second.forTests')
    expect([secondFor({ ...held, test: true }, held), secondFor({ ...held, test: true }, { ...held, test: true })]).toEqual([null, null])
  })
  test('is not asked for the rest: each part of another index still says itself who may see it', () => {
    expect(secondFor(held, withAbout(held, { index: 'another' }))).toBeNull()
    expect(secondFor(held, withField(held, 'title', 'headline'))).toBeNull()
    expect(secondFor(open, withAbout(open, { openReason: 'Said in better words' }))).toBeNull()
  })
})

describe('what the page says', () => {
  const said = (matched: Partial<Matched>, { read = 10, model = FOUND.model, can = FOUND.can }: Partial<Found> = {}, texts = en) => foundText(texts, { ours: 'title', field: 'headline', kind: 'text', size: null, filled: 10, problem: null, isUsable: true, ...matched }, { read, model, can })
  test('about each field, and whether the test could go on with it', () => {
    expect(said({})).toEqual({ tone: 'good', text: 'Text' })
    expect(said({ ours: 'vector', kind: 'vector', size: 1_536 })).toEqual({ tone: 'good', text: '1,536 numbers, fits' })
    expect(said({ ours: 'vector', kind: 'vector', size: 1_536 }, {}, de)).toEqual({ tone: 'good', text: '1.536 Zahlen, passt' })
    expect(said({ ours: 'vector', kind: 'vector', size: 1_536 }, { model: { ...FOUND.model!, fits: false } })).toEqual({ tone: 'bad', text: '1,536 numbers, made by another model' })
    expect(said({ ours: 'vector', kind: 'vector', size: 1_536 }, { model: { ...FOUND.model!, fits: null } })).toEqual({ tone: 'good', text: '1,536 numbers' })
    expect(said({ ours: 'text', field: null, kind: null })).toEqual({ tone: 'bad', text: 'Not there: an agent would have nothing to read' })
    expect(said({ ours: 'vector', field: null, kind: null }).text).toBe('Not there: only words are searched')
    expect(said({ ours: 'vector', field: null, kind: null }, { can: { words: null, meaning: false, question: true } }).text).toBe('Not needed: the system compares meanings itself')
    expect(said({ ours: 'rights', field: null, kind: null })).toEqual({ tone: 'info', text: 'Not there: everybody sees everything' })
    expect(said({ problem: 'empty' }, { read: 1 }).text).toBe('Empty in the part that was read')
    expect(said({ problem: 'empty' })).toEqual({ tone: 'info', text: 'Empty in all 10 parts that were read' })
    expect(said({ problem: 'other_size', isUsable: false, ours: 'vector', kind: 'vector', size: 1 }, { model: { ...FOUND.model!, size: 384 } })).toEqual({ tone: 'bad', text: '1 number, and the model gives 384' })
  })
  test('about each thing that can be wrong, in both languages and never with a key', () => {
    for (const texts of [en, de]) {
      for (const problem of ['not_there', 'other_kind', 'not_found_by', 'hidden', 'other_size', 'no_words', 'no_address', 'no_time', 'empty'] as const) expect([problem, said({ problem }, {}, texts).text]).toEqual([problem, expect.not.stringMatching(/bases\.|\{\{/)])
    }
  })
  test('about a test that went well', () => {
    expect(resultText(en, TESTED)).toBe('Answered in 84 ms, 1,200,000 parts, 3 test questions found something')
    expect(resultText(de, TESTED)).toContain('1.200.000')
    expect(resultText(en, { ...TESTED, found: { ...FOUND, parts: null, questions: { asked: 1, found: 1, ms: null } } })).toBe('It answered, 1 test question found something')
    expect(resultText(en, { ...TESTED, found: { ...FOUND, parts: 0, questions: { asked: 0, found: 0, ms: null } } })).toStartWith('It answered, and the index is empty.')
    expect(resultText(en, { ...TESTED, found: null, wrote: { ms: 1_234, foundAfterMs: 90 } })).toBe('A small index was made, written, searched and deleted again in 1,234 ms. A search found what was written after 90 ms.')
  })
  test('about each reason why a test went wrong that the Runtime knows, and one sentence for any other', () => {
    const said = (code: string | null) => en.t(whyText(code))
    // too many calls, a system that is away and a right that is not there have the words of the connections
    expect(['busy', 'too_many_calls', 'day_used_up'].map(said)).toEqual(Array(3).fill('The system has too much to do just now. Test it again in a moment.'))
    expect(['away', 'system_away', 'connection_lost', 'not_reachable'].map(said)).toEqual(Array(4).fill('The system cannot be reached.'))
    expect([said('not_allowed'), said('sign_in_needed'), said('timeout')]).toEqual(['The account may not do what is needed there.', 'The system did not let the Runtime sign in.', 'The system did not answer in time.'])
    for (const other of [null, 'something_new', 'toString', '__proto__']) expect(said(other)).toBe('The test went wrong.')
  })
  test('about the settings, for whoever only looks at them', () => {
    expect(shownOf(en, { base: 'b', store: 'qdrant', use: 'read', url: 'https://v.example.com', index: 'help', fields: { text: 'content', rights: 'acl' }, rights: 'emails', model: { connection: 'own', model: 'm' } })).toEqual({
      use: 'Search in an index that is there', url: 'https://v.example.com', index: 'help', 'fields.text': 'content', 'fields.rights': 'acl', rights: 'Email addresses', 'model.connection': 'own', 'model.model': 'm',
    })
    expect(shownOf(en, { base: 'b', store: 'qdrant', use: 'read', index: 'help', fields: { text: 'content' }, open_to_all: { reason: 'Only the price lists' } }).open_to_all).toBe('Only the price lists')
    expect(shownOf(en, { base: 'b', store: 'qdrant', use: 'write' })).toEqual({ use: 'Keep our vectors there' })
  })
  test('about the stores and the index in one', () => {
    expect([atText(en, 'azure-ai-search'), atText(de, 'qdrant'), atText(en, 'neptune'), atText(en, 'vertex-ai-search')]).toEqual(['Microsoft Azure', 'Eigener Server oder gehostet', 'AWS, for facts', 'Google'])
    expect(nameOfIndex({ title: 'Qdrant', index: 'help-desk-v3' })).toBe('Qdrant, help-desk-v3')
    expect(nameOfIndex({ title: 'Qdrant', index: null })).toBe('Qdrant')
  })
  test('about the model of the area, whose name comes with its place and its numbers', () => {
    expect([
      'api.example.com/text-embedding-3-small:1536', 'text-embedding-3-small:usual', 'text-embedding-3-small', '127.0.0.1:4000/org/model:v2:384', 'model:latest',
    ].map(partsOfName)).toEqual([['text-embedding-3-small', 1536], ['text-embedding-3-small', null], ['text-embedding-3-small', null], ['org/model:v2', 384], ['model:latest', null]])
  })
})

describe('a store at Google', () => {
  const VERTEX: Store = {
    store: 'vertex-ai-search', title: 'Vertex AI Search', example: 'example-knowledge', signsAs: null, isOnlyMadeUp: true, writes: false, does: DOES, lists: true, asPerson: true, byQuestion: true, texts: 'may',
    fields: [text('project', true), { name: 'region', type: 'choice', isRequired: true, choices: ['global', 'eu', 'us'] }, text('url')], signIn: [wayIn('machine'), wayIn('key')],
  }
  const its = formOfStore(VERTEX, ENTRA)
  const filled = (about: Parameters<typeof withAbout>[1] = {}) => withAbout({ ...beginning(its, 'read'), values: { project: 'example-knowledge', region: 'eu' } }, { index: 'help-centre', ...about })
  test('is named by its project and its region, with words of its own for the ways to sign in', () => {
    expect(settingsOf(its, filled())).toEqual({ store: 'vertex-ai-search', project: 'example-knowledge', region: 'eu', sign_in: 'machine', use: 'read', index: 'help-centre' })
    const [here, there] = [wordsOf('vertex-ai-search'), wordsOf('qdrant')]
    const said = (one: { label: Parameters<typeof en.t>[0] | null }) => en.t(one.label!)
    expect([said(here.way('machine')), said(here.field('index')), said(here.part({ name: 'key', isLong: true }))]).toEqual(['Workload identity, no key', 'Data store', 'Key file of the service account'])
    expect([said(there.way('machine')), said(there.field('index'))]).toEqual(['Managed identity, no key', 'Index'])
  })
  test('what the Runtime writes there is said before it is chosen: vectors, or texts for a store that makes the vectors itself', () => {
    const of = (use: 'read' | 'write') => [true, false].flatMap((isFiles) => [true, false].map((hasDocuments) => useText(use, { isFiles, hasDocuments })))
    expect(of('write')).toEqual(['bases.index.use.files', 'bases.index.use.write.files', 'bases.index.use.documents', 'bases.index.use.write.more'])
    expect(of('read')).toEqual(['bases.index.use.files', 'bases.index.use.read.more', 'bases.index.use.documents', 'bases.index.use.read.more'])
  })

  test('gets the texts of the documents only when an administrator says why, and a second one agrees when they come later', () => {
    const without = filled({ use: 'write' })
    const [ticked, said] = [withAbout(without, { textsReason: '' }), withAbout(without, { textsReason: 'The model of this area makes long vectors' })]
    expect([without, said].map((draft) => settingsOf(its, draft))).toEqual([{ use: 'write' }, { use: 'write', texts: { reason: 'The model of this area makes long vectors' } }].map((more) => ({ store: 'vertex-ai-search', project: 'example-knowledge', region: 'eu', sign_in: 'machine', ...more })))
    expect(aboutOf(draftOf(its, { base: 'b', ...settingsOf(its, said) }, false)).textsReason).toBe('The model of this area makes long vectors')
    const lacks = (draft: typeof without, how: 'test' | 'keep', texts: Store['texts'] = 'may') => missingIn(draft, how, { texts }).get('texts') ?? null
    expect([lacks(without, 'keep'), lacks(ticked, 'test'), lacks(ticked, 'keep'), lacks(said, 'keep')]).toEqual([null, null, 'bases.index.problem.reason', null])
    // one that makes its vectors itself has nothing without them
    expect([lacks(without, 'test', 'must'), lacks(ticked, 'test', 'must'), lacks(said, 'keep', 'must')]).toEqual(['bases.index.problem.needsTexts', null, null])
    expect([secondFor(without, said), secondFor(said, without), secondFor(said, withAbout(said, { textsReason: 'In other words' }))]).toEqual(['bases.index.second.texts', null, null])
    // a test writes other things with texts than without, and the words of the reason change nothing about it
    const tested = (draft: typeof without) => testedAs(settingsOf(its, draft), null)
    expect([tested(ticked) === tested(said), tested(without) === tested(said)]).toEqual([true, false])
    expect(toTest(settingsOf(its, said)).texts).toEqual({})
    expect(shownOf(en, settingsOf(its, said)).texts).toBe('The model of this area makes long vectors')
    // whoever turns to an index that is there takes nothing of it along
    expect(settingsOf(its, withAbout(said, { use: 'read' }))).not.toHaveProperty('texts')
  })
  test('that needs hours until it finds something is no failure', () => {
    const wrote = (foundAfterMs: number | null): IndexTest => ({ ...TESTED, found: null, wrote: { ms: 21_300, foundAfterMs } })
    expect([wrote(1_200), wrote(null)].map((one) => resultText(en, one))).toEqual(['A small index was made, written, searched and deleted again in 21,300 ms. A search found what was written after 1,200 ms.', expect.stringContaining('this system can need hours for that')])
  })
  test('that is asked in the name of each person has no field for the rights, and opens nothing', () => {
    const held = filled({ fields: { text: '(text)', rights: 'groups' }, rights: 'groups', everybody: 'all' })
    const asked = withAbout(held, { asPerson: true })
    expect(settingsOf(its, asked)).toMatchObject({ ask_as_person: true, fields: { text: '(text)' } })
    for (const gone of ['rights', 'everybody', 'open_to_all']) expect(settingsOf(its, asked)).not.toHaveProperty(gone)
    expect(settingsOf(its, asked).fields).not.toHaveProperty('rights')
    expect(missingIn(asked, 'keep', QDRANT).size).toBe(0)
    expect(aboutOf(draftOf(its, { base: 'b', ...settingsOf(its, asked) }, false)).asPerson).toBe(true)
    // both ways, other people see other parts
    expect([secondFor(held, asked), secondFor(asked, held), secondFor(asked, withAbout(asked, { index: 'another' }))]).toEqual(['bases.index.second', 'bases.index.second', null])
    expect(settingsOf(its, withAbout(asked, { asPerson: false }))).not.toHaveProperty('ask_as_person')
  })
  test('a list of what is there holds for the place, and not for another project, region, way or key', () => {
    const at = (values: Record<string, string>, about = {}, secret: Record<string, string> | null = null) => placeAsked(settingsOf(its, { ...filled(about), values: { project: 'example-knowledge', region: 'eu', ...values } }), secret)
    expect(at({}, { index: 'other', fields: { text: '(text)' }, openReason: 'Only the price lists' })).toBe(at({}))
    expect(new Set([at({}), at({ project: 'another-one' }), at({ region: 'us' }), at({}, {}, { key: 'a' }), at({}, {}, { key: 'b' })]).size).toBe(5)
  })
  test('what a test has matched for one index is matched anew for another, but not what a person has chosen', () => {
    const as = { fields: { text: '(text)', rights: 'groups' }, rights: 'groups' } as const
    const matched = aboutOf(filled(as))
    const now = (about: Parameters<typeof withAbout>[1]) => isOnlyProposed(aboutOf(filled({ ...as, ...about })), matched)
    expect([now({ index: 'products' }), now({}), now({ index: ' help-centre ' })]).toEqual([true, false, false])
    expect([now({ index: 'products', fields: { text: '(row)' } }), now({ index: 'products', rights: 'roles' }), now({ index: 'products', everybody: 'all' })]).toEqual([false, false, false])
    expect(isOnlyProposed(aboutOf(filled({ index: 'products' })), null)).toBe(false)
  })
  test('what it says about an index stands on the page in the language of the person', () => {
    const seen = { documents: 1_204, parts: 9_810 }
    expect([sizeText(en, seen), sizeText(de, { documents: 1, parts: null }), sizeText(en, { documents: null, parts: null })]).toEqual(['1,204 documents, 9,810 parts', '1 Dokument', null])
    expect(rightsText(en, { ...FOUND, isPersonal: true }).text).toBe('Rights by person: in the store')
    expect(rightsText(en, FOUND).text).toBe('Rights by person: on our side')
    expect(rightsText(en, { ...FOUND, matched: [] })).toEqual({ tone: 'bad', text: 'Rights by person: none' })
    for (const code of ['own_order', 'only_snippets', 'not_one_piece', 'own_model', 'no_fields']) for (const texts of [en, de]) expect([code, noteText(texts, code)]).toEqual([code, expect.not.stringMatching(/bases\./)])
    // the Runtime is newer, and says it itself
    for (const code of ['something_new', 'constructor']) expect(noteText(en, code)).toBeNull()
  })
  test('what it gives without a field of its own has a name for people, and a field with an odd name keeps its own', () => {
    expect(['(text)', '(row)', 'constructor', '__proto__', 'text'].map((name) => fieldText(en, name))).toEqual(['Text of the document', 'The whole row', 'constructor', '__proto__', 'text'])
    expect(shownOf(de, { store: 'vertex-ai-search', use: 'read', fields: { text: '(text)', title: 'constructor' }, ask_as_person: true })).toMatchObject({ 'fields.text': 'Text des Dokuments', 'fields.title': 'constructor', ask_as_person: 'Der Speicher selbst, im Namen jeder Person gefragt' })
  })
})

describe('the stores that the page shows', () => {
  const some = (count: number, first: Store['store'][] = []): Store[] => [...Array.from({ length: count }, (_, at) => ({ ...QDRANT, title: `Store ${at + 1}` })), ...first.map((store) => ({ ...QDRANT, store }))]
  test('are the first ones, and the others stand behind one card', () => {
    const { shown, left } = storesShown(some(10, ['arangodb', 'neo4j', 'rag-engine', 'yugabytedb', 'vertex-ai-search', 'singlestore']), null, false)
    expect([shown.map(({ store }) => store), left.length]).toEqual([['vertex-ai-search', 'rag-engine', 'neo4j', 'singlestore', 'yugabytedb', 'arangodb'], 10])
  })
  test('are all of them when only one would be left', () => {
    expect([some(7), some(8)].map((all) => storesShown(all, null, false)).map(({ shown, left }) => [shown.length, left.length])).toEqual([[7, 0], [6, 2]])
  })
  test('are all of them when somebody wants to see them, or has chosen one that stands behind the card', () => {
    const all = some(10, ['neo4j'])
    expect([storesShown(all, null, true), storesShown(all, all[8]!, false), storesShown(all, all[10]!, false)].map(({ shown, left }) => [shown.length, left.length])).toEqual([[11, 0], [11, 0], [6, 5]])
  })
  test('are compared in fewer rows: the first ones, and the one that is chosen', () => {
    const all = some(10, ['neo4j'])
    expect([storesCompared(all, null, false), storesCompared(all, all[10]!, false), storesCompared(all, all[8]!, false), storesCompared(all, all[8]!, true)].map((rows) => rows.length)).toEqual([6, 6, 7, 11])
    expect(storesCompared(all, all[8]!, false).at(-1)).toBe(all[8]!)
  })
})
