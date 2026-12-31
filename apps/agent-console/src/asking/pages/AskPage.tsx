/**
 * `connections/all/<name>/questions`: "Questions in plain language" to one database (KNW-6, docs/agents/questions.md#in-the-console). On the left what its
 * tables mean, and for an administrator a look at what is there, with a first description. On the right somebody asks, and tries a file of JSON.
 *
 * What a table means stands in a package that people have approved in Studio. Nothing of it is changed here.
 */
import { useRef, useState } from 'react'
import { connectionsPath, onePath } from '../../connections/address.ts'
import type { Answer } from '../../api/client.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { type AreaOfMe, type ConsolePageProps, isHere, maySee } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import type { GivenFile } from './AskHere.tsx'
import { DescribedTables } from './DescribedTables.tsx'

/** Each brings its code with it, so that nobody waits for all of them to read what a table means. */
const LOOK = { path: 'connections/questions/look', load: async () => (await withLateTexts(import('./LookThere.tsx'), 'asking')).LookThere }
const ASK = { path: 'connections/questions/ask', load: async () => (await withLateTexts(import('./AskHere.tsx'), 'asking', 'chat', 'inbox.problem', 'runs.budget', 'runs.fact', 'runs.reads', 'runs.scored', 'runs.sentences', 'sending', 'sentences', 'starts.form', 'wrong')).AskHere }
const JSON_FILE = { path: 'connections/questions/json', load: async () => (await withLateTexts(import('./JsonCard.tsx'), 'asking')).JsonCard }

export type Database = Answer<'connections.questions'>
export interface OfDatabase {
  area: AreaOfMe
  /** The name of the connection. */
  connection: string
  database: Database
}

export function AskPage({ area, me, name }: Pick<ConsolePageProps, 'area' | 'me'> & { name: string }) {
  const { t } = useTexts()
  const known = useAnswer('connections.questions', { params: { area: area.id, connection: name } })
  const { data } = known
  const title = data?.title ?? null
  return (
    <Page
      title={t('asking')}
      open={visible(name)}
      known={known}
      above={
        <Link to={maySee({ needs: 'connections.get' }, area.roles) ? onePath(area.id, name) : connectionsPath(area.id)} className="inline-flex min-h-8 max-w-full items-center gap-1 text-label underline-offset-2 hover:underline pointer-coarse:min-h-11">
          <span aria-hidden>←</span> <span className="min-w-0 wrap-anywhere">{t('asking.back', { connection: visible(title === null ? name : `${name} (${title})`) })}</span>
        </Link>
      }
    >
      {data && <Parts area={area} me={me} connection={name} database={data} />}
    </Page>
  )
}

function Parts({ me, ...of }: OfDatabase & Pick<ConsolePageProps, 'me'>) {
  const { t } = useTexts()
  const { area, database: { whyNot, isOfDocuments } } = of
  const [given, setGiven] = useState<GivenFile | null>(null)
  const asking = useRef<HTMLDivElement>(null)
  const toAsking = () => {
    asking.current?.scrollIntoView({ block: 'start' })
    // while its code is on the way there is no field yet
    const field = asking.current?.querySelector('textarea') ?? asking.current
    field?.focus({ preventScroll: true })
  }
  return (
    <>
      <p className="-mt-3 mb-4 max-w-3xl text-secondary sm:-mt-5">{t(isOfDocuments ? 'asking.what.documents' : 'asking.what')}</p>
      {/* in a narrow window the place to ask stands below everything that the tables mean */}
      {whyNot === null && isHere({ feature: 'chat' }, area) && <Button className="mb-4 xl:hidden" onClick={toAsking}>{t('asking.ask')}</Button>}
      {whyNot !== null ? (
        <Notice title={t(`asking.${whyNot === 'no_database' ? 'noDatabase' : 'onlyFixed'}`)}>{whyNot === 'only_fixed_reads' && <p>{t('asking.onlyFixed.why')}</p>}</Notice>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <div className="min-w-0 space-y-4">
            <DescribedTables {...of} />
            {maySee({ needs: 'connections.questions.look' }, area.roles) && <OpenPage page={LOOK} {...of} />}
          </div>
          <div ref={asking} tabIndex={-1} className="min-w-0 scroll-mt-4 space-y-4 focus:outline-none">
            <OpenPage page={ASK} {...of} me={me} given={given} onUsed={() => setGiven(null)} />
            {isHere({ feature: 'files' }, area) && <OpenPage page={JSON_FILE} {...of} onGive={setGiven} />}
          </div>
        </div>
      )}
    </>
  )
}
