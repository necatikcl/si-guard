import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { uptime } from 'node:os'
import { join } from 'node:path'
import { hasCode, readText, reasonOf } from './files.js'
import { Refusal } from './finding.js'
import { objectOf, parseJson, stringOf } from './json.js'

/**
 * Before an install starts, it writes a record into this folder of every package that belongs to it. After a success, it
 * removes them. A record that is still there means that the packages may be incomplete or unchecked, also after a crash.
 * The folder is not in node_modules, because "npm ci" and Yarn 1 empty that one during an install.
 */
export const RECORDS = '.si-incomplete'

/** Child processes get the id of their install in this variable, so that the scripts of that install may use sir. */
export const INSTALL_ID_VARIABLE = 'SI_INSTALL_ID'

export interface InstallRecord {
  id: string
  /** The package that the record lies in. */
  folder: string
  command: string
  startedAt: string
  /** How the install ended. Empty while it runs, and after a crash. */
  result: string
  running: boolean
}

/** Both functions throw when they cannot change a record. Then it stays, and so does the lock. */
export interface RunningInstall {
  id: string
  /** Removes the records of this install, and in the folders that it completed also those of earlier ones. */
  close: (completed: string[]) => void
  /** Keeps the records, with the reason. */
  fail: (result: string) => void
}

/** The installs in these folders that did not succeed, or not yet. It throws when it cannot tell. */
export function openInstalls(folders: Iterable<string>): InstallRecord[] {
  return [...folders].flatMap((folder) => recordNames(folder).map((name) => {
    // A record without readable content still counts.
    const fields = objectOf(parseJson(readText(join(folder, RECORDS, name)) ?? ''))
    const result = stringOf(fields.result)
    const startedAt = stringOf(fields.startedAt)
    return {
      id: name.slice(0, -'.json'.length),
      folder,
      command: stringOf(fields.command) || 'an unknown command',
      startedAt: startedAt || 'an unknown time',
      result,
      running: result === '' && isRunning(Number(fields.pid), Date.parse(startedAt)),
    }
  }))
}

/** A project could ship a link in place of the folder, to make si write or delete somewhere else. */
function recordFolder(folder: string): string {
  const path = join(folder, RECORDS)
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${path} is a link`)
  return path
}

function recordNames(folder: string): string[] {
  try {
    return readdirSync(recordFolder(folder)).filter((name) => name.endsWith('.json'))
  } catch (error) {
    // It is also missing when si may not look into the folder around it, which can be far above the project.
    if (hasCode(error, 'ENOENT') || !existsSync(join(folder, RECORDS))) return []
    throw error
  }
}

export function startInstall(folders: string[], command: string): RunningInstall {
  const id = randomUUID()
  const fields = { pid: process.pid, command, startedAt: new Date().toISOString() }
  let earlier: InstallRecord[]
  try {
    for (const folder of folders) writeRecord(folder, id, fields)
    earlier = openInstalls(folders).filter((record) => record.id !== id)
  } catch (error) {
    withdraw(folders, id)
    throw new Refusal('NOT_WRITABLE', `si cannot keep its install record (${reasonOf(error)})`)
  }
  const other = earlier.find(({ running }) => running)
  if (other !== undefined) {
    withdraw(folders, id)
    throw new Refusal('INSTALL_RUNNING', `another install is running in this project (${other.command}, since ${other.startedAt}). Run this again when it has finished.`)
  }

  return {
    id,
    close: (completed) => {
      // Its own records go last. As long as they are there, no other install can start.
      for (const record of earlier) if (completed.includes(record.folder)) removeRecord(record.folder, record.id)
      for (const folder of folders) removeRecord(folder, id)
    },
    fail: (result) => {
      for (const folder of folders) if (existsSync(folder)) writeRecord(folder, id, { ...fields, result })
    },
  }
}

function writeRecord(folder: string, id: string, fields: object): void {
  const path = recordFolder(folder)
  mkdirSync(path, { recursive: true })
  try {
    // It keeps the folder out of commits.
    writeFileSync(join(path, '.gitignore'), '*\n', { flag: 'wx' })
  } catch (error) {
    if (!hasCode(error, 'EEXIST')) throw error
  }
  // Another install must never see a record without its content. It would take it for an old failure, and remove it.
  const draft = join(path, `${randomUUID()}.draft`)
  writeFileSync(draft, JSON.stringify(fields), { flag: 'wx' })
  renameSync(draft, join(path, `${id}.json`))
}

/** Removes a record, and the folder around it after the last one. */
function removeRecord(folder: string, id: string): void {
  const path = recordFolder(folder)
  rmSync(join(path, `${id}.json`), { recursive: true, force: true })
  try {
    if (readdirSync(path).some((name) => name !== '.gitignore')) return
    rmSync(join(path, '.gitignore'), { recursive: true, force: true })
    rmdirSync(path)
  } catch {
    // It is gone already, or another install has just started here. An empty folder does no harm.
  }
}

/** Removes the records of an install that does not start after all. */
function withdraw(folders: string[], id: string): void {
  for (const folder of folders) {
    try {
      removeRecord(folder, id)
    } catch {
      // Where si cannot remove a record, it could not write one either.
    }
  }
}

/** True while the process that wrote the record is there. Another process with the same number is younger than the record. */
function isRunning(pid: number, startedAt: number): boolean {
  return pid !== process.pid && isAlive(pid) && Date.now() - startedAt <= ageOf(pid) + 1_000
}

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0) // Signal 0 only asks whether the process exists.
    return true
  } catch (error) {
    // EPERM: it exists, but belongs to another user or sandbox.
    return hasCode(error, 'EPERM')
  }
}

/** The age of a process in milliseconds. Where the system does not tell, as in a sandbox, the process counts as old enough. */
function ageOf(pid: number): number {
  const seconds = process.platform === 'linux' ? ageOnLinux(pid) : ageFromPs(pid)
  return Number.isNaN(seconds) ? Infinity : seconds * 1_000
}

/** Small containers have no ps. Field 22 of the file is the start of the process, in hundredths of a second since the system started. */
function ageOnLinux(pid: number): number {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    const fieldsBehindName = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    return uptime() - Number(fieldsBehindName[22 - 3]) / 100
  } catch {
    return NaN
  }
}

/** ps prints "[[days-]hours:]minutes:seconds". */
function ageFromPs(pid: number): number {
  const { stdout } = spawnSync('/bin/ps', ['-o', 'etime=', '-p', String(pid)], { encoding: 'utf8' })
  const [, days = 0, hours = 0, minutes, seconds] = /^\s*(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)\s*$/.exec(stdout ?? '') ?? []
  return ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds)
}
