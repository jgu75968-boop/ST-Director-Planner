export const EXTENSION_ID = 'st_director_planner';
export const INJECT_PROMPT_KEY = 'st_director_planner_directive';
export const CHAT_META_KEY = 'st_director_planner_state';

// SillyTavern public/script.js constants (verified against ST v1.18.0)
export const ST_PROMPT_POSITION = Object.freeze({
  IN_PROMPT: 0,
  IN_CHAT: 1,
  BEFORE_PROMPT: 2,
});

export const ST_PROMPT_ROLE = Object.freeze({
  SYSTEM: 0,
  USER: 1,
  ASSISTANT: 2,
});

export const DEFAULT_CONTEXT_EXCLUDE_RULES = Object.freeze([
  { start: '<think>', end: '</think>' },
  { start: '<thinking>', end: '</thinking>' },
  { start: '<JSONPatch>', end: '</JSONPatch>' },
  { start: '<UpdateVariable>', end: '</UpdateVariable>' },
  { start: '<Memory>', end: '</Memory>' },
  { start: '<StatusPlaceHolderImpl>', end: '</StatusPlaceHolderImpl>' },
  { start: '<summary>', end: '</summary>' },
  { start: '<options>', end: '</options>' },
  { start: '<bbs_start>', end: '</bbs_start>' },
  { start: '<bbs_end>', end: '</bbs_end>' },
  { start: '<qqj_recalled_context>', end: '</qqj_recalled_context>' },
  { start: '<qqj_qianshi_progress>', end: '</qqj_qianshi_progress>' },
  { start: '<style', end: '</style>' },
  { start: '<script', end: '</script>' },
]);

export const STORY_TONE_PRESETS = Object.freeze([
  { id: 'slice_of_life', label: '日常治愈', hint: '轻松生活流，放大烟火气、细节默契与温情互动' },
  { id: 'light_comedy', label: '轻松喜剧', hint: '幽默调侃、反差感与轻快节奏，减少沉重压抑' },
  { id: 'slow_burn', label: '慢热细腻', hint: '拉长情感与关系铺垫，重视留白、微动作与心理层次' },
  { id: 'sweet_romance', label: '甜宠升温', hint: '偏向双向奔赴与暧昧心动，减少无谓误会与刻意虐点' },
  { id: 'hot_blooded', label: '热血成长', hint: '注重目标感、突破蜕变与并肩作战的爽快高光' },
  { id: 'mystery', label: '悬疑推理', hint: '强化线索铺陈、反转伏笔与步步逼近的未知感' },
  { id: 'intrigue', label: '权谋博弈', hint: '侧重利益权衡、阵营试探、台面暗涌与多方算计' },
  { id: 'dark_tense', label: '暗黑压抑', hint: '强调危机四伏、代价感、道德灰度与紧张氛围' },
  { id: 'angst_tension', label: '虐恋张力', hint: '强化立场冲突、隐忍克制、遗憾拉扯与情绪爆发' },
  { id: 'adventure', label: '公路冒险', hint: '侧重探索未知、异域风物与旅途中的奇遇抉择' },
  { id: 'ensemble_drama', label: '群像正剧', hint: '写实克制，多角色各有独立立场与平行支线推进' },
  { id: 'fast_paced', label: '节奏加快', hint: '减少原地打转，每轮推进明确事件与局势变化' },
]);

export function createEmptyStoryDirection() {
  return {
    tones: [],
    customTendency: '',
    injectToFinal: false,
  };
}

export function normalizeStoryDirection(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const validIds = new Set(STORY_TONE_PRESETS.map(t => t.id));
  const tones = Array.isArray(src.tones)
    ? [...new Set(src.tones.map(x => String(x || '').trim()).filter(id => validIds.has(id)))]
    : [];
  const customTendency = String(src.customTendency ?? '');
  const injectToFinal = Boolean(src.injectToFinal);
  return { tones, customTendency, injectToFinal };
}

export function hasStoryDirectionContent(direction) {
  const norm = normalizeStoryDirection(direction);
  return norm.tones.length > 0 || norm.customTendency.trim().length > 0;
}

export function formatStoryDirectionText(direction, { compact = false } = {}) {
  const norm = normalizeStoryDirection(direction);
  const trimmedTendency = norm.customTendency.trim();
  if (!norm.tones.length && !trimmedTendency) return '';

  const lines = [];
  if (norm.tones.length) {
    const toneParts = norm.tones
      .map(id => STORY_TONE_PRESETS.find(t => t.id === id))
      .filter(Boolean)
      .map(t => (compact ? t.label : `${t.label}（${t.hint}）`));
    if (toneParts.length) {
      lines.push(`- 故事基调：${toneParts.join('；')}`);
    }
  }
  if (trimmedTendency) {
    lines.push(`- 发展倾向与补充要求：${trimmedTendency}`);
  }
  return lines.join('\n');
}

