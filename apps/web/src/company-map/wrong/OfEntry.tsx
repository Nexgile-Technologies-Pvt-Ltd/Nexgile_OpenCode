import { useMemo } from 'react'
import type { MapWrongChange } from '@nexgile/platform-client'
import { useAnswer } from '../../cloud/use-answer'
import { changeLines, type ChangeLine, withSide } from '../../studio/ontology/entry-changes'
import { entryName, kindWord } from '../../studio/ontology/entry-name'
import { useMapText } from '../../studio/ontology/map-text'
import { Changes } from '../../studio/ontology/parts'
import type { WrongClient } from './SomebodySaid'

/** What would be different, in words and as it is written. The words need all of the entry, which is read for them; what is written stands there without it. */
export default function OfEntry({ client, orgId, entry: { kind, id, title, changes } }: { client: WrongClient; orgId: string; entry: MapWrongChange['entries'][number] }) {
  const t = useMapText()
  const { value } = useAnswer(`${orgId} ${kind}/${id} ${JSON.stringify(changes)}`, (signal) => client.call('companyMap.get', { params: { orgId, kind, entryId: id } }, { signal }))
  const said = useMemo(() => {
    if (!value) return []
    const lines = changeLines(t, kind, withSide(value.content, changes, 'before'), withSide(value.content, changes, 'after'))
    // before and after stand below as they are written
    return lines.flatMap((line) => (line.form === 'sentence' ? [{ ...line, inside: [], sentence: { pieces: line.sentence.pieces, below: null } }] : []))
  }, [t, value, kind, changes])
  const written = useMemo(() => linesOf(t, { kind, changes }), [t, kind, changes])
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-wrong-entry-changes={`${kind}/${id}`}>
      <p dir="auto" className="font-medium wrap-anywhere">{t('companyMap.versions.entry', { kind: kindWord(t, kind), name: entryName({ id, title }) })}</p>
      {said.length > 0 && <Changes lines={said} />}
      <div className="min-w-0 rounded-md border border-border bg-background px-3 py-2"><Changes lines={written} /></div>
    </div>
  )
}
/** Both sides out of what changes alone. */
function linesOf(t: ReturnType<typeof useMapText>, { kind, changes }: Pick<MapWrongChange['entries'][number], 'kind' | 'changes'>): ChangeLine[] {
  const side = (which: 'before' | 'after') => {
    const content: Record<string, unknown> = {}
    for (const { path, [which]: value } of changes) {
      let group = content
      for (const name of path.slice(0, -1)) group = (group[name] ??= {}) as Record<string, unknown>
      const last = path.at(-1)
      if (last !== undefined && value !== undefined) group[last] = value
    }
    return content
  }
  return changeLines(t, kind, side('before'), side('after'))
}
