import {
  CHAT_META_KEY,
  createEmptyStoryDirection,
  formatStoryDirectionText,
  hasStoryDirectionContent,
  normalizeStoryDirection,
} from './defaults.js';
import { getStContext } from './memory-bridge.js';

function ensureChatStateContainer() {
  const ctx = getStContext();
  if (!ctx || !ctx.chatMetadata) return null;
  if (!ctx.chatMetadata[CHAT_META_KEY] || typeof ctx.chatMetadata[CHAT_META_KEY] !== 'object') {
    ctx.chatMetadata[CHAT_META_KEY] = {
      version: 1,
      records: {},
      storyDirection: createEmptyStoryDirection(),
    };
  }
  const container = ctx.chatMetadata[CHAT_META_KEY];
  if (!container.records || typeof container.records !== 'object') {
    container.records = {};
  }
  if (!container.storyDirection || typeof container.storyDirection !== 'object') {
    container.storyDirection = createEmptyStoryDirection();
  }
  return container;
}

export function hasActiveChatMetadata() {
  const ctx = getStContext();
  return Boolean(ctx && ctx.chatMetadata);
}

export function getChatStoryDirection() {
  const container = ensureChatStateContainer();
  if (!container) return createEmptyStoryDirection();
  return normalizeStoryDirection(container.storyDirection);
}

export function saveChatStoryDirection(direction) {
  const ctx = getStContext();
  const container = ensureChatStateContainer();
  if (!container) return false;
  container.storyDirection = normalizeStoryDirection(direction);
  ctx?.saveMetadataDebounced?.();
  return true;
}

export function resolveEffectiveStoryDirection(settings, chatDirectionOverride = null) {
  const chatDir = chatDirectionOverride !== null
    ? normalizeStoryDirection(chatDirectionOverride)
    : getChatStoryDirection();
  if (hasStoryDirectionContent(chatDir)) {
    return {
      source: 'chat',
      direction: chatDir,
      text: formatStoryDirectionText(chatDir),
      compactText: formatStoryDirectionText(chatDir, { compact: true }),
    };
  }

  const globalDir = normalizeStoryDirection(settings?.storyDirection);
  if (hasStoryDirectionContent(globalDir)) {
    return {
      source: 'global',
      direction: globalDir,
      text: formatStoryDirectionText(globalDir),
      compactText: formatStoryDirectionText(globalDir, { compact: true }),
    };
  }

  return {
    source: 'none',
    direction: createEmptyStoryDirection(),
    text: '',
    compactText: '',
  };
}

export function hashInputText(text) {
  const s = String(text ?? '');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

const MAX_SINGLE_INJECTED_TAG_CHARS = 3000;

/**
 * Self-heals legacy snowballed tag values saved before v1.4.1 by keeping only the most recent
 * turn's block (trimmed cleanly at paragraph/header boundaries within the cap).
 */
export function sanitizeInjectedTagMap(tagMap, maxCharsPerTag = MAX_SINGLE_INJECTED_TAG_CHARS) {
  if (!tagMap || typeof tagMap !== 'object') return {};
  const cleaned = {};
  for (const [k, rawVal] of Object.entries(tagMap)) {
    const val = String(rawVal ?? '').trim();
    if (!val) continue;
    if (val.length <= maxCharsPerTag) {
      cleaned[k] = val;
      continue;
    }

    // If a repeated top-level marker (e.g. "时空锚点：" / "Day：" / "[剧情推进记录]") appears multiple times,
    // keep only the last turn's segment.
    const firstLine = val.split('\n')[0].trim();
    const prefixMatch = firstLine.match(/^([^\s:：]{2,12}[：:]|\[[^\]]{2,16}\]|Day[：:])/);
    if (prefixMatch) {
      const marker = prefixMatch[1];
      const lastIdx = val.lastIndexOf(`\n\n${marker}`);
      if (lastIdx > 0) {
        const tailBlock = val.slice(lastIdx + 2).trim();
        if (tailBlock && tailBlock.length <= maxCharsPerTag) {
          cleaned[k] = tailBlock;
          continue;
        }
      }
    }

    // Fallback: keep the newest tail within maxCharsPerTag, snapping to a newline boundary
    const sliced = val.slice(val.length - maxCharsPerTag);
    const breakIdx = sliced.indexOf('\n\n');
    cleaned[k] = (breakIdx > 0 && breakIdx < sliced.length * 0.5 ? sliced.slice(breakIdx + 2) : sliced).trim();
  }
  return cleaned;
}