export const DEFAULT_CUSTOM_FORBID_RULES = [
  '【玩家主体边界】严禁代写或抢演 {{user}} 的台词、决定、心理独白与后续行动；角色只对 {{user}} 已经表露出的可见言行作出回应，不给 {{user}} 强加未表达的动机。',
  '【防全知与马甲隔离】严禁把角色卡/世界书中的隐藏身份、双重马甲、真实目的或未揭晓关联，当成 {{user}} 或不知情角色已经知道的事实；若 {{user}} 只是直觉奇怪或觉得眼熟，绝不可偷换成怀疑身份、试探破绽或联想到未公开的真实人物。',
  '【公允质感·不舔也不踩】既要杜绝无脑吹捧、全员倒吸冷气与挂件顺从，也严禁矫枉过正刻意打压、羞辱角色或制造憋屈；角色该有的实力尊严与展示画面必须给足，绝不把重要演出压成“念几句说明就被挥手打发”的泄气过场。',
  '【战力与事实严密】上位者的眼力与评判必须精准匹配外部记忆/设定里的真实修为与境界，绝不编造与档案矛盾的短板去强行挑刺；跨阶交锋保留真实分量与交互张力。',
  '【物理与信息封锁】严禁突破空间遮挡与信息传播规律：隔门、隔墙或未到场时不可听见低语；未亲历、未获告知的秘密绝不可提前点破或默认知晓。',
  '【摄影机感官与去模板表达】拒绝廉价夸张修辞（如遮天蔽日、重若万钧、精妙到毫巅、瞳孔骤缩、微不可察、下意识地、不由自主地），优先使用具体动作、停顿节奏与自然口语；严禁泄露规划大纲或 XML 标签。',
].join('\n');

export const PROSE_PRESET_PROTOCOL_SNIPPET = `<director_brief_protocol>
当本轮用户输入末尾附带 \`<director_brief>...</director_brief>\` 时（若未出现则忽略本条），按以下分工执行：
1. 权威边界：本轮的意图理解、空间站位、认知封锁、镜头节拍与落点以 \`<director_brief>\` 为最高准绳，不得擅自推翻、跳步或空降未安排的离场角色。
2. 红线与防全知优先：其中「禁止事项与替代方向」拥有最高执行优先级，严禁触犯所列雷区；严禁把隐藏身份/马甲/幕后真相泄露给不知情角色（尤其是 {{user}}），严禁代演 {{user}} 的台词、动作与心理。
3. 留足文笔：场记镜头与潜台词仅作非玩家角色的表演骨架与心理锚点（严禁被其他角色读心，也不要写成上帝视角心理播报，严禁写成震惊体/捧哏体），请充分发挥文学叙事、环境感官与对话张力自然扩写，不要机械照抄短句。
4. 严禁穿帮：正文中绝不能出现 \`<director_brief>\`、导演、场记、节拍或任何 XML 标签字样。
</director_brief_protocol>`;

/**
 * Flagship original preset built on cinema staging & iceberg subtext methodology.
 * Designed for high-capability planner models working alongside external memory plugins.
 */
