/**
 * A database at AWS shows a certificate of Amazon's own authorities, which no machine knows by itself. platform-api's image
 * brings them along (infra/db/aws-database-authorities.pem), and every environment on AWS names the file (CTL-10).
 */
import { describe, expect, test } from 'bun:test'
import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..', '..', '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const FILE = 'infra/db/aws-database-authorities.pem'

describe('the authorities of the databases at AWS', () => {
  test('are in the image at the place that the settings name', () => {
    let here = '/'
    const placed: string[] = []
    for (const line of read('infra/Dockerfile.api').split('\n')) {
      const [word, ...rest] = line.split(/\s+/)
      if (word === 'WORKDIR') here = posix.resolve(here, rest[0]!)
      if (word === 'COPY' && rest.slice(0, -1).includes(FILE)) placed.push(posix.resolve(here, rest.at(-1)!))
    }
    expect(placed).toEqual(['/app/infra/db'])
    for (const file of ['infra/tofu/single-customer/main.tf', 'infra/tofu/envs/staging/main.tf', 'infra/tofu/envs/production/main.tf']) {
      expect([file, /NODE_EXTRA_CA_CERTS\s*=\s*"([^"]+)"/.exec(read(file))?.[1]]).toEqual([file, `/app/${FILE}`])
    }
    expect(read('.dockerignore')).toContain(`!${FILE}`)
    // a later one wins: a company with an authority of its own names a file with both
    const [, merged] = /\n  settings = merge\(\n([\s\S]+?)\n  \)\n/.exec(read('infra/tofu/single-customer/main.tf'))!
    expect([merged!.indexOf('NODE_EXTRA_CA_CERTS') < merged!.indexOf('local.c.settings,'), merged!.split('NODE_EXTRA_CA_CERTS').length]).toEqual([true, 2])
  })

  test('are authorities, still good for ten years in the regions of an installation', () => {
    const all = read(FILE).match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)!.map((pem) => new X509Certificate(pem))
    expect(all.every((one) => one.ca)).toBe(true)
    const inTenYears = Date.now() + 10 * 365 * 86_400_000
    const lasting = (region: string) => all.filter((one) => one.subject.includes(`Amazon RDS ${region} Root CA`) && Date.parse(one.validTo) > inTenYears).length
    for (const region of ['eu-central-1', 'eu-central-2', 'eu-west-1', 'eu-north-1', 'us-east-1', 'us-east-2', 'us-west-2']) expect([region, lasting(region)]).toEqual([region, 3])
  })
})