/**
 * Finds the most recent planning record strictly before targetFloorIndex.
 * Automatically rewinds state when messages are deleted or chat branches change.
 */
export function getPreviousInjectedTags(targetFloorIndex) {
  const container = ensureChatStateContainer();
  if (!container) return {};

  const entries = Object.entries(container.records)
    .map(([k, rec]) => ({ floor: Number(k), rec }))
    .filter(item => Number.isFinite(item.floor) && item.floor < targetFloorIndex && item.rec?.injectedTags)
    .sort((a, b) => b.floor - a.floor);

  if (!entries.length) return {};
  return sanitizeInjectedTagMap(structuredClone(entries[0].rec.injectedTags));
}

export function getCachedPlanForFloor(targetFloorIndex, userInput, directionKey = '') {
  const container = ensureChatStateContainer();
  if (!container) return null;

  const rec = container.records[String(targetFloorIndex)];
  if (!rec || typeof rec.finalDirective !== 'string' || !rec.finalDirective.trim()) {
    return null;
  }

  if (rec.userInputHash && rec.userInputHash !== hashInputText(userInput)) {
    return null;
  }

  const currentDirHash = hashInputText(directionKey);
  if (typeof rec.directionHash === 'string' && rec.directionHash !== currentDirHash) {
    return null;
  }
  if (rec.directionHash === undefined && directionKey) {
    return null;
  }

  return structuredClone(rec);
}

export function saveFloorPlanRecord(targetFloorIndex, record) {
  const ctx = getStContext();
  const container = ensureChatStateContainer();
  if (!container) return;

  container.records[String(targetFloorIndex)] = {
    floor: targetFloorIndex,
    updatedAt: Date.now(),
    presetId: record.presetId || '',
    presetName: record.presetName || '',
    memorySourceUsed: record.memorySourceUsed || '',
    estimatedInputTokens: Number(record.estimatedInputTokens) || 0,
    userInputPreview: String(record.userInput || '').slice(0, 160),
    userInputHash: hashInputText(record.userInput || ''),
    directionHash: hashInputText(record.storyDirectionKey || ''),
    storyDirectionPreview: String(record.storyDirectionPreview || '').slice(0, 240),
    extractedTags: record.extractedTags || {},
    injectedTags: record.injectedTags || {},
    finalDirective: record.finalDirective || '',
    rawOutputs: Array.isArray(record.rawOutputs) ? record.rawOutputs : [],
    elapsedMs: Number(record.elapsedMs) || 0,
  };

  // Keep storage bounded to latest 120 floors per chat
  const keys = Object.keys(container.records)
    .map(Number)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  while (keys.length > 120) {
    const oldest = keys.shift();
    delete container.records[String(oldest)];
  }

  ctx?.saveMetadataDebounced?.();
}

export function pruneRecordsBeyondChatLength(chatLength) {
  const ctx = getStContext();
  const container = ensureChatStateContainer();
  if (!container) return;

  let changed = false;
  for (const key of Object.keys(container.records)) {
    const floor = Number(key);
    // Keep records up to chatLength (targetFloorIndex for the pending reply is chatLength)
    if (Number.isFinite(floor) && floor > chatLength) {
      delete container.records[key];
      changed = true;
    }
  }
  if (changed) {
    ctx?.saveMetadataDebounced?.();
  }
}

export function listRecentPlanRecords(limit = 20) {
  const container = ensureChatStateContainer();
  if (!container) return [];
  return Object.values(container.records)
    .filter(r => r && typeof r === 'object')
    .sort((a, b) => (Number(b.floor) || 0) - (Number(a.floor) || 0))
    .slice(0, limit);
}

export function clearChatPlanRecords() {
  const ctx = getStContext();
  const container = ensureChatStateContainer();
  if (!container) return;
  container.records = {};
  ctx?.saveMetadataDebounced?.();
}
