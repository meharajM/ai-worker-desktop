const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const { once } = require('node:events')
const { spawn } = require('node:child_process')
const path = require('node:path')
const { _electron: electron } = require('playwright')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js')

const chromePath = process.env.CHROME_EXECUTABLE_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const root = path.resolve(__dirname, '..')

function resultText(result) {
  return (result.content || []).filter(part => part.type === 'text').map(part => part.text).join('\n')
}

function findPageId(result) {
  const text = resultText(result)
  const structured = result.structuredContent || {}
  const direct = structured.pageId ?? structured.id
  if (typeof direct === 'number') return direct
  const selectedPage = text.match(/^\s*(\d+):.*\[selected\]\s*$/im)
  if (selectedPage) return Number(selectedPage[1])
  const match = text.match(/(?:pageId|Page ID|\bID)\s*[:=]?\s*(\d+)/i)
  if (match) return Number(match[1])
  throw new Error(`Chrome DevTools MCP did not return a page ID: ${text}`)
}

async function main() {
  let chrome
  let mcpClient
  let transport
  let electronApp
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-worker-cdp-e2e-'))
  const electronDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-worker-cdp-electron-'))
  const web = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end('<!doctype html><title>CDP fixture</title><main>AI Worker CDP smoke test passed</main>')
  })

  try {
    if (!fs.existsSync(chromePath)) throw new Error(`Chrome executable not found: ${chromePath}`)
    web.listen(0, '127.0.0.1')
    await once(web, 'listening')
    const address = web.address()
    const fixtureUrl = `http://127.0.0.1:${address.port}/`

    chrome = spawn(chromePath, [
      '--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`, 'about:blank',
    ], { stdio: 'ignore' })
    const activePortFile = path.join(userDataDir, 'DevToolsActivePort')
    const deadline = Date.now() + 20000
    while (!fs.existsSync(activePortFile) && Date.now() < deadline) {
      if (chrome.exitCode !== null) throw new Error(`Chrome exited before starting CDP (code ${chrome.exitCode})`)
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    if (!fs.existsSync(activePortFile)) throw new Error('Chrome did not start its temporary DevTools endpoint')
    const [port, browserPath] = fs.readFileSync(activePortFile, 'utf8').trim().split(/\r?\n/)
    const wsEndpoint = `ws://127.0.0.1:${port}${browserPath}`
    transport = new StdioClientTransport({
      command: 'npx',
      args: ['--yes', 'chrome-devtools-mcp@1.14.0', '--wsEndpoint', wsEndpoint, '--no-usage-statistics', '--no-performance-crux'],
      cwd: root,
      stderr: 'pipe',
    })
    mcpClient = new Client({ name: 'ai-worker-cdp-e2e', version: '1.0.0' }, { capabilities: {} })
    await mcpClient.connect(transport)

    const { tools } = await mcpClient.listTools()
    assert(tools.some(tool => tool.name === 'new_page'), 'CDP server exposes new_page')
    assert(tools.some(tool => tool.name === 'take_snapshot'), 'CDP server exposes take_snapshot')

    const created = await mcpClient.callTool({ name: 'new_page', arguments: { url: fixtureUrl, background: true } })
    assert.equal(created.isError, undefined, resultText(created))
    const pageId = findPageId(created)
    const snapshot = await mcpClient.callTool({ name: 'take_snapshot', arguments: { pageId } })
    assert.equal(snapshot.isError, undefined, resultText(snapshot))
    assert.match(resultText(snapshot), /AI Worker CDP smoke test passed/)

    const navigated = await mcpClient.callTool({
      name: 'navigate_page',
      arguments: { pageId, url: `${fixtureUrl}?route=second` },
    })
    assert.equal(navigated.isError, undefined, resultText(navigated))
    const afterNavigation = await mcpClient.callTool({ name: 'take_snapshot', arguments: { pageId } })
    assert.match(resultText(afterNavigation), /CDP fixture/)

    await mcpClient.callTool({ name: 'close_page', arguments: { pageId } })
    await mcpClient.close()
    mcpClient = null
    await transport.close()
    transport = null

    const electronExecutable = path.join(root, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
    electronApp = await electron.launch({
      executablePath: electronExecutable,
      args: [path.join(root, 'out/main/index.js'), `--user-data-dir=${electronDataDir}`],
      timeout: 120000,
      env: { ...process.env, NODE_ENV: 'production' },
    })
    const appWindows = await electronApp.windows()
    let appWindow
    for (const window of appWindows) {
      await window.waitForLoadState('domcontentloaded').catch(() => {})
      if (await window.evaluate(() => !!window.electron?.mcp).catch(() => false)) {
        appWindow = window
        break
      }
    }
    if (!appWindow) throw new Error(`AI-Worker main preload not found in ${appWindows.length} app window(s)`)
    await appWindow.setViewportSize({ width: 1280, height: 800 })
    await appWindow.waitForTimeout(3000)
    await appWindow.locator('button[title="MCP Connections"]').click()
    await appWindow.getByText('Connect Chrome DevTools to use your running browser with the on-device model.', { exact: false }).waitFor({ state: 'visible', timeout: 10000 })
    await appWindow.getByText('Connect to your running Chrome browser', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })
    await appWindow.getByText('One-time Chrome setup (Chrome 144+)', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })
    await appWindow.getByText('Open Chrome settings', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })
    await appWindow.getByText('Copy settings address', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })
    await appWindow.getByText('Chrome setup guide', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })
    await appWindow.getByRole('button', { name: 'Connect to Chrome DevTools' }).waitFor({ state: 'visible', timeout: 10000 })
    await appWindow.getByText('Copy settings address', { exact: true }).click()
    await appWindow.getByText('Copied!', { exact: true }).waitFor({ state: 'visible', timeout: 5000 })
    await appWindow.evaluate(() => window.electron.store.set('privacyMode', 'connected'))

    const serverId = 'chrome-devtools-e2e'
    const connected = await appWindow.evaluate(async ({ serverId, wsEndpoint }) => window.electron.mcp.connect({
      id: serverId,
      name: 'chrome-devtools',
      type: 'stdio',
      command: 'npx',
      args: ['--yes', 'chrome-devtools-mcp@1.14.0', '--wsEndpoint', wsEndpoint, '--no-usage-statistics', '--no-performance-crux'],
    }), { serverId, wsEndpoint })
    assert.equal(connected.success, true, connected.error)
    const appTools = await appWindow.evaluate(id => window.electron.mcp.listTools(id), serverId)
    assert(appTools.tools.some(tool => tool.name === 'new_page'), JSON.stringify(appTools))

    const appOpened = await appWindow.evaluate(({ id, url }) => window.electron.mcp.callTool(id, 'new_page', { url, background: true }), {
      id: serverId, url: fixtureUrl,
    })
    assert.equal(appOpened.error, undefined, appOpened.error)
    const appPageId = findPageId(appOpened.result)
    const appSnapshot = await appWindow.evaluate(({ id, pageId }) => window.electron.mcp.callTool(id, 'take_snapshot', { pageId }), {
      id: serverId, pageId: appPageId,
    })
    assert.match(resultText(appSnapshot.result), /AI Worker CDP smoke test passed/)
    await appWindow.evaluate(({ id, pageId }) => window.electron.mcp.callTool(id, 'close_page', { pageId }), {
      id: serverId, pageId: appPageId,
    })
    await appWindow.evaluate(id => window.electron.mcp.disconnect(id), serverId)
    console.log('Chrome DevTools E2E passed: disposable Chrome and app MCP IPC both opened, read, navigated, and closed pages.')
  } finally {
    if (mcpClient) await mcpClient.close().catch(() => {})
    if (transport) await transport.close().catch(() => {})
    if (electronApp) await electronApp.close().catch(() => {})
    if (chrome && chrome.exitCode === null) {
      chrome.kill('SIGTERM')
      await Promise.race([once(chrome, 'exit'), new Promise(resolve => setTimeout(resolve, 3000))])
    }
    if (web.listening) await new Promise(resolve => web.close(resolve))
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    fs.rmSync(electronDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
