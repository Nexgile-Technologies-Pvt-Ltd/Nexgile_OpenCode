/** How a hole that an attack test shows is known again (SCN-6): one weakness at one place of the app is one hole, whatever value it was tried with. */
import type { AttackTestCheck } from '@nexgile/platform-client'
import { weaknessKind } from '@nexgile/shared/security-scan/weakness-kinds'

type Shown = { checkKind: AttackTestCheck; title: string }
type Asked = { method: string; host: string; path: string }

/** `/api/orders/o2` and `/api/orders/o3` are one place: what holds a number is a value, and of a query only the names count. */
function placeIn(path: string): string {
  const [way = '/', query = ''] = path.split('#')[0]!.split(/\?(.*)/s)
  const names = [...new Set([...new URLSearchParams(query).keys()])].sort()
  return way.split('/').map((part) => (/\d/.test(part) ? '*' : part)).join('/') + (names.length > 0 ? `?${names.join('&')}` : '')
}

/** How a hole is known again, in this run and in the next one: the kind of weakness at one place of the app. */
export const holeKey = (hole: Shown, asked: Asked): string => [weaknessKind({ title: hole.title }), hole.checkKind, asked.host.toLowerCase(), asked.method.toUpperCase(), placeIn(asked.path)].join(' ')
