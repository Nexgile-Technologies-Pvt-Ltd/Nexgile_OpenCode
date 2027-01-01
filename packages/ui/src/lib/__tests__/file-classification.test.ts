import { describe, expect, test } from 'bun:test'
import { bundledLanguages } from 'shiki'
import { FILE_TYPES } from '@nexgile/shared/codebase-index/file-types'
import { getLanguageFromPath } from '../../components/code-viewer/language-map'
import { detectLinks } from '../../components/markdown/linkify'
import { classifyFile } from '../file-classification'
import { displayFileName, fileNameOfPath } from '../file-name'

describe('classifyFile: every type of text the product reads opens in the app (#1123)', () => {
  test('source of a phone network and its old call centre', () => {
    for (const path of ['feg/protos/s6a_proxy.proto', 'mme_app/mme_app_main.cc', 'core/kz_json.erl', 'include/kz.hrl', 'cobol/BILLING.cbl', 'copy/RATE.cpy', 'jobs/NIGHT.jcl', 'web/default.aspx', 'x.kts', 'main.tf', 'lib/Report.pm']) {
      expect(classifyFile(path)).toEqual({ type: 'code', canPreview: true })
    }
  })

  test('files known by their name, dot files, and settings', () => {
    expect(classifyFile('orc8r/cloud/Makefile').type).toBe('code')
    expect(classifyFile('C:\\src\\Dockerfile').type).toBe('code')
    expect(classifyFile('nms/README').type).toBe('text')
    expect(classifyFile('.gitignore').type).toBe('text')
    expect(classifyFile('nms/.env.local').type).toBe('text')
    expect(classifyFile('go.sum').type).toBe('text')
    expect(classifyFile('certs/rootCA.pem').type).toBe('text')
    expect(classifyFile('messages_de.properties').type).toBe('code')
  })

  test('what opened before opens as before', () => {
    expect(classifyFile('a.svg').type).toBe('image')
    expect(classifyFile('a.json5').type).toBe('json')
    expect(classifyFile('a.mdx').type).toBe('markdown')
    expect(classifyFile('a.pdf').type).toBe('pdf')
    expect(['a.glb', 'a.gltf', 'A.STL', 'a.obj'].map(name => classifyFile(name).type)).toEqual(['model', 'model', 'model', 'model'])
    expect(classifyFile('a.perl').canPreview).toBe(true)
    for (const path of ['a.zip', 'a.bin', 'a.docx', 'a.mp4', 'folder', '/Applications/Notes.app', 'my.folder/binary']) {
      expect(classifyFile(path)).toEqual({ type: null, canPreview: false })
    }
  })

  test('every type of the table has a preview, and its language is one the highlighter has', () => {
    for (const { extensions, names, language } of FILE_TYPES) {
      for (const file of [...extensions.filter(extension => extension !== 'app').map(extension => `file.${extension}`), ...(names ?? [])]) {
        expect([file, classifyFile(file).canPreview]).toEqual([file, true])
        const highlighted = getLanguageFromPath(file)
        expect([language, highlighted, highlighted === 'text' || highlighted in bundledLanguages]).toEqual([language, highlighted, true])
      }
    }
    expect(['a.proto', 'b.erl', 'c.hrl', 'd.cc', 'e.cs', 'f.cbl', 'Makefile', 'Dockerfile', 'g.php', 'h.ts'].map(file => getLanguageFromPath(file)))
      .toEqual(['proto', 'erlang', 'erlang', 'cpp', 'csharp', 'cobol', 'makefile', 'dockerfile', 'php', 'typescript'])
  })
})

describe('file names in running text', () => {
  const found = (text: string) => detectLinks(text).map(link => [link.type, link.url])

  test('a source file is a file, not a web address of a country', () => {
    expect(found('see MmeApp.cc and build.mk')).toEqual([['file', 'MmeApp.cc'], ['file', 'build.mk']])
    expect(found('see feg/protos/s6a_proxy.proto:12 and kz_json.hrl')).toEqual([['file', 'feg/protos/s6a_proxy.proto:12'], ['file', 'kz_json.hrl']])
  })

  test('a word with a dot in it is not a file, unless a folder is in front', () => {
    expect(found('the user.profile, this.settings and node.fs are read')).toEqual([])
    expect(found('it is in src/web.config')).toEqual([['file', 'src/web.config']])
  })

  test('the name of a program is not a file', () => {
    expect(found('written with Node.js, Vue.js and D3.js')).toEqual([])
    expect(found('print process.env and import.meta.env, and what process.env.HOME is')).toEqual([])
    expect(found('see staging.env and src/process.env')).toEqual([['file', 'staging.env'], ['file', 'src/process.env']])
    expect(found('os.name and req.user.name')).toEqual([])
    expect(found('www.jane.name and https://jane.name')).toEqual([['url', 'http://www.jane.name'], ['url', 'https://jane.name']])
    expect(found('written in node.js and src/Node.js')).toEqual([['file', 'node.js'], ['file', 'src/Node.js']])
  })
})

test('the name shown for a picture: a # belongs to a file, a query only to an address', () => {
  expect(displayFileName('/data/mast & #1 50%?.png')).toBe('mast & #1 50%?.png')
  expect(displayFileName('C:\\work\\mast #1.png')).toBe('mast #1.png')
  expect(displayFileName('https://example.com/a/mast.png?width=2#top')).toBe('mast.png')
})

test('a file attached to a chat has the name the person gave it, not the id it is stored under', () => {
  const id = 'eebc1b83-bb68-4f82-b650-73c9b30c4bb7'
  const folder = '/data/config/workspaces/cloud/.nexgile/sessions/261224-windy-canyon/attachments'
  expect(fileNameOfPath(`${folder}/${id}_pasted-text-1.txt`)).toBe('pasted-text-1.txt')
  expect(fileNameOfPath(`C:\\sessions\\a\\attachments\\${id}_mast_1.png`)).toBe('mast_1.png')
  expect(displayFileName(`${folder}/${id}_mast #1.png`)).toBe('mast #1.png')
  // The same letters anywhere else are the file's own name
  expect(fileNameOfPath(`/data/workspace/fixtures/${id}_order.json`)).toBe(`${id}_order.json`)
  expect(fileNameOfPath(`${folder}/${id}_`)).toBe(`${id}_`)
  expect(fileNameOfPath('src/lib/')).toBe('lib')
  expect(displayFileName('https://example.com/')).toBe('')
})
