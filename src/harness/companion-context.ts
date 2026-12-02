import { randomUUID } from 'node:crypto';
import { writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { companionToolGuide, handoffInput } from '../companion/index.js';
import type { AppTool } from './index.js';
import { piNative } from './native.js';
import { convertToLlm, serializeConversation, type ExtensionFactory, type AgentSession, type ModelRuntime } from '@earendil-works/pi-coding-agent';

export function companionContext(companionPrompt: string | undefined, tools: AppTool[] | undefined, notes: () => string | undefined,
  outreach: () => string | undefined, quoteInputs: () => readonly string[] | undefined): ExtensionFactory {
  const companion = ['## 陪伴', companionPrompt].filter(Boolean).join('\n\n');
  return pi => {
    pi.on('before_agent_start', ({systemPromptOptions}) => {
      systemPromptOptions.sections.companion = companion;
    });
    pi.on('context_with_system', (event, ctx) => {
      const active = new Set(pi.getActiveTools());
      for (const tool of pi.getAllTools()) if (tool.exposure === 'hidden') active.delete(tool.name);
      // Pi can update a named section later in a resumed conversation. Enrich the
      // current section only, keeping transient notebook text out of the transcript.
      const index = event.messages.findLastIndex(m => m.role === 'system' && !!m.sections?.companion);
      const first = event.messages[0];
      if (first?.role !== 'system' || index < 0) return;
      const messages = event.messages.slice();
      const { preamble, ...rest } = first.sections ?? {};
      const guide = companionToolGuide(active, tools ?? []);
      messages[0] = { ...first, sections: { ...(preamble !== undefined && { preamble }), worktools: guide, ...rest } };
      const body = [companion, notes(), outreach()].filter(Boolean).join('\n\n');
      const last = messages[index];
      if (last?.role === 'system') messages[index] = { ...last, sections: { ...last.sections, companion: '<companion>\n' + body + '\n</companion>' } };
      const quotable = new Set(quoteInputs());
      if (quotable.size) {
        // Pi clones the projected messages before the hook, so match by timestamp and content.
        const sources = ctx.sessionManager.buildSessionProjection().entries.flatMap(({ sourceEntry, messages: projected }) => {
          if (sourceEntry.type !== 'message' || sourceEntry.message.role !== 'user') return [];
          const [message] = projected;
          if (message?.role !== 'user' || !isDeepStrictEqual(message, sourceEntry.message)) return [];
          const text = typeof message.content === 'string' ? message.content
            : message.content.filter(part => part.type === 'text').map(part => part.text).join('\n');
          return quotable.has(text) ? [{ id: sourceEntry.id, message }] : [];
        });
        for (const [i, message] of messages.entries()) {
          if (message.role !== 'user') continue;
          const position = sources.findIndex(candidate => candidate.message.timestamp === message.timestamp && isDeepStrictEqual(candidate.message.content, message.content));
          if (position < 0) continue;
          const [source] = sources.splice(position, 1);
          const label = `[u${source!.id}] `;
          if (typeof message.content === 'string') messages[i] = { ...message, content: label + message.content };
          else {
            const firstText = message.content.findIndex(part => part.type === 'text');
            messages[i] = { ...message, content: message.content.map((part, index) =>
              index === firstText && part.type === 'text' ? { ...part, text: label + part.text } : part) };
          }
        }
      }
      return { messages };
    });
  };
}

export async function promptReview(session: AgentSession, conversation: string) {
  const model = session.model;
  if (!model) throw new Error('回顾会话还没有模型');
  const reserve = Math.min(session.settingsManager.getCompactionSettings(model).reserveTokens, model.maxTokens);
  const estimatedTokens = Math.ceil((Buffer.byteLength(session.systemPrompt) + Buffer.byteLength(conversation)) / 3);
  if (estimatedTokens < model.contextWindow - reserve) {
    await session.prompt(conversation, {expandPromptTemplates:false});
  } else {
    // An oversized first input cannot be compacted by Pi. Its native tools can read a file in parts.
    const path = join(tmpdir(),'miku-review-' + randomUUID() + '.txt');
    await writeFile(path,conversation,{flag:'wx',mode:0o600});
    try {
      await session.prompt('这段聊天太长，放在这里了。分段读到最后，再写手记。\n' + path,{expandPromptTemplates:false});
    } finally { await rm(path,{force:true}); }
  }
  const last = session.messages.at(-1);
  if (last?.role !== 'assistant' || last.stopReason !== 'stop')
    throw new Error(last?.role === 'assistant' && last.errorMessage || '回顾没有完成');
}

// These calls never send a synthetic turn through the live agent or call its tools.
export function companionMaintenance(session: AgentSession, runtime: ModelRuntime) {
  let pending: AbortController | undefined;
  function cancelMaintenance() { pending?.abort(); }
  async function reflect(prompt: string, material: string) {
    if (!session.model || session.isStreaming || pending) throw new Error('主对话还在忙');
    const controller = new AbortController();
    pending = controller;
    try {
      const answer = await runtime.completeSimple(session.model, { systemPrompt: prompt, messages: [
        { role:'user', content: material, timestamp:Date.now() },
      ] }, { signal: controller.signal });
      controller.signal.throwIfAborted();
      if (answer.stopReason !== 'stop') throw new Error(answer.errorMessage ?? '整理未完成');
      return answer.content.filter(p=>p.type === 'text').map(p=>p.text).join('').trim();
    } finally { pending = undefined; }
  }
  async function tidy(prompt: string) {
    const usage = session.getContextUsage(), manager = session.sessionManager;
    if (!usage?.tokens || usage.tokens < usage.contextWindow * 0.7) return false;
    const leaf = manager.getLeafId();
    const prepared = (await piNative()).prepareCompaction(manager.getBranch(), session.settingsManager.getCompactionSettings(session.model));
    if (!prepared || leaf !== manager.getLeafId() || session.isStreaming) return false;
    const { messagesToSummarize, turnPrefixMessages, previousSummary, firstKeptEntryId } = prepared;
    const earlier = serializeConversation(convertToLlm([...messagesToSummarize, ...turnPrefixMessages]));
    if (!earlier.trim()) return false;
    const summary = await reflect(prompt, handoffInput(earlier, previousSummary));
    if (!summary.trim() || summary.trim() === 'NO_REPLY')
      throw new Error('没有生成可用的工作前情，保留原上下文');
    if (leaf !== manager.getLeafId() || session.isStreaming) return false;
    manager.appendCompaction(summary, firstKeptEntryId, usage.tokens, undefined, true);
    session.refreshContext();
    return true;
  }
  return { tidy, cancelMaintenance };
}
