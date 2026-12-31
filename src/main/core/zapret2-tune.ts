import { validSplit, type BlockcheckHint } from '../../shared/blockcheck2'
import { renderZapret2Strategy, zapret2TemplateOptions, type WebScope } from './zapret2-parameters'
import type { StrategyCheck } from '../../shared/strategy-check'

type Result = {
  score: number
  passed: boolean
  reachable?: string[]
  okCount: number
  totalCount: number
}
type Base = { file: string; text: string; result: Result }
type Trial = Base & { label: string }
export function preservesSites(r: Result, current?: Result): boolean {
  return (
    r.passed &&
    (!current ||
      (r.score >= current.score &&
        (current.reachable ?? []).every((url) => r.reachable?.includes(url))))
  )
}

// Break ties between improvements in favour of chat and media over generic control sites.
const serviceTargets = new Set([
  'https://gateway.discord.gg',
  'https://discord.com',
  'https://cdn.discordapp.com',
  'https://www.youtube.com',
  'https://i.ytimg.com',
  'https://redirector.googlevideo.com'
])
export function compareResults(a: Result, b: Result): number {
  const priority = (r: Result): number =>
    r.reachable?.filter((url) => serviceTargets.has(url)).length ?? 0
  return Number(b.passed) - Number(a.passed) || b.score - a.score || priority(b) - priority(a)
}

type History = Result & { testedAt?: number; notRun?: string }
type Template = { file: string; text: string }

// Only skip refinement on repeated, identical failures in fresh measurements.
// A timeout, an old report or a single DNS failure is not enough.
export function repeatedProbeIssue(
  measurements: { checks?: StrategyCheck[] }[]
): 'dns' | 'rateLimit' | undefined {
  const first = measurements[0]?.checks
  if (!first?.length || measurements.length < 2) return
  const failed = first.filter(c => !c.ok)
  if (!failed.length) return
  const kind = failed[0].reason === 'dns' ? 'dns' : 'rateLimit'
  const matches = (c: StrategyCheck) => kind === 'dns'
    ? c.reason === 'dns' : c.reason === 'http' && c.status === 429
  if (measurements.every(({ checks }) => checks?.length === first.length &&
    first.every(c => checks.some(other => other.url === c.url && other.ok === c.ok &&
      (c.ok || matches(other)))))) return kind
  return undefined
}

