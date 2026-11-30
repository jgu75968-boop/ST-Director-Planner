import { fetchCustomApiModels, listConnectionProfiles, testPlannerConnection } from './api-client.js';
import {
  PROSE_PRESET_PROTOCOL_SNIPPET,
  STORY_TONE_PRESETS,
  createEmptyStoryDirection,
  normalizeStoryDirection,
} from './defaults.js';
import {
  CURRENT_VERSION,
  REPO_URL,
  checkRemoteUpdate,
  triggerStExtensionUpdate,
} from './updater.js';
import { getDetectedExternalMemoryProviders } from './memory-bridge.js';
import {
  abortOngoingPlanning,
  inspectCurrentPromptBudget,
  registerUiHooks,
  runPlanningForCurrentChat,
} from './planner-engine.js';
import {
  deletePresetById,
  getActivePreset,
  getSettings,
  restoreBuiltinPresets,
  saveSettings,
  upsertPresets,
} from './settings-store.js';
import {
  clearChatPlanRecords,
  getChatStoryDirection,
  hasActiveChatMetadata,
  listRecentPlanRecords,
  resolveEffectiveStoryDirection,
  saveChatStoryDirection,
} from './state-store.js';
import { normalizeImportedPlotPresets } from './template-engine.js';

const HOST_ID = 'stdp-workbench-host';
const TOPBAR_BTN_ID = 'stdp-topbar-button';
const MENU_ITEM_ID = 'stdp-menu-item';
const MINI_LAUNCHER_ID = 'stdp-mini-launcher';
const WORKBENCH_VERSION = CURRENT_VERSION;

const THEMES = [
  { id: 'studio', label: '深空靛蓝' },
  { id: 'paper', label: '暖砂纸墨' },
  { id: 'slate', label: '暗夜翡翠' },
];

const TAB_META = {
  overview: { title: '概览与体量体检', sub: '快速检查当前规划通道、预设状态与各槽位 Token 占比' },
  history: { title: '楼层规划记录', sub: '按聊天楼层绑定存储，删楼或回退分支时跨轮状态自动回退' },
  presets: { title: '规划预设与禁止红线', sub: '支持内置预设、自定义 PromptGroup 与兼容导入 *.plot-preset.json' },
  memory: { title: '外部记忆与 Token 预算', sub: '配置外部记忆数据源、世界书激活规则与前端代码瘦身' },
  model: { title: '规划模型与拦截策略', sub: '选择规划副模型通道、拦截时机、审稿模式与工作台入口' },
};

const INHERITED_RESET = {
  'font-family': "'MiSans','HarmonyOS Sans SC','PingFang SC','Microsoft YaHei',-apple-system,BlinkMacSystemFont,'Segoe UI','Inter',system-ui,sans-serif",
  'font-size': '14px',
  'font-weight': '400',
  'font-style': 'normal',
  'line-height': '1.55',
  'letter-spacing': 'normal',
  'text-align': 'left',
  'text-transform': 'none',
  'text-shadow': 'none',
  'white-space': 'normal',
  color: '#eef1f7',
  direction: 'ltr',
};

