/** What a search hears beside its words (APP-4, #2149): news, pictures and videos, how old, from which country and in which language. */
import { describe, expect, test } from 'bun:test'
import { WEB_FOUND, WEB_READS } from '@nexgile/agent-spec/schema'
import type { JsonObject, ToolOutcome } from '../../../contracts/index.ts'
import { createMadeUpWeb, CUSTOMS, done, type Listed, NOW, OUTSIDE, POST, rigOf, rows, SEARCH_NAMES, type SearchName, settingsOf } from './world.ts'

const QUESTION = 'customs Hamburg'
const call = { search: '${input.words}', limit: 5, since: '${input.since}', until: '${input.until}', country: '${input.country}', language: '${input.language}' }
const schemaOf = (finds?: keyof typeof WEB_FOUND): JsonObject => (finds !== undefined && finds in WEB_FOUND ? WEB_FOUND[finds] : WEB_READS.search.output) as unknown as JsonObject
const more = (rig: ReturnType<typeof rigOf>, input: JsonObject, operation: JsonObject = {}): Promise<ToolOutcome> =>
  rig.call({ ...call, ...operation }, { words: QUESTION, ...input }, { outputSchema: schemaOf(operation.finds as keyof typeof WEB_FOUND) })
const refusal = (outcome: ToolOutcome): string => {
  if (outcome.kind === 'done') throw new Error('It was not refused.')
  return `${outcome.kind} ${outcome.code}: ${outcome.message}`
}

describe('news, pictures and videos of Brave', () => {
  test('news with who published them and when, and nothing of another site', async () => {
    const rig = rigOf(settingsOf('brave'))
    const outcome = await more(rig, {}, { finds: 'news' })
    expect(rows(outcome)).toEqual([
      { title: 'Strike at the customs office Hamburg', address: `https://${CUSTOMS}/news/strike`, changed_at: '2027-01-30T06:00:00.000Z', text: 'The customs office Hamburg stays closed on Monday, because its people are on strike.', by: 'Customs newsroom' },
      { title: 'A new hall for customs in Hamburg', address: `https://${CUSTOMS}/news/new-hall`, changed_at: '2026-11-02T09:00:00.000Z', text: 'Customs in Hamburg has moved into a new hall.', by: 'Customs newsroom' },
      // the publisher lets no program use it: only its address is there
      { title: `https://${POST}/news/closed`, address: `https://${POST}/news/closed`, text: '' },
      { title: 'Parcels from Hamburg over the holidays', address: `https://${POST}/news/holidays`, changed_at: '2026-12-20T12:00:00.000Z', text: 'Parcels to customs in Hamburg take four days over the holidays.', by: 'The post' },
    ].toSorted((a, b) => rows(outcome).findIndex(({ address }) => address === a.address) - rows(outcome).findIndex(({ address }) => address === b.address)) as never)
    expect(done(outcome).documents).toHaveLength(4)
    expect(rig.web.seen.map(({ path }) => path.split('?')[0])).toEqual(['/res/v1/news/search'])
    expect(rig.web.searches.asked[0]).toMatchObject({ finds: 'news', sites: ['customs.example.test', 'post.example.test'] })
  })

  test('a picture names itself only when its own site is allowed, and never the address of a copy at the search', async () => {
    const found = done(await more(rigOf(settingsOf('brave')), {}, { finds: 'pictures' }))
    const page = `https://${CUSTOMS}/offices/hamburg`
    expect(found.output).toEqual([
      { title: 'The customs hall in Hamburg', address: page, width: 800, height: 600 },
      { title: 'The customs office Hamburg from the street', address: page, picture: `https://${CUSTOMS}/pictures/hamburg-street.jpg`, width: 1600, height: 900 },
    ].toSorted((a) => (a.title === (found.output as Array<{ title: string }>)[0]!.title ? -1 : 1)) as never)
    // two pictures of one page are one source
    expect(found.documents!.map(({ address }) => address)).toEqual([page])
    expect(JSON.stringify(found)).not.toMatch(/imgs\.search|collect\./)
    const open = done(await more(rigOf(settingsOf('brave', { sites: ['*'], never: [OUTSIDE] })), {}, { finds: 'pictures' }))
    expect(JSON.stringify(open.output)).toContain('https://pictures.example.test/hall.jpg')
    expect(JSON.stringify(open)).not.toContain(OUTSIDE)
  })

  test('videos with their length and who made them', async () => {
    const found = rows(await more(rigOf(settingsOf('brave')), {}, { finds: 'videos' }))
    expect(found.find(({ address }) => address!.startsWith(`https://${CUSTOMS}`))).toEqual({ title: 'How to declare a parcel at customs in Hamburg', address: `https://${CUSTOMS}/videos/declare`, changed_at: '2027-01-15T08:00:00.000Z', text: 'Three steps at the counter in Hamburg.', by: 'Customs', length: '03:25' })
    expect(found).toHaveLength(2)
  })

  test('nothing found says of what, and a picture knows no age', async () => {
    for (const [finds, words] of [['news', 'No news were found'], ['pictures', 'No picture was found'], ['videos', 'No video was found']] as const) {
      expect(done(await more(rigOf(settingsOf('brave')), { words: 'zeppelin' }, { finds })).notes[0]).toStartWith(words)
    }
    const { notes } = done(await more(rigOf(settingsOf('brave')), { since: 'week' }, { finds: 'pictures' }))
    expect(notes).toContain('Nobody can say how old a picture is, so pictures of every age were looked for.')
  })

  test('another search says who finds them, and nothing is sent', async () => {
    for (const name of SEARCH_NAMES.filter((one) => one !== 'brave')) {
      const rig = rigOf(settingsOf(name))
      for (const finds of ['news', 'pictures', 'videos']) expect(refusal(await more(rig, {}, { finds }))).toMatch(new RegExp(`^not_sent no_access: .* finds pages and no ${finds}\\. Brave Search finds them, and an administrator`))
      expect(rig.web.seen).toEqual([])
      expect(done(await more(rig, {}, { finds: 'pages' })).output).not.toEqual([])
    }
  })

  test('many sites and a long search keep to the smaller limits', async () => {
    const sites = Array.from({ length: 60 }, (_, at) => `site-${at}.example.test`)
    const rig = rigOf(settingsOf('brave', { sites }))
    const outcome = done(await more(rig, {}, { finds: 'news' }))
    expect(rig.web.seen).toHaveLength(5)
    for (const { path } of rig.web.seen) {
      const q = new URL(path, 'https://x').searchParams.get('q')!
      expect([q.length <= 400, q.split(' ').length <= 50]).toEqual([true, true])
    }
    expect(outcome.output).toEqual([])
    expect(refusal(await more(rigOf(settingsOf('brave')), { words: 'word '.repeat(51) }, { finds: 'videos' }))).toContain('takes at most 50 words')
  })

  test('its refusals have their words here too', async () => {
    const rig = rigOf(settingsOf('brave'))
    rig.web.searches.order('brave', 'used_up', 1)
    expect(refusal(await more(rig, {}, { finds: 'news' }))).toStartWith('refused day_used_up')
    const away = rigOf(settingsOf('brave'))
    away.web.searches.order('brave', 'away', 1)
    // it passes, and a search is no change that could be made twice
    expect(done(await more(away, {}, { finds: 'news' })).output).not.toEqual([])
    expect(refusal(await more(rigOf(settingsOf('brave'), { secret: 'another' }), {}, { finds: 'pictures' }))).toStartWith('refused sign_in_needed')
  })
})

