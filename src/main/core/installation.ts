import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { dataDir } from '../utils/dirs'

// Hub and the counter must never create two IDs for one profile, even on a
// transient read error. A changed identity is picked up on the next launch.
let session: { id: string; scope: string; root: string; suffix?: string } | undefined

export class InstallationError extends Error {
  constructor(
    message = 'Не удалось прочитать код установки. Проверьте доступ к папке данных LAZEYKA.'
  ) {
    super(message)
  }
}

function read(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8').trim()
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw new InstallationError()
  }
}

// Exclusive creation also covers startup by two processes sharing the same directory.
function createOnce(file: string, value: string): string {
  try {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, value, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    return value
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') {
      const current = read(file)
      if (current !== undefined) return current
    }
    throw new InstallationError()
  }
}

function identity() {
  const root = dataDir()
  const file = path.join(root, 'online-id')
  let id = read(file)
  if (session) {
    if (session.id !== id || session.root !== root) {
      throw new InstallationError(
        'Код установки изменился. Перезапустите LAZEYKA, чтобы обновить данные.'
      )
    }
    return session
  }
  if (id === undefined) {
    // An orphaned inbox/number from an older version cannot be attributed
    // to the new ID. Keep both files untouched, including across restarts.
    const marker = path.join(root, 'online-scope')
    if (
      read(marker) === undefined &&
      (read(path.join(root, 'online-num')) !== undefined ||
        read(path.join(root, 'hub-state.json')) !== undefined)
    ) {
      createOnce(marker, 'unassigned')
    }
    id = createOnce(file, randomBytes(16).toString('hex'))
  }
  if (!/^[0-9a-f]{32}$/.test(id)) {
    throw new InstallationError(
      'Код установки повреждён. Обратитесь в поддержку. Не удаляйте файл online-id.'
    )
  }
  const scope = createHash('sha256')
    .update('supporter:' + id)
    .digest('hex')
    .slice(0, 32)
  session = { id, scope, root }
  return session
}

export function installId(): string {
  return identity().id
}

export function installationFile(name: 'hub-state.json' | 'online-num'): string {
  const current = identity()
  if (current.suffix === undefined) {
    const marker = path.join(current.root, 'online-scope')
    const original = read(marker) ?? createOnce(marker, current.scope)
    current.suffix = original === current.scope ? '' : '-' + current.scope
  }
  const ext = path.extname(name)
  return path.join(current.root, path.basename(name, ext) + current.suffix + ext)
}
