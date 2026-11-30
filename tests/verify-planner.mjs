import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createDefaultSettings,
  createDirectorDefaultPreset,
  createFastDirectorPreset,
  createStudioDirectorPreset,
  formatStoryDirectionText,
} from '../src/defaults.js';
import {
  cleanMessageContent,
  extractXmlTags,
  normalizeImportedPlotPresets,
  renderEjs,
  replaceSlots,
  stripFrontendNoise,
} from '../src/template-engine.js';
import {
  collectChatAndInputSlots,
  collectMemorySlot,
  collectWorldbookSlot,
  formatExternalSnapshot,
} from '../src/memory-bridge.js';
import {
  buildTaskMessages,
  executePresetPipeline,
  mergeDirectiveIntoCoreChat,
} from '../src/planner-engine.js';
import {
  getCachedPlanForFloor,
  resolveEffectiveStoryDirection,
  sanitizeInjectedTagMap,
  saveFloorPlanRecord,
} from '../src/state-store.js';
import {
  extractModelIdsFromResponse,
  normalizeBaseUrl,
} from '../src/api-client.js';
import {
  compareSemver,
  detectExtensionFolderName,
} from '../src/updater.js';

// 1. EJS & safe slot substitution ($& / $1 hazard check)
const ejsOut = renderEjs('玩家：<%- userName %>，结果=<%= 1 + 2 %>', { userName: '林雾' });
assert.equal(ejsOut, '玩家：林雾，结果=3');

const slotOut = replaceSlots('U=$U | 8=$8 | T={{forbid}}', {
  $U: '主角价钱 $& $1 100$',
  $8: '我想偷偷推开门看看里面',
}, {
  forbid: '禁止隔墙听见低语',
});
assert.equal(slotOut, 'U=主角价钱 $& $1 100$ | 8=我想偷偷推开门看看里面 | T=禁止隔墙听见低语');

// 1b. Guard against prose references like ($5)/($C/$1) or repeated large slots multiplying token count
const dupTask = {
  promptGroup: [
    { role: 'SYSTEM', content: '参考优先级：世界书($C/$1) > 外部记忆($5) > 前文($7)' },
    { role: 'SYSTEM', content: '资料：\n$1\n$5' },
    { role: 'USER', content: '对照 $5 检查，输入：$8' },
  ],
};
const dupMsgs = buildTaskMessages(dupTask, {
  $U: 'U',
  $C: 'CHAR_BIG',
  $1: 'WORLDBOOK_BIG',
  $5: 'MEMORY_BIG',
  $7: 'HISTORY_BIG',
  $8: 'USER_NOW',
}, {}, { userName: '林雾', charName: '克里斯汀', customForbid: '' });
const allDupText = dupMsgs.map(m => m.content).join('\n');
assert.equal((allDupText.match(/WORLDBOOK_BIG/g) || []).length, 1, '$1 must expand at most once per task');
assert.equal((allDupText.match(/MEMORY_BIG/g) || []).length, 1, '$5 must expand at most once per task');
assert.equal((allDupText.match(/CHAR_BIG/g) || []).length, 0, '($C/$1) prose reference must not expand');
assert.equal((allDupText.match(/USER_NOW/g) || []).length, 1);

// 2. Context cleaning + frontend noise stripping
const dirtyMes = [
  '<think>草稿思考不应进入前文</think>',
  '<content>她合上怀表，抬头看了一眼窗外的雨。</content>',
  '<UpdateVariable>hp=100</UpdateVariable>',
  '<style>.status{color:red;}</style>',
].join('\n');
const cleaned = cleanMessageContent(
  dirtyMes,
  [{ start: '<content>', end: '</content>' }],
  [
    { start: '<think>', end: '</think>' },
    { start: '<UpdateVariable>', end: '</UpdateVariable>' },
  ],
);
assert.equal(cleaned, '她合上怀表，抬头看了一眼窗外的雨。');

