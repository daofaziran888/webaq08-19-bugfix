import { describe, it, expect, beforeEach, afterEach } from 'vitest'

import { saveRows, listRows, ENTRIES_CHANGED_EVENT } from '@/data/local-store'
import { checkProofingForArticle } from './article'
import { runAction, listEntries } from '@/api/local-service'
import type { EntryRow } from '@/data/types'

function articleRow(id: number, code: string, status = '拟稿'): EntryRow {
  return {
    id,
    status,
    pending: status !== '已核准',
    abnormal: false,
    '文稿标题': `短稿-${id}`,
    '发文单位': '测试单位',
    '公报编号': code,
    '文稿标识': code,
    '经手编辑': '编辑甲',
    '登记日期': '2026-12-01',
    '备注': '',
  }
}

function proofingRow(id: number, code: string, status: string, opinion: string): EntryRow {
  return {
    id,
    status,
    pending: status !== '已核准',
    abnormal: false,
    '文稿编号': code,
    '校对人': '校对员乙',
    '校对意见': opinion,
    '校对标识': `PRF-${id}`,
    '经手编辑': '编辑甲',
    '登记日期': '2026-12-02',
    '备注': '',
  }
}

describe('article 核准前的校对门禁', () => {
  beforeEach(() => {
    saveRows('article', [articleRow(1, 'GB-T-001', '待审读')])
  })

  it('没有任何校对记录时禁止核准', () => {
    saveRows('proofing', [])
    const gate = checkProofingForArticle('GB-T-001')
    expect(gate.canApprove).toBe(false)

    const result = runAction('article', 1, '核准文稿')
    expect(result.ok).toBe(false)
    // 被拒绝后文稿保持待审读
    expect(listRows('article')[0].status).toBe('待审读')
  })

  it('校对员只留草稿（拟稿/待审读）未提交时禁止核准', () => {
    saveRows('proofing', [
      proofingRow(1, 'GB-T-001', '拟稿', '草稿：暂未完成'),
      proofingRow(2, 'GB-T-001', '待审读', '待提交'),
    ])
    const gate = checkProofingForArticle('GB-T-001')
    expect(gate.canApprove).toBe(false)

    const result = runAction('article', 1, '核准文稿')
    expect(result.ok).toBe(false)
    expect(listRows('article')[0].status).toBe('待审读')
  })

  it('已提交的校对意见为退稿/不通过时禁止核准', () => {
    saveRows('proofing', [proofingRow(1, 'GB-T-001', '已核准', '存在不通过项，退稿处理')])
    const gate = checkProofingForArticle('GB-T-001')
    expect(gate.canApprove).toBe(false)

    const result = runAction('article', 1, '核准文稿')
    expect(result.ok).toBe(false)
    expect(listRows('article')[0].status).toBe('待审读')
  })

  it('校对台提交通过意见后才允许核准', () => {
    saveRows('proofing', [proofingRow(1, 'GB-T-001', '已核准', '格式规范，内容无误，通过')])
    const gate = checkProofingForArticle('GB-T-001')
    expect(gate.canApprove).toBe(true)

    const result = runAction('article', 1, '核准文稿')
    expect(result.ok).toBe(true)
    expect(listRows('article')[0].status).toBe('已核准')
  })

  it('送交审读不受门禁影响，且只改变目标这一篇稿', () => {
    saveRows('article', [articleRow(1, 'GB-T-001', '拟稿'), articleRow(2, 'GB-T-002', '拟稿')])
    saveRows('proofing', [])
    const result = runAction('article', 1, '送交审读')
    expect(result.ok).toBe(true)
    const rows = listRows('article')
    expect(rows.find((r) => Number(r.id) === 1)?.status).toBe('待审读')
    expect(rows.find((r) => Number(r.id) === 2)?.status).toBe('拟稿')
  })
})

describe('跨窗口数据同步', () => {
  const listeners: Record<string, EventListener[]> = {}
  const storageMap = new Map<string, string>()
  let originalWindow: unknown

  beforeEach(() => {
    listeners.storage = []
    storageMap.clear()
    originalWindow = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (key: string) => storageMap.get(key) ?? null,
        setItem: (key: string, value: string) => void storageMap.set(key, value),
      },
      addEventListener: (name: string, fn: EventListener) => {
        ;(listeners[name] ??= []).push(fn)
      },
      removeEventListener: () => undefined,
      dispatchEvent: (event: Event) => {
        const name = event.type
        ;(listeners[name] ?? []).forEach((fn) => fn(event))
        return true
      },
      CustomEvent: class CustomEventPolyfill {
        type: string
        constructor(type: string) {
          this.type = type
        }
      },
    }
  })

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window
    } else {
      ;(globalThis as { window?: unknown }).window = originalWindow
    }
  })

  it('其他窗口写入后清空缓存并广播变更事件，本页下次读取拿到新数据', () => {
    // 首次读取建立缓存
    expect(listEntries('article').total).toBeGreaterThan(0)

    let notified = 0
    window.addEventListener(ENTRIES_CHANGED_EVENT, () => {
      notified += 1
    })

    const incoming = [articleRow(99, 'GB-EXT-099', '待审读')]
    // 模拟另一个窗口直接写入 localStorage 后派发 storage 事件
    storageMap.set(
      'gazette-edit-desk:entries',
      JSON.stringify({ ...{ article: incoming } }),
    )
    const storageEvent = new Event('storage')
    ;(storageEvent as StorageEvent & { key?: string }).key = 'gazette-edit-desk:entries'
    listeners.storage.forEach((fn) => fn(storageEvent))

    expect(notified).toBe(1)
    // 缓存已失效，读到的是外部窗口写入的最新数据
    expect(listRows('article').map((r) => Number(r.id))).toEqual([99])
  })
})
