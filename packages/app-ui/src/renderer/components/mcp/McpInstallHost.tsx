/**
 * Shows the MCP install confirmation (#69) when a nexgilecode://mcp/install link arrives. The
 * dialog itself is loaded only then, so it adds nothing to startup.
 */

import * as React from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { MCP_INSTALL_REQUEST_EVENT, takePendingMcpInstall, type McpInstallRequest } from '@/lib/mcp-install-request'

const McpInstallDialog = lazyPart(() => import('./McpInstallDialog'))

export function McpInstallHost({ workspaceId }: { workspaceId: string | null | undefined }) {
  const [request, setRequest] = React.useState<McpInstallRequest | null>(null)

  React.useEffect(() => {
    // A link that arrived before this mounted (the app was launched by it)
    const early = takePendingMcpInstall()
    if (early) setRequest(early)
    const onRequest = () => {
      const next = takePendingMcpInstall()
      if (next) setRequest(next)
    }
    window.addEventListener(MCP_INSTALL_REQUEST_EVENT, onRequest)
    return () => window.removeEventListener(MCP_INSTALL_REQUEST_EVENT, onRequest)
  }, [])

  if (!request || !workspaceId) return null
  return (
    <React.Suspense fallback={null}>
      <McpInstallDialog workspaceId={workspaceId} request={request} onClose={() => setRequest(null)} />
    </React.Suspense>
  )
}
