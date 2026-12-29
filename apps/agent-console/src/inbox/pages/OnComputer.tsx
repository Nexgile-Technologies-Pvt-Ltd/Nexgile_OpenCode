/** What an agent wants to press on its computer (SBX-4): the page as it is, with a mark at it, and what stands in the form that would be sent. */
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Frame, Shot, WouldPress } from '../../runs/pages/ComputerScreen.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'
import { Section } from './parts.tsx'

/** As the Runtime writes it down for the approval, `computers/desk.ts`. */
interface Asked {
  for: 'send' | 'buy' | 'delete' | 'terms'
  on: string
  fields: Array<{ name: string; value: string }>
  to: string | null
  says: string[]
  address: string
}

export interface OnComputerProps {
  area: string
  view: Approval
}

export function OnComputer({ area, view: { computer, input, run } }: OnComputerProps) {
  const { t } = useTexts()
  const asked = input as unknown as Asked
  const picture = computer?.picture ?? null
  return (
    <Section title={t('computers.asks', { on: t('runs.quoted', { text: visible(asked.on) }) })}>
      <div className="text-label">
        <p>{t(`computers.asks.${asked.for}`)}</p>
        <WouldPress fields={asked.fields} says={asked.says} to={asked.to} />
      </div>
      <Frame title={t('computers.shown')} address={asked.address}>
        {picture === null ? (
          <p className="rounded-b-md bg-paper px-4 py-8 text-center text-label text-secondary">{t('computers.noPicture')}</p>
        ) : (
          <div className="relative bg-white">
            <Shot picture={picture} area={area} run={run.id} name={t('computers.asks.picture', { on: t('runs.quoted', { text: visible(asked.on) }) })} />
          </div>
        )}
      </Frame>
      {picture !== null && picture.covered > 0 && <p className="mt-2 text-label text-secondary">{t('computers.covered', { count: picture.covered })}</p>}
      {run.mayOpen && (
        <p className="mt-2 text-label">
          <Link to={areaPath(area, 'runs', run.id, 'computer')} className="font-medium underline underline-offset-2">{t('computers.asks.watch')}</Link>
        </p>
      )}
    </Section>
  )
}
