import { useMcpStore, MCPServer, MCPTool } from "../stores/mcpStore";
import electron from "./electron";
import { useWhatsAppStore } from "../stores/whatsappStore";

/// <reference path="../env.d.ts" />

// Get all servers - FROM STORE
export function getServers(): MCPServer[] {
  return useMcpStore.getState().servers;
}

// Disconnect from a server - Delegated to store
export async function disconnectServer(serverId: string): Promise<void> {
  return useMcpStore.getState().disconnectServer(serverId);
}

// Get all available tools - FROM STORE
export function getAllTools(): MCPTool[] {
  return useMcpStore.getState().getAllTools();
}

// Find which server a tool belongs to - FROM STORE
export function findServerForTool(toolName: string): MCPServer | null {
  return useMcpStore.getState().findServerForTool(toolName);
}

// Logging utility for renderer process
function logMcpRenderer(
  level: "info" | "warn" | "error",
  message: string,
  context: Record<string, unknown>
): void {
  const timestamp = new Date().toISOString();

  const logMessage = `[MCP Renderer ${level.toUpperCase()}] ${timestamp} - ${message}`;

  switch (level) {
    case "error":
      console.error(logMessage, context);
      break;
    case "warn":
      console.warn(logMessage, context);
      break;
    default:
      console.log(logMessage, context);
  }
}

// Sanitize arguments for logging (remove sensitive data)
function sanitizeArgsForLogging(
  args: Record<string, unknown>
): Record<string, unknown> {
  const sanitized = { ...args };
  const sensitiveKeys = [
    "password",
    "apiKey",
    "token",
    "secret",
    "key",
    "auth",
  ];

  for (const key in sanitized) {
    if (
      sensitiveKeys.some((sk) => key.toLowerCase().includes(sk.toLowerCase()))
    ) {
      sanitized[key] = "***REDACTED***";
    } else if (typeof sanitized[key] === "object" && sanitized[key] !== null) {
      sanitized[key] = sanitizeArgsForLogging(
        sanitized[key] as Record<string, unknown>
      );
    }
  }

  return sanitized;
}

// Helper to ensure args is a record
function ensureRecord(args: Record<string, unknown> | null | undefined): Record<string, unknown> {
  return args || {};
}

function isAbsolutePath(value: string): boolean {
  return value.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(value);
}

function normalizeAbsoluteFsPath(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  let normalized = trimmed.replace(/\\/g, '/');
  let root = '';

  if (/^[a-zA-Z]:\//.test(normalized)) {
    root = normalized.slice(0, 2).toLowerCase();
    normalized = normalized.slice(2);
  } else if (normalized.startsWith('/')) {
    root = '/';
  } else {
    return null;
  }

  const stack: string[] = [];
  for (const part of normalized.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0) stack.pop();
      continue;
    }
    stack.push(part);
  }

  if (root === '/') return `/${stack.join('/')}`;
  return stack.length > 0 ? `${root}/${stack.join('/')}` : `${root}/`;
}

function resolveFsPath(baseAbsolutePath: string, targetPath: string): string | null {
  const normalizedBase = normalizeAbsoluteFsPath(baseAbsolutePath);
  if (!normalizedBase) return null;

  const rawTarget = targetPath.trim();
  if (!rawTarget) return normalizedBase;

  if (isAbsolutePath(rawTarget)) {
    return normalizeAbsoluteFsPath(rawTarget);
  }

  const normalizedRelative = rawTarget.replace(/\\/g, '/');
  let root = '';
  let tail = '';

  if (/^[a-zA-Z]:\//.test(normalizedBase)) {
    root = normalizedBase.slice(0, 2).toLowerCase();
    tail = normalizedBase.slice(2);
  } else if (normalizedBase.startsWith('/')) {
    root = '/';
    tail = normalizedBase.slice(1);
  } else {
    return null;
  }

  const stack = tail.split('/').filter(Boolean);
  for (const part of normalizedRelative.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0) stack.pop();
      continue;
    }
    stack.push(part);
  }

  if (root === '/') return `/${stack.join('/')}`;
  return stack.length > 0 ? `${root}/${stack.join('/')}` : `${root}/`;
}

function isPathWithin(rootPath: string, targetPath: string): boolean {
  const normalizedRoot = normalizeAbsoluteFsPath(rootPath);
  const normalizedTarget = normalizeAbsoluteFsPath(targetPath);
  if (!normalizedRoot || !normalizedTarget) return false;
  const rootComparable = (normalizedRoot.replace(/\/+$/, '') || '/').toLowerCase();
  const targetComparable = (normalizedTarget.replace(/\/+$/, '') || '/').toLowerCase();
  return (
    targetComparable === rootComparable ||
    targetComparable.startsWith(`${rootComparable}/`)
  );
}

