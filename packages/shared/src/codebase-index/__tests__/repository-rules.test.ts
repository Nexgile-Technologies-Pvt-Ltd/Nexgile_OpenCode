/**
 * CIX-5: which files of a repository are its own code: the folders that look copied or generated, the names and first
 * lines of generated files, `.gitattributes`, `.nexgileignore`, the project's choices, and which of them decides.
 */
import { describe, expect, test } from 'bun:test'
import {
  cleanFolderPath,
  contentFactsOf,
  contentReportOf,
  leavesCodeOut,
  LFS_LABEL,
  RepositoryRules,
  RULE_FILES_MAX,
  ruleFilesOf,
  saysGenerated,
  type ContentReason,
  type RepositoryRulesInput,
} from '../repository-rules.ts'

const many = (folder: string, n: number, ext = 'go'): string[] => Array.from({ length: n }, (_, i) => `${folder}/f${i}.${ext}`)

/** What the rules say of each file, as `indexed`, or the reason with its label. */
function verdicts(files: readonly string[], input: Omit<RepositoryRulesInput, 'files'> = {}): (path: string) => string {
  const rules = new RepositoryRules({ files, ...input })
  return path => {
    if (!files.includes(path)) throw new Error(`not in the fixture: ${path}`)
    const v = rules.verdict(path, 100)
    return v.verdict === 'indexed' ? 'indexed' : `${v.verdict}${v.label === null ? '' : `:${v.label}`}`
  }
}

describe('whether code was left out (HLP-4)', () => {
  const leaves = (read: number, ...groups: Array<[string, string | null, number]>) => leavesCodeOut(read, { files: groups.reduce((n, g) => n + g[2], 0), groups: groups.map(([reason, label, files]) => ({ reason, label, files })) })

  test('no room for a file, or a file that is too large, is missing code', () => {
    expect(leaves(50_000, ['over_limit', null, 1])).toBe(true)
    expect(leaves(50_000, ['too_large', '.java', 1])).toBe(true)
  })

  test('pictures, libraries, generated files, what Git LFS keeps and an empty repository are not', () => {
    expect(leaves(0)).toBe(false)
    expect(leaves(10)).toBe(false)
    expect(leaves(0, ['binary', '.png', 40])).toBe(false)
    expect(leaves(10, ['binary', '.png', 400], ['dependency', 'node_modules', 9_000], ['generated', 'dist', 30], ['lock_file', '.lock', 1], ['ignored', null, 7], ['too_large', LFS_LABEL, 3])).toBe(false)
  })

  test('files of a type nothing reads are when they are more than one in twenty; names without an extension never', () => {
    expect(leaves(95, ['unknown_type', '.pas', 5])).toBe(false)
    expect(leaves(94, ['unknown_type', '.pas', 6])).toBe(true)
    expect(leaves(94, ['unknown_type', '.pas', 3], ['unknown_type', '.xyz', 3])).toBe(true)
    expect(leaves(1, ['unknown_type', '', 2])).toBe(false)
  })
})

