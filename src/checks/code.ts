import type { Finding } from '../finding.js'
import { MALWARE_HOSTS, MALWARE_SIGNATURES } from '../rules.js'

/** So many blanks push code out of the editor window. Ordinary code has no use for them. */
const GAP = 100

/** Looks for known malware, and for code behind a long run of blanks. */
export function checkCode(path: string, text: string): Finding[] {
  const findings = checkSignatures(path, text)
  const gap = findHidingGap(text)
  if (gap !== undefined) {
    const line = text.slice(0, gap.start).split('\n').length
    const message = `line ${line} hides code behind ${gap.end - gap.start} blanks. Read that line to its end before you run anything.`
    findings.push({ level: 'block', code: 'HIDDEN_CODE', message, path })
  }
  return findings
}

/** A run of 100 blanks always covers one of the positions 99, 199, 299 and so on. The others need no look. */
function findHidingGap(text: string): { start: number; end: number } | undefined {
  for (let at = GAP - 1; at < text.length; at += GAP) {
    if (!isBlank(text.charCodeAt(at))) continue
    let start = at
    let end = at + 1
    while (start > 0 && isBlank(text.charCodeAt(start - 1))) start--
    while (end < text.length && isBlank(text.charCodeAt(end))) end++
    if (end - start >= GAP && end < text.length && text[end] !== '\n' && text[end] !== '\r') return { start, end }
    at = Math.max(at, end - (end % GAP) - 1)
  }
  return undefined
}

/** Everything that JavaScript treats as a blank within a line. */
function isBlank(char: number): boolean {
  if (char < 0x80) return char === 0x20 || char === 0x09 || char === 0x0b || char === 0x0c
  return char === 0xa0 || char === 0x1680 || (char >= 0x2000 && char <= 0x200a) || char === 0x202f || char === 0x205f || char === 0x3000 || char === 0xfeff
}

export function checkSignatures(path: string, text: string): Finding[] {
  const signature = MALWARE_SIGNATURES.find((known) => text.includes(known))
  if (signature !== undefined) {
    return [{ level: 'block', code: 'MALWARE_CODE', message: `contains known malicious code (${signature})`, path }]
  }
  const host = MALWARE_HOSTS.find((known) => namesHost(text, known))
  return host === undefined ? [] : [{ level: 'block', code: 'MALWARE_HOST', message: `refers to a known malware server (${host})`, path }]
}

/** "evil.example" must not match "not-evil.example" or "evil.example.org". */
function namesHost(text: string, host: string): boolean {
  for (let at = text.indexOf(host); at >= 0; at = text.indexOf(host, at + 1)) {
    if (!/[\w-]/.test(text[at - 1] ?? '') && !/^(?:[\w-]|\.\w)/.test(text.slice(at + host.length, at + host.length + 2))) return true
  }
  return false
}
