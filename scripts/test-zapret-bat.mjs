import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { once } from 'node:events'
import './ts-loader.mjs'

const { isAccessViolation, nextAutoStep, finalErrorText, scDeleteOutcome } =
  await import('../src/main/core/zapret-logic.ts')
const { spawnZapretBat } = await import('../src/main/core/zapret-bat.ts')
for (const code of [3221225477, -1073741819]) {
  assert(isAccessViolation(code))
  assert.match(scDeleteOutcome(code, false).text, /0xC0000005/)
}
for (const code of [null, undefined, 0, 1, 5]) assert(!isAccessViolation(code))
const failure = { ok: false, reason: 'bat-crash' }
assert.equal(nextAutoStep(1, failure).cleanup, false)
assert.equal(nextAutoStep(4, failure).kind, 'giveup')
assert.equal(nextAutoStep(1, { ok: false, reason: 'bat-exited' }).cleanup, true)
const text = finalErrorText({ ...failure, earlyBoot: true, adminOk: true }, 2)
assert.match(text, /0xC0000005/)
assert.doesNotMatch(text, /загружала сеть|Перезагрузить службы/)

if (process.platform === 'win32') {
  const parent = path.resolve('scratch/s2qys')
  fs.mkdirSync(parent, { recursive: true })
  const dir = fs.mkdtempSync(path.join(parent, 'Тест & (BAT) ! %TEMP% '))
  const bat = path.join(dir, 'general (ALT11).bat')
  const original = process.env.ComSpec
  try {
    process.env.ComSpec = path.join(dir, 'missing.exe')
    fs.writeFileSync(bat, [
      '@echo off',
      'for /f "tokens=2 delims==" %%A in (\'findstr /i /x "mode=test" mode.txt\') do echo %%A-%NO_UPDATE_CHECK%-%GameFilterTCP%',
      'exit /b -1073741819', ''
    ].join('\r\n'))
    fs.writeFileSync(path.join(dir, 'mode.txt'), 'mode=test\r\n')
    const child = spawnZapretBat(dir, bat, { GameFilterTCP: '12' })
    let output = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', b => { output += b })
    const [code] = await once(child, 'close')
    assert.equal(output.trim(), 'test-1-12')
    assert(isAccessViolation(code))
    assert.equal(process.env.ComSpec, path.join(dir, 'missing.exe'))
  } finally {
    if (original === undefined) delete process.env.ComSpec
    else process.env.ComSpec = original
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
console.log('Zapret BAT checks passed')
