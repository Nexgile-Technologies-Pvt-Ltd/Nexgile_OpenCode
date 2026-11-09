/**
 * Add-in manifests (Office XML manifest format) for Excel and PowerPoint. Each adds a
 * "Nexgile" button to the Home tab that opens the task pane served by the local bridge.
 */

import type { OfficeHost } from '@nexgile/shared/office'

/** Fixed ids so reinstalling replaces the add-in instead of adding a second one. */
export const OFFICE_ADDIN_IDS: Record<OfficeHost, string> = {
  excel: '6f3d9a52-1c7e-4b8a-9e21-5a0c4d7b8e01',
  powerpoint: '6f3d9a52-1c7e-4b8a-9e21-5a0c4d7b8e02',
}

const HOST_NAME: Record<OfficeHost, { manifest: string; label: string }> = {
  excel: { manifest: 'Workbook', label: 'Excel' },
  powerpoint: { manifest: 'Presentation', label: 'PowerPoint' },
}

function xmlEscape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function officeManifestFileName(host: OfficeHost): string {
  return `nexgile-${host}.xml`
}

export function buildOfficeManifest(host: OfficeHost, port: number, version = '1.0.0.0'): string {
  const base = `https://localhost:${port}`
  const { manifest, label } = HOST_NAME[host]
  const taskpane = xmlEscape(`${base}/taskpane.html?host=${host}`)
  const icon = (size: number) => xmlEscape(`${base}/assets/icon-${size}.png`)
  // Office requires a four-part version.
  const parts = version.split(/[^0-9]+/).filter(Boolean).slice(0, 4)
  while (parts.length < 4) parts.push('0')
  const fullVersion = parts.join('.')
  return `<?xml version="1.0" encoding="UTF-8"?>
<OfficeApp xmlns="http://schemas.microsoft.com/office/appforoffice/1.1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bt="http://schemas.microsoft.com/office/officeappbasictypes/1.0" xmlns:ov="http://schemas.microsoft.com/office/taskpaneappversionoverrides" xsi:type="TaskPaneApp">
  <Id>${OFFICE_ADDIN_IDS[host]}</Id>
  <Version>${fullVersion}</Version>
  <ProviderName>Nexgile</ProviderName>
  <DefaultLocale>en-US</DefaultLocale>
  <DisplayName DefaultValue="Nexgile Code for ${label}"/>
  <Description DefaultValue="Work with the Nexgile Code agent on this ${host === 'excel' ? 'workbook' : 'presentation'}, with context shared between Excel, PowerPoint and the desktop app."/>
  <IconUrl DefaultValue="${icon(32)}"/>
  <HighResolutionIconUrl DefaultValue="${icon(64)}"/>
  <SupportUrl DefaultValue="${xmlEscape(base)}/"/>
  <AppDomains>
    <AppDomain>${xmlEscape(base)}</AppDomain>
  </AppDomains>
  <Hosts>
    <Host Name="${manifest}"/>
  </Hosts>
  <DefaultSettings>
    <SourceLocation DefaultValue="${taskpane}"/>
  </DefaultSettings>
  <Permissions>ReadWriteDocument</Permissions>
  <VersionOverrides xmlns="http://schemas.microsoft.com/office/taskpaneappversionoverrides" xsi:type="VersionOverridesV1_0">
    <Hosts>
      <Host xsi:type="${manifest}">
        <DesktopFormFactor>
          <ExtensionPoint xsi:type="PrimaryCommandSurface">
            <OfficeTab id="TabHome">
              <Group id="Nexgile.Group">
                <Label resid="Nexgile.GroupLabel"/>
                <Icon>
                  <bt:Image size="16" resid="Nexgile.Icon16"/>
                  <bt:Image size="32" resid="Nexgile.Icon32"/>
                  <bt:Image size="80" resid="Nexgile.Icon80"/>
                </Icon>
                <Control xsi:type="Button" id="Nexgile.OpenPane">
                  <Label resid="Nexgile.ButtonLabel"/>
                  <Supertip>
                    <Title resid="Nexgile.ButtonLabel"/>
                    <Description resid="Nexgile.ButtonTip"/>
                  </Supertip>
                  <Icon>
                    <bt:Image size="16" resid="Nexgile.Icon16"/>
                    <bt:Image size="32" resid="Nexgile.Icon32"/>
                    <bt:Image size="80" resid="Nexgile.Icon80"/>
                  </Icon>
                  <Action xsi:type="ShowTaskpane">
                    <TaskpaneId>Nexgile.Taskpane</TaskpaneId>
                    <SourceLocation resid="Nexgile.TaskpaneUrl"/>
                  </Action>
                </Control>
              </Group>
            </OfficeTab>
          </ExtensionPoint>
        </DesktopFormFactor>
      </Host>
    </Hosts>
    <Resources>
      <bt:Images>
        <bt:Image id="Nexgile.Icon16" DefaultValue="${icon(16)}"/>
        <bt:Image id="Nexgile.Icon32" DefaultValue="${icon(32)}"/>
        <bt:Image id="Nexgile.Icon80" DefaultValue="${icon(80)}"/>
      </bt:Images>
      <bt:Urls>
        <bt:Url id="Nexgile.TaskpaneUrl" DefaultValue="${taskpane}"/>
      </bt:Urls>
      <bt:ShortStrings>
        <bt:String id="Nexgile.GroupLabel" DefaultValue="Nexgile Code"/>
        <bt:String id="Nexgile.ButtonLabel" DefaultValue="Nexgile"/>
      </bt:ShortStrings>
      <bt:LongStrings>
        <bt:String id="Nexgile.ButtonTip" DefaultValue="Open Nexgile Code next to this document."/>
      </bt:LongStrings>
    </Resources>
  </VersionOverrides>
</OfficeApp>
`
}
