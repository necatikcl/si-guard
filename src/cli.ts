import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ownArguments, parseSi, parseSir, type Tool } from './arguments.js'
import { checkFirewallSettings } from './checks/firewall.js'
import { checkRequested } from './checks/packages.js'
import { completedFolders, isGlobal, packageCommand, rawCommand, scriptCommand, type Command } from './commands.js'
import { readText, reasonOf } from './files.js'
import { Refusal, type Finding } from './finding.js'
import { HELP } from './help.js'
import { objectOf, parseJson, stringOf } from './json.js'
import { backUpManifests, restoreManifests, type Backup } from './manifests.js'
import { printable, printFindings, say, write } from './output.js'
import { findProject, isProject, isUnlisted, manifestOf, packageFolders, strayModules, type Project } from './project.js'
import { INSTALL_ID_VARIABLE, openInstalls, RECORDS, startInstall, type InstallRecord } from './record.js'
import { firewallEnvironment, handOver, run, underFirewall } from './run.js'
import { scanProject } from './scan.js'
import { checkSetup, type SetupCheck } from './setup.js'

/** What --json prints, together with the time that the command took. */
interface Outcome {
  command: string
  findings: Finding[]
  /** True when si or sir refused to start the command. */
  blocked: boolean
  /** "completed" means that the command succeeded. It is no verdict on a single package. */
  firewall: { ran: boolean; result: 'skipped' | 'completed' | 'error' }
  exitCode: number
  checks?: SetupCheck[]
}

const NO_FIREWALL: Outcome['firewall'] = { ran: false, result: 'skipped' }

export async function main(tool: Tool): Promise<void> {
  const started = performance.now()
  const argv = process.argv.slice(2)
  const json = ownArguments(tool, argv).includes('--json')
  let outcome: Outcome | undefined
  try {
    outcome = tool === 'si' ? await si(argv, json) : await sir(argv, json)
  } catch (error) {
    const code = error instanceof Refusal ? error.code : 'ERROR'
    outcome = refused(tool, [{ level: 'block', code, message: reasonOf(error) }], json)
  }
  if (outcome === undefined) return
  if (json) write(1, `${printable(JSON.stringify({ ...outcome, elapsedMs: Math.round(performance.now() - started) }))}\n`)
  process.exitCode = outcome.exitCode
}

async function si(argv: string[], json: boolean): Promise<Outcome | undefined> {
  const { command, args, packages, explicit } = parseSi(argv)
  if (command === 'help' || command === 'version') return print(command === 'help' ? HELP.si : `${version()}\n`)
  if (command === 'setup') return setup(json)

  const project = findProject(process.cwd())
  if (!explicit) refuseScriptName(project, packages[0] ?? '')
  const scan = scanProject(project)
  const findings = [...scan.findings, ...checkFirewallSettings(project, scan)]
  if (command !== 'remove') findings.push(...checkRequested(args))

  if (command === 'scan') return report(findings, scan.folders.length, [...scan.lockfiles.values()].reduce((sum, file) => sum + (file?.packages.length ?? 0), 0), json)
  if (findings.some(({ level }) => level === 'block')) return refused('si', findings, json, command)
  if (!json) printFindings('si', findings)

  const planned = command === 'raw' ? rawCommand(project.manager, args) : { ...packageCommand(project.manager, command, args), changes: command !== 'outdated' }
  const isOnItsOwn = isUnlisted(project) && !isGlobal(args) && !args.includes('--ignore-workspace')
  const target = isOnItsOwn ? { ...planned, args: planned.args.toSpliced(1, 0, '--ignore-workspace') } : planned
  if (!target.changes) return { command, findings, blocked: false, firewall: NO_FIREWALL, exitCode: await handOver(target, json) }

  let exitCode: number
  if (isGlobal(args)) exitCode = await run(underFirewall(target), json, firewallEnvironment())
  else {
    if (command !== 'add' && !isProject(project.root)) throw new Refusal('USAGE', 'there is no package.json here or in a parent folder')
    const stray = strayModules(project)
    const advice = isProject(project.folder) ? `Run si in ${project.folder}.` : 'Create a package.json here first.'
    if (stray !== undefined) throw new Refusal('USAGE', `${project.manager} would take ${stray} for the project, because node_modules is there. ${advice}`)
    const title = ['si', command === 'raw' ? `-- ${args[0]}` : command, ...packages].join(' ')
    const completed = command === 'raw' ? [] : completedFolders(project, command, args)
    exitCode = await changeProject(project, scan.folders, target, title, completed, json)
  }
  return { command, findings, blocked: false, firewall: { ran: true, result: exitCode === 0 ? 'completed' : 'error' }, exitCode }
}

async function sir(argv: string[], json: boolean): Promise<Outcome | undefined> {
  const { command, script, args } = parseSir(argv)
  if (command !== 'run') return print(command === 'help' ? HELP.sir : `${version()}\n`)

  const project = findProject(process.cwd())
  if (script === '') return listScripts(project, json)
  const { findings } = scanProject(project)
  const target = scriptCommand(project, script, args)
  // This comes last, because another install can start while si reads the files.
  const open = openInstalls(packageFolders(project))
  const lock = explainLock(open)
  // A script that belongs to a running install may use sir, even when an earlier install failed.
  const startedByInstall = open.some(({ id, running }) => running && id === process.env[INSTALL_ID_VARIABLE])
  if (lock !== undefined && !startedByInstall) return refused('sir', [lock], json, 'run')
  if (findings.some(({ level }) => level === 'block')) return refused('sir', findings, json, 'run')
  if (!json) printFindings('sir', findings)
  const exitCode = await handOver(target, json)
  return { command, findings, blocked: false, firewall: NO_FIREWALL, exitCode }
}

