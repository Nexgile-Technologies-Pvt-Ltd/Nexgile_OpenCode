import * as React from 'react'
import { usePlatform } from '../../context/PlatformContext'
import { resolveMarkdownFilePath, type FileOpenHandler } from './link-target'

interface LinkScope {
  directory?: string | null
  onFileClick?: FileOpenHandler
  onUrlClick?: (url: string, external?: boolean) => void
}

const LinkContext = React.createContext<LinkScope>({})

/** A project or chat supplies the context for links in its descendant Markdown views. */
export function MarkdownLinkScope({ children, directory, onFileClick, onUrlClick }: React.PropsWithChildren<LinkScope>) {
  const parent = React.useContext(LinkContext)
  const value = React.useMemo(() => ({
    directory: directory ?? parent.directory,
    onFileClick: onFileClick ?? parent.onFileClick,
    onUrlClick: onUrlClick ?? parent.onUrlClick,
  }), [directory, onFileClick, onUrlClick, parent])
  return <LinkContext.Provider value={value}>{children}</LinkContext.Provider>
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
  return { onFileClick: openFile, onUrlClick: scope.onUrlClick ?? onOpenUrl }
}
