import { expect, test } from 'bun:test'
import { takesGzip } from '../bind-routes.ts'

test('an answer goes out as gzip only to whoever says that they take it', () => {
  for (const takes of ['gzip', 'gzip, deflate, br, zstd', 'br;q=1.0, GZIP;q=0.8', 'deflate , gzip ; q=0.001']) expect([takes, takesGzip(takes)]).toEqual([takes, true])
  for (const takes of [undefined, '', 'identity', 'br', 'gzip;q=0', 'gzip; Q=0.000, br', 'x-gzip-not', '*']) expect([takes, takesGzip(takes)]).toEqual([takes, false])
})