describe('folders by their name and what is in them', () => {
  /** Each shape: the files, one of them, and what the rules say of it. */
  const SHAPES: Array<[shape: string, files: string[], path: string, expected: string]> = [
    // copied folders need a sign
    ["Go's vendor with modules.txt", ['main.go', 'vendor/modules.txt', ...many('vendor/github.com/a/b', 3)], 'vendor/github.com/a/b/f1.go', 'dependency:vendor'],
    ['a shop with a module for its vendors', ['src/app.go', ...many('src/vendor', 5)], 'src/vendor/f1.go', 'indexed'],
    ['a vendor module with one licence of its own', ['src/vendor/LICENSE', ...many('src/vendor', 5)], 'src/vendor/f1.go', 'indexed'],
    ['a vendor module that keeps one library', ['src/vendor/lib/LICENSE', ...many('src/vendor', 20)], 'src/vendor/f1.go', 'indexed'],
    ['licences of two libraries', ['vendor/a/LICENSE', 'vendor/b/COPYING.txt', ...many('vendor/a', 3)], 'vendor/a/f1.go', 'dependency:vendor'],
    ['two licences of one library', ['vendor/a/LICENSE', 'vendor/a/COPYING', ...many('vendor/a', 3)], 'vendor/a/f1.go', 'indexed'],
    ['package files of two libraries', ['third_party/a/package.json', 'third_party/b/setup.py', 'third_party/a/x.js'], 'third_party/a/x.js', 'dependency:third_party'],
    ["Composer's list", ['vendor/composer/installed.json', 'vendor/acme/a.php'], 'vendor/acme/a.php', 'dependency:vendor'],
    ["Godep's list", ['Godeps/Godeps.json', 'Godeps/_workspace/src/a.go'], 'Godeps/_workspace/src/a.go', 'dependency:Godeps'],
    ['a list deeper down is not the list', ['vendor/x/modules.txt', ...many('vendor', 3)], 'vendor/f1.go', 'indexed'],
    ['minified files', ['public/vendor/jquery.min.js', 'public/vendor/jquery.js'], 'public/vendor/jquery.js', 'dependency:vendor'],
    ['one minified file among twenty of its own', ['web/vendor/x.min.js', ...many('web/vendor', 20, 'ts')], 'web/vendor/f1.ts', 'indexed'],
    ['external without a sign', many('src/external', 3), 'src/external/f1.go', 'indexed'],
    ['third-party with two package files', ['third-party/a/Cargo.toml', 'third-party/b/Cargo.toml', 'third-party/a/lib.rs'], 'third-party/a/lib.rs', 'dependency:third-party'],
    ['extern with two licences', ['extern/zlib/LICENSE.md', 'extern/png/LICENCE', 'extern/zlib/a.c'], 'extern/zlib/a.c', 'dependency:extern'],
    ['jspm_packages with two package files', ['jspm_packages/a/package.json', 'jspm_packages/b/package.json', 'jspm_packages/a/i.js'], 'jspm_packages/a/i.js', 'dependency:jspm_packages'],
    ['a folder called Vendor', ['Vendor/a/LICENSE', 'Vendor/b/LICENSE', 'Vendor/a/x.cs'], 'Vendor/a/x.cs', 'dependency:Vendor'],
    // generated folders need none
    ['dist', ['dist/app.js', 'src/app.ts'], 'dist/app.js', 'generated:dist'],
    ['dist of a package of a monorepo', ['packages/a/dist/i.js'], 'packages/a/dist/i.js', 'generated:dist'],
    ['generated', ['src/Generated/Api.cs'], 'src/Generated/Api.cs', 'generated:Generated'],
    ['gen', ['src/main/java/gen/A.java'], 'src/main/java/gen/A.java', 'generated:gen'],
    ['__generated__', ['web/__generated__/q.ts'], 'web/__generated__/q.ts', 'generated:__generated__'],
    ['obj', ['App/obj/project.json'], 'App/obj/project.json', 'generated:obj'],
    // built ones do
    ['build with a team’s own scripts', ['build/release.sh', 'build/webpack.config.js'], 'build/release.sh', 'indexed'],
    ['build with a bundle', ['build/static/js/main.3f2a1b9c.js', 'build/static/js/main.3f2a1b9c.js.map', 'build/index.html'], 'build/index.html', 'generated:build'],
    ['bin with scripts and one program', ['bin/run.sh', 'bin/deploy.sh', 'bin/tool.jar'], 'bin/run.sh', 'indexed'],
    [".NET's bin", ['App/bin/Debug/App.dll', 'App/bin/Debug/App.pdb', 'App/bin/Debug/App.deps.json', 'App/bin/Debug/settings.json'], 'App/bin/Debug/settings.json', 'generated:bin'],
    ["Maven's target", ['target/classes/A.class', 'target/classes/B.class', 'target/classes/app.yml'], 'target/classes/app.yml', 'generated:target'],
    ['target with plans', ['docs/target/2027.md', 'docs/target/2028.md'], 'docs/target/2027.md', 'indexed'],
    ['out with an exported site', ['out/_next/app-9f86d081884c7d65.js', 'out/_next/page-60303ae22b998861.js', 'out/index.html'], 'out/index.html', 'generated:out'],
    // what the names do not mean
    ['a file called vendor', ['src/vendor'], 'src/vendor', 'unknown_type:'],
    ['names that only start like one', ['distribution/a.ts', 'vendors/a/LICENSE', 'vendors/b/LICENSE', 'vendors/a/x.ts'], 'vendors/a/x.ts', 'indexed'],
    ['signs in a folder that is never entered', ['vendor/node_modules/a/package.json', 'vendor/node_modules/b/package.json', 'vendor/x.ts'], 'vendor/x.ts', 'indexed'],
    ['a folder never entered inside a copied one', ['vendor/modules.txt', 'vendor/node_modules/a/i.js'], 'vendor/node_modules/a/i.js', 'dependency:node_modules'],
    ['the folder nearest the root names the reason', ['vendor/modules.txt', 'vendor/a/dist/i.js'], 'vendor/a/dist/i.js', 'dependency:vendor'],
    ['a copied folder inside a generated one', ['dist/vendor/modules.txt', 'dist/vendor/a.js'], 'dist/vendor/a.js', 'generated:dist'],
    ['a copied folder inside one that is not', ['src/vendor/third_party/a/LICENSE', 'src/vendor/third_party/b/LICENSE', 'src/vendor/own.go'], 'src/vendor/own.go', 'dependency:vendor'],
    ['other scripts', ['文件/vendor/modules.txt', '文件/vendor/a.go'], '文件/vendor/a.go', 'dependency:vendor'],
    // files by name
    ['protocol buffers in Go', ['api/x.pb.go'], 'api/x.pb.go', 'generated'],
    ['protocol buffers in Python', ['api/x_pb2.py'], 'api/x_pb2.py', 'generated'],
    ['the services of protocol buffers in Python', ['api/x_pb2_grpc.py'], 'api/x_pb2_grpc.py', 'generated'],
    ['Dart', ['lib/user.g.dart'], 'lib/user.g.dart', 'generated'],
    ['*.generated.*', ['src/api.generated.ts'], 'src/api.generated.ts', 'generated'],
    ["a .NET form's designer half", ['Forms/Main.Designer.cs'], 'Forms/Main.Designer.cs', 'generated'],
    ['a designer file of another language', ['src/theme.designer.ts'], 'src/theme.designer.ts', 'indexed'],
    ['a minified page', ['web/index.min.html'], 'web/index.min.html', 'generated'],
    ['a name that only looks like one', ['src/generated.ts', 'src/min.js', 'src/pb.go'], 'src/generated.ts', 'indexed'],
  ]
  for (const [shape, files, path, expected] of SHAPES) {
    test(`${shape}: ${path} is ${expected}`, () => expect(verdicts(files)(path)).toBe(expected))
  }
  test('at least 40 shapes', () => expect(SHAPES.length).toBeGreaterThanOrEqual(40))
})

