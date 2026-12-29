/**
 * The settings of a connection of the kind `web` (CNX-10): who searches, which sites may be opened and which never, and what is never told
 * outside. The secret is the key of the search, and no part of them.
 */
import { EVERY_SITE, isOfSites, SITE_PATTERN, siteProblem } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { CONTENT_SHAPES, type ContentShape } from '../../contracts/index.ts'
import type { HttpSettings } from '../http/settings.ts'
import { addressSchema, encryptionProblem, problemIn, TlsSchema } from '../settings.ts'

/** Two services that only search, and the search of two providers of models. */
export const SEARCHES = ['brave', 'tavily', 'anthropic', 'openai'] as const
export type SearchName = (typeof SEARCHES)[number]
const BY_MODEL: readonly SearchName[] = ['anthropic', 'openai']

/** What a person knows it by. */
export const NAME_OF_SEARCH: Readonly<Record<SearchName, string>> = { brave: 'Brave Search', tavily: 'Tavily', anthropic: 'The web search of Anthropic', openai: 'The web search of OpenAI' }

/** Where each of them is, and how it takes its key. */
export const USUAL_PLACE: Readonly<Record<SearchName, { url: string; signIn: 'bearer' | { header: string } }>> = {
  brave: { url: 'https://api.search.brave.com/res/v1', signIn: { header: 'X-Subscription-Token' } },
  tavily: { url: 'https://api.tavily.com', signIn: 'bearer' },
  anthropic: { url: 'https://api.anthropic.com/v1', signIn: { header: 'x-api-key' } },
  openai: { url: 'https://api.openai.com/v1', signIn: 'bearer' },
}

/** Without `hide`, none of these goes out, whatever the rules of the area say: nobody finds a page with them, and they belong to somebody. */
export const USUALLY_HIDDEN: readonly ContentShape[] = ['card', 'iban', 'us_ssn', 'email', 'secret']

const MOST_SITES = 100
const MOST_SIGN_INS = 20
const site = z.string().max(255)
const named = site.superRefine((value, ctx) => {
  const problem = siteProblem(value)
  if (problem !== null) ctx.addIssue({ code: 'custom', message: problem })
}).meta({ pattern: SITE_PATTERN.source })

