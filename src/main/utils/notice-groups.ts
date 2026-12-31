export function createNoticeGroups() {
  let sequence = 0
  const recent = new Map<NoticeComponent, { key: string; first: number; notice: ServiceNotice }>()
  return (component: NoticeComponent, key: string, title: string, time: number): ServiceNotice => {
    const prev = recent.get(component)
    if (prev && prev.key === key && time >= prev.first && time - prev.first < 60_000) {
      prev.notice = { ...prev.notice, time, count: prev.notice.count + 1 }
      return prev.notice
    }
    const notice = { component, title, time, count: 1, id: ++sequence }
    recent.set(component, { key, first: time, notice })
    return notice
  }
}
