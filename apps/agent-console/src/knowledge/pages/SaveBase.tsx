/** A knowledge base as a file, to take it to another area or to keep it: what would be in it, what stays out, and the file itself, or several of them when it is too large for one. */
import { useState } from 'react'
import { addressOf } from '../../api/client.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { ButtonLink } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { sizeOf } from '../../ui/size.ts'
import type { OneBase } from '../words.ts'

const OUT = { hidden: 'bases.saved.save.hidden', fromSources: 'bases.saved.save.sources', fromCases: 'bases.saved.save.cases', lost: 'bases.saved.save.lost' } as const

export function SaveBase({ area, base }: { area: string; base: OneBase }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const params = { area, base: base.id }
  const known = useAnswer('knowledge_bases.whole', { params })
  const [taken, setTaken] = useState<ReadonlySet<number>>(new Set())
  const { data } = known
  const out = data ? (Object.keys(OUT) as Array<keyof typeof OUT>).filter((why) => data[why] > 0) : []
  return (
    <KnownPart known={known} isSecond>
      {data && (
        <div className="space-y-3 text-label">
          <p className="max-w-prose">{t('bases.saved.save.about')}</p>
          {data.documents === 0 ? <p className="font-medium">{t('bases.saved.save.none')}</p> : <p className="font-medium">{t('bases.saved.save.count', { count: data.documents, size: sizeOf(language, data.bytes) })}</p>}
          {out.length > 0 && (
            <ul className="max-w-prose list-disc ps-5">
              {out.map((why) => (
                <li key={why}>{t(OUT[why], { count: data[why] })}</li>
              ))}
            </ul>
          )}
          {data.parts.length > 1 && <p className="max-w-prose">{t('bases.saved.save.parts')}</p>}
          <div className="flex flex-wrap gap-2">
            {data.parts.map(({ after, to, documents, bytes }, index) => (
              <ButtonLink
                key={to ?? ''} look={data.parts.length === 1 ? 'main' : 'usual'} download onClick={() => setTaken(new Set([...taken, index]))}
                href={address.base + addressOf('knowledge_bases.whole_file', params, { version: data.version, ...(after !== null && { after }), ...(to !== null && { to }) })}
              >
                {data.parts.length === 1 ? t('bases.saved.save.go') : t('bases.saved.save.part', { number: index + 1, all: data.parts.length, size: sizeOf(language, bytes), count: documents })}
              </ButtonLink>
            ))}
          </div>
          {taken.size > 0 && <Notice>{t('bases.saved.save.secret')}</Notice>}
        </div>
      )}
    </KnownPart>
  )
}
