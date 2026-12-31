/** `areas/<area>/models/add`: somebody chooses who makes the models, and nothing but a key is missing (BLD-1, #2200, docs/agents/models.md). */
import { isMaker, type MakerId, makerOf } from '@nexgile/agent-spec/model-makers'
import { useRef } from 'react'
import type { AreaOfMe, ConsolePageProps } from '../../pages/index.ts'
import { maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import type { ModelsOfArea } from '../draft.ts'
import { bringProvider } from '../kept.ts'
import { AddProvider } from '../pages/AddProvider.tsx'
import { MakerForm, pathOf } from './MakerForm.tsx'
import { CARDS, isForbidden, type MakerCard, namesOf } from './makers.ts'

export const ToModels = ({ area }: { area: string }) => {
  const { t } = useTexts()
  return (
    <p className="mb-3">
      <Link to={areaPath(area, 'models')} className="text-label underline underline-offset-2">
        {t('models.makers.back')}
      </Link>
    </p>
  )
}

export function AddMaker({ area, me }: ConsolePageProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const known = useAnswer('models.list', { params: { area: area.id } })
  const isTurned = useRef(false)
  const asked = address.query().get('maker')
  const maker = isMaker(asked) ? asked : null
  const { data } = known
  const mayAdd = maySee({ needs: 'models.save_connection' }, area.roles)
  return (
    <Page title={t('models.provider.add')} open={maker && makerOf(maker).name} known={known} above={<ToModels area={area.id} />}>
      {data && (!mayAdd || !data.canAdd) && <p className="max-w-3xl rounded-lg border bg-paper px-4 py-6 text-secondary">{t(mayAdd ? 'models.makers.onlyFile' : 'models.makers.onlyAdministrators')}</p>}
      {data && mayAdd && data.canAdd && (
        <>
          <p className="-mt-2 mb-4 text-secondary sm:-mt-5">{t('models.makers.what')}</p>
          <Cards chosen={maker} rules={data.rules} choose={(one) => address.go(pathOf(area.id, one), { replace: true })} />
          <Others area={area} me={me.id} known={known} />
          {maker && <MakerForm key={maker} area={area} me={me.id} maker={maker} known={known} isTurned={isTurned} />}
        </>
      )}
    </Page>
  )
}

function Cards({ chosen, rules, choose }: { chosen: MakerId | null; rules: ModelsOfArea['rules']; choose(maker: MakerId): void }) {
  const { t } = useTexts()
  return (
    <ul aria-label={t('models.makers.cards')} className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3 xl:grid-cols-4">
      {CARDS.map((card) => (
        <li key={card.makers[0]} className="min-w-0">
          <OneCard card={card} isChosen={chosen !== null && card.makers.includes(chosen)} isClosed={card.makers.every((one) => isForbidden(rules, one))} choose={choose} />
        </li>
      ))}
    </ul>
  )
}

function OneCard({ card: { makers, how }, isChosen, isClosed, choose }: { card: MakerCard; isChosen: boolean; isClosed: boolean; choose(maker: MakerId): void }) {
  const { t } = useTexts()
  return (
    <button
      type="button"
      aria-pressed={isChosen}
      className={`flex size-full min-h-16 items-center gap-3 rounded-lg border px-4 py-3 text-start hover:bg-fill-hover ${isChosen ? 'border-accent bg-accent-tint' : 'bg-paper'}`}
      onClick={() => {
        if (!isChosen) choose(makers[0])
      }}
    >
      <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-fill-selected font-semibold">
        {makerOf(makers[0]).sign}
      </span>
      <span className="min-w-0">
        <span className="block font-semibold wrap-anywhere">{namesOf(makers)}</span>
        {isClosed ? <Pill tone="bad">{t('models.makers.closed')}</Pill> : <span className="block text-label text-secondary">{t(how)}</span>}
      </span>
    </button>
  )
}

/** The clouds and the servers of one's own have a form of their own: more than a key is missing there. */
function Others({ area, me, known }: { area: AreaOfMe; me: string; known: Shown<ModelsOfArea> }) {
  const { t } = useTexts()
  const { address } = useConsole()
  return (
    <div className="my-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-label">
      <span className="text-secondary">{t('models.makers.others.what')}</span>
      <AddProvider
        area={area}
        me={me}
        known={known}
        onAdded={(name, model) => {
          bringProvider(area.id, { name, model })
          address.go(areaPath(area.id, 'models'))
        }}
      />
    </div>
  )
}
