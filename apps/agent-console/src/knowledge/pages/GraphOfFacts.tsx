/**
 * The Neo4j of the company for the facts of one knowledge base (KNW-4, docs/agents/knowledge-facts.md, "In a Neo4j of your own"): how the Runtime gets there, whether the facts lie
 * there too, and what agents may see of a graph that is there already. For administrators, because the database shows every fact to whoever may read in it.
 */
import { useId, useState } from 'react'
import { KeepsTyped, type TypedNow } from '../../connections/typed.ts'
import { onePath } from '../../connections/address.ts'
import { waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useSettings } from '../../settings/pages/state.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { isHere } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import type { OfBase } from './BasePage.tsx'
import { BackToFacts, mayMoveFacts } from './fact-parts.tsx'
import { MoveFacts } from './MoveFacts.tsx'

/** The form is loaded for whoever may use it, and after the page that says what it is about. */
const FORM = { path: 'knowledge-bases/graph-form', load: async () => (await withLateTexts(import('./GraphForm.tsx'), 'bases.facts', 'bases.graph', 'bases.index', 'changes', 'connect', 'connect.field', 'setting')).GraphForm }
const LINK = 'inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11'

export function GraphOfFacts(of: OfBase) {
  const { t } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id} className="max-w-4xl">
      <BackToFacts area={of.area.id} base={of.base.id} />
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t('bases.graph.title')}
      </h2>
      <p className="mb-4 max-w-prose text-label text-secondary">{t('bases.graph.about')}</p>
      {mayMoveFacts(of.area.roles) ? <ForAdministrator {...of} /> : <Notice>{t('bases.graph.administrator')}</Notice>}
    </section>
  )
}

function ForAdministrator({ area, base, me }: OfBase) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const known = useAnswer('knowledge_facts.graph', { params: { area: area.id, base: base.id } })
  const { settings, proposals, known: all, shared } = useSettings(area, { id: me }, () => void known.refresh())
  const [typed] = useState<TypedNow>(() => new Map())
  const { data } = known
  const waits = data && proposals.find(({ name }) => name === `connections.${data.connection}`)
  const isClosed = data && (data.whyNot !== null || data.now?.from === 'file')
  const at = all.at === null || known.at === null ? null : Math.min(all.at, known.at)
  return (
    <KnownPart known={known} isSecond>
      {data && (
        <div className="space-y-4">
          {waits && (
            <div id={waitsId(waits.name)}>
              <Notice title={t('changes.waits')}>
                <Link to={areaPath(area.id, 'changes')} className={LINK}>
                  {t('bases.graph.waits.look')}
                </Link>
              </Notice>
            </div>
          )}
          {data.state?.state === 'goes' && <Notice>{t('bases.graph.goes.more')}</Notice>}
          {data.state?.state === 'classed' && <Notice>{t('bases.graph.classed.more')}</Notice>}
          {isClosed ? (
            <Notice>{t(data.now ? 'bases.graph.file.there' : 'bases.graph.file.here', { title: data.title })}</Notice>
          ) : (
            <KeepsTyped value={typed}>
              <OpenPage page={FORM} area={area} me={me} base={base.id} data={data} settings={settings} proposals={proposals} at={at} refresh={shared.refresh} lies={address.query().get('facts') === 'there'} />
            </KeepsTyped>
          )}
          {data.now && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-label">
              {isHere({ feature: 'connections' }, area) && (
                <Link to={onePath(area.id, data.connection)} className={LINK}>
                  {t('bases.graph.who')}
                </Link>
              )}
              {!isClosed && data.state?.state !== 'goes' && <MoveFacts area={area.id} base={base.id} me={me} now={data} waits={waits} waitsText={waitsId(`connections.${data.connection}`)} at={at} refresh={shared.refresh} what="all" />}
            </div>
          )}
        </div>
      )}
    </KnownPart>
  )
}
