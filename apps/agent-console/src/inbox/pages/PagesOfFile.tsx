/** The pages of a scan or a photo behind an action: whoever decides sees where the values stand with which it would be done. */
import { nameOf } from '@nexgile/agent-spec/values'
import { useMemo, useState } from 'react'
import { type Level, PageViewer } from '../../files/PageViewer.tsx'
import { valuesIn } from '../../files/recognised.ts'
import { useTexts } from '../../state/console.tsx'
import type { DoneWith } from './FilesBehind.tsx'

export function PagesOfFile({ area, file, action: { input, inputFields }, level }: { area: string; file: { id: string; name: string }; action: DoneWith; level?: Level }) {
  const { t } = useTexts()
  const [page, setPage] = useState(1)
  const values = useMemo(() => valuesIn(input, (way) => nameOf(way, inputFields)), [input, inputFields])
  return <PageViewer area={area} file={file} values={values} title={t('paper.places.ofAction')} page={page} goTo={setPage} level={level} />
}
