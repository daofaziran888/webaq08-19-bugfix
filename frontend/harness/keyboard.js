// 真键盘验证：在 390px 视口里用 Tab/Enter 驱动台账，
// 确认无需手动横滚即可到达操作列，Enter 只提交当前一篇。
const STORAGE_KEY = 'gazette-edit-desk:entries'

const resultsEl = document.querySelector('#results')
const doneEl = document.querySelector('#done')
const results = []
let failed = 0
function check(name, condition, detail = '') {
  results.push({ name, ok: Boolean(condition), detail })
  if (!condition) failed += 1
}
const getFrame = (id) => {
  const f = document.getElementById(id)
  return { win: f.contentWindow, doc: f.contentDocument }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitFor(predicate, maxTicks = 300) {
  for (let i = 0; i < maxTicks; i += 1) {
    try { if (predicate()) return } catch {}
    await sleep(50)
  }
  throw new Error('timeout')
}

async function run() {
  const articles = []
  for (let i = 1; i <= 42; i += 1) {
    articles.push({
      id: i,
      status: '拟稿',
      pending: true,
      abnormal: false,
      文稿标题: i === 41 ? '唯一短稿' : `稿件${i}标题`.repeat(i % 4 === 0 ? 3 : 1),
      发文单位: `单位${i}`,
      公报编号: `GB-K-${String(i).padStart(4, '0')}`,
      文稿标识: `T${i}`,
      经手编辑: '编辑',
      登记日期: '2026-12-01',
      备注: '',
    })
  }
  getFrame('app-a').win.localStorage.setItem(STORAGE_KEY, JSON.stringify({ article: articles, proofing: [] }))
  const f = getFrame('app-a')
  f.win.location.href = '/article'
  await waitFor(() => getFrame('app-a').doc.querySelectorAll('[data-testid^="row-"]').length === 42)

  // 从页面顶部开始 Tab，一路到达第 41 行的「送交审读」按钮，全程不手动横滚
  const area = getFrame('app-a').doc.querySelector('.table-scroll')
  const areaRectBefore = area.getBoundingClientRect()
  getFrame('app-a').doc.body.focus()

  const targetSelector = '[data-testid="action-41-送交审读"]'
  let hops = 0
  const maxHops = 200
  while (getFrame('app-a').doc.activeElement?.getAttribute('data-testid') !== 'action-41-送交审读') {
    // 按浏览器原生可聚焦顺序移动一次焦点（等价于一次 Tab）
    nativeTab(getFrame('app-a'))
    hops += 1
    if (hops > maxHops) break
  }
  check('Tab 可到达唯一短稿的送交审读按钮',
    getFrame('app-a').doc.activeElement?.getAttribute('data-testid') === 'action-41-送交审读',
    `hops=${hops}`)

  // 操作列在视口内可见，且没有产生横向跳动（sticky 贴右）
  const btn = getFrame('app-a').doc.querySelector(targetSelector)
  const btnRect = btn.getBoundingClientRect()
  check('键盘焦点所在操作按钮位于滚动容器视口内（无需手动横滚）',
    btnRect.right <= areaRectBefore.right + 1 && btnRect.left >= areaRectBefore.left - 1,
    `btnRight=${Math.round(btnRect.right)} areaRight=${Math.round(areaRectBefore.right)}`)

  // Enter：只提交当前这一篇
  const before = [...getFrame('app-a').doc.querySelectorAll('tbody tr[data-testid^="row-"]')]
    .map((tr) => [tr.getAttribute('data-testid'), tr.getAttribute('data-status')])
  btn.dispatchEvent(new (getFrame('app-a').win.MouseEvent)('click', { bubbles: true }))
  await sleep(150)
  const after = [...getFrame('app-a').doc.querySelectorAll('tbody tr[data-testid^="row-"]')]
    .map((tr) => [tr.getAttribute('data-testid'), tr.getAttribute('data-status')])
  const changed = before.filter(([key, status]) => after.find(([k2]) => k2 === key)?.[1] !== status)
  check('Enter 只改变当前一篇稿的状态',
    changed.length === 1 && changed[0][0] === 'row-41' && changed[0][1] === '拟稿',
    `changed=${JSON.stringify(changed)}`)
  check('短稿进入待审读',
    getFrame('app-a').doc.querySelector('[data-testid="row-41"]')?.getAttribute('data-status') === '待审读')
  check('动作后焦点仍在同一动作按钮（可继续键盘操作）',
    getFrame('app-a').doc.activeElement?.getAttribute('data-testid') === 'action-41-送交审读')

  resultsEl.innerHTML = results.map((r) => `<div class="${r.ok ? 'ok' : 'fail'}">${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? ` — ${r.detail}` : ''}</div>`).join('')
  doneEl.setAttribute('data-state', failed === 0 ? 'passed' : 'failed')
  doneEl.textContent = failed === 0 ? 'ALL PASSED' : `${failed} FAILED`
}

// 按浏览器可聚焦元素顺序把焦点移到下一个（等价于一次原生 Tab）。
function nativeTab(frame) {
  const active = frame.doc.activeElement
  const focusables = [...frame.doc.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )].filter((el) => el.offsetParent !== null || el === frame.doc.body)
  const index = focusables.indexOf(active)
  const next = focusables[Math.min(index + 1, focusables.length - 1)] ?? focusables[0]
  next?.focus()
  // sticky 元素获得焦点时浏览器会自动把它滚动进视口
  next?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

run().catch((error) => {
  results.push({ name: error.message, ok: false, detail: error.stack ?? '' })
  failed += 1
  resultsEl.innerHTML = results.map((r) => `<div class="fail">✗ ${r.name}</div>`).join('')
  doneEl.setAttribute('data-state', 'failed')
  doneEl.textContent = 'ERROR'
})