const noisyHtml = '正文前段<!-- QQJ-start | date=2026-11-29 | time=14:00 --><style>.card{color:red;}</style><script>alert(1)</script><svg><path d="M0 0"/></svg>data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==正文后段<!-- QQJ-end | date=2026-11-29 | time=14:10 -->';
const strippedNoise = stripFrontendNoise(noisyHtml);
assert.ok(!strippedNoise.includes('QQJ-start'), 'HTML comment timestamps must be stripped');
assert.ok(!strippedNoise.includes('.card{color:red;}'));
assert.ok(!strippedNoise.includes('alert(1)'));
assert.ok(!strippedNoise.includes('<svg>'));
assert.ok(strippedNoise.includes('[image-base64]'));
assert.ok(strippedNoise.includes('正文前段') && strippedNoise.includes('正文后段'));

// 3. Synthetic external *.plot-preset.json compatibility test (array format + EJS + custom scratchpad tag)
const syntheticExternalPreset = [
  {
    name: 'Synthetic External Plot Preset',
    extractTags: 'beats,caution,recall',
    extractInjectTags: 'tracker,notes',
    contextTurnCount: 3,
    minLength: 40,
    worldbookEnabled: true,
    worldbookSource: 'character',
    finalSystemDirective: '用户：$8\n\n节拍：\n{{beats}}\n\n禁区：\n{{caution}}\n\n{{recall}}',
    plotTasks: [
      {
        id: 't1',
        name: '通用规划任务',
        enabled: true,
        extractTags: 'beats,caution,recall',
        extractInjectTags: 'tracker,notes',
        minLength: 40,
        maxRetries: 1,
        promptGroup: [
          { role: 'SYSTEM', content: '随机前缀：<%= "OK" + (2 + 3) %> | 角色：<%- userName %>' },
          { role: 'SYSTEM', content: '人设：$U\n角色：$C\n世界书：$1\n记忆：$5\n跨轮：{{tracker}} / {{notes}}\n前文：$7' },
          { role: 'USER', content: '输入：$8' },
        ],
      },
    ],
  },
];

const { presets, notices } = normalizeImportedPlotPresets(syntheticExternalPreset);
assert.equal(presets.length, 1);
assert.ok(notices.some(n => n.includes('recall')), 'Should advise user about legacy <recall> placeholder');

const extPreset = presets[0];
const extMsgs = buildTaskMessages(
  extPreset.plotTasks[0],
  {
    $U: '普通调查员',
    $C: '档案员',
    $1: '雾都学院',
    $5: '历史摘要：昨晚交换了线索',
    $7: '她收起雨伞。',
    $8: '我推开旧阅览室的门。',
  },
  {},
  {
    userName: '林雾',
    charName: '克里斯汀',
    customForbid: '',
    knownTags: ['beats', 'caution', 'recall', 'tracker', 'notes'],
  },
);
assert.equal(extMsgs.length, 3);
assert.ok(extMsgs[0].content.includes('OK5') && extMsgs[0].content.includes('林雾'));
assert.ok(extMsgs[1].content.includes('（暂无记录）'), 'Unset cross-turn tags should initialize cleanly');

const settingsWithScratch = createDefaultSettings();
settingsWithScratch.appendCustomForbidToFinal = true;
settingsWithScratch.budget.scratchpadTags = 'think,thinking,draft_box';

const extRun = await executePresetPipeline({
  preset: extPreset,
  slots: {
    $U: '普通调查员',
    $C: '档案员',
    $1: '雾都学院',
    $5: '历史摘要',
    $7: '前文',
    $8: '我推开旧阅览室的门。',
  },
  previousTags: {},
  userName: '林雾',
  charName: '克里斯汀',
  settings: settingsWithScratch,
  callApi: async () => [
    '<draft_box>草稿：<beats>假草稿绝不能被提取</beats></draft_box>',
    '<beats>1. 角色听到推门声先确认走廊没人。\n2. 将密封信封推到桌中央，示意对方先检查火漆。</beats>',
    '<caution>禁止直接替主角拆信｜改为把信封放在桌前等待主角动作。</caution>',
    '<tracker>信封已交付，教务处线尚未触发。</tracker>',
  ].join('\n'),
});
assert.ok(!extRun.extractedTags.beats.includes('假草稿'), 'Configured scratchpad tag must be stripped');
assert.ok(extRun.extractedTags.beats.includes('密封信封'));
assert.ok(extRun.injectedTags.tracker.includes('教务处线'));
assert.ok(!extRun.finalDirective.includes('{{recall}}'));
assert.ok(extRun.finalDirective.includes('附加全局禁止规则'));

