import { writeSync } from 'node:fs'
import { relative } from 'node:path'
import { isatty } from 'node:tty'
import { styleText } from 'node:util'
import { hasCode } from './files.js'
import type { Finding } from './finding.js'

type Tone = 'plain' | 'dim' | 'good' | 'warning' | 'bad'

const STYLES = { dim: 'dim', good: 'green', warning: 'yellow', bad: 'red' } as const
const forced = process.env.FORCE_COLOR
const coloured = forced ? forced !== '0' : !process.env.NO_COLOR && isatty(2)

// Control characters and text-direction marks. A project could use them to erase or to fake a line in the terminal.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g

/** Shows unsafe characters as \uXXXX. In JSON text this is the same value in another spelling. */
export function printable(text: string): string {
  return text.replace(UNSAFE, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

/** Returns after the last byte is written. Nothing gets lost when the process ends or replaces itself. */
export function write(stream: 1 | 2, text: string): void {
  let rest = Buffer.from(text)
  while (rest.length > 0) {
    try {
      rest = rest.subarray(writeSync(stream, rest))
    } catch (error) {
      // EAGAIN: the reader is slow. Any other error means that nobody reads the output any more.
      if (!hasCode(error, 'EAGAIN')) return
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
    }
  }
}

/** Status lines go to stderr. Stdout belongs to the package manager, to the script or to --json. */
export function say(text: string, tone: Tone = 'plain'): void {
  const line = printable(text)
  write(2, `${coloured && tone !== 'plain' ? styleText(STYLES[tone], line, { validateStream: false }) : line}\n`)
}

export function printFindings(tool: string, findings: Finding[]): void {
  for (const { level, code, message, path } of findings) {
    const where = path === undefined ? '' : `${relative(process.cwd(), path) || path}: `
    say(`${tool}: ${level === 'block' ? 'BLOCKED' : 'warning'} [${code}] ${where}${message}`, level === 'block' ? 'bad' : 'warning')
  }
}
