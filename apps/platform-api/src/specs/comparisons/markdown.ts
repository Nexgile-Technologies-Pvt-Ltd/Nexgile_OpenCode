/** RPO-16: a comparison as a Markdown file: its systems, the table with each rule and its evidence, and what nobody compared. */
import type { ComparedRuleOfCell, FeatureComparison } from '@nexgile/platform-client'
import type { Translate } from '../doc-files/words.ts'

/** Words of a document as plain text in one line of Markdown, also inside a table. */
const plain = (text: string): string => text.replace(/\s+/g, ' ').trim().replace(/[\\`*_[\]<>|~#]/g, '\\$&')

export function comparisonMarkdown(c: FeatureComparison, t: Translate): string {
  const names = c.systems.map((s) => plain(s.project.name))
  const titles = [...new Set(c.systems.flatMap((s) => s.features.map((f) => f.title)))]
  const rule = (r: ComparedRuleOfCell): string => {
    const places = r.evidence.map((e) => {
      const label = plain(`${e.path}:${e.lineFrom}${e.lineTo > e.lineFrom ? `-${e.lineTo}` : ''}`)
      return `${e.url ? `[${label}](<${e.url.replace(/[<>|\s]/g, encodeURIComponent)}>)` : label}${e.isOld ? ` (${t('specs.compareSystems.evidenceOld')})` : ''}`
    })
    const more = r.moreEvidence > 0 ? [t('specs.compareSystems.moreEvidence', { count: r.moreEvidence, number: r.moreEvidence })] : []
    const since = r.since === 'gone' ? ` (${t('specs.compareSystems.ruleGone')})` : r.since === 'reworded' ? ` (${t('specs.compareSystems.ruleReworded')})` : ''
    return [`${r.ref ? `**${plain(r.ref)}** ` : ''}${plain(r.text)}${since}`, places.length > 0 ? [...places, ...more].join(', ') : t('specs.compareSystems.noEvidence')].join('<br>')
  }
  const result = (r: FeatureComparison['rows'][number]): string => {
    if (r.result === 'same') return t('specs.compareSystems.result.same')
    if (r.result === 'different') return [t('specs.compareSystems.result.different'), r.note ? plain(r.note) : t('specs.compareSystems.noNote')].join('<br>')
    return r.cells.filter((x) => x.state === 'found').length === 1 ? t('specs.compareSystems.result.one') : t('specs.compareSystems.result.unclear')
  }
  const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |`
  const lines = [
    `# ${titles.map(plain).join(' / ')}`,
    '',
    ...c.systems.map((s) => `- **${plain(s.project.name)}** (${plain(s.project.key)}): ${s.features.map((f) => plain(f.title)).join(', ')}`),
    '',
    c.comparedAt ? t('specs.compareSystems.exportComparedAt', { date: `${c.comparedAt.slice(0, 16).replace('T', ' ')} UTC` }) : t('specs.compareSystems.notComparedYet'),
    '',
  ]
  if (c.rows.length > 0) {
    lines.push(
      line([t('specs.compareSystems.about'), ...names, t('specs.compareSystems.resultHeading')]),
      line(names.concat('', '').map(() => '---')),
      ...c.rows.map((r) => line([plain(r.about), ...r.cells.map((x) => (x.state === 'found' ? x.rules.map(rule).join('<br><br>') : x.state === 'not_found' ? t('specs.compareSystems.notFound') : t('specs.compareSystems.notCompared'))), result(r)])),
      '',
      t('specs.compareSystems.notFoundMeans'),
      '',
    )
  }
  if (c.left.length > 0) {
    lines.push(`## ${t('specs.compareSystems.leftHeading')}`, '')
    for (const s of c.systems) lines.push(...c.left.filter((r) => r.projectId === s.project.id).map((r) => `- ${plain(s.project.name)}: ${r.ref ? `**${plain(r.ref)}** ` : ''}${plain(r.text)}`))
    if (c.moreLeft > 0) lines.push(`- ${t('specs.compareSystems.moreLeft', { count: c.moreLeft, number: c.moreLeft })}`)
    lines.push('')
  }
  return `${lines.join('\n').trimEnd()}\n`
}
