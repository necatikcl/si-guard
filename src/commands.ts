import { Refusal } from './finding.js'
import type { Manager, Project } from './project.js'
import { plainKey, settingsIn } from './settings.js'

export type PackageCommand = 'install' | 'add' | 'remove' | 'update' | 'outdated'

export interface Command {
  program: string
  args: string[]
}

const VERBS = {
  pnpm: { install: 'i', add: 'add', remove: 'remove', update: 'update', outdated: 'outdated' },
  npm: { install: 'i', add: 'i', remove: 'uninstall', update: 'update', outdated: 'outdated' },
  yarn: { install: 'install', add: 'add', remove: 'remove', update: 'upgrade', outdated: 'outdated' },
  berry: { install: 'install', add: 'add', remove: 'remove', update: 'up', outdated: undefined },
}

/**
 * What "si -- <operation>" accepts. "changes" go through the firewall, "reads" run directly.
 * Everything else is refused, because pnpm and Yarn run an unknown word as a script.
 */
const OPERATIONS = {
  pnpm: {
    changes: 'install i add remove rm uninstall un update up upgrade dedupe import link ln unlink prune rebuild rb fetch patch-commit patch-remove approve-builds',
    reads: 'list ls ll la why outdated audit licenses view info show',
  },
  npm: {
    changes: 'install i add ci clean-install uninstall remove rm un unlink link ln update up upgrade dedupe ddp prune rebuild rb shrinkwrap',
    reads: 'list ls ll la why explain outdated audit view info show fund query',
  },
  yarn: { changes: 'install add remove upgrade upgrade-interactive link unlink import', reads: 'list why outdated audit info licenses' },
  berry: { changes: 'install add remove up dedupe link unlink rebuild unplug patch-commit', reads: 'why info' },
}

const GLOBAL = new Set(['-g', '--global'])
const INTERACTIVE = new Set(['-i', '--interactive'])
const FROZEN = new Set(['--frozen', '--frozen-lockfile', '--immutable'])
const PRODUCTION = new Set(['-P', '--prod', '--production'])

const SAVING = new Set([
  '-D', '--save-dev', '--dev', '-E', '--save-exact', '--exact', '-O', '--save-optional', '--optional', '-P', '--save-prod', '--save-peer', '--peer',
  '-S', '--save', '--latest', '-L', ...INTERACTIVE,
])
/** Options that leave no package out. */
const COMPLETE = new Set([
  ...FROZEN, '--no-frozen-lockfile', '--no-immutable', '--force', '-f', '--ignore-scripts', '--offline', '--prefer-offline',
  '--legacy-peer-deps', '--strict-peer-dependencies', '--no-strict-peer-dependencies', '--no-audit', '--no-fund', '--silent', '-s', '--verbose',
  '--no-color', '--no-progress',
])
const REPORTING = new Set(['--reporter', '--loglevel'])

export function isGlobal(args: string[]): boolean {
  return args.some((arg) => GLOBAL.has(arg))
}

/** Options that are known to take no value. The word after any other option may belong to it. */
export function isFlag(option: string): boolean {
  return option.includes('=') || [GLOBAL, PRODUCTION, SAVING, COMPLETE].some((flags) => flags.has(option))
}

/**
 * The folders whose packages are all there after a success. In a project with one package, "add" and "update" also
 * install all the others that are missing. In a workspace, they can leave the other members out. So can "install" with
 * npm and Yarn 1 in the folder of a member.
 */
export function completedFolders({ manager, folder, root, members }: Project, command: PackageCommand, args: string[]): string[] {
  const isAlone = folder === root && members.every((member) => member === root)
  if (command === 'remove' || command === 'outdated' || (command !== 'install' && !isAlone)) return []
  const isComplete = args.every((arg) => {
    const [option = ''] = arg.split('=')
    return !arg.startsWith('-') || COMPLETE.has(option) || REPORTING.has(option) || (command !== 'install' && SAVING.has(option))
  })
  if (!isComplete) return []
  return folder !== root && (manager === 'npm' || manager === 'yarn') ? [folder] : [root, ...members]
}

