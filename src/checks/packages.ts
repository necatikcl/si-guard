import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { readText } from '../files.js'
import type { Finding } from '../finding.js'
import { objectOf, parseJson, stringOf } from '../json.js'
import { aliasTarget, type LockedPackage, type Lockfile } from '../lockfiles.js'
import { isMalicious } from '../rules.js'
import { runsDownloadedCode } from './downloads.js'

const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']

/** Scripts that a package manager starts on its own during an install. */
const INSTALL_SCRIPTS = new Set([
  'pnpm:devPreinstall', 'preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare',
  'predependencies', 'dependencies', 'postdependencies',
])

export function checkManifest(folder: string): Finding[] {
  const path = join(folder, 'package.json')
  if (!existsSync(path)) return []
  const parsed = parseJson(readText(path) ?? '')
  if (parsed === undefined) return [{ level: 'warn', code: 'MANIFEST_UNREADABLE', message: 'not valid JSON, so it was not checked', path }]

  const manifest = objectOf(parsed)
  const findings: Finding[] = []
  for (const field of DEPENDENCY_FIELDS) {
    for (const [name, range] of Object.entries(objectOf(manifest[field]))) {
      findings.push(...checkPackage(requestedPackage(name, stringOf(range)), path))
    }
  }
  for (const [name, command] of Object.entries(objectOf(manifest.scripts))) {
    if (!INSTALL_SCRIPTS.has(name) || !runsDownloadedCode(stringOf(command))) continue
    const message = `the "${name}" script runs code from the internet during every install. Move it to a script that you start yourself.`
    findings.push({ level: 'block', code: 'INSTALL_SCRIPT', message, path })
  }
  return findings
}

export function checkLockfile(path: string, lockfile: Lockfile | undefined): Finding[] {
  if (lockfile === undefined) {
    return [{ level: 'warn', code: 'LOCKFILE_UNREADABLE', message: 'si does not understand this lockfile, so its packages were not checked', path }]
  }
  return lockfile.packages.flatMap((locked) => checkPackage(locked, path))
}

/** Checks the packages that somebody typed: "name", "name@1.0.0", "@scope/name@tag" or "alias@npm:name@1.0.0". */
export function checkRequested(specs: string[]): Finding[] {
  return specs.flatMap((spec) => {
    const [, name, range = ''] = /^((?:@[^/@\s]+\/)?[^/@\s:]+)(?:@(.*))?$/.exec(spec.replace(/^npm:/, '')) ?? []
    return name === undefined ? [] : checkPackage(requestedPackage(name, range))
  })
}

function requestedPackage(name: string, range: string): LockedPackage {
  const real = aliasTarget(range) ?? { name, version: range }
  // "=1.0.0" and "v1.0.0" are exact versions too. A range such as "^1.0.0" matches no listed version: the lockfile tells which one was chosen.
  return { name: real.name, version: real.version.trim().replace(/^[=v]+/, '') }
}

function checkPackage({ name, version }: LockedPackage, path?: string): Finding[] {
  if (!isMalicious(name, version)) return []
  const advice = path === undefined ? '' : '. Remove what needs it from package.json, delete the lockfile and node_modules, then run si.'
  return [{ level: 'block', code: 'MALICIOUS_PACKAGE', message: `${name}${version === '' ? '' : `@${version}`} is known malware${advice}`, path }]
}
