/** APP-4: a search in the web, tried on the page that says where everything runs. Its small package passes the check, and says no more than what was asked. */
import { expect, test } from 'bun:test'
import { readPackage } from '@nexgile/agent-spec/files'
import { unpackPackage } from '@nexgile/agent-spec/release'
import { checkData } from '@nexgile/agent-spec/schema'
import { searchOfConnection } from '../../connectors/web/index.ts'
import { checkedWorkflow } from '../../interpreter/index.ts'
import { problemsOf } from '../../releases/check.ts'
import { aloneCallId, asTried } from '../draft.ts'
import { CALL_PACKAGE, isCallOf } from '../of-connection.ts'
import { packageOfWebTry, WEB_TRIES } from '../of-web.ts'

test('every kind of search and a question: the package passes the check, and its one step can run', async () => {
  for (const tried of WEB_TRIES) {
    const call = packageOfWebTry('the-web', tried)
    const unpacked = await unpackPackage(call.archive)
    if (!unpacked.ok) throw new Error(JSON.stringify(unpacked))
    const read = readPackage(unpacked.files)
    if (!read.ok) throw new Error(JSON.stringify(read.problems))
    const { model } = read.package
    expect([tried, problemsOf(read.package).map(({ file, message }) => `${file}: ${message}`)]).toEqual([tried, []])
    expect(call).toMatchObject({ kind: 'read', id: tried })
    expect(() => checkedWorkflow(asTried(model), aloneCallId('read', tried))).not.toThrow()
    // no list of sites: that of the connection holds
    expect(model.connections!.connections).toEqual({ 'the-web': { kind: 'web', title: 'The web', access: 'itself' } } as never)
    expect([isCallOf(model, 'the-web'), isCallOf(model, 'other'), model.manifest.name]).toEqual([true, false, CALL_PACKAGE])
  }
})

test('the form takes words, a country and an age, and nothing else', () => {
  const { input } = packageOfWebTry('the-web', 'news')
  expect(checkData(input, { words: 'lamps', country: 'AT', since: 'year' })).toEqual([])
  for (const wrong of [{}, { words: '' }, { words: 'x'.repeat(401) }, { words: 'lamps', country: 'Austria' }, { words: 'lamps', since: 'decade' }, { words: 'lamps', sites: ['a.example'] }]) {
    expect([wrong, checkData(input, wrong as never).length > 0]).toEqual([wrong, true])
  }
  expect(checkData(packageOfWebTry('the-web', 'answer').input, { question: 'Which lamps?' })).toEqual([])
})

test('what a page says about a search comes from the settings of the connection', () => {
  expect(searchOfConnection({ search: 'brave', sites: ['a.example.com', 'b.example.com'], country: 'DE' })).toEqual({ service: 'brave', name: 'Brave Search', finds: ['pages', 'news', 'pictures', 'videos'], answers: false, sites: 2, country: 'DE' })
  expect(searchOfConnection({ search: 'perplexity', sites: ['*'] })).toEqual({ service: 'perplexity', name: 'Perplexity', finds: ['pages'], answers: true, sites: null, country: null })
  // one that only opens pages, and settings that are not right
  expect(searchOfConnection({ sites: ['a.example.com'] })).toBeNull()
  expect(searchOfConnection({ search: 'nobody', sites: ['a.example.com'] })).toBeNull()
})
