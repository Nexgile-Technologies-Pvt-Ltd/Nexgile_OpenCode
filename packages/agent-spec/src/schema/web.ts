/**
 * The web as a connection (CNX-10, docs/agents/web.md): a search, the text of one page, and a browser that goes through a few steps. All
 * three reach only the sites that an administrator of the area has named, and a package can name fewer of them.
 */
import { z } from 'zod'
import type { DataSchema, ObjectData } from './data.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { MomentSchema, TemplateSchema } from './values.ts'
import { text, TitleSchema } from './text.ts'

/** A name of a host, or `*.` and a name for everything below it. */
export const SITE_PATTERN = /^(?:\*\.)?(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/

/** What is wrong with the name of a site, or null. */
export function siteProblem(value: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:|\//i.test(value)) {
    const host = URL.canParse(value.includes('//') ? value : `https://${value}`) ? new URL(value.includes('//') ? value : `https://${value}`).hostname : ''
    return `Write only the name of the site${SITE_PATTERN.test(host) ? `: "${host}"` : ', such as "customs.example.com"'}. Every page of it belongs to it.`
  }
  if (/^\d+(?:\.\d+){3}$/.test(value)) return 'Write the name of a site, and no number of a machine.'
  if (!SITE_PATTERN.test(value)) return 'A site is a name in small letters, such as "customs.example.com", or "*.example.com" for everything below it.'
  return null
}

export const SiteSchema = z
  .string()
  .superRefine((value, ctx) => {
    const problem = siteProblem(value)
    if (problem !== null) ctx.addIssue({ code: 'custom', message: problem })
  })
  .meta({ pattern: SITE_PATTERN.source, maxLength: 255 })

/** Only the settings of an area can say it: every site of the internet. */
export const EVERY_SITE = '*'
/** Whether a host is one of these sites. `*.example.com` is everything below `example.com`, and not this one itself. */
export const isOfSites = (host: string, sites: readonly string[]): boolean => sites.some((site) => site === EVERY_SITE || (site.startsWith('*.') ? host.endsWith(site.slice(1)) : host === site))

/** What both lists allow, as a list. Of two that say the same place, the narrower one stays. */
export function sitesOfBoth(one: readonly string[], other: readonly string[]): string[] {
  const within = (site: string, sites: readonly string[]) => sites.some((wide) => site === wide || wide === EVERY_SITE || (wide.startsWith('*.') && site.replace(/^\*/, '').endsWith(wide.slice(1))))
  return [...new Set([...one.filter((site) => within(site, other)), ...other.filter((site) => within(site, one))])]
}

/** What a browser can be told to do. Each needs a name that stands on the page, and "open" an address. */
export const WEB_STEPS = ['open', 'click', 'fill', 'choose', 'enter'] as const
export type WebStepKind = (typeof WEB_STEPS)[number]
/** So many steps has one call. More would not end within its time. */
export const MOST_WEB_STEPS = 20

export const PageReadCallSchema = z.strictObject({
  page: TemplateSchema.describe('The address of one page: "${input.address}". It has to be on a site that the area and this package allow.'),
  about: TemplateSchema.describe('What of the page is wanted: "${input.question}". Then only the parts that fit are given. Without it, the page from its beginning.').optional(),
  limit: z.int().min(1).max(100).describe('The most parts of the page.'),
})

/** Every call begins with a new browser, so all its steps stand in it. That is what makes it safe to ask again. */
export const BrowseReadCallSchema = z.strictObject({
  browse: TemplateSchema.describe('The address with which the browser begins: "${input.address}".'),
  steps: TemplateSchema.describe('What it does there, one after the other: "${input.steps}", a field of the input that holds a list. Without it, the page is only opened, with its scripts.').optional(),
})

/** What a page of a test sends when somebody goes there. Each of them needs the yes of a person, as at a real site. */
export const COMPUTER_SENDS = ['send', 'buy', 'delete', 'terms'] as const

