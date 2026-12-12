// 通过 CDP 跑指定验证台页面（默认主验证台），轮询 #done 后取回断言结果。
const PAGE = process.argv[2] ?? 'harness'
const APP_PORT = process.env.APP_PORT ?? '5174'
const PAGE_URL = PAGE === 'harness' ? 'harness/' : `harness/${PAGE}.html`
const BASE_DEBUG = 'http://127.0.0.1:9222'

async function getTarget() {
  const res = await fetch(`${BASE_DEBUG}/json/new?http://127.0.0.1:${APP_PORT}/${PAGE_URL}`, { method: 'PUT' })
  if (!res.ok) throw new Error(`新建标签页失败: ${res.status}`)
  return res.json()
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl)
  let id = 0
  const pending = new Map()
  const ready = new Promise((resolve) => ws.addEventListener('open', () => resolve()))
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message))
      else resolve(msg.result)
    }
  })
  return {
    ready,
    send(method, params = {}) {
      const callId = ++id
      const promise = new Promise((resolve, reject) => pending.set(callId, { resolve, reject }))
      ws.send(JSON.stringify({ id: callId, method, params }))
      return promise
    },
    close() {
      ws.close()
    },
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const target = await getTarget()
  const client = cdp(target.webSocketDebuggerUrl)
  await client.ready
  await client.send('Runtime.enable')

  const deadline = Date.now() + 90000
  let state = 'running'
  while (Date.now() < deadline) {
    const result = await client.send('Runtime.evaluate', {
      expression: 'document.getElementById("done")?.getAttribute("data-state") ?? "missing"',
      returnByValue: true,
    })
    state = result.result.value
    if (state === 'passed' || state === 'failed') break
    await sleep(500)
  }

  const report = await client.send('Runtime.evaluate', {
    expression: 'document.getElementById("results").innerText',
    returnByValue: true,
  })
  console.log(`STATE=${state}`)
  console.log(report.result.value)
  try {
    await client.send('Target.closeTarget', { targetId: target.id })
  } catch {
    // 忽略关闭失败
  }
  client.close()
  process.exit(state === 'passed' ? 0 : 1)
}

main().catch((error) => {
  console.error(error)
  process.exit(2)
})
