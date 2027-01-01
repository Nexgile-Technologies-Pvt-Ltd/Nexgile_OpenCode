/** `connections/<name>`: one MCP server of the area, what it offers now, and what of it agents may use. */
import { useEffect, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { maySee, type AreaOfMe } from '../../pages/index.ts'
import { LOSING } from '../../http-services/losing.ts'
import { Refused } from '../../settings/pages/Refused.tsx'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { type Shown, useConsole, useTexts, useWayOn } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { useSaw } from '../../ui/use-saw.ts'
import { serversPath } from '../address.ts'
import type { Connection, Servers } from '../words.ts'
import { BackToList } from './AddServer.tsx'
import { ServerForm } from './ServerForm.tsx'
import { Marks } from './ServerList.tsx'

export function ServerPage({ area, name, known }: { area: AreaOfMe; name: string; known: Shown<Servers> }) {
  const { t } = useTexts()
  const { voice } = useConsole()
  const leadOn = useWayOn()
  const connection = known.data?.connections.find((one) => one.name === name)
  const isGone = known.data !== undefined && !connection
  const [isLeaving, setLeaving] = useState(false)
  // this person has taken it away, and the answer comes later than the news, or never
  const wasRemoved = isGone && isLeaving
  useEffect(() => {
    if (!wasRemoved) return
    voice.say(t('mcp.removed', { name: visible(name) }))
    leadOn(serversPath(area.id))
  }, [wasRemoved])
  if (wasRemoved) return null
  if (isGone) {
    return (
      <>
        <BackToList area={area.id} />
        <Page title={t('connections.servers')}>
          <ErrorNotice error={{ code: 'not_found', requestId: null }} isPage />
        </Page>
      </>
    )
  }
  return (
    <>
      <BackToList area={area.id} />
      <Page title={visible(name)} known={known}>
        {known.data && connection && <One key={name} area={area} connection={connection} servers={known.data} known={known} onLeave={setLeaving} />}
      </Page>
    </>
  )
}

function One({ area, connection, servers, known, onLeave }: { area: AreaOfMe; connection: Connection; servers: Servers; known: Shown<Servers>; onLeave(is: boolean): void }) {
  const { t } = useTexts()
  const { voice, client } = useConsole()
  const leadOn = useWayOn()
  const { open, send } = useSaw(connection.change)
  const mayChange = connection.from === 'page' && servers.canSave && maySee({ needs: 'mcp_servers.save' }, area.roles)
  const mayLook = maySee({ needs: 'mcp_servers.look_again' }, area.roles)
  /** The change that the form began with, or that it has made itself. */
  const [seen, setSeen] = useState(connection.change)
  const [waits, setWaits] = useState(false)
  const [round, setRound] = useState(0)
  const { allow } = connection
  const isEmpty = allow !== null && allow.tools.length + allow.texts.length + allow.prompts.length === 0
  const isNewer = connection.change !== null && connection.change !== seen
  const called = servers.servers.find(({ id }) => id === connection.server)
  const list = serversPath(area.id)
  return (
    <>
      <div className="-mt-2 mb-6 max-w-6xl space-y-3 sm:-mt-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p dir="ltr" className="font-medium wrap-anywhere">
              {visible(connection.address)}
            </p>
            {called && (
              <p className="text-label text-secondary">
                {called.name}:{' '}
                <a href={called.docs} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                  {t('mcp.docs')}
                </a>
              </p>
            )}
            <Marks {...connection} />
          </div>
          {mayChange && (
            <ReasonDialog
              label={t('mcp.remove')}
              confirmLook="danger"
              title={t('mcp.remove.title', { name: visible(connection.name) })}
              confirm={t('mcp.remove')}
              reasonLabel={t('changes.reason')}
              onOpen={open}
              send={(reason) => {
                onLeave(true)
                return send((replaces) => client('settings.back', { params: { area: area.id, name: `connections.${connection.name}` }, body: { to: 0, replaces, reason } })).catch((error: unknown) => {
                  if (error instanceof ApiError) onLeave(false)
                  throw error
                })
              }}
              failed={(failure) => <Refused failure={failure} />}
              refresh={() => void known.refresh()}
              at={known.at}
              said={() => t('mcp.removed', { name: visible(connection.name) })}
              onDone={() => {
                leadOn(list)
                void known.refresh()
              }}
            >
              <OpenPage page={LOSING} area={area.id} name={connection.name} kind="mcp" />
              <p className="text-label">{t('mcp.remove.more')}</p>
            </ReasonDialog>
          )}
        </div>
        {waits && (
          <Notice title={t('changes.said.waits')}>
            <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
              {t('mcp.changes')}
            </Link>
          </Notice>
        )}
        {isNewer && (
          <div role="alert">
            <Notice kind="bad" title={t('mcp.newer')}>
              <Button
                className="mt-2"
                onClick={() => {
                  setSeen(connection.change)
                  setRound(round + 1)
                  voice.say(t('mcp.newer.shown'))
                }}
              >
                {t('mcp.newer.show')}
              </Button>
            </Notice>
          </div>
        )}
        {connection.from === 'file' && <p className="text-label text-secondary">{t('mcp.ofFile')}</p>}
        {mayChange && isEmpty && !connection.needsSecret && <Notice>{t('mcp.nothingOpen')}</Notice>}
        {mayChange && allow === null && <Notice title={t('mcp.allowed.all')}>{t('mcp.allowed.all.change')}</Notice>}
        {mayChange && connection.needsSecret && <Notice kind="bad" title={t('mcp.problem.noSecret')}>{t('mcp.needsSecret.more')}</Notice>}
      </div>
      {mayLook ? (
        <ServerForm
          key={round}
          area={area}
          known={known}
          servers={servers}
          connection={connection}
          mayChange={mayChange}
          onSaved={({ state, number }) => {
            setWaits(state === 'waits')
            if (number !== null) setSeen(number)
          }}
        />
      ) : (
        <Allowed connection={connection} />
      )}
    </>
  )
}

/** For whoever looks after the area and does not ask the server: what is open. */
function Allowed({ connection: { way, allow, passOn } }: { connection: Connection }) {
  const { t } = useTexts()
  const lists = allow && ([['mcp.tools', allow.tools], ['mcp.kind.texts', allow.texts], ['mcp.kind.prompts', allow.prompts], ['mcp.headers', passOn]] as const)
  return (
    <section aria-labelledby="mcp-allowed" className="max-w-3xl rounded-lg border bg-paper p-4">
      <h2 id="mcp-allowed" className="mb-2 text-label-lg font-semibold">
        {t('mcp.allowed')}
      </h2>
      <dl className="space-y-3 text-label-sm">
        <div>
          <dt className="text-label text-secondary">{t('mcp.signIn')}</dt>
          <dd>{t(`mcp.way.${way}`)}</dd>
        </div>
        {lists === null && <dd>{t('mcp.allowed.all')}</dd>}
        {lists?.map(([title, names]) => (
          <div key={title}>
            <dt className="text-label text-secondary">{t(title)}</dt>
            <dd className="wrap-anywhere">{names.length === 0 ? t('mcp.nothingThere') : names.map(visible).join(', ')}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
