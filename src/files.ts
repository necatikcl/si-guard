import { closeSync, constants, fstatSync, openSync, readdirSync, readSync, statSync, type Dirent } from 'node:fs'
import type { Finding } from './finding.js'

const MAX_BYTES = 64 * 1024 * 1024

/** Reads a regular file. Returns undefined when there is none, when it cannot be read or when it is larger than 64 MB. */
export function readText(path: string): string | undefined {
  let file: number
  try {
    // Without O_NONBLOCK, a named pipe in the project would stop si here for ever.
    file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK)
  } catch {
    return undefined
  }
  try {
    const info = fstatSync(file)
    if (!info.isFile() || info.size > MAX_BYTES) return undefined
    const buffer = Buffer.allocUnsafe(info.size)
    let length = 0
    while (length < buffer.length) {
      const count = readSync(file, buffer, length, buffer.length - length, length)
      if (count === 0) break
      length += count
    }
    return buffer.toString('utf8', 0, length)
  } catch {
    return undefined
  } finally {
    closeSync(file)
  }
}

/** Passes the text of a file to a check. A missing file gives nothing, and one that si cannot read gives a warning. */
export function checkFile(path: string, check: (path: string, text: string) => Finding[]): Finding[] {
  const text = readText(path)
  if (text !== undefined) return check(path, text)
  if (isMissing(path)) return []
  return [{ level: 'warn', code: 'FILE_UNREADABLE', message: 'cannot be read or is larger than 64 MB, so it was not checked', path }]
}

/** False as well when si may not look into the folder, because then it cannot tell. */
function isMissing(path: string): boolean {
  try {
    return !statSync(path).isFile()
  } catch (error) {
    return hasCode(error, 'ENOENT') || hasCode(error, 'ENOTDIR')
  }
}

/** The entries of a folder, or none when it does not exist or cannot be read. */
export function listFolder(path: string): Dirent[] {
  try {
    return readdirSync(path, { withFileTypes: true })
  } catch {
    return []
  }
}

/** Tells the reason for a failed file operation, such as "ENOENT". */
export function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}

export function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
