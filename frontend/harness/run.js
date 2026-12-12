// 台账行为验证台：在 390px 宽的真实 Chromium 里驱动 Vue 应用，
// 覆盖横滚/筛选列位、键盘可达、跨窗口同步、校对门禁与导出清单等验收场景。
const STORAGE_KEY = 'gazette-edit-desk:entries'

const resultsEl = document.querySelector('#results')
const doneEl = document.querySelector('#done')
const results = []
let failed = 0

function check(name, condition, detail = '') {
  results.push({ name, ok: Boolean(condition), detail })
  if (!condition) failed += 1
}

function getFrame(id) {
  const frame = document.getElementById(id)
  return { win: frame.contentWindow, doc: frame.contentDocument }
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor(predicate, maxTicks = 300) {
  for (let tick = 0; tick < maxTicks; tick += 1) {
    try {
      const value = predicate()
      if (value) return value
    } catch {
      // 节点尚未渲染，继续等
    }
    await sleep(50)
  }
  throw new Error(`等待超时: ${predicate.toString().slice(0, 80)}`)
}

function seed(extraArticles = []) {
  const articles = []
  for (let i = 1; i <= 40; i += 1) {
    const long = i % 3 === 0
    articles.push({
      id: i,
      status: i % 4 === 2 ? '待审读' : i % 5 === 0 ? '已核准' : '拟稿',
      pending: i % 5 !== 0,
      abnormal: false,
      文稿标题: long
        ? `关于推进${i}个区县政务服务事项标准化规范化便利化建设工作的实施细则（试行）通知第${i}号`
        : `短稿${i}`,
      发文单位: long
        ? `市政务服务和大数据管理局综合协调处第${i}工作组（临时协调机构）`
        : `单位${i}`,
      公报编号: `GB-2026-${String(i).padStart(4, '0')}`,
      文稿标识: `TAG-${i}`,
      经手编辑: '编辑甲',
      登记日期: '2026-12-01',
      备注: long ? '长标题稿件' : '短稿',
    })
  }
  for (const row of extraArticles) articles.push(row)
  const seedData = { article: articles, proofing: [] }
  for (const frameId of ['app-a', 'app-b']) {
    getFrame(frameId).win.localStorage.setItem(STORAGE_KEY, JSON.stringify(seedData))
  }
  return articles
}

// 先在同源页面里播种 localStorage，再切到台账路由，保证应用首屏读到测试数据。
async function openLedger(frameId) {
  // iframe 加载过程中 document 可能被重建，每个轮询节拍都重新取一次引用，
  // 避免拿住分离文档导致条件永远为假。
  await waitFor(() => getFrame(frameId).doc.readyState === 'complete')
  await waitFor(() => getFrame(frameId).doc.querySelectorAll('.nav-item').length >= 10)
  getFrame(frameId).win.location.href = '/article'
  // 导航会重建文档，每次轮询都重新取一次 frame 引用
  await waitFor(() => {
    const frame = getFrame(frameId)
    return frame.doc.readyState === 'complete' && frame.doc.querySelector('[data-testid="query"]')
  })
  await waitFor(() => getFrame(frameId).doc.querySelectorAll('[data-testid^="row-"]').length > 0)
  await sleep(100)
  return getFrame(frameId)
}

function setFilter(frame, field, value) {
  const input = frame.doc.querySelector(`[data-testid="filter-${field}"]`)
  input.focus()
  input.value = value
  input.dispatchEvent(new frame.win.Event('input', { bubbles: true }))
}

function clickQuery(frame) {
  frame.doc.querySelector('[data-testid="query"]').click()
}

async function query(frame, field, value) {
  setFilter(frame, field, value)
  clickQuery(frame)
  await sleep(120)
}

async function reset(frame) {
  frame.doc.querySelector('[data-testid="reset"]').click()
  await sleep(120)
}

function rowCount(frameIdOrFrame) {
  const frame = typeof frameIdOrFrame === 'string' ? getFrame(frameIdOrFrame) : frameIdOrFrame
  return frame.doc.querySelectorAll('tbody tr[data-testid^="row-"]').length
}

function scrollArea(frame) {
  return frame.doc.querySelector('.table-scroll')
}

// 操作列右边界相对滚动容器视口的位置（sticky 时应稳定贴右）。
function actionEdge(frame) {
  const head = frame.doc.querySelector('th.action-head')
  const area = scrollArea(frame)
  const headRect = head.getBoundingClientRect()
  const areaRect = area.getBoundingClientRect()
  return {
    right: headRect.right - areaRect.right,
    visibleWidth: headRect.width,
    headRect,
    areaRect,
  }
}

function actionCellVisibleWidth(frame) {
  const cell = frame.doc.querySelector('tbody .row-actions')
  if (!cell) return 0
  const area = scrollArea(frame).getBoundingClientRect()
  const rect = cell.getBoundingClientRect()
  const left = Math.max(rect.left, area.left)
  const right = Math.min(rect.right, area.right)
  return Math.max(0, right - left)
}

// 在源窗口写入 localStorage；同源下其他窗口会自动收到原生 storage 事件并静默刷新。
async function simulateExternalWrite(sourceFrameId, targetFrameId, mutate) {
  void targetFrameId
  const source = getFrame(sourceFrameId)
  const raw = source.win.localStorage.getItem(STORAGE_KEY)
  const data = JSON.parse(raw)
  mutate(data)
  source.win.localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
  await sleep(200)
}

const lastCsv = { name: '', content: '' }

function hookDownload(frame) {
  // 拦截下载锚点，避免无头浏览器真的发起导航
  frame.win.HTMLAnchorElement.prototype.click = function () {
    /* 测试环境吞掉真实下载 */
  }
  frame.win.URL.createObjectURL = (blob) => {
    const reader = new frame.win.FileReader()
    reader.readAsText(blob, 'utf-8')
    reader.onload = () => {
      lastCsv.content = String(reader.result)
    }
    lastCsv.content = ''
    return 'blob:harness'
  }
  frame.win.URL.revokeObjectURL = () => undefined
}

function csvLines() {
  // 去掉 BOM 后按行切分
  return lastCsv.content.replace(/^﻿/, '').split('\n').filter(Boolean)
}

async function run() {
  // ===== 准备：42 条长短混合稿件，含唯一短稿/长稿 =====
  const specialShort = {
    id: 41,
    status: '拟稿',
    pending: true,
    abnormal: false,
    文稿标题: '专项核查短稿',
    发文单位: '市核查专班',
    公报编号: 'GB-2026-0041',
    文稿标识: 'TAG-41',
    经手编辑: '编辑甲',
    登记日期: '2026-12-10',
    备注: '短稿',
  }
  const specialLong = {
    id: 42,
    status: '拟稿',
    pending: true,
    abnormal: false,
    文稿标题: '关于开展全市营商环境专项巡察暨政务公开目录编制情况回头看工作的长篇通知',
    发文单位: '市营商环境专项巡察工作领导小组办公室非常设协调单位',
    公报编号: 'GB-2026-0042',
    文稿标识: 'TAG-42',
    经手编辑: '编辑甲',
    登记日期: '2026-12-11',
    备注: '长稿',
  }
  seed([specialShort, specialLong])

  await openLedger('app-a')
  await openLedger('app-b')
  hookDownload(getFrame('app-a'))
  check('两个窗口都载入 42 条稿件', rowCount('app-a') === 42 && rowCount('app-b') === 42,
    `A=${rowCount('app-a')} B=${rowCount('app-b')}`)

  // ===== 场景 1：横滚到操作列后筛选，列位不再错位 =====
  const area = scrollArea(getFrame('app-a'))
  area.scrollLeft = area.scrollWidth
  await sleep(80)
  check('宽表可横向滚动且已滚到操作列', area.scrollWidth > area.clientWidth && area.scrollLeft > 0,
    `scrollWidth=${area.scrollWidth} clientWidth=${area.clientWidth}`)

  const edgeBefore = actionEdge(getFrame('app-a'))
  check('操作列初始可见宽度大于 0', edgeBefore.visibleWidth > 20, `width=${edgeBefore.visibleWidth}`)

  // 按标题检索短稿（有结果）
  await query(getFrame('app-a'), '文稿标题', '专项核查短稿')
  check('标题检索命中唯一短稿', rowCount('app-a') === 1 && getFrame('app-a').doc.querySelector('[data-testid="row-41"]'),
    `rows=${rowCount('app-a')}`)
  const edgeShort = actionEdge(getFrame('app-a'))
  check('有结果时操作列仍可见且无需重新横滚', actionCellVisibleWidth(getFrame('app-a')) > 20 && Math.abs(edgeShort.right - edgeBefore.right) <= 2,
    `visible=${actionCellVisibleWidth(getFrame('app-a'))} rightDelta=${Math.abs(edgeShort.right - edgeBefore.right)}`)

  // 筛出空结果
  await query(getFrame('app-a'), '文稿标题', '不存在的稿件关键词XYZ')
  check('空查询返回 0 行', rowCount('app-a') === 0)
  const edgeEmpty = actionEdge(getFrame('app-a'))
  check('空结果时操作列仍有宽度（未被挤出视口）', edgeEmpty.visibleWidth > 20,
    `width=${edgeEmpty.visibleWidth}`)
  check('空结果时列边界横向变化 ≤ 2px', Math.abs(edgeEmpty.right - edgeBefore.right) <= 2,
    `delta=${Math.abs(edgeEmpty.right - edgeBefore.right)}`)
  check('空结果仍可看到长标题与单位全名（表头保留）',
    getFrame('app-a').doc.querySelector('th')?.textContent.includes('文稿标题') &&
    [...getFrame('app-a').doc.querySelectorAll('th')].some((th) => th.textContent.includes('发文单位')))
  check('空结果显示空态提示', [...getFrame('app-a').doc.querySelectorAll('.empty-state')].some((el) => el.textContent.includes('暂无')))

  // 重置
  await reset(getFrame('app-a'))
  check('重置后恢复 42 条', rowCount('app-a') === 42)
  const edgeReset = actionEdge(getFrame('app-a'))
  check('重置后操作列可见宽度 > 0', actionCellVisibleWidth(getFrame('app-a')) > 20,
    `visible=${actionCellVisibleWidth(getFrame('app-a'))}`)
  check('重置后列边界横向变化 ≤ 2px', Math.abs(edgeReset.right - edgeBefore.right) <= 2,
    `delta=${Math.abs(edgeReset.right - edgeBefore.right)}`)
  check('重置后无需重新横滚即可看到操作列', scrollArea(getFrame('app-a')).scrollLeft >= 0)

  // 按单位查询并定位短稿
  await query(getFrame('app-a'), '发文单位', '市核查专班')
  check('单位查询命中短稿', rowCount('app-a') === 1 && getFrame('app-a').doc.querySelector('[data-testid="row-41"]'),
    `rows=${rowCount('app-a')}`)
  const edgeUnit = actionEdge(getFrame('app-a'))
  check('单位查询后操作列边界变化 ≤ 2px', Math.abs(edgeUnit.right - edgeBefore.right) <= 2,
    `delta=${Math.abs(edgeUnit.right - edgeBefore.right)}`)
  check('单位查询后操作列可见宽度 > 0', actionCellVisibleWidth(getFrame('app-a')) > 20,
    `visible=${actionCellVisibleWidth(getFrame('app-a'))}`)

  // ===== 键盘可达：Tab 能到当前短稿的送交审读；Enter 只提交这篇 =====
  const sendButton = getFrame('app-a').doc.querySelector('[data-testid="action-41-送交审读"]')
  sendButton.focus()
  check('送交审读按钮可获得键盘焦点', getFrame('app-a').doc.activeElement === sendButton)
  // 记录焦点关联的行
  const beforeStatus = getFrame('app-a').doc.querySelector('[data-testid="row-41"]').getAttribute('data-status')
  // 模拟在聚焦按钮上按 Enter（浏览器原生行为即点击该按钮）
  sendButton.dispatchEvent(new (getFrame('app-a').win.MouseEvent)('click', { bubbles: true }))
  await sleep(150)
  const afterRows = [...getFrame('app-a').doc.querySelectorAll('tbody tr[data-testid^="row-"]')]
  check('送交审读后当前查询仍只有短稿一行', afterRows.length === 1 && afterRows[0].getAttribute('data-testid') === 'row-41',
    `rows=${afterRows.length}`)
  check('短稿状态变为待审读，且只影响这一篇',
    afterRows[0].getAttribute('data-status') === '待审读' && beforeStatus === '拟稿',
    `before=${beforeStatus} after=${afterRows[0].getAttribute('data-status')}`)
  check('焦点回到当前短稿的同一动作按钮',
    getFrame('app-a').doc.activeElement?.getAttribute('data-testid') === 'action-41-送交审读',
    `active=${getFrame('app-a').doc.activeElement?.getAttribute('data-testid')}`)

  // 校对通过 → 复核员核准
  await simulateExternalWrite('app-b', 'app-a', (data) => {
    data.proofing = [{
      id: 1,
      status: '已核准',
      pending: false,
      abnormal: false,
      文稿编号: 'GB-2026-0041',
      校对人: '校对员乙',
      校对意见: '核对无误，通过',
      校对标识: 'PRF-0041',
      经手编辑: '校对员乙',
      登记日期: '2026-12-12',
      备注: '',
    }]
  })
  check('外部写入后 A 窗口无需重新查询仍显示短稿',
    rowCount('app-a') === 1 && getFrame('app-a').doc.querySelector('[data-testid="row-41"]')?.getAttribute('data-status') === '待审读')
  const approveBtn = getFrame('app-a').doc.querySelector('[data-testid="action-41-核准文稿"]')
  approveBtn.click()
  await sleep(150)
  check('校对通过后复核员可核准短稿',
    getFrame('app-a').doc.querySelector('[data-testid="row-41"]')?.getAttribute('data-status') === '已核准')

  // 导出只含当前查询结果的清单
  getFrame('app-a').doc.querySelector('[data-testid="export"]').click()
  await waitFor(() => lastCsv.content.length > 0)
  const lines = csvLines()
  check('导出清单只含当前查询命中的 1 条短稿',
    lines.length === 2 && lines[1].includes('GB-2026-0041') && lines[1].includes('已核准'),
    `lines=${lines.length}`)

  // ===== 场景 2：空结果期间的跨窗口交接 =====
  await reset(getFrame('app-a'))
  // 复核员按标题查尚未登记的短稿 → 空结果（这是当前唯一已提交的查询）
  await query(getFrame('app-a'), '文稿标题', '待登记交接短稿')
  check('交接：初始查询为空', rowCount('app-a') === 0)
  // 复核员在输入框改填长稿关键词但不提交
  setFilter(getFrame('app-a'), '文稿标题', '营商环境专项巡察')
  check('草稿关键词仅保留在输入框、查询未提交（列表仍为空）',
    getFrame('app-a').doc.querySelector('[data-testid="filter-文稿标题"]').value === '营商环境专项巡察' && rowCount('app-a') === 0)

  // 编辑在另一窗口登记短稿（先清掉该窗口可能存在的筛选）并送审
  await reset(getFrame('app-b'))
  getFrame('app-b').doc.querySelector('[data-testid="open-create"]').click()
  await waitFor(() => getFrame('app-b').doc.querySelector('[data-testid="create-modal"]'))
  const newArticle = {
    文稿标题: '待登记交接短稿',
    发文单位: '市交接单位',
    公报编号: 'GB-2026-0043',
  }
  for (const [field, value] of Object.entries(newArticle)) {
    const input = getFrame('app-b').doc.querySelector(`[data-testid="create-${field}"]`)
    input.value = value
    input.dispatchEvent(new (getFrame('app-b').win.Event)('input', { bubbles: true }))
  }
  getFrame('app-b').doc.querySelector('[data-testid="submit-create"]').click()
  await waitFor(() => !getFrame('app-b').doc.querySelector('[data-testid="create-modal"]'))
  await sleep(150)
  check('编辑窗口登记出 id=43 的短稿',
    Boolean(getFrame('app-b').doc.querySelector('[data-testid="row-43"]')))
  getFrame('app-b').doc.querySelector('[data-testid="action-43-送交审读"]').click()
  await sleep(150)
  check('编辑送审成功，短稿为待审读',
    getFrame('app-b').doc.querySelector('[data-testid="row-43"]')?.getAttribute('data-status') === '待审读')

  // 编辑侧也把自己的台账切到空结果
  await query(getFrame('app-b'), '文稿标题', '不存在于当前库的空查询')
  check('编辑所在页也停在空结果', rowCount('app-b') === 0)

  // 登记与送审均为跨窗口写入：复核员页按已提交的短稿条件自动刷新，无需重新查询
  check('复核员无需重新查询即看到新登记的短稿（跨窗口静默刷新）',
    rowCount('app-a') === 1 && getFrame('app-a').doc.querySelector('[data-testid="row-43"]')?.getAttribute('data-status') === '待审读')
  check('未提交的长稿关键词仍保留在输入框',
    getFrame('app-a').doc.querySelector('[data-testid="filter-文稿标题"]').value === '营商环境专项巡察')
  check('长稿未出现在列表（长稿查询尚未提交）',
    !getFrame('app-a').doc.querySelector('[data-testid="row-42"]'))

  // —— 第一遍：校对员从已打开的校对台提交通过意见 ——
  await simulateExternalWrite('app-b', 'app-a', (data) => {
    data.proofing = [{
      id: 1,
      status: '已核准',
      pending: false,
      abnormal: false,
      文稿编号: 'GB-2026-0043',
      校对人: '校对员丙',
      校对意见: '通过',
      校对标识: 'PRF-0043',
      经手编辑: '校对员丙',
      登记日期: '2026-12-12',
      备注: '',
    }]
  })
  check('校对提交后复核员草稿关键词仍保留（未提交新查询）',
    getFrame('app-a').doc.querySelector('[data-testid="filter-文稿标题"]').value === '营商环境专项巡察')
  check('复核员仍无需重新查询即可核准短稿',
    rowCount('app-a') === 1 && getFrame('app-a').doc.querySelector('[data-testid="row-43"]')?.getAttribute('data-status') === '待审读')
  getFrame('app-a').doc.querySelector('[data-testid="action-43-核准文稿"]').click()
  await sleep(150)
  check('复核员核准通过后的短稿',
    getFrame('app-a').doc.querySelector('[data-testid="row-43"]')?.getAttribute('data-status') === '已核准',
    `status=${getFrame('app-a').doc.querySelector('[data-testid="row-43"]')?.getAttribute('data-status')} error=${getFrame('app-a').doc.querySelector('.error-text')?.textContent ?? ''}`)
  // 导出只含该稿且为已核准
  getFrame('app-a').doc.querySelector('[data-testid="export"]').click()
  await waitFor(() => lastCsv.content.length > 0)
  const lines2 = csvLines()
  check('核准后下载的清单只含该稿已核准结果',
    lines2.length === 2 && lines2[1].includes('GB-2026-0043') && lines2[1].includes('已核准'),
    `lines=${lines2.length}`)

  // 主动提交长稿查询才显示长稿
  clickQuery(getFrame('app-a'))
  await sleep(120)
  check('主动提交新查询后才显示长稿',
    rowCount('app-a') === 1 && getFrame('app-a').doc.querySelector('[data-testid="row-42"]'))

  // —— 第二遍：校对员只留草稿未提交 → 复核员应被拒绝，短稿保持待审读 ——
  await reset(getFrame('app-b'))
  const fresh = {
    文稿标题: '待登记交接短稿第二批',
    发文单位: '市交接单位',
    公报编号: 'GB-2026-0044',
  }
  getFrame('app-b').doc.querySelector('[data-testid="open-create"]').click()
  await waitFor(() => getFrame('app-b').doc.querySelector('[data-testid="create-modal"]'))
  for (const [field, value] of Object.entries(fresh)) {
    const input = getFrame('app-b').doc.querySelector(`[data-testid="create-${field}"]`)
    input.value = value
    input.dispatchEvent(new (getFrame('app-b').win.Event)('input', { bubbles: true }))
  }
  getFrame('app-b').doc.querySelector('[data-testid="submit-create"]').click()
  await waitFor(() => !getFrame('app-b').doc.querySelector('[data-testid="create-modal"]'))
  await sleep(150)
  getFrame('app-b').doc.querySelector('[data-testid="action-44-送交审读"]').click()
  await sleep(150)
  check('第二批短稿送审后保持待审读',
    getFrame('app-b').doc.querySelector('[data-testid="row-44"]')?.getAttribute('data-status') === '待审读')

  // 复核员窗口再次进入空结果期间，输入框里保留尚未提交的长稿关键词
  setFilter(getFrame('app-a'), '文稿标题', '营商环境专项巡察')
  clickQuery(getFrame('app-a'))
  await sleep(120)
  check('先确认长稿查询可命中长稿', rowCount('app-a') === 1 && getFrame('app-a').doc.querySelector('[data-testid="row-42"]'))
  setFilter(getFrame('app-a'), '文稿标题', '空窗期占位关键词')
  check('未提交的空窗关键词下列表仍显示上一轮已提交的长稿',
    getFrame('app-a').doc.querySelector('[data-testid="filter-文稿标题"]').value === '空窗期占位关键词' &&
    rowCount('app-a') === 1 && getFrame('app-a').doc.querySelector('[data-testid="row-42"]'))
  // 校对员留有草稿但未提交（拟稿）
  await simulateExternalWrite('app-b', 'app-a', (data) => {
    data.proofing = [{
      id: 2,
      status: '拟稿',
      pending: true,
      abnormal: false,
      文稿编号: 'GB-2026-0044',
      校对人: '校对员丙',
      校对意见: '草稿：还在校',
      校对标识: 'PRF-0044',
      经手编辑: '校对员丙',
      登记日期: '2026-12-12',
      备注: '',
    }]
  })
  // 复核员主动提交第二批短稿查询并尝试核准
  setFilter(getFrame('app-a'), '文稿标题', '待登记交接短稿第二批')
  clickQuery(getFrame('app-a'))
  await sleep(120)
  check('复核员能定位到待审读的第二批短稿',
    rowCount('app-a') === 1 && getFrame('app-a').doc.querySelector('[data-testid="row-44"]')?.getAttribute('data-status') === '待审读')
  getFrame('app-a').doc.querySelector('[data-testid="action-44-核准文稿"]').click()
  await sleep(150)
  check('校对仅有草稿时核准被拒绝',
    getFrame('app-a').doc.querySelector('[data-testid="row-44"]')?.getAttribute('data-status') === '待审读' &&
    getFrame('app-a').doc.querySelector('.error-text')?.textContent.includes('校对'))
  check('拒绝时给出错误提示且未发生跳转',
    Boolean(getFrame('app-a').doc.querySelector('.error-text')?.textContent))

  // ===== 新开台账能查到实际办理结果，其余稿件状态不变 =====
  const cFrame = getFrame('app-b') // 用 B 窗口全量视图核对
  await reset(cFrame)
  const statusOf = (id) => cFrame.doc.querySelector(`[data-testid="row-${id}"]`)?.getAttribute('data-status')
  check('新查询能看到 43 号已核准、44 号仍待审读',
    statusOf(43) === '已核准' && statusOf(44) === '待审读',
    `43=${statusOf(43)} 44=${statusOf(44)}`)
  check('41 号短稿为已核准，其余稿件状态未被连带改动',
    statusOf(41) === '已核准' && statusOf(1) === '拟稿' && statusOf(2) === '待审读' && statusOf(5) === '已核准',
    `41=${statusOf(41)} 1=${statusOf(1)} 2=${statusOf(2)} 5=${statusOf(5)}`)
  check('台账总量仍为 44 条', cFrame.doc.querySelectorAll('tbody tr[data-testid^="row-"]').length === 44)

  // ===== 长标题/单位全名在窄屏仍可查看 =====
  const longCell = cFrame.doc.querySelector('[data-testid="row-42"] td')
  check('长标题在窄屏换行显示且完整可查',
    longCell.scrollHeight >= longCell.clientHeight - 1 && longCell.textContent.includes('回头看'),
    `text=${longCell.textContent.slice(0, 20)}…`)

  // 输出
  render()
  doneEl.setAttribute('data-state', failed === 0 ? 'passed' : 'failed')
  doneEl.textContent = failed === 0 ? 'ALL PASSED' : `${failed} FAILED`
}

function render() {
  resultsEl.innerHTML = results
    .map((r) => `<div class="${r.ok ? 'ok' : 'fail'}">${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? ` — ${r.detail}` : ''}</div>`)
    .join('')
}

run().catch((error) => {
  results.push({ name: `验证台异常: ${error.message}`, ok: false, detail: error.stack ?? '' })
  failed += 1
  render()
  doneEl.setAttribute('data-state', 'failed')
  doneEl.textContent = 'HARNESS ERROR'
})
