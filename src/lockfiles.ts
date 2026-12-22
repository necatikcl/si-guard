import { join } from 'node:path'
import { listFolder, readText } from './files.js'
import { objectOf, parseJson, stringOf } from './json.js'

export interface LockedPackage {
  name: string
  version: string
}

export interface Lockfile {
  packages: LockedPackage[]
  /** Hosts that the lockfile names for single packages. pnpm names none for the default registry. */
  hosts: Set<string>
}

/** pnpm can keep one lockfile for each Git branch: "pnpm-lock.main.yaml". */
export const PNPM_LOCKFILE = /^pnpm-lock\.(?:.+\.)?yaml$/

const READERS: [name: RegExp, read: (text: string) => Lockfile | undefined][] = [
  [PNPM_LOCKFILE, readPnpm],
  [/^(?:package-lock|npm-shrinkwrap)\.json$/, readNpm],
  [/^yarn\.lock$/, readYarn],
  [/^bun\.lock$/, readBun],
  [/^bun\.lockb$/, () => undefined], // A binary format.
]

/** Reads every lockfile in a folder. The value is undefined when si cannot read or understand the file. */
export function readLockfiles(folder: string): Map<string, Lockfile | undefined> {
  const found = new Map<string, Lockfile | undefined>()
  for (const { name } of listFolder(folder)) {
    const read = READERS.find(([pattern]) => pattern.test(name))?.[1]
    if (read === undefined) continue
    const text = readText(join(folder, name))
    found.set(join(folder, name), text === undefined ? undefined : read(text))
  }
  return found
}

/** Stands for the host of an address that does not show it clearly. */
export const UNKNOWN_HOST = 'an unknown address'

