/** `connections/a2a/<name>`: one agent of another platform that is saved. Administrators change it here; everybody else sees what holds, and what its card says now. */
import { type ReactNode, useEffect, useState } from 'react'
import { useWithChanges } from '../../connections/pages/ChangesStrip.tsx'
import { SecretTimes } from '../../connections/pages/SecretTimes.tsx'
import { ReadPage, SavedPage, Shown } from '../../http-services/pages/SavedPage.tsx'
import { CertificateLine } from '../../http-services/pages/Secret.tsx'
import { SettingsShown } from '../../http-services/pages/Settings.tsx'
import type { Held } from '../../http-services/pages/use-edit.tsx'
import { type AreaOfMe, type ConsolePageProps, maySee } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { type Shown as Asked, useAnswer, useTexts } from '../../state/console.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { agentsPath } from '../address.ts'
import { useLook } from '../use-look.ts'
import { type Agents, formOfAgents, hiddenOf, problemWords, skillsOf } from '../words.ts'
import { AgentCard, Asking, SkillList, Unreadable } from './AgentCard.tsx'
import type { AgentFormProps } from './AgentForm.tsx'
import { FOR_PACKAGE } from './for-package.ts'

/** Beside the page, which comes with what the server says of the agent: together they are more than a start may load. */
const FORM = { path: 'connections/a2a/form', load: async () => (await import('./AgentForm.tsx')).AgentForm }
type Props = Pick<ConsolePageProps, 'area' | 'me'> & { name: string; all: Asked<Agents>; above: ReactNode }

export function SavedAgent({ area, me, name, all, above }: Props) {
  const { t } = useTexts()
  const known = useWithChanges(area.id, name, useAnswer('other_agents.get', { params: { area: area.id, connection: name } }))
  return (
    <SavedPage area={area} me={me} name={name} known={known} above={above} about={t('connect.kind.a2a')} list={agentsPath(area.id)}>
      {(data, now) =>
        data.from === 'page' ? (
          <KnownPart known={all} isSecond>
            {all.data && (
              <OpenPage<AgentFormProps> page={FORM} {...now} form={formOfAgents(all.data)} hosts={all.data.hosts} held={data}>
                <CertificateLine {...data} />
                {data.certificate === null && data.secret === 'kept' && <SecretTimes area={area} name={name} times={data} part={null} timeZone={data.timeZone} mayChange at={known.at} refresh={known.refresh} />}
              </OpenPage>
            )}
          </KnownPart>
        ) : (
          <WhatHolds area={area} name={name} data={data} now={now} />
        )
      }
    </SavedPage>
  )
}

export function ReadAgent({ area, me, name, above }: Props) {
  const { t } = useTexts()
  const known = useAnswer('other_agents.get', { params: { area: area.id, connection: name } })
  return (
    <ReadPage area={area} me={me} name={name} known={known} above={above} about={t('connect.kind.a2a')}>
      {(data) => <WhatHolds area={area} name={name} data={data} now={null} />}
    </ReadPage>
  )
}

function WhatHolds({ area, name, data, now }: { area: AreaOfMe; name: string; data: Held; now: Parameters<typeof Shown>[0]['now'] }) {
  const { t } = useTexts()
  const { skills: _, hide: __, ...settings } = data.settings
  const hidden = hiddenOf(data.settings)
  const mayLook = maySee({ needs: 'other_agents.look_again' }, area.roles)
  return (
    <Shown area={area} name={name} data={data} now={now}>
      {mayLook ? <CardNow area={area.id} name={name} data={data} /> : <div className="rounded-lg border bg-paper p-4"><SkillList card={null} chosen={skillsOf(data.settings)} /></div>}
      <section className="rounded-lg border bg-paper p-4" aria-labelledby="told">
        <h2 id="told" className="mb-3 text-title">
          {t('a2a.told')}
        </h2>
        {hidden.length === 0 ? (
          <p>{t('a2a.told.same')}</p>
        ) : (
          <>
            <p>{t('a2a.told.hidden')}</p>
            <ul className="mt-1 list-disc ps-5">
              {hidden.map((one) => (
                <li key={one}>{t(`content.kind.${one as 'name'}`)}</li>
              ))}
            </ul>
          </>
        )}
      </section>
      <SettingsShown held={{ settings, test: data.test }} />
    </Shown>
  )
}

/** Whoever builds a package needs what the card says, and the file for one of its skills. */
function CardNow({ area, name, data }: { area: string; name: string; data: Held }) {
  const { t } = useTexts()
  const { look: { isAsking, seen, failed }, lookAgain } = useLook(area)
  const [forWhat, setForWhat] = useState<string | null>(null)
  const [url, chosen] = [String(data.settings.url), skillsOf(data.settings)]
  useEffect(() => void lookAgain(name, url), [name, url, data.change])
  const { card = null, problem = null } = seen?.looked ?? {}
  return (
    <>
      {isAsking && card === null && <Asking />}
      {failed && <Unreadable title={t('a2a.look.lost')} message={failed.error?.message ?? ''} />}
      {problem && <Unreadable title={t(problemWords(problem.code))} message={problem.message} />}
      {card ? <AgentCard card={card} chosen={chosen} onPackage={setForWhat} /> : <div className="rounded-lg border bg-paper p-4"><SkillList card={null} chosen={chosen} /></div>}
      {forWhat !== null && <OpenPage page={FOR_PACKAGE} area={area} connection={name} skill={forWhat} close={() => setForWhat(null)} />}
    </>
  )
}
