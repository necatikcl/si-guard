import { join } from 'node:path'
import { checkFile } from '../files.js'
import type { Finding } from '../finding.js'
import { PUSH_SCRIPTS } from '../rules.js'

/** Scripts with these names are common. Only one that also rewrites and pushes commits comes from the worm. */
export function checkPushScripts(folder: string): Finding[] {
  return PUSH_SCRIPTS.flatMap((name) => checkFile(join(folder, name), (path, text) => {
    const pushes = text.split('\n').some((line) => /\bpush\b/i.test(line.slice(/\bgit\b/i.exec(line)?.index ?? line.length)))
    if (!pushes || !/--no-verify|--force\b|\s-f\b|--amend/i.test(text)) return []
    return [{ level: 'block', code: 'MALWARE_CODE', message: 'rewrites commits and pushes them on its own, as a known worm does', path }]
  }))
}
