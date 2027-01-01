/** The facts that somebody has chosen, to take along (KNW-5): the picture as it is seen now, and the nodes and relations for another program. A file goes through the same rights as the page, and that somebody has taken it stands in the record. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useState } from 'react'
import { addressOf } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button, ButtonLink } from '../../ui/Button.tsx'
import { Menu } from '../../ui/Menu.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { saveFile } from '../../ui/save-text.ts'
import { dateIn, dayOf } from '../../ui/time.ts'
import { filterLine } from '../whole/filter-words.ts'
import type { OfWhole } from './WholeFacts.tsx'
import type { ShotRef } from './WholePicture.tsx'

const FORMATS = ['json', 'graphml'] as const

export function SaveWhole({ area, base, view, asked, query, shot }: OfWhole & { /** Null: no picture is shown. */ shot: ShotRef | null }) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const [hasFailed, setFailed] = useState(false)
  const params = { area: area.id, base: base.id }
  const savePicture = async (): Promise<void> => {
    const now = serverNow()
    const file = await shot?.current?.([`${visible(base.title)} · ${dateIn(language, now, base.timeZone)}`, filterLine(texts, view, asked.filter, dayOf(now, base.timeZone))])
    setFailed(!file)
    if (file) saveFile(`facts-${base.id}.png`, file)
  }
  return (
    <div className="space-y-2">
      <Menu label={t('bases.whole.save')} hasArrow className="w-72">
        {(close) => (
          <>
            {shot && (
              <Button className="justify-start border-transparent!" onClick={() => (void savePicture(), close())}>
                {t('bases.whole.save.picture')}
              </Button>
            )}
            {FORMATS.map((format) => (
              <ButtonLink key={format} href={address.base + addressOf('knowledge_facts.whole_file', params, { ...query, format })} download onClick={close} className="justify-start border-transparent!">
                {t(`bases.whole.save.${format}`)}
              </ButtonLink>
            ))}
            <p className="border-t border-subtle pt-2 text-label text-secondary">{t('bases.whole.save.about')}</p>
          </>
        )}
      </Menu>
      {hasFailed && (
        <div role="alert">
          <Notice kind="bad">{t('bases.whole.save.failed')}</Notice>
        </div>
      )}
    </div>
  )
}
