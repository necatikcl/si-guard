# si-guard

Two small commands for JavaScript projects:

- **`si`** installs packages. It runs the package manager behind [Socket Firewall Free](https://docs.socket.dev/docs/socket-firewall-free) (`sfw`), which blocks packages that are confirmed malware.
- **`sir`** runs the scripts of `package.json`. It refuses when the last install failed or was interrupted.

Both first check the project files for known malware and for settings that start foreign code. There is nothing to configure: `si` uses the package manager that the project already has, npm, pnpm or Yarn.

```console
$ si add lodahs
si: pnpm add lodahs (through Socket Firewall Free)
…
=== Socket Firewall ===
 - blocked npm package: name: lodahs; version: 0.0.1-security; reason: malware (critical)
si: failed with exit code 1
si: sir is locked in this project until a complete install succeeds. Fix the cause, then run si.
```

This is an independent project and not a product of Socket.

## Install

You need macOS or Linux (so far tested on macOS only), Node.js 22.17 or newer, pnpm, and [`sfw`](https://docs.socket.dev/docs/socket-firewall-free#installation) on your PATH. `si` was tested with npm 11 and 12, pnpm 10, 11 and 12, and Yarn 1.22 and 4. Clone this repository, then:

```sh
sfw pnpm install
pnpm build
pnpm link --global
si setup
```

`si setup` checks that `sfw` starts, and that `si` and `sir` are on your PATH. If Corepack reports a certificate error at the first step, run `pnpm --version` once and try again.

## Use

| Command | What it does |
| --- | --- |
| `si` | Installs the dependencies of the project |
| `si --frozen` | The same, without a change to the lockfile |
| `si add zod` or `si zod` | Adds a package |
| `si remove zod` | Removes a package |
| `si update [zod]` | Updates packages |
| `si outdated` | Lists newer versions (Yarn 2 and later cannot do that) |
| `si -- dedupe` | Passes on another package operation. `si` has a list of them for each package manager, and refuses everything else. |
| `si scan` | Checks the project files and does nothing else |
| `sir` | Lists the scripts, with exit code 1 |
| `sir dev --port 3000` | Runs a script. Everything after its name goes to the script, except a first `--`. |

The `packageManager` field or the lockfile tells `si` which package manager to use, in the project or in a folder above it. Without both, `si` takes pnpm, or npm when a `package.json` has `workspaces`.

`si` translates `-g` for each package manager, and for an install also `--frozen` and `--prod`. All other options go to it unchanged: `si add -D zod`, `si install --filter web`.

`si` works in the current folder, so it refuses `--dir`, `--prefix`, `--cwd` and `-C`. It also refuses `--registry`, proxy options and options that name another settings file, because they can lead around the firewall. For a global package it only knows `-g` and `--global`, so with npm it refuses `--location` and `-L`.

A package that the pnpm workspace above it does not list is a project of its own. pnpm 10 would install the workspace instead, so `si` adds `--ignore-workspace` there. Newer versions of pnpm do the same without it.

Python and Rust packages do not need `si`. Use `sfw pip install …` or `sfw cargo fetch`.

## When an install fails

`si` puts `package.json` and the lockfile back, and locks `sir` until a complete install succeeds. Without that, the next script would run on packages that are missing or that nobody checked. To unlock, fix the cause and run `si` in the folder that the message names. For a workspace, that is its root. In a project with only one package, `si add` and `si update` install everything too, so they also unlock it.

The lock is a small file in the folder `.si-incomplete/` of every package that the install covers. The folder ignores itself in Git and disappears after a complete install. The file is there before the install starts, so it is also there after a crash. `si` refuses an install when it cannot write into one of these folders. Installs with `-g` do not touch the project and lock nothing.

## What the check looks for

The check reads files and runs nothing. A finding either blocks or warns:

| Code | Meaning |
| --- | --- |
| `MALICIOUS_PACKAGE` | `package.json`, the lockfile or your command names a package from a public malware report |
| `MALWARE_CODE`, `MALWARE_HOST` | A file contains known malicious code, or the address of a known malware server |
| `HIDDEN_CODE` | A line hides code behind 100 or more blanks |
| `INSTALL_SCRIPT` | An install script downloads code and runs it, for example `curl … \| bash` |
| `EDITOR_AUTORUN` | An editor or agent setting runs foreign code when the folder opens |
| `FIREWALL_PROXY`, `FIREWALL_REGISTRY`, `FIREWALL_SETTINGS` | A project setting leads downloads around the firewall, or leads the package manager to another folder or settings file |
| `FIREWALL_COVERAGE` (warning) | Some downloads come from a server that the firewall does not check |
| `ENCODED_ADDRESS` (warning) | `.env` holds a web address in base64 |
| `MANIFEST_UNREADABLE`, `LOCKFILE_UNREADABLE`, `FILE_UNREADABLE` (warnings) | The file could not be checked |
| `SETTINGS_UNREADABLE` | `si` cannot read a settings file or does not understand a line in it. In your home folder, that is only a warning. |

Only `si` looks for the four `FIREWALL_…` codes, because `sir` installs nothing.

In every package of a workspace, it looks at `package.json`, the lockfile, `.env*`, editor and agent settings, and the JavaScript and TypeScript files in the top folder. In `node_modules` it only looks for one worm that hides in `binding.gyp`. The list of known malware is short, and each entry names its public source: [`src/rules.ts`](src/rules.ts).

This check is a second line of defence. The firewall does the main work. [THREAT-MODEL.md](THREAT-MODEL.md) says what both cannot do.

## JSON

With `--json`, stdout holds one JSON object and everything else goes to stderr. For `si`, put it before `--`, and for `sir` before the name of the script. `--help` and `--version` always print text.

```json
{
  "command": "add",
  "findings": [
    { "level": "block", "code": "HIDDEN_CODE", "message": "…", "path": "/project/app.js" }
  ],
  "blocked": true,
  "firewall": { "ran": false, "result": "skipped" },
  "exitCode": 1,
  "elapsedMs": 41
}
```

- `blocked` is true when `si` or `sir` refused to start the command.
- `firewall.result` is `completed`, `error` or `skipped`. `completed` means that the command succeeded. It is no verdict on a single package.
- More codes for a refusal: `USAGE`, `NO_FIREWALL`, `NO_MANAGER`, `UNSUPPORTED_MANAGER`, `INSTALL_INCOMPLETE`, `INSTALL_RUNNING`, `NOT_READABLE`, `NOT_WRITABLE`, `ERROR`.

The exit code is 0 after a success and 1 after a refusal. Otherwise it is the exit code of `sfw`, the package manager or the script, or 128 plus the number of the signal.

## Development

```sh
pnpm build
pnpm test
```

The tests use small shell scripts in place of `sfw` and the package managers, so they need no network. The commands load `dist/`, so build after each change.

## License

[MIT](LICENSE)
