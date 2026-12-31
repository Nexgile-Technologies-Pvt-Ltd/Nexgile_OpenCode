/**
 * SOU-1: `note_only_on_paper`, how an answer of a long recovery run keeps what people promised and no code does, for the list "Only on
 * paper" of the run (docs/specs/recovery-runs.md#what-a-run-reads, specs/recovery/source-store.ts).
 *
 * - `promises`: each in one sentence with its words, which are looked for in the file or the ticket with the rights of the person who
 *   started the run, as the words of a source are. Words that are not there refuse the call, and so does a place that promises nothing: a
 *   draft, an open ticket, and what was replaced, withdrawn, dropped or does not hold today.
 * - Of these, one with `order` (WLK-2) promises nothing: its words tell an agent what to do. It is kept with its place, whatever that place counts for.
 * - `flags` (SOU-2): what the answer after the areas finds when it lays the texts beside the pages of the run (specs/recovery/compare.ts): each
 *   goes to the proposed page that it names, at its line. Those that hold are kept, and the others are named with the reason.
 * - `inCode`: what the code does after all. An area sees its own code only, so the answer after the areas looks for each promise in all of it.
 *
 * No other answer lists it (mcp/agent-turn.ts). It changes nothing of the project: the list is read by people on the page of the run, each
 * promise by those who may read its file. Nothing of it goes into a log line.
 */
import { standingOf, type ToldSource } from '@nexgile/spec-model/source-trust'
import { checkNamedSources, problemText } from '../../specs/requirement-sources.ts'
import { keepOrders, type NewOrder } from '../../specs/recovery/orders.ts'
import { countsAs } from '../../specs/recovery/source-lines.ts'
import { keepPromises, promisesFound, readPromises, type NewPromise } from '../../specs/recovery/source-store.ts'
import { toldOfFiles, toldOfTicket } from '../../specs/recovery/sources.ts'
import { NO_PAPER } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import { refuseSecrets } from './create-knowledge-note.ts'
import { defineSpecsTool } from './define.ts'
import { inOrg, requireScope } from './lookup.ts'
import { pageFlags } from './page-flags.ts'
import { turnPlace } from './propose.ts'

/** Refused promises that the message names. */
const NAMED = 5

export const noteOnlyOnPaperTool = defineSpecsTool('note_only_on_paper', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const { turn, org, projectId } = await turnPlace(deps, ctx, 'note_only_on_paper')
  const work = turn.recovery
  if (!work?.withSources) throw new McpToolFailure('forbidden', NO_PAPER)
  const promises = input.promises ?? []
  // looked up before the transaction, and written after the promises held: a call that is refused for these leaves nothing
  const flags = input.flags?.length ? await pageFlags(deps, ctx, { org, projectId, runId: work.runId, messageId: turn.messageId, isLast: work.kind === 'sources' }, input.flags) : null
  for (const p of promises) refuseSecrets(p.says)
  const by = { runId: work.runId, areaId: work.area?.id ?? null, messageId: turn.messageId }
  const at = new Date(deps.app.now())
  const outcome = await inOrg(deps, ctx, org, 'note_only_on_paper', async (tx) => {
    const { checked, refused } = await checkNamedSources(tx, { userId: ctx.principal.userId }, projectId, promises.map(({ says, order: _order, ...where }) => ({ ...where, anchor: says })))
    const why = new Map(refused.map((r) => [r.index, problemText(r)]))
    const files = await toldOfFiles(tx, checked.flatMap((c) => (c?.fileId ? [c.fileId] : [])))
    const kept: NewPromise[] = []
    const orders: NewOrder[] = []
    for (const [i, c] of checked.entries()) {
      if (!c || why.has(i)) continue
      const ticket = c.kind === 'ticket' && c.refId ? await toldOfTicket(tx, projectId, c.refId) : null
      const file = c.fileId ? files.get(c.fileId) : undefined
      const told: ToldSource | undefined = ticket?.told ?? file?.told
      // (a file that somebody attached to a chat is not among what a run reads)
      if (!told) why.set(i, 'Only a knowledge file of the project or a copied ticket can be named.')
      else if (promises[i]!.order) {
        orders.push({
          place: ticket ? { trackerId: ticket.trackerId, ticketKey: ticket.key, comment: promises[i]!.comment ?? null } : { fileId: c.fileId!, fileVersion: c.fileVersion },
          label: file?.name ?? c.label ?? ticket!.key,
          quote: c.quote ?? '',
        })
      } else if (standingOf(told) !== 'counts') why.set(i, `It promises nothing (${countsAs(told)}): leave it out.`)
      else {
        const p = promises[i]!
        kept.push({
          says: p.says,
          place: ticket ? { trackerId: ticket.trackerId, ticketKey: ticket.key, comment: p.comment ?? null } : { fileId: c.fileId!, fileVersion: c.fileVersion },
          label: file?.name ?? c.label ?? ticket!.key,
          headingPath: c.headingPath,
          quote: c.quote ?? '',
        })
      }
    }
    if (why.size > 0) {
      const lines = [...why].sort(([a], [b]) => a - b)
      const more = lines.length > NAMED ? `\nand ${lines.length - NAMED} more.` : ''
      throw new McpToolFailure('source_refused', `Nothing was noted.\n${lines.slice(0, NAMED).map(([i, text]) => `promises[${i}]: ${text}`).join('\n')}${more}\nCopy each quote word for word from what you read, or leave the promise out; then call again.`, { promises: lines.map(([index]) => index) })
    }
    const { kept: noted, known } = await keepPromises(tx, by, kept, at)
    await keepOrders(tx, { id: work.runId }, turn.messageId, orders, at)
    const inCode = await promisesFound(tx, work.runId, (input.inCode ?? []).map((c) => c.promise), at)
    const flagged = flags ? await flags.keep(tx, at) : null
    return { counts: { noted: noted.length, known, inCode, onPaper: (await readPromises(tx, work.runId, { open: true })).length, ...(flagged ? { flagged: flagged.added } : {}), ...(orders.length > 0 ? { orders: orders.length } : {}) }, flagged }
  })
  const { counts: result, flagged } = outcome
  const said = [
    ...(result.noted > 0 ? [`Noted ${result.noted === 1 ? 'one promise' : `${result.noted} promises`}.`] : []),
    ...(result.known > 0 ? [`${result.known === 1 ? 'One was' : `${result.known} were`} noted already.`] : []),
    ...(result.orders ? [`Kept that ${result.orders === 1 ? 'one text speaks' : `${result.orders} texts speak`} to an agent. People are told of it, and nobody does what it says.`] : []),
    ...(input.inCode?.length ? [result.inCode > 0 ? `${result.inCode === 1 ? 'One is' : `${result.inCode} are`} not only on paper any more.` : 'None of the ids in inCode is a promise of this run that is still open.'] : []),
  ]
  const list = `The run has ${result.onPaper} on its list "Only on paper".`
  return { result, text: [...said, ...(promises.length > 0 || input.inCode?.length ? [list] : []), ...(flagged ? [flagged.text] : [])].join(' ') }
})