export const WebSettingsSchema = z
  .strictObject({
    /** Without it nothing is searched, and pages can still be opened. */
    search: z.enum(SEARCHES).optional(),
    /** Which model searches, when a provider of models does it. */
    model: z.string().min(1).max(200).optional(),
    /** Only when the search is somewhere else than usual, such as behind a gateway of the company. */
    url: addressSchema('https://search.example.com/v1').optional(),
    tls: TlsSchema.optional(),
    /** Nothing else is ever searched, opened or shown. */
    sites: z
      .array(site.superRefine((value, ctx) => {
        const problem = value === EVERY_SITE ? null : siteProblem(value)
        if (problem !== null) ctx.addIssue({ code: 'custom', message: problem })
      }))
      .min(1, 'Name at least one site, such as "customs.example.com". "*" is every site of the internet.')
      .max(MOST_SITES),
    /** Out of `sites`, these are left alone. */
    never: z.array(named).max(MOST_SITES).optional(),
    /** Those of `sites` that lie in the network of the company. Any other one that leads there is refused. */
    inside: z.array(named).max(MOST_SITES).optional(),
    /** For whom the search looks: a country with its two letters. */
    country: z.string().regex(/^[A-Z]{2}$/, 'Write the two letters of a country, such as "DE".').optional(),
    language: z.string().regex(/^[a-z]{2}$/, 'Write the two letters of a language, such as "de".').optional(),
    /** Pages may be opened in a browser, in a sealed box. */
    browser: z.literal(true, { error: 'Write "browser: true", or leave it out.' }).optional(),
    /** Only on these sites the browser may send something that somebody filled in. Everywhere else it only opens and reads. */
    forms: z.array(named).max(MOST_SITES).optional(),
    /** For an agent with a computer of its own: with which account it signs in on a site. The password is a secret of the area, and no agent ever reads it. */
    sign_ins: z.record(named.refine((value) => !value.startsWith('*.'), 'Name one site, such as "portal.example.com". A password goes to no other one.'), z.strictObject({ name: z.string().trim().min(1).max(200) })).refine((all) => Object.keys(all).length <= MOST_SIGN_INS, `Name at most ${MOST_SIGN_INS}.`).optional(),
    /** What never goes out: neither in a search nor in an address nor in a field. Without it, card numbers, bank accounts, email addresses and keys. */
    hide: z.array(z.enum(CONTENT_SHAPES)).max(CONTENT_SHAPES.length).optional(),
    /** Searches at the same time. The others wait. */
    at_once: z.int().min(1).max(200).optional(),
    /** Searches that begin within one second. Without it, as many as there are. */
    per_second: z.int().min(1).max(1000).optional(),
  })
  .superRefine(({ search, model, url, tls, sites, never = [], inside = [], browser, forms = [], sign_ins: signIns = {} }, ctx) => {
    const issue = (path: Array<string | number>, message: string) => ctx.addIssue({ code: 'custom', message, path })
    if (search !== undefined && BY_MODEL.includes(search) && model === undefined) issue(['model'], 'Here a model searches. Say which one, as its provider calls it.')
    if (model !== undefined && (search === undefined || !BY_MODEL.includes(search))) issue(['model'], 'Only the search of a provider of models has a model.')
    if (url !== undefined && search === undefined) issue(['url'], 'This is the address of the search, and none is named.')
    if (search === undefined && sites.includes(EVERY_SITE)) issue(['search'], 'Without a search, name the sites: nobody would know what there is to open.')
    const problem = url === undefined ? null : encryptionProblem(url, tls)
    if (problem !== null) issue(['url'], problem)
    if (sites.includes(EVERY_SITE) && sites.length > 1) issue(['sites'], '"*" is every site, so the others say nothing. Write "*" alone, or name the sites.')
    const isAllowed = (one: string) => isOfSites(one.replace(/^\*\./, ''), sites) || sites.includes(one)
    for (const [at, one] of never.entries()) if (sites.length > 0 && !isAllowed(one)) issue(['never', at], 'This site is not allowed anyway.')
    for (const [name, list] of [['inside', inside], ['forms', forms]] as const) {
      for (const [at, one] of list.entries()) if (!isAllowed(one) || never.includes(one)) issue([name, at], 'Name this site in "sites" too.')
    }
    if (browser && sites.includes(EVERY_SITE)) issue(['browser'], 'A browser opens only sites with a name. Name them in "sites", or make a second connection for the browser.')
    for (const one of Object.keys(signIns)) if (!isOfSites(one, sites) || isOfSites(one, never)) issue(['sign_ins', one], 'Name this site in "sites" too.')
    if (Object.keys(signIns).length > 0 && !browser) issue(['sign_ins'], 'Only a browser signs in on a page: write "browser: true" too.')
    if (forms.length > 0 && !browser) issue(['forms'], 'Only a browser fills in forms: write "browser: true" too.')
  })
export type WebSettings = z.infer<typeof WebSettingsSchema>

/** The same for the way over HTTP: where the search is, and how it takes its key. */
export type WebWay = Omit<WebSettings, 'url'> & Pick<HttpSettings, 'url' | 'sign_in'>
export const WebWaySchema: z.ZodType<WebWay> = WebSettingsSchema.transform(({ url, search, ...settings }) => ({
  ...settings,
  ...(search !== undefined && { search }),
  url: url ?? USUAL_PLACE[search ?? 'brave'].url,
  sign_in: search === undefined ? 'none' : USUAL_PLACE[search].signIn,
}))

/** What a person has to repair in the settings, or null. */
export const webSettingsProblem = (settings: unknown): string | null => problemIn(WebSettingsSchema, settings)