export function packageCommand(manager: Manager, command: PackageCommand, args: string[]): Command {
  if (manager === 'bun') throw noFirewall()
  if (manager === 'npm') refuseLocation(args)
  if (isGlobal(args)) return globalCommand(manager, command, args.filter((arg) => !GLOBAL.has(arg)))
  const program = manager === 'berry' ? 'yarn' : manager
  if (command === 'install') return { program, args: installArguments(manager, args) }
  if (command === 'update' && args.some((arg) => INTERACTIVE.has(arg))) {
    if (manager === 'npm') throw new Refusal('USAGE', 'npm has no interactive update. Name the packages: si update <package>.')
    if (manager === 'yarn') return { program, args: ['upgrade-interactive', ...args.filter((arg) => !INTERACTIVE.has(arg))] }
  }
  const verb = VERBS[manager][command]
  if (verb === undefined) throw new Refusal('USAGE', 'Yarn 2 and later has no "outdated" command. Run yarn upgrade-interactive to see new versions.')
  return { program, args: [verb, ...args] }
}

/** "si -- dedupe" and the like. Returns whether the operation changes packages. */
export function rawCommand(manager: Manager, args: string[]): Command & { changes: boolean } {
  if (manager === 'bun') throw noFirewall()
  if (manager === 'npm') refuseLocation(args)
  const [operation = ''] = args
  const { changes, reads } = OPERATIONS[manager]
  const program = manager === 'berry' ? 'yarn' : manager
  if (changes.split(' ').includes(operation)) return { program, args, changes: true }
  const fixes = operation === 'audit' && args.some((arg) => /^(?:--)?fix$/.test(arg))
  if (reads.split(' ').includes(operation) && !fixes) return { program, args, changes: false }
  throw new Refusal('USAGE', `"si --" does not accept "${args.slice(0, 2).join(' ')}". It takes one of these ${program} commands first: ${changes} ${reads}. Scripts run with sir.`)
}

export function scriptCommand({ manager, root }: Project, script: string, args: string[]): Command {
  if (manager === 'pnpm') return { program: 'pnpm', args: [`--config.verify-deps-before-run=${outdatedReaction(root)}`, 'run', script, ...args] }
  // npm keeps options in front of "--" for itself. Yarn 1 drops everything before the first "--", unless another one stands in front.
  const needsSeparator = manager === 'npm' ? args.length > 0 : manager === 'yarn' && args.includes('--')
  return { program: manager === 'berry' ? 'yarn' : manager, args: ['run', script, ...(needsSeparator ? ['--'] : []), ...args] }
}

/**
 * What pnpm does before a script when node_modules is out of date. It can install the packages on its own, and pnpm 11 and
 * later does so by default. That install would not go through the firewall. A warning or an error is fine.
 */
function outdatedReaction(root: string): string {
  const setting = settingsIn(root).findLast(({ key, section }) => section === '' && plainKey(key) === 'verifydepsbeforerun')
  return setting?.value === 'warn' || setting?.value === 'error' ? setting.value : 'false'
}

function installArguments(manager: Exclude<Manager, 'bun'>, args: string[]): string[] {
  const frozen = args.some((arg) => FROZEN.has(arg))
  const production = args.some((arg) => PRODUCTION.has(arg))
  const rest = args.filter((arg) => !FROZEN.has(arg) && !PRODUCTION.has(arg))
  if (manager === 'npm') return [frozen ? 'ci' : VERBS.npm.install, ...(production ? ['--omit=dev'] : []), ...rest]
  if (manager === 'berry') {
    if (production) throw new Refusal('USAGE', 'Yarn 2 and later has no install without devDependencies. Use yarn workspaces focus --production.')
    return [VERBS.berry.install, ...(frozen ? ['--immutable'] : []), ...rest]
  }
  return [VERBS[manager].install, ...(frozen ? ['--frozen-lockfile'] : []), ...(production ? ['--prod'] : []), ...rest]
}

/** Yarn 2 and later has no global packages, so npm keeps them. */
function globalCommand(manager: Exclude<Manager, 'bun'>, command: PackageCommand, args: string[]): Command {
  if (manager === 'yarn') return { program: 'yarn', args: ['global', VERBS.yarn[command], ...args] }
  if (manager === 'pnpm') return { program: 'pnpm', args: [VERBS.pnpm[command], '--global', ...args] }
  return { program: 'npm', args: [VERBS.npm[command], '-g', ...args] }
}

/** "-L" means "--latest" for pnpm. For npm it means "--location", and "-L global" would turn an install of the project into a global one. */
function refuseLocation(args: string[]): void {
  const option = args.find((arg) => /^-+[A-Za-z]*L(?:=|$)/.test(arg))
  if (option !== undefined) throw new Refusal('USAGE', `npm takes ${option} for --location. si uses -g for global packages.`)
}

function noFirewall(): Refusal {
  return new Refusal('UNSUPPORTED_MANAGER', 'Socket Firewall Free does not support Bun, so si cannot install packages here. It supports npm, pnpm and yarn.')
}
