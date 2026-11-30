import {
  INJECT_PROMPT_KEY,
  ST_PROMPT_POSITION,
  ST_PROMPT_ROLE,
} from './defaults.js';
import {
  collectCharacterAndPersonaSlots,
  collectChatAndInputSlots,
  collectMemorySlot,
  collectWorldbookSlot,
  estimateTokens,
  getStContext,
} from './memory-bridge.js';
import { requestPlannerCompletion } from './api-client.js';
import { getActivePreset, getSettings } from './settings-store.js';
import {
  getCachedPlanForFloor,
  getPreviousInjectedTags,
  pruneRecordsBeyondChatLength,
  resolveEffectiveStoryDirection,
  saveFloorPlanRecord,
} from './state-store.js';
import {
  extractXmlTags,
  normalizeRole,
  parseTagList,
  renderEjs,
  replaceSlots,
  stripThinkingBlocks,
} from './template-engine.js';

let isPlanning = false;
let activeAbortController = null;
let reviewHandler = null;
let statusHandler = null;
let onHistoryUpdated = null;

export function registerUiHooks({ onReview, onStatus, onHistoryChange } = {}) {
  if (typeof onReview === 'function') reviewHandler = onReview;
  if (typeof onStatus === 'function') statusHandler = onStatus;
  if (typeof onHistoryChange === 'function') onHistoryUpdated = onHistoryChange;
}

export function abortOngoingPlanning() {
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
}

function notifyStatus(state) {
  try {
    statusHandler?.(state);
  } catch (err) {
    console.warn('[ST-Director-Planner] Status handler error:', err);
  }
}

export function applyDirectiveInjection(ctx, directiveText, settings = getSettings()) {
  if (!ctx || typeof ctx.setExtensionPrompt !== 'function') return;
  const text = String(directiveText || '').trim();
  const depth = Number.isFinite(Number(settings.injectDepth)) ? Math.max(0, Math.floor(Number(settings.injectDepth))) : 0;
  const role = Number.isFinite(Number(settings.injectRole)) ? Number(settings.injectRole) : ST_PROMPT_ROLE.SYSTEM;
  ctx.setExtensionPrompt(INJECT_PROMPT_KEY, text, ST_PROMPT_POSITION.IN_CHAT, depth, false, role, null);
}

export function clearDirectiveInjection(ctx = getStContext()) {
  if (!ctx || typeof ctx.setExtensionPrompt !== 'function') return;
  ctx.setExtensionPrompt(INJECT_PROMPT_KEY, '', ST_PROMPT_POSITION.IN_CHAT, 0, false, ST_PROMPT_ROLE.SYSTEM, null);
}

/**
 * Merges the rendered directive into the latest user message inside SillyTavern's temporary
 * `coreChat` clone (does not mutate persistent chat history).
 * If the preset's finalSystemDirective already includes `$8`, replaces `mes` cleanly with zero
 * duplication; otherwise appends the directive below the original user message.
 */
export function mergeDirectiveIntoCoreChat(coreChat, directiveText, { templateIncludesSlot8 = true } = {}) {
  if (!Array.isArray(coreChat) || !coreChat.length) return false;
  const text = String(directiveText || '').trim();
  if (!text) return false;

  for (let i = coreChat.length - 1; i >= 0; i--) {
    const m = coreChat[i];
    if (m && m.is_user && !m.is_system && typeof m.mes === 'string') {
      if (templateIncludesSlot8) {
        m.mes = text;
      } else {
        m.mes = `${m.mes.trim()}\n\n${text}`;
      }
      return true;
    }
  }
  return false;
}

function deliverDirectiveToProseModel(ctx, coreChat, directiveText, preset, settings) {
  const mode = settings?.injectMode || 'merge_user';
  if (mode === 'merge_user') {
    clearDirectiveInjection(ctx);
    const templateIncludesSlot8 = /\$8\b/.test(String(preset?.finalSystemDirective || ''));
    const merged = mergeDirectiveIntoCoreChat(coreChat, directiveText, { templateIncludesSlot8 });
    if (merged) return 'merge_user';
    // Fallback when no user turn exists in coreChat (e.g., greeting continue)
  }
  applyDirectiveInjection(ctx, directiveText, settings);
  return 'extension_prompt';
}