const SVG_CLAPPER = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z"/><path d="m6.2 5.3 3.1 3.9"/><path d="m12.4 3.4 3.1 4"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>`;
const SVG_CLOSE = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`;
const SVG_EYE = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`;
const SVG_EYE_OFF = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>`;
const SVG_REFRESH = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>`;
const SVG_NAV = {
  overview: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/></svg>`,
  history: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>`,
  presets: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="16" x2="8" y1="13" y2="13"/><line x1="16" x2="8" y1="17" y2="17"/></svg>`,
  memory: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/></svg>`,
  model: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>`,
};

let shadowRoot = null;
let isOpen = false;
let activeTab = 'overview';
let lastOpenedAt = 0;
let pressedOnOverlay = false;
let topbarTimer = null;
let menuTimer = null;
let drawerTimer = null;
let escHandler = null;
let fetchedCustomModels = [];
let latestRemoteVersion = '';
let updateCheckDone = false;
let directionScope = 'chat'; // 'chat' | 'global'

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function q(id) {
  return shadowRoot?.getElementById(id) ?? null;
}

function makeSwitchRow(id, title, sub = '') {
  return `
    <label class="dp-switch-row">
      <div class="dp-switch-text">
        <span class="dp-switch-title">${escapeHtml(title)}</span>
        ${sub ? `<span class="dp-switch-sub">${escapeHtml(sub)}</span>` : ''}
      </div>
      <span class="dp-switch">
        <input type="checkbox" id="${id}" />
        <span class="dp-switch-track"></span>
      </span>
    </label>
  `;
}

function renderWorkbenchMarkup() {
  return `
<div class="dp-root" id="dp_root" data-theme="studio">
  <button type="button" class="dp-orb" id="dp_orb" title="打开剧情导演工作台" style="display:none;">
    ${SVG_CLAPPER}
    <span class="dp-orb-dot" id="dp_orb_dot"></span>
  </button>

  <div class="dp-overlay" id="dp_overlay" tabindex="-1">
    <div class="dp-shell" role="dialog" aria-modal="true" aria-label="剧情导演工作台">
      <aside class="dp-sidebar">
        <div class="dp-brand">
          <div class="dp-brand-left">
            <div class="dp-brand-mark">${SVG_CLAPPER}</div>
            <div>
              <div class="dp-brand-title">剧情导演</div>
              <div class="dp-brand-tag">DIRECTOR PLANNER</div>
            </div>
          </div>
          <div class="dp-mobile-actions">
            <button type="button" class="dp-theme-chip" id="dp_mobile_theme_btn" title="切换工作台主题">深空靛蓝</button>
            <button type="button" class="dp-update-chip" id="dp_mobile_update_btn" title="检查并更新插件">v${WORKBENCH_VERSION} ↻</button>
            <button type="button" class="dp-icon-btn dp-mobile-close-btn" id="dp_mobile_close_btn" title="关闭">${SVG_CLOSE}</button>
          </div>
        </div>

        <nav class="dp-nav" id="dp_nav">
          <button type="button" class="dp-nav-btn is-active" data-tab="overview">${SVG_NAV.overview}<span>概览与体检</span></button>
          <button type="button" class="dp-nav-btn" data-tab="history">${SVG_NAV.history}<span>规划记录</span></button>
          <button type="button" class="dp-nav-btn" data-tab="presets">${SVG_NAV.presets}<span>预设与禁区</span></button>
          <button type="button" class="dp-nav-btn" data-tab="memory">${SVG_NAV.memory}<span>记忆与预算</span></button>
          <button type="button" class="dp-nav-btn" data-tab="model">${SVG_NAV.model}<span>模型与拦截</span></button>
        </nav>

        <div class="dp-sidebar-foot">
          <label class="dp-power-card" title="启用或暂停前置规划拦截">
            <span class="dp-power-label">
              <span class="dp-dot" id="dp_power_dot"></span>
              <span id="dp_power_text">规划已暂停</span>
            </span>
            <span class="dp-switch">
              <input type="checkbox" id="dp_enabled" />
              <span class="dp-switch-track"></span>
            </span>
          </label>
          <div class="dp-foot-meta">
            <button type="button" class="dp-theme-chip" id="dp_theme_btn" title="切换工作台主题">主题：深空靛蓝</button>
            <button type="button" class="dp-update-chip" id="dp_update_btn" title="点击检查并一键更新插件">v${WORKBENCH_VERSION} ↻</button>
          </div>
        </div>
      </aside>

      <div class="dp-stage">
        <header class="dp-stage-head">
          <div>
            <div class="dp-stage-title" id="dp_stage_title">${TAB_META.overview.title}</div>
            <div class="dp-stage-sub" id="dp_stage_sub">${TAB_META.overview.sub}</div>
          </div>
          <button type="button" class="dp-icon-btn" id="dp_close_btn" title="关闭 (ESC)">${SVG_CLOSE}</button>
        </header>

        <main class="dp-body">
          <!-- TAB 1: 概览与体检 -->
          <section class="dp-page is-active" data-page="overview">
            <div class="dp-card">
              <div class="dp-grid-3">
                <div class="dp-stat-box">
                  <span class="dp-stat-label">当前规划预设</span>
                  <span class="dp-stat-value" id="dp_stat_preset">-</span>
                </div>
                <div class="dp-stat-box">
                  <span class="dp-stat-label">规划模型通道</span>
                  <span class="dp-stat-value" id="dp_stat_channel">-</span>
                </div>
                <div class="dp-stat-box">
                  <span class="dp-stat-label">审稿放行方式</span>
                  <span class="dp-stat-value" id="dp_stat_review">-</span>
                </div>
              </div>

              <div class="dp-row">
                <button type="button" class="dp-btn dp-btn-primary" id="dp_btn_inspect_budget">Token 分布体检（零消耗）</button>
                <button type="button" class="dp-btn" id="dp_btn_dry_run">试跑本轮规划</button>
                <button type="button" class="dp-btn" id="dp_btn_test_api">测试规划模型连通</button>
              </div>
            </div>

            <div class="dp-card">
              <div class="dp-card-head">
                <div>
                  <div class="dp-card-title">故事基调与剧情发展倾向</div>
                  <div class="dp-card-desc">为前置导演指定当前篇章的氛围底色与推进偏好；留空则顺应原设定自然发展，不占额外 Token，兼容内置及外部导入预设。</div>
                </div>
                <span class="dp-pill" id="dp_dir_status_pill">
                  <span class="dp-pill-dot"></span>
                  <span id="dp_dir_status_text">自然发展</span>
                </span>
              </div>

              <div class="dp-dir-toolbar">
                <div class="dp-seg" role="tablist" aria-label="基调作用域">
                  <button type="button" class="dp-seg-btn is-active" id="dp_dir_scope_chat" data-dir-scope="chat">当前对话专属</button>
                  <button type="button" class="dp-seg-btn" id="dp_dir_scope_global" data-dir-scope="global">全局默认</button>
                </div>
                <button type="button" class="dp-btn dp-btn-sm" id="dp_dir_clear_btn">清空本栏</button>
              </div>

              <div class="dp-dir-notice" id="dp_dir_notice" style="display:none;"></div>

              <div class="dp-field">
                <label>快捷基调标签（可多选，点击切换；悬停查看说明）</label>
                <div class="dp-tone-chips" id="dp_tone_chips">
                  ${STORY_TONE_PRESETS.map(t => `<button type="button" class="dp-tone-chip" data-tone-id="${escapeHtml(t.id)}" title="${escapeHtml(t.hint)}">${escapeHtml(t.label)}</button>`).join('')}
                </div>
              </div>

              <div class="dp-field">
                <label for="dp_dir_tendency">自定义故事发展倾向与阶段要求（自由填写）</label>
                <textarea id="dp_dir_tendency" class="dp-textarea" rows="3" placeholder="例如：本篇章先走轻松校园日常与人物默契升温，暂不空降重大危机；在配角闲聊里顺带暗埋旧案线索..."></textarea>
              </div>

              ${makeSwitchRow('dp_dir_inject_final', '同时将基调摘要透传给正文模型', '默认仅指导前置导演规划分镜与节拍；开启后会同步附到导演指令末尾，让正文模型直接感知基调')}
            </div>

            <div class="dp-card">
              <div class="dp-card-head">
                <div>
                  <div class="dp-card-title">规划 AI 输入体量透视</div>
                  <div class="dp-card-desc">零 API 消耗模拟组装上下文，实时查看各槽位字符数、估算 Token 与世界书占用大头。</div>
                </div>
              </div>
              <div id="dp_budget_result">
                <div class="dp-empty">点击上方「Token 分布体检」即可分析本次发给规划模型的完整上下文体量。</div>
              </div>
            </div>
          </section>

          <!-- TAB 2: 规划记录 -->
          <section class="dp-page" data-page="history">
            <div class="dp-card">
              <div class="dp-card-head">
                <div>
                  <div class="dp-card-title">当前聊天楼层规划记录</div>
                  <div class="dp-card-desc">按消息楼层保存在聊天元数据中，删楼或切换分支时跨轮导演状态自动对齐。</div>
                </div>
                <div class="dp-row">
                  <button type="button" class="dp-btn dp-btn-sm" id="dp_btn_refresh_history">刷新</button>
                  <button type="button" class="dp-btn dp-btn-sm dp-btn-danger" id="dp_btn_clear_history">清空当前聊天记录</button>
                </div>
              </div>
              <div id="dp_history_list"></div>
            </div>
          </section>

          <!-- TAB 3: 预设与禁区 -->
          <section class="dp-page" data-page="presets">
            <div class="dp-card">
              <div class="dp-card-head">
                <div>
                  <div class="dp-card-title">剧情规划预设（兼容导入 *.plot-preset.json）</div>
                  <div class="dp-card-desc">内置深度导演与轻量快跑预设，也支持导入常见 plot-preset.json 格式预设文件。</div>
                </div>
              </div>

              <div class="dp-field">
                <label for="dp_active_preset">当前启用预设</label>
                <select id="dp_active_preset" class="dp-select"></select>
              </div>

              <div class="dp-row">
                <button type="button" class="dp-btn dp-btn-primary" id="dp_btn_import_preset">导入 plot-preset.json</button>
                <button type="button" class="dp-btn" id="dp_btn_export_preset">导出当前预设</button>
                <button type="button" class="dp-btn" id="dp_btn_copy_prose_protocol">复制正文预设缝合语句</button>
                <button type="button" class="dp-btn" id="dp_btn_edit_prompt_group">编辑 PromptGroup JSON</button>
                <button type="button" class="dp-btn" id="dp_btn_restore_presets">恢复内置预设</button>
                <button type="button" class="dp-btn dp-btn-danger" id="dp_btn_delete_preset">删除当前预设</button>
                <input type="file" id="dp_import_file" accept=".json,application/json" style="display:none;" />
              </div>

              <div class="dp-grid-2">
                <div class="dp-field">
                  <label for="dp_preset_name">预设名称</label>
                  <input type="text" id="dp_preset_name" class="dp-input" />
                </div>
                <div class="dp-field">
                  <label for="dp_preset_wb_source">世界书读取方式 ($1)</label>
                  <select id="dp_preset_wb_source" class="dp-select">
                    <option value="active">按酒馆实时激活条目（蓝灯 + 命中绿灯，推荐）</option>
                    <option value="character_constant">仅角色绑定世界书的蓝灯常驻条目</option>
                    <option value="character">角色绑定世界书全量条目（大世界书慎用）</option>
                    <option value="manual">仅预设指定的世界书</option>
                    <option value="disabled">关闭世界书读取</option>
                  </select>
                </div>
                <div class="dp-field">
                  <label for="dp_preset_turns">前文读取轮数 ($7)</label>
                  <input type="number" id="dp_preset_turns" class="dp-input" min="1" max="30" />
                </div>
                <div class="dp-field">
                  <label for="dp_preset_minlen">最小有效字数校验</label>
                  <input type="number" id="dp_preset_minlen" class="dp-input" min="0" max="5000" />
                </div>
                <div class="dp-field">
                  <label for="dp_preset_extract_tags">发给正文的提取标签 (extractTags)</label>
                  <input type="text" id="dp_preset_extract_tags" class="dp-input" placeholder="intent,plan,forbid" />
                </div>
                <div class="dp-field">
                  <label for="dp_preset_inject_tags">跨轮自维护状态标签 (extractInjectTags)</label>
                  <input type="text" id="dp_preset_inject_tags" class="dp-input" placeholder="例如 state" />
                </div>
              </div>

              <div class="dp-field">
                <label for="dp_preset_final_dir">最终注入正文指令模板 (finalSystemDirective)</label>
                <textarea id="dp_preset_final_dir" class="dp-textarea dp-mono" rows="7"></textarea>
              </div>
            </div>

            <div class="dp-card">
              <div class="dp-card-head">
                <div>
                  <div class="dp-card-title">全局禁止内容与行为红线</div>
                  <div class="dp-card-desc">内置预设会通过 {{customForbid}} 喂给规划 AI；也可勾选下方选项追加到任意外部导入预设末尾。</div>
                </div>
              </div>
              <div class="dp-field">
                <textarea id="dp_custom_forbid" class="dp-textarea" rows="5" placeholder="每行一条禁止事项或自定义避雷词..."></textarea>
              </div>
              ${makeSwitchRow('dp_append_forbid', '同时直接追加到外部导入预设的最终正文指令末尾', '导入外部 plot 预设后，无需修改原 Prompt 也能叠加你的私人禁止规则')}
            </div>
          </section>

          <!-- TAB 4: 记忆与预算 -->
          <section class="dp-page" data-page="memory">
            <div class="dp-card">
              <div class="dp-card-head">
                <div>
                  <div class="dp-card-title">外部记忆接口对接（$5 槽位）</div>
                  <div class="dp-card-desc">在记忆插件向量召回之后运行，自动读取公开只读记忆 API 或通用扩展注入槽。</div>
                </div>
                <span class="dp-pill" id="dp_mem_status_pill">
                  <span class="dp-pill-dot"></span>
                  <span id="dp_mem_status_text">检测外部记忆接口</span>
                </span>
              </div>

              <div class="dp-field">
                <label for="dp_memory_source">记忆数据来源</label>
                <select id="dp_memory_source" class="dp-select">
                  <option value="external_auto">自动探测外部记忆公开 API + 向量召回</option>
                  <option value="extension_prompts">通用模式（读取其他记忆插件写入的扩展注入槽）</option>
                  <option value="none">不读取外部记忆（仅用世界书 + 前文 + 导演状态）</option>
                </select>
              </div>

              <div id="dp_ext_mem_opts">
                ${makeSwitchRow('dp_mem_history', '注入压缩历史事件概览', '读取带相对时间的外部历史剧情总结')}
                ${makeSwitchRow('dp_mem_injected_only', '历史仅取滑动窗口外摘要', '跳过窗口内仍发送全文的楼层，避免与前文重复')}
                ${makeSwitchRow('dp_mem_snapshot', '注入结构化状态快照', '包含时间/地点/局势/主角状态/NPC名册/计划/物品/变量')}
                ${makeSwitchRow('dp_mem_vector', '附带本轮向量精准召回', '读取记忆插件在本轮刚刚写入的向量召回片段')}
                <div class="dp-field" style="margin-top:8px;">
                  <label for="dp_mem_max_chars">历史摘要字符上限</label>
                  <input type="number" id="dp_mem_max_chars" class="dp-input" step="500" min="500" max="50000" />
                </div>
              </div>
            </div>

            <div class="dp-card">
              <div class="dp-card-head">
                <div>
                  <div class="dp-card-title">Token 预算与防爆瘦身</div>
                  <div class="dp-card-desc">防止大世界书未触发绿灯或前端渲染代码撑爆规划模型的输入 Token。</div>
                </div>
              </div>
              ${makeSwitchRow('dp_budget_force_active_wb', '强制按酒馆实时激活读取世界书（推荐）', '即使外部导入预设配置了全量读取，也自动改为只读蓝灯 + 本轮命中的绿灯条目')}
              ${makeSwitchRow('dp_budget_strip_markup', '自动剥离前端代码噪声', '自动过滤 style / script / svg / base64 图片与超长前端代码块')}
              <div class="dp-grid-2" style="margin-top:6px;">
                <div class="dp-field">
                  <label for="dp_budget_wb_chars">世界书上限 ($1 字符)</label>
                  <input type="number" id="dp_budget_wb_chars" class="dp-input" step="1000" min="1000" max="200000" />
                </div>
                <div class="dp-field">
                  <label for="dp_budget_ctx_chars">前文上限 ($7 字符)</label>
                  <input type="number" id="dp_budget_ctx_chars" class="dp-input" step="1000" min="1000" max="200000" />
                </div>
                <div class="dp-field">
                  <label for="dp_budget_vars_chars">自定义变量上限 (字符)</label>
                  <input type="number" id="dp_budget_vars_chars" class="dp-input" step="500" min="500" max="50000" />
                </div>
                <div class="dp-field">
                  <label for="dp_budget_scratchpad">提取前剥离的思考标签（逗号分隔）</label>
                  <input type="text" id="dp_budget_scratchpad" class="dp-input" placeholder="think,thinking" />
                </div>
              </div>
            </div>
          </section>

          <!-- TAB 5: 模型与拦截 -->
          <section class="dp-page" data-page="model">
            <div class="dp-card">
              <div class="dp-card-head">
                <div>
                  <div class="dp-card-title">规划 AI 模型通道</div>
                  <div class="dp-card-desc">建议分配逻辑清晰、响应快的副模型做规划，把文笔主力模型留给正文。</div>
                </div>
              </div>

              <div class="dp-field">
                <label for="dp_api_mode">调用方式</label>
                <select id="dp_api_mode" class="dp-select">
                  <option value="connection_profile">酒馆连接配置 (Connection Profile)</option>
                  <option value="custom_openai">独立 OpenAI 兼容 API（经 ST 服务端代理）</option>
                  <option value="current_main">复用当前主模型 (generateRaw)</option>
                </select>
              </div>

              <div id="dp_profile_group" class="dp-field">
                <label for="dp_connection_profile">选择连接配置预设</label>
                <div class="dp-row-stretch">
                  <select id="dp_connection_profile" class="dp-select"></select>
                  <button type="button" class="dp-btn" id="dp_refresh_profiles">刷新列表</button>
                </div>
              </div>

              <div id="dp_custom_api_group" style="display:none;">
                <div class="dp-field">
                  <label for="dp_custom_url">API Base URL</label>
                  <input type="text" id="dp_custom_url" class="dp-input" placeholder="如 https://api.openai.com/v1" />
                </div>

                <div class="dp-field" style="margin-top:10px;">
                  <label for="dp_custom_key">API 密钥 (Key)</label>
                  <div class="dp-row-stretch">
                    <input type="password" id="dp_custom_key" class="dp-input" autocomplete="off" placeholder="sk-..." />
                    <button type="button" class="dp-icon-btn" id="dp_toggle_key_btn" title="显示 / 隐藏密钥">${SVG_EYE}</button>
                  </div>
                </div>

                <div class="dp-field" style="margin-top:10px;">
                  <label for="dp_custom_model">模型名称（可手填，或点击右侧拉取可选列表）</label>
                  <div class="dp-row-stretch">
                    <input type="text" id="dp_custom_model" class="dp-input" placeholder="例如 gemini-2.5-flash / deepseek-chat" />
                    <button type="button" class="dp-btn" id="dp_fetch_models_btn" title="从上方 API 地址拉取可用模型列表">${SVG_REFRESH}<span>拉取模型</span></button>
                  </div>
                </div>

                <div id="dp_fetched_models_wrap" class="dp-model-picker" style="display:none;">
                  <div class="dp-row-stretch">
                    <input type="text" id="dp_model_filter" class="dp-input" placeholder="搜索筛选已拉取的模型（如 flash / deepseek / claude）..." />
                    <span class="dp-budget-note" id="dp_model_count_hint"></span>
                  </div>
                  <select id="dp_fetched_models_select" class="dp-select" style="margin-top:6px;"></select>
                </div>

                <div class="dp-grid-2" style="margin-top:10px;">
                  <div class="dp-field">
                    <label for="dp_custom_effort">思考强度 (可选)</label>
                    <select id="dp_custom_effort" class="dp-select">
                      <option value="">默认 / 不指定</option>
                      <option value="low">low</option>
                      <option value="medium">medium</option>
                      <option value="high">high</option>
                    </select>
                  </div>
                  <div class="dp-field">
                    <label for="dp_custom_temp">Temperature</label>
                    <input type="number" id="dp_custom_temp" class="dp-input" step="0.05" min="0" max="2" />
                  </div>
                  <div class="dp-field">
                    <label for="dp_custom_max_tokens">Max Tokens</label>
                    <input type="number" id="dp_custom_max_tokens" class="dp-input" step="128" min="256" max="65536" />
                  </div>
                  <div class="dp-field">
                    <label for="dp_custom_timeout">超时（秒）</label>
                    <input type="number" id="dp_custom_timeout" class="dp-input" step="10" min="10" max="600" />
                  </div>
                </div>
                <div style="margin-top:8px;">
                  ${makeSwitchRow('dp_custom_stream', '使用流式 SSE 接收', '长规划时防止中转网关超时断连')}
                </div>
              </div>
            </div>

            <div class="dp-card">
              <div class="dp-card-head">
                <div>
                  <div class="dp-card-title">拦截时机、正文注入与界面入口</div>
                  <div class="dp-card-desc">推荐使用「无痕合并到本轮最新 User 消息」：不污染聊天记录、不重复玩家原话、不打穿前缀缓存，兼容 Claude / Gemini / DeepSeek。</div>
                </div>
              </div>

              <div class="dp-grid-2">
                ${makeSwitchRow('dp_trig_normal', '普通发送时规划')}
                ${makeSwitchRow('dp_trig_regen', '重新生成时触发')}
                ${makeSwitchRow('dp_trig_swipe', 'Swipe 翻页时触发')}
                ${makeSwitchRow('dp_trig_continue', '续写 Continue 时触发')}
              </div>

              <div class="dp-grid-2" style="margin-top:6px;">
                <div class="dp-field">
                  <label for="dp_inject_mode">正文注入方式</label>
                  <select id="dp_inject_mode" class="dp-select">
                    <option value="merge_user">无痕合并到本轮最新 User 消息（推荐）</option>
                    <option value="extension_prompt">独立扩展提示词槽 (System / User / Assistant)</option>
                  </select>
                </div>
                <div class="dp-field">
                  <label for="dp_regen_behavior">重生成 / Swipe 策略</label>
                  <select id="dp_regen_behavior" class="dp-select">
                    <option value="reuse">复用本轮规划（秒出正文）</option>
                    <option value="rerun">重新规划（换剧情走向）</option>
                  </select>
                </div>
              </div>

              <div id="dp_ext_inject_opts" class="dp-grid-2" style="margin-top:4px;">
                <div class="dp-field">
                  <label for="dp_inject_role">独立扩展槽角色</label>
                  <select id="dp_inject_role" class="dp-select">
                    <option value="0">System</option>
                    <option value="1">User</option>
                    <option value="2">Assistant</option>
                  </select>
                </div>
                <div class="dp-field">
                  <label for="dp_inject_depth">独立扩展槽深度 (Depth)</label>
                  <input type="number" id="dp_inject_depth" class="dp-input" min="0" max="20" />
                </div>
              </div>

              ${makeSwitchRow('dp_review_before', '审稿模式（规划后先弹窗确认/编辑）', '规划完成后先弹出审稿台，可直接增删禁止项再放行给正文模型')}
              <div id="dp_clear_after_wrap">
                ${makeSwitchRow('dp_clear_after', '正文生成完毕后自动清空临时扩展槽', '仅在使用「独立扩展提示词槽」模式时生效')}
              </div>
              ${makeSwitchRow('dp_ui_topbar', '在酒馆顶栏显示快捷入口图标', '位于酒馆顶部工具栏，带绿色运行状态指示灯')}
              ${makeSwitchRow('dp_ui_orb', '显示右下角悬浮快捷按钮', '随时一键唤出独立工作台')}
            </div>
          </section>
        </main>
      </div>
    </div>
  </div>

  <div id="dp_progress_host"></div>
  <div id="dp_dialog_host"></div>
</div>
`;
}

function guardEditableArrowKeys(root) {
  root.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    const target = e.composedPath?.()[0];
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      e.stopPropagation();
    }
  });
}

function applyTheme(themeId) {
  const root = q('dp_root');
  if (!root) return;
  const entry = THEMES.find(t => t.id === themeId) || THEMES[0];
  root.dataset.theme = entry.id;
  const btn = q('dp_theme_btn');
  if (btn) {
    btn.textContent = `主题：${entry.label}`;
  }
  const mobileBtn = q('dp_mobile_theme_btn');
  if (mobileBtn) {
    mobileBtn.textContent = entry.label;
  }
}

function switchTab(tabName) {
  activeTab = TAB_META[tabName] ? tabName : 'overview';
  shadowRoot?.querySelectorAll('.dp-nav-btn').forEach(btn => {
    btn.classList.toggle('is-active', btn.dataset.tab === activeTab);
  });
  shadowRoot?.querySelectorAll('.dp-page').forEach(page => {
    page.classList.toggle('is-active', page.dataset.page === activeTab);
  });
  const titleEl = q('dp_stage_title');
  const subEl = q('dp_stage_sub');
  if (titleEl) titleEl.textContent = TAB_META[activeTab].title;
  if (subEl) subEl.textContent = TAB_META[activeTab].sub;
  if (activeTab === 'history') {
    renderHistoryList();
  }
}

export function openWorkbench(tab = null) {
  ensureShadowWorkbench();
  try {
    syncUiFromSettings();
    if (tab) switchTab(tab);
    else if (activeTab === 'history') renderHistoryList();
  } catch (err) {
    console.error('[ST-Director-Planner] openWorkbench sync error:', err);
  }

  const overlay = q('dp_overlay');
  if (!overlay) return;
  lastOpenedAt = performance.now();
  isOpen = true;
  overlay.style.visibility = 'visible';
  overlay.style.pointerEvents = 'auto';
  overlay.classList.add('is-open');
  overlay.focus?.();
}

export function closeWorkbench() {
  const overlay = q('dp_overlay');
  isOpen = false;
  if (overlay) {
    overlay.classList.remove('is-open');
    overlay.style.visibility = 'hidden';
    overlay.style.pointerEvents = 'none';
  }
}

export function refreshMemoryStatusBadge() {
  const pill = q('dp_mem_status_pill');
  const text = q('dp_mem_status_text');
  if (!pill || !text) return;
  const providers = getDetectedExternalMemoryProviders();
  if (providers.length > 0) {
    pill.classList.add('is-ok');
    text.textContent = providers.length > 1
      ? `外部记忆 API 已就绪 (${providers.length}路)`
      : '外部记忆 API 已就绪';
  } else {
    pill.classList.remove('is-ok');
    text.textContent = '通用扩展槽模式';
  }
}

function syncEntryIndicators(settings) {
  const on = Boolean(settings.enabled);
  const dot = q('dp_power_dot');
  const txt = q('dp_power_text');
  if (dot) dot.classList.toggle('is-on', on);
  if (txt) txt.textContent = on ? '规划已开启' : '规划已暂停';

  const topBtn = document.getElementById(TOPBAR_BTN_ID);
  if (topBtn) {
    topBtn.classList.toggle('stdp-active', on);
  }
  const orb = q('dp_orb');
  if (orb) {
    orb.style.display = settings.ui?.showOrb ? 'flex' : 'none';
  }
  const orbDot = q('dp_orb_dot');
  if (orbDot) {
    orbDot.classList.toggle('is-on', on);
  }
  const miniDot = document.querySelector(`#${MINI_LAUNCHER_ID} .stdp-mini-dot`);
  if (miniDot) {
    miniDot.classList.toggle('on', on);
  }
}

