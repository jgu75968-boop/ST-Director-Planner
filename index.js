import { getStContext } from './src/memory-bridge.js';
import {
  abortOngoingPlanning,
  clearDirectiveInjection,
  interceptGeneration,
  runPlanningForCurrentChat,
} from './src/planner-engine.js';
import { getSettings } from './src/settings-store.js';
import { mountSettingsUi, openWorkbench, refreshMemoryStatusBadge, syncUiFromSettings, unmountSettingsUi } from './src/ui.js';

const INTERCEPTOR_NAME = 'STDirectorPlanner_interceptGeneration';

// Register SillyTavern manifest.generate_interceptor callback on globalThis
globalThis[INTERCEPTOR_NAME] = interceptGeneration;

let initialized = false;
const cleanups = [];

function onGenerationFinished() {
  const settings = getSettings();
  if (settings.clearInjectionAfterGeneration !== false) {
    clearDirectiveInjection();
  }
}

function onChatChanged() {
  clearDirectiveInjection();
  syncUiFromSettings();
}

function onExternalMemoryReady() {
  refreshMemoryStatusBadge();
}

function registerSlashCommand(ctx) {
  const Parser = ctx?.SlashCommandParser;
  const Cmd = ctx?.SlashCommand;
  if (!Parser || typeof Parser.addCommandObject !== 'function' || !Cmd || typeof Cmd.fromProps !== 'function') {
    return;
  }

  try {
    Parser.addCommandObject(
      Cmd.fromProps({
        name: 'director',
        helpString: '打开「剧情导演 · 前置规划器」独立工作台。',
        callback: async () => {
          openWorkbench();
          return '';
        },
        returns: '空字符串',
      }),
    );
    Parser.addCommandObject(
      Cmd.fromProps({
        name: 'director-plan',
        helpString: '立即为当前最新玩家输入执行一次前置剧情规划，并返回最终导演指令文本。',
        callback: async () => {
          const res = await runPlanningForCurrentChat({ forceRerun: true });
          if (res.skipped) return '';
          return res.finalDirective || '';
        },
        returns: '最终导演指令文本',
      }),
    );
  } catch (err) {
    console.warn('[ST-Director-Planner] Failed registering /director-plan command:', err);
  }
}

function bindHostLifecycle() {
  if (initialized) return;
  const ctx = getStContext();
  if (!ctx) return;

  initialized = true;
  mountSettingsUi();
  registerSlashCommand(ctx);

  const eventSource = ctx.eventSource;
  const eventTypes = ctx.eventTypes || ctx.event_types;

  if (eventSource && eventTypes) {
    const bindEvent = (eventName, handler) => {
      if (!eventName) return;
      eventSource.on(eventName, handler);
      cleanups.push(() => eventSource.removeListener?.(eventName, handler));
    };

    bindEvent(eventTypes.GENERATION_ENDED, onGenerationFinished);
    bindEvent(eventTypes.GENERATION_STOPPED, onGenerationFinished);
    bindEvent(eventTypes.CHAT_CHANGED, onChatChanged);
    bindEvent(eventTypes.APP_READY, () => {
      mountSettingsUi();
      syncUiFromSettings();
    });
  }

  window.addEventListener('st-baibai-book:ready', onExternalMemoryReady);
  cleanups.push(() => window.removeEventListener('st-baibai-book:ready', onExternalMemoryReady));
}

function waitForContextAndBoot(attempt = 0) {
  if (getStContext()) {
    bindHostLifecycle();
    return;
  }
  if (attempt >= 80) return;
  setTimeout(() => waitForContextAndBoot(attempt + 1), 300);
}

export function disposeDirectorPlanner() {
  abortOngoingPlanning();
  clearDirectiveInjection();
  while (cleanups.length) {
    const fn = cleanups.pop();
    try {
      fn?.();
    } catch {
      // ignore cleanup error
    }
  }
  unmountSettingsUi();
  initialized = false;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (typeof window.jQuery === 'function') {
    window.jQuery(() => waitForContextAndBoot());
  } else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => waitForContextAndBoot(), { once: true });
  } else {
    waitForContextAndBoot();
  }
}