export function buildTaskMessages(
  task,
  slots,
  previousTags,
  { userName, charName, customForbid, storyDirection = '', knownTags = [] },
) {
  const scope = {
    userName,
    charName,
    user: userName,
    char: charName,
    date: new Date().toISOString().slice(0, 10),
  };

  const trimmedDirection = String(storyDirection || '').trim();
  const tagMap = {
    ...previousTags,
    customForbid: String(customForbid || '').trim() || '（未设置额外全局禁止清单）',
    storyDirection: trimmedDirection || '（未额外指定，顺应角色设定与当前剧情自然发展）',
    storyTone: trimmedDirection || '（未额外指定，顺应角色设定与当前剧情自然发展）',
  };

  // Fill any declared cross-turn tags that have no prior value yet (e.g., first turn)
  const declared = new Set([
    ...parseTagList(knownTags),
    ...parseTagList(task?.extractTags),
    ...parseTagList(task?.extractInjectTags),
  ]);
  for (const t of declared) {
    if (!Object.prototype.hasOwnProperty.call(tagMap, t) || !tagMap[t]) {
      tagMap[t] = '（暂无记录）';
    }
  }

  const promptGroup = Array.isArray(task?.promptGroup) ? task.promptGroup : [];
  const hasExplicitDirectionSlot = promptGroup.some(
    item => typeof item?.content === 'string' && /\{\{\s*(storyDirection|storyTone)\s*\}\}/.test(item.content),
  );
  const messages = [];
  const consumedLargeSlots = new Set();

  for (const item of promptGroup) {
    if (!item || typeof item.content !== 'string') continue;
    let rendered = renderEjs(item.content, scope);
    rendered = replaceSlots(rendered, slots, tagMap, { consumedLargeSlots });
    if (rendered.trim()) {
      messages.push({
        role: normalizeRole(item.role),
        content: rendered,
      });
    }
  }

  // Auto-inject <story_direction> for built-in and imported external presets alike when user set tone/tendency
  if (trimmedDirection && !hasExplicitDirectionSlot) {
    const directionMsg = {
      role: 'system',
      content: [
        '<story_direction>',
        '# 玩家指定的故事基调与剧情发展倾向',
        '请在严格遵守角色真实人设、空间物理边界与信息防全知防火墙的前提下，将以下基调与倾向自然融入本场氛围、人物互动张力、镜头节拍与伏笔推进中（切忌生硬说教或破坏人设强行转折）：',
        trimmedDirection,
        '</story_direction>',
      ].join('\n'),
    };
    const lastIdx = messages.length - 1;
    if (lastIdx >= 0 && messages[lastIdx].role === 'user') {
      messages.splice(lastIdx, 0, directionMsg);
    } else {
      messages.push(directionMsg);
    }
  }

  return messages;
}

function buildFinalDirective(preset, slots, extractedTags, settings, effectiveDirection = null) {
  let template = String(preset?.finalSystemDirective || '').trim();
  if (!template) {
    const blocks = Object.entries(extractedTags)
      .filter(([, v]) => String(v || '').trim())
      .map(([k, v]) => `<${k}>\n${v}\n</${k}>`);
    template = blocks.length ? `$8\n\n${blocks.join('\n\n')}` : '';
  }

  let directive = replaceSlots(template, slots, extractedTags);
  // Strip any empty remaining tag placeholders so正文模型 doesn't see raw {{recall}}
  directive = directive.replace(/\{\{\s*[A-Za-z0-9_.-]+\s*\}\}/g, '').replace(/\n{3,}/g, '\n\n').trim();

  if (effectiveDirection?.direction?.injectToFinal && effectiveDirection?.compactText) {
    const dirBlock = `【本场故事基调与推进倾向】\n${effectiveDirection.compactText}`;
    if (!directive.includes(effectiveDirection.compactText)) {
      const closeTag = '</director_brief>';
      const closeIdx = directive.lastIndexOf(closeTag);
      if (closeIdx >= 0) {
        directive = `${directive.slice(0, closeIdx).trimEnd()}\n\n${dirBlock}\n${directive.slice(closeIdx)}`.trim();
      } else {
        directive = `${directive}\n\n${dirBlock}`.trim();
      }
    }
  }

  if (settings?.appendCustomForbidToFinal && String(settings.customForbidRules || '').trim()) {
    const customBlock = String(settings.customForbidRules).trim();
    if (!directive.includes(customBlock)) {
      directive = `${directive}\n\n【附加全局禁止规则（必须严格遵守）】\n${customBlock}`.trim();
    }
  }

  return directive;
}

/**
 * Pure pipeline runner (testable offline with a mock callApi).
 */
