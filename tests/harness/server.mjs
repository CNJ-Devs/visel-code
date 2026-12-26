// Static server for the pack's assets with the same SPA fallback Visel applies
// (extensionless paths resolve to index.html).

import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('../../templates/code-review/assets/', import.meta.url)))
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
}

/** @param {number} [port] */
export function startServer(port = 0) {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    let rel = decodeURIComponent(url.pathname)
    if (rel.endsWith('/')) rel += 'index.html'
    let file = normalize(join(root, rel))
    if (!file.startsWith(root)) { res.writeHead(403).end(); return }
    if (!existsSync(file) || !statSync(file).isFile()) {
      if (extname(rel)) { res.writeHead(404).end(); return }
      file = join(root, 'index.html')
    }
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' })
    createReadStream(file).pipe(res)
  })
  return new Promise(resolvePromise => {
    server.listen(port, '127.0.0.1', () => {
      const address = server.address()
      const origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : port}`
      resolvePromise({ origin, close: () => new Promise(done => server.close(() => done(undefined))) })
    })
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 4173)
  startServer(port).then(({ origin }) => console.log(`code-review harness: ${origin}`))
}
