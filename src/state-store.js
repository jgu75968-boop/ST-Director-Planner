import { CHAT_META_KEY } from './defaults.js';
import { getStContext } from './memory-bridge.js';

function ensureChatStateContainer() {
  const ctx = getStContext();
  if (!ctx || !ctx.chatMetadata) return null;
  if (!ctx.chatMetadata[CHAT_META_KEY] || typeof ctx.chatMetadata[CHAT_META_KEY] !== 'object') {
    ctx.chatMetadata[CHAT_META_KEY] = {
      version: 1,
      records: {},
    };
  }
  const container = ctx.chatMetadata[CHAT_META_KEY];
  if (!container.records || typeof container.records !== 'object') {
    container.records = {};
  }
  return container;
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
  return structuredClone(entries[0].rec.injectedTags);
}

export function getCachedPlanForFloor(targetFloorIndex, userInput) {
  const container = ensureChatStateContainer();
  if (!container) return null;

  const rec = container.records[String(targetFloorIndex)];
  if (!rec || typeof rec.finalDirective !== 'string' || !rec.finalDirective.trim()) {
    return null;
  }

  if (rec.userInputHash && rec.userInputHash !== hashInputText(userInput)) {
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
