import {
  EXTENSION_ID,
  createDefaultSettings,
  createDirectorDefaultPreset,
  createFastDirectorPreset,
  createStudioDirectorPreset,
} from './defaults.js';
import { getStContext } from './memory-bridge.js';

function deepMergeDefaults(target, defaults) {
  if (!target || typeof target !== 'object' || Array.isArray(target)) {
    return structuredClone(defaults);
  }
  for (const [key, defVal] of Object.entries(defaults)) {
    if (!Object.prototype.hasOwnProperty.call(target, key) || target[key] === undefined) {
      target[key] = structuredClone(defVal);
    } else if (
      defVal !== null
      && typeof defVal === 'object'
      && !Array.isArray(defVal)
      && typeof target[key] === 'object'
      && target[key] !== null
      && !Array.isArray(target[key])
    ) {
      deepMergeDefaults(target[key], defVal);
    }
  }
  return target;
}

function migrateLegacySettings(settings) {
  if (settings.memorySource === 'baibai_auto') {
    settings.memorySource = 'external_auto';
  }
  if (settings.baibaiOptions && typeof settings.baibaiOptions === 'object') {
    settings.memoryOptions = { ...settings.memoryOptions, ...settings.baibaiOptions };
    delete settings.baibaiOptions;
  }
  if (settings.ui?.theme === 'night') settings.ui.theme = 'studio';
  if (settings.ui?.theme === 'day') settings.ui.theme = 'paper';
  if (settings.ui?.theme === 'noir') settings.ui.theme = 'slate';

  if (settings.budget && typeof settings.budget.scratchpadTags === 'string') {
    const tags = settings.budget.scratchpadTags.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean);
    if (!tags.includes('director_notes')) tags.push('director_notes');
    settings.budget.scratchpadTags = tags.join(',');
  }

  if (Array.isArray(settings.presets)) {
    const studioIdx = settings.presets.findIndex(p => p && p.id === 'director-studio');
    if (studioIdx < 0) {
      settings.presets.unshift(createStudioDirectorPreset());
      if (!settings.activePresetId || settings.activePresetId === 'director-default') {
        settings.activePresetId = 'director-studio';
      }
    } else {
      // Auto-upgrade built-in director-studio to v1.3.4 anti-omniscience & anti-trope version
      const task = settings.presets[studioIdx]?.plotTasks?.[0];
      const hasFirewall = Array.isArray(task?.promptGroup)
        && task.promptGroup.some(m => typeof m?.content === 'string' && m.content.includes('<knowledge_firewall>'));
      if (!hasFirewall) {
        settings.presets[studioIdx] = createStudioDirectorPreset();
      }
    }
  }
}

export function getSettings() {
  const ctx = getStContext();
  const defaults = createDefaultSettings();
  if (!ctx?.extensionSettings) {
    return defaults;
  }

  if (!ctx.extensionSettings[EXTENSION_ID]) {
    ctx.extensionSettings[EXTENSION_ID] = structuredClone(defaults);
  } else {
    deepMergeDefaults(ctx.extensionSettings[EXTENSION_ID], defaults);
    migrateLegacySettings(ctx.extensionSettings[EXTENSION_ID]);
  }

  const settings = ctx.extensionSettings[EXTENSION_ID];
  if (!Array.isArray(settings.presets) || settings.presets.length === 0) {
    settings.presets = [createStudioDirectorPreset(), createDirectorDefaultPreset(), createFastDirectorPreset()];
  }
  if (!settings.presets.some(p => p.id === settings.activePresetId)) {
    settings.activePresetId = settings.presets[0].id;
  }

  return settings;
}

export function saveSettings() {
  const ctx = getStContext();
  ctx?.saveSettingsDebounced?.();
}

export function getActivePreset(settings = getSettings()) {
  const presets = Array.isArray(settings.presets) ? settings.presets : [];
  return presets.find(p => p.id === settings.activePresetId) || presets[0] || createStudioDirectorPreset();
}

export function upsertPresets(newPresets, { selectFirst = true } = {}) {
  const settings = getSettings();
  for (const preset of newPresets) {
    const idx = settings.presets.findIndex(p => p.id === preset.id);
    if (idx >= 0) {
      settings.presets[idx] = preset;
    } else {
      settings.presets.push(preset);
    }
  }
  if (selectFirst && newPresets.length > 0) {
    settings.activePresetId = newPresets[0].id;
  }
  saveSettings();
  return settings;
}

export function deletePresetById(presetId) {
  const settings = getSettings();
  if (settings.presets.length <= 1) {
    return { ok: false, reason: '至少需要保留一个预设。' };
  }
  const idx = settings.presets.findIndex(p => p.id === presetId);
  if (idx < 0) return { ok: false, reason: '未找到指定预设。' };
  settings.presets.splice(idx, 1);
  if (settings.activePresetId === presetId) {
    settings.activePresetId = settings.presets[0].id;
  }
  saveSettings();
  return { ok: true };
}

export function restoreBuiltinPresets() {
  const settings = getSettings();
  const builtins = [createStudioDirectorPreset(), createDirectorDefaultPreset(), createFastDirectorPreset()];
  for (const b of builtins) {
    const idx = settings.presets.findIndex(p => p.id === b.id);
    if (idx >= 0) {
      settings.presets[idx] = b;
    } else {
      settings.presets.unshift(b);
    }
  }
  saveSettings();
  return settings;
}