function populateConnectionProfiles(selectedId) {
  const select = q('dp_connection_profile');
  if (!select) return;
  const profiles = listConnectionProfiles();
  select.innerHTML = '';

  const emptyOpt = document.createElement('option');
  emptyOpt.value = '';
  emptyOpt.textContent = profiles.length ? '-- 请选择酒馆连接配置 --' : '（未检测到 Connection Profile）';
  select.appendChild(emptyOpt);

  for (const p of profiles) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.model ? `${p.name} (${p.model})` : p.name;
    select.appendChild(opt);
  }
  select.value = selectedId || '';
}

function syncPresetEditorFields() {
  const settings = getSettings();
  const presetSelect = q('dp_active_preset');
  if (presetSelect) {
    presetSelect.innerHTML = '';
    for (const p of settings.presets) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      presetSelect.appendChild(opt);
    }
    presetSelect.value = settings.activePresetId;
  }

  const preset = getActivePreset(settings);
  const setVal = (id, val) => {
    const el = q(id);
    if (el) el.value = val ?? '';
  };

  setVal('dp_preset_name', preset.name);
  setVal('dp_preset_turns', String(preset.contextTurnCount ?? 3));
  setVal('dp_preset_minlen', String(preset.minLength ?? 100));
  setVal('dp_preset_wb_source', preset.worldbookEnabled === false ? 'disabled' : (preset.worldbookSource || 'active'));
  setVal('dp_preset_extract_tags', preset.extractTags || preset.plotTasks?.[0]?.extractTags || '');
  setVal('dp_preset_inject_tags', preset.extractInjectTags || preset.plotTasks?.[0]?.extractInjectTags || '');
  setVal('dp_preset_final_dir', preset.finalSystemDirective || '');

  const statPreset = q('dp_stat_preset');
  if (statPreset) statPreset.textContent = preset.name;
}

