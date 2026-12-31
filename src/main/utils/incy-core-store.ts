import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

// Do not elevate binaries from a previous user-writable runtime. Only the updater
// may create this directory, under the OS-known Program Files directory.
const checkStore = `
$ErrorActionPreference = 'Stop'
$root = [Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)
if (!$root) { throw 'No Program Files' }
$dir = Join-Path $root 'LAZEYKA-INCY'
$trusted = @('S-1-5-18','S-1-5-32-544','S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
function Assert-ProtectedItem([string]$file) {
  $item = Get-Item -LiteralPath $file -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse point' }
  $acl = Get-Acl -LiteralPath $file
  $sid = [Security.Principal.SecurityIdentifier]
  if ($acl.GetOwner($sid).Value -notin $trusted) { throw 'Owner' }
  $rules = $acl.GetAccessRules($true,$true,$sid)
  if (!$rules.Count) { throw 'No ACL' }
  foreach ($ace in $rules) {
    if ($ace.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) { continue }
    if ($ace.AccessControlType -eq 'Allow' -and $ace.IdentityReference.Value -notin $trusted -and
      ([int]$ace.FileSystemRights -band 0x500D0156)) { throw 'Writable' }
  }
}
Assert-ProtectedItem $root
if (!(Test-Path -LiteralPath $dir)) {
  if ($env:LAZEYKA_CREATE_STORE -ne 'yes') { exit 0 }
  [void][IO.Directory]::CreateDirectory($dir)
}
Assert-ProtectedItem $dir
Get-ChildItem -LiteralPath $dir -Force | ForEach-Object { Assert-ProtectedItem $_.FullName }
[Console]::OutputEncoding = [Text.Encoding]::UTF8
[Console]::Write($dir)
`

let verified: string | null | undefined
export function windowsCoreStore(create = false): string | null {
  if (process.platform !== 'win32') return null
  if (!create && verified !== undefined) return verified
  if (!create && process.env.ProgramFiles && !existsSync(path.join(process.env.ProgramFiles, 'LAZEYKA-INCY'))) return null
  try {
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const result = execFileSync(ps, ['-NoProfile', '-NonInteractive', '-Command', checkStore], {
      env: { ...process.env, LAZEYKA_CREATE_STORE: create ? 'yes' : 'no' },
      encoding: 'utf8', windowsHide: true, timeout: 8000, stdio: ['ignore', 'pipe', 'pipe']
    }).trim()
    verified = /^[a-z]:\\[^:\r\n]+\\LAZEYKA-INCY$/i.test(result) ? result : null
  } catch {
    verified = null
  }
  return verified
}
