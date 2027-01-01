// MCP 最小客户端（streamable HTTP）：initialize / tools/list / tools/call
// 仅用于工具探活，不参与业务执行链路。

export class McpClient {
  constructor(baseUrl, name) {
    this.baseUrl = baseUrl;
    this.name = name;
    this.sessionId = null;
    this.nextId = 1;
  }

  async _post(payload, { notify = false } = {}) {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (this.sessionId) headers['Mcp-Session-Id'] = this.sessionId;
    const res = await fetch(this.baseUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(120000),
    });
    const sid = res.headers.get('mcp-session-id');
    if (sid) this.sessionId = sid;
    const text = await res.text();
    if (notify) return { status: res.status, text };
    const json = parseMcpBody(text);
    if (!res.ok && !json) {
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    return { status: res.status, json, text };
  }

  async init() {
    const r = await this._post({
      jsonrpc: '2.0',
      id: this.nextId++,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'caselib-probe', version: '1.0' },
      },
    });
    await this._post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { notify: true });
    return r.json?.result;
  }

  async listTools() {
    const all = [];
    let cursor;
    for (let i = 0; i < 50; i++) {
      const r = await this._post({
        jsonrpc: '2.0',
        id: this.nextId++,
        method: 'tools/list',
        params: cursor ? { cursor } : {},
      });
      const result = r.json?.result || {};
      if (Array.isArray(result.tools)) all.push(...result.tools);
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    return all;
  }

  async callTool(name, args, timeoutMs = 60000) {
    const started = Date.now();
    const id = this.nextId++;
    try {
      const r = await this._post({
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name, arguments: args || {} },
      });
      const ms = Date.now() - started;
      if (r.json?.error) {
        return { ok: false, kind: 'rpc-error', ms, error: r.json.error, raw: r.text?.slice(0, 4000) };
      }
      const result = r.json?.result;
      if (!result) {
        return { ok: false, kind: 'no-result', ms, raw: r.text?.slice(0, 4000) };
      }
      const isError = result.isError === true;
      const contentText = (result.content || [])
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('\n');
      return {
        ok: !isError,
        kind: isError ? 'tool-error' : 'ok',
        ms,
        contentText,
        contentTextShort: contentText.slice(0, 8000),
        structured: result.structuredContent,
      };
    } catch (e) {
      return { ok: false, kind: 'exception', ms: Date.now() - started, error: String(e.message || e) };
    }
  }
}

function parseMcpBody(text) {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      /* fallthrough */
    }
  }
  // SSE: 取最后一个 data: 行
  const lines = trimmed.split(/\r?\n/);
  let last = null;
  for (const line of lines) {
    if (line.startsWith('data:')) {
      const payload = line.slice(5).trim();
      if (!payload) continue;
      try {
        last = JSON.parse(payload);
      } catch {
        /* ignore */
      }
    }
  }
  return last;
}
