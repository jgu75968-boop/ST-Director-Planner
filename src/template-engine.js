import { DEFAULT_CONTEXT_EXCLUDE_RULES } from './defaults.js';

/**
 * Lightweight EJS evaluator supporting <%= expr %>, <%- expr %>, and <% code %>.
 * Compatible with community plot presets that use inline expressions and <%- userName %>.
 */
export function renderEjs(template, scope = {}) {
  if (typeof template !== 'string' || !template.includes('<%')) {
    return String(template ?? '');
  }

  const tokenRegex = /<%([=-])?([\s\S]*?)%>/g;
  let code = 'let __out = "";\n';
  let lastIndex = 0;
  let match;

  while ((match = tokenRegex.exec(template)) !== null) {
    const literal = template.slice(lastIndex, match.index);
    if (literal) {
      code += `__out += ${JSON.stringify(literal)};\n`;
    }
    const mode = match[1] || '';
    const body = match[2] || '';
    if (mode === '=' || mode === '-') {
      code += `__out += (${body.trim()}) ?? "";\n`;
    } else {
      code += `${body}\n`;
    }
    lastIndex = tokenRegex.lastIndex;
  }

  const tail = template.slice(lastIndex);
  if (tail) {
    code += `__out += ${JSON.stringify(tail)};\n`;
  }
  code += 'return __out;';

  const keys = Object.keys(scope).filter(k => /^[A-Za-z_$][\w$]*$/.test(k));
  const values = keys.map(k => scope[k]);

  try {
    const fn = new Function(...keys, code);
    return String(fn(...values) ?? '');
  } catch (err) {
    console.warn('[ST-Director-Planner] EJS evaluation failed, falling back to plain text:', err);
    return template;
  }
}

const LARGE_DATA_SLOTS = new Set(['$U', '$C', '$1', '$5', '$7']);

/**
 * Replaces $U, $C, $1, $5, $7, $8 and {{tag}} slots safely without $-replacement hazards.
 * Guard against accidental prose mentions like "($5)" or "($C/$1)" expanding 100k+ chars multiple times:
 * large data slots ($U/$C/$1/$5/$7) are only expanded once per task when not wrapped in parentheses/slashes.
 */
export function replaceSlots(text, slots = {}, tagMap = {}, { consumedLargeSlots = null } = {}) {
  if (typeof text !== 'string' || !text) return '';

  let result = text.replace(/\$([UC1578])\b/g, (full, key, offset, src) => {
    const slotKey = `$${key}`;
    if (!Object.prototype.hasOwnProperty.call(slots, slotKey)) {
      return full;
    }

    if (LARGE_DATA_SLOTS.has(slotKey)) {
      const prevChar = offset > 0 ? src[offset - 1] : '';
      const nextChar = src[offset + full.length] || '';
      if (/[(\[/（【]/.test(prevChar) || /[)\]/）】]/.test(nextChar)) {
        return full;
      }
      if (consumedLargeSlots) {
        if (consumedLargeSlots.has(slotKey)) {
          return full;
        }
        consumedLargeSlots.add(slotKey);
      }
    }

    return String(slots[slotKey] ?? '');
  });

  result = result.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, (full, key) => {
    if (Object.prototype.hasOwnProperty.call(tagMap, key)) {
      return String(tagMap[key] ?? '');
    }
    return full;
  });

  return result;
}

/**
 * Strips scratchpad/reasoning blocks before XML tag extraction so draft mentions inside
 * configured thinking tags do not shadow final output tags.
 */
export function stripThinkingBlocks(rawText, scratchpadTags = ['think', 'thinking']) {
  if (typeof rawText !== 'string') return '';
  const tags = parseTagList(scratchpadTags);
  const effectiveTags = tags.length ? tags : ['think', 'thinking'];
  let text = rawText;
  for (const tag of effectiveTags) {
    const escaped = escapeRegex(tag);
    text = text.replace(new RegExp(`<${escaped}\\b[^>]*>[\\s\\S]*?<\\/${escaped}>`, 'gi'), '');
  }
  return text.trim();
}

