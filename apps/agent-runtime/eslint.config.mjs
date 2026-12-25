// ESLint config: the shared base for the cloud and specs packages (eslint.platform.mjs, FND-02), also for the scripts and the attack tests
import base from '../../eslint.platform.mjs'

export default base.map((part) => (part.files ? { ...part, files: [...part.files, 'security/**/*.ts', 'scripts/**/*.ts'] } : part))