// Execute tools only on explicitly connected servers.

// ── MCP Idle Disconnect Timers ──────────────────────────────────────────────────
// Automatically disconnect backend processes (Node/Python) after 10m of inactivity
// to ensure idle agents don't consume gigabytes of background RAM.
const mcpIdleTimers = new Map<string, NodeJS.Timeout>();
const MCP_IDLE_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes

function resetMcpIdleTimer(serverId: string, serverName: string) {
  const existing = mcpIdleTimers.get(serverId);
  if (existing) clearTimeout(existing);

  const timer = setTimeout(async () => {
    logMcpRenderer("info", `Disconnecting server ${serverName} due to ${MCP_IDLE_TIMEOUT_MS / 60000}m of inactivity...`, { serverId, serverName });
    try {
      await disconnectServer(serverId);
    } catch (err) {
      logMcpRenderer("warn", `Failed to idle-disconnect server ${serverName}`, { error: String(err) });
    }
  }, MCP_IDLE_TIMEOUT_MS);

  mcpIdleTimers.set(serverId, timer);
}

export async function executeToolCall(
  toolName: string,
  args: Record<string, unknown> | null | undefined
): Promise<{ result: unknown; error?: string }> {
  const startTime = Date.now();
  let routedToolName = toolName;
  let safeArgs = ensureRecord(args);

  const chromeDevTools = getServers().find(server => server.name === 'chrome-devtools' && server.connected);
  if (chromeDevTools) {
    if (toolName === 'get_tabs' || toolName === 'list_pages' || toolName === 'select_page') {
      return { result: null, error: 'Listing or selecting arbitrary Chrome tabs is disabled for agent sessions.' };
    }
    if (toolName === 'new_tab') routedToolName = 'new_page';
    if (toolName === 'close_tab') routedToolName = 'close_page';
    if (toolName === 'switch_tab') routedToolName = 'select_page';

    safeArgs = { ...safeArgs };
    if (routedToolName === 'new_page') {
      safeArgs.url = typeof safeArgs.url === 'string' ? safeArgs.url : 'about:blank';
      // Leave isolatedContext unset so pages use the attached Chrome profile
      // and its current cookies. Each agent gets its own pageId for routing.
    }
    if (routedToolName === 'close_page' || routedToolName === 'select_page') {
      const pageId = safeArgs.pageId ?? safeArgs.tabId ?? safeArgs.index;
      if (typeof pageId === 'number') safeArgs.pageId = pageId;
    }
    delete safeArgs._browserContextId;
    delete safeArgs.tabId;
    delete safeArgs.index;
  }

  const sanitizedArgs = sanitizeArgsForLogging(safeArgs);

  logMcpRenderer("info", `Tool call initiated: ${routedToolName}`, {
    operation: "executeToolCall",
    toolName: routedToolName,
    args: sanitizedArgs,
    argsSize: JSON.stringify(safeArgs).length,
  });

  console.log(`[MCP Renderer] Invoking Tool: ${routedToolName}`, sanitizedArgs);

  // VALIDATION: convert_to_markdown requires an absolute URI or path.
  // Accepts: file:///absolute/path, /absolute/path, C:\absolute\path
  // Rejects: file://relative, bare-filename.ext (no leading slash or drive letter)
  if (toolName === 'convert_to_markdown') {
    const uri = (args?.uri || args?.path) as string | undefined;

    // Guard against completely empty URI (file.path was "" on the attachment)
    if (!uri || uri.trim() === '' || uri === 'file://' || uri === 'file:') {
      return {
        result: null,
        error: `PATH ERROR: URI is empty. The attached file did not expose a native filesystem path. ` +
          `Check the [ATTACHED FILES] block in this conversation for the exact uri= argument to use.`
      };
    }

    if (typeof uri === 'string') {
      // Accept: file:///absolute, file:// immediately followed by '/' (Unix), bare /absolute, C:\...
      // uri[7] must be '/' — catches file://filename (relative, no leading slash after //)
      // and file:// (empty path, caught above but doubled here for safety).
      const isAbsolute =
        uri.startsWith('file:///') ||
        uri.startsWith('file:////') ||
        (uri.startsWith('file://') && uri[7] === '/') ||
        uri.startsWith('/') ||
        !!uri.match(/^[a-zA-Z]:[\\/]/);

      const isRelativeFileUri =
        uri.startsWith('file:') &&
        !uri.startsWith('file:///') &&
        !uri.startsWith('file:////') &&
        !(uri.startsWith('file://') && uri[7] === '/');

      if (!isAbsolute || isRelativeFileUri) {
        return {
          result: null,
          error:
            `PATH ERROR: '${uri}' is not an absolute file URI. ` +
            `You must copy the uri= value CHARACTER-FOR-CHARACTER from the ` +
            `[ATTACHED FILES] block — do NOT reconstruct it from the filename alone. ` +
            `The correct format is: file:///Users/username/path/to/file.ext`
        };
      }
    }
  }


  if (toolName.startsWith('fs_')) {
    const wsPath = args?.workspacePath as string | undefined;
    if (!wsPath) {
      return {
        result: null,
        error: 'WORKSPACE REQUIRED: Select a workspace folder before using filesystem tools.'
      };
    }
    const normalizedWorkspacePath = normalizeAbsoluteFsPath(wsPath);
    if (!normalizedWorkspacePath) {
      return {
        result: null,
        error: `WORKSPACE REQUIRED: Invalid workspace path '${wsPath}'.`
      };
    }

    const userHomePath = await electron.getHomePath();
    if (!userHomePath || !isPathWithin(userHomePath, normalizedWorkspacePath)) {
      return {
        result: null,
        error: `WORKSPACE REQUIRED: Workspace must be inside your user home folder (${userHomePath || 'unavailable'}).`
      };
    }
    (args as Record<string, unknown>).workspacePath = normalizedWorkspacePath;

    const rawTargetPath = args?.path as string | undefined;
    if (rawTargetPath && rawTargetPath.trim() !== '') {
      const resolvedTargetPath = resolveFsPath(normalizedWorkspacePath, rawTargetPath);
      if (!resolvedTargetPath) {
        return {
          result: null,
          error: `SECURITY VIOLATION: Invalid path '${rawTargetPath}'.`
        };
      }

      if (!isPathWithin(normalizedWorkspacePath, resolvedTargetPath)) {
        return {
          result: null,
          error: `SECURITY VIOLATION: Access denied. Path '${resolvedTargetPath}' is outside the active workspace '${normalizedWorkspacePath}'.`
        };
      }

      (args as Record<string, unknown>).path = resolvedTargetPath;
    }
  }


  const server = findServerForTool(routedToolName);
  if (!server) {
    // FALLBACK: Check if it's an internal WhatsApp tool
    if (routedToolName.startsWith('whatsapp_')) {
      logMcpRenderer("info", "Executing whatsapp tool via direct IPC fallback", { tool: routedToolName });
      try {
        // Automatically resolve the target number
        const targetJid = (safeArgs?.to as string) || useWhatsAppStore.getState().connectionState.phoneNumber;
        if (!targetJid) {
          return { result: null, error: "Missing 'to' parameter: Target WhatsApp number could not be resolved automatically." };
        }

        if (routedToolName === 'whatsapp_send_media') {
          const filePath = safeArgs?.filePath as string;
          if (!filePath) return { result: null, error: "Missing 'filePath' parameter." };
          
          const result = await electron.whatsapp.sendMediaMessage(
            targetJid,
            filePath,
            safeArgs?.caption as string | undefined,
            safeArgs?.type as string | undefined
          ) as { success: boolean; error?: string };
          
          if (result && result.error) return { result: null, error: result.error };
          return { result: "Media sent successfully." };
          
        } else if (routedToolName === 'whatsapp_send_message') {
          const content = safeArgs?.content as string;
          if (!content) return { result: null, error: "Missing 'content' parameter." };
          
          const result = await electron.whatsapp.sendMessage(targetJid, content) as { success: boolean; error?: string };
          
          if (result && result.error) return { result: null, error: result.error };
          return { result: "Message sent successfully." };
        }
      } catch (err) {
        return { result: null, error: `Direct whatsapp tool call failed: ${err instanceof Error ? err.message : String(err)}` };
      }
    }

    const duration = Date.now() - startTime;
    logMcpRenderer("error", "Tool not found in any connected server", {
      operation: "executeToolCall",
      toolName: routedToolName,
      duration,
    });

    return {
      result: null,
      error: `Tool ${routedToolName} not found in any connected server`,
    };
  }

  if (!server.connected) {
    return { result: null, error: `Connect ${server.name} in Connections before using its tools.` };
  }

  resetMcpIdleTimer(server.id, server.name);

  try {
    const result = (await electron.mcp.callTool(server.id, routedToolName, safeArgs)) as {
      result: unknown;
      error?: string;
    };
    if (result.error && /-32000|connection closed|ECONNRESET|EPIPE/i.test(result.error)) {
      useMcpStore.getState().updateServerState(server.id, {
        connected: false,
        error: "Connection closed unexpectedly. Reconnect in Connections."
      });
    }
    return result;
  } catch (error) {
    return {
      result: null,
      error: error instanceof Error ? error.message : "Tool execution failed",
    };
  }
}

