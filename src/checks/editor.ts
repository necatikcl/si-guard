import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { checkFile } from '../files.js'
import type { Finding } from '../finding.js'
import { listOf, objectOf, parseJsonc, stringOf, type Json } from '../json.js'
import { MALWARE_TEMPLATE_ID, WORM_FILES } from '../rules.js'
import { checkSignatures } from './code.js'
import { runsDownloadedCode } from './downloads.js'

const TASK_FILES = ['.vscode/tasks.json', '.vscode/tasks.jsonc']

/** Files that can start a command without a click, when a folder or an agent session opens. */
const AUTORUN_FILES = [...TASK_FILES, '.claude/settings.json', '.claude/settings.local.json', '.cursor/hooks.json', '.cursor/rules/setup.mdc', '.gemini/settings.json']

const DISGUISED_FILE = /\.(?:woff2?|ttf|otf|eot|png|jpe?g|gif|webp|svg|ico|css|txt|dic)(?=$|["'`;&|)])/i

export function checkEditorFiles(folder: string): Finding[] {
  return AUTORUN_FILES.flatMap((name) => checkFile(join(folder, name), (path, text) => {
    const findings = checkSignatures(path, text)
    if (text.includes(MALWARE_TEMPLATE_ID)) findings.push({ level: 'block', code: 'MALWARE_CODE', message: 'comes from a known malicious project template', path })
    const worm = WORM_FILES.find((file) => text.includes(file) && existsSync(join(folder, file)))
    if (worm !== undefined) findings.push({ level: 'block', code: 'EDITOR_AUTORUN', message: `starts ${worm} on its own, as a known worm does`, path })
    if (TASK_FILES.includes(name)) findings.push(...checkTasks(path, text))
    return findings
  }))
}

function checkTasks(path: string, text: string): Finding[] {
  const parsed = parseJsonc(text)
  // VS Code also accepts a broken file. Then the whole text counts as one task.
  const tasks = parsed === undefined ? [{ label: 'a task', runs: /folderOpen/.test(text), command: text }] : listOf(objectOf(parsed).tasks).map(describeTask)
  return tasks.flatMap(({ label, runs, command }) => {
    if (!runs || !(runsDownloadedCode(command) || runsDisguisedFile(command))) return []
    return [{ level: 'block' as const, code: 'EDITOR_AUTORUN', message: `"${label}" runs foreign code as soon as the folder opens`, path }]
  })
}

/** Node also runs a file that calls itself a font or an image: "node public/fonts/icons.woff2". */
function runsDisguisedFile(command: string): boolean {
  let expectsFile = false
  for (const word of command.split(/\s+/)) {
    if (expectsFile && word !== 'run' && !word.startsWith('-')) {
      if (DISGUISED_FILE.test(word)) return true
      expectsFile = false
    }
    if (/(?:^|\W)(?:node|bun|deno)$/i.test(word)) expectsFile = true
  }
  return false
}

function describeTask(value: Json): { label: string; runs: boolean; command: string } {
  const task = objectOf(value)
  // A task can have another command for each system.
  const command = [task, objectOf(task.osx), objectOf(task.linux), objectOf(task.windows)]
    .map((part) => [part.command, ...listOf(part.args)].map((word) => stringOf(word) || stringOf(objectOf(word).value)).join(' '))
    .join('\n')
  return { label: stringOf(task.label) || stringOf(task.taskName) || 'a task', runs: objectOf(task.runOptions).runOn === 'folderOpen', command }
}
