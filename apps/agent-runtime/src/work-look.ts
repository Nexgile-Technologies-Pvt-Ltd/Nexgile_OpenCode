/**
 * How the pages for employees look in an area (CHT-4): the name of the company, its colour and its sign, what stands at their top, and whom to
 * ask. The settings file says it, or a page of the Console (`area-settings/`).
 */
import { isSeenLine } from '@nexgile/agent-spec/signs'
import { z } from 'zod'

export const LONGEST_WORK_NAME = 60
export const LONGEST_ABOUT = 600
export const LONGEST_CONTACT = 200
/** As text in the setting, which is a third more than its bytes. A sign is as large as a finger, so more is only slow. */
export const MOST_SIGN_CHARACTERS = 40_000

export interface WorkLook {
  /** Beside the sign, "Acme agents". Without it, the name of the area. */
  name?: string
  /** `#00857a`. The pages make it lighter or darker until its words can be read. */
  colour?: string
  /** One or two letters, or a picture as `data:image/png;base64,…`. */
  sign?: string
  /** Who runs this and what happens with the data, by language, with `any` for every other one. */
  about?: Record<string, string>
  /** Whom somebody asks who finds no agent, or has another question. */
  contact?: string
}

const NOBODY_SEES = 'has signs in it that nobody can see'
const line = (most: number) => z.string().trim().min(1, 'is empty').max(most).refine(isSeenLine, NOBODY_SEES)
/** Several lines, as people read them. */
const about = z.string().trim().min(1, 'is empty').max(LONGEST_ABOUT).refine((text) => text.split(/\r?\n/).every(isSeenLine), NOBODY_SEES)

/** What the first bytes of a picture say. The name of its kind alone says nothing. */
const BEGINS: Readonly<Record<string, (bytes: Buffer) => boolean>> = {
  png: (bytes) => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  jpeg: (bytes) => bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  webp: (bytes) => bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP',
}
const PICTURE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/

function whyNoSign(sign: string): string | null {
  if (!sign.startsWith('data:')) {
    if (!/^[^\p{C}\p{Z}]+$/u.test(sign)) return 'is one or two letters, or a picture'
    return [...new Intl.Segmenter().segment(sign)].length > 2 ? 'has more than two letters' : null
  }
  if (sign.length > MOST_SIGN_CHARACTERS) return `is a picture of more than ${Math.floor((MOST_SIGN_CHARACTERS * 3) / 4 / 1000)} KB`
  const [, kind, text] = PICTURE.exec(sign) ?? []
  return kind !== undefined && BEGINS[kind]!(Buffer.from(text!, 'base64')) ? null : 'is no picture that this program knows: PNG, JPEG or WebP, as data:image/png;base64,…'
}

/** `work` of an area. */
export const workSchema = z
  .strictObject({
    name: line(LONGEST_WORK_NAME),
    colour: z.string().toLowerCase().regex(/^#[0-9a-f]{6}$/, 'is no colour such as "#00857a"'),
    sign: z.string().trim().superRefine((sign, ctx) => {
      const why = whyNoSign(sign)
      if (why !== null) ctx.addIssue({ code: 'custom', message: why, input: undefined })
    }),
    /** One text for everybody, or one for each language: `de`, `en`, and `any` for all others. */
    about: z.preprocess((given) => (typeof given === 'string' ? { any: given } : given), z.record(z.string().regex(/^(?:[a-z]{2,3}|any)$/, 'is not a language, such as de, en or any'), about).refine((texts) => Object.keys(texts).length > 0, 'has no text')),
    contact: line(LONGEST_CONTACT),
  })
  .partial()
  .transform((look): WorkLook => Object.fromEntries(Object.entries(look).filter(([, value]) => value !== undefined)))
