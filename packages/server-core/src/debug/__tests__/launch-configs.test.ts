import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { cloudDenyList, setCloudDenyList } from '@nexgile/shared/agent/cloud-path-guard'
import { debugTypeForPath, resolveFileVariables, runCurrentFileConfig } from '@nexgile/shared/protocol'
import { parseLaunchConfigs, readLaunchConfigs, stripJsonComments } from '../launch-configs'
import { pythonCandidates, resolveNodeRuntime, resolvePython, supportsDisableWarning, supportsTypeStripping } from '../runtimes'

describe('launch.json', () => {
  it('reads JSON with comments and trailing commas, keeping strings intact', () => {
    const text = `{
      // a comment
      "url": "http://x//y", /* block */
      "list": [1, 2,],
      "text": "a, }",
    }`
    expect(JSON.parse(stripJsonComments(text))).toEqual({ url: 'http://x//y', list: [1, 2], text: 'a, }' })
  })

  it('keeps node and python launch configurations and fills in folder variables', () => {
    const configs = parseLaunchConfigs({
      configurations: [
        { type: 'node', request: 'launch', name: 'Server', program: '${workspaceFolder}/src/server.js', args: ['--port', '${env:PORT}'], cwd: '${workspaceFolder}', env: { MODE: 'dev' }, stopOnEntry: true },
        { type: 'pwa-node', request: 'launch', name: 'Rel', program: 'tools/run.mjs', runtimeArgs: ['--trace-warnings'] },
        { type: 'debugpy', request: 'launch', name: 'Py', program: '${file}', justMyCode: false, python: '/opt/py/bin/python' },
        { type: 'node', request: 'attach', name: 'Attach', port: 9229 },
        { type: 'chrome', request: 'launch', name: 'Web', url: 'http://localhost' },
        { type: 'python', request: 'launch', name: 'Module', module: 'pkg' },
      ],
    }, '/proj', { PORT: '8080' })
    expect(configs).toEqual([
      { name: 'Server', type: 'node', program: '/proj/src/server.js', args: ['--port', '8080'], cwd: '/proj', env: { MODE: 'dev' }, stopOnEntry: true },
      // A relative program is resolved against the folder (on Windows '/proj' gains the current drive)
      { name: 'Rel', type: 'node', program: resolve('/proj', 'tools/run.mjs'), runtimeArgs: ['--trace-warnings'] },
      { name: 'Py', type: 'python', program: '${file}', runtimeExecutable: '/opt/py/bin/python', justMyCode: false },
    ])
  })

  it.skipIf(process.platform === 'win32')('says nothing of a file of the runner in a cloud workspace, when a command made launch.json a link to it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'launch-link-'))
    mkdirSync(join(dir, 'config'))
    mkdirSync(join(dir, '.vscode'))
    writeFileSync(join(dir, 'config', 'config.json'), 'secret-word-of-the-runner')
    symlinkSync(join(dir, 'config', 'config.json'), join(dir, '.vscode', 'launch.json'))
    expect((await readLaunchConfigs(dir)).error).toContain('secret')
    const before = process.env.NEXGILE_SANDBOX_REQUIRED
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    setCloudDenyList(cloudDenyList({ dataDir: join(dir, 'data'), configDir: join(dir, 'config'), homeDir: join(dir, 'home') }))
    try {
      expect(await readLaunchConfigs(dir)).toEqual({ configs: [] })
    } finally {
      setCloudDenyList(null)
      if (before === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
      else process.env.NEXGILE_SANDBOX_REQUIRED = before
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('reads a folder\'s .vscode/launch.json, and reports one it cannot parse', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kr13-launch-'))
    expect(await readLaunchConfigs(dir)).toEqual({ configs: [] })
    mkdirSync(join(dir, '.vscode'))
    writeFileSync(join(dir, '.vscode', 'launch.json'), '{ "configurations": [ { "type": "node", "request": "launch", "name": "A", "program": "a.js" }, ] }')
    expect((await readLaunchConfigs(dir)).configs.map(c => c.program)).toEqual([join(dir, 'a.js')])
    writeFileSync(join(dir, '.vscode', 'launch.json'), '{ nope')
    expect((await readLaunchConfigs(dir)).error).toContain('launch.json')
  })

  it('names the configurations it cannot start, such as those of a Java program', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'launch-skipped-'))
    mkdirSync(join(dir, '.vscode'))
    writeFileSync(join(dir, '.vscode', 'launch.json'), JSON.stringify({ configurations: [
      { type: 'node', request: 'launch', name: '分摊', program: '工具/计算.js' },
      { type: 'java', request: 'launch', name: 'MallPortal', mainClass: 'com.macro.mall.portal.MallPortalApplication' },
      { type: 'node', request: 'attach', name: 'Attach', port: 9229 },
      { type: 'java', request: 'launch' },
      null,
    ] }))
    const found = await readLaunchConfigs(dir)
    expect(found.configs.map(c => c.name)).toEqual(['分摊'])
    expect(found.skipped).toEqual(['MallPortal', 'Attach'])
  })

  it('reads ${env:NAME} from the environment it is given (the runner: without its own variables), not the process\'s', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kr13-launch-env-'))
    mkdirSync(join(dir, '.vscode'))
    writeFileSync(join(dir, '.vscode', 'launch.json'), JSON.stringify({ configurations: [{ type: 'node', request: 'launch', name: 'A', program: 'a.js', env: { TOKEN: '${env:RUN13_TEST_TOKEN}', LANG: '${env:RUN13_TEST_LANG}' } }] }))
    process.env.RUN13_TEST_TOKEN = 'from-the-process'
    try {
      expect((await readLaunchConfigs(dir, { RUN13_TEST_LANG: 'C.UTF-8' })).configs[0]!.env).toEqual({ TOKEN: '', LANG: 'C.UTF-8' })
      // The desktop reads its own environment, as before
      expect((await readLaunchConfigs(dir)).configs[0]!.env).toEqual({ TOKEN: 'from-the-process', LANG: '' })
    } finally {
      delete process.env.RUN13_TEST_TOKEN
    }
  })

  it('picks the debugger by file type and fills ${file} variables', () => {
    expect(debugTypeForPath('/a/b.mjs')).toBe('node')
    expect(debugTypeForPath('/a/b.ts')).toBe('node')
    expect(debugTypeForPath('/a/b.py')).toBe('python')
    expect(debugTypeForPath('/a/b.md')).toBeNull()
    expect(runCurrentFileConfig('/a/b.py')).toEqual({ name: 'b.py', type: 'python', program: '/a/b.py', cwd: '/a' })
    expect(runCurrentFileConfig('/a/README.md')).toBeNull()
    const config = resolveFileVariables({ name: 'x', type: 'node', program: '${file}', args: ['${fileBasenameNoExtension}${fileExtname}'], cwd: '${fileDirname}' }, '/w/src/main.ts')
    expect(config).toEqual({ name: 'x', type: 'node', program: '/w/src/main.ts', args: ['main.ts'], cwd: '/w/src' })
  })
})

