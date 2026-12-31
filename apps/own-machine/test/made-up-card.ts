/**
 * MCH-10 (#2335): graphics cards for tests on a computer that has none, for Docker's own way to pass devices on (CDI): `/dev/null` and its like under other names, with a
 * library and a program that are mounted as the toolkit of a card's maker mounts its driver, and an image with a library besides. Docker 28.3 or later finds them by itself.
 */
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const docker = async (...args: string[]): Promise<string> => (await run('docker', args, { timeout: 120_000, maxBuffer: 16 * 1024 * 1024 })).stdout
const SPECS = '/var/run/cdi'
const FILE = 'nexgile-test.json'

export const CARD_KIND = 'nexgile.test/card'
/** The group that may open the card `group`, as /dev/dri of many systems has one. */
export const CARD_GROUP = 44_044
/** What a program prints that calls the driver's library and the one of `librariesImage`; `cardtest-smi` prints `CARD_SAYS`. */
export const CARD_PROGRAM = `python3 -c "import ctypes; print(ctypes.CDLL('libcardtest.so.1').answer(), ctypes.CDLL('libcardmath.so.1').answer())"`
export const CARD_ANSWERS = '42 7'
export const CARD_SAYS = 'card test 1.2.3'

/** `open` and `group` work; `root` is for root alone, and a container with `broken` does not start. */
const spec = (files: string) => ({
  cdiVersion: '0.6.0',
  kind: CARD_KIND,
  devices: [
    { name: 'open', containerEdits: { deviceNodes: [{ path: '/dev/nvidia0', hostPath: '/dev/null' }] } },
    { name: 'group', containerEdits: { deviceNodes: [{ path: '/dev/nvidia1', type: 'c', major: 1, minor: 5, fileMode: 0o660, uid: 0, gid: CARD_GROUP }] } },
    { name: 'root', containerEdits: { deviceNodes: [{ path: '/dev/nvidia2', type: 'c', major: 1, minor: 5, fileMode: 0o600, uid: 0, gid: 0 }] } },
    { name: 'broken', containerEdits: { deviceNodes: [{ path: '/dev/nvidia3', hostPath: '/dev/nexgile-is-not-there' }] } },
  ],
  containerEdits: {
    deviceNodes: [{ path: '/dev/nvidiactl', hostPath: '/dev/zero' }],
    mounts: [
      ['libcardtest.so.1.2.3', '/usr/lib/x86_64-linux-gnu/libcardtest.so.1.2.3'],
      ['cardtest-smi', '/usr/bin/cardtest-smi'],
    ].map(([from, to]) => ({ hostPath: join(files, from!), containerPath: to, options: ['ro', 'nosuid', 'nodev', 'bind'] })),
  },
})

const library = (name: string, answer: number, to: string) => `echo 'int answer(void){return ${answer};}' | gcc -shared -fPIC -x c -Wl,-soname,${name}.so.1 -o /out/${to} -`

export class MadeUpCards {
  private readonly files = mkdtempSync('/tmp/nxm-card-')
  readonly librariesImage = 'nexgile/own-machine-test:card-libraries'
  readonly librariesFolder = '/opt/cards'

  /** `image`: the runner's, which has a compiler and is here already. */
  constructor(private readonly image: string) {}

  /** In a container as root of this computer, because whoever runs the tests may not write there. */
  private asRoot = (script: string) => docker('run', '--rm', '--network', 'none', '--user', '0', '-v', `${SPECS}:/cdi`, '-v', `${this.files}:/out`, '--entrypoint', 'sh', this.image, '-c', script)

  /** Why this Docker cannot have them; null: it knows them now. */
  async make(): Promise<string | null> {
    writeFileSync(join(this.files, 'cardtest-smi'), `#!/bin/sh\ntest -c /dev/nvidiactl && echo "${CARD_SAYS}"\n`, { mode: 0o755 })
    writeFileSync(join(this.files, FILE), JSON.stringify(spec(this.files)))
    mkdirSync(join(this.files, 'image/lib'), { recursive: true })
    writeFileSync(join(this.files, 'image/Dockerfile'), `FROM scratch\nCOPY lib ${this.librariesFolder}/lib\n`)
    await this.asRoot(`chmod 755 /out && ${library('libcardtest', 42, 'libcardtest.so.1.2.3')} && ${library('libcardmath', 7, 'image/lib/libcardmath.so.1')} && cp /out/${FILE} /cdi/`)
    await docker('build', '-t', this.librariesImage, join(this.files, 'image'))
    for (let i = 0; i < 10; i++) {
      if ((await docker('info', '--format', '{{json .}}')).includes(`${CARD_KIND}=open`)) return null
      await new Promise((done) => setTimeout(done, 500))
    }
    return 'this Docker knows no devices by the Container Device Interface, as 28.3 and later do'
  }

  async remove(): Promise<void> {
    await this.asRoot(`rm -rf /cdi/${FILE} /out/*`)
    await docker('image', 'rm', '--force', this.librariesImage)
    rmSync(this.files, { recursive: true, force: true })
  }
}
