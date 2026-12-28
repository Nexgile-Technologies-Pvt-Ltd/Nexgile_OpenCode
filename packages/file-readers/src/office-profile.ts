/**
 * The settings LibreOffice runs with (DRD-11): an old file must not run a macro, reach the network or bring in another
 * file. Each conversion gets a new user profile that holds only this file (`old-office.ts`).
 *
 * Without them LibreOffice asks the web for each linked picture of a `.doc` file: `old-office.test.ts` shows that it does
 * not with them.
 */

/** Settings of one group, by name. */
const SETTINGS: ReadonlyArray<{ path: string; values: Readonly<Record<string, string>> }> = [
  {
    path: '/org.openoffice.Office.Common/Security/Scripting',
    values: { DisableMacrosExecution: 'true', DisableActiveContent: 'true', DisablePythonRuntime: 'true', MacroSecurityLevel: '3', BlockUntrustedRefererLinks: 'true' },
  },
  // 2 is "never": linked text and linked cells keep what the file holds
  { path: '/org.openoffice.Office.Writer/Content/Update', values: { Link: '2' } },
  { path: '/org.openoffice.Office.Calc/Content/Update', values: { Link: '2' } },
  // 1 is "never": the numbers of a workbook are the ones it was saved with
  { path: '/org.openoffice.Office.Calc/Formula/Load', values: { OOXMLRecalcMode: '1', ODFRecalcMode: '1' } },
]

/** What opens addresses (http, https, WebDAV, CMIS) in LibreOffice: taken out, so that nothing can ask the network. */
const REMOTE_PROVIDERS = ['Provider3', 'Provider4', 'Provider4a', 'Provider12', 'Provider12a', 'Provider12b', 'Provider43']
const PROVIDERS = '/org.openoffice.ucb.Configuration/ContentProviders/Local/SecondaryKeys/Office/ProviderData'

/** `registrymodifications.xcu` of the profile. */
export const OFFICE_PROFILE = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">',
  ...SETTINGS.flatMap(({ path, values }) => Object.entries(values).map(([name, value]) => `<item oor:path="${path}"><prop oor:name="${name}" oor:op="fuse"><value>${value}</value></prop></item>`)),
  ...REMOTE_PROVIDERS.map((name) => `<item oor:path="${PROVIDERS}"><node oor:name="${name}" oor:op="remove"/></item>`),
  '</oor:items>',
  '',
].join('\n')
