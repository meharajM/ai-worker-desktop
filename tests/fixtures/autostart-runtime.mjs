#!/usr/bin/env node
import { createServer } from 'node:http'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

const userData = process.env.AI_WORKER_USER_DATA_DIR
const statusPath = path.join(userData, 'ai-worker-mcp-status.json')
const launchCountPath = path.join(userData, 'autostart-count')
const pidPath = path.join(userData, 'autostart-pid')
await mkdir(userData, { recursive: true })
const launchCount = Number(await readFile(launchCountPath, 'utf8').catch(() => '0')) + 1
await writeFile(launchCountPath, String(launchCount))
const token = 'd'.repeat(64)
const hostSessions = new Set()
let status

const server = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
  const send = value => {
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify(value))
  }
  if (request.url === '/host-session/open') hostSessions.add(body.sessionId)
  if (request.url === '/host-session/close') hostSessions.delete(body.sessionId)
  if (request.url.startsWith('/host-session/')) {
    send({ sessionId: body.sessionId, connectedSessions: hostSessions.size })
  } else if (request.url === '/.well-known/agent-card.json') {
    send({ name: 'AI-Worker test runtime' })
  } else if (request.url === '/ask-local') {
    send({ content: 'Restarted on-device runtime.', provider: 'ollama', model: 'fixture' })
  } else {
    response.writeHead(404).end()
  }
})

async function writeStatus(running) {
  const now = Date.now()
  status = {
    schemaVersion: 1,
    app: 'AI-Worker',
    version: `autostart-${launchCount}`,
    running,
    startedAt: now,
    heartbeatAt: now,
    privacyMode: 'local-only',
    model: { available: true, checkedAt: now },
    port: server.address()?.port ?? null,
    token,
  }
  const temporaryPath = `${statusPath}.tmp`
  await writeFile(temporaryPath, JSON.stringify(status))
  await rename(temporaryPath, statusPath)
}

server.listen(0, '127.0.0.1', async () => {
  await writeStatus(true)
  await writeFile(pidPath, String(process.pid))
})

process.once('SIGTERM', () => {
  writeStatus(false).finally(() => server.close(() => process.exit(0)))
})
