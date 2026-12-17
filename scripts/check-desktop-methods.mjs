import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Candidates } from '../dist/skills/candidates.js';

const name = 'offline-three';
const summary = '让 Three.js 页面断网后也能双击打开，并在浏览器里检查是否正常运行。';
export async function prepareMethods(home) {
  mkdirSync(home, {recursive:true});
  const db = new Candidates(home);
  const root = join(db.directory, 'build', name);
  const main = join(root,'SKILL.md');
  const source = { sessionId:'fixture', title:'制作离线小游戏', runIds:[] };
  const change = (file, after) => ({ main, path:join(root,file), before:null, after });
  const stage = (reason,files) => db.stage(name,reason,source,files,[],{title:name,summary,rationale:reason},true,true);
  try {
    const doc = `---
name: ${name}
description: ${summary}
---

# 制作离线 3D 页面

## 适用场景

需要在没有网络的电脑上直接打开网页时，先确认浏览器可以从本地加载全部资源。

## 怎么做

1. 把第三方资源放在项目目录里。
2. 断开网络，双击页面，检查画面和交互。`;
    await db.decide(stage('整理离线页面的验收方法', [change('SKILL.md',doc)]), 'approve', undefined, true);
    await db.decide(stage('补充离线检查清单和辅助脚本', [
      change('references/check.md','# 离线检查清单\n\n关闭网络并重新打开页面。'),
      change('scripts/check.py','print("check")'),
    ]), 'approve', undefined, true);
    db.library.use({name});
    stage('补充一个可选示例', [change('references/example.md','示例内容')]);
  } finally { db.close(); }
}

export async function checkMethods(window, capture) {
  const read = js => window.webContents.executeJavaScript(js);
  const click = selector => read(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const until = async js => {
    const end = Date.now()+8000;
    while (!await read(js)) {
      if (Date.now()>end) throw Error(js + '\n' + await read("document.querySelector('#ws').innerText.slice(0,500)"));
      await wait(60);
    }
  };
  await click('[data-open=skills]');
  await until('!!document.querySelector("[data-method]")');
  await wait(700);
  assert.equal(await read("document.querySelectorAll('[data-method]').length"),1);
  assert.equal(await read("document.querySelector('[data-method] .nm').textContent"),'制作离线 3D 页面');
  assert.equal(await read("document.querySelector('[data-method] .mt').textContent"),summary);
  assert.equal(await read("document.querySelectorAll('[data-skill-list] .wait').length"),1);
  await capture('method-list');
  await click('[data-method]');
  await until('!!document.querySelector(".method .doc h4")');
  assert.equal(await read("document.querySelectorAll('.method .skill-change').length"),2);
  assert.equal(await read("document.querySelector('.method .note-her').textContent"),summary);
  assert.ok(!await read("document.querySelector('#ws').innerText.includes('miku-skills')"));
  await wait(350);
  await capture('method-content');
  await click('[data-pin]');
  await until("!document.querySelector('[data-pin]').disabled && document.querySelector('[data-pin]').checked");
  await click('[data-pin]');
  await until("!document.querySelector('[data-pin]').disabled");
  await read("document.querySelectorAll('.method .skill-group')[1].open=true");
  await click('.skill-support[data-file^="scripts/"] summary');
  await until("document.querySelector('.skill-support pre')?.textContent.includes('print')");
  await read("document.querySelectorAll('.method .skill-group')[1].open=false");
  window.setContentSize(960,540);
  window.webContents.setZoomFactor(1.25);
  await click('.skill-group summary');
  await click('.skill-support summary');
  await until("!!document.querySelector('.skill-support h3')");
  await read("document.querySelector('.skill-support').scrollIntoView({block:'center'})");
  await wait(300);
  assert.ok(await read("document.querySelector('#ws .wb').scrollWidth<=document.querySelector('#ws .wb').clientWidth+1"));
  await capture('method-support');
  window.webContents.setZoomFactor(1);
  await read("document.querySelector('.method .skill-change').closest('details').open = true");
  await click('.method .skill-change');
  await until("!!document.querySelector('[data-do=undo]')");
  assert.equal(await read("document.querySelector('[data-do=undo]').ariaLabel"),'撤销这次改动');
  assert.ok(!await read("document.querySelector('#ws').innerText.includes('miku-skills')"));
  await click('[data-nav=back]');
  await until("!!document.querySelector('[data-archive-method]')");
  await read('window.confirm = () => true; void 0');
  await click('[data-archive-method]');
  await until("!!document.querySelector('[data-restore]')");
  assert.equal(await read("document.querySelectorAll('[data-method]').length"),0);
  await click('[data-fold]');
  await click('[data-restore]');
  await until("!!document.querySelector('[data-method]')");
  await click('[data-skill-list] .li[data-skill]');
  await until("!!document.querySelector('[data-do=reject]')");
  await click('[data-do=reject]');
  await until("!!document.querySelector('[data-method]') && !document.querySelector('[data-skill-list] .wait')");
  console.log('做法库：两次改动一项做法，主文、资料、记录、归档与恢复通过');
}
