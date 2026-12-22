import { existsSync, globSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, matchesGlob } from 'node:path'
import { listFolder, readText } from './files.js'
import { Refusal } from './finding.js'
import { listOf, objectOf, parseJson, stringOf, type JsonObject } from './json.js'
import { PNPM_LOCKFILE } from './lockfiles.js'
import { pnpmPackages } from './settings.js'

/** 'yarn' is Yarn 1. 'berry' is Yarn 2 and later, which has other commands and another lockfile. */
export type Manager = 'pnpm' | 'npm' | 'yarn' | 'berry' | 'bun'

export interface Project {
  /** The folder that the command was started in. */
  cwd: string
  /** The nearest folder that is a project, or the current folder when there is none. */
  folder: string
  /** The folder of the lockfile: the workspace root, or the same folder. */
  root: string
  manager: Manager
  /** The folders of the workspace, as its root declares them. */
  members: string[]
}

export function findProject(cwd: string): Project {
  const folder = upward(cwd).find(isProject) ?? cwd
  const isOwnRoot = isPnpmRoot(folder) && managerOf(folder) === 'pnpm'
  // A workspace decides for the packages that it lists, even when the lockfile of another manager was left behind in the folder.
  for (const parent of isOwnRoot ? [] : upward(folder).drop(1)) {
    if (!isPnpmRoot(parent) && !hasWorkspaces(parent)) continue
    const manager = detectManager(parent)
    const workspace = workspaceOf(folder, manager)
    if (workspace.root === parent) return { cwd, folder, manager, ...workspace }
  }
  const manager = detectManager(folder)
  return { cwd, folder, manager, ...workspaceOf(folder, manager) }
}

/**
 * True for a package below a pnpm workspace that does not list it. pnpm 11 and later installs such a package on its own.
 * pnpm 10 installs the workspace instead and leaves the package out, unless it gets the option --ignore-workspace.
 */
export function isUnlisted({ folder, root, manager }: Project): boolean {
  const workspace = upward(folder).find(isPnpmRoot)
  return manager === 'pnpm' && workspace !== undefined && workspace !== root
}

/** The root of a pnpm workspace does not need a package.json. */
export function isProject(folder: string): boolean {
  return existsSync(join(folder, 'package.json')) || isPnpmRoot(folder)
}

/**
 * The folder that npm and pnpm would take for the project instead. They stop at the first folder with a package.json or with
 * node_modules. A tool can leave node_modules behind on its own, for its cache.
 */
export function strayModules({ cwd, folder, manager }: Project): string | undefined {
  if (manager !== 'npm' && manager !== 'pnpm') return undefined
  const nearest = upward(cwd).find((parent) => isProject(parent) || existsSync(join(parent, 'node_modules')))
  return nearest === folder ? undefined : nearest
}

/** The package.json of a folder. It is empty when the file is missing or broken. */
export function manifestOf(folder: string): JsonObject {
  return objectOf(parseJson(readText(join(folder, 'package.json')) ?? ''))
}

function isPnpmRoot(folder: string): boolean {
  return existsSync(join(folder, 'pnpm-workspace.yaml'))
}

function hasWorkspaces(folder: string): boolean {
  return manifestOf(folder).workspaces !== undefined
}

/** The root that a manager takes for a folder: a workspace above that lists it, or the folder itself. */
function workspaceOf(folder: string, manager: Manager): Pick<Project, 'root' | 'members'> {
  for (const root of possibleRoots(folder, manager)) {
    const members = root === folder ? [] : workspaceMembers(root, manager)
    if (members.includes(folder)) return { root, members }
  }
  return { root: folder, members: workspaceMembers(folder, manager) }
}

/** Only npm goes on when a workspace does not list the folder. The others look at a single one, and each finds it in its own way. */
function possibleRoots(folder: string, manager: Manager): Iterable<string> {
  if (manager === 'pnpm') return upward(folder).filter(isPnpmRoot).take(1)
  if (manager === 'yarn') return upward(folder).filter(hasWorkspaces).take(1)
  if (manager !== 'berry') return upward(folder)
  const folders = [...upward(folder)]
  const root = folders.find((parent) => existsSync(join(parent, 'yarn.lock'))) ?? folders.findLast((parent) => existsSync(join(parent, 'package.json')))
  return root === undefined ? [] : [root]
}

/** The packages of a workspace. In Yarn 2 and later, each of them can have a workspace of its own. */
function workspaceMembers(root: string, manager: Manager): string[] {
  const members = new Set<string>()
  const add = (folder: string): void => {
    for (const member of listedPackages(folder, manager)) {
      if (members.has(member)) continue
      members.add(member)
      if (manager === 'berry') add(member)
    }
  }
  add(root)
  return [...members]
}

