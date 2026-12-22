import type { Json } from './json.js'

const BLANKS_AND_COMMENTS = /(?:\s|(?<!\S)#[^\n]*)*/y
const ANCHOR = /[ \t]*&([^\s,[\]{}]+)/y
const ALIAS = /\*([^\s,[\]{}]+)/y
const DASH = /-(?=\s|$)/y
const COLON = /[ \t]*:(?=\s|$)/y
const DOUBLE_QUOTED = /"((?:[^"\\\n]|\\.)*)"/y
const SINGLE_QUOTED = /'((?:[^'\n]|'')*)'/y
// A name or a value without quotes ends at a comment, at the end of the line and at a colon with a blank behind it. In brackets,
// it also ends at a comma and at a bracket.
const PLAIN = /(?:[^\s"'#&*!|>%@`[\]{},?:-]|[?:-](?=\S))(?:[^\s:#]|:(?=\S)|(?<=\S)#|[ \t]+(?=[^\s#]))*/y
const PLAIN_IN_BRACKETS = /(?:[^\s"'#&*!|>%@`[\]{},?:-]|[?:-](?=[^\s,[\]{}]))(?:[^\s:#,[\]{}]|:(?=[^\s,[\]{}])|(?<=\S)#|[ \t]+(?=[^\s#]))*/y

/**
 * Reads the kind of YAML that settings files consist of: maps, lists, texts, comments and anchors. Every value stays a text.
 * It throws the number of the line when it meets anything else, so that no setting goes unnoticed.
 */
export function parseYaml(source: string): Json {
  const text = source.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')
  const anchors = new Map<string, Json>()
  let at = 0

  const take = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at
    const match = pattern.exec(text)
    if (match === null) return undefined
    at = pattern.lastIndex
    return match[1] ?? match[0]
  }
  const fail = (): never => {
    throw new Error(`line ${text.slice(0, at).split('\n').length}`)
  }
  const column = (): number => {
    const start = text.lastIndexOf('\n', at - 1) + 1
    // YAML forbids tabs here, because nobody can tell how many columns they are.
    return text.slice(start, at).includes('\t') ? fail() : at - start
  }
  const startsWithDash = (): boolean => /^-(?:\s|$)/.test(text.slice(at, at + 2))

  function readText(plain: RegExp): string {
    const double = take(DOUBLE_QUOTED)
    if (double !== undefined) return unescape(double) ?? fail()
    return take(SINGLE_QUOTED)?.replaceAll("''", "'") ?? take(plain)?.trim() ?? fail()
  }

  /** A text, brackets, or the name of an anchor. */
  function readSimple(plain: RegExp): Json {
    const alias = take(ALIAS)
    if (alias !== undefined) return anchors.get(alias) ?? fail()
    return text[at] === '[' || text[at] === '{' ? readBrackets() : readText(plain)
  }

  /** A map or a list in brackets. Line ends mean nothing there. */
  function readBrackets(): Json {
    const end = text[at++] === '{' ? '}' : ']'
    const items: Json[] = []
    const entries: [string, Json][] = []
    const readItem = (): Json => {
      take(BLANKS_AND_COMMENTS)
      return text[at] === ',' || text[at] === end ? '' : readSimple(PLAIN_IN_BRACKETS)
    }
    for (take(BLANKS_AND_COMMENTS); text[at] !== end; take(BLANKS_AND_COMMENTS)) {
      if (end === ']') items.push(readItem())
      else {
        const name = readText(PLAIN_IN_BRACKETS)
        take(BLANKS_AND_COMMENTS)
        if (name === '<<' || text[at++] !== ':') fail()
        entries.push([name, readItem()])
      }
      take(BLANKS_AND_COMMENTS)
      if (text[at] === ',') at++
      else if (text[at] !== end) fail()
    }
    at++
    return end === '}' ? Object.fromEntries(entries) : items
  }

  /**
   * A map or a list over several lines. All its names, or all its dashes, stand in the same column. The dashes of a list may
   * stand in the column of the map around it, so the list ends at the next name there.
   */
  function readBlock(indent: number): Json {
    const isList = startsWithDash()
    const items: Json[] = []
    const entries: [string, Json][] = []
    while (at < text.length && column() === indent && startsWithDash() === isList) {
      if (take(DASH) !== undefined) items.push(readValue(indent, false))
      else {
        const name = readText(PLAIN)
        if (name === '<<' || take(COLON) === undefined) fail()
        entries.push([name, readValue(indent, true)])
      }
      take(BLANKS_AND_COMMENTS)
    }
    return isList ? items : Object.fromEntries(entries)
  }

  /** What stands behind a name or a dash in the column "indent". It is empty when the next line belongs to something else. */
  function readValue(indent: number, behindName: boolean): Json {
    const anchor = take(ANCHOR)
    const before = at
    take(BLANKS_AND_COMMENTS)
    const isOnNextLine = text.slice(before, at).includes('\n')
    let value: Json = ''
    if (at < text.length && !isOnNextLine) value = behindName ? readSimple(PLAIN) : readNode()
    else if (at < text.length && (column() > indent || (behindName && column() === indent && startsWithDash()))) value = readNode()
    if (anchor !== undefined) anchors.set(anchor, value)
    return value
  }

  function readNode(): Json {
    if (startsWithDash()) return readBlock(column())
    const start = at
    const value = readSimple(PLAIN)
    if (take(COLON) === undefined) return value
    at = start
    return readBlock(column())
  }

  take(BLANKS_AND_COMMENTS)
  if (at < text.length && column() === 0 && take(/---(?=\s|$)/y) !== undefined) take(BLANKS_AND_COMMENTS)
  const value = at < text.length ? readNode() : ''
  take(BLANKS_AND_COMMENTS)
  return at < text.length ? fail() : value
}

/** The content of a text in double quotes. JSON has the usual escapes too, except for "\x41". The rare ones of YAML are refused. */
function unescape(content: string): string | undefined {
  try {
    return String(JSON.parse(`"${content.replace(/\\(?:x([\da-f]{2})|.)/gi, (escape, hex?: string) => (hex === undefined ? escape : `\\u00${hex}`))}"`))
  } catch {
    return undefined
  }
}
