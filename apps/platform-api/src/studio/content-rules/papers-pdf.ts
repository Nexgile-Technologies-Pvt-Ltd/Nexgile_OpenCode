/** What an assessor reads first (GRD-3): every point with its state and its files, and every control that somebody has looked at. The tables hold all of them. */
import { wordsOfPoint } from '@nexgile/agent-spec/content-rules'
import { RULE_CONTROL_STATES } from '@nexgile/platform-client'
import { N } from '@nexgile/spec-editor'
import type { DocFileDocument, DocFileJob } from '../../doc-files/content.ts'
import { apart } from '../../doc-files/scripts.ts'
import { fileWords, type Translate } from '../../specs/doc-files/words.ts'
import { filesOfPoint, type Papers, stateWord } from './papers-archive.ts'
import { bold, heading, type Line, paragraph, table, text, typed } from './pdf-blocks.ts'

const WORDS = 'studio.contentRules.papers'

export function papersPdf(papers: Papers, t: Translate, timeZone: string): { job: DocFileJob; document: DocFileDocument } {
  const { set, points, controls, states, organization, madeAt, madeBy, version } = papers
  const w = (key: string, values: Record<string, unknown> = {}) => t(`${WORDS}.pdf.${key}`, Object.fromEntries(Object.entries(values).map(([name, value]) => [name, typeof value === 'string' ? apart(value) : value])))
  const minutes = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone })
  const days = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone })
  const whole = new Intl.NumberFormat('en')
  const title = w('title', { set: t(`studio.contentRules.sets.of.${set}.title`) })
  const made = w('made', { time: minutes.format(new Date(madeAt)), zone: timeZone, name: madeBy ?? '' })
  const law = controls.law.id
  const files = (id: typeof set | typeof law, point: string): Line[] => filesOfPoint(papers, id, point).map((name) => [text(name)])
  const looked = controls.points.filter(({ point }) => states.has(point.id))
  const count = (state: (typeof RULE_CONTROL_STATES)[number]): number => (state === 'not_assessed' ? controls.points.length - looked.length : 0) + looked.filter(({ point }) => states.get(point.id)!.state === state).length
  const content = [
    heading(1, w('short')), paragraph([text(t(`studio.contentRules.sets.of.${set}.note`))]), paragraph([text(w('digests'))]),
    table([w('state'), w('controls')], RULE_CONTROL_STATES.map((state) => [[[text(t(`${WORDS}.state.${state}`))]], [[text(whole.format(count(state)))]]])),
    heading(1, w('points')),
    table([w('point'), w('state'), w('files')], points.points.map((said) => [
      [[bold(said.point.id)], [text(t(wordsOfPoint(set, said.point.id)))]], [[text(stateWord(t, said))], ...(said.answer?.words ? typed(said.answer.words) : [])], files(set, said.point.id),
    ])),
    heading(1, w('controlsOf', { law: t(`studio.contentRules.sets.of.${law}.title`), edition: controls.law.points!.edition })),
    paragraph([text(looked.length === 0 ? w('noControls') : w('controlsAbout', { count: looked.length, number: whole.format(looked.length), all: whole.format(controls.points.length) }))]),
    ...(looked.length === 0 ? [] : [table([w('control'), w('state'), w('reason')], looked.map(({ point }) => {
      const one = states.get(point.id)!
      return [
        [[bold(point.id)], [text(t(wordsOfPoint(law, point.id)))]],
        [[text(t(`${WORDS}.state.${one.state}`))], ...(one.evidence ? [[text(w('evidence', { grade: t(`${WORDS}.evidence.${one.evidence}`) }))]] : [])],
        [...typed(one.reason), [text(w('by', { name: one.changedBy?.name ?? t('studio.contentRules.sets.report.gone'), date: days.format(new Date(one.changedAt)) }))], ...files(law, point.id)],
      ]
    }))]),
  ]
  return {
    job: {
      format: 'pdf',
      head: {
        title, subtitles: [organization, ...(version === null ? [] : [w('version', { number: version })]), made], version: '', state: '', project: organization, date: minutes.format(new Date(madeAt)), label: null, language: 'en-GB',
        words: fileWords(t), appendices: [],
      },
      items: [{ id: set, group: null, title, kind: 'product', revision: version ?? 1, line: null, file: 'document-1.json' }],
      template: null,
    },
    document: { text: { json: { type: N.doc, content } }, changes: null, comments: [], pictures: {}, links: {}, videos: [] },
  }
}