function syncVisibility(settings) {
  const profileBox = q('dp_profile_group');
  const customBox = q('dp_custom_api_group');
  const memBox = q('dp_ext_mem_opts');
  const extInjectBox = q('dp_ext_inject_opts');
  const clearAfterWrap = q('dp_clear_after_wrap');

  if (profileBox) profileBox.style.display = settings.apiMode === 'connection_profile' ? '' : 'none';
  if (customBox) customBox.style.display = settings.apiMode === 'custom_openai' ? '' : 'none';
  if (memBox) memBox.style.display = settings.memorySource === 'external_auto' ? '' : 'none';

  const isExtSlot = settings.injectMode === 'extension_prompt';
  if (extInjectBox) extInjectBox.style.display = isExtSlot ? '' : 'none';
  if (clearAfterWrap) clearAfterWrap.style.display = isExtSlot ? '' : 'none';

  const statChannel = q('dp_stat_channel');
  if (statChannel) {
    if (settings.apiMode === 'connection_profile') {
      const p = listConnectionProfiles().find(x => x.id === settings.connectionProfileId);
      statChannel.textContent = p ? `连接预设 · ${p.name}` : '连接预设（未选择）';
    } else if (settings.apiMode === 'custom_openai') {
      statChannel.textContent = settings.customApi?.model ? `独立 API · ${settings.customApi.model}` : '独立 API（未配模型）';
    } else {
      statChannel.textContent = '复用当前主模型';
    }
  }

  const statReview = q('dp_stat_review');
  if (statReview) {
    const modeLabel = isExtSlot
      ? `扩展槽(${['System', 'User', 'Assistant'][Number(settings.injectRole) || 0]}@D${settings.injectDepth ?? 0})`
      : '合并最新 User';
    statReview.textContent = `${modeLabel} · ${settings.reviewBeforeGenerate ? '审稿' : '自动'}`;
  }
}

function syncStoryDirectionFields(settings = getSettings()) {
  if (!shadowRoot) return;
  const hasChat = hasActiveChatMetadata();
  const isChatScope = directionScope === 'chat';

  shadowRoot.querySelectorAll('[data-dir-scope]').forEach(btn => {
    btn.classList.toggle('is-active', btn.dataset.dirScope === directionScope);
  });

  const editing = isChatScope
    ? getChatStoryDirection()
    : normalizeStoryDirection(settings.storyDirection);
  const selectedSet = new Set(editing.tones);

  const disabledForNoChat = isChatScope && !hasChat;
  shadowRoot.querySelectorAll('#dp_tone_chips .dp-tone-chip').forEach(btn => {
    const toneId = btn.dataset.toneId;
    btn.classList.toggle('is-selected', selectedSet.has(toneId));
    btn.disabled = disabledForNoChat;
  });

  const tendencyEl = q('dp_dir_tendency');
  if (tendencyEl) {
    if (shadowRoot.activeElement !== tendencyEl && tendencyEl.value !== editing.customTendency) {
      tendencyEl.value = editing.customTendency;
    }
    tendencyEl.disabled = disabledForNoChat;
  }

  const injectFinalEl = q('dp_dir_inject_final');
  if (injectFinalEl) {
    injectFinalEl.checked = Boolean(editing.injectToFinal);
    injectFinalEl.disabled = disabledForNoChat;
  }

  const clearBtn = q('dp_dir_clear_btn');
  if (clearBtn) {
    clearBtn.disabled = disabledForNoChat;
  }

  const effective = resolveEffectiveStoryDirection(settings);
  const pill = q('dp_dir_status_pill');
  const pillText = q('dp_dir_status_text');
  if (pill && pillText) {
    pill.classList.toggle('is-ok', effective.source !== 'none');
    if (effective.source === 'chat') {
      pillText.textContent = '当前对话生效';
    } else if (effective.source === 'global') {
      pillText.textContent = '使用全局默认';
    } else {
      pillText.textContent = '自然发展';
    }
  }

  const notice = q('dp_dir_notice');
  if (notice) {
    if (disabledForNoChat) {
      notice.textContent = '当前未进入具体聊天，进入角色对话后可保存「当前对话专属」基调；也可先切到「全局默认」配置。';
      notice.style.display = '';
    } else if (isChatScope && effective.source === 'global') {
      notice.textContent = '当前对话尚未单独设定，规划时将自动沿用「全局默认」基调；填写本栏即可覆盖当前对话。';
      notice.style.display = '';
    } else {
      notice.textContent = '';
      notice.style.display = 'none';
    }
  }
}

function saveStoryDirectionChange(updater) {
  const settings = getSettings();
  if (directionScope === 'chat') {
    if (!hasActiveChatMetadata()) return;
    const cur = getChatStoryDirection();
    const next = normalizeStoryDirection(updater(cur) || cur);
    saveChatStoryDirection(next);
  } else {
    const cur = normalizeStoryDirection(settings.storyDirection);
    settings.storyDirection = normalizeStoryDirection(updater(cur) || cur);
    saveSettings();
  }
  syncStoryDirectionFields(settings);
}

export function syncUiFromSettings() {
  if (!shadowRoot) return;
  const settings = getSettings();
  const setChecked = (id, v) => {
    const el = q(id);
    if (el) el.checked = Boolean(v);
  };
  const setVal = (id, v) => {
    const el = q(id);
    if (el) el.value = v ?? '';
  };

  setChecked('dp_enabled', settings.enabled);
  setVal('dp_api_mode', settings.apiMode);
  populateConnectionProfiles(settings.connectionProfileId);

  const c = settings.customApi || {};
  setVal('dp_custom_url', c.url);
  setVal('dp_custom_key', c.key);
  setVal('dp_custom_model', c.model);
  setVal('dp_custom_temp', String(c.temperature ?? 0.7));
  setVal('dp_custom_max_tokens', String(c.maxTokens ?? 4096));
  setVal('dp_custom_timeout', String(c.timeoutSec ?? 120));
  setVal('dp_custom_effort', c.reasoningEffort || '');
  setChecked('dp_custom_stream', c.stream);

  setVal('dp_memory_source', settings.memorySource);
  const mem = settings.memoryOptions || {};
  setChecked('dp_mem_history', mem.includeHistory !== false);
  setChecked('dp_mem_injected_only', mem.useInjectedHistoryOnly);
  setChecked('dp_mem_snapshot', mem.includeSnapshot !== false);
  setChecked('dp_mem_vector', mem.includeVectorRecall !== false);
  setVal('dp_mem_max_chars', String(mem.maxHistoryChars ?? 6000));

  const budget = settings.budget || {};
  setChecked('dp_budget_force_active_wb', budget.forceActiveWorldbook !== false);
  setChecked('dp_budget_strip_markup', budget.stripFrontendMarkup !== false);
  setVal('dp_budget_wb_chars', String(budget.maxWorldbookChars ?? 16000));
  setVal('dp_budget_ctx_chars', String(budget.maxContextChars ?? 12000));
  setVal('dp_budget_vars_chars', String(budget.maxVarsChars ?? 3000));
  setVal('dp_budget_scratchpad', budget.scratchpadTags || 'think,thinking');

  setVal('dp_custom_forbid', settings.customForbidRules || '');
  setChecked('dp_append_forbid', settings.appendCustomForbidToFinal);

  const trig = settings.trigger || {};
  setChecked('dp_trig_normal', trig.normal !== false);
  setChecked('dp_trig_regen', trig.regenerate);
  setChecked('dp_trig_swipe', trig.swipe);
  setChecked('dp_trig_continue', trig.continue);
  setVal('dp_inject_mode', settings.injectMode || 'merge_user');
  setVal('dp_regen_behavior', settings.regenerateBehavior || 'reuse');
  setVal('dp_inject_role', String(settings.injectRole ?? 0));
  setVal('dp_inject_depth', String(settings.injectDepth ?? 0));
  setChecked('dp_review_before', settings.reviewBeforeGenerate);
  setChecked('dp_clear_after', settings.clearInjectionAfterGeneration !== false);

  setChecked('dp_ui_topbar', settings.ui?.showTopBar !== false);
  setChecked('dp_ui_orb', Boolean(settings.ui?.showOrb));

  applyTheme(settings.ui?.theme || 'studio');
  syncPresetEditorFields();
  syncStoryDirectionFields(settings);
  syncVisibility(settings);
  syncEntryIndicators(settings);
  refreshMemoryStatusBadge();
  syncTopBarButton(settings.ui?.showTopBar !== false);
}