/**
 * Parses a tabId from a `new_tab` tool result.
 *
 * The MCP IPC layer wraps all in-process tool results in the standard MCP
 * content envelope: `{ result: { content: [{ type: 'text', text: '{"tabId":1}' }] } }`
 * This utility handles that format plus a raw-object fallback for robustness.
 *
 * @param toolResult - The raw result returned by `executeToolCall('new_tab', ...)`
 * @returns The numeric tabId, or undefined if it cannot be parsed.
 */
export function parseTabIdFromResult(toolResult: { result: unknown }): number | undefined {
  const resAny = toolResult.result as Record<string, unknown> | null | undefined;
  const parseId = (value: unknown): number | undefined => {
    if (!value || typeof value !== 'object') return undefined;
    const record = value as Record<string, unknown>;
    if (typeof record.tabId === 'number') return record.tabId;
    if (typeof record.pageId === 'number') return record.pageId;
    if (Array.isArray(record.pages)) {
      const page = record.pages.find((candidate) => candidate && typeof candidate === 'object' &&
        (typeof (candidate as Record<string, unknown>).pageId === 'number' || typeof (candidate as Record<string, unknown>).id === 'number')) as Record<string, unknown> | undefined;
      const id = page?.pageId ?? page?.id;
      if (typeof id === 'number') return id;
    }
    return undefined;
  };

  // Primary path: standard MCP content envelope
  if (resAny?.content && Array.isArray(resAny.content) && (resAny.content[0] as Record<string, unknown>)?.text) {
    try {
      const text = (resAny.content[0] as Record<string, unknown>).text as string;
      const parsed = JSON.parse(text);
      const id = parseId(parsed);
      if (id !== undefined) return id;
    } catch {
      const text = (resAny.content[0] as Record<string, unknown>).text as string;
      const selectedPage = text.match(/^\s*(\d+):.*\[selected\]\s*$/im);
      if (selectedPage) return Number(selectedPage[1]);
      const match = text.match(/(?:pageId|tabId|Page ID)\s*[:=]\s*(\d+)/i);
      if (match) return Number(match[1]);
    }
  }

  // Fallback: tool returned raw object (e.g. in tests or non-wrapped contexts)
  const id = parseId(resAny);
  if (id !== undefined) return id;
  const structuredId = parseId((resAny?.structuredContent || resAny?.meta) as unknown);
  if (structuredId !== undefined) return structuredId;

  return undefined;
}

