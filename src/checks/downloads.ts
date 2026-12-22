const DOWNLOADER = String.raw`\b(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b`
const SHELL = String.raw`(?<![\w-])(?:ba|da|k|z)?sh\b`

const DOWNLOAD = new RegExp(DOWNLOADER, 'i')
// "| sh" and "| node -" run what arrives. "| sh parse.sh" and "| node -e …" only read it.
const SHELL_READS_CODE = String.raw`(?=(?:\s+-(?!\w*c)(?:\w*o\s+\w+|[\w-]*))*?(?:\s+-(?!\w*c)\w*s\w*|\s*(?:$|["'&|)])))`
const PIPE_TO_INTERPRETER = new RegExp(
  String.raw`\|&?\s*(?:sudo\s+(?:-[^\s|]+\s+)*)?(?:[\w./~-]*\/)?(?:env\s+)?(?:` +
  String.raw`(?:ba|da|k|z)?sh\b${SHELL_READS_CODE}|(?:cmd|powershell|pwsh)\b(?=\s*(?:$|["'&|)]|-(?!c\b)))|(?:iex|invoke-expression)\b|` +
  String.raw`(?:node|deno|bun|python3?|perl|ruby)\s*(?:-\s*)?(?=$|["'&|)]))`, 'i')

const ANSWER = String.raw`(?:\$\(+|\`)${DOWNLOADER}`
// In single quotes, the answer has to stand where a command stands: "sh -c 'version=$(curl …)'" only keeps it.
const SHELL_COMMAND = String.raw`${SHELL}\s+(?:--?(?:\w*o\s+)?\w[\w-]*\s+){0,9}-\w*c\w*\s+(?:(?![\s'])|'\s*(?:exec\s+)?"?(?=${ANSWER}))`

const PAIRS: [first: RegExp, second: RegExp][] = [
  // 'sh -c "$(curl …)"' and 'eval "$(curl …)"'
  [new RegExp(String.raw`${SHELL_COMMAND}|\beval\b`, 'i'), new RegExp(ANSWER, 'i')],
  // "iex (irm …)" in PowerShell
  [/\b(?:iex|invoke-expression)\b/i, new RegExp(String.raw`[(\`]${DOWNLOADER}`, 'i')],
  // "bash <(curl …)" and "source <(curl …)"
  [new RegExp(String.raw`(?:${SHELL}|\bsource\b|(?:^|[\s(])\.)\s`, 'i'), new RegExp(String.raw`<\(${DOWNLOADER}`, 'i')],
]

/** True for commands such as "curl … | bash" and 'sh -c "$(wget …)"'. */
export function runsDownloadedCode(text: string): boolean {
  let isOpen = false
  // After a pipe, a bracket or a backtick that opens, a command can go on in the next line. Every second backtick closes.
  const joined = text.replace(/[|(`]\s*/g, (match) => {
    if (match.startsWith('`')) isOpen = !isOpen
    return match.startsWith('`') && !isOpen ? match : match.trimEnd()
  })
  return joined.split(/\n|&&|\|\||;|\s&\s/).some((pipeline) => {
    if (follows(pipeline, DOWNLOAD, PIPE_TO_INTERPRETER)) return true
    return pipeline.split(/[&|]/).some((command) => PAIRS.some(([first, second]) => follows(command, first, second)))
  })
}

/** Looks for the second pattern behind the first match of the first one. A single pattern for both takes very long on hostile text. */
function follows(text: string, first: RegExp, second: RegExp): boolean {
  const match = first.exec(text)
  return match !== null && second.test(text.slice(match.index + match[0].length))
}
