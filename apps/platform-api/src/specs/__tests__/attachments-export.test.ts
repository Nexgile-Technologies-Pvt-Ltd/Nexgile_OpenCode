/**
 * SPC-17 step 7: images of spec documents in an export and an import (`../repo-sync/assets.ts`, `layout.ts`,
 * `paths.ts`): links to `assets/<id>-<name>` and back, byte for byte, the asset paths an export may write, and the
 * `assets/` files an import passes over.
 */
import { describe, expect, test } from 'bun:test'
import { assetIdsIn, attachmentIdsIn, fromAssetLinks, toAssetLinks } from '../repo-sync/assets.ts'
import { assetFiles, exportFiles } from '../repo-sync/export.ts'
import { listRepository } from '../repo-sync/import.ts'
import { exportPathAllowed } from '../repo-sync/paths.ts'
import type { LayoutSpec } from '../repo-sync/layout.ts'

const ORG = '11111111-1111-4111-8111-111111111111'
const OTHER_ORG = '99999999-9999-4999-8999-999999999999'
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const GONE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const url = (id: string, org = ORG) => `/api/v1/orgs/${org}/attachments/${id}`
const roots = { specsRoot: '.nexgile/specs', steeringRoot: '.nexgile/steering' }

const known = new Map([
  [A, { name: 'Login screen.png' }],
  [B, { name: '../../.github/workflows/x.yml.png' }],
])

const markdown = [
  '# Requirements',
  '',
  `The login page ![Login](${url(A)}) and the flow ![](${url(B)} "Flow").`,
  '',
  `Again: ![](${url(A)})`,
  '',
  `Gone: ![](${url(GONE)}) Elsewhere: ![](${url(A, OTHER_ORG)}) Web: ![](https://example.com/x.png)`,
  '',
].join('\n')

describe('links to assets and back', () => {
  test('AC6: each link to a known image points at its assets/ file; others are left as written', () => {
    const { markdown: out, used } = toAssetLinks(markdown, ORG, known)
    expect(used).toEqual([A, B])
    expect(out).toContain(`![Login](assets/${A}-Login-screen.png)`)
    expect(out).toContain(`![](assets/${B}-github-workflows-x.yml.png "Flow")`)
    expect(out).toContain(`Again: ![](assets/${A}-Login-screen.png)`)
    expect(out).toContain(`![](${url(GONE)})`)
    expect(out).toContain(`![](${url(A, OTHER_ORG)})`)
    expect(out).toContain('![](https://example.com/x.png)')
    expect(attachmentIdsIn(markdown, ORG)).toEqual([A, B, GONE])
    expect(assetIdsIn(out)).toEqual([A, B])
  })

  test('AC6: importing the exported text gives the stored Markdown byte for byte', () => {
    const exported = toAssetLinks(markdown, ORG, known).markdown
    expect(fromAssetLinks(exported, ORG, new Set([A, B]))).toBe(markdown)
    // an id the project does not hold stays a relative link (it shows its alt text)
    expect(fromAssetLinks(exported, ORG, new Set([A]))).toContain(`assets/${B}-github-workflows-x.yml.png`)
    // text without assets links is returned as it is
    expect(fromAssetLinks('plain', ORG, new Set([A]))).toBe('plain')
  })

  test('a link that only looks like one is not changed', () => {
    const text = `![](${url(A)}x) [link](${url(A)}/info) \`${url(A)}\``
    expect(toAssetLinks(text, ORG, known).markdown).toBe(text)
    expect(fromAssetLinks(`![](assets/${A}-x/../../y.png)`, ORG, new Set([A]))).toBe(`![](assets/${A}-x/../../y.png)`)
  })
})

describe('the paths of assets', () => {
  test('AC13: an asset goes to the spec folder’s assets/ only, with its id and a safe name', () => {
    expect(exportPathAllowed(`.nexgile/specs/login/assets/${A}-github-workflows-x.yml.png`, roots)).toBe(true)
    expect(exportPathAllowed(`.nexgile/specs/login/assets/../../.github/workflows/x.yml`, roots)).toBe(false)
    expect(exportPathAllowed(`.nexgile/specs/login/assets/x.png`, roots)).toBe(false)
    expect(exportPathAllowed(`.nexgile/specs/login/assets/${A}-a/b.png`, roots)).toBe(false)
    expect(exportPathAllowed(`.nexgile/steering/assets/${A}-x.png`, roots)).toBe(false)
    expect(exportPathAllowed(`.nexgile/specs/login/other/${A}-x.png`, roots)).toBe(false)
  })

  test('AC6, AC13: an export lays out the rewritten documents and one file per image used', () => {
    const spec: LayoutSpec = {
      id: 's1',
      slug: 'login',
      title: 'Login',
      type: 'feature',
      workflow: {},
      documents: [
        { id: 'd1', kind: 'requirements', name: null, markdown, revision: 3 },
        { id: 'd2', kind: 'design', name: null, markdown: `![](${url(B)})\n`, revision: 1 },
      ],
    }
    const files = exportFiles(roots, { specs: [spec], projectDocs: [] }, { orgId: ORG, known })
    const requirements = files.find((f) => f.path === '.nexgile/specs/login/requirements.md')!
    expect(requirements.content).toContain(`![Login](assets/${A}-Login-screen.png)`)
    const assets = assetFiles(roots, { specs: [spec] }, files, { orgId: ORG, known: new Map([...known].map(([id, a]) => [id, { ...a, id, objectId: `o-${id}`, sizeBytes: 2048 }])) })
    expect(assets.map((a) => [a.path, a.objectId])).toEqual([
      [`.nexgile/specs/login/assets/${A}-Login-screen.png`, `o-${A}`],
      [`.nexgile/specs/login/assets/${B}-github-workflows-x.yml.png`, `o-${B}`],
    ])
    for (const a of assets) expect(a.path.startsWith('.nexgile/specs/login/')).toBe(true)
  })
})

describe('an import', () => {
  test('passes over a spec folder’s assets/ files instead of refusing them', () => {
    const entry = (path: string) => ({ path, type: 'blob' as const, mode: '100644', sha: 'a'.repeat(40), size: 10 })
    const listing = listRepository([entry('.nexgile/specs/login/requirements.md'), entry(`.nexgile/specs/login/assets/${A}-Login-screen.png`), entry('.nexgile/specs/login/assets/notes.txt')], roots)
    expect([...listing.specs.get('login')!.keys()]).toEqual(['requirements.md'])
    expect(listing.refused).toEqual([])
  })
})
