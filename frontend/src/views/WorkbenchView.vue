<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <!-- Cross-module interaction panel -->
    <details class="cross-module-panel" open>
      <summary class="cm-header">跨模块数据流 · 安全审计 {{ crossState.length > 0 ? `(${crossState.length}项)` : '' }}</summary>
      <div class="cm-body">
        <div v-for="item in crossState" :key="item.key" class="cm-item" :class="item.severity">
          <span class="cm-label">{{ item.label }}</span>
          <span class="cm-value">{{ item.value }}</span>
          <span v-if="item.action" class="cm-action">
            <button class="link" type="button" @click="runCrossAction(item)">{{ item.action }}</button>
          </span>
        </div>
        <div v-if="!crossState.length" class="cm-empty">当前模块暂无跨模块数据流提示</div>
      </div>
    </details>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="submitQuery">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <colgroup>
        <col v-for="column in meta.fields" :key="`col-${column}`" class="data-col" />
        <col class="data-col status-col" />
        <col class="data-col action-col" />
      </colgroup>
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th class="action-head">可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column" :title="cellText(row[column])" class="cell-wrap">{{ row[column] ?? '—' }}</td>
          <td class="cell-wrap">{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row, $event)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length" class="empty-row">
          <td v-for="column in meta.fields" :key="`empty-${column}`" class="empty-cell"></td>
          <td class="empty-cell"></td>
          <td class="row-actions empty-cell">
            <span class="empty-state">暂无{{ meta.name }}数据，可先登记{{ meta.entity }}</span>
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="crossMessage" class="cross-info">{{ crossMessage }}</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import { ENTRIES_CHANGED_EVENT } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import {
  canPublishAfterApproval,
  checkProofingBeforeApproval,
  triggerArchiveAfterPublish,
  checkReferencedRetractions,
  updatePublishAfterRetract,
  verifyApprovalChain,
  getCrossModuleDashboard,
  syncArchiveCopiesFromDistribution,
  monthlyStatistics,
} from '@/domain/cross-module'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const crossMessage = ref('')
// 输入框里的草稿条件；只有点「查询」或重置后才会同步成已提交条件，
// 其他窗口写入数据触发的静默刷新始终沿用已提交条件，不会把草稿查询带出去。
const filters = ref<Record<string, string>>({})
const appliedFilters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
// 记录动作发生前落在哪个按钮上，刷新后把焦点还给当前列表里同一条记录的同一动作。
const restoreFocus = ref<{ id: number; action: string } | null>(null)
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])

interface CrossItem { key: string; label: string; value: string; severity: 'info' | 'warn' | 'error'; action?: string; actionArgs?: Record<string, unknown> }

const crossState = computed<CrossItem[]>(() => {
  const items: CrossItem[] = []
  const key = meta.key

  if (key === 'approval') {
    for (const row of rows.value) {
      const code = String(row['文稿编号'] ?? '')
      if (code) {
        const pf = checkProofingBeforeApproval(code)
        items.push({
          key: `proofing-${code}`,
          label: `校对→审签 (${code})`,
          value: pf.message,
          severity: pf.canApprove ? 'info' : 'warn',
          action: !pf.canApprove && pf.failed.length > 0 ? '查看校对失败详情' : undefined,
        })
      }
    }
  }

  if (key === 'publish') {
    for (const row of rows.value) {
      const code = String(row['公报编号'] ?? '')
      if (code) {
        const ap = canPublishAfterApproval(code)
        items.push({
          key: `approval-${code}`,
          label: `审签→发布 (${code})`,
          value: ap.reason,
          severity: ap.allowed ? 'info' : 'warn',
        })
      }
    }
  }

  if (key === 'retract') {
    for (const row of rows.value) {
      if (row.status === '已核准') {
        const pid = Number(row.id)
        items.push({
          key: `retract-publish-${pid}`,
          label: `撤回→发布 (ID:${pid})`,
          value: '撤回完成后将更新发布登记状态',
          severity: 'warn',
          action: '执行关联发布更新',
          actionArgs: { fn: 'updatePublishAfterRetract', id: pid },
        })
      }
    }
    if (rows.value.length === 0) {
      for (const row of rows.value) {
        items.push({
          key: `ref-check`,
          label: '引用撤回检查',
          value: '检查被引用公报是否已撤回',
          severity: 'info',
        })
        break
      }
    }
  }

  if (key === 'archive') {
    for (const row of rows.value) {
      items.push({
        key: `dist-archive-${row.id}`,
        label: `分发→归档`,
        value: '分发完成后关联归档保存份数',
        severity: 'info',
        action: '同步分发份数',
        actionArgs: { fn: 'syncArchiveCopiesFromDistribution' },
      })
      break
    }
  }

  if (key === 'format') {
    items.push({
      key: 'format-approval-link',
      label: '格式审查→审签',
      value: '格式审查不合格则禁止签发',
      severity: 'info',
    })
  }

  if (key === 'schedule') {
    for (const row of rows.value.filter(r => r.status === '已核准')) {
      items.push({
        key: `deadline-${row.id}`,
        label: `截稿日期`,
        value: `截稿日：${String(row['截稿日期'] ?? '-')}，检查文稿提交时限`,
        severity: 'info',
      })
      break
    }
  }

  if (key === 'handover') {
    items.push({
      key: 'handover-summary',
      label: '待处理汇总',
      value: '汇总所有待处理文稿、审签、校对与发布登记',
      severity: 'info',
    })
  }

  if (key === 'monthly') {
    for (const row of rows.value.filter(r => r.status === '已核准')) {
      const month = String(row['统计月份'] ?? '')
      if (month) {
        const stats = monthlyStatistics(month)
        items.push({
          key: `stats-${month}`,
          label: `统计：${month}`,
          value: `刊发${stats.publishCount}篇，退稿率${stats.rejectRate}%`,
          severity: 'info',
        })
      }
      break
    }
  }

  if (key === 'audit') {
    items.push({
      key: 'audit-format-link',
      label: '质量检查→格式审查',
      value: '质量检查结论影响格式审查规则的严格程度',
      severity: 'info',
    })
  }

  // Security audit for article
  if (key === 'article') {
    for (const row of rows.value.filter(r => r.status === '已核准')) {
      const code = String(row['公报编号'] ?? row['文稿标识'] ?? '')
      if (code) {
        const chain = verifyApprovalChain(code)
        items.push({
          key: `security-${code}`,
          label: `安全审核 (${code})`,
          value: chain.verified ? '审核链完整' : chain.missing.join('；'),
          severity: chain.verified ? 'info' : 'error',
        })
      }
    }
  }

  if (key === 'column') {
    items.push({
      key: 'column-article-link',
      label: '栏目→文稿',
      value: '栏目刊登类别决定文稿归类',
      severity: 'info',
    })
  }

  if (key === 'annex') {
    items.push({
      key: 'annex-format-link',
      label: '附件→格式审查',
      value: '附件形式决定格式审查的审查项目',
      severity: 'info',
    })
  }

  if (key === 'reference') {
    for (const row of rows.value.filter(r => r.status === '已核准')) {
      const code = String(row['引用文号'] ?? '')
      if (code) {
        const rr = checkReferencedRetractions(code)
        items.push({
          key: `ref-retract-${code}`,
          label: `引用→撤回 (${code})`,
          value: rr.message,
          severity: rr.needsCorrection ? 'error' : 'info',
        })
      }
    }
  }

  if (key === 'notice') {
    items.push({
      key: 'notice-flow-link',
      label: '通知→审签/校对',
      value: '编务通知下达后影响审签和校对流程',
      severity: 'info',
    })
  }

  return items
})

