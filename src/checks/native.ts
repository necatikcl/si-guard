import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { checkFile, listFolder } from '../files.js'
import type { Finding } from '../finding.js'

// binding.gyp can run a command while it is read. The worm starts its payload there: "<!(node index.js … && echo stub.c)".
const PAYLOAD = /<!@?\(\s*node\s+(?:\.\/)?index\.js\b|\becho\s+stub\.c\b/

/** A package manager builds every package with a binding.gyp, even when the package has no install script. */
export function checkNativeBuilds(folders: string[]): Finding[] {
  const findings: Finding[] = []
  for (const folder of folders) {
    for (const candidate of [folder, ...installedPackages(join(folder, 'node_modules'))]) {
      const path = join(candidate, 'binding.gyp')
      // Few packages have one, and this question is faster than an attempt to open the file.
      if (existsSync(path)) findings.push(...checkFile(path, checkNativeBuild))
    }
  }
  return findings
}

function checkNativeBuild(path: string, text: string): Finding[] {
  if (!PAYLOAD.test(text)) return []
  return [{ level: 'block', code: 'MALWARE_CODE', message: 'runs a hidden program during the native build, as a known worm does', path }]
}

/** Lists package folders without a walk through their content. Links are skipped: pnpm keeps the real folder in .pnpm. */
function* installedPackages(modules: string): Generator<string, undefined> {
  if (!existsSync(modules)) return
  for (const entry of listFolder(modules)) {
    const path = `${modules}/${entry.name}`
    if (entry.name === '.pnpm') yield* storedPackages(path)
    else if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
    else if (!entry.name.startsWith('@')) yield* withNested(path)
    else for (const scoped of listFolder(path)) if (!scoped.isSymbolicLink()) yield* withNested(`${path}/${scoped.name}`)
  }
}

/** ".pnpm/@scope+name@1.0.0/node_modules/@scope/name" holds the package. The other entries beside it are links. */
function* storedPackages(store: string): Generator<string, undefined> {
  for (const { name: id } of listFolder(store)) {
    const modules = `${store}/${id}/node_modules`
    const at = id.indexOf('@', 1)
    // Local packages and shortened names do not tell the folder.
    if (at < 0 || /^@?file\+/.test(id) || id.length > 100) yield* installedPackages(modules)
    else yield `${modules}/${id.slice(0, at).replace('+', '/')}`
  }
}

function* withNested(folder: string): Generator<string, undefined> {
  yield folder
  yield* installedPackages(`${folder}/node_modules`)
}