function renderBudgetReport(report) {
  const container = q('dp_budget_result');
  if (!container) return;

  const maxTok = Math.max(1, ...report.rows.map(r => r.tokens));
  const itemsHtml = report.rows.map(r => {
    const pct = report.totalTokens > 0 ? ((r.tokens / report.totalTokens) * 100).toFixed(1) : '0.0';
    const width = Math.max(2, Math.round((r.tokens / maxTok) * 100));
    return `
      <div class="dp-budget-item">
        <div class="dp-budget-meta">
          <span><b>${escapeHtml(r.key)}</b> ${r.note ? `<span class="dp-budget-note">(${escapeHtml(r.note)})</span>` : ''}</span>
          <span><b>${Number(r.tokens).toLocaleString()}</b> tok · ${Number(r.chars).toLocaleString()} 字 (${pct}%)</span>
        </div>
        <div class="dp-bar-bg"><div class="dp-bar-fill" style="width:${width}%"></div></div>
      </div>
    `;
  }).join('');

  const topHtml = report.worldbookTopItems.length
    ? `
      <div class="dp-card-title" style="margin-top:14px;">世界书 ($1) 体积前 5 区块</div>
      <ul class="dp-top-list" style="margin-top:6px;">
        ${report.worldbookTopItems.map(item => `<li><span>${escapeHtml(item.title)}</span><b>${Number(item.chars).toLocaleString()} 字</b></li>`).join('')}
      </ul>
    `
    : '';

  container.innerHTML = `
    <div class="dp-budget-summary">
      <span>预设：<b>${escapeHtml(report.presetName)}</b> · 楼层 #${report.targetFloorIndex} · ${report.messageCount} 条消息</span>
      <span>总字符 ${report.totalChars.toLocaleString()} ｜ <b>估算输入 ${report.totalTokens.toLocaleString()} tokens</b></span>
    </div>
    <div class="dp-budget-list" style="margin-top:12px;">${itemsHtml}</div>
    ${topHtml}
  `;
}

function renderHistoryList() {
  const host = q('dp_history_list');
  if (!host) return;
  const records = listRecentPlanRecords(25);
  if (!records.length) {
    host.innerHTML = '<div class="dp-empty">当前聊天还没有前置规划记录。开启总开关发一条消息，或在概览页点击「试跑本轮规划」即可生成。</div>';
    return;
  }

  host.innerHTML = records.map((r, idx) => {
    const ts = r.updatedAt ? new Date(r.updatedAt).toLocaleString() : '';
    const tokInfo = r.estimatedInputTokens ? `~${Number(r.estimatedInputTokens).toLocaleString()} tok` : '';
    const injectedKeys = Object.keys(r.injectedTags || {}).filter(k => r.injectedTags[k]);
    return `
      <details class="dp-history-item" ${idx === 0 ? 'open' : ''}>
        <summary>
          <span>楼层 #${escapeHtml(r.floor)} · ${escapeHtml(r.presetName || '规划')}</span>
          <span class="dp-budget-note">${escapeHtml([r.memorySourceUsed, tokInfo, ts].filter(Boolean).join(' · '))}</span>
        </summary>
        <div class="dp-history-body">
          <div class="dp-card-desc" style="margin-top:10px;">用户输入：${escapeHtml(r.userInputPreview || '')}</div>
          ${r.storyDirectionPreview ? `<div class="dp-card-desc">故事基调：${escapeHtml(r.storyDirectionPreview)}</div>` : ''}
          <div class="dp-field">
            <label>注入正文的导演指令</label>
            <pre class="dp-pre">${escapeHtml(r.finalDirective || '')}</pre>
          </div>
          ${injectedKeys.length ? `
            <div class="dp-field">
              <label>跨轮自维护状态（不发给正文：${escapeHtml(injectedKeys.join(', '))}）</label>
              <pre class="dp-pre">${escapeHtml(injectedKeys.map(k => `<${k}>\n${r.injectedTags[k]}\n</${k}>`).join('\n\n'))}</pre>
            </div>
          ` : ''}
        </div>
      </details>
    `;
  }).join('');
}

function updateProgressCapsule(state) {
  const host = q('dp_progress_host');
  if (!host) return;
  if (!state || state.phase !== 'running') {
    host.innerHTML = '';
    return;
  }

  let capsule = host.querySelector('.dp-progress');
  if (!capsule) {
    host.innerHTML = `
      <div class="dp-progress">
        <span class="dp-pulse"></span>
        <span class="dp-progress-text"></span>
        <button type="button" class="dp-btn dp-btn-sm" id="dp_skip_plan_btn">跳过规划直出</button>
      </div>
    `;
    host.querySelector('#dp_skip_plan_btn')?.addEventListener('click', () => abortOngoingPlanning());
    capsule = host.querySelector('.dp-progress');
  }

  const textEl = capsule.querySelector('.dp-progress-text');
  if (textEl) {
    const retry = state.attempt > 1 ? ` · 重试 ${state.attempt}/${state.maxAttempts}` : '';
    const tok = state.estimatedInputTokens ? ` · ~${Number(state.estimatedInputTokens).toLocaleString()} tok` : '';
    textEl.textContent = `剧情导演规划中：${state.taskName || '规划'} (${state.taskIndex}/${state.taskTotal}${retry}${tok})`;
  }
}

function closeDialog() {
  const host = q('dp_dialog_host');
  if (host) host.innerHTML = '';
}

function openDialog(title, bodyHtml, buttons) {
  ensureShadowWorkbench();
  const host = q('dp_dialog_host');
  if (!host) return null;

  host.innerHTML = `
    <div class="dp-dialog-backdrop">
      <div class="dp-dialog" role="dialog" aria-modal="true">
        <div class="dp-dialog-head">
          <span>${escapeHtml(title)}</span>
          <button type="button" class="dp-icon-btn dp-dialog-close" aria-label="关闭">${SVG_CLOSE}</button>
        </div>
        <div class="dp-dialog-body">${bodyHtml}</div>
        <div class="dp-dialog-foot"></div>
      </div>
    </div>
  `;

  const foot = host.querySelector('.dp-dialog-foot');
  for (const spec of buttons) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `dp-btn ${spec.className || ''}`.trim();
    btn.textContent = spec.label;
    btn.addEventListener('click', () => spec.onClick(host));
    foot.appendChild(btn);
  }

  host.querySelector('.dp-dialog-close')?.addEventListener('click', () => {
    const cancel = buttons.find(b => b.isCancel);
    if (cancel) cancel.onClick(host);
    else closeDialog();
  });

  return host;
}

function openReviewModal(planResult) {
  return new Promise(resolve => {
    const tagBlocks = Object.entries(planResult.extractedTags || {})
      .filter(([, v]) => v)
      .map(([k, v]) => `
        <details class="dp-history-item">
          <summary><span>提取标签 &lt;${escapeHtml(k)}&gt;</span><span class="dp-budget-note">${String(v).length} 字</span></summary>
          <div class="dp-history-body" style="padding-top:10px;"><pre class="dp-pre">${escapeHtml(v)}</pre></div>
        </details>
      `).join('');

    const stateBlocks = Object.entries(planResult.injectedTags || {})
      .filter(([, v]) => v)
      .map(([k, v]) => `
        <details class="dp-history-item">
          <summary><span>跨轮状态 &lt;${escapeHtml(k)}&gt;（不发正文）</span><span class="dp-budget-note">${String(v).length} 字</span></summary>
          <div class="dp-history-body" style="padding-top:10px;"><pre class="dp-pre">${escapeHtml(v)}</pre></div>
        </details>
      `).join('');

    const tokStr = planResult.estimatedInputTokens ? ` ｜ 估算输入：~${Number(planResult.estimatedInputTokens).toLocaleString()} tok` : '';
    const meta = `楼层 #${planResult.targetFloorIndex} ｜ 预设：${planResult.preset?.name || ''} ｜ 记忆源：${planResult.memorySourceUsed || '-'}${tokStr} ｜ 耗时：${((planResult.elapsedMs || 0) / 1000).toFixed(1)}s${planResult.reused ? '（复用缓存）' : ''}`;

    const bodyHtml = `
      <div class="dp-budget-summary"><span>${escapeHtml(meta)}</span></div>
      <div class="dp-field">
        <label for="dp_review_directive">即将注入正文模型的导演指令（可直接微调或补充本轮禁止事项）：</label>
        <textarea id="dp_review_directive" class="dp-textarea" rows="12">${escapeHtml(planResult.finalDirective || '')}</textarea>
      </div>
      ${tagBlocks}
      ${stateBlocks}
    `;

    openDialog('剧情导演 · 本轮审稿台', bodyHtml, [
      {
        label: '确认并放行正文',
        className: 'dp-btn-primary',
        onClick: host => {
          const directive = host.querySelector('#dp_review_directive')?.value ?? '';
          closeDialog();
          resolve({ action: 'approve', directive });
        },
      },
      {
        label: '重新规划',
        onClick: () => {
          closeDialog();
          resolve({ action: 'rerun' });
        },
      },
      {
        label: '跳过规划直出正文',
        onClick: () => {
          closeDialog();
          resolve({ action: 'skip' });
        },
      },
      {
        label: '取消本次生成',
        className: 'dp-btn-danger',
        isCancel: true,
        onClick: () => {
          closeDialog();
          resolve({ action: 'abort' });
        },
      },
    ]);
  });
}

