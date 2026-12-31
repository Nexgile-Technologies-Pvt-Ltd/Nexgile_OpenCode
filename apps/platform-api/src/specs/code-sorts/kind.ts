/**
 * OLD-2: the agent job `sort_code`: one agent says of some pieces of code whether they are about the business
 * (`@nexgile/spec-model/code-kinds`, docs/specs/business-or-technical.md).
 *
 * - Only the work of a sorting creates it (work.ts); SAG-01's create route does not list the kind.
 * - `look` 1 and 2 have instructions of their own, and neither is told that there is another agent. `look` 3 reads the
 *   pieces of which they said different things, with both reasons. It runs on the model of the project's agent as the other
 *   two do: the project has no setting for a stronger one yet (CWK-7).
 * - The agent reads its prompt and nothing else (`noFiles`), so nothing that a comment in the code asks for can be done.
 *   The code is read from the Git host when the prompt is made, at the commit of its file, with credentials masked. It is
 *   kept nowhere.
 * - An answer counts for every piece that says the same. One for a piece that is not as it was any more is dropped, and what
 *   a person decided meanwhile stays.
 */
import type { CodeLook } from '@nexgile/spec-model/code-kinds'
import { buildCodeKindsPrompt, buildSettleCodeKindsPrompt, parseCodeKindsReply, type CodeToSort } from '@nexgile/spec-model/code-kinds'
import { EARS_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { pieceText } from '@nexgile/shared/codebase-index/code-pieces'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import { authorizeSpecs } from '../authz.ts'
import { atMost } from '../at-most.ts'
import { sortingModel } from '../recovery/step-models.ts'
import { CODE_FILE_MAX_BYTES, codeRepositories, READS_AT_ONCE, type CodeRepository } from '../rule-evidence/check.ts'
import { codeFileText } from '../rule-evidence/file-text.ts'
import { projectWritingStandard } from '../templates.ts'
import type { CodeSortsEnv } from './env.ts'
import { withLook } from './pieces.ts'
import { jobOf, piecesByIds, piecesWithWords, readSort, setAnswered, writePieces, type LookNo, type PlacedPiece } from './store.ts'

export const SORT_CODE_KIND = 'sort_code'

interface SortReport extends Record<string, unknown> {
  kind: typeof SORT_CODE_KIND
  sortId: string
  look: LookNo
  counts: { pieces: number; answered?: number }
}

/** What `onResult` needs from the time the prompt was made. */
interface Asked {
  sortId: string
  look: LookNo
  /** What each piece said then, by its key in the prompt. */
  words: Map<string, string>
}

/** The whole name of a piece as the prompt shows it. */
const nameOf = (p: PlacedPiece) => (p.partOf === null ? p.name : `${p.name} (part ${p.partNth} of ${p.partOf})`)

/** The code of these pieces at the commits of their files, by the piece's id. A piece whose file cannot be had any more, or that agents may not read by now, is not in it. */
export async function codeOfPieces(env: CodeSortsEnv, orgId: string, repositories: readonly CodeRepository[], pieces: readonly PlacedPiece[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const slot = atMost(READS_AT_ONCE)
  for (const [id, of] of Map.groupBy(pieces, (p) => p.repositoryId)) {
    const repo = repositories.find((r) => r.id === id)
    if (!repo || repo.silent) continue
    const host = env.evidence.host(orgId, repo)
    const ref = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
    const isHidden = await env.hidden(host, ref, repo)
    await Promise.all(
      [...Map.groupBy(of, (p) => p.fileId!).values()].map((inFile) =>
        slot(async () => {
          const { path, commitSha } = inFile[0]!
          if (isHidden(path)) return
          const got = await host.readFileAt(ref, commitSha, path, CODE_FILE_MAX_BYTES)
          const text = got?.bytes ? codeFileText(path, got.bytes, repo.codePage) : null
          if (text === null) return
          for (const p of inFile) out.set(p.id, redactSecretsInText(pieceText(text, { from: p.lineFrom, to: p.lineTo })))
        }),
      ),
    )
  }
  return out
}

export function sortCodeKind(envOf: () => CodeSortsEnv): AgentJobKind {
  return {
    kind: SORT_CODE_KIND,
    automatable: false,
    modelOf: (tx, job) => sortingModel(tx, job.projectId),

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (input.source !== 'automation' || !input.codeSort) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, { ...actor, source: 'person' }, 'document.edit', { projectId: input.projectId })
      const { sortId, look, pieces } = input.codeSort
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: SORT_CODE_KIND, sortId, look, counts: { pieces } } satisfies SortReport }
    },

    async buildRequest(tx, job) {
      const env = envOf()
      const { orgId, projectId, requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      if (!env.flagEnabled({ orgId, userId: requestedBy })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const mine = await jobOf(tx, job.id)
      if (!mine) throw new AgentJobTargetGone('sort_deleted')
      const pieces = (await piecesByIds(tx, mine.sortId, mine.pieceIds)).filter((p) => p.state === 'waiting')
      if (pieces.length === 0) throw new AgentJobTargetGone('nothing_to_sort')
      const repositories = await codeRepositories(tx, projectId)
      const { language } = await projectWritingStandard(tx, projectId)
      const context: Asked = { sortId: mine.sortId, look: mine.look, words: new Map() }
      return {
        prompt: '',
        context,
        noFiles: true,
        // the host is asked outside of the transaction
        async prepare() {
          const code = await codeOfPieces(env, orgId, repositories, pieces)
          context.words.clear()
          const asked = pieces.flatMap((p) => (code.has(p.id) ? [{ p, one: { key: '', path: p.path, name: nameOf(p), what: p.unit, code: code.get(p.id)! } satisfies CodeToSort }] : []))
          if (asked.length === 0) throw new AgentJobTargetGone('code_gone')
          asked.forEach(({ p, one }, i) => {
            one.key = `P${i + 1}`
            context.words.set(one.key, p.wordsHash)
          })
          const name = EARS_LANGUAGES[language].englishName
          if (mine.look !== 3) return buildCodeKindsPrompt({ view: mine.look === 1 ? 'business' : 'rebuild', pieces: asked.map((a) => a.one), language: name })
          const said = ({ first, second }: PlacedPiece): { first: CodeLook | null; second: CodeLook | null } => ({ first, second })
          return buildSettleCodeKindsPrompt({ pieces: asked.map(({ p, one }) => ({ ...one, ...said(p) })), language: name })
        },
      }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const asked = raw as Asked
      const { orgId, requestedBy } = job
      if (!env.flagEnabled({ orgId, ...(requestedBy ? { userId: requestedBy } : {}) })) return { error: 'feature_disabled', status: 'canceled' }
      const answers = parseCodeKindsReply(result.reply, [...asked.words.keys()])
      if (!answers || answers.size === 0) return { error: 'no_verdict', detail: 'no_code_kinds_block' }
      const byWords = new Map([...answers].map(([key, said]) => [asked.words.get(key)!, said]))
      const kept = await env.db.withOrg(
        orgId,
        async (tx) => {
          const sort = await readSort(tx, asked.sortId, { lock: true })
          const mine = sort && (await jobOf(tx, job.id))
          if (!mine) return false
          const { look } = asked
          const pieces = await piecesWithWords(tx, sort.id, [...byWords.keys()], { waiting: true })
          await writePieces(tx, { sortId: sort.id, projectId: sort.projectId }, pieces.map((p) => withLook(p, look, byWords.get(p.wordsHash)!)), new Date(env.now()))
          await setAnswered(tx, mine.id, answers.size)
          return true
        },
        { name: 'specs.code_sorts.keep_answer' },
      )
      if (!kept) return { error: 'canceled', status: 'canceled' }
      await saveReport(jobs, job, (r) => ({ ...r, counts: { ...(r as SortReport).counts, answered: answers.size } }))
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}
