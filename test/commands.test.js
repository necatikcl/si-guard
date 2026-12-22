import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { manifest, project } from './helpers.js'

const PROJECTS = {
  pnpm: { 'package.json': manifest(), 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n" },
  npm: { 'package.json': manifest(), 'package-lock.json': '{"lockfileVersion":3}' },
  yarn: { 'package.json': manifest(), 'yarn.lock': '# yarn lockfile v1\n' },
  berry: { 'package.json': manifest({ packageManager: 'yarn@4.5.0' }), 'yarn.lock': '__metadata:\n  version: 8\n' },
}

// sir switches off the install that pnpm can start before a script.
const RUN = 'pnpm [--config.verify-deps-before-run=false] [run]'

// One column per manager, in the order above. "sfw>" stands for the firewall, "-" for a refusal.
const TABLE = [
  ['si', 'sfw> pnpm [i]', 'sfw> npm [i]', 'sfw> yarn [install]', 'sfw> yarn [install]'],
  ['si install', 'sfw> pnpm [i]', 'sfw> npm [i]', 'sfw> yarn [install]', 'sfw> yarn [install]'],
  ['si --frozen', 'sfw> pnpm [i] [--frozen-lockfile]', 'sfw> npm [ci]', 'sfw> yarn [install] [--frozen-lockfile]', 'sfw> yarn [install] [--immutable]'],
  ['si --prod', 'sfw> pnpm [i] [--prod]', 'sfw> npm [i] [--omit=dev]', 'sfw> yarn [install] [--prod]', '-'],
  ['si install --filter web', 'sfw> pnpm [i] [--filter] [web]', 'sfw> npm [i] [--filter] [web]', 'sfw> yarn [install] [--filter] [web]', 'sfw> yarn [install] [--filter] [web]'],
  ['si -w web --frozen', 'sfw> pnpm [i] [--frozen-lockfile] [-w] [web]', 'sfw> npm [ci] [-w] [web]', 'sfw> yarn [install] [--frozen-lockfile] [-w] [web]', 'sfw> yarn [install] [--immutable] [-w] [web]'],
  ['si add -w zod', 'sfw> pnpm [add] [-w] [zod]', 'sfw> npm [i] [-w] [zod]', 'sfw> yarn [add] [-w] [zod]', 'sfw> yarn [add] [-w] [zod]'],
  ['si zod', 'sfw> pnpm [add] [zod]', 'sfw> npm [i] [zod]', 'sfw> yarn [add] [zod]', 'sfw> yarn [add] [zod]'],
  ['si -D zod@3 @a/b', 'sfw> pnpm [add] [-D] [zod@3] [@a/b]', 'sfw> npm [i] [-D] [zod@3] [@a/b]', 'sfw> yarn [add] [-D] [zod@3] [@a/b]', 'sfw> yarn [add] [-D] [zod@3] [@a/b]'],
  ['si add -g zod', 'sfw> pnpm [add] [--global] [zod]', 'sfw> npm [i] [-g] [zod]', 'sfw> yarn [global] [add] [zod]', 'sfw> npm [i] [-g] [zod]'],
  ['si rm zod', 'sfw> pnpm [remove] [zod]', 'sfw> npm [uninstall] [zod]', 'sfw> yarn [remove] [zod]', 'sfw> yarn [remove] [zod]'],
  ['si up zod', 'sfw> pnpm [update] [zod]', 'sfw> npm [update] [zod]', 'sfw> yarn [upgrade] [zod]', 'sfw> yarn [up] [zod]'],
  ['si update -i', 'sfw> pnpm [update] [-i]', '-', 'sfw> yarn [upgrade-interactive]', 'sfw> yarn [up] [-i]'],
  ['si outdated', 'pnpm [outdated]', 'npm [outdated]', 'yarn [outdated]', '-'],
  ['si -- dedupe', 'sfw> pnpm [dedupe]', 'sfw> npm [dedupe]', '-', 'sfw> yarn [dedupe]'],
  ['si -- why fix', 'pnpm [why] [fix]', 'npm [why] [fix]', 'yarn [why] [fix]', 'yarn [why] [fix]'],
  ['sir dev', `${RUN} [dev]`, 'npm [run] [dev]', 'yarn [run] [dev]', 'yarn [run] [dev]'],
  ['sir dev -- -p 3000 --json', `${RUN} [dev] [-p] [3000] [--json]`, 'npm [run] [dev] [--] [-p] [3000] [--json]', 'yarn [run] [dev] [-p] [3000] [--json]', 'yarn [run] [dev] [-p] [3000] [--json]'],
  ['sir dev a -- b', `${RUN} [dev] [a] [--] [b]`, 'npm [run] [dev] [--] [a] [--] [b]', 'yarn [run] [dev] [--] [a] [--] [b]', 'yarn [run] [dev] [a] [--] [b]'],
]

describe('commands', { concurrency: 8 }, () => {
  for (const [line, ...expected] of TABLE) {
    for (const [index, manager] of Object.keys(PROJECTS).entries()) {
      it(`${manager}: ${line}`, async (t) => {
        const sample = project(t, PROJECTS[manager])
        const [tool, ...args] = line.split(' ')
        const { code, stderr } = await sample[tool](args)
        assert.equal(code, expected[index] === '-' ? 1 : 0, stderr)
        assert.deepEqual(sample.calls(), expected[index] === '-' ? [] : [expected[index]])
      })
    }
  }

  const REFUSED = {
    'si run dev': /sir runs scripts/,
    'si dev': /"dev" is a script of this project/,
    'si --filter web add zod': /Put the command first/,
    'si add': /needs the name of a package/,
    'si -g': /needs the name of a package/,
    'si exec cowsay': /does not run packages/,
    'si pip install requests': /sfw pip/,
    'si -- run dev': /does not accept "run dev"/,
    'si -- dev': /does not accept "dev"/,
    'si -- audit --fix': /does not accept/,
    'si -- audit fix': /does not accept/,
    'si --dir ../other': /Go to the other folder first/,
    'si -C ../other': /Go to the other folder first/,
    'si --prefi=../other': /Go to the other folder first/,
    'si add zod --location global': /uses -g/,
    'si add zod --locat=global': /uses -g/,
    'si add zod --global=true': /uses -g .* not --global=true/,
    'si add zod --config.global=true': /uses -g/,
    'si add zod -gf': /uses -g .* not -gf/,
    'si add zod -g --no-global': /uses -g/,
    'si add zod --no-no-global': /uses -g/,
    'si add -g false zod': /uses -g without a value/,
    'si add false -g zod': /uses -g without a value/,
    'si -- add zod --NO-no-registry=https://npm.example': /around Socket Firewall/,
    'si add zod --noproxy=registry.npmjs.org': /around Socket Firewall/,
    'si -- add zod --config.https-proxy=http://a': /around Socket Firewall/,
    'si add zod --registry https://npm.example': /around Socket Firewall/,
    'si add zod --reg https://npm.example': /around Socket Firewall/,
    'si add zod -registry=https://npm.example': /around Socket Firewall/,
    'si add zod --userconfig=other': /around Socket Firewall/,
    'sir --watch test': /Options of the script go after its name/,
    'sir': /name a script/,
  }
  for (const [line, message] of Object.entries(REFUSED)) {
    it(`refuses "${line}"`, async (t) => {
      const sample = project(t)
      const [tool, ...args] = line.split(' ')
      const { code, stderr } = await sample[tool](args)
      assert.equal(code, 1)
      assert.match(stderr, message)
      assert.deepEqual(sample.calls(), [])
    })
  }

  it('adds a package that has the name of a command or a script', async (t) => {
    const sample = project(t)
    for (const name of ['run', 'dev', 'cargo', 'constructor']) assert.equal((await sample.si(['add', name])).code, 0)
    assert.deepEqual(sample.calls(), ['run', 'dev', 'cargo', 'constructor'].map((name) => `sfw> pnpm [add] [${name}]`))
  })

  it('passes on options that only look like refused ones', async (t) => {
    const sample = project(t)
    const options = ['-rE', '-Dw', '--tag', '--prod', '--prefer-offline', '--recursive', '--lockfile-only', '--no-optional', '--config.node-linker=hoisted']
    for (const option of options) assert.equal((await sample.si(['add', option, 'zod'])).code, 0, option)
    assert.deepEqual(sample.calls(), options.map((option) => `sfw> pnpm [add] [${option}] [zod]`))
  })

  it('refuses -L with npm, which takes it for the location, and passes it on to pnpm', async (t) => {
    const npm = project(t, PROJECTS.npm)
    for (const args of [['add', '-L', 'global', 'zod'], ['add', 'zod', '-DL=global'], ['--', 'install', '-L', 'global', 'zod']]) assert.match((await npm.si(args)).stderr, /npm takes -D?L=?\w* for --location/)
    assert.deepEqual(npm.calls(), [])
    const pnpm = project(t)
    await pnpm.si(['update', '-L'])
    assert.deepEqual(pnpm.calls(), ['sfw> pnpm [update] [-L]'])
  })

  it('leaves the reaction of pnpm to outdated packages as it is, except for an install', async (t) => {
    const settings = { 'verifyDepsBeforeRun: error # required': 'error', 'verifyDepsBeforeRun: warn': 'warn', 'verifyDepsBeforeRun: install': 'false', 'verifyDepsBeforeRun: prompt': 'false' }
    for (const [setting, expected] of Object.entries(settings)) {
      const sample = project(t, { ...PROJECTS.pnpm, '.npmrc': 'verify-deps-before-run=error\n', 'pnpm-workspace.yaml': `${setting}\n` })
      await sample.sir(['dev'])
      assert.deepEqual(sample.calls(), [`pnpm [--config.verify-deps-before-run=${expected}] [run] [dev]`])
    }
  })

  const MANAGERS = {
    'pnpm without any evidence': ['pnpm', {}],
    'the packageManager field before a lockfile': ['npm', { 'package.json': manifest({ packageManager: 'npm@11.0.0' }), 'yarn.lock': '' }],
    'the devEngines field': ['yarn', { 'package.json': manifest({ devEngines: { packageManager: { name: 'yarn', version: '^4' } } }) }],
    'pnpm-workspace.yaml': ['pnpm', { 'pnpm-workspace.yaml': '' }],
    'node_modules of npm': ['npm', { 'node_modules/.package-lock.json': '{}' }],
    'the lockfile that pnpm keeps for a Git branch': ['pnpm', { 'pnpm-lock.main.yaml': '', 'package-lock.json': '{}' }],
    'the workspaces field, which pnpm ignores': ['npm', { 'package.json': manifest({ workspaces: ['a'] }) }],
  }
  for (const [name, [manager, files]] of Object.entries(MANAGERS)) {
    it(`takes the manager from ${name}`, async (t) => {
      const sample = project(t, { 'package.json': manifest(), ...files })
      await sample.si()
      assert.match(sample.calls()[0], new RegExp(`^sfw> ${manager} `))
    })
  }

  it('ignores a lockfile in the home folder, and one above the project does count', async (t) => {
    const sample = project(t, { 'package-lock.json': '{}', 'inner/package.json': manifest() })
    await sample.si([], { folder: 'inner', env: { HOME: sample.root } })
    await sample.si([], { folder: 'inner' })
    assert.deepEqual(sample.calls(), ['sfw> pnpm [i]', 'sfw> npm [i]'])
  })

  it('does not start npm or pnpm in a folder that they would take for another project', async (t) => {
    for (const manager of ['npm', 'pnpm', 'yarn', 'berry']) {
      const sample = project(t, { ...PROJECTS[manager], 'src/node_modules/.vite/cache': '', 'src/plain/file': '' })
      const { stderr } = await sample.si(['add', 'zod'], { folder: 'src/plain' })
      if (manager.endsWith('npm')) assert.match(stderr, new RegExp(`${manager} would take ${sample.path('src')} for the project.*Run si in ${sample.root}\\.`))
      assert.equal(sample.calls().length, manager.endsWith('npm') ? 0 : 1)
    }
    const empty = project(t, { 'node_modules/a/file': '', 'new/file': '' })
    assert.match((await empty.si(['add', 'zod'], { folder: 'new' })).stderr, /Create a package\.json here first/)
    assert.deepEqual(empty.calls(), [])
  })

  it('refuses a manager that it does not know, and uses bun for scripts only', async (t) => {
    const unknown = project(t, { 'package.json': manifest({ packageManager: 'other@1.0.0' }) })
    assert.match((await unknown.si()).stderr, /names the package manager "other"/)
    const bun = project(t, { 'package.json': manifest(), 'bun.lock': '{ "lockfileVersion": 1 }' })
    assert.match((await bun.si()).stderr, /does not support Bun/)
    assert.equal((await bun.sir(['dev'])).code, 0)
    assert.deepEqual(bun.calls(), ['bun [run] [dev]'])
  })
})
