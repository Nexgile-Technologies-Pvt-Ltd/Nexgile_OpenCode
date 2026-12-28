/**
 * How a run's change was tried out, with its film (CWK-5): the player, and beside each line the button that shows it. On the page of the run
 * (`TriedOnPage`) it is above "Done when"; in the box of an item (`TriedInBox`) it stands with a short list of the lines.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CloudRun, CloudRunFilm } from '@nexgile/platform-client'
import { currentPath } from '../../../shell/router'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../../specs-errors'
import { Chapters, DoneWhen, type Watch } from './DoneWhen'
import { chaptersOf, withFilmPlace, type FilmPlace } from './film-model'
import { RunFilm, type FilmHandle, type RunFilmProps } from './RunFilm'
import { shownTry, type ShownTry } from './try-model'

/** The film with its pictures and what was done, read once: a film does not change after it came. */
function useRunFilm(client: SpecsClient, orgId: string, runId: string, filmId: string | null): { film: CloudRunFilm | null; problem: SpecsProblem | null; reload(): void } {
  const [film, setFilm] = useState<CloudRunFilm | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const wanted = useRef(filmId)
  useEffect(() => {
    wanted.current = filmId
    return () => { wanted.current = null }
  }, [filmId])
  const reload = useCallback(() => {
    if (!filmId) return
    client.call('specs.cloudRuns.film', { params: { orgId, runId, filmId } }).then(
      (read) => {
        if (wanted.current !== filmId) return
        setFilm(read)
        setProblem(null)
      },
      (error) => {
        if (wanted.current !== filmId) return
        const found = specsProblem(error)
        if (!found.silent) setProblem({ ...found, retryable: !found.gone })
      },
    )
  }, [client, orgId, runId, filmId])
  useEffect(reload, [reload])
  return { film: film?.id === filmId ? film : null, problem, reload }
}

interface OfRun {
  orgId: string
  run: CloudRun
  client: SpecsClient
  /** Reads the run again: its video cannot be loaded any more. */
  onReload(): void
}

function useWatch({ orgId, run, client, onReload }: OfRun, shown: ShownTry | null): { player: { current: FilmHandle | null }; film: Omit<RunFilmProps, 'heading'> | null; watch: Watch | null } {
  const player = useRef<FilmHandle>(null)
  const [now, setNow] = useState<string | null>(null)
  const note = shown?.tried.film ?? null
  const { film, problem, reload } = useRunFilm(client, orgId, run.id, note?.id ?? null)
  if (!shown || !note) return { player, film: null, watch: null }
  const chapters = chaptersOf(shown.tried, film)
  const shows = note.video === 'there' ? 'video' : note.video !== 'coming' && film && film.pictures.length > 0 ? 'pictures' : null
  return {
    player,
    film: { orgId, runId: run.id, note, film, problem, onRetry: reload, chapters, seconds: shown.tried.recordingSeconds, prUrl: shown.toldIn, onChapter: setNow, onLost: onReload },
    watch: shows && { shows, chapters, now, onShow: (key) => player.current?.show(key) },
  }
}

/** `place`: the round and the second that the address names. `onPlace` tells where the player is, for the address. */
export function TriedOnPage({ place, onPlace, lastPath, ...of }: OfRun & { place: FilmPlace; onPlace(place: FilmPlace): void; lastPath: string }) {
  const shown = shownTry(of.run, place.round)
  const { player, film, watch } = useWatch(of, shown)
  if (!shown) return null
  const { round } = shown.tried
  return (
    <>
      {film && <RunFilm ref={player} {...film} heading="h2" startAt={place.round === null || place.round === round ? place.at : null} onPlace={(at) => onPlace({ round, at })} />}
      <DoneWhen shown={shown} watch={watch} lastPath={lastPath} />
    </>
  )
}

/** Nothing while there is no film: the bars of the box and the page of the run say the rest. */
export function TriedInBox(of: OfRun) {
  const shown = shownTry(of.run)
  const { player, film, watch } = useWatch(of, shown)
  if (!film || (film.note.video !== 'there' && film.note.video !== 'coming' && film.note.pictures === 0)) return null
  return (
    <div className="run-box-film" data-run-tried-in-box="">
      <RunFilm ref={player} {...film} />
      {watch && <Chapters watch={watch} />}
    </div>
  )
}

/** The place of the player in the address, so that a reload and a second tab open it there. Nothing else of the page moves for it. */
export function keepFilmPlace(path: string, place: FilmPlace): void {
  const { pathname, search, hash } = window.location
  // A player that goes away with its page can still tell where it stopped
  if (currentPath() !== path) return
  const next = withFilmPlace(search, place)
  if (next !== search) window.history.replaceState(window.history.state, '', `${pathname}${next}${hash}`)
}
