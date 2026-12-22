import { spawnSync } from 'node:child_process'
import { reasonOf } from './files.js'
import { findProgram } from './run.js'

export interface SetupCheck {
  name: string
  ok: boolean
  detail: string
}

/** Checks the programs that si needs. It changes nothing and does not use the network. */
export function checkSetup(): SetupCheck[] {
  return ['sfw', 'si', 'sir'].map((name) => {
    try {
      const path = findProgram(name)
      if (name !== 'sfw') return { name, ok: true, detail: path }
      const { status, stdout } = spawnSync(path, ['--version'], { encoding: 'utf8', timeout: 10_000 })
      return { name, ok: status === 0, detail: status === 0 ? `${stdout.trim()} (${path})` : `${path} does not start` }
    } catch (error) {
      return { name, ok: false, detail: reasonOf(error) }
    }
  })
}
