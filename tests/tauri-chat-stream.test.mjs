import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

test('local chat streams, stops, and restores completed, canceled, and failed replies', async (t) => {
  const server = await preview({ configFile: 'vite.tauri.config.ts', preview: { host: '127.0.0.1', port: 0 } })
  t.after(() => server.close())
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.addInitScript(() => {
    window.isTauri = true
    window.availableMemoryBytes = 8e9
    let active
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      invoke: async (command, args) => {
        const { request } = args
        switch (command) {
          case 'bridge_open_session': return { ...request, sessionId: 's-1' }
          case 'bridge_get_status': return { ...request, available: true, appVersion: '1' }
          case 'bridge_get_preferences': return {
            ...request,
            preferences: { schemaVersion: 1, selectedProfileId: null, resourcePreset: 'lowImpact', idlePolicy: 'taskEnd', ollamaModel: 'test', allowOnlineResearch: false, theme: 'dark' },
          }
          case 'bridge_update_preferences': return { ...request, preferences: request.preferences }
          case 'model_catalog': return {
            ...request, certifiedProfiles: [], developerCandidate: null, recommendedModel: null,
            modelOptions: [{ id: 'test', name: 'Test model', ollamaName: 'test', purpose: 'Test fixture', minimumMemoryBytes: 1, minimumAvailableMemoryBytes: 2e9, estimatedSizeBytes: 1, diskRequiredBytes: 2 }],
            ollamaAvailable: true, installedModels: ['test'], selectedModel: 'test', configuredModel: null,
            system: { architecture: 'arm64', operatingSystem: 'macos', logicalCpuCount: 4,
              totalMemoryBytes: 16e9, availableMemoryBytes: window.availableMemoryBytes, availableModelDiskBytes: null },
          }
          case 'chat_local_stream':
            args.onEvent.onmessage({ type: 'ready' })
            return new Promise((resolve, reject) => {
              active = { id: args.chatRequestId, reject }
              window.emitToken = (content) => args.onEvent.onmessage({ type: 'token', content })
              window.finishReply = () => resolve({ ...request, provider: 'Ollama (local)', model: 'test', content: 'Full reply' })
              window.failReply = () => reject('Ollama local runtime stopped before inference completed.')
            })
          case 'chat_local_cancel':
            if (active?.id !== args.chatRequestId) throw new Error('wrong stream ID')
            active.reject('local inference cancelled')
            return { ...request, started: true }
          default: throw new Error(command)
        }
      },
    }
  })
  await page.goto(server.resolvedUrls.local[0])
  const send = page.getByRole('button', { name: 'Send', exact: true })
  const stop = page.getByRole('button', { name: 'Stop', exact: true })
  const ask = async (prompt) => {
    await page.getByLabel('Message the local model').fill(prompt)
    await send.click()
    await stop.waitFor()
  }
  await ask('First prompt')
  await stop.click()
  await page.getByText('Reply stopped.', { exact: true }).waitFor()
  await ask('Second prompt')
  await page.evaluate(() => window.emitToken('Partial reply'))
  await page.getByText('Partial reply', { exact: true }).waitFor()
  await stop.click()
  await send.waitFor()
  await ask('Third prompt')
  await page.evaluate(() => window.finishReply())
  await send.waitFor()
  await ask('Fourth prompt')
  await page.evaluate(() => window.emitToken('Interrupted text'))
  await page.getByText('Interrupted text', { exact: true }).waitFor()
  await page.evaluate(() => window.failReply())
  await send.waitFor()
  await ask('Fifth prompt')
  await page.evaluate(() => window.failReply())
  await send.waitFor()
  const interrupted = page.getByText('Reply interrupted.', { exact: true })
  assert.equal(await interrupted.count(), 2)
  await page.reload()
  await page.getByText('Full reply', { exact: true }).waitFor()
  assert.equal(await page.getByText('Partial reply', { exact: true }).count(), 1)
  assert.equal(await page.getByText('Reply stopped.', { exact: true }).count(), 2)
  assert.equal(await interrupted.count(), 2)
  assert.equal(await page.getByText('Interrupted text', { exact: true }).count(), 1)
  await page.evaluate(() => { window.availableMemoryBytes = 400 * 1024 * 1024 })
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('heading', { name: 'Local AI model' }).waitFor()
  await page.getByRole('status').filter({ hasText: 'This model needs more free memory.' }).waitFor()
  await page.getByLabel('Model memory').waitFor()
  assert.deepEqual(await page.locator('#resource-preset option').allTextContents(), [
    'Use less memory (Low impact)',
    'Keep model ready longer (Balanced)',
  ])
  await page.getByLabel('Allow web search for agent tasks').waitFor()
  await page.getByText('What gets shared?').waitFor()
})
