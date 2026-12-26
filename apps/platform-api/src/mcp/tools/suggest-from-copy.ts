/**
 * `suggest_from_copy` (SCP-10): a copy of a document for one variant (a country, a customer) brought into the common
 * document. Without `suggest` it says what differs, and how marks would say it; with it, the differences the agent chose
 * become suggestions in the common document, which a person accepts. The copy is never changed.
 *
 * - The server writes the marks (`specs/variants/copies.ts`), so that the text of the variant is then what the copy says
 *   and the others' stays. The agent judges: a correction that reached only one text belongs in the rule for all.
 * - The copy may be of another project of the organisation that the person can open; the common document is of the chat's.
 * - Only from an Ask the agent answer (chat-only), with the rights, the writing rules, the limits and the record of
 *   `suggest_spec_change`. Kill switch `specs.variants`.
 */
import { SPECS_MCP_LIMITS, type SpecsMcpToolInput, type SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import { isValueName, type CopyComparison, type CopyDifference } from '@nexgile/spec-model/variant-copies'
import { skillRuleActionOfKind } from '@nexgile/spec-model/skills'
import { cutText } from '../../specs/feature-rechecks/findings.ts'
import { suggestionJson } from '../../specs/suggestions.ts'
import { copyDifferences, suggestDifferences, type NotSuggested, type SuggestedDifferences } from '../../specs/variants/copies.ts'
import { VARIANTS_FLAG } from '../../specs/variants/flag.ts'
import { projectVariants } from '../../specs/variants/store.ts'
import { withTurnWrite } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import { checkTurnRules } from '../turn-rules.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, documentUrl, findVisibleDocument, inOrg } from './lookup.ts'
import { turnPlace } from './propose.ts'
import { changeActorOf, suggestionsEnvOf } from './services.ts'
import { variantNamed, VARIANTS_OFF, variantsToolOn } from './variants.ts'

interface DocumentRow {
  id: string
  kind: string
  title: string
  name: string | null
  markdown: string
  projectKey: string
  specSlug: string | null
}

const WHY: Record<NotSuggested, string> = {
  gone: 'The two texts do not differ like this any more: call again without suggest.',
  no_mark: 'No mark can say it: tell the person, or change the text with suggest_spec_change.',
  blocked: 'Another suggestion waits at the same place: a person decides on it first.',
  waiting: 'It is suggested already and waits for a person.',
  rejected: 'A person rejected this suggestion.',
}

const KINDS: Record<CopyDifference['kind'], string> = {
  value: 'another value',
  wording: 'another wording: the common rule would not be for it, and its own rule is added',
  missing: 'the copy does not have it: the common rule would not be for it',
  added: 'only the copy has it: it is added only for it',
  also: 'another variant has the same rule: it would be for this one too',
  other: 'no mark can say it',
}

const said = (kind: CopyDifference['kind'], values: ReadonlyArray<{ name: string; common: string | null; copy: string }>, code: string) => `${KINDS[kind]}${values.map((v) => ` [${v.name}: ${v.common ?? '-'}; ${code}: ${v.copy}]`).join('')}`
const valuesOf = (d: CopyDifference) => d.values.map((v) => ({ name: v.name, common: v.base, copy: v.copy }))

/** What a suggestion writes for a difference. The agent tells it to a person, so names that no value got are said too. */
export function writtenOf(d: CopyDifference, code: string, names: readonly string[] | undefined): string {
  const unused = (names ?? []).slice(d.values.length)
  return `${said(d.kind, valuesOf(d), code)}${unused.length === 0 ? '' : `. No value was made for ${unused.map((n) => JSON.stringify(n)).join(', ')}`}`
}

interface CopyAnswer {
  document: string
  variant: { code: string; name: string }
  /** How the two texts differ now: the common one without what is only suggested. */
  found: CopyComparison
  /** The call named differences to suggest. */
  asked: boolean
  suggestions: SpecsMcpToolOutput<'suggest_from_copy'>['suggestions']
  not: SuggestedDifferences['not']
}

/** The answer of a call: what differs, or what was suggested of it. */
export function copyAnswer({ document, variant, found: { same, differences }, asked, suggestions, not }: CopyAnswer): { result: SpecsMcpToolOutput<'suggest_from_copy'>; text: string } {
  const done = new Set([...suggestions.flatMap((s) => s.differences), ...not.flatMap((n) => (n.why === 'waiting' ? [n.difference] : []))])
  const open = differences.filter((d) => !done.has(d.id))
  const cut = (text: string | null) => (text === null ? null : cutText(text, SPECS_MCP_LIMITS.copyTextChars))
  const listed = asked ? [] : open.slice(0, SPECS_MCP_LIMITS.copyDifferences).map((d) => ({ id: d.id, kind: d.kind, rule: d.rule, copyRule: d.copyRule, common: cut(d.base), copy: cut(d.copy), values: valuesOf(d) }))
  const notSuggested = not.map((n) => ({ id: n.difference, why: WHY[n.why] }))
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const text =
    asked
      ? [
          suggestions.length === 0 ? 'Nothing was suggested.' : `${count(suggestions.length, 'suggestion waits', 'suggestions wait')} for a person in the common document: ${suggestions[0]!.url}`,
          ...suggestions.flatMap((s) => s.differences.map((id, i) => `- ${id}: ${s.writes[i]}`)),
          ...notSuggested.map((n) => `- ${n.id}: ${n.why}`),
          open.length === 0 ? 'Nothing else differs.' : `${count(open.length, 'difference is', 'differences are')} not suggested.`,
        ].join('\n')
      : [
          `${same} parts say the same, ${count(open.length, 'differs', 'differ')}.`,
          ...listed.map((d) => `- ${d.id}, ${d.rule ?? d.copyRule}: ${said(d.kind, d.values, variant.code)}\n  common: ${d.common ?? '-'}\n  ${variant.code}: ${d.copy ?? '-'}`),
          ...(open.length > listed.length ? [`${open.length - listed.length} more differ: suggest these first, then call again.`] : []),
        ].join('\n')
  return { result: { document, variant, same, differences: listed, more: open.length - listed.length, suggestions, notSuggested }, text }
}

/** The two documents of a call and the variant, once everything is there that the call needs: what is missing is refused here. */
async function pairOf(deps: McpToolDeps, input: SpecsMcpToolInput<'suggest_from_copy'>, ctx: McpToolContext) {
  const place = await turnPlace(deps, ctx, 'suggest_from_copy')
  if (!variantsToolOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', VARIANTS_OFF, { flag: VARIANTS_FLAG })
  if (input.document === input.copy) throw new McpToolFailure('invalid_input', 'The common document and the copy are the same document.')
  const { document, copy, variants } = await inOrg(deps, ctx, place.org, 'suggest_from_copy', async (tx) => {
    const read = async (id: string, inChat: boolean): Promise<DocumentRow> => {
      const visible = await findVisibleDocument(deps, tx, ctx.actor, id)
      if (!visible || (inChat && visible.projectId !== place.projectId)) throw new McpToolFailure('not_found', `The document ${id} was not found${inChat ? " in this chat's project" : ''}, or you cannot open it.`)
      await authorizeAction(deps, tx, ctx.actor, inChat ? 'document.suggest' : 'document.read', { projectId: visible.projectId, documentId: id })
      const [row] = await tx.named('mcp.copy_document')<DocumentRow>`
        select d.id, d.kind, coalesce(s.title, d.title) as title, case when d.spec_id is null then d.name end as name, d.markdown, p.key as "projectKey", s.slug as "specSlug"
        from spec_documents d join spec_projects p on p.id = d.project_id and p.org_id = d.org_id left join specs s on s.id = d.spec_id and s.org_id = d.org_id
        where d.org_id = ${tx.orgId} and d.id = ${id}`
      return row!
    }
    return { document: await read(input.document, true), copy: await read(input.copy, false), variants: (await projectVariants(tx, place.projectId)).dimensions }
  })
  if (document.kind === 'contract' || document.kind === 'skill') throw new McpToolFailure('invalid_input', 'Variants are marked in the documents of a project, not in contracts and skills.')
  if (document.kind !== copy.kind) throw new McpToolFailure('invalid_input', `The common document is of the kind ${document.kind} and the copy ${copy.kind}: compare two of one kind.`)
  const variant = variantNamed(variants, input.variant)
  const [code] = variant.codes
  if (!code || variant.codes.length > 1) throw new McpToolFailure('invalid_input', 'Name one variant: the one the copy was made for.')

  const wanted = input.suggest ?? []
  for (const { id, names = [] } of wanted) {
    const bad = names.find((name) => !isValueName(name))
    if (bad !== undefined) throw new McpToolFailure('invalid_input', `Nothing was suggested. ${id}: ${JSON.stringify(bad)} cannot name a value: use a few words without signs such as : ; { } or _.`)
  }
  const what = { variants, code, kind: document.kind, copy: copy.markdown, names: new Map(wanted.flatMap((w) => (w.names ? [[w.id, w.names] as const] : []))) }
  return { place, document, copy, variant, code, wanted, what }
}

/** A difference as a person reads it: a rule that only the copy has with a plus, one that it lacks with a minus. */
const inWords = ({ base, copy }: CopyDifference): string => (base === null ? `+ ${copy ?? ''}` : copy === null ? `− ${base}` : `${base} → ${copy}`)

export const suggestFromCopyTool = defineSpecsTool('suggest_from_copy', async (deps, input, ctx) => {
  const { place, document, copy, variant, code, wanted, what } = await pairOf(deps, input, ctx)
  const url = documentUrl(deps, place.org.slug, document.projectKey, document.specSlug, document.kind, document.id, document.name)

  let made: Awaited<ReturnType<typeof suggestDifferences>> = { made: [], not: [] }
  if (wanted.length > 0) {
    await checkTurnRules(deps, ctx, { orgId: place.org.id, projectId: place.projectId, action: skillRuleActionOfKind(document.kind) })
    const actor = changeActorOf(ctx)
    made = await suggestDifferences(
      suggestionsEnvOf(deps),
      actor,
      place.org.id,
      document.id,
      { ...what, wanted: [...new Set(wanted.map((w) => w.id))], note: `From “${cutText(copy.title, 200)}”, the text for ${variant.name} (${code})` },
      (run) => withTurnWrite(deps, ctx, { kind: 'suggestion', documentId: document.id }, run, (out) => !('skipped' in out)),
    )
  }

  const suggestions = made.made.map(({ suggestion, differences }) => {
    const { id, status } = suggestionJson(suggestion)
    return { id, status, url: `${url}?suggestion=${id}`, differences: differences.map((d) => d.id), writes: differences.map((d) => writtenOf(d, code, what.names.get(d.id))) }
  })
  return copyAnswer({ document: document.id, variant: { code, name: variant.name }, found: copyDifferences(document.markdown, what), asked: wanted.length > 0, suggestions, not: made.not })
}, {
  // TRC-9: the id of a difference is of the comparison alone, and the copy may be of another project: a person who decides on the
  // call later is told now what they stand for
  async beforeHold(deps, input, ctx) {
    const { document, copy, wanted, what } = await pairOf(deps, input, ctx)
    const chosen = new Set(wanted.map((w) => w.id))
    return [{ id: copy.id, name: copy.title }, ...copyDifferences(document.markdown, what).differences.filter((d) => chosen.has(d.id)).map((d) => ({ id: d.id, name: inWords(d) }))]
  },
})
