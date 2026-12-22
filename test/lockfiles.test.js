import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { describe, it } from 'node:test'
import { hostOf, readLockfiles } from '../dist/lockfiles.js'
import { project } from './helpers.js'

const FORMATS = {
  'pnpm 9': ['pnpm-lock.yaml', "lockfileVersion: '9.0'\r\n\r\noverrides:\n  left@1.0.0: 1.0.1\n\npatchedDependencies:\n  left@1.0.0:\n    hash: a\n\nimporters:\n\n  .:\n    dependencies:\n      b:\n        specifier: ^1\n        version: 2.0.0\n\n  apps/web: {}\n\npackages:\n\n  '@a/b@1.2.3':\n    resolution: {integrity: sha512-a}\n\n  b.c@2.0.0-beta.1:\n    resolution: {integrity: sha512-b, tarball: https://npm.pkg.github.com/b.tgz}\n\nsnapshots:\n\n  '@a/b@1.2.3(b@2.0.0)': {}\n"],
  'pnpm 6': ['pnpm-lock.yaml', "lockfileVersion: '6.0'\n\npackages:\n\n  /@a/b@1.2.3(b@2.0.0):\n    resolution: {integrity: sha512-a}\n    dev: false\n\n  npm.pkg.github.com/b.c@2.0.0-beta.1:\n    resolution: {tarball: https://npm.pkg.github.com/b.tgz}\n"],
  'pnpm 5': ['pnpm-lock.yaml', 'lockfileVersion: 5.4\n\npackages:\n\n  /@a/b/1.2.3_b@2.0.0:\n    resolution: {integrity: sha512-a}\n\n  /b.c/2.0.0-beta.1:\n    resolution: {tarball: https://npm.pkg.github.com/b.tgz}\n'],
  'npm 3': ['package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'x' }, 'apps/web': { version: '9.9.9' }, 'node_modules/web': { link: true }, 'node_modules/x/node_modules/@a/b': { version: '1.2.3' }, 'node_modules/alias': { name: 'b.c', version: '2.0.0-beta.1', resolved: 'https://npm.pkg.github.com/b.tgz' } } })],
  'npm 2': ['package-lock.json', JSON.stringify({ lockfileVersion: 2, packages: { 'node_modules/@a/b': { version: '1.2.3' }, 'node_modules/b.c': { version: '2.0.0-beta.1', resolved: 'https://npm.pkg.github.com/b.tgz' } }, dependencies: { '@a/b': { version: '1.2.3' }, 'b.c': { version: '2.0.0-beta.1' } } })],
  'npm 1': ['package-lock.json', JSON.stringify({ lockfileVersion: 1, dependencies: { x: { version: '1.0.0', dependencies: { '@a/b': { version: '1.2.3' } } }, alias: { version: 'npm:b.c@2.0.0-beta.1', resolved: 'https://npm.pkg.github.com/b.tgz' } } }), 'x@1.0.0'],
  'yarn 1': ['yarn.lock', '# yarn lockfile v1\n\n\n"@a/b@^1.0.0", "@a/b@~1.2.0":\n  version "1.2.3"\n  resolved "https://registry.yarnpkg.com/a.tgz#1"\n\n"alias@npm:b.c@^2.0.0":\n  version "2.0.0-beta.1"\n  resolved "https://npm.pkg.github.com/b.tgz"\n  dependencies:\n    left "1.0.0"\n'],
  'yarn 4': ['yarn.lock', '__metadata:\n  version: 8\n\n"@a/b@npm:^1.0.0, @a/b@npm:~1.2.0":\n  version: 1.2.3\n  resolution: "@a/b@npm:1.2.3"\n\n"alias@npm:b.c@^2.0.0":\n  version: 2.0.0-beta.1\n  resolution: "b.c@npm:2.0.0-beta.1::__archiveUrl=https%3A%2F%2Fnpm.pkg.github.com"\n\n"x@workspace:.":\n  version: 0.0.0-use.local\n  resolution: "x@workspace:."\n'],
  'bun': ['bun.lock', '{\n  "lockfileVersion": 1,\n  "packages": {\n    "@a/b": ["@a/b@1.2.3", "", {}, "sha512-a"],\n\n    "alias": ["b.c@2.0.0-beta.1", "", {}, "sha512-b"],\n  }\n}\n'],
}

describe('lockfiles', () => {
  for (const [format, [name, text, extra]] of Object.entries(FORMATS)) {
    it(`reads the installed versions of ${format}`, (t) => {
      const sample = project(t, { [name]: text })
      const lockfile = readLockfiles(sample.root).get(sample.path(name))
      const packages = lockfile.packages.map((locked) => `${locked.name}@${locked.version}`)
      assert.deepEqual(packages.sort(), ['@a/b@1.2.3', 'b.c@2.0.0-beta.1', ...(extra ? [extra] : [])])
      if (format !== 'bun') assert.ok(lockfile.hosts.has('npm.pkg.github.com'))
    })
  }

  it('says when it cannot read or understand a lockfile', (t) => {
    const files = { 'pnpm-lock.yaml': 'a: 1', 'package-lock.json': '<<<<<<< HEAD', 'yarn.lock': 'nothing', 'bun.lock': '{}', 'bun.lockb': '\u0000' }
    const sample = project(t, files)
    mkdirSync(sample.path('npm-shrinkwrap.json'))
    assert.deepEqual([...readLockfiles(sample.root).values()], Array(6).fill(undefined))
  })

  it('takes only the host from an address, never a part that can be secret, and none that only looks like the host', () => {
    const addresses = {
      'https://user:p@ss@A.example:8080/x': 'a.example',
      'https://a.example?key=secret': 'a.example',
      'https://a.example#secret': 'a.example',
      'git+ssh://git@github.com:owner/repo.git': 'github.com',
      'git://a.example/repo': 'a.example',
      ' HTTPS://A.example\n': 'a.example',
      'https://b.example\\@a.example/': 'an unknown address',
      'https://a.example\t.b.example/': 'an unknown address',
      'https://a.example\u00ad.b.example/': 'an unknown address',
      'https:a.example/': 'an unknown address',
      'file:../local': undefined,
      '^1.0.0': undefined,
    }
    for (const [address, host] of Object.entries(addresses)) assert.equal(hostOf(address), host, address)
  })
})
