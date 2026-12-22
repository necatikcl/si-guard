export const HELP = {
  si: `si: install JavaScript packages through Socket Firewall Free

  si                      Install the dependencies of this project
  si --frozen             The same, without a change to the lockfile
  si add <package...>     Add packages. "si <package>" does the same.
  si remove <package...>  Remove packages (also: uninstall, rm, un)
  si update [package...]  Update packages (also: upgrade, up)
  si outdated             List packages with newer versions
  si scan                 Check the project files only
  si setup                Check that sfw starts, and that si and sir are on the PATH
  si -- <operation...>    Pass another package operation to the package manager, for example: si -- dedupe

  --json                  Print one JSON object to stdout. Everything else goes to stderr.
  -v, --version           -h, --help

si uses the package manager of the project: npm, pnpm or yarn. It translates -g, and for an install also --frozen and --prod.
Other options go to it unchanged.
After an install that failed or was interrupted, sir refuses to run scripts until a complete install succeeds.
Scripts run with sir.
`,
  sir: `sir: run a package.json script after a check of the project files

  sir <script> [arguments...]   Everything after the name goes to the script. A first "--" is dropped.
  sir                           List the scripts

  --json                        Print one JSON object to stdout, before the name of the script
  -v, --version                 -h, --help

Packages are installed with si.
`,
}