function openPromptGroupEditorModal() {
  const settings = getSettings();
  const preset = getActivePreset(settings);
  const task = preset.plotTasks?.[0];
  if (!task) {
    window.toastr?.warning?.('当前预设没有可编辑的规划任务。', '剧情导演');
    return;
  }

  const bodyHtml = `
    <div class="dp-card-desc">支持角色 SYSTEM / USER / assistant，支持 $U(人设) / $C(角色卡) / $1(世界书) / $5(外部记忆) / $7(前文) / $8(本轮输入)、{{storyDirection}}、{{tag}} 与 EJS &lt;%- userName %&gt;。</div>
    <textarea id="dp_pg_json" class="dp-textarea dp-mono" rows="18">${escapeHtml(JSON.stringify(task.promptGroup || [], null, 2))}</textarea>
  `;

  openDialog(`编辑 PromptGroup：${preset.name}`, bodyHtml, [
    {
      label: '保存修改',
      className: 'dp-btn-primary',
      onClick: host => {
        const raw = host.querySelector('#dp_pg_json')?.value || '';
        try {
          const parsed = JSON.parse(raw);
          if (!Array.isArray(parsed)) throw new Error('根节点必须是 JSON 数组');
          task.promptGroup = parsed.map(m => ({
            role: String(m.role || 'SYSTEM'),
            content: String(m.content || ''),
            deletable: m.deletable !== false,
          }));
          saveSettings();
          window.toastr?.success?.('PromptGroup 已保存。', '剧情导演');
          closeDialog();
        } catch (err) {
          window.toastr?.error?.(`JSON 格式错误：${err.message}`, '剧情导演');
        }
      },
    },
    { label: '取消', isCancel: true, onClick: () => closeDialog() },
  ]);
}

function bindWorkbenchEvents() {
  const on = (id, evt, fn) => {
    const el = q(id);
    if (el) el.addEventListener(evt, fn);
  };

  const overlay = q('dp_overlay');
  overlay?.addEventListener('pointerdown', e => {
    pressedOnOverlay = e.target === overlay;
  });
  overlay?.addEventListener('click', e => {
    const justOpened = performance.now() - lastOpenedAt < 320;
    if (!justOpened && pressedOnOverlay && e.target === overlay) {
      closeWorkbench();
    }
    pressedOnOverlay = false;
  });

  const cycleTheme = () => {
    const s = getSettings();
    const cur = s.ui?.theme || 'studio';
    const idx = THEMES.findIndex(t => t.id === cur);
    const next = THEMES[(idx + 1) % THEMES.length];
    s.ui.theme = next.id;
    saveSettings();
    applyTheme(next.id);
  };

  on('dp_close_btn', 'click', () => closeWorkbench());
  on('dp_mobile_close_btn', 'click', () => closeWorkbench());
  on('dp_orb', 'click', () => openWorkbench());

  on('dp_theme_btn', 'click', cycleTheme);
  on('dp_mobile_theme_btn', 'click', cycleTheme);

  on('dp_update_btn', 'click', () => handleUpdateButtonClick());
  on('dp_mobile_update_btn', 'click', () => handleUpdateButtonClick());

  shadowRoot?.querySelectorAll('.dp-nav-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  on('dp_enabled', 'change', e => {
    const s = getSettings();
    s.enabled = e.target.checked;
    saveSettings();
    syncEntryIndicators(s);
  });

  on('dp_api_mode', 'change', e => {
    const s = getSettings();
    s.apiMode = e.target.value;
    saveSettings();
    syncVisibility(s);
  });

  on('dp_connection_profile', 'change', e => {
    const s = getSettings();
    s.connectionProfileId = e.target.value;
    saveSettings();
    syncVisibility(s);
  });

  on('dp_refresh_profiles', 'click', () => {
    const s = getSettings();
    populateConnectionProfiles(s.connectionProfileId);
    window.toastr?.info?.('已刷新连接配置列表。', '剧情导演');
  });

  const bindCustom = (id, key, transform = v => v) => {
    on(id, 'change', e => {
      const s = getSettings();
      const raw = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      s.customApi[key] = transform(raw);
      saveSettings();
      syncVisibility(s);
    });
  };
  bindCustom('dp_custom_url', 'url', v => String(v).trim());
  bindCustom('dp_custom_key', 'key', v => String(v).trim());
  bindCustom('dp_custom_model', 'model', v => String(v).trim());
  bindCustom('dp_custom_temp', 'temperature', v => Number(v) || 0.7);
  bindCustom('dp_custom_max_tokens', 'maxTokens', v => Math.max(256, Number(v) || 4096));
  bindCustom('dp_custom_timeout', 'timeoutSec', v => Math.max(10, Number(v) || 120));
  bindCustom('dp_custom_effort', 'reasoningEffort', v => String(v));
  bindCustom('dp_custom_stream', 'stream', Boolean);

  const renderFetchedModelOptions = () => {
    const wrap = q('dp_fetched_models_wrap');
    const select = q('dp_fetched_models_select');
    const filterEl = q('dp_model_filter');
    const hintEl = q('dp_model_count_hint');
    if (!wrap || !select) return;

    if (!fetchedCustomModels.length) {
      wrap.style.display = 'none';
      return;
    }

    const keyword = String(filterEl?.value || '').trim().toLowerCase();
    const matched = keyword
      ? fetchedCustomModels.filter(id => id.toLowerCase().includes(keyword))
      : fetchedCustomModels;

    const currentModel = getSettings().customApi?.model || '';
    select.innerHTML = '';

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = matched.length
      ? `-- 请选择模型（共 ${matched.length} 个）--`
      : '（无匹配模型，请换个关键词）';
    select.appendChild(placeholder);

    for (const id of matched) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = id;
      select.appendChild(opt);
    }

    if (currentModel && matched.includes(currentModel)) {
      select.value = currentModel;
    }
    if (hintEl) {
      hintEl.textContent = `${matched.length}/${fetchedCustomModels.length}`;
    }
    wrap.style.display = '';
  };

  on('dp_toggle_key_btn', 'click', () => {
    const keyInput = q('dp_custom_key');
    const btn = q('dp_toggle_key_btn');
    if (!keyInput || !btn) return;
    const revealing = keyInput.type === 'password';
    keyInput.type = revealing ? 'text' : 'password';
    btn.innerHTML = revealing ? SVG_EYE_OFF : SVG_EYE;
  });

  on('dp_fetch_models_btn', 'click', async e => {
    const btn = e.currentTarget;
    const s = getSettings();
    const url = String(q('dp_custom_url')?.value || s.customApi?.url || '').trim();
    const key = String(q('dp_custom_key')?.value || s.customApi?.key || '').trim();
    s.customApi.url = url;
    s.customApi.key = key;
    saveSettings();

    btn.disabled = true;
    btn.classList.add('is-spinning');
    try {
      fetchedCustomModels = await fetchCustomApiModels({ url, key });
      const filterEl = q('dp_model_filter');
      if (filterEl) filterEl.value = '';
      renderFetchedModelOptions();
      window.toastr?.success?.(`成功拉取 ${fetchedCustomModels.length} 个模型，可在下方直接选择。`, '剧情导演');
    } catch (err) {
      window.toastr?.error?.(err?.message || '拉取模型失败', '剧情导演');
    } finally {
      btn.disabled = false;
      btn.classList.remove('is-spinning');
    }
  });

  on('dp_model_filter', 'input', () => renderFetchedModelOptions());

  on('dp_fetched_models_select', 'change', e => {
    const picked = String(e.target.value || '').trim();
    if (!picked) return;
    const s = getSettings();
    s.customApi.model = picked;
    saveSettings();
    const modelInput = q('dp_custom_model');
    if (modelInput) modelInput.value = picked;
    syncVisibility(s);
  });

  on('dp_memory_source', 'change', e => {
    const s = getSettings();
    s.memorySource = e.target.value;
    saveSettings();
    syncVisibility(s);
  });

  const bindMem = (id, key, transform = Boolean) => {
    on(id, 'change', e => {
      const s = getSettings();
      const raw = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      s.memoryOptions[key] = transform(raw);
      saveSettings();
    });
  };
  bindMem('dp_mem_history', 'includeHistory');
  bindMem('dp_mem_injected_only', 'useInjectedHistoryOnly');
  bindMem('dp_mem_snapshot', 'includeSnapshot');
  bindMem('dp_mem_vector', 'includeVectorRecall');
  bindMem('dp_mem_max_chars', 'maxHistoryChars', v => Math.max(500, Number(v) || 6000));

  const bindBudget = (id, key, transform = Boolean) => {
    on(id, 'change', e => {
      const s = getSettings();
      const raw = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      s.budget[key] = transform(raw);
      saveSettings();
    });
  };
  bindBudget('dp_budget_force_active_wb', 'forceActiveWorldbook');
  bindBudget('dp_budget_strip_markup', 'stripFrontendMarkup');
  bindBudget('dp_budget_wb_chars', 'maxWorldbookChars', v => Math.max(1000, Number(v) || 16000));
  bindBudget('dp_budget_ctx_chars', 'maxContextChars', v => Math.max(1000, Number(v) || 12000));
  bindBudget('dp_budget_vars_chars', 'maxVarsChars', v => Math.max(500, Number(v) || 3000));
  bindBudget('dp_budget_scratchpad', 'scratchpadTags', v => String(v || '').trim() || 'think,thinking');

  on('dp_active_preset', 'change', e => {
    const s = getSettings();
    s.activePresetId = e.target.value;
    saveSettings();
    syncPresetEditorFields();
  });

  const bindPreset = (id, updater) => {
    on(id, 'change', e => {
      const s = getSettings();
      const p = getActivePreset(s);
      updater(p, e.target.value);
      saveSettings();
      syncPresetEditorFields();
    });
  };
  bindPreset('dp_preset_name', (p, v) => { p.name = String(v).trim() || p.name; });
  bindPreset('dp_preset_turns', (p, v) => { p.contextTurnCount = Math.max(1, Number(v) || 3); });
  bindPreset('dp_preset_minlen', (p, v) => {
    const n = Math.max(0, Number(v) || 0);
    p.minLength = n;
    if (p.plotTasks?.[0]) p.plotTasks[0].minLength = n;
  });
  bindPreset('dp_preset_wb_source', (p, v) => {
    if (v === 'disabled') p.worldbookEnabled = false;
    else {
      p.worldbookEnabled = true;
      p.worldbookSource = v;
    }
  });
  bindPreset('dp_preset_extract_tags', (p, v) => {
    p.extractTags = String(v).trim();
    if (p.plotTasks?.[0]) p.plotTasks[0].extractTags = p.extractTags;
  });
  bindPreset('dp_preset_inject_tags', (p, v) => {
    p.extractInjectTags = String(v).trim();
    if (p.plotTasks?.[0]) p.plotTasks[0].extractInjectTags = p.extractInjectTags;
  });
  bindPreset('dp_preset_final_dir', (p, v) => { p.finalSystemDirective = String(v); });

  on('dp_btn_edit_prompt_group', 'click', () => openPromptGroupEditorModal());

  on('dp_btn_copy_prose_protocol', 'click', async () => {
    try {
      await navigator.clipboard.writeText(PROSE_PRESET_PROTOCOL_SNIPPET);
      window.toastr?.success?.('已复制 <director_brief> 正文预设缝合协议，直接粘贴到你的正文预设 System 条目中即可。', '剧情导演');
    } catch {
      openDialog('正文预设缝合协议（手动复制）', `<textarea class="dp-textarea dp-mono" rows="12">${escapeHtml(PROSE_PRESET_PROTOCOL_SNIPPET)}</textarea>`, [
        { label: '关闭', isCancel: true, onClick: () => closeDialog() },
      ]);
    }
  });

  on('dp_btn_import_preset', 'click', () => q('dp_import_file')?.click());
  on('dp_import_file', 'change', async e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const rawJson = JSON.parse(await file.text());
      const { presets, notices } = normalizeImportedPlotPresets(rawJson);
      if (!presets.length) {
        window.toastr?.error?.('未在文件中识别到有效的 plot 预设结构。', '剧情导演');
        return;
      }
      upsertPresets(presets, { selectFirst: true });
      syncPresetEditorFields();
      window.toastr?.success?.(`成功导入 ${presets.length} 个预设：${presets.map(p => p.name).join('、')}`, '剧情导演');
      for (const n of notices) {
        window.toastr?.info?.(n, '导入适配提示', { timeOut: 9000 });
      }
    } catch (err) {
      window.toastr?.error?.(`导入失败：${err.message}`, '剧情导演');
    }
  });

  on('dp_btn_export_preset', 'click', () => {
    const preset = getActivePreset();
    const blob = new Blob([JSON.stringify([preset], null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${preset.name.replace(/[\\/:*?"<>|]+/g, '_')}.plot-preset.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  on('dp_btn_delete_preset', 'click', () => {
    const s = getSettings();
    const res = deletePresetById(s.activePresetId);
    if (!res.ok) {
      window.toastr?.warning?.(res.reason, '剧情导演');
      return;
    }
    syncPresetEditorFields();
    window.toastr?.info?.('已删除该预设。', '剧情导演');
  });

  on('dp_btn_restore_presets', 'click', () => {
    restoreBuiltinPresets();
    syncPresetEditorFields();
    window.toastr?.success?.('已恢复内置预设。', '剧情导演');
  });

  on('dp_custom_forbid', 'change', e => {
    const s = getSettings();
    s.customForbidRules = e.target.value;
    saveSettings();
  });
  on('dp_append_forbid', 'change', e => {
    const s = getSettings();
    s.appendCustomForbidToFinal = e.target.checked;
    saveSettings();
  });

  shadowRoot?.querySelectorAll('[data-dir-scope]').forEach(btn => {
    btn.addEventListener('click', () => {
      const scope = btn.dataset.dirScope === 'global' ? 'global' : 'chat';
      directionScope = scope;
      const tendencyEl = q('dp_dir_tendency');
      if (tendencyEl && shadowRoot.activeElement === tendencyEl) {
        tendencyEl.blur();
      }
      syncStoryDirectionFields();
    });
  });

  q('dp_tone_chips')?.addEventListener('click', e => {
    const btn = e.target?.closest?.('.dp-tone-chip');
    if (!btn || btn.disabled) return;
    const toneId = btn.dataset.toneId;
    if (!toneId) return;
    saveStoryDirectionChange(cur => {
      const nextTones = cur.tones.includes(toneId)
        ? cur.tones.filter(id => id !== toneId)
        : [...cur.tones, toneId];
      return { ...cur, tones: nextTones };
    });
  });

  on('dp_dir_tendency', 'input', e => {
    saveStoryDirectionChange(cur => ({ ...cur, customTendency: e.target.value }));
  });
  on('dp_dir_tendency', 'change', e => {
    const trimmed = String(e.target.value || '').trim();
    saveStoryDirectionChange(cur => ({ ...cur, customTendency: trimmed }));
  });
  on('dp_dir_inject_final', 'change', e => {
    saveStoryDirectionChange(cur => ({ ...cur, injectToFinal: e.target.checked }));
  });
  on('dp_dir_clear_btn', 'click', () => {
    const tendencyEl = q('dp_dir_tendency');
    if (tendencyEl) tendencyEl.value = '';
    saveStoryDirectionChange(() => createEmptyStoryDirection());
    window.toastr?.info?.(
      directionScope === 'chat' ? '已清空当前对话的故事基调与倾向。' : '已清空全局默认故事基调与倾向。',
      '剧情导演',
    );
  });

  const bindTrig = (id, key) => {
    on(id, 'change', e => {
      const s = getSettings();
      s.trigger[key] = e.target.checked;
      saveSettings();
    });
  };
  bindTrig('dp_trig_normal', 'normal');
  bindTrig('dp_trig_regen', 'regenerate');
  bindTrig('dp_trig_swipe', 'swipe');
  bindTrig('dp_trig_continue', 'continue');

  on('dp_inject_mode', 'change', e => {
    const s = getSettings();
    s.injectMode = e.target.value;
    saveSettings();
    syncVisibility(s);
  });
  on('dp_regen_behavior', 'change', e => {
    const s = getSettings();
    s.regenerateBehavior = e.target.value;
    saveSettings();
  });
  on('dp_inject_role', 'change', e => {
    const s = getSettings();
    s.injectRole = Number(e.target.value) || 0;
    saveSettings();
    syncVisibility(s);
  });
  on('dp_inject_depth', 'change', e => {
    const s = getSettings();
    s.injectDepth = Math.max(0, Math.floor(Number(e.target.value) || 0));
    saveSettings();
    syncVisibility(s);
  });
  on('dp_review_before', 'change', e => {
    const s = getSettings();
    s.reviewBeforeGenerate = e.target.checked;
    saveSettings();
    syncVisibility(s);
  });
  on('dp_clear_after', 'change', e => {
    const s = getSettings();
    s.clearInjectionAfterGeneration = e.target.checked;
    saveSettings();
  });

  on('dp_ui_topbar', 'change', e => {
    const s = getSettings();
    s.ui.showTopBar = e.target.checked;
    saveSettings();
    syncTopBarButton(s.ui.showTopBar);
  });
  on('dp_ui_orb', 'change', e => {
    const s = getSettings();
    s.ui.showOrb = e.target.checked;
    saveSettings();
    syncEntryIndicators(s);
  });

  on('dp_btn_inspect_budget', 'click', async e => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const report = await inspectCurrentPromptBudget();
      renderBudgetReport(report);
    } catch (err) {
      window.toastr?.error?.(`体检失败：${err.message}`, '剧情导演');
    } finally {
      btn.disabled = false;
    }
  });

  on('dp_btn_test_api', 'click', async e => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const res = await testPlannerConnection(getSettings());
      window.toastr?.success?.(`连接成功 (${(res.elapsedMs / 1000).toFixed(1)}s)：${res.preview}`, '剧情导演');
    } catch (err) {
      window.toastr?.error?.(`连接失败：${err.message}`, '剧情导演');
    } finally {
      btn.disabled = false;
    }
  });

  on('dp_btn_dry_run', 'click', async e => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const result = await runPlanningForCurrentChat({ forceRerun: true });
      if (result.skipped) {
        window.toastr?.warning?.(result.reason, '剧情导演');
        return;
      }
      renderHistoryList();
      switchTab('history');
      window.toastr?.success?.(`试跑完成 (${(result.elapsedMs / 1000).toFixed(1)}s)，已保存至楼层 #${result.targetFloorIndex}。`, '剧情导演');
    } catch (err) {
      window.toastr?.error?.(`试跑失败：${err.message}`, '剧情导演');
    } finally {
      btn.disabled = false;
    }
  });

  on('dp_btn_refresh_history', 'click', () => renderHistoryList());
  on('dp_btn_clear_history', 'click', () => {
    clearChatPlanRecords();
    renderHistoryList();
    window.toastr?.info?.('已清空当前聊天的规划状态记录。', '剧情导演');
  });
}

