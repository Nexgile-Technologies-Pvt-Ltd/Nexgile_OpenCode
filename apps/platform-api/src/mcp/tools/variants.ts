/** SCP-10: what the tools say about the variants of a project, and the switch. */
import type { SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { VARIANTS_FLAG } from '../../specs/variants/flag.ts'
import { chooseVariant, type ChosenVariant } from '../../specs/variants/store.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpToolContext, McpToolDeps } from './define.ts'

export const VARIANTS_OFF = 'Variants are turned off for now in this organisation.'

export const variantsToolOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean => deps.app.flags.isEnabled(VARIANTS_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

export const allVariants = (variants: ProjectVariants) => variants.flatMap((d) => d.variants).map(({ code, name }) => ({ code, name }))

const namesOf = (variants: ProjectVariants): string => variants.map((d) => `${d.name}: ${d.variants.map((v) => `${v.code} (${v.name})`).join(', ')}`).join('; ')

/** The variant that an agent names, `DE` or `DE,PRO`; one that the project does not have is refused with those there are. */
export function variantNamed(variants: ProjectVariants, given: string): ChosenVariant {
  const codes = given.split(',').flatMap((code) => (code.trim() === '' ? [] : [code.trim()]))
  try {
    return chooseVariant(variants, codes, 'variant')
  } catch {
    throw new McpToolFailure('invalid_input', variants.length === 0 ? 'The project has no variants.' : `The project has no such variant. It has ${namesOf(variants)}: name one of each at most.`, { variants: allVariants(variants) })
  }
}

type Read = Pick<SpecsMcpToolOutput<'read_spec_document'>, 'variant' | 'variants'>

/** What an answer says of its text: for whom it is, or that it is for several and how to read it for one. */
export function variantText({ variant, variants }: Read, all: ProjectVariants): string | null {
  if (variant) {
    const missing = variant.missing.length === 0 ? '' : ` Nobody gave a value for it at ${variant.missing.map((m) => `${m.rule} (${m.name})`).join(', ')}: ask, do not guess.`
    return `_(The text for ${variant.name}: ${variant.leftOut === 0 ? 'nothing is' : `${variant.leftOut} part${variant.leftOut === 1 ? ' is' : 's are'}`} left out that does not hold for it. Suggest changes in the whole text, which holds for the others too: read it without variant first.)_`.concat(missing)
  }
  if (!variants) return null
  return `_(One text for several variants. ${namesOf(all)}. A line "_Variants: DE_" says that the rule above it is only for these, "not DE" that it is for all others; "_Value: Days: 14; DE: 30_" says what {Days} is. Keep these lines when you suggest a change. Pass variant to read what holds for one.)_`
}
