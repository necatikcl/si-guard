import type { Finding } from '../finding.js'
import { hostOf } from '../lockfiles.js'
import { MALWARE_HOSTS } from '../rules.js'
import { checkSignatures } from './code.js'

// "aHR0c" is how "http" starts in base64.
const ENCODED_ADDRESS = /^[ \t]*(?:export[ \t]+)?([\w.-]+)[ \t]*=[ \t]*["']?(aHR0c[\w+/-]+=*)/gm

/** Malicious templates keep the address of their server in .env, in base64, so that nobody notices it. */
export function checkEnvironmentFile(path: string, text: string): Finding[] {
  const findings = checkSignatures(path, text)
  for (const [, name = '', value = ''] of text.matchAll(ENCODED_ADDRESS)) {
    const host = hostOf(Buffer.from(value, 'base64').toString('utf8'))
    if (host === undefined) continue
    if (MALWARE_HOSTS.includes(host)) findings.push({ level: 'block', code: 'MALWARE_HOST', message: `${name} hides a known malware server (${host})`, path })
    else findings.push({ level: 'warn', code: 'ENCODED_ADDRESS', message: `${name} is a web address in base64 (${host}). Check why it is not in plain text.`, path })
  }
  return findings
}
