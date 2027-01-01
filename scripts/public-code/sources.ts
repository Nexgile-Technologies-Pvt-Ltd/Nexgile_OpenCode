/**
 * Fetches the code of an open project as its registry gives it (SCN-7): npm, PyPI, the Go proxy, Maven Central and crates.io. Only the published
 * package is read; nothing of it is installed or run. A licence is what the project itself says: in the registry, else by the text of its LICENSE.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

export const REGISTRIES = ['npm', 'pypi', 'go', 'maven', 'crates'] as const
export type Registry = (typeof REGISTRIES)[number]

/** One line of the list: `pypi:pylint`, `npm:lodash@4.17.21`, with a licence behind it where the registry's own word is not right. */
export interface Wanted {
  from: Registry
  name: string
  version?: string
  licence?: string
}

export interface Fetched {
  name: string
  version: string
  from: Registry
  licence: string
  url: string
  files: Array<{ path: string; text: string }>
}

export function readList(text: string): Wanted[] {
  const out: Wanted[] = []
  for (const [n, raw] of text.split('\n').entries()) {
    const line = raw.replace(/(?:^|\s)#.*$/, '').trim()
    if (!line) continue
    const m = /^([a-z]+):((?:@[^@\s/]+\/)?[^@\s]+)(?:@(\S+))?(?:\s+(.+))?$/.exec(line)
    if (!m || !(REGISTRIES as readonly string[]).includes(m[1]!)) throw new Error(`Line ${n + 1} of the list is not "<${REGISTRIES.join('|')}>:<name>[@<version>] [<licence>]": ${line}`)
    out.push({ from: m[1] as Registry, name: m[2]!, ...(m[3] ? { version: m[3] } : {}), ...(m[4] ? { licence: m[4] } : {}) })
  }
  return out
}

const get = async (url: string): Promise<Response> => {
  for (let tries = 0; ; tries++) {
    const answer = await fetch(url, { headers: { 'user-agent': 'public-code-set-builder' }, signal: AbortSignal.timeout(120_000) }).catch((err: unknown) => (err instanceof Error ? err : new Error(String(err))))
    if (answer instanceof Response && answer.ok) return answer
    if (tries >= 5 || (answer instanceof Response && answer.status < 500 && answer.status !== 429)) throw new Error(`${url}: ${answer instanceof Response ? answer.status : answer.message}`)
    await Bun.sleep(1_000 * 2 ** tries)
  }
}
const json = async (url: string): Promise<any> => (await get(url)).json()

/** By the words of the licence itself: only what is unmistakable. */
export function licenceOfText(text: string): string | null {
  const t = text.replace(/\s+/g, ' ')
  // these two name the licences of GNU further below
  if (/Mozilla Public License,? (?:Version|v\.?) ?2\.0/i.test(t.slice(0, 2_000))) return 'MPL-2.0'
  if (/Eclipse Public License - v ?2\.0/i.test(t.slice(0, 2_000))) return 'EPL-2.0'
  if (/Business Source License 1\.1/i.test(t)) return 'BUSL-1.1'
  const gnu = /GNU (AFFERO |LESSER |LIBRARY )?GENERAL PUBLIC LICENSE,? Version (\d(?:\.\d)?)/i.exec(t)
  if (gnu) return `${/affero/i.test(gnu[1] ?? '') ? 'AGPL' : gnu[1] ? 'LGPL' : 'GPL'}-${gnu[2]!.includes('.') ? gnu[2] : `${gnu[2]}.0`}-only`
  if (/Apache License,? Version 2\.0/i.test(t)) return 'Apache-2.0'
  if (/Permission is hereby granted, free of charge, to any person obtaining a copy/i.test(t)) return 'MIT'
  if (/Permission to use, copy, modify, and(?:\/or)? distribute this software for any purpose with or without fee is hereby granted/i.test(t)) return 'ISC'
  if (/Redistribution and use in source and binary forms/i.test(t)) return /neither the names? of/i.test(t) ? 'BSD-3-Clause' : 'BSD-2-Clause'
  return null
}

const CLASSIFIERS: Array<[RegExp, string]> = [
  [/Affero.*v3/i, 'AGPL-3.0-or-later'], [/Lesser.*v3 or later/i, 'LGPL-3.0-or-later'], [/Lesser.*v3/i, 'LGPL-3.0-only'], [/Lesser.*v2 or later/i, 'LGPL-2.1-or-later'], [/Lesser|LGPL/i, 'LGPL-2.1-only'],
  [/General Public License v3 or later/i, 'GPL-3.0-or-later'], [/General Public License v3/i, 'GPL-3.0-only'], [/General Public License v2 or later/i, 'GPL-2.0-or-later'], [/General Public License/i, 'GPL-2.0-only'],
  [/Mozilla.*2\.0|^MPL/i, 'MPL-2.0'], [/Eclipse.*2\.0|EPL.*2\.0/i, 'EPL-2.0'], [/Eclipse/i, 'EPL-1.0'], [/CDDL|Common Development/i, 'CDDL-1.0'], [/Apache/i, 'Apache-2.0'], [/MIT/i, 'MIT'], [/ISC/i, 'ISC'], [/BSD/i, 'BSD-3-Clause'], [/Python Software Foundation/i, 'Python-2.0'],
]
/** What a registry says, in the words of SPDX where it is clear. */
export function licenceSaid(said: string): string | null {
  const s = said.trim()
  if (!s || s.length > 120 || /^(?:unknown|none|other|see license)/i.test(s)) return null
  if (/^[A-Za-z0-9.+-]+(?: (?:OR|AND|WITH) [A-Za-z0-9.+-]+)*$/.test(s.replace(/[()]/g, '')) && /\d|^(?:MIT|ISC|Unlicense|Zlib|WTFPL)\b/.test(s)) return s
  return CLASSIFIERS.find(([re]) => re.test(s))?.[1] ?? null
}

async function whereOf(w: Wanted): Promise<{ version: string; archive: string; kind: 'tar' | 'zip'; said: string | null; url: string }> {
  switch (w.from) {
    case 'npm': {
      const d = await json(`https://registry.npmjs.org/${w.name.replace('/', '%2f')}/${w.version ?? 'latest'}`)
      const said = typeof d.license === 'string' ? d.license : (d.license?.type ?? (Array.isArray(d.licenses) ? d.licenses.map((l: { type: string }) => l.type).join(' OR ') : null))
      return { version: d.version, archive: d.dist.tarball, kind: 'tar', said, url: `https://www.npmjs.com/package/${w.name}/v/${d.version}` }
    }
    case 'pypi': {
      const d = await json(`https://pypi.org/pypi/${w.name}/${w.version ? `${w.version}/` : ''}json`)
      const file = d.urls.find((u: { packagetype: string }) => u.packagetype === 'sdist') ?? d.urls.find((u: { packagetype: string; filename: string }) => u.packagetype === 'bdist_wheel')
      if (!file) throw new Error(`${w.name}: PyPI has no file of it`)
      const classified = (d.info.classifiers as string[]).filter((c) => c.startsWith('License ::')).flatMap((c) => licenceSaid(c.split(' :: ').at(-1)!) ?? [])
      const said = d.info.license_expression || [...new Set(classified)].join(' OR ') || d.info.license
      return { version: d.info.version, archive: file.url, kind: /\.(?:zip|whl)$/.test(file.filename) ? 'zip' : 'tar', said, url: `https://pypi.org/project/${w.name}/${d.info.version}/` }
    }
    case 'go': {
      const path = w.name.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`)
      const version = w.version ?? (await json(`https://proxy.golang.org/${path}/@latest`)).Version
      return { version, archive: `https://proxy.golang.org/${path}/@v/${version}.zip`, kind: 'zip', said: null, url: `https://pkg.go.dev/${w.name}@${version}` }
    }
    case 'maven': {
      const [group = '', artifact = ''] = w.name.split(':')
      const base = `https://repo1.maven.org/maven2/${group.replaceAll('.', '/')}/${artifact}`
      const version = w.version ?? /<release>([^<]+)<\/release>/.exec(await (await get(`${base}/maven-metadata.xml`)).text())?.[1]
      if (!version) throw new Error(`${w.name}: Maven Central names no release`)
      const pomOf = async (g: string, a: string, v: string) => (await get(`https://repo1.maven.org/maven2/${g.replaceAll('.', '/')}/${a}/${v}/${a}-${v}.pom`)).text()
      let pom = await pomOf(group, artifact, version)
      let said = ''
      // what a project does not say itself its parent says
      for (let up = 0; up < 4; up++) {
        said = [...pom.matchAll(/<license>[\s\S]*?<name>([^<]+)<\/name>/g)].flatMap((m) => licenceSaid(m[1]!) ?? []).join(' OR ')
        const parent = /<parent>([\s\S]*?)<\/parent>/.exec(pom)?.[1]
        if (said || !parent) break
        const [g, a, v] = ['groupId', 'artifactId', 'version'].map((tag) => new RegExp(`<${tag}>([^<]+)</${tag}>`).exec(parent)?.[1]?.trim())
        if (!g || !a || !v) break
        pom = await pomOf(g, a, v)
      }
      return { version, archive: `${base}/${version}/${artifact}-${version}-sources.jar`, kind: 'zip', said, url: `https://central.sonatype.com/artifact/${group}/${artifact}/${version}` }
    }
    case 'crates': {
      const d = await json(`https://crates.io/api/v1/crates/${w.name}`)
      const version = w.version ?? d.crate.max_stable_version ?? d.crate.max_version
      const said = d.versions.find((v: { num: string }) => v.num === version)?.license?.replaceAll('/', ' OR ')
      return { version, archive: `https://static.crates.io/crates/${w.name}/${w.name}-${version}.crate`, kind: 'tar', said, url: `https://crates.io/crates/${w.name}/${version}` }
    }
  }
}

/** Code that a project carries with it and that is another one's. */
const NOT_ITS_OWN = /(?:^|\/)(?:node_modules|vendor|vendored|_vendor|_vendored|third[_-]?party|extern|externals|bundled|site-packages|\.git)(?:\/|$)/i
/** The tests of a project: a third of its code, and seldom what somebody copies. */
export const IS_TEST = /(?:^|\/)(?:tests?|__tests__|testing|testdata|testsuite|spec|specs|fixtures|benchmarks?|examples?|docs?)\/|(?:^|\/)(?:test_[^/]*|[^/]*(?:_test|\.test|\.spec|Test|Tests|TestCase))\.\w+$/
const MAX_FILE = 1_000_000

function filesBelow(root: string, folder = root, out: string[] = []): string[] {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (NOT_ITS_OWN.test(`${relative(root, path)}/`)) continue
    if (entry.isDirectory()) filesBelow(root, path, out)
    else if (entry.isFile()) out.push(path)
  }
  return out
}

