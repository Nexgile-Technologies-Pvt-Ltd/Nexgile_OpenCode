/** The person's home folder on this computer, for paths that are shown with `~`. */
import * as React from 'react'

let home: string | null = null

export function useHomeFolder(): string {
  const [known, setKnown] = React.useState(home ?? '')
  React.useEffect(() => {
    if (home !== null) return
    let isOver = false
    window.electronAPI.getHomeDir().then(answer => { home = answer; if (!isOver) setKnown(answer) }, () => {})
    return () => { isOver = true }
  }, [])
  return known
}

export const withTilde = (path: string, homeFolder: string): string =>
  homeFolder && (path === homeFolder || /^[\\/]/.test(path.slice(homeFolder.length)) && path.startsWith(homeFolder)) ? `~${path.slice(homeFolder.length)}` : path
