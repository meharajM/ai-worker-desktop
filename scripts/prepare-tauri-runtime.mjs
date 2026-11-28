#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto'
import { chmod, copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUTPUT = path.join(ROOT, '.build', 'tauri-runtime')
const VERSION = process.versions.node

function targetDetails() {
  const triple = process.env.AI_WORKER_TARGET_TRIPLE
  if (!triple) return { platform: process.platform, arch: process.arch }

  const platform = triple.includes('apple-darwin')
    ? 'darwin'
    : triple.includes('windows')
      ? 'win32'
      : triple.includes('linux')
        ? 'linux'
        : null
  const arch = triple.startsWith('aarch64-') || triple.startsWith('arm64-')
    ? 'arm64'
    : triple.startsWith('x86_64-') || triple.startsWith('x64-')
      ? 'x64'
      : null

  if (!platform || !arch) throw new Error(`Unsupported MCP runtime target: ${triple}`)
  return { platform, arch }
}

async function download(url, destination) {
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok) throw new Error(`Could not download the Node.js runtime (HTTP ${response.status}).`)
  await writeFile(destination, Buffer.from(await response.arrayBuffer()))
}

async function main() {
  const target = targetDetails()
  const runtimeName = target.platform === 'win32' ? 'node.exe' : 'node'
  const windowsTarget = target.platform === 'win32'
  const archivePlatform = windowsTarget ? 'win' : target.platform
  const archiveName = `node-v${VERSION}-${archivePlatform}-${target.arch}.${windowsTarget ? 'zip' : 'tar.gz'}`
  const archiveRoot = `node-v${VERSION}-${archivePlatform}-${target.arch}`
  const baseUrl = `https://nodejs.org/dist/v${VERSION}`
  const temporary = path.join(ROOT, '.build', `node-runtime-download-${randomUUID()}`)
  const stagingOutput = path.join(ROOT, '.build', `tauri-runtime-staging-${randomUUID()}`)
  const previousOutput = path.join(ROOT, '.build', `tauri-runtime-previous-${randomUUID()}`)
  const archivePath = path.join(temporary, archiveName)
  const sumsPath = path.join(temporary, 'SHASUMS256.txt')
  const extractPath = path.join(temporary, 'extract')

  await mkdir(path.dirname(OUTPUT), { recursive: true })
  await mkdir(stagingOutput, { recursive: true })
  try {
    await mkdir(extractPath, { recursive: true })
    await download(`${baseUrl}/${archiveName}`, archivePath)
    await download(`${baseUrl}/SHASUMS256.txt`, sumsPath)

    const sums = await readFile(sumsPath, 'utf8')
    const expected = sums.split(/\r?\n/).find(line => line.trim().endsWith(` ${archiveName}`))?.split(/\s+/)[0]
    if (!expected) throw new Error('Node.js did not publish a checksum for the requested runtime.')
    const actual = createHash('sha256').update(await readFile(archivePath)).digest('hex')
    if (actual !== expected) throw new Error('The downloaded Node.js runtime failed its SHA-256 check.')

    const extractionArgs = windowsTarget
      ? ['-xf', archivePath, '-C', extractPath, `${archiveRoot}/LICENSE`, `${archiveRoot}/node.exe`]
      : ['-xzf', archivePath, '-C', extractPath, '--strip-components=1', `${archiveRoot}/LICENSE`, `${archiveRoot}/bin/node`]
    const extraction = spawnSync('tar', extractionArgs, { encoding: 'utf8' })
    if (extraction.error || extraction.status !== 0) {
      throw extraction.error || new Error(`Could not unpack the Node.js runtime: ${extraction.stderr || 'tar failed'}`)
    }

    const extractedRuntime = windowsTarget
      ? path.join(extractPath, archiveRoot, 'node.exe')
      : path.join(extractPath, 'bin', 'node')
    const extractedLicense = windowsTarget
      ? path.join(extractPath, archiveRoot, 'LICENSE')
      : path.join(extractPath, 'LICENSE')
    const runtimePath = path.join(stagingOutput, runtimeName)
    await copyFile(extractedRuntime, runtimePath)
    await copyFile(extractedLicense, path.join(stagingOutput, 'NODE-LICENSE.txt'))
    if (!windowsTarget) await chmod(runtimePath, 0o755)

    await writeFile(path.join(stagingOutput, 'NOTICE.txt'), `Bundled Node.js ${VERSION} (${target.platform}-${target.arch}) for the local MCP adapter.\nNode.js license: see NODE-LICENSE.txt.\n`)

    let movedExistingOutput = false
    try {
      await rename(OUTPUT, previousOutput)
      movedExistingOutput = true
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    try {
      await rename(stagingOutput, OUTPUT)
    } catch (error) {
      if (movedExistingOutput) await rename(previousOutput, OUTPUT).catch(() => {})
      throw error
    }
    if (movedExistingOutput) await rm(previousOutput, { recursive: true, force: true })
  } finally {
    await rm(temporary, { recursive: true, force: true })
    await rm(stagingOutput, { recursive: true, force: true })
  }

  console.log(`Prepared bundled Node.js ${VERSION} for ${target.platform}-${target.arch}.`)
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Could not prepare the bundled Node.js runtime.')
  process.exitCode = 1
})