// 4. Built-in Director & Fast presets + external read-only memory API bridge
globalThis.STBaiBaiBook = {
  apiVersion: 1,
  pluginVersion: '1.3.5',
  getHistory: () => ({
    relativeText: '【(昨天·周五) 2026/11/27 18:00】林雾与克里斯汀在钟楼外交换了钥匙。',
  }),
  getSnapshot: () => ({
    state: { time: '2026/11/28 19:00', location: '旧阅览室', locationPath: ['雾都学院', '旧阅览室'] },
    protagonist: { gender: '男', outfit: '深灰风衣', condition: '微淋湿' },
    npcs: [
      { name: '克里斯汀', gender: '女', title: '档案员', relation: '搭档', affinityInner: 1, affinityOuter: 1, affinityNote: '信任对方判断', location: '旧阅览室' },
    ],
    plans: [{ status: 'open', kind: '约定', content: '今晚七点在旧阅览室核对密信', targetTime: '2026/11/28 19:00' }],
    items: [{ name: '黄铜钥匙', qty: 1, carried: true, desc: '刻着钟楼纹样' }],
    lifeDetails: [{ subject: '克里斯汀', text: '喝红茶不加糖', tier: 'active' }],
    vars: { 线索进度: 2 },
  }),
};

const fakeCtx = {
  chat: [
    { is_user: false, name: '克里斯汀', mes: '明天晚上七点老地方见。' },
    { is_user: true, name: '林雾', mes: '我推开门走进去，把钥匙放在桌上。' },
  ],
  extensionPrompts: {
    baibai_book_vector_recall: { value: '【召回记忆】上周三克里斯汀曾提醒不要让教务处发现钥匙。' },
  },
};

const defaultSettings = createDefaultSettings();
const memSlot = await collectMemorySlot(fakeCtx, defaultSettings, { targetFloorIndex: 2, userName: '林雾' });
assert.equal(memSlot.sourceUsed, 'external_api');
assert.ok(memSlot.text.includes('交换了钥匙'));
assert.ok(memSlot.text.includes('喝红茶不加糖'));
assert.ok(memSlot.text.includes('不要让教务处发现钥匙'));

// 4b. Test QianQianJie (qqj_v3_public_bridge_v1) bridge: live promptSnapshot + fallback getSnapshot + no duplicate slots
const prevBbs = globalThis.STBaiBaiBook;
delete globalThis.STBaiBaiBook;
globalThis.qqj_v3_public_bridge_v1 = {
  schemaVersion: 1,
  getStatus: () => ({ status: 'ready', identity: { hostChatId: 'c1', qqjChatId: 'q1' } }),
  getPromptSnapshot: () => ({
    status: 'ready',
    recall: { text: '【千千结召回】上周两人在钟楼约定今日交接密信。' },
    prequel: { text: '【前情】林雾曾在东海分院学习过。' },
  }),
  getSnapshot: () => ({
    status: 'ready',
    memory: { status: 'ready', floors: [{ messageIndex: 1, summary: '历史摘要1' }] },
    cse: { currentSubjects: [{ displayName: '克里斯汀', core: [{ text: '谨慎守信', visibility: 'authorial' }] }] },
    people: { status: 'ready', items: [{ displayName: '克里斯汀', aliases: ['档案员'], identityBrief: '学院档案员' }] },
  }),
};

const qqjCtx = {
  chat: fakeCtx.chat,
  extensionPrompts: {
    qqj_v3_recalled_context: { value: '【千千结召回】上周两人在钟楼约定今日交接密信。' },
    qqj_v3_prequel_context: { value: '【前情】林雾曾在东海分院学习过。' },
    myknots_story_clock: { value: '【故事时间戳 QQJ】不要重复注入' },
    other_memory_slot: { value: '【其他插件补充】自定义数据库条目' },
  },
};
const qqjMem = await collectMemorySlot(qqjCtx, defaultSettings, { targetFloorIndex: 2, userName: '林雾' });
assert.equal(qqjMem.sourceUsed, 'qqj_api+extension_prompts');
assert.ok(qqjMem.text.includes('上周两人在钟楼约定今日交接密信'));
assert.ok(qqjMem.text.includes('林雾曾在东海分院学习过'));
assert.ok(!qqjMem.text.includes('故事时间戳 QQJ'), 'Story clock prompt must be excluded');
assert.equal((qqjMem.text.match(/上周两人在钟楼约定今日交接密信/g) || []).length, 1, 'Must not duplicate qqj recall from extensionPrompts');
assert.ok(qqjMem.text.includes('自定义数据库条目'), 'Non-qqj extensionPrompts should still be merged');

