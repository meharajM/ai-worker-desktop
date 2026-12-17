import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const serverPath = path.join(root, 'scripts', 'ai-worker-readonly-mcp.mjs')
const fakeRuntimePath = path.join(root, 'tests', 'fixtures', 'autostart-runtime.mjs')
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))

async function stopFakeRuntime(userData) {
  const pid = Number(await fs.readFile(path.join(userData, 'autostart-pid'), 'utf8'))
  process.kill(pid, 'SIGTERM')
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const status = JSON.parse(await fs.readFile(path.join(userData, 'ai-worker-mcp-status.json'), 'utf8'))
      if (status.running === false) return
    } catch {}
    await sleep(10)
  }
  throw new Error('Fake AI-Worker runtime did not stop.')
}

async function crashFakeRuntime(userData) {
  const pid = Number(await fs.readFile(path.join(userData, 'autostart-pid'), 'utf8'))
  process.kill(pid, 'SIGKILL')
  await sleep(25)
}

test('discovery stays passive and explicit runtime tools start or restart the background app', { skip: process.platform === 'win32' }, async () => {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-worker-autostart-'))
  const client = new Client({ name: 'ai-worker-autostart-test', version: '1.0.0' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    cwd: root,
    env: {
      AI_WORKER_USER_DATA_DIR: userData,
      AI_WORKER_AUTOSTART: 'true',
      AI_WORKER_TAURI_EXECUTABLE: fakeRuntimePath,
      AI_WORKER_HOST_SESSION_ID: 'autostart-test',
    },
    stderr: 'pipe',
  })

  try {
    await client.connect(transport)
    await client.listTools()
    assert.deepEqual(await fs.readdir(userData), [])

    const stopped = await client.callTool({ name: 'get_runtime_status', arguments: {} })
    assert.equal(JSON.parse(stopped.content[0].text).appRunning, false)
    assert.deepEqual(await fs.readdir(userData), [])
    await client.callTool({ name: 'ask_local', arguments: { prompt: 'Start inference.' } })
    const initial = await client.callTool({ name: 'get_runtime_status', arguments: {} })
    assert.equal(JSON.parse(initial.content[0].text).version, 'autostart-1')

    await crashFakeRuntime(userData)
    assert.equal(JSON.parse(await fs.readFile(path.join(userData, 'ai-worker-mcp-status.json'), 'utf8')).running, true)
    const inference = await client.callTool({ name: 'ask_local', arguments: { prompt: 'Restart.' } })
    assert.equal(inference.content[0].text, 'Restarted on-device runtime.')
    assert.equal(await fs.readFile(path.join(userData, 'autostart-count'), 'utf8'), '2')

    await crashFakeRuntime(userData)
    const stoppedStatus = await client.callTool({ name: 'get_runtime_status', arguments: {} })
    assert.equal(JSON.parse(stoppedStatus.content[0].text).version, 'autostart-2')
    assert.equal(await fs.readFile(path.join(userData, 'autostart-count'), 'utf8'), '2')
    await client.callTool({ name: 'ask_local', arguments: { prompt: 'Restart inference.' } })
    const restartedStatus = await client.callTool({ name: 'get_runtime_status', arguments: {} })
    assert.equal(JSON.parse(restartedStatus.content[0].text).version, 'autostart-3')
  } finally {
    await client.close().catch(() => {})
    await stopFakeRuntime(userData).catch(() => {})
    await fs.rm(userData, { recursive: true, force: true })
  }
})