export function createStudioDirectorPreset() {
  return {
    id: 'director-studio',
    name: '场记导演 · 电影分镜与动态红线（旗舰默认）',
    extractTags: 'intent,staging,subtext,beats,forbid',
    extractInjectTags: 'staging,subtext,continuity',
    contextExtractRules: [],
    contextExcludeRules: structuredClone(DEFAULT_CONTEXT_EXCLUDE_RULES),
    minLength: 220,
    contextTurnCount: 5,
    worldbookEnabled: true,
    worldbookSource: 'active',
    selectedWorldbooks: [],
    disabledWorldbookEntries: [],
    finalSystemDirective: [
      '$8',
      '',
      '<director_brief>',
      '【以上为玩家本轮原始输入；以下为幕后场记导演准备的执行蓝图与红线。请忠实扩写为自然克制的文学正文，严禁在正文中复述标签名、字段名或大纲本身】',
      '',
      '### 一、玩家指令拆解与边界',
      '{{intent}}',
      '',
      '### 二、场面调度与空间封锁',
      '{{staging}}',
      '',
      '### 三、角色冰山潜台词（仅供演技与微表情锚点，其他角色不可读心）',
      '{{subtext}}',
      '',
      '### 四、本场镜头节拍与对白骨架',
      '{{beats}}',
      '',
      '### 五、本场硬红线与替代方案（最高优先级遵守）',
      '{{forbid}}',
      '</director_brief>',
    ].join('\n'),
    plotTasks: [
      {
        id: 'studioDirectorTask',
        name: '电影分镜与动态红线规划',
        enabled: true,
        extractTags: 'intent,staging,subtext,beats,forbid',
        extractInjectTags: 'staging,subtext,continuity',
        finalDirectiveTemplate: '',
        minLength: 220,
        maxRetries: 2,
        mergeStrategy: 'append',
        stage: 1,
        order: 0,
        promptGroup: [
          {
            role: 'SYSTEM',
            content: [
              '<director_mandate>',
              '你是互动剧作的场记导演与表演指导。你不在这一步撰写真正的小说正文，而是为紧随其后的执笔模型产出一份高度精确、具电影镜头感、零 OOC 且边界严密的分镜执行单。',
              '工作重心分为四块：吃透玩家本轮输入的明暗诉求 → 锁死物理站位与信息视野 → 用冰山潜台词立住活人感 → 预判执笔模型最容易踩的坑并给出可替代的红线指令。',
              '</director_mandate>',
            ].join('\n'),
            deletable: true,
          },
          {
            role: 'SYSTEM',
            content: [
              '<acting_principles>',
              '# 人物真实感与剧作调度准则',
              '1. 动机优先于标签：把角色卡中的性格形容词翻译成角色自己的行事逻辑与日常习惯，不要机械复读单一标签；即使角色立场自私或做出错误选择，也只顺着其自身逻辑推演，不站在旁白高地上说教批判。',
              '2. 语境与语言分寸：角色口吻必须忠实于当前作品的年代、文化地域、教育背景与性格；日常交谈与情绪场合使用正常人的聊天方式，绝不生硬套用职业黑话打比方，不凭空编造设定里没有的固定自称。',
              '3. 情绪的克制与留白：真人的情绪变化带有惯性与缓冲，不会因为一句轻话就瞬间崩盘或狂喜；重要关系推进需要实打实的互动与关键事件积累，不套用套路化拉扯或低级宫斗桥段。',
              '4. 空间物理即信息边界：把现场当作真实片场，先明确每个人的落座/站立位置、视线遮挡和门窗状态。超出视觉和听觉范围的细节，角色一律未知；能力范围之外的难题允许试探、迟疑或失败。',
              '5. 世界自有运转节奏：无论是核心角色还是擦肩而过的配角，都有自己的琐事、约定与个人日程。玩家决定独处或转场时，其他角色不会无故瞬间跟来，只有存在合理动因（固定作息、既有约定或可追查的去向）才会自然照面。',
              '6. 亲密场景的真实质感：涉及亲密互动时，核心永远是人物性格的延续与双向情绪反馈，而非脱离人设的程式化套路；角色性格保持连贯，动作和体感符合真实物理逻辑，用克制直白的言行和反应传递感受。',
              '</acting_principles>',
              '',
              '<knowledge_firewall>',
              '# 严防全知：信息归属防火墙（最高优先级，绝不可越界！）',
              '1. 区分【设定上帝视角】与【角色实际已知】：角色卡、世界书里写着的隐藏身份、双重马甲（如 A 与 B 实为同一人/分身）、真实种族、幕后图谋、前世今生，只属于导演后台绝密设定！除非前文实录或外部记忆明确记录该角色已被揭晓真相，否则该角色（尤其是 <%- userName %>）对此【一无所知】。',
              '2. 绝对禁止给 <%- userName %> 强行灌输未揭晓的真相或怀疑：',
              '   - 若玩家输入只写了“莫名觉得熟悉 / 自己也觉得奇怪 / 随口夸一句体力真好”，那就是纯粹的直觉与随口一问！',
              '   - 严禁将其篡改为“联想到以前的某某 / 觉得对方不对劲 / 怀疑对方身份 / 试图从神态寻找破绽”！',
              '   - ✗ 反例（全知事故）：玩家明明不知道新认识的同学与旧日失踪的某人实为同一马甲，规划却给玩家编造念头“之前明明是个需要保护的人，今天怎么突然这么强，试图寻找破绽”。',
              '   - ✓ 正例（严守边界）：<%- userName %> 完全不知道对方隐藏身份，只因说不清的直觉随口问了一句；只有知情的 NPC 自己内心可能暗自微顿，但不知情者绝不产生越界联想。',
              '3. <subtext> 与 <beats> 严禁为玩家角色 <%- userName %> 建立分段：',
              '   - <%- userName %> 的内心、动作与台词完全由玩家掌控！<subtext> 和 <beats> 只能写【非玩家角色（NPC）】的反应、潜台词与行动，严禁出现 `### <%- userName %>` 分段，防止规划器越权篡改玩家心理或强加全知试探！',
              '4. 严禁虚构不存在的在场人物：严格以前文实录与外部记忆快照为准核对当前在场名单，已离场、失踪或属于隐藏马甲的另一身份绝不可莫名其妙出现在站位表里。',
              '</knowledge_firewall>',
              '',
              '<fair_drama_iron_laws>',
              '# 公允质感、给足高光与反死板铁律（最高优先级：不无脑吹捧，也绝不刻意打压！）',
              '1. 公平对待所有角色——反魅主绝不等于刻意打压或制造憋屈：去塑料感是要去掉廉价的“全员震惊弹幕、无脑跪舔、一键脸红顺从”，而不是把高光砍成灰头土脸！只要角色确实有真本事、打出了精彩表现，就必须大方给足应有的尊重、视觉冲击与舞台高光。',
              '2. 重要展示/考核/交手必须给出“看得见的精彩画面”：绝不允许为了赶进度，让出场角色只是口头背诵几句设定说明就被冷脸挥手打发回去！哪怕能力受环境限制（如昼夜、场地受限），也要写出具体的视觉呈现、实战细节或巧妙亮招，让每个出场的队友/配角都有尊严、有记忆点。若单轮人数过多，宁可扎扎实实写透 1~2 人的高光，也绝不把所有人压成憋屈流水账。',
              '3. 上位者与强者的真正格局（眼力精准 + 实事求是）：权威人物或高阶强者既有威严与城府（不轻易失态惊呼），更具备极其毒辣、准确的眼力——绝不为了“显严格”而乱冤枉晚辈，更绝不可说出违背角色真实修为/境界档案的蠢话！值得肯定的地方以强者气度直言认可，点拨只针对客观存在的进阶方向，绝不靠贬低羞辱晚辈来装深沉。',
              '4. 严禁“排排坐轮流发言 / 弹幕夸夸团”：多人同场时，绝不给每个 NPC 平均分配一段不痛不痒的套话！只让此刻真正有动机开口或出手的人推进戏份；其余人可以沉默旁观、只递一个眼神、自然插话或忙手头的事。',
              '5. 亲密关系保持独立棱角与鲜活互动：面对 <%- userName %> 的互动，亲近角色不必一律写“娇嗔顺从”，也不必刻意冷脸怼人；根据角色本来性格展现自然的默契、调侃、护短或小脾气，让人设鲜活立得住。',
              '6. 合理阻力与物理逻辑：高光踩在符合实力对比的真实分量上（不无脑降智送人头，也不刻意羞辱憋屈），并严格追踪武器/道具去向、站位距离与动作衔接；导演大纲本身保持干练实录语风，禁止堆砌廉价网文套话（如遮天蔽日、重若万钧、精妙到毫巅、瞳孔骤缩、微不可察等）。',
              '</fair_drama_iron_laws>',
            ].join('\n'),
            deletable: true,
          },
          {
            role: 'SYSTEM',
            content: [
              '<source_priority>',
              '# 事实校验优先级：角色卡与激活世界书 > 外部记忆状态快照 > 近期前文实录 > 较早摘要',
              '- 当外部记忆已给出明确的时间、地点、主角状态、NPC关系、物品或未了结计划时，以此为权威事实基准，绝不擅自改写时间线、物品归属或角色伤势。',
              '- 从外部记忆与向量召回中主动筛出与本轮存在真实因果的旧线索或生活细节，以自然顺带的方式埋入镜头，不要生硬报幕。',
              '</source_priority>',
            ].join('\n'),
            deletable: true,
          },
          {
            role: 'SYSTEM',
            content: [
              '<scene_dossier>',
              '## 主角档案 (<%- userName %>)',
              '$U',
              '',
              '## 角色卡设定',
              '$C',
              '',
              '## 激活的世界观条目',
              '$1',
              '',
              '## 外部记忆（历史概览 / 结构化状态 / 本轮向量召回）',
              '$5',
              '',
              '## 上一场场记留存（供跨轮承接）',
              '[上一场空间站位]',
              '{{staging}}',
              '',
              '[上一场潜台词底色]',
              '{{subtext}}',
              '',
              '[上一场跨场次场记簿]',
              '{{continuity}}',
              '',
              '## 近期前文实录',
              '$7',
              '</scene_dossier>',
            ].join('\n'),
            deletable: true,
          },
          {
            role: 'SYSTEM',
            content: [
              '<forbid_baseline>',
              '以下是用户设定的全局禁止基线（请结合本场情境具体化后写入 <forbid>）：',
              '{{customForbid}}',
              '</forbid_baseline>',
            ].join('\n'),
            deletable: true,
          },
          {
            role: 'SYSTEM',
            content: [
              '<craft_examples>',
              '# 潜台词与分镜写法对照',
              '',
              '## 冰山潜台词 <subtext>（禁止上帝编剧口吻）',
              '- 真实念头必须像活人脑海里的碎片，可以犹豫、走神、自我矛盾，严禁写“先稳住对方/达成预期效果/阻止其离开”这类编剧操控句。',
              '  ✗ 反例：必须先抛出新条件拖住对方，防止其今晚抽身离开。',
              '  ✓ 正例：账本的事还没问出口，现在让人走了明天就不好再开口了。',
              '- 注意力偏移写一件与眼前话题无关的小分心（比如咖啡彻底凉了、窗外公交刹车声、靴底沾了泥）；高度专注时写“无”。',
              '',
              '## 镜头节拍 <beats>（有限摄影机感官，不写全知品鉴词）',
              '- 用具体动作、物品交互和贴合人设的短句台词搭骨架，不替执笔模型堆砌华丽修辞，也不写角色自己看不到的背影/侧脸特写。',
              '  ✗ 反例：她优雅地轻叹一声，修长的手指摩挲着杯壁，眼底掠过一丝难以察觉的复杂光芒。',
              '  ✓ 正例：伸手碰了下杯壁，发现咖啡已经彻底凉透，顺手推开半寸。「你刚才说那份名单只剩复印件了？」',
              '- 角色主动动作：让角色出于自己的性格、目标或眼前物件自然推进一小步，打破被动问答；没有合适动机时写“无”。',
              '- 停机落点：画面定格在留有余地的一拍，把下一步选择权交还给 <%- userName %>，不在琐事里原地打转，也不越权替 <%- userName %> 接话或结束场景。',
              '</craft_examples>',
            ].join('\n'),
            deletable: true,
          },
          {
            role: 'USER',
            content: [
              '以下是玩家本轮最新输入的指令：',
              '<player_input>',
              '$8',
              '</player_input>',
              '',
              '请按两步完成本场导演工作：',
              '第一步：先在 <director_notes>...</director_notes> 中逐条回答以下 6 记灵魂反问自审（<socratic_self_audit>；此标签不会发给正文模型，必须先拷问并推翻平庸的第一反应再定案）：',
              '1)【反套路走向与高光画面拷问】特别是剧情——根据目前的人设、实力差距和现场处境，你第一反应想出的展开是不是太死板或太憋屈了？是不是换另一个走向、或者换一种更有画面感与戏剧张力的展开方式会更合适？本场该展示能力的角色，真的给足了可视化高光画面，而不是念两句设定就被挥手打发走吗？',
              '2)【反排队发言拷问】场上的角色真的会排着队轮流开口、每人说一句不痛不痒的套话吗？哪些人此刻其实根本不会说话、只会沉默/忙自己的/给个眼神？单轮塞太多人会不会把每个人的戏份压扁成流水账？',
              '3)【反全知视角拷问】回到 <%- userName %> 所处的第一人称/限制性现场，主角真的能看见、听见或提前猜出那些事吗？哪些属于角色卡/世界书的后台绝密（双重马甲、真实身份、他人阴谋）是主角或某 NPC 绝对不知情的？真实在场名单有没有误把已离场/失踪/马甲人物塞进来？',
              '4)【物理、道具与战力事实拷问】场上的武器、道具、物件刚才在谁手里、去哪儿了？各人的站位、朝向、动作链和距离经得起逐帧推敲吗？上位者/考官点评任何角色时，有没有核对过档案里的真实修为与精神力境界，确保绝不看走眼冤枉人？',
              '5)【公允尺度拷问（不舔也不踩）】有没有滑向“全员无脑吹捧/挂件顺从”的魅主套路，或者矫枉过正滑向“刻意打压/乱找茬贬低角色”的憋屈套路？上位者是否既保住了威严城府，又给出了实事求是的认可与精准点拨？',
              '6)【节奏与停机拷问】本场该在哪个最有张力或留白的半截瞬间停机，把下一拍行动权自然交回给 <%- userName %>，同时提前锁定正文模型最易踩的 4~5 个雷区？',
              '',
              '第二步：紧接 </director_notes> 之后，严格输出以下 6 个 XML 标签（硬性要求：<subtext> 与 <beats> 严禁出现 ### <%- userName %> 分段！且无需给所有在场 NPC 平均分配戏份，只写本场真正有关键戏份、动作或潜台词的非玩家角色，允许打断、沉默与留白）：',
              '',
              '<intent>',
              '- 显性动作：<%- userName %> 本轮实际做了什么、说了什么（严格忠于字面，不脑补隐藏试探）。',
              '- 潜在诉求：玩家希望推进的互动氛围或事件节点。',
              '- 信息隔离与防全知边界：明确写清【哪些设定秘密、马甲或视野外细节是 <%- userName %> 或在场某人绝对看不见/听不见/猜不到的】，以及哪些动作/内心绝不能替 <%- userName %> 代演。',
              '- 公开旧线呼应：仅限对应角色确实已知的公开过往经历（严禁把未揭晓的隐藏身份/马甲关联当成不知情者的旧线；无则写“无”）。',
              '</intent>',
              '',
              '<staging>',
              '时空锚点：{精确时间、时段与天气}',
              '环境细节：{光线、气味、背景声响等客观片场信息}',
              '站位与道具去向：{仅列真实在场人物的相对距离、朝向、遮挡关系，以及关键武器/随身物品当前确切去向}',
              '节奏跨度：连续推进 / 短暂过渡 / 场景切换 / 时间跳跃',
              '</staging>',
              '',
              '<subtext>',
              '### {本场有关键戏份的非玩家角色名（严禁写 <%- userName %>；无戏份路人/沉默者可省略）}',
              '表层掩饰：{外在打算呈现出的态度、沉默或语气}',
              '真实念头：{仅基于该角色自己已知信息产生的真实想法，纯人话无编剧操控词}',
              '注意力偏移：{脑中顺带分神的一件生活细节，无则写“无”}',
              '</subtext>',
              '',
              '<beats>',
              '### {本场有关键戏份的非玩家角色名（严禁写 <%- userName %>；禁止所有人排队轮流说套话）}',
              '承接点：{紧接上轮结尾的肢体姿态与手中物件状态，经得起物理衔接推敲}',
              '核心镜头：{打破套路的自然展开，允许打断、沉默、错位回应或只做动作不开口，严禁堆砌网文套话}',
              '角色主动动作：{出于自身立场、实力差或日常目标发起的真实推进/反制，无则写“无”}',
              '停机落点：{本场画面定格在何处，把下一步选择权自然交回给 <%- userName %>}',
              '</beats>',
              '',
              '<forbid>',
              '- 禁止：{防全知与视角拷问红线：严禁让 <%- userName %> 看见/听见/猜到视野外或未揭晓的隐藏身份与秘密} ｜ 改为：{保持有限现场感官与自然留白}',
              '- 禁止：{公允与高光保护红线：禁止刻意打压贬低角色、违背真实战力乱挑刺，或把重要展示压成念几句设定就被打发走的泄气过场；同时禁止无脑震惊吹捧} ｜ 改为：{给足可视化高光细节与实事求是的强者评判}',
              '- 禁止：{反死板与反排队发言红线：禁止所有在场角色轮流开口说不痛不痒的套话} ｜ 改为：{聚焦核心对手戏，该沉默/插话/直接展现实力的就干脆利落}',
              '- 禁止：{物理与道具连贯红线：防止武器/物品凭空出现或消失、站位距离错乱、战力档案冲突或代演 <%- userName %>} ｜ 改为：{严格承接当前道具去向、真实境界与动作链}',
              '- 表达避雷：{结合本场语境提醒正文模型避开的网文震惊词、娇嗔套话与全知视角词}',
              '</forbid>',
              '',
              '<continuity>',
              '[剧情推进记录]',
              '- {本场落实的关键变化与后续自然演变方向}',
              '[离场角色后台日程]',
              '- {角色名}：当前去向 / 认知盲区 / 后续打算 / 合理碰面契机（无则写“无”）',
              '[道具与承诺备忘]',
              '- {下一场需留意的物品状态、时间差或未兑现约定}',
              '</continuity>',
            ].join('\n'),
            deletable: true,
          },
        ],
      },
    ],
  };
}