describe('how old it may be', () => {
  const dates = (outcome: ToolOutcome) => rows(outcome).map(({ changed_at }) => changed_at?.slice(0, 10))

  test('each word and two days go to the services that know them', async () => {
    const asked = async (name: SearchName, input: JsonObject) => {
      const rig = rigOf(settingsOf(name))
      await more(rig, input)
      const { path, body } = rig.web.seen[0]!
      const { q: _, count: __, ...query } = Object.fromEntries(new URL(path, 'https://x').searchParams)
      return body === '' ? query : Object.fromEntries(Object.entries(JSON.parse(body) as JsonObject).filter(([key]) => /date|time|recency/.test(key) && key !== 'include_published_date'))
    }
    for (const [word, short] of [['day', 'pd'], ['week', 'pw'], ['month', 'pm'], ['year', 'py']] as const) {
      expect(await asked('brave', { since: word })).toMatchObject({ freshness: short })
      expect(await asked('tavily', { since: word })).toEqual({ time_range: word })
      expect(await asked('perplexity', { since: word.toUpperCase() })).toEqual({ search_recency_filter: word })
    }
    const days = { since: '2027-01-05', until: '2027-01-15' }
    expect(await asked('brave', days)).toMatchObject({ freshness: '2027-01-05to2027-01-15' })
    expect(await asked('tavily', days)).toEqual({ start_date: '2027-01-04', end_date: '2027-01-16' })
    expect(await asked('perplexity', days)).toEqual({ search_after_date_filter: '01/05/2027', search_before_date_filter: '01/16/2027' })
    // without a last day, until today
    expect(await asked('brave', { since: '2027-01-05' })).toMatchObject({ freshness: '2027-01-05to2027-02-01' })
    // without an age, nothing is said about it
    for (const name of ['tavily', 'perplexity'] as const) expect(await asked(name, {})).toEqual({})
    expect(await asked('brave', {})).not.toHaveProperty('freshness')
  })

  test('both days count themselves', async () => {
    for (const name of ['brave', 'tavily', 'perplexity', 'anthropic'] as const) {
      const rig = rigOf(settingsOf(name))
      expect(dates(await more(rig, { since: '2027-01-11', until: '2027-01-11' })).filter(Boolean)).toContain('2027-01-11')
      expect(dates(await more(rig, { since: '2027-01-12' }))).not.toContain('2027-01-11')
      expect(dates(await more(rig, { since: '2027-01-01', until: '2027-01-10' }))).not.toContain('2027-01-11')
    }
  })

  test('a search that knows no time says so, and what is older is left out all the same', async () => {
    const { notes, output } = done(await more(rigOf(settingsOf('anthropic')), { since: '2027-01-15' }))
    expect((output as Array<{ changed_at?: string }>).every(({ changed_at }) => changed_at === undefined || changed_at >= '2027-01-15')).toBe(true)
    expect(notes.join(' ')).toMatch(/left out, because (?:it is|they are) not from the time.*The web search of Anthropic cannot search for a time\. What has no date can be of any age\./)
    expect(done(await more(rigOf(settingsOf('perplexity')), { since: '2027-01-15' })).notes).toContain('What has no date is of an unknown age.')
    expect(done(await more(rigOf(settingsOf('perplexity')), {})).notes).toEqual([])
  })

  test('a page whose clock is ahead is new, and not from another time', async () => {
    const ahead: Listed = { address: `https://${CUSTOMS}/ahead`, title: 'customs Hamburg tomorrow', text: 'customs Hamburg', changed: '2027-02-02T01:00:00Z', language: 'en' }
    const web = () => createMadeUpWeb({ more: [ahead], now: () => NOW })
    expect(dates(await more(rigOf(settingsOf('anthropic'), { web: web() }), { since: 'week' }))).toContain('2027-02-02')
    expect(dates(await more(rigOf(settingsOf('anthropic'), { web: web() }), { since: '2027-01-01', until: '2027-01-31' }))).not.toContain('2027-02-02')
  })

  test('an age that says nothing is refused with words that help, and nobody is asked', async () => {
    const rig = rigOf(settingsOf('brave'))
    for (const [input, words] of [
      [{ since: 'yesterday' }, 'Since when something counts is "day", "week", "month", "year", or a day such as "2027-01-31".'],
      [{ since: '2027-02-30' }, 'or a day such as'], [{ since: '2027-13-01' }, 'or a day such as'], [{ since: '31.01.2027' }, 'or a day such as'],
      [{ until: '2027-01-31' }, 'Say since when something counts too'],
      [{ since: 'week', until: '2027-01-31' }, '"week" goes back from today'],
      [{ since: '2027-01-01', until: 'today' }, 'The last day that counts has to be a day'],
      [{ since: '2027-01-10', until: '2027-01-09' }, 'The first day lies after the last one'],
      [{ since: '2027-02-02' }, 'This day has not come yet'],
      [{ since: 7 }, 'has to be a text'],
      [{ country: 'Germany' }, 'A country is its two letters'], [{ country: 'D1' }, 'A country is its two letters'], [{ language: 'German' }, 'A language is its two letters'], [{ language: 'de&q=x' }, 'A language is its two letters'],
    ] as const) {
      const said = refusal(await more(rig, input))
      expect(said).toStartWith('refused bad_input')
      expect(said).toContain(words)
    }
    expect(rig.web.seen).toEqual([])
    // nothing written is nothing said
    expect(done(await more(rig, { since: '', until: ' ', country: '', language: '' })).notes).toEqual([])
    expect(done(await more(rig, { since: '2027-02-01', until: '2027-12-31' })).kind).toBe('done')
  })
})

