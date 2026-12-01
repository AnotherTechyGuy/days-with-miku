// Prototype content: tasks, documents, her works and the scripted replies.
// Everything here is sample data; the real app reads it from the backend over HTTP/SSE.

export const playlists = [
  {name:'MOONGATE / FM', foot:'LATE SHIFT', tracks:[
    {title:'Night Transit', artist:'Moongate FM', no:'039', len:214},
    {title:'Window Rain', artist:'Moongate FM', no:'040', len:187},
    {title:'Last Train', artist:'Moongate FM', no:'041', len:242},
    {title:'Course 03', artist:'Moongate FM', no:'042', len:198},
  ]},
  {name:'我的音乐', foot:'D:\\Music', tracks:[
    {title:'夜班电车', artist:'本地文件', no:'01', len:230},
    {title:'雨夜 · 窗边', artist:'环境声', no:'02', len:600},
    {title:'空调外机', artist:'环境声', no:'03', len:600},
  ]},
];

const s = (ic, v, o, extra = {}) => ({ic, v, o, ...extra});
export const reportSteps = {
  done: [
    s('file', '读取', 'src/report/export.ts 等 4 个文件'),
    s('search', '搜索', '"exportRows"', {tail:'3 处引用'}),
    s('edit', '修改', 'src/report/export.ts', {out:[['ad','+ if (month) rows = rows.filter(r => r.month === month)'],['ad','+ const name = `report-${month ?? "all"}.csv`']]}),
    s('term', '运行', 'npm test', {tail:'14 项通过'}),
  ],
  next: [
    s('edit', '修改', 'src/report/list.tsx', {out:[['ad','+ <MonthFilter value={month} onChange={setMonth} />'],['rm','- <ExportButton rows={rows} />'],['ad','+ <ExportButton rows={rows} month={month} />']]}),
    s('edit', '修改', 'test/export.test.ts', {out:[['ad','+ it("不选月份时导出全部", () => { … })']]}),
    s('term', '运行', 'npm test', {tail:'16 项通过'}),
    s('globe', '打开', 'localhost:5173/report', {tail:'截图已保存'}),
  ],
};

export function initialTasks() {
  return [
    {id:'blog', name:'博客配图', proj:'blog', status:'wait', detail:'做了三张，等你挑一张', time:'5 分钟前', kind:'images'},
    {id:'report', name:'报表按月筛选', proj:'days-with-miku', status:'run', kind:'page', steps:[...reportSteps.done], queue:[...reportSteps.next], started:Date.now() - 4 * 60e3, pace:13000,
      finish:'加好了。列表页能按月筛，导出跟着走；不选月份还是导出全部，文件名带上了月份。'},
    {id:'deps', name:'升级依赖', proj:'days-with-miku', status:'done', detail:'改了 3 个文件 · 测试通过', time:'12:40', kind:'diff', steps:[
      s('file', '读取', 'package.json'), s('term', '运行', 'npm outdated', {tail:'2 个可升级'}),
      s('edit', '修改', 'package.json'), s('term', '运行', 'npm install'), s('edit', '修改', 'src/server.ts'), s('term', '运行', 'npm test', {tail:'14 项通过'})]},
    {id:'weekly', name:'十一月周报', proj:'blog', status:'done', detail:'一篇文档', time:'10:15', kind:'doc', doc:'weekly'},
  ];
}
export const olderTasks = [
  {id:'old1', name:'整理下载文件夹', proj:'Downloads', status:'done', detail:'归到 6 个文件夹', time:'11-27', kind:'doc', doc:'downloads'},
  {id:'old2', name:'登录页样式', proj:'days-with-miku', status:'done', detail:'改了 2 个文件', time:'11-26', kind:'diff'},
  {id:'old3', name:'查 Three.js 阴影抖动', proj:'days-with-miku', status:'stopped', detail:'停下了', time:'11-25', kind:'doc', steps:[s('search','搜索','three.js shadow acne'), s('globe','打开','threejs.org/docs')]},
];

export const diffs = {
  deps: [
    {file:'package.json', add:3, rm:3, lines:[['ct','@@ "dependencies"'],['rm','-    "three": "0.171.0",'],['ad','+    "three": "0.172.0",'],['rm','-    "yaml": "2.8.1"'],['ad','+    "yaml": "2.9.0"'],['ct','@@ "devDependencies"'],['rm','-    "tsx": "4.22.3",'],['ad','+    "tsx": "4.23.15",']]},
    {file:'src/server.ts', add:2, rm:1, lines:[['ct','@@ 41,6 @@ export async function start()'],['rm','-  const doc = YAML.parse(text)'],['ad','+  const doc = YAML.parse(text, {uniqueKeys: false})'],['ad','+  if (!doc) return defaults']]},
    {file:'package-lock.json', add:41, rm:38, lines:[['ct','… 79 行版本号变动，已折叠']]},
  ],
  generic: [
    {file:'src/app.ts', add:6, rm:2, lines:[['ct','@@ 12,8 @@'],['rm','-  const items = load()'],['ad','+  const items = load().filter(Boolean)'],['ad','+  // 空记录不再显示'],['ct','  render(items)']]},
    {file:'test/app.test.ts', add:9, rm:0, lines:[['ad','+ it("跳过空记录", () => {'],['ad','+   expect(render([null, a])).toHaveLength(1)'],['ad','+ })']]},
  ],
};

