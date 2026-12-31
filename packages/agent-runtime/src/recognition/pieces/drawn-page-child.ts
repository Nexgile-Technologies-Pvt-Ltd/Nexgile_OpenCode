/** The process that draws one made-up page of the measurement: its number is the argument, or `everything`. The answer is the picture, and what stands on it. */
import { testPage, testPageWithEverything } from '@nexgile/text-recognition/pieces/test-pages/pages'
import { pngOfDots } from '@nexgile/text-recognition/show'

const which = process.argv[2]!
const { picture, kind, pieces } = which === 'everything' ? testPageWithEverything() : testPage(Number(which))
await Bun.write(Bun.stdout, JSON.stringify({ png: Buffer.from(pngOfDots({ ...picture, channels: 3 })).toString('base64'), kind, pieces }))
