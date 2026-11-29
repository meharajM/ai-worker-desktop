import { app, shell, dialog } from 'electron'
import { ipcMain, safeExternalUrl } from './trustedIpc'
import { execFile } from 'node:child_process'
import * as path from 'path'

const chromeRemoteDebuggingUrl = 'chrome://inspect/#remote-debugging'

function execFileAsync(command: string, args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
        execFile(command, args, { windowsHide: true }, error => error ? reject(error) : resolve())
    })
}

async function openChromeRemoteDebuggingSettings(): Promise<void> {
    if (process.platform === 'darwin') {
        await execFileAsync('open', ['-a', 'Google Chrome', chromeRemoteDebuggingUrl])
        return
    }

    const candidates = process.platform === 'win32'
        ? [
            path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
            path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
            path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
            'chrome.exe',
        ]
        : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']

    let launchError: unknown
    for (const executable of candidates) {
        try {
            await execFileAsync(executable, [chromeRemoteDebuggingUrl])
            return
        } catch (error) {
            launchError = error
        }
    }

    throw new Error(`Could not open Chrome settings. Open ${chromeRemoteDebuggingUrl} in Chrome manually. ${String(launchError || '')}`)
}

function normalizePathForCompare(value: string): string {
    return path.resolve(value).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

function isPathWithin(rootPath: string, targetPath: string): boolean {
    const normalizedRoot = normalizePathForCompare(rootPath)
    const normalizedTarget = normalizePathForCompare(targetPath)
    return normalizedTarget === normalizedRoot || normalizedTarget.startsWith(`${normalizedRoot}/`)
}

export function registerAppHandlers(): void {
    // Shell operations
    ipcMain.handle('shell:open-external', async (_event, url: string) => {
        await shell.openExternal(safeExternalUrl(url))
    })
    ipcMain.handle('chrome:open-remote-debugging-settings', openChromeRemoteDebuggingSettings)

    // App info
    ipcMain.handle('app:get-version', () => app.getVersion())
    ipcMain.handle('app:get-name', () => app.getName())
    ipcMain.handle('app:get-home-path', () => app.getPath('home'))

    // Folder selection
    ipcMain.handle('app:select-folder', async () => {
        const result = await dialog.showOpenDialog({
            properties: ['openDirectory'],
            title: 'Select Workspace Folder',
            buttonLabel: 'Select Workspace',
            defaultPath: app.getPath('home'),
        })
        if (result.canceled || result.filePaths.length === 0) return null
        const selectedPath = result.filePaths[0]
        const userHomePath = app.getPath('home')

        if (!isPathWithin(userHomePath, selectedPath)) {
            await dialog.showMessageBox({
                type: 'warning',
                title: 'Invalid Workspace Location',
                message: 'Workspace must be inside your user home folder.',
                detail: `Select a folder under: ${userHomePath}`,
            })
            return null
        }

        return selectedPath
    })

    // Dependencies
    ipcMain.handle('app:get-missing-dependencies', async () => {
        const { DependencyService } = await import('../services/DependencyService')
        const depService = DependencyService.getInstance()
        return await depService.getMissingDependencies()
    })

    ipcMain.handle('app:get-all-dependencies', async () => {
        const { DependencyService } = await import('../services/DependencyService')
        const depService = DependencyService.getInstance()
        return await depService.getAllDependencies()
    })

    ipcMain.handle('app:run-setup-script', async () => {
        const { DependencyService } = await import('../services/DependencyService')
        const depService = DependencyService.getInstance()
        return await depService.runSetupScript()
    })
}
