/**
 * What agents remember about whoever is signed in: they see it with the agent, the case and the day, put it right, delete it, and take it along as a
 * file. Everybody with a sign-in has this page, also without a role in the area. Whom the entries are about comes from the sign-in, never from the page.
 */
import { type ReactNode, useRef, useState } from 'react'
import { addressOf, type Answer } from '../../api/client.ts'
import { type AreaOfMe, seesAllRuns } from '../../pages/index.ts'
import type { Texts } from '../../i18n/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { FileMenu } from '../../ui/FileMenu.tsx'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { aboutText, begunText, foundByText, whoseText } from '../words.ts'
import { EntryCard, NotDone } from './entry.tsx'
import { ProposalList } from './Proposals.tsx'

type Mine = Answer<'my_memory.list'>

export interface MyMemoryProps {
  area: Pick<AreaOfMe, 'id' | 'roles'>
  me: { name: string }
  /** The page without a question behind it. */
  path: string
  /** Above it, such as the other parts of the page. */
  children?: ReactNode
}

export function MyMemory({ area: { id: area, roles }, me, path, children }: MyMemoryProps) {
  const texts = useTexts()
  const { t } = texts
  const { client, address } = useConsole()
  usePlace()
  const after = address.query().get('after') ?? ''
  const known = useAnswer('my_memory.list', { params: { area }, query: { ...(after && { after }) } })
  const { data } = known
  const [hadSome, setHadSome] = useState(false)
  if (data && !hadSome) setHadSome(true)
  const refresh = (): void => void known.refresh()
  const mayLook = seesAllRuns(roles)
  // Without a role and with nothing about them any more, the area is not there for them. That is what they wanted, and no failure
  if (hadSome && !data && known.error?.status === 404) {
    return (
      <Page title={t('memories.title')} above={children}>
        <Notice>{t('memories.mine.gone')}</Notice>
      </Page>
    )
  }
  return (
    <Page
      title={t('memories.title')}
      known={known}
      above={children}
      actions={
        data && data.count > 0 ? (
          <div className="flex flex-wrap gap-2">
            <SaveMine area={area} />
            {data.count > data.held && <DeleteMine area={area} mine={data} at={known.at} refresh={refresh} goesAway />}
          </div>
        ) : undefined
      }
    >
      {data && (
        <div className="max-w-3xl space-y-4">
          <p className="max-w-prose text-secondary">{t('memories.mine.explained')}</p>
          <FoundBy mine={data} />
          {data.count > 0 &&
            data.alsoAtServices.map(({ kind, title }) => (
              <p key={kind} className="max-w-prose text-label wrap-anywhere">{t(kind === 'own' ? 'memories.mine.alsoAt.own' : kind === 'mcp' ? 'memories.mine.alsoAt.mcp' : 'memories.mine.alsoAt', { service: visible(title) })}</p>
            ))}
          {data.count > 0 && <p className="text-label font-medium break-words">{countText(texts, data, me.name)}</p>}
          <Objection area={area} mine={data} at={known.at} refresh={refresh} />
          {data.count + data.proposals.length === 0 && data.isSetUp && <Notice>{t('memories.mine.none')}</Notice>}
          {data.count > 0 && data.entries.length === 0 && <Notice>{t('shell.list.emptyPage')}</Notice>}
          <ul className="space-y-4">
            {data.entries.map((entry) => {
              const params = { area, memory: entry.memory, number: String(entry.number) }
              return (
                <EntryCard
                  key={`${entry.memory} ${entry.number}`} area={area} timeZone={data.timeZone} number={entry.number} until={entry.until} isHeld={entry.isHeld} weight={entry.weight} at={known.at} refresh={refresh} onDeleted={refresh}
                  versions={[{ ...entry, run: mayLook ? entry.run : null }, ...entry.older.map((older) => ({ ...older, run: null }))]}
                  change={{
                    reasonLabel: null,
                    correct: (body) => client('my_memory.correct', { params, body }),
                    delete: (body) => client('my_memory.delete_entry', { params, body }),
                  }}
                >
                  <p className="mb-2 text-label break-words text-secondary">
                    {whoseText(texts, entry)} · <bdi>{aboutText(texts, entry.about, entry.agent === '')}</bdi>
                  </p>
                </EntryCard>
              )
            })}
          </ul>
          <ListPages
            label={t('memories.mine.pages')}
            back={after ? { text: t('memory.newest'), go: () => address.go(path) } : null}
            on={data.next === null ? null : { text: t('agents.list.more'), go: () => address.go(`${path}?${new URLSearchParams({ after: data.next! }).toString()}`) }}
          />
          {data.proposals.length > 0 && (
            <section aria-labelledby="mine-waits">
              <h2 id="mine-waits" className="mb-1 text-label-lg font-semibold">
                {t('memories.waits.mine')}
              </h2>
              <p className="mb-3 max-w-prose text-label text-secondary">{t('memories.waits.mine.more')}</p>
              <ProposalList area={area} timeZone={data.timeZone} proposals={data.proposals} as="own" at={known.at} refresh={known.refresh} />
            </section>
          )}
          {data.count + data.proposals.length > 0 && <AreaClock timeZone={data.timeZone} />}
          <Elsewhere area={area} />
        </div>
      )}
    </Page>
  )
}

