import { INJECT_PROMPT_KEY } from './defaults.js';
import { cleanMessageContent, stripFrontendNoise } from './template-engine.js';

const EXTERNAL_VECTOR_RECALL_KEY = 'baibai_book_vector_recall';
const EXTERNAL_HISTORY_KEY = 'baibai_book_memory_history';
const EXTERNAL_STATE_KEY = 'baibai_book_memory_state';
const EXTERNAL_TIMETAG_KEY = 'baibai_book_time_tag';

const QQJ_RECALL_KEY = 'qqj_v3_recalled_context';
const QQJ_PREQUEL_KEY = 'qqj_v3_prequel_context';
const QQJ_CLOCK_KEY = 'myknots_story_clock';

const AFFINITY_INNER_LABELS = {
  '-2': '强烈反感(-2)',
  '-1': '不喜欢(-1)',
  '0': '无明显好恶(0)',
  '1': '有好感(+1)',
  '2': '感情深厚(+2)',
};

const AFFINITY_OUTER_LABELS = {
  '-2': '明显敌对(-2)',
  '-1': '冷淡疏远(-1)',
  '0': '平淡中性(0)',
  '1': '友善亲近(+1)',
  '2': '明显亲近(+2)',
};

export function getStContext() {
  return globalThis.SillyTavern?.getContext?.() ?? null;
}

/**
 * Detects an installed external read-only memory API provider on globalThis.
 */
export function getExternalMemoryApi() {
  const api = globalThis.STBaiBaiBook;
  if (api && typeof api.getSnapshot === 'function') {
    return api;
  }
  return null;
}

/**
 * Detects the read-only public bridge (`qqj_v3_public_bridge_v1`) when installed and enabled.
 */
export function getQianQianJieApi() {
  const bridge = globalThis.qqj_v3_public_bridge_v1;
  if (!bridge || typeof bridge.getStatus !== 'function') return null;
  return bridge;
}

/**
 * Detects `AutoCardUpdaterAPI` (database script/extension) on globalThis.
 */
export function getDatabaseApi() {
  const api = globalThis.AutoCardUpdaterAPI;
  if (api && typeof api.exportTableAsJson === 'function') {
    return api;
  }
  return null;
}

export function getDetectedExternalMemoryProviders() {
  const providers = [];
  const qqj = getQianQianJieApi();
  if (qqj) {
    try {
      const st = qqj.getStatus();
      if (st?.status === 'ready') providers.push('qqj');
    } catch {
      // ignore status probe error
    }
  }
  if (getExternalMemoryApi()) {
    providers.push('baibai');
  }
  if (getDatabaseApi()) {
    providers.push('acu');
  }
  return providers;
}

