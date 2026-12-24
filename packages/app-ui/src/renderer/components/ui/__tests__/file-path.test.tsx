import { describe, expect, it } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { FilePath } from '../file-path'

/** The parts of a drawn path: what stands in each, and whether it gives way when there is no room */
const parts = (path: string) => [...renderToStaticMarkup(<FilePath path={path} />).matchAll(/<span class="([^"]*)">([^<]*)<\/span>/g)]
  .map(([, classes, text]) => ({ text, givesWay: !classes!.split(' ').includes('shrink-0') }))

describe('FilePath', () => {
  it('cuts the folder and keeps the name of the file, which tells two files of a service apart', () => {
    expect(parts('ts-cancel-service/src/main/java/cancel/service/CancelServiceImpl.java')).toEqual([
      { text: 'ts-cancel-service/src/main/java/cancel/service/', givesWay: true },
      { text: 'CancelServiceImpl.java', givesWay: false },
    ])
    expect(parts('C:\\work\\app\\main.ts')).toEqual([{ text: 'C:\\work\\app\\', givesWay: true }, { text: 'main.ts', givesWay: false }])
  })

  it('a file in the top folder is its name alone, and the whole path is in the tooltip', () => {
    expect(parts('README.md')).toEqual([{ text: 'README.md', givesWay: true }])
    expect(renderToStaticMarkup(<FilePath path="docs/a.md" title="/data/docs/a.md" />)).toContain('title="/data/docs/a.md"')
  })
})
