import type { ExecutionFactory, ModelSelection } from './harness/index.js';
import { recordModelTest } from './model-connections.js';
import { redactError, type AppConfig } from './config.js';
import type { ConnectionFailure, DesktopProviders, ModelCheck, NetworkCheck } from './protocol.js';

const suffixes = new Map([
  ['openai-completions', '/chat/completions'], ['openai-responses', '/responses'], ['anthropic-messages', '/v1/messages'],
]);

function probeUrl(endpoint?: { baseUrl: string; api: string }) {
  if (!endpoint) return;
  const url = URL.parse(endpoint.baseUrl);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return;
  const suffix = suffixes.get(endpoint.api);
  if (suffix) {
    const path = url.pathname.replace(/\/+$/, '');
    url.pathname = path.endsWith(suffix) ? path : (endpoint.api === 'anthropic-messages' ? path.replace(/\/v1$/, '') : path) + suffix;
  }
  return url;
}

const elapsed = (start: number) => Math.round(performance.now() - start);

function describeFailure(detail: string, httpStatus?: number, fallback = '请求失败，请检查服务地址、凭据和模型。'): ConnectionFailure {
  const text = detail.toLowerCase();
  const status = httpStatus && httpStatus >= 400 ? httpStatus
    : Number(text.match(/(?:\bhttp(?:\s+status)?[\s:=]+|\bstatus(?:\s+code)?[\s:=]+|^)\s*([45]\d\d)\b/)?.[1]) || undefined;
  let message: string;
  if (/model_not_found|model.*(?:does not exist|not found)|模型不存在/.test(text)) message = '请检查模型 ID 或重新选择模型。';
  else if (/insufficient_quota|insufficient.balance|quota.exceeded|billing.hard.limit/.test(text)) message = '请求受到额度限制，请检查账户余额和用量。';
  else if (/invalid_api_key|incorrect api key|expired api key/.test(text)) message = 'API Key 无效或已过期，请检查密钥。';
  else if (/enotfound|eai_again|getaddrinfo|\bdns\b/.test(text)) message = '无法解析服务商地址。';
  else if (/econnrefused|connection refused/.test(text)) message = '连接被拒绝，请检查服务地址和端口。';
  else if (/(?:\b|_)(?:tls|ssl)(?:\b|_)|\bcert_|certificate/.test(text)) message = '安全连接建立失败，请检查证书和服务地址。';
  else if (/timeout|timed?\s*out|etimedout|aborted|超时/.test(text)) message = '服务响应超时，请稍后重试。';
  else {
    message = ({
      400: '请求参数或接口协议可能不兼容。',
      401: '服务商拒绝了认证，请检查 API Key 或登录状态。',
      403: '当前账户可能没有访问权限。',
      404: '接口地址或模型 ID 可能错误。',
      429: '请求受到频率或额度限制。',
    } as Record<number, string>)[status ?? 0] ?? (status && status >= 500 ? '服务商暂时异常，请稍后重试。'
      : fallback);
  }
  return { message, httpStatus: status, detail: detail.slice(0, 1500) || undefined };
}

function sanitizedDetail(error: unknown, config: AppConfig) {
  const value = error instanceof Error ? error : new Error(String(error));
  const cause = value.cause as NodeJS.ErrnoException | undefined;
  return redactError([value.message, cause?.code, cause?.message].filter(Boolean).join(' · '), config)
    .replace(/https?:\/\/[^\s"'<>]+/gi, '[地址已隐藏]')
    .replace(/((?:api[-_ ]?key|access[_-]token|refresh[_-]token|authorization|password|secret)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1[redacted]');
}

export class ConnectionChecks {
  private readonly results = new Map<string, { network?: NetworkCheck; modelCheck?: ModelCheck }>();
  constructor(private readonly config: AppConfig, private readonly factory: ExecutionFactory) {}

  get(provider: string) { return this.results.get(provider); }
  clear(provider: string) { this.results.delete(provider); }

  async network(selection: ModelSelection, relay?: DesktopProviders['relays'][number]) {
    const url = probeUrl(relay ?? await this.factory.modelEndpoint?.(selection));
    let result: NetworkCheck;
    if (!url) result = { state: 'unavailable', message: '无法可靠确定服务地址，请使用模型可用性测试。' };
    else {
      const start = performance.now();
      try {
        const response = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000) });
        const ms = elapsed(start);
        result = { state: ms <= 1500 ? 'reachable' : 'slow', ms, httpStatus: response.status };
      } catch (error) {
        const failure = describeFailure(sanitizedDetail(error, this.config), undefined, '无法连接服务地址。');
        result = { ...failure, state: 'unreachable' };
      }
    }
    this.results.set(selection.provider, { ...this.get(selection.provider), network: result });
    return result;
  }

  async model(selection: ModelSelection) {
    if (!this.factory.testModel) throw Error('当前执行器不支持连接测试');
    const start = performance.now();
    let outcome: { ok: true } | ({ ok: false } & ConnectionFailure);
    try {
      await this.factory.testModel(selection);
      outcome = { ok: true };
    } catch (error) {
      const status = (error as { httpStatus?: number } | undefined)?.httpStatus;
      outcome = { ok: false, ...describeFailure(sanitizedDetail(error, this.config), status) };
    }
    const result: ModelCheck = { ...outcome, id: selection.id, at: Date.now(), ms: elapsed(start) };
    if (result.ok) recordModelTest(this.config, selection.provider, selection.id);
    this.results.set(selection.provider, { ...this.get(selection.provider), modelCheck: result });
    return result;
  }
}