/** So everybody sees for whom the Runtime took them: whoever has two addresses knows then that the other one is not in it. */
function FoundBy({ mine: { foundBy, isSetUp } }: { mine: Mine }) {
  const texts = useTexts()
  const { t } = texts
  if (!isSetUp) return <Notice title={t('memories.mine.notSetUp')}>{t('memories.mine.notSetUp.more')}</Notice>
  if (foundBy.length === 0) return <Notice>{t('memories.mine.unknown')}</Notice>
  return (
    <div className="text-label text-secondary">
      <p>{t('memories.mine.foundBy')}</p>
      <ul className="list-disc ps-5">
        {foundBy.map((one) => (
          <li key={`${one.field} ${one.by} ${one.value}`} className="wrap-anywhere">
            {foundByText(texts, one)}
          </li>
        ))}
      </ul>
      <p>{t('memories.mine.others')}</p>
    </div>
  )
}

/** How many entries there are, and of how many agents. Programs are none of these. */
export const countText = ({ t }: Pick<Texts, 't'>, { count, agents }: Pick<Mine, 'count' | 'agents'>, name: string): string =>
  [t('memories.mine.count', { count, name: visible(name) }), ...(agents > 0 ? [t('memories.mine.agents', { count: agents })] : [])].join(' ')

/** Whoever does not want that anything is remembered about them says so here, and takes it back here. */
function Objection({ area, mine: { objectedAt, foundBy, timeZone }, at, refresh }: { area: string; mine: Mine; at: number | null; refresh(): void }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const params = { area }
  const failed = (failure: Failure): ReactNode => <NotDone failure={failure} />
  // nobody could keep to it where the area does not know who they are
  if (objectedAt === null && foundBy.length === 0) return null
  return objectedAt === null ? (
    <ReasonDialog
      key="object"
      label={t('memories.object')}
      title={t('memories.object.title')}
      confirm={t('memories.object.now')}
      reasonLabel={null}
      send={() => client('my_memory.object', { params })}
      failed={failed}
      refresh={refresh}
      at={at}
      said={() => t('memories.object.done')}
      onDone={refresh}
      goesAway
    >
      <p className="text-label">{t('memories.object.more')}</p>
      <p className="text-label">{t('memories.object.stays')}</p>
    </ReasonDialog>
  ) : (
    <Notice title={t('memories.objected', { at: momentIn(language, Date.parse(objectedAt), timeZone) })}>
      <p className="mb-2">{t('memories.objected.more')}</p>
      <ReasonDialog
        key="end"
        label={t('memories.objected.end')}
        title={t('memories.objected.end.title')}
        confirm={t('memories.objected.end.now')}
        reasonLabel={null}
        send={() => client('my_memory.end_objection', { params })}
        failed={failed}
        refresh={refresh}
        at={at}
        said={() => t('memories.objected.end.done')}
        onDone={refresh}
        goesAway
      >
        <p className="text-label">{t('memories.objected.end.more')}</p>
      </ReasonDialog>
    </Notice>
  )
}

/** Other areas in which something is kept about them, also those in which they have no role. */
function Elsewhere({ area }: { area: string }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const { data } = useAnswer('my_memory.areas')
  const others = data?.areas.filter(({ id }) => id !== area) ?? []
  if (others.length === 0) return null
  return (
    <section aria-labelledby="mine-elsewhere">
      <h2 id="mine-elsewhere" className="mb-2 text-label-lg font-semibold">
        {t('memories.mine.elsewhere')}
      </h2>
      <ul className="divide-y divide-subtle rounded-lg border bg-paper">
        {others.map(({ id, name, entries, proposals }) => (
          <li key={id} className="px-4 py-3 text-label">
            {address.leadsTo(areaPath(id, 'memory', 'me')) === null ? (
              <a href={`${address.base}${areaPath(id, 'memory', 'me')}`} className="font-medium break-words underline underline-offset-2">{visible(name)}</a>
            ) : (
              <Link to={areaPath(id, 'memory', 'me')} className="font-medium break-words underline underline-offset-2">
                {visible(name)}
              </Link>
            )}{' '}
            {entries + proposals > 0 && <>· {t('memory.count', { count: entries })}</>}
            {proposals > 0 && ` · ${t('memories.waits.some', { count: proposals })}`}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Everything that the pages of the list show, in one file. */
export function SaveMine({ area }: { area: string }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const href = (format: 'markdown' | 'json'): string => address.base + addressOf('my_memory.export', { area }, { format, language })
  return <FileMenu label={t('memories.mine.save')} files={[{ href: href('markdown'), name: t('memories.mine.save.text') }, { href: href('json'), name: t('memories.mine.save.json') }]} />
}

export function DeleteMine({ area, mine, at, refresh, goesAway }: { area: string; mine: Pick<Mine, 'count' | 'held' | 'objectedAt'>; at: number | null; refresh(): void; goesAway: true | (() => HTMLElement | null) }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const begun = useRef<Answer<'my_memory.delete'> | null>(null)
  return (
    <ReasonDialog
      label={t('memories.mine.delete')}
      confirmLook="danger"
      title={t('memories.mine.delete.title')}
      confirm={t('memories.mine.delete.now')}
      reasonLabel={null}
      send={() => client('my_memory.delete', { params: { area } }).then((answer) => (begun.current = answer))}
      failed={(failure: Failure) => <NotDone failure={failure} />}
      refresh={refresh}
      at={at}
      said={() => (begun.current ? begunText(texts, begun.current) : t('memories.mine.gone'))}
      onDone={refresh}
      goesAway={goesAway}
    >
      <p className="text-label">{t(mine.objectedAt === null ? 'memories.mine.delete.more' : 'memories.mine.delete.objected', { count: mine.count - mine.held })}</p>
      {mine.held > 0 && <p className="text-label">{t('memories.held.stays')}</p>}
    </ReasonDialog>
  )
}