function oneLine(str) {
  return String(str ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
}

function formatNpcAffinity(npc) {
  const parts = [];
  if (npc.affinityInner !== null && npc.affinityInner !== undefined) {
    parts.push(`内心:${AFFINITY_INNER_LABELS[String(npc.affinityInner)] ?? npc.affinityInner}`);
  }
  if (npc.affinityOuter !== null && npc.affinityOuter !== undefined) {
    parts.push(`外在:${AFFINITY_OUTER_LABELS[String(npc.affinityOuter)] ?? npc.affinityOuter}`);
  }
  if (oneLine(npc.affinityNote)) {
    parts.push(`依据:${oneLine(npc.affinityNote)}`);
  }
  return parts.join(' / ');
}

export function formatExternalSnapshot(snapshot, userName = '主角', { maxVarsChars = 3000 } = {}) {
  if (!snapshot || typeof snapshot !== 'object') return '';
  const blocks = [];

  const st = snapshot.state || {};
  const metaLines = [];
  if (oneLine(st.time)) metaLines.push(`当前故事时间：${oneLine(st.time)}`);
  if (oneLine(st.location)) metaLines.push(`当前地点：${oneLine(st.location)}`);
  if (Array.isArray(st.locationPath) && st.locationPath.length) {
    metaLines.push(`地点层级：${st.locationPath.join(' › ')}`);
  }
  if (st.sceneFocus && typeof st.sceneFocus === 'object') {
    const sf = st.sceneFocus;
    const focusParts = [];
    if (oneLine(sf.situation)) focusParts.push(`局面:${oneLine(sf.situation)}`);
    if (Array.isArray(sf.participants) && sf.participants.length) {
      focusParts.push(`在场:${sf.participants.join('、')}`);
    }
    if (oneLine(sf.currentFocus)) focusParts.push(`焦点:${oneLine(sf.currentFocus)}`);
    if (oneLine(sf.tension)) focusParts.push(`张力:${oneLine(sf.tension)}`);
    if (oneLine(sf.pendingBeat)) focusParts.push(`待触发:${oneLine(sf.pendingBeat)}`);
    if (focusParts.length) metaLines.push(`当前局势：${focusParts.join('；')}`);
  }
  if (metaLines.length) {
    blocks.push(`[外部记忆·时空与局势]\n${metaLines.join('\n')}`);
  }

  const p = snapshot.protagonist || {};
  const pFields = [
    ['性别', p.gender],
    ['年龄', p.age],
    ['身份', p.identity],
    ['外貌', p.appearance],
    ['着装', p.outfit],
    ['状态', p.condition],
  ].filter(([, v]) => oneLine(v));
  if (pFields.length) {
    blocks.push(`[外部记忆·主角当前状态(${userName})]\n${pFields.map(([k, v]) => `- ${k}：${oneLine(v)}`).join('\n')}`);
  }

  if (Array.isArray(snapshot.npcs) && snapshot.npcs.length) {
    const npcLines = snapshot.npcs.slice(0, 30).map(n => {
      const head = [n.name, n.gender, n.title].map(oneLine).filter(Boolean).join('·');
      const details = [];
      if (oneLine(n.relation)) details.push(`关系:${oneLine(n.relation)}`);
      const aff = formatNpcAffinity(n);
      if (aff) details.push(`好感(${aff})`);
      if (n.follow) details.push('随行');
      else if (oneLine(n.location)) details.push(`位置:${oneLine(n.location)}`);
      if (oneLine(n.outfit)) details.push(`着装:${oneLine(n.outfit)}`);
      if (oneLine(n.condition)) details.push(`状态:${oneLine(n.condition)}`);
      if (oneLine(n.personality)) details.push(`性格:${oneLine(n.personality)}`);
      return `- ${head || n.name}${details.length ? ` —— ${details.join('；')}` : ''}`;
    });
    blocks.push(`[外部记忆·NPC 名册与关系]\n${npcLines.join('\n')}`);
  }

  if (Array.isArray(snapshot.plans) && snapshot.plans.length) {
    const openPlans = snapshot.plans.filter(x => x?.status === 'open');
    if (openPlans.length) {
      const lines = openPlans.slice(0, 20).map(x => {
        const meta = [x.kind, x.targetTime ? `目标时间:${x.targetTime}` : ''].filter(Boolean).join(' / ');
        return `- ${meta ? `[${meta}] ` : ''}${oneLine(x.content)}`;
      });
      blocks.push(`[外部记忆·未了结计划与伏笔]\n${lines.join('\n')}`);
    }
  }

  if (Array.isArray(snapshot.items) && snapshot.items.length) {
    const itemLines = snapshot.items.slice(0, 25).map(it => {
      const qty = typeof it.qty === 'number' ? ` ×${it.qty}` : '';
      const loc = it.carried === false && oneLine(it.location) ? ` [存于:${oneLine(it.location)}]` : '';
      const desc = oneLine(it.desc) ? `：${oneLine(it.desc)}` : '';
      return `- ${oneLine(it.name)}${qty}${loc}${desc}`;
    });
    blocks.push(`[外部记忆·物品清单]\n${itemLines.join('\n')}`);
  }

  if (Array.isArray(snapshot.lifeDetails) && snapshot.lifeDetails.length) {
    const activeDetails = snapshot.lifeDetails
      .filter(d => d && d.tier !== 'archived')
      .slice(0, 20)
      .map(d => {
        const who = !d.subject || d.subject === 'user' ? userName : d.subject;
        return `- [${who}] ${oneLine(d.text)}`;
      });
    if (activeDetails.length) {
      blocks.push(`[外部记忆·人物生活档案]\n${activeDetails.join('\n')}`);
    }
  }

  if (snapshot.vars && typeof snapshot.vars === 'object' && Object.keys(snapshot.vars).length > 0) {
    try {
      let varJson = JSON.stringify(snapshot.vars);
      const limit = Number(maxVarsChars) > 0 ? Number(maxVarsChars) : 3000;
      if (varJson.length > limit) {
        varJson = `${varJson.slice(0, limit)}...(变量过长已裁剪，原长 ${varJson.length} 字)`;
      }
      blocks.push(`[外部记忆·自定义变量]\n${varJson}`);
    } catch {
      // ignore non-serializable vars
    }
  }

  return blocks.join('\n\n');
}

export function formatQianQianJieSnapshot(snapshot, { includeHistory = true, includeSnapshot = true, maxHistoryChars = 6000 } = {}) {
  if (!snapshot || snapshot.status !== 'ready') return '';
  const blocks = [];

  if (includeHistory && snapshot.memory?.status === 'ready' && Array.isArray(snapshot.memory.floors) && snapshot.memory.floors.length) {
    const validFloors = snapshot.memory.floors
      .filter(f => f && typeof f.summary === 'string' && f.summary.trim())
      .sort((a, b) => (Number(a.messageIndex) || 0) - (Number(b.messageIndex) || 0));

    if (validFloors.length) {
      let histText = validFloors
        .map(f => `[#${f.messageIndex ?? f.assistantSeq ?? '?'}] ${f.summary.trim()}`)
        .join('\n\n');
      const limit = Number(maxHistoryChars) > 0 ? Number(maxHistoryChars) : 6000;
      if (histText.length > limit) {
        histText = `...(较早历史已裁剪)...\n${histText.slice(histText.length - limit)}`;
      }
      blocks.push(`[外部记忆·剧情摘要]\n${histText}`);
    }
  }

  if (includeSnapshot) {
    const subjects = Array.isArray(snapshot.cse?.currentSubjects) ? snapshot.cse.currentSubjects : [];
    if (subjects.length) {
      const stateLines = [];
      for (const subj of subjects.slice(0, 25)) {
        const name = oneLine(subj?.displayName) || '未知角色';
        const itemLines = [];
        for (const [layerName, list] of [['核心', subj?.core], ['近况', subj?.adaptive], ['情境', subj?.situational]]) {
          if (!Array.isArray(list)) continue;
          for (const entry of list.slice(0, 8)) {
            const text = oneLine(entry?.text);
            if (!text) continue;
            const vis = entry?.visibility === 'private'
              ? '私密认知'
              : entry?.visibility === 'authorial'
                ? '作者侧参考'
                : '';
            const toward = oneLine(entry?.towardDisplayName) ? `对${oneLine(entry.towardDisplayName)}` : '';
            const meta = [layerName, vis, toward].filter(Boolean).join('/');
            itemLines.push(`  - [${meta}] ${text}`);
          }
        }
        if (itemLines.length) {
          stateLines.push(`### ${name}\n${itemLines.join('\n')}`);
        }
      }
      if (stateLines.length) {
        blocks.push(`[外部记忆·人物当前状态]\n${stateLines.join('\n')}`);
      }
    }

    const people = snapshot.people?.status === 'ready' && Array.isArray(snapshot.people.items)
      ? snapshot.people.items
      : [];
    if (people.length) {
      const pLines = [];
      for (const person of people.slice(0, 25)) {
        const name = oneLine(person?.displayName);
        if (!name) continue;
        const aliases = Array.isArray(person?.aliases) ? person.aliases.map(oneLine).filter(a => a && a !== name) : [];
        const head = aliases.length ? `${name}（别名:${aliases.join('、')}）` : name;
        const brief = oneLine(person?.identityBrief);
        const profile = person?.profile && typeof person.profile === 'object'
          ? Object.entries(person.profile)
              .filter(([k, v]) => !['source', 'createdAt', 'updatedAt'].includes(k) && oneLine(v))
              .map(([k, v]) => `${k}:${oneLine(v)}`)
              .slice(0, 5)
              .join('；')
          : '';
        const detail = profile || brief;
        if (detail || aliases.length) {
          pLines.push(`- ${head}${detail ? `：${detail}` : ''}`);
        }
      }
      if (pLines.length) {
        blocks.push(`[外部记忆·人物档案索引]\n${pLines.join('\n')}`);
      }
    }
  }

  return blocks.join('\n\n');
}

function collectExternalExtensionPrompts(ctx, { excludeBaiBaiSlots = false, excludeQqjSlots = false } = {}) {
  const prompts = ctx?.extensionPrompts;
  if (!prompts || typeof prompts !== 'object') return '';

  const skipKeys = new Set([
    INJECT_PROMPT_KEY,
    '1_persona',
    '2_floating_prompt',
    '3_vectors',
    'QUIET_PROMPT',
    'STORY_STRING',
    EXTERNAL_TIMETAG_KEY,
    QQJ_CLOCK_KEY,
  ]);
  if (excludeBaiBaiSlots) {
    skipKeys.add(EXTERNAL_HISTORY_KEY);
    skipKeys.add(EXTERNAL_STATE_KEY);
    skipKeys.add(EXTERNAL_VECTOR_RECALL_KEY);
  }
  if (excludeQqjSlots) {
    skipKeys.add(QQJ_RECALL_KEY);
    skipKeys.add(QQJ_PREQUEL_KEY);
  }

  const blocks = [];
  for (const [key, entry] of Object.entries(prompts)) {
    if (skipKeys.has(key)) continue;
    if (key.startsWith('DEPTH_PROMPT') || key.startsWith('CUSTOM_WI_')) continue;
    const val = typeof entry?.value === 'string' ? entry.value.trim() : '';
    if (!val) continue;
    blocks.push(`[扩展记忆槽:${key}]\n${val}`);
  }
  return blocks.join('\n\n');
}

async function collectFromQianQianJie(ctx, qqj, opts, maxHistoryChars) {
  let statusObj;
  try {
    statusObj = qqj.getStatus();
  } catch {
    return '';
  }
  if (statusObj?.status !== 'ready') return '';

  const blocks = [];

  // 1) Prefer live prepared prompt snapshot (produced after qqj_v3_recall_interceptor)
  if (opts.includeVectorRecall !== false) {
    let recallText = '';
    let prequelText = '';

    if (typeof qqj.getPromptSnapshot === 'function') {
      try {
        const ps = qqj.getPromptSnapshot();
        if (ps?.status === 'ready') {
          recallText = String(ps.recall?.text || '').trim();
          prequelText = String(ps.prequel?.text || '').trim();
        }
      } catch (err) {
        console.warn('[ST-Director-Planner] Failed reading qqj getPromptSnapshot:', err);
      }
    }

    if (!prequelText) {
      prequelText = String(ctx?.extensionPrompts?.[QQJ_PREQUEL_KEY]?.value || '').trim();
    }
    if (!recallText) {
      recallText = String(ctx?.extensionPrompts?.[QQJ_RECALL_KEY]?.value || '').trim();
    }

    if (prequelText) blocks.push(`[外部记忆·前情材料]\n${prequelText}`);
    if (recallText) blocks.push(`[外部记忆·本轮精准召回与人物状态]\n${recallText}`);
  }

  // 2) Fallback for dry-run Token inspection or short-chat early-body skip: read memory snapshot / readMemory
  if (blocks.length === 0 && (opts.includeHistory !== false || opts.includeSnapshot !== false)) {
    if (typeof qqj.getSnapshot === 'function') {
      try {
        const snap = qqj.getSnapshot();
        const snapText = formatQianQianJieSnapshot(snap, {
          includeHistory: opts.includeHistory !== false,
          includeSnapshot: opts.includeSnapshot !== false,
          maxHistoryChars,
        });
        if (snapText) blocks.push(snapText);
      } catch (err) {
        console.warn('[ST-Director-Planner] Failed reading qqj getSnapshot:', err);
      }
    }

    if (blocks.length === 0 && typeof qqj.readMemory === 'function') {
      try {
        const res = await qqj.readMemory();
        let txt = res?.status === 'ready' ? String(res.text || '').trim() : '';
        if (txt.length > maxHistoryChars) {
          txt = `...(较早记忆已裁剪)...\n${txt.slice(txt.length - maxHistoryChars)}`;
        }
        if (txt) blocks.push(txt);
      } catch (err) {
        console.warn('[ST-Director-Planner] Failed reading qqj readMemory:', err);
      }
    }
  }

  return blocks.join('\n\n');
}

function collectFromBaiBaiBook(ctx, extApi, settings, opts, { targetFloorIndex, userName, maxHistoryChars }) {
  const blocks = [];

  if (opts.includeHistory !== false) {
    try {
      let histText = '';
      if (opts.useInjectedHistoryOnly && typeof extApi.getInjectedHistory === 'function') {
        const hist = extApi.getInjectedHistory();
        histText = String(hist?.relativeText || hist?.text || '').trim();
      } else if (typeof extApi.getHistory === 'function') {
        const before = Number.isInteger(targetFloorIndex) && targetFloorIndex > 0
          ? Math.min(targetFloorIndex, ctx?.chat?.length ?? targetFloorIndex)
          : undefined;
        const hist = before !== undefined ? extApi.getHistory({ before }) : extApi.getHistory();
        histText = String(hist?.relativeText || hist?.text || '').trim();
      }

      if (histText.length > maxHistoryChars) {
        histText = `...(较早历史已裁剪)...\n${histText.slice(histText.length - maxHistoryChars)}`;
      }
      if (histText) {
        blocks.push(`[外部记忆·已发生事件概览]\n${histText}`);
      }
    } catch (err) {
      console.warn('[ST-Director-Planner] Failed reading external memory history:', err);
    }
  }

  if (opts.includeSnapshot !== false) {
    try {
      const snapshot = extApi.getSnapshot();
      const maxVarsChars = Number(settings?.budget?.maxVarsChars) || 3000;
      const snapText = formatExternalSnapshot(snapshot, userName, { maxVarsChars });
      if (snapText) blocks.push(snapText);
    } catch (err) {
      console.warn('[ST-Director-Planner] Failed reading external memory snapshot:', err);
    }
  }

  if (opts.includeVectorRecall !== false) {
    const recallText = String(ctx?.extensionPrompts?.[EXTERNAL_VECTOR_RECALL_KEY]?.value || '').trim();
    if (recallText) {
      blocks.push(`[外部记忆·本轮向量精准召回]\n${recallText}`);
    }
  }

  return blocks.join('\n\n');
}

export function formatDatabaseTables(tableJson, { maxChars = 6000 } = {}) {
  if (!tableJson || typeof tableJson !== 'object') return '';
  const blocks = [];

  for (const [key, sheet] of Object.entries(tableJson)) {
    if (!sheet || typeof sheet !== 'object' || key === 'mate') continue;
    const name = oneLine(sheet.name);
    const content = Array.isArray(sheet.content) ? sheet.content : [];
    if (!name || content.length <= 1) continue;

    const headerRow = Array.isArray(content[0]) ? content[0].slice(1) : [];
    const dataRows = content.slice(1);
    const rowBlocks = [];

    for (let i = 0; i < dataRows.length; i++) {
      const row = Array.isArray(dataRows[i]) ? dataRows[i].slice(1) : [];
      const cells = [];
      for (let colIdx = 0; colIdx < Math.max(headerRow.length, row.length); colIdx++) {
        const val = oneLine(row[colIdx]);
        if (!val) continue;
        const label = oneLine(headerRow[colIdx]) || `列${colIdx + 1}`;
        cells.push(`${label}:${val}`);
      }
      if (cells.length) {
        rowBlocks.push(`- [${i + 1}] ${cells.join(' | ')}`);
      }
    }

    if (rowBlocks.length) {
      blocks.push(`## ${name}\n${rowBlocks.join('\n')}`);
    }
  }

  if (!blocks.length) return '';
  let text = `[外部记忆·结构化记忆表格]\n${blocks.join('\n\n')}`;
  const limit = Number(maxChars) > 0 ? Number(maxChars) : 6000;
  if (text.length > limit) {
    text = `${text.slice(0, limit)}\n...(表格数据超出上限 ${limit} 字已裁剪，原长 ${text.length} 字)...`;
  }
  return text;
}

/**
 * Collects $5 memory summary + current structured state.
 * Automatically bridges public read-only memory APIs (`qqj_v3_public_bridge_v1`,
 * `STBaiBaiBook`, `AutoCardUpdaterAPI`) and merges/falls back cleanly to generic extensionPrompts.
 */
export async function collectMemorySlot(ctx, settings, { targetFloorIndex, userName, worldbookText = '' }) {
  const source = settings.memorySource || 'external_auto';
  const providers = getDetectedExternalMemoryProviders();
  if (source === 'none') {
    return { text: '', sourceUsed: 'none', externalApiDetected: providers.length > 0 };
  }

  const opts = settings.memoryOptions || settings.baibaiOptions || {};
  const maxHistoryChars = Number(opts.maxHistoryChars) > 0 ? Number(opts.maxHistoryChars) : 6000;

  if (source === 'external_auto' || source === 'baibai_auto') {
    const sections = [];
    const usedTags = [];
    let excludeBaiBaiSlots = false;
    let excludeQqjSlots = false;

    const qqj = getQianQianJieApi();
    if (qqj) {
      const qqjText = await collectFromQianQianJie(ctx, qqj, opts, maxHistoryChars);
      if (qqjText) {
        sections.push(qqjText);
        usedTags.push('qqj_api');
        excludeQqjSlots = true;
      }
    }

    const bbs = getExternalMemoryApi();
    if (bbs) {
      const bbsText = collectFromBaiBaiBook(ctx, bbs, settings, opts, { targetFloorIndex, userName, maxHistoryChars });
      if (bbsText) {
        sections.push(bbsText);
        usedTags.push('external_api');
        excludeBaiBaiSlots = true;
      }
    }

    const acu = getDatabaseApi();
    const worldbookAlreadyHasAcuTables = typeof worldbookText === 'string'
      && worldbookText.includes('st-memory-enhancement插件保存的全部表格数据');
    if (acu && opts.includeSnapshot !== false && !worldbookAlreadyHasAcuTables) {
      try {
        const tableJson = acu.exportTableAsJson();
        const acuText = formatDatabaseTables(tableJson, { maxChars: maxHistoryChars });
        if (acuText) {
          sections.push(acuText);
          usedTags.push('acu_api');
        }
      } catch (err) {
        console.warn('[ST-Director-Planner] Failed reading AutoCardUpdaterAPI tables:', err);
      }
    }

    // Also include any other third-party extensionPrompts not already collected above
    const extraExtText = collectExternalExtensionPrompts(ctx, { excludeBaiBaiSlots, excludeQqjSlots });
    if (extraExtText) {
      sections.push(extraExtText);
      usedTags.push('extension_prompts');
    }

    if (sections.length > 0) {
      return {
        text: sections.join('\n\n'),
        sourceUsed: usedTags.join('+'),
        externalApiDetected: providers.length > 0,
      };
    }

    return {
      text: '',
      sourceUsed: providers.length > 0 ? 'external_empty' : 'empty',
      externalApiDetected: providers.length > 0,
    };
  }

  const extText = collectExternalExtensionPrompts(ctx, { excludeBaiBaiSlots: false, excludeQqjSlots: false });
  return {
    text: extText,
    sourceUsed: extText ? 'extension_prompts' : 'empty',
    externalApiDetected: providers.length > 0,
  };
}

function getCharacterWorldbookNames(ctx) {
  const names = new Set();
  const chid = ctx?.characterId;
  const charObj = chid !== undefined && chid !== null ? ctx?.characters?.[chid] : null;

  const primary = charObj?.data?.extensions?.world;
  if (typeof primary === 'string' && primary.trim()) {
    names.add(primary.trim());
  }

  const chatWorld = ctx?.chatMetadata?.world_info;
  if (typeof chatWorld === 'string' && chatWorld.trim()) {
    names.add(chatWorld.trim());
  }

  return [...names];
}

function extractEntriesFromWorldData(worldName, worldData, disabledEntries, { constantOnly = false, stripMarkup = true } = {}) {
  if (!worldData || typeof worldData !== 'object') return [];
  const entriesObj = worldData.entries && typeof worldData.entries === 'object' ? worldData.entries : {};
  const disabledSet = Array.isArray(disabledEntries) ? new Set(disabledEntries.map(String)) : null;

  const rows = [];
  for (const [uid, entry] of Object.entries(entriesObj)) {
    if (!entry || entry.disable === true) continue;
    if (constantOnly && entry.constant !== true) continue;
    let content = String(entry.content || '').trim();
    if (!content) continue;
    if (stripMarkup) {
      content = stripFrontendNoise(content);
      if (!content) continue;
    }
    const title = String(entry.comment || (Array.isArray(entry.key) ? entry.key.join(', ') : '') || `条目#${uid}`).trim();
    if (disabledSet && (disabledSet.has(String(uid)) || disabledSet.has(title) || disabledSet.has(`${worldName}:${uid}`))) {
      continue;
    }
    const order = Number.isFinite(Number(entry.order)) ? Number(entry.order) : 100;
    rows.push({ order, title, content, chars: content.length });
  }

  rows.sort((a, b) => a.order - b.order);
  return rows;
}

function clampTextWithNotice(text, maxChars, label) {
  const limit = Number(maxChars);
  if (!Number.isFinite(limit) || limit <= 0 || text.length <= limit) {
    return { text, truncated: false, originalChars: text.length };
  }
  return {
    text: `${text.slice(0, limit)}\n...(${label}超出上限 ${limit} 字已裁剪，原长 ${text.length} 字)...`,
    truncated: true,
    originalChars: text.length,
  };
}

export async function collectWorldbookSlot(ctx, preset, recentChatTexts = [], settings = {}) {
  if (!preset || preset.worldbookEnabled === false) {
    return { text: '', modeUsed: 'disabled', truncated: false, originalChars: 0, topItems: [] };
  }

  const budget = settings?.budget || {};
  const stripMarkup = budget.stripFrontendMarkup !== false;
  const maxChars = Number(budget.maxWorldbookChars) > 0 ? Number(budget.maxWorldbookChars) : 16000;

  let source = preset.worldbookSource || 'active';
  if (budget.forceActiveWorldbook !== false && source === 'character') {
    source = 'active';
  }

  if (source === 'active' && typeof ctx?.getWorldInfoPrompt === 'function') {
    try {
      // SillyTavern's checkWorldInfo expects newest-first order (see public/script.js:4565)
      const chatForWI = recentChatTexts.length ? [...recentChatTexts].reverse() : [''];
      const fields = typeof ctx?.getCharacterCardFields === 'function' ? ctx.getCharacterCardFields() : {};
      const globalScanData = {
        personaDescription: fields?.persona || '',
        characterDescription: fields?.description || '',
        characterPersonality: fields?.personality || '',
        characterDepthPrompt: fields?.charDepthPrompt || '',
        scenario: fields?.scenario || '',
        creatorNotes: fields?.creatorNotes || '',
        trigger: 'normal',
      };
      const wiBudgetContext = Math.min(ctx.maxContext || 16384, Math.max(8192, maxChars * 2));
      const res = await ctx.getWorldInfoPrompt(chatForWI, wiBudgetContext, true, globalScanData);

      const rawBlocks = [];
      const pushBlock = (label, raw) => {
        const cleaned = stripMarkup ? stripFrontendNoise(String(raw || '')) : String(raw || '').trim();
        if (cleaned) rawBlocks.push({ title: label, text: cleaned, chars: cleaned.length });
      };

      pushBlock('WI:Before', res?.worldInfoBefore);
      pushBlock('WI:After', res?.worldInfoAfter);

      if (Array.isArray(res?.worldInfoDepth)) {
        for (const d of res.worldInfoDepth) {
          if (Array.isArray(d?.entries)) {
            for (const entryText of d.entries) {
              pushBlock(`WI:@D${d.depth ?? 0}`, entryText);
            }
          }
        }
      }
      if (Array.isArray(res?.worldInfoExamples)) {
        for (const ex of res.worldInfoExamples) {
          pushBlock('WI:Example', ex?.content);
        }
      }
      if (Array.isArray(res?.anBefore)) {
        for (const t of res.anBefore) pushBlock('WI:ANBefore', t);
      }
      if (Array.isArray(res?.anAfter)) {
        for (const t of res.anAfter) pushBlock('WI:ANAfter', t);
      }

      // Deduplicate identical activated chunks
      const seen = new Set();
      const deduped = [];
      for (const b of rawBlocks) {
        if (seen.has(b.text)) continue;
        seen.add(b.text);
        deduped.push(b);
      }

      const joined = deduped.map(b => b.text).join('\n\n');
      const clamped = clampTextWithNotice(joined, maxChars, '激活世界书');
      const topItems = [...deduped]
        .sort((a, b) => b.chars - a.chars)
        .slice(0, 5)
        .map(x => ({ title: x.title, chars: x.chars }));

      return {
        text: clamped.text,
        modeUsed: 'active',
        truncated: clamped.truncated,
        originalChars: clamped.originalChars,
        topItems,
      };
    } catch (err) {
      console.warn('[ST-Director-Planner] getWorldInfoPrompt failed, falling back to constant character entries:', err);
      source = 'character_constant';
    }
  }

  let bookNames = [];
  if (source === 'manual' && Array.isArray(preset.selectedWorldbooks) && preset.selectedWorldbooks.length) {
    bookNames = preset.selectedWorldbooks.filter(Boolean);
  } else {
    bookNames = getCharacterWorldbookNames(ctx);
  }

  if (!bookNames.length || typeof ctx?.loadWorldInfo !== 'function') {
    return { text: '', modeUsed: source, truncated: false, originalChars: 0, topItems: [] };
  }

  const constantOnly = source === 'character_constant';
  const sections = [];
  const allRows = [];
  for (const name of bookNames) {
    try {
      const data = await ctx.loadWorldInfo(name);
      const rows = extractEntriesFromWorldData(name, data, preset.disabledWorldbookEntries, {
        constantOnly,
        stripMarkup,
      });
      if (rows.length) {
        for (const r of rows) allRows.push({ title: `${name} / ${r.title}`, chars: r.chars });
        sections.push(`[世界书：${name}]\n${rows.map(r => `### ${r.title}\n${r.content}`).join('\n\n')}`);
      }
    } catch (err) {
      console.warn(`[ST-Director-Planner] Failed loading worldbook "${name}":`, err);
    }
  }

  const joined = sections.join('\n\n');
  const clamped = clampTextWithNotice(joined, maxChars, '世界书');
  const topItems = [...allRows]
    .sort((a, b) => b.chars - a.chars)
    .slice(0, 5);

  return {
    text: clamped.text,
    modeUsed: source,
    truncated: clamped.truncated,
    originalChars: clamped.originalChars,
    topItems,
  };
}

export async function estimateTokens(ctx, text) {
  const s = String(text ?? '');
  if (!s) return 0;
  if (typeof ctx?.getTokenCountAsync === 'function') {
    try {
      const n = await ctx.getTokenCountAsync(s);
      if (Number.isFinite(n)) return n;
    } catch {
      // fall through to byte heuristic
    }
  }
  const bytes = new TextEncoder().encode(s).length;
  return Math.ceil(bytes / 3.2);
}

export function collectCharacterAndPersonaSlots(ctx) {
  const fields = typeof ctx?.getCharacterCardFields === 'function' ? ctx.getCharacterCardFields() : {};
  const userName = String(ctx?.name1 || 'User').trim();
  const charName = String(ctx?.name2 || 'Character').trim();

  const personaText = String(
    fields?.persona
      || ctx?.powerUserSettings?.persona_description
      || ctx?.extensionPrompts?.['1_persona']?.value
      || '',
  ).trim();

  const charBlocks = [];
  if (fields?.description?.trim()) charBlocks.push(`【角色描述】\n${fields.description.trim()}`);
  if (fields?.personality?.trim()) charBlocks.push(`【性格设定】\n${fields.personality.trim()}`);
  if (fields?.scenario?.trim()) charBlocks.push(`【背景/场景】\n${fields.scenario.trim()}`);
  if (fields?.mesExamples?.trim()) charBlocks.push(`【台词示例】\n${fields.mesExamples.trim()}`);

  return {
    userName,
    charName,
    slotU: personaText || `${userName}（无额外人设说明）`,
    slotC: charBlocks.join('\n\n'),
  };
}

function isUsableStoryMessage(msg) {
  if (!msg || typeof msg.mes !== 'string' || !msg.mes.trim()) return false;
  if (msg.is_system === true) return false;
  if (msg.extra?.bbs_omit === true) return false;
  return true;
}

/**
 * Resolves the latest user input ($8), target AI floor index, and cleaned prior turns ($7).
 */
export function collectChatAndInputSlots(chatArray, preset, { userName, charName }, settings = {}) {
  const list = Array.isArray(chatArray) ? chatArray : [];
  let latestUserIndex = -1;
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if (m && m.is_user && !m.is_system && typeof m.mes === 'string' && m.mes.trim()) {
      latestUserIndex = i;
      break;
    }
  }

  const latestUserInput = latestUserIndex >= 0 ? list[latestUserIndex].mes.trim() : '';
  const targetFloorIndex = latestUserIndex >= 0 ? latestUserIndex + 1 : list.length;

  const maxTurns = Math.max(1, Number(preset?.contextTurnCount) || 3);
  const extractRules = preset?.contextExtractRules || [];
  const excludeRules = preset?.contextExcludeRules || [];
  const stripMarkup = settings?.budget?.stripFrontendMarkup !== false;
  const maxContextChars = Number(settings?.budget?.maxContextChars) > 0 ? Number(settings.budget.maxContextChars) : 12000;

  const historyEnd = latestUserIndex >= 0 ? latestUserIndex : list.length;
  const collected = [];
  const rawScanTexts = [];
  let accChars = 0;

  for (let i = historyEnd - 1; i >= 0 && collected.length < maxTurns; i--) {
    const m = list[i];
    if (!isUsableStoryMessage(m)) continue;
    const cleaned = cleanMessageContent(m.mes, extractRules, excludeRules, { stripMarkup });
    if (!cleaned) continue;
    const speaker = m.name || (m.is_user ? userName : charName);
    const block = `${speaker}：\n${cleaned}`;
    if (accChars + block.length > maxContextChars && collected.length > 0) {
      break;
    }
    const clippedBlock = block.length > maxContextChars
      ? `...(较早前文已裁剪)...\n${block.slice(block.length - maxContextChars)}`
      : block;
    collected.unshift(clippedBlock);
    rawScanTexts.unshift(cleaned);
    accChars += clippedBlock.length;
  }

  if (latestUserInput) {
    rawScanTexts.push(latestUserInput);
  }

  return {
    latestUserIndex,
    targetFloorIndex,
    slot8: latestUserInput,
    slot7: collected.join('\n\n---\n\n'),
    rawScanTexts,
  };
}
