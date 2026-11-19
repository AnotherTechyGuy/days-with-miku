import { convertToLlm, serializeConversation, type ExtensionFactory, type AgentSession, type ModelRuntime } from '@earendil-works/pi-coding-agent';

export function personalContext(read: () => string | undefined): ExtensionFactory {
  return pi => {
    pi.on('context_with_system', event => {
      const first = event.messages[0], self = read();
      if (!self || first?.role !== 'system') return;
      return { messages: [{ ...first, sections: { ...first.sections, mikuSelf: '\n\n我.md\n' + self } }, ...event.messages.slice(1)] };
    });
  };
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
  async function tidy(prompt: string, forget?: string) {
    const usage = session.getContextUsage(), manager = session.sessionManager;
    if (!forget && (!usage?.tokens || usage.tokens < Math.min(100000, usage.contextWindow / 2))) return false;
    const leaf = manager.getLeafId(), projection = manager.buildSessionProjection();
    const turns = projection.entries.map((e,i) => e.sourceEntry.type === 'message' && e.sourceEntry.message.role === 'user' ? i : -1).filter(i=>i >= 0);
    const cut = forget ? projection.entries.length : turns.at(-3);
    if (cut === undefined || cut <= 0) return false;
    const before = projection.entries.slice(0, cut);
    if (!forget && !before.some(e => e.sourceEntry.type === 'message')) return false;
    const serialize = (entries: typeof before) => serializeConversation(convertToLlm(entries.flatMap(e=>e.messages).filter(m=>m.role !== 'system')));
    const result = await reflect(prompt, JSON.stringify({ earlier:serialize(before), recent:serialize(projection.entries.slice(cut)),
      ...(forget ? {explicitOmission:forget} : {}) }));
    const summary: unknown = forget ? JSON.parse(result.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')).summary : result;
    if (typeof summary !== 'string' || summary.trim() === 'NO_REPLY' || (!forget && !summary.trim()))
      throw new Error('没有生成可用的工作前情，保留原上下文');
    if (leaf !== manager.getLeafId() || session.isStreaming) return false;
    manager.appendCompaction(summary, projection.entries[cut]?.sourceEntry.id ?? null, usage?.tokens ?? 0, undefined, true);
    session.refreshContext();
    return true;
  }
  return { reflect, tidy, cancelMaintenance };
}
