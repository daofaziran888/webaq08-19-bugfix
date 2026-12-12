// 生产验证静态服务：/harness/* 取项目里的验证台，其余路径全部回退到 dist 产物，
// 让验证台在与生产构建同源的环境里驱动真实打包后的应用。
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname
const DIST = join(ROOT, 'dist')
const HARNESS = join(ROOT, 'harness')
const PORT = Number(process.env.PORT ?? 5176)
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
}

async function tryFile(path) {
  try {
    const info = await stat(path)
    if (info.isFile()) return path
  } catch {
    // 落到下一个候选
  }
  return null
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`)
  let pathname = decodeURIComponent(url.pathname)
  let file = null

  if (pathname.startsWith('/harness/')) {
    const raw = pathname.slice('/harness/'.length)
    const rel = normalize(raw === '' || raw.endsWith('/') ? `${raw}index.html` : raw)
      .replace(/^(\.\.[/\\])+/, '')
    file = await tryFile(join(HARNESS, rel))
  } else {
    const rel = normalize(pathname.replace(/^\/+/, ''))
    file = await tryFile(join(DIST, rel))
    // SPA 回退：非资源路径交给 index.html
    if (!file || !extname(file)) {
      file = await tryFile(join(DIST, 'index.html'))
    }
  }

  if (!file) {
    res.writeHead(404)
    res.end('not found')
    return
  }
  const body = await readFile(file)
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' })
  res.end(body)
}).listen(PORT, '127.0.0.1', () => {
  console.log(`prod-harness server on http://127.0.0.1:${PORT}`)
})
