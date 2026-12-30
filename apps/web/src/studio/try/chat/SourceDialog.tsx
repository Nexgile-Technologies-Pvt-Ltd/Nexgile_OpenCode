/** What an answer rests on, as the agent has read it (CHT-6). */
import { useTranslation } from 'react-i18next'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { written } from '@nexgile/agent-spec/signs'
import type { TrySource, TryTool } from '@nexgile/agent-spec/studio-link'
import { SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { Shown } from '../parts'
import { wordsOfTool } from '../steps'
import { TableOfTool, tableIn } from '../TableOfTool'
import { placeIn, sourceWords } from './chat-words'
import { passagesOf } from './talk'

/** `source.number`: 0 when no sentence of an answer names it, as the source of a chart. `tool`: the request that found it. Null: the page does not have it any more. */
export function SourceDialog({ source, tool, model, onClose }: { source: TrySource; tool: TryTool | null; model: PackageModel; onClose(): void }) {
  const { t } = useTranslation()
  const { document } = source
  const words = tool && wordsOfTool(model, tool)
  const passages = tool ? passagesOf(source, tool) : []
  const table = tool && tableIn(model, tool)
  return (
    <SettingsDialog
      name="try-chat-source" wide="lg" scrollBody title={<bdi>{source.number === 0 ? sourceWords(t, source) : t('studio.try.chat.source.title', { number: source.number, title: sourceWords(t, source) })}</bdi>} onClose={onClose}
      actions={<SecondaryButton onClick={onClose}>{t('studio.try.chat.close')}</SecondaryButton>}
    >
      {document && (
        <dl className="grid min-w-0 gap-x-4 gap-y-1 text-label-sm sm:grid-cols-[auto_minmax(0,1fr)]" data-source-document="">
          <dt className="text-secondary">{t('studio.try.chat.source.version')}</dt><dd dir="auto" className="wrap-anywhere">{written(document.version)}</dd>
          {document.places.length > 0 && passages.length === 0 && <><dt className="text-secondary">{t('studio.try.chat.source.places')}</dt><dd dir="auto" className="wrap-anywhere">{written(document.places.join(', '))}</dd></>}
          {document.address !== '' && <><dt className="text-secondary">{t('studio.try.chat.source.address')}</dt><dd dir="auto" className="wrap-anywhere">{written(document.address)}</dd></>}
        </dl>
      )}
      {tool && words ? (
        <div className="flex min-w-0 flex-col gap-3 text-label" data-source-tool={tool.id}>
          <p dir="auto" className="wrap-anywhere">{t('studio.try.chat.source.from', { title: words.title })}</p>
          {passages.length > 0
            ? passages.map(({ place, text }, index) => (
                <section key={index} className="min-w-0 rounded-md bg-sunken px-3 py-2" data-source-passage="">
                  {place !== '' && <h4 dir="auto" className="text-label-sm text-secondary wrap-anywhere">{written(placeIn(source.title, place))}</h4>}
                  <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">{written(text)}</p>
                </section>
              ))
            : (
                <>
                  <Shown label={t('studio.try.step.input')} value={tool.input} fields={words.input} name="source-input" />
                  {table ? <TableOfTool tool={tool} answer={table} model={model} /> : <Shown label={t('studio.try.step.output')} value={tool.output} fields={words.output} name="source-output" />}
                </>
              )}
        </div>
      ) : <p className="text-label text-secondary" data-source-gone="">{t('studio.try.chat.source.gone')}</p>}
    </SettingsDialog>
  )
}