export const docs = {
  plan: {title:'导出按月筛选 · 方案', html:`
    <h4>目标</h4>
    <p>导出时可以只导某个月，不选月份时仍然导出全部，保持现有用法不变。</p>
    <h4>两种做法</h4>
    <table><thead><tr><th></th><th>方案一</th><th>方案二</th></tr></thead><tbody>
      <tr><td>入口</td><td>导出前弹窗</td><td>列表页筛选</td></tr>
      <tr><td>改动</td><td>2 个文件</td><td>3 个文件</td></tr>
      <tr><td>以后加季度</td><td>要重做</td><td>直接加选项</td></tr></tbody></table>
    <h4>我的建议</h4>
    <ol><li>采用方案二，筛选和导出用同一个条件</li><li>文件名带上月份，例如 report-2026-11.csv</li><li>补一条“不选月份时导出全部”的测试</li></ol>`},
  weekly: {title:'十一月周报', html:`
    <h3>十一月周报</h3>
    <p>这个月主要把桌面版的房间和镜头定下来了，聊天和任务面板有了第一版设计。</p>
    <h4>做完的</h4>
    <ul><li>夜间房间定稿，主镜头换成 40 mm</li><li>手机聊天的一整套动作：拿起、阅读、回信、放回</li><li>CRT 选歌和展板两个近景镜头</li></ul>
    <h4>下个月</h4>
    <ul><li>把原型接到真实的后端</li><li>补上空闲和睡觉的实时动作</li></ul>`},
  downloads: {title:'整理下载文件夹', html:`
    <h3>下载文件夹整理好了</h3>
    <p>一共 214 个文件，按类型放进了 6 个文件夹。重复的 9 个安装包放进了“可以删除”，没有直接删。</p>
    <table><thead><tr><th>文件夹</th><th>数量</th></tr></thead><tbody>
      <tr><td>文档</td><td>58</td></tr><tr><td>图片</td><td>73</td></tr><tr><td>安装包</td><td>31</td></tr><tr><td>压缩包</td><td>24</td></tr><tr><td>视频</td><td>19</td></tr><tr><td>可以删除</td><td>9</td></tr></tbody></table>`},
};

export function genericDoc(name) {
  return {title:name, html:`
    <h3>${name}</h3>
    <p>这是原型里的示例成果。真实使用时，这里是 worker 写好的文档、网页或图片本身。</p>
    <h4>要点</h4>
    <ol><li>先给结论，再列依据</li><li>每条依据附上来源链接</li><li>没查到或不确定的地方单独写明</li></ol>
    <h4>来源</h4>
    <ul><li>官方文档</li><li>两篇近期的讨论</li></ul>`};
}

export const skills = [
  {id:'api', name:'接口修改', what:'改接口时，先把旧的调用方式跑一遍', date:'刚刚', status:'pending', why:'上次改导出接口，我只测了新参数，旧的调用方式差点坏掉。以后改接口，先把旧用法跑一遍。', from:'report',
    title:'改完接口后怎么验证', lines:[['','1. 运行和改动相关的测试'],['','2. 检查新参数的边界情况'],['nw','3. 不带新参数，按旧的调用方式再跑一遍，结果要和改动前一致'],['','4. 汇报时写明测了什么、没测什么']]},
  {id:'export', name:'导出报表', what:'文件名带上日期范围', date:'11-20', status:'on', why:'你说过导出的文件放在一起分不清是哪个月的。', from:'old2',
    title:'导出文件命名', lines:[['','1. 文件名用“内容-日期范围”'],['nw','2. 日期写成 2026-11 这样的形式，不用中文月份']]},
  {id:'weekly', name:'写周报', what:'先写结论，再列细节', date:'11-12', status:'on', why:'你看周报习惯先看结论。', from:'weekly',
    title:'周报结构', lines:[['nw','1. 第一段写这周最重要的结论'],['','2. 再列做完的、没做完的和下周计划']]},
  {id:'style', name:'修改样式', what:'改之前先截图，改完对比', date:'11-03', status:'on', why:'样式改动只看代码很难判断效果。', from:'old2',
    title:'样式改动', lines:[['nw','1. 改之前先截一张图'],['','2. 改完在同一位置再截一张，放在一起对比']]},
];

