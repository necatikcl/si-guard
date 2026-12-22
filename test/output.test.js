import assert from 'node:assert/strict'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { manifest, project } from './helpers.js'

const ESCAPE = '\u001b[1A\u001b[2K\u009b2J\u202e'

describe('output', { concurrency: 8 }, () => {
  it('prints one JSON object to stdout for every kind of result', async (t) => {
    const sample = project(t)
    const cases = [
      ['si', ['scan', '--json'], { command: 'scan', blocked: false, exitCode: 0, firewall: { ran: false, result: 'skipped' } }],
      ['si', ['--json'], { command: 'install', blocked: false, exitCode: 0, firewall: { ran: true, result: 'completed' } }],
      ['si', ['outdated', '--json'], { command: 'outdated', blocked: false, exitCode: 0, firewall: { ran: false, result: 'skipped' } }],
      ['sir', ['--json', 'dev', '--json'], { command: 'run', blocked: false, exitCode: 0, firewall: { ran: false, result: 'skipped' } }],
      ['si', ['--json', 'run', 'dev'], { command: 'si', blocked: true, exitCode: 1, firewall: { ran: false, result: 'skipped' } }],
      ['sir', ['--json'], { command: 'run', blocked: true, exitCode: 1, firewall: { ran: false, result: 'skipped' } }],
      ['si', ['add', 'a', '--json'], { command: 'add', blocked: false, exitCode: 7, firewall: { ran: true, result: 'error' } }, { MANAGER_EXIT: '7' }],
      ['sir', ['--json', 'dev'], { command: 'run', blocked: true, exitCode: 1, firewall: { ran: false, result: 'skipped' } }],
    ]
    for (const [tool, args, expected, env] of cases) {
      const { code, stdout, stderr } = await sample[tool](args, { env })
      const { findings, elapsedMs, ...rest } = JSON.parse(stdout)
      assert.deepEqual(rest, expected, args.join(' '))
      assert.equal(code, expected.exitCode)
      assert.equal(typeof elapsedMs, 'number')
      assert.equal(findings.length > 0, expected.blocked)
      if (!expected.blocked && expected.command !== 'scan') assert.match(stderr, /output of pnpm/)
    }
  })

  it('does not cut a large result', async (t) => {
    const dependencies = Object.fromEntries(Array.from({ length: 30_000 }, (_, index) => [`name-${index}`, 'npm:tailwind-mainanimation@1.0.0']))
    const { stdout } = await project(t, { 'package.json': manifest({ dependencies }) }).si(['scan', '--json'])
    assert.ok(stdout.length > 5_000_000)
    assert.equal(JSON.parse(stdout).findings.length, 30_000)
  })

  it('never passes control characters of a project to the terminal', async (t) => {
    const scripts = { [`x${ESCAPE}`]: `echo ${ESCAPE}` }
    const files = { 'package.json': manifest({ scripts }), '.npmrc': `registry=https://a${ESCAPE}/\n`, '.si-incomplete/a.json': JSON.stringify({ command: ESCAPE }) }
    const sample = project(t, files)
    for (const { stdout, stderr } of [await sample.si(), await sample.si(['scan', '--json']), await sample.sir(), await sample.sir(['x'])]) {
      assert.doesNotMatch(stdout + stderr, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e]/)
    }
  })

  it('uses colour only when asked or on a terminal', async (t) => {
    const sample = project(t)
    assert.doesNotMatch((await sample.si(['scan'])).stderr, /\u001b/)
    assert.match((await sample.si(['scan'], { env: { FORCE_COLOR: '1' } })).stderr, /\u001b\[32m/)
  })

  it('shows help and version', async (t) => {
    const sample = project(t, {})
    for (const tool of ['si', 'sir']) {
      assert.match((await sample[tool](['--version'])).stdout, /^\d+\.\d+\.\d+\n$/)
      assert.match((await sample[tool](['--help'])).stdout, new RegExp(`^${tool}: `))
    }
  })

  it('checks the setup', async (t) => {
    const sample = project(t, {})
    assert.equal((await sample.si(['setup'])).code, 1)
    for (const name of ['si', 'sir']) {
      writeFileSync(join(sample.bin, name), '#!/bin/sh\n')
      chmodSync(join(sample.bin, name), 0o755)
    }
    const { code, stdout } = await sample.si(['setup', '--json'])
    assert.equal(code, 0)
    assert.match(JSON.parse(stdout).checks[0].detail, /1\.15\.1/)
    writeFileSync(join(sample.bin, 'sfw'), '#!/bin/sh\nexit 2\n')
    assert.equal((await sample.si(['setup'])).code, 1)
  })

  it('passes the exit code and the signal of a script on', async (t) => {
    const sample = project(t)
    assert.equal((await sample.sir(['dev'], { env: { MANAGER_EXIT: '9' } })).code, 9)
    assert.equal((await sample.sir(['dev'], { env: { ACTION: 'kill -TERM $$' } })).signal, 'SIGTERM')
    assert.equal((await sample.sir(['--json', 'dev'], { env: { ACTION: 'kill -TERM $$' } })).code, 143)
  })

  it('leaves no process of its own behind a script', async (t) => {
    const sample = project(t)
    const { child, done } = sample.start('sir', ['dev'], { env: { ACTION: 'echo $$ > pid' } })
    await done
    assert.equal(Number(sample.read('pid')), child.pid)
  })
})
