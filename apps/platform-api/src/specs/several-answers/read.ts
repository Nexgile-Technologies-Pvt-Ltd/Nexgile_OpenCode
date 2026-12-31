/** NXT-2: a question that several models answered, as its page shows it. */
import type { OrgTx } from '@nexgile/db'
import { SEVERAL_ANSWERS_LIMITS, type SeveralAnswer, type SeveralAnswers } from '@nexgile/platform-client'
import { parseAgentChatCitations, removeAgentChatMarkers } from '@nexgile/shared/specs/agent-chat-prompt'
import { joinJudgements } from '@nexgile/spec-model/several-answers'
import { resolveCitations } from '../agent-chat/citations.ts'
import type { AgentChatMessageRow, AgentChatRow } from '../agent-chat/store.ts'
import { documentAccess } from '../authz.ts'
import { fitText } from '../fit-text.ts'
import { linked, named } from './links.ts'
import { answeredOf, isOver, lineOf, stepOf, type SeveralRow } from './store.ts'

const L = SEVERAL_ANSWERS_LIMITS
const usd = (n: number): number => Math.round(n * 10_000) / 10_000

export async function severalDetail(tx: OrgTx, { row, chat, question, isOn }: { row: SeveralRow; chat: AgentChatRow; question: AgentChatMessageRow; isOn: boolean }): Promise<SeveralAnswers> {
  const { course, sources } = row
  const { answers, judgements, result } = course
  const withLinks = (text: string) => linked(text, sources.list)
  // every text once, to find its links together
  const every = [
    ...Object.values(answers).map((a) => a.said?.text ?? ''), ...Object.values(judgements).flatMap((j) => (j.said ? [j.said.why, ...j.said.wrong.map((w) => w.what), ...j.said.nobody] : [])),
    ...(result?.said ? [result.said.recommendation, ...result.said.agree, ...result.said.nobody, ...result.said.risks, ...result.said.differ.flatMap((d) => [d.about, d.why, ...d.says.map((s) => s.what)])] : []),
  ].map(withLinks)
  const { citations, dropped } = await resolveCitations(tx, { userId: chat.userId, projectId: chat.projectId, chatId: chat.id, messageId: row.messageId }, parseAgentChatCitations(every.join('\n')))
  const show = (text: string, chars: number) => fitText(removeAgentChatMarkers(withLinks(text), dropped), chars)
  const line = (text: string) => show(text, L.sentenceChars)
  const keys = answeredOf(row)
  // an order is one when everybody has judged
  const placed = isOver(row.state) || stepOf(row) === 'joining' ? joinJudgements(keys, Object.fromEntries(keys.map((k) => [k, judgements[k]?.said ?? null]))) : []
  const hasOrder = placed.some((p) => p.by.some((b) => b.place !== null))
  return {
    line: lineOf(row),
    projectId: row.projectId, chatId: row.chatId, messageId: row.messageId,
    question: question.text,
    askedAt: row.createdAt.toISOString(),
    document: await documentOf(tx, chat, question),
    answers: row.models.map(({ key, model, connectionName }): SeveralAnswer => {
      const answer = answers[key]
      const at = hasOrder ? placed.find((p) => p.key === key) : undefined
      return {
        key, model, connectionName,
        state: answer ? (answer.said ? 'done' : 'failed') : 'waiting',
        reason: answer?.reason ?? null,
        headline: fitText(named(answer?.said?.headline ?? '', sources.list), L.headlineChars), line: fitText(named(result?.said?.lines[key] ?? '', sources.list), L.headlineChars),
        text: answer?.said ? show(answer.said.text, L.answerChars) : '',
        costUsd: answer ? usd(answer.costUsd) : null,
        judgementUsd: judgements[key] ? usd(judgements[key].costUsd) : null,
        place: at?.place ?? null, places: at?.by ?? [], sum: at?.sum ?? 0,
      }
    }),
    judgements: row.models.flatMap(({ key }) => {
      const j = judgements[key]
      if (!j) return []
      return [{ judge: key, failed: j.said === null, why: line(j.said?.why ?? ''), wrong: (j.said?.wrong ?? []).map((w) => ({ answer: w.answer, what: line(w.what) })), nobody: (j.said?.nobody ?? []).map(line) }]
    }),
    result: result?.said
      ? {
          recommendation: show(result.said.recommendation, L.recommendationChars), agree: result.said.agree.map(line), nobody: result.said.nobody.map(line), risks: result.said.risks.map(line),
          differ: result.said.differ.map((d) => ({ about: show(d.about, 400), says: d.says.map((s) => ({ key: s.key, what: line(s.what) })), why: line(d.why) })), costUsd: usd(result.costUsd),
        }
      : null,
    citations: citations.slice(0, L.sources * 2),
    sources: sources.list.map((s) => s.name).slice(0, L.sources), sourcesLeftOut: sources.leftOut,
    mostUsd: row.maxCostUsd,
    mayAskAgain: isOn && isOver(row.state) && !chat.streaming,
  }
}

/** The document that the question is about, while the person may read it. */
async function documentOf(tx: OrgTx, chat: AgentChatRow, question: AgentChatMessageRow): Promise<SeveralAnswers['document']> {
  const context = question.context === undefined ? chat.context : question.context
  if (context?.kind !== 'document' || (await documentAccess(tx, { userId: chat.userId }, context.documentId)) === 'none') return null
  const [doc] = await tx.named('specs.several_answers.document')<{ id: string; title: string; kind: string }>`select id, title, kind from spec_documents where org_id = ${tx.orgId} and id = ${context.documentId} and deleted_at is null`
  return doc ? { ...doc, title: fitText(doc.title, 400) } : null
}