function ensureShadowWorkbench() {
  let host = document.getElementById(HOST_ID);
  if (host && shadowRoot) return;

  if (!host) {
    host = document.createElement('div');
    host.id = HOST_ID;
    document.body.appendChild(host);
  }

  host.style.setProperty('display', 'contents', 'important');
  for (const [prop, val] of Object.entries(INHERITED_RESET)) {
    host.style.setProperty(prop, val, 'important');
  }

  shadowRoot = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  shadowRoot.textContent = '';
  guardEditableArrowKeys(shadowRoot);

  const link = document.createElement('link');
  link.rel = 'stylesheet';
  const cssUrl = new URL('../workbench.css', import.meta.url);
  cssUrl.searchParams.set('v', WORKBENCH_VERSION);
  link.href = cssUrl.href;
  shadowRoot.appendChild(link);

  const wrapper = document.createElement('div');
  wrapper.innerHTML = renderWorkbenchMarkup();
  shadowRoot.appendChild(wrapper);

  const overlay = q('dp_overlay');
  if (overlay && !isOpen) {
    overlay.style.visibility = 'hidden';
    overlay.style.pointerEvents = 'none';
  }

  bindWorkbenchEvents();
}

function syncTopBarButton(enabled) {
  if (topbarTimer) {
    clearInterval(topbarTimer);
    topbarTimer = null;
  }

  if (!enabled) {
    document.getElementById(TOPBAR_BTN_ID)?.remove();
    return;
  }

  const tryInject = () => {
    const holder = document.getElementById('top-settings-holder');
    if (!holder) return false;
    if (document.getElementById(TOPBAR_BTN_ID)) {
      syncEntryIndicators(getSettings());
      return true;
    }

    const btn = document.createElement('div');
    btn.id = TOPBAR_BTN_ID;
    btn.className = 'drawer';
    btn.innerHTML = `
      <div class="drawer-toggle">
        <div class="drawer-icon fa-solid fa-clapperboard fa-fw closedIcon" title="剧情导演 · 前置规划器"></div>
      </div>
    `;
    btn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      openWorkbench();
    });

    const personaBtn = document.getElementById('persona-management-button');
    if (personaBtn) personaBtn.before(btn);
    else holder.appendChild(btn);

    syncEntryIndicators(getSettings());
    return true;
  };

  if (tryInject()) return;
  let attempts = 0;
  topbarTimer = setInterval(() => {
    if (tryInject() || ++attempts > 60) {
      clearInterval(topbarTimer);
      topbarTimer = null;
    }
  }, 500);
}