export function parseTagList(tagSpec) {
  if (Array.isArray(tagSpec)) {
    return tagSpec.map(s => String(s).trim()).filter(Boolean);
  }
  if (typeof tagSpec !== 'string') return [];
  return tagSpec
    .split(/[,，\n\s]+/)
    .map(s => s.trim())
    .filter(Boolean);
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts requested XML tags from planner output.
 * Merges multiple occurrences of the same tag and keeps attributes/content intact.
 */
export function extractXmlTags(rawText, tagList, { scratchpadTags } = {}) {
  const names = parseTagList(tagList);
  const cleaned = stripThinkingBlocks(rawText, scratchpadTags);
  const extracted = {};

  for (const tag of names) {
    const escaped = escapeRegex(tag);
    const regex = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'gi');
    const chunks = [];
    let match;
    while ((match = regex.exec(cleaned)) !== null) {
      const inner = (match[1] ?? '').trim();
      if (inner) chunks.push(inner);
    }

    // Fallback: handle truncated/unclosed trailing tag if nothing matched
    if (!chunks.length) {
      const openRegex = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*)$`, 'i');
      const openMatch = openRegex.exec(cleaned);
      if (openMatch && openMatch[1]?.trim()) {
        chunks.push(openMatch[1].trim());
      }
    }

    extracted[tag] = chunks.join('\n\n');
  }

  return extracted;
}

/**
 * Strips heavy frontend rendering noise (CSS, JS, SVG, base64 images, code-fenced HTML)
 * that wastes planner tokens without helping plot direction.
 */
export function stripFrontendNoise(rawText) {
  if (typeof rawText !== 'string' || !rawText) return '';
  let text = rawText
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '')
    .replace(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/gi, '[image-base64]')
    .replace(/```(?:html|css|javascript|js|svg)\s*[\s\S]*?```/gi, m => (m.length > 600 ? '[前端代码块已省略]' : m));

  return text.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Applies contextExtractRules (keep only matched regions if non-empty) and
 * contextExcludeRules (strip noisy tags like <think>, <UpdateVariable>, etc.).
 */
export function cleanMessageContent(rawText, extractRules = [], excludeRules = [], { stripMarkup = true } = {}) {
  let text = String(rawText ?? '');
  if (!text.trim()) return '';

  if (Array.isArray(extractRules) && extractRules.length > 0) {
    const extractedChunks = [];
    for (const rule of extractRules) {
      if (!rule?.start || !rule?.end) continue;
      const re = new RegExp(`${escapeRegex(rule.start)}([\\s\\S]*?)${escapeRegex(rule.end)}`, 'gi');
      let m;
      while ((m = re.exec(text)) !== null) {
        if (m[1]?.trim()) extractedChunks.push(m[1].trim());
      }
    }
    if (extractedChunks.length > 0) {
      text = extractedChunks.join('\n\n');
    }
  }

  const exclusions = Array.isArray(excludeRules) ? excludeRules : [];
  for (const rule of exclusions) {
    if (!rule?.start || !rule?.end) continue;
    const re = new RegExp(`${escapeRegex(rule.start)}[\\s\\S]*?${escapeRegex(rule.end)}`, 'gi');
    text = text.replace(re, '');
  }

  if (stripMarkup) {
    text = stripFrontendNoise(text);
  }

  return text.replace(/\n{3,}/g, '\n\n').trim();
}

export function normalizeRole(role) {
  const r = String(role || 'system').trim().toLowerCase();
  if (r === 'user') return 'user';
  if (r === 'assistant') return 'assistant';
  return 'system';
}

function makePresetId(name) {
  const base = String(name || 'preset')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'preset';
  return `${base}-${Date.now().toString(36)}`;
}

/**
 * Normalizes imported *.plot-preset.json (supports array or single object format).
 * Returns { presets: NormalizedPreset[], notices: string[] }.
 */
export function normalizeImportedPlotPresets(rawData) {
  const items = Array.isArray(rawData) ? rawData : [rawData];
  const presets = [];
  const notices = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name || '导入的剧情预设').trim();

    let tasks = [];
    if (Array.isArray(item.plotTasks) && item.plotTasks.length > 0) {
      tasks = item.plotTasks.map((t, idx) => ({
        id: String(t.id || `task_${idx + 1}`),
        name: String(t.name || `规划任务 ${idx + 1}`),
        enabled: t.enabled !== false,
        extractTags: String(t.extractTags ?? item.extractTags ?? ''),
        extractInjectTags: String(t.extractInjectTags ?? item.extractInjectTags ?? ''),
        finalDirectiveTemplate: String(t.finalDirectiveTemplate ?? ''),
        minLength: Number.isFinite(Number(t.minLength)) ? Number(t.minLength) : Number(item.minLength || 100),
        maxRetries: Number.isFinite(Number(t.maxRetries)) ? Number(t.maxRetries) : 2,
        mergeStrategy: t.mergeStrategy === 'replace' ? 'replace' : 'append',
        stage: Number.isFinite(Number(t.stage)) ? Number(t.stage) : 1,
        order: Number.isFinite(Number(t.order)) ? Number(t.order) : idx,
        promptGroup: Array.isArray(t.promptGroup)
          ? t.promptGroup.map(m => ({
              role: String(m.role || 'SYSTEM'),
              content: String(m.content || ''),
              deletable: m.deletable !== false,
            }))
          : [],
      }));
    } else if (Array.isArray(item.promptGroup) && item.promptGroup.length > 0) {
      tasks = [
        {
          id: 'defaultPlotTask',
          name: '默认规划任务',
          enabled: true,
          extractTags: String(item.extractTags ?? ''),
          extractInjectTags: String(item.extractInjectTags ?? ''),
          finalDirectiveTemplate: '',
          minLength: Number.isFinite(Number(item.minLength)) ? Number(item.minLength) : 100,
          maxRetries: 2,
          mergeStrategy: 'append',
          stage: 1,
          order: 0,
          promptGroup: item.promptGroup.map(m => ({
            role: String(m.role || 'SYSTEM'),
            content: String(m.content || ''),
            deletable: m.deletable !== false,
          })),
        },
      ];
    }

    if (!tasks.length) {
      notices.push(`跳过「${name}」：未检测到有效的 plotTasks 或 promptGroup。`);
      continue;
    }

    let finalSystemDirective = String(item.finalSystemDirective ?? '');
    if (!finalSystemDirective && Array.isArray(item.prompts)) {
      const fsd = item.prompts.find(p => p?.id === 'finalSystemDirective');
      if (fsd?.content) finalSystemDirective = String(fsd.content);
    }

    const extractTagsList = parseTagList(item.extractTags || tasks[0].extractTags);
    if (extractTagsList.includes('recall') || finalSystemDirective.includes('{{recall}}')) {
      notices.push(
        `预设「${name}」包含原记忆数据库专用的 <recall> / AM编码 引用：本插件会自动把外部记忆注入 $5；若正文模型不需要空的 {{recall}} 段，建议在预设设置里删掉 finalSystemDirective 中的 {{recall}} 行。`,
      );
    }

    const wbConfig = item.plotWorldbookConfig && typeof item.plotWorldbookConfig === 'object'
      ? item.plotWorldbookConfig
      : null;

    presets.push({
      id: makePresetId(name),
      name,
      extractTags: String(item.extractTags ?? tasks[0].extractTags ?? ''),
      extractInjectTags: String(item.extractInjectTags ?? tasks[0].extractInjectTags ?? ''),
      contextExtractRules: Array.isArray(item.contextExtractRules) ? structuredClone(item.contextExtractRules) : [],
      contextExcludeRules: Array.isArray(item.contextExcludeRules)
        ? structuredClone(item.contextExcludeRules)
        : structuredClone(DEFAULT_CONTEXT_EXCLUDE_RULES),
      minLength: Number.isFinite(Number(item.minLength)) ? Number(item.minLength) : 100,
      contextTurnCount: Number.isFinite(Number(item.contextTurnCount)) ? Number(item.contextTurnCount) : 3,
      worldbookEnabled: item.worldbookEnabled !== false,
      worldbookSource: String(wbConfig?.source || item.worldbookSource || 'character'),
      selectedWorldbooks: Array.isArray(wbConfig?.manualSelection) && wbConfig.manualSelection.length
        ? [...wbConfig.manualSelection]
        : Array.isArray(item.selectedWorldbooks)
          ? [...item.selectedWorldbooks]
          : [],
      disabledWorldbookEntries: item.disabledWorldbookEntries ?? [],
      finalSystemDirective,
      plotTasks: tasks,
    });
  }

  return { presets, notices };
}