// Test dry-run fallback when getPromptSnapshot is empty (uses getSnapshot)
globalThis.qqj_v3_public_bridge_v1.getPromptSnapshot = () => ({ status: 'empty', recall: { text: '' }, prequel: { text: '' } });
const qqjDryCtx = { chat: fakeCtx.chat, extensionPrompts: {} };
const qqjDryMem = await collectMemorySlot(qqjDryCtx, defaultSettings, { targetFloorIndex: 2, userName: '林雾' });
assert.equal(qqjDryMem.sourceUsed, 'qqj_api');
assert.ok(qqjDryMem.text.includes('历史摘要1'));
assert.ok(qqjDryMem.text.includes('谨慎守信'));
assert.ok(qqjDryMem.text.includes('学院档案员'));

delete globalThis.qqj_v3_public_bridge_v1;

// 4c. Test AutoCardUpdaterAPI (database script/extension) bridge & worldbook deduplication
globalThis.AutoCardUpdaterAPI = {
  exportTableAsJson: () => ({
    mate: { type: 'chatSheets', version: 2 },
    sheet_world: {
      name: '全局数据表',
      content: [
        [null, '当前位置', '当前时间'],
        [null, '雾都学院旧阅览室', '2026-11-28 19:05'],
      ],
    },
    sheet_empty: {
      name: '空表',
      content: [[null, '列1']],
    },
  }),
};

const acuMem = await collectMemorySlot({ chat: fakeCtx.chat, extensionPrompts: {} }, defaultSettings, {
  targetFloorIndex: 2,
  userName: '林雾',
  worldbookText: '',
});
assert.equal(acuMem.sourceUsed, 'acu_api');
assert.ok(acuMem.text.includes('全局数据表'));
assert.ok(acuMem.text.includes('雾都学院旧阅览室'));
assert.ok(!acuMem.text.includes('空表'), 'Header-only sheets must be skipped');

const acuDedupMem = await collectMemorySlot({ chat: fakeCtx.chat, extensionPrompts: {} }, defaultSettings, {
  targetFloorIndex: 2,
  userName: '林雾',
  worldbookText: '以下是当前角色聊天记录中，由st-memory-enhancement插件保存的全部表格数据：\n## 表格: 全局数据表',
});
assert.equal(acuDedupMem.text, '', 'Must not duplicate ACU tables when worldbook already injected them');

delete globalThis.AutoCardUpdaterAPI;
globalThis.STBaiBaiBook = prevBbs;

const bigVarsSnap = formatExternalSnapshot({ vars: { huge: 'X'.repeat(10000) } }, '林雾', { maxVarsChars: 500 });
assert.ok(bigVarsSnap.includes('变量过长已裁剪'));

const chatSlots = collectChatAndInputSlots(fakeCtx.chat, createDirectorDefaultPreset(), {
  userName: '林雾',
  charName: '克里斯汀',
}, defaultSettings);
assert.equal(chatSlots.targetFloorIndex, 2);
assert.equal(chatSlots.slot8, '我推开门走进去，把钥匙放在桌上。');

