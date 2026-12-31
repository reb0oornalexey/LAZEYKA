type Draft = { donors?:boolean; text: string; pollMode?: 'one' | 'many'; options?: string[]; days?: 1 | 3 | 7 }
const keys = { announcement: 'lz-announce-draft', poll: 'lz-poll-draft' }

export function readDraft(kind: keyof typeof keys): Draft | null {
  try {
    let draft = JSON.parse(localStorage.getItem(keys[kind]) || 'null')
    if (kind === 'poll' && !draft)
      draft = JSON.parse(localStorage.getItem(keys.announcement) || 'null')
    if (typeof draft?.text !== 'string') return null
    if (!['one', 'many'].includes(draft.pollMode))
      return kind === 'announcement' ? { text: draft.text, donors:draft.donors===true } : null
    if (kind === 'announcement') return null
    if (
      !Array.isArray(draft.options) ||
      draft.options.length < 2 ||
      draft.options.length > 8 ||
      !draft.options.every((s: unknown) => typeof s === 'string')
    )
      return null
    return draft
  } catch {
    return null
  }
}

export function saveDraft(kind: keyof typeof keys, draft: Draft | null) {
  try {
    // Переносим старый общий черновик до первого изменения объявления.
    const previous = localStorage.getItem(keys.announcement)
    if (previous && readDraft('announcement') === null) {
      if (kind === 'announcement' && !localStorage.getItem(keys.poll) && readDraft('poll'))
        localStorage.setItem(keys.poll, previous)
      localStorage.removeItem(keys.announcement)
    }
    if (draft) localStorage.setItem(keys[kind], JSON.stringify(draft))
    else localStorage.removeItem(keys[kind])
  } catch {
    /* Хранилище недоступно. Форма остаётся доступной в памяти. */
  }
}