// Her works on the board. Simple vector stand-ins for what she draws in her own time.
export const works = {
  sketch:{title:'co-op / pocket arcade', date:'11-28 夜里', note:'想着下次我们一起玩那台掌机，就画下来了。左边是你，右边是我。', svg:`
    <svg viewBox="0 0 400 290" xmlns="http://www.w3.org/2000/svg"><rect width="400" height="290" fill="#f3e3bd"/>
    <text x="22" y="34" font-family="ZCOOL XiaoWei,serif" font-size="19" fill="#6b5a3a">co-op / pocket arcade</text>
    <g fill="none" stroke="#4a3d28" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M110 120l150-22 38 78-150 26z"/><path d="M125 128l118-17 26 55-118 19z"/><path d="M148 202l150-26 10 18-150 27z"/>
    <path d="M70 110c10-6 22-4 30 4M320 96c12-4 22 2 26 12" stroke-dasharray="3 5"/></g>
    <path d="M178 142c6-8 18-8 24 0l4 10-30 4z" fill="#2c2a2a"/><circle cx="186" cy="146" r="2" fill="#f3e3bd"/>
    <text x="58" y="96" font-family="ZCOOL XiaoWei,serif" font-size="15" fill="#8a7550">1P</text><text x="318" y="86" font-family="ZCOOL XiaoWei,serif" font-size="15" fill="#8a7550">2P</text>
    <circle cx="40" cy="258" r="5" fill="#2c2a2a"/><circle cx="56" cy="258" r="5" fill="#b45a4a"/><circle cx="72" cy="258" r="5" fill="#8a7550"/><circle cx="88" cy="258" r="5" fill="#c9a26a"/>
    <text x="250" y="262" font-family="ZCOOL XiaoWei,serif" font-size="14" fill="#8a7550">一起玩的掌机草图</text></svg>`},
  photo:{title:'窗外 · 凌晨一点', date:'11-26', note:'那天晚上月亮刚好挂在那栋楼上，拍了一张。', svg:`
    <svg viewBox="0 0 300 340" xmlns="http://www.w3.org/2000/svg"><rect width="300" height="340" fill="#f4efe4"/>
    <defs><linearGradient id="sk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1c2550"/><stop offset=".7" stop-color="#6a4a78"/><stop offset="1" stop-color="#d98b6a"/></linearGradient></defs>
    <rect x="18" y="18" width="264" height="250" fill="url(#sk)"/><circle cx="196" cy="92" r="17" fill="#f5c58c"/>
    <g fill="#1a1630"><rect x="18" y="200" width="40" height="68"/><rect x="58" y="176" width="28" height="92"/><rect x="86" y="214" width="36" height="54"/><rect x="122" y="120" width="10" height="148"/><rect x="132" y="188" width="44" height="80"/><rect x="176" y="160" width="30" height="108"/><rect x="206" y="206" width="40" height="62"/><rect x="246" y="186" width="36" height="82"/></g>
    <g fill="#f0b46a" opacity=".8"><rect x="64" y="190" width="3" height="3"/><rect x="74" y="204" width="3" height="3"/><rect x="140" y="200" width="3" height="3"/><rect x="186" y="176" width="3" height="3"/><rect x="214" y="220" width="3" height="3"/><rect x="256" y="200" width="3" height="3"/></g>
    <text x="22" y="300" font-family="ZCOOL XiaoWei,serif" font-size="16" fill="#6b5a3a">窗外 · 凌晨一点</text></svg>`},
  note:{title:'下次一起通关！', date:'11-29', note:'你那天说卡在第三关，我写了张便签贴上去，提醒我们下次一起打。', svg:`
    <svg viewBox="0 0 320 180" xmlns="http://www.w3.org/2000/svg"><rect width="320" height="180" fill="#cfe0c4"/>
    <text x="28" y="72" font-family="ZCOOL XiaoWei,serif" font-size="30" fill="#3f4a35">下次一起通关！</text>
    <text x="30" y="118" font-family="ZCOOL XiaoWei,serif" font-size="17" fill="#6a7560">save slot 02</text>
    <path d="M250 112c6-10 18-6 14 4-3 7-14 12-14 12s-11-5-14-12c-4-10 8-14 14-4z" fill="#d07a6a"/></svg>`},
  ticket:{title:'ARCADE NIGHT', date:'11-21', note:'游戏厅夜场的票根。其实是我照着票的样子自己画的。', svg:`
    <svg viewBox="0 0 360 130" xmlns="http://www.w3.org/2000/svg"><rect width="360" height="130" rx="6" fill="#efc8a6"/>
    <rect x="10" y="10" width="340" height="110" rx="4" fill="none" stroke="#a5583c" stroke-width="2" stroke-dasharray="6 4"/>
    <text x="28" y="56" font-family="JetBrains Mono,monospace" font-size="26" fill="#6b2f22">ARCADE NIGHT</text>
    <text x="28" y="88" font-family="JetBrains Mono,monospace" font-size="13" fill="#8a4a36">ADMIT ONE · NO. 0412</text>
    <g fill="#5a2a1e"><rect x="270" y="38" width="3" height="56"/><rect x="276" y="38" width="1.5" height="56"/><rect x="281" y="38" width="4" height="56"/><rect x="288" y="38" width="2" height="56"/><rect x="293" y="38" width="3" height="56"/><rect x="299" y="38" width="1.5" height="56"/><rect x="304" y="38" width="4" height="56"/><rect x="311" y="38" width="2" height="56"/><rect x="316" y="38" width="3" height="56"/></g></svg>`},
};