describe('which rule decides', () => {
  const files = ['vendor/modules.txt', 'vendor/a/a.go', 'vendor/ours/b.go', 'vendor/ours/deep/c.go', 'dist/app.js', 'dist/logo.png', 'dist/go.sum', 'src/api.pb.go', 'src/main.go', 'node_modules/x/i.js', '.gitattributes', '.nexgileignore', 'src/.gitattributes']
  const root = (text: string) => ({ ruleFiles: [{ path: '.gitattributes', text }] })

  test('.gitattributes wins over folders and names, each attribute for its own rules', () => {
    const v = verdicts(files, root('vendor/ours/** linguist-vendored=false\ndist/** -linguist-generated\n*.pb.go linguist-generated=false\nsrc/main.go linguist-generated\n'))
    expect(v('vendor/a/a.go')).toBe('dependency:vendor')
    expect(v('vendor/ours/deep/c.go')).toBe('indexed')
    expect(v('dist/app.js')).toBe('indexed')
    // counted by the rules, and still no text and no code
    expect(v('dist/logo.png')).toBe('binary')
    expect(v('dist/go.sum')).toBe('lock_file')
    expect(v('src/api.pb.go')).toBe('indexed')
    expect(v('src/main.go')).toBe('generated:.gitattributes')
    // an attribute about generated files says nothing of copied ones
    expect(verdicts(files, root('vendor/** linguist-generated=false\n'))('vendor/a/a.go')).toBe('dependency:vendor')
    expect(verdicts(files, root('vendor/** linguist-vendored=false\ndist/** linguist-vendored=false\n'))('dist/app.js')).toBe('generated:dist')
  })

  test('a deeper .gitattributes and a later line have the last word; `!name` takes it back to the rules', () => {
    const v = verdicts(files, { ruleFiles: [{ path: 'src/.gitattributes', text: '*.go linguist-generated=false\n' }, { path: '.gitattributes', text: '*.go linguist-generated\n' }] })
    expect(v('src/api.pb.go')).toBe('indexed')
    expect(v('vendor/a/a.go')).toBe('generated:.gitattributes')
    expect(verdicts(files, root('*.go linguist-generated\nsrc/** !linguist-generated\n'))('src/main.go')).toBe('indexed')
    expect(verdicts(files, root('*.go linguist-generated\nsrc/** !linguist-generated\n'))('src/api.pb.go')).toBe('generated')
  })

  test("the project's setting wins over .gitattributes; the deepest folder with a choice decides", () => {
    const attributes = root('src/** linguist-generated\n')
    const v = verdicts(files, { ...attributes, rules: { choices: [{ folder: 'vendor', choice: 'count' }, { folder: 'vendor/ours', choice: 'leave_out' }, { folder: 'vendor/ours/deep', choice: 'count' }, { folder: 'src', choice: 'count' }, { folder: 'node_modules', choice: 'count' }] } })
    expect(v('vendor/a/a.go')).toBe('indexed')
    expect(v('vendor/ours/b.go')).toBe('setting:ours')
    expect(v('vendor/ours/deep/c.go')).toBe('indexed')
    expect(v('src/api.pb.go')).toBe('indexed')
    // a folder that is never entered stays out
    expect(v('node_modules/x/i.js')).toBe('dependency:node_modules')
    // a choice holds for the folder, not for names that start like it
    expect(verdicts(['src2/a.ts', 'src/a.ts'], { rules: { choices: [{ folder: 'src', choice: 'leave_out' }] } })('src2/a.ts')).toBe('indexed')
  })

  test('.nexgileignore wins over everything but the folders that are never entered', () => {
    const v = verdicts(files, {
      ruleFiles: [{ path: '.nexgileignore', text: 'SRC/\n!dist/\n!node_modules/\n!vendor/a/\n' }, { path: '.gitattributes', text: 'dist/** linguist-generated\n' }],
      rules: { choices: [{ folder: 'src', choice: 'count' }, { folder: 'dist', choice: 'leave_out' }] },
    })
    expect(v('src/main.go')).toBe('ignored:.nexgileignore')
    expect(v('dist/app.js')).toBe('indexed')
    expect(v('dist/logo.png')).toBe('binary')
    expect(v('vendor/a/a.go')).toBe('indexed')
    expect(v('vendor/ours/b.go')).toBe('dependency:vendor')
    expect(v('node_modules/x/i.js')).toBe('dependency:node_modules')
  })

  test('what the runner read of a file: the header counts unless someone said otherwise, binary content always', () => {
    const content = contentFactsOf({ generated: ['src/main.go', 'gen2/'], binary: ['src/data.ts'], too_large: ['src/lfs.ts'] })
    const all = [...files, 'gen2/a/b.ts', 'src/data.ts', 'src/lfs.ts', 'src/logo.png']
    expect(verdicts(all, { content })('src/main.go')).toBe('generated')
    expect(verdicts(all, { content })('gen2/a/b.ts')).toBe('generated')
    expect(verdicts(all, { content })('src/data.ts')).toBe('binary')
    expect(verdicts(all, { content })('src/lfs.ts')).toBe('too_large')
    expect(verdicts(all, { content, rules: { choices: [{ folder: 'src', choice: 'count' }] } })('src/main.go')).toBe('indexed')
    expect(verdicts(all, { content, rules: { choices: [{ folder: 'src', choice: 'count' }] } })('src/data.ts')).toBe('binary')
    expect(verdicts(all, { content, ...root('src/** linguist-generated=false\n') })('src/main.go')).toBe('indexed')
    const rules = new RepositoryRules({ files: all, content, ...root('src/api.pb.go linguist-generated=false\n'), rules: { choices: [{ folder: 'gen2', choice: 'count' }] } })
    expect([rules.asksHeader('src/main.go'), rules.asksHeader('src/api.pb.go'), rules.asksHeader('gen2/a/b.ts'), rules.asksHeader('db/schema.sql')]).toEqual([true, false, false, false])
  })

  test('code that Oracle encoded is left out as that, whatever a choice, an attribute or an ignore file says (CIX-4)', () => {
    const plsql = ['db/pay.plb', 'db/pay.pks', 'db/pay.sql', 'db/gen.ts']
    const content = contentFactsOf({ generated: ['db/pay.plb', 'db/gen.ts'] })
    expect(plsql.map(verdicts(plsql, { content }))).toEqual(['generated:wrapped', 'indexed', 'indexed', 'generated'])
    expect(new RepositoryRules({ files: plsql, content }).verdict('db/pay.plb', 10)).toEqual({ verdict: 'generated', label: 'wrapped', cause: 'type' })
    expect(plsql.map(verdicts(plsql, { content, rules: { choices: [{ folder: 'db', choice: 'count' }] } }))).toEqual(['generated:wrapped', 'indexed', 'indexed', 'indexed'])
    expect(plsql.map(verdicts(plsql, { content, ...root('* linguist-generated=false\n') }))).toEqual(['generated:wrapped', 'indexed', 'indexed', 'indexed'])
    expect(verdicts(plsql, { content, ruleFiles: [{ path: '.nexgileignore', text: '!*.plb\n' }] })('db/pay.plb')).toBe('generated:wrapped')
    expect(verdicts(plsql, { content, rules: { choices: [{ folder: 'db', choice: 'leave_out' }] } })('db/pay.plb')).toBe('setting:db')
    // no folder's rule: the list of folders of the settings does not show it
    expect(new RepositoryRules({ files: plsql, content }).ruleFolders(plsql.map(path => ({ path, size: 10 }))).map(r => r.files)).toEqual([1])
    expect(verdicts(plsql, { content, rules: { choices: [], off: true } })('db/pay.plb')).toBe('indexed')
  })

  test('RPO-11: a file kept in Git LFS is a large file: by what the runner read, and in a list of blobs by .gitattributes', () => {
    const lfs = ['db/plan.sql', 'db/own.sql', 'db/logo.png', 'src/a.ts', 'dist/b.sql']
    const attributes = root('*.sql filter=lfs diff=lfs merge=lfs -text\ndb/own.sql -filter\n*.png filter=lfs\n*.ts filter=other\n')
    // the blobs of Git: what is so small and kept there is a pointer; what has a reason of its own by its name keeps it
    expect(lfs.map(verdicts(lfs, { ...attributes, blobs: true }))).toEqual(['too_large:Git LFS', 'indexed', 'binary', 'indexed', 'generated:dist'])
    // a checkout can have the real content: only the runner's look at the file says it
    expect(lfs.map(verdicts(lfs, attributes))).toEqual(['indexed', 'indexed', 'binary', 'indexed', 'generated:dist'])
    const content = contentFactsOf({ pointer: ['db/own.sql', 'src/'] })
    expect(lfs.map(verdicts(lfs, { content }))).toEqual(['indexed', 'too_large:Git LFS', 'binary', 'too_large:Git LFS', 'generated:dist'])
    // a blob that is no pointer by its size was committed as it is
    const rules = new RepositoryRules({ files: lfs, ...attributes, blobs: true })
    expect([1023, 1024, 5_000_000, null].map(size => rules.verdict('db/plan.sql', size))).toEqual([
      { verdict: 'too_large', label: 'Git LFS', cause: 'type' },
      { verdict: 'indexed', label: null, cause: null },
      { verdict: 'too_large', label: null, cause: 'type' },
      { verdict: 'too_large', label: 'Git LFS', cause: 'type' },
    ])
    // a choice of the project cannot bring back what is not there
    expect(verdicts(lfs, { ...attributes, blobs: true, rules: { choices: [{ folder: 'db', choice: 'count' }] } })('db/plan.sql')).toBe('too_large:Git LFS')
  })

  test('switched off: only what held before the rules, and the ignore file', () => {
    const v = verdicts([...files, 'web/a.min.js'], {
      rules: { choices: [{ folder: 'src', choice: 'leave_out' }], off: true },
      content: contentFactsOf({ generated: ['src/main.go'] }),
      ruleFiles: [{ path: '.gitattributes', text: '*.go linguist-generated\n' }, { path: '.nexgileignore', text: 'dist/\n' }],
    })
    expect(['vendor/a/a.go', 'src/main.go', 'src/api.pb.go'].map(v)).toEqual(['indexed', 'indexed', 'indexed'])
    expect(v('web/a.min.js')).toBe('generated')
    expect(v('dist/app.js')).toBe('ignored:.nexgileignore')
    expect(v('node_modules/x/i.js')).toBe('dependency:node_modules')
  })

  test('a size over the limit, and a size that is not known', () => {
    const rules = new RepositoryRules({ files: ['a.ts'], maxBytes: 10 })
    expect([rules.verdict('a.ts', 11).verdict, rules.verdict('a.ts', 10).verdict, rules.verdict('a.ts', null).verdict]).toEqual(['too_large', 'indexed', 'indexed'])
  })
})