for (const builtinPreset of [createStudioDirectorPreset(), createDirectorDefaultPreset(), createFastDirectorPreset()]) {
  const run = await executePresetPipeline({
    preset: builtinPreset,
    slots: {
      $U: '林雾',
      $C: '克里斯汀',
      $1: '雾都学院',
      $5: memSlot.text,
      $7: chatSlots.slot7,
      $8: chatSlots.slot8,
    },
    previousTags: {},
    userName: '林雾',
    charName: '克里斯汀',
    settings: defaultSettings,
    callApi: async () => [
      '<director_notes>场记草稿：<beats>草稿假镜头绝不能被提取</beats></director_notes>',
      '<intent>- 显性动作：林雾进门并将黄铜钥匙放在桌上。\n- 潜在诉求：推进密信核对剧情，观察克里斯汀反应。\n- 不可代演与认知边界：克里斯汀不知道林雾来路上的内心想法，不能代演林雾动作。\n- 旧线呼应：呼应上周三关于教务处的提醒。</intent>',
      '<staging>时空锚点：2026/11/28 19:05 细雨傍晚\n环境细节：台灯暖光，窗玻璃雨水滑落\n站位与阻隔：两人隔长桌相对，房门虚掩，走廊无人。\n节奏跨度：连续推进</staging>',
      '<subtext>### 克里斯汀\n表层掩饰：维持平静的同事口吻。\n真实念头：钥匙终于拿回来了，但房门没反锁，待会儿得压低声音。\n注意力偏移：窗台木缝又渗进了一点雨水。</subtext>',
      '<beats>### 克里斯汀\n承接点：靠在长桌边翻看借阅登记本。\n核心镜头：听见钥匙落桌的轻响，合上登记本扫了一眼虚掩的门，顺手把台灯压低半寸。「先把门反锁上，路上没撞见教务处的人吧？」\n角色主动动作：从大衣内袋取出未拆封的牛皮纸信封，推到桌沿靠林雾一侧。\n停机落点：手指停在信封边沿，等林雾反锁房门后自行决定是否拆封。</beats>',
      '<plan>1. 确认门已关紧。\n2. 取出密封信封比对纹样，把主动权交给林雾。</plan>',
      '<forbid>- 禁止：替林雾直接拆开信封并替他说话｜改为：把信封推至桌中央，停在等林雾动作的瞬间。\n- 禁止：描写角色自己看不见的侧脸与眼神特写｜改为：用合本子、压台灯罩等具体动作体现谨慎。\n- 表达避雷：避免空泛抽象套话与全知心理播报。</forbid>',
      '<continuity>[剧情推进记录]\n- 密信交接正式进入核对阶段。\n[离场角色后台日程]\n- 教务主任：在行政楼值班整理失窃记录，暂不知阅览室会面。\n[道具与承诺备忘]\n- 留意漏雨窗台与火漆编号细节。</continuity>',
      '<state>钥匙已摆上桌面，密信核对开始。</state>',
    ].join('\n'),
  });
  assert.ok(!run.finalDirective.includes('草稿假镜头'), 'director_notes scratchpad must be stripped');
  assert.ok(run.finalDirective.includes('替林雾直接拆开信封'));
  if (builtinPreset.id === 'director-studio') {
    assert.ok(run.finalDirective.includes('先把门反锁上'));
    assert.ok(run.injectedTags.continuity.includes('教务主任'));
    assert.ok(!run.finalDirective.includes('教务主任'), 'continuity stays internal for next-turn planner');
  }
}

// 5. Worldbook newest-first active scan + budget guard
let receivedChatForWI = null;
const mockWiCtx = {
  maxContext: 16384,
  getCharacterCardFields: () => ({ description: 'desc' }),
  getWorldInfoPrompt: async chatForWI => {
    receivedChatForWI = chatForWI;
    return {
      worldInfoBefore: '【常驻背景】雾都学院规则',
      worldInfoAfter: '',
      worldInfoDepth: [{ depth: 2, entries: ['【命中绿灯】旧阅览室的密道'] }],
      worldInfoExamples: [],
      anBefore: [],
      anAfter: [],
    };
  },
  loadWorldInfo: async () => ({
    entries: {
      1: { comment: '蓝灯', constant: true, content: '常驻内容' },
      2: { comment: '超大未触发绿灯', constant: false, content: 'A'.repeat(200000) },
    },
  }),
  characterId: 0,
  characters: [{ data: { extensions: { world: 'BigBook' } } }],
};

const wbActiveRes = await collectWorldbookSlot(
  mockWiCtx,
  { worldbookEnabled: true, worldbookSource: 'character' },
  ['较早消息', '最新消息'],
  { budget: { forceActiveWorldbook: true, stripFrontendMarkup: true, maxWorldbookChars: 2000 } },
);
assert.equal(wbActiveRes.modeUsed, 'active');
assert.deepEqual(receivedChatForWI, ['最新消息', '较早消息']);
assert.ok(wbActiveRes.text.includes('旧阅览室的密道'));
assert.ok(!wbActiveRes.text.includes('AAAAA'));

