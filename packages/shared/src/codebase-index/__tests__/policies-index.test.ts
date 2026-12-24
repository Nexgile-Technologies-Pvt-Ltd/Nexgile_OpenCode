/**
 * #1272: a data portal whose rules about rights are policies of Open Policy Agent, beside services in Scala, and the
 * Drupal module it replaces. The index left out every `.rego`, `.sbt`, `.module` and `.install` file as an unknown type,
 * so a search for who may change a data set found nothing.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CodebaseIndex } from '../codebase-index.ts'
import { classifyPath } from '../file-rules.ts'

let root: string
const indexes: CodebaseIndex[] = []

function write(rel: string, content: string) {
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  writeFileSync(join(root, rel), content)
}

const FILES: Record<string, string> = {
  'portal-opa/policies/object/dataset/allow.rego': [
    'package object.dataset',
    '',
    'default allow = false',
    '',
    '# only the custodian of a data set may retire it',
    'allow {',
    '\tinput.operationUri == "object/dataset/retire"',
    '\tinput.user.id == input.dataset.custodianId',
    '}',
    '',
  ].join('\n'),
  'portal-registry/build.sbt': 'name := "portal-registry"\nlibraryDependencies += "org.scalikejdbc" %% "scalikejdbc" % "3.4.2"\n',
  'portal-registry/src/main/scala/RecordsService.scala': [
    'package portal.registry',
    'class RecordsService {',
    '  def retireDataset(id: String): Unit = {',
    '    store.markRetired(id)',
    '  }',
    '}',
    '',
  ].join('\n'),
  'deploy/helm/portal/Chart.lock': 'dependencies:\n- name: portal-core\n  version: 1.0.0\ndigest: sha256:0\n',
  'old/modules/harvest/harvest.module': "<?php\n\n/**\n * Implements hook_cron().\n */\nfunction harvest_cron() {\n  harvest_run_all_agencies();\n}\n",
  'old/modules/harvest/harvest.install': "<?php\n\nfunction harvest_schema() {\n  return ['harvest_runs' => ['fields' => []]];\n}\n",
  // a package of Debian lists what it installs in a file of the same ending
  'debian/portal.install': 'usr/bin/portal\netc/portal/harvest_schema.conf\n',
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'policies-index-'))
  for (const [rel, content] of Object.entries(FILES)) write(rel, content)
})
afterEach(() => {
  for (const index of indexes.splice(0)) index.dispose()
  rmSync(root, { recursive: true, force: true })
})

function open() {
  const index = new CodebaseIndex(root, { watch: false, cacheDir: null, tracked: true })
  indexes.push(index)
  return index
}

describe('a data portal with policies of Open Policy Agent and the Drupal module it replaces', () => {
  it('says by a path alone that policies, build definitions and Drupal files are read, and that a lock of Helm is a lock file', () => {
    const verdicts = Object.keys(FILES).map(path => [path, classifyPath(path, 100)])
    expect(verdicts).toEqual([
      ['portal-opa/policies/object/dataset/allow.rego', 'indexed'],
      ['portal-registry/build.sbt', 'indexed'],
      ['portal-registry/src/main/scala/RecordsService.scala', 'indexed'],
      ['deploy/helm/portal/Chart.lock', 'lock_file'],
      ['old/modules/harvest/harvest.module', 'indexed'],
      ['old/modules/harvest/harvest.install', 'indexed'],
      ['debian/portal.install', 'indexed'],
    ])
  })

  it('finds who may retire a data set in the policy, by the rule that says it', async () => {
    const hit = (await open().search('custodian retire dataset')).hits[0]!
    expect(hit.path).toBe('portal-opa/policies/object/dataset/allow.rego')
    expect(hit.symbols).toContain('allow')
    expect(hit.text).toContain('input.user.id == input.dataset.custodianId')
  })

  it('finds a method of Scala and a hook of Drupal by their names', async () => {
    const index = open()
    expect((await index.search('retireDataset')).hits.find(h => h.symbols?.includes('retireDataset'))?.path).toBe('portal-registry/src/main/scala/RecordsService.scala')
    expect((await index.search('harvest_cron')).hits.find(h => h.symbols?.includes('harvest_cron'))?.path).toBe('old/modules/harvest/harvest.module')
    expect((await index.search('scalikejdbc')).hits.map(h => h.path)).toContain('portal-registry/build.sbt')
  })

  it('counts a .install file that is no PHP as an unknown type, and the lock of Helm as a lock file', async () => {
    const index = open()
    await index.ensureReady()
    expect(index.status().fileCount).toBe(5)
    const found = (await index.search('harvest_schema')).hits.map(h => h.path)
    expect(found[0]).toBe('old/modules/harvest/harvest.install')
    expect(found).not.toContain('debian/portal.install')
    const leftOut = await index.leftOut(Object.keys(FILES).map(path => ({ path, size: 10 })))
    expect(leftOut).toEqual({
      files: 2,
      groups: [
        { reason: 'lock_file', label: null, files: 1 },
        { reason: 'unknown_type', label: '.install', files: 1 },
      ],
    })
  })
})
