import { join } from 'node:path'
import { checkCode } from './checks/code.js'
import { checkEditorFiles } from './checks/editor.js'
import { checkEnvironmentFile } from './checks/environment.js'
import { checkNativeBuilds } from './checks/native.js'
import { checkLockfile, checkManifest } from './checks/packages.js'
import { checkPushScripts } from './checks/repository.js'
import { checkFile, listFolder } from './files.js'
import type { Finding } from './finding.js'
import { readLockfiles, type Lockfile } from './lockfiles.js'
import type { Project } from './project.js'

const CODE_FILE = /\.[cm]?[jt]sx?$/

export interface Scan {
  findings: Finding[]
  /** The workspace root, the current package and every workspace member. */
  folders: string[]
  lockfiles: Map<string, Lockfile | undefined>
}

/** Reads the files that a package manager, a build tool or an editor trusts. It runs nothing and changes nothing. */
export function scanProject(project: Project): Scan {
  const folders = [...new Set([project.root, project.folder, ...project.members])]
  const lockfiles = new Map(folders.flatMap((folder) => [...readLockfiles(folder)]))
  const findings: Finding[] = []
  for (const folder of folders) {
    findings.push(...checkManifest(folder), ...checkEditorFiles(folder), ...checkPushScripts(folder))
    for (const { name } of listFolder(folder)) {
      const check = CODE_FILE.test(name) ? checkCode : name.startsWith('.env') ? checkEnvironmentFile : undefined
      if (check !== undefined) findings.push(...checkFile(join(folder, name), check))
    }
  }
  for (const [path, lockfile] of lockfiles) findings.push(...checkLockfile(path, lockfile))
  findings.push(...checkNativeBuilds(folders))
  return { findings, folders, lockfiles }
}
