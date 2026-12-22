import { basename } from 'node:path'
import type { Finding } from '../finding.js'
import { hostOf, UNKNOWN_HOST } from '../lockfiles.js'
import { belowHome, type Project } from '../project.js'
import type { Scan } from '../scan.js'
import { homeSettings, plainKey, settingsIn, type Setting } from '../settings.js'

/** The hosts whose JavaScript packages Socket Firewall Free checks. It passes everything else through. */
const CHECKED_HOSTS = new Set(['registry.npmjs.org', 'registry.yarnpkg.com'])

const PROXY_KEYS = new Set(['proxy', 'httpproxy', 'httpsproxy', 'noproxy'])
const REGISTRY_KEYS = new Set(['registry', 'npmregistryserver'])
/** npm and pnpm 10 read "etc/npmrc" in the folder "prefix". Yarn 1 takes every option of its command line from .yarnrc. */
const REDIRECTING_KEYS = new Set(['userconfig', 'globalconfig', 'prefix', 'useyarnrc', 'cwd', 'dir'])
const REGISTRY_VARIABLE = /^(?:p?npm_config_registry|yarn_registry|yarn_npm_registry_server)$/i

/** Finds settings that lead downloads around the firewall. They matter for installs, not for scripts. */
export function checkFirewallSettings({ cwd, manager }: Project, { folders, lockfiles }: Scan): Finding[] {
  const findings: Finding[] = []
  const unchecked = new Map<string, string>()
  const note = (host: string, source: string): void => {
    if (!CHECKED_HOSTS.has(host)) unchecked.set(host, source)
  }

  // Yarn also reads the settings in every folder above the current one.
  const parents = manager === 'yarn' || manager === 'berry' ? belowHome(cwd) : []
  for (const setting of [...new Set([...folders, ...parents])].flatMap(settingsIn)) {
    const { path, key, value, section } = setting
    const host = hostOf(value)
    // Yarn 2 and later can have another proxy for each host, in "networkSettings".
    if (PROXY_KEYS.has(plainKey(key)) && (section === '' || section === 'networkSettings')) {
      const message = `"${key}" can lead downloads around Socket Firewall. Remove it from the project.`
      findings.push({ level: 'block', code: 'FIREWALL_PROXY', message, path })
    } else if (section === '' && leadsElsewhere(plainKey(key), value)) {
      const message = `"${key}" leads the package manager to another folder or to settings that si does not check. Remove it from the project.`
      findings.push({ level: 'block', code: 'FIREWALL_SETTINGS', message, path })
    } else if (isDefaultRegistry(setting)) {
      if (host !== undefined && CHECKED_HOSTS.has(host) && /^https:/i.test(value)) continue
      const message = `every package comes from ${host ?? UNKNOWN_HOST}. Socket Firewall Free checks only the public npm registry, over https.`
      findings.push({ level: 'block', code: 'FIREWALL_REGISTRY', message, path })
    } else if (isOtherSource(setting)) {
      note(host ?? UNKNOWN_HOST, basename(path))
    }
  }
  for (const [path, lockfile] of lockfiles) for (const host of lockfile?.hosts ?? []) note(host, basename(path))
  // The user may choose another registry for all projects. That is a warning, because a project did not decide it.
  const home = homeSettings()
  for (const { code, message } of home.problems) findings.push({ level: 'warn', code, message })
  for (const setting of home.settings) if (isDefaultRegistry(setting)) note(hostOf(setting.value) ?? UNKNOWN_HOST, `~/${basename(setting.path)}`)
  for (const [name, value = ''] of Object.entries(process.env)) if (REGISTRY_VARIABLE.test(name) && value !== '') note(hostOf(value) ?? UNKNOWN_HOST, name)

  if (unchecked.size > 0) {
    const hosts = [...unchecked].map(([host, source]) => `${host} (${source})`).join(', ')
    findings.push({ level: 'warn', code: 'FIREWALL_COVERAGE', message: `Socket Firewall Free does not check downloads from ${hosts}` })
  }
  return findings
}

/** "global" and "location" would turn an install of the project into a global one. */
function leadsElsewhere(key: string, value: string): boolean {
  if (key === 'global') return value !== 'false'
  if (key === 'location') return value !== 'user' && value !== 'project'
  return REDIRECTING_KEYS.has(key)
}

/**
 * A registry for some packages: "@scope:registry" in .npmrc, "npmScopes" in Yarn, and the lists of pnpm. "npmRegistries" in Yarn
 * only holds logins. The mirrors are for Node.js, which pnpm can download too.
 */
function isOtherSource({ key, section }: Setting): boolean {
  if (['registries', 'namedRegistries', 'node-mirror', 'nodeDownloadMirrors'].includes(section)) return true
  return (section === 'npmScopes' || section.startsWith('@')) && REGISTRY_KEYS.has(plainKey(key))
}

/** pnpm can also name it "default" in its list of registries. */
function isDefaultRegistry({ key, section }: Setting): boolean {
  return section === '' ? REGISTRY_KEYS.has(plainKey(key)) : section === 'registries' && key === 'default'
}
