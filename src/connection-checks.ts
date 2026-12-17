import type { ExecutionFactory, ModelSelection } from './harness/index.js';
import { recordModelTest } from './model-connections.js';
import type { AppConfig } from './config.js';
import { connectionFailure } from './connection-errors.js';
import type { ConnectionFailure, DesktopProviders, ModelCheck, NetworkCheck } from './protocol.js';

const suffixes = new Map([
  ['openai-completions', '/chat/completions'], ['openai-responses', '/responses'], ['anthropic-messages', '/v1/messages'],
]);

function probeUrl(endpoint?: { baseUrl: string; api: string }) {
  if (!endpoint || /[{}]/.test(endpoint.baseUrl)) return;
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
        const failure = connectionFailure(error, this.config, undefined, '无法连接服务地址。');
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
      outcome = { ok: false, ...connectionFailure(error, this.config) };
    }
    const result: ModelCheck = { ...outcome, id: selection.id, at: Date.now(), ms: elapsed(start) };
    recordModelTest(this.config, selection.provider, selection.id, result.ok);
    this.results.set(selection.provider, { ...this.get(selection.provider), modelCheck: result });
    return result;
  }
}