export async function executePresetPipeline({
  preset,
  slots,
  previousTags = {},
  userName = 'User',
  charName = 'Character',
  settings,
  storyDirection = null,
  callApi,
  signal,
  onProgress,
}) {
  const enabledTasks = (Array.isArray(preset?.plotTasks) ? preset.plotTasks : [])
    .filter(t => t && t.enabled !== false)
    .sort((a, b) => (Number(a.stage) || 1) - (Number(b.stage) || 1) || (Number(a.order) || 0) - (Number(b.order) || 0));

  if (!enabledTasks.length) {
    throw new Error('当前预设没有启用的规划任务。');
  }

  const effectiveDirection = storyDirection && typeof storyDirection === 'object' && 'text' in storyDirection
    ? storyDirection
    : resolveEffectiveStoryDirection(settings, storyDirection);

  const mergedExtracted = {};
  const currentTurnInjected = {};
  const rawOutputs = [];
  const startedAt = Date.now();

  const scratchpadTags = parseTagList(settings?.budget?.scratchpadTags || 'think,thinking');
  const presetKnownTags = [
    ...parseTagList(preset?.extractTags),
    ...parseTagList(preset?.extractInjectTags),
  ];

  for (let idx = 0; idx < enabledTasks.length; idx++) {
    const task = enabledTasks[idx];
    const extractTagNames = parseTagList(task.extractTags || preset.extractTags);
    const injectTagNames = parseTagList(task.extractInjectTags || preset.extractInjectTags);
    const minLength = Math.max(0, Number(task.minLength ?? preset.minLength ?? 0));
    const maxRetries = Math.max(0, Math.min(5, Number(task.maxRetries ?? 2)));

    // Task sees previous turn's state, overlaid with any tags already produced by earlier tasks in THIS turn
    const visibleInjected = { ...previousTags, ...currentTurnInjected };
    const messages = buildTaskMessages(task, slots, visibleInjected, {
      userName,
      charName,
      customForbid: settings?.customForbidRules,
      storyDirection: effectiveDirection.text,
      knownTags: [...presetKnownTags, ...extractTagNames, ...injectTagNames],
    });

    let lastRaw = '';
    let lastError = null;
    let taskExtracted = {};
    let taskInjected = {};

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (signal?.aborted) {
        throw new DOMException('规划已被用户取消', 'AbortError');
      }

      onProgress?.({
        taskIndex: idx + 1,
        taskTotal: enabledTasks.length,
        taskName: task.name || task.id,
        attempt: attempt + 1,
        maxAttempts: maxRetries + 1,
      });

      try {
        lastRaw = await callApi(messages, { signal });
        const stripped = stripThinkingBlocks(lastRaw, scratchpadTags);
        taskExtracted = extractXmlTags(lastRaw, extractTagNames, { scratchpadTags });
        taskInjected = extractXmlTags(lastRaw, injectTagNames, { scratchpadTags });

        const extractedValues = Object.values(taskExtracted).filter(v => v && v.trim());
        const combinedLen = extractedValues.length
          ? extractedValues.join('\n').length
          : stripped.length;

        const hasExpectedTag = extractTagNames.length === 0 || extractedValues.length > 0;
        if (hasExpectedTag && combinedLen >= minLength) {
          lastError = null;
          break;
        }

        lastError = new Error(
          !hasExpectedTag
            ? `未提取到预期标签 (${extractTagNames.join(', ')})`
            : `输出长度不足 (${combinedLen} < ${minLength})`,
        );
      } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) throw err;
        lastError = err;
      }
    }

    if (!lastRaw && lastError) {
      throw lastError;
    }

    // Fallback when model ignored XML tags completely: use stripped output under first tag
    if (extractTagNames.length > 0 && Object.values(taskExtracted).every(v => !v)) {
      const stripped = stripThinkingBlocks(lastRaw, scratchpadTags);
      if (stripped) {
        taskExtracted[extractTagNames[0]] = stripped;
      }
    }

    const mergeMode = task.mergeStrategy === 'replace' ? 'replace' : 'append';
    for (const [k, v] of Object.entries(taskExtracted)) {
      if (!v) continue;
      mergedExtracted[k] = mergeMode === 'replace' || !mergedExtracted[k]
        ? v
        : `${mergedExtracted[k]}\n\n${v}`;
    }
    // Cross-turn state tags must REPLACE the previous turn's snapshot rather than snowballing every turn;
    // mergeMode ('append' vs 'replace') only applies across multiple tasks within the SAME turn.
    for (const [k, v] of Object.entries(taskInjected)) {
      if (!v) continue;
      currentTurnInjected[k] = mergeMode === 'replace' || !currentTurnInjected[k]
        ? v
        : `${currentTurnInjected[k]}\n\n${v}`;
    }

    rawOutputs.push({
      taskId: task.id,
      taskName: task.name,
      raw: lastRaw,
      warning: lastError ? String(lastError.message || lastError) : '',
    });
  }

  const finalInjectedTags = { ...previousTags, ...currentTurnInjected };
  const finalDirective = buildFinalDirective(preset, slots, mergedExtracted, settings, effectiveDirection);
  return {
    extractedTags: mergedExtracted,
    injectedTags: finalInjectedTags,
    finalDirective,
    rawOutputs,
    elapsedMs: Date.now() - startedAt,
  };
}