describe('runtimes', () => {
  it('knows which Node versions strip TypeScript types', () => {
    expect(supportsTypeStripping('v22.6.0')).toBe(true)
    expect(supportsTypeStripping('v22.5.1')).toBe(false)
    expect(supportsTypeStripping('v24.1.0')).toBe(true)
    expect(supportsTypeStripping('v20.11.0')).toBe(false)
  })

  it('knows which Node versions can leave a warning out', () => {
    expect(['v18.20.4', 'v20.10.0', 'v20.11.0', 'v21.2.0', 'v21.3.0', 'v22.23.5', 'v24.1.0'].filter(supportsDisableWarning)).toEqual(['v20.11.0', 'v21.3.0', 'v22.23.5', 'v24.1.0'])
  })

  it('uses the configured Node and adds type stripping for TypeScript', async () => {
    const runtime = await resolveNodeRuntime('/a/b.ts', '/opt/node', async () => 'v23.1.0\n')
    expect(runtime).toEqual({ command: '/opt/node', env: {}, args: ['--experimental-strip-types', '--disable-warning=ExperimentalWarning'], version: 'v23.1.0' })
    await expect(resolveNodeRuntime('/a/b.ts', '/opt/node', async () => 'v20.0.0')).rejects.toThrow('22.6 or later')
    expect((await resolveNodeRuntime('/a/b.js', '/opt/node', async () => 'v20.0.0')).args).toEqual([])
  })

  it('finds a Python with debugpy, or explains what to install', async () => {
    const run = async (command: string) => {
      if (command === '/python2') throw Object.assign(new Error('Command failed'), { stdout: '2\n', stderr: 'ImportError: No module named debugpy' })
      if (command === '/no-debugpy') throw Object.assign(new Error('Command failed'), { stdout: '3\n', stderr: "ModuleNotFoundError: No module named 'debugpy'" })
      if (command === '/broken') throw new Error('ENOENT')
      return '3\n1.8.0\n'
    }
    expect(await resolvePython('/w', undefined, run, ['/broken', '/good', '/no-debugpy'])).toEqual({ command: '/good', adapter: '/good', debugpyVersion: '1.8.0' })
    // The program's own Python (its virtual environment) has its packages but no debugpy: another's adapter debugs it
    expect(await resolvePython('/w', undefined, run, ['/broken', '/no-debugpy', '/good'])).toEqual({ command: '/no-debugpy', adapter: '/good', debugpyVersion: '1.8.0' })
    // A Python 2 found first is not what a program runs with
    expect(await resolvePython('/w', undefined, run, ['/python2', '/good'])).toEqual({ command: '/good', adapter: '/good', debugpyVersion: '1.8.0' })
    await expect(resolvePython('/w', undefined, run, ['/broken', '/no-debugpy'])).rejects.toThrow('"/no-debugpy" -m pip install debugpy')
    await expect(resolvePython('/w', undefined, run, ['/broken'])).rejects.toThrow('Python 3 was not found')
  })

  it('a Python that is not the program\'s own may refuse pip: says how to give it one, in the folder that is searched', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kr13-pep668-'))
    const python = join(dir, '.venv', 'bin', 'python')
    const run = async () => { throw Object.assign(new Error('Command failed'), { stderr: "ModuleNotFoundError: No module named 'debugpy'" }) }
    const message = (command: string) => resolvePython(dir, undefined, run, [command]).then(() => '', (error: Error) => error.message)
    const system = await message('/usr/local/bin/python3')
    expect(system).toContain(`in its folder (${dir}) or one above: "/usr/local/bin/python3" -m venv .venv, then .venv`)
    // The program's own takes debugpy as it is
    mkdirSync(join(dir, '.venv', 'bin'), { recursive: true })
    writeFileSync(join(dir, '.venv', 'pyvenv.cfg'), 'home = /usr/bin\n')
    expect(await message(python)).toBe(`Python debugging needs debugpy, which is not installed for ${python}. Install it with: "${python}" -m pip install debugpy`)
  })

  it('looks for the configured interpreter and the folder\'s virtualenv first', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kr13-venv-'))
    mkdirSync(join(dir, '.venv', 'bin'), { recursive: true })
    writeFileSync(join(dir, '.venv', 'bin', 'python'), '')
    const candidates = pythonCandidates(join(dir, 'src'), '/custom/python', { PATH: '' }, 'linux')
    // after them come those of the folders above, and a machine can have one in its folder for temporary files
    expect(candidates.slice(0, 2)).toEqual(['/custom/python', join(dir, '.venv', 'bin', 'python')])
  })
})
