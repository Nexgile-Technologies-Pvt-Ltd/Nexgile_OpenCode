/**
 * The decision record as a page to print: the first part is for the person about whom was decided, the second one, on a sheet of its own,
 * for the people who work here. It needs nothing from outside, and runs nothing.
 */
import { createHash } from 'node:crypto'
import { type DecisionRecord, inWords, type Reason, type Said, type Source } from './decision.ts'

export type DecisionLanguage = 'en' | 'de'

const TEXTS = {
  en: {
    title: 'How your case was decided',
    test: 'This was a trial. Nobody was decided about.',
    case: 'Case', about: 'What it was about', on: 'Decided on', ended: 'Ended on',
    what: 'What was decided', none: 'Nothing was decided. The work on your case ended before that.', noYes: 'No. A person was asked and did not say yes. The work on your case ended there.', noWords: (result: string) => `The result is “${result}”.`,
    why: 'Why', noReasons: 'No reason was written down.', more: (count: number) => `There are ${count} more before these.`,
    rule: (title: string) => `There is a rule for this: ${title}.`, variant: (title: string) => `It has its own values for “${title}”, and they hold for your case.`, ruleSaid: 'For your case it says:', person: (role: string) => `A person decided this (${role}).`,
    given: (title: string, role: string) => `A person (${role}) was asked and said yes: “${title}”.`, refused: (title: string, role: string) => `A person (${role}) was asked and said no: “${title}”.`,
    over: (title: string) => `A person had to say yes, and nobody answered in time: “${title}”. That counts as a no.`, withdrawn: (title: string) => `A person was asked, and the question was taken back: “${title}”.`,
    words: 'Their reason:', way: (title: string, way: string) => `${title} ${way}.`, noWay: (title: string, ways: string) => `${title} None of these: ${ways}.`, fromAi: 'This follows from what an artificial intelligence (AI) had written down.',
    failed: (title: string) => `This was tried and did not happen: ${title}.`, unknown: (title: string) => `It is not certain whether this happened: ${title}.`,
    who: 'Who decided', byPerson: 'A person decided.', byRule: 'A fixed rule decided. It gives the same answer for everybody with the same data.', bySteps: 'No person and no rule decided this. A program followed its fixed steps.',
    nobody: 'No person looked at your case.', somebody: 'A person looked at your case as well.',
    ai: 'An AI helped. It read, and wrote something down for the next steps:', aiOnly: 'The AI did not decide.', aiUsed: 'The AI did not decide. But the decision rests on what it wrote down. The table below shows what that is.', aiDecided: 'The result follows from what the AI wrote down.', noAi: 'No AI took part.', wrote: (title: string, fields: string) => `${title}: ${fields}`, nothing: 'nothing',
    data: 'What was looked at', name: 'What', value: 'Value', from: 'Where it came from', noData: 'Nothing was looked at.', moreData: (count: number) => `And ${count} more.`,
    wrong: 'If you think that this is wrong', review: (role: string) => `You can ask that a person looks at the decision again. This person can change it (${role}).`, number: 'Name this number, so that your case is found:',
    sources: {
      start: 'it was there at the start', fixed: 'it is the same for every case', agent: 'an AI wrote it down', improve: 'an AI wrote it down, and it was the best of several answers', plan: 'an AI wrote it down, after it had shared the work out', computer: 'an AI wrote it down, after it had looked at pages', workbench: 'an AI wrote it down, after it had worked with files on a computer of its own', classify: 'an AI put it into a class', rank: 'an AI put it in order', read: 'looked up', rule: 'from a rule', action: 'from an action', ask: 'a person answered it', script: 'calculated', code: 'calculated', data: 'calculated', 'write-file': 'written as a file', remember: 'kept from work before this one', 'keep-in-knowledge': 'from a knowledge base', protect: 'it was encrypted, opened or checked with a key of the company', choose: 'from a step', parallel: 'from a step', each: 'from a step', repeat: 'from a step', wait: 'somebody else told it', workflow: 'from another part of the work', end: 'from a step',
    } satisfies Record<Source['kind'], string>,
    inside: 'For the people who work here', keep: 'Do not hand out this sheet. Read the first part before you hand it out: the reasons of colleagues stand there in their own words.',
    isAbout: 'About', area: 'Area', run: 'Run', workflow: 'Workflow', package: 'Package', result: 'Result', reviewers: 'Who can look at it again', deciders: 'People who took part', models: 'Models', record: 'The record', recordSays: (events: number, digest: string) => `${events} events, the last one with the digest ${digest}`, nobodyHas: 'nobody has this role now',
  },
  de: {
    title: 'Wie über Ihren Fall entschieden wurde',
    test: 'Das war ein Versuch. Es wurde über niemanden entschieden.',
    case: 'Fall', about: 'Worum es ging', on: 'Entschieden am', ended: 'Beendet am',
    what: 'Was entschieden wurde', none: 'Es wurde nichts entschieden. Die Arbeit an Ihrem Fall endete vorher.', noYes: 'Nein. Ein Mensch wurde gefragt und hat nicht Ja gesagt. Die Arbeit an Ihrem Fall endete dort.', noWords: (result: string) => `Das Ergebnis ist „${result}“.`,
    why: 'Warum', noReasons: 'Es wurde kein Grund festgehalten.', more: (count: number) => `Davor gibt es ${count} weitere.`,
    rule: (title: string) => `Dafür gibt es eine Regel: ${title}.`, variant: (title: string) => `Für „${title}“ hat sie eigene Werte, und die gelten für Ihren Fall.`, ruleSaid: 'Für Ihren Fall sagt sie:', person: (role: string) => `Ein Mensch hat das entschieden (${role}).`,
    given: (title: string, role: string) => `Ein Mensch (${role}) wurde gefragt und hat Ja gesagt: „${title}“.`, refused: (title: string, role: string) => `Ein Mensch (${role}) wurde gefragt und hat Nein gesagt: „${title}“.`,
    over: (title: string) => `Ein Mensch musste Ja sagen, und niemand hat rechtzeitig geantwortet: „${title}“. Das zählt als Nein.`, withdrawn: (title: string) => `Ein Mensch wurde gefragt, und die Frage wurde zurückgenommen: „${title}“.`,
    words: 'Der Grund:', way: (title: string, way: string) => `${title} ${way}.`, noWay: (title: string, ways: string) => `${title} Nichts davon: ${ways}.`, fromAi: 'Das folgt aus dem, was eine künstliche Intelligenz (KI) aufgeschrieben hatte.',
    failed: (title: string) => `Das wurde versucht und ist nicht geschehen: ${title}.`, unknown: (title: string) => `Es ist nicht sicher, ob das geschehen ist: ${title}.`,
    who: 'Wer entschieden hat', byPerson: 'Ein Mensch hat entschieden.', byRule: 'Eine feste Regel hat entschieden. Sie gibt allen mit den gleichen Daten die gleiche Antwort.', bySteps: 'Kein Mensch und keine Regel hat das entschieden. Ein Programm ist seinen festen Schritten gefolgt.',
    nobody: 'Kein Mensch hat sich Ihren Fall angesehen.', somebody: 'Auch ein Mensch hat sich Ihren Fall angesehen.',
    ai: 'Eine KI hat geholfen. Sie hat gelesen und für die nächsten Schritte etwas aufgeschrieben:', aiOnly: 'Entschieden hat die KI nicht.', aiUsed: 'Entschieden hat die KI nicht. Aber die Entscheidung stützt sich auf das, was sie aufgeschrieben hat. Die Tabelle unten zeigt, was das ist.', aiDecided: 'Das Ergebnis folgt aus dem, was die KI aufgeschrieben hat.', noAi: 'Keine KI war beteiligt.', wrote: (title: string, fields: string) => `${title}: ${fields}`, nothing: 'nichts',
    data: 'Was angesehen wurde', name: 'Was', value: 'Wert', from: 'Woher es kam', noData: 'Es wurde nichts angesehen.', moreData: (count: number) => `Und ${count} weitere.`,
    wrong: 'Wenn Sie das für falsch halten', review: (role: string) => `Sie können verlangen, dass ein Mensch die Entscheidung noch einmal ansieht. Dieser Mensch kann sie ändern (${role}).`, number: 'Nennen Sie diese Nummer, damit Ihr Fall gefunden wird:',
    sources: {
      start: 'es war am Anfang da', fixed: 'es ist für jeden Fall gleich', agent: 'eine KI hat es aufgeschrieben', improve: 'eine KI hat es aufgeschrieben, und es war die beste von mehreren Antworten', plan: 'eine KI hat es aufgeschrieben, nachdem sie die Arbeit aufgeteilt hatte', computer: 'eine KI hat es aufgeschrieben, nachdem sie Seiten angesehen hatte', workbench: 'eine KI hat es aufgeschrieben, nachdem sie auf einem eigenen Computer mit Dateien gearbeitet hatte', classify: 'eine KI hat es einer Klasse zugeordnet', rank: 'eine KI hat es in eine Reihenfolge gebracht', read: 'nachgesehen', rule: 'aus einer Regel', action: 'aus einer Handlung', ask: 'ein Mensch hat es beantwortet', script: 'berechnet', code: 'berechnet', data: 'berechnet', 'write-file': 'als Datei geschrieben', remember: 'aus früherer Arbeit behalten', 'keep-in-knowledge': 'aus einer Wissensbasis', protect: 'es wurde mit einem Schlüssel der Firma verschlüsselt, geöffnet oder geprüft', choose: 'aus einem Schritt', parallel: 'aus einem Schritt', each: 'aus einem Schritt', repeat: 'aus einem Schritt', wait: 'jemand anderes hat es gemeldet', workflow: 'aus einem anderen Teil der Arbeit', end: 'aus einem Schritt',
    } satisfies Record<Source['kind'], string>,
    inside: 'Für die Leute, die hier arbeiten', keep: 'Geben Sie dieses Blatt nicht heraus. Lesen Sie den ersten Teil, bevor Sie ihn herausgeben: Die Gründe von Kollegen stehen dort in ihren eigenen Worten.',
    isAbout: 'Über wen', area: 'Bereich', run: 'Lauf', workflow: 'Ablauf', package: 'Paket', result: 'Ergebnis', reviewers: 'Wer es noch einmal ansehen kann', deciders: 'Menschen, die beteiligt waren', models: 'Modelle', record: 'Das Protokoll', recordSays: (events: number, digest: string) => `${events} Ereignisse, das letzte mit der Prüfsumme ${digest}`, nobodyHas: 'diese Rolle hat im Moment niemand',
  },
} as const

