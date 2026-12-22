import { isFlag, isGlobal, type PackageCommand } from './commands.js'
import { Refusal } from './finding.js'
import { plainKey } from './settings.js'

export type Tool = 'si' | 'sir'

export interface SiInvocation {
  command: PackageCommand | 'raw' | 'scan' | 'setup' | 'help' | 'version'
  args: string[]
  /** The arguments that are packages for sure, and not the value of an option. */
  packages: string[]
  /** False for "si zod", where si had to guess the command. */
  explicit: boolean
}

export interface SirInvocation {
  command: 'run' | 'help' | 'version'
  script: string
  args: string[]
}

const COMMANDS = new Map<string, SiInvocation['command']>([
  ['install', 'install'], ['i', 'install'],
  ['add', 'add'],
  ['remove', 'remove'], ['uninstall', 'remove'], ['rm', 'remove'], ['un', 'remove'],
  ['update', 'update'], ['upgrade', 'update'], ['up', 'update'],
  ['outdated', 'outdated'],
  ['scan', 'scan'],
  ['setup', 'setup'],
])

/** Words that mean something else in npm, pnpm, yarn or sfw. "si run dev" must not install the packages "run" and "dev". */
const FOREIGN_WORDS = new Map([
  ...['run', 'run-script', 'test', 't', 'start', 'stop', 'restart'].map((word) => [word, 'sir runs scripts: sir <script>'] as const),
  ...['exec', 'x', 'dlx', 'create', 'init'].map((word) => [word, 'si does not run packages'] as const),
  ...['pip', 'pip3', 'uv', 'cargo'].map((word) => [word, `si is for JavaScript. For Python and Rust, use Socket Firewall directly: sfw ${word} …`] as const),
  ...['audit', 'dedupe', 'import', 'info', 'link', 'list', 'ls', 'prune', 'rebuild', 'unlink', 'view', 'why'].map((word) => [word, `Pass it on: si -- ${word} …`] as const),
  ['ci', 'Use si --frozen'],
])

interface RefusedOption {
  names: string[]
  letter?: string
  reason: (option: string, arg: string) => string
}

const REFUSED_OPTIONS: RefusedOption[] = [
  {
    // si checks the project in the current folder, so these would make it check one project and change another.
    names: ['dir', 'prefix', 'cwd'],
    letter: 'C',
    reason: (option) => `si works in the current folder. Go to the other folder first, then run si without ${option}.`,
  },
  {
    // si has to know whether an install belongs to the project.
    names: ['global', 'local', 'location'],
    letter: 'g',
    reason: (_, arg) => `si uses -g for global packages, and not ${arg}`,
  },
  {
    names: ['registry', 'proxy', 'httpproxy', 'httpsproxy', 'noproxy', 'userconfig', 'globalconfig', 'useyarnrc'],
    reason: (option) => `${option} could lead downloads around Socket Firewall`,
  },
]

/** si reads its arguments up to "--". sir reads them up to the name of the script. */
export function ownArguments(tool: Tool, argv: string[]): string[] {
  const end = tool === 'si' ? argv.indexOf('--') : argv.findIndex((arg) => !arg.startsWith('-'))
  return end < 0 ? argv : argv.slice(0, end)
}

export function parseSi(argv: string[]): SiInvocation {
  const own = ownArguments('si', argv)
  const verbatim = argv.slice(own.length + 1)
  if (own.some((arg) => arg === '-h' || arg === '--help')) return { command: 'help', args: [], packages: [], explicit: true }
  if (own.some((arg) => arg === '-v' || arg === '--version')) return { command: 'version', args: [], packages: [], explicit: true }
  const tokens = own.filter((arg) => arg !== '--json')
  const [first] = tokens
  refuseRedirection([...tokens, ...verbatim])
  if (first === undefined && verbatim.length > 0) return { command: 'raw', args: verbatim, packages: [], explicit: true }

  const given = COMMANDS.get(first ?? '')
  const args = [...(given === undefined ? tokens : tokens.slice(1)), ...verbatim]
  const packages = args.filter((arg, index) => !arg.startsWith('-') && !isOption(args[index - 1]))
  const [word] = packages
  if (given === undefined && word !== undefined) {
    const hint = COMMANDS.has(word) ? `Put the command first: si ${word} …` : FOREIGN_WORDS.get(word)
    if (hint !== undefined) throw new Refusal('USAGE', `${hint}. To add a package called ${word}, run si add ${word}.`)
  }
  // "si zod" and "si install zod" both add a package. "si --filter web" does not.
  const command = given === undefined || given === 'install' ? (word === undefined ? 'install' : 'add') : given
  const needsPackage = command === 'add' || command === 'remove' || (command === 'install' && isGlobal(args))
  if (needsPackage && args.every((arg) => arg.startsWith('-'))) throw new Refusal('USAGE', `si ${first ?? ''} needs the name of a package`)
  return { command, args, packages, explicit: given !== undefined || word === undefined }
}

export function parseSir(argv: string[]): SirInvocation {
  const own = ownArguments('sir', argv)
  const [script = '', ...rest] = argv.slice(own.length)
  // "--" is only a separator here. The package managers get their own one where they need it.
  const args = rest[0] === '--' ? rest.slice(1) : rest
  if (own.some((arg) => arg === '-h' || arg === '--help')) return { command: 'help', script, args }
  if (own.some((arg) => arg === '-v' || arg === '--version')) return { command: 'version', script, args }
  const unknown = own.find((arg) => arg !== '--json' && arg !== '--')
  if (unknown !== undefined) throw new Refusal('USAGE', `sir does not know ${unknown}. Options of the script go after its name: sir <script> ${unknown}`)
  return { command: 'run', script, args }
}

/** True for an option that may take the next argument as its value. */
function isOption(arg = ''): boolean {
  return arg.startsWith('-') && !isFlag(arg)
}

function refuseRedirection(args: string[]): void {
  // npm and pnpm take "-g false" for an install in the project.
  const value = isGlobal(args) ? args.find((arg) => arg === 'true' || arg === 'false') : undefined
  if (value !== undefined) throw new Refusal('USAGE', `si uses -g without a value, so it cannot tell what "${value}" means here`)
  for (const arg of args) {
    if (!arg.startsWith('-') || arg === '-g' || arg === '--global') continue
    const [option = ''] = arg.split('=')
    const refused = refusedOption(option)
    if (refused !== undefined) throw new Refusal('USAGE', refused.reason(option, arg))
  }
}

/** npm and pnpm also understand the start of a name, such as "--locat", one dash in place of two, and several letters in one word, such as "-gf". */
function refusedOption(option: string): RefusedOption | undefined {
  const name = plainKey(option.replace(/^-+(?:no-|config\.)*/i, ''))
  // "-rE" stands for two letters, and not for the start of "registry".
  const named = option.length > 3 ? REFUSED_OPTIONS.find(({ names }) => names.some((known) => known.startsWith(name))) : undefined
  if (named !== undefined || !/^(?:-[a-z]+|--[a-z])$/i.test(option)) return named
  return REFUSED_OPTIONS.find(({ letter }) => letter !== undefined && option.includes(letter))
}
