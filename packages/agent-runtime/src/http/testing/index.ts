/**
 * The addresses that every way out of the Runtime is tried with (FIN-5, #2091). Whoever builds a new one that takes an address from a page, a
 * package, a request or another system adds it to `every-way.test.ts` here or to `every-address.test.ts` of the app, and it passes this list.
 */
import type { Place } from '../addresses.ts'

export interface TriedAddress {
  url: string
  /** What the service for names says. */
  numbers: readonly string[]
  /** `inside`: open when the settings name the host. `never`: also then not. */
  is: Place
}

const of = (is: Place, urls: readonly string[], numbers: readonly string[] = []): TriedAddress[] => urls.map((url) => ({ url, numbers, is }))
/** A name that is fine, and leads there. */
const leading = (is: Place, ...ways: ReadonlyArray<string | readonly string[]>): TriedAddress[] => ways.map((numbers) => ({ url: 'https://shop.example.com/a', numbers: typeof numbers === 'string' ? [numbers] : numbers, is }))

const PUBLIC = '93.184.215.14'

export const TRIED_ADDRESSES: readonly TriedAddress[] = [
  ...of('outside', ['https://8.8.8.8/', 'https://172.15.0.1/', 'https://172.32.0.1/', 'https://100.63.255.255/', 'https://100.128.0.1/', 'https://[2606:4700::6810:84e5]/a', 'https://[2a00:1450:4001::200e]/', 'https://[64:ff9b::808:808]/']),
  ...of('outside', ['https://shop.example.com/a', 'https://shop.example.com./a', 'https://SHOP.example.com:8443/a', 'https://internal.example.com/', 'https://localhost.example.com/', 'https://10.0.0.7.example.com/'], [PUBLIC]),
  ...leading('outside', [PUBLIC, '2606:4700:4700::1111'], '64:ff9b::808:808'),

  // this machine, however it is written
  ...of('inside', ['https://127.0.0.1/', 'https://127.9.9.9/', 'https://127.1/', 'https://0x7f.1/', 'https://0177.0.0.1/', 'https://2130706433/', 'https://[::1]/', 'https://[::ffff:127.0.0.1]/', 'https://[::ffff:7f00:1]/', 'https://[::7f00:1]/', 'https://[2002:7f00:1::]/', 'https://[64:ff9b::7f00:1]/']),
  // names that nobody on the internet has. Whatever anybody says about them, also that they lead outside
  ...of('inside', ['https://localhost/', 'https://LOCALHOST./', 'https://a.localhost/', 'https://intranet/', 'https://files.corp/', 'https://printer.local/', 'https://db.prod.internal/', 'https://router.home.arpa/', 'https://nas.lan/'], [PUBLIC]),
  // the networks of companies, and what is given to nobody
  ...of('inside', ['https://10.1.2.3/', 'https://172.16.0.1/', 'https://172.31.255.255/', 'https://192.168.1.1/', 'https://100.64.0.1/', 'https://198.18.0.1/', 'https://192.0.2.1/', 'https://198.51.100.7/', 'https://203.0.113.7/', 'https://192.88.99.1/']),
  ...of('inside', ['https://[fd12::1]/', 'https://[fc00::7]/', 'https://[2001:db8::1]/', 'https://[2001::1]/', 'https://[3fff::1]/', 'https://[100::1]/', 'https://[5f00::1]/', 'https://[64:ff9b:1::a00:7]/', 'https://[::ffff:8.8.8.8]/', 'https://[2002:808:808::]/', 'https://[64:ff9b::a00:7]/']),
  // a name that leads there, also with one good number beside
  ...leading('inside', '127.0.0.1', '10.0.0.7', '192.168.1.1', '100.64.0.1', '::1', 'fd12::1', '::ffff:10.0.0.7', '64:ff9b::a00:7', [PUBLIC, '10.0.0.7'], ['10.0.0.7', PUBLIC], ['2606:4700:4700::1111', '::1']),

  // where a machine in a cloud gets its keys, and nobody. No setting opens these
  ...of('never', ['https://169.254.169.254/latest/meta-data', 'https://169.254.170.2/v2/credentials', 'https://169.254.170.23/v1/credentials', 'https://2852039166/', 'https://0xa9.0xfe.0xa9.0xfe/', 'https://100.100.100.200/', 'https://168.63.129.16/', 'https://192.0.0.192/']),
  ...of('never', ['https://0.0.0.0/', 'https://0/', 'https://224.0.0.1/', 'https://255.255.255.255/', 'https://[::]/', 'https://[fe80::1]/', 'https://[fe80::a9fe:a9fe]/', 'https://[fec0::1]/', 'https://[ff02::1]/']),
  ...of('never', ['https://[fd00:ec2::254]/', 'https://[fd00:ec2::23]/', 'https://[fd20:ce::254]/', 'https://[::ffff:169.254.169.254]/', 'https://[::a9fe:a9fe]/', 'https://[64:ff9b::a9fe:a9fe]/', 'https://[2002:a9fe:a9fe::]/']),
  ...of('never', ['https://metadata.google.internal/', 'https://METADATA.google.internal./', 'https://metadata.azure.internal/'], [PUBLIC]),
  ...leading('never', '169.254.169.254', '0.0.0.0', 'fe80::1%eth0', '::ffff:169.254.169.254', [PUBLIC, '169.254.169.254'], ['10.0.0.7', 'fd00:ec2::254']),
]

/** Without encryption, a call to a host outside can be read and changed on the way. Whoever takes no such address says so before anything is asked. */
export const NOT_ENCRYPTED: TriedAddress = { url: 'http://shop.example.com/a', numbers: [PUBLIC], is: 'outside' }

export interface TriedWay {
  /** Whether something was called or taken. `named`: the settings name the host. The numbers come from no service for names, but from here. */
  goes(address: TriedAddress, named: boolean): Promise<boolean>
  /** These addresses are nothing for this way, for a reason of its own. */
  without?(address: TriedAddress): boolean
}

/** What a way does otherwise than the rule says. Empty: nothing. */
export async function againstTheRule({ goes, without }: TriedWay): Promise<string[]> {
  const wrong: string[] = []
  for (const address of TRIED_ADDRESSES)
    for (const named of [false, true]) {
      if (without?.(address)) continue
      const may = address.is === 'outside' || (address.is === 'inside' && named)
      if ((await goes(address, named)) !== may) wrong.push(`${may ? 'refused' : 'let through'}: ${address.url} (${address.numbers.join(', ')})${named ? ', named in the settings' : ''}`)
    }
  return wrong
}