function injectWandMenuEntry() {
  if (menuTimer) {
    clearInterval(menuTimer);
    menuTimer = null;
  }

  const tryInject = () => {
    const menu = document.getElementById('extensionsMenu');
    if (!menu) return false;
    if (document.getElementById(MENU_ITEM_ID)) return true;

    const item = document.createElement('div');
    item.className = 'extension_container interactable';
    item.tabIndex = 0;
    item.innerHTML = `
      <a id="${MENU_ITEM_ID}" class="list-group-item" href="#" role="button" title="剧情导演 · 前置规划器">
        <i class="fa-solid fa-clapperboard"></i>
        <span>剧情导演</span>
      </a>
    `;
    item.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      openWorkbench();
      if (window.jQuery) window.jQuery('#extensionsMenu').hide();
    });
    menu.appendChild(item);
    return true;
  };

  if (tryInject()) return;
  let attempts = 0;
  menuTimer = setInterval(() => {
    if (tryInject() || ++attempts > 60) {
      clearInterval(menuTimer);
      menuTimer = null;
    }
  }, 500);
}

function injectMiniDrawerLauncher() {
  if (drawerTimer) {
    clearInterval(drawerTimer);
    drawerTimer = null;
  }

  const tryInject = () => {
    document.getElementById('stdp_settings_root')?.remove();
    if (document.getElementById(MINI_LAUNCHER_ID)) return true;

    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!host) return false;

    const box = document.createElement('div');
    box.id = MINI_LAUNCHER_ID;
    box.className = 'stdp-mini-launcher';
    box.innerHTML = `
      <div class="stdp-mini-launcher-title">
        <span class="stdp-mini-dot"></span>
        <span>剧情导演 · 前置规划器</span>
      </div>
      <button type="button" class="menu_button" id="stdp_open_workbench_btn">打开独立工作台</button>
    `;
    box.querySelector('#stdp_open_workbench_btn')?.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      openWorkbench();
    });
    host.appendChild(box);
    syncEntryIndicators(getSettings());
    return true;
  };

  if (tryInject()) return;
  let attempts = 0;
  drawerTimer = setInterval(() => {
    if (tryInject() || ++attempts > 60) {
      clearInterval(drawerTimer);
      drawerTimer = null;
    }
  }, 500);
}

function getUpdateButtons() {
  return [q('dp_update_btn'), q('dp_mobile_update_btn')].filter(Boolean);
}

function setUpdateButtonsState({ disabled, text }) {
  for (const btn of getUpdateButtons()) {
    if (disabled !== undefined) btn.disabled = Boolean(disabled);
    if (text !== undefined) btn.textContent = text;
  }
}

function renderUpdateChip() {
  for (const btn of getUpdateButtons()) {
    if (latestRemoteVersion) {
      btn.classList.add('has-update');
      btn.textContent = `更新 v${latestRemoteVersion}`;
      btn.title = `发现新版本 v${latestRemoteVersion}（当前 v${WORKBENCH_VERSION}），点击一键更新`;
    } else {
      btn.classList.remove('has-update');
      btn.textContent = `v${WORKBENCH_VERSION} ↻`;
      btn.title = '点击检查并一键更新插件';
    }
  }
}

async function runSilentUpdateCheck() {
  if (updateCheckDone) return;
  updateCheckDone = true;
  const res = await checkRemoteUpdate({ timeoutMs: 8000, includeGitCheck: false });
  if (res.ok && res.hasUpdate) {
    latestRemoteVersion = res.remoteVersion;
    renderUpdateChip();
  }
}

async function executeSelfUpdateFlow() {
  setUpdateButtonsState({ disabled: true, text: '更新中...' });

  try {
    const res = await triggerStExtensionUpdate();
    if (res.ok) {
      if (res.isUpToDate) {
        window.toastr?.info?.(`本地扩展（${res.extensionName}）已是仓库最新提交。如页面仍是旧版，请 Ctrl+F5 强刷浏览器。`, '剧情导演');
      } else {
        latestRemoteVersion = '';
        renderUpdateChip();
        openDialog(
          '插件更新成功',
          `<div class="dp-card-desc">已将 <b>${escapeHtml(res.extensionName)}</b> 更新至最新提交 <code>${escapeHtml(res.shortCommitHash || 'latest')}</code>。<br>点击下方按钮立即刷新页面即可加载新版本（你的所有配置与预设会自动保留）。</div>`,
          [
            {
              label: '立即刷新页面生效',
              className: 'dp-btn-primary',
              onClick: () => window.location.reload(),
            },
            { label: '稍后手动刷新', isCancel: true, onClick: () => closeDialog() },
          ],
        );
      }
      return;
    }

    const hint = res.likelyManualInstall
      ? `检测到本地目录 <b>${escapeHtml(res.extensionName)}</b> 不是通过 Git 克隆安装的（例如手动解压了 zip），因此酒馆无法直接执行 git pull。<br><br>建议：删除旧文件夹后，在酒馆「扩展 → 安装扩展」粘贴下方 GitHub 链接安装，以后即可一键更新：`
      : `调用酒馆更新接口失败：${escapeHtml(res.error)}<br><br>也可以直接在酒馆「管理扩展」中更新，或重新通过 GitHub 链接安装：`;

    openDialog(
      '无法直接拉取更新',
      `<div class="dp-card-desc">${hint}</div><input type="text" class="dp-input dp-mono" readonly value="${escapeHtml(REPO_URL)}" />`,
      [
        {
          label: '复制 GitHub 链接',
          className: 'dp-btn-primary',
          onClick: async () => {
            try {
              await navigator.clipboard.writeText(REPO_URL);
              window.toastr?.success?.('已复制 GitHub 仓库链接。', '剧情导演');
            } catch {
              window.toastr?.info?.(REPO_URL, '请手动复制链接');
            }
          },
        },
        { label: '关闭', isCancel: true, onClick: () => closeDialog() },
      ],
    );
  } finally {
    setUpdateButtonsState({ disabled: false });
    renderUpdateChip();
  }
}

async function handleUpdateButtonClick() {
  setUpdateButtonsState({ disabled: true, text: '检查中...' });

  let check;
  try {
    check = await checkRemoteUpdate({ timeoutMs: 8000 });
  } finally {
    setUpdateButtonsState({ disabled: false });
  }

  if (check.ok && check.hasUpdate) {
    latestRemoteVersion = check.remoteVersion;
    renderUpdateChip();
    openDialog(
      `发现新版本 v${check.remoteVersion}`,
      `<div class="dp-card-desc">当前版本：<b>v${escapeHtml(WORKBENCH_VERSION)}</b> → 远端最新版本：<b>v${escapeHtml(check.remoteVersion)}</b>。<br>是否立即调用 SillyTavern 原生更新接口拉取最新版？</div>`,
      [
        {
          label: '立即一键更新',
          className: 'dp-btn-primary',
          onClick: () => {
            closeDialog();
            void executeSelfUpdateFlow();
          },
        },
        { label: '暂不更新', isCancel: true, onClick: () => closeDialog() },
      ],
    );
    return;
  }

  renderUpdateChip();
  if (check.ok && !check.hasUpdate) {
    openDialog(
      '当前已是最新版本',
      `<div class="dp-card-desc">本地版本 <b>v${escapeHtml(WORKBENCH_VERSION)}</b> 与 GitHub 最新版本 <b>v${escapeHtml(check.remoteVersion || WORKBENCH_VERSION)}</b> 一致。<br>如果刚推送了微调提交，你也可以强制执行一次 git pull 同步。</div>`,
      [
        {
          label: '仍然强制同步',
          onClick: () => {
            closeDialog();
            void executeSelfUpdateFlow();
          },
        },
        { label: '关闭', className: 'dp-btn-primary', isCancel: true, onClick: () => closeDialog() },
      ],
    );
    return;
  }

  // GitHub raw check failed (e.g., network proxy); still allow user to invoke ST backend git pull directly
  openDialog(
    '检查远端版本失败',
    `<div class="dp-card-desc">浏览器直连 GitHub raw 失败（${escapeHtml(check.error || '网络不可达')}）。<br>你仍可以直接调用酒馆后端尝试拉取更新（走酒馆服务端网络）：</div>`,
    [
      {
        label: '直接尝试酒馆后端更新',
        className: 'dp-btn-primary',
        onClick: () => {
          closeDialog();
          void executeSelfUpdateFlow();
        },
      },
      { label: '取消', isCancel: true, onClick: () => closeDialog() },
    ],
  );
}

export function mountSettingsUi() {
  ensureShadowWorkbench();
  injectWandMenuEntry();
  injectMiniDrawerLauncher();

  if (!escHandler) {
    escHandler = e => {
      if (e.key !== 'Escape') return;
      if (q('dp_dialog_host')?.children.length) {
        const cancelBtn = q('dp_dialog_host')?.querySelector('.dp-dialog-close');
        cancelBtn?.click();
      } else if (isOpen) {
        closeWorkbench();
      }
    };
    window.addEventListener('keydown', escHandler);
  }

  registerUiHooks({
    onReview: openReviewModal,
    onStatus: updateProgressCapsule,
    onHistoryChange: () => {
      if (isOpen && activeTab === 'history') renderHistoryList();
    },
  });

  syncUiFromSettings();
  setTimeout(() => { void runSilentUpdateCheck(); }, 4000);
}

export function unmountSettingsUi() {
  if (topbarTimer) {
    clearInterval(topbarTimer);
    topbarTimer = null;
  }
  if (menuTimer) {
    clearInterval(menuTimer);
    menuTimer = null;
  }
  if (drawerTimer) {
    clearInterval(drawerTimer);
    drawerTimer = null;
  }
  if (escHandler) {
    window.removeEventListener('keydown', escHandler);
    escHandler = null;
  }
  document.getElementById(TOPBAR_BTN_ID)?.remove();
  document.getElementById(MENU_ITEM_ID)?.closest('.extension_container')?.remove();
  document.getElementById(MINI_LAUNCHER_ID)?.remove();
  document.getElementById(HOST_ID)?.remove();
  shadowRoot = null;
  isOpen = false;
}
