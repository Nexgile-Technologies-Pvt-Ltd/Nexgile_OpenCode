import * as React from 'react'
import { usePlatform } from '../../context/PlatformContext'
import { folderOfFile, resolveMarkdownFilePath, type FileOpenHandler } from './link-target'

interface LinkScope {
  directory?: string | null
  onFileClick?: FileOpenHandler
  onUrlClick?: (url: string, external?: boolean) => void
  /** No picture is loaded: one of the web is a link to it, so that showing the text tells its server nothing about the reader. */
  picturesAsLinks?: boolean
}

const LinkContext = React.createContext<LinkScope>({})

/** A project or chat supplies the context for links in its descendant Markdown views. */
export function MarkdownLinkScope({ children, directory, onFileClick, onUrlClick, picturesAsLinks }: React.PropsWithChildren<LinkScope>) {
  const parent = React.useContext(LinkContext)
  const value = React.useMemo(() => ({
    directory: directory ?? parent.directory,
    onFileClick: onFileClick ?? parent.onFileClick,
    onUrlClick: onUrlClick ?? parent.onUrlClick,
    picturesAsLinks: picturesAsLinks ?? parent.picturesAsLinks,
  }), [directory, onFileClick, onUrlClick, picturesAsLinks, parent])
  return <LinkContext.Provider value={value}>{children}</LinkContext.Provider>
}

/**
 * The text of a file: its links and pictures start in the folder the file is in, as on GitHub. `onFileClick` opens a
 * link, else what the views around it use.
 */
export function MarkdownFileScope({ children, filePath, onFileClick }: React.PropsWithChildren<{ filePath: string; onFileClick?: FileOpenHandler }>) {
  const around = useMarkdownLinks()
  const open = onFileClick ?? around.onFileClick
  const directory = folderOfFile(filePath)
  const openFromFile = React.useMemo<FileOpenHandler | undefined>(
    () => open && ((path, click) => open(resolveMarkdownFilePath(path, directory), click)),
    [open, directory],
  )
  return <MarkdownLinkScope directory={directory} onFileClick={openFromFile}>{children}</MarkdownLinkScope>
}

/** The folder that relative addresses of the Markdown start from. */
export function useMarkdownDirectory(): string | null | undefined {
  return React.useContext(LinkContext).directory
}

export function useMarkdownLinks() {
  const scope = React.useContext(LinkContext)
  const { onOpenFile, onOpenUrl } = usePlatform()
  const openFile = React.useMemo<FileOpenHandler | undefined>(() => {
    if (scope.onFileClick) return scope.onFileClick
    const directory = scope.directory
    if (!directory || !onOpenFile) return onOpenFile
    return (path, click) => {
      onOpenFile(resolveMarkdownFilePath(path, directory), click)
    }
  }, [scope.onFileClick, scope.directory, onOpenFile])
  return { onFileClick: openFile, onUrlClick: scope.onUrlClick ?? onOpenUrl, picturesAsLinks: scope.picturesAsLinks ?? false }
}
