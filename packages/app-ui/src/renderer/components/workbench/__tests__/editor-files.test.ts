import { expect, test } from 'bun:test'
import { isEditorTextFile } from '../editor-files'

test('source of any language the product reads opens in the editor; pictures, documents and Markdown keep their preview (#1123)', () => {
  for (const name of ['s6a_proxy.proto', 'kz_json.hrl', 'mme_app.cc', 'BILLING.CBL', 'Makefile', '.gitignore', 'go.sum', 'app.ts', 'a.json', 'server.log']) {
    expect([name, isEditorTextFile(name)]).toEqual([name, true])
  }
  for (const name of ['mast.png', 'logo.svg', 'README.md', 'contract.pdf', 'a.docx', 'a.zip', 'binary']) {
    expect([name, isEditorTextFile(name)]).toEqual([name, false])
  }
})
