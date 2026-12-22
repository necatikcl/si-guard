import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readText, reasonOf } from './files.js'
import { Refusal } from './finding.js'
import { listOf, objectOf, stringOf, type JsonObject } from './json.js'
import { parseYaml } from './yaml.js'

export interface Setting {
  path: string
  key: string
  value: string
  /** The top-level key around a YAML setting, or what stands in front of the colon in .npmrc, such as a scope. Empty for all others. */
  section: string
}

/** The settings files of npm, pnpm and Yarn. A later setting wins over an earlier one. */
const READERS: [name: string, read: (path: string) => Setting[]][] = [
  ['.npmrc', (path) => readLines(path, NPMRC_LINE)],
  ['.yarnrc', (path) => readLines(path, YARNRC_LINE)],
  ['.yarnrc.yml', (path) => [...flatten(path, readYaml(path))]],
  ['pnpm-workspace.yaml', (path) => [...flatten(path, readYaml(path))]],
]

/** The settings in a folder. It throws at a file that si does not understand. */
export function settingsIn(folder: string): Setting[] {
  return READERS.flatMap(([name, read]) => read(join(folder, name)))
}

/** The settings in the home folder. They belong to the user, so a file that si does not understand must not stop it. */
export function homeSettings(): { settings: Setting[]; problems: Refusal[] } {
  const settings: Setting[] = []
  const problems: Refusal[] = []
  for (const [name, read] of READERS) {
    try {
      settings.push(...read(join(homedir(), name)))
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      problems.push(error)
    }
  }
  return { settings, problems }
}

/** "https-proxy", "httpsProxy" and "HTTPS_PROXY" are the same setting. */
export function plainKey(key: string): string {
  return key.toLowerCase().replace(/[-_]/g, '')
}

/** The "packages" list of pnpm-workspace.yaml. */
export function pnpmPackages(root: string): string[] {
  return listOf(readYaml(join(root, 'pnpm-workspace.yaml')).packages).map(stringOf)
}

/** "name=value", "name[]=value", "@scope:name=value", or only "name" for true, with or without a comment. */
const NPMRC_LINE = /^(["']?)(?:(@[^\s"'=:]+|node-mirror):)?(?:[\w-]+\.)*([\w-]+)\1(?:\[\])?\s*(?:=(.*)|(?<=\s)[#;][^=]*)?$/s
/** "name value", also for single commands, as in "--install.name value". "name:" starts a group. */
const YARNRC_LINE = /^(["']?)(?:(@[^\s"'=:]+):)?(?:[\w*-]+\.)*([\w-]+)\1(?::|\s+("(?:[^"\\]|\\.)*"|[^\s",:]+))?(?:\s*#.*)?$/s
/** Comments, logins such as "//${HOST}/:_authToken", and names that no package manager could take for another one. */
const IGNORED_LINE = /^(?:$|[#;]|["']?\/\/|[\w@.:/ \t-]+(?:=|$))/

/** Package managers read these files in different ways, for example a name with escapes. So a line has to be clear. */
function readLines(path: string, form: RegExp): Setting[] {
  return textOf(path).split(/\r\n?|\n/).flatMap((text, index) => {
    const line = text.trim()
    const [, , section = '', key, value = ''] = form.exec(line) ?? []
    if (key !== undefined) return [{ path, key, value: plainValue(value.trim()), section }]
    if (!IGNORED_LINE.test(line)) throw unreadable(path, `line ${index + 1}`)
    return []
  })
}

/** Without its quotes. A value that has none ends at a comment. Only a comment behind a space means the same to all package managers. */
function plainValue(text: string): string {
  if (/^["']/.test(text)) return text.replace(/^["']|["']$/g, '')
  const [value = ''] = text.split(/ [#;]/)
  return value.trim()
}

function readYaml(path: string): JsonObject {
  const text = textOf(path)
  try {
    return objectOf(parseYaml(text))
  } catch (error) {
    throw unreadable(path, reasonOf(error))
  }
}

function textOf(path: string): string {
  const text = readText(path)
  if (text === undefined && existsSync(path)) throw new Refusal('SETTINGS_UNREADABLE', `si cannot read ${path}`)
  return text ?? ''
}

function* flatten(path: string, map: JsonObject, section = ''): Generator<Setting, undefined> {
  for (const [key, value] of Object.entries(map)) {
    if (typeof value === 'string') yield { path, key, value, section }
    else yield* flatten(path, objectOf(value), section || key)
  }
}

/** A setting that nobody understands could lead around the firewall. */
function unreadable(path: string, what: string): Refusal {
  return new Refusal('SETTINGS_UNREADABLE', `si does not understand ${path} (${what}). Write it in a simpler way.`)
}