describe('saysGenerated: a comment in the first five lines', () => {
  const YES: Array<[path: string, text: string]> = [
    ['api.go', '// Code generated by protoc. DO NOT EDIT.\npackage api'],
    ['m.py', '# Generated by Django 4.2.1 on 2026-01-02 10:00\nfrom django'],
    ['a.cs', '//------------------------------------------------------------------------------\n// <auto-generated>\n//     This code was generated by a tool.'],
    ['a.vb', "'------\n' <auto-generated>\n"],
    ['c.ts', '/**\n * This file was automatically generated by openapi-typescript.\n */'],
    ['c.ts', '/*\nAuto-generated by a script\n*/'],
    ['c.ts', '/* eslint-disable */\n/* AUTO-GENERATED FILE */\n'],
    ['h.js', '/**\n * @generated SignedSource<<abc>>\n */'],
    ['x.php', '<?php /* This class was generated by the builder */\n'],
    ['x.xml', '<?xml version="1.0"?>\n<!--\n  generated by a tool\n-->'],
    ['p.html', '<!-- Generated by javadoc (17) -->\n<html>'],
    ['r.md', '<!-- This page is auto-generated: do not change it -->\n# Commands'],
    ['s.sh', '#!/bin/sh\n\n# DO NOT EDIT\n'],
    ['t.py', '"""\nThis module was generated by a tool.\n"""'],
    ['h.hs', '{- Generated by Happy -}'],
    ['k.kt', '\uFEFF// This TypeScript file is generated by us'],
  ]
  const NO: Array<[path: string, text: string]> = [
    ['a.ts', 'const banner = "generated by a tool"'],
    ['a.ts', '// Ids are generated by the database, never by the client.\n'],
    ['a.ts', '/** Handles auto-generated ids. */'],
    ['a.go', 'package a\n\n\n\n\n// Code generated by protoc. DO NOT EDIT.'],
    ['r.md', '# How a report is generated by the service\n'],
    ['r.md', '# Generated by hand\n'],
    ['n.txt', '# This file is autogenerated by pip-compile\n'],
    ['dump.sql', '-- Generated by Oracle SQL Developer\ncreate table a (id int);'],
    ['message_en.properties', '#Generated by Eclipse Messages Editor (Eclipse Babel)\n\nbill.too.high = The bill is over the limit'],
    ['texts.properties', '#Generated by ResourceBundle Editor (http://eclipse-rbe.sourceforge.net)\nyes = Yes'],
    ['db/schema.rb', '# This file is auto-generated from the current state of the database.\n'],
    ['c.json', '{"comment": "auto-generated by x"}'],
    ['a.ts', '/* a note */ const x = 1\nauto-generated by nothing\n'],
    ['a.ts', '// do not edit this without the team\n'],
    ['mail.ts', '// write to me@generated.test\n'],
    ['empty.ts', ''],
  ]
  for (const [path, text] of YES) test(`${path}: ${JSON.stringify(text.slice(0, 60))} says so`, () => expect(saysGenerated(path, text.split('\n'))).toBe(true))
  for (const [path, text] of NO) test(`${path}: ${JSON.stringify(text.slice(0, 60))} does not`, () => expect(saysGenerated(path, text.split('\n'))).toBe(false))

  test('a line of 300,000 characters takes no time', () => {
    const start = performance.now()
    for (const line of [`// ${'a '.repeat(150_000)}`, `// this ${'x '.repeat(150_000)}generated`, '/*'.repeat(150_000)]) expect(saysGenerated('a.ts', [line, line, line, line, line])).toBe(false)
    expect(performance.now() - start).toBeLessThan(200)
  })
})

