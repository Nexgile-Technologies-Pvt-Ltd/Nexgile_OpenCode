/**
 * What makes a template at E2B with the sealed box in it (APP-4, #2149): the same programs as in the image of the own boxes (infra/agent-runtime/box/Dockerfile),
 * on the same base, and the program that makes the walls. E2B makes no template from an image without a system, such as the one of the box, so each step stands
 * here again. `template.test.ts` holds the two together.
 */
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'

/** The base of the Python in the image of the box. */
export const TEMPLATE_BASE = 'python:3.12-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76'
/** Node.js as its makers give it out: https://nodejs.org/dist/v22.24.0/SHASUMS256.txt, read on 31 December 2026. The machines of E2B are x64. */
export const TEMPLATE_NODE = { version: '22.24.0', sha256: '041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463' } as const

/** The files of the box, from `infra/agent-runtime/box`. */
export const BOX_FILES = ['inside.py', 'outside.py', 'packages.txt'] as const
export type BoxFiles = Record<(typeof BOX_FILES)[number], string>

const NODE_NAME = `node-v${TEMPLATE_NODE.version}-linux-x64`
const GET_NODE = [
  'import hashlib, io, tarfile, urllib.request',
  `packed = urllib.request.urlopen("https://nodejs.org/dist/v${TEMPLATE_NODE.version}/${NODE_NAME}.tar.gz", timeout=300).read()`,
  `assert hashlib.sha256(packed).hexdigest() == "${TEMPLATE_NODE.sha256}", "Node.js came with another content than its makers wrote down"`,
  `open("/usr/local/bin/node", "wb").write(tarfile.open(fileobj=io.BytesIO(packed)).extractfile("${NODE_NAME}/bin/node").read())`,
].join('; ')

/** A file as a command, so that nothing has to be put into a store of E2B first. */
const written = (path: string, text: string): string => `echo ${gzipSync(text, { level: 9 }).toString('base64')} | base64 -d | gzip -d > ${path}`
export const digestOf = (text: string): string => createHash('sha256').update(text).digest('hex')

/** One command each, for the shell of the base, as root and in this order. */
export function templateCommands(files: BoxFiles): string[] {
  return [
    `mkdir -p /box && ${written('/box/packages.txt', files['packages.txt'])}`,
    'pip install --no-cache-dir --no-compile --disable-pip-version-check --root-user-action=ignore --require-hashes --only-binary :all: -r /box/packages.txt && rm /box/packages.txt',
    [
      'pip uninstall -y --root-user-action=ignore pip',
      'cd /usr/local/lib/python3.12',
      'rm -rf ensurepip idlelib lib-dynload/_gdbm* lib-dynload/_dbm* lib-dynload/readline* lib-dynload/_curses* lib2to3 tkinter turtledemo test site-packages/matplotlib/tests site-packages/mpl_toolkits/tests',
      'find site-packages -type d -name tests -prune -exec rm -rf {} +',
      'rm -f /usr/local/bin/idle* /usr/local/bin/pip* /usr/local/bin/pydoc* /usr/local/bin/2to3* /usr/local/bin/python3*-config /usr/local/bin/f2py /usr/local/bin/numpy-config /usr/local/bin/fonttools /usr/local/bin/pyft* /usr/local/bin/ttx',
      'python3 -m compileall -q -j 0 /usr/local/lib/python3.12',
    ].join(' && '),
    "MPLCONFIGDIR=/opt/matplotlib python3 -c 'import matplotlib.pyplot'",
    `python3 -c '${GET_NODE}' && chmod 755 /usr/local/bin/node`,
    `${written('/box/inside.py', files['inside.py'])} && ${written('/box/outside.py', files['outside.py'])}`,
    // whoever looks into the template sees which files are in it, and a step that went wrong is found here and not by the first program
    `chown -R root:root /box /opt/matplotlib && chmod -R go-w /box /opt/matplotlib && printf '%s  %s\\n' ${digestOf(files['inside.py'])} /box/inside.py ${digestOf(files['outside.py'])} /box/outside.py | sha256sum -c - && node --version && python3 -c 'import numpy, pandas, matplotlib, openpyxl, xlsxwriter, docx, pypdf'`,
  ]
}

/** As E2B takes them. The second argument is the user. */
export const templateSteps = (files: BoxFiles): Array<{ type: 'RUN'; args: [string, 'root'] }> => templateCommands(files).map((command) => ({ type: 'RUN', args: [command, 'root'] }))

/** The same as a Dockerfile: for whoever wants to read or to try what comes into their account. */
export const templateDockerfile = (files: BoxFiles): string => [`FROM ${TEMPLATE_BASE}`, 'USER root', ...templateCommands(files).map((command) => `RUN ${command}`), ''].join('\n')
