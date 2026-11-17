import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import type { ModelConfig } from '../config.js';

// A connection override must not replace the model with a smaller text-only one.
// Detailed/custom protocol metadata remains in Pi's native models.json.
export function configureModel(runtime: ModelRuntime, config: ModelConfig): void {
  if (!config.baseUrl) return;
  const url = new URL(config.baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('模型 baseUrl 必须为不含凭据的 HTTP(S) 地址');
  const existing = runtime.getModel(config.provider, config.model);
  const capabilities = (model: NonNullable<typeof existing>) => ({
    input: model.input, reasoning: model.reasoning, contextWindow: model.contextWindow, maxTokens: model.maxTokens,
  });
  const matches = runtime.getModels().filter(model => model.id === config.model);
  // Borrow only capabilities, never another provider's headers, pricing or protocol quirks.
  const preset = matches[0] && matches.every(model => JSON.stringify(capabilities(model)) === JSON.stringify(capabilities(matches[0]!)))
    ? capabilities(matches[0]) : undefined;
  const input = config.input ?? existing?.input ?? preset?.input;
  const reasoning = config.reasoning ?? existing?.reasoning ?? preset?.reasoning;
  const contextWindow = config.contextWindow ?? existing?.contextWindow ?? preset?.contextWindow;
  const maxTokens = config.maxTokens ?? existing?.maxTokens ?? preset?.maxTokens;
  if (!input || reasoning === undefined || !contextWindow || !maxTokens) {
    throw new Error(`模型 ${config.provider}/${config.model} 缺少能力描述；请在 pi/models.json 配置，或在 model 中填写 input、reasoning、contextWindow、maxTokens。不会自动降为仅文本模型。`);
  }
  const api = config.api ?? existing?.api ?? 'openai-completions';
  const model = {
    ...existing, id: config.model, name: existing?.name ?? config.model,
    api, baseUrl: config.baseUrl, input, reasoning, contextWindow, maxTokens,
    cost: existing?.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  runtime.registerProvider(config.provider, {
    baseUrl: config.baseUrl, api, authHeader: existing ? runtime.getCompatibilityRequestConfig(existing).authHeader : true,
    // Pi replaces the provider's list when models is supplied. Preserve its other models.
    models: [...runtime.getAllModels(config.provider).filter(item => item.id !== config.model), model],
  });
}
