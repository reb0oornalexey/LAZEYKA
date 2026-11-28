import { existsSync, readFileSync } from 'fs'
import path from 'path'

export const ZAPRET_ENGINE_FILES = ['winws.exe', 'winws2.exe'] as const
export type ZapretEngineFile = (typeof ZAPRET_ENGINE_FILES)[number]

export function strategyEngine(text: string): ZapretEngineFile | undefined {
  const command = text.split(/\r?\n/).find((line) =>
    !/^\s*(?:::|@?rem\b|@?echo\b)/i.test(line) && /\bwinws2?\.exe(?=["'\s]|$)/i.test(line))
  const name = command?.match(/\bwinws2?\.exe(?=["'\s]|$)/i)?.[0].toLowerCase()
  return ZAPRET_ENGINE_FILES.find((file) => file === name)
}

export function detectZapretEngine(dir: string): ZapretEngineFile | undefined {
  try {
    const engine = strategyEngine(readFileSync(path.join(dir, 'general.bat'), 'utf-8'))
    if (engine && existsSync(path.join(dir, 'bin', engine))) return engine
  } catch {
    // The package is incomplete or absent.
  }
  return undefined
}
