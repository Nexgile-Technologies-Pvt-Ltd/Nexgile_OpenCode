/**
 * A mobile network's core and its call centre in the index (#1123): the build of Bazel, the messages of a 3GPP standard in ASN.1, what
 * systemd starts, templates of Helm, and an application of Erlang. Made-up files with the shapes of magma/magma and 2600hz/kazoo.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CodebaseIndex, type CodebaseSearchHit } from '../codebase-index.ts'
import { classifyPath } from '../file-rules.ts'

let root: string
let cacheDir: string
let index: CodebaseIndex

function write(rel: string, content: string) {
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  writeFileSync(join(root, rel), content)
}
const best = (hits: readonly CodebaseSearchHit[]) => hits.reduce((a, b) => (b.score > a.score ? b : a))

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'network-core-index-'))
  cacheDir = mkdtempSync(join(tmpdir(), 'network-core-cache-'))
  write('subscribers/BUILD.bazel', 'load("@rules_python//python:defs.bzl", "py_binary")\n\npy_binary(\n    name = "subscriber_store",\n    srcs = ["main.py"],\n)\n')
  write('asn1/s1.asn1', `${'-- a line of the head\n'.repeat(90)}HandoverRestrictionList ::= SEQUENCE {\n\tservingPLMN\t\tPLMNidentity\n}\n${'-- a line of the tail\n'.repeat(90)}`)
  write('units/session.service', '[Unit]\nDescription=Keeps the data sessions of phones\n\n[Service]\nEnvironment=REDIS_PASSWORD=unit-example-only\nExecStart=/usr/bin/sessiond\n')
  write('chart/templates/_bootstrap.yml.tpl', 'bootstrap_address: {{ .Values.address }}\npassword: chart-example-only\n')
  write('apps/queue/src/queue.app.src', "{application, queue, [{description, \"Callers waiting for an agent\"}, {registered, [queue_sup]}]}.\n")
  write('apps/queue/src/queue_listener.erl', `-module(queue_listener).\n\n${'%% words about the queue\n'.repeat(90)}\n-spec member_timeout(pid()) -> ok.\nmember_timeout(Caller) when is_pid(Caller) ->\n    ok;\nmember_timeout(_) ->\n    ok.\n${'%% more words\n'.repeat(90)}`)
  write('docker/Dockerfile.mme', 'FROM ubuntu:20.04\nRUN echo mobility-management\n')
  index = new CodebaseIndex(root, { watch: false, cacheDir })
})
afterEach(() => {
  index.dispose()
  rmSync(root, { recursive: true, force: true })
  rmSync(cacheDir, { recursive: true, force: true })
})

describe('the code of a mobile network', () => {
  it('finds each kind of file by what somebody asks for', async () => {
    const found = async (query: string) => best((await index.search(query)).hits)
    expect((await found('subscriber_store')).path).toBe('subscribers/BUILD.bazel')
    expect((await found('keeps data sessions of phones')).path).toBe('units/session.service')
    expect((await found('callers waiting agent')).path).toBe('apps/queue/src/queue.app.src')
    expect((await found('bootstrap address')).path).toBe('chart/templates/_bootstrap.yml.tpl')
    expect((await found('mobility management ubuntu')).path).toBe('docker/Dockerfile.mme')
  })

  it('a hit in a long file begins at the message or the function, not at a cut every sixty lines', async () => {
    const message = best((await index.search('HandoverRestrictionList')).hits)
    expect(message).toMatchObject({ path: 'asn1/s1.asn1', startLine: 91, symbols: ['HandoverRestrictionList'] })
    const routine = best((await index.search('member_timeout')).hits)
    expect(routine).toMatchObject({ path: 'apps/queue/src/queue_listener.erl', startLine: 95, symbols: ['member_timeout'] })
  })

  it('passwords in a unit and in a template are not kept', async () => {
    const { hits } = await index.search('REDIS_PASSWORD password environment')
    expect(hits.map(h => h.path)).toEqual(expect.arrayContaining(['units/session.service', 'chart/templates/_bootstrap.yml.tpl']))
    expect(JSON.stringify(hits)).not.toContain('example-only')
    await index.save()
    expect(readdirSync(cacheDir).map(f => readFileSync(join(cacheDir, f), 'utf8')).join('')).not.toContain('example-only')
  })

  it('a template of an environment file or a key is left out as the file it makes', () => {
    for (const path of ['.env.template', 'gateway/.env.tpl', 'certs/rootCA.pem.template']) expect([path, classifyPath(path, 100)]).toEqual([path, 'ignored'])
    for (const path of ['nginx.conf.template', 'go.mod', 'bazel/external/lz4.BUILD', 'WORKSPACE', 'Containerfile', 'etc/openssl.cnf']) expect([path, classifyPath(path, 100)]).toEqual([path, 'indexed'])
    for (const path of ['Dockerfile.png', 'songs/intro.mod', 'robot.src', 'app.src']) expect([path, classifyPath(path, 100)]).not.toEqual([path, 'indexed'])
  })
})
