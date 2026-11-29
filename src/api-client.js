import { getStContext } from './memory-bridge.js';

const ST_GENERATE_URL = '/api/backends/chat-completions/generate';
const ST_STATUS_URL = '/api/backends/chat-completions/status';
const DEFAULT_TIMEOUT_SEC = 120;
const ACU_INTERNAL_FETCH_SYM = Symbol.for('acu.internal-generation-fetch');

export class PlannerApiError extends Error {
  constructor(message, status = undefined) {
    super(message);
    this.name = 'PlannerApiError';
    this.status = status;
  }
}

export function normalizeBaseUrl(url) {
  const u = String(url ?? '').trim().replace(/\/+$/, '');
  if (!u) return '';
  if (/\/chat\/completions$/i.test(u)) return u.replace(/\/chat\/completions$/i, '');
  if (/\/models$/i.test(u)) return u.replace(/\/models$/i, '');
  if (/^https?:\/\/[^/?#]+$/i.test(u)) return `${u}/v1`;
  return u;
}

function alternateBaseUrl(url) {
  return /\/v1$/i.test(url) ? url.replace(/\/v1$/i, '') : `${url}/v1`;
}

export function extractModelIdsFromResponse(data) {
  const rawList = Array.isArray(data?.data)
    ? data.data
    : Array.isArray(data?.models)
      ? data.models
      : Array.isArray(data)
        ? data
        : [];

  const seen = new Set();
  const ids = [];
  for (const item of rawList) {
    const id = typeof item === 'string'
      ? item.trim()
      : String(item?.id || item?.name || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  ids.sort((a, b) => a.localeCompare(b));
  return ids;
}

async function fetchModelsAtBaseUrl(ctx, baseUrl, key, signal) {
  const headers = typeof ctx?.getRequestHeaders === 'function'
    ? ctx.getRequestHeaders()
    : { 'Content-Type': 'application/json' };

  const resp = await fetch(ST_STATUS_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      chat_completion_source: 'openai',
      reverse_proxy: baseUrl,
      proxy_password: key || '',
    }),
    signal,
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new PlannerApiError(`拉取模型失败 (${resp.status}): ${errText.slice(0, 200)}`, resp.status);
  }

  const data = await resp.json();
  if (data?.error) {
    const msg = typeof data.error === 'string' ? data.error : data.error.message || '接口返回错误';
    throw new PlannerApiError(`拉取模型失败：${msg}`);
  }
  return extractModelIdsFromResponse(data);
}

/**
 * Fetches available model IDs from an OpenAI-compatible endpoint via SillyTavern's server proxy.
 * Automatically retries alternating `/v1` suffix when the first URL returns 404/405.
 */
export async function fetchCustomApiModels({ url, key, timeoutSec = 30 } = {}) {
  const ctx = getStContext();
  if (!ctx) throw new PlannerApiError('SillyTavern 上下文尚未就绪');

  const baseUrl = normalizeBaseUrl(url);
  if (!baseUrl) {
    throw new PlannerApiError('请先填写 API Base URL 再拉取模型列表。');
  }

  return withTimeout(timeoutSec, undefined, '拉取模型列表', async signal => {
    try {
      const models = await fetchModelsAtBaseUrl(ctx, baseUrl, key, signal);
      if (models.length) return models;
      const alt = alternateBaseUrl(baseUrl);
      if (alt !== baseUrl) {
        const altModels = await fetchModelsAtBaseUrl(ctx, alt, key, signal).catch(() => []);
        if (altModels.length) return altModels;
      }
      throw new PlannerApiError('接口连通但未返回任何模型，请确认该地址支持 /models 或手动填写模型名。');
    } catch (err) {
      if (err instanceof PlannerApiError && (err.status === 404 || err.status === 405)) {
        const alt = alternateBaseUrl(baseUrl);
        if (alt !== baseUrl) {
          const altModels = await fetchModelsAtBaseUrl(ctx, alt, key, signal);
          if (altModels.length) return altModels;
        }
      }
      throw err;
    }
  });
}

export function listConnectionProfiles() {
  const ctx = getStContext();
  const profiles = ctx?.extensionSettings?.connectionManager?.profiles;
  if (!Array.isArray(profiles)) return [];
  return profiles
    .filter(p => p && typeof p.id === 'string' && p.id.trim())
    .map(p => ({
      id: p.id,
      name: String(p.name || p.id),
      api: String(p.api || ''),
      model: String(p.model || ''),
    }));
}

async function withTimeout(timeoutSec, externalSignal, label, task) {
  const sec = Number.isFinite(Number(timeoutSec)) && Number(timeoutSec) > 0
    ? Math.floor(Number(timeoutSec))
    : DEFAULT_TIMEOUT_SEC;

  const ctrl = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => ctrl.abort();
  if (externalSignal?.aborted) {
    onExternalAbort();
  } else {
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, Math.max(2000, sec * 1000));

  try {
    return await task(ctrl.signal);
  } catch (err) {
    if (timedOut) {
      throw new PlannerApiError(`${label}超时 (>${sec}s)`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

function extractTextFromResponse(data) {
  if (typeof data === 'string') return data.trim();
  if (!data || typeof data !== 'object') return '';

  if (typeof data.content === 'string') return data.content.trim();
  if (typeof data.text === 'string') return data.text.trim();

  const choice = data.choices?.[0];
  if (choice) {
    if (typeof choice.message?.content === 'string') return choice.message.content.trim();
    if (Array.isArray(choice.message?.content)) {
      const joined = choice.message.content
        .map(part => (typeof part === 'string' ? part : part?.text ?? ''))
        .join('');
      if (joined.trim()) return joined.trim();
    }
    if (typeof choice.text === 'string') return choice.text.trim();
  }

  if (Array.isArray(data.content)) {
    const joined = data.content.map(c => c?.text ?? '').join('');
    if (joined.trim()) return joined.trim();
  }

  return '';
}

async function readSseStream(resp) {
  const reader = resp.body?.getReader();
  if (!reader) {
    const data = await resp.json().catch(() => null);
    return extractTextFromResponse(data);
  }

  const decoder = new TextDecoder();
  let buf = '';
  let out = '';

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        const json = JSON.parse(payload);
        if (json?.error) {
          throw new PlannerApiError(json.error.message || '副 API 流式返回错误');
        }
        const delta = json?.choices?.[0]?.delta?.content
          ?? json?.choices?.[0]?.message?.content
          ?? json?.choices?.[0]?.text;
        if (typeof delta === 'string') out += delta;
      } catch (err) {
        if (err instanceof PlannerApiError) throw err;
      }
    }
  }

  return out.trim();
}

export function buildCustomProxyBody(customApi, messages, stream) {
  const reverseProxy = normalizeBaseUrl(customApi.url);
  const effort = String(customApi.reasoningEffort || '').trim();
  const common = {
    model: String(customApi.model || '').trim(),
    messages,
    temperature: Number.isFinite(Number(customApi.temperature)) ? Number(customApi.temperature) : 0.7,
    max_tokens: Number.isFinite(Number(customApi.maxTokens)) ? Number(customApi.maxTokens) : 4096,
    stream: Boolean(stream),
    tool_choice: 'none',
    presence_penalty: 0,
    frequency_penalty: 0,
  };

  const body = effort
    ? {
        chat_completion_source: 'custom',
        custom_url: reverseProxy,
        custom_include_headers: JSON.stringify({ Authorization: `Bearer ${customApi.key || ''}` }),
        custom_include_body: JSON.stringify({ reasoning_effort: effort }),
        ...common,
      }
    : {
        chat_completion_source: 'openai',
        reverse_proxy: reverseProxy,
        proxy_password: customApi.key || '',
        ...common,
      };

  const excludeList = Array.isArray(customApi.excludeParams)
    ? customApi.excludeParams
    : String(customApi.excludeParams || '').split(/[,，\s]+/);
  for (const key of excludeList) {
    const k = String(key || '').trim();
    if (k && !['chat_completion_source', 'reverse_proxy', 'custom_url', 'messages', 'model'].includes(k)) {
      delete body[k];
    }
  }

  return body;
}

async function callViaConnectionProfile(ctx, settings, messages, signal) {
  const service = ctx?.ConnectionManagerRequestService;
  if (!service || typeof service.sendRequest !== 'function') {
    throw new PlannerApiError('当前 SillyTavern 未启用 Connection Manager 服务，请改用「独立 OpenAI API」或「复用主 API」模式。');
  }

  const profileId = String(settings.connectionProfileId || '').trim();
  if (!profileId) {
    throw new PlannerApiError('请先在设置中选择一个酒馆连接配置（Connection Profile）。');
  }

  const maxTokens = Number(settings.customApi?.maxTokens) || 4096;
  const timeoutSec = Number(settings.customApi?.timeoutSec) || DEFAULT_TIMEOUT_SEC;

  return withTimeout(timeoutSec, signal, 'Connection Profile 规划请求', async reqSignal => {
    const res = await service.sendRequest(
      profileId,
      messages,
      maxTokens,
      {
        stream: false,
        signal: reqSignal,
        extractData: true,
        includePreset: false,
        includeInstruct: false,
      },
      { tool_choice: 'none' },
    );
    const content = extractTextFromResponse(res);
    if (!content) {
      throw new PlannerApiError('Connection Profile 规划模型返回了空内容');
    }
    return content;
  });
}

async function callViaCustomOpenAi(ctx, settings, messages, signal) {
  const customApi = settings.customApi || {};
  const reverseProxy = normalizeBaseUrl(customApi.url);
  if (!reverseProxy || !String(customApi.model || '').trim()) {
    throw new PlannerApiError('独立规划 API 配置不完整，请填写 API Base URL 和模型名称。');
  }

  const stream = Boolean(customApi.stream);
  const body = buildCustomProxyBody(customApi, messages, stream);
  const headers = typeof ctx?.getRequestHeaders === 'function'
    ? ctx.getRequestHeaders()
    : { 'Content-Type': 'application/json' };

  return withTimeout(customApi.timeoutSec, signal, '独立规划 API 请求', async reqSignal => {
    const resp = await fetch(ST_GENERATE_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: reqSignal,
      // Inform third-party fetch interceptors (e.g., shujuku zero-layer) that this is a non-prose planner request
      [ACU_INTERNAL_FETCH_SYM]: true,
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new PlannerApiError(`独立规划 API 请求失败 (${resp.status}): ${errText.slice(0, 300)}`, resp.status);
    }

    if (stream) {
      const content = await readSseStream(resp);
      if (!content) throw new PlannerApiError('独立规划 API 流式返回空内容');
      return content;
    }

    const data = await resp.json();
    if (data?.error) {
      throw new PlannerApiError(data.error.message || '独立规划 API 返回错误');
    }

    const content = extractTextFromResponse(data);
    if (!content) throw new PlannerApiError('独立规划 API 返回空内容');
    return content;
  });
}

async function callViaCurrentMainApi(ctx, messages) {
  if (typeof ctx?.generateRaw !== 'function') {
    throw new PlannerApiError('当前 SillyTavern 上下文不支持 generateRaw，请改用 Connection Profile 或独立 API。');
  }

  const systemParts = [];
  const promptParts = [];
  for (const m of messages) {
    if (m.role === 'system') {
      systemParts.push(m.content);
    } else if (m.role === 'assistant') {
      promptParts.push(`[Assistant]\n${m.content}`);
    } else {
      promptParts.push(m.content);
    }
  }

  const content = await ctx.generateRaw({
    systemPrompt: systemParts.join('\n\n'),
    prompt: promptParts.join('\n\n'),
    quietToLoud: false,
    skipWIAN: true,
  });

  const text = String(content || '').trim();
  if (!text) {
    throw new PlannerApiError('复用主 API 规划返回了空内容');
  }
  return text;
}

export async function requestPlannerCompletion(settings, messages, { signal } = {}) {
  const ctx = getStContext();
  if (!ctx) throw new PlannerApiError('SillyTavern 上下文尚未就绪');

  const mode = settings.apiMode || 'connection_profile';
  if (mode === 'connection_profile') {
    return callViaConnectionProfile(ctx, settings, messages, signal);
  }
  if (mode === 'custom_openai') {
    return callViaCustomOpenAi(ctx, settings, messages, signal);
  }
  return callViaCurrentMainApi(ctx, messages);
}

export async function testPlannerConnection(settings) {
  const testMessages = [
    { role: 'system', content: '你是连接测试助手，请只回复 OK 两个字母。' },
    { role: 'user', content: 'ping' },
  ];
  const startedAt = Date.now();
  const reply = await requestPlannerCompletion(settings, testMessages);
  return {
    ok: true,
    elapsedMs: Date.now() - startedAt,
    preview: reply.slice(0, 80),
  };
}
