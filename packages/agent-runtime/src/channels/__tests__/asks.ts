/** The inbox as a chat program sees it, over the true rows: the page of the Console has more words for the same (`apps/agent-runtime/src/inbox/cards`). */
import { mayDecide, type PostgresApprovals, type PostgresQuestions } from '../../people/index.ts'
import { askedOf, askedOfQuestion, votesOf } from '../../people/change.ts'
import { getApproval, getPersonInArea, getQuestion, listDecisions, type Store } from '../../store/index.ts'
import type { AskedHere, AskNow, Asks, AskTaken } from '../asks.ts'
import type { AskCard } from '../../chat/index.ts'

const LINK = 'https://agents.acme.test/areas/finance/inbox/'

export class AsksOfWorld implements Asks {
  /** What the business system says now of the data behind an approval, by its number. */
  readonly dataNow = new Map<string, string>()
  /** Whether the settings let people answer there. */
  allows: (asked: AskedHere) => boolean = () => true
  readonly looks: Array<{ id: string; looksAgain: boolean }> = []
  /** Something that happens between the last look and the answer. */
  beforeAnswer: (() => Promise<void>) | null = null

  constructor(private readonly store: Store, private readonly approvals: Pick<PostgresApprovals, 'decide' | 'takeBack'>, private readonly questions: Pick<PostgresQuestions, 'answer'>) {}

  async look(asked: AskedHere, { looksAgain }: { looksAgain: boolean }): Promise<AskNow> {
    const { areaId, personId, id, about, language } = asked
    this.looks.push({ id, looksAgain })
    return this.store.inArea(areaId, async (tx): Promise<AskNow> => {
      const person = await getPersonInArea(tx, personId)
      const row = about === 'approval' ? await getApproval(tx, id) : await getQuestion(tx, { id })
      if (!row || !person) return { kind: 'none' }
      const nameOf = async (who: string): Promise<string> => (await getPersonInArea(tx, who))?.name ?? who
      const link = `${LINK}${id}`
      const over = (said: string, isOwn: boolean): AskNow => ({ kind: 'over', card: { title: row.title, asked: null, text: said, rows: [], notes: [], fields: [] }, said, isOwn, link })
      if ('peopleNeeded' in row) {
        const votes = votesOf(await listDecisions(tx, id))
        if (row.state !== 'open') {
          const last = votes.at(-1)
          return over(last ? `${await nameOf(last.person)} said ${last.answer}` : `It is ${row.state}`, votes.some((one) => one.person === personId))
        }
        const hasSaid = votes.some((one) => one.person === personId)
        if (!hasSaid && !mayDecide(askedOf(row), person).may) return { kind: 'none' }
        if (!hasSaid && !this.allows(asked)) return { kind: 'none', link }
        const data = looksAgain ? (this.dataNow.get(id) ?? null) : null
        const card: AskCard = {
          title: row.title, asked: `${row.role} is asked`, rows: [{ name: 'Amount', value: `${row.amount?.currency} ${row.amount?.value}` }, ...(data === null ? [] : [{ name: 'Different now', value: data }])],
          notes: [...(language === 'de' ? ['Auf Deutsch.'] : []), ...(hasSaid ? ['You have said yes.'] : [])], fields: hasSaid ? [] : [{ name: 'why', kind: 'text', label: 'Why?', longest: 2000 }],
        }
        return { kind: 'open', card, link, about: JSON.stringify([row.title, row.amount, data]), answers: hasSaid ? (row.countsAt === null ? [] : [{ answer: 'back', label: 'Take it back' }]) : [{ answer: 'yes', label: 'Yes, once', isMain: true }, { answer: 'no', label: 'No' }], saw: JSON.stringify(card) }
      }
      if (row.state !== 'open') return over(row.answeredBy ? `${await nameOf(row.answeredBy.id)} has answered` : `It is ${row.state}`, row.answeredBy?.id === personId)
      if (!row.toPeople?.includes(personId) && !mayDecide(askedOfQuestion(row), person).may) return { kind: 'none' }
      if (!this.allows(asked)) return { kind: 'none', link }
      const card: AskCard = { title: row.title, asked: null, text: 'What do you know?', rows: [], notes: [], fields: [{ name: 'reason', kind: 'text', label: 'The reason', longest: 100, isRequired: true }] }
      return { kind: 'open', card, link, about: row.title, answers: [{ answer: 'answer', label: 'Send', isMain: true }], saw: JSON.stringify(card) }
    })
  }

  async answer({ areaId, channel, personId, id }: AskedHere, { answer, fields, saw }: Parameters<Asks['answer']>[1]): Promise<AskTaken> {
    await this.beforeAnswer?.()
    const here = { channel, saw }
    if (answer === 'back') {
      const back = await this.approvals.takeBack({ areaId, approvalId: id, person: personId, here })
      return back.kind === 'refused' ? { kind: 'refused', problem: `Not taken: ${back.problem.code}`, keeps: true } : { kind: back.kind }
    }
    const result = answer === 'answer' ? await this.questions.answer({ areaId, questionId: id, person: personId, answer: { reason: fields.reason ?? '' }, here }) : await this.approvals.decide({ areaId, approvalId: id, person: personId, answer, reason: fields.why || null, here })
    return result.kind === 'refused' ? { kind: 'refused', problem: `Not taken: ${result.problem.code}`, keeps: true } : { kind: result.kind }
  }
}
