/**
 * DGN-2: parts whose code is gone (docs/specs/recovery-runs.md#the-pages-of-the-design). The page of a part that somebody took out of the code goes on
 * saying how it works, and nobody who reads it can know. When a long run draws the map, the design of every part and piece that names places in the code,
 * none of which is there any more, gets one suggestion at its beginning that says so; the run names these pages to the person, who takes one away
 * (it can be restored) or keeps it. Nothing is changed or deleted here.
 *
 * It is certain or it is not said: every place is in a repository that was read for this person just now, no part that was found has the page, and the
 * page names a place at all. What was refused once is not suggested again.
 */
import { N } from '@nexgile/spec-editor/nodes'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { ApiError } from '../../http/errors.ts'
import type { FoundPart } from '../design-map/from-code/find.ts'
import { boxesOfParts, FROM_CODE, type FromCodeEnv, type SystemNow } from '../design-map/from-code/propose.ts'
import { readPlaces } from '../design-map/from-code/read-parts.ts'
import { freeSuggestionId } from '../made-suggestion-ids.ts'
import { createBlockSuggestion } from '../suggestions.ts'
import { projectWritingStandard } from '../templates.ts'

/** A page about a part whose code is gone, and the places that it named. */
export interface GonePart {
  id: string
  name: string | null
  title: string
}
export const GONE_PARTS = 50
const PLACES_SAID = 5

const TEXTS: Record<SpecLanguage, { gone: string; places: (places: string, day: string, commits: string) => string; note: string }> = {
  en: {
    gone: 'The code of this part is gone.',
    places: (places, day, commits) => `None of the places that this page names is on the default branch any more: ${places} (looked at on ${day}, ${commits}). What the page says holds for the time before. Take the page away when nobody needs it any more.`,
    note: 'From the code: every place that this page names is gone from the default branch.',
  },
  de: {
    gone: 'Den Code dieses Teils gibt es nicht mehr.',
    places: (places, day, commits) => `Keine der Stellen, die diese Seite nennt, ist noch im Standard-Branch: ${places} (nachgesehen am ${day}, ${commits}). Was die Seite sagt, gilt für die Zeit davor. Entferne die Seite, wenn niemand sie mehr braucht.`,
    note: 'Aus dem Code: Keine Stelle, die diese Seite nennt, ist noch im Standard-Branch.',
  },
  fr: {
    gone: "Le code de cette partie n'existe plus.",
    places: (places, day, commits) => `Aucun des endroits que cette page nomme n'est encore sur la branche par défaut : ${places} (vérifié le ${day}, ${commits}). Ce que dit la page vaut pour le temps d'avant. Retirez la page quand plus personne n'en a besoin.`,
    note: "D'après le code : aucun endroit que cette page nomme n'est encore sur la branche par défaut.",
  },
}

/** The sentence that a page begins with, in the project's language. Pure. */
export function goneText(language: SpecLanguage, places: readonly string[], at: Date, commits: ReadonlyArray<{ repository: string; commit: string }>): { first: string; markdown: string; note: string } {
  const texts = TEXTS[language]
  const day = new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(at)
  const more = places.length > PLACES_SAID ? ` +${places.length - PLACES_SAID}` : ''
  const named = `${places.slice(0, PLACES_SAID).map((p) => `\`${p}\``).join(', ')}${more}`
  return { first: texts.gone, markdown: `**${texts.gone}** ${texts.places(named, day, commits.map((c) => `${c.repository} \`${c.commit.slice(0, 10)}\``).join(', '))}`, note: texts.note }
}

/** The pages of parts whose code is gone. */
async function findGone(env: FromCodeEnv, orgId: string, seen: SystemNow, parts: readonly FoundPart[]) {
  const found = new Set(boxesOfParts(parts, seen.map).values())
  const unread = new Set(seen.notRead.map((r) => r.repository.fullName.toLowerCase()))
  const readable = seen.mayOpen.filter((r) => !unread.has(r.fullName.toLowerCase()))
  const asked = seen.map.boxes.flatMap((box) => {
    const { own } = box
    if (!own || own.spec !== null || (own.scope !== 'service' && own.scope !== 'module') || found.has(box) || box.code.length === 0) return []
    const places = box.code.flatMap((c) => {
      const repository = c.repository ?? own.repository
      return repository === null ? [] : [{ repository, path: c.path }]
    })
    // one place that nobody can look at leaves it open
    const isRead = places.length === box.code.length && places.every((p) => p.path !== '' && readable.some((r) => r.fullName.toLowerCase() === p.repository.toLowerCase()))
    return isRead ? [{ own, places }] : []
  })
  if (asked.length === 0) return []
  const all = asked.flatMap((a) => a.places)
  const there = await readPlaces(env, orgId, readable, [], all)
  return asked.slice(0, GONE_PARTS).flatMap(({ own, places }) => {
    const commits = new Map(places.map((p) => [p.repository.toLowerCase(), { repository: p.repository, commit: there.commitOf(p.repository) }]))
    if (places.some((p) => there.has(p)) || commits.values().some((c) => c.commit === null)) return []
    return [{ own, places: [...new Set(places.map((p) => (readable.length > 1 ? `${p.repository}//${p.path}` : p.path)))], commits: [...commits.values()].map((c) => ({ repository: c.repository, commit: c.commit! })) }]
  })
}

/** Suggests on each page about a part whose code is gone that it is, and answers these pages. */
export async function sayWhatIsGone(env: FromCodeEnv, actor: { userId: string } & typeof FROM_CODE, at: { orgId: string; projectId: string; now: Date }, seen: SystemNow, parts: readonly FoundPart[]): Promise<GonePart[]> {
  const gone = await findGone(env, at.orgId, seen, parts)
  if (gone.length === 0) return []
  const { language } = await env.db.withOrg(at.orgId, (tx) => projectWritingStandard(tx, at.projectId), { name: 'specs.recovery.gone_language' })
  for (const { own, places, commits } of gone) {
    const text = goneText(language, places, at.now, commits)
    const id = await freeSuggestionId(env.db, { orgId: at.orgId, userId: actor.userId }, ['design-page:gone', own.id, places])
    if (typeof id === 'string') continue
    const notMade = (error: string) => env.logger.info('A page of a part that is gone got no suggestion', { event: 'specs.recovery.gone_not_suggested', document_id: own.id, error })
    try {
      const made = await createBlockSuggestion(env.suggestions, actor, at.orgId, own.id, {
        id: id.id,
        note: text.note,
        place: (doc) => {
          // somebody accepted it, or wrote it down in these words
          if (Object.values(TEXTS).some((t) => doc.textContent.includes(t.gone))) return null
          // below the settings of the page and its title
          let from = 0
          for (const [i, type] of [N.frontMatter, N.heading].entries()) {
            const node = doc.maybeChild(from === 0 ? 0 : i)
            if (node?.type.name === type) from += node.nodeSize
          }
          return { from, to: from, markdown: text.markdown }
        },
      })
      if ('skipped' in made) notMade(made.skipped)
    } catch (err) {
      // a page that is locked, or that this person may not suggest in: the run names it all the same
      if (!(err instanceof ApiError) || err.status >= 500) throw err
      notMade(err.code)
    }
  }
  return gone.map(({ own }) => ({ id: own.id, name: own.name, title: own.title }))
}