/** One page of the made-up web of a test. */
export const TestPageSchema = z.strictObject({
  address: z
    .string()
    .max(2_000)
    .refine((value) => URL.canParse(value) && /^https:$/.test(new URL(value).protocol) && new URL(value).username === '', { error: 'Write the whole address: "https://customs.example.com/hours".' })
    .describe('Its whole address. A site that the package does not allow is not reached, in a test as in real work.'),
  title: TitleSchema,
  text: text({ max: PACKAGE_LIMITS.documentText }).describe('Its text. A line with "#" is a heading, and "[words](address)" is a link that a browser can click.'),
  changed_at: MomentSchema.describe('The date that the search says for it.').optional(),
  sends: z.enum(COMPUTER_SENDS).describe('A link to this page is a button that sends something to the site, such as an order. An agent with a computer presses it only after a person has said yes.').optional(),
  leads_to: z.string().max(2_000).refine((value) => URL.canParse(value), { error: 'Write the whole address.' }).describe('Where it sends whoever opens it.').optional(),
})
export type TestPage = z.infer<typeof TestPageSchema>
export const TestPagesSchema = z.array(TestPageSchema).max(PACKAGE_LIMITS.expectations)

const words = (description: string, max?: number): DataSchema => ({ type: 'string', description, ...(max !== undefined && { maxLength: max }) })
const address = (description: string): DataSchema => ({ type: 'string', format: 'uri', description })

/** The input and the output that fit each of the three calls. Studio and both kits write them, and a package may name fewer fields of the output. */
export const WEB_READS = {
  search: {
    input: { type: 'object', properties: { words: words('What is searched, in a few words. No name of a customer, no number of a contract and nothing else out of the case that a stranger may not see.', 400) }, required: ['words'] },
    output: { type: 'array', items: { type: 'object', properties: { title: words('The title of the page.'), address: address('Where it is.'), changed_at: words('Its date, when the search knows one.'), text: words('A short text out of it.') }, required: ['title', 'address', 'text'] } },
  },
  page: {
    input: { type: 'object', properties: { address: address('The address of the page, as the search gave it.'), question: words('What of the page is wanted.', 400) }, required: ['address'] },
    output: { type: 'array', items: { type: 'object', properties: { title: words('The title of the page.'), address: address('Where it is.'), changed_at: words('Its date, when the page says one.'), place: words('The heading below which the text stands.'), text: words('The text.') }, required: ['title', 'address', 'text'] } },
  },
  browse: {
    input: {
      type: 'object',
      properties: {
        address: address('The page with which the browser begins.'),
        steps: {
          type: 'array', maxItems: MOST_WEB_STEPS,
          description: 'All steps from the beginning, one after the other. Each call begins with a new browser, so say the ones of the last call again.',
          items: {
            type: 'object',
            properties: {
              do: { type: 'string', enum: [...WEB_STEPS], description: 'open: another address. click: a button or a link. fill: write into a field. choose: one entry of a list. enter: the Enter key in a field.' },
              on: words('The name of the button, the link, the field or the list, as it stands in "controls".', 300),
              with: words('For open the address, for fill the text, for choose the entry.', 2_000),
            },
            required: ['do'],
          },
        },
      },
      required: ['address'],
    },
    output: {
      type: 'object',
      properties: {
        title: words('The title of the page after the last step.'),
        address: address('Where the browser is after the last step.'),
        text: words('What stands on the page.'),
        controls: { type: 'array', description: 'What can be clicked, filled in or chosen there.', items: { type: 'object', properties: { kind: words('button, link, field, list or choice.'), name: words('Its name.'), value: words('What stands in it now.') }, required: ['kind', 'name'] } },
        stopped: words('Why it did not do all steps.'),
        pictures: { type: 'array', description: 'A picture of the page after each step.', items: { type: 'string', format: 'file' } },
      },
      required: ['title', 'address', 'text', 'controls'],
    },
  },
} as const satisfies Record<'search' | 'page' | 'browse', { input: ObjectData; output: DataSchema }>
