import { cn } from '@/lib/utils'

/**
 * A file's path on one line that never hides the file's name: where there is no room, the folder is cut. Cut at its end, two files of
 * a Java service both read `ts-cancel-service/src/main/java/cancel/se…`.
 */
export function FilePath({ path, title = path, className }: { path: string; title?: string; className?: string }) {
  const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1
  return (
    <span className={cn('flex min-w-0', className)} title={title}>
      {at > 0 && <span className="min-w-0 truncate">{path.slice(0, at)}</span>}
      <span className={cn('truncate', at > 0 && 'max-w-full shrink-0')}>{path.slice(at)}</span>
    </span>
  )
}