/** Runs a package operation under the firewall. After a failure, the manifests are as before and sir is locked. */
async function changeProject(project: Project, folders: string[], target: Command, title: string, completed: string[], json: boolean): Promise<number> {
  const { root } = project
  const wrapped = underFirewall(target)
  const install = startInstall(folders, title)
  let backups: Backup[]
  try {
    backups = backUpManifests(folders)
  } catch (error) {
    install.close([])
    throw error
  }

  say(`si: ${[target.program, ...target.args].join(' ')} (through Socket Firewall Free)`, 'dim')
  let exitCode = 1
  try {
    exitCode = await run(wrapped, json, { ...firewallEnvironment(), [INSTALL_ID_VARIABLE]: install.id })
  } catch (error) {
    say(`si: ${reasonOf(error)}`, 'bad')
  }

  if (exitCode !== 0) {
    const { restored, replacedIn, problems } = restoreManifests(root, backups)
    say(`si: failed with exit code ${exitCode}`, 'bad')
    if (restored.length > 0) say(`si: put back ${restored.length} changed manifest file(s).${replacedIn === undefined ? '' : ` The replaced versions are in ${replacedIn}.`}`)
    for (const problem of problems) say(`si: could not put back ${problem}`, 'bad')
  }
  try {
    if (exitCode === 0) {
      install.close(completed)
      const lock = explainLock(openInstalls(packageFolders(project)))
      if (lock !== undefined) say(`si: sir stays locked. ${lock.message}`, 'warning')
    } else if (isProject(root) || existsSync(join(root, 'node_modules'))) {
      say(`si: sir is locked in this project until a complete install succeeds. Fix the cause, then run si${unlessHere(root)}.`, 'bad')
      install.fail(`exit code ${exitCode}`)
    } else install.close([]) // The folder did not become a project, and nothing is left there.
  } catch (error) {
    say(`si: sir stays locked, because si cannot change its install record (${reasonOf(error)})`, 'bad')
  }
  return exitCode
}

function report(findings: Finding[], folders: number, packages: number, json: boolean): Outcome {
  const blocked = findings.some(({ level }) => level === 'block')
  if (!json) {
    printFindings('si', findings)
    say(`si: ${findings.length === 0 ? 'nothing found' : `${findings.length} finding(s)`} in ${folders} package folder(s) and ${packages} locked package(s)`, findings.length === 0 ? 'good' : 'plain')
  }
  return { command: 'scan', findings, blocked, firewall: NO_FIREWALL, exitCode: blocked ? 1 : 0 }
}

function refused(tool: Tool, findings: Finding[], json: boolean, command: string = tool): Outcome {
  if (!json) {
    printFindings(tool, findings)
    say(`${tool}: nothing was run`, 'bad')
  }
  return { command, findings, blocked: true, firewall: NO_FIREWALL, exitCode: 1 }
}

function unlessHere(folder: string): string {
  return folder === process.cwd() ? '' : ` in ${folder}`
}

/** Says why sir is locked, and what to do. */
function explainLock(open: InstallRecord[]): Finding | undefined {
  // An install in the folder of a workspace member can leave the others out, so the uppermost folder is the right one.
  const record = open.find(({ running }) => running) ?? open.findLast(({ folder }) => isProject(folder)) ?? open[0]
  if (record === undefined) return undefined
  const { folder, command, startedAt, result, running } = record
  if (running) return { level: 'block', code: 'INSTALL_RUNNING', message: `an install is running in this project ("${command}", since ${startedAt}). Try again when it has finished.` }
  const advice = isProject(folder) ? `Run si${unlessHere(folder)} to complete the install.` : `${folder} has no package.json, so delete node_modules and ${RECORDS} there.`
  return { level: 'block', code: 'INSTALL_INCOMPLETE', message: `"${command}" did not finish (${result || 'interrupted'}, ${startedAt}). ${advice}` }
}

/** "si dev" is a slip for "sir dev". It must not install a package with that name. */
function refuseScriptName(project: Project, name: string): void {
  if (!Object.hasOwn(objectOf(manifestOf(project.folder).scripts), name)) return
  throw new Refusal('USAGE', `"${name}" is a script of this project. Run it with sir ${name}, or add the package with si add ${name}.`)
}

function listScripts(project: Project, json: boolean): Outcome {
  const scripts = Object.entries(objectOf(manifestOf(project.folder).scripts))
  const message = scripts.length === 0 ? 'name a script. This package.json has none.' : `name a script: ${scripts.map(([name]) => name).join(', ')}`
  if (!json) {
    say('sir: name a script: sir <script>')
    for (const [name, body] of scripts) say(`  ${name}  ${stringOf(body).slice(0, 100)}`)
  }
  return { command: 'run', findings: [{ level: 'block', code: 'USAGE', message }], blocked: true, firewall: NO_FIREWALL, exitCode: 1 }
}

function setup(json: boolean): Outcome {
  const checks = checkSetup()
  const ok = checks.every((check) => check.ok)
  if (!json) for (const { name, ok: ready, detail } of checks) say(`si: ${ready ? 'ready' : 'MISSING'}  ${name}  ${detail}`, ready ? 'good' : 'bad')
  return { command: 'setup', findings: [], blocked: false, firewall: NO_FIREWALL, exitCode: ok ? 0 : 1, checks }
}

function print(text: string): undefined {
  write(1, text)
}

function version(): string {
  return stringOf(objectOf(parseJson(readText(fileURLToPath(new URL('../package.json', import.meta.url))) ?? '')).version)
}
