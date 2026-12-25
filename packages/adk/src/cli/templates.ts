/** What `init` writes. The files stand in `templates/`, and become part of the program when it is built. `{{name}}` is the name of the package. */
import manifest from '../../templates/agent/agent-package.yaml' with { type: 'text' }
import test from '../../templates/agent/broken-lamp.yaml' with { type: 'text' }
import ignored from '../../templates/agent/gitignore' with { type: 'text' }
import models from '../../templates/agent/models.yaml' with { type: 'text' }
import agent from '../../templates/agent/reader.yaml' with { type: 'text' }
import workflow from '../../templates/agent/sort-letter.yaml' with { type: 'text' }

/** From the path in the package to the text. */
export const AGENT_TEMPLATE: Readonly<Record<string, string>> = {
  'agent-package.yaml': manifest,
  'agents/reader.yaml': agent,
  'workflows/sort-letter.yaml': workflow,
  'tests/broken-lamp.yaml': test,
  'models.yaml': models,
  '.gitignore': ignored,
}