function runCrossAction(item: CrossItem) {
  crossMessage.value = ''
  try {
    const fn = String(item.actionArgs?.fn ?? '')
    if (fn === 'updatePublishAfterRetract') {
      const result = updatePublishAfterRetract(Number(item.actionArgs?.id))
      crossMessage.value = result.message
    } else if (fn === 'syncArchiveCopiesFromDistribution') {
      const result = syncArchiveCopiesFromDistribution()
      crossMessage.value = `同步了${result.updated}条分发份数`
    }
    void reload()
  } catch (error) {
    crossMessage.value = error instanceof Error ? error.message : '跨模块操作失败'
  }
}
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

function cellText(value: unknown): string {
  return value === null || value === undefined || value === '' ? '' : String(value)
}

function resetFilters() {
  filters.value = {}
  appliedFilters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    // 导出按当前已提交的查询条件，清单只含本次查询命中的记录。
    await downloadEntries(meta.key, appliedFilters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow, event: MouseEvent) {
  errorMessage.value = ''
  // 刷新前记住触发动作的按钮，成功后把焦点还给当前列表里同一篇稿的同一动作。
  const trigger = event.currentTarget as HTMLElement | null
  restoreFocus.value = trigger
    ? { id: Number(row.id), action }
    : null
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) {
      restoreFocus.value = null
      throw new Error(result.message)
    }
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

function applyRestoredFocus() {
  const target = restoreFocus.value
  restoreFocus.value = null
  if (!target) return
  const selector = `[data-testid="action-${target.id}-${target.action}"]`
  const button = document.querySelector<HTMLElement>(selector)
  // 记录还在当前列表里才归还焦点；空结果下没有旧行，焦点自然停在原处，不会误触。
  button?.focus()
}

let requestNumber = 0
// 只有显式点「查询」提交时才把草稿条件固化为已提交条件；
// 动作触发的刷新、跨窗口静默刷新都沿用已提交条件，避免未提交的草稿串进结果。
function submitQuery() {
  appliedFilters.value = { ...filters.value }
  void reload()
}

async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, appliedFilters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
    await nextTick()
    applyRestoredFocus()
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

// 其他窗口/标签页写入数据（登记、送审、校对提交等）后，本页按已提交条件静默刷新，
// 无需重新查询；输入框中尚未提交的草稿条件原样保留。
function handleExternalChange() {
  const current = ++requestNumber
  try {
    const payload = listEntries(meta.key, appliedFilters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch {
    // 静默失败，等下次交互重新加载
  }
}

onMounted(() => {
  void reload()
  window.addEventListener(ENTRIES_CHANGED_EVENT, handleExternalChange)
})

onUnmounted(() => {
  window.removeEventListener(ENTRIES_CHANGED_EVENT, handleExternalChange)
})
</script>
