/**
 * CIX-3: pages and templates in the index, on the made-up order desk (`infra/dev/fixtures/jsp-demo`): the rule that only
 * a page holds is found by the words of a question, a condition and a form are named in the hit, a `.vm` file that is no
 * template is counted as an unknown type, and a template's own passwords and generated notes are read as such.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CodebaseIndex, type CodebaseSearchHit } from '../codebase-index.ts'
import { classifyPath } from '../file-rules.ts'
import { contentFactsOf, RepositoryRules, saysGenerated } from '../repository-rules.ts'

const DESK = join(import.meta.dir, '../../../../../infra/dev/fixtures/jsp-demo')
const VIEWS = 'src/main/webapp/WEB-INF/views/orders'

let root: string
let cacheDir: string
const indexes: CodebaseIndex[] = []

function write(rel: string, content: string) {
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  writeFileSync(join(root, rel), content)
}
function open(options: ConstructorParameters<typeof CodebaseIndex>[1] = {}) {
  const index = new CodebaseIndex(root, { watch: false, cacheDir: null, ...options })
  indexes.push(index)
  return index
}
const best = (hits: readonly CodebaseSearchHit[]) => hits.reduce((a, b) => (b.score > a.score ? b : a))
const filesIn = () => readdirSync(root, { recursive: true, encoding: 'utf8' }).map(f => f.replaceAll('\\', '/')).filter(f => statSync(join(root, f)).isFile())

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'template-index-'))
  cacheDir = mkdtempSync(join(tmpdir(), 'template-cache-'))
  cpSync(DESK, root, { recursive: true })
})
afterEach(() => {
  for (const index of indexes.splice(0)) index.dispose()
  rmSync(root, { recursive: true, force: true })
  rmSync(cacheDir, { recursive: true, force: true })
})

describe('an order desk in Java with JSP pages', () => {
  it('finds "Only managers can approve" in approve.jsp by "approve manager"', async () => {
    const hit = best((await open().search('approve manager')).hits)
    expect(hit.path).toBe(`${VIEWS}/approve.jsp`)
    expect(hit.text).toContain('Only managers can approve an order.')
    expect(hit.symbols).toEqual(["if hasRole('MANAGER')", 'form /orders/{order.id}/approve', 'if order.total > 5000', "if !hasRole('MANAGER')"])
  })

  it('finds a rule by its field, by its value and by the words around it', async () => {
    const index = open()
    const found = async (query: string) => best((await index.search(query)).hits).path
    // a field of the form
    expect(await found('second manager name')).toBe(`${VIEWS}/approve.jsp`)
    // the mails and the page of Facelets
    expect(await found('pallet delivery total')).toBe('src/main/resources/mail/order-approved.ftl')
    expect(await found('order age cancelled')).toBe('src/main/resources/mail/reminder.vm')
    expect(await found('days since delivery return')).toBe('src/main/webapp/returns.xhtml')
  })

  it('a condition or form named in the question makes its page stronger than the same words elsewhere', async () => {
    write('a/said.jsp', '<p>refund supervisor</p>\n')
    write('b/rule.jsp', '<c:if test="${user.supervisor}"><p>refund</p></c:if>\n')
    const { hits } = await open().search('refund supervisor')
    expect(best(hits).path).toBe('b/rule.jsp')
    // and not once for each button: a page that asks for the role twenty times is no better than one that asks once
    write('c/many.jsp', '<c:if test="${user.supervisor}"><p>refund</p></c:if>\n'.repeat(20))
    const again = (await open().search('refund supervisor')).hits
    const score = (path: string) => again.find(h => h.path === path)!.score
    expect(score('c/many.jsp') / score('b/rule.jsp')).toBeLessThan(1.6)
    expect(again.find(h => h.path === 'c/many.jsp')!.symbols).toEqual(['if user.supervisor'])
  })

  it('names a condition that starts with unless or disabled as it is', async () => {
    write('x.hbs', '{{#unless order.locked}}zebra{{/unless}}\n')
    write('y.xhtml', '<h:commandButton value="zebra" disabled="#{order.locked}"/>\n')
    const { hits } = await open().search('zebra')
    expect(hits.map(h => h.symbols)).toEqual(expect.arrayContaining([['unless order.locked'], ['disabled when order.locked']]))
  })

  it('counts a .vm file that is no template as an unknown type, on the runner and by its report', async () => {
    const index = open({ tracked: true })
    await index.ensureReady()
    const files = filesIn()
    expect(index.status().fileCount).toBe(files.length - 1)
    expect(await index.leftOut(files.map(path => ({ path, size: 10 })))).toEqual({ files: 1, groups: [{ reason: 'unknown_type', label: '.vm', files: 1 }] })
    expect((await index.search('push constant')).hits.map(h => h.path)).not.toContain('tools/sum.vm')
    // it becomes a template, and is read
    write('tools/sum.vm', '#set( $total = 1 )\npush constant $total\n')
    await index.refresh()
    expect((await index.search('push constant')).hits.map(h => h.path)).toContain('tools/sum.vm')
  })

  it('keeps a symbol and its fields across a restart', async () => {
    const first = open({ cacheDir })
    const before = await first.search('secondManager comment')
    await first.save()
    first.dispose()
    const after = await open({ cacheDir }).search('secondManager comment')
    expect(after.hits).toEqual(before.hits)
  })

  it('masks a password of a template before it is kept', async () => {
    write('deploy/app.properties.j2', 'db.url=jdbc:postgresql://desk:example-only-1@db.test/desk\ndb.password={{ vault_password }}\napi.secret=example-only-2\n')
    write('web/login.jsp', '<% String password = "example-only-3"; %>\n<c:if test="${user.locked}">zebra</c:if>\n')
    const index = open({ cacheDir })
    const { hits } = await index.search('password secret db url zebra', { maxHits: 50, maxHitsPerFile: 50 })
    const text = hits.map(h => h.text).join('\n')
    expect(text).toContain('db.password=')
    expect(text).toContain('[REDACTED]')
    expect(text).not.toMatch(/example-only/)
    await index.save()
    const stored = readdirSync(cacheDir).map(f => readFileSync(join(cacheDir, f), 'utf8')).join('')
    expect(stored).toContain('user.locked')
    expect(stored).not.toMatch(/example-only/)
  })
})

describe('which templates are read', () => {
  it('a template of an environment file or of a key is left out as the file it makes', () => {
    for (const path of ['.env.erb', 'config/.env.j2', '.env.production.njk', 'tls/server.key.j2', 'tls/ca.pem.erb', 'a/store.p12.liquid']) expect([path, classifyPath(path, 100)]).toEqual([path, 'ignored'])
    for (const path of ['app.yml.erb', 'environment.j2', 'keys.jsp', 'views/.hidden.hbs']) expect([path, classifyPath(path, 100)]).toEqual([path, 'indexed'])
    // other templates stay unknown, and are counted with their ending
    for (const path of ['a.tmpl', 'a.gohtml']) expect([path, classifyPath(path, 100)]).toEqual([path, 'unknown_type'])
  })

  it("only a comment of the template's own language says that a tool wrote it", () => {
    const GENERATED: Array<[string, string]> = [
      ['a.jsp', '<%-- Generated by the form builder. DO NOT EDIT --%>'], ['a.jsp', '<!-- generated by JasperReports -->'], ['a.xhtml', '<!-- This file is auto-generated -->'],
      ['a.ftl', '<#-- @generated -->'], ['a.vm', '## Generated by the wizard'], ['a.vm', '#*\n * This file was generated by the wizard\n *#'], ['a.erb', '<%# Generated by scaffold %>'],
      ['a.haml', '-# Generated by scaffold'], ['a.slim', '/ Generated by scaffold'], ['a.pug', '//- Generated by scaffold'], ['a.hbs', '{{!-- DO NOT EDIT --}}'], ['a.twig', '{# Generated by maker #}'],
      ['a.liquid', '{% comment %} Generated by the theme editor {% endcomment %}'], ['a.blade.php', '{{-- Generated by the wizard --}}'], ['a.cfm', '<!--- Generated by the wizard --->'], ['a.tld', '<!-- Generated by XDoclet -->'],
    ]
    for (const [path, text] of GENERATED) expect([path, text, saysGenerated(path, text.split('\n'))]).toEqual([path, text, true])
    const OUTPUT: Array<[string, string]> = [
      ['nginx.conf.erb', '# Generated by Chef. DO NOT EDIT'], ['app.conf.j2', '# This file is auto-generated by Ansible'], ['a.java.ftl', '// Generated by the template. DO NOT EDIT'], ['a.html.erb', '<!-- generated by the site -->'],
      ['a.vm', '/* Generated by $tool */'], ['a.jsp', '<p>Generated by the form builder</p>'], ['a.twig', '{# lists what was generated by the job #}'],
    ]
    for (const [path, text] of OUTPUT) expect([path, text, saysGenerated(path, text.split('\n'))]).toEqual([path, text, false])
    // an unfinished comment
    expect(saysGenerated('a.jsp', ['<%-- Generated by the form builder', 'and more'])).toBe(true)
  })

  it('the report of the runner gives the same verdict to platform-api, whatever a choice says', () => {
    const files = ['tools/sum.vm', 'mail/a.vm', 'asm/a.vm', 'asm/b.vm']
    const rules = (choice?: 'count' | 'leave_out') => new RepositoryRules({ files, content: contentFactsOf({ unknown_type: ['tools/sum.vm', 'asm/'] }), ...(choice ? { rules: { choices: [{ folder: 'asm', choice }] } } : {}) })
    expect(files.map(f => rules().verdict(f, 10).verdict)).toEqual(['unknown_type', 'indexed', 'unknown_type', 'unknown_type'])
    expect(rules().verdict('tools/sum.vm', 10)).toEqual({ verdict: 'unknown_type', label: '.vm', cause: 'type' })
    // counting the folder does not make its files templates
    expect(rules('count').verdict('asm/a.vm', 10).verdict).toBe('unknown_type')
    expect(rules('leave_out').verdict('asm/a.vm', 10).verdict).toBe('setting')
  })
})
