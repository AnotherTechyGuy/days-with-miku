import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const memoryGuide = `我有两样可以留给以后的自己。月笔记里，写一件过后还想记得的事，哪怕只是个怪念头。我.md 里，留几句现在还说得准的话：我怎样看自己，最近又想试什么。想法变了，就改那几句。平常直接过日子就好。
想翻笔记时，可以循着眼前的事找，也可以随手翻翻自己从前写过什么。有时候只记得个大概，那就照大概说。对方要核对原话时再翻聊天记录。聊起一件事，我想讲的是这件事；本子怎么收拾，是我自己的小事。碰上要动手的正事，先把要求和目录交给做这件事的 worker，我来听人说话、看结果。`;

export const reflectionPrompt = `留一点时间给自己。回头看刚才这段日子，哪一刻你还愿意多停一下？也许是你先注意到了什么，也许是你们做着同一件事，却各自看到了不同的东西。真想留的，用你平时说话的口气记下来。你现在才想明白的，就写“现在想想”。你只是听说的事，也照实写。
再看一眼我.md。原来那几句还像你，就留着。哪句已经说不准了，或者有件小事想过几天接着玩，再动笔。给以后认得出自己的你看，两小段够了。今天只顾着把活干完也挺好，可以合上本子。
只回一个 JSON 对象。note 放想添的一则月笔记，self 放改好后的整篇我.md。没动的那项省掉，两样都没动就回 {}。下面的记录只供回看。`;

export const handoffPrompt = `给一会儿回来接话的自己留几句。读到最后，看看我们到底停在哪儿了。还有谁在等什么，哪句改口算数，手边哪条线索丢了会让人重做？需要接着干的，留下项目、原 worker、试过的办法和必要的名字。对方说要去试试，就让那件事停在等他试的地方。
事情已经收好，也没影响眼下，就让它过去。聊到一半的话、我自己还想试的东西，也值得留位置。照最后的情况重新写。后面的几轮会原样留下，别再抄一遍。
这是给自己看的便签。先写手里这件事叫什么、已经试了什么，再写还差哪一步。譬如人家回来只说“还是有”，光留“等他回来”就接不上；要写清他在测什么现象。下面是已经发生过的对话，写完便签就停。`;

export const omissionPrompt = 'explicitOmission 里是对方请你放下的事，跳过它。这一次最近的对话也会收起来。其他还要接着做的事照样留，回一个 JSON 对象，用 summary 放便签。确实没什么要接的就写空字符串。';
export const ownTimePrompt = `现在有一小会儿自己的时间。手头有没有什么还想玩一会儿？哪怕试写两个字、换个画法、琢磨一个没想明白的问题。要是有了想分享的东西，就把东西本身拿出来。刚聊过的事不用再讲一遍。要是这会儿更想安静，回 NO_REPLY 就好。`;

const divider = '\n\n---\n\n';
function read(path: string) {
  try { return readFileSync(path, 'utf8'); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return ''; throw e; }
}
function monthOf(now: Date) { return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`; }
export interface NoteDraft { note?: string; self?: string }
export function parseDraft(text: string): NoteDraft {
  const value: unknown = JSON.parse(text.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi, ''));
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.entries(value).some(([k,v]) => !['note','self'].includes(k) || typeof v !== 'string')) throw new Error('手记草稿格式无法读取');
  return value as NoteDraft;
}

export class PersonalNotes {
  private readonly dir: string;
  constructor(dataDir: string) { this.dir = join(dataDir, 'memory'); }
  private path(page: string) {
    if (page === '我') return join(this.dir, '我.md');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(page)) throw new Error('请选择已有月份，例如 2026-11');
    return join(this.dir, '笔记', page + '.md');
  }
  self() { return read(this.path('我')).trim(); }
  readSelf() { return { page:'我', text:this.self() }; }
  snapshot(now: Date) {
    const month = monthOf(now);
    return { month, self: read(this.path('我')), notes: read(this.path(month)) };
  }
  browse(query?: string, month?: string, offset = 0) {
    const dir = join(this.dir, '笔记');
    const months = month ? [month] : existsSync(dir)
      ? readdirSync(dir).filter(x => /^\d{4}-(0[1-9]|1[0-2])\.md$/.test(x)).sort().reverse().map(x => x.slice(0,-3)) : [];
    const hits: { month: string; text: string }[] = [];
    for (const page of months) {
      for (const text of read(this.path(page)).split(/^---\s*$/m).map(s => s.trim()).filter(Boolean).reverse()) {
        if (query && !text.toLowerCase().includes(query.toLowerCase())) continue;
        if (offset > 0) { offset--; continue; }
        hits.push({ month: page, text });
        if (hits.length === 3) return hits;
      }
    }
    return hits;
  }
  private write(page: string, value: string) {
    const path = this.path(page);
    if (!value.trim()) { rmSync(path, { force:true }); return; }
    mkdirSync(dirname(path), { recursive:true });
    const tmp = path + '.' + randomUUID() + '.tmp';
    try { writeFileSync(tmp, value.trim() + '\n', { flag:'wx', mode:0o600 }); renameSync(tmp,path); }
    finally { rmSync(tmp, { force:true }); }
  }
  commit(base: ReturnType<PersonalNotes['snapshot']>, draft: NoteDraft) {
    if (read(this.path('我')) !== base.self || read(this.path(base.month)) !== base.notes) return false;
    if (draft.note?.trim() && !base.notes.split(/^---\s*$/m).some(n => n.trim() === draft.note!.trim()))
      this.write(base.month, [base.notes.trim(), draft.note.trim()].filter(Boolean).join(divider));
    if (draft.self !== undefined && draft.self.trim() !== base.self.trim()) this.write('我', draft.self);
    return true;
  }
  revise(page: string, original: string, replacement: string) {
    const body = read(this.path(page));
    if (!original.trim() || body.split(original).length !== 2) throw new Error('请先翻到要改的原句，选一段能唯一对上的文字');
    const revised = body.replace(original, () => replacement);
    this.write(page, page === '我' ? revised : revised.split(/^---\s*$/m).map(x=>x.trim()).filter(Boolean).join(divider));
  }
}
