/**
 * What a script finds in its sealed box: the libraries of the two languages, and the packages of the image `infra/agent-runtime/box`. A test
 * compares the packages with `packages.txt` of the image, so that the check never promises something that is not there.
 */
import type { ScriptLanguage } from '../schema/index.ts'

const words = (text: string): ReadonlySet<string> => new Set(text.trim().split(/\s+/))

/** What Python 3.12 brings itself, as far as the image has it: nothing for a screen, a terminal or Windows. */
export const PYTHON_LIBRARY = words(`
  __future__ abc aifc argparse array ast asyncio atexit audioop base64 bdb binascii bisect builtins bz2 cProfile calendar cgi cgitb chunk
  cmath cmd code codecs codeop collections colorsys compileall concurrent configparser contextlib contextvars copy copyreg crypt csv ctypes
  dataclasses datetime dbm decimal difflib dis doctest email encodings enum errno faulthandler fcntl filecmp fileinput fnmatch
  fractions ftplib functools gc genericpath getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac html http imaplib imghdr
  importlib inspect io ipaddress itertools json keyword linecache locale logging lzma mailbox mailcap marshal math mimetypes mmap
  modulefinder multiprocessing netrc nntplib ntpath numbers opcode operator optparse os pathlib pdb pickle pickletools pipes pkgutil
  platform plistlib poplib posix posixpath pprint profile pstats pty pwd py_compile pyclbr pydoc pyexpat queue quopri random re
  reprlib resource rlcompleter runpy sched secrets select selectors shelve shlex shutil signal site smtplib sndhdr socket socketserver spwd
  sqlite3 sre_compile sre_constants sre_parse ssl stat statistics string stringprep struct subprocess sunau symtable sys sysconfig syslog
  tabnanny tarfile telnetlib tempfile termios textwrap this threading time timeit token tokenize tomllib trace traceback tracemalloc tty
  types typing unicodedata unittest urllib uu uuid venv warnings wave weakref webbrowser wsgiref xdrlib xml xmlrpc zipapp zipfile zipimport zlib
  zoneinfo
`)

/** The packages of the image, by the name under which a script takes them. */
export const PYTHON_PACKAGES: Readonly<Record<string, string>> = {
  PIL: 'pillow',
  contourpy: 'contourpy',
  cycler: 'cycler',
  dateutil: 'python-dateutil',
  docx: 'python-docx',
  et_xmlfile: 'et-xmlfile',
  fontTools: 'fonttools',
  kiwisolver: 'kiwisolver',
  lxml: 'lxml',
  matplotlib: 'matplotlib',
  mpl_toolkits: 'matplotlib',
  numpy: 'numpy',
  openpyxl: 'openpyxl',
  packaging: 'packaging',
  pandas: 'pandas',
  pylab: 'matplotlib',
  pyparsing: 'pyparsing',
  pypdf: 'pypdf',
  typing_extensions: 'typing-extensions',
  tzdata: 'tzdata',
  xlsxwriter: 'xlsxwriter',
}

/** What Node.js 22 brings itself. */
export const NODE_LIBRARY = words(`
  assert async_hooks buffer child_process cluster console constants crypto dgram diagnostics_channel dns domain events fs http http2 https inspector
  module net os path perf_hooks process punycode querystring readline repl stream string_decoder sys test timers tls trace_events tty url util v8 vm
  wasi worker_threads zlib sqlite sea
`)

/** They are there, and what they are for needs a network, which the box does not have. */
const NEEDS_NETWORK: Readonly<Record<ScriptLanguage, ReadonlySet<string>>> = {
  python: words('ftplib http.client http.server imaplib nntplib poplib smtplib socket socketserver ssl telnetlib urllib.request webbrowser wsgiref xmlrpc'),
  javascript: words('cluster dgram dns http http2 https net tls'),
}

/** Packages of others that people know, and that only speak over the network. */
const SPEAKS_OUTSIDE = words(`requests httpx aiohttp urllib3 websockets boto3 botocore psycopg psycopg2 pymysql sqlalchemy redis pymongo selenium playwright paramiko
  axios node-fetch got undici ws pg mysql2 ioredis mongodb puppeteer nodemailer`)

export type FromTheBox = 'there' | 'needs_network' | 'absent' | 'absent_and_outside' | 'other_file'

/** Whether a script can take a module, by the name it writes: `os.path`, `numpy`, `node:fs/promises`, `./other.js`. */
export function inTheBox(language: ScriptLanguage, module: string): FromTheBox {
  const isThere = language === 'python' ? pythonHas(module) : nodeHas(module)
  if (module.startsWith('.') || (language === 'javascript' && /^(?:\/|file:)/.test(module))) return 'other_file'
  const plain = language === 'python' ? module : module.replace(/^node:/, '')
  if (isThere) return partsOf(language, plain).some((name) => NEEDS_NETWORK[language].has(name)) ? 'needs_network' : 'there'
  return SPEAKS_OUTSIDE.has(plain.split(/[./]/)[0]!) || /^https?:/.test(module) ? 'absent_and_outside' : 'absent'
}

const pythonHas = (module: string): boolean => {
  const [first] = module.split('.') as [string]
  return PYTHON_LIBRARY.has(first) || Object.hasOwn(PYTHON_PACKAGES, first) || first.startsWith('_')
}
/** `node:test` has no name without its beginning, and `fs/promises` is a part of `fs`. */
const nodeHas = (module: string): boolean => NODE_LIBRARY.has(module.replace(/^node:/, '').split('/')[0]!) && !/^(?:test|sqlite|sea)(?:\/|$)/.test(module)

/** `urllib.request` and `urllib`: a name, and those above it. */
function partsOf(language: ScriptLanguage, module: string): string[] {
  const parts = module.split(language === 'python' ? '.' : '/')
  return parts.map((_, index) => parts.slice(0, index + 1).join(language === 'python' ? '.' : '/'))
}