function shouldInterceptGeneration(type, settings) {
  if (!settings?.enabled) return false;
  const genType = String(type || 'normal').toLowerCase();
  if (genType === 'quiet' || genType === 'impersonate') return false;

  const t = settings.trigger || {};
  if (genType === 'regenerate') return Boolean(t.regenerate);
  if (genType === 'swipe') return Boolean(t.swipe);
  if (genType === 'continue') return Boolean(t.continue);
  return t.normal !== false;
}

async function assembleSlotsForChat(ctx, chatArray, preset, settings) {
  const { userName, charName, slotU, slotC } = collectCharacterAndPersonaSlots(ctx);
  const { targetFloorIndex, slot8, slot7, rawScanTexts } = collectChatAndInputSlots(
    chatArray,
    preset,
    { userName, charName },
    settings,
  );
  const wb = await collectWorldbookSlot(ctx, preset, rawScanTexts, settings);
  const mem = await collectMemorySlot(ctx, settings, { targetFloorIndex, userName, worldbookText: wb.text });
  const previousTags = getPreviousInjectedTags(targetFloorIndex);

  const slots = {
    $U: slotU,
    $C: slotC,
    $1: wb.text,
    $5: mem.text,
    $7: slot7,
    $8: slot8,
  };

  return {
    userName,
    charName,
    targetFloorIndex,
    slot8,
    wb,
    mem,
    previousTags,
    slots,
  };
}

/**
 * Zero-cost prompt budget inspection: computes exact char/token breakdown per slot
 * so users can immediately pinpoint what is consuming planner input tokens.
 */
export async function inspectCurrentPromptBudget() {
  const ctx = getStContext();
  if (!ctx) throw new Error('SillyTavern 上下文不可用');

  const settings = getSettings();
  const preset = getActivePreset(settings);
  const effectiveChat = ctx.chat || [];

  const assembled = await assembleSlotsForChat(ctx, effectiveChat, preset, settings);
  const effectiveDirection = resolveEffectiveStoryDirection(settings);
  const firstTask = (preset.plotTasks || []).find(t => t && t.enabled !== false) || preset.plotTasks?.[0];
  const messages = firstTask
    ? buildTaskMessages(firstTask, assembled.slots, assembled.previousTags, {
        userName: assembled.userName,
        charName: assembled.charName,
        customForbid: settings.customForbidRules,
        storyDirection: effectiveDirection.text,
      })
    : [];

  const totalText = messages.map(m => m.content).join('\n');
  const prevStateText = Object.values(assembled.previousTags || {}).filter(Boolean).join('\n');
  const directionText = effectiveDirection.text || '';
  const slotsCharsSum = Object.values(assembled.slots).reduce((s, v) => s + String(v || '').length, 0)
    + prevStateText.length
    + directionText.length;
  const templateChars = Math.max(0, totalText.length - slotsCharsSum);

  const rowsSpec = [
    { key: '$1 世界书', text: assembled.slots.$1, note: `模式:${assembled.wb.modeUsed}${assembled.wb.truncated ? ` (已从${assembled.wb.originalChars}字裁剪)` : ''}` },
    { key: '$5 记忆系统', text: assembled.slots.$5, note: `来源:${assembled.mem.sourceUsed}` },
    { key: '$7 前文剧情', text: assembled.slots.$7, note: `最近 ${preset.contextTurnCount || 3} 轮` },
    { key: '$C 角色卡设定', text: assembled.slots.$C, note: '' },
    { key: '$U 主角人设', text: assembled.slots.$U, note: '' },
    { key: '$8 本轮用户输入', text: assembled.slots.$8, note: '' },
    { key: '跨轮状态 {{...}}', text: prevStateText, note: `${Object.keys(assembled.previousTags || {}).length} 项` },
    ...(directionText
      ? [{
          key: '故事基调与倾向',
          text: directionText,
          note: effectiveDirection.source === 'chat' ? '当前对话专属' : '全局默认',
        }]
      : []),
    { key: '预设固定模板/规则', text: ' '.repeat(templateChars), fixedChars: templateChars, note: `${messages.length} 条消息` },
  ];

  const rows = [];
  for (const r of rowsSpec) {
    const chars = r.fixedChars !== undefined ? r.fixedChars : String(r.text || '').length;
    const tokens = r.fixedChars !== undefined
      ? Math.ceil(chars / 2.2)
      : await estimateTokens(ctx, r.text);
    rows.push({ key: r.key, chars, tokens, note: r.note });
  }
  rows.sort((a, b) => b.tokens - a.tokens);

  const totalTokens = await estimateTokens(ctx, totalText);
  return {
    presetName: preset.name,
    targetFloorIndex: assembled.targetFloorIndex,
    messageCount: messages.length,
    totalChars: totalText.length,
    totalTokens,
    rows,
    worldbookTopItems: assembled.wb.topItems || [],
  };
}

