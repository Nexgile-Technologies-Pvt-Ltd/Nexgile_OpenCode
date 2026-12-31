/** What a workflow of n8n, an entry of Contentful, papers, stories and an index look like when agents work with them. The examples are made up, and nothing in them can be pressed. */
import type { ReactNode } from 'react'
import type { TextKey } from '../../../i18n/index.ts'
import { useTexts } from '../../../state/console.tsx'
import { GuideLink } from '../../../ui/GuideLink.tsx'
import { Pill } from '../../../ui/Pill.tsx'

type Words = `connections.together.contents.${string}` & TextKey

/** A small table: the first column says what each row is about. */
function Rows({ name, columns, rows }: { name: Words; columns: readonly Words[]; rows: ReadonlyArray<readonly ReactNode[]> }) {
  const { t } = useTexts()
  return (
    <table aria-label={t(name)} className="w-full border-collapse text-start text-label">
      <thead>
        <tr className="text-secondary">
          {columns.map((column) => (
            <th key={column} scope="col" className="border-0 py-2 pe-3 text-start align-bottom font-normal">
              {t(column)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([first, ...others], row) => (
          <tr key={row} className="border-t border-subtle">
            <th scope="row" className="border-0 py-2 pe-3 text-start align-top font-normal break-words">
              {first}
            </th>
            {others.map((cell, column) => (
              <td key={column} className="border-0 py-2 pe-3 align-top break-words last:pe-0">
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function RunsThere() {
  const { t, language } = useTexts()
  const took = (seconds: number): string => new Intl.NumberFormat(language, { style: 'unit', unit: 'second', unitDisplay: 'short', minimumFractionDigits: 1 }).format(seconds)
  return (
    <>
      <p className="text-label">
        <span className="block text-secondary">{t('connections.together.contents.flow')}</span>
        <span className="text-label-lg font-semibold break-words">{t('connections.together.contents.flow.name')}</span>
      </p>
      <Rows
        name="connections.together.contents.runs" columns={['connections.together.contents.run', 'connections.together.contents.state', 'connections.together.contents.took']}
        rows={[
          ['1182', <Pill tone="good">{t('connections.together.contents.state.done')}</Pill>, took(2.1)],
          ['1181', <Pill tone="bad">{t('connections.together.contents.state.failed')}</Pill>, took(0.8)],
        ]}
      />
      <section aria-labelledby="other-way" className="rounded-lg bg-fill-selected p-3 text-label">
        <h3 id="other-way" className="font-semibold">
          {t('connections.together.contents.other')}
        </h3>
        <p>
          {t('connections.together.contents.other.words')} <GuideLink guide="content-systems#a-workflow-of-n8n-starts-one-of-ours">{t('connections.together.contents.other.guide')}</GuideLink>
        </p>
      </section>
    </>
  )
}

/** What stands in an entry stays as it is, whoever reads this page. */
const WRITTEN = [['en', '14 days', '30 days'], ['de', '14 Tage', '30 Tage']] as const
export function BeforeItIsPublic() {
  const { t, language } = useTexts()
  const names = new Intl.DisplayNames(language, { type: 'language' })
  return (
    <>
      <p className="text-label-lg font-semibold break-words">{t('connections.together.contents.publish')}</p>
      <Rows
        name="connections.together.contents.publish.field" columns={['connections.together.contents.language', 'connections.together.contents.before', 'connections.together.contents.now']}
        rows={WRITTEN.map(([of, before, now]) => [names.of(of), <span lang={of}>{before}</span>, <strong lang={of} className="font-semibold">{now}</strong>])}
      />
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label">
        <span className="min-w-0 break-words">{t('connections.together.contents.publish.first')}</span>
        <Pill tone="good">{t('connections.together.contents.publish.back')}</Pill>
      </p>
    </>
  )
}

export function FoundThere() {
  const { t } = useTexts()
  return (
    <>
      <Rows
        name="connections.together.contents.found.table" columns={['connections.together.contents.found', 'connections.together.contents.where']}
        rows={[
          [t('connections.together.contents.paper'), t('connections.together.contents.paper.where', { count: 24 })],
          [t('connections.together.contents.story'), t('connections.together.contents.story.where', { count: 212 })],
        ]}
      />
      <p className="text-label text-secondary">{t('connections.together.contents.pause')}</p>
    </>
  )
}

export function InTheSearch() {
  const { language } = useTexts()
  const [number, percent] = [new Intl.NumberFormat(language), new Intl.NumberFormat(language, { style: 'percent', minimumFractionDigits: 1 })]
  return (
    <Rows
      name="connections.together.contents.indexes" columns={['connections.together.contents.index', 'connections.together.contents.records', 'connections.together.contents.without']}
      rows={[['products', number.format(18_204), percent.format(0.031)], ['help', number.format(912), percent.format(0.114)]]}
    />
  )
}
