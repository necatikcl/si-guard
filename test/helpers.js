import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// "pnpm test" passes its own settings on, and the settings of the developer must not change a result either.
for (const name of Object.keys(process.env)) if (/^(?:p?npm_config|yarn)_/i.test(name)) delete process.env[name]
process.env.HOME = tmpdir()

const BIN = fileURLToPath(new URL('../bin/', import.meta.url))

// Every program on this PATH is a small shell script. No test uses the network, the real firewall or a real package manager.
const MANAGER = (name) => `#!/bin/sh
printf '%s' '${name}' >> "$LOG"; for argument in "$@"; do printf ' [%s]' "$argument" >> "$LOG"; done; echo >> "$LOG"
echo "output of ${name}"
eval "$ACTION"
exit "\${MANAGER_EXIT:-0}"
`
const FIREWALL = `#!/bin/sh
if [ "$1" = "--version" ]; then echo "Socket Firewall Free, version 1.15.1"; exit 0; fi
printf 'sfw> ' >> "$LOG"
if [ -n "$SFW_EXIT" ]; then echo blocked >> "$LOG"; exit "$SFW_EXIT"; fi
if [ -z "$NO_FAKE_PROXY" ]; then export HTTP_PROXY=http://127.0.0.1:1 HTTPS_PROXY=http://127.0.0.1:1 NO_PROXY="\${NO_PROXY:+$NO_PROXY,}localhost"; fi
exec "$@"
`

export const manifest = (fields = {}) => JSON.stringify({ name: 'sample', version: '1.0.0', scripts: { dev: 'x', test: 'x' }, ...fields })

/** Creates a project in a temp folder, with its own HOME and PATH. It is removed when the test ends. */
export function project(t, files = { 'package.json': manifest() }, { programs = ['pnpm', 'npm', 'yarn', 'bun', 'sfw'] } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'si-test-')))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const [root, bin, home, temp, log] = ['project', 'bin', 'home', 'temp', 'log'].map((name) => join(base, name))
  for (const folder of [root, bin, home, temp]) mkdirSync(folder)
  const path = (name) => join(root, name)
  const put = (name, content) => {
    mkdirSync(dirname(path(name)), { recursive: true })
    writeFileSync(path(name), content)
  }
  for (const [name, content] of Object.entries(files)) put(name, content)
  for (const name of programs) {
    writeFileSync(join(bin, name), name === 'sfw' ? FIREWALL : MANAGER(name))
    chmodSync(join(bin, name), 0o755)
  }

  const start = (tool, args, { env = {}, folder = '.', detached = false } = {}) => {
    const { HTTP_PROXY, HTTPS_PROXY, NO_PROXY, no_proxy, SI_INSTALL_ID, FORCE_COLOR, ...inherited } = process.env
    const child = spawn(process.execPath, [join(BIN, `${tool}.js`), ...args], {
      cwd: path(folder),
      env: { ...inherited, HOME: home, TMPDIR: temp, PATH: `${bin}:/usr/bin:/bin`, LOG: log, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached,
    })
    const result = { code: null, signal: null, stdout: '', stderr: '' }
    child.stdout.on('data', (part) => (result.stdout += part))
    child.stderr.on('data', (part) => (result.stderr += part))
    const done = new Promise((resolve) => child.on('close', (code, signal) => resolve({ ...result, code, signal })))
    return { child, done }
  }
  return {
    base,
    root,
    bin,
    home,
    path,
    put,
    start,
    read: (name) => readFileSync(path(name), 'utf8'),
    has: (name) => existsSync(path(name)),
    /** What the fake programs were asked to do, one line per call. */
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []),
    si: (args = [], options) => start('si', args, options).done,
    sir: (args = [], options) => start('sir', args, options).done,
  }
}

export const until = async (condition, what) => {
  for (const end = Date.now() + 10_000; Date.now() < end; ) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`waited too long for ${what}`)
}
