import { describe, expect, it } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PlatformProvider } from '../../../context/PlatformContext'
import { drawJsonNull } from '../JsonNull'
import { Markdown } from '../Markdown'
import { MarkdownFileScope, MarkdownLinkScope, useMarkdownDirectory, useMarkdownLinks } from '../MarkdownLinkScope'
import { folderOfFile, markdownPictureFile, resolveMarkdownFilePath } from '../link-target'

describe('links and pictures of a Markdown file', () => {
  it('start in the folder the file is in, also through "../"', () => {
    expect(folderOfFile('/work/cortex/docs/setup.md')).toBe('/work/cortex/docs')
    expect(folderOfFile('C:\\work\\docs\\setup.md')).toBe('C:\\work\\docs')
    expect(folderOfFile('README.md')).toBe('')
    expect(resolveMarkdownFilePath('../go.mod', '/work/cortex/docs')).toBe('/work/cortex/go.mod')
    expect(resolveMarkdownFilePath('../../a/./b.md', '/work/cortex/docs')).toBe('/work/a/./b.md')
    expect(resolveMarkdownFilePath('./../go.mod', 'C:\\work\\docs')).toBe('C:\\work/go.mod')
    // Nothing above the folder is known: the host decides what the path means
    expect(resolveMarkdownFilePath('../go.mod', 'docs')).toBe('docs/../go.mod')
    expect(resolveMarkdownFilePath('../../go.mod', '/work/..')).toBe('/work/../../../go.mod')
  })

  it('open through what the view around the file uses, with the path of the file they name', () => {
    const opened: string[] = []
    let directory: string | null | undefined
    let open: ReturnType<typeof useMarkdownLinks>['onFileClick']
    const Probe = () => {
      directory = useMarkdownDirectory()
      open = useMarkdownLinks().onFileClick
      return null
    }
    renderToStaticMarkup(
      <MarkdownLinkScope directory="/work/cortex" onFileClick={path => { opened.push(path) }}>
        <MarkdownFileScope filePath="/work/cortex/docs/setup.md"><Probe /></MarkdownFileScope>
      </MarkdownLinkScope>,
    )
    expect(directory).toBe('/work/cortex/docs')
    open?.('../go.mod')
    open?.('images/a.svg')
    expect(opened).toEqual(['/work/cortex/go.mod', '/work/cortex/docs/images/a.svg'])
  })

  it('a picture names a file of the repository or an address of the web', () => {
    expect(markdownPictureFile('images/overview.svg')).toBe('images/overview.svg')
    expect(markdownPictureFile('logo%20dark.png?raw=true#gh-dark-mode-only')).toBe('logo dark.png')
    expect(markdownPictureFile('https://example.test/a.png')).toBeNull()
    expect(markdownPictureFile('data:image/png;base64,AAAA')).toBeNull()
  })

  it('a picture that is a file is read through the platform, never asked for at the page\'s own address', () => {
    const text = '![Overview](images/overview.svg) ![Badge](https://example.test/badge.svg)\n\n<img src="logo.svg" alt="Logo">'
    const html = renderToStaticMarkup(
      <PlatformProvider actions={{ onReadFileDataUrl: async () => 'data:image/png;base64,AAAA' }}><Markdown>{text}</Markdown></PlatformProvider>,
    )
    expect(html).not.toContain('src="images/overview.svg"')
    expect(html).not.toContain('src="logo.svg"')
    expect(html).toContain('Overview')
    expect(html).toContain('src="https://example.test/badge.svg"')
  })
})

describe('null in a JSON tree', () => {
  it('is written as null, not left out', () => {
    expect(renderToStaticMarkup(<>{drawJsonNull({ className: 'w-rjv-value' }, { type: 'value' })}</>)).toContain('>null</span>')
    expect(drawJsonNull({}, { type: 'type' })).toBeNull()
  })

  it('no picture is loaded where the view around it wants none: one of the web is a link to it', () => {
    const text = '![Badge](https://example.test/badge.svg) ![](//example.test/b.png) ![Overview](images/overview.svg) ![x](data:image/png;base64,AAAA)\n\n`![1,2].length`'
    const html = renderToStaticMarkup(
      <PlatformProvider actions={{ onReadFileDataUrl: async () => 'data:image/png;base64,AAAA' }}>
        <MarkdownLinkScope picturesAsLinks onUrlClick={() => {}}><Markdown rawHtml={false}>{text}</Markdown></MarkdownLinkScope>
      </PlatformProvider>,
    )
    expect(html).not.toContain('<img')
    expect(html).toMatch(/<button[^>]*title="https:\/\/example\.test\/badge\.svg"[^>]*>Badge<\/button>/)
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).toContain('Overview')
    expect(html).toContain('![1,2].length')
  })
})