describe('the folders of the setting', () => {
  test('each folder with its reason and its sign; single files at the highest folder that has only such files', () => {
    const files = [
      'vendor/modules.txt', 'vendor/a/a.go', 'vendor/a/b.go', 'vendor/a/logo.png', 'dist/app.js', 'src/main.go', 'src/api/x.pb.go', 'src/api/y.pb.go', 'src/api/own.go',
      'src/client/a.ts', 'src/client/deep/b.ts', 'legacy/old.go', 'tools/ours/x.go', 'node_modules/x/i.js', 'top.pb.go', '.gitattributes',
    ]
    const rules = new RepositoryRules({
      files,
      ruleFiles: [{ path: '.gitattributes', text: 'legacy/** linguist-generated\n' }],
      content: contentFactsOf({ generated: ['src/client/'] }),
      rules: { choices: [{ folder: 'tools', choice: 'leave_out' }, { folder: 'tools/ours', choice: 'count' }, { folder: 'gone', choice: 'leave_out' }] },
    })
    const rows = rules.ruleFolders(files.map(path => ({ path, size: 10 })))
    expect(rows.map(r => [r.path, r.cause, r.verdict, r.sign, r.files, r.code, r.partial, r.choice])).toEqual([
      ['vendor', 'folder', 'dependency', 'library_list', 4, 3, false, null],
      ['src/api', 'file_name', 'generated', null, 2, 2, true, null],
      ['src/client', 'header', 'generated', null, 2, 2, false, null],
      ['', 'file_name', 'generated', null, 1, 1, true, null],
      ['dist', 'folder', 'generated', 'name', 1, 1, false, null],
      ['legacy', 'attributes', 'generated', null, 1, 1, false, null],
      ['node_modules', 'always', 'dependency', null, 1, 0, false, null],
      ['tools/ours', 'setting', 'indexed', null, 1, 1, false, 'count'],
      ['gone', 'setting', 'setting', null, 0, 0, false, 'leave_out'],
      ['tools', 'setting', 'setting', null, 0, 0, false, 'leave_out'],
    ])
  })

  test('a folder an ignore file leaves out is one row, also with a choice made before it, which does not hold', () => {
    const files = ['old/a.ts', 'old/b.ts', 'kept/c.ts', 'kept/skip.ts', '.nexgileignore']
    const ruleFiles = [{ path: '.nexgileignore', text: 'old/\nskip.ts\n' }]
    for (const choice of ['count', 'leave_out'] as const) {
      const rows = new RepositoryRules({ files, ruleFiles, rules: { choices: [{ folder: 'old', choice }] } }).ruleFolders(files.map(path => ({ path, size: 10 })))
      expect(rows.map(r => [r.path, r.cause, r.files, r.partial, r.choice])).toEqual([['old', 'ignore_file', 2, false, choice], ['kept', 'ignore_file', 1, true, null]])
    }
    // a counted folder: the file the ignore file leaves out is not one of its files, and the row about it has no choice
    const rows = new RepositoryRules({ files, ruleFiles, rules: { choices: [{ folder: 'kept', choice: 'count' }] } }).ruleFolders(files.map(path => ({ path, size: 10 })))
    expect(rows.map(r => [r.path, r.cause, r.files, r.choice])).toEqual([['old', 'ignore_file', 2, null], ['kept', 'ignore_file', 1, null], ['kept', 'setting', 1, 'count']])
  })

  test('a folder the index need not watch: nothing in it can be counted', () => {
    const files = ['vendor/modules.txt', 'vendor/a/a.go', 'dist/a.js', 'src/a.go']
    const plain = new RepositoryRules({ files })
    expect(['vendor', 'vendor/a', 'dist', 'src', 'node_modules', ''].map(f => plain.leavesOutFolder(f))).toEqual([true, true, true, false, true, false])
    expect(new RepositoryRules({ files, rules: { choices: [{ folder: 'vendor/a', choice: 'count' }] } }).leavesOutFolder('vendor')).toBe(false)
    expect(new RepositoryRules({ files, ruleFiles: [{ path: '.gitattributes', text: 'vendor/a/** -linguist-vendored' }] }).leavesOutFolder('vendor')).toBe(false)
    expect(new RepositoryRules({ files, ruleFiles: [{ path: '.nexgileignore', text: '!vendor/a/' }] }).leavesOutFolder('vendor')).toBe(false)
    expect(new RepositoryRules({ files, rules: { choices: [{ folder: 'src', choice: 'leave_out' }] } }).leavesOutFolder('src')).toBe(true)
  })

  test('the files whose coming or going can change the verdict on others', () => {
    const rules = new RepositoryRules({ files: [] })
    expect(['a/.gitattributes', '.nexgileignore', 'vendor/a/LICENSE', 'vendor/modules.txt', 'bin/a.dll', 'src/LICENSE', 'vendor/a.go', 'dist/a.min.js'].map(p => rules.isSign(p))).toEqual([true, true, true, true, true, false, false, false])
    expect(rules.isSign('vendor/a.go', true)).toBe(true)
  })
})

