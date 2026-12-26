/**
 * How a request names a variant of a project (SCP-10), and for whom something is: shared by the variants themselves
 * (`specs-variants.ts`), documents, downloads and tests. The codes are the project's own.
 */
import { z } from 'zod'

/** As `VARIANT_LIMITS` of spec-model has them (a test of platform-api compares the two). */
export const SPEC_VARIANT_LIMITS = {
  dimensions: 2,
  /** In both dimensions together. */
  variants: 50,
  codeChars: 20,
  nameChars: 100,
  dimensionNameChars: 60,
} as const

/** Letters and digits of any script, with single `.`, `_` or `-` inside. */
const SPEC_VARIANT_CODE = /^[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}._-]*[\p{L}\p{M}\p{N}])?$/u
/** What `_Variants: …_` reads as something else than a variant. */
const RESERVED = new Set(['not', 'nicht', 'sauf', 'except', 'außer', 'all', 'alle', 'toutes', 'tous'])

/** One key for codes and names that differ only in case, spaces or the form of their letters. */
export const variantCodeKey = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()

/** A word that the marks use themselves: `_Variants: not CH_` is no variant "not". */
export const isVariantMarkWord = (code: string): boolean => RESERVED.has(variantCodeKey(code))

export const SpecVariantCode = z
  .string()
  .trim()
  .min(1)
  .max(SPEC_VARIANT_LIMITS.codeChars)
  .regex(SPEC_VARIANT_CODE, { message: 'must be letters and digits, with ".", "_" or "-" inside' })
  .refine((code) => !isVariantMarkWord(code), { message: 'is a word of the marks' })

/** `DE` or `DE,PRO`: one code of each dimension at most. */
export const SpecVariantParam = z
  .string()
  .min(1)
  .max(100)
  .transform((text) => text.split(',').map((code) => code.trim()).filter(Boolean))
  .pipe(z.array(z.string().min(1).max(SPEC_VARIANT_LIMITS.codeChars)).min(1).max(SPEC_VARIANT_LIMITS.dimensions))

/** For whom something is: only for these variants, or for all but these. */
export const SpecVariantMark = z.strictObject({
  kind: z.enum(['only', 'not']),
  codes: z
    .array(SpecVariantCode)
    .min(1)
    .max(SPEC_VARIANT_LIMITS.variants)
    .refine((codes) => new Set(codes.map(variantCodeKey)).size === codes.length, { message: 'must not repeat a variant' }),
})
export type SpecVariantMark = z.infer<typeof SpecVariantMark>