// Pick at most two alternatives after measuring the current strategy. Historical successes
// only guide the shortlist. They never enter the ranking of newly measured results.
export function chooseAlternatives(
  templates: Template[], active: string, current: Result, history: Record<string, History>,
  hints: BlockcheckHint[] = []
): { file: string; reason: string }[] {
  const available = templates.map(({ file, text }) => {
    const options = zapret2TemplateOptions(text)
    const family = [options.repeats, options.originalRepeats, options.split, options.originalSplit,
      ...new Set(Array.from(text.matchAll(/--lua-desync=([a-z0-9_]+)/gi), m => m[1]))].join('|')
    const previous = history[file]
    const extra = previous?.reachable?.filter(url => !current.reachable?.includes(url)) ?? []
    const compatible = hints.filter(h => (!h.repeats || options.repeats) && (!h.split || options.split))
    return { file, text, family, previous, extra, compatible, paired: options.repeats && options.split,
      editable: options.repeats || options.split }
  })
  const chosen = available.filter(x => x.file === active)
  const result: { file: string; reason: string }[] = []
  while (result.length < 2) {
    const pool = available.filter(x => x.editable && !chosen.some(y => x.text === y.text || x.file === y.file))
    if (!pool.length) break
    const coversHint = (x: typeof available[number]) =>
      x.compatible.some(h => !chosen.some(y => y.compatible.includes(h)))
    const addsPair = (x: typeof available[number]) => x.paired && !chosen.some(y => y.paired)
    const rank = (x: typeof available[number]): number[] => [
      Number(coversHint(x)),
      Number(x.previous?.passed ?? !x.previous),
      Number(x.extra.some(url => !chosen.some(y => y.file !== active && y.extra.includes(url)))),
      Math.floor((x.previous?.score ?? 0) * 10),
      Number(!chosen.some(y => x.family === y.family)),
      Number(addsPair(x)),
      -(x.previous?.testedAt ?? 0)
    ]
    const ordered = pool.map(x => ({ x, scores: rank(x) })).sort((a, b) => {
      for (let i = 0; i < a.scores.length; i++) {
        const diff = b.scores[i] - a.scores[i]
        if (diff) return diff
      }
      return a.x.file.localeCompare(b.x.file, 'ru', { numeric: true })
    })
    const { x, scores } = ordered[0]
    const extra = x.extra.find(url => !chosen.some(y => y.file !== active && y.extra.includes(url)))
    const reason = coversHint(x) ? 'поддерживает параметры из Blockcheck 2' :
      extra ? 'раньше прошла проверка ' + extra.replace(/^https:\/\//, '') :
      addsPair(x) ? 'можно проверить повторы и разбиение вместе' :
      scores[4] ? 'другой набор параметров' : x.previous && !x.previous.notRun
        ? 'прошлый результат ' + x.previous.okCount + '/' + x.previous.totalCount + ', при равенстве берём более старый замер'
        : 'нет успешного замера для сравнения'
    result.push({ file: x.file, reason })
    chosen.push(x)
  }
  return result
}

export const MAX_VARIANTS = 24
export const MAX_CONFIRMATIONS = 4

// Keep multiple alternatives: the best single setting need not be the best pair.
type Variant = Trial & { repeats?: number; split?: string }
export async function tuneProfiles(
  bases: Base[],
  current: Result | undefined,
  test: (text: string, label: string, confirm: boolean, fromLog?: boolean) => Promise<Result>,
  cancelled: () => boolean,
  hints: BlockcheckHint[] = [],
  triedBefore: (text: string) => boolean = () => false,
  scope?: WebScope
): Promise<Trial | undefined> {
  if (current?.passed && current.score === 1) return
  const tried = new Set(bases.map((b) => b.text))
  const candidates: Variant[] = []
  const checked = new Set<string>()
  const repeats = [4, 6, 8, 11]
  const splits = ['1', '2', '1,midsld', '2,sniext+1', '1,midsld-1']
  let count = 0
  const confirm = async (v: Variant) => {
    checked.add(v.text)
    const result = await test(v.text, 'Перепроверка · ' + v.label, true)
    // Do not award extra sites that appeared only on the second pass.
    if (!cancelled() && preservesSites(result, current) && preservesSites(result, v.result))
      return v
    return undefined
  }
  const rank = (a: Variant, b: Variant) =>
    Number(preservesSites(b.result, current)) - Number(preservesSites(a.result, current)) ||
    compareResults(a.result, b.result)

  const available = bases.map((base) => ({
    base,
    options: zapret2TemplateOptions(base.text),
    singles: [] as Variant[]
  }))
  // When the scores tie, keep the strongest base and give the other slot
  // to a template that can actually combine both controls.
  const groups = available.slice(0, 2)
  if (groups.length === 2 && !groups.some(g => g.options.repeats && g.options.split)) {
    const paired = available.slice(2).find(g => g.options.repeats && g.options.split &&
      compareResults(g.base.result, groups[1].base.result) === 0)
    if (paired) groups[1] = paired
  }
  const attempt = async (
    group: (typeof groups)[number],
    n?: number,
    pos?: string,
    source?: 'Blockcheck 2' | 'По результатам сайтов',
    focus?: WebScope
  ) => {
    const fromLog = source === 'Blockcheck 2'
    if (cancelled() || (!fromLog && count >= MAX_VARIANTS)) return
    const { base } = group
    const text = renderZapret2Strategy(base.text, n, pos, undefined, undefined, focus)
    if (focus && n && pos && (text === renderZapret2Strategy(base.text, n, undefined, undefined, undefined, focus) ||
      text === renderZapret2Strategy(base.text, undefined, pos, undefined, undefined, focus))) return
    if (tried.has(text) || triedBefore(text)) return
    tried.add(text)
    if (!fromLog) count++
    const label = [source, focus === 'youtube' ? 'YouTube' : focus ? 'Общий TLS' : undefined, n && 'Повторы ' + n, pos && 'Разбиение ' + pos]
      .filter(Boolean)
      .join(' · ')
    const result = await test(
      text,
      base.file.replace(/\.bat$/i, '') + ' · ' + label,
      false,
      fromLog
    )
    if (cancelled()) return
    const v = { file: base.file, text, label, result, repeats: n, split: pos }
    if (!focus && (!n || !pos)) group.singles.push(v)
    if (!preservesSites(result, current) || (current && result.score <= current.score)) return
    candidates.push(v)
    // An unstable perfect result must not end the search. Reserve checks for the runners-up.
    if (result.score === 1 && checked.size < MAX_CONFIRMATIONS - 1) return confirm(v)
    return undefined
  }

  // A hint is a candidate, never proof of connectivity. Keep the regular
  // search budget, and never apply a partial pair to an incompatible base.
  for (const hint of hints) {
    const compatible = available.filter(
      ({ options }) => (!hint.repeats || options.repeats) && (!hint.split || options.split)
    )
    for (const group of compatible.slice(0, 2)) {
      if (cancelled()) return
      const winner = await attempt(group, hint.repeats, hint.split, 'Blockcheck 2', scope)
        ?? (scope && !cancelled() ? await attempt(group, hint.repeats, hint.split, 'Blockcheck 2') : undefined)
      if (winner) return winner
    }
  }
  // Tune the failing group first without changing the other web profiles.
  // Keep the remaining budget for the combined search across templates.
  if (scope) for (const group of groups) {
    for (const pos of ['1,midsld', '2,sniext+1', '1,midsld-1']) {
      if (cancelled()) return
      if (group.options.split) {
        const winner = await attempt(group, undefined, pos, undefined, scope)
        if (winner) return winner
      }
    }
    if (group.options.repeats) for (const n of [4, 8]) {
      if (cancelled()) return
      const winner = await attempt(group, n, undefined, undefined, scope)
      if (winner) return winner
    }
  }
  // Even without a log, use values from a template that reached a missing site.
  // Change one field at a time and verify it on the stronger base before pairing.
  for (const group of groups) {
    const missing = bases.filter(
      (other) =>
        other !== group.base &&
        other.result.reachable?.some((url) => !group.base.result.reachable?.includes(url))
    )
    let triedRepeats = false
    let triedSplit = false
    for (const other of missing) {
      if (cancelled()) return
      const { originalRepeats, originalSplit } = zapret2TemplateOptions(other.text)
      const n = Number(originalRepeats)
      if (
        !triedRepeats &&
        group.options.repeats &&
        Number.isInteger(n) &&
        n >= 1 &&
        n <= 20 &&
        originalRepeats !== group.options.originalRepeats
      ) {
        triedRepeats = true
        const winner = await attempt(group, n, undefined, 'По результатам сайтов')
        if (winner) return winner
      }
      if (
        !triedSplit &&
        group.options.split &&
        validSplit(originalSplit) &&
        originalSplit !== group.options.originalSplit
      ) {
        triedSplit = true
        const winner = await attempt(group, undefined, originalSplit, 'По результатам сайтов')
        if (winner) return winner
      }
    }
  }
  for (const group of groups) {
    for (let i = 0; i < splits.length; i++) {
      if (cancelled()) return
      if (group.options.repeats && repeats[i]) {
        const winner = await attempt(group, repeats[i])
        if (winner) return winner
      }
      if (group.options.split) {
        const winner = await attempt(group, undefined, splits[i])
        if (winner) return winner
      }
    }
    group.singles.sort(rank)
  }

  // Cross the strongest independent settings, alternating bases to share the budget.
  const queues = groups.map((group) => {
    const ns = group.singles.flatMap((v) => (v.repeats ? [v.repeats] : []))
    const ps = group.singles.flatMap((v) => (v.split ? [v.split] : []))
    const pairs = ns.flatMap((n, i) => ps.map((pos, j) => ({ n, pos, cost: i + j })))
    pairs.sort((a, b) => a.cost - b.cost)
    const best = ns[0]
    const nearby = best
      ? [best - 1, best + 1]
          .filter((n) => n >= 1 && n <= 20)
          .map((n) => ({ n, pos: ps[0], cost: 0 }))
      : []
    return [...pairs.slice(0, 3), ...nearby, ...pairs.slice(3)]
  })
  for (let i = 0; i < Math.max(0, ...queues.map((q) => q.length)); i++) {
    for (const [index, group] of groups.entries()) {
      if (cancelled()) return
      const pair = queues[index][i]
      if (!pair) continue
      const winner = await attempt(group, pair.n, pair.pos)
      if (winner) return winner
    }
  }
  for (const v of candidates.sort(rank)) {
    if (cancelled() || checked.size >= MAX_CONFIRMATIONS) return
    if (checked.has(v.text)) continue
    const winner = await confirm(v)
    if (winner) return winner
  }
  return undefined
}