describe('the rule files and the choices', () => {
  test('the files nearest the root first, at most 40, none in a folder that is never entered', () => {
    const paths = ['z/.gitattributes', '.nexgileignore', 'node_modules/a/.gitattributes', '.gitattributes', 'a/b/.gitattributes', 'a/.nexgileignore', 'a/gitattributes', ...Array.from({ length: 60 }, (_, i) => `m/n/o/d${String(i).padStart(2, '0')}/.gitattributes`)]
    const found = ruleFilesOf(paths)
    expect(found).toHaveLength(RULE_FILES_MAX)
    expect(found.slice(0, 6)).toEqual(['.gitattributes', '.nexgileignore', 'a/.nexgileignore', 'z/.gitattributes', 'a/b/.gitattributes', 'm/n/o/d00/.gitattributes'])
  })

  test('a folder as a person writes it', () => {
    expect([' src/vendor/ ', './src', 'src\\vendor', '文件/x', 'a b'].map(cleanFolderPath)).toEqual(['src/vendor', 'src', 'src/vendor', '文件/x', 'a b'])
    expect(['', '/', '.', './', '/etc', '../x', 'a/../b', 'a//b', '.git', 'a/.GIT/b', 'a\nb', 'x'.repeat(1001)].map(cleanFolderPath)).toEqual(Array.from({ length: 12 }, () => null))
  })
})

