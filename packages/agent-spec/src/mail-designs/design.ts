/**
 * The design of an organization for the emails that people outside get (STP-3, docs/agents/mail-designs.md): its colours, its logo, what stands above and
 * below the text, and for those who want it their own HTML with named places. The words of a question or an approval stay in the package. A design
 * has no word about a case, and nothing in it can take the place of the code by which somebody outside proves who they are.
 */
import { z } from 'zod'
import { MAIL_LANGUAGES, type MailLanguage } from '../schema/asks.ts'
import { ID_PATTERN, textProblem } from '../schema/text.ts'

export const MAIL_DESIGN_LIMITS = {
  title: 80,
  header: 200,
  footer: 1_000,
  /** Characters of the own HTML. */
  html: 40_000,
  /** The logo among them. */
  pictures: 6,
  /** Of all pictures together. An email writes them in Base64, which takes a third more. */
  pictureBytes: 48_000,
  /** Of a whole email. Some programs cut off what is longer, and with it the way to say no. */
  mailBytes: 100_000,
  address: 500,
} as const
const L = MAIL_DESIGN_LIMITS

const words = (max: number, lines: 'one' | 'many') =>
  z.string().max(max).superRefine((value, ctx) => {
    const problem = textProblem(value, lines)
    if (problem !== null) ctx.addIssue({ code: 'custom', message: problem })
  })
const ColourSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, { error: 'Write a colour as #1f7a4d.' })

export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/gif'] as const
export type PictureType = (typeof PICTURE_TYPES)[number]
const BEGINS: Record<PictureType, string> = { 'image/png': 'iVBORw0KGgo', 'image/jpeg': '/9j/', 'image/gif': 'R0lGOD' }
/** The bytes of a text in Base64. */
export const bytesOfBase64 = (data: string): number => (data.length / 4) * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)
/** What the kind of a picture is by its first bytes. SVG is not among them: hardly any mail program shows it, and it can hold a program. */
export const pictureTypeOf = (data: string): PictureType | null => PICTURE_TYPES.find((type) => data.startsWith(BEGINS[type])) ?? null

export const DesignPictureSchema = z
  .strictObject({
    type: z.enum(PICTURE_TYPES),
    data: z.string().min(1).max(Math.ceil(L.pictureBytes / 3) * 4).regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/, { error: 'This picture is damaged.' }),
    /** What somebody reads who sees no pictures. Many programs show none at first. */
    alt: words(L.header, 'one'),
    /** How wide it is shown, in points. */
    width: z.int().min(16).max(600),
  })
  .refine(({ type, data }) => pictureTypeOf(data) === type, { error: 'This file is no picture of the kind that its name says. Take a PNG, a JPEG or a GIF.' })
export type DesignPicture = z.infer<typeof DesignPictureSchema>

/** A page of the organization in front of ours: `https`, without anything that names a person or a case. */
export const FrontPageSchema = z.string().max(L.address).superRefine((value, ctx) => {
  const problem = frontPageProblem(value)
  if (problem !== null) ctx.addIssue({ code: 'custom', message: problem })
})
/** Null: it can stand in front of our page. The address is held against the ones that are allowed letter by letter, so there is one way to write it. */
export function frontPageProblem(value: string): string | null {
  const url = URL.canParse(value) ? new URL(value) : null
  if (url?.protocol !== 'https:') return 'Write the whole address of the page, with https:// in front.'
  if (url.username !== '' || url.password !== '') return 'An address with a name or a password in it cannot stand in an email.'
  if (url.hash !== '' || value.includes('#')) return 'Leave out the # and what stands behind it: the way to our page stands there.'
  if (url.search !== '' || value.includes('?')) return 'Leave out the ? and what stands behind it: everybody gets the same address.'
  if (/^(?:localhost|.*\.localhost|\[.*\]|\d+(?:\.\d+){3})$/.test(url.hostname) || !url.hostname.includes('.')) return 'People outside cannot open this address. Write the name of a server on the internet.'
  return url.href === value ? null : `Write it so: ${url.href}`
}

const TextsSchema = z.strictObject({ header: words(L.header, 'one'), footer: words(L.footer, 'many') })

export const MailDesignSchema = z
  .strictObject({
    colours: z.strictObject({ header: ColourSchema.describe('Behind the logo and the name.'), button: ColourSchema, }),
    logo: DesignPictureSchema.optional(),
    /** What stands above and below the text, in each language that has other words. The first one is for everybody else. */
    texts: z.strictObject({ en: TextsSchema.optional(), de: TextsSchema.optional() }).refine((texts) => MAIL_LANGUAGES.some((language) => texts[language] !== undefined), { error: 'Write the name of your organization in one language at least.' }),
    /** Own HTML with places in it. Without it the email has our form in these colours. */
    html: z.string().min(1).max(L.html).optional(),
    /** For the own HTML: `<img src="picture:map">`. */
    pictures: z.record(z.string().max(40).regex(ID_PATTERN), DesignPictureSchema).refine((all) => Object.keys(all).length < L.pictures, { error: `At most ${L.pictures} pictures, with the logo.` }).optional(),
    front: FrontPageSchema.optional(),
  })
  .superRefine(({ logo, pictures }, ctx) => {
    const bytes = [...(logo ? [logo] : []), ...Object.values(pictures ?? {})].reduce((sum, { data }) => sum + bytesOfBase64(data), 0)
    if (bytes > L.pictureBytes) ctx.addIssue({ code: 'custom', path: [logo ? 'logo' : 'pictures'], message: `The pictures have ${Math.ceil(bytes / 1000)} KB, and there is room for ${L.pictureBytes / 1000}. Some mail programs cut off a larger email.` })
  })
export type MailDesign = z.infer<typeof MailDesignSchema>

/** The words above and below in this language, or in the first one that there is. */
export const textsOf = ({ texts }: Pick<MailDesign, 'texts'>, language: MailLanguage): { header: string; footer: string } => texts[language] ?? MAIL_LANGUAGES.map((one) => texts[one]).find((one) => one !== undefined)!

/** What stands in the own HTML in the places of the email. The first five have to be there, each once. */
export const NEEDED_PLACES = ['text', 'button', 'no', 'who', 'address'] as const
export const MAIL_PLACES = [...NEEDED_PLACES, 'title', 'facts', 'logo', 'header', 'footer'] as const
export type NeededPlace = (typeof NEEDED_PLACES)[number]
export type MailPlace = (typeof MAIL_PLACES)[number]
export const isPlace = (name: string): name is MailPlace => (MAIL_PLACES as readonly string[]).includes(name)