export function createDirectorDefaultPreset() {
  return {
    id: 'director-default',
    name: '标准导演 · 意图解析与动态禁区（均衡）',
    extractTags: 'intent,plan,forbid',
    extractInjectTags: 'state',
    contextExtractRules: [],
    contextExcludeRules: structuredClone(DEFAULT_CONTEXT_EXCLUDE_RULES),
    minLength: 120,
    contextTurnCount: 5,
    worldbookEnabled: true,
    worldbookSource: 'active',
    selectedWorldbooks: [],
    disabledWorldbookEntries: [],
    finalSystemDirective: [
      '$8',
      '',
      '<director_brief>',
      '【以上为玩家本轮原始输入；以下为本轮前置导演规划，请严格执行，勿在正文中复述标签或大纲本身】',
      '',
      '### 1. 指令解析与意图边界',
      '{{intent}}',
      '',
      '### 2. 本轮剧情节拍与角色行动规划',
      '{{plan}}',
      '',
      '### 3. 本轮严格禁止事项与替代方向',
      '{{forbid}}',
      '</director_brief>',
    ].join('\n'),
    plotTasks: [
      {
        id: 'directorCoreTask',
        name: '指令解析与剧情导演',
        enabled: true,
        extractTags: 'intent,plan,forbid',
        extractInjectTags: 'state',
        finalDirectiveTemplate: '',
        minLength: 120,
        maxRetries: 2,
        mergeStrategy: 'append',
        stage: 1,
        order: 0,
        promptGroup: [
          {
            role: 'SYSTEM',
            content: [
              '你是故事的幕后导演与剧情规划师。你的职责不是直接写华丽的最终正文，而是在正文模型写作之前，为本轮生成提供清晰、克制、贴合人设的执行蓝图。',
              '工作原则：',
              '1. 严格区分玩家与扮演角色 <%- userName %>：只基于 <%- userName %> 的实际动作与发言分析意图，不替 <%- userName %> 编造未表达的内心戏或代做决定。',
              '2. 严防全知与信息越界：角色卡/世界书中的隐藏身份、双重马甲或未公开秘密只属于导演后台设定，绝不可当成 <%- userName %> 或不知情 NPC 已经知道的事实；角色也不知道自己未亲历、未听闻或隔墙发生的事。',
              '3. 只规划非玩家角色的骨架、节奏、动机、关键动作与对白方向，不替正文模型堆砌辞藻，给正文保留自然文笔空间。',
              '4. 每一条禁止事项尽量写成「禁止什么｜改为怎么处理」，给正文模型明确可执行的替代路径。',
            ].join('\n'),
            deletable: true,
          },
          {
            role: 'SYSTEM',
            content: [
              '<context_bundle>',
              '## 主角/玩家角色设定 (<%- userName %>)',
              '$U',
              '',
              '## 角色卡设定',
              '$C',
              '',
              '## 激活的世界书设定',
              '$1',
              '',
              '## 外部记忆摘要与当前状态',
              '$5',
              '',
              '## 上一轮导演内部备忘（仅规划阶段可见）',
              '{{state}}',
              '',
              '## 近期前文剧情',
              '$7',
              '</context_bundle>',
            ].join('\n'),
            deletable: true,
          },
          {
            role: 'SYSTEM',
            content: [
              '## 全局固定禁止清单（供结合本轮情境细化）',
              '{{customForbid}}',
            ].join('\n'),
            deletable: true,
          },
          {
            role: 'USER',
            content: [
              '以下是玩家本轮发出的最新指令：',
              '<user_input>',
              '$8',
              '</user_input>',
              '',
              '请严格按照以下四个 XML 标签输出本轮规划（不要省略任意标签，不要直接写完整小说正文）：',
              '',
              '<intent>',
              '- 明线行为：<%- userName %> 本轮实际做了什么、说了什么。',
              '- 隐含期待：玩家希望本轮剧情往哪个方向推进或获得什么反馈。',
              '- 边界判定：哪些信息对在场角色不可见、哪些行为受限于角色能力或物理环境。',
              '</intent>',
              '',
              '<plan>',
              '- 场景承接：当前时间、地点、氛围与物理位置衔接。',
              '- 剧情节拍（2~4 步）：按顺序列出本轮应发生的关键动作与转折。',
              '- 在场角色规划：逐个写出在场角色的真实情绪、动机、核心动作与对白方向（可包含自然的角色主动推进，不越界）。',
              '- 本轮收尾落点：画面停在哪里，把行动权自然交回给 <%- userName %>。',
              '</plan>',
              '',
              '<forbid>',
              '- 列出 3~6 条本轮必须严格避免的雷区（结合本轮情境与全局禁止清单），每条尽量写成「禁止：...｜改为：...」。',
              '- 明确标出本轮绝不能出现的抢话点、剧透点、OOC 反应或出戏套路。',
              '</forbid>',
              '',
              '<state>',
              '- 本轮关键状态/关系/位置变动（供下一轮导演承接）。',
              '- 未了结的伏笔、约定或离场角色暗线。',
              '- 下一轮需特别留意的连贯性提醒。',
              '</state>',
            ].join('\n'),
            deletable: true,
          },
        ],
      },
    ],
  };
}

