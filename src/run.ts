import { spawn } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { constants as system } from 'node:os'
import { delimiter, isAbsolute, join, sep } from 'node:path'
import type { Command } from './commands.js'
import { Refusal } from './finding.js'

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const

/** What the shell does between sfw and the package manager. */
const UNDER_FIREWALL = [
  'case "$HTTPS_PROXY" in http://127.0.0.1:*|http://localhost:*) ;; *) echo "si: Socket Firewall did not start its proxy" >&2; exit 1 ;; esac',
  // sfw points these at its own certificate alone. A host that it passes through unchecked, such as a private registry,
  // would then fail. NODE_EXTRA_CA_CERTS keeps the certificate of sfw trusted.
  'unset SSL_CERT_FILE SSL_CERT_DIR',
  // These win over .npmrc and pnpm-workspace.yaml, so a project cannot lead its downloads around the firewall.
  'export npm_config_proxy="$HTTP_PROXY" npm_config_https_proxy="$HTTPS_PROXY" npm_config_noproxy="$NO_PROXY"',
  'export pnpm_config_http_proxy="$HTTP_PROXY" pnpm_config_https_proxy="$HTTPS_PROXY" pnpm_config_no_proxy="$NO_PROXY"',
  'exec "$@"',
].join('; ')

/** Wraps a command, so that its downloads go through Socket Firewall. */
export function underFirewall({ program, args }: Command): Command {
  return { program: findProgram('sfw'), args: ['/bin/sh', '-c', UNDER_FIREWALL, 'si', findProgram(program), ...args] }
}

/**
 * sfw adds its own exceptions to an inherited NO_PROXY. Other names for the proxy of a package manager could win over the ones
 * above. The last two would turn an install of the project into a global one.
 */
export function firewallEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:no_proxy|(?:p?npm_config|yarn)_(?:.*proxy|global|location))$/i.test(name)))
}

/** Finds a program on PATH. A project must not supply sfw or the package manager, so its node_modules/.bin does not count. */
export function findProgram(name: string): string {
  for (const folder of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(folder) || folder.split(sep).includes('node_modules')) continue
    const path = join(folder, name)
    try {
      accessSync(path, constants.X_OK)
      if (statSync(path).isFile()) return path
    } catch {
      // Not in this folder.
    }
  }
  if (name === 'sfw') throw new Refusal('NO_FIREWALL', 'Socket Firewall Free (sfw) is not on PATH. Install it: https://docs.socket.dev/docs/socket-firewall-free')
  throw new Refusal('NO_MANAGER', `${name} is not on PATH. This project uses it.`)
}

/** Runs a command and returns its exit code. In JSON mode, its output goes to stderr. */
export async function run({ program, args }: Command, json: boolean, env = process.env): Promise<number> {
  const child = spawn(program, args, { env, stdio: ['inherit', json ? 2 : 'inherit', 'inherit'] })
  let interrupted: (typeof SIGNALS)[number] | undefined
  // si stays until the child has ended. Otherwise nobody would restore the manifests and record the failure.
  const forward = (signal: (typeof SIGNALS)[number]): void => {
    interrupted = signal
    child.kill(signal)
  }
  for (const signal of SIGNALS) process.on(signal, forward)
  try {
    return await new Promise<number>((resolve, reject) => {
      child.on('error', reject)
      child.on('close', (code, signal) => {
        const cause = signal ?? (code === 0 ? interrupted : undefined)
        resolve(cause === undefined ? (code ?? 1) : 128 + system.signals[cause])
      })
    })
  } finally {
    for (const signal of SIGNALS) process.off(signal, forward)
  }
}

/**
 * Runs a command in place of si itself, so that no idle process stays behind a dev server.
 * JSON mode has to print something at the end, so it waits.
 */
export async function handOver(command: Command, json: boolean): Promise<number> {
  const resolved = { program: findProgram(command.program), args: command.args }
  if (!json) process.execve?.(resolved.program, [resolved.program, ...resolved.args], process.env)
  return run(resolved, json)
}