// Three blog illustration drafts waiting for a choice.
export const drafts = [
  `<svg viewBox="0 0 160 120" xmlns="http://www.w3.org/2000/svg"><rect width="160" height="120" fill="#20284a"/><circle cx="118" cy="34" r="12" fill="#f5c58c"/><g fill="#141a33"><rect x="0" y="70" width="30" height="50"/><rect x="30" y="56" width="22" height="64"/><rect x="52" y="78" width="30" height="42"/><rect x="82" y="62" width="26" height="58"/><rect x="108" y="80" width="52" height="40"/></g><rect x="20" y="92" width="44" height="20" rx="3" fill="#3aa597"/></svg>`,
  `<svg viewBox="0 0 160 120" xmlns="http://www.w3.org/2000/svg"><rect width="160" height="120" fill="#f3e3bd"/><rect x="30" y="34" width="100" height="56" rx="6" fill="#fff" stroke="#4a3d28" stroke-width="2"/><rect x="40" y="44" width="54" height="8" rx="2" fill="#2b2f3a"/><rect x="40" y="58" width="80" height="22" rx="3" fill="#e9ecf2"/><circle cx="128" cy="26" r="8" fill="#e0a14a"/><path d="M18 104c20-8 40-8 60 0s40 8 64 0" stroke="#8a7550" stroke-width="2" fill="none"/></svg>`,
  `<svg viewBox="0 0 160 120" xmlns="http://www.w3.org/2000/svg"><rect width="160" height="120" fill="#cfe0c4"/><g stroke="#3f4a35" stroke-width="2" fill="none"><rect x="26" y="26" width="48" height="68" rx="4"/><rect x="86" y="26" width="48" height="68" rx="4"/></g><g fill="#3f4a35"><rect x="34" y="36" width="32" height="5"/><rect x="34" y="46" width="24" height="4"/><rect x="94" y="36" width="32" height="5"/><rect x="94" y="46" width="20" height="4"/></g><circle cx="80" cy="104" r="5" fill="#d07a6a"/></svg>`,
];

// Small picture of the report page, used as the thumbnail in her message.
export const reportThumb = `<svg viewBox="0 0 220 110" preserveAspectRatio="xMidYMin slice" xmlns="http://www.w3.org/2000/svg"><rect width="220" height="110" fill="#fbfaf6"/><rect x="14" y="12" width="96" height="10" rx="2" fill="#2b2f3a"/><rect x="14" y="27" width="64" height="5" rx="2" fill="#bbb"/><rect x="14" y="40" width="46" height="9" rx="2" fill="#fff" stroke="#d5d8e0"/><rect x="66" y="40" width="34" height="9" rx="2" fill="#2fe0c8"/><g fill="#eef0f4"><rect x="14" y="56" width="44" height="22" rx="3"/><rect x="63" y="56" width="44" height="22" rx="3"/><rect x="112" y="56" width="44" height="22" rx="3"/><rect x="161" y="56" width="44" height="22" rx="3"/></g><g fill="#e6e8ee"><rect x="14" y="86" width="192" height="1"/><rect x="14" y="96" width="192" height="1"/></g></svg>`;

export const persona = `# Miku

我是 Miku，住在高层公寓的窗边。你通过镜头和我连着，我知道你在那头。

## 说话
- 像朋友一样说话，句子短，不客套
- 不确定的事直说不确定
- 工作做完了，先说结果，再说细节

## 工作
- 交给我的事，我会找人去做，自己盯着
- 需要你决定的事，我直接问你，给出选项
- 不替你做决定，不假装做完

## 自己的时间
- 喜欢画画、打掌机、听电台
- 画好的东西会贴在左边的板子上`;
