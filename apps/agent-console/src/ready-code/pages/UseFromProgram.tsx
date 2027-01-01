/**
 * "Use it from a program" (TLK-3, docs/agents/ready-code.md): ready code for the agent or the workflow that is open, with its real address, its names and values
 * that fit its fields, in cURL and four languages. Beside it a key that can do this one thing, a try as the person themselves, and the settings for a program of
 * another platform. The code is made here, from what the Runtime says about the active release, so it is as new as the last answer.
 */
import { useId, useState } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import type { CodeOf } from '../place.ts'

const READY = { path: 'ready-code/example', load: async () => (await withLateTexts(import('./Ready.tsx'), 'readyCode')).Ready }

export interface UseFromProgramProps {
  area: AreaOfMe
  me: { id: string; name: string }
  of: CodeOf
  /** The start from which somebody came: the example names it, where the workflow has several. */
  trigger?: string | null
  /** Its own address. */
  here: string
  /** The way back to the page from which somebody came. The words are the name of the agent or the workflow when there are none. */
  back: { to: string; words?: string }
}

export function UseFromProgram({ area, me, of, trigger = null, here, back }: UseFromProgramProps) {
  const { address, texts: { t } } = useConsole()
  const id = useId()
  const known = useAnswer('ready_code.get', { params: { area: area.id }, query: { kind: of.kind, package: of.package, name: of.name } })
  // what somebody has typed stays, also when the Runtime does not answer meanwhile
  const [agent, setAgent] = useState(known.data)
  if (known.data && known.data !== agent) setAgent(known.data)
  // people talk with only some agents. Of another one, the code is that of a workflow in which it works
  const works = agent?.kind === 'agent' && !agent.hasChat ? agent.workflows : []
  const workflow = works.find(({ name }) => name === address.query().get('workflow')) ?? works[0]
  const choose = (name: string): void => {
    const query = address.query()
    query.set('workflow', name)
    address.go(`${here}?${query.toString()}`, { replace: true })
  }
  return (
    <Page
      title={t('readyCode.title')} open={agent ? visible(agent.title) : null} known={{ ...known, data: agent, error: agent ? null : known.error }}
      above={
        <p className="mb-3">
          <Link to={back.to} className="inline-flex min-h-6 items-center gap-1.5 text-label text-secondary underline-offset-2 hover:underline pointer-coarse:min-h-11">
            <span aria-hidden>←</span> <span className="wrap-anywhere">{back.words ?? (agent ? visible(agent.title) : t('readyCode.back'))}</span>
          </Link>
        </p>
      }
    >
      {agent && (
        <>
          <p className="-mt-2 mb-4 max-w-4xl text-secondary wrap-anywhere sm:-mt-5">
            {t(`readyCode.what.${agent.kind}`, { title: visible(agent.title), area: visible(area.name) })} {t('readyCode.version', { version: agent.version, package: visible(agent.packageTitle) })}
          </p>
          {workflow && (
            <div className="mb-4 max-w-3xl space-y-2">
              <p className="text-label">{t('readyCode.noChat')}</p>
              <div className="flex flex-wrap items-center gap-2 text-label">
                <label htmlFor={id}>{t('readyCode.workflow')}</label>
                <select id={id} value={workflow.name} onChange={(event) => choose(event.target.value)} className={`${FIELD} sm:w-auto sm:max-w-md`}>
                  {works.map((one) => <option key={one.name} value={one.name}>{visible(one.title)}</option>)}
                </select>
              </div>
            </div>
          )}
          {workflow ? <OfWorkflow key={workflow.name} area={area} me={me} of={{ kind: 'workflow', package: of.package, name: workflow.name }} here={here} /> : <OpenPage page={READY} area={area} me={me} found={agent} trigger={trigger} refresh={known.refresh} at={known.at} here={here} />}
        </>
      )}
    </Page>
  )
}

function OfWorkflow({ area, me, of, here }: Pick<UseFromProgramProps, 'area' | 'me' | 'of' | 'here'>) {
  const known = useAnswer('ready_code.get', { params: { area: area.id }, query: { kind: of.kind, package: of.package, name: of.name } })
  return <KnownPart known={known}>{known.data && <OpenPage page={READY} area={area} me={me} found={known.data} trigger={null} refresh={known.refresh} at={known.at} here={here} />}</KnownPart>
}