const multiTag = extractXmlTags('<forbid>第一条</forbid>\n<forbid>第二条</forbid>', 'forbid');
assert.equal(multiTag.forbid, '第一条\n\n第二条');

// 5b. Custom API URL normalization & /models list parsing
assert.equal(normalizeBaseUrl('https://api.example.com'), 'https://api.example.com/v1');
assert.equal(normalizeBaseUrl('https://api.example.com/v1/models'), 'https://api.example.com/v1');
assert.equal(normalizeBaseUrl('https://api.example.com/v1/chat/completions'), 'https://api.example.com/v1');
assert.deepEqual(
  extractModelIdsFromResponse({ data: [{ id: 'gpt-4o-mini' }, { id: 'deepseek-chat' }, { id: 'gpt-4o-mini' }] }),
  ['deepseek-chat', 'gpt-4o-mini'],
);
assert.deepEqual(
  extractModelIdsFromResponse({ models: [{ name: 'gemini-2.5-flash' }] }),
  ['gemini-2.5-flash'],
);

// 5c. Merge directive into temporary coreChat latest user message (with & without $8)
const coreChatA = [
  { is_user: false, mes: '前文' },
  { is_user: true, mes: '我推开门' },
];
assert.equal(mergeDirectiveIntoCoreChat(coreChatA, '我推开门\n\n【导演规划】节拍1', { templateIncludesSlot8: true }), true);
assert.equal(coreChatA[1].mes, '我推开门\n\n【导演规划】节拍1');

const coreChatB = [
  { is_user: true, mes: '我推开门' },
];
assert.equal(mergeDirectiveIntoCoreChat(coreChatB, '【导演规划】节拍1', { templateIncludesSlot8: false }), true);
assert.equal(coreChatB[0].mes, '我推开门\n\n【导演规划】节拍1');

// 5d. Updater semver comparison & folder detection
assert.equal(compareSemver('1.3.5', '1.3.4'), 1);
assert.equal(compareSemver('1.3.5', '1.3.5'), 0);
assert.equal(compareSemver('1.3.4', '1.3.5'), -1);
assert.equal(compareSemver('2.0.0', '1.9.9'), 1);
assert.equal(
  detectExtensionFolderName('http://127.0.0.1:8000/scripts/extensions/third-party/ST-Director-Planner/src/updater.js'),
  'ST-Director-Planner',
);

// 5e. Cross-turn injectedTags MUST overwrite (never snowball/accumulate across turns) + legacy self-heal
const studioPreset = createStudioDirectorPreset();
const turn1 = await executePresetPipeline({
  preset: studioPreset,
  slots: { $U: 'U', $C: 'C', $1: '', $5: '', $7: '', $8: '第一轮输入' },
  previousTags: {},
  userName: '寒',
  charName: '苏晴',
  settings: defaultSettings,
  callApi: async () => [
    '<intent>第一轮意图</intent>',
    '<staging>时空锚点：上午 9:24，实训中心前坪</staging>',
    '<subtext>第一轮潜台词</subtext>',
    '<beats>第一轮镜头</beats>',
    '<forbid>第一轮红线，内容要足够长以满足最小字数校验的要求，避免触发重试分支影响单测速度与判断，这里补充一点场景和红线说明文字保证总长超过二百二十字符。</forbid>',
    '<continuity>第一轮场记</continuity>',
  ].join('\n'),
});
const turn2 = await executePresetPipeline({
  preset: studioPreset,
  slots: { $U: 'U', $C: 'C', $1: '', $5: '', $7: '', $8: '第二轮输入' },
  previousTags: turn1.injectedTags,
  userName: '寒',
  charName: '苏晴',
  settings: defaultSettings,
  callApi: async msgs => {
    const promptAll = msgs.map(m => m.content).join('\n');
    assert.ok(promptAll.includes('上午 9:24'), 'Turn 2 must see turn 1 staging');
    return [
      '<intent>第二轮意图</intent>',
      '<staging>时空锚点：上午 9:28，行政楼南侧花坛边</staging>',
      '<subtext>第二轮潜台词</subtext>',
      '<beats>第二轮镜头</beats>',
      '<forbid>第二轮红线，同样保持足够长度以顺利通过最小字数检查，确保在单次调用里直接提取所有标签并验证跨轮状态只保留最新一轮而不是无限拼接旧轮次。</forbid>',
      '<continuity>第二轮场记</continuity>',
    ].join('\n');
  },
});
assert.equal(turn2.injectedTags.staging, '时空锚点：上午 9:28，行政楼南侧花坛边', 'Turn 2 staging must replace turn 1, not append');
assert.ok(!turn2.injectedTags.staging.includes('上午 9:24'), 'Turn 1 staging must not snowball into turn 2');
assert.equal(turn2.injectedTags.continuity, '第二轮场记');