describe('for whom it looks', () => {
  test('what the call says goes before the settings', async () => {
    const settings = { country: 'DE', language: 'de' }
    for (const name of ['brave', 'perplexity'] as const) {
      const rig = rigOf(settingsOf(name, settings))
      await more(rig, {})
      await more(rig, { country: 'fr', language: 'FR' })
      expect(rig.web.searches.asked.map(({ country, language }) => [country, language])).toEqual([['DE', 'de'], ['FR', 'fr']])
    }
    const tavily = rigOf(settingsOf('tavily', settings))
    await more(tavily, { country: 'CH' })
    expect(tavily.web.searches.asked[0]!.country).toBe('switzerland')
  })

  test('a country or a language that Brave does not know is no refusal, and some have another name there', async () => {
    const rig = rigOf(settingsOf('brave'))
    const { notes } = done(await more(rig, { country: 'LU', language: 'lb' }))
    expect(rig.web.searches.asked[0]).toMatchObject({ country: 'ALL' })
    expect(rig.web.searches.asked[0]).not.toHaveProperty('language')
    expect(notes).toEqual(['Brave Search has no search for the country LU, so every country was searched.', 'Brave Search has no search in the language "lb", so nothing was said about the language.'])
    for (const [ours, theirs] of [['zh', 'zh-hans'], ['pt', 'pt-pt'], ['no', 'nb'], ['uk', 'uk']] as const) {
      await more(rig, { language: ours })
      expect(rig.web.searches.asked.at(-1)!.language).toBe(theirs)
    }
  })
})