/** Fetches one project. `wants`: which files are read. The first folder of the archive (`lodash-4.17.21/`) is no part of a path. */
export async function fetchProject(w: Wanted, wants: (path: string) => boolean): Promise<Fetched> {
  const where = await whereOf(w)
  const folder = mkdtempSync(join(tmpdir(), 'public-code-'))
  try {
    const archive = join(folder, 'archive')
    writeFileSync(archive, new Uint8Array(await (await get(where.archive)).arrayBuffer()))
    const root = join(folder, 'files')
    mkdirSync(root)
    const run = where.kind === 'tar' ? spawnSync('tar', ['-xf', archive, '-C', root, '--no-same-owner', '--no-same-permissions']) : spawnSync('unzip', ['-qq', '-o', archive, '-d', root])
    if (run.status !== 0 && !(where.kind === 'zip' && run.status === 1)) throw new Error(`${w.name}: the archive cannot be opened: ${run.stderr?.toString().slice(0, 200)}`)
    const all = filesBelow(root)
    const own = (path: string) => { const r = relative(root, path); return w.from === 'maven' || (w.from === 'pypi' && where.kind === 'zip') ? r : w.from === 'go' ? r.slice(`${w.name}@${where.version}/`.length) : r.slice(r.indexOf('/') + 1) }
    const licences = all.filter((p) => /^(?:LICEN[CS]E|COPYING)(?:[.-][\w.-]*)?$/i.test(own(p)))
    const licence = w.licence ?? licenceSaid(where.said ?? '') ?? licences.map((p) => licenceOfText(readFileSync(p, 'utf8'))).find((l) => l !== null) ?? where.said ?? ''
    const files = all.filter((p) => wants(own(p)) && statSync(p).size <= MAX_FILE).map((p) => ({ path: own(p), text: readFileSync(p, 'utf8') }))
    return { name: w.name, version: where.version, from: w.from, licence: licence || 'unknown', url: where.url, files }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}