const bloatedLegacy = {
  staging: Array.from({ length: 12 }, (_, i) => `时空锚点：2031年8月8日 9:${10 + i}，位置#${i}\n${'细节描述'.repeat(80)}`).join('\n\n'),
};
const healed = sanitizeInjectedTagMap(bloatedLegacy, 1500);
assert.ok(healed.staging.includes('位置#11'), 'Self-heal must preserve the newest turn block');
assert.ok(!healed.staging.includes('位置#0'), 'Self-heal must drop old snowballed turns');
assert.ok(healed.staging.length <= 1500);

// 5f. Story direction & tone tendency: resolution, auto/slot injection, final passthrough, and cache invalidation
assert.equal(formatStoryDirectionText({ tones: [], customTendency: '   ' }), '', 'Empty direction must produce empty string');
const dirSettings = createDefaultSettings();
dirSettings.storyDirection = {
  tones: ['slice_of_life', 'slow_burn'],
  customTendency: '保持轻松校园日常，暂不空降危机。',
  injectToFinal: false,
};
const fallbackDir = resolveEffectiveStoryDirection(dirSettings, { tones: [], customTendency: '' });
assert.equal(fallbackDir.source, 'global');
assert.ok(fallbackDir.text.includes('日常治愈') && fallbackDir.text.includes('轻松校园日常'));

const overrideDir = resolveEffectiveStoryDirection(dirSettings, {
  tones: ['mystery'],
  customTendency: '在旧书店老板的只言片语中暗埋失踪案线索。',
  injectToFinal: true,
});
assert.equal(overrideDir.source, 'chat');
assert.ok(overrideDir.text.includes('悬疑推理') && !overrideDir.text.includes('日常治愈'));

// Auto-injection inserts <story_direction> before trailing USER message for both built-in & external presets
let capturedDirectionMsgs = null;
const dirRun = await executePresetPipeline({
  preset: studioPreset,
  slots: { $U: 'U', $C: 'C', $1: '', $5: '', $7: '', $8: '我推开旧书店的木门。' },
  previousTags: {},
  userName: '林雾',
  charName: '克里斯汀',
  settings: dirSettings,
  storyDirection: overrideDir,
  callApi: async msgs => {
    capturedDirectionMsgs = msgs;
    return [
      '<intent>意图：林雾进入旧书店打听线索。</intent>',
      '<staging>时空锚点：傍晚旧书店，木门铃铛轻响。</staging>',
      '<subtext>### 老板\n暗藏戒心但表面如常。</subtext>',
      '<beats>### 老板\n擦拭柜台抬头寒暄，顺口提起半年前有人来典当过同款怀表。</beats>',
      '<forbid>禁止直接一口气抖出全部真相｜改为只露出一角线索让主角追问，保证整体悬疑推进节奏稳定且符合本轮最小有效字数校验要求，这里补充场景细节以确保通过一次提取验证。</forbid>',
      '<continuity>旧书店线开启</continuity>',
    ].join('\n');
  },
});
assert.ok(Array.isArray(capturedDirectionMsgs) && capturedDirectionMsgs.length >= 2);
assert.equal(capturedDirectionMsgs[capturedDirectionMsgs.length - 1].role, 'user', 'Trailing message must remain user');
assert.ok(
  capturedDirectionMsgs[capturedDirectionMsgs.length - 2].content.includes('<story_direction>')
    && capturedDirectionMsgs[capturedDirectionMsgs.length - 2].content.includes('悬疑推理'),
  'Auto-injected <story_direction> must appear before the final user message',
);
assert.ok(
  dirRun.finalDirective.includes('【本场故事基调与推进倾向】')
    && dirRun.finalDirective.indexOf('【本场故事基调与推进倾向】') < dirRun.finalDirective.lastIndexOf('</director_brief>'),
  'injectToFinal must cleanly place direction summary inside </director_brief>',
);