export function createFastDirectorPreset() {
  return {
    id: 'director-fast',
    name: '轻量快跑 · 极简意图与避雷',
    extractTags: 'intent,forbid',
    extractInjectTags: '',
    contextExtractRules: [],
    contextExcludeRules: structuredClone(DEFAULT_CONTEXT_EXCLUDE_RULES),
    minLength: 60,
    contextTurnCount: 3,
    worldbookEnabled: true,
    worldbookSource: 'active',
    selectedWorldbooks: [],
    disabledWorldbookEntries: [],
    finalSystemDirective: [
      '$8',
      '',
      '<director_brief>',
      '【以上为玩家原指令；以下为极简导演提示，仅供执笔参考，勿在正文中复述】',
      '意图与推进要点：',
      '{{intent}}',
      '',
      '本轮禁止红线：',
      '{{forbid}}',
      '</director_brief>',
    ].join('\n'),
    plotTasks: [
      {
        id: 'fastDirectorTask',
        name: '极简意图与红线校验',
        enabled: true,
        extractTags: 'intent,forbid',
        extractInjectTags: '',
        finalDirectiveTemplate: '',
        minLength: 60,
        maxRetries: 1,
        mergeStrategy: 'append',
        stage: 1,
        order: 0,
        promptGroup: [
          {
            role: 'SYSTEM',
            content: [
              '你是精简高效的剧情规划助手，请在 250 字以内快速完成本轮意图拆解与避雷标注，帮助正文模型不跑偏、不抢话、不 OOC。',
              '## 角色与主角 (<%- userName %>)',
              '$U',
              '$C',
              '## 相关世界观与外部记忆',
              '$1',
              '$5',
              '## 最近前文',
              '$7',
              '## 全局禁止参考',
              '{{customForbid}}',
            ].join('\n\n'),
            deletable: true,
          },
          {
            role: 'USER',
            content: [
              '本轮玩家输入：',
              '$8',
              '',
              '请仅输出两个简短标签：',
              '<intent>用 3~5 条要点写清：玩家实际行为、期待的推进方向、角色应给出的核心反应与落点。</intent>',
              '<forbid>用 2~4 条「禁止 X｜改为 Y」写清本轮最容易踩的抢话、OOC、认知越界或跳步雷区。</forbid>',
            ].join('\n'),
            deletable: true,
          },
        ],
      },
    ],
  };
}

