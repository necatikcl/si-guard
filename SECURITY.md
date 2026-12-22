# Security

Only the latest version on the main branch gets fixes.

## Report a problem

Please use **Security → Report a vulnerability** on GitHub. If that is not available, open an issue that asks for a private contact, without details of the problem.

Helpful details are the commands you ran, the versions of `si`, `sfw`, Node.js and the package manager, and a small project that shows the problem. Never attach live malware.

## What counts

- A command of `si` that changes packages without the firewall
- A project setting that turns the firewall off, or makes `si` or `sir` start another program in its place
- `sir` runs a script after an install that failed
- A failed install that `si` reports as a success
- Harmless projects that are blocked, and known malware from a public report that is missed

The limits in [THREAT-MODEL.md](THREAT-MODEL.md) are known. Problems in `sfw`, in a package manager or in a registry belong to their own projects.