type ParsedTab = {
  index: number;
  title?: string;
  url?: string;
  active?: boolean;
};

/**
 * Parses tab lists from a `get_tabs` tool result.
 * Supports both MCP content envelope and raw object result.
 */
export function parseTabsFromResult(toolResult: { result: unknown }): ParsedTab[] {
  const resAny = toolResult.result as Record<string, unknown> | null | undefined;

  const normalize = (value: unknown): ParsedTab[] => {
    if (!value || typeof value !== "object") return [];
    const tabs = (value as { tabs?: unknown[] }).tabs;
    if (!Array.isArray(tabs)) return [];
    return tabs
      .map((tab): ParsedTab | null => {
        if (!tab || typeof tab !== "object") return null;
        const t = tab as Record<string, unknown>;
        const index = typeof t.index === "number" ? t.index : undefined;
        if (index === undefined) return null;
        return {
          index,
          title: typeof t.title === "string" ? t.title : undefined,
          url: typeof t.url === "string" ? t.url : undefined,
          active: typeof t.active === "boolean" ? t.active : undefined,
        };
      })
      .filter((tab): tab is ParsedTab => tab !== null);
  };

  // Primary path: MCP content envelope
  if (resAny?.content && Array.isArray(resAny.content) && (resAny.content[0] as Record<string, unknown>)?.text) {
    try {
      const parsed = JSON.parse((resAny.content[0] as Record<string, unknown>).text as string);
      const tabs = normalize(parsed);
      if (tabs.length > 0) return tabs;
    } catch {
      // ignore and fall through
    }
  }

  // Fallback: raw object
  return normalize(resAny);
}
