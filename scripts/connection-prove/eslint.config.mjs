// ESLint config: the shared base for the cloud and specs packages (eslint.platform.mjs, FND-02)
import base from '../../eslint.platform.mjs'

export default base.map((part) => (part.files ? { ...part, files: ['**/*.ts'] } : part))
