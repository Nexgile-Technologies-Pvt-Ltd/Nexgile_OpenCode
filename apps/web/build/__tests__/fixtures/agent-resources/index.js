// The two resource imports the shared screens make, from packages/agent-resources (FND-05)
import manifest from '../../../../../../packages/agent-resources/resources/artifact-kit/manifest.json'

const themes = import.meta.glob('../../../../../../packages/agent-resources/resources/themes/*.json', { eager: true })

console.log(Object.keys(themes).length + (manifest ? 1 : 0))