const STYLE = [
  'body{font:16px/1.5 system-ui,sans-serif;max-width:44rem;margin:2rem auto;padding:0 1.25rem;color:#1a1a1a;background:#fff;overflow-wrap:anywhere}',
  'h1{font-size:1.625rem;line-height:1.25}h2{font-size:1.125rem;margin:1.75rem 0 .5rem}p,ul,ol{margin:.5rem 0}li+li{margin-top:.5rem}',
  '.decision{font-size:1.25rem;border-left:4px solid #1a1a1a;padding-left:1rem}.note{border:1px solid #767676;padding:.75rem 1rem}',
  'dl{display:grid;grid-template-columns:minmax(8rem,max-content) 1fr;gap:.25rem 1rem}dt{color:#595959}dd{margin:0}',
  'table{border-collapse:collapse;width:100%}th,td{text-align:start;vertical-align:top;padding:.375rem .75rem .375rem 0;border-bottom:1px solid #c6c6c6}td,tbody th{white-space:pre-line;font-weight:400}',
  '.inside{margin-top:3rem;border-top:4px solid #1a1a1a}@media print{body{margin:0;font-size:11pt}.inside{break-before:page;border:0;margin:0}tr,li{break-inside:avoid}}',
  '@media(max-width:30rem){dl{grid-template-columns:1fr}dd{margin-bottom:.5rem}table{table-layout:fixed}}',
].join('')
/** What the page may do: nothing, apart from its own style. */
export const DECISION_PAGE_POLICY = `default-src 'none'; style-src 'sha256-${createHash('sha256').update(STYLE).digest('base64')}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; sandbox`

