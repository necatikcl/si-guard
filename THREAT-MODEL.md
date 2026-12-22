# Threat model

`si` and `sir` lower the risk of malicious JavaScript packages on a developer computer. They cannot prove that a package or a project is safe.

## Who is trusted

- **Trusted:** you, your own settings, the folders on your `PATH`, `sfw` and the package manager.
- **Not trusted:** the files of the project, the packages, and the servers they come from.

So `si` never takes `sfw` or the package manager from a relative folder or from `node_modules/.bin`, even when they are on the `PATH`.

## What si guarantees

1. **Nothing that changes packages runs without the firewall.** If `sfw` is missing, or does not start its proxy, `si` refuses. There is no switch to skip it.
2. **A project cannot turn the firewall off with its settings.** `si` hands the proxy to npm and pnpm in environment variables, which win over project files. It refuses a project that sets a proxy, sets a default registry that the firewall does not check, leads the package manager to another folder or settings file, or has settings that `si` does not understand. A registry for a single scope (`@company:registry`) only gives a warning, and so does another registry that you chose yourself.
3. **A failure is not forgotten.** Before an install starts, `si` records every package that belongs to it. `sir` refuses to run scripts in each of them until a complete install of that package succeeds. A package further down is locked too when it has no install of its own, because Node.js then takes its packages from above. While an install is running, a second one is refused, and only the scripts of the running one can use `sir`. Installs with `-g` are not part of a project, so they are not recorded. `si` judges by the command and its options. It does not know settings that make every install partial, such as `recursiveInstall: false` in pnpm.
4. **A failure does not change what the project asks for.** `si` puts back `package.json`, `pnpm-workspace.yaml` and the lockfile of every workspace package, unless the file is a link. It names every file that it could not put back. It does not know settings that keep the lockfile somewhere else, such as `lockfileDir` in pnpm, so it neither checks that lockfile nor puts it back. Other files stay as the failed install left them, `node_modules` for example. That is why `sir` is locked.

`sir` runs scripts without the firewall. It switches off the install that pnpm can start before a script (`verifyDepsBeforeRun`), because that install would go around `si`.

## What they cannot do

**A project can run its own code.** Install scripts, `.pnpmfile.cjs`, Yarn plugins and config files are code, and `si` starts the package manager that runs them. Yarn even replaces itself with a file from the project when `yarnPath` names one. The check before it only finds known patterns. `si` is not a sandbox. Do not use it to try out a project that you do not trust. A hostile project can also keep the check busy for a very long time, for example with odd workspace patterns, but nothing runs before the check has finished.

**Socket Firewall Free has limits.** According to [its documentation](https://docs.socket.dev/docs/socket-firewall-free):

- It blocks confirmed malware only. It shows a warning for malware that AI suspects, and it lets unknown versions pass.
- It supports public registries only.
- It collects telemetry that you cannot switch off: package names and versions, an identifier of the machine, errors, and perhaps the name of your GitHub organization.

It asks a service of Socket about each package. If nobody can reach that service, the install stops. But if the service answers with an error, `sfw` lets the package pass and says nothing. Version 1.15.1 did so in a test with the status codes 429 and 503.

A release delay such as `minimumReleaseAge` in pnpm helps against malware that nobody has found yet. A package that the pnpm workspace above it does not list gets none of the settings of that workspace, and so no delay either.

**Only downloads are checked.** Packages in the cache of the package manager, in `node_modules` or in a local folder are not.

**Some downloads are not checked.** For JavaScript, `sfw` looks at packages from `registry.npmjs.org` and `registry.yarnpkg.com`. Everything else passes through, for example an archive from GitHub, a private registry or Git over SSH. `si` names such servers when the lockfile or the settings of the project mention them, and when an environment variable or a settings file in your home folder replaces the default registry.

**Scripts can download code themselves.** `sir dev` starts what `package.json` says. If that is `npx`, `pnpm dlx`, another install or a program that updates itself, the firewall does not see it.

**The package manager can download its own parts.** A project can pin a version of pnpm or Yarn that is not on the computer. Corepack then downloads it directly, never through the firewall, and from another server when the project names one in `.corepack.env`. pnpm can also do that itself, and it fetches missing `configDependencies` before every command. During an install with `si`, both go through the firewall. With `sir`, and with commands that only read, such as `si outdated`, they do not. So run `si` first when a project changes one of these. pnpm can download a version of Node.js as well. The firewall does not check that one, but `si` warns when the project names another server for it.

**Nothing can catch `kill -9`.** `sir` stays locked after it, but `si` cannot put the files back. If somebody kills only `si` or only `sfw` that way, the package manager can keep running.

**The lock is a reminder and no barrier.** It consists of files in the project, so a malicious project could delete them. `sir` looks at them once, right before a script starts. An install that starts or fails after that does not stop the script. When only one member of an npm or Yarn 1 workspace was ever installed, `sir` takes the whole workspace for installed. Then it does not notice a failed install in a folder above the workspace.

**Direct commands are not covered.** `npm install` and `pnpm add` work as before.