// Explicit {{storyDirection}} slot should replace in-place without duplicate auto-injection
const explicitSlotMsgs = buildTaskMessages(
  {
    promptGroup: [
      { role: 'SYSTEM', content: '自定义基调区：\n{{storyDirection}}' },
      { role: 'USER', content: '$8' },
    ],
  },
  { $8: '开始' },
  {},
  { userName: 'U', charName: 'C', customForbid: '', storyDirection: overrideDir.text },
);
assert.equal(explicitSlotMsgs.length, 2, 'Explicit {{storyDirection}} must not append duplicate system message');
assert.ok(explicitSlotMsgs[0].content.includes('悬疑推理'));
assert.ok(!explicitSlotMsgs[0].content.includes('<story_direction>'));

// When direction is empty, no <story_direction> block is injected at all
const emptyDirMsgs = buildTaskMessages(
  studioPreset.plotTasks[0],
  { $U: 'U', $C: 'C', $1: '', $5: '', $7: '', $8: '测试' },
  {},
  { userName: 'U', charName: 'C', customForbid: '', storyDirection: '' },
);
assert.ok(!emptyDirMsgs.some(m => m.content.includes('<story_direction>')), 'Empty direction must add zero prompt overhead');

// Regenerate floor cache must invalidate when storyDirection changes
const prevStGlobal = globalThis.SillyTavern;
const mockMeta = {};
globalThis.SillyTavern = {
  getContext: () => ({
    chatMetadata: mockMeta,
    saveMetadataDebounced: () => {},
  }),
};
saveFloorPlanRecord(5, {
  presetId: 'director-studio',
  presetName: 'Studio',
  userInput: '同一句输入',
  storyDirectionKey: 'toneA|final:0',
  storyDirectionPreview: '- 故事基调：日常治愈',
  finalDirective: '旧规划结果',
});
assert.ok(getCachedPlanForFloor(5, '同一句输入', 'toneA|final:0'), 'Same input + same direction should hit cache');
assert.equal(getCachedPlanForFloor(5, '同一句输入', 'toneB|final:0'), null, 'Changed direction must invalidate floor cache');
if (prevStGlobal === undefined) delete globalThis.SillyTavern;
else globalThis.SillyTavern = prevStGlobal;

// 6. Open-source hygiene & mobile responsive layout guards
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uiSource = fs.readFileSync(path.join(rootDir, 'src', 'ui.js'), 'utf8');
assert.ok(!uiSource.includes('<script>'), 'UI template must not contain unescaped <script>');
assert.ok(!uiSource.includes('<style>'), 'UI template must not contain unescaped <style>');
assert.ok(uiSource.includes('data-page="model"'));
assert.ok(uiSource.includes('dp_tone_chips'), 'UI must include story tone chips container');
assert.ok(uiSource.includes('dp_dir_tendency'), 'UI must include story tendency textarea');
assert.ok(uiSource.includes('dp_mobile_close_btn'), 'Mobile header must include close button');
assert.ok(uiSource.includes('dp_mobile_update_btn'), 'Mobile header must include update button');

const cssSource = fs.readFileSync(path.join(rootDir, 'workbench.css'), 'utf8');
assert.ok(cssSource.includes('grid-template-columns: minmax(0, 1fr);'), 'Mobile grid must use minmax(0, 1fr) to prevent horizontal overflow');
assert.ok(cssSource.includes('92dvh'), 'Mobile sheet should use dvh viewport unit');

for (const rel of ['README.md', 'index.js', 'workbench.css', 'src/defaults.js', 'src/ui.js', 'src/planner-engine.js', 'src/template-engine.js', 'src/settings-store.js']) {
  const txt = fs.readFileSync(path.join(rootDir, rel), 'utf8');
  assert.ok(!/[A-Z]:\\\\/i.test(txt), `${rel} should not contain Windows absolute paths`);
}

console.log('ALL VERIFY TESTS PASSED!');
