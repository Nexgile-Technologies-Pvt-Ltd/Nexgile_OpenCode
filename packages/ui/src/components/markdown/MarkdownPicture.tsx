/**
 * A picture in Markdown. `![Overview](images/overview.svg)` names a file beside the text, which the page's own address
 * cannot reach: it is read through the platform, from the folder of the text (`MarkdownLinkScope`). A picture that
 * cannot be read (not there, too large) is a link with its description, which opens the file and so says why. One of
 * another server is fetched after a press only (`WebPicture.tsx`). Under `picturesAsLinks` no picture is asked for: one
 * of the web is a link to it, any other its description.
 */
import * as React from 'react'
import { usePlatform } from '../../context/PlatformContext'
import { describeFileLinkClick, markdownPictureFile, resolveMarkdownFilePath } from './link-target'
import { useMarkdownDirectory, useMarkdownLinks } from './MarkdownLinkScope'
import { AskedPicture, useServerToAsk } from './WebPicture'

export type MarkdownPictureProps = Pick<React.ImgHTMLAttributes<HTMLImageElement>, 'src' | 'alt' | 'title' | 'width' | 'height'>

export function MarkdownPicture({ src, alt, title, width, height }: MarkdownPictureProps) {
  const { onReadFileDataUrl } = usePlatform()
  const { onFileClick, onUrlClick, picturesAsLinks } = useMarkdownLinks()
  const directory = useMarkdownDirectory()
  const named = src ? markdownPictureFile(src) : null
  const file = named && resolveMarkdownFilePath(named, directory)
  const server = useServerToAsk(src)
  const [read, setRead] = React.useState<{ file: string; url: string | null } | null>(null)

  React.useEffect(() => {
    if (!file || !onReadFileDataUrl) return
    let current = true
    const done = (url: string | null) => { if (current) setRead({ file, url }) }
    onReadFileDataUrl(file).then(done, () => done(null))
    return () => { current = false }
  }, [file, onReadFileDataUrl])

  if (picturesAsLinks) {
    if (src && onUrlClick && /^https?:\/\//i.test(src)) return <PictureLink words={alt || src} title={title ?? src} onOpen={() => onUrlClick(src)} />
    return <span className="text-tertiary" title={title}>{alt || src}</span>
  }
  if (!named || !file || !onReadFileDataUrl) {
    return server ? <AskedPicture server={server} alt={alt} /> : <img src={src} alt={alt} title={title} width={width} height={height} referrerPolicy="no-referrer" />
  }
  const url = read?.file === file ? read.url : undefined
  if (url) return <img src={url} alt={alt} title={title} width={width} height={height} />
  const words = alt || named
  if (url === undefined || !onFileClick) return <span className="text-tertiary" title={title}>{words}</span>
  return <PictureLink words={words} title={title ?? named} onOpen={event => onFileClick(named, describeFileLinkClick(event))} />
}

function PictureLink({ words, title, onOpen }: { words: string; title: string; onOpen: (event: React.MouseEvent) => void }) {
  return (
    <button
      type="button"
      title={title}
      className="cursor-pointer text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-current"
      onClick={event => {
        // `[![Overview](overview.svg)](page.md)`: the picture's own file, not the link around it
        event.preventDefault()
        event.stopPropagation()
        onOpen(event)
      }}
    >
      {words}
    </button>
  )
}
