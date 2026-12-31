// Only fixed messages without OS output, paths or IPC arguments may be recorded.
export class RepairError extends Error {}

export interface RegistryState {
  mask: number | null
  admin: boolean
  managed: boolean
  external: boolean
  idle: boolean
}
export interface RepairRecord {
  before: number
  writtenAt: number
  restoredAt?: number
}
export interface RepairIO {
  read: () => Promise<RegistryState>
  backup: () => RepairRecord | null
  save: (record: RepairRecord, previous: RepairRecord | null) => void
  write: (expected: number, value: number) => Promise<void>
  confirm: (from: number, to: number) => Promise<boolean>
}
export function supportedMask(mask: unknown): mask is number {
  return mask === 255 || mask === 17
}

export function checkRecord(current: RepairRecord | null, expected: RepairRecord | null): void {
  if (
    current?.before !== expected?.before ||
    current?.writtenAt !== expected?.writtenAt ||
    current?.restoredAt !== expected?.restoredAt
  )
    throw new RepairError('Копия параметров IPv6 изменилась. Повторите диагностику.')
}

function check(state: RegistryState, expected: number, restore: boolean): void {
  if (state.managed)
    throw new RepairError('Возможны ограничения администратора организации. Изменение отменено.')
  if (!state.admin) throw new RepairError('Для изменения IPv6 нужны права администратора.')
  if (!state.idle) throw new RepairError('Сначала отключите VPN.')
  if (state.mask !== expected || (!restore && state.external))
    throw new RepairError('Настройки IPv6 изменились. Повторите проверку.')
}

// A previous crash can leave a record before the write or after a successful restore.
export async function changeRegistry(io: RepairIO, restore: boolean): Promise<boolean> {
  const saved = io.backup()
  const record = saved?.restoredAt === undefined ? saved : null
  const state = await io.read()
  const original = restore ? record?.before : state.mask
  if (!supportedMask(original))
    throw new RepairError('Нет подтверждённого значения для изменения IPv6.')
  if (record && record.before !== original)
    throw new RepairError('Сохранено другое исходное значение. Проверьте параметры Windows.')
  const from = restore ? 0 : original
  const to = restore ? original : 0
  check(state, from, restore)
  if (!(await io.confirm(from, to))) return false
  check(await io.read(), from, restore)
  checkRecord(io.backup(), saved)
  // A retry after a failed write may be days later. The previous timestamp
  // would incorrectly report that the required restart already took place.
  const active = restore && record ? record : { before: original, writtenAt: Date.now() }
  if (!restore) io.save(active, saved)
  checkRecord(io.backup(), active)
  try {
    await io.write(from, to)
  } catch {
    // A timeout may happen after a successful write. Always check the resulting value.
  }
  const result = await io.read()
  if (result.mask !== to)
    throw new RepairError(
      'Запись не подтверждена. Исходное значение сохранено. Повторите диагностику.'
    )
  checkRecord(io.backup(), active)
  if (restore) {
    // Keep the restart reminder across app restarts, without offering a second rollback.
    const restored = { ...active, restoredAt: Date.now() }
    io.save(restored, active)
    checkRecord(io.backup(), restored)
  }
  return true
}
