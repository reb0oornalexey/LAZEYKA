import { createHash } from 'node:crypto'
import { chmod, copyFile, cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import AdmZip from 'adm-zip'
import { prepareLinuxZapret } from './fetch-linux-zapret.mjs'
import { prepareDebHooks } from './linux-deb-hooks.mjs'

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const output = path.join(project, 'resources-linux')
const arch = process.arch
if (arch !== 'x64' && arch !== 'arm64') throw new Error('Unsupported Linux CPU: ' + arch)
const arm = arch === 'arm64'
const xrayUrl = 'https://github.com/XTLS/Xray-core/releases/download/v26.12.22/Xray-linux-' + (arm ? 'arm64-v8a' : '64') + '.zip'
const singBoxRelease = 'https://github.com/Leadaxe/sing-box-lx/releases/download/v1.14.11-lx.62/'
const singBoxAsset = 'sing-box-1.14.11-lx.62-linux-' + (arm ? 'arm64' : 'amd64') + '.tar.gz'
const singBoxUrl = new URL(singBoxAsset, singBoxRelease)
const zapretVersion = '72.13'
const zapretAsset = `zapret-v${zapretVersion}.tar.gz`
const zapretUrl = `https://github.com/bol-van/zapret/releases/download/v${zapretVersion}/${zapretAsset}`

async function download(url, sha256) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw new Error('HTTP ' + response.status + ' ' + url)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new Error('SHA-256 mismatch: ' + url)
  }
  return bytes
}

function checkElf(bytes, name) {
  if (bytes.length < 64 || bytes.subarray(0, 4).toString('hex') !== '7f454c46' ||
      bytes[4] !== 2 || bytes[5] !== 1 || bytes.readUInt16LE(18) !== (arm ? 183 : 62)) {
    throw new Error(name + ' is not a Linux ' + arch + ' executable')
  }
}

const [singArchive, xrayArchive, zapretArchive] = await Promise.all([
  download(singBoxUrl, arm ? 'b360bf9c53ed05ee8a61f90e211d1ed745268029be48e16d8585ac3d1487a7f1' : '29db62f4869367ae1efad0dba46925475d4d76bd02ba8325a3ecc92d18afbbb8'),
  download(xrayUrl, arm ? '8285bb6947cd549abdee391ec022860bdf1230a410b4fc57bd2ecbedbe9c4bd6' : '70d9c5eaee8950b117c1a00ee118ae1e65d3bfd4217c7447a4b37b0cb9d7d34e'),
  download(zapretUrl, '25c74e6c5f48963fa244c2955e76694a07c39447245a0457e2efdc74b3317e68')
])
const work = await mkdtemp(path.join(tmpdir(), 'lazeyka-linux-cores-'))
const archive = path.join(work, singBoxAsset)
try {
  await writeFile(archive, singArchive, { flag: 'wx' })
  const listing = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' })
  const entry = listing.split(/\r?\n/).find((name) => /^[a-z0-9.-]+\/sing-box$/i.test(name))
  if (!entry) throw new Error('sing-box member is missing')
  const singBox = execFileSync('tar', ['-xOzf', archive, entry], { maxBuffer: 128 * 1024 * 1024 })
  const xray = new AdmZip(xrayArchive).readFile('xray')
  if (!xray) throw new Error('xray member is missing')
  checkElf(singBox, 'sing-box')
  checkElf(xray, 'xray')
  const coreDir = path.join(output, 'incy')
  await mkdir(coreDir, { recursive: true })
  for (const [name, bytes] of [['sing-box', singBox], ['xray', xray]]) {
    const file = path.join(coreDir, name)
    await writeFile(file, bytes, { mode: 0o755 })
    await chmod(file, 0o755)
  }
  const zapretTar = path.join(work, zapretAsset)
  await writeFile(zapretTar, zapretArchive, { flag: 'wx' })
  const readZapret = (member) => execFileSync('tar', [
    '-xOzf', zapretTar, `zapret-v${zapretVersion}/${member}`
  ], { maxBuffer: 16 * 1024 * 1024 })
  const zapretDir = path.join(output, 'zapret')
  await rm(zapretDir, { recursive: true, force: true })
  await prepareLinuxZapret({
    download, work, output: zapretDir, version: zapretVersion, readZapret, checkElf, arch
  })
  for (const name of ['engine.sh', 'firewall.sh', 'user-lists.py', 'launch.py', 'zapret_options.py', 'service.py']) {
    await copyFile(path.join(project, 'build', 'linux', 'zapret', name), path.join(zapretDir, name))
  }
  const control = path.join(output, 'zapret-control')
  await copyFile(path.join(project, 'build', 'linux', 'zapret', 'control.sh'), control)
  await chmod(control, 0o755)
  await prepareDebHooks(output)
  const tun = path.join(output, 'incy-tun')
  await copyFile(path.join(project, 'build', 'linux', 'incy-tun.py'), tun)
  await chmod(tun, 0o755)
  const dns = path.join(output, 'dns-control')
  await copyFile(path.join(project, 'build', 'linux', 'dns-control.py'), dns)
  await chmod(dns, 0o755)
} finally {
  await rm(work, { recursive: true, force: true })
}

const tgws = path.join(project, 'resources', 'tgws')
const pythonDir = path.join(output, 'tgws', 'python')
await mkdir(pythonDir, { recursive: true })
await copyFile(path.join(tgws, 'python', 'lazeyka_tgws.py'), path.join(pythonDir, 'lazeyka_tgws.py'))
await cp(path.join(tgws, 'app'), path.join(output, 'tgws', 'app'), {
  recursive: true,
  filter: (source) => !/\.(?:exe|dll|pyd|pyc|so)$/i.test(source) && path.basename(source) !== '__pycache__'
})
console.log('Prepared Linux ' + arch + ' cores and TgWsProxy in ' + output)
