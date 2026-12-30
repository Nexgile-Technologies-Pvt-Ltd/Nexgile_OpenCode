/**
 * The "Templates" tab of a project's settings (DOC-5): the text each kind of new document starts from. Every project
 * member reads them; project admins and owners edit one and save it, or take the built-in text back. Existing documents
 * never change. Organisation owners and admins also switch to the organisation's templates, which projects created
 * afterwards copy.
 *
 * With `specs.full_depth` (DPH-2) the page has a tab for each kind of page, in the order in which people write them
 * (`TemplateTabs`). Without it every type stands in one list (`TemplateList`), and the page of a feature is not there.
 *
 * GRN-9: the project's writing standard for requirements (`WritingStandardSettings`) sits above the list. SGN-3: the
 * organisation's Word template (`WordTemplateSettings`) sits under it.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TEMPLATE_TYPES, type SpecProjectDetail, type TemplateTypeName } from '@nexgile/platform-client'
import { useSetFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { SpecsProblemNotice } from '../components/parts'
import { ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ScopePicker } from './ScopePicker'
import { TemplateList } from './TemplateList'
import { TemplatePlaceholders } from './TemplatePlaceholders'
import { TemplateTabs } from './TemplateTabs'
import { useTemplate, type TemplateScope } from './use-template'
import { WordTemplateSettings } from './WordTemplateSettings'
import { WritingStandardSettings } from './WritingStandardSettings'

export interface TemplatesSettingsProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  onNotAllowed(): void
}

export function TemplatesSettings(props: TemplatesSettingsProps) {
  const fullDepth = useSetFlag('specs.full_depth', props.org.orgId)
  return fullDepth ? <TemplateTabs {...props} /> : <AllTemplates {...props} />
}

function AllTemplates({ org, project, client, onNotAllowed }: TemplatesSettingsProps) {
  const { t } = useTranslation()
  const [scope, setScope] = useState<TemplateScope>('project')
  const [selected, setSelected] = useState<TemplateTypeName>(TEMPLATE_TYPES[0])
  const template = useTemplate({ org, project, client, scope, selected, onNotAllowed })

  return (
    <div className="flex min-w-0 flex-col gap-5" data-templates-settings="" data-template-scope={scope}>
      <ProjectSettingsHeading title={t('specs.project.templates.title')} description={t('specs.project.templates.description')}>
        <TemplatePlaceholders />
      </ProjectSettingsHeading>

      {scope === 'project' && <WritingStandardSettings orgId={org.orgId} project={project} client={client} onNotAllowed={onNotAllowed} onSaved={template.followStandard} />}

      <ScopePicker org={org} template={template} onScope={setScope} />
      {template.list.status === 'error' && <SpecsProblemNotice problem={template.list.problem} onRetry={() => void template.loadList()} />}
      <TemplateList template={template} selected={selected} onSelect={setSelected} />

      <WordTemplateSettings org={org} client={client} />
    </div>
  )
}
