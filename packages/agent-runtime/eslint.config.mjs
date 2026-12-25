// ESLint config: the shared base for the cloud and specs packages (eslint.platform.mjs, FND-02).
import base from '../../eslint.platform.mjs'

// the attack tests lie beside `src` (docs/security/agents-threat-model.md)
export default base.map(part => (part.files ? { ...part, files: [...part.files, 'security/**/*.ts'] } : part))