/**
 * Runs planning once for the current chat (used both by the interceptor and manual "试跑规划" button).
 */
export async function runPlanningForCurrentChat({
  chatArray,
  type = 'normal',
  forceRerun = false,
  signal,
} = {}) {
  const ctx = getStContext();
  if (!ctx) throw new Error('SillyTavern 上下文不可用');

  const settings = getSettings();
  const preset = getActivePreset(settings);
  const effectiveChat = Array.isArray(chatArray) && chatArray.length ? chatArray : (ctx.chat || []);

  pruneRecordsBeyondChatLength(effectiveChat.length);

  const { userName, charName } = collectCharacterAndPersonaSlots(ctx);
  const quickChat = collectChatAndInputSlots(effectiveChat, preset, { userName, charName }, settings);
  if (!quickChat.slot8) {
    return { skipped: true, reason: '未检测到最新的玩家输入消息。' };
  }

  const effectiveDirection = resolveEffectiveStoryDirection(settings);
  const storyDirectionKey = effectiveDirection.text
    ? `${effectiveDirection.text}|final:${effectiveDirection.direction.injectToFinal ? 1 : 0}`
    : '';

  const isRegenOrSwipe = type === 'regenerate' || type === 'swipe';
  if (!forceRerun && isRegenOrSwipe && settings.regenerateBehavior === 'reuse') {
    const cached = getCachedPlanForFloor(quickChat.targetFloorIndex, quickChat.slot8, storyDirectionKey);
    if (cached) {
      return {
        skipped: false,
        reused: true,
        targetFloorIndex: quickChat.targetFloorIndex,
        preset,
        userInput: quickChat.slot8,
        storyDirectionKey,
        storyDirectionPreview: cached.storyDirectionPreview || effectiveDirection.compactText,
        memorySourceUsed: cached.memorySourceUsed || 'cached',
        estimatedInputTokens: cached.estimatedInputTokens || 0,
        extractedTags: cached.extractedTags || {},
        injectedTags: cached.injectedTags || {},
        finalDirective: cached.finalDirective,
        rawOutputs: cached.rawOutputs || [],
        elapsedMs: 0,
      };
    }
  }

  const assembled = await assembleSlotsForChat(ctx, effectiveChat, preset, settings);
  const firstTask = (preset.plotTasks || []).find(t => t && t.enabled !== false) || preset.plotTasks?.[0];
  const previewText = firstTask
    ? buildTaskMessages(firstTask, assembled.slots, assembled.previousTags, {
        userName: assembled.userName,
        charName: assembled.charName,
        customForbid: settings.customForbidRules,
        storyDirection: effectiveDirection.text,
      }).map(m => m.content).join('\n')
    : '';
  const estimatedInputTokens = await estimateTokens(ctx, previewText);

  const result = await executePresetPipeline({
    preset,
    slots: assembled.slots,
    previousTags: assembled.previousTags,
    userName: assembled.userName,
    charName: assembled.charName,
    settings,
    storyDirection: effectiveDirection,
    signal,
    callApi: (messages, opts) => requestPlannerCompletion(settings, messages, opts),
    onProgress: progress => {
      notifyStatus({
        phase: 'running',
        presetName: preset.name,
        memorySourceUsed: assembled.mem.sourceUsed,
        estimatedInputTokens,
        ...progress,
      });
    },
  });

  saveFloorPlanRecord(assembled.targetFloorIndex, {
    presetId: preset.id,
    presetName: preset.name,
    memorySourceUsed: assembled.mem.sourceUsed,
    estimatedInputTokens,
    userInput: assembled.slot8,
    storyDirectionKey,
    storyDirectionPreview: effectiveDirection.compactText,
    extractedTags: result.extractedTags,
    injectedTags: result.injectedTags,
    finalDirective: result.finalDirective,
    rawOutputs: result.rawOutputs,
    elapsedMs: result.elapsedMs,
  });
  onHistoryUpdated?.();

  return {
    skipped: false,
    reused: false,
    targetFloorIndex: assembled.targetFloorIndex,
    preset,
    userInput: assembled.slot8,
    storyDirectionKey,
    storyDirectionPreview: effectiveDirection.compactText,
    memorySourceUsed: assembled.mem.sourceUsed,
    estimatedInputTokens,
    ...result,
  };
}