/** Signs that a browser would read as its own, and those that turn the text around or cannot be seen. */
const escape = (text: string): string =>
  text
    .toWellFormed()
    .replace(/[\p{Cc}\p{Cf}]/gu, (sign) => (sign === '\n' || sign === '\u200c' || sign === '\u200d' ? sign : ' '))
    .replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`)
/** A text of the case or of the package: it can be in another language, from right to left. */
const foreign = (text: string): string => `<bdi>${escape(text)}</bdi>`
/** Without a full stop of its own, because the sentence around it has one. */
const inside = (text: string): string => text.trim().replace(/\.$/, '')
/** `role:finance-head` */
const roleInWords = (role: string): string => inWords(role.replace(/^role:/, '')).toLowerCase()

export interface DecisionPageOptions {
  language: DecisionLanguage
  /** The names of people, by their ids. */
  names: Readonly<Record<string, string>>
  /** The names of those who have the role for the review today. */
  reviewers: readonly string[]
}

export function decisionPage(record: DecisionRecord, { language, names, reviewers }: DecisionPageOptions): string {
  const t = TEXTS[language]
  const time = (at: string): string => new Intl.DateTimeFormat(language === 'de' ? 'de-DE' : 'en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: record.workflow.timeZone }).format(new Date(at))
  const facts = (rows: Array<[string, string]>): string => `<dl>${rows.map(([name, value]) => `<dt>${escape(name)}</dt><dd>${value}</dd>`).join('')}</dl>`
  // The sentences are ours and the words in them are not, so the whole line is made safe at once
  const line = (text: string): string => `<p>${foreign(text)}</p>`
  const list = (said: readonly Said[]): string => `<ul>${said.map(({ name, value }) => `<li>${foreign(name)}: ${foreign(value)}</li>`).join('')}</ul>`

  const reason = (one: Reason): string => {
    switch (one.kind) {
      case 'rule':
        return [
          line(t.rule(inside(one.title))), one.description === null ? '' : line(one.description), one.variant === undefined ? '' : line(t.variant(inside(one.variant))), one.role === null ? '' : line(t.person(roleInWords(one.role))),
          one.said.length === 0 ? '' : `<p>${escape(t.ruleSaid)}</p>${list(one.said)}`, one.note === null ? '' : line(one.note),
        ].join('')
      case 'approval': {
        const role = roleInWords(one.role ?? '')
        const sentence = one.result === 'given' || one.result === 'refused' ? t[one.result](inside(one.title), role) : t[one.result](inside(one.title))
        return line(sentence) + (one.words === null ? '' : `<p>${escape(t.words)} ${foreign(one.words)}</p>`)
      }
      case 'way': return line(one.way === null ? t.noWay(one.title, one.ways.join(', ')) : t.way(one.title, inside(one.way))) + (one.fromAi ? `<p>${escape(t.fromAi)}</p>` : '')
      case 'action': return line(t[one.result === 'unknown' ? 'unknown' : 'failed'](inside(one.title)))
    }
  }
  const { decision, decidedBy, reasons, data, ai, review } = record
  // What an AI wrote down decides only where no rule and no person came after it
  const followsAi = decidedBy === 'steps' && reasons.some((one) => one.kind === 'way' && one.fromAi)
  const restsOnAi = data.some((one) => one.from.some(({ kind }) => kind === 'agent' || kind === 'improve' || kind === 'plan' || kind === 'computer' || kind === 'workbench'))
  const asked = reasons.findLast(({ kind }) => kind !== 'action')
  const withoutYes = asked?.kind === 'approval' && (asked.result === 'refused' || asked.result === 'over')
  const who = [
    decidedBy === 'person' ? t.byPerson : `${decidedBy === 'rule' ? t.byRule : t.bySteps} ${record.aPersonTookPart ? t.somebody : t.nobody}`,
    ai.length === 0 ? t.noAi : t.ai,
  ].map((text) => `<p>${escape(text)}</p>`).join('')
  const from = (sources: readonly Source[]): string => sources.map(({ kind, title }) => (title === null ? escape(t.sources[kind]) : `${escape(t.sources[kind])} (${foreign(title)})`)).join('; ')

  const forPerson = [
    `<h1>${escape(t.title)}</h1>`,
    record.isTest ? `<p class="note">${escape(t.test)}</p>` : '',
    facts([[t.case, foreign(record.caseKey)], [t.about, foreign(record.workflow.title)], [decision ? t.on : t.ended, escape(time(decision?.at ?? record.endedAt))]]),
    `<h2>${escape(t.what)}</h2><p class="decision">${decision === null ? escape(withoutYes ? t.noYes : t.none) : foreign(decision.words ?? t.noWords(decision.result))}</p>`,
    `<h2>${escape(t.why)}</h2>`,
    record.moreReasons === 0 ? '' : `<p>${escape(t.more(record.moreReasons))}</p>`,
    reasons.length === 0 ? `<p>${escape(t.noReasons)}</p>` : `<ol>${reasons.map((one) => `<li>${reason(one)}</li>`).join('')}</ol>`,
    `<h2>${escape(t.who)}</h2>${who}`,
    ai.length === 0 ? '' : `<ul>${ai.map(({ title, wrote }) => `<li>${foreign(t.wrote(title, wrote.length === 0 ? t.nothing : wrote.join(', ')))}</li>`).join('')}</ul><p>${escape(followsAi ? t.aiDecided : restsOnAi ? t.aiUsed : t.aiOnly)}</p>`,
    `<h2>${escape(t.data)}</h2>`,
    data.length === 0 ? `<p>${escape(t.noData)}</p>` : `<table><thead><tr>${[t.name, t.value, t.from].map((name) => `<th scope="col">${escape(name)}</th>`).join('')}</tr></thead><tbody>${data.map((one) => `<tr><th scope="row">${foreign(one.name)}</th><td>${foreign(one.value)}</td><td>${from(one.from)}</td></tr>`).join('')}</tbody></table>`,
    record.moreData === 0 ? '' : `<p>${escape(t.moreData(record.moreData))}</p>`,
    `<h2>${escape(t.wrong)}</h2><p>${escape(t.review(roleInWords(review.role)))}</p>${line(review.how)}<p>${escape(t.number)} <strong>${escape(record.runId)}</strong></p>`,
  ]
  const models = [...new Set(ai.flatMap((one) => one.models))]
  const forUs = facts([
    [t.isAbout, foreign(record.person)], [t.area, escape(record.areaId)], [t.run, escape(record.runId)], [t.workflow, escape(record.workflow.id)],
    [t.package, `${escape(record.package.name)} ${escape(record.package.version)}<br>${escape(record.package.digest)}`],
    [t.result, escape(decision?.result ?? '–')], [t.reviewers, `${escape(roleInWords(review.role))}: ${reviewers.length === 0 ? escape(t.nobodyHas) : reviewers.map(foreign).join(', ')}`],
    [t.deciders, record.people.map((id) => foreign(names[id] ?? id)).join(', ') || '–'], [t.models, models.map(escape).join(', ') || '–'],
    [t.record, escape(t.recordSays(record.record.events, record.record.lastDigest))],
  ])
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(t.title)}</title><style>${STYLE}</style></head><body><main>${forPerson.join('')}</main><section class="inside"><h2>${escape(t.inside)}</h2><p class="note">${escape(t.keep)}</p>${forUs}</section></body></html>\n`
}