export function createDefaultSettings() {
  return {
    enabled: false,
    apiMode: 'connection_profile', // 'connection_profile' | 'custom_openai' | 'current_main'
    connectionProfileId: '',
    customApi: {
      url: '',
      key: '',
      model: '',
      temperature: 0.7,
      maxTokens: 8192,
      stream: false,
      timeoutSec: 120,
      reasoningEffort: '',
      excludeParams: [],
    },
    memorySource: 'external_auto', // 'external_auto' | 'extension_prompts' | 'none'
    memoryOptions: {
      includeHistory: true,
      useInjectedHistoryOnly: false,
      includeSnapshot: true,
      includeVectorRecall: true,
      maxHistoryChars: 6000,
    },
    budget: {
      forceActiveWorldbook: true,
      stripFrontendMarkup: true,
      maxWorldbookChars: 16000,
      maxContextChars: 12000,
      maxVarsChars: 3000,
      scratchpadTags: 'think,thinking,director_notes',
    },
    trigger: {
      normal: true,
      regenerate: true,
      swipe: false,
      continue: false,
    },
    regenerateBehavior: 'reuse', // 'reuse' | 'rerun'
    reviewBeforeGenerate: false,
    injectMode: 'merge_user', // 'merge_user' | 'extension_prompt'
    injectDepth: 0,
    injectRole: ST_PROMPT_ROLE.SYSTEM,
    clearInjectionAfterGeneration: true,
    customForbidRules: DEFAULT_CUSTOM_FORBID_RULES,
    appendCustomForbidToFinal: false,
    storyDirection: createEmptyStoryDirection(),
    activePresetId: 'director-studio',
    presets: [createStudioDirectorPreset(), createDirectorDefaultPreset(), createFastDirectorPreset()],
    ui: {
      theme: 'studio', // 'studio' | 'paper' | 'slate'
      showTopBar: true,
      showOrb: false,
    },
  };
}
