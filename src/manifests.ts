import { randomUUID } from 'node:crypto'
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { listFolder, reasonOf } from './files.js'
import { Refusal } from './finding.js'
import { PNPM_LOCKFILE } from './lockfiles.js'

const MANIFESTS = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock']

export interface Backup {
  path: string
  /** Links are left alone, because the file behind one can belong to another project. */
  before: { content: Buffer; mode: number } | 'missing' | 'link'
}

export interface Restoration {
  restored: string[]
  /** Holds the versions that the restored files replaced, in case somebody edited them during the install. */
  replacedIn: string | undefined
  problems: string[]
}

/** Keeps the manifests and lockfiles in memory. */
export function backUpManifests(folders: string[]): Backup[] {
  return folders.flatMap((folder) => {
    const paths = new Set([...MANIFESTS.map((name) => join(folder, name)), ...branchLockfiles(folder)])
    return [...paths].map(backUp)
  })
}

/** pnpm can name them after a Git branch, so the names are not known in advance. */
function branchLockfiles(folder: string): string[] {
  return listFolder(folder).filter(({ name }) => PNPM_LOCKFILE.test(name)).map(({ name }) => join(folder, name))
}

function backUp(path: string): Backup {
  try {
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (info === undefined) return { path, before: 'missing' }
    return { path, before: info.isFile() ? { content: readFileSync(path), mode: info.mode } : 'link' }
  } catch (error) {
    throw new Refusal('NOT_READABLE', `si cannot read ${path}, so it could not restore it after a failure (${reasonOf(error)})`)
  }
}

/** Puts back every file that differs from its backup. A problem with one file does not stop the others. */
export function restoreManifests(root: string, backups: Backup[]): Restoration {
  const result: Restoration = { restored: [], replacedIn: undefined, problems: [] }
  for (const { path, before } of [...backups, ...newLockfiles(backups)]) {
    if (before === 'link') continue
    try {
      const info = lstatSync(path, { throwIfNoEntry: false })
      if (info !== undefined && !info.isFile()) throw new Error('it is no longer a regular file')
      const current = info === undefined ? undefined : readFileSync(path)
      if (before === 'missing' ? current === undefined : current?.equals(before.content) && info?.mode === before.mode) continue
      if (current !== undefined) {
        result.replacedIn ??= mkdtempSync(join(tmpdir(), 'si-replaced-'))
        const copy = join(result.replacedIn, relative(root, path))
        mkdirSync(dirname(copy), { recursive: true })
        writeFileSync(copy, current)
      }
      if (before === 'missing') rmSync(path)
      else replaceFile(path, before.content, before.mode)
      result.restored.push(path)
    } catch (error) {
      result.problems.push(`${path} (${reasonOf(error)})`)
    }
  }
  return result
}

/** Lockfiles that did not exist when the install started. */
function newLockfiles(backups: Backup[]): Backup[] {
  const known = new Set(backups.map(({ path }) => path))
  const folders = new Set(backups.map(({ path }) => dirname(path)))
  return [...folders].flatMap(branchLockfiles).filter((path) => !known.has(path)).map((path) => ({ path, before: 'missing' }))
}

/** A reader sees the old file or the new one, never a half-written one. */
function replaceFile(path: string, content: Buffer, mode: number): void {
  const draft = `${path}.si-${randomUUID()}`
  try {
    writeFileSync(draft, content, { flag: 'wx' })
    chmodSync(draft, mode)
    renameSync(draft, path)
  } catch (error) {
    rmSync(draft, { force: true })
    throw error
  }
}
