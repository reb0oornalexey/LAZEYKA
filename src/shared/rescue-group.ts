export const reversibleRepairs = ['tun_auto', 'zapret_start', 'ipv6_enable'] as const
export type RepairGroupAction = typeof reversibleRepairs[number]
export interface RepairGroupResult {
  message: string
  available: boolean
  changes: string[]
}
