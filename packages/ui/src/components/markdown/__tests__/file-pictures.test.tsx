import { describe, expect, it } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PlatformProvider } from '../../../context/PlatformContext'
import { drawJsonNull } from '../JsonNull'
import { Markdown } from '../Markdown'
import { otherServerOf } from '../WebPicture'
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
    expect(html).not.toContain('example.test/badge.svg')
  })

  it('a picture from another server is fetched only after a press: its address can carry something away', () => {
    expect(otherServerOf('https://example.test/a.png?said=secret')).toBe('example.test')
    expect(otherServerOf('https://example.test:8443/a.png', 'https://app.test/o/acme')).toBe('example.test:8443')
    // as a browser reads them
    expect(otherServerOf('//example.test/a.png', 'https://app.test/o/acme')).toBe('example.test')
    expect(otherServerOf('/\\example.test/a.png', 'https://app.test/o/acme')).toBe('example.test')
    expect(otherServerOf(' HTTPS://EXAMPLE.test/a.png', 'https://app.test/o/acme')).toBe('example.test')
    expect(otherServerOf('http://app.test/a.png', 'https://app.test/o/acme')).toBe('app.test')
    for (const own of ['/api/v1/a.png', 'https://app.test/a.png', 'images/a.png', 'data:image/png;base64,AAAA', 'blob:https://app.test/1', 'nexgile://a']) expect(otherServerOf(own, 'https://app.test/o/acme')).toBeNull()
    expect(otherServerOf('https://example.test/a.png', 'file:///opt/app/index.html')).toBe('example.test')

    const ways = ['![A](https://example.test/way.png)', '[![A](https://example.test/way.png)](https://other.test)', '![A](//example.test/way.png)', '<img src="https://example.test/way.png" alt="A">', '<img src="a.png" srcset="https://example.test/way.png 2x">',
      '<picture><source srcset="https://example.test/way.png"><img src="https://example.test/way.png" alt="A"></picture>', '<table background="https://example.test/way.png"><tr><td>A</td></tr></table>', '<p style="background:url(https://example.test/way.png)">A</p>',
      '<video poster="https://example.test/way.png"></video>', '<input type="image" src="https://example.test/way.png">', '<svg><image href="https://example.test/way.png"/></svg>', '$$\\includegraphics{https://example.test/way.png}$$']
    for (const text of ways) expect(renderToStaticMarkup(<Markdown>{text}</Markdown>), text).not.toMatch(/(?:src|srcset|poster|background|(?<!<a )href)="[^"]*way\.png|url\([^)]*way\.png/i)
    expect(renderToStaticMarkup(<Markdown>{ways[0]!}</Markdown>)).toContain('data-web-picture="example.test"')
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
