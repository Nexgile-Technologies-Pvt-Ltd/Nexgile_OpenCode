/**
 * The Tester's second look (BRW-09): a rerun in the testing mode sends back the final screenshot of
 * each passing journey, so the agent checks how each screen looks and not only that its checks
 * passed. A model that cannot see images is told so instead. Node-only.
 */

import { picturesOfRun, RUN_JOURNEYS_PICTURES_MAX, type JourneyRunResult } from './run.ts'
import { readProjectBytes } from '../agent/core/project-files.ts'

/** The modes that get the pictures: the browser testing mode. */
export const JOURNEY_PICTURE_MODES: ReadonlySet<string> = new Set(['tester'])

export interface JourneyPicturesAnswer {
  text: string
  images?: Array<{ data: string; mimeType: string }>
}

/**
 * The rerun's text with the passing journeys' pictures attached (in the order the files were given,
 * at most RUN_JOURNEYS_PICTURES_MAX). `seesImages: false` adds a line instead; unreadable files are left out.
 */
export function attachJourneyPictures(
  outcome: { text: string; result: JourneyRunResult },
  options: { seesImages?: boolean; readFile?: (path: string) => Buffer } = {},
): JourneyPicturesAnswer {
  const { pictures, leftOut } = picturesOfRun(outcome.result, outcome.result.files)
  if (pictures.length === 0) return { text: outcome.text }
  if (options.seesImages === false) {
    return { text: `${outcome.text}\n\nThe passing journeys' final screenshots were not shown to you: your model cannot see images, so how their screens look was not checked. Judge them from the journeys' checks.` }
  }
  const read = options.readFile ?? readProjectBytes
  const attached = pictures.flatMap((picture) => {
    try {
      return [{ picture, data: read(picture.file).toString('base64'), mimeType: /\.jpe?g$/i.test(picture.file) ? 'image/jpeg' : 'image/png' }]
    } catch {
      return []
    }
  })
  if (attached.length === 0) return { text: outcome.text }
  const lines = [
    'Pictures of the passing journeys, attached after this text in this order (each journey\'s final screenshot). Look at each one: a journey whose checks passed can still show a broken screen.',
    ...attached.map(({ picture }, index) => `${index + 1}. ${picture.title} in ${picture.column}: ${picture.file}`),
    ...(leftOut > 0 ? [`${leftOut} more ${leftOut === 1 ? 'picture of a passing journey is' : 'pictures of passing journeys are'} not shown: a rerun sends at most ${RUN_JOURNEYS_PICTURES_MAX}, the journeys of the files it was given first.`] : []),
  ]
  return { text: `${outcome.text}\n\n${lines.join('\n')}`, images: attached.map(({ data, mimeType }) => ({ data, mimeType })) }
}
