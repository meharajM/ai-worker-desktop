const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { chromium } = require('playwright-core')

const staticDir = path.resolve(__dirname, '../src-tauri/static')

function createStaticServer() {
  return http.createServer((request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname
    const filePath = path.resolve(staticDir, `.${pathname === '/' ? '/index.html' : pathname}`)
    if (!filePath.startsWith(`${staticDir}${path.sep}`) && filePath !== staticDir) {
      response.writeHead(403).end('Forbidden')
      return
    }
    fs.stat(filePath, (error, stat) => {
      if (error || !stat.isFile()) {
        response.writeHead(404).end('Not found')
        return
      }
      const contentType = filePath.endsWith('.html') ? 'text/html; charset=utf-8'
        : filePath.endsWith('.js') ? 'text/javascript; charset=utf-8'
          : filePath.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/octet-stream'
      response.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': contentType })
      fs.createReadStream(filePath).pipe(response)
    })
  })
}

async function main() {
  const indexPath = path.join(staticDir, 'index.html')
  if (!fs.existsSync(indexPath)) throw new Error('Run `npm run web:build` first.')
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || chromium.executablePath()
  if (!fs.existsSync(executablePath)) throw new Error(`Chromium not found at ${executablePath}`)

  const server = createStaticServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  let browser
  let context
  try {
    browser = await chromium.launch({ executablePath, headless: true })
    context = await browser.newContext()
    await context.addInitScript(() => {
      globalThis.isTauri = true
      window.savedTaskCalls = []
      window.__TAURI_INTERNALS__ = {
        async invoke(command, args) {
          if (command === 'save_task_result') {
            window.savedTaskCalls.push(args.taskId)
            return
          }
          if (command !== 'get_task_activity') throw new Error(`Unexpected native command: ${command}`)
          return {
            hostSessions: [{ id: 'local-agent', connectedAtMs: 1 }],
            unresolvedWrites: [{ operationId: 'interrupted-write', relativePath: 'docs/draft.md' }],
            tasks: [
              {
                id: 'waiting-task', protocol: 'MCP', hostSessionId: 'local-agent',
                prompt: 'Review the workspace plan', handoffContext: null, webAccess: false,
                state: 'waiting_for_parent', modelTurns: 1, events: [], result: null, error: null,
              },
              {
                id: 'finished-task', protocol: 'A2A', hostSessionId: null,
                prompt: 'Summarize the local README', handoffContext: null, webAccess: false,
                state: 'completed', modelTurns: 2,
                events: [{ atMs: 1795996800000, kind: 'read', path: 'README.md' }],
                result: { content: 'The project runs locally.', sources: ['README.md'] }, error: null,
              },
              {
                id: 'failed-task', protocol: 'MCP', hostSessionId: null,
                prompt: 'Failed task', handoffContext: null, webAccess: false,
                state: 'failed', modelTurns: 1, events: [], result: null,
                error: 'The local model stopped before completing this task.',
              },
            ],
          }
        },
      }
    })

    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const address = server.address()
    await page.goto(`http://127.0.0.1:${address.port}/?surface=task-activity`, { waitUntil: 'networkidle' })
    await page.getByRole('heading', { name: 'Task activity' }).waitFor()

    const attention = page.getByRole('region', { name: 'Tasks needing your attention' })
    await attention.getByText('Review the workspace plan').waitFor()
    assert.equal(await attention.getByRole('listitem').count(), 2)
    await attention.getByText('An interrupted file change needs checking').waitFor()
    await attention.getByText('docs/draft.md', { exact: true }).waitFor()
    const recent = page.getByRole('region', { name: 'Recent handoffs' })
    await recent.getByText('Summarize the local README').waitFor()
    await recent.getByText('Failed task').waitFor()
    await recent.getByRole('alert').getByText('The local model stopped before completing this task.').waitFor()

    await recent.getByText('Result and sources').click()
    await recent.getByText('The project runs locally.').waitFor()
    await recent.getByText('README.md', { exact: true }).waitFor()
    await recent.getByRole('button', { name: 'Save result…' }).click()
    await recent.getByRole('status').getByText('Save dialog opened. Choose a location for the Markdown file.').waitFor()
    assert.deepEqual(await page.evaluate(() => window.savedTaskCalls), ['finished-task'])
    await recent.getByText('Action history (1)').click()
    await recent.getByText('Read workspace file').waitFor()
    assert.deepEqual(errors, [])
    console.log('PASS task activity user-flow E2E (isolated mocked native bridge)')
    console.log(' - brings a task needing an answer into the attention inbox')
    console.log(' - reviews and saves a completed result, source and action receipt; sees task failure')
  } finally {
    if (context) await context.close()
    if (browser) await browser.close()
    await new Promise(resolve => server.close(resolve))
  }
}

main().catch(error => {
  console.error(error.stack || error)
  process.exitCode = 1
})