describe('the report of what the runner read', () => {
  test('a folder whose files all have one reason is one row; the rows for most files come first', () => {
    const all = ['gen/a/1.ts', 'gen/a/2.ts', 'gen/b/3.ts', 'src/x.ts', 'src/y.ts', 'top.ts', 'mix/a.ts', 'mix/b.ts']
    const found = new Map<string, ContentReason>([['gen/a/1.ts', 'generated'], ['gen/a/2.ts', 'generated'], ['gen/b/3.ts', 'generated'], ['src/x.ts', 'binary'], ['top.ts', 'generated'], ['mix/a.ts', 'generated'], ['mix/b.ts', 'binary']])
    const { report, cut } = contentReportOf(found, all, 10)
    expect(report).toEqual({ generated: ['gen/', 'mix/a.ts', 'top.ts'], binary: ['mix/b.ts', 'src/x.ts'] })
    expect(cut).toBe(false)
    const facts = contentFactsOf(report)
    for (const path of all) expect([path, facts.reasonOf(path)]).toEqual([path, found.get(path)])
    expect(contentReportOf(found, all, 1)).toEqual({ report: { generated: ['gen/'] }, cut: true })
    expect(contentReportOf(new Map(), all, 1)).toEqual({ report: {}, cut: false })
  })
})

test('100,000 files of a repository take less than three seconds', () => {
  const files: string[] = []
  for (let i = 0; i < 100_000; i++) files.push(i % 3 === 0 ? `vendor/github.com/o${i % 97}/r${i % 13}/pkg/f${i}.go` : `services/s${i % 211}/internal/d${i % 17}/f${i}.go`)
  files.push('vendor/modules.txt')
  const start = performance.now()
  const rules = new RepositoryRules({ files, ruleFiles: [{ path: '.gitattributes', text: Array.from({ length: 50 }, (_, i) => `services/s${i}/**/f*7.go linguist-generated`).join('\n') }] })
  let counted = 0
  for (const f of files) if (rules.verdict(f, 10).verdict === 'indexed') counted++
  expect(rules.ruleFolders(files.map(path => ({ path, size: 10 })))[0]).toMatchObject({ path: 'vendor', files: 33_335 })
  expect(counted).toBeGreaterThan(60_000)
  expect(performance.now() - start).toBeLessThan(3_000)
})
