import { downloadAdvice } from '@renderer/utils/download-advice'

export function DownloadProblem({ title, message }: { title: string; message: string }): React.ReactElement {
  const advice = downloadAdvice(message)
  return (
    <div role="status" className="mb-2 space-y-1 rounded-xl border border-border/70 bg-muted/40 px-3 py-2 text-xs leading-relaxed">
      <div className="font-semibold">{title}</div>
      {advice && <p>{advice}</p>}
      {advice ? (
        <details className="text-muted-foreground">
          <summary className="cursor-pointer">Подробности</summary>
          <div className="max-h-20 overflow-auto break-all select-text">{message}</div>
        </details>
      ) : <p className="max-h-20 overflow-auto break-words select-text">{message}</p>}
    </div>
  )
}
