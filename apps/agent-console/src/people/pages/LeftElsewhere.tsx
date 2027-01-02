/**
 * After "Has left": the other areas of this Runtime in which the person still has a role. The button takes the roles of one area, so an
 * administrator of several would else have to think of each. Only areas that the reader looks after are named (FIN-3).
 */
import { useEffect, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import { pathToPerson } from '../asked.ts'

type Person = Pick<Answer<'people.list'>['people'][number], 'id' | 'name' | 'shownName' | 'email'>
/** Some look after hundreds of areas: everything else on the page is still answered meanwhile. */
const ASKED_AT_ONCE = 6

interface Elsewhere {
  id: string
  name: string
  /** Null: the area did not answer. */
  hasRole: boolean | null
}

export function LeftElsewhere({ area, person }: { area: string; person: Person }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { data: me } = useAnswer('me.get', undefined)
  const [found, setFound] = useState<Elsewhere[]>([])
  const mine = me?.areas.filter(({ id, roles }) => id !== area && roles.includes('administrator')) ?? []
  const asked = JSON.stringify(mine.map(({ id, name }) => [id, name]))
  const search = person.email ?? person.name
  useEffect(() => {
    let isOver = false
    const look = async ([id, name]: [string, string]): Promise<Elsewhere> => {
      try {
        return { id, name, hasRole: (await client('people.list', { params: { area: id }, query: { search } })).people.some((one) => one.id === person.id) }
      } catch {
        return { id, name, hasRole: null }
      }
    }
    const all = (JSON.parse(asked) as Array<[string, string]>).map((of) => ({ of, said: null as Elsewhere | null }))
    const waiting = [...all]
    const next = async (): Promise<void> => {
      for (let one = waiting.shift(); one && !isOver; one = waiting.shift()) one.said = await look(one.of)
    }
    void Promise.all(Array.from({ length: ASKED_AT_ONCE }, next)).then(() => !isOver && setFound(all.flatMap(({ said }) => (said && said.hasRole !== false ? [said] : []))))
    return () => {
      isOver = true
    }
  }, [client, asked, search, person.id])
  return (
    <Said when={found.length} className="mb-3 empty:hidden">
      {found.length > 0 && (
        <Notice title={t('access.hasLeft.elsewhere', { name: visible(person.shownName) })}>
          <ul className="space-y-1">
            {found.map(({ id, name, hasRole }) => (
              <li key={id} className="break-words">
                <Link to={pathToPerson(id, search)} className="underline underline-offset-2">
                  {visible(name)}
                </Link>
                {hasRole === null && ` · ${t('access.hasLeft.elsewhere.unknown')}`}
              </li>
            ))}
          </ul>
        </Notice>
      )}
    </Said>
  )
}