function listedPackages(root: string, manager: Manager): string[] {
  const field = manifestOf(root).workspaces
  const patterns = manager === 'pnpm' ? pnpmPackages(root) : listOf(objectOf(field).packages ?? field).map(stringOf)
  const named: string[] = []
  const excluded: string[] = []
  for (const pattern of patterns) {
    const manifest = `${pattern.replace(/^!?(?:\.\/)?/, '')}/package.json`.replace(/\/{2,}/g, '/')
    // A workspace must not lead the scan out of the project.
    if (manifest.startsWith('/') || manifest.split('/').includes('..')) continue
    if (pattern.startsWith('!')) excluded.push(manifest)
    else named.push(manifest)
  }
  const found = globSync(named, { cwd: root, exclude: (name) => basename(name) === 'node_modules' })
  const members = found.filter((manifest) => !excluded.some((pattern) => matchesGlob(manifest, pattern)))
  return members.map((manifest) => join(root, dirname(manifest)))
}

/** The folder itself, then each parent up to the root of the disk. */
export function* upward(start: string): Generator<string, undefined> {
  for (let folder = start; ; folder = dirname(folder)) {
    yield folder
    if (dirname(folder) === folder) return
  }
}

/** The folder and its parents, up to the home folder. That one is left out: its files belong to the user, not to a project. */
export function* belowHome(start: string): Generator<string, undefined> {
  for (const folder of upward(start)) {
    if (folder === homedir() && folder !== start) return
    yield folder
  }
}

/** What npm, pnpm, Yarn 1 and Yarn 2 leave behind in a folder after an install. A tool can create node_modules on its own, for its cache. */
const INSTALLED = ['node_modules/.package-lock.json', 'node_modules/.modules.yaml', 'node_modules/.yarn-integrity', 'node_modules/.yarn-state.yml', '.pnp.cjs']

/**
 * The folders that Node.js takes the packages for the scripts of a project from: all from its own folder up to its root, and
 * further up when nobody has installed anything in the root.
 */
export function* packageFolders({ folder, root }: Project): Generator<string, undefined> {
  let hasReachedRoot = false
  for (const parent of upward(folder)) {
    yield parent
    hasReachedRoot ||= parent === root
    if (hasReachedRoot && INSTALLED.some((name) => existsSync(join(parent, name)))) return
  }
}

/** The nearest evidence wins. Without any, pnpm is the default, except for "workspaces": it ignores them and would leave their packages out. */
function detectManager(folder: string): Manager {
  for (const parent of belowHome(folder)) {
    const manager = managerOf(parent)
    if (manager !== undefined) return manager
  }
  return belowHome(folder).some(hasWorkspaces) ? 'npm' : 'pnpm'
}

function managerOf(folder: string): Manager | undefined {
  const has = (name: string): boolean => existsSync(join(folder, name))
  const manifest = manifestOf(folder)
  const [pinned = '', version = ''] = stringOf(manifest.packageManager).split('@')
  if (pinned !== '') return managerNamed(pinned, version, folder)
  const engines = objectOf(manifest.devEngines).packageManager
  const engine = objectOf(listOf(engines)[0] ?? engines)
  if (stringOf(engine.name) !== '') return managerNamed(stringOf(engine.name), stringOf(engine.version), folder)

  if (isPnpmRoot(folder) || listFolder(folder).some(({ name }) => PNPM_LOCKFILE.test(name))) return 'pnpm'
  if (has('yarn.lock')) return yarnGeneration(folder)
  // npm leaves the last file even in projects that keep no lockfile.
  if (has('package-lock.json') || has('npm-shrinkwrap.json') || has('node_modules/.package-lock.json')) return 'npm'
  return has('bun.lock') || has('bun.lockb') ? 'bun' : undefined
}

function managerNamed(name: string, version: string, folder: string): Manager {
  if (name === 'pnpm' || name === 'npm' || name === 'bun') return name
  if (name !== 'yarn') throw new Refusal('USAGE', `package.json names the package manager "${name}". si knows npm, pnpm and yarn.`)
  const major = /\d+/.exec(version)?.[0]
  if (major === undefined) return yarnGeneration(folder)
  return Number(major) > 1 ? 'berry' : 'yarn'
}

function yarnGeneration(folder: string): Manager {
  const isBerry = existsSync(join(folder, '.yarnrc.yml')) || (readText(join(folder, 'yarn.lock')) ?? '').includes('__metadata:')
  return isBerry ? 'berry' : 'yarn'
}
