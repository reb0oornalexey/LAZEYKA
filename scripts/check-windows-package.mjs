// Run after packaging, before rebuilding out/. This check does not install,
// modify, sign or publish anything. It expects the Windows x64 test layout.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32 } from 'node:zlib'
import { listPackage, extractFile, statFile } from '@electron/asar'
import { parse } from 'yaml'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = (file) => readFileSync(file, 'utf8')
const { version } = JSON.parse(read(path.join(root, 'package.json')))
const args = process.argv.slice(2)
const rebuilt = args.includes('--rebuilt')
const dir = path.resolve(args.find(a => a !== '--rebuilt') ?? path.join(root, 'dist', 'v' + version + '-test'))
const info = parse(read(path.join(dir, 'latest.yml')))
assert.equal(info.version, version, 'Incorrect update version')
const installer = 'LAZEYKA_x64.exe'
assert.equal(info.path, installer)
const expected = info.files.find((item) => item.url === installer)
assert(expected && expected.sha512 === info.sha512, 'Update metadata mismatch')
const sha256 = read(path.join(dir, 'SHA256SUMS.txt')).trim().split(/\r?\n/)
for (const name of [installer, 'LAZEYKA_x64-portable.7z']) {
  const file = readFileSync(path.join(dir, name))
  const digest = createHash('sha256').update(file).digest('hex')
  assert(
    sha256.some((line) => line.toLowerCase() === digest + '  ' + name.toLowerCase()),
    'SHA256 mismatch for ' + name
  )
  if (name === installer) {
    assert.equal(file.length, expected.size)
    assert.equal(createHash('sha512').update(file).digest('base64'), info.sha512)
    const offset = file.indexOf('NullsoftInst') - 8
    assert(
      offset > 0 && file.readUInt32LE(offset + 24) + offset === file.length,
      'Unexpected NSIS size'
    )
    assert.equal(crc32(file.subarray(512, -4)), file.readUInt32LE(file.length - 4), 'NSIS CRC')
  }
}
console.log(
  'PASS Windows x64 ' + version + ' installer size, CRC, update manifest and both SHA256 digests'
)

const resources = path.join(dir, 'win-unpacked', 'resources')
const asar = path.join(resources, 'app.asar')
assert.equal(JSON.parse(extractFile(asar, 'package.json').toString('utf8')).version, version)
const archived = []
for (const entry of listPackage(asar)) {
  const file = entry.slice(1)
  const relative = file.replaceAll('\\', '/')
  assert(
    /^(node_modules|out)(\/|$)|^(package.json|dns-presets.json)$/.test(relative),
    'Unexpected archive path'
  )
  assert(
    !/(^|\/)(scratch|\.env(?:\..*)?|\.local-archive|qa-profile|\.git|.*\.(pfx|key|pem|log|lazeyka))($|\/)/i.test(
      relative
    ),
    'Unexpected local data in app.asar'
  )
  if (relative.startsWith('out/') && !statFile(asar, file).files) archived.push(file)
}
const built = readdirSync(path.join(root, 'out'), { recursive: true })
  .map((f) => path.join('out', f))
  .filter((f) => statSync(path.join(root, f)).isFile())
assert(built.length)
assert.deepEqual(archived.sort(), built.sort(), 'Different build file list')
// Only an explicit post-rebuild comparison may differ in the two generated
// BUILD_ID literals. Keep the release check byte-for-byte strict by default.
function buildId(bytes) {
  const text = bytes.toString('utf8')
  const id = /if \(persistedBuildId !== "(\d{13}-[a-z0-9]{1,8})"\) \{\s+appConfig\.lastBuildId = "\1";/.exec(text)?.[1]
  assert(id && text.split(id).length === 3, 'Unexpected BUILD_ID layout')
  return id
}
let changedId = false
for (const file of [...built, 'dns-presets.json']) {
  const archivedFile = extractFile(asar, file)
  const current = readFileSync(path.join(root, file))
  if (archivedFile.equals(current)) continue
  if (rebuilt && file === path.join('out', 'main', 'index.js')) {
    const old = buildId(archivedFile)
    const next = buildId(current)
    const normalized = Buffer.from(archivedFile.toString('utf8').replaceAll(old, next))
    assert(old !== next && normalized.equals(current), 'Main code changed beyond BUILD_ID')
    changedId = true
    continue
  }
  assert.fail('Rebuild or stale package: ' + file)
}
const binaries = [
  'zapret/bin/winws.exe',
  'tgws/TgWsProxy_windows.exe',
  'tgws/python/python.exe',
  'incy/xray.exe',
  'incy/sing-box.exe',
  'incy/wintun.dll',
  'incy/geoip.dat',
  'incy/geosite.dat'
]
for (const file of binaries) {
  assert(
    readFileSync(path.join(resources, file)).equals(
      readFileSync(path.join(root, 'resources', file))
    ),
    file
  )
}
console.log(
  (changedId ? 'PASS app.asar rebuild differs only in BUILD_ID, ' : 'PASS app.asar exact build match, ') +
    built.length +
    ' files, DNS presets, ' +
    binaries.length +
    ' external resources'
)
