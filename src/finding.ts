export interface Finding {
  /** 'block' stops the command. 'warn' is only shown. */
  level: 'block' | 'warn'
  code: string
  message: string
  path?: string
}

/** Thrown before anything has run, when the command must not go on. */
export class Refusal extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}
