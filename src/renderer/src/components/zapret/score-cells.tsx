import React from 'react'
import { cn } from '@renderer/lib/utils'

export const ScoreCells: React.FC<{
  ok: number | null
  total: number | null
  dim?: boolean
  size?: 'sm' | 'md'
  className?: string
  title?: string
}> = ({ ok, total, dim, size = 'sm', className, title }) => {
  const ratio = ok !== null && total && total > 0 ? Math.min(1, Math.max(0, ok / total)) : 0
  return (
    <span aria-hidden title={title}
      className={cn('inline-block w-14 overflow-hidden rounded-full bg-foreground/10', size === 'md' ? 'h-1.5' : 'h-1', className)}>
      <span className={cn('block h-full rounded-full bg-primary transition-[width] motion-reduce:transition-none', dim && 'opacity-65')}
        style={{ width: ratio * 100 + '%' }} />
    </span>
  )
}
