/** What the page of a conversation says about an answer, its tools and the people who are asked. */
import type { ApiError } from '../api/client.ts'
import { keyNamed, type TextKey, type Texts } from '../i18n/index.ts'
import { roleName } from '../inbox/words.ts'
import { toldSentence } from '../runs/budget.ts'
import type { Tone } from '../runs/sentence.ts'
import { visible } from '../ui/outside.ts'
import { momentIn } from '../ui/time.ts'
import { type AnswerMessage, type Part, partsOf } from './talk.ts'

/** It has a model make a picture (FIL-6), and writes nothing itself. */
export const drawsPicture = ({ tool }: Pick<Part<'tool'>, 'tool'>): boolean => tool.kind === 'write' && tool.id === 'make-picture'

/** It puts something beside the conversation (TLK-1), or looks at what stands there. */
export const showsSheet = ({ tool }: Pick<Part<'tool'>, 'tool'>): boolean => tool.kind === 'sheet' && tool.id === 'show-sheet'

/** `looked up 2 things, read 1 document`: all that the agent used for an answer, in one line. Null: nothing. */
export function usedInWords({ t, language }: Texts, answer: Pick<AnswerMessage, 'parts'>): string | null {
  const tools = partsOf(answer, 'tool')
  if (tools.length === 0) return null
  const cited = partsOf(answer, 'source').filter(({ document }) => document !== null)
  const inDocuments = new Set(cited.map(({ receipt }) => receipt))
  const counts = {
    read: tools.filter(({ id, tool, state }) => tool.kind === 'read' && state === 'read' && !inDocuments.has(id ?? '')).length,
    documents: new Set(cited.map(({ document }) => document!.address || document!.page)).size,
    // a sheet that was changed twice for one answer is one sheet
    sheets: new Set(tools.flatMap((tool) => (showsSheet(tool) && tool.state === 'read' ? [tool.sheet?.sheet ?? 0] : []))).size,
    done: tools.filter(({ tool, state }) => tool.kind === 'action' && state === 'done').length,
    code: tools.filter(({ tool, state }) => tool.kind === 'code' && state === 'read').length,
    // a long file is opened several times
    files: new Set(tools.flatMap(({ tool, state }) => (tool.kind === 'file' && state === 'read' ? [tool.id] : []))).size,
    written: tools.filter((tool) => tool.tool.kind === 'write' && !drawsPicture(tool) && tool.state === 'read').length,
    drawn: tools.filter((tool) => drawsPicture(tool) && tool.state === 'read').length,
  }
  const words = (['read', 'documents', 'files', 'code', 'written', 'drawn', 'sheets', 'done'] as const).flatMap((name) => (counts[name] === 0 ? [] : [t(`chat.used.${name}`, { count: counts[name] })]))
  return words.length === 0 ? t('chat.used.steps', { count: tools.length }) : new Intl.ListFormat(language, { type: 'unit', style: 'long' }).format(words)
}

/** What a tool is called in its line. The Runtime has English words for those that no package names. */
export function toolTitle({ t }: Texts, { tool, title }: Pick<Part<'tool'>, 'tool' | 'title'>): string {
  if (tool.kind === 'code') return t('chat.tool.calculates')
  if (drawsPicture({ tool })) return t('chat.tool.draws')
  // it has its name when it is there
  if (tool.kind === 'sheet') return title === tool.id ? t(tool.id === 'show-sheet' ? 'chat.tool.shows' : 'chat.tool.looksAt') : t(tool.id === 'show-sheet' ? 'chat.tool.showed' : 'chat.tool.looked', { title: visible(title) })
  if (tool.kind === 'write') {
    if (tool.id === 'write-file') return t('chat.tool.writes')
    // of a file for programs, the package has a shape and no template
    return /\.jsonl?$/.test(tool.id) ? t('chat.tool.gives', { name: visible(tool.id.replace(/\.jsonl?$/, '')) }) : t('chat.tool.fills', { template: visible(tool.id) })
  }
  return visible(title)
}

/** What stands beside the number of a source. The Runtime has English words for what no system has said. */
export const sourceTitle = ({ t }: Pick<Texts, 't'>, { tool, title }: Pick<Part<'source'>, 'tool' | 'title'>): string => (tool === 'code:calculate' ? t('chat.source.code') : visible(title))

type Asked = Part<'approval'> | Part<'question'>

/** The role that is asked, with its stand-in once this is asked too, or the names of the people. */
export function whomInWords(texts: Texts, { role, standIn, to }: Pick<Asked, 'role' | 'standIn' | 'to'>): string {
  const all = [...(role === null ? [] : [roleName(texts, role)]), ...to.map(visible), ...(standIn === null ? [] : [roleName(texts, standIn)])]
  return all.length === 0 ? texts.t('chat.card.somebody') : new Intl.ListFormat(texts.language, { type: 'disjunction' }).format(all)
}

export interface Standing {
  words: string
  tone: Tone
}

/** `Waits for your yes`, `Refused`, `Done`. `tool`: the action for which it was asked. What became of it counts for more than that somebody has said yes. */
export function standingOf(texts: Texts, asked: Asked, tool?: Pick<Part<'tool'>, 'state'>): Standing {
  const { t } = texts
  const { you, state } = asked
  if (state === 'open') {
    if (asked.kind === 'approval' && asked.goesAt) return { words: t('chat.card.later'), tone: 'good' }
    if (you?.may) return { words: t(asked.kind === 'approval' ? 'chat.card.yours' : 'chat.card.answer'), tone: 'waiting' }
    return { words: you?.why === 'said_yes' ? t('chat.card.second') : t('chat.card.waits', { who: whomInWords(texts, asked) }), tone: 'waiting' }
  }
  if (state === 'answered') return { words: t('chat.card.answered'), tone: 'good' }
  if (state === 'refused') return { words: t('chat.card.refused'), tone: 'bad' }
  if (state === 'over' || state === 'withdrawn') return { words: t(`chat.card.${state}`), tone: 'plain' }
  switch (tool?.state) {
    case 'done':
    case 'before': return { words: t('chat.card.done'), tone: 'good' }
    case 'claimed':
    case 'sent': return { words: t('chat.card.on_its_way'), tone: 'waiting' }
    case 'unknown': return { words: t('chat.card.unknown'), tone: 'bad' }
    case 'failed':
    case 'not_done': return { words: t('chat.card.failed'), tone: 'bad' }
    default: return { words: t('chat.card.approved'), tone: 'good' }
  }
}

/** Why there is no answer, by the word of the Runtime for it. */
export const problemWords = ({ t }: Texts, { code, message }: NonNullable<AnswerMessage['problem']>): string => {
  const key = keyNamed(`chat.problem.${code}`)
  return key ? t(key) : message
}

/** Why a message was not taken. The area can have words of its own for whoever wrote it. Null: it has nothing to do with conversations. */
export function refusalWords(texts: Texts, { say, reason, budget }: Pick<ApiError, 'say' | 'reason' | 'budget'>): string | null {
  const { t, language } = texts
  if (say !== null) return visible(say)
  // which budget it is, when there is room again, and what its maker wrote for whoever is held back
  if (budget !== null) return toldSentence(texts, budget, { does: 'unsent', isTheirs: true, moment: (at) => momentIn(language, Date.parse(at)) })
  const key: TextKey | null = reason === null ? null : keyNamed(`chat.refused.${reason}`)
  return key && t(key)
}