const HOST = /^[a-z+]+:\/\/(?:[^/?#\\\s]*@)?([\w.-]+)(?::[^/?#@\\\s]*)?(?=[/?#]|$)/i

/** The host of a download address, or undefined for a version range, a file or a workspace link. */
export function hostOf(address: string): string | undefined {
  const text = address.trim()
  if (!/^(?:git\+)?(?:https?|ssh|git):/i.test(text.replace(/\s/g, ''))) return undefined
  // Package managers skip tabs and take a backslash for a slash, so "https://evil.example\@registry.npmjs.org/" leads to
  // evil.example. A host counts only when nothing unusual stands around it.
  return HOST.exec(text)?.[1]?.toLowerCase() ?? UNKNOWN_HOST
}

/** The same for a text that can hold escapes, such as "https\u003a//". No package manager writes them, so si does not decode them. */
function hostInText(address: string): string | undefined {
  return address.includes('\\') ? UNKNOWN_HOST : hostOf(address)
}

// "@scope/name@1.0.0(peer)", with a slash or a host in front in older versions, and "/name/1.0.0_peer" in the oldest.
const PNPM_KEY = /^(?:\/|[^@/.]+(?:\.[^@/.]+)+\/)?((?:@[^/]+\/)?[^@/]+)[@/]([^():_]+)/

function readPnpm(text: string): Lockfile | undefined {
  if (!/^lockfileVersion:/m.test(text)) return undefined
  const lockfile: Lockfile = { packages: [], hosts: new Set() }
  let inPackages = false
  for (const line of text.split('\n')) {
    if (line.startsWith('   ')) {
      const address = /(?:^ +|[{,] *)["']?(?:tarball|repo|url)["']? *: *["']?(.*)/.exec(line)?.[1]
      const host = address === undefined ? undefined : hostInText(address)
      if (host !== undefined) lockfile.hosts.add(host)
      continue
    }
    if (/^\w/.test(line)) inPackages = line.startsWith('packages:')
    if (!inPackages) continue
    const key = /^ {2}(?:\? )?(?:'([^']*)'|"([^"]*)"|(\S.*?)(?::\s|:?$))/.exec(line)
    const [, name, version] = PNPM_KEY.exec(key?.[1] ?? key?.[2] ?? key?.[3] ?? '') ?? []
    if (name !== undefined && version !== undefined) lockfile.packages.push({ name, version })
  }
  return lockfile
}

function readNpm(text: string): Lockfile | undefined {
  const root = objectOf(parseJson(text))
  if (root.lockfileVersion === undefined) return undefined
  const lockfile: Lockfile = { packages: [], hosts: new Set() }
  const add = (name: string, version: string, resolved: string): void => {
    const real = aliasTarget(version)
    lockfile.packages.push(real ?? { name, version })
    const host = hostOf(resolved)
    if (host !== undefined) lockfile.hosts.add(host)
  }
  // Version 2 and 3 list every installed folder.
  for (const [path, value] of Object.entries(objectOf(root.packages))) {
    const at = path.lastIndexOf('node_modules/')
    const entry = objectOf(value)
    if (at < 0 || entry.link === true) continue
    add(stringOf(entry.name) || path.slice(at + 'node_modules/'.length), stringOf(entry.version), stringOf(entry.resolved))
  }
  // Version 1 holds a tree. Version 2 has both, for old versions of npm.
  const trees = root.packages === undefined ? [root.dependencies] : []
  for (const tree of trees) {
    for (const [name, value] of Object.entries(objectOf(tree))) {
      const entry = objectOf(value)
      add(name, stringOf(entry.version), stringOf(entry.resolved))
      if (entry.dependencies !== undefined) trees.push(entry.dependencies)
    }
  }
  return lockfile
}

function readYarn(text: string): Lockfile | undefined {
  const lockfile: Lockfile = { packages: [], hosts: new Set() }
  if (text.includes('__metadata:')) {
    for (const [, name = '', source = ''] of text.matchAll(/^ {2}resolution: "((?:@[^/"]+\/)?[^@"]+)@([^"]+)"/gm)) {
      const version = /^npm:([^:]+)/.exec(source)?.[1]
      if (version !== undefined) lockfile.packages.push({ name, version })
      // A package from another registry carries its address: "npm:1.0.0::__archiveUrl=https%3A%2F%2F…".
      const archive = /__archiveUrl=([^&]+)/.exec(source)?.[1]?.replace(/%3a/gi, ':').replace(/%2f/gi, '/')
      const host = hostInText(archive ?? source)
      if (host !== undefined) lockfile.hosts.add(host)
    }
    return lockfile
  }
  const entry = /^"?((?:@[^/\s"]+\/)?[^@\s",]+)@(.*):\r?\n {2}version "([^"]+)"(?:\r?\n {2}resolved "([^"]+)")?/gm
  for (const [, name = '', range = '', version = '', resolved = ''] of text.matchAll(entry)) {
    lockfile.packages.push({ name: aliasTarget(range)?.name ?? name, version })
    const host = hostInText(resolved)
    if (host !== undefined) lockfile.hosts.add(host)
  }
  // Yarn starts a new project with an empty file.
  return lockfile.packages.length > 0 || text.trim() === '' || text.includes('# yarn lockfile v1') ? lockfile : undefined
}

function readBun(text: string): Lockfile | undefined {
  if (!text.includes('"lockfileVersion"')) return undefined
  const lockfile: Lockfile = { packages: [], hosts: new Set() }
  for (const [, name = '', version = ''] of text.matchAll(/^ {4}"[^"\n]+": \["((?:@[^/"]+\/)?[^@"]+)@([^"]+)"/gm)) {
    lockfile.packages.push({ name, version })
  }
  return lockfile
}

/** "npm:real-name@1.0.0" installs another package under a chosen name. */
export function aliasTarget(range: string): LockedPackage | undefined {
  const [, name, version = ''] = /^npm:((?:@[^/\s"]+\/)?[^@\s",]+)(?:@([^\s",]+))?/.exec(range) ?? []
  return name === undefined ? undefined : { name, version }
}