/**
 * SillyTavern manifest.generate_interceptor entry point.
 * Registered on globalThis as STDirectorPlanner_interceptGeneration.
 */
export async function interceptGeneration(chat, _contextSize, abort, type) {
  const ctx = getStContext();
  const settings = getSettings();

  if (isPlanning) {
    return;
  }

  if (!shouldInterceptGeneration(type, settings)) {
    clearDirectiveInjection(ctx);
    return;
  }

  isPlanning = true;
  activeAbortController = new AbortController();

  try {
    let planResult = await runPlanningForCurrentChat({
      chatArray: chat,
      type,
      forceRerun: false,
      signal: activeAbortController.signal,
    });

    if (planResult.skipped) {
      clearDirectiveInjection(ctx);
      return;
    }

    // Optional interactive review before releasing generation to the prose model
    if (settings.reviewBeforeGenerate && typeof reviewHandler === 'function') {
      for (;;) {
        notifyStatus({ phase: 'review' });
        const decision = await reviewHandler(planResult);

        if (decision?.action === 'approve') {
          const editedDirective = String(decision.directive ?? planResult.finalDirective).trim();
          planResult.finalDirective = editedDirective;
          saveFloorPlanRecord(planResult.targetFloorIndex, {
            presetId: planResult.preset.id,
            presetName: planResult.preset.name,
            memorySourceUsed: planResult.memorySourceUsed,
            estimatedInputTokens: planResult.estimatedInputTokens,
            userInput: planResult.userInput,
            storyDirectionKey: planResult.storyDirectionKey || '',
            storyDirectionPreview: planResult.storyDirectionPreview || '',
            extractedTags: planResult.extractedTags,
            injectedTags: planResult.injectedTags,
            finalDirective: editedDirective,
            rawOutputs: planResult.rawOutputs,
            elapsedMs: planResult.elapsedMs,
          });
          onHistoryUpdated?.();
          deliverDirectiveToProseModel(ctx, chat, editedDirective, planResult.preset, settings);
          break;
        }

        if (decision?.action === 'rerun') {
          activeAbortController = new AbortController();
          planResult = await runPlanningForCurrentChat({
            chatArray: chat,
            type,
            forceRerun: true,
            signal: activeAbortController.signal,
          });
          if (planResult.skipped) {
            clearDirectiveInjection(ctx);
            break;
          }
          continue;
        }

        if (decision?.action === 'skip') {
          clearDirectiveInjection(ctx);
          break;
        }

        // Default / 'abort': cancel main generation completely
        clearDirectiveInjection(ctx);
        abort?.(true);
        break;
      }
    } else {
      deliverDirectiveToProseModel(ctx, chat, planResult.finalDirective, planResult.preset, settings);
    }
  } catch (err) {
    clearDirectiveInjection(ctx);
    if (err?.name === 'AbortError') {
      window.toastr?.info?.('已跳过本轮前置规划，直接交给正文模型生成。', '剧情导演');
    } else {
      console.error('[ST-Director-Planner] 规划失败，已降级直接放行正文生成：', err);
      window.toastr?.warning?.(`前置规划失败（已降级直出正文）：${err?.message || err}`, '剧情导演');
    }
  } finally {
    isPlanning = false;
    activeAbortController = null;
    notifyStatus({ phase: 'idle' });
  }
}
