import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { manifest, project, until } from './helpers.js'

const RECORDS = '.si-incomplete'
const WORKSPACE = { 'package.json': manifest(), 'pnpm-workspace.yaml': 'packages: [web]\n', 'web/package.json': manifest() }

describe('installs', { concurrency: 8 }, () => {
  it('leaves nothing behind after a success', async (t) => {
    const sample = project(t)
    assert.equal((await sample.si()).code, 0)
    assert.deepEqual(readdirSync(sample.root), ['package.json'])
  })

  it('keeps the exit code, puts the manifests back and locks sir until a complete install', async (t) => {
    const before = manifest()
    const sample = project(t, { 'package.json': before, 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n", 'pnpm-lock.main.yaml': "lockfileVersion: '9.0'\n" })
    const failed = await sample.si(['add', 'zod'], { env: { ACTION: 'echo changed > package.json; rm pnpm-lock*.yaml; echo new > yarn.lock; echo new > pnpm-lock.feature.x.yaml', MANAGER_EXIT: '7' } })
    assert.equal(failed.code, 7)
    assert.equal(sample.read('package.json'), before)
    for (const name of ['pnpm-lock.yaml', 'pnpm-lock.main.yaml']) assert.equal(sample.read(name), "lockfileVersion: '9.0'\n")
    for (const name of ['yarn.lock', 'pnpm-lock.feature.x.yaml']) assert.ok(!sample.has(name), name)
    const kept = /The replaced versions are in (\S+)\./.exec(failed.stderr)[1]
    assert.deepEqual(readdirSync(kept).map((name) => readFileSync(join(kept, name), 'utf8')).sort(), ['changed\n', 'new\n', 'new\n'])
    assert.equal(sample.read(`${RECORDS}/.gitignore`), '*\n')

    const refused = await sample.sir(['dev'])
    assert.equal(refused.code, 1)
    assert.match(refused.stderr, /"si add zod" did not finish \(exit code 7, /)
    for (const args of [['remove', 'a'], ['--lockfile-only'], ['--prod'], ['add', 'a', '--filter', 'b'], ['add', '-g', 'a'], ['--', 'dedupe'], ['outdated']]) {
      assert.equal((await sample.si(args)).code, 0)
      assert.equal((await sample.sir(['dev'])).code, 1, args.join(' '))
    }
    assert.equal((await sample.si(['--frozen'])).code, 0)
    assert.equal((await sample.sir(['dev'])).code, 0)
    assert.ok(!sample.has(RECORDS))
  })

  it('unlocks a single package after another successful add', async (t) => {
    const sample = project(t)
    await sample.si(['add', 'typo'], { env: { MANAGER_EXIT: '1' } })
    await sample.si(['add', 'right', '-D'])
    assert.equal((await sample.sir(['dev'])).code, 0)
  })

  it('locks a whole workspace, and restores the manifest of another member', async (t) => {
    const sample = project(t, WORKSPACE)
    await sample.si(['add', 'zod', '--filter', 'web'], { env: { ACTION: 'echo changed > web/package.json', MANAGER_EXIT: '1' } })
    assert.equal(sample.read('web/package.json'), manifest())
    assert.equal((await sample.sir(['dev'], { folder: 'web' })).code, 1)
    await sample.si(['add', 'zod'], { folder: 'web' })
    assert.equal((await sample.sir(['dev'], { folder: 'web' })).code, 1, 'one member is not the whole workspace')
    await sample.si([], { folder: 'web' })
    assert.equal((await sample.sir(['dev'])).code, 0)
  })

  it('does not take one member of an npm or Yarn 1 workspace for the whole', async (t) => {
    for (const lockfile of [{ 'package-lock.json': '{"lockfileVersion":3}' }, { 'yarn.lock': '' }]) {
      const sample = project(t, { 'package.json': manifest({ workspaces: ['web'] }), ...lockfile, 'web/package.json': manifest() })
      await sample.si([], { env: { MANAGER_EXIT: '1' } })
      assert.match((await sample.si([], { folder: 'web' })).stderr, new RegExp(`sir stays locked.* Run si in ${sample.root} to complete`))
      assert.match((await sample.sir(['dev'], { folder: 'web' })).stderr, new RegExp(`Run si in ${sample.root} to complete`))
      await sample.si()
      assert.equal((await sample.sir(['dev'], { folder: 'web' })).code, 0)
    }
  })

  it('knows its workspace, also when another lockfile was left behind in a member', async (t) => {
    const other = { 'other/package.json': manifest(), 'other/package-lock.json': '{"lockfileVersion":3}', 'other/node_modules/.package-lock.json': '' }
    const sample = project(t, { ...WORKSPACE, 'web/package-lock.json': '{"lockfileVersion":3}', ...other })
    await sample.si([], { env: { MANAGER_EXIT: '1' } })
    assert.equal((await sample.sir(['dev'], { folder: 'web' })).code, 1)
    assert.equal((await sample.sir(['dev'], { folder: 'other' })).code, 0, 'the workspace does not list this one')
    assert.match(sample.calls().at(-1), /^npm /)
  })

  it('knows a workspace that has no lockfile yet', async (t) => {
    const sample = project(t, { 'package.json': manifest({ workspaces: ['web'] }), 'web/package.json': manifest(), 'web/package-lock.json': '{"lockfileVersion":3}' })
    await sample.si([], { env: { MANAGER_EXIT: '1' } })
    assert.equal((await sample.sir(['dev'], { folder: 'web' })).code, 1)
  })

  it('keeps a pnpm workspace inside another one apart', async (t) => {
    const sample = project(t, { ...WORKSPACE, 'web/pnpm-workspace.yaml': 'packages: [a]\n', 'web/a/package.json': manifest() })
    await sample.si([], { folder: 'web', env: { ACTION: 'echo changed > a/package.json', MANAGER_EXIT: '1' } })
    assert.equal(sample.read('web/a/package.json'), manifest())
    for (const [folder, code] of [['web/a', 1], ['web', 1], ['.', 0]]) assert.equal((await sample.sir(['dev'], { folder })).code, code, folder)
  })

  it('installs a package that the workspace omits on its own', async (t) => {
    const sample = project(t, { ...WORKSPACE, '.npmrc': 'registry=https://npm.example/\n', 'new/package.json': manifest(), 'new/.npmrc': '' })
    await sample.si(['zod'], { folder: 'new', env: { ACTION: 'echo changed > package.json', MANAGER_EXIT: '1' } })
    assert.equal(sample.read('new/package.json'), manifest())
    for (const [folder, code] of [['new', 1], ['.', 0]]) assert.equal((await sample.sir(['dev'], { folder })).code, code, folder)
    for (const args of [['--frozen'], ['--', 'dedupe'], ['outdated'], ['--ignore-workspace'], ['add', '-g', 'a']]) assert.equal((await sample.si(args, { folder: 'new' })).code, 0)
    const [first, , ...rest] = sample.calls()
    assert.deepEqual([first, ...rest], ['add] [--ignore-workspace] [zod', 'i] [--ignore-workspace] [--frozen-lockfile', 'dedupe] [--ignore-workspace', 'outdated] [--ignore-workspace', 'i] [--ignore-workspace', 'add] [--global] [a']
      .map((args) => `${args.startsWith('outdated') ? '' : 'sfw> '}pnpm [${args}]`))
  })

  it('locks a package that has no install of its own together with the folder above', async (t) => {
    const sample = project(t, { ...WORKSPACE, 'tools/package.json': manifest() })
    await sample.si([], { env: { MANAGER_EXIT: '1' } })
    assert.match((await sample.sir(['dev'], { folder: 'tools' })).stderr, new RegExp(`Run si in ${sample.root} to complete`))
    await sample.si([], { folder: 'tools' })
    assert.equal((await sample.sir(['dev'], { folder: 'tools' })).code, 1, 'it still uses the packages of the workspace')
    sample.put('tools/node_modules/.cache/a', '')
    assert.equal((await sample.sir(['dev'], { folder: 'tools' })).code, 1, 'a cache is no install')
    for (const name of ['node_modules/.package-lock.json', 'node_modules/.modules.yaml', 'node_modules/.yarn-integrity', 'node_modules/.yarn-state.yml', '.pnp.cjs']) {
      sample.put(`tools/${name}`, '')
      assert.equal((await sample.sir(['dev'], { folder: 'tools' })).code, 0, name)
      rmSync(sample.path(`tools/${name}`))
    }
  })

  it('locks every package that belongs to the install, also one with an install of its own', async (t) => {
    const own = (name) => ({ [`${name}/package.json`]: manifest(), [`${name}/pnpm-workspace.yaml`]: '', [`${name}/node_modules/.modules.yaml`]: '' })
    const sample = project(t, { 'package.json': manifest({ workspaces: ['web'] }), 'package-lock.json': '{"lockfileVersion":3}', ...own('web'), ...own('other'), 'web/tools/package.json': manifest() })
    await sample.si([], { env: { MANAGER_EXIT: '1' } })
    // The package in "tools" has no install, so it loads its packages from "web".
    assert.match((await sample.sir(['dev'], { folder: 'web/tools' })).stderr, new RegExp(`Run si in ${sample.path('web')} to complete`))
    assert.match((await sample.sir(['dev'], { folder: 'web', env: { HOME: sample.root } })).stderr, /Run si to complete/)
    assert.equal((await sample.sir(['dev'], { folder: 'other' })).code, 0)
    await sample.si([], { folder: 'web' })
    for (const [folder, code] of [['web', 0], ['web/tools', 0], ['.', 1]]) assert.equal((await sample.sir(['dev'], { folder })).code, code, folder)
  })

  it('unlocks exactly the packages that a later install completes, when the workspace has changed', async (t) => {
    const lockfile = { 'package-lock.json': '{"lockfileVersion":3}' }
    const smaller = project(t, { 'package.json': manifest({ workspaces: ['web', 'gone'] }), ...lockfile, 'web/package.json': manifest(), 'gone/package.json': manifest() })
    await smaller.si([], { env: { MANAGER_EXIT: '1' } })
    smaller.put('package.json', manifest())
    rmSync(smaller.path('gone'), { recursive: true })
    await smaller.si()
    assert.equal((await smaller.sir(['dev'])).code, 0)
    assert.match((await smaller.sir(['dev'], { folder: 'web' })).stderr, /Run si to complete/)
    await smaller.si([], { folder: 'web' })
    assert.equal((await smaller.sir(['dev'], { folder: 'web' })).code, 0)
    assert.ok(!smaller.has(RECORDS))

    const larger = project(t, { 'package.json': manifest(), ...lockfile, 'web/package.json': manifest() })
    await larger.si([], { folder: 'web', env: { MANAGER_EXIT: '1' } })
    larger.put('package.json', manifest({ workspaces: ['web'] }))
    await larger.si()
    assert.equal((await larger.sir(['dev'], { folder: 'web' })).code, 0)
    assert.ok(!larger.has(`web/${RECORDS}`))
  })

  it('names the packages of a former project that stand in the way', async (t) => {
    const sample = project(t, { 'package.json': manifest({ workspaces: ['apps/web'] }), 'package-lock.json': '{"lockfileVersion":3}', 'apps/package.json': manifest(), 'apps/web/package.json': manifest() })
    await sample.si([], { folder: 'apps', env: { ACTION: 'mkdir node_modules', MANAGER_EXIT: '1' } })
    rmSync(sample.path('apps/package.json'))
    await sample.si()
    assert.match((await sample.sir(['dev'], { folder: 'apps/web' })).stderr, new RegExp(`${sample.path('apps')} has no package.json, so delete node_modules and ${RECORDS} there`))
    for (const name of ['node_modules', RECORDS]) rmSync(sample.path(`apps/${name}`), { recursive: true })
    assert.equal((await sample.sir(['dev'], { folder: 'apps/web' })).code, 0)
  })

  it('locks a package in every place that it moves to', async (t) => {
    const sample = project(t, WORKSPACE)
    await sample.si([], { env: { MANAGER_EXIT: '1' } })
    renameSync(sample.path('web'), sample.path('site'))
    await sample.si()
    assert.equal((await sample.sir(['dev'])).code, 0)
    assert.match((await sample.sir(['dev'], { folder: 'site' })).stderr, /Run si to complete/)
  })

  it('locks the packages below a folder where a first "si add" failed', async (t) => {
    const sample = project(t, { 'web/package.json': manifest() })
    await sample.si(['add', 'zod'], { env: { ACTION: 'mkdir node_modules; echo {} > package.json', MANAGER_EXIT: '1' } })
    assert.ok(!sample.has('package.json'))
    assert.match((await sample.sir(['dev'], { folder: 'web' })).stderr, /has no package.json, so delete node_modules/)
  })

  it('locks a package together with every folder that its scripts load packages from', async (t) => {
    const installed = { 'node_modules/.package-lock.json': '', 'apps/node_modules/.package-lock.json': '' }
    const sample = project(t, { 'package.json': manifest({ workspaces: ['apps/web'] }), 'package-lock.json': '{"lockfileVersion":3}', ...installed, 'apps/package.json': manifest(), 'apps/web/package.json': manifest() })
    await sample.si([], { folder: 'apps', env: { MANAGER_EXIT: '1' } })
    assert.match((await sample.sir(['dev'], { folder: 'apps/web' })).stderr, new RegExp(`Run si in ${sample.path('apps')} to complete`))
    assert.equal((await sample.sir(['dev'])).code, 0)

    const home = project(t, { 'package.json': manifest(), 'new/package.json': manifest(), 'new/.git/HEAD': '' })
    await home.si([], { env: { HOME: home.root, MANAGER_EXIT: '1' } })
    assert.equal((await home.sir(['dev'], { folder: 'new', env: { HOME: home.root } })).code, 1)
  })

  it('finds the npm workspace of a package that also has settings for pnpm', async (t) => {
    const member = { 'web/package.json': manifest({ packageManager: 'npm@11.0.0' }), 'web/pnpm-workspace.yaml': 'minimumReleaseAge: 1\n', 'web/node_modules/a/index.js': '' }
    const sample = project(t, { 'package.json': manifest({ workspaces: ['web'] }), 'package-lock.json': '{"lockfileVersion":3}', ...member })
    await sample.si([], { env: { MANAGER_EXIT: '1' } })
    assert.match((await sample.sir(['dev'], { folder: 'web' })).stderr, new RegExp(`Run si in ${sample.root} to complete`))
    sample.put('.npmrc', 'registry=https://npm.example/\n')
    assert.match((await sample.si([], { folder: 'web' })).stderr, /FIREWALL_REGISTRY/)
  })

  it('protects a workspace whose root has no package.json', async (t) => {
    const { 'package.json': _, ...files } = WORKSPACE
    const sample = project(t, files)
    assert.equal((await sample.si([], { folder: 'web', env: { MANAGER_EXIT: '7' } })).code, 7)
    assert.equal((await sample.sir(['dev'], { folder: 'web' })).code, 1)
    assert.equal((await sample.si()).code, 0)
    assert.equal((await sample.sir(['dev'], { folder: 'web' })).code, 0)
  })

  it('keeps every replaced file, also when names look alike or are long', async (t) => {
    const folders = ['a/b', 'a_b', Array(6).fill('n'.repeat(50)).join('/')]
    const files = Object.fromEntries(folders.map((folder) => [`${folder}/package.json`, manifest()]))
    const sample = project(t, { 'package.json': manifest(), 'pnpm-workspace.yaml': `packages:\n${folders.map((folder) => `- ${folder}\n`).join('')}`, ...files })
    const { stderr } = await sample.si([], { env: { ACTION: folders.map((folder) => `echo '${folder}' > '${folder}/package.json'`).join('; '), MANAGER_EXIT: '1' } })
    const kept = /The replaced versions are in (\S+)\./.exec(stderr)[1]
    for (const folder of folders) {
      assert.equal(sample.read(`${folder}/package.json`), manifest())
      assert.equal(readFileSync(join(kept, folder, 'package.json'), 'utf8'), `${folder}\n`)
    }
  })

  it('stays out of node_modules, which npm ci empties', async (t) => {
    const sample = project(t, { 'package.json': manifest(), 'package-lock.json': '{"lockfileVersion":3}', 'node_modules/a/index.js': '' })
    await sample.si(['--frozen'], { env: { ACTION: 'rm -rf node_modules', MANAGER_EXIT: '1' } })
    assert.equal((await sample.sir(['dev'])).code, 1)
  })

  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    it(`restores and locks after ${signal}`, async (t) => {
      const sample = project(t)
      const { child, done } = sample.start('si', ['add', 'zod'], { env: { ACTION: 'echo changed > package.json; exec sleep 20' }, detached: true })
      await until(() => sample.read('package.json') === 'changed\n', 'the install')
      process.kill(signal === 'SIGINT' ? -child.pid : child.pid, signal)
      const { code } = await done
      assert.equal(code, { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 }[signal])
      assert.equal(sample.read('package.json'), manifest())
      assert.equal((await sample.sir(['dev'])).code, 1)
    })
  }

  it('stays locked when si itself is killed, and recovers with the next si', async (t) => {
    const sample = project(t)
    const { child, done } = sample.start('si', [], { env: { ACTION: 'exec sleep 20' }, detached: true })
    await until(() => sample.calls().length === 1, 'the install')
    process.kill(-child.pid, 'SIGKILL')
    await done
    assert.match((await sample.sir(['dev'])).stderr, /did not finish \(interrupted/)
    assert.equal((await sample.si()).code, 0)
    assert.equal((await sample.sir(['dev'])).code, 0)
  })

  it('refuses a second install and a script while one is running', async (t) => {
    const sample = project(t, { ...WORKSPACE, 'go': '' })
    const first = sample.start('si', ['add', 'a'], { env: { ACTION: 'while [ -e go ]; do sleep 0.05; done; exit 1' } })
    await until(() => sample.calls().length === 1, 'the first install')
    assert.match((await sample.si(['add', 'b'], { folder: 'web' })).stderr, /another install is running .*"?si add a/)
    assert.match((await sample.sir(['dev'])).stderr, /INSTALL_RUNNING/)
    rmSync(sample.path('go'))
    await first.done
    assert.equal(sample.calls().length, 1)
    assert.match((await sample.sir(['dev'])).stderr, /"si add a" did not finish/, 'the refused install must not remove the failure of the other one')
  })

  it('knows a running install from a younger process with the same number', async (t) => {
    const other = spawn('sleep', ['20'])
    t.after(() => other.kill())
    const record = (startedAt) => project(t, { 'package.json': manifest(), [`${RECORDS}/a.json`]: JSON.stringify({ pid: other.pid, startedAt }) })
    assert.match((await record(new Date().toISOString()).si()).stderr, /another install is running/)
    // A sandbox can hide the age of a process. Then the lock stays.
    const tellsAge = existsSync('/proc/self/stat') || spawnSync('/bin/ps', ['-p', String(process.pid)]).status === 0
    assert.equal((await record('2020-01-01T00:00:00.000Z').si()).code, tellsAge ? 0 : 1)
  })

  it('lets the scripts of an install use sir, also when an earlier install failed', async (t) => {
    const sample = project(t)
    await sample.si([], { env: { MANAGER_EXIT: '1' } })
    const sir = fileURLToPath(new URL('../bin/sir.js', import.meta.url))
    const nested = `[ "$1" = i ] && ACTION= '${process.execPath}' '${sir}' test`
    assert.equal((await sample.si([], { env: { ACTION: nested } })).code, 0)
    assert.match(sample.calls().at(-1), /^pnpm .*\[run\] \[test\]$/)
    assert.equal((await sample.sir(['dev'], { env: { SI_INSTALL_ID: 'made-up' } })).code, 0)
  })

  it('does not accept an old install id', async (t) => {
    const sample = project(t)
    await sample.si([], { env: { MANAGER_EXIT: '1' } })
    const [name] = readdirSync(sample.path(RECORDS)).filter((file) => file.endsWith('.json'))
    assert.equal((await sample.sir(['dev'], { env: { SI_INSTALL_ID: name.replace('.json', '') } })).code, 1)
  })

  it('treats a broken record as a failure', async (t) => {
    for (const files of [{ [`${RECORDS}/a.json`]: 'x' }, { [`${RECORDS}/a.json/b`]: '', [`${RECORDS}/.gitignore/b`]: '' }]) {
      const sample = project(t, { 'package.json': manifest(), ...files })
      assert.equal((await sample.sir(['dev'])).code, 1)
      await sample.si()
      assert.equal((await sample.sir(['dev'])).code, 0)
      assert.ok(!sample.has(RECORDS))
    }
  })

  it('does not take an unreadable record folder for a good sign', { skip: process.getuid() === 0 }, async (t) => {
    const sample = project(t)
    await sample.si([], { env: { MANAGER_EXIT: '1' } })
    chmodSync(sample.path(RECORDS), 0o300)
    assert.equal((await sample.sir(['dev'])).code, 1)
    assert.match((await sample.si()).stderr, /NOT_WRITABLE/)
    chmodSync(sample.path(RECORDS), 0o400)
    assert.equal((await sample.sir(['dev'])).code, 1)
    chmodSync(sample.path(RECORDS), 0o700)
    assert.equal(readdirSync(sample.path(RECORDS)).length, 2, 'the refused install leaves no record')
  })

  it('reports an install that ran, even when its record cannot be removed', { skip: process.getuid() === 0 }, async (t) => {
    for (const [mode, exit] of [['500', '0'], ['300', '0'], ['0', '0'], ['0', '7']]) {
      const sample = project(t)
      const { code, stdout, stderr } = await sample.si(['--json'], { env: { ACTION: `chmod ${mode} ${RECORDS}`, MANAGER_EXIT: exit } })
      const { code: locked } = await sample.sir(['dev'])
      chmodSync(sample.path(RECORDS), 0o700)
      assert.deepEqual([code, locked], [Number(exit), 1], mode)
      assert.match(stderr, /sir stays locked, because si cannot change its install record/)
      const { firewall, blocked } = JSON.parse(stdout)
      assert.deepEqual({ firewall, blocked }, { firewall: { ran: true, result: exit === '0' ? 'completed' : 'error' }, blocked: false })
    }
  })

  it('does not write through links that a project ships', async (t) => {
    const sample = project(t)
    mkdirSync(join(sample.base, 'outside'))
    writeFileSync(join(sample.base, 'outside/.gitignore'), '')
    symlinkSync('../outside', sample.path(RECORDS))
    assert.match((await sample.si()).stderr, /NOT_WRITABLE.*is a link/)
    assert.deepEqual(readdirSync(join(sample.base, 'outside')), ['.gitignore'])

    const second = project(t, { 'package.json': manifest(), 'elsewhere.yaml': 'keep' })
    symlinkSync('elsewhere.yaml', second.path('pnpm-lock.yaml'))
    symlinkSync('elsewhere.yaml', second.path('pnpm-lock.main.yaml'))
    const { stderr } = await second.si([], { env: { ACTION: 'echo changed > elsewhere.yaml; rm pnpm-lock.main.yaml; echo new > pnpm-lock.main.yaml', MANAGER_EXIT: '1' } })
    assert.ok(lstatSync(second.path('pnpm-lock.yaml')).isSymbolicLink())
    assert.equal(second.read('pnpm-lock.main.yaml'), 'new\n')
    assert.doesNotMatch(stderr, /put back/)
  })

  it('does not start when it cannot read a manifest or keep a record', { skip: process.getuid() === 0 }, async (t) => {
    const sample = project(t, { 'package.json': manifest(), 'yarn.lock': 'x' })
    chmodSync(sample.path('yarn.lock'), 0)
    assert.match((await sample.si()).stderr, /NOT_READABLE/)
    chmodSync(sample.path('yarn.lock'), 0o600)
    chmodSync(sample.root, 0o500)
    assert.match((await sample.si()).stderr, /NOT_WRITABLE/)
    chmodSync(sample.root, 0o700)
    assert.deepEqual(sample.calls(), [])
    assert.ok(!sample.has(RECORDS))
  })

  it('keeps the permissions of a restored file', async (t) => {
    const sample = project(t)
    chmodSync(sample.path('package.json'), 0o664)
    for (const action of ['echo changed > package.json', 'chmod 600 package.json']) {
      await sample.si([], { env: { ACTION: action, MANAGER_EXIT: '1' } })
      assert.equal(statSync(sample.path('package.json')).mode & 0o777, 0o664, action)
    }
  })

  it('leaves a folder without a project as it was', async (t) => {
    const sample = project(t, {})
    assert.match((await sample.si()).stderr, /no package.json/)
    assert.equal((await sample.si(['add', 'zod'], { env: { ACTION: 'echo {} > package.json', MANAGER_EXIT: '1' } })).code, 1)
    assert.deepEqual(readdirSync(sample.root), [])
  })
})

describe('the firewall', { concurrency: 8 }, () => {
  it('is required, and there is no way around it', async (t) => {
    const missing = project(t, undefined, { programs: ['pnpm'] })
    assert.match((await missing.si()).stderr, /NO_FIREWALL/)
    assert.deepEqual(missing.calls(), [])
    const silent = project(t)
    assert.match((await silent.si([], { env: { NO_FAKE_PROXY: '1' } })).stderr, /did not start its proxy/)
    assert.deepEqual(silent.calls(), ['sfw>'])
    const blocking = project(t)
    assert.equal((await blocking.si([], { env: { SFW_EXIT: '3' } })).code, 3)
    assert.deepEqual(blocking.calls(), ['sfw> blocked'])
  })

  it('does not come from the project', async (t) => {
    const sample = project(t, { 'package.json': manifest(), 'node_modules/.bin/sfw': '#!/bin/sh\nexit 0\n', 'node_modules/.bin/pnpm': '#!/bin/sh\nexit 0\n' })
    for (const name of ['sfw', 'pnpm']) chmodSync(sample.path(`node_modules/.bin/${name}`), 0o755)
    await sample.si([], { env: { PATH: `${sample.path('node_modules/.bin')}:.:${sample.bin}:/usr/bin:/bin` } })
    assert.deepEqual(sample.calls(), ['sfw> pnpm [i]'])
  })

  it('decides about the proxy and the place, whatever the environment says', async (t) => {
    const sample = project(t)
    const env = { ACTION: 'env > seen', NO_PROXY: 'registry.npmjs.org', no_proxy: '*', NPM_CONFIG_NOPROXY: '*', npm_config_https_proxy: 'http://a', yarn_https_proxy: 'http://a', npm_config_global: 'true', pnpm_config_location: 'global', SSL_CERT_FILE: '/x', KEEP: 'me' }
    await sample.si([], { env })
    const seen = new Map(sample.read('seen').trim().split('\n').map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    const proxy = 'http://127.0.0.1:1'
    for (const name of ['HTTPS_PROXY', 'npm_config_proxy', 'npm_config_https_proxy', 'pnpm_config_http_proxy', 'pnpm_config_https_proxy']) assert.equal(seen.get(name), proxy, name)
    for (const name of ['NO_PROXY', 'npm_config_noproxy', 'pnpm_config_no_proxy']) assert.equal(seen.get(name), 'localhost', name)
    for (const name of ['no_proxy', 'NPM_CONFIG_NOPROXY', 'yarn_https_proxy', 'npm_config_global', 'pnpm_config_location', 'SSL_CERT_FILE']) assert.equal(seen.get(name), undefined, name)
    assert.equal(seen.get('KEEP'), 'me')
  })

  it('is not needed for scripts', async (t) => {
    const sample = project(t, { 'package.json': manifest(), '.npmrc': 'registry=https://npm.example/\n' }, { programs: ['pnpm'] })
    assert.equal((await sample.sir(['dev'])).code, 0)
    assert.match((await sample.si()).stderr, /FIREWALL_REGISTRY/)
  })

  it('does not see a package that is known malware', async (t) => {
    const sample = project(t)
    assert.match((await sample.si(['add', 'ok@npm:tailwind-mainanimation'])).stderr, /MALICIOUS_PACKAGE/)
    assert.deepEqual(sample.calls(), [])
    assert.ok(!existsSync(sample.path(RECORDS)))
  })
})
