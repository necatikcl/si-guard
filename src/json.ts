/** A value from a JSON file. The helpers below turn a missing or unexpected value into an empty one. */
export type Json = string | number | boolean | null | Json[] | JsonObject

export interface JsonObject {
  [key: string]: Json | undefined
}

/** Returns undefined when the text is not JSON. */
export function parseJson(text: string): Json | undefined {
  try {
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  } catch {
    return undefined
  }
}

// A string, a comment, or a comma before a closing bracket. The string comes first, so that its content stays as it is.
// A string or a comment without an end goes on to the end of the text. Otherwise the search would start again at every quote.
const COMMENT = /"(?:[^"\\]|\\[\s\S]?)*(?:"|$)|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g
const TRAILING_COMMA = /"(?:[^"\\]|\\[\s\S]?)*(?:"|$)|,(?=\s*[}\]])/g

/** Editor settings are JSON with comments and trailing commas. */
export function parseJsonc(text: string): Json | undefined {
  const keepStrings = (match: string): string => (match.startsWith('"') ? match : ' ')
  return parseJson(text.replace(COMMENT, keepStrings).replace(TRAILING_COMMA, keepStrings))
}

export function objectOf(value: Json | undefined): JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {}
}

export function listOf(value: Json | undefined): Json[] {
  return Array.isArray(value) ? value : []
}

export function stringOf(value: Json | undefined): string {
  return typeof value === 'string' ? value : ''
}
