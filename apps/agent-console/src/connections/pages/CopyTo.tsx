/** The other areas to which this person can copy a connection, such as from the area for tests to the one that works with real cases. The secret stays here. */
import { useId } from 'react'
import { mayConnect } from '../../http-services/address.ts'
import { type AreaOfMe, type Feature, isHere } from '../../pages/index.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { nameInList } from '../../ui/ForTests.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { addPath } from '../address.ts'

/** The switch that an area needs before pages save a connection of this kind there. */
const switchOf = (kind: string): Feature => (kind === 'a2a' || kind === 'mcp' ? kind : kind === 'document_system' ? 'knowledge' : 'connections')

export function CopyTo({ area, name, kind }: { area: AreaOfMe; name: string; kind: string }) {
  const { t } = useTexts()
  const id = useId()
  const me = useAnswer('me.get', undefined)
  const others = (me.data?.areas ?? []).filter((one) => one.id !== area.id && mayConnect(one) && isHere({ feature: 'connections' }, one) && isHere({ feature: switchOf(kind) }, one))
  if (others.length === 0) return null
  return (
    <section aria-labelledby={id} className="space-y-2 pt-2">
      <h2 id={id} className="text-title">
        {t('connect.copy')}
      </h2>
      <p className="max-w-prose text-label text-secondary">{t('connect.copy.about')}</p>
      <div className="flex flex-wrap gap-3">
        {others.map((one) => (
          <LinkButton key={one.id} to={addPath(one.id, { from: `${area.id}/${name}` })}>
            {t('connect.copy.to', { area: visible(nameInList(t, one)) })}
          </LinkButton>
        ))}
      </div>
    </section>
  )
}
