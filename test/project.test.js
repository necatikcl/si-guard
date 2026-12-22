import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { findProject } from '../dist/project.js'
import { manifest, project } from './helpers.js'

const NPM = { 'package-lock.json': '{"lockfileVersion":3}' }
const YARN = { 'yarn.lock': '# yarn lockfile v1\n' }
const BERRY = { 'yarn.lock': '__metadata:\n  version: 8\n' }
const lists = (...workspaces) => ({ 'package.json': manifest({ workspaces }) })
/** Puts the files into a folder. */
const at = (folder, files) => Object.fromEntries(Object.entries({ 'package.json': manifest(), ...files }).map(([name, content]) => [`${folder}/${name}`, content]))

// Every package manager looks for the root of a workspace in its own way. The real ones took these folders too.
const LAYOUTS = {
  'npm: a workspace above': ['a', '. npm', { ...lists('a'), ...NPM, ...at('a') }],
  'npm: a workspace above a folder with settings for pnpm': ['a/b', '. npm', { ...lists('a/*'), ...NPM, 'a/pnpm-workspace.yaml': 'packages: []\n', ...at('a/b', { 'package.json': manifest({ packageManager: 'npm@11.0.0' }) }) }],
  'npm: a workspace in a workspace': ['a', '. npm', { ...lists('a'), ...NPM, ...at('a', lists('b')) }],
  'npm: the nearest of two workspaces': ['a/b', 'a npm', { ...lists('a/*'), ...NPM, ...at('a', { ...lists('b'), ...NPM }), ...at('a/b') }],
  'npm: a new workspace without a lockfile': ['a', '. npm', { ...lists('a'), ...at('a', { 'pnpm-lock.yaml': '' }) }],
  'npm: a workspace that does not list the folder': ['b', 'b npm', { ...lists('a'), ...NPM, ...at('b') }],
  'pnpm: a workspace above': ['a', '. pnpm', { 'pnpm-workspace.yaml': 'packages: [a]\n', ...at('a') }],
  'pnpm: only the nearest settings file counts': ['a/b', 'a/b pnpm', { 'pnpm-workspace.yaml': 'packages: [a/b]\n', ...at('a', { 'pnpm-workspace.yaml': 'packages: []\n' }), ...at('a/b') }],
  'pnpm: a workspace above a folder with "workspaces"': ['a/b', '. pnpm', { 'pnpm-workspace.yaml': 'packages: [a/*]\n', ...at('a', lists('*')), ...at('a/b') }],
  'pnpm: a folder with "workspaces" that the workspace above does not list': ['a', 'a pnpm', { ...lists('a'), 'pnpm-workspace.yaml': 'packages: []\n', ...at('a', lists('*')) }],
  'pnpm: a workspace of its own in a workspace of npm': ['a', 'a pnpm', { ...lists('a'), ...NPM, ...at('a', { 'pnpm-workspace.yaml': 'packages: [b]\n' }) }],
  'Yarn 1: a workspace above': ['a', '. yarn', { ...lists('a'), ...YARN, ...at('a', NPM) }],
  'Yarn 1: a workspace in a workspace': ['a', 'a yarn', { ...lists('a'), ...YARN, ...at('a', { ...lists('b'), ...YARN }) }],
  'Yarn 1: only the nearest workspace counts': ['a/b', 'a/b yarn', { ...lists('a/b'), ...YARN, ...at('a', lists('x')), ...at('a/b') }],
  'Yarn 1: a workspace in a workspace, without a lockfile': ['a/b', 'a yarn', { ...lists('a'), ...YARN, ...at('a', lists('b')), ...at('a/b') }],
  'Yarn 4: a workspace above': ['a', '. berry', { ...lists('a'), ...BERRY, ...at('a') }],
  'Yarn 4: a lockfile of its own': ['a', 'a berry', { ...lists('a'), ...BERRY, ...at('a', BERRY) }],
  'Yarn 4: a workspace in a workspace': ['a/b', '. berry', { ...lists('a'), ...BERRY, ...at('a', lists('b')), ...at('a/b') }],
  'Yarn 4: the same when both list the folder': ['a/b', '. berry', { ...lists('a', 'a/b'), ...BERRY, ...at('a', { 'package.json': manifest({ workspaces: ['b'], packageManager: 'yarn@4.0.0' }) }), ...at('a/b') }],
  'Yarn 4: the topmost package.json, as long as there is no lockfile': ['a/b', '. berry', { 'package.json': manifest({ workspaces: ['a'], packageManager: 'yarn@4.0.0' }), ...at('a', lists('b')), ...at('a/b') }],
}

describe('the root of a project', () => {
  for (const [name, [folder, expected, files]] of Object.entries(LAYOUTS)) {
    it(name, (t) => {
      const sample = project(t, { 'package.json': manifest(), ...files })
      const { root, manager } = findProject(sample.path(folder))
      assert.equal(`${root.slice(sample.root.length + 1) || '.'} ${manager}`, expected)
    })
  }
})
