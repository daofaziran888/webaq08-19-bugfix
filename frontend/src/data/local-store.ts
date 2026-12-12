import { SEED_ROWS } from './seed'
import type { EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
const STORAGE_KEY = 'gazette-edit-desk:entries'
// 其他标签页写入数据后派发的自定义事件，打开中的台账据此静默刷新。
export const ENTRIES_CHANGED_EVENT = 'gazette:entries-changed'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function readStorage(): Record<string, EntryRow[]> {
  const fallback = clone(SEED_ROWS)
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
    return { ...fallback, ...parsed }
  } catch {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
}

let cache: Record<string, EntryRow[]> | null = null
let storageSubscribed = false

// 监听其他窗口/标签页的写入：清空本页缓存，下次读取即拿到最新数据，
// 同时广播事件让已挂载的列表按当前已提交条件静默重查。
function subscribeStorage(): void {
  if (storageSubscribed || typeof window === 'undefined' || !window.addEventListener) {
    return
  }
  storageSubscribed = true
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key && event.key !== STORAGE_KEY) {
      return
    }
    cache = null
    window.dispatchEvent(new CustomEvent(ENTRIES_CHANGED_EVENT))
  })
}

export function allRows(): Record<string, EntryRow[]> {
  subscribeStorage()
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

export function listRows(key: string): EntryRow[] {
  return allRows()[key] ?? []
}

export function saveRows(key: string, rows: EntryRow[]): void {
  const next = { ...allRows(), [key]: rows }
  cache = next
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }
}

export function resetRows(key: string): EntryRow[] {
  const rows = clone(SEED_ROWS[key] ?? [])
  saveRows(key, rows)
  return rows
}

export function storageKey(): string {
  return STORAGE_KEY
}
