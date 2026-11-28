/* ===== 灵动岛 Poki 适配层（原 island-layer.js，已合并进 main.js）=====
 *  UMD：设置 window.IslandPokiLayer；下方游戏主逻辑在原 IIFE 内实例化。
 */
/* =============================================================================
 * 灵动岛Poki适配层.js  ·  class IslandPokiLayer
 * -----------------------------------------------------------------------------
 * 把「上一轮 Poki 受众改进建议」中必须借现有灵动岛落地的部分，全部收进这一个
 * 独立类，不改原有 drawIsland / islandRect / updateUI 的三态缓动与玻璃渲染。
 *
 * 收编的建议（都依赖岛的三态：收起常驻 / 展开通知 / 下滑全屏）：
 *   ① 竖屏优先 + 去掉旋转劝退 + 避让刘海 / Poki Pill        → viewport / applyIslandGeometry
 *   ② 首屏跳菜单、剧情改「不暂停的低语气泡」、首次输入才开局 → boot / storyBubbles / firstInput
 *   ③ 前 3 分钟别弹面板、系统按局数逐局解锁                  → unlockTier / announceUnlock
 *   ④ 3 分钟短循环：每层 checkpoint、收集物 + 下一门预览      → onFloorClear / dockState
 *   ⑤ 「假门陷阱」钩子前置到开局 10 秒                        → onFakeDoorHint / onTrapReveal
 *   ⑥ 失败→再开路径短、SDK 事件只在「关暂停回玩法」发信号    → onFirstDeath / resumeFromPause
 *   ⑦ 埋点（首局 3 分钟 / 层数 / 首次死亡 / 钩子曝光）        → measure
 *   ⑧ 移动端玻璃降级（岛形变期磨砂最吃 CPU）                  → glassProfile
 *   ⑨ 隐藏机制首次遇到即弹岛通知（真正展示过才去重）          → hint / MECH_TEXT
 *
 * 不收进本类的建议：首包渐进加载、整体调色与贴图统一、静态/动态缩略图、
 *   多语言文案扩充、换色/双人等玩法层改动 —— 它们与灵动岛无关。
 *
 * 设计约束：
 *   · 所有游戏内部状态通过构造参数注入（G / showToast / Poki / sdk / lang），
 *     本文件不引用 main.js 的任何闭包变量，可单独加载、单独单测。
 *   · 文案一律 {zh,en} 自带，不走 tr()（tr 对未知 key 会回落到中文）。
 *   · 岛的展开/收起永远不是「玩法中断」：本类任何方法都不调用 gameplayStop。
 *   · 每处 SDK / DOM / localStorage 访问都 try/catch，广告拦截与无痕模式照常可玩。
 *   · 不产生任何外部请求；不建定时器（推进走主循环 update(dt)）。
 * ============================================================================= */
(function (root, factory) {
  'use strict';
  var C = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = C;
  else root.IslandPokiLayer = C;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  // ── 岛内文案（自带中英，避免长翻译撑破胶囊：收起态 ≤ 14 字，展开态 ≤ 26 字）──
  var TEXT = {
    firstRoom:  { zh: '移动 · 跳 · 攻击，先清掉这间房', en: 'Move · jump · attack — clear this room' },
    fakeDoor:   { zh: '最安全的那扇门，未必是真的', en: 'The safest door is not always real' },
    trapReveal: { zh: '是陷阱！快格挡', en: 'It is a trap — guard now' },
    retry:      { zh: '点任意处，立刻再来一局', en: 'Tap anywhere to retry instantly' },
    checkpoint: { zh: '第 {0} 层完成 · 灯芯 {1}/3 · 击退 {2} 敌', en: 'Floor {0} clear · Wicks {1}/3 · {2} foes down' },
    nextDoor:   { zh: '下一扇门：{0}', en: 'Next door: {0}' },
    unlock:     { zh: '新解锁：{0}（本局起可用）', en: 'Unlocked: {0} (from this run)' },
    bossGate:   { zh: '层主房到了，这层打个小结', en: 'Boss floor — a quick checkpoint' },
  };
  var UNLOCK_NAMES = [
    { zh: '基础操作', en: 'Core controls' },
    { zh: '武器与强化', en: 'Weapons & upgrades' },
    { zh: '刻印合成', en: 'Seal fusion' },
    { zh: '天赋池', en: 'Talents' },
    { zh: '支线与彩蛋', en: 'Side quests & secrets' },
  ];

  // ── ⑨ 机制提示：玩家不该靠反复摸索才能知道的规则 ─────────────────────
  //  全部走「首次遇到 → 岛气泡弹一次」；真正上岛展示后才记入 _hinted，
  //  跨局不再重复。文案自带中英，长度对齐岛展开态（≤ 26 字）。
  var MECH_TEXT = {
    telegraph:   { zh: '头顶「!」亮起时举盾，可完全免伤', en: 'Shield when "!" flashes — full block' },
    charge:      { zh: '中距离会蓄力突进，侧移可躲',   en: 'It charges from mid-range — sidestep' },
    blink:       { zh: '它会闪到你背后，记得转身',     en: 'It blinks behind you — turn around' },
    summon:      { zh: '先清召唤出的小怪，别被围',     en: 'Clear the summoned adds first' },
    split:       { zh: '史莱姆 / 穴蛛死后会裂成两只',  en: 'Slimes & spiders split on death' },
    enrage:      { zh: '精英半血会狂暴：更快、弹更密', en: 'Elites enrage at half HP' },
    fan:         { zh: '远程放的是扇形弹，贴身更安全', en: 'Ranged foes fire a fan of bolts' },
    clearedRoom: { zh: '已通关房间保持原样，通道常开', en: 'Cleared rooms stay cleared' },
    rewardRoom:  { zh: '站上平台三选一，也可全都拿',   en: 'Stand on a platform to pick — or take all' },
    expOrb:      { zh: '走近黄色光点即可拾取经验',     en: 'Walk over gold orbs to collect EXP' },
    leftGate:    { zh: '从左通道退出，本房不计额度',   en: 'Exit left to skip this room freely' },
  };

  // ── ⑨ 提示投放门控（V81）：别一窝蜂弹，按「时间 + 楼层 + 逐局档位」放行 ──
  //  与 main.js 的机制投放表 MECH_FLOOR 同步（1–2 层只留前摇＋冲锋，3 层起逐步加）。
  //  t:   0 = 开局即可（前 3 分钟只放举盾 / 突进 / 经验光点三条）；180 = 3 分钟后再讲
  //  f:   最低楼层——机制本身也在该层才投放，提示与所讲机制永远同步出现
  //  tier: unlockTier() 逐局解锁档位（0 基础操作 / 1 武器与强化 / 2 刻印合成 / 4 支线与彩蛋），
  //        首局只学三条＋房间基础，深层机制第 2 局起随解锁档位逐步开讲
  var MECH_GATE = {
    telegraph:   { t: 0,   f: 1, tier: 0 },
    charge:      { t: 0,   f: 1, tier: 0 },
    expOrb:      { t: 0,   f: 1, tier: 0 },
    clearedRoom: { t: 180, f: 2, tier: 0 },
    rewardRoom:  { t: 180, f: 2, tier: 0 },
    blink:       { t: 180, f: 3, tier: 1 },
    fan:         { t: 180, f: 4, tier: 1 },
    split:       { t: 180, f: 4, tier: 1 },
    summon:      { t: 180, f: 5, tier: 2 },
    enrage:      { t: 180, f: 6, tier: 2 },
    leftGate:    { t: 180, f: 3, tier: 4 },
  };
  // ── ⑨ 机制提示图标（V81）：每条机制配一个像素符号，小屏 / 色弱不靠颜色分辨 ──
  //  冲锋 / 召唤 / 分裂等走 drawGlyph 新增符号；房间类复用已有图标。
  var MECH_ICON = {
    telegraph: 'shield', charge: 'charge', expOrb: 'coin',
    blink: 'blink', fan: 'fan', split: 'split',
    summon: 'summon', enrage: 'enrage',
    clearedRoom: 'check', rewardRoom: 'gift', leftGate: 'exit',
  };

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function fmt(t, args) {
    return String(t).replace(/\{(\d+)\}/g, function (m, i) {
      return args[+i] == null ? '' : String(args[+i]);
    });
  }

  class IslandPokiLayer {
    /**
     * @param {Object} o
     *   G            全局状态对象（读 floor / wicks / toast / tut / runs / scene）
     *   showToast    main.js 的 showToast(text, dur) —— 岛内容唯一写入口
     *   poki         main.js 的 Poki 封装（start / stop / signalBreak）
     *   sdk          () => window.PokiSDK || null
     *   lang         () => 'zh' | 'en'
     *   isTouch      IS_TOUCH
     *   tutSteps     TUT_STEPS.length（教学期间不抢占收起态）
     *   hooks        { enterFirstRoom, disableRotateGate, onGlassProfile, onUnlockTier }
     */
    constructor(o) {
      if (!o || !o.G || typeof o.showToast !== 'function' || !o.poki) {
        throw new Error('IslandPokiLayer: 需要注入 G / showToast / Poki');
      }
      this.o = o;
      this.G = o.G;
      this.hooks = o.hooks || {};
      this.lang = o.lang || function () { return 'zh'; };

      // 气泡队列：优先级高的先出，同级先进先出；一次只占一个岛
      this.queue = [];
      this.cur = null;
      this.ownsToast = false;

      // 收起态常驻主线目标（供 islandDockState 覆盖）
      this.objective = null;
      this._floor = -1;
      this._wicks = -1;

      this.time = 0;
      this.firstInputDone = false;
      this.firstInputAt = 0;
      this._measured = new Set();
      this._hinted = new Set();   // ⑨ 机制提示：真正上岛展示过才记入，跨局不再重复
      this._lastMechAt = -1;      // ⑨ V81：上条机制提示上岛时刻，防刷屏节流用

      // 帧时间采样 → 移动端玻璃档位
      this._avgMs = 16.7;
      this._slowFrames = 0;
      this._lite = null;

      // 竖屏 / 安全区
      this._portrait = false;
      this._safeTop = null;
      this._centerX = 317;
      this._defer = null; this._ownText = '';   // V79：原生 toast 让位标记 / 本层写入的岛文字

      this.syncObjective();   // 首帧就有「第 N 层 · 灯芯 x/3」，不必等第一次 update
    }

    // ─────────────────────── 通用小工具 ───────────────────────
    L(v) {
      if (v == null) return '';
      if (typeof v === 'string') return v;
      return v[this.lang()] || v.zh || v.en || '';
    }
    /** SDK Game Events 埋点；同名同动作只报一次，无 SDK / 广告拦截时静默跳过 */
    measure(cat, name, action) {
      var key = cat + '|' + name + '|' + action;
      if (this._measured.has(key)) return false;
      this._measured.add(key);
      try {
        var s = typeof this.o.sdk === 'function' ? this.o.sdk() : null;
        if (s && typeof s.measure === 'function') s.measure(cat, name, action);
      } catch (e) {}
      return true;
    }

    // ───────── ① 竖屏优先 / 去掉旋转劝退 / 避让刘海与 Poki Pill ─────────
    /**
     * 供 resize() 使用。比原版更早判定竖屏（>1.05 而非 1.35），并把
     * safe-area-inset-top 折进 oy，让画布整体避开刘海；Poki 覆盖层在屏幕顶部。
     */
    viewport() {
      var vv = window.visualViewport;
      var w, h, ox = 0, oy = 0;
      try {
        if (vv && vv.width && vv.height) {
          w = vv.width; h = vv.height; ox = vv.offsetLeft || 0; oy = vv.offsetTop || 0;
        } else {
          w = window.innerWidth; h = window.innerHeight;
        }
      } catch (e) { w = window.innerWidth || 640; h = window.innerHeight || 360; }

      if (this._safeTop == null) this._safeTop = this._probeSafeTop();
      var portrait = h > w * 1.05;
      this._portrait = portrait;
      // Pill 被 movePill(20,0) 放在屏幕 20% 处；竖屏 letterbox 时其上留白更多，
      // 画布顶部再让出 safeTop，避免岛与 Poki 覆盖层贴脸。
      oy += portrait ? this._safeTop : 0;
      var s = Math.max(0.1, Math.min(w / 640, (h - (portrait ? this._safeTop : 0)) / 360));
      return { w: w, h: h, ox: ox, oy: oy, s: s, portrait: portrait, safeTop: this._safeTop };
    }
    _probeSafeTop() {
      try {
        var d = document.createElement('div');
        d.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;padding-top:env(safe-area-inset-top);pointer-events:none;';
        document.body.appendChild(d);
        var v = parseFloat(window.getComputedStyle(d).paddingTop) || 0;
        document.body.removeChild(d);
        return clamp(v, 0, 64);
      } catch (e) { return 0; }
    }
    /**
     * 直接改 main.js 的 ISLAND 常量对象（不碰 islandRect 的几何公式）：
     * 横屏保持 top=8 / dockCY=37（与左右 HUD 齐平），竖屏整体下移避让顶部覆盖层。
     * 调用后把 `const ISLAND_GAP_CX = 317` 改为 `let` 并赋值为 centerX()。
     */
    applyIslandGeometry(ISLAND) {
      if (!ISLAND) return;
      // V78：岛的垂直位置恒与左右 HUD 面板顶部齐平（面板 y=8 / 收起中线 37）。
      //   竖屏的整体刘海避让已由 viewport() 的 oy += safeTop + letterbox 居中完成，
      //   画布顶部远离顶部覆盖层与 Poki Pill；此前再单独下移 18px（top26/dockCY55）
      //   会让岛比 HUD 面板低一截、视觉错位（用户反馈的「初始位置偏低」）。
      //   故横竖屏统一 8/37，与 main.js 的 ISLAND 默认值一致。
      ISLAND.top = 8; ISLAND.dockCY = 37;
      // 水平轴：横屏对齐左右 HUD 间隙中心 317；竖屏用画布逻辑中心 320（letterbox 居中）。
      this._centerX = this._portrait ? 320 : 317;
    }
    centerX() { return this._centerX; }
    /** 把「横屏游玩体验更佳」从阻断式劝退改成彻底不显示 */
    disableRotateGate(el) {
      try { if (el) el.style.display = 'none'; } catch (e) {}
      if (typeof this.hooks.disableRotateGate === 'function') {
        try { this.hooks.disableRotateGate(); } catch (e) {}
      }
    }

    // ───────── ② 首屏直达 / 剧情气泡化 / 首次输入才 gameplayStart ─────────
    /**
     * 替代 startCover()：加载完成直接进第一间房（跳过封面、开场分镜、选关）。
     * 接入方需把 startFloor() 内的 Poki.start() 去掉，改由 firstInput() 触发。
     */
    boot() {
      try {
        if (typeof this.hooks.enterFirstRoom === 'function') this.hooks.enterFirstRoom();
      } catch (e) {}
      this.disableRotateGate(this.o.rotateTip);
      this.measure('onboarding', 'boot', 'start');
      this.pushBubble(TEXT.firstRoom, { hold: 2.6, priority: 1, tag: 'first_room' });
      // 假门钩子前置到开局 10 秒内由接入方在首间房清空后调用 onFakeDoorHint()
    }
    /** 在 pointerdown / keydown 的最前面调用一次；岛的展开不算首次输入 */
    firstInput() {
      if (this.firstInputDone) return;
      this.firstInputDone = true;
      this.firstInputAt = this.time;
      try { this.o.poki.start(); } catch (e) {}
      this.measure('onboarding', 'first_input', 'start');
    }
    /**
     * 三幕剧情 / 低频低语 / 死亡重组文案 → 岛内不暂停短句队列。
     * 不切 G.scene、不调 Poki.stop()、不锁输入；队列靠 update(dt) 推进。
     */
    storyBubbles(lines, opt) {
      var list = Array.isArray(lines) ? lines : [lines];
      var self = this, cfg = opt || {};
      list.forEach(function (v) { self.pushBubble(v, { hold: cfg.hold || 2.2, priority: 0, tag: 'story' }); });
      this.measure('onboarding', 'story_bubbles', 'visible');
    }
    /** 新一局开始：清掉上一局残留的气泡 / 岛展开态，
     *  不重置埋点、机制提示记忆与首次输入门卫（玩家已学会的规则不再重复打扰）。
     *  失败重开走「点任意处立刻再来」，这里保证死亡提示不会粘到下一局。 */
    beginNewRun() {
      this.queue.length = 0;
      this.cur = null;
      this._defer = null;
      this._releaseToast();
      this._ownText = '';
      this._floor = -1; this._wicks = -1;   // 强制刷新常驻目标（新局回到第 1 层 / 0 灯芯）
      this.syncObjective();
    }
    /** Esc / 点击跳过：清空队列并收起岛，全程不产生 gameplayStop / gameplayStart */
    skipBubbles() {
      this.queue.length = 0;
      this.cur = null;
      this._defer = null;
      this._releaseToast();
      this.measure('onboarding', 'story_bubbles', 'complete');
    }
    /** 单条气泡；v 可为 {zh,en} 或纯字符串；priority 大者插队 */
    pushBubble(v, opt) {
      var cfg = opt || {};
      var item = {
        text: this.L(v),
        hold: clamp(cfg.hold == null ? 2.2 : cfg.hold, 0.8, 2.8), // 岛 3s 自动收回，别让文字滞留
        priority: cfg.priority || 0,
        tag: cfg.tag || '',
        icon: cfg.icon || '',   // V81：可选像素符号（机制提示用），经 showToast 进 islandIcon
      };
      if (!item.text) return;
      this.queue.push(item);
      this.queue.sort(function (a, b) { return b.priority - a.priority; });
      if (cfg.tag === 'fake_door' || cfg.tag === 'trap_reveal') this.measure('hook', cfg.tag, 'visible');
      else if (cfg.tag) this.measure('onboarding', cfg.tag, 'visible');
      // 首帧立刻上岛（首屏 2 秒进玩法，不能空等下一帧）；若已有原生 toast 则让位一帧
      if (!this.cur && !(this.G.toast && this.G.toast.text)) this._emit(this.queue.shift());
    }
    /**
     * ⑨ 机制实时通知：把「不该靠摸索」的规则在首次遇到时弹到岛上。
     *  · V81 投放门控（MECH_GATE）：前 3 分钟只放「举盾 / 突进 / 经验光点」三条；
     *    其余按楼层解锁（与 spawnEnemy 的机制投放表 MECH_FLOOR 同步，机制与提示同层出现），
     *    并按 unlockTier() 逐局解锁档位对齐——首局不讲深层机制，第 2 局起随档位逐步开讲；
     *  · 防刷屏：距上条机制提示不足 4s 或队列里已有机制提示时不入队，等下次触发再说；
     *  · 同一条只在真正上岛展示过之后去重（_hinted 跨局保留）；
     *  · 统一走 pushBubble → showToast，与假门 / 解锁 / 剧情气泡共用同一条岛通道；
     *  · 返回是否成功入队，供接入方决定要不要退回原生短提示。
     */
    hint(key, opt) {
      var t = MECH_TEXT[key];
      if (!t || this._hinted.has(key)) return false;
      // V81：设置页「机制提示」开关——关掉后不再弹机制气泡（原生兜底提示不受影响）
      if (this.G.settings && this.G.settings.mechHints === false) return false;
      var g = MECH_GATE[key] || { t: 180, f: 1, tier: 0 };
      if (this.time < (g.t || 0)) return false;                        // 时间：前 3 分钟只放三条
      if ((this.G.floor || 1) < (g.f || 1)) return false;              // 楼层：1–2 层只留前摇＋冲锋
      if (this.unlockTier() < (g.tier || 0)) return false;             // 逐局：与 unlockTier 对齐
      var cfg = opt || {}, tag = 'mech_' + key;
      if ((this.cur && this.cur.tag === tag) ||
          this.queue.some(function (q) { return q.tag === tag; })) return false;
      // 防刷屏：同一时刻最多一条机制提示在排队，且距上条上岛 ≥ 4s
      if (this.queue.some(function (q) { return q.tag && q.tag.indexOf('mech_') === 0; })) return false;
      if (this._lastMechAt >= 0 && this.time - this._lastMechAt < 4) return false;
      this.pushBubble(t, {
        hold: cfg.hold == null ? 2.4 : cfg.hold,
        priority: cfg.priority == null ? 1 : cfg.priority,
        tag: tag,
        icon: MECH_ICON[key] || 'star',   // V81：机制符号随气泡上岛（小屏 / 色弱友好）
      });
      return true;
    }
    /**
     * 设置页「重看一遍」：按投放门控顺序重放机制提示（带图标）。
     * 只重看、不重置 _hinted（学过的规则不重新打扰）；直接走 pushBubble，
     * 不占 hint() 的防刷屏额度——这是玩家主动请求的回放。
     */
    replayHints() {
      var n = 0, keys = Object.keys(MECH_GATE);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i], g = MECH_GATE[k], t = MECH_TEXT[k];
        if (!t) continue;
        if (this.time < (g.t || 0)) continue;
        if ((this.G.floor || 1) < (g.f || 1)) continue;
        if (this.unlockTier() < (g.tier || 0)) continue;
        this.pushBubble(t, {
          hold: 2.4, priority: 1,
          tag: 'mech_' + k,
          icon: MECH_ICON[k] || 'star',
        });
        n++;
      }
      return n;
    }
    _emit(item) {
      // 存完整 item：让位重排队时要带回 hold / priority / icon，不能只留 text
      this.cur = { text: item.text, left: item.hold, hold: item.hold, priority: item.priority, tag: item.tag, icon: item.icon || '' };
      this._defer = null; this._ownText = item.text;
      try { this.o.showToast(item.text, item.hold, null, item.icon); } catch (e) {}
      this.ownsToast = true;
      // ⑨ 机制提示：真正上岛展示过才算「已告知」；重开清队列后仍可补发
      if (item.tag && item.tag.indexOf('mech_') === 0) {
        this._hinted.add(item.tag.slice(5));
        this._lastMechAt = this.time;   // V81：节流锚点——下条机制提示至少隔 4s
      }
    }
    _releaseToast() {
      if (!this.ownsToast) return;
      this.ownsToast = false;
      // 只清自己写进去的那条；若原生 toast 已抢占，别把掉落 / 层主预警一起抹掉
      try {
        if (!this.G.toast || !this.G.toast.text || this.G.toast.text === this._ownText) this.o.showToast('', 0);
      } catch (e) {}
    }
    _pump(dt) {
      var toast = this.G.toast || { text: '', t: 0 };
      var occupied = !!(toast.text && toast.t > 0);
      if (this.cur) {
        // 原生 showToast 抢占（掉落 / 层主预警）：旧实现直接清空 queue，
        // 「是陷阱！快格挡」这类前置钩子会被一次掉落提示吃掉。现在只让位、保留队列；
        // 优先级 >=2 的紧急钩子额外回写一次，保证不被埋没。
        if (occupied && toast.text !== this.cur.text) {
          if (this.cur.priority >= 2 && !this.cur.reclaim) {
            this.cur.reclaim = true;
            this._emit({ text: this.cur.text, hold: Math.max(0.8, this.cur.left), priority: this.cur.priority, tag: this.cur.tag, icon: this.cur.icon });
            return;
          }
          this._defer = toast.text;
          this.cur = null; this.ownsToast = false;
          return;
        }
        this.cur.left -= dt;
        if (this.cur.left <= 0 || (!occupied && toast.text !== this.cur.text)) this.cur = null;
      }
      if (!this.cur) {
        // 原生提示占着岛时先等它过期，队列一条都不丢
        if (occupied && this._defer) { this._defer = toast.text; return; }
        this._defer = null;
        if (this.queue.length) this._emit(this.queue.shift());
        else this._releaseToast();   // 队列排空 → 收起，dock 常驻目标接手
      }
    }

    // ───────── ③④ 收起态常驻目标 / 短循环 / 逐局解锁 ─────────
    syncObjective() {
      var f = this.G.floor, w = this.G.wicks;
      if (f === this._floor && w === this._wicks && this.objective) return;
      this._floor = f; this._wicks = w;
      this.objective = {
        icon: w > 0 ? 'lamp' : 'gem',
        text: {
          zh: '第 ' + f + ' 层 · 灯芯 ' + w + '/3',
          en: 'Floor ' + f + ' · Wicks ' + w + '/3',
        },
      };
    }
    /**
     * 供 islandDockState() 开头调用：返回 null 表示交给原逻辑（尤其新手教学期）。
     * 返回值必须是 { icon, title }，icon 用 drawBtnIcon 已支持的 'gem' / 'lamp' / 'star'。
     */
    dockState() {
      var t = this.G.tut, steps = this.o.tutSteps || 8;
      if (t && t.on && t.step < steps) return null;   // 教学步骤优先，别抢教程岛
      if (!this.objective) return null;
      return { icon: this.objective.icon, title: this.L(this.objective.text) };
    }
    /** 每层 / 3·6·9 层主：一屏内给「本层收获 + 下一门预览」，不弹结算面板 */
    onFloorClear(info) {
      var d = info || {};
      var f = d.floor == null ? this.G.floor : d.floor;
      var w = d.wicks == null ? this.G.wicks : d.wicks;
      var loot = d.items == null ? 0 : d.items;
      this.pushBubble(fmt(this.L(TEXT.checkpoint), [f, w, loot]), { hold: 2.6, priority: 1 });
      if (d.nextPreview) {
        this.pushBubble(fmt(this.L(TEXT.nextDoor), [this.L(d.nextPreview)]), { hold: 2.0, priority: 0 });
      }
      if (f % 3 === 0) this.pushBubble(TEXT.bossGate, { hold: 2.0, priority: 0 });
      this.measure('progress', 'floor_' + f, 'complete');
    }
    /** 首局 0 → 只给基础操作；第 2 局起逐局放系统，避免开局一次摆满 24 天赋 */
    unlockTier() {
      var runs = this.G.runs || 0;
      return clamp(runs, 0, UNLOCK_NAMES.length - 1);
    }
    announceUnlock() {
      var tier = this.unlockTier();
      if (tier <= 0) return 0;
      this.pushBubble(fmt(this.L(TEXT.unlock), [this.L(UNLOCK_NAMES[tier])]), { hold: 2.4, priority: 1 });
      this.measure('onboarding', 'unlock_tier_' + tier, 'visible');
      try {
        if (typeof this.hooks.onUnlockTier === 'function') this.hooks.onUnlockTier(tier);
      } catch (e) {}
      return tier;
    }

    // ───────── ⑤ 假门钩子前置 ─────────
    onFakeDoorHint() {
      this.pushBubble(TEXT.fakeDoor, { hold: 2.4, priority: 1, tag: 'fake_door' });
    }
    onTrapReveal() {
      this.pushBubble(TEXT.trapReveal, { hold: 1.8, priority: 2, tag: 'trap_reveal' });
      this.measure('hook', 'fake_door', 'interact');
    }

    // ───────── ⑥ 失败重开 / 广告信号门卫 ─────────
    onFirstDeath() {
      this.measure('difficulty', 'first_death', 'fail');
      this.pushBubble(TEXT.retry, { hold: 2.8, priority: 2 });
    }
    /**
     * 唯一允许发 commercialBreak 的入口：关掉暂停、回到玩法。
     * 岛展开 / 收起 / 选门 / 结算 / 去选关一律不调用本方法（也不发 gameplayStop）。
     */
    resumeFromPause() {
      this.measure('ads', 'commercial_break', 'start');
      try { return this.o.poki.signalBreak(); } catch (e) { return Promise.resolve(); }
    }

    // ───────── ⑧ 移动端玻璃降级（岛形变期磨砂是最大 CPU 项）─────────
    _sampleFrame(dt) {
      var ms = (dt || 0) * 1000;
      if (ms <= 0 || ms > 200) return;
      this._avgMs = this._avgMs * 0.9 + ms * 0.1;
      this._slowFrames = this._avgMs > 26 ? this._slowFrames + 1 : Math.max(0, this._slowFrames - 1);
    }
    glassProfile() {
      var dpr = 1;
      try { dpr = window.devicePixelRatio || 1; } catch (e) {}
      var lite = !!(this.o.isTouch && (this._avgMs > 22 || dpr >= 3 || this._slowFrames > 20));
      return {
        lite: lite,
        ambient: !lite,          // → AMBIENT_ON：关掉 getImageData 周围光统计
        frostTTL: lite ? 12 : 8, // → FROST_TTL
        dynTTL: lite ? 6 : 4,    // → FROST_TTL_DYN
        islTTL: lite ? 4 : 2,    // → ISL_FROST_TTL（岛形变期重采样间隔）
        compOn: !lite,           // → GLASS.compOn
        rsCap: lite ? 1.5 : 2,   // RS 为 const，仅供构建期钳制参考
      };
    }

    // ───────── 主循环：每帧一次（放在 update() 首行，早于 updateUI）─────────
    update(dt) {
      this.time += dt;
      this._sampleFrame(dt);
      if (this.firstInputDone && !this._measured.has('retention|session_3min|complete')
          && this.time - this.firstInputAt >= 180) {
        this.measure('retention', 'session_3min', 'complete');
      }
      this.syncObjective();
      this._pump(dt);

      var p = this.glassProfile();
      if (p.lite !== this._lite) {
        this._lite = p.lite;
        try {
          if (typeof this.hooks.onGlassProfile === 'function') this.hooks.onGlassProfile(p);
        } catch (e) {}
      }
    }
  }

  IslandPokiLayer.TEXT = TEXT;
  IslandPokiLayer.UNLOCK_NAMES = UNLOCK_NAMES;
  IslandPokiLayer.MECH_TEXT = MECH_TEXT;
  IslandPokiLayer.MECH_GATE = MECH_GATE;
  IslandPokiLayer.MECH_ICON = MECH_ICON;
  return IslandPokiLayer;
});


/* ===== 游戏主逻辑（原 main.js）===== */
(() => {
'use strict';

/* ==========================================================================
 * 回声地牢 · Echo Dungeon   ——   游戏主文件 (main.js)  V4
 * --------------------------------------------------------------------------
 * POKI 线性开发者规则（严格保持）：
 *   ① init → ② gameLoadingFinished → ③ gameplayStart（进入战斗才触发）
 *   ④ 主循环 rAF: update(dt) → render()
 *   ⑤ gameplayStop（暂停/结算）→ ⑥ commercialBreak（自然断点只发信号）
 *   → ⑦ 回到 ③；广告期间静音并锁输入；激励视频 rewardedBreak 玩家主动。
 *   另：16:9、零运行时外部请求（贴图已内嵌 data URI）、禁止页面滚动、
 *       localStorage 全包 try/catch、移动端触控 + 竖屏提示、无品牌水印。
 *
 * V4：融入《剧情.docx》《天赋.docx》《玩法.docx》定稿（2026-11-14）。
 *   · 10 层爬塔、每层 3—5 房、选门与房间预览、陷阱房伪装、层主 3/6/9、灯芯 0/3
 *   · 表 27 数值锁定；经验等级 100×1.35^n；4 武器 + 强化；8 刻印 + 合成升级
 *   · 天赋池（表 12 全 12 个 + 60 天赋中可生效的 12 个）用经验购买 / 免费锁定
 *   · 三套支线（炉钉 / 灯油 / 名单）+ 二选一 + 激励全拿 + 跨局标记 + 彩蛋结局
 *   · 三幕剧情台词、上方中央叙事弹窗、死亡重组文案、低频低语、护符裂纹
 *   · 顶部常驻主线目标；中英双语；保留 V2/V3 的操作与画面手感
 * 贴图：Kenney Tiny Dungeon (CC0)，已内嵌进 index.html。
 * ========================================================================== */

// ───────────────────────────── 0. 基础 ─────────────────────────────
const W = 640, H = 360;
const GROUND_Y = 286, MIN_X = 28, MAX_X = 612;
const GRAVITY = 1500, JUMP_V = -540;                 // V70：重力 1100→1500 拉高，起跳初速同比放大，跳高仍 ≈ 97px（起落更干脆）
const PLATFORM_LAYERS = [GROUND_Y - 46, GROUND_Y - 86];  // 限高：最高仅 86px
const FONT = '"Noto Sans CJK SC", "Microsoft YaHei", system-ui, sans-serif';
// 合规清单 A：控制提示按输入设备自适应 —— 粗指针（触屏）判定一次，全局复用
const IS_TOUCH = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || ('ontouchstart' in window);

const canvas = document.getElementById('game');
const RS = 2;                                   // 内部渲染倍率：高清贴图 + 更锐利的文字
canvas.width = W * RS; canvas.height = H * RS;
const ctx = canvas.getContext('2d');
ctx.imageSmoothingEnabled = false;

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const inRect = (p, r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
const inCircle = (p, c) => (p.x - c.cx) ** 2 + (p.y - c.cy) ** 2 <= c.r ** 2;

function roundRect(x, y, w, h, r, c = ctx) {
  // V20：可选目标上下文，供离屏预渲染玻璃静态层复用同一套圆角几何
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}
// ─────────── UI 设计语言：液态玻璃（Liquid Glass）───────────
// 统一规则：
//   · 不使用任何 stroke()/strokeRect() 描边；层级靠「模糊底 + 半透明玻璃体 + 折射高光」区分；
//   · 中等模糊：从每帧「不含 UI」的干净底图快照采样，避免玻璃之间互相二次模糊；
//   · 阴暗地牢配色：玻璃主体偏冷紫黑，折射高光偏暖灯色。
// frost = 是否铺「磨砂场景底」（从不含 UI 的干净底图采样）。仅大面板需要：
//   它们浮在其它 UI 之上，必须用一层模糊场景盖住底层文字，正文才不被穿透干扰。
// HUD / 卡片 / 按钮 / 名牌是叠在场景或大面板之上的「玻璃上的玻璃」，
//   若也各自采样原始场景，会重复贴入砖墙纹理 → 条纹与文字重影，故一律为 0。
const LAYER = {
  // frost = 磨砂场景底的叠加强度（0 表示只染色不模糊）。V10 起所有玻璃层都有模糊：
  //   统一强降采样把砖缝/文字糊成柔和色块，因此小玻璃叠在大面板上也不会出现条纹或重影。
  // live = 磨砂采样源：true 取「当前已绘制的画面」，false 取「UI 前的干净场景底图」。
  //  · 大面板(panel)用干净底图：强模糊盖住底层其它 UI 文字，正文才不被穿透。
  //  · 其余玻璃用实时画面：叠在大面板上时模糊的是「已磨砂的柔和色块」，不会把
  //    原始砖墙砖缝重新贴进来（否则出现条纹 + 文字发灰）；浮在场景上则模糊真实场景。
  // V11 柔光玻璃：降低暗化(dim)、改用明亮的暖中性色调(tint)，配合外缘柔晕，
  //   呈现小米「柔光玻璃」般的通透、轻盈、带光晕的质感，而非厚重冷紫色块。
  hud:    { alpha: 0.34, dim: 0.26, blur: 10, r: 12, frost: 0.58, live: true,  tint: [46, 44, 58] },
  pill:   { alpha: 0.40, dim: 0.24, blur: 10, r: 10, frost: 0.54, live: true,  tint: [48, 46, 60] },
  panel:  { alpha: 0.46, dim: 0.30, blur: 16, r: 16, frost: 1.0,  live: false, tint: [42, 40, 56] },
  card:   { alpha: 0.40, dim: 0.24, blur: 12, r: 13, frost: 0.44, live: true,  tint: [52, 50, 64] },
  button: { alpha: 0.46, dim: 0.22, blur: 11, r: 11, frost: 0.48, live: true,  tint: [54, 52, 66] },
};
// V74：全局液态玻璃透明度再提升——系数越小越通透；统一作用于所有 glass() 调用（含各层默认值与显式 alpha）
const GLASS_TRANS = 0.58;                          // V74：玻璃体色 / 暗化层（0.72→0.58，更透出场景）
const GLASS_FROST_A0 = 0.62, GLASS_FROST_A1 = 0.14; // V74：磨砂底覆盖 0.62+0.14·frost（原 0.74+0.16·frost）
const GLASS = {
  snap: null, sctx: null, tiny: null, tinyCtx: null,
  // V17 性能：磨砂结果按控件矩形缓存，每 FROST_TTL 帧才重算一次；needSnap 记录
  // 上一帧是否用到「干净底图」，没有 panel 玻璃的战斗帧直接跳过整屏快照复制。
  frame: 0, cache: new Map(), needSnap: true, frostHits: 0, frostMisses: 0,
  // V20：玻璃「静态层」缓存（渐变 / 高光 / 内发光），与场景和时间无关（V74 起不含外晕）
  skin: new Map(), skinOn: true, skinHits: 0, skinMisses: 0,
  // V20：整屏快照降频（与 FROST_TTL 同步），snapFrame 记录最近一次拍摄帧号
  snapFrame: -9999, snapOn: true, snapHits: 0,
  // V28：合成玻璃层缓存（磨砂底 + 静态皮肤烘焙成一张图），compOn 供 A/B 对照
  comp: new Map(), compOn: true,
};
let GLASS_LITE = false;   // V79：移动端 lite 档把磨砂采样点再降 30%（强模糊下肉眼无差）
let FROST_TTL = 8;   // V22：磨砂/整屏快照的「静态」周期。实测 playing 单帧 1.675→1.017ms（-39%），
                     // 强模糊下 8 帧内的场景变化经两级降采样不可辨；场景/浮层切换仍由 invalidateGlass() 强制重拍。
                     // 可用 __echo.frostTTL(1) 还原为「每帧重算」做 A/B 对比
// V67：液态玻璃「动态帧率」——静止时用 FROST_TTL 省性能；任何形变/运动时切到更短的刷新间隔，
//   让磨砂底与整屏快照紧跟画面，玻璃后面的动态内容不再滞后。__echo.frostTTL(1) 仍能强制逐帧。
let FROST_TTL_DYN = 4;   // V71：动态刷新间隔 2→4，降低过度激进的高频重拍（磨砂强模糊，4 帧内变化不可辨）
function glassIsDynamic() {
  const isl = G.island;
  if (isl.tOpen < isl.durOpen || isl.tBig < isl.durBig) return true;             // 灵动岛正在展开/全屏形变
  if (Math.abs((isl.wantOpen ? 1 : 0) - isl.open) > 0.02 ||
      Math.abs((isl.wantBig ? 1 : 0) - isl.big) > 0.02) return true;            // 尚未收敛
  if (G.ui.sceneIn < UIA.IN) return true;                                       // 场景入场分区点亮
  if (G.walk) return true;                                                      // 进出场走位
  // V71：移除 V70 的 impact 强制动态——镜头冲击只是整体缩放/位移变换，不改变玻璃「下方场景内容」，
  //   磨砂底无需跟着高频重拍。shake/flash 仍保留（会改变场景亮度）。此项过度激进，是掉帧诱因之一。
  if (G.shake > 0 || G.flash > 0) return true;                                  // 打击反馈
  if (G.effects.length || G.particles.length || G.texts.length || G.projectiles.length) return true;
  if (G.player && Math.abs(G.player.moveVx || 0) > 1) return true;
  return false;
}
function frostTTLNow() { return glassIsDynamic() ? Math.min(FROST_TTL, FROST_TTL_DYN) : FROST_TTL; }
let VIGNETTE = null; // V20：全屏暗角渐变坐标与颜色恒定，跨帧复用，省掉每帧创建对象
let MODAL_T = 1;     // V18：浮层入场进度，暗幕随之渐强（形成淡入感，且不依赖内部 globalAlpha）
// V22：把「形状/配色恒定、只有透明度随时间变」的大面积渐变预渲染成 1:1 物理像素离屏图，
//   每帧只 drawImage + globalAlpha。避免在软件渲染的浏览器里每帧重算大面积径向渐变。
//   开关用于同帧 A/B 像素对比（visualDiff），默认开启。
let VIS_CACHE_ON = true;
const VCACHE = { vignette: null, scrim: null, worldGlow: new Map(), spriteGlow: new Map(), grad: new Map() };
function cachedGrad(key, make) {
  let g = VCACHE.grad.get(key);
  if (!g) { g = make(); if (VCACHE.grad.size > 64) VCACHE.grad.clear(); VCACHE.grad.set(key, g); }
  return g;
}
// 生成一张「逻辑尺寸 lw×lh、物理像素 ×RS」的离屏渐变图；paint(c) 在逻辑坐标系绘制。
function gradientPlate(key, lw, lh, paint) {
  let e = VCACHE.worldGlow.get(key);
  if (e && e.lw === lw && e.lh === lh) return e;
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(lw * RS); cv.height = Math.ceil(lh * RS);
  const c = cv.getContext('2d');
  c.setTransform(RS, 0, 0, RS, 0, 0);
  paint(c, lw, lh);
  e = { cv, lw, lh };
  // V80：新增精灵衬底 / 背景柔光后 key 变多，上限放宽，避免频繁整表清空导致每帧重算
  if (VCACHE.worldGlow.size > 64) VCACHE.worldGlow.clear();
  VCACHE.worldGlow.set(key, e);
  return e;
}
// 用 1:1 物理像素把离屏图铺回主画布（源 = 整张离屏图，目标 = 逻辑矩形 lw×lh）
function blitPlate(e, dx, dy, lw, lh) {
  ctx.drawImage(e.cv, 0, 0, e.cv.width, e.cv.height, dx, dy, lw, lh);
}
function glassSnapshot() {
  if (!GLASS.needSnap) return;
  // V20：整屏快照同样按磨砂缓存周期降频。磨砂本身就是强模糊、每 FROST_TTL 帧才
  // 重算一次，底图在这几帧内的细微变化经两级降采样后完全不可辨；场景/浮层/语言
  // 切换会调用 invalidateGlass() 强制重拍，避免残留旧场景底色。
  if (GLASS.snapOn && GLASS.snapFrame >= 0 && GLASS.frame - GLASS.snapFrame < frostTTLNow()) {
    GLASS.snapHits++; return;
  }
  // 背景/世界绘制完成后、UI 开始前调用：保存一份不含 UI 的底图
  if (!GLASS.snap || GLASS.snap.width !== canvas.width || GLASS.snap.height !== canvas.height) {
    GLASS.snap = document.createElement('canvas');
    GLASS.snap.width = canvas.width; GLASS.snap.height = canvas.height;
    GLASS.sctx = GLASS.snap.getContext('2d');
    GLASS.snapFrame = -9999;
  }
  try {
    GLASS.sctx.setTransform(1, 0, 0, 1, 0, 0);
    GLASS.sctx.clearRect(0, 0, GLASS.snap.width, GLASS.snap.height);
    GLASS.sctx.drawImage(canvas, 0, 0);
    GLASS.snapFrame = GLASS.frame;
  } catch (e) {}
}
// 场景 / 浮层 / 语言切换时统一失效：磨砂缓存与整屏快照都必须立刻重算
function invalidateGlass() {
  GLASS.cache.clear();
  GLASS.comp.clear();       // V28：合成玻璃层随磨砂底一起失效（底图已换）
  GLASS.snapFrame = -9999;
}
// 稳定磨砂：把「不含 UI」的干净底图对应区域降采样到小图，再平滑放大回来。
//   · 不依赖 ctx.filter —— 无 GPU 的 Inspector / 各类 WebView 表现一致；
//   · 盖上去的是「模糊的场景画面」（保留砖墙色块与明暗），不是黑块 → 透明质感；
//   · frost 控制覆盖强度：大面板高（盖住底层其它 UI 文字），HUD 低（保持通透）。
// V28：磨砂核心拆成「取缓存条目」+「铺回」两步——glassPanel 的合成玻璃层
//   需要在磨砂缓存图上再烘焙皮肤层，稳态每控件只铺 1 次 1:1 拷贝。
function frostedGet(x, y, w, h, blur, frost, src) {
  const source = src || GLASS.snap;
  if (!source || blur <= 0 || frost <= 0) return null;
  // 源为物理像素（×RS）：panel 用 GLASS.snap（干净场景），其余用 canvas（当前画面）。
  //  k 全部压到 0.05~0.085：采样点覆盖 12~20 逻辑像素，砖缝/文字结构糊成色块；
  //  各层 k 接近，小玻璃不会把「半糊」的砖墙条纹贴回已磨砂的大面板。
  // V79：移动端 lite 档再降 30% 采样点（磨砂本就是强模糊，drawImage / 缓存更轻）
  const kBase = frost >= 0.9 ? 0.05 : clamp(0.095 - blur * 0.002, 0.060, 0.085);
  const k = GLASS_LITE ? kBase * 0.7 : kBase;
  const sw = Math.max(2, Math.min(640, Math.round(w * k)));
  const sh = Math.max(2, Math.min(360, Math.round(h * k)));
  if (!GLASS.tiny) {
    // 只需一张二级降采样临时图（固定尺寸，避免每帧重设）
    GLASS.tiny = document.createElement('canvas');
    GLASS.tiny.width = 320; GLASS.tiny.height = 180;
    GLASS.tinyCtx = GLASS.tiny.getContext('2d');
  }
  // V17 性能核心：磨砂是强模糊，背景 4 帧内的变化经两级降采样后肉眼不可辨。
  // 按控件矩形缓存磨砂色块，命中时省掉全部 3 次缩放 drawImage，只做 1 次铺回；
  // 战斗 HUD 每帧十几个玻璃控件，drawImage 次数因此降到原来的约 1/4。
  const key = x + '|' + y + '|' + w + '|' + h + '|' + frost + '|' + (src === canvas ? 1 : 0);
  let e = GLASS.cache.get(key);
  if (!e || e.sw !== sw || e.sh !== sh) {
    if (GLASS.cache.size > 80) invalidateGlass();
    const cv = document.createElement('canvas'); cv.width = sw; cv.height = sh;
    e = { cv: cv, c: cv.getContext('2d'), sw: sw, sh: sh, frame: -9999 };
    GLASS.cache.set(key, e);
  }
  if (GLASS.frame - e.frame >= frostTTLNow()) {
    const ec = e.c, tc = GLASS.tinyCtx;
    const tw = Math.max(2, Math.round(sw * 0.5)), th = Math.max(2, Math.round(sh * 0.5));
    // ① 一级降采样：源 → 缓存图
    ec.setTransform(1, 0, 0, 1, 0, 0); ec.clearRect(0, 0, sw, sh);
    ec.imageSmoothingEnabled = true;
    ec.drawImage(source, x * RS, y * RS, w * RS, h * RS, 0, 0, sw, sh);
    // ② 二级降采样 + 放大：模糊半径翻倍，色块更柔
    tc.setTransform(1, 0, 0, 1, 0, 0); tc.clearRect(0, 0, tw, th);
    tc.imageSmoothingEnabled = true;
    tc.drawImage(e.cv, 0, 0, sw, sh, 0, 0, tw, th);
    ec.clearRect(0, 0, sw, sh);
    ec.drawImage(GLASS.tiny, 0, 0, tw, th, 0, 0, sw, sh);
    e.frame = GLASS.frame;
    GLASS.frostMisses++;
  } else GLASS.frostHits++;
  return e;
}
// ═══════════════════════════════════════════════════════════════════════════
// V76：真实光源场（取代 V75 的「磨砂贴图采样 + 量化档 + 烘焙皮肤」方案）
//   旧方案从玻璃正下方的模糊贴图 getImageData 取亮度/色温/重心，量化成 lq/wq/dq
//   再烘焙进按档缓存的皮肤——是「贴图方案」，光只能跳变、且反映的是下方场景而非光源。
//   新方案每帧从场景中**真实存在的发光体**构建光源列表（世界壁灯、门火把、侧门微光、
//   火焰弹、跳火余烬、全局闪白），对每个玻璃矩形解析式求「周围光」：
//     level = Σ 强度·衰减      → 连续高光强度（无量化）
//     warm  = Σ 强度·色温 / Σ  → 连续色温（-1 冷 … +1 暖）
//     dirX/dirY = 强度加权的单位方向 → 光斑连续朝光源滑动
//   全部是 O(光源数) 的标量运算：零 getImageData、零额外 drawImage、零量化跳变。
//   高光层每帧实时绘制（不进缓存皮肤），皮肤缓存回归「与光无关」——更稳、更省。
// ═══════════════════════════════════════════════════════════════════════════
let AMBIENT_ON = true;     // QA 可关闭做 A/B 对照（关=纯静态中性高光）
let LIGHT_FORCE = null;    // QA：注入一个合成光源 {x,y,r,i,warm} 或覆盖全局，正常游戏为 null
const LIGHTS = [];         // 逐帧复用的真实光源列表；元素 {x,y,r,i,warm}
const LIGHT_HUB_TORCH = [];// hub 门火把坐标（惰性构建，位置恒定）
// V81：光源对象池——buildLightField 每帧重建列表，原先每帧新建最多 ~10 个小对象；
//   现按槽位复用同一批对象（glassLight 只在本帧内同步读取字段，无跨帧引用，安全）。
const _lightPool = [];
function pushLight(x, y, r, i, warm) {
  const n = LIGHTS.length;
  let o = _lightPool[n];
  if (!o) { o = { x: 0, y: 0, r: 0, i: 0, warm: 0 }; _lightPool[n] = o; }
  o.x = x; o.y = y; o.r = r; o.i = i; o.warm = warm;
  LIGHTS.push(o);
}

// 把场景中真实发光体登记进 LIGHTS。每个发光体的坐标/强度与 drawWorld/drawHub 中的实际绘制同源。
function buildLightField() {
  LIGHTS.length = 0;
  if (LIGHT_FORCE && LIGHT_FORCE.pos) {           // QA 注入的定点光源优先
    LIGHTS.push(LIGHT_FORCE.pos);
    return LIGHTS;
  }
  const t = G.time;
  // ① 三盏世界壁灯：与 drawWorld 的 WORLD_GLOW_PTS 完全同源，呼吸相位一致
  for (const [x, y] of WORLD_GLOW_PTS) {
    pushLight(x, y, 178, 0.34 + Math.sin(t * 5 + x) * 0.06, 1);
  }
  // ② hub 门两侧火把：与 drawHubGate 的 [dx-16, dx+dw+16] 同源（dw=40 → g.x±36）
  if (G.scene === 'hub') {
    if (!LIGHT_HUB_TORCH.length) {
      for (const g of HUB_GATES) { LIGHT_HUB_TORCH.push(g.x - 36, g.x + 36); }
    }
    for (const sx of LIGHT_HUB_TORCH) {
      pushLight(sx, GROUND_Y - 120, 132, 0.32 + Math.sin(t * 9 + sx) * 0.08, 1);
    }
  }
  // ③ 房间左右通道微光：左冷青 / 右暖（与 drawSideGate 的 accent 同源）
  if (G.scene === 'playing' || G.scene === 'room') {
    pushLight(ROOM_LEFT_GATE + 48, GROUND_Y - 58, 150, 0.28, -1);
    pushLight(ROOM_RIGHT_GATE - 48, GROUND_Y - 58, 150, 0.30, 1);
  }
  // ④ 飞行中的火焰弹：移动的暖光源
  for (const b of G.projectiles) {
    if (b.kind === 'fire') pushLight(b.x, b.y, 104, 0.75, 1);
  }
  // ⑤ 跳火余烬 / 火区
  for (const h of (G.hazards || [])) {
    pushLight(h.x, h.y, (h.r || 24) * 2.6, 0.40, 1);
  }
  // ⑥ 全局闪白：冲击瞬间整个场景变亮变暖（与 render 末尾 G.flash 叠白同源）
  if (G.flash > 0.01) {
    pushLight(W / 2, H / 2, 2000, Math.min(0.9, G.flash * 1.8), 1);
  }
  return LIGHTS;
}

// 对矩形 (x,y,w,h) 求周围光。返回复用对象，消费方只读、不保留引用。
const _lightOut = { level: 0, warm: 0, dirX: 0, dirY: 0, count: 0 };
function glassLight(x, y, w, h) {
  const o = _lightOut;
  o.level = 0; o.warm = 0; o.dirX = 0; o.dirY = 0; o.count = 0;
  if (!AMBIENT_ON) return o;
  const cx = x + w * 0.5, cy = y + h * 0.5;
  let sum = 0, wsum = 0, vx = 0, vy = 0, n = 0;
  for (let k = 0; k < LIGHTS.length; k++) {
    const s = LIGHTS[k];
    const dx = cx - s.x, dy = cy - s.y;
    const d2 = dx * dx + dy * dy;
    if (d2 >= s.r * s.r) continue;
    const d = Math.sqrt(d2);
    // 平滑衰减 (1-u)^2：靠近光源强、边缘平滑归零，避免硬边
    const u = 1 - d / s.r, att = u * u;
    const w = s.i * att;
    sum += w; wsum += w * s.warm; n++;
    // 方向：从玻璃中心指向光源；用 (d+ε) 归一，近处也稳定
    const inv = w / (d + 8);
    vx -= dx * inv; vy -= dy * inv;   // -(c - s) = s - c
  }
  const mag = Math.hypot(vx, vy);
  o.level = clamp(sum, 0, 1);
  o.warm = sum > 1e-6 ? clamp(wsum / sum, -1, 1) : 0;
  if (mag > 1e-6) { o.dirX = clamp(vx / mag, -1, 1); o.dirY = clamp(vy / mag, -1, 1); }
  o.count = n;
  return o;
}

function frostedScene(x, y, w, h, blur, frost, src) {
  const e = frostedGet(x, y, w, h, blur, frost, src);
  if (!e) return;
  // ③ 铺回：透出的是「虚化后的场景色调」，模糊明显且保持液态玻璃的透明感
  const prevSmooth = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = true;
  ctx.globalAlpha = GLASS_FROST_A0 + GLASS_FROST_A1 * clamp(frost, 0, 1);
  ctx.drawImage(e.cv, 0, 0, e.sw, e.sh, x, y, w, h);
  ctx.globalAlpha = 1;
  ctx.imageSmoothingEnabled = prevSmooth;
}
// V72：岛形变期的「实时磨砂」——每帧按当前矩形重新采样场景，保留实时模糊；
//   但复用一个专用离屏槽位（不 new canvas、不进 GLASS.cache），避免逐帧 miss 触发全缓存清空。
//   真正拖慢帧率的从来不是「降采样 drawImage」本身，而是 frostedGet miss 时的 new canvas
//   与 glassSkin 的 shadowBlur。这里两者都避开，实时性与性能兼得。
let _islFrost = null;
let ISL_FROST_TTL = 2;   // V72：形变期磨砂重采样间隔（帧）——30fps 跟随，肉眼实时，开销减半
function frostedIslandLive(x, y, w, h, blur, frost) {
  const kBase = clamp(0.095 - blur * 0.002, 0.060, 0.085);
  const k = GLASS_LITE ? kBase * 0.7 : kBase;
  const sw = Math.max(2, Math.round(w * k)), sh = Math.max(2, Math.round(h * k));
  if (!_islFrost) {
    const cv = document.createElement('canvas');
    _islFrost = { cv, c: cv.getContext('2d'), sw: 0, sh: 0, frame: -999, x: 0, y: 0, w: 0, h: 0 };
  }
  // 尺寸跨整数档才 resize 复用槽位（resize 远便宜于 new canvas；形变全程约十余次）
  if (_islFrost.cv.width !== sw || _islFrost.cv.height !== sh) {
    _islFrost.cv.width = sw; _islFrost.cv.height = sh;
    _islFrost.sw = sw; _islFrost.sh = sh;
    _islFrost.frame = -999;   // 新尺寸强制重采样
  }
  // 节流：间隔内复用上一帧的磨砂色块；矩形位移较大时也强制重采（避免拉花）
  const moved = Math.abs(x - _islFrost.x) > w * 0.12 || Math.abs(y - _islFrost.y) > h * 0.12;
  if (GLASS.frame - _islFrost.frame >= ISL_FROST_TTL || moved) {
    const ec = _islFrost.c;
    // ① 单次降采样：当前整个岛矩形（含其下实时场景）→ 极小槽位。
    //   岛的磨砂色块仅 ~22×5px，单次降采样的模糊半径已足够糊掉砖缝/文字；
    //   省掉「二级降采样 + 放大」两步（3 drawImage → 1），形变期最后一块 CPU 开销。
    ec.setTransform(1, 0, 0, 1, 0, 0); ec.clearRect(0, 0, sw, sh);
    ec.imageSmoothingEnabled = true;
    ec.drawImage(canvas, x * RS, y * RS, w * RS, h * RS, 0, 0, sw, sh);
    _islFrost.frame = GLASS.frame;
    _islFrost.x = x; _islFrost.y = y; _islFrost.w = w; _islFrost.h = h;
  }
  return _islFrost;   // 铺回交给 drawIslandGlassAnim 统一 clip 后一次完成
}
// V20：②～⑧ 的玻璃「静态层」只取决于矩形与配色，与场景、时间、动画进度都无关。
// 抽成可传入目标上下文的纯绘制函数：主画布直接画（A/B 对照）与离屏预渲染共用同一份代码，
// 保证两种路径像素级等价；离屏结果按参数签名缓存后，每帧只需 1 次 drawImage 铺回。
// V76：静态皮肤层——结构 + **中性高光**（k=1、无偏移、中性色温）。
//   中性高光烘进缓存贴图，保证「无光源」场景与原版像素基线完全一致；
//   真实光源带来的**增量**由 paintGlassLight 每帧实时叠加，不进缓存、不量化。
//   缓存 key 不含任何光参数，永不被光变化击穿。
function paintGlassStatic(c, x, y, w, h, r, alpha, rgb, dim) {
  // ② 极淡冷色调和层：仅轻微压低背景对比，保持柔光玻璃的通透轻盈（非黑块）
  c.fillStyle = 'rgba(16,12,26,' + dim.toFixed(3) + ')';
  c.fillRect(x, y, w, h);
  // ③ 玻璃体：半透明暖中性，上浅下略深（底部收口偏暖，不再发冷）
  const body = c.createLinearGradient(0, y, 0, y + h);
  body.addColorStop(0, 'rgba(' + rgb + ',' + (alpha * 0.32).toFixed(3) + ')');
  body.addColorStop(0.5, 'rgba(' + rgb + ',' + (alpha * 0.48).toFixed(3) + ')');
  body.addColorStop(1, 'rgba(26,20,38,' + (alpha * 0.42).toFixed(3) + ')');
  c.fillStyle = body; c.fillRect(x, y, w, h);
  // ④ 中性顶部折射高光（基线）
  const th = Math.min(34, h * 0.5);
  const top = c.createLinearGradient(0, y, 0, y + th);
  top.addColorStop(0, 'rgba(255,246,226,.30)'); top.addColorStop(0.4, 'rgba(255,242,218,.08)');
  top.addColorStop(1, 'rgba(255,242,218,0)');
  c.fillStyle = top; c.fillRect(x, y, w, th);
  // ④b 中性柔光光斑（基线）
  const sx0 = x + w * 0.20, sy0 = y + Math.min(h * 0.22, 26);
  const spot = c.createRadialGradient(sx0, sy0, 1, sx0, sy0, Math.max(w, h) * 0.38);
  spot.addColorStop(0, 'rgba(255,246,226,.13)'); spot.addColorStop(0.55, 'rgba(255,242,218,.04)');
  spot.addColorStop(1, 'rgba(255,242,218,0)');
  c.fillStyle = spot; c.fillRect(x, y, w, h);
  // ⑤ 中性斜向液态光泽（基线）
  const sheen = c.createLinearGradient(x, y, x + w * 0.8, y + h);
  sheen.addColorStop(0, 'rgba(255,246,226,.10)'); sheen.addColorStop(0.34, 'rgba(255,255,255,.02)');
  sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
  c.fillStyle = sheen; c.fillRect(x, y, w, h);
  // ⑥ 四边内发光：用渐变模拟玻璃厚度与边缘折射，绝不使用 stroke 描边
  const eg = 9;
  const gL = c.createLinearGradient(x, y, x + eg, y);
  gL.addColorStop(0, 'rgba(255,246,226,.16)'); gL.addColorStop(1, 'rgba(255,246,226,0)');
  c.fillStyle = gL; c.fillRect(x, y, eg, h);
  const gR = c.createLinearGradient(x + w, y, x + w - eg, y);
  gR.addColorStop(0, 'rgba(190,205,235,.12)'); gR.addColorStop(1, 'rgba(190,205,235,0)');
  c.fillStyle = gR; c.fillRect(x + w - eg, y, eg, h);
  // ⑦ 底部内反射暗边（渐变收口，不是描边）
  const foot = c.createLinearGradient(0, y + h - 12, 0, y + h);
  foot.addColorStop(0, 'rgba(0,0,0,0)'); foot.addColorStop(1, 'rgba(0,0,0,.16)');
  c.fillStyle = foot; c.fillRect(x, y + h - 12, w, 12);
}

// V76：实时光层——只有「周围真实光源」才叠加的连续增量（不是贴图、不进缓存、不量化）：
//   level∈[0,1] → 亮度增量（正比于光强，无光则完全跳过 → 零开销）
//   warm∈[-1,1] → 中性/暖/冷连续插值（不再只有 3 个离散色温档）
//   dirX/dirY∈[-1,1] → 光斑中心连续朝光源滑动（不再只有 -1/0/1 三档）
// 远光源/无光面板 level≈0 直接 return，暗角面板性能零损失。
function paintGlassLight(c, x, y, w, h, L) {
  if (!L || L.level < 0.02) return;                 // 无真实光源 → 跳过，零额外绘制
  const lev = L.level, warm = L.warm;
  const dx = L.dirX, dy = L.dirY;
  const a = clamp(lev * 0.9, 0, 0.85);              // 连续增量透明度（加强到肉眼可辨）
  // 色温连续插值：暖→(255,214,150)，冷→(168,208,255)，中性→(255,246,226)
  const mix = (p, q, t) => Math.round(p + (q - p) * t);
  const wp = Math.max(0, warm), wn = Math.max(0, -warm);
  const cr = mix(mix(255, 255, wp), 168, wn), cg = mix(mix(246, 214, wp), 208, wn), cb = mix(mix(226, 150, wp), 255, wn);
  const col = cr + ',' + cg + ',' + cb;
  // ① 整片色温底：让暖/冷光环境真正改变玻璃整体色调（连续透明度，非贴图）
  c.fillStyle = 'rgba(' + col + ',' + (0.13 * a).toFixed(3) + ')'; c.fillRect(x, y, w, h);
  // ② 顶部受光：光从上方/侧面来时，顶缘增亮（连续强度）
  const th = Math.min(34, h * 0.5);
  const top = c.createLinearGradient(0, y, 0, y + th);
  top.addColorStop(0, 'rgba(' + col + ',' + (0.55 * a).toFixed(3) + ')');
  top.addColorStop(0.5, 'rgba(' + col + ',' + (0.18 * a).toFixed(3) + ')');
  top.addColorStop(1, 'rgba(' + col + ',0)');
  c.fillStyle = top; c.fillRect(x, y, w, th);
  // ③ 光斑：中心连续朝光源方向滑动，强度连续（随距离柔和衰减）
  const sx0 = x + w * (0.20 + dx * 0.32), sy0 = y + Math.min(h * 0.22, 26) + dy * Math.min(h * 0.18, 14);
  const sr = Math.max(w, h) * 0.46;
  const spot = c.createRadialGradient(sx0, sy0, 1, sx0, sy0, sr);
  spot.addColorStop(0, 'rgba(' + col + ',' + (0.46 * a).toFixed(3) + ')');
  spot.addColorStop(0.45, 'rgba(' + col + ',' + (0.14 * a).toFixed(3) + ')');
  spot.addColorStop(1, 'rgba(' + col + ',0)');
  c.fillStyle = spot; c.fillRect(x, y, w, h);
}

const SKIN_PAD = 2;   // 离屏画布四周余量（设备像素 ×RS），防圆角抗锯齿被裁
function glassSkin(x, y, w, h, r, alpha, rgb, dim) {
  const key = [x, y, w, h, r, alpha, rgb, dim].join('|');
  let e = GLASS.skin.get(key);
  if (e) { GLASS.skinHits++; return e; }
  if (GLASS.skin.size > 96) GLASS.skin.clear();
  const cv = document.createElement('canvas');
  cv.width = Math.ceil((w + SKIN_PAD * 2) * RS);
  cv.height = Math.ceil((h + SKIN_PAD * 2) * RS);
  const c = cv.getContext('2d');
  // 把主画布的绝对逻辑坐标平移到离屏画布内，保持与主画布同一 CTM（×RS）
  c.setTransform(RS, 0, 0, RS, (SKIN_PAD - x) * RS, (SKIN_PAD - y) * RS);
  c.save();
  roundRect(x, y, w, h, r, c); c.clip();
  paintGlassStatic(c, x, y, w, h, r, alpha, rgb, dim);
  c.restore();
  // lw/lh 由画布实际像素反算，铺回时缩放比恒为 1，NEAREST 下也无损
  e = { cv, lw: cv.width / RS, lh: cv.height / RS };
  GLASS.skin.set(key, e);
  GLASS.skinMisses++;
  return e;
}

// V28 合成玻璃层：磨砂底 + 静态皮肤一次性烘焙进一张缓存离屏图。
//   稳态每控件从「磨砂插值放大铺回 + 皮肤铺回 + 主画布 clip」三步
//   降为「1 次 1:1 drawImage」；磨砂条目刷新（每 FROST_TTL 帧）时才重烘焙一次。
//   圆角裁剪在离屏图内完成，主画布不再需要 clip / save / restore。
function glassComposite(x, y, w, h, blur, frost, alpha, rgb, dim, r) {
  const fro = frostedGet(x, y, w, h, blur, frost, GLASS.snap);
  if (!fro) return null;
  // V76：合成图只烘焙「磨砂底 + 中性皮肤」，与光无关；真实光增量每帧实时叠加，不进 key。
  const key = x + '|' + y + '|' + w + '|' + h + '|' + blur + '|' + frost +
              '#' + r + '|' + alpha + '|' + rgb + '|' + dim;
  let e = GLASS.comp.get(key);
  if (e && e.froFrame === fro.frame) return e;      // 磨砂未刷新 → 直接复用合成图
  if (GLASS.comp.size > 64) GLASS.comp.clear();
  if (!e) {
    const cv = document.createElement('canvas');
    cv.width = Math.ceil((w + SKIN_PAD * 2) * RS);
    cv.height = Math.ceil((h + SKIN_PAD * 2) * RS);
    e = { cv: cv, c: cv.getContext('2d'), lw: cv.width / RS, lh: cv.height / RS };
    GLASS.comp.set(key, e);
  }
  const c = e.c;
  // 与 glassSkin 相同的布局：SKIN_PAD 余量 + 主画布绝对逻辑坐标（×RS）
  c.setTransform(RS, 0, 0, RS, (SKIN_PAD - x) * RS, (SKIN_PAD - y) * RS);
  c.clearRect(x - SKIN_PAD, y - SKIN_PAD, w + SKIN_PAD * 2, h + SKIN_PAD * 2);
  c.save();
  roundRect(x, y, w, h, r, c); c.clip();
  // ① 磨砂底：与 frostedScene 铺回完全同参（平滑放大 + GLASS_FROST_A0+A1·frost 透明度）
  c.imageSmoothingEnabled = true;
  c.globalAlpha = GLASS_FROST_A0 + GLASS_FROST_A1 * clamp(frost, 0, 1);
  c.drawImage(fro.cv, 0, 0, fro.sw, fro.sh, x, y, w, h);
  c.globalAlpha = 1;
  // ② 中性皮肤：直接复用 glassSkin 的离屏图（同布局 1:1 拷贝，无损）
  const skin = glassSkin(x, y, w, h, r, alpha, rgb, dim);
  c.drawImage(skin.cv, x - SKIN_PAD, y - SKIN_PAD, skin.lw, skin.lh);
  c.restore();
  e.froFrame = fro.frame;
  return e;
}

function glassPanel(x, y, w, h, opt = {}) {
  const r = Math.max(0, Math.min(opt.r ?? 12, w / 2, h / 2));
  // V64：所有液态玻璃统一提透——body 色 alpha 与暗化 dim 同乘全局系数，覆盖默认值与显式传入值
  const alpha = (opt.alpha ?? 0.46) * GLASS_TRANS, blur = opt.blur ?? 7;
  const t = opt.tint || [16, 12, 24], rgb = t.join(',');
  const dim = Math.min(0.14, (opt.dim ?? 0.24) * 0.22) * GLASS_TRANS;
  if (!opt.live && (opt.frost ?? 0) > 0) GLASS.needSnap = true;   // 本帧用到干净底图，下一帧才需要重新快照
  // V76：真实光源场对本矩形的连续响应（O(光源数) 标量运算，零 getImageData / 零 drawImage）
  const light = glassLight(x, y, w, h);
  // V28：合成玻璃层——只对 frost≥0.98 的非 live 玻璃（即大面板）启用：
  //   此时磨砂底 alpha=1 完全不透明，「先混合磨砂再叠皮肤」与「烘焙后一次铺回」
  //   数学严格等价（实测 compDiff 像素差 0）；frost<1 的半透明磨砂合成顺序不等价，仍走原路径。
  if (GLASS.compOn && VIS_CACHE_ON && !opt.live && (opt.frost ?? 0) >= 0.98) {
    const e = glassComposite(x, y, w, h, blur, opt.frost ?? 0, alpha, rgb, dim, r);
    if (e) {
      ctx.drawImage(e.cv, x - SKIN_PAD, y - SKIN_PAD, e.lw, e.lh);
      // V76：实时光增量叠加在圆角内（合成图自身已 clip，但光斑可能越界 → 主画布再 clip）
      ctx.save(); roundRect(x, y, w, h, r); ctx.clip();
      paintGlassLight(ctx, x, y, w, h, light);
      ctx.restore();
      return;
    }
  }
  ctx.save();
  roundRect(x, y, w, h, r); ctx.clip();
  // ① 磨砂场景底：把「不含 UI」的干净底图做稳定模糊后铺满。
  //    盖上去的是「模糊的场景画面」（有砖墙色块与明暗），不是黑块 → 保持透明质感；
  //    同时把面板底下已绘制的其它 UI 文字盖住，正文因此清爽可读。
  frostedScene(x, y, w, h, blur, opt.frost ?? 0, opt.live ? canvas : GLASS.snap);
  // ②～⑦ 中性静态层：命中缓存时每帧只做 1 次 drawImage（V74 外晕已移除、无 shadowBlur）
  if (GLASS.skinOn) {
    const skin = glassSkin(x, y, w, h, r, alpha, rgb, dim);
    ctx.drawImage(skin.cv, x - SKIN_PAD, y - SKIN_PAD, skin.lw, skin.lh);
  } else {
    paintGlassStatic(ctx, x, y, w, h, r, alpha, rgb, dim);   // A/B 对照：与优化前完全同一路径
  }
  // V76：真实光源的连续增量（无光时零开销）
  paintGlassLight(ctx, x, y, w, h, light);
  ctx.restore();
}
// V43：合并结果复用 scratch 对象——glass() 每帧高频调用（HUD/槽位/面板约 30 次），
//   原先每次 Object.assign 新建对象。LAYER 各层均含全部 7 个键，base 先整体覆盖、
//   extra 再局部覆盖，等价于新建合并对象；glassPanel 同步只读消费、不保留引用，安全。
const _glassOpt = {};
function glass(x, y, w, h, layer = 'hud', extra) {
  if (G._collectRects) G._rects.push({ x, y, w, h, t: 'glass', layer });
  const base = LAYER[layer] || LAYER.hud;
  glassPanel(x, y, w, h, extra ? Object.assign(_glassOpt, base, extra) : base);
}
function glassScrim(alpha = 0.78) {
  // 全屏暗幕：径向轻压，仅让玻璃面板浮起来；不再把画面压成全黑
  // V18：乘上浮层入场进度，面板打开时暗幕同步渐强，形成连续淡入
  const a = Math.min(0.52, alpha * 0.58) * MODAL_T;
  if (VIS_CACHE_ON) {
    // V22：比例恒定的暗幕只预渲染一次，逐帧用 globalAlpha 表现浮层渐强
    if (!VCACHE.scrim) VCACHE.scrim = gradientPlate('scrim', W, H, (c2, lw, lh) => {
      const g = c2.createRadialGradient(W / 2, H / 2, 100, W / 2, H / 2, 470);
      g.addColorStop(0, 'rgba(6,4,14,.62)'); g.addColorStop(1, 'rgba(6,4,14,1)');
      c2.fillStyle = g; c2.fillRect(0, 0, lw, lh);
    });
    ctx.globalAlpha = a;
    blitPlate(VCACHE.scrim, 0, 0, W, H);
    ctx.globalAlpha = 1;
  } else {
    const g = ctx.createRadialGradient(W / 2, H / 2, 100, W / 2, H / 2, 470);
    g.addColorStop(0, 'rgba(6,4,14,' + (a * 0.62).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(6,4,14,' + a.toFixed(3) + ')');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
}
function softText(text, x, y, color, blur = 9) {
  // 去掉硬描边，用柔和暗投影保证暗背景上的可读性
  ctx.save(); ctx.shadowColor = 'rgba(3,2,7,.96)'; ctx.shadowBlur = blur;
  ctx.fillStyle = color; ctx.fillText(text, x, y); ctx.restore();
}
// 按最大宽度自适应字号：从 fs 起每步缩 0.5，直到放得下或到 min。统一各处的字体收缩逻辑。
function fitFont(text, maxW, fs, min) {
  ctx.font = 'bold ' + fs + 'px ' + FONT;
  while (ctx.measureText(text).width > maxW && fs > min) {
    fs -= 0.5; ctx.font = 'bold ' + fs + 'px ' + FONT;
  }
}
// V33：字符宽度缓存。原实现对每个字符 measureText(line+ch)，单行 O(n²) 次测量；
//   改为缓存单字符宽度后按累加宽度换行，measureText 降为每字符至多一次。
const CHAR_W = new Map();
function charW(ch) {
  const key = ctx.font + '|' + ch;   // 字体纳入 key，避免不同字号/字体串用宽度
  let w = CHAR_W.get(key);
  if (w === undefined) {
    if (CHAR_W.size > 4096) CHAR_W.clear();   // V43：缓存上限保护，避免长局无界增长
    w = ctx.measureText(ch).width; CHAR_W.set(key, w);
  }
  return w;
}
function wrapText(text, x, y, maxW, lineH) {
  let line = '', w = 0, yy = y;
  for (const ch of String(text)) {
    const cw = charW(ch);
    if (w + cw > maxW && line) {
      ctx.fillText(line, x, yy); line = ch; w = cw; yy += lineH;
    } else { line += ch; w += cw; }
  }
  if (line) ctx.fillText(line, x, yy);
  return yy + lineH;
}

// ───────────────────── 1. 双语 ─────────────────────
let LANG = 'zh';
const I18N = {
  zh: {
    title: '回声地牢', loading: '正在点亮封灯…',
    hero: '无名者', foe: '旧王残影', watcher: '守灯人残影', smith: '铁匠', lampgirl: '灯女',
    guard2: '守卫', recorder: '记录官',
    introCh: '地牢 · 底层', introSkip: '点击跳过', introNext: '按任意键继续', langBtn: '中 / EN',
    coverTag: '灯灭以后，只剩回声。', coverStart: '点击开始', coverKey: '或按 Enter',
    // 主线目标
    goal: '点亮封灯：灯芯 {0}/3', goalSub: '向上。找到层主。',
    floorLabel: '第 {0} 层', roomLabel: '房间 {0}/{1}',
    level: '等级 {0}', weapon: '武器：{0}', fist: '短剑', mat: '材料', exp: '经验',
    // 场景
    selectTitle: '回 声 地 牢', selectSub: '10 层 · 穿过通道向上攀爬',
    selectHint: '已解锁 {0}/10 层 · 点击已解锁的层进入',
    bestLine: '最高层 {0} · 支线 {1}/3 · 已完成 {2} 局',
    floorInfo: '第 {0} 层 · {1}', bossMark: '层主', sealed: '封灯', locked: '未解锁',
    floorUnlocked: '第 {0} 层已解锁', floorLockedHint: '先通关前面的层',
    invTitle: '背包', invGetWeapon: '获得武器：{0}', invGetMat: '获得材料 ×{0}',
    goalTop: '灯芯 {0}/3',
    // 房间 / 选门
    doorsTitle: '第 {0} 层 · 选择通道', doorsSub: '通道后未知 · 进入后才揭晓',
    doorBattle: '战斗房', doorElite: '精英房', doorBoss: '层主房', doorReward: '奖励房',
    doorShop: '交易房', doorStory: '剧情房', doorSafe: '安全房', doorTrap: '奖励房',
    doorEnd: '封灯房', doorHint: '点选通道进入 · 按 1—5 选择',
    // V22：门上不再预告房间类型，进入门后才提示
    doorUnknown: '未知', roomEnter: '你进入了 · {0}',
    chestHint: '攻击宝箱开启', chestOpen: '宝箱开启', chestDone: '宝箱已开 · 可离开',
    hubTitle: '第 {0} 层 · 通道之间', hubSub: '前方数道通道 · 点选其一进入',
    hubHint: 'A / D 或滑动移动 · 空格跳跃 · 1 / 2 / 3 直选',
    hubEnter: '按 Enter 或点击通道进入',
    hubExit: '退出本层', hubExitHint: '返回层图 · 本层重新编排',
    gateIn: '← 通道', gateOut: '通道 →', gateSealed: '通道',
    safeNothing: '这里无事发生 · 自由走动',
    roomQuit: '退出房间', roomQuitHint: '返回通道，本房间不计入',
    roomClearFree: '房间已清空 · 走到任意通道离开（可自由活动）',
    preview: '预览', monsterList: '怪物', drop: '预计掉落', levelWord: '等级',
    exitDoor: '重选通道', exitDoorHint: '不扣血、不扣经验',
    // 房间面板
    rewardTitle: '奖励房', rewardSub: '领取本房收获', take: '领取', takeDouble: '观看视频：经验 ×2',
    // V44：奖励房三选一道具（走上平台领取 / 中间平台上方看视频全拿）
    rwTitle: '三选一道具', rwSub: '走上平台领取 · 只能选一件',
    rwConfirm: '确定领取「{0}」？', rwYes: '领取', rwNo: '再想想',
    rwTakeAll: '观看视频：三件全拿', rwChosen: '已领取 · 可离开',
    rwGot: '获得 {0}', rwStepUp: '走上平台查看道具',
    shopTitle: '交易房', shopSub: '以物易物 · 商人一定拿得出需求', need: '需求', goods: '商品',
    refresh: '观看视频：刷新需求', exchange: '交换', noMat: '材料不足', sold: '已交换',
    // V23：交易房 / 商人 / 悬停台词
    merchantName: '游商', merchantHint: '走近商人 · 点击交谈', merchantNear: '点击商人交谈',
    tradeTitle: '交易 · 游商', tradeSub: '点选预览 · 按购买键成交',
    tradeClose: '收摊（关闭）', tradeNeed: '每件需要', tradeFree: '本轮免费', tradeBought: '成交',
    shopLeave: '离开房间', lineIdle: '看看？不买也行，别摸坏。',
    lineWeapon: '这把能走两层，别砍自己人。',
    lineSeal: '刻在骨头上，比石墙牢。',
    lineExp: '回声也卖？这儿什么都有价。',
    lineSold: '卖掉啦，别后悔。', lineDeal: '成交，下回再来。',
    storyTitle: '剧情房', storySub: '靠近触发 · 每段 2—3 句',
    collect: '跳上平台拾取', collectN: '{0} {1}/3', deliver: '交付', deliverNeed: '还需 {0} 枚',
    freeTwo: '选择一项奖励（免费）', rewardedAll: '观看视频：两项都拿', rewardedExtra: '观看视频：额外获得另一项',
    sideForge: '熔炉的钥匙', sideOil: '盲灯的油', sideRoster: '守卫的名单',
    sideForgeDesc: '塔不是石头。塔是机器。', sideOilDesc: '灯灭了。帮我找油。',
    sideRosterDesc: '我只想知道谁还活着。',
    optForgeA: '普攻 +1', optForgeB: '普防减伤 +10%',
    optOilA: '点亮灯：冷却 -15%', optOilB: '带走油：显示隐藏平台',
    optRosterA: '交给守卫：普防 +20%', optRosterB: '交给记录官：随机刻印',
    leave: '离开房间', continueBtn: '继续',
    // 层结算 / 天赋 / 刻印
    settleTitle: '第 {0} 层 结算', settleSub: '3 选 1 · 经验购买 / 免费锁定',
    talent: '天赋', seal: '技能刻印', price: '{0} 经验', bought: '已购买', cannotBuy: '经验不足',
    lockBtn: '免费锁定', lockedTag: '已锁定', lockLeft: '本局可锁定 {0} 次',
    sealTitle: '技能刻印 3 选 1', sealSub: '新刻印装槽 3 · 重复合成升 1 级（Lv3 封顶）',
    sealLv: 'Lv{0}', sealBag: '备选库：{0}',
    nextFloor: '向上，进入第 {0} 层',
    // 战斗提示
    attack: '攻击', attackKey: 'J / 点击', jump: '跳跃', jumpKey: '空格 / W',
    slide: '滑动移动', skill: '技能', defense: '防御', shield: '护盾',
    immune: '完全免疫', block: '格挡', absolute: '绝对防御！', echo: '回声',
    bossDown: '层主已伏诛！', kill: '+击破', fallDmg: '跌落 -1',
    wickGet: '获得灯芯 {0}/3', crackHint: '护符裂纹，暗光一闪', whisper: '还给我。',
    lowHp: '低语', rewardedLeft: '激励 {0}/3',
    // 暂停 / 死亡 / 结局
    paused: '已暂停', pausedHint: '按 P / Esc / Enter 或点击继续',
    whisperSetting: '旧王低语：开', whisperOff: '旧王低语：关',
    gameover: '不 慎 倒 下', deathFirst: '灯灭了，石阶还湿着；塔会重组，记忆留下', deathLater: '又倒在这里，塔照旧重组；你却记得更多',
    goStats: '抵达第 {0} 层 · 等级 {1} · 灯芯 {2}/3', goStats2: '击破 {0} · 最高层 {1}',
    memoryKeep: '支线标记、图鉴与最高层永久保留',
    retry: '按 Enter 或点击任意处重组', backHint: '按 B 返回层选',
    memorySolid: '观看视频：记忆固化', memorySolidDesc: '带 1 件关键物进下一局', retryBtn: '立即重组（放弃奖励）',
    endingTitle: '封 灯', endingLine: '封灯亮起，地牢崩塌，你走了出去。',
    endingEgg: '支线已集齐 · 最后一句选择', optLeave: '离开', optStay: '留下守灯',
    endingStay: '你留下来守灯。塔记得你。',
    finalBoss: '你每次死亡，都是我放你回来。',
    insertWick: '插入三枚灯芯',
    // 教学 / 护符
    amuletTip: '绝对防御：无敌 1 秒。冷却 8 秒。', tutorial: '教学：普攻、普防、跳跃、技能刻印',
    gotPerk: '获得：{0}', gotSeal: '刻印：{0}', gotWeapon: '武器：{0}',
    crit: '暴击 ', fallOnly: '高处落下仅损失 1 点生命',
    // V8：设置 / 图鉴 / 对话框 / 通道
    settings: '设置', sfx: '音效', on: '开', off: '关', close: '关闭',
    continueRun: '继续上一局', saveNone: '暂无存档', resumedRun: '已回到存档 · 第 {0} 层',
    mechHint: '机制提示', replayHints: '重看一遍', privacy: '隐私政策',
    codexTitle: '图鉴', codexWeapon: '武器', codexMaterial: '材料',
    codexOwn: '已获得', codexRecipe: '配方', codexEquip: '装备', codexEquipped: '已装备',
    codexDmg: '伤害', codexSpd: '攻速', codexRange: '范围', codexCost: '代价',
    codexPrev: '上一页', codexNext: '下一页', codexBack: '关闭 (Esc)',
    codexHave: '持有 {0}', codexNeed: '需要', codexEmpty: '暂无条目',
    codexPick: '拾取', codexCats: '分类', codexInfo: '点选条目预览 · 按装备键穿戴',
    hubKeyHint: '按 1—5 或点选通道进入 · B 返回层选',
    hubTouchHint: '点选通道进入 · 右上角齿轮返回层选',
    hubNoMove: '通道之间 · 无法移动',
    dlgNext: '点击继续 ▸', dlgHero: '无名者',
    idleTag: '待机',
    settingPack: '图鉴', settingLang: '语言', settingHint: 'Esc 关闭',
    // V19：背包 / 图鉴拆成两个独立界面，各自独立文案
    bagTitle: '背包', bagSub: '已持有的物品', bagEquipped: '当前装备',
    bagMats: '材料', bagLog: '最近获得', bagEmpty: '暂无',
    bagOwn: '拥有武器 {0} 件', bagStat: '已获得 {0} 件武器 · {1} 种材料',
    bagToCodex: '查看图鉴 ▸', codexToBag: '◂ 返回背包', bagHint: '仅显示已持有',
    // V48：第一层新手教学
    tutTag: '新手教学',
    tutEnter: '点选一道通道 · 或按 1—5 进入',
    tutMove: 'A / D 或摇杆移动 · 空格跳跃', tutMoveT: '左侧摇杆移动 · 右侧按钮跳跃',
    tutAtk: 'J 或点右下刀锋 · 攻击敌人', tutAtkT: '点右下刀锋 · 攻击敌人',
    tutGuard: 'K 普防挡前摇 · L 绝对防御',
    tutSkill: 'Q / E / R 释放刻印技能',
    tutClear: '清空敌人 · 走到通道离开',
    tutReward: '走上平台 · 三选一道具',
    tutDone: '教程完成 · 通关本层进入第 2 层',
  },
  en: {
    title: 'Echo Dungeon', loading: 'Lighting the Seal-Lamp…',
    hero: 'Nameless', foe: 'Old King', watcher: 'Lampkeeper', smith: 'Smith', lampgirl: 'Lamp Maiden',
    guard2: 'Guard', recorder: 'Recorder',
    introCh: 'Dungeon · Bottom', introSkip: 'Tap to skip', introNext: 'Press any key', langBtn: 'EN / 中',
    coverTag: 'After the lamp, only echoes.', coverStart: 'CLICK TO START', coverKey: 'or press Enter',
    goal: 'Light the Lamp: Wicks {0}/3', goalSub: 'Upward. Find the Wardens.',
    floorLabel: 'Floor {0}', roomLabel: 'Room {0}/{1}',
    level: 'Lv {0}', weapon: 'Arm: {0}', fist: 'Sword', mat: 'MAT', exp: 'EXP',
    selectTitle: 'ECHO DUNGEON', selectSub: '10 floors · climb through the passages',
    selectHint: '{0}/10 unlocked · tap a lit floor',
    bestLine: 'Best F{0} · Sides {1}/3 · Runs {2}',
    floorInfo: 'F{0} · {1}', bossMark: 'Warden', sealed: 'Lamp', locked: 'Locked',
    floorUnlocked: 'Floor {0} unlocked', floorLockedHint: 'Clear earlier floors first',
    invTitle: 'PACK', invGetWeapon: 'Got {0}', invGetMat: 'Material x{0}',
    goalTop: 'Wicks {0}/3',
    doorsTitle: 'Floor {0} · Choose a Passage', doorsSub: 'Unknown ahead · revealed on entry',
    doorBattle: 'Battle', doorElite: 'Elite', doorBoss: 'Warden', doorReward: 'Reward',
    doorShop: 'Trade', doorStory: 'Story', doorSafe: 'Safe Room', doorTrap: 'Reward',
    doorEnd: 'Seal-Lamp', doorHint: 'Tap a passage · press 1—5',
    doorUnknown: 'Unknown', roomEnter: 'You enter · {0}',
    chestHint: 'Strike the chest', chestOpen: 'Chest opened', chestDone: 'Loot taken · leave now',
    hubTitle: 'Floor {0} · The Passage', hubSub: 'Several passages ahead · tap one to enter',
    hubHint: 'A / D or slide · Space to jump · press 1 / 2 / 3',
    hubEnter: 'Press Enter or tap a gate',
    hubExit: 'Leave Floor', hubExitHint: 'Back to the map · floor resets',
    gateIn: '← PASSAGE', gateOut: 'PASSAGE →', gateSealed: 'PASSAGE',
    safeNothing: 'Nothing happens here · walk around freely',
    roomQuit: 'QUIT ROOM', roomQuitHint: 'Back to the passage',
    roomClearFree: 'Room cleared · leave through either passage (move freely)',
    preview: 'Preview', monsterList: 'Foes', drop: 'Drops', levelWord: 'Lv',
    exitDoor: 'Reroll passage', exitDoorHint: 'No HP or EXP loss',
    rewardTitle: 'Reward Room', rewardSub: 'Take your loot', take: 'Take', takeDouble: 'Video: EXP x2',
    // V44: reward room pick-1-of-3 (step onto a platform / video to take all)
    rwTitle: 'Pick 1 of 3', rwSub: 'Step onto a platform · choose only one',
    rwConfirm: 'Take "{0}"?', rwYes: 'Take it', rwNo: 'Not yet',
    rwTakeAll: 'Video: Take all 3', rwChosen: 'Taken · you may leave',
    rwGot: 'Got {0}', rwStepUp: 'Step onto a platform to view',
    shopTitle: 'Trade Room', shopSub: 'Barter · the need is always payable', need: 'Need', goods: 'Goods',
    refresh: 'Video: Reroll Need', exchange: 'Trade', noMat: 'Not enough', sold: 'Traded',
    merchantName: 'Peddler', merchantHint: 'Walk up to the peddler · tap to talk',
    merchantNear: 'Tap the peddler to trade',
    tradeTitle: 'Trade · The Peddler', tradeSub: 'Tap to preview · press Buy to trade',
    tradeClose: 'Close stall', tradeNeed: 'Each costs', tradeFree: 'Free this time',
    shopLeave: 'Leave Room', lineIdle: 'Look, but do not break.',
    lineWeapon: 'Good steel for two floors.',
    lineSeal: 'Carved in bone, not stone.',
    lineExp: 'Echoes? All has a price.',
    lineSold: 'Sold. No regrets.', lineDeal: 'A deal. Come back soon.',
    storyTitle: 'Story Room', storySub: 'Approach to trigger · 2-3 short lines',
    collect: 'Jump up to collect', collectN: '{0} {1}/3', deliver: 'Deliver', deliverNeed: 'Need {0} more',
    freeTwo: 'Pick one reward (free)', rewardedAll: 'Video: Take both', rewardedExtra: 'Video: Take the other too',
    sideForge: 'The Furnace Key', sideOil: 'Oil for the Blind Lamp', sideRoster: 'The Guard Roster',
    sideForgeDesc: 'The tower is not stone. It is a machine.', sideOilDesc: 'The lamp died. Find me oil.',
    sideRosterDesc: 'I only want to know who is alive.',
    optForgeA: 'Attack +1', optForgeB: 'Guard +10%',
    optOilA: 'Light it: CD -15%', optOilB: 'Keep oil: show hidden platforms',
    optRosterA: 'To Guard: Guard +20%', optRosterB: 'To Recorder: random Seal',
    leave: 'Leave Room', continueBtn: 'Continue',
    settleTitle: 'Floor {0} Settled', settleSub: '3-pick-1 · buy with EXP / lock 1 free',
    talent: 'TALENT', seal: 'SEAL', price: '{0} EXP', bought: 'BOUGHT', cannotBuy: 'Not enough EXP',
    lockBtn: 'Lock (free)', lockedTag: 'LOCKED', lockLeft: '{0} locks left',
    sealTitle: 'Seals 3-pick-1', sealSub: 'New seal fills slot 3 · duplicates level up (Lv3 cap)',
    sealLv: 'Lv{0}', sealBag: 'Bag: {0}',
    nextFloor: 'Climb to Floor {0}',
    attack: 'ATK', attackKey: 'J / tap', jump: 'JUMP', jumpKey: 'Space / W',
    slide: 'SLIDE', skill: 'SKILL', defense: 'GUARD', shield: 'Shield',
    immune: 'IMMUNE', block: 'Block', absolute: 'AEGIS!', echo: 'Echo',
    bossDown: 'WARDEN DOWN!', kill: '+KILL', fallDmg: 'Fall -1',
    wickGet: 'Wick {0}/3', crackHint: 'Amulet cracks, dim flash', whisper: 'Give it back.',
    lowHp: 'Whisper', rewardedLeft: 'Video {0}/3',
    paused: 'PAUSED', pausedHint: 'Press P / Esc / Enter or tap to resume',
    whisperSetting: 'Whispers: ON', whisperOff: 'Whispers: OFF',
    gameover: 'FALLEN BY CHANCE', deathFirst: 'The lamp went out — the steps are still wet; the tower reforms, memory stays',
    deathLater: 'You fell here again — the tower reforms as always, yet you remember more',
    goStats: 'Floor {0} · Lv {1} · Wicks {2}/3', goStats2: 'Kills {0} · Best F{1}',
    memoryKeep: 'Side marks, codex and best floor persist',
    retry: 'Press Enter or tap to reform', backHint: 'Press B for floor map',
    memorySolid: 'Video: Fix a Memory', memorySolidDesc: 'Carry 1 key item into next run', retryBtn: 'Reform now (skip reward)',
    endingTitle: 'THE SEAL-LAMP', endingLine: 'The lamp lights, the dungeon falls, you walk out.',
    endingEgg: 'All sides done · one last line', optLeave: 'Leave', optStay: 'Stay and keep the lamp',
    endingStay: 'You stay to keep the lamp. The tower remembers you.',
    finalBoss: 'Every death of yours was me sending you back.',
    insertWick: 'Insert three wicks',
    amuletTip: 'Aegis: 1s immune. 8s cooldown.', tutorial: 'Learn: attack, guard, jump, seals',
    gotPerk: 'Gained: {0}', gotSeal: 'Seal: {0}', gotWeapon: 'Arm: {0}',
    crit: 'CRIT ', fallOnly: 'A high fall costs only 1 HP',
    // V8
    settings: 'Settings', sfx: 'Sound', on: 'On', off: 'Off', close: 'Close',
    continueRun: 'Continue last run', saveNone: 'No saved run', resumedRun: 'Back to save · Floor {0}',
    mechHint: 'Mech hints', replayHints: 'Replay hints', privacy: 'Privacy Policy',
    codexTitle: 'Codex', codexWeapon: 'Weapons', codexMaterial: 'Materials',
    codexOwn: 'Owned', codexRecipe: 'Recipe', codexEquip: 'Equip', codexEquipped: 'Equipped',
    codexDmg: 'DMG', codexSpd: 'SPD', codexRange: 'RNG', codexCost: 'Cost',
    codexPrev: 'Prev', codexNext: 'Next', codexBack: 'Close (Esc)',
    codexHave: 'Have {0}', codexNeed: 'Need', codexEmpty: 'No entries',
    codexPick: 'Pick up', codexCats: 'Category', codexInfo: 'Tap to preview · use Equip to wear',
    hubKeyHint: 'Press 1—5 or tap a passage · B back to map',
    hubTouchHint: 'Tap a passage · gear (top-right) to go back',
    hubNoMove: 'Between gates · no moving',
    dlgNext: 'Tap to continue ▸', dlgHero: 'Nameless',
    idleTag: 'Idle',
    settingPack: 'Codex', settingLang: 'Language', settingHint: 'Esc to close',
    // V19: Backpack / Codex are two separate screens
    bagTitle: 'Backpack', bagSub: 'Your inventory', bagEquipped: 'Equipped',
    bagMats: 'Materials', bagLog: 'Recent', bagEmpty: 'Empty',
    bagOwn: '{0} weapons owned', bagStat: '{0} weapons · {1} materials',
    bagToCodex: 'Open Codex ▸', codexToBag: '◂ Backpack', bagHint: 'Owned only',
    // V48: Floor 1 beginner tutorial
    tutTag: 'TUTORIAL',
    tutEnter: 'Tap a passage · or press 1—5 to enter',
    tutMove: 'A / D or stick to move · Space to jump', tutMoveT: 'Left stick to move · right button to jump',
    tutAtk: 'J or tap the blade · attack the foe', tutAtkT: 'Tap the blade · attack the foe',
    tutGuard: 'K to guard the windup · L for Aegis',
    tutSkill: 'Q / E / R to cast seal skills',
    tutClear: 'Clear the foes · leave through the passage',
    tutReward: 'Step onto a platform · pick 1 of 3',
    tutDone: 'Tutorial done · clear the floor for Floor 2',
  },
};
// V33：翻译模板缓存。带参词条（含 {0}/{1}）首次按语种把模板切成片段数组，
//   之后 tr(key,a,b) 只做 join，省掉每帧的 split+join 双数组分配；无参直接返回原串。
const TR_TPL = new Map();
function tr(key, ...args) {
  const v = (I18N[LANG] && I18N[LANG][key]) || I18N.zh[key] || key;
  if (!args.length) return v;                 // 无参：零分配快速路径（占调用多数）
  const ck = LANG + '|' + key;
  let parts = TR_TPL.get(ck);
  if (!parts || parts.src !== v) {
    parts = { src: v, seg: v.split(/\{\d+\}/) };
    TR_TPL.set(ck, parts);
  }
  let out = parts.seg[0];
  for (let i = 0; i < args.length && i + 1 < parts.seg.length; i++) {
    out += String(args[i]) + parts.seg[i + 1];
  }
  return out;
}
// 数据表自带 name/nameEn/desc/descEn，统一取词
const T = (o, f = 'name') => LANG === 'en' ? (o[f + 'En'] || o[f]) : o[f];

// ───────────────────── 2. 定稿数值表（玩法.docx 表 27） ─────────────────────
const BAL = {
  MAX_FLOOR: 10, HP: 100, BASE_ATK: 6,
  ABS_DUR: 1.0, ABS_CD: 8, ABS_HEAL: 10, ABS_CD_MIN: 4,
  GUARD_DUR: 1.5, GUARD_REDUCE: 0.60, GUARD_CD: 3,
  TELE_DUR: 0.5, TELE_BLOCK_DIST: 120,          // 攻击前摇时长 / 前摇内防御抵挡距离
  ECHO_CD: 6, ECHO_DMG: 8,
  EXP_BASE: 100, EXP_GROW: 1.35,
  PRICES: [60, 100, 160], LOCK_MAX: 2,
  WHISPER_MAX: 2, LOW_HP: 0.30, REWARD_MAX: 3,
  BOSS_FLOORS: [3, 6, 9], WICK_MAX: 3, LINE_MAX: 14,
  ROOM_BUDGET: f => f <= 2 ? 3 : f <= 6 ? 4 : 5,
};
// V56：敌人 AI 参数集中化（寻路 / 攻击），便于统一调参，不改变 BAL 里的玩法数值
const AI = {
  AGGRO: 260,            // 感知范围：进入后主动追击，之前只在小范围缓慢踱步
  IDLE_WANDER: 10,       // 未感知时的踱步幅度
  HOVER_ABOVE: 30,       // 飞行怪悬停在玩家头顶的高度（落在 dy<52 攻击带内）
  HOVER_LERP: 3.2,       // 飞行怪追高度的平滑速率
  HOP_V: -350,           // V70：随重力同比放大（原 -300@1100），跳高保持 ≈41px，够到第一层平台
  HOP_CD: 1.6,           // 上平台跳跃冷却
  HOP_DY: 26,            // 玩家高于敌人多少才触发上跳
  KITE_NEAR: 66,         // 远程怪过近后退阈值
  PHASE_SPREAD: 0.35,    // 错峰：个体移速扰动 ±比例
  STRAFE: 0.35,          // 近身时的侧向游走幅度
  MISS_TOL: 18,          // 出招命中校验的距离容差（range + 此值）
  MISS_TOL_Y: 60,        // 出招命中校验的高度容差
};
// V79：定稿表 1.35^n 在 6 级后指数发散（10 级需求 ≈1530，而一层总经验约 120—200），
//  后期升级几乎停滞。改为分段：1—5 级保持定稿手感，6 级起收敛到 1.22。
//  回退定稿值：把函数体改回 Math.ceil(BAL.EXP_BASE * Math.pow(BAL.EXP_GROW, n - 1) / 10) * 10。
const expNeed = n => {
  const base = n <= 5
    ? BAL.EXP_BASE * Math.pow(BAL.EXP_GROW, n - 1)
    : BAL.EXP_BASE * Math.pow(BAL.EXP_GROW, 4) * Math.pow(1.22, n - 5);
  return Math.ceil(base / 10) * 10;
};

// 表 13 / 14：武器与同名合成倍率
// ═══ V8 数据表：《武器.docx》60 把 / 《材料.docx》96 种（原文结构化，不改战斗数值）═══
const MATERIAL_CATALOG = [
  { en: "Metals & Ores", name: "金属/矿物", items: [["m0_0","锈铁锭"], ["m0_1","黑铁锭"], ["m0_2","墓银锭"], ["m0_3","冷钢锭"], ["m0_4","骨钢锭"], ["m0_5","深渊铁"], ["m0_6","血铜锭"], ["m0_7","幽蓝晶"], ["m0_8","霜晶"], ["m0_9","火晶"], ["m0_10","暗影石"], ["m0_11","墓石"], ["m0_12","墓碑碎片"], ["m0_13","棺木屑"]] },
  { en: "Bone, Hide & Cloth", name: "骨/皮/布", items: [["m1_0","枯骨"], ["m1_1","兽骨"], ["m1_2","骨牙"], ["m1_3","脊椎节"], ["m1_4","头骨片"], ["m1_5","肋骨条"], ["m1_6","腐皮"], ["m1_7","墓布"], ["m1_8","旧绷带"], ["m1_9","黑羽"], ["m1_10","鸦喙"], ["m1_11","鸦爪"], ["m1_12","毒藤"], ["m1_13","腐化藤"], ["m1_14","荆棘刺"]] },
  { en: "Fire, Soul & Curse", name: "火/魂/诅咒", items: [["m2_0","尸蜡"], ["m2_1","墓油"], ["m2_2","鬼火"], ["m2_3","余烬"], ["m2_4","灰烬"], ["m2_5","幽魂尘"], ["m2_6","噬魂晶"], ["m2_7","灵魂残片"], ["m2_8","诅咒符文"], ["m2_9","血契墨"], ["m2_10","黑血"], ["m2_11","腐液"], ["m2_12","毒囊"], ["m2_13","霜粉"], ["m2_14","冰蓝晶"], ["m2_15","雷骨"], ["m2_16","暗红石"]] },
  { en: "Chains & Grave Parts", name: "链/机关/墓园件", items: [["m3_0","锁链节"], ["m3_1","铁栅栏片"], ["m3_2","棺材钉"], ["m3_3","断头台刃片"], ["m3_4","钟舌"], ["m3_5","铃铛"], ["m3_6","墓园铁牌"], ["m3_7","守墓徽记"], ["m3_8","提灯玻璃"], ["m3_9","灯芯"], ["m3_10","骨铃"], ["m3_11","尸布"], ["m3_12","墓志铭拓片"], ["m3_13","黑蜡烛"], ["m3_14","蜡油"], ["m3_15","引魂香"], ["m3_16","香灰"]] },
  { en: "Wood, Sinew & Hide", name: "木/弦/皮", items: [["m4_0","腐木"], ["m4_1","黑檀木"], ["m4_2","墓柳木"], ["m4_3","弓弦丝"], ["m4_4","兽筋"], ["m4_5","幽魂丝"], ["m4_6","蛛丝"], ["m4_7","皮革"], ["m4_8","墓兽皮"], ["m4_9","鳞片"], ["m4_10","深渊鳞"], ["m4_11","铁羽"]] },
  { en: "Powder, Ammo & Cores", name: "火药/弹/箭/核心", items: [["m5_0","黑曜石"], ["m5_1","磨刀石"], ["m5_2","火药"], ["m5_3","葬火药"], ["m5_4","弹丸"], ["m5_5","骨弹"], ["m5_6","铅弹"], ["m5_7","符文弹壳"], ["m5_8","霰弹骨片"], ["m5_9","毒箭簇"], ["m5_10","骨箭簇"], ["m5_11","铁箭簇"], ["m5_12","幽能管"], ["m5_13","能量核心"], ["m5_14","齿轮"], ["m5_15","弹簧"], ["m5_16","机关匣"], ["m5_17","陶壶"], ["m5_18","腐骨片"], ["m5_19","骰骨"], ["m5_20","触手残片"]] }
];
const WEAPON_CATALOG = [
  { en: "Swords", name: "长剑/刀剑类", anim: "swordSlash", items: [["w0_0","锈墓长剑","锈蚀墓纹剑身，护手像断碑",100.0,1.0,"中","第3段附加锈蚀，防御-5%叠3层","",[["m0_0","锈铁锭",6], ["m1_0","枯骨",3], ["m2_8","诅咒符文",1]]], ["w0_1","守尸人弯刀","弧形刀身挂小骨铃",92.0,1.08,"中","命中回1%生命，精英翻倍","",[["m0_1","黑铁锭",5], ["m1_6","腐皮",2], ["m3_7","守墓徽记",1]]], ["w0_2","裂影双刃剑","双面开刃，中央暗影裂缝",88.0,1.12,"中","连续同目标攻速+4%最多5层","",[["m0_3","冷钢锭",5], ["m0_10","暗影石",2], ["m4_5","幽魂丝",1]]], ["w0_3","墓誓重剑","宽厚巨剑嵌棺材钉",125.0,0.8,"中长","普防后下一普攻+40%","",[["m0_4","骨钢锭",7], ["m0_12","墓碑碎片",2], ["m3_2","棺材钉",3]]], ["w0_4","幽灯细剑","细剑尖悬浮鬼火",82.0,1.2,"中","暴击+8%，暴击减绝防冷却0.2秒","",[["m0_2","墓银锭",5], ["m2_2","鬼火",1], ["m3_9","灯芯",1]]]] },
  { en: "Daggers", name: "短刃/匕首类", anim: "daggerStab", items: [["w1_0","骨牙匕首","兽骨磨刃，刃口裂纹",70.0,1.42,"短","背刺/空中命中+30%","",[["m1_2","骨牙",3], ["m1_1","兽骨",2], ["m4_7","皮革",1]]], ["w1_1","影缝短刃","黑色薄刃留缝线残影",68.0,1.45,"短","第4次普攻隐身0.3秒","",[["m0_3","冷钢锭",3], ["m0_10","暗影石",1], ["m4_6","蛛丝",2]]], ["w1_2","尸蜡小刀","刀柄裹尸蜡，刀身惨白",76.0,1.3,"短","命中灼烧3秒共30%","",[["m1_0","枯骨",2], ["m2_0","尸蜡",3], ["m2_3","余烬",1]]], ["w1_3","盗墓双匕","不对称双匕缠旧绷带",64.0,1.5,"短","二段跳后首击附飞刃30%","",[["m0_1","黑铁锭",3], ["m1_8","旧绷带",2], ["m5_18","腐骨片",2]]], ["w1_4","血槽剔骨刀","窄刃暗红血槽",78.0,1.25,"短","吸血+3%，低血翻倍","",[["m0_6","血铜锭",4], ["m2_10","黑血",1], ["m5_1","磨刀石",1]]]] },
  { en: "Spears & Polearms", name: "长枪/矛戟类", anim: "spearThrust", items: [["w2_0","骨鸣长枪","脊椎骨枪杆，獠牙枪头",105.0,0.95,"长","第3段破甲20%持续4秒","",[["m1_3","脊椎节",4], ["m0_4","骨钢锭",3], ["m3_10","骨铃",1]]], ["w2_1","墓卫戟","戟刃像墓园铁栅栏",112.0,0.88,"长","普防成功触发戟扫50%","",[["m0_1","黑铁锭",6], ["m3_1","铁栅栏片",2], ["m3_6","墓园铁牌",1]]], ["w2_2","腐鸦骑枪","缠黑羽，枪尖像鸦喙",120.0,0.82,"长","冲刺/跳跃后突刺+25%","",[["m0_3","冷钢锭",5], ["m1_9","黑羽",3], ["m1_10","鸦喙",1]]], ["w2_3","深渊三叉矛","三股扭曲矛尖泛蓝黑光",100.0,0.95,"长","命中减速敌人+15%","",[["m0_5","深渊铁",5], ["m4_10","深渊鳞",2], ["m0_7","幽蓝晶",1]]], ["w2_4","钉棺长矛","巨大棺钉，尾部带锤头",125.0,0.78,"长","对护盾/护甲+30%","",[["m0_4","骨钢锭",6], ["m3_2","棺材钉",4], ["m3_3","断头台刃片",1]]]] },
  { en: "Bows & Crossbows", name: "弓/弩类", anim: "bowShoot", items: [["w3_0","哀嚎短弓","弓臂像弯曲肋骨，白发弦",88.0,1.08,"远","空中射击+20%","",[["m1_5","肋骨条",3], ["m4_3","弓弦丝",2], ["m2_5","幽魂尘",1]]], ["w3_1","守墓长弓","黑色长弓刻墓碑纹",112.0,0.84,"远","蓄力满附加10%易伤3秒","",[["m4_2","墓柳木",4], ["m4_4","兽筋",2], ["m3_12","墓志铭拓片",1]]], ["w3_2","腐鸦连弩","弹匣像鸦巢",48.0,1.0,"中远","连续同目标每层+5%最多3层","",[["m0_1","黑铁锭",3], ["m5_14","齿轮",2], ["m1_11","鸦爪",2]]], ["w3_3","影弦弓","半透明黑弓，弦不可见",90.0,1.05,"远","暴击减绝防冷却0.3秒","",[["m4_1","黑檀木",3], ["m4_5","幽魂丝",2], ["m0_10","暗影石",1]]], ["w3_4","毒墓猎弓","弓身缠毒藤，箭袋腐液",82.0,1.08,"远","中毒3秒共25%可叠2","",[["m4_0","腐木",3], ["m1_12","毒藤",2], ["m2_12","毒囊",1]]]] },
  { en: "Firearms", name: "火器/枪械类", anim: "bowShoot", items: [["w4_0","腐鸦火铳","枪口像乌鸦头，冒黑烟",135.0,0.68,"中远","射击后0.5秒普防成功返还50%冷却","",[["m0_1","黑铁锭",5], ["m5_2","火药",3], ["m1_10","鸦喙",1]]], ["w4_1","双管葬火枪","双管短枪带灼烧纹",72.0,0.65,"中","两发全中灼烧3秒30%","",[["m0_3","冷钢锭",5], ["m5_3","葬火药",3], ["m0_9","火晶",1]]], ["w4_2","幽能连发枪","黑铁枪身嵌幽蓝能量管",70.0,1.2,"中远","连续同目标每发+4%最多5层","",[["m0_7","幽蓝晶",3], ["m5_12","幽能管",2], ["m5_14","齿轮",2]]], ["w4_3","铁棺霰弹铳","枪口像铁棺断面散骨片",18.0,0.95,"中","近距3片以上回5%能量","",[["m0_4","骨钢锭",6], ["m5_8","霰弹骨片",3], ["m0_12","墓碑碎片",1]]], ["w4_4","诅咒左轮","六发弹巢刻诅咒符文",115.0,0.78,"中远","每第6发必暴并减绝防冷却1秒","",[["m0_2","墓银锭",4], ["m2_8","诅咒符文",2], ["m5_7","符文弹壳",2]]]] },
  { en: "Blunts & Hammers", name: "钝器/重锤类", anim: "hammerSmash", items: [["w5_0","守墓人钉锤","长柄钉锤，锤面有棺钉",118.0,0.82,"中","第4次破甲20%持续4秒","",[["m0_1","黑铁锭",5], ["m3_2","棺材钉",3], ["m3_7","守墓徽记",1]]], ["w5_1","骨钟连枷","链锤头是小骨钟",102.0,0.9,"中","普防成功近身反伤100%","",[["m3_0","锁链节",3], ["m3_4","钟舌",1], ["m3_10","骨铃",2]]], ["w5_2","锈铁短棍","锈铁棍两端缠布",88.0,1.0,"短中","普防减伤+10%，成功回2%生命","",[["m0_0","锈铁锭",4], ["m1_7","墓布",2], ["m3_14","蜡油",1]]], ["w5_3","墓园铁铲","铲头带墓土，柄缠铁链",95.0,0.95,"中","对倒地/浮空敌人+20%","",[["m0_0","锈铁锭",5], ["m0_11","墓石",2], ["m4_0","腐木",1]]], ["w5_4","送葬长柄锤","长柄葬钟锤，尾端挂铃",125.0,0.72,"中长","击杀击退周围敌人","",[["m0_4","骨钢锭",5], ["m3_5","铃铛",1], ["m3_11","尸布",1]]]] },
  { en: "Staves & Wands", name: "法杖/魔导类", anim: "staffCast", items: [["w6_0","灰烬法杖","焦黑木杖顶端余烬不灭",78.0,0.95,"中远","","",[["m4_0","腐木",3], ["m2_4","灰烬",3], ["m2_3","余烬",1]]], ["w6_1","骨咏法杖","臂骨与头骨组成，眼窝绿光",68.0,1.0,"远","技能命中3+敌人附加10%易伤","",[["m1_3","脊椎节",3], ["m1_4","头骨片",1], ["m2_7","灵魂残片",1]]], ["w6_2","霜墓魔杖","冰蓝晶体杖头飘霜",72.0,1.0,"远","技能命中减速30%持续2秒","",[["m0_8","霜晶",3], ["m2_13","霜粉",2], ["m2_14","冰蓝晶",1]]], ["w6_3","幽灯权杖","提灯式权杖，鬼火漂浮",64.0,1.0,"中远","技能未命中返还20%冷却最多1秒","",[["m4_1","黑檀木",3], ["m3_8","提灯玻璃",1], ["m2_2","鬼火",1]]], ["w6_4","腐化荆棘杖","扭曲藤蔓缠杖，尖刺带毒",86.0,0.85,"中","技能附加中毒3秒共25%","",[["m1_13","腐化藤",3], ["m1_14","荆棘刺",2], ["m2_11","腐液",1]]]] },
  { en: "Whips & Flexible", name: "链鞭/软兵器类", anim: "swordSlash", items: [["w7_0","血棘链鞭","铁链末端荆棘倒刺",82.0,1.05,"中长","命中3次流血3秒20%","",[["m3_0","锁链节",4], ["m1_14","荆棘刺",3], ["m2_10","黑血",1]]], ["w7_1","守墓锁链","旧锁链连接墓园铁牌",92.0,0.92,"中长","普防成功锁链横扫50%","",[["m3_0","锁链节",5], ["m3_6","墓园铁牌",1], ["m3_7","守墓徽记",1]]], ["w7_2","骨节长鞭","脊椎骨节串成长鞭",88.0,0.95,"长","空中鞭击+20%，命中短暂滞空","",[["m1_3","脊椎节",5], ["m4_4","兽筋",2], ["m3_10","骨铃",1]]], ["w7_3","影缝软剑","可弯曲黑色软剑",76.0,1.15,"中","连续同目标每层+4%最多5层","",[["m0_3","冷钢锭",4], ["m0_10","暗影石",2], ["m4_5","幽魂丝",1]]], ["w7_4","腐鸦羽链","黑羽与细链编织",68.0,1.25,"中长","命中减绝防冷却0.15秒","",[["m3_0","锁链节",3], ["m1_9","黑羽",4], ["m1_11","鸦爪",1]]]] },
  { en: "Shields & Bracers", name: "盾械/臂甲类", anim: "axeChop", items: [["w8_0","墓碑臂盾","小臂绑半块墓碑刻誓词",68.0,0.9,"短","普防成功获8%最大生命护盾5秒","",[["m0_11","墓石",4], ["m0_12","墓碑碎片",2], ["m3_7","守墓徽记",1]]], ["w8_1","荆棘圆盾","圆铁盾外圈倒刺",72.0,0.86,"短","普防成功反伤100%普攻","",[["m0_1","黑铁锭",4], ["m1_14","荆棘刺",3], ["m1_6","腐皮",1]]], ["w8_2","守尸者盾刃","盾边缘开刃可盾击",82.0,0.9,"短中","普防成功盾击50%","",[["m0_3","冷钢锭",4], ["m3_3","断头台刃片",1], ["m3_7","守墓徽记",1]]], ["w8_3","铁棺臂甲","厚重臂甲像小棺材",62.0,0.85,"短","普防减伤+15%，绝防冷却-15%","",[["m0_4","骨钢锭",5], ["m0_12","墓碑碎片",2], ["m3_2","棺材钉",2]]], ["w8_4","幽灯盾","盾面嵌幽绿提灯",58.0,0.95,"短","普防成功回5%技能能量","",[["m0_1","黑铁锭",3], ["m3_8","提灯玻璃",1], ["m3_9","灯芯",1]]]] },
  { en: "Thrown & Tools", name: "投掷/工具类", anim: "attack", items: [["w9_0","腐骨飞刀","骨片飞刀尾端系腐布",45.0,1.2,"中远","0.3秒内可再投，最多2连投","",[["m5_18","腐骨片",3], ["m1_0","枯骨",2], ["m1_8","旧绷带",1]]], ["w9_1","墓火瓶","破瓶装鬼火冒绿焰",48.0,0.85,"中","落点火池3秒共40%","",[["m5_17","陶壶",2], ["m2_1","墓油",2], ["m2_3","余烬",1]]], ["w9_2","棺材钉投索","带链棺材钉可回收",72.0,0.9,"中远","钉住0.5秒，对空+20%","",[["m3_0","锁链节",2], ["m3_2","棺材钉",2], ["m3_6","墓园铁牌",1]]], ["w9_3","骨片飞镖","薄骨片磨成飞镖",52.0,1.3,"中远","同目标3次破甲10%","",[["m5_18","腐骨片",2], ["m1_1","兽骨",1], ["m1_9","黑羽",1]]], ["w9_4","腐液瓶","陶瓶装腐液与毒囊",42.0,0.9,"中","落点减速20%持续2秒可叠2","",[["m5_17","陶壶",2], ["m2_11","腐液",2], ["m2_12","毒囊",1]]]] },
  { en: "Forbidden", name: "最强/禁忌类", anim: "hammerSmash", items: [["w10_0","裂颅战锤","锤头像裂开头骨",145.0,0.62,"中","对护甲+35%","普防成功不回复能量",[["m0_4","骨钢锭",7], ["m1_4","头骨片",2], ["m2_16","暗红石",1]]], ["w10_1","墓碑巨槌","整块墓碑做锤头缠铁链",160.0,0.55,"+30%","","绝防冷却+10%",[["m0_11","墓石",6], ["m0_12","墓碑碎片",4], ["m3_0","锁链节",2]]], ["w10_2","深渊碎星锤","黑石锤头裂缝透暗红",150.0,0.58,"中","空中下落攻击+50%并冲击波","落地后0.4秒不能普防",[["m0_5","深渊铁",6], ["m2_16","暗红石",2], ["m2_6","噬魂晶",1]]], ["w10_3","骨弩重弩","巨大骨弩需双手上弦",155.0,0.58,"远","命中骨刺，对空+25%","装填时移速-20%",[["m1_3","脊椎节",5], ["m4_4","兽筋",3], ["m5_10","骨箭簇",2]]], ["w10_4","墓钉手炮","手持小炮，弹药是棺材钉",170.0,0.5,"远","命中击退，对护盾+25%","射击后0.6秒不能跳跃",[["m0_4","骨钢锭",6], ["m3_2","棺材钉",4], ["m5_3","葬火药",2]]]] },
  { en: "Special", name: "特殊特性类", anim: "staffCast", items: [["w11_0","诅咒骰子","漂浮黑骨骰，点数渗血",0,1.0,"中","掷出6点绝防冷却-2秒","",[["m5_19","骰骨",1], ["m2_8","诅咒符文",2], ["m2_7","灵魂残片",1]]], ["w11_1","噬魂提灯","提灯锁着哀嚎灵魂",78.0,0.95,"中远","击杀回3%生命并减技能冷却1秒","",[["m3_8","提灯玻璃",1], ["m3_9","灯芯",1], ["m2_6","噬魂晶",2], ["m2_7","灵魂残片",1]]], ["w11_2","深渊触手壶","陶壶伸出小触手",62.0,0.9,"中","命中减速20%持续2秒可叠2","",[["m5_17","陶壶",1], ["m5_20","触手残片",3], ["m2_11","腐液",2]]], ["w11_3","反骨塔盾","高塔盾背面有反刺",54.0,0.7,"短","普防后2秒内普攻对护盾+30%","移速-10%",[["m0_1","黑铁锭",5], ["m0_12","墓碑碎片",2], ["m3_1","铁栅栏片",2]]], ["w11_4","深渊钩鞭","末端双倒钩可拉拽",96.0,0.86,"长","第3段拉扯轻敌，对空+15%","第4段硬直+0.2秒",[["m3_0","锁链节",3], ["m4_10","深渊鳞",2], ["m5_20","触手残片",1]]]] }
];
const MAT_BY_ID = {"m0_0":["锈铁锭",0],"m0_1":["黑铁锭",0],"m0_2":["墓银锭",0],"m0_3":["冷钢锭",0],"m0_4":["骨钢锭",0],"m0_5":["深渊铁",0],"m0_6":["血铜锭",0],"m0_7":["幽蓝晶",0],"m0_8":["霜晶",0],"m0_9":["火晶",0],"m0_10":["暗影石",0],"m0_11":["墓石",0],"m0_12":["墓碑碎片",0],"m0_13":["棺木屑",0],"m1_0":["枯骨",1],"m1_1":["兽骨",1],"m1_2":["骨牙",1],"m1_3":["脊椎节",1],"m1_4":["头骨片",1],"m1_5":["肋骨条",1],"m1_6":["腐皮",1],"m1_7":["墓布",1],"m1_8":["旧绷带",1],"m1_9":["黑羽",1],"m1_10":["鸦喙",1],"m1_11":["鸦爪",1],"m1_12":["毒藤",1],"m1_13":["腐化藤",1],"m1_14":["荆棘刺",1],"m2_0":["尸蜡",2],"m2_1":["墓油",2],"m2_2":["鬼火",2],"m2_3":["余烬",2],"m2_4":["灰烬",2],"m2_5":["幽魂尘",2],"m2_6":["噬魂晶",2],"m2_7":["灵魂残片",2],"m2_8":["诅咒符文",2],"m2_9":["血契墨",2],"m2_10":["黑血",2],"m2_11":["腐液",2],"m2_12":["毒囊",2],"m2_13":["霜粉",2],"m2_14":["冰蓝晶",2],"m2_15":["雷骨",2],"m2_16":["暗红石",2],"m3_0":["锁链节",3],"m3_1":["铁栅栏片",3],"m3_2":["棺材钉",3],"m3_3":["断头台刃片",3],"m3_4":["钟舌",3],"m3_5":["铃铛",3],"m3_6":["墓园铁牌",3],"m3_7":["守墓徽记",3],"m3_8":["提灯玻璃",3],"m3_9":["灯芯",3],"m3_10":["骨铃",3],"m3_11":["尸布",3],"m3_12":["墓志铭拓片",3],"m3_13":["黑蜡烛",3],"m3_14":["蜡油",3],"m3_15":["引魂香",3],"m3_16":["香灰",3],"m4_0":["腐木",4],"m4_1":["黑檀木",4],"m4_2":["墓柳木",4],"m4_3":["弓弦丝",4],"m4_4":["兽筋",4],"m4_5":["幽魂丝",4],"m4_6":["蛛丝",4],"m4_7":["皮革",4],"m4_8":["墓兽皮",4],"m4_9":["鳞片",4],"m4_10":["深渊鳞",4],"m4_11":["铁羽",4],"m5_0":["黑曜石",5],"m5_1":["磨刀石",5],"m5_2":["火药",5],"m5_3":["葬火药",5],"m5_4":["弹丸",5],"m5_5":["骨弹",5],"m5_6":["铅弹",5],"m5_7":["符文弹壳",5],"m5_8":["霰弹骨片",5],"m5_9":["毒箭簇",5],"m5_10":["骨箭簇",5],"m5_11":["铁箭簇",5],"m5_12":["幽能管",5],"m5_13":["能量核心",5],"m5_14":["齿轮",5],"m5_15":["弹簧",5],"m5_16":["机关匣",5],"m5_17":["陶壶",5],"m5_18":["腐骨片",5],"m5_19":["骰骨",5],"m5_20":["触手残片",5]};
const WEP_BY_ID = {"w0_0":["锈墓长剑",0,100.0,1.0,"中","第3段附加锈蚀，防御-5%叠3层","",[["m0_0","锈铁锭",6],["m1_0","枯骨",3],["m2_8","诅咒符文",1]]],"w0_1":["守尸人弯刀",0,92.0,1.08,"中","命中回1%生命，精英翻倍","",[["m0_1","黑铁锭",5],["m1_6","腐皮",2],["m3_7","守墓徽记",1]]],"w0_2":["裂影双刃剑",0,88.0,1.12,"中","连续同目标攻速+4%最多5层","",[["m0_3","冷钢锭",5],["m0_10","暗影石",2],["m4_5","幽魂丝",1]]],"w0_3":["墓誓重剑",0,125.0,0.8,"中长","普防后下一普攻+40%","",[["m0_4","骨钢锭",7],["m0_12","墓碑碎片",2],["m3_2","棺材钉",3]]],"w0_4":["幽灯细剑",0,82.0,1.2,"中","暴击+8%，暴击减绝防冷却0.2秒","",[["m0_2","墓银锭",5],["m2_2","鬼火",1],["m3_9","灯芯",1]]],"w1_0":["骨牙匕首",1,70.0,1.42,"短","背刺/空中命中+30%","",[["m1_2","骨牙",3],["m1_1","兽骨",2],["m4_7","皮革",1]]],"w1_1":["影缝短刃",1,68.0,1.45,"短","第4次普攻隐身0.3秒","",[["m0_3","冷钢锭",3],["m0_10","暗影石",1],["m4_6","蛛丝",2]]],"w1_2":["尸蜡小刀",1,76.0,1.3,"短","命中灼烧3秒共30%","",[["m1_0","枯骨",2],["m2_0","尸蜡",3],["m2_3","余烬",1]]],"w1_3":["盗墓双匕",1,64.0,1.5,"短","二段跳后首击附飞刃30%","",[["m0_1","黑铁锭",3],["m1_8","旧绷带",2],["m5_18","腐骨片",2]]],"w1_4":["血槽剔骨刀",1,78.0,1.25,"短","吸血+3%，低血翻倍","",[["m0_6","血铜锭",4],["m2_10","黑血",1],["m5_1","磨刀石",1]]],"w2_0":["骨鸣长枪",2,105.0,0.95,"长","第3段破甲20%持续4秒","",[["m1_3","脊椎节",4],["m0_4","骨钢锭",3],["m3_10","骨铃",1]]],"w2_1":["墓卫戟",2,112.0,0.88,"长","普防成功触发戟扫50%","",[["m0_1","黑铁锭",6],["m3_1","铁栅栏片",2],["m3_6","墓园铁牌",1]]],"w2_2":["腐鸦骑枪",2,120.0,0.82,"长","冲刺/跳跃后突刺+25%","",[["m0_3","冷钢锭",5],["m1_9","黑羽",3],["m1_10","鸦喙",1]]],"w2_3":["深渊三叉矛",2,100.0,0.95,"长","命中减速敌人+15%","",[["m0_5","深渊铁",5],["m4_10","深渊鳞",2],["m0_7","幽蓝晶",1]]],"w2_4":["钉棺长矛",2,125.0,0.78,"长","对护盾/护甲+30%","",[["m0_4","骨钢锭",6],["m3_2","棺材钉",4],["m3_3","断头台刃片",1]]],"w3_0":["哀嚎短弓",3,88.0,1.08,"远","空中射击+20%","",[["m1_5","肋骨条",3],["m4_3","弓弦丝",2],["m2_5","幽魂尘",1]]],"w3_1":["守墓长弓",3,112.0,0.84,"远","蓄力满附加10%易伤3秒","",[["m4_2","墓柳木",4],["m4_4","兽筋",2],["m3_12","墓志铭拓片",1]]],"w3_2":["腐鸦连弩",3,48.0,1.0,"中远","连续同目标每层+5%最多3层","",[["m0_1","黑铁锭",3],["m5_14","齿轮",2],["m1_11","鸦爪",2]]],"w3_3":["影弦弓",3,90.0,1.05,"远","暴击减绝防冷却0.3秒","",[["m4_1","黑檀木",3],["m4_5","幽魂丝",2],["m0_10","暗影石",1]]],"w3_4":["毒墓猎弓",3,82.0,1.08,"远","中毒3秒共25%可叠2","",[["m4_0","腐木",3],["m1_12","毒藤",2],["m2_12","毒囊",1]]],"w4_0":["腐鸦火铳",4,135.0,0.68,"中远","射击后0.5秒普防成功返还50%冷却","",[["m0_1","黑铁锭",5],["m5_2","火药",3],["m1_10","鸦喙",1]]],"w4_1":["双管葬火枪",4,72.0,0.65,"中","两发全中灼烧3秒30%","",[["m0_3","冷钢锭",5],["m5_3","葬火药",3],["m0_9","火晶",1]]],"w4_2":["幽能连发枪",4,70.0,1.2,"中远","连续同目标每发+4%最多5层","",[["m0_7","幽蓝晶",3],["m5_12","幽能管",2],["m5_14","齿轮",2]]],"w4_3":["铁棺霰弹铳",4,18.0,0.95,"中","近距3片以上回5%能量","",[["m0_4","骨钢锭",6],["m5_8","霰弹骨片",3],["m0_12","墓碑碎片",1]]],"w4_4":["诅咒左轮",4,115.0,0.78,"中远","每第6发必暴并减绝防冷却1秒","",[["m0_2","墓银锭",4],["m2_8","诅咒符文",2],["m5_7","符文弹壳",2]]],"w5_0":["守墓人钉锤",5,118.0,0.82,"中","第4次破甲20%持续4秒","",[["m0_1","黑铁锭",5],["m3_2","棺材钉",3],["m3_7","守墓徽记",1]]],"w5_1":["骨钟连枷",5,102.0,0.9,"中","普防成功近身反伤100%","",[["m3_0","锁链节",3],["m3_4","钟舌",1],["m3_10","骨铃",2]]],"w5_2":["锈铁短棍",5,88.0,1.0,"短中","普防减伤+10%，成功回2%生命","",[["m0_0","锈铁锭",4],["m1_7","墓布",2],["m3_14","蜡油",1]]],"w5_3":["墓园铁铲",5,95.0,0.95,"中","对倒地/浮空敌人+20%","",[["m0_0","锈铁锭",5],["m0_11","墓石",2],["m4_0","腐木",1]]],"w5_4":["送葬长柄锤",5,125.0,0.72,"中长","击杀击退周围敌人","",[["m0_4","骨钢锭",5],["m3_5","铃铛",1],["m3_11","尸布",1]]],"w6_0":["灰烬法杖",6,78.0,0.95,"中远","","",[["m4_0","腐木",3],["m2_4","灰烬",3],["m2_3","余烬",1]]],"w6_1":["骨咏法杖",6,68.0,1.0,"远","技能命中3+敌人附加10%易伤","",[["m1_3","脊椎节",3],["m1_4","头骨片",1],["m2_7","灵魂残片",1]]],"w6_2":["霜墓魔杖",6,72.0,1.0,"远","技能命中减速30%持续2秒","",[["m0_8","霜晶",3],["m2_13","霜粉",2],["m2_14","冰蓝晶",1]]],"w6_3":["幽灯权杖",6,64.0,1.0,"中远","技能未命中返还20%冷却最多1秒","",[["m4_1","黑檀木",3],["m3_8","提灯玻璃",1],["m2_2","鬼火",1]]],"w6_4":["腐化荆棘杖",6,86.0,0.85,"中","技能附加中毒3秒共25%","",[["m1_13","腐化藤",3],["m1_14","荆棘刺",2],["m2_11","腐液",1]]],"w7_0":["血棘链鞭",7,82.0,1.05,"中长","命中3次流血3秒20%","",[["m3_0","锁链节",4],["m1_14","荆棘刺",3],["m2_10","黑血",1]]],"w7_1":["守墓锁链",7,92.0,0.92,"中长","普防成功锁链横扫50%","",[["m3_0","锁链节",5],["m3_6","墓园铁牌",1],["m3_7","守墓徽记",1]]],"w7_2":["骨节长鞭",7,88.0,0.95,"长","空中鞭击+20%，命中短暂滞空","",[["m1_3","脊椎节",5],["m4_4","兽筋",2],["m3_10","骨铃",1]]],"w7_3":["影缝软剑",7,76.0,1.15,"中","连续同目标每层+4%最多5层","",[["m0_3","冷钢锭",4],["m0_10","暗影石",2],["m4_5","幽魂丝",1]]],"w7_4":["腐鸦羽链",7,68.0,1.25,"中长","命中减绝防冷却0.15秒","",[["m3_0","锁链节",3],["m1_9","黑羽",4],["m1_11","鸦爪",1]]],"w8_0":["墓碑臂盾",8,68.0,0.9,"短","普防成功获8%最大生命护盾5秒","",[["m0_11","墓石",4],["m0_12","墓碑碎片",2],["m3_7","守墓徽记",1]]],"w8_1":["荆棘圆盾",8,72.0,0.86,"短","普防成功反伤100%普攻","",[["m0_1","黑铁锭",4],["m1_14","荆棘刺",3],["m1_6","腐皮",1]]],"w8_2":["守尸者盾刃",8,82.0,0.9,"短中","普防成功盾击50%","",[["m0_3","冷钢锭",4],["m3_3","断头台刃片",1],["m3_7","守墓徽记",1]]],"w8_3":["铁棺臂甲",8,62.0,0.85,"短","普防减伤+15%，绝防冷却-15%","",[["m0_4","骨钢锭",5],["m0_12","墓碑碎片",2],["m3_2","棺材钉",2]]],"w8_4":["幽灯盾",8,58.0,0.95,"短","普防成功回5%技能能量","",[["m0_1","黑铁锭",3],["m3_8","提灯玻璃",1],["m3_9","灯芯",1]]],"w9_0":["腐骨飞刀",9,45.0,1.2,"中远","0.3秒内可再投，最多2连投","",[["m5_18","腐骨片",3],["m1_0","枯骨",2],["m1_8","旧绷带",1]]],"w9_1":["墓火瓶",9,48.0,0.85,"中","落点火池3秒共40%","",[["m5_17","陶壶",2],["m2_1","墓油",2],["m2_3","余烬",1]]],"w9_2":["棺材钉投索",9,72.0,0.9,"中远","钉住0.5秒，对空+20%","",[["m3_0","锁链节",2],["m3_2","棺材钉",2],["m3_6","墓园铁牌",1]]],"w9_3":["骨片飞镖",9,52.0,1.3,"中远","同目标3次破甲10%","",[["m5_18","腐骨片",2],["m1_1","兽骨",1],["m1_9","黑羽",1]]],"w9_4":["腐液瓶",9,42.0,0.9,"中","落点减速20%持续2秒可叠2","",[["m5_17","陶壶",2],["m2_11","腐液",2],["m2_12","毒囊",1]]],"w10_0":["裂颅战锤",10,145.0,0.62,"中","对护甲+35%","普防成功不回复能量",[["m0_4","骨钢锭",7],["m1_4","头骨片",2],["m2_16","暗红石",1]]],"w10_1":["墓碑巨槌",10,160.0,0.55,"+30%","","绝防冷却+10%",[["m0_11","墓石",6],["m0_12","墓碑碎片",4],["m3_0","锁链节",2]]],"w10_2":["深渊碎星锤",10,150.0,0.58,"中","空中下落攻击+50%并冲击波","落地后0.4秒不能普防",[["m0_5","深渊铁",6],["m2_16","暗红石",2],["m2_6","噬魂晶",1]]],"w10_3":["骨弩重弩",10,155.0,0.58,"远","命中骨刺，对空+25%","装填时移速-20%",[["m1_3","脊椎节",5],["m4_4","兽筋",3],["m5_10","骨箭簇",2]]],"w10_4":["墓钉手炮",10,170.0,0.5,"远","命中击退，对护盾+25%","射击后0.6秒不能跳跃",[["m0_4","骨钢锭",6],["m3_2","棺材钉",4],["m5_3","葬火药",2]]],"w11_0":["诅咒骰子",11,0,1.0,"中","掷出6点绝防冷却-2秒","",[["m5_19","骰骨",1],["m2_8","诅咒符文",2],["m2_7","灵魂残片",1]]],"w11_1":["噬魂提灯",11,78.0,0.95,"中远","击杀回3%生命并减技能冷却1秒","",[["m3_8","提灯玻璃",1],["m3_9","灯芯",1],["m2_6","噬魂晶",2],["m2_7","灵魂残片",1]]],"w11_2":["深渊触手壶",11,62.0,0.9,"中","命中减速20%持续2秒可叠2","",[["m5_17","陶壶",1],["m5_20","触手残片",3],["m2_11","腐液",2]]],"w11_3":["反骨塔盾",11,54.0,0.7,"短","普防后2秒内普攻对护盾+30%","移速-10%",[["m0_1","黑铁锭",5],["m0_12","墓碑碎片",2],["m3_1","铁栅栏片",2]]],"w11_4":["深渊钩鞭",11,96.0,0.86,"长","第3段拉扯轻敌，对空+15%","第4段硬直+0.2秒",[["m3_0","锁链节",3],["m4_10","深渊鳞",2],["m5_20","触手残片",1]]]};
const CAT_ANIM = ["swordSlash", "daggerStab", "spearThrust", "bowShoot", "bowShoot", "hammerSmash", "staffCast", "swordSlash", "axeChop", "attack", "hammerSmash", "staffCast"];
const ALL_MATERIAL_IDS = Object.keys(MAT_BY_ID);
const ALL_WEAPON_IDS = Object.keys(WEP_BY_ID);

const WEAPONS = {
  knife:  { id: 'knife',  name: '小刀', nameEn: 'Dagger',      dmg: 6,  spd: 1.00, range: 1.0 },
  short:  { id: 'short',  name: '短剑', nameEn: 'Short Sword', dmg: 9,  spd: 1.15, range: 1.0 },
  pole:   { id: 'pole',   name: '长柄', nameEn: 'Polearm',     dmg: 11, spd: 0.85, range: 1.6 },
  hammer: { id: 'hammer', name: '重锤', nameEn: 'Hammer',      dmg: 16, spd: 0.60, range: 1.2 },
};
const UPG = [{ d: 1, s: 1, r: 1 }, { d: 1.2, s: 1.05, r: 1.05 }, { d: 1.4, s: 1.10, r: 1.10 }, { d: 1.6, s: 1.15, r: 1.15 }];
const WEAPON_IDS = ['short', 'pole', 'hammer'];

// 表 9：8 枚技能刻印（每层三选一；重复合成升级；只改数值不改按键）
const SEALS = [
  { id: 'spark',  name: '火花刻印', nameEn: 'Spark',      desc: '普攻附带小范围灼烧', descEn: 'Attacks add small burn', per: '+2 点', perEn: '+2 dmg' },
  { id: 'frost',  name: '霜步',     nameEn: 'Frost Step', desc: '冲刺后留下减速区域', descEn: 'Dash leaves a slow field', per: '+0.5 秒', perEn: '+0.5s' },
  { id: 'shield', name: '回响盾',   nameEn: 'Echo Ward',  desc: '格挡成功反弹部分伤害', descEn: 'Block reflects damage', per: '+15%', perEn: '+15%' },
  { id: 'ember',  name: '灯烬',     nameEn: 'Lamp Ash',   desc: '击杀回复生命', descEn: 'Kills restore HP', per: '+1 点', perEn: '+1 HP' },
  { id: 'shard',  name: '碎影',     nameEn: 'Shard',      desc: '回声残影数量增加', descEn: 'Echo leaves more shades', per: '+1 个', perEn: '+1 shade' },
  { id: 'edge',   name: '锐锋',     nameEn: 'Keen Edge',  desc: '武器基础伤害提升', descEn: 'Weapon base damage up', per: '+5%', perEn: '+5%' },
  { id: 'lamp',   name: '守灯',     nameEn: 'Lampkeep',   desc: '房间预览额外显示奖励', descEn: 'Room preview shows loot', per: '+1 项', perEn: '+1 item' },
  { id: 'guide',  name: '引路',     nameEn: 'Wayfinder',  desc: '显示下一层房间类型', descEn: 'Reveal next floor rooms', per: '+1 层', perEn: '+1 floor' },
];
const SEAL_BY_ID = Object.fromEntries(SEALS.map(s => [s.id, s]));

// 《天赋.docx》全文 60 个天赋（6 类各 10 个）。apply 接入现有引擎字段 / 新增运行时旗标。
const TALENTS = [
  // 一、普攻类
  { id: 't_rustblade',  tier: 1, name: '腐锈刀锋', nameEn: 'Rusted Blade', desc: '普攻伤害 +15%；命中叠加“锈蚀”，每层防御 -5%，最多 3 层', descEn: 'Atk +15%, rust shreds armor (max 3)', apply: p => { p.atkMul *= 1.15; p.rust = true; } },
  { id: 't_rivetcombo',tier: 2, name: '骨钉连击', nameEn: 'Rivet Combo',  desc: '普攻连击段数 +1，最后一段伤害 +20%', descEn: 'Combo segment +1, last segment +20%', apply: p => { p.comboSeg = (p.comboSeg || 0) + 1; p.lastSegBonus = 0.20; } },
  { id: 't_bloodgroove',tier:1, name: '血槽刻痕', nameEn: 'Blood Groove', desc: '暴击率 +10%；暴击回复 1% 最大生命，每 0.5 秒最多一次', descEn: 'Crit +10%, crit heals 1% max HP', apply: p => { p.crit += 0.10; p.critHeal = true; } },
  { id: 't_backstab',  tier: 1, name: '影袭背刺', nameEn: 'Backstab',     desc: '从背后或空中命中敌人，普攻伤害 +35%', descEn: 'Air / rear hit +35%', apply: p => { p.backstab = true; } },
  { id: 't_tombdrop',  tier: 1, name: '坠墓重击', nameEn: 'Tomb Drop',    desc: '空中下落普攻 +50%，落地产生小范围冲击波', descEn: 'Falling atk +50%, landing shock', apply: p => { p.diveAtk = true; p.diveShock = true; } },
  { id: 't_swarm',     tier: 1, name: '尸潮收割', nameEn: 'Swarm Reap',   desc: '普攻击杀后攻速 +20% 持续 3 秒，最多叠 2 层', descEn: 'Kill → +20% atk speed 3s, max 2', apply: p => { p.swarmAtkSpd = true; } },
  { id: 't_armorbreaker',tier:1,name: '破甲钉锤', nameEn: 'Armor Breaker',desc: '每第 4 次普攻破甲，敌人防御 -20% 持续 4 秒', descEn: 'Every 4th atk shreds 20% armor 4s', apply: p => { p.armorBreak = true; } },
  { id: 't_lampspd',   tier: 1, name: '幽灯攻速', nameEn: 'Lamp Haste',   desc: '连续命中同一目标，每层攻速 +4%，最多 5 层；切换目标清空', descEn: 'Same target: +4% atk spd/stack, max 5', apply: p => { p.sameTargetSpd = true; } },
  { id: 't_chainecho', tier: 2, name: '链刃回响', nameEn: 'Chain Echo',   desc: '普攻第三段发射短程刀气，造成 30% 普攻伤害', descEn: '3rd atk fires blade-qi (30% atk)', apply: p => { p.chainEcho = true; } },
  { id: 't_glutton',   tier: 1, name: '饥渴之刃', nameEn: 'Glutton Blade',desc: '普攻吸血 +2%；生命低于 30% 时吸血翻倍', descEn: 'Lifesteal +2%, doubles <30% HP', apply: p => { p.lifesteal += 0.02; p.lifestealLow = true; } },
  // 二、普防类
  { id: 't_tombblock', tier: 1, name: '墓碑格挡', nameEn: 'Tomb Block',   desc: '普防成功获得 8% 最大生命护盾，持续 5 秒', descEn: 'Block → 8% max HP shield', apply: p => { p.blockShield = true; } },
  { id: 't_riposte',   tier: 2, name: '反骨弹反', nameEn: 'Riposte',      desc: '普防成功后短窗口反伤，造成 100% 普攻伤害', descEn: 'Block ripostes 100% atk', apply: p => { p.riposte = true; } },
  { id: 't_ruinwarm',  tier: 1, name: '朽盾余温', nameEn: 'Ruined Warmth',desc: '普防成功使绝对防御冷却减少 1 秒', descEn: 'Block → Aegis CD -1s', apply: p => { p.blockAbsCd = true; } },
  { id: 't_rustthorn', tier: 1, name: '铁锈荆棘', nameEn: 'Rust Thorns',  desc: '普防成功对近身敌人反伤并减速 20% 持续 2 秒', descEn: 'Block → thorns + slow nearby foes', apply: p => { p.blockThorns = true; p.thorns += 0.15; } },
  { id: 't_blockecho', tier: 1, name: '格挡回响', nameEn: 'Block Echo',   desc: '普防成功后下一个技能伤害 +25%', descEn: 'Block → next skill +25%', apply: p => { p.blockSkillEmpower = true; } },
  { id: 't_caretaker', tier: 1, name: '守尸者',   nameEn: 'Caretaker',    desc: '普防成功回复 2% 生命与 5% 技能能量', descEn: 'Block → heal 2% HP + 5% skill energy', apply: p => { p.blockHeal = true; } },
  { id: 't_shockblock',tier: 1, name: '盾击余震', nameEn: 'Shock Block',  desc: '普防成功触发小范围盾击，造成 50% 普攻伤害', descEn: 'Block → shock 50% atk AoE', apply: p => { p.blockShock = true; } },
  { id: 't_combokeep', tier: 2, name: '连防壁垒', nameEn: 'Bastion',      desc: '连续普防成功，护盾获取量 +50%，最多叠 2 次', descEn: 'Chain blocks: +50% shield, max 2', apply: p => { p.blockComboShield = true; } },
  { id: 't_focusdef',  tier: 2, name: '防御专注', nameEn: 'Defocus',      desc: '普防期间受击不打断，且普防减伤 +15%', descEn: 'Block uninterruptible, +15% guard', apply: p => { p.guardReduce = Math.min(0.9, p.guardReduce + 0.15); p.guardNoInterrupt = true; } },
  { id: 't_breakpunish',tier:1, name: '破盾惩罚', nameEn: 'Break Punish', desc: '普防成功后 2 秒内，普攻对护盾/护甲 +30%', descEn: 'After block: atk +30% for 2s', apply: p => { p.breakPunish = true; } },
  // 三、技能类
  { id: 't_abyssecho', tier: 1, name: '深渊回响', nameEn: 'Abyss Echo',   desc: '技能伤害 +20%；技能命中使绝对防御冷却 -0.3 秒', descEn: 'Skill dmg +20%, hit → Aegis CD -0.3s', apply: p => { p.skillMul *= 1.20; p.skillAbsCd = true; } },
  { id: 't_emberrune', tier: 1, name: '余烬符文', nameEn: 'Ember Rune',   desc: '技能命中附加灼烧，3 秒内共造成 30% 技能伤害', descEn: 'Skill applies burn (30% skill dmg/3s)', apply: p => { p.skillBurn = true; } },
  { id: 't_frostchain',tier: 1, name: '霜墓锁链', nameEn: 'Frost Chain',  desc: '技能命中减速 30% 持续 2 秒；对减速敌人技能 +10%', descEn: 'Skill slows 30% 2s, +10% vs slowed', apply: p => { p.skillSlow = true; p.slowDmg = 0.10; } },
  { id: 't_multicast', tier: 2, name: '多重咏唱', nameEn: 'Multi Cast',   desc: '每第 3 个技能额外释放一次 30% 伤害残影', descEn: 'Every 3rd skill: +30% shade', apply: p => { p.multiCast = true; } },
  { id: 't_bloodcast', tier: 2, name: '血契施法', nameEn: 'Blood Pact',   desc: '技能消耗当前生命 3%，伤害 +35%；生命低于 30% 不触发消耗', descEn: 'Skill costs 3% HP, +35% dmg', apply: p => { p.bloodCast = true; p.skillMul *= 1.35; } },
  { id: 't_rotateskill',tier:1, name: '技能轮转', nameEn: 'Skill Rotate', desc: '交替使用不同技能，第二个技能伤害 +30%', descEn: 'Alternate skills: +30%', apply: p => { p.skillRotate = true; } },
  { id: 't_killthought',tier:2, name: '杀念回响', nameEn: 'Kill Thought', desc: '技能击杀敌人减少所有技能冷却 1 秒', descEn: 'Skill kills cut all CDs 1s', apply: p => { p.skillKillCd = true; } },
  { id: 't_corrupt',   tier: 2, name: '腐化扩散', nameEn: 'Corrupt Spread',desc: '技能范围 +15%；一次命中 3 个以上敌人附加 10% 易伤', descEn: 'Skill range +15%, 3+ hits → 10% vuln', apply: p => { p.skillRange = 1.15; p.skillVuln = true; } },
  { id: 't_silencecd', tier: 1, name: '静默冷却', nameEn: 'Silent Cooldown',desc: '技能未命中时返还 20% 冷却，最多 1 秒', descEn: 'Miss → refund 20% CD (max 1s)', apply: p => { p.skillMissRefund = true; } },
  { id: 't_sacrifice', tier: 1, name: '献祭之触', nameEn: 'Sacrifice Touch',desc: '释放技能后，普攻附带 15% 技能伤害，持续 3 秒', descEn: 'After skill: atk +15% skill dmg 3s', apply: p => { p.sacrificeTouch = true; } },
  // 四、绝对防御类
  { id: 't_undying',   tier: 1, name: '不灭壁垒', nameEn: 'Undying Wall', desc: '绝对防御冷却 -15%', descEn: 'Aegis CD -15%', apply: p => { p.absCd = Math.max(BAL.ABS_CD_MIN, p.absCd * 0.85); } },
  { id: 't_eternal',   tier: 1, name: '恒久屏障', nameEn: 'Eternal Barrier',desc: '绝对防御持续时间 +0.5 秒', descEn: 'Aegis duration +0.5s', apply: p => { p.absDurBonus += 0.5; } },
  { id: 't_counter',   tier: 2, name: '反击裁决', nameEn: 'Counter Edict',desc: '绝对防御结束时释放冲击波，造成伤害并击退', descEn: 'Aegis end → shockwave', apply: p => { p.absEndShock = true; } },
  { id: 't_absecho',   tier: 2, name: '绝对余震', nameEn: 'Aegis Echo',   desc: '绝对防御期间每次受击累计反击层数，结束时按层数爆炸', descEn: 'Aegis hits stack, explode on end', apply: p => { p.absEcho = true; } },
  { id: 't_cdchain',   tier: 1, name: '冷却锁链', nameEn: 'CD Chain',     desc: '绝对防御冷却期间，普防成功减少剩余冷却 0.5 秒', descEn: 'During Aegis CD: block -0.5s', apply: p => { p.absCdBlock = true; } },
  { id: 't_dawnshield',tier: 2, name: '破晓盾爆', nameEn: 'Dawn Burst',   desc: '绝对防御结束时若未受击，获得护盾并强化下次普攻', descEn: 'Untouched Aegis end → shield + atk', apply: p => { p.absDawn = true; } },
  { id: 't_ironwalk',  tier: 1, name: '铁壁行者', nameEn: 'Iron Walker',  desc: '绝对防御期间可移动跳跃，移速 +20%', descEn: 'Move/jump during Aegis, +20%', apply: p => { p.absMove = true; } },
  { id: 't_charge',    tier: 1, name: '盾中蓄能', nameEn: 'Shield Charge',desc: '绝对防御期间每 0.5 秒充能，结束获得 20% 技能伤害', descEn: 'Channel in Aegis → +20% skill dmg', apply: p => { p.absCharge = true; } },
  { id: 't_absreflect',tier: 2, name: '绝对反射', nameEn: 'Aegis Reflect',desc: '绝对防御期间反弹 30% 远程伤害', descEn: 'Reflect 30% ranged in Aegis', apply: p => { p.absReflect = true; } },
  { id: 't_secondward',tier: 2, name: '二次守墓', nameEn: 'Second Ward',  desc: '每层第一次绝对防御冷却缩短 50%', descEn: 'First Aegis per floor: CD -50%', apply: p => { p.absFirstCut = true; } },
  // 五、跳跃/平台类
  { id: 't_doublejump',tier: 2, name: '幽影二段跳', nameEn: 'Shadow Double',desc: '获得二段跳；二段跳后 0.5 秒内普攻 +15%', descEn: 'Double jump; +15% atk after DJ', apply: p => { p.doubleJump = true; p.djAtkBonus = true; } },
  { id: 't_tombdash',  tier: 1, name: '墓风冲刺', nameEn: 'Tomb Dash',    desc: '空中获得一次短冲刺，冲刺后无敌 0.2 秒，冷却 3 秒', descEn: 'Air dash: invuln 0.2s, CD 3s', apply: p => { p.airDash = true; } },
  { id: 't_starfall',  tier: 1, name: '坠星落地', nameEn: 'Star Fall',    desc: '高处落地产生冲击波，伤害随下落高度提升', descEn: 'High fall → shock scaling w/ height', apply: p => { p.starFall = true; } },
  { id: 't_stomprebound',tier:1,name: '踩魂反弹', nameEn: 'Soul Stomp',   desc: '踩踏敌人造成伤害并反弹，同时刷新二段跳', descEn: 'Stomp foes: dmg + refresh DJ', apply: p => { p.stomp = true; } },
  { id: 't_climb',     tier: 1, name: '边缘攀爬', nameEn: 'Edge Climb',   desc: '平台边缘攀爬速度 +50%；攀爬后首次普攻 +20%', descEn: 'Climb +50%, first atk after +20%', apply: p => { p.climbBoost = true; } },
  { id: 't_airhunter', tier: 1, name: '空中猎手', nameEn: 'Air Hunter',   desc: '空中普攻和技能伤害 +20%', descEn: 'Air atk & skill +20%', apply: p => { p.airHunter = true; } },
  { id: 't_feather',   tier: 0, name: '轻羽坠墓', nameEn: 'Feather Fall', desc: '坠落伤害 -50%；落地后移速 +20% 持续 2 秒', descEn: 'Fall dmg -50%, +20% spd after land', apply: p => { p.feather = true; } },
  { id: 't_floatplat', tier: 2, name: '浮空石台', nameEn: 'Floating Platform',desc: '每层开始生成一个临时平台，可站立 3 秒，冷却 10 秒', descEn: 'Per floor: temp platform 3s', apply: p => { p.platformPerFloor = true; } },
  { id: 't_jumpember', tier: 1, name: '跳跃余烬', nameEn: 'Jump Ember',   desc: '跳跃或二段跳留下短暂火焰，触碰敌人造成灼烧', descEn: 'Jump leaves fire (burn)', apply: p => { p.jumpFire = true; } },
  { id: 't_periljump', tier: 2, name: '险境腾跃', nameEn: 'Peril Leap',   desc: '受击后 0.5 秒内跳跃获得短暂无敌，冷却 8 秒', descEn: 'After hit: jump → invuln, CD 8s', apply: p => { p.hitInvuln = true; } },
  // 六、爬塔/生存类
  { id: 't_climberbreath',tier:1,name: '攀塔者之息', nameEn: 'Climber Breath',desc: '每层开始回复 15% 最大生命', descEn: 'Heal 15% HP each floor', apply: p => { p.floorHeal += 15; } },
  { id: 't_tombvault', tier: 1, name: '墓层宝库', nameEn: 'Tomb Vault',   desc: '每层额外生成一个宝箱或掉落，稀有度略升', descEn: 'Extra chest / drop per floor', apply: p => { p.extraChest = true; } },
  { id: 't_elitehunt', tier: 2, name: '精英猎杀', nameEn: 'Elite Hunt',   desc: '对精英和 BOSS 伤害 +15%；击杀回复 10% 生命', descEn: 'Elite/Boss +15%, kill heal 10%', apply: p => { p.eliteDmg = 0.15; p.eliteKillHeal = true; } },
  { id: 't_firstward', tier: 2, name: '首伤免疫', nameEn: 'First Ward',   desc: '每层第一次受伤减免 80%', descEn: 'First hit each floor -80%', apply: p => { p.firstHitImmune = true; } },
  { id: 't_reroll',    tier: 2, name: '命运重掷', nameEn: 'Fate Reroll',  desc: '每关天赋五选一可刷新一次，每层限 1 次', descEn: 'Reroll talent offer 1/floor', apply: p => { p.rerollTalent = true; } },
  { id: 't_curseswap', tier: 2, name: '诅咒换力', nameEn: 'Curse Swap',   desc: '选一个诅咒天赋，换取一个额外强力天赋', descEn: 'Take a curse for an extra talent', apply: p => { p.curseSwap = true; } },
  { id: 't_warmremain',tier: 1, name: '层间余温', nameEn: 'Warm Remnant',desc: '进入新层保留最多 30% 护盾或部分增益', descEn: 'Keep up to 30% shield between floors', apply: p => { p.keepShield = true; } },
  { id: 't_mappeek',   tier: 1, name: '地图窥视', nameEn: 'Map Peek',     desc: '显示本层陷阱、敌人和宝箱的轮廓', descEn: 'Reveal traps/enemies/chests', apply: p => { p.mapReveal = true; } },
  { id: 't_deathecho', tier: 2, name: '死亡回响', nameEn: 'Death Echo',   desc: '每层一次，致命伤时保留 1 点生命并获得 1 秒无敌', descEn: 'Once/floor: survive at 1 HP +1s invuln', apply: p => { p.deathWard = true; } },
  { id: 't_blackmarket',tier: 2,name: '塔中黑市', nameEn: 'Tower Market', desc: '每 3 层出现一次黑市，可购买或替换天赋', descEn: 'Black market every 3 floors', apply: p => { p.blackMarket = true; } },
];

// 敌人（HP 按文档怪物经验量级下调，配合 6 点小刀起手）
const ENEMY_TYPES = {
  // V80：每类怪挂一组「复杂机制」标签，具体行为在 update() 的敌人 AI 分支里实现
  //   charge 蓄力冲锋 / blink 闪现包夹 / summon 召唤小怪 / fan 扇形弹幕 / split 死亡分裂
  slime:  { img: 'slime',  label: '史莱姆',   labelEn: 'Slime',     hp: 16, dmg: 7,  speed: 26, range: 34,  interval: 1.5, scale: 4.0, color: '#7fe08a', split: true },
  bat:    { img: 'bat',    label: '蝠魔',     labelEn: 'Bat Fiend', hp: 12, dmg: 6,  speed: 54, range: 32,  interval: 1.2, scale: 3.6, color: '#d6a06a', fly: true, blink: true },
  spider: { img: 'spider', label: '穴蛛',     labelEn: 'Cave Spider', hp: 26, dmg: 9,  speed: 34, range: 36,  interval: 1.4, scale: 4.4, color: '#c89a72', charge: true, split: true },
  skull:  { img: 'skull',  label: '骸骨兵',   labelEn: 'Skeleton',  hp: 32, dmg: 11, speed: 30, range: 40,  interval: 1.6, scale: 4.2, color: '#dfe6ef', blink: true },
  crab:   { img: 'crab',   label: '赤甲精英', labelEn: 'Red Elite', hp: 58, dmg: 14, speed: 22, range: 44,  interval: 1.8, scale: 5.0, color: '#ff6b5a', elite: true, charge: true, summon: 'slime' },
  mage:   { img: 'mage',   label: '邪术师',   labelEn: 'Warlock',   hp: 24, dmg: 9,  speed: 18, range: 180, interval: 2.2, scale: 4.2, color: '#b98cff', ranged: true, fan: 3, summon: 'bat' },
  boss:   { img: 'boss',   label: '层主',     labelEn: 'Warden',    hp: 210,dmg: 20, speed: 16, range: 56,  interval: 1.8, scale: 7.0, color: '#ff9f43', boss: true, ranged: true, fan: 3, summon: 'slime' },
  king:   { img: 'boss',   label: '旧王残影', labelEn: 'Old King',  hp: 260,dmg: 22, speed: 18, range: 60,  interval: 1.7, scale: 7.2, color: '#c9a0ff', boss: true, ranged: true, fan: 5, summon: 'bat' },
};
const EXP_DROP = f => f <= 3 ? { n: 12, e: 35, b: 120 } : f <= 6 ? { n: 18, e: 50, b: 160 } : { n: 26, e: 70, b: 200 };

// 10 层名称（复用原 5 关名，扩展为 10 层）
const FLOORS = [
  { name: '底层回廊', nameEn: 'Bottom Hall',  color: '#8fd8a0' },
  { name: '石砖前厅', nameEn: 'Stone Hall',   color: '#9fd8b0' },
  { name: '熔炉回廊', nameEn: 'Furnace Walk', color: '#ffab5c' },
  { name: '暗灯夹层', nameEn: 'Dim Lamp',     color: '#c8a0e0' },
  { name: '蛛巢深井', nameEn: 'Spider Well',  color: '#c89a72' },
  { name: '骸骨墓室', nameEn: 'Ossuary',      color: '#cfd8e8' },
  { name: '名单分支', nameEn: 'Roster Fork',  color: '#a8c0e8' },
  { name: '黑市阶梯', nameEn: 'Market Stair', color: '#e8c898' },
  { name: '王座之前', nameEn: 'Before Throne',color: '#ff9f43' },
  { name: '封灯之顶', nameEn: 'Lamp Top',     color: '#ffd76e' },
];
const FLOOR_NODES = FLOORS.map((s, i) => ({ x: 18 + (i % 5) * 124, y: 92 + Math.floor(i / 5) * 110, w: 104, h: 96 }));

// 三套支线（剧情.docx + 表 24）
const SIDES = {
  forge: { id: 'forge', floor: 3, name: '熔炉的钥匙', nameEn: 'The Furnace Key',
    lines: ['塔不是石头。', '塔是机器。', '给我三枚炉钉。'],
    linesEn: ['The tower is not stone.', 'It is a machine.', 'Bring me three rivets.'],
    reveal: '下次你死，它还会变。', revealEn: 'Next time you die, it will change.',
    item: '炉钉', itemEn: 'Rivet',
    opts: ['optForgeA', 'optForgeB'] },
  oil: { id: 'oil', floor: 5, name: '盲灯的油', nameEn: 'Oil for the Blind Lamp',
    lines: ['灯灭了。', '帮我找油。', '油里有我的记忆。'],
    linesEn: ['The lamp died.', 'Find me oil.', 'My memory is in the oil.'],
    reveal: '你身上的护盾，是旧王的。', revealEn: 'That shield of yours is the Old King\'s.',
    item: '灯油', itemEn: 'Lamp Oil',
    opts: ['optOilA', 'optOilB'] },
  roster: { id: 'roster', floor: 7, name: '守卫的名单', nameEn: 'The Guard Roster',
    lines: ['帮我找名单。', '名单是假的。', '我只想知道谁还活着。'],
    linesEn: ['Find me the roster.', 'The roster is fake.', 'I just want to know who lives.'],
    reveal: '你是塔写出来的回响。', revealEn: 'You are an echo the tower wrote.',
    reveal2: '那也算留下了痕迹。', reveal2En: 'That still leaves a mark.',
    item: '名单', itemEn: 'Roster',
    opts: ['optRosterA', 'optRosterB'] },
};

// 剧情三幕台词（每句 ≤14 字，2—3 句一段）
const STORY = {
  intro: [
    { who: '', zh: ['灯灭了。石阶是湿的。'], en: ['The lamp went out. The steps are wet.'] },
    { who: '', zh: ['第三级上洒了油，还没干。'], en: ['Oil on the third step. Still wet.'] },
    { who: '', zh: ['刚才数到哪儿了？'], en: ['Where was I in the count?'] },
    { who: '', zh: ['算了。走吧。'], en: ['Never mind. Just walk.'] },
    { who: '', zh: ['身后有脚步，慢了半拍。'], en: ['Footsteps behind. Half a beat late.'] },
  ],
  deathFirst: { zh: ['灯灭了；石阶还湿着', '塔会重组，记忆留下'], en: ['The lamp went out — the steps are still wet', 'the tower reforms, memory stays'] },
  deathLater: { zh: ['又倒在这里，塔照旧重组', '你却记得更多'], en: ['You fell here again — the tower reforms as always', 'yet you remember more'] },
  floor3: { who: 'watcher', zh: ['每 3 层一个层主。', '击败后得一枚灯芯。'], en: ['A Warden every 3 floors.', 'Beat it, take a wick.'] },
  floor7: { who: 'recorder', zh: ['你是塔写出来的回响。'], en: ['You are an echo the tower wrote.'] },
  king: { who: 'foe', zh: ['你每次死亡，', '都是我放你回来。'], en: ['Every death of yours', 'was me sending you back.'] },
  ending: { zh: ['封灯亮起，地牢崩塌，', '你走了出去。'], en: ['The lamp lights, the dungeon falls,', 'you walk out.'] },
};

// V26：开场改为「按任意键继续」的拍推进后，原自动总时长 INTRO_DUR 已无引用，移除
// V21 开场分镜：5 句台词，一句一个动作节拍，主角与层主都有编排
//   walk 走入 / look 停步低头 / idle 抬头喘息 / draw 亮械前压 / guard 回头戒备。
// V22：开场是「对峙」不是战斗——层主只用 fly / idle / walk 这类非攻击姿态，
//   不再摆出 staffCast（施法）/ forcePush（推力）攻击动作，也不会造成任何伤害。
//   只改表现（动作 / 站位 / 朝向 / 光效），不产生任何 UI 控件矩形，零遮挡审计不受影响。
// V23：整体放慢——每拍 2.2s → 2.8s（+27%），总时长 12s → 15s，
//   站位缓动、光晕呼吸、台词推进都跟着变慢，动作不再一闪而过。
const INTRO_BEAT_DUR = 2.8;
const INTRO_BEATS = [
  { act: 'walk',  boss: 'fly',   px: -8, face:  1, fx: 'step',  ring: false },
  { act: 'look',  boss: 'idle',  px:  0, face:  1, fx: 'look',  ring: false },
  { act: 'idle',  boss: 'fly',   px:  5, face:  1, fx: 'turn',  ring: false },
  { act: 'draw',  boss: 'walk',  px: 12, face:  1, fx: 'draw',  ring: true  },
  { act: 'guard', boss: 'idle',  px:  7, face: -1, fx: 'alert', ring: true  },
];

// ───────────────────── 3. 音效 ─────────────────────
// V81：音色表提到模块常量——原先 play() 每次调用都重建整张 14 组表，现只读共享
const SOUND_CFG = {
  attack: [420, 180, 0.09, 'sawtooth', 0.10], hit: [160, 70, 0.10, 'square', 0.13],
  hurt: [220, 90, 0.16, 'sawtooth', 0.15], fire: [300, 620, 0.22, 'sine', 0.11],
  thunder: [900, 90, 0.34, 'sawtooth', 0.15], guard: [520, 700, 0.16, 'triangle', 0.10],
  super: [380, 880, 0.38, 'triangle', 0.13], jump: [300, 560, 0.12, 'square', 0.07],
  land: [130, 55, 0.12, 'triangle', 0.11], win: [520, 780, 0.28, 'sine', 0.11],
  lose: [260, 70, 0.55, 'triangle', 0.14], pick: [600, 940, 0.20, 'sine', 0.11],
  wick: [700, 1200, 0.5, 'sine', 0.13], whisper: [90, 60, 0.7, 'sine', 0.05],
};
const SOUND_FALLBACK = [300, 200, 0.1, 'sine', 0.08];
const Sound = {
  ac: null, muted: false,
  init() { if (!this.ac) { try { this.ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; } } if (this.ac.state === 'suspended') this.ac.resume().catch(() => {}); },
  mute(v) { this.muted = v; },
  play(kind) {
    if (this.muted || !this.ac) return;
    const ac = this.ac, now = ac.currentTime;
    const cfg = SOUND_CFG[kind] || SOUND_FALLBACK;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = cfg[3]; o.frequency.setValueAtTime(cfg[0], now);
    o.frequency.exponentialRampToValueAtTime(Math.max(40, cfg[1]), now + cfg[2]);
    g.gain.setValueAtTime(cfg[4], now); g.gain.exponentialRampToValueAtTime(0.0001, now + cfg[2]);
    o.connect(g); g.connect(ac.destination); o.start(now); o.stop(now + cfg[2] + 0.02);
  }
};

// ───────────────────── 4. 全局状态 + 跨局记忆 ─────────────────────
const G = {
  scene: 'loading', loadProgress: 0, time: 0,
  cover: { t: 0 }, fade: null,
  player: null, platforms: [], platformPattern: null,
  enemies: [], projectiles: [], particles: [], texts: [], effects: [], pickups: [], hazards: [],
  // V22：奖励房宝箱 + 怪物掉落的地面经验光点
  chest: null, expDrops: [],
  shake: 0, flash: 0, hitstop: 0, toast: { text: '', t: 0 },
  // V70：打击感非线性动画——命中镜头冲击。z*=punch-in 缩放(快拉近→轻微回弹→归位)，
  //   k*=沿击退方向的顿挫位移(easeOut 快速收敛)。两者都在有限时长内归零，静止时零变换。
  impact: { zT: 0, zDur: 0.3, zPeak: 0, kT: 0, kDur: 0.22, kMag: 0, kx: 0, ky: 0 },
  // V61 灵动岛通知：open=展开度(0 收起/1 展开)，big=全屏度(0/1)；want* 为目标态。
  // 三态统一手势：点击展开、上滑收回、下滑全屏；ptr/startY/swipeUp/swipeDown 跟踪手势。
  // autoT=自动展开后的收回倒计时(秒)，manual=用户手势接管后不再自动收回。
  island: { open: 0, big: 0, wantOpen: false, wantBig: false, ptr: null, startY: 0,
            swipeUp: false, swipeDown: false, autoT: 0, manual: false, pin: false,
            // V67：时间驱动缓动——oFrom/bFrom=本段起点值，tOpen/tBig=已走时间，durOpen/durBig=本段时长；
            // _wO/_wB=上一帧目标（检测翻转以启动新段），pop=展开瞬间的弹性缩放（仅视觉，不改命中几何）。
            oFrom: 0, bFrom: 0, tOpen: 0, tBig: 0, durOpen: 0, durBig: 0,
            // V70：vOpen/vBig=本段起点的速度（像素/秒，按 open/big 归一化量计），
            //   目标翻转时带入 Hermite 插值，令「展开中再下拉 / 收回中再展开」无速度突变。
            vOpen: 0, vBig: 0,
            _wO: 0, _wB: 0, pop: 0 },
  inputEnabled: true,
  // V11 调试：控件矩形收集（仅 test=1 使用，正常游玩不触发）
  _collectRects: false, _showRects: false, _rects: [],
  ptr: null,   // V16：指针逻辑坐标，仅用于背包按钮悬停态
  // V18 连续过渡动画：场景入场进度、各浮层进出进度、背包按钮 hover 插值、HP 显示值
  // V24：hover = 各按钮连续插值亮度（key=矩形签名），hoverTarget 由 render 期间登记、updateUI 推进
  ui: { sceneIn: 0, lastScene: 'loading', layers: {}, bagHover: 0, hpShown: null,
        hover: {}, hoverTarget: {}, press: {}, btnHits: [] },
  renderErrors: [],   // V18：渲染异常记录（自检用，正常游玩恒为空）
  // 局内
  floor: 1, roomIdx: 0, roomBudget: 3, room: null, doors: [], doorRerolls: 0, hubSel: -1,
  hubTargetX: null,
  // V80：同局内按楼层缓存房间进度。从高层回到已通关的低层时，已揭晓的门、
  //   已清空 / 已领奖的房间、层主标记与房间额度都原样恢复，不再重新洗牌。
  floorStates: {}, floorCleared: {}, curDoorIdx: -1,
  // V48：第 1 层新手教学——step 渐进，随玩家实际操作推进
  tut: { on: false, step: 0, seen: {}, t: 0 },
  // V32：进出场走位过场。step 序列按顺序播放，每步 {x0,x1,dur,face,alpha0,alpha1,onEnd}
  walk: null,
  // V38：选门点门→进门动画——正在进入的门序号与栅栏升起进度(0关→1全开)
  gateEnter: null,
  settingsOpen: false,
  codex: { open: false, tab: 'weapon', cat: 0, page: 0, sel: 0 },
  bag:   { open: false },   // V19：背包独立界面（与图鉴互斥，各自浮层独立淡入淡出）
  exp: 0, level: 1, expNext: expNeed(1), wicks: 0, kills: 0, runs: 0,
  runId: '',   // V81：本局 id——落盘快照用它标记归属，跨会话「继续上一局」按 id 校验
  materials: { iron: 0, ash: 0, blade: 0, dust: 0 },
  sideItems: { forge: 0, oil: 0, roster: 0 }, sideDone: [], sideCur: null, sideChosen: -1,
  talentOffers: [], talentBought: [], talentLocks: 0, talentPriceMul: 1,
  sealOffers: [], offerPhase: 'talent',
  rewardedUsed: 0, whispersUsed: 0, whisperCd: 0, amuletCrack: 0,
  spawnQueue: [], spawnTimer: 0, waveClearTimer: -1,
  story: null, intro: null, selectHover: -1,
  shop: null, rewardRoom: null, endingChoice: -1,
  // V23：交易房改为可游玩房间 —— 世界层商人 + 独立液态玻璃交易窗口
  merchant: null,
  trade: { open: false, hover: -1, sel: -1, lineT: 1, bought: false, flash: 0 },  // V50：sel=当前预览商品序号
  // 跨局（localStorage）：unlocked = 已解锁的最高层，默认仅第 1 层
  best: 0, unlocked: 1, inventory: { weapons: [], mats: {}, log: [] },
  unlockFlash: null, lockHint: 0,
  memory: { sides: [], runs: 0, best: 0, unlocked: 1 }, settings: { whisper: true, mechHints: true },
  gameoverFirst: true, deathUsedOnce: false,
};

function loadMem() {
  try {
    const m = JSON.parse(localStorage.getItem('echo_memory'));
    if (m && typeof m === 'object') G.memory = {
      sides: m.sides || [], runs: m.runs || 0, best: m.best || 0,
      unlocked: Math.max(1, Math.min(FLOORS.length, Math.floor(m.unlocked || 1))),
    };
    const s = JSON.parse(localStorage.getItem('echo_settings'));
    if (s && typeof s === 'object') G.settings = { whisper: s.whisper !== false, mechHints: s.mechHints !== false };
    G.best = G.memory.best || 0; G.runs = G.memory.runs || 0;
    G.unlocked = G.memory.unlocked;
    G.sideDone = [...G.memory.sides];
    LANG = localStorage.getItem('echo_lang') === 'en' ? 'en' : 'zh';
  } catch (e) { G.best = 0; }
}
function saveMem() {
  try {
    G.memory = { sides: [...G.sideDone], runs: G.runs, best: G.best, unlocked: G.unlocked };
    localStorage.setItem('echo_memory', JSON.stringify(G.memory));
    localStorage.setItem('echo_settings', JSON.stringify(G.settings));
    localStorage.setItem('echo_lang', LANG);
  } catch (e) {}
}
// ── V81：本局进度落盘（echo_run）────────────────────────────────────────
// 与隐私政策口径一致：进度只存本地 localStorage，带局 id + 版本号，
// 关掉标签页 / 切后台 / 清房 / 切层自动保存，下次打开可「继续上一局」。
//  死亡 / 通关 / 新开局清档；广告拦截与无痕模式下静默降级（写不进就照常玩）。
const RUN_SAVE_VER = 1;
function saveRunState() {
  try {
    if (!G.runId || !G.player) return;
    // 只在可游玩场景落盘：gameover / ending 是局已终，避免「死亡清档后 pagehide 又写回」
    const live = { hub: 1, playing: 1, room: 1, paused: 1, select: 1, settle: 1 };
    if (!live[G.scene]) return;
    if (G.room && G.doors && G.doors.length) syncRoomToDoor();
    if (G.floor && G.doors && G.doors.length) {
      G.floorStates[G.floor] = {
        doors: G.doors.map(cloneDoor),
        roomIdx: G.roomIdx, roomBudget: G.roomBudget,
        floorBossDone: !!G.floorBossDone,
        floorRoomPlan: G.floorRoomPlan ? G.floorRoomPlan.slice() : null,
        cleared: !!G.floorCleared[G.floor],
        lastTrapFloor: G.lastTrapFloor,
      };
    }
    const p = G.player;
    const sn = {
      floor: G.floor,
      player: { ...p, atkTarget: null },   // atkTarget 是敌人引用，序列化前摘除
      exp: G.exp, level: G.level, expNext: G.expNext,
      wicks: G.wicks, kills: G.kills, runs: G.runs,
      materials: G.materials, inventory: G.inventory,
      sideItems: G.sideItems, sideDone: [...G.sideDone],
      floorStates: G.floorStates, floorCleared: G.floorCleared,
      tut: G.tut, lastTrapFloor: G.lastTrapFloor,
      talentLocks: G.talentLocks, noNewSeal: G.noNewSeal || 0,
      rewardedUsed: G.rewardedUsed, whispersUsed: G.whispersUsed,
      whisperCd: G.whisperCd, amuletCrack: G.amuletCrack,
      fakeDoorHinted: !!G._fakeDoorHinted,
    };
    localStorage.setItem('echo_run', JSON.stringify({
      v: RUN_SAVE_VER, runId: G.runId, savedAt: Date.now(), sn,
    }));
  } catch (e) {}
}
function loadRunSave() {
  try {
    const d = JSON.parse(localStorage.getItem('echo_run'));
    if (!d || d.v !== RUN_SAVE_VER || !d.runId || !d.sn || !d.sn.player) return null;
    return d;
  } catch (e) { return null; }
}
function clearRunSave() {
  try { localStorage.removeItem('echo_run'); } catch (e) {}
}
/** 把落盘快照整局恢复到 G，并回到存档层的通道（继续上一局 / 回到存档点共用） */
function restoreRunState(sn) {
  if (!sn || !sn.player) return false;
  G.runId = sn.runId || G.runId;
  G.player = { ...sn.player, atkTarget: null };
  G.exp = sn.exp | 0; G.level = sn.level | 0;
  G.expNext = sn.expNext || expNeed(Math.max(1, G.level));
  G.wicks = sn.wicks | 0; G.kills = sn.kills | 0;
  if (typeof sn.runs === 'number') G.runs = sn.runs;
  G.materials = sn.materials || { iron: 0, ash: 0, blade: 0, dust: 0 };
  G.inventory = sn.inventory || { weapons: [], mats: {}, log: [] };
  G.sideItems = sn.sideItems || { forge: 0, oil: 0, roster: 0 };
  G.sideDone = Array.isArray(sn.sideDone) ? [...sn.sideDone] : [];
  G.sideCur = null; G.sideChosen = -1;
  G.floorStates = sn.floorStates || {}; G.floorCleared = sn.floorCleared || {};
  G.tut = sn.tut || { on: false, step: 0, seen: {}, t: 0 };
  G.lastTrapFloor = typeof sn.lastTrapFloor === 'number' ? sn.lastTrapFloor : -9;
  G.talentLocks = sn.talentLocks | 0; G.noNewSeal = sn.noNewSeal | 0;
  G.rewardedUsed = sn.rewardedUsed | 0; G.whispersUsed = sn.whispersUsed | 0;
  G.whisperCd = sn.whisperCd | 0; G.amuletCrack = sn.amuletCrack | 0;
  G._fakeDoorHinted = !!sn.fakeDoorHinted;
  // 跨房间瞬态清零，带着快照回到存档层的通道
  G.room = null; G.curDoorIdx = -1; G.rewards = [];
  G.talentOffers = []; G.sealOffers = []; G.lockedOffer = null;
  G.enemies.length = 0; G.projectiles.length = 0; G.pickups.length = 0;
  G.chest = null; G.expDrops.length = 0; G.merchant = null;
  G.trade.open = false; G.trade.hover = -1; G.trade.sel = -1;
  G.particles.length = 0; G.texts.length = 0; G.effects.length = 0;
  G.spawnQueue.length = 0; G.waveClearTimer = -1;
  G.walk = null; G.gateEnter = null; G.story = null; G.hubTargetX = null;
  held.left = held.right = false;
  slide.left = slide.right = slide.active = false; slide.dx = 0;
  G.floor = clamp(sn.floor || 1, 1, BAL.MAX_FLOOR);
  if (!restoreFloorState(G.floor)) {
    G.roomIdx = 0; G.roomBudget = BAL.ROOM_BUDGET(G.floor);
    G.floorBossDone = false; G.floorRoomPlan = roomTypesForFloor(G.floor);
    G.floorCleared[G.floor] = false; G.doors = [];
    makeDoors();
  }
  enterHub(true);
  return true;
}
/** boot 时尝试续档：有合法存档就直接「继续上一局」，否则走全新开局 */
function tryResumeSavedRun() {
  const d = loadRunSave();
  if (!d) return false;
  if (!restoreRunState(d.sn)) { clearRunSave(); return false; }
  if (islandLayer) {
    islandLayer.beginNewRun();
    islandLayer.pushBubble(
      { zh: '继续上一局 · 第 ' + G.floor + ' 层', en: 'Resumed · Floor ' + G.floor },
      { hold: 2.6, priority: 1, tag: 'resume_run' });
  }
  showToast(tr('resumedRun', G.floor), 2.0);
  return true;
}
// pagehide / 切后台自动落盘（隐私政策口径：进度只存本地）
try {
  window.addEventListener('pagehide', () => saveRunState());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveRunState();
  });
} catch (e) {}
// 通关第 N 层后解锁第 N+1 层：跨局保存，选层界面即时可见
function unlockFloor(n) {
  const f = Math.max(1, Math.min(FLOORS.length, Math.floor(n)));
  if (f <= G.unlocked) return;
  G.unlocked = f; G.unlockFlash = { floor: f, t: 2.6 }; saveMem();
}
function resetUnlock() { G.unlocked = 1; G.unlockFlash = null; saveMem(); }
loadMem();

// ───────────────────── 5. Poki SDK 封装（线性事件 + 广告位） ─────────────────────
const NOOP_SDK = {
  init: () => Promise.resolve(),
  gameLoadingFinished() {}, gameplayStart() {}, gameplayStop() {},
  commercialBreak(cb) { if (cb) cb(); return Promise.resolve(); },
  rewardedBreak() { return Promise.resolve(true); }, happyTime() {},
};
// V79：平台注入的 SDK 可能是半成品（广告拦截 / Inspector 预览 / 旧版注入），
//  缺方法或抛错都不该让游戏白屏。这里把 NOOP 能力补齐并绑定 this 后缓存。
let _sdkWrap = null, _sdkRaw = null;
const sdk = () => {
  const raw = (typeof window.PokiSDK !== 'undefined' && window.PokiSDK) ? window.PokiSDK : NOOP_SDK;
  if (raw === NOOP_SDK) return NOOP_SDK;
  if (raw === _sdkRaw && _sdkWrap) return _sdkWrap;
  _sdkRaw = raw;
  const w = {};
  for (const k of Object.keys(NOOP_SDK)) {
    w[k] = typeof raw[k] === 'function' ? raw[k].bind(raw) : NOOP_SDK[k];
  }
  // movePill / measure 等可选能力原样透传；缺失时留 undefined，由调用方 typeof 判断跳过
  for (const k of ['movePill', 'measure', 'happyTime']) {
    if (typeof raw[k] === 'function') w[k] = raw[k].bind(raw);
  }
  _sdkWrap = w;
  return w;
};
const Poki = {
  state: 'idle',
  init(done) { try { Promise.resolve(sdk().init()).then(done).catch(done); } catch (e) { done(); } },
  loadingFinished() { try { sdk().gameLoadingFinished(); } catch (e) {} },
  // 合规清单 B：移动端用 movePill() 把 Pill 下移到顶部 HUD 下方（y≈72/360，即 20%），避免遮挡目标面板与齿轮；
  // 非 Poki 环境（空 SDK / 桌面）静默跳过，不产生任何请求。
  placePill() {
    try {
      if (typeof window.PokiSDK === 'undefined' || typeof sdk().movePill !== 'function') return;
      if (IS_TOUCH) sdk().movePill(20, 0);
    } catch (e) {}
  },
  start() { if (this.state === 'playing') return; this.state = 'playing'; try { sdk().gameplayStart(); } catch (e) {} },
  stop() { if (this.state === 'idle') return; this.state = 'idle'; try { sdk().gameplayStop(); } catch (e) {} },
  // 只发信号、不自行计时；广告期间静音 + 禁用键盘（合规清单 B 铁律），结束后恢复原状
  async signalBreak() {
    const wasInput = G.inputEnabled; G.inputEnabled = false; Sound.mute(true);
    try { await Promise.resolve(sdk().commercialBreak(() => { Sound.mute(true); G.inputEnabled = false; })); }
    catch (e) {}
    Sound.mute(false); G.inputEnabled = wasInput;
  },
  async breakThen(fn) {
    this.stop();
    G.inputEnabled = false; Sound.mute(true);
    try { await Promise.resolve(sdk().commercialBreak(() => { Sound.mute(true); G.inputEnabled = false; })); }
    catch (e) {}
    Sound.mute(false); G.inputEnabled = true; if (fn) fn(); this.start();
  },
  // V79：breakThen 保留为 SDK 兼容入口，但「失败重开」已不再经此处插页——
  //  死亡重开走 restartRun() 的立即路径，插页信号统一收口在 layer.resumeFromPause()。
  // 表 25：激励视频玩家主动、每局 ≤3 次；免费选项永远在主位；广告期间同样静音 + 锁键盘
  async rewarded(fn) {
    if (G.rewardedUsed >= BAL.REWARD_MAX) return false;
    G.rewardedUsed++;
    const wasInput = G.inputEnabled; G.inputEnabled = false; Sound.mute(true);
    let ok = true;
    try { const r = await Promise.resolve(sdk().rewardedBreak(() => { Sound.mute(true); G.inputEnabled = false; })); ok = r !== false; }
    catch (e) { ok = true; }
    Sound.mute(false); G.inputEnabled = wasInput;
    if (ok && fn) fn();
    return ok;
  }
};

// ───────────────────── 6. 资源 ─────────────────────
const ASSETS = {
  bg: 'background.png', platform: 'platform.png', player: 'player.png',
  slime: 'enemy_slime.png', bat: 'enemy_bat.png', spider: 'enemy_spider.png',
  skull: 'enemy_skull.png', crab: 'enemy_crab.png', mage: 'npc_mage.png',
  boss: 'boss_lich.png', fxSlash: 'fx_slash.png', fxBolt: 'fx_bolt.png', fxBurst: 'fx_burst.png',
};
const IMG = {}, EMBEDDED = window.GAME_ASSETS || {};
// V79：首包渐进解码——13 张内嵌贴图不再一次性并发解码（主线程同时解 1280×720 背景
//  与精灵图集会卡顿）。首屏只等 5 张必需图，其余逐帧后台解码，不阻塞「2 秒进玩法」。
//  缺图时 drawImg() 有兜底，游戏照常可玩。
const FIRST_PAINT_ASSETS = ['bg', 'platform', 'player', 'slime', 'bat'];
function loadAssets(onProgress) {
  const list = Object.entries(ASSETS);
  const first = list.filter(([k]) => FIRST_PAINT_ASSETS.includes(k));
  const rest = list.filter(([k]) => !FIRST_PAINT_ASSETS.includes(k));
  let done = 0;
  const loadOne = ([key, name], report) => new Promise(resolve => {
    const im = new Image();
    im.decoding = 'async';
    im.onload = im.onerror = () => {
      IMG[key] = im; done++;
      if (report) onProgress(Math.min(1, done / first.length));
      resolve();
    };
    try { im.src = EMBEDDED[name] || ('assets/' + name); } catch (e) { resolve(); }
  });
  // 首屏就绪即返回；其余贴图后台逐张解码（避免再次并发挤占主线程）
  const ready = Promise.all(first.map(e => loadOne(e, true))).then(() => onProgress(1));
  ready.then(() => {
    let i = 0;
    const step = () => {
      if (i >= rest.length) return;
      Promise.resolve(loadOne(rest[i++], null)).then(() => {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(step); else step();
      });
    };
    step();
  });
  return ready;
}

function drawImg(key, x, y, w, h) {
  const im = IMG[key];
  if (!im || !im.complete || !im.naturalWidth) return;
  // 用户提供的 3x / 8x 高清贴图降采样时用双线性，避免近邻锯齿；
  // 其余 16x16 像素小图仍走最近邻，保持像素风硬边。
  const hd = im.naturalWidth > 64;
  if (hd) ctx.imageSmoothingEnabled = true;
  try { ctx.drawImage(im, x, y, w, h); } catch (e) {}
  if (hd) ctx.imageSmoothingEnabled = false;
}
// V77：灵动岛 Poki 适配层实例（末尾实例化；首帧 resize 走 fallback）
let islandLayer = null;

// V65/V77：自适应 UI——有 layer 时用其 viewport（竖屏优先 + 避让刘海/安全区），
//  无 layer 时回退到 visualViewport 原始计算。
function resize() {
  let w, h, ox, oy, s;
  if (islandLayer) {
    const vp = islandLayer.viewport();
    w = vp.w; h = vp.h; ox = vp.ox; oy = vp.oy; s = vp.s;
    islandLayer.applyIslandGeometry(ISLAND);
    ISLAND_GAP_CX = islandLayer.centerX();
  } else {
    const vv = window.visualViewport;
    if (vv && vv.width && vv.height) {
      w = vv.width; h = vv.height; ox = vv.offsetLeft || 0; oy = vv.offsetTop || 0;
    } else {
      w = window.innerWidth; h = window.innerHeight;
    }
    s = Math.max(0.1, Math.min(w / W, h / H));
  }
  canvas.style.width = (W * s) + 'px'; canvas.style.height = (H * s) + 'px';
  canvas.style.left = (ox + (w - W * s) / 2) + 'px';
  canvas.style.top = (oy + (h - H * s) / 2) + 'px';
  // 旋转劝退提示由 layer.disableRotateGate() 永久隐藏，不再按竖屏显示
}
window.addEventListener('resize', resize);
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', resize);
  window.visualViewport.addEventListener('scroll', resize);
}
window.addEventListener('orientationchange', () => setTimeout(resize, 60));
resize();

// ───────────────────── 7. 输入 ─────────────────────
const KEYMAP = {
  a: 'left', arrowleft: 'left', d: 'right', arrowright: 'right',
  j: 'attack', u: 'attack', ' ': 'jump', w: 'jump', arrowup: 'jump',
  k: 'guard', shift: 'guard', l: 'superGuard', c: 'superGuard',
  q: 'q', '1': 'q', e: 'e', '2': 'e', r: 'r', '3': 'r',
  p: 'pause', escape: 'pause', enter: 'confirm', tab: 'lang', b: 'backToSelect',
};
const held = { left: false, right: false };
const slide = { left: false, right: false, active: false, startX: 0, dx: 0 };

const MOVE_ZONE = { x: 8, y: 286, w: 132, h: 64 };
const SKILL_BAR = { x: 150, y: 296, w: 322, h: 52 };
const SKILL_ORDER = ['q', 'e', 'r', 'guard', 'superGuard'];
const SLOTS = SKILL_ORDER.map((id, i) => ({ id, x: SKILL_BAR.x + i * 64.4, y: SKILL_BAR.y, w: 64, h: 52, groupEnd: i === 2 }));
const ATTACK_BTN = { cx: 520, cy: 322, r: 26 };
const JUMP_BTN = { cx: 586, cy: 322, r: 26 };
const CARDS = [0, 1, 2].map(i => ({ x: 70 + i * 185, y: 108, w: 130, h: 156 }));
const LANG_BTN = { x: 277, y: 8, w: 86, h: 24 };          // 仅开场中央按钮沿用
// 设置按钮：右上角齿轮；语言切换收进设置面板，开场仍保留中央语言按钮
const SETTINGS_BTN = { x: 578, y: 8, w: 36, h: 26 };   // 右上角独立齿轮：右侧目标面板收窄至此(570)以避让，互不重叠
// V81：隐私政策外链（Poki 合规）——设置页可点，新开标签打开已托管政策页
const PRIVACY_URL = 'https://poki.com/privacy';
const SETTINGS_PANEL = { x: 186, y: 40, w: 268, h: 272 };
const SET_BTNS = {
  // V81：两列紧凑排布——窄按钮自动缩字（drawTextButton + fitFont），小屏不截断
  lang:    { x: 214, y: 82,  w: 100, h: 26 },
  sfx:     { x: 318, y: 82,  w: 108, h: 26 },
  bag:     { x: 214, y: 112, w: 100, h: 26 },
  codex:   { x: 318, y: 112, w: 108, h: 26 },
  pause:   { x: 214, y: 142, w: 100, h: 26 },
  cont:    { x: 318, y: 142, w: 108, h: 26 },
  mech:    { x: 214, y: 172, w: 100, h: 26 },   // V81：机制提示 开 / 关
  replay:  { x: 318, y: 172, w: 108, h: 26 },   // V81：重看一遍
  privacy: { x: 214, y: 202, w: 212, h: 26 },   // V81：Privacy Policy（Poki 合规）
  close:   { x: 214, y: 232, w: 212, h: 26 },
};
const CODEX = { x: 40, y: 40, w: 560, h: 282 };
const CODEX_PER = 8;
const CODEX_BTN = {
  tabW:  { x: 54,  y: 70, w: 92, h: 22 },
  tabM:  { x: 152, y: 70, w: 92, h: 22 },
  bag:   { x: 420, y: 70, w: 92, h: 22 },     // V19：跳到背包
  close: { x: 520, y: 70, w: 68, h: 22 },
  prev:  { x: 200, y: 292, w: 76, h: 22 },
  next:  { x: 304, y: 292, w: 76, h: 22 },
  equip: { x: 424, y: 272, w: 164, h: 26 },
};
// V19：背包独立界面 —— 与图鉴同骨架、互斥显示，但只呈现「已持有」内容
const BAG = { x: 40, y: 40, w: 560, h: 282 };
const BAG_BTN = {
  codex: { x: 424, y: 70, w: 88, h: 22 },
  close: { x: 520, y: 70, w: 68, h: 22 },
};
const BAG_CARD = {
  equip: { x: 52,  y: 100, w: 168, h: 172 },
  mats:  { x: 228, y: 100, w: 176, h: 172 },
  log:   { x: 412, y: 100, w: 176, h: 172 },
};
const CODEX_CAT = { x: 52, y: 100, w: 138, rowH: 13 };
const CODEX_LIST = { x: 200, y: 100, w: 212, rowH: 22 };
const DIALOG = { x: 66, y: 246, w: 508, h: 82 };       // 对话框（用户 UI 层）
// 过场动画把人物整体上移：脚底从 GROUND_Y(286) 抬到 206，落在对话框上沿(246)之上，
// 名牌、语言按钮、对话框等 UI 控件都不会再压到动画中的人物。仅作用于渲染，不改物理数据。
const CUT_LIFT = 80;
// UI 双层设计语言
//  L1 面向用户：液态玻璃（glass / softText），半透明、折射高光
//  L2 面向游戏角色（世界内）：阴暗地牢风，石 / 木 / 铁 + 暖灯色，无玻璃折射
const UI_WORLD = {
  stone: '#4a4657', stoneLit: '#6a6478', wood: '#2a1e18', woodLit: '#4a3626',
  iron: '#3a3440', ink: '#0b0810', lamp: '#ffb45c', lampSoft: '#e8c890',
  text: '#e6d4b4', textDim: '#a08f78',
};
const LANG_BTN_MID = { x: 274, y: 202, w: 92, h: 30 };
const BTN_ROW = [0, 1, 2].map(i => ({ x: 96 + i * 152, y: 176, w: 138, h: 34 }));
const BTN_SIDE = [{ x: 96, y: 214, w: 200, h: 34 }, { x: 344, y: 214, w: 200, h: 34 }];
const BTN_REWARD = { x: 420, y: 214, w: 150, h: 34 };
const BTN_LEAVE = { x: 240, y: 296, w: 160, h: 32 };
const BTN_SETTING = { x: 210, y: 196, w: 220, h: 28 };
// 支线房：二选一 / 激励 / 离开分三行，互不重叠
const BTN_SIDE_A = { x: 56, y: 206, w: 250, h: 34 };
const BTN_SIDE_B = { x: 334, y: 206, w: 250, h: 34 };
const BTN_SIDE_VIDEO = { x: 200, y: 250, w: 220, h: 28 };   // 合规清单 C：奖励按钮尺寸小于普通选项(250×34)，且位于其下方
const BTN_SHOP_REFRESH = { x: 420, y: 224, w: 150, h: 34 };
// 合规清单 C：死亡界面同时提供普通「重组」按钮（主位、更大、位于上方）与奖励按钮（次位、更小、下方带影片图标）
const BTN_RETRY_MAIN = { x: 150, y: 208, w: 340, h: 36 };
const BTN_MEMSOLID = { x: 190, y: 252, w: 260, h: 30 };
// V66：灵动岛退出键已删除——房间改由左右两侧「通道」走出，岛仅作通知/教程状态
// V44/V49 奖励房三选一：三个道具平台（道具贴图）+ 中间平台上方「全都拿」视频按钮 + 贴图/名称/属性确认框
const RW_PLATS = [
  { x: 74,  y: PLATFORM_LAYERS[0], w: 150 },   // 左
  { x: 245, y: PLATFORM_LAYERS[0], w: 150 },   // 中（上方挂"全都拿"）
  { x: 416, y: PLATFORM_LAYERS[0], w: 150 },   // 右
];
const RW_BTN_ALL = { x: 250, y: 118, w: 140, h: 26 };         // 中间平台继续往上：看视频三件全拿（金色、带图标）
const RW_CONFIRM = { x: 168, y: 96, w: 304, h: 168 };         // 领取确认框
const RW_BTN_YES = { x: 190, y: 234, w: 130, h: 28 };         // 确认领取（V49：下移给贴图/名称/属性留空间）
const RW_BTN_NO  = { x: 320, y: 234, w: 130, h: 28 };         // 再想想
// ── V50 交易窗口：左侧商品点击选中，右侧预览（贴图 / 放大名称 / 详细属性），
//    底部独立购买按钮。所有子矩形都被 TRADE 主面板包含，彼此之间零重叠（审计 source of truth）。
const TRADE = { x: 52, y: 38, w: 536, h: 286 };
const TRADE_ROW = [0, 1, 2].map(i => ({ x: 66, y: 96 + i * 54, w: 206, h: 46 }));  // 左列商品卡（点击选中）
const TRADE_FACE = { x: 514, y: 50, w: 56, h: 38 };        // 商人头像（右上标题栏）
const TRADE_PREVIEW = { x: 284, y: 96, w: 288, h: 150 };   // 右侧预览卡（纯绘制，不登记按钮矩形）
const TRADE_BUY = { x: 430, y: 252, w: 142, h: 30 };       // 独立购买按钮
const TRADE_CLOSE = { x: 66, y: 284, w: 120, h: 30 };
const TRADE_REFRESH = { x: 196, y: 284, w: 170, h: 30 };
// 通道房间：五道房门 + 右下角退出通道（延续「右下角通道链接」设定）
// V32：由 3 道扩为 5 道；标准站位改到最左侧（x=56），选门 / 回廊都从此走入
const HUB_GATES = [108, 204, 300, 396, 492].map(x => ({ x, y: GROUND_Y }));
const HUB_EXIT_GATE = { x: 596, y: GROUND_Y };
const HUB_STAND_X = 56;     // 选门画面标准站位（最左侧通道旁）
const HUB_ENTER_X = 20;     // 走进选门画面 / 房间的起始点（画面最左侧通道）
// V32：房间内左右通道门 —— 左门恒为入口，右门为出口（完成任务后才开启）
const ROOM_LEFT_GATE = 34, ROOM_RIGHT_GATE = 606;
const BTN_END_A = { x: 110, y: 236, w: 180, h: 40 };
const BTN_END_B = { x: 350, y: 236, w: 180, h: 40 };
const SIDE_DOTS = [{ x: 151, y: 142 }, { x: 301, y: 142 }, { x: 451, y: 142 }];

const ACTIONS = [
  { id: 'attack',     name: '普攻',   nameEn: 'Slash',  key: 'J', cd: 0.45, icon: 'fxSlash', color: '#ffb45c' },
  { id: 'guard',      name: '普通防御', nameEn: 'Guard', key: 'K', cd: BAL.GUARD_CD, icon: 'shield', color: '#79c8ff' },
  { id: 'superGuard', name: '绝对防御', nameEn: 'Aegis', key: 'L', cd: BAL.ABS_CD, icon: 'super', color: '#ffd76e' },
  { id: 'q',          name: '火花刻印', nameEn: 'Spark',  key: 'Q', cd: 3.2, icon: 'fxBurst', color: '#ff7a45' },
  { id: 'e',          name: '霜步',   nameEn: 'Frost',  key: 'E', cd: 7, icon: 'fxBolt', color: '#8ad4ff' },
  { id: 'r',          name: '回声',   nameEn: 'Echo',   key: 'R', cd: BAL.ECHO_CD, icon: 'fxSlash', color: '#c9a0ff' },
];
const ACTION_BY_ID = Object.fromEntries(ACTIONS.map(a => [a.id, a]));

window.addEventListener('keydown', e => {
  if (islandLayer) islandLayer.firstInput();
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' ', 'tab'].includes(k)) e.preventDefault();
  Sound.init();
  if (!G.inputEnabled) return;
  // V50：交易窗口打开时拦截键盘，1/2/3 选中预览，Enter/空格购买，Esc/P/B 收起窗口
  if (G.trade.open) {
    if (k === 'escape' || k === 'p' || k === 'b') closeTrade();
    else if (/^[123]$/.test(e.key)) {
      const i = Number(e.key) - 1;
      if (!(G.shop && (G.shop.bought || []).includes(i))) { G.trade.sel = i; Sound.play('pick'); }
    }
    else if ((k === 'enter' || k === ' ') && G.trade.sel >= 0) tradeBuy(G.trade.sel);
    return;
  }
  // V44：奖励房领取确认框——Enter 确认、Esc/其它取消
  if (G.scene === 'playing' && G.rewardRoom && G.rewardRoom.confirm >= 0) {
    if (k === 'enter' || k === ' ') takeRewardItem(G.rewardRoom.confirm);
    else G.rewardRoom.confirm = -1;
    return;
  }
  if (G.bag.open) {
    if (k === 'escape' || k === 'p' || k === 'b' || k === 'enter') G.bag.open = false;
    return;
  }
  if (G.codex.open) {
    if (k === 'escape' || k === 'p' || k === 'b' || k === 'enter') G.codex.open = false;
    return;
  }
  if (G.settingsOpen) {
    if (k === 'escape' || k === 'p') G.settingsOpen = false;
    else if (k === 'tab') toggleLang();
    return;
  }
  // V32：hub 五道门用 1—5；结算 / 剧情 / 结局选项仍是 1—3
  if (G.scene === 'hub' && /^[1-5]$/.test(e.key)) {
    pickCard(Number(e.key) - 1); return;
  }
  if ((G.scene === 'settle' || G.scene === 'room' || G.scene === 'ending') && /^[123]$/.test(e.key)) {
    pickCard(Number(e.key) - 1); return;
  }
  // V26：开场「按任意键继续」——任意键推进下一拍分镜；Esc 跳过整段，Tab 保持语言切换
  if (G.scene === 'intro') {
    if (k === 'escape') { skipIntro(); return; }
    if (k === 'tab') { toggleLang(); return; }
    introAdvance(); return;
  }
  // 合规清单 A：剧情过场 Esc 跳过
  if (G.scene === 'story') {
    if (k === 'escape') { skipStory(); return; }
    if (k === 'tab') { toggleLang(); return; }
    advanceStory(); return;
  }
  const act = KEYMAP[k]; if (!act) return;
  if (e.repeat && act !== 'left' && act !== 'right') return;
  if (G.scene === 'cover' && (act === 'confirm' || act === 'jump' || act === 'attack')) { enterFromCover(); return; }
  if (act === 'lang') { toggleLang(); return; }
  if (act === 'backToSelect' && G.scene === 'gameover') { backToSelect(); return; }
  if (G.scene === 'hub' && (act === 'backToSelect' || act === 'pause')) { exitHub(); return; }
  if (G.scene === 'hub' && (act === 'left' || act === 'right' || act === 'jump')) return;
  if (act === 'left' || act === 'right') { held[act] = true; return; }
  if (act === 'jump') { doJump(); return; }
  if (act === 'pause') { togglePause(); return; }
  if (act === 'confirm') { handleConfirm(); return; }
  useAction(act);
});
window.addEventListener('keyup', e => {
  const act = KEYMAP[e.key.toLowerCase()];
  if (act === 'left' || act === 'right') held[act] = false;
});
window.addEventListener('blur', () => {
  held.left = held.right = false;
  slide.left = slide.right = slide.active = false; slide.dx = 0; slide.id = null;
  G.ptr = null;
});
window.addEventListener('wheel', e => e.preventDefault(), { passive: false });

function logicalPos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H };
}
function applySlide() { slide.left = slide.dx < -10; slide.right = slide.dx > 10; }

canvas.addEventListener('pointerdown', e => {
  if (islandLayer) islandLayer.firstInput();
  e.preventDefault(); Sound.init();
  if (!G.inputEnabled) return;
  const p = logicalPos(e);
  // V62：按钮按压反馈——命中上一帧登记的任一按钮即触发弹性缩放
  for (const h of G.ui.btnHits) { if (inRect(p, h.r)) { G.ui.press[h.key] = 1; break; } }
  // V62 灵动岛优先（三态统一手势）：点击=展开(再点缩回)、上滑=收回、下滑=全屏。
  // 手动点击即接管，取消 3 秒自动收回；具体滑动交给 pointermove/endPointer 判定。
  // V66：退出键已删除，整块岛统一响应手势，不再为退出按钮留特例。
  const isl = G.island;
  if (inRect(p, islandRect()) && !G._collectRects) {
    isl.ptr = e.pointerId; isl.startY = p.y; isl.swipeUp = false; isl.swipeDown = false;
    isl.manual = true; isl.autoT = 0; isl.pin = false;   // 手动接管，停止自动收回
    if (isl.open < 0.35) { isl.wantOpen = true; isl.wantBig = false; }  // 收起→展开
    else if (isl.big < 0.35) { isl.wantOpen = false; isl.wantBig = false; }  // 展开→缩回
    else isl.wantBig = false;                                          // 全屏→展开
    return;
  }
  // V23：交易窗口优先，点击商品 / 关闭 / 窗口外收起，不再误触发普攻或跳跃
  if (G.trade.open) { handleTradeClick(p); return; }
  // V44：奖励房确认框 / 全都拿按钮（优先于所有场景分发，打开确认框时吞掉其它点击）
  if (G.scene === 'playing' && G.room && G.room.type === 'reward' && G.rewardRoom) {
    const rr = G.rewardRoom;
    if (rr.confirm >= 0) {
      if (inRect(p, RW_BTN_YES)) takeRewardItem(rr.confirm);
      else if (inRect(p, RW_BTN_NO)) rr.confirm = -1;
      return;
    }
    if (rr.chosen < 0 && !rr.allTaken && inRect(p, RW_BTN_ALL)) { tryTakeAllRewards(); return; }
  }
  // V8：模态 UI 优先（V19：背包 / 图鉴 / 设置，均属面向用户层）
  if (G.bag.open) { handleBagClick(p); return; }
  if (G.codex.open) { handleCodexClick(p); return; }
  if (G.settingsOpen) { handleSettingsClick(p); return; }
  // V23：点击商人也可以随时重新打开交易窗口（首次靠近会自动打开一次）
  if (G.scene === 'playing' && G.room && G.room.type === 'shop' && G.merchant) {
    const mr = merchantRect();
    if (mr && inRect(p, mr)) { openTrade(); return; }
  }
  if (inRect(p, SETTINGS_BTN) && G.scene !== 'intro' && G.scene !== 'cover') { G.settingsOpen = true; return; }
  if (G.scene === 'intro' && inRect(p, LANG_BTN_MID)) { toggleLang(); return; }
  // V16：末格背包按钮是明确入口；V19 改为打开独立的「背包」（图鉴由设置面板进入）
  if ((G.scene === 'playing' || G.scene === 'hub') &&
      (inRect(p, INV.btn) || inRect(p, INV.bar))) { openBag(); return; }
  if (G.scene === 'cover') { enterFromCover(); return; }
  if (G.scene === 'intro') { introAdvance(); return; }   // V26：点击推进分镜（按任意键继续）
  if (G.scene === 'select') {
    const i = floorAt(p);
    if (i >= 0) {
      if (i + 1 <= G.unlocked) startFloor(i + 1);
      else G.lockHint = 1.6;
    }
    return;
  }
  if (G.scene === 'gameover') { if (inRect(p, BTN_MEMSOLID)) { doMemorySolid(); return; } restartRun(); return; }
  if (G.scene === 'paused') { if (inRect(p, BTN_SETTING)) { toggleWhisper(); return; } togglePause(); return; }
  if (G.scene === 'story') { advanceStory(); return; }
  if (G.scene === 'ending') {
    if (G.endingEgg) {
      if (inRect(p, BTN_END_A)) { G.endingChoice = 0; finishEnding(); return; }
      if (inRect(p, BTN_END_B)) { G.endingChoice = 1; finishEnding(); return; }
    } else finishEnding();
    return;
  }
  if (G.scene === 'hub') { handleHubClick(p); return; }
  // V66：岛上退出键已删除——离房改为走到左/右任一「通道」（见 updateCombat 的通道检测）
  if (G.scene === 'settle' || G.scene === 'room') { handlePanelClick(p); return; }
  if (G.scene !== 'playing') return;
  if (inCircle(p, ATTACK_BTN)) { useAction('attack'); return; }
  if (inCircle(p, JUMP_BTN)) { doJump(); return; }
  const slot = SLOTS.find(s => inRect(p, s));
  if (slot) { useAction(slot.id); return; }
  if (inRect(p, MOVE_ZONE) || (p.x < 190 && p.y > 250)) {
    // V22：记录「移动指针」的 id，多指操作（左手方向 + 右手跳跃）不再互相打断
    slide.active = true; slide.id = e.pointerId; slide.startX = p.x; slide.dx = 0; applySlide(); return;
  }
  useAction('attack');
});
window.addEventListener('pointermove', e => {
  const _mp = logicalPos(e);
  G.ptr = _mp;                      // V16：背包按钮悬停高亮
  // V61 灵动岛手势：按住岛体上滑超过阈值→收回；下滑超过阈值→展开全屏页面（二者互斥）
  const isl = G.island;
  if (isl.ptr != null && e.pointerId === isl.ptr) {
    if (_mp.y < isl.startY - 22) { isl.swipeUp = true; isl.swipeDown = false; }
    else if (_mp.y > isl.startY + 22) { isl.swipeDown = true; isl.swipeUp = false; }
  }
  if (G.scene === 'select') { const fi = floorAt(_mp); G.selectHover = (fi >= 0 && fi + 1 <= G.unlocked) ? fi : -1; }
  if (G.scene === 'hub' && !G.settingsOpen && !G.codex.open && !G.bag.open) {
    const hit = hubGateAt(_mp); G.hubSel = hit >= 0 ? hit : -1;
  }
  if (!slide.active) return;
  if (slide.id != null && e.pointerId !== slide.id) return;   // 只响应移动指针
  const p = logicalPos(e); slide.dx = clamp(p.x - slide.startX, -40, 40); applySlide();
});
const endPointer = (e) => {
  // V61 灵动岛：上滑→收回；下滑→全屏页面；点击的展开已在 pointerdown 处理
  const isl = G.island;
  if (isl.ptr != null && (!e || e.pointerId === isl.ptr)) {
    if (isl.swipeUp) { isl.wantOpen = false; isl.wantBig = false; }
    else if (isl.swipeDown) { isl.wantOpen = true; isl.wantBig = true; }  // 下滑全屏
    isl.ptr = null; isl.swipeUp = false; isl.swipeDown = false;
  }
  // V22：只有「移动指针」抬起才结束滑动；另一根手指点跳跃/攻击的抬起不打断方向控制
  if (e && slide.id != null && e.pointerId !== slide.id) return;
  slide.active = false; slide.id = null; slide.dx = 0; slide.left = slide.right = false;
};
window.addEventListener('pointerup', endPointer);
window.addEventListener('pointercancel', endPointer);

// ───────────────────── 8. 平台 / 物理 / 实体 ─────────────────────
function generatePlatforms() {
  G.platforms = [];
  for (let li = 0; li < PLATFORM_LAYERS.length; li++) {
    const count = li === 0 ? 2 : (Math.random() < 0.6 ? 1 : 2);
    const used = [];
    for (let i = 0; i < count; i++) {
      let x = 0, tries = 0;
      do { x = Math.round(rand(56, 496)); tries++; }
      while (tries < 12 && used.some(u => Math.abs(u - x) < 130));
      used.push(x);
      G.platforms.push({ x, y: PLATFORM_LAYERS[li], w: Math.round(rand(78, 128)) });
    }
  }
}
function newPlayer() {
  return {
    x: 132, y: GROUND_Y, vy: 0, moveVx: 0, onGround: true, coyote: 0.1, fallFrom: GROUND_Y,
    facing: 1, jumpsLeft: 0,
    hp: BAL.HP, maxHp: BAL.HP, shield: 0,
    weapon: 'knife', plus: 0, spare: [],
    seals: { spark: 1, frost: 1, shard: 1 }, sealBag: [], slot3: 'shard',
    flatAtk: 0, atkMul: 1, skillMul: 1, cdScale: 1, crit: 0.05, critHeal: false,
    lifesteal: 0, thorns: 0, regen: 0, damageReduce: 0, attackRange: 76,
    expGain: 1, matDrop: 0, moveSpd: 1, floorHeal: 0,
    absCd: BAL.ABS_CD, guardReduce: BAL.GUARD_REDUCE, echoDmg: BAL.ECHO_DMG,
    rust: false, backstab: false, diveAtk: false, diveShock: false, blockShield: false, riposte: false,
    skillKillCd: false, doubleJump: false, feather: false, deathWard: false,
    extraTalent: false, firstHitImmune: false,
    // 《天赋.docx》60 天赋运行时状态
    comboSeg: 0, lastSegBonus: 0, atkCount: 0, atkTarget: null, comboSame: 0, atkSpdMul: 1,
    swarmAtkSpd: false, swarmStacks: 0, swarmT: 0,
    armorBreak: false, chainEcho: false, lifestealLow: false,
    blockThorns: false, blockSkillEmpower: false, blockHeal: false, blockShock: false,
    blockComboShield: false, guardNoInterrupt: false, breakPunish: false, breakPunishT: 0, blockCombo: 0,
    skillAbsCd: false, skillBurn: false, skillSlow: false, slowDmg: 0,
    multiCast: false, bloodCast: false, skillRotate: false, skillRotateBonus: 0,
    skillMissRefund: false, skillRange: 1, skillVuln: false, sacrificeTouch: false, sacrificeT: 0,
    lastSkillId: null, skillCount: 0, nextSkillEmpower: 0, absSkillBonus: 0,
    absDurBonus: 0, absMove: false, absReflect: false, absCdBlock: false,
    absFirstCut: false, absFirstUsed: false, absEndShock: false, absEcho: false,
    absHits: 0, absTookHit: false, absDawn: false, absDawnAtk: 0, absCharge: false, absChargeT: 0,
    djAtkBonus: false, djAtkT: 0, airDash: false, airDashT: 0, airDashCd: 0,
    starFall: false, stomp: false, climbBoost: false, airHunter: false,
    jumpFire: false, hitInvuln: false, hitInvulnCd: 0,
    platformPerFloor: false, mapReveal: false, keepShield: false, extraChest: false,
    rerollTalent: false, rerollUsed: 0, curseSwap: false, blackMarket: false,
    eliteDmg: 0, eliteKillHeal: false,
    talents: [], sideBuffs: [],
    guardTime: 0, superTime: 0, guardSuccess: 0, firstHitUsed: false, deathWardUsed: false,
    hitFlash: 0, attackAnim: 0, bob: 0, invuln: 0, squash: 0, knockX: 0, jumped: false,
    cooldowns: Object.fromEntries(ACTIONS.map(a => [a.id, 0])),
  };
}
function weaponDmg(p) {
  const w = WEAPONS[p.weapon], u = UPG[Math.min(3, p.plus)];
  const sealEdge = (p.seals.edge || 0) * 0.05;
  // 最终伤害 = 武器基础 × 强化倍率 × (1 + 刻印加成) + 天赋固定加成
  return (w.dmg * u.d * (1 + sealEdge)) * p.atkMul + p.flatAtk;
}
function attackCd(p) { return ACTION_BY_ID.attack.cd / WEAPONS[p.weapon].spd / (p.atkSpdMul || 1); }
function absCd(p) { return Math.max(BAL.ABS_CD_MIN, p.absCd * p.cdScale); }

// ── V81：机制按层投放 ─────────────────────────────────────────────────
// 1–2 层只留「前摇＋冲锋」，3 层起逐步加，别让第 1 局信息过载。
//  spawnEnemy 出怪时按当前层剥离未开放的机制标志位；enrage 在 updateCombat 半血判定处同表门控。
//  与 IslandPokiLayer.MECH_GATE 的提示楼层逐项同步（提示永远跟所讲机制同层出现）。
const MECH_FLOOR = { blink: 3, fan: 4, split: 4, summon: 5, enrage: 6 };
function spawnEnemy(typeId, x, onPlatform) {
  const t = ENEMY_TYPES[typeId];
  const growth = 1 + (G.floor - 1) * 0.075;   // V79：0.085→0.075，配合分段经验曲线放缓后期 HP 膨胀
  const hp = Math.round(t.hp * growth);
  let ex = x === undefined ? rand(430, 570) : x;
  let ey = t.fly ? GROUND_Y - 62 : GROUND_Y;
  if (onPlatform && !t.fly && G.platforms.length) {
    // 只落在右半场平台，保持「主角在左、敌人在右」的对峙布局
    const right = G.platforms.filter(pl => pl.x + pl.w / 2 > 320);
    const pl = right.length ? pick(right) : null;
    if (pl) { ex = clamp(pl.x + rand(12, Math.max(14, pl.w - 12)), 340, MAX_X); ey = pl.y; }
  }
  // V81：机制按层放行——低层怪只保留前摇＋冲锋，闪现/扇形弹/分裂/召唤随层逐步放开
  const mechOn = k => G.floor >= MECH_FLOOR[k];
  G.enemies.push({
    type: typeId, ...t, x: ex, y: ey, vy: 0, onGround: !t.fly, fallFrom: ey,
    blink: !!t.blink && mechOn('blink'),
    fan: mechOn('fan') ? (t.fan || 0) : 0,
    summon: mechOn('summon') ? (t.summon || null) : null,
    split: !!t.split && mechOn('split'),
    hp, maxHp: hp, dmg: t.dmg * (1 + (G.floor - 1) * 0.065),   // V79：0.07→0.065，10 层伤害从 1.63× 降到 1.59×
    armor: 0, rustStacks: 0, slow: 0,
    atkTimer: rand(0.4, 1.1), stun: 0, hitFlash: 0, dead: false,
    bob: rand(0, 6), knock: 0, squash: 0,
    // V56：AI 错峰相位 / 上跳冷却 / 侧向游走方向 / 攻击朝向
    aiPhase: rand(0, Math.PI * 2), hopCD: 0, strafeDir: Math.random() < 0.5 ? -1 : 1, facing: -1,
    // V80：冲锋 / 闪现 / 召唤 / 分裂 / 半血狂暴的运行时状态
    chargeT: 0, chargeDir: 1, blinkCD: rand(2.2, 4.2),
    summonCD: rand(3.6, 6.2), summonCount: 0,
    splitDone: false, isShard: false, enraged: false,
  });
}
// V81：敌人定长遍历——替代热路径上的 [...G.enemies] 数组拷贝。
//   分裂 / 召唤会向 G.enemies 尾部 push，定长循环不追打新生成的，语义与旧拷贝一致；
//   是否跳过 dead 由调用方按原判定保留（有的技能可以命中刚倒下的敌人）。
function eachEnemy(fn) {
  const list = G.enemies;
  for (let i = 0, n = list.length; i < n; i++) fn(list[i]);
}
// V81：存活数统计——替代 filter(...).length / reduce 的临时数组与闭包分配
function aliveCount() {
  const list = G.enemies;
  let n = 0;
  for (let i = 0; i < list.length; i++) if (!list[i].dead) n++;
  return n;
}

function stepGravity(ent, dt, halfW) {
  const prevY = ent.y;
  ent.vy += GRAVITY * dt; ent.y += ent.vy * dt;
  ent.fallFrom = Math.min(ent.fallFrom, ent.y);
  if (ent.vy > 0) {
    let land = GROUND_Y;
    for (const pl of G.platforms) {
      if (ent.x > pl.x - halfW && ent.x < pl.x + pl.w + halfW &&
          prevY <= pl.y + 6 && ent.y >= pl.y) land = Math.min(land, pl.y);
    }
    if (ent.y >= land) {
      const fall = land - ent.fallFrom, impact = ent.vy;
      ent.y = land; ent.vy = 0;
      const wasAir = !ent.onGround;
      ent.onGround = true; ent.fallFrom = ent.y;
      return { landed: true, wasAir, fall, impact, y: land };
    }
  }
  ent.onGround = false;
  return { landed: false };
}
function addParticles(x, y, n, color, opt = {}) {
  for (let i = 0; i < n; i++) G.particles.push({
    x, y, vx: rand(-1, 1) * (opt.speed || 90) + (opt.vx || 0), vy: rand(-1, 0.4) * (opt.speed || 90) + (opt.vy || 0),
    life: rand(0.25, 0.6), max: 0.6, size: rand(2, opt.size || 5), color,
    gravity: opt.gravity === undefined ? 160 : opt.gravity, shape: opt.shape || 'rect',
  });
}
function addText(x, y, text, color, size = 14) { G.texts.push({ x, y, text, color, size, life: 0.9, vy: -34 }); }
// V22：怪物掉落 / 宝箱的经验，以黄色光点落在地上轻轻跳动
const EXP_BOB = 0.5;                    // 跳动幅度：0.5 逻辑像素（画布 ×RS 后正好 1 物理像素）
// y 参数保留兼容调用处：经验一律快速落到地面附近，不与飞行怪物的高度绑定，
// 否则光点会长时间悬在半空，看不到「在地上跳动」的效果。
function spawnExpDrops(x, y, gain) {
  if (islandLayer) islandLayer.hint('expOrb');   // ⑨ 首次掉落就说明「走近拾取」
  const n = clamp(Math.round(gain / 14), 3, 9);
  for (let i = 0; i < n; i++) {
    const gy = GROUND_Y - rand(6, 11);          // 地面线上方一点，避开底部 HUD 玻璃
    G.expDrops.push({
      x: clamp(x + (i - (n - 1) / 2) * 13 + rand(-4, 4), MIN_X + 8, MAX_X - 8),
      y: gy - rand(6, 16), vy: rand(-30, -8),
      gy, t: 0, landed: false, hold: rand(0.9, 1.5),
      seed: rand(0, 6.28), size: rand(2, 3.2),
    });
  }
}
function addEffect(kind, x, y, dur, extra = {}) { G.effects.push({ kind, x, y, t: 0, dur, ...extra }); }
// V70：命中冲击动画触发——power 为强度，dirX/dirY 为击退方向（用于定向顿挫）。
//   缩放段 zDur 与位移段 kDur 独立计时：连续命中时若新冲击更强或上一段已收尾，则重启；否则保留当前更强的一段。
//   缩放走 easeOutBack 缓出并轻微过冲，位移走 easeOut 快收——均为非线性曲线，杜绝匀速机械感。
function triggerImpact(power, dirX = 0, dirY = 0) {
  const im = G.impact;
  if (power >= im.zPeak || im.zT >= im.zDur) {
    im.zPeak = power; im.zT = 0; im.zDur = 0.22 + Math.min(0.10, power * 0.8);
  }
  if (power >= im.kMag || im.kT >= im.kDur) {
    im.kMag = power; im.kx = dirX; im.ky = dirY; im.kT = 0; im.kDur = 0.20;
  }
}
function rollDamage(base) { const crit = Math.random() < G.player.crit; return { value: Math.round(base * (crit ? 2 : 1)), crit }; }
function healPlayer(v) { const p = G.player; p.hp = Math.min(p.maxHp, p.hp + v); }
const ISLAND_AUTO_CLOSE = 3;   // V61：自动展开的岛 3 秒后自动收回，防止遮挡页面内容
function showToast(text, dur = 1.6, dyn = null, icon = null) {
  G.toast = { text, t: dur, dur0: dur, dyn, icon };   // dur0 供连续淡入；icon 供岛符号通道（V81）
  // V61 灵动岛：有通知就展开、退出全屏态，并启动 3 秒自动收回；空文本（如死亡清场）立即收起
  const isl = G.island;
  isl.wantOpen = !!text; isl.wantBig = false;
  isl.swipeUp = false; isl.swipeDown = false; isl.pin = false;
  isl.manual = false; isl.autoT = text ? ISLAND_AUTO_CLOSE : 0;
}

// ── V48：第 1 层新手教学 ──────────────────────────────────────────
// 用「玩家实际做到」来推进步骤，而不是计时器；每步一个小图标 + 一句提示。
const TUT_STEPS = [
  { key: 'enter',  icon: 'door',   zh: 'tutEnter', en: 'tutEnter' },
  { key: 'move',   icon: 'move',   zh: 'tutMoveT', en: 'tutMoveT', altZh: 'tutMove', altEn: 'tutMove' },
  { key: 'attack', icon: 'swordSketch',  zh: 'tutAtkT',  en: 'tutAtkT',  altZh: 'tutAtk',  altEn: 'tutAtk' },
  { key: 'guard',  icon: 'shield', zh: 'tutGuard', en: 'tutGuard' },
  { key: 'skill',  icon: 'star',   zh: 'tutSkill', en: 'tutSkill' },
  { key: 'clear',  icon: 'exit',   zh: 'tutClear', en: 'tutClear' },
  { key: 'reward', icon: 'gift',   zh: 'tutReward', en: 'tutReward' },
  { key: 'done',   icon: 'lamp',   zh: 'tutDone',  en: 'tutDone' },
];
function tutReset() { G.tut = { on: false, step: 0, seen: {}, t: 0 }; }
function tutStart() {
  if (G.floor !== 1) { G.tut.on = false; return; }
  G.tut = { on: true, step: 0, seen: {}, t: 0 };
}
// 标记某动作已掌握；按序推进到第一个未掌握的步骤
function tutMark(key) {
  const t = G.tut; if (!t || !t.on) return;
  t.seen[key] = true;
  // 最后一步「done」直接落到完成态，提示条随即在结算时消失
  if (key === 'done') { t.step = TUT_STEPS.length; t.t = 0; return; }
  let s = t.step;
  while (s < TUT_STEPS.length - 1 && t.seen[TUT_STEPS[s].key]) s++;
  if (s !== t.step) { t.step = s; t.t = 0; }
}
function tutCur() {
  const t = G.tut;
  if (!t || !t.on || t.step >= TUT_STEPS.length) return null;
  return TUT_STEPS[t.step];
}
function tutHintText(step) {
  if (!step) return '';
  const k = IS_TOUCH ? (LANG === 'en' ? step.en : step.zh) : (LANG === 'en' ? (step.altEn || step.en) : (step.altZh || step.zh));
  return tr(k);
}

function onPlayerLand(fall, impact) {
  const p = G.player;
  p.squash = 0.32;
  addParticles(p.x, p.y, 12, '#cfc0a8', { speed: 110, gravity: 180, size: 4 });
  addEffect('ring', p.x, p.y - 2, 0.26, { radius: 34, color: '#e8d8b8' });
  G.shake = Math.max(G.shake, 2.5); Sound.play('land');
  if (p.feather) p.landBoost = 2;
  // 坠墓重击：落地冲击波；坠星落地：伤害随下落高度提升
  if (p.diveShock && pr && pr.wasAir) landingShock(p.x, p.y, weaponDmg(p) * 0.5, 90);
  if (p.starFall && pr && pr.wasAir) landingShock(p.x, p.y, weaponDmg(p) * 0.5 + fall * 0.18, 60 + Math.min(70, fall * 0.6));
  if (!p.jumped && fall > 40 && impact > 304) {   // V70：阈值随重力同比放大（原 260@1100），坠伤触发高度不变
    addText(p.x, p.y - 76, tr('fallDmg'), '#ff9a7a', 14);
    addEffect('ring', p.x, p.y - 2, 0.34, { radius: 50, color: '#ff9a7a', thick: true });
    addParticles(p.x, p.y, 16, '#ffb08a', { speed: 150, gravity: 120 });
    p.squash = 0.5; G.shake = Math.max(G.shake, 5);
    triggerImpact(0.7, 0, -1);   // V70：坠地冲击——向下顿挫
    damagePlayer(1, null);
  }
  p.jumped = false;
}

// ───────────────────── 9. 伤害 ─────────────────────
// 技能综合倍率：基础 skillMul × 轮转加成 × 格挡回响 × 盾中蓄能
function skillMulNow(p) {
  return (p.skillMul || 1) * (1 + (p.skillRotateBonus || 0))
       * (1 + (p.nextSkillEmpower || 0)) * (1 + (p.absSkillBonus || 0));
}
// 落地/绝对防御冲击波：对落点附近敌人造成范围伤害
function landingShock(x, y, dmg, radius) {
  for (const e of G.enemies) {
    if (e.dead) continue;
    if (Math.abs(e.x - x) < radius && Math.abs(e.y - (y - 30)) < radius * 0.8)
      damageEnemy(e, dmg, { color: '#ffb04a', particle: '#ff8a3a', knock: Math.sign(e.x - x) * 60 });
  }
  addEffect('ring', x, y - 2, 0.34, { radius, color: '#ffb04a', thick: true });
  G.shake = Math.max(G.shake, 4);
}
function damageEnemy(en, raw, opt = {}) {
  if (!en || en.dead) return 0;
  const p = G.player;
  let base = raw;
  if (opt.skill) base *= skillMulNow(p);
  // 影袭背刺：空中或背后命中 +35%
  if (opt.basic && p.backstab && (!p.onGround || (p.facing > 0 && en.x < p.x) || (p.facing < 0 && en.x > p.x))) base *= 1.35;
  // 坠墓重击：下落普攻 +50%
  if (opt.basic && p.diveAtk && !p.onGround && p.vy > 0) base *= 1.5;
  // 空中猎手：空中普攻与技能 +20%
  if (p.airHunter && !p.onGround) base *= 1.20;
  // 二段跳后 0.5 秒内普攻 +15%
  if (p.djAtkT > 0) base *= 1.15;
  // 献祭之触：释放技能后 3 秒内普攻附带 15% 技能伤害
  if (opt.basic && p.sacrificeT > 0) base *= 1.15;
  // 破盾惩罚：普防后 2 秒内普攻 +30%
  if (opt.basic && p.breakPunishT > 0) base *= 1.30;
  // 易伤（腐化扩散）：受击额外 +10%
  if (en.vuln > 0) base *= (1 + en.vuln);
  // 破甲钉锤：破甲期间防御 -20%
  if (en.armorBreakT > 0) base *= 1.20;
  // 精英猎杀：对精英/BOSS +15%
  if ((en.elite || en.boss) && p.eliteDmg) base *= (1 + p.eliteDmg);
  // 锈蚀：每层防御 -5%，最多 3 层
  if (en.rustStacks > 0) base *= (1 + en.rustStacks * 0.05);
  const { value, crit } = rollDamage(base);
  en.hp -= value; en.hitFlash = 0.2; bossSetAct(en, 'shellImpact', 0.52);
  en.knock = opt.knock || (p.facing * 42); en.squash = 0.3;
  // V47：打击感分级——普通命中顿帧加长，暴击更长；暴击额外闪白
  G.hitstop = Math.max(G.hitstop, crit ? 0.09 : 0.055);
  G.shake = Math.max(G.shake, crit ? 8 : 4);
  if (crit) G.flash = Math.max(G.flash, 0.09);
  // V70：非线性镜头冲击——沿击退方向给一顿挫位移，暴击给更强拉近
  triggerImpact(crit ? 1 : 0.55, Math.sign(opt.knock || p.facing * 42), 0);
  const hx = en.x, hy = en.y - 12 * en.scale;
  addEffect('spark', hx, hy, crit ? 0.26 : 0.18,
    { radius: crit ? 26 : 15, color: opt.color || '#fff2d0', big: !!crit });
  addText(en.x + rand(-8, 8), en.y - 16 * en.scale - 6, (crit ? tr('crit') : '') + value,
          crit ? '#ffd76e' : (opt.color || '#fff0d0'), crit ? 18 : 14);
  addParticles(en.x, en.y - 10 * en.scale, crit ? 16 : 9, opt.particle || '#ffcf8a',
    { speed: crit ? 175 : 145, vx: (opt.knock || p.facing * 42) * 0.6, vy: -40 });
  if (crit && p.critHeal) healPlayer(Math.max(1, p.maxHp * 0.01));
  // 饥渴之刃：生命低于 30% 时吸血翻倍
  let ls = p.lifesteal || 0;
  if (ls > 0) { if (p.lifestealLow && p.hp / p.maxHp < BAL.LOW_HP) ls *= 2; healPlayer(Math.max(1, value * ls)); }
  // 技能命中：余烬符文灼烧 / 霜墓锁链减速 / 腐化扩散易伤
  if (opt.skill) {
    G._skillHitCount = (G._skillHitCount || 0) + 1;
    if (p.skillBurn || opt.burn) { en.burnDps = Math.max(en.burnDps || 0, weaponDmg(p) * 0.10); en.burnT = 3; }
    if (p.skillSlow || opt.slow) en.slow = Math.max(en.slow, 2);
    if (p.skillVuln || opt.gainVuln) en.vuln = Math.max(en.vuln || 0, 0.10);
    if (p.skillAbsCd) p.cooldowns.superGuard = Math.max(0, p.cooldowns.superGuard - 0.3);
  }
  // 腐锈刀锋：普攻叠锈蚀
  if (opt.basic && p.rust) en.rustStacks = Math.min(3, en.rustStacks + 1);
  // 火花刻印：普攻附带灼烧
  if (opt.basic && (p.seals.spark || 0) > 0) {
    const burn = (p.seals.spark || 1) * 2;
    en.hp -= burn;
    addParticles(en.x, en.y - 12, 3, '#ff8a3a', { speed: 40, gravity: -20, size: 3 });
  }
  Sound.play('hit');
  if (en.hp <= 0) killEnemy(en, opt);
  return value;
}
function killEnemy(en, opt = {}) {
  en.dead = true; G.kills++; bossSetAct(en, 'shellImpact', 0.9);
  // V80：死亡分裂——史莱姆 / 穴蛛碎成两只小型残片，只分裂一次、场上总量封顶，
  //  避免无限增殖；残片继承类型但不再召唤 / 不再分裂，血量与体型同步缩水。
  if (en.split && !en.splitDone && !en.isShard &&
      aliveCount() < 8) {
    en.splitDone = true;
    for (let i = 0; i < 2; i++) {
      spawnEnemy(en.type, clamp(en.x + (i ? 28 : -28), MIN_X, MAX_X));
      const s = G.enemies[G.enemies.length - 1];
      s.isShard = true; s.splitDone = true; s.summon = null; s.fan = 0; s.blink = false;
      s.hp = s.maxHp = Math.max(6, Math.round(en.maxHp * 0.26));
      s.dmg = en.dmg * 0.55; s.scale = en.scale * 0.62;
      s.speed = en.speed * 1.3; s.interval = en.interval * 0.82;
      s.atkTimer = rand(0.55, 0.95);
    }
    addEffect('burst', en.x, en.y - 10, 0.4, { radius: 34, color: en.color });
    addText(en.x, en.y - 26 * en.scale - 30, LANG === 'en' ? 'SPLIT!' : '分裂！', en.color, 12);
    if (islandLayer) islandLayer.hint('split');
  }
  // 精英猎杀：击杀精英/BOSS 回复 10% 生命
  if ((en.elite || en.boss) && G.player.eliteKillHeal) healPlayer(Math.max(1, G.player.maxHp * 0.10));
  const d = EXP_DROP(G.floor);
  const gain = Math.round((en.boss ? d.b : en.elite ? d.e : d.n) * G.player.expGain);
  gainExp(gain);
  spawnExpDrops(en.x, en.y - 10 * en.scale, gain);   // V22：掉落经验化为地面黄色光点
  addText(en.x, en.y - 26 * en.scale - 14, '+' + gain + ' ' + tr('exp'), '#ffd76e', 11);
  // 材料掉落
  const mats = ['iron', 'ash', 'blade', 'dust'];
  G.materials[pick(mats)] += 1 + G.player.matDrop;
  // V8：真实目录材料 / 武器掉落（商店数值仍走上面四种旧材料）
  if (Math.random() < 0.42) {
    const mid = pick(ALL_MATERIAL_IDS);
    G.inventory.mats[mid] = (G.inventory.mats[mid] || 0) + 1 + G.player.matDrop;
  }
  if (Math.random() < 0.07) addItem('weapon', pick(ALL_WEAPON_IDS));
  // 灯烬刻印：击杀回血
  if ((G.player.seals.ember || 0) > 0) healPlayer(G.player.seals.ember);
  // 杀念回响：技能击杀减全技能冷却 1 秒
  if (opt.skill && G.player.skillKillCd) {
    for (const id of ['q', 'e', 'r']) G.player.cooldowns[id] = Math.max(0, G.player.cooldowns[id] - 1);
  }
  addParticles(en.x, en.y - 12 * en.scale, en.boss ? 34 : 14, en.color, { speed: 170, size: 6 });
  addEffect('burst', en.x, en.y - 12 * en.scale, 0.45, { radius: en.boss ? 90 : 42, color: en.color });
  addText(en.x, en.y - 26 * en.scale, en.boss ? tr('bossDown') : tr('kill'), '#ffd76e', en.boss ? 18 : 12);
  G.shake = Math.max(G.shake, en.boss ? 9 : 3);
  if (en.boss) triggerImpact(1, 0, -1);   // V70：BOSS 击杀的额外镜头冲击
  Sound.play('win');
}
function gainExp(v) {
  G.exp += v;
  while (G.exp >= G.expNext && G.level < 10) {
    G.exp -= G.expNext; G.level++;
    G.expNext = expNeed(G.level);
    G.player.maxHp += 4; healPlayer(4);
    showToast(tr('level', G.level), 1.2, ['level', G.level]);
  }
}

function damagePlayer(amount, source) {
  const p = G.player;
  if (p.invuln > 0 || G.scene !== 'playing') return;
  setPlayerAction('hurt', playerActionDur('hurt'));
  // 绝对防御：完全免疫，优先级最高
  if (p.superTime > 0) {
    addText(p.x, p.y - 78, tr('immune'), '#ffd76e', 14);
    addEffect('ring', p.x, p.y - 34, 0.35, { radius: 46, color: '#ffd76e' });
    p.absTookHit = true; p.absHits = (p.absHits || 0) + 1;   // 绝对余震 / 破晓盾爆计数
    if (source && !source.dead) damageEnemy(source, amount * 0.6, { color: '#ffd76e', particle: '#ffd76e' });
    return;
  }
  // 回响盾刻印 / 反骨弹反：格挡成功反伤
  if (p.guardTime > 0 && source && !source.dead) {
    p.guardSuccess = 0.45;
    if (p.riposte) damageEnemy(source, weaponDmg(p), { color: '#9fe08a' });
    else if ((p.seals.shield || 0) > 0) damageEnemy(source, amount * (0.15 * p.seals.shield), { color: '#9fe08a' });
    if (p.blockShield) p.shield += p.maxHp * 0.08;
    // 连防壁垒：连续普防，护盾获取量 +50% 每层（最多 2 层）
    let shieldGain = p.maxHp * 0.08;
    if (p.blockComboShield) { p.blockCombo = Math.min(2, (p.blockCombo || 0) + 1); shieldGain *= 1 + 0.5 * p.blockCombo; }
    else p.blockCombo = 0;
    // 朽盾余温 / 冷却锁链：普防使绝对防御冷却减少
    let absCut = p.blockAbsCd ? 1 : 0;
    if (p.absCdBlock) absCut += 0.5;
    p.cooldowns.superGuard = Math.max(0, p.cooldowns.superGuard - absCut);
    if (p.blockShield) p.shield += shieldGain;
    // 铁锈荆棘：近身敌人反伤 + 减速
    if (p.blockThorns) eachEnemy(e => { if (!e.dead && Math.abs(e.x - p.x) < 64)
      { damageEnemy(e, weaponDmg(p) * 0.5, { color: '#9fe08a', particle: '#9fe08a' }); e.slow = Math.max(e.slow, 1.5); } });
    // 格挡回响：下一个技能 +25%
    if (p.blockSkillEmpower) p.nextSkillEmpower = 0.25;
    // 守尸者：回复 2% 生命与 5% 技能能量（冷却）
    if (p.blockHeal) { healPlayer(p.maxHp * 0.02); for (const a of ACTIONS) p.cooldowns[a.id] = Math.max(0, p.cooldowns[a.id] - a.cd * 0.05 * p.cdScale); }
    // 盾击余震：小范围盾击 50% 普攻
    if (p.blockShock) eachEnemy(e => { if (!e.dead && Math.abs(e.x - p.x) < 70)
      damageEnemy(e, weaponDmg(p) * 0.5, { color: '#9fe08a', particle: '#cfd8e0', knock: Math.sign(e.x - p.x) * 40 }); });
    // 破盾惩罚：普防后 2 秒内普攻 +30%
    if (p.breakPunish) p.breakPunishT = 2;
  }
  // 首伤免疫：每层第一次受伤减免 80%
  if (p.firstHitImmune && !p.firstHitUsed) {
    p.firstHitUsed = true;
    addText(p.x, p.y - 78, tr('immune'), '#b9e8a0', 13);
    amount *= 0.2;
  }
  let a = amount * (1 - p.damageReduce);
  if (p.guardTime > 0) a *= (1 - p.guardReduce);
  if (p.shield > 0) {
    const absorbed = Math.min(p.shield, a);
    p.shield -= absorbed; a -= absorbed;
    addText(p.x, p.y - 70, tr('shield') + ' -' + Math.round(absorbed), '#79c8ff', 12);
  }
  if (a <= 0) return;
  a = Math.max(1, Math.round(a));
  p.hitRecent = true;   // 险境腾跃：受击后下次跳跃可获无敌
  p.hp -= a;
  if (p.hp <= 0 && p.deathWard && !p.deathWardUsed) {
    p.deathWardUsed = true; p.hp = 1; p.invuln = 1;
    addText(p.x, p.y - 78, '1 HP', '#ffd76e', 15);
    Sound.play('super'); return;
  }
  p.hitFlash = 0.3; p.invuln = 0.22; p.squash = 0.38;
  const hurtDir = source ? (Math.sign(p.x - source.x) || 1) : -p.facing;
  p.knockX = hurtDir * 110;
  G.hitstop = Math.max(G.hitstop, 0.05);
  G.shake = Math.max(G.shake, 7); G.flash = 0.2;
  triggerImpact(0.85, hurtDir, 0);   // V70：受击冲击——沿受伤方向顿挫 + 拉近
  addText(p.x + rand(-10, 10), p.y - 72, '-' + a, '#ff7a7a', 17);
  addParticles(p.x, p.y - 30, 10, '#ff8a7a', { speed: 140 });
  if (p.thorns > 0 && source && !source.dead) damageEnemy(source, amount * p.thorns, { color: '#9fe08a' });
  Sound.play('hurt');
  if (p.hp <= 0) { p.hp = 0; gameOver(); }
}

// ───────────────────── 10. 动作 ─────────────────────
function nearestEnemy(x) {
  let best = null, d = Infinity;
  for (const e of G.enemies) {
    if (e.dead) continue;
    const dd = Math.abs(e.x - x) + Math.abs(e.y - G.player.y) * 0.5;
    if (dd < d) { d = dd; best = e; }
  }
  return best;
}
function faceNearest() { const e = nearestEnemy(G.player.x); if (e) G.player.facing = e.x >= G.player.x ? 1 : -1; }
function setCooldown(id) {
  const p = G.player;
  p.cooldowns[id] = (id === 'superGuard' ? absCd(p) : ACTION_BY_ID[id].cd * p.cdScale);
  if (id === 'attack') p.cooldowns[id] = attackCd(p) * p.cdScale;
  if (id === 'superGuard') { G.amuletCrack = 1.2; showToast(tr('crackHint'), 1.1); }   // 护符裂纹，暗光一闪
}
function doJump() {
  const p = G.player;
  if (G.scene !== 'playing' || !G.inputEnabled || !p) return;
  tutMark('move');   // V48：教学——跳跃计入「移动」
  // 险境腾跃：受击后下次跳跃获得短暂无敌（冷却 8 秒）
  if (p.hitInvuln && p.hitRecent && p.hitInvulnCd <= 0) {
    p.invuln = Math.max(p.invuln, 0.5); p.hitInvulnCd = 8; p.hitRecent = false;
    addText(p.x, p.y - 80, '腾跃', '#9fe0ff', 13);
  }
  // 铁壁行者：绝对防御期间也可跳跃
  if (p.superTime > 0 && !p.absMove) return;
  const canGround = p.onGround || p.coyote > 0;
  const canDouble = p.doubleJump && p.jumpsLeft > 0 && !canGround;
  // 墓风冲刺：空中一次短冲刺（无敌 0.2 秒，冷却 3 秒）
  if (!canGround && !canDouble && p.airDash && p.airDashCd <= 0) {
    p.airDashT = 0.18; p.invuln = Math.max(p.invuln, 0.2); p.airDashCd = 3;
    addParticles(p.x, p.y - 30, 12, '#cfe0ff', { speed: 120, gravity: 0 });
    Sound.play('jump'); return;
  }
  if (canGround || canDouble) {
    p.vy = JUMP_V * (canDouble ? 0.86 : 1); p.onGround = false; p.coyote = 0;
    p.fallFrom = p.y; p.squash = 0.16; p.jumped = true;
    if (canDouble) { p.jumpsLeft--; if (p.djAtkBonus) p.djAtkT = 0.5; }   // 二段跳后 0.5s 普攻 +15%
    // 跳跃余烬：留下短暂火焰灼烧触碰的敌人
    if (p.jumpFire) G.hazards.push({ x: p.x, y: p.y - 20, life: 1.5, r: 26 });
    addParticles(p.x, p.y, 7, '#d8c8b0', { speed: 70, gravity: 60, size: 4 });
    Sound.play('jump');
  }
}
function useAction(id) {
  if (G.scene !== 'playing' || !G.inputEnabled) return;
  const p = G.player;
  // V48：教学——按实际动作推进（移动由 updateCombat 标记）
  if (id === 'attack') tutMark('attack');
  else if (id === 'guard' || id === 'superGuard') tutMark('guard');
  else if (id === 'q' || id === 'e' || id === 'r') tutMark('skill');
  if (p.superTime > 0) return;                         // 绝对防御期间禁攻/禁防/禁技能
  if (p.cooldowns[id] > 0) return;
  faceNearest(); setCooldown(id);
  const ws = weaponStyle();
  const animId = id === 'guard' ? 'defend' : id === 'superGuard' ? 'super'
    : id === 'attack' ? ws.anim : 'attack';
  setPlayerAction(animId, playerActionDur(animId));
  const dmg = weaponDmg(p);
  // 技能轮转：交替不同技能 +30%（本次计算用，事后记录）
  if (p.skillRotate) p.skillRotateBonus = (p.lastSkillId && p.lastSkillId !== id) ? 0.30 : 0;
  const sm = skillMulNow(p);
  switch (id) {
    case 'attack': {
      p.attackAnim = playerActionDur(animId);
      p.atkCount = (p.atkCount || 0) + 1;
      // 幽灯攻速：连续命中同一目标叠攻速，切换目标清空
      const tgt = nearestEnemy(p.x);
      if (tgt && p.atkTarget === tgt) p.comboSame = Math.min(5, (p.comboSame || 0) + 1);
      else p.comboSame = 1;
      p.atkTarget = tgt;
      p.atkSpdMul = 1 + (p.sameTargetSpd ? 0.04 * p.comboSame : 0) + (p.swarmStacks > 0 ? 0.2 * p.swarmStacks : 0);
      const x1 = p.facing > 0 ? p.x : p.x - p.attackRange;
      // V40：恢复完整持剑玩法——默认冷银白剑也有挥砍剑气轨迹 + 范围攻击打多个
      addEffect('slash', p.x + p.facing * 34, p.y - 36, Math.min(0.34, playerActionDur(animId) * 0.92),
        { dir: p.facing, range: p.attackRange * ws.rangeK, color: ws.color, style: ws.anim });
      addParticles(p.x + p.facing * 40, p.y - 34, 9, ws.color,
        { speed: 110, gravity: 0, vx: p.facing * 95, vy: -30 });   // V46：粒子随斩击向前扫出，强化挥砍动势
      const hit = [];
      eachEnemy(e => {
        if (e.x + 12 >= x1 && e.x - 12 <= x1 + p.attackRange && Math.abs(e.y - p.y) < 54) {
          damageEnemy(e, dmg, { basic: true, knock: p.facing * 30 });
          hit.push(e);
        }
      });
      // V22：奖励房宝箱也能被普攻命中（与敌人同一套近战范围判定）
      const ch = G.chest;
      if (ch && !ch.opened && ch.x + 22 >= x1 && ch.x - 22 <= x1 + p.attackRange && Math.abs(ch.y - p.y) < 54)
        openChest();
      // 骨钉连击：额外连击段，最后一段 +20%
      if (p.comboSeg > 0) for (const e of hit) for (let s = 0; s < p.comboSeg; s++)
        damageEnemy(e, dmg * 0.45 * (s === p.comboSeg - 1 ? (1 + p.lastSegBonus) : 1), { basic: true, knock: p.facing * 18 });
      // 破甲钉锤：每第 4 次普攻破甲
      if (p.armorBreak && p.atkCount % 4 === 0) for (const e of hit) e.armorBreakT = 4;
      // 链刃回响：第 3 段发射短程刀气
      if (p.chainEcho && p.atkCount % 3 === 0)
        G.projectiles.push({ owner: 'player', kind: 'bladeqi', x: p.x + p.facing * 30, y: p.y - 36,
          vx: p.facing * 300, vy: 0, r: 10, dmg: dmg * 0.3, life: 0.5, skill: false, hits: 0 });
      Sound.play('attack'); break;
    }
    case 'guard': {
      p.guardTime = BAL.GUARD_DUR * (p.guardDurMul || 1);
      addEffect('ring', p.x, p.y - 34, BAL.GUARD_DUR, { radius: 40, color: '#79c8ff' });
      addText(p.x, p.y - 82, tr('block'), '#79c8ff', 13);
      Sound.play('guard'); break;
    }
    case 'superGuard': {
      p.superTime = BAL.ABS_DUR + (p.absDurBonus || 0);
      p.absHits = 0; p.absTookHit = false; p.absChargeT = 0;
      // 二次守墓：每层第一次绝对防御冷却缩短 50%
      if (p.absFirstCut && !p.absFirstUsed) { p.cooldowns.superGuard = Math.max(BAL.ABS_CD_MIN, p.cooldowns.superGuard * 0.5); p.absFirstUsed = true; }
      addEffect('ring', p.x, p.y - 34, BAL.ABS_DUR + (p.absDurBonus || 0), { radius: 54, color: '#ffd76e', thick: true });
      addText(p.x, p.y - 86, tr('absolute'), '#ffd76e', 16);
      addParticles(p.x, p.y - 34, 20, '#ffd76e', { speed: 90, gravity: -30 });
      Sound.play('super'); break;
    }
    case 'q': {                                       // 火花刻印：火球 + 灼烧
      G._skillHitCount = 0;
      if (p.bloodCast && p.hp / p.maxHp > BAL.LOW_HP) p.hp = Math.max(1, p.hp - p.maxHp * 0.03);
      G.projectiles.push({
        owner: 'player', kind: 'fire', x: p.x + p.facing * 22, y: p.y - 38,
        vx: p.facing * 290, vy: 0, r: 10, dmg: dmg * 2.2 * sm, life: 2.2 * (p.skillRange || 1),
        skill: true, skillTag: true, skillId: 'q', hits: 0,
      });
      addParticles(p.x + p.facing * 22, p.y - 38, 8, '#ff8a3a', { speed: 60, gravity: 0 });
      if (p.skillMissRefund && G._skillHitCount === 0) refundSkillCd('q');
      if (p.sacrificeTouch) p.sacrificeT = 3;
      Sound.play('fire'); break;
    }
    case 'e': {                                       // 霜步：雷霆领域 + 减速
      G._skillHitCount = 0;
      if (p.bloodCast && p.hp / p.maxHp > BAL.LOW_HP) p.hp = Math.max(1, p.hp - p.maxHp * 0.03);
      G.flash = 0.3; G.shake = 7;
      addEffect('thunder', 0, 0, 0.5, {});
      eachEnemy(e => {
        e.stun = Math.max(e.stun, 1.2);
        e.slow = Math.max(e.slow, 0.5 * (p.seals.frost || 1) + 1.5);
        addEffect('bolt', e.x, e.y - 20 * e.scale, 0.3, { color: '#8ad4ff' });
        damageEnemy(e, dmg * 1.6 * sm, { skill: true, color: '#bfe9ff', particle: '#8ad4ff' });
      });
      if (p.skillMissRefund && G._skillHitCount === 0) refundSkillCd('e');
      if (p.sacrificeTouch) p.sacrificeT = 3;
      Sound.play('thunder'); break;
    }
    case 'r': {                                       // 回声：冲刺 2 格 + 残影，0.8 秒后爆开范围伤害
      G._skillHitCount = 0;
      if (p.bloodCast && p.hp / p.maxHp > BAL.LOW_HP) p.hp = Math.max(1, p.hp - p.maxHp * 0.03);
      p.echoDash = 0.22;
      const shades = Math.min(3, 1 + (p.seals.shard || 1) - 1 + (G.floor >= 7 ? 1 : 0));
      addText(p.x, p.y - 90, tr('echo'), '#c9a0ff', 16);
      for (let i = 0; i < shades; i++) {
        G.projectiles.push({
          owner: 'shade', kind: 'shade', x: p.x + p.facing * (18 + i * 16), y: p.y - 34,
          vx: 0, vy: 0, r: 12, dmg: p.echoDmg * sm, life: 0.8, skill: true, delay: 0.8,
          skillTag: true, skillId: 'r', hits: 0,
        });
      }
      // 多重咏唱：每第 3 个技能额外释放一次 30% 伤害残影
      p.skillCount = (p.skillCount || 0) + 1;
      if (p.multiCast && p.skillCount % 3 === 0)
        G.projectiles.push({ owner: 'shade', kind: 'shade', x: p.x + p.facing * 40, y: p.y - 34,
          vx: 0, vy: 0, r: 12, dmg: p.echoDmg * 0.3 * sm, life: 0.8, skill: true, delay: 0.8 });
      if (p.skillMissRefund && G._skillHitCount === 0) refundSkillCd('r');
      if (p.sacrificeTouch) p.sacrificeT = 3;
      Sound.play('super'); break;
    }
  }
  p.lastSkillId = id; p.nextSkillEmpower = 0; p.skillRotateBonus = 0;
}
function refundSkillCd(id) {
  const p = G.player, a = ACTION_BY_ID[id];
  if (!a) return;
  p.cooldowns[id] = Math.max(0, p.cooldowns[id] - Math.min(1, a.cd * 0.2 * p.cdScale));
}

// ───────────────────── 11. 成长：天赋 / 刻印 / 武器 / 材料 ─────────────────────
function buyTalent(i) {
  const t = G.talentOffers[i];
  if (!t || G.scene !== 'settle' || G.offerPhase !== 'talent') return;
  if (G.talentBought.includes(i)) return;
  const price = Math.round(BAL.PRICES[t.tier] * G.talentPriceMul);
  if (G.exp < price) {
    // 免费锁定到下一层（每局最多 2 次）
    if (G.talentLocks < BAL.LOCK_MAX && !G.lockedOffer) {
      G.lockedOffer = t; G.talentLocks++; showToast(tr('lockedTag'), 1.2); Sound.play('pick');
    }
    return;
  }
  G.exp -= price; G.talentBought.push(i);
  t.apply(G.player); G.player.talents.push(t.id);
  G.talentPriceMul = 1.5;                          // 经验足够时可买第 2 个（价格 ×1.5）
  showToast(tr('gotPerk', T(t)), 1.4); Sound.play('pick');
}
function rollSealOffers() {
  const bag = [...SEALS]; G.sealOffers = [];
  // 保底：连续 3 层无新刻印，下层候选必含 1 个未持有
  for (let i = 0; i < 3 && bag.length; i++) G.sealOffers.push(bag.splice(Math.floor(Math.random() * bag.length), 1)[0]);
  if (G.noNewSeal >= 3) {
    const fresh = SEALS.find(s => !G.player.seals[s.id]);
    if (fresh && !G.sealOffers.includes(fresh)) G.sealOffers[0] = fresh;
  }
}
function takeSeal(i) {
  const s = G.sealOffers[i];
  if (!s || G.scene !== 'settle' || G.offerPhase !== 'seal') return;
  const p = G.player;
  if (p.seals[s.id]) {
    p.seals[s.id] = Math.min(3, p.seals[s.id] + 1);        // 重复合成升 1 级，Lv3 封顶
    showToast(T(s) + ' ' + tr('sealLv', p.seals[s.id]), 1.4);
    G.noNewSeal = 0;
  } else {
    p.seals[s.id] = 1;
    const old = p.slot3;
    if (old && old !== s.id) p.sealBag.push(old);
    p.slot3 = s.id;                                        // 不重复则直接换上槽 3
    showToast(tr('gotSeal', T(s)), 1.4);
    G.noNewSeal = 0;
  }
  Sound.play('pick');
  G.sealOffers = [];
  advanceSettle();
}
function rollTalentOffers() {
  const bag = TALENTS.filter(t => !G.player.talents.includes(t.id));
  G.talentOffers = [];
  for (let i = 0; i < 3 && bag.length; i++) G.talentOffers.push(bag.splice(Math.floor(Math.random() * bag.length), 1)[0]);
  if (G.lockedOffer && G.talentOffers.length) { G.talentOffers[0] = G.lockedOffer; G.lockedOffer = null; }
  G.talentBought = []; G.talentPriceMul = 1;
}
function giveWeapon(forceId) {
  const id = forceId && WEAPONS[forceId] ? forceId : pick(WEAPON_IDS);
  const p = G.player;
  if (p.spare.length < 2) p.spare.push(id);
  // 两把同名合成强化 +1，最多 +3
  else if (p.plus < 3) { p.plus++; showToast(T(WEAPONS[p.weapon]) + ' +' + p.plus, 1.3); }
  showToast(tr('gotWeapon', T(WEAPONS[id])), 1.4);
  return id;
}

// ───────────────────── 12. 层 / 房间 / 门 ─────────────────────
function roomTypesForFloor(f) {
  const list = [];
  const fixed = { 3: 'story_forge', 5: 'story_oil', 6: 'safe', 7: 'story_roster', 10: 'end' };
  if (BAL.BOSS_FLOORS.includes(f)) list.push('boss');
  if (fixed[f]) list.push(fixed[f]);
  const budget = BAL.ROOM_BUDGET(f);
  const weights = [
    ['battle', 45], ['reward', 20], ['trap', 15], ['shop', 12], ['elite', 8],
  ];
  while (list.length < budget) {
    let r = Math.random() * 100, t = 'battle';
    for (const [k, w] of weights) { r -= w; if (r <= 0) { t = k; break; } }
    // 1—2 层不出陷阱房；连续 2 层不出
    if (t === 'trap' && (f <= 2 || G.lastTrapFloor >= f - 2)) t = 'battle';
    if (t === 'trap') G.lastTrapFloor = f;
    list.push(t);
  }
  return list.slice(0, budget);
}
function makeDoors() {
  const f = G.floor, types = [];
  // V48：第 1 层 = 新手教学——固定且温和的房间序列（无陷阱 / 无精英 / 无层主）
  if (f === 1) {
    G.doors = [
      { type: 'battle', preview: { foes: ['slime'], lv: 1, exp: 12 } },   // 教学：移动 / 攻击 / 防御 / 技能 / 清房
      { type: 'reward', preview: null },                                  // 教学：走上平台三选一
      { type: 'battle', preview: { foes: ['slime', 'bat'], lv: 1, exp: 24 } },
      { type: 'shop',   preview: null },
      { type: 'safe',   preview: null },
    ];
    return;
  }
  if (f === 10) {
    G.doors = [
      { type: 'end', preview: { foes: ['king'], lv: 12, exp: 200 } },
      { type: 'battle', preview: previewFor('battle') },
      { type: 'elite', preview: previewFor('elite') },
      { type: 'reward', preview: previewFor('reward') },
      { type: 'shop', preview: previewFor('shop') },
    ];
    return;
  }
  // 固定剧情房先占位（保证必出）
  if (f === 3 && !G.sideDone.includes('forge')) types.push('story_forge');
  if (f === 5 && !G.sideDone.includes('oil')) types.push('story_oil');
  if (f === 6) types.push('safe');
  if (f === 7 && !G.sideDone.includes('roster')) types.push('story_roster');
  if (BAL.BOSS_FLOORS.includes(f) && !G.floorBossDone) types.push('boss');
  const pool = ['battle', 'battle', 'reward', 'shop', 'elite', 'trap'];
  // V32：扩为 5 道门；陷阱房每层最多一道，且 1—2 层不出
  while (types.length < 5) {
    let t = pick(pool);
    if (t === 'trap' && (f <= 2 || types.includes('trap'))) t = 'battle';
    types.push(t);
  }
  G.doors = types.slice(0, 5).map(t => ({ type: t, preview: previewFor(t) }));
}
function previewFor(t) {
  if (['reward', 'shop', 'story_forge', 'story_oil', 'story_roster', 'safe', 'trap', 'end'].includes(t)) return null;
  const f = G.floor, lv = f + (t === 'elite' ? 1 : t === 'boss' ? 2 : 0);
  // V79：敌人种类随层数解锁，低层只见史莱姆 / 蝙蝠，中后期才放法师与螃蟹，
  //  让 10 层爬塔有「越往上越陌生」的递进，而不是第 1 层就刷满 6 种。
  // V81：机制按层投放——1–2 层只留前摇＋冲锋，故低层池加入蜘蛛当冲锋担当
  //  （分裂等机制已被 spawnEnemy 按 MECH_FLOOR 剥离，低层蜘蛛是纯冲锋怪）。
  const pool = f <= 2 ? ['slime', 'bat', 'spider', 'slime']
    : f <= 5 ? ['slime', 'bat', 'spider', 'skull']
    : f <= 8 ? ['slime', 'bat', 'spider', 'skull', 'mage', 'crab']
    : ['spider', 'skull', 'mage', 'crab', 'mage', 'crab'];
  const count = t === 'boss' ? 1 : t === 'elite' ? 1 : 1 + Math.floor(Math.random() * 2);
  const foes = [];
  for (let i = 0; i < count; i++) foes.push(t === 'boss' ? 'boss' : t === 'elite' ? 'crab' : pick(pool));
  const d = EXP_DROP(f);
  return { foes, lv, exp: t === 'boss' ? d.b : t === 'elite' ? d.e : d.n * count, loot: t === 'reward' ? tr('drop') : '' };
}

// ── V80：同局楼层状态快照 ───────────────────────────────────────────────
// 起因：从高层回到已通关的低层时，startFloor() 原先会重新 makeDoors() 并把
//   roomIdx 归零，导致「打过的门 / 已清房间 / 已领奖励」全部消失。
// 方案：切层前固化当前层，进入目标层时若已有快照则整层恢复，不再重新洗牌。
function cloneDoor(d) {
  return {
    type: d.type, preview: d.preview,
    visited: !!d.visited, done: !!d.done, taken: !!d.taken, counted: !!d.counted,
  };
}
/** 把当前房间的完成 / 领取状态回写到它对应的门，供下次进入时恢复 */
function syncRoomToDoor() {
  const r = G.room; if (!r) return;
  const d = G.doors[r.doorIdx]; if (!d) return;
  d.visited = true;
  // r.cleared / wasDone 保底：离场动画会临时把 r.done 置 false 防重复触发，
  //  单看瞬时 done 会把「刚打完的房间」误写成未通关，回低层就又刷一遍怪。
  d.done = (!!r.done || !!r.wasDone || !!r.cleared); d.taken = !!r.taken;
  d.counted = !!r.counted;   // 放弃房间时会随房间一起撤销，避免下次进门不计额度
}
function saveFloorState() {
  const f = G.floor;
  if (!f || !G.doors || !G.doors.length) return;
  if (G.scene !== 'hub' && G.scene !== 'select' && G.scene !== 'settle' &&
      G.scene !== 'playing' && G.scene !== 'room' && G.scene !== 'gameover') return;
  syncRoomToDoor();
  G.floorStates[f] = {
    doors: G.doors.map(cloneDoor),
    roomIdx: G.roomIdx, roomBudget: G.roomBudget,
    floorBossDone: !!G.floorBossDone,
    floorRoomPlan: G.floorRoomPlan ? G.floorRoomPlan.slice() : null,
    cleared: !!G.floorCleared[f],
    lastTrapFloor: G.lastTrapFloor,
  };
}
function restoreFloorState(f) {
  const s = G.floorStates[f];
  if (!s || !s.doors || !s.doors.length) return false;
  G.doors = s.doors.map(cloneDoor);
  G.roomIdx = s.roomIdx || 0;
  G.roomBudget = s.roomBudget || BAL.ROOM_BUDGET(f);
  G.floorBossDone = !!s.floorBossDone;
  G.floorRoomPlan = s.floorRoomPlan ? s.floorRoomPlan.slice() : null;
  if (typeof s.lastTrapFloor === 'number') G.lastTrapFloor = s.lastTrapFloor;
  if (s.cleared) G.floorCleared[f] = true;
  return true;
}

function startFloor(f) {
  if (G.scene !== 'select' && G.scene !== 'settle' && G.scene !== 'gameover' && G.scene !== 'hub') return;
  saveFloorState();                        // V80：先固化当前层，再切换
  G.floor = clamp(f, 1, BAL.MAX_FLOOR);
  G.best = Math.max(G.best, G.floor); saveMem();
  unlockFloor(G.floor);
  const restored = restoreFloorState(G.floor);   // V80：回低层直接整层恢复，不重新洗牌
  if (!restored) {
    G.roomIdx = 0; G.roomBudget = BAL.ROOM_BUDGET(G.floor);
    G.floorBossDone = false; G.floorRoomPlan = roomTypesForFloor(G.floor);
    G.floorCleared[G.floor] = false;
    G.doors = [];
    makeDoors();
  }
  G.rewards = [];
  G.room = null; G.curDoorIdx = -1;        // 不带上一层的房间对象进新层
  if (!G.player) G.player = newPlayer();
  const p = G.player;
  healPlayer(p.floorHeal);
  p.firstHitUsed = false; p.deathWardUsed = false;
  G.effects.length = 0; G.particles.length = 0; G.texts.length = 0;
  G.chest = null; G.expDrops.length = 0; G.merchant = null; G.trade.open = false; G.trade.hover = -1;
  // V77：Poki.start() 移到 firstInput()——首次输入才 gameplayStart
  showToast(tr('floorLabel', G.floor), 1.8, ['floorLabel', G.floor]);
  enterHub();
  // V80：已通关层不再重播新手教学；新层沿用原 tutStart（仅第 1 层生效）
  if (restored) tutReset(); else tutStart();
  // 三幕剧情节点：叙事弹窗结束后自动回到通道房间
  // V77：三幕剧情节点走不暂停的气泡；结局链仍走 queueStory（依赖回调切场景）
  if (G.floor === 3 && islandLayer) islandLayer.storyBubbles(LANG === 'en' ? STORY.floor3.en : STORY.floor3.zh);
  if (G.floor === 7 && islandLayer) islandLayer.storyBubbles(LANG === 'en' ? STORY.floor7.en : STORY.floor7.zh);
}
function resetRun(startNow = true) {
  clearRunSave();   // V81：新开局清档（boot 续档失败 / 显式重开都走这里，旧局存档不残留）
  G.runId = 'run_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  tutReset();   // V48：教学状态复位
  G.player = newPlayer();
  G.exp = 0; G.level = 1; G.expNext = expNeed(1);
  G.wicks = 0; G.kills = 0; G.floor = 1;
  // V80：新一局从零开始，清掉上一局残留的楼层快照，避免旧进度污染
  G.floorStates = {}; G.floorCleared = {}; G.curDoorIdx = -1; G.room = null; G.doors = [];
  G.materials = { iron: 0, ash: 0, blade: 0, dust: 0 };
  G.inventory = { weapons: [], mats: {}, log: [] };
  G.sideItems = { forge: 0, oil: 0, roster: 0 }; G.sideDone = [...G.memory.sides];
  G.sideCur = null; G.sideChosen = -1;
  G.talentOffers = []; G.sealOffers = []; G.lockedOffer = null;
  G.talentLocks = 0; G.noNewSeal = 0; G.lastTrapFloor = -9;
  G.rewardedUsed = 0; G.whispersUsed = 0; G.whisperCd = 0; G.amuletCrack = 0;
  G.endingEgg = false; G.endingChoice = -1;
  G._fakeDoorHinted = false;   // V79：假门钩子每局都能触发，不因上一局标记永久消失
  G.enemies.length = 0; G.projectiles.length = 0; G.pickups.length = 0;
  G.chest = null; G.expDrops.length = 0; G.merchant = null; G.trade.open = false; G.trade.hover = -1;
  G.particles.length = 0; G.texts.length = 0; G.effects.length = 0;
  G.shake = 0; G.flash = 0; G.hitstop = 0;
  G.impact.zT = G.impact.zDur; G.impact.kT = G.impact.kDur; G.impact.zPeak = G.impact.kMag = 0;
  held.left = held.right = false;
  slide.left = slide.right = slide.active = false; slide.dx = 0;
  if (startNow) { G.runs++; saveMem(); startFloor(1); if (islandLayer) islandLayer.announceUnlock(); }
}
function enterRoom(i) {                      // 即时底层：设置房间数据并加载（QA 钩子 / 动画中段调用）
  const d = G.doors[i]; if (!d) return;
  d.visited = true;                          // V39：标记进入过 —— 退出回选门界面后木牌揭晓真实房间名
  // V80：之前已通关的房间原样恢复（无敌人 / 宝箱已领 / 通道常开），
  //   并且不再重复消耗房间额度，避免回到低层后一进门就被判定层结算。
  const wasDone = !!d.done;
  G.room = { type: d.type, preview: d.preview,
             done: wasDone, taken: !!d.taken,
             exitOpen: wasDone, exitTimer: 0,
             doorIdx: i, counted: !!d.counted || !wasDone, wasDone, cleared: wasDone };
  if (!wasDone && !d.counted) { G.roomIdx++; d.counted = true; }
  G.curDoorIdx = i;
  tutMark('enter');                          // V48：教学——进入第一道门达成
  if (d.type === 'boss') G.floorBossDone = true;
  G.toast.t = 0; G.hubTargetX = null;        // 清掉通道提示，避免残留在房间画面
  beginRoom();                              // 直接加载房间，不再弹选门 / 预览面板
}
// V32 选门进场：主角从站位走到门前 → 淡入门洞 → 切房间 → 从画面最左侧走入到站位
function roomEnterWalk() {
  startWalk([{ x0: ROOM_LEFT_GATE, x1: 132, dur: 0.56, face: 1,
               alpha0: 0, alpha1: 1, zoom0: 0.34, zoom1: 1 }]);
}
function enterRoomAnimated(i) {
  const d = G.doors[i]; if (!d || G.walk) return;
  const gateX = HUB_GATES[i].x, px = G.player ? G.player.x : HUB_STAND_X;
  const face = gateX >= px ? 1 : -1;
  G.gateEnter = { idx: i, open: 0 };           // V38：点门后栅栏开始升起
  startWalk([
    // ① 走到门前；门开始升起
    { x0: px, x1: gateX - face * 10, dur: walkDur(Math.abs(gateX - px)), face: face,
      gateOpen0: 0, gateOpen1: 0.55 },
    // ② 门口驻足，栅栏继续升到全开
    { x0: gateX - face * 10, x1: gateX - face * 4, dur: 0.32, face: face,
      gateOpen0: 0.55, gateOpen1: 1 },
    // ③ 侧身走进门洞：被门洞吞没（淡出+缩小+微进深）
    { x0: gateX - face * 4, x1: gateX + face * 14, dur: 0.34, face: face,
      alpha0: 1, alpha1: 0, zoom0: 1, zoom1: 0.28,
      onEnd: () => { G.gateEnter = null; enterRoom(i); roomEnterWalk(); } },
  ]);
}
function beginRoom() {
  const r = G.room; if (!r) return;
  const t = r.type;
  G.enemies.length = 0; G.projectiles.length = 0; G.pickups.length = 0;
  G.effects.length = 0; G.particles.length = 0; G.texts.length = 0;
  G.chest = null; G.expDrops.length = 0; G.merchant = null; G.trade.open = false; G.trade.hover = -1;        // V22：清掉上一间房的宝箱 / 经验光点
  generatePlatforms();
  const p = G.player;
  p.guardTime = 0; p.superTime = 0; p.hitFlash = 0; p.squash = 0; p.knockX = 0;
  p.x = 132; p.y = GROUND_Y; p.vy = 0; p.moveVx = 0; p.onGround = true;
  // 支线收集物：生成在平台边缘，跳上去拾取
  G.pickups = [];
  G.hiddenPlatforms = [{ x: 210, y: PLATFORM_LAYERS[1], w: 96 }, { x: 390, y: PLATFORM_LAYERS[1], w: 96 }];
  // V80：回到已通关房间——不刷怪、不重置宝箱 / 商人 / 支线收集物，通道保持常开。
  //   玩家可自由走动或直接离开，之前打过的痕迹原样保留。
  if (r.wasDone) {
    G.scene = 'playing';
    G.spawnQueue = []; G.spawnTimer = 0; G.waveClearTimer = -1;
    r.done = true; r.exitOpen = true;
    rebuildClearedRoom(r);   // V81：按 room.type 只读重建房间「内容」，不再是一间空房
    // ⑨ 首次回访已通关房间：用岛气泡讲清「进度保留、通道常开」，之后再走原生短提示
    if (!islandLayer || !islandLayer.hint('clearedRoom')) {
      showToast(LANG === 'en' ? 'Already cleared · passages stay open' : '此房已通关 · 通道常开', 1.8);
    }
    return;
  }
  const side = sideForRoom(t);
  if (side && !G.sideDone.includes(side) && G.sideItems[side] < 3) {
    const plats = G.platforms.slice(0, 3);
    for (let i = 0; i < 3; i++) {
      const pl = plats[i % Math.max(1, plats.length)] || { x: 200 + i * 90, y: PLATFORM_LAYERS[0] };
      G.pickups.push({ side, x: pl.x + 18 + (i % 2) * 30, y: pl.y - 12, taken: false, bob: i });
    }
  }
  if (t === 'reward' || t === 'shop' || t === 'safe') {
    // V22：奖励房不再弹面板直接领奖，改为可自由走动的房间，房内一只宝箱，攻击即可开启
    // V23：交易房同样改为可自由走动的房间，房内是商人，靠近 / 点击触发独立交易窗口
    // V66：安全房改为可自由走动的房间——保留随机生成平台，无事发生，只在岛上提示
    G.scene = 'playing';
    G.spawnQueue = []; G.spawnTimer = 0; G.waveClearTimer = -1;
    if (t === 'reward') setupRewardRoom();
    else if (t === 'shop') setupMerchant();
    else { G.room.done = true; G.room.exitOpen = true; }   // 安全房：通道常开，随时可离开
  } else if (['battle', 'elite', 'boss', 'trap', 'end'].includes(t)) {
    G.scene = 'playing';
    let pr = r.preview || previewFor(t === 'trap' ? 'battle' : t);
    if (t === 'end') pr = { foes: ['king'], lv: 12, exp: 200 };
    // 陷阱房伪装：进入后变为伏击，带 0.5 秒预警光效；提示统一由进门 toast 给出
    if (t === 'trap') {
      pr = { foes: ['slime', 'bat', 'slime', 'bat'], lv: G.floor, exp: 40 };
      G.flash = 0.5;
      if (islandLayer) islandLayer.onTrapReveal();
    }
    G.spawnQueue = [];
    for (const f of pr.foes) G.spawnQueue.push({ type: f, onPl: Math.random() < 0.3 });
    G.spawnTimer = 0.9; spawnNextEnemy();
    G.waveClearTimer = -1;
  } else {
    G.scene = 'room';
    setupRoomPanel(t);
  }
  // V22：类型提示移到「进入门之后」——门上不再预告，进门才用 toast 揭晓
  // V66：安全房只在岛上提示「无事发生」，不再弹治疗/剧情面板
  const label = DOOR_LABEL[t] || 'doorBattle';
  showToast(t === 'safe' ? tr('safeNothing') : t === 'reward' ? tr('rwTitle') + ' · ' + tr('rwStepUp') : tr('roomEnter', tr(label)), 2.4);
}
function sideForRoom(t) {
  if (t === 'story_forge' || G.floor === 3 && t === 'battle') return 'forge';
  if (t === 'story_oil' || G.floor >= 4 && G.floor <= 5 && t === 'battle') return 'oil';
  if (t === 'story_roster' || G.floor === 7 && t === 'battle') return 'roster';
  return null;
}
function spawnNextEnemy() {
  const s = G.spawnQueue.shift(); if (!s) return;
  spawnEnemy(s.type, s.x, s.onPl);
  const e = G.enemies[G.enemies.length - 1];
  addParticles(e.x, e.y - 10, 9, '#c8a8d8', { speed: 90, gravity: 40 });
}

// ───────── V44：奖励房三选一道具 ─────────
// 三个平台各摆一件道具，走上平台弹确认框领取（三选一）；中间平台上方"全都拿"看视频拿全部。
// 道具是即时生效的增益：exp / material / seal / weapon / heal，用 name 显示在平台牌上。
function rollRewardItems() {
  const pool = [];
  const expN = Math.round(rand(28, 68));
  const mats = ['iron', 'ash', 'blade', 'dust'];
  const matKey = pick(mats), matN = Math.round(rand(3, 6));
  pool.push({ kind: 'exp',   n: expN, name: '+' + expN + ' ' + tr('exp'), nameEn: '+' + expN + ' EXP' });
  pool.push({ kind: 'mat',   key: matKey, n: matN,
              name: matName(matKey) + ' ×' + matN,
              nameEn: ({ iron:'Iron', ash:'Ash', blade:'Shard', dust:'Dust' })[matKey] + ' ×' + matN });
  const s1 = pick(SEALS);
  pool.push({ kind: 'seal',  key: s1.id, name: T(s1), nameEn: s1.nameEn });
  const w1 = pick(WEAPON_IDS);
  pool.push({ kind: 'weapon', key: w1, name: T(WEAPONS[w1]), nameEn: WEAPONS[w1].nameEn });
  const hpN = Math.round(G.player.maxHp * 0.3);
  pool.push({ kind: 'heal',  n: hpN, name: '+' + hpN + ' HP', nameEn: '+' + hpN + ' HP' });
  // 洗牌取三件（kind 各不重复）
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  return pool.slice(0, 3);
}
function rewardItemName(it) { return LANG === 'en' && it.nameEn ? it.nameEn : it.name; }
// V49：奖励道具图形化 —— 平台与确认框统一使用同一套贴图/矢量像素图，不再写文字名
function rewardAtlasId(it) {
  return ({ knife: 'w1_0', short: 'w0_0', pole: 'w2_0', hammer: 'w5_0' })[it && it.key] || 'w0_0';
}
function rewardTint(it) {
  if (!it) return '#ffd08a';
  if (it.kind === 'exp') return '#ffd76e';
  if (it.kind === 'seal') return '#c9a0ff';
  if (it.kind === 'heal') return '#ff9a9a';
  if (it.kind === 'mat') {
    return ({ iron: '#d8cfc0', ash: '#9fd8b0', blade: '#8ad4ff', dust: '#c9a0ff' })[it.key] || '#b9a8c0';
  }
  return '#ffd08a';
}
function drawRewardItemIcon(it, cx, cy, size) {
  if (!it) return;
  const tint = rewardTint(it);
  ctx.save();
  // 柔光底：让贴图在木牌/暗背景上都清晰，且不与任何控件矩形冲突
  ctx.globalAlpha = 0.20; ctx.fillStyle = tint;
  ctx.beginPath(); ctx.arc(cx, cy + 2, size * 0.58, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  if (it.kind === 'weapon') {
    if (weaponIconReady()) { drawWeaponIcon(rewardAtlasId(it), cx - size / 2, cy - size / 2, size); ctx.restore(); return; }
    drawBtnIcon('sword', cx, cy, size * 0.48, tint, true); ctx.restore(); return;
  }
  if (it.kind === 'exp') drawBtnIcon('coin', cx, cy, size * 0.48, '#ffd76e', true);
  else if (it.kind === 'mat') drawBtnIcon('gem', cx, cy, size * 0.50, tint, true);
  else if (it.kind === 'seal') {
    ctx.shadowColor = tint; ctx.shadowBlur = 10;
    drawBtnIcon('seal', cx, cy, size * 0.50, '#d9b6ff', true);
  } else if (it.kind === 'heal') {
    const u = size / 20;
    ctx.translate(cx, cy); ctx.scale(u, u);
    ctx.strokeStyle = '#ff9a9a'; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-3, -3); ctx.lineTo(-3, -7); ctx.lineTo(3, -7); ctx.lineTo(3, -3); ctx.stroke();
    ctx.strokeRect(-6, -3, 12, 11);
    ctx.fillStyle = '#ff6b6b'; ctx.fillRect(-5, 2, 10, 5);
    ctx.fillStyle = '#fff'; ctx.fillRect(-1, 3, 2, 4); ctx.fillRect(-3, 5, 6, 2);
  }
  ctx.restore();
}
function rewardItemDetails(it) {
  if (!it) return [];
  const en = LANG === 'en';
  if (it.kind === 'exp') {
    return en ? ['Instant gain', '+' + it.n + ' EXP', 'Applied on pickup']
              : ['即时获得', '+' + it.n + ' 经验', '领取后立即生效'];
  }
  if (it.kind === 'mat') {
    return en ? ['Material', matName(it.key) + ' ×' + it.n, 'Stored for forging']
              : ['材料', matName(it.key) + ' ×' + it.n, '存入背包，用于锻造'];
  }
  if (it.kind === 'seal') {
    const s = SEAL_BY_ID[it.key] || {};
    return en ? ['Seal · Passive', s.descEn || s.desc || '', 'Per stack: ' + (s.perEn || s.per || '')]
              : ['刻印 · 被动', s.desc || '', '每层：' + (s.per || '')];
  }
  if (it.kind === 'weapon') {
    const w = WEAPONS[it.key] || { dmg: 0, spd: 1, range: 1 };
    return en ? ['Weapon', 'DMG ' + w.dmg + ' · SPD ' + w.spd + ' · RNG ' + w.range, 'Equipped on pickup']
              : ['武器', '伤害 ' + w.dmg + ' · 攻速 ' + w.spd + ' · 范围 ' + w.range, '领取后自动装备'];
  }
  if (it.kind === 'heal') {
    return en ? ['Recovery', '+' + it.n + ' HP', 'Restores health now']
              : ['恢复', '+' + it.n + ' 生命', '领取后立即回复'];
  }
  return [];
}
// ── V81：已通关房间内容只读重建 ───────────────────────────────────────
// 回访已通关房间不再是一间空房：按 room.type 重建「只读展示」内容——
//   奖励房：三平台道具牌仍在，全部处于已领取态（✓ / 不可再领）；
//   交易房：商人回场，商品全部标记已售出，交易窗只读（刷新 / 购买均拒绝）；
//   战斗 / 精英 / 层主 / 陷阱 / 终章 / 剧情：房内浮动一枚「✓ 已通关」印记（drawClearedMark）；
//   安全房：无事发生，无需重建。
// 重建内容仅用于展示——不发放任何奖励、不重开任何交互（grantRewardItem / tradeBuy 都有守卫）。
function rebuildClearedRoom(r) {
  const t = r.type;
  if (t === 'reward') {
    // 重摆三平台 + 道具牌；allTaken = 只读「已领取」态，takeRewardItem / tryTakeAllRewards 均拒绝
    G.rewardRoom = { items: rollRewardItems(), chosen: -1, allTaken: true, confirm: -1, t: 0 };
    G.chest = null;
    G.platforms = RW_PLATS.map(pl => ({ x: pl.x, y: pl.y, w: pl.w }));
    G.hiddenPlatforms = [];
  } else if (t === 'shop') {
    // 商人回场；商品全部已售出，drawTrade 以「已购买」灰态展示，tradeBuy / 刷新均被守卫拒绝
    setupShop();
    if (G.shop) G.shop.bought = [0, 1, 2];
    G.merchant = { x: 452, y: GROUND_Y, w: 48, h: 66, greeted: false, t: 0 };
    G.trade.open = false; G.trade.sel = -1;
  }
  // 战斗 / 精英 / 层主 / 陷阱 / 终章 / 剧情房靠 drawClearedMark 浮动印记收尾；
  // 奖励 / 交易房在只读内容之上同样显示印记；safe 房仅印记，无其他内容
  r.taken = true;   // 展示态保底：门快照 taken 缺失时也不再显示可领取
}
function setupRewardRoom() {
  G.rewardRoom = { items: rollRewardItems(), chosen: -1, allTaken: false, confirm: -1, t: 0 };
  G.chest = null;                       // V44：奖励房不再用宝箱
  // 奖励房专用三平台：固定位置，正好三个，方便走上去
  G.platforms = RW_PLATS.map(pl => ({ x: pl.x, y: pl.y, w: pl.w }));
  G.hiddenPlatforms = [];
  G.room.taken = false;
  if (islandLayer) islandLayer.hint('rewardRoom');
}
function grantRewardItem(it) {
  if (!it || !G.player) return;
  const p = G.player;
  if (it.kind === 'exp') gainExp(Math.round(it.n * p.expGain));
  else if (it.kind === 'mat') G.materials[it.key] += it.n;
  else if (it.kind === 'seal') { const s = SEAL_BY_ID[it.key]; if (s) p.seals[s.id] = Math.min(3, (p.seals[s.id] || 0) + 1); }
  else if (it.kind === 'weapon') giveWeapon(it.key);
  else if (it.kind === 'heal') healPlayer(it.n);
  addText(p.x, p.y - 70, rewardItemName(it), '#ffd76e', 13);
  Sound.play('pick');
}
function takeRewardItem(i) {
  const rr = G.rewardRoom; if (!rr || rr.chosen >= 0 || rr.allTaken) return;
  const it = rr.items[i]; if (!it) return;
  rr.chosen = i; rr.confirm = -1;
  tutMark('reward');   // V48：教学——奖励房三选一达成
  if (G.room) { G.room.taken = true; G.room.exitOpen = true; }   // 领奖完成 → 右门开启
  grantRewardItem(it);
  showToast(tr('rwGot', rewardItemName(it)), 1.8);
  addEffect('burst', p_center_x(rr, i), RW_PLATS[i].y - 20, 0.6, { radius: 80, color: '#ffd76e' });
  addParticles(p_center_x(rr, i), RW_PLATS[i].y - 20, 22, '#ffd76e', { speed: 140, gravity: 60 });
}
function p_center_x(rr, i) { return RW_PLATS[i].x + RW_PLATS[i].w / 2; }
// 全都拿：玩家主动、看视频；广告期间静音 + 锁输入，结束后恢复（合规清单 B/C）
function tryTakeAllRewards() {
  const rr = G.rewardRoom; if (!rr || rr.chosen >= 0 || rr.allTaken) return;
  if (G.rewardedUsed >= BAL.REWARD_MAX) { showToast(tr('rewardedLeft', 0), 1.2); return; }
  Poki.rewarded(() => { takeAllRewards(); });
}
function takeAllRewards() {
  const rr = G.rewardRoom; if (!rr || rr.chosen >= 0 || rr.allTaken) return;
  rr.allTaken = true; rr.confirm = -1;
  tutMark('reward');   // V48：教学——奖励房领取达成
  if (G.room) { G.room.taken = true; G.room.exitOpen = true; }
  for (const it of rr.items) grantRewardItem(it);
  showToast(tr('rwGot', rr.items.length + (LANG === 'en' ? ' items' : ' 件道具')), 2.0);
  addEffect('burst', W / 2, RW_PLATS[1].y - 30, 0.8, { radius: 130, color: '#ffd76e' });
  G.shake = Math.max(G.shake, 4);
}
function openChest() {
  const c = G.chest; if (!c || c.opened || !G.player) return;
  c.opened = true; c.t = 0;
  if (G.room) { G.room.taken = true; G.room.exitOpen = true; }   // V32：领奖完成 → 右门开启
  const p = G.player, rr = G.rewardRoom || { exp: 30, kind: 'exp' };
  const gain = Math.round(rr.exp * p.expGain);
  gainExp(gain);
  spawnExpDrops(c.x, c.y - 16, gain);           // 经验以黄色光点落地
  const mk = pick(['iron', 'ash', 'blade', 'dust']);
  G.materials[mk] += 2 + p.matDrop;
  let extra = '';
  if (rr.kind === 'weapon') { giveWeapon(); extra = ' · ' + tr('codexWeapon'); }
  else if (rr.kind === 'seal') {
    const s = pick(SEALS);
    if (s) { p.seals[s.id] = Math.min(3, (p.seals[s.id] || 0) + 1); extra = ' · ' + tr('gotSeal', T(s)); }
  } else if (rr.kind === 'talent') {
    const bonus = Math.round(gain * 0.5); gainExp(bonus);
    extra = ' · +' + bonus + ' ' + tr('exp');
  }
  showToast(tr('chestOpen') + '  +' + gain + ' ' + tr('exp') + extra, 2.0);
  addEffect('burst', c.x, c.y - 18, 0.55, { radius: 76, color: '#ffd76e' });
  addParticles(c.x, c.y - 16, 26, '#ffd76e', { speed: 150, gravity: 60, size: 5 });
  addText(c.x, c.y - 52, tr('chestOpen'), '#ffd76e', 13);
  G.shake = Math.max(G.shake, 4);
  Sound.play('win');
}

// ───────── V23：交易房（可游玩房间 + 商人 + 独立液态玻璃交易窗口） ─────────
// 与奖励房同构：进门后是 playing 场景，可自由走动 / 跳跃 / 攻击 / 防御，
// 房内是商人而非宝箱；靠近或点击触发交易，交易在单独浮层里完成，不打断房间。
function setupShop() {
  const keys = Object.keys(G.materials).filter(k => G.materials[k] > 0);
  const need = keys.length ? { kind: pick(keys), n: 2 } : { kind: 'exp', n: Math.round(G.exp * 0.25) };
  G.shop = { need, goods: [pick(WEAPON_IDS), pick(SEALS).id, 'exp'], bought: [], takenGift: false };
  G.trade.bought = false; G.trade.hover = -1; G.trade.flash = 0; G.trade.lineT = 1;
  G.trade.sel = -1;   // V50：默认不选中，玩家点选商品后才在右侧预览
}
function setupMerchant() {
  G.room.taken = false;
  setupShop();
  // 商人贴图沿用已有 NPC：npc_mage.png（紫帽白胡子法师），世界层与窗口右上角共用
  G.merchant = { x: 452, y: GROUND_Y, w: 48, h: 66, greeted: false, t: 0 };
  G.trade.open = false;
}
function merchantRect() {
  const m = G.merchant;
  return m ? { x: m.x - 30, y: m.y - 76, w: 60, h: 80 } : null;
}
function openTrade() {
  if (!G.room || G.room.type !== 'shop') return false;
  if (!G.shop || !G.shop.goods) setupShop();
  G.trade.open = true; G.trade.hover = -1; G.trade.lineT = 0;
  if (G.trade.sel < 0) G.trade.sel = 0;   // V50：进入商店默认预览第一件商品
  return true;
}
function closeTrade() { G.trade.open = false; G.trade.hover = -1; G.trade.sel = -1; }
function tradeLabel(g) {
  return g === 'exp' ? '60 ' + tr('exp') : WEAPONS[g] ? T(WEAPONS[g]) : T(SEAL_BY_ID[g] || { name: g });
}
// 悬停不同商品 → 商人说不同的话；成交 / 已售出 / 空闲各有台词
function tradeLine() {
  const t = G.trade, sh = G.shop || { goods: [], bought: [] };
  if (t.flash > 0) return tr('lineDeal');
  if (t.hover >= 0) {
    if ((sh.bought || []).includes(t.hover)) return tr('lineSold');
    const g = (sh.goods || [])[t.hover];
    if (g === 'exp') return tr('lineExp');
    if (WEAPONS[g]) return tr('lineWeapon');
    return tr('lineSeal');
  }
  return tr('lineIdle');
}
function tradeBuy(i) {
  const sh = G.shop;
  if (G.room && G.room.wasDone) return false;   // V81：已通关房间的交易窗只读，不重复发放
  if (!sh || (sh.bought || []).includes(i) || !sh.goods[i]) return false;
  if (!payNeed()) { showToast(tr('noMat'), 1.2); return false; }
  sh.bought.push(i); applyGoods(i);
  G.trade.bought = true; G.trade.flash = 1.6; G.trade.lineT = 0;
  if (G.room) { G.room.taken = true; G.room.exitOpen = true; }   // V32：成交完成 → 右门开启
  Sound.play('pick'); return true;
}
function handleTradeClick(p) {
  if (inRect(p, TRADE_CLOSE)) { closeTrade(); return; }
  if (inRect(p, TRADE_BUY)) {
    if (G.trade.sel >= 0) tradeBuy(G.trade.sel);   // V50：独立购买键 → 购买当前预览商品
    return;
  }
  if (inRect(p, TRADE_REFRESH)) {
    if (G.room && G.room.wasDone) return;   // V81：已通关房间只读，不允许刷新进货
    Poki.rewarded(() => {
      const wasBought = G.trade.bought; setupShop(); G.trade.bought = wasBought;
      G.trade.sel = -1;
      showToast(tr('refresh'), 1.2);
    });
    return;
  }
  for (let i = 0; i < TRADE_ROW.length; i++) if (inRect(p, TRADE_ROW[i])) {
    if (!(G.shop && (G.shop.bought || []).includes(i))) {   // V50：点商品 = 选中预览，不再直接购买
      G.trade.sel = i; Sound.play('pick');
    }
    return;
  }
  if (!inRect(p, TRADE)) closeTrade();       // 点击窗口外收起，回到可自由走动的房间
}

function roomClear() {
  // V80：先把当前房间状态回写到门；已通关房间 / 已通关层的再次离开只回通道，
  //   不重复发奖励、不重复弹层结算（否则回低层打一扇门会立刻又开一次结算面板）。
  if (G.room) G.room.cleared = true;   // r.done 会被离场动画临时清零，用持久标记兜底
  syncRoomToDoor();
  saveRunState();   // V81：房间清空即落盘（本局进度持久化）
  if (G.room && (G.room.wasDone || G.floorCleared[G.floor])) { enterHub(); return; }
  // V77：首间房清空后 10 秒内前置「假门」钩子（仅一次）
  if (islandLayer && G.floor === 1 && G.roomIdx <= 1 && !G._fakeDoorHinted) {
    G._fakeDoorHinted = true; islandLayer.onFakeDoorHint();
  }
  const t = G.room ? G.room.type : 'battle';
  if (t === 'boss') {
    G.wicks = Math.min(BAL.WICK_MAX, G.wicks + 1);
    showToast(tr('wickGet', G.wicks), 2.2, ['wickGet', G.wicks]); Sound.play('wick');
    // 合规清单 B：进入选门/技能选择界面不是 commercialBreak 的正确时机；插页只在退出暂停/回游戏时发
    if (G.player.extraTalent) G.extraSettle = true;
  }
  if (t === 'end') { showEnding(); return; }
  // 本层房间额度用尽 → 层结算；否则回选门
  if (G.roomIdx >= G.roomBudget || (t === 'boss' && G.floor === 9)) openSettle();
  else enterHub();   // V39：本层门固定，进入过的门保留并揭晓房间名，不再重新随机
}
// V32 完成任务后：主角走到通道门 → 淡出 → 结算
// V66：side=-1 表示从左通道离开，出口动画方向随通道（左右皆可离房）
function exitWalk(next, side = 1) {
  if (G.walk) return;
  if (G.room) G.room.exitOpen = true;
  const p = G.player, px = p ? p.x : 300;
  const gate = side > 0 ? ROOM_RIGHT_GATE : ROOM_LEFT_GATE;
  const x1 = gate - side * 4;
  startWalk([
    { x0: px, x1, dur: walkDur(Math.max(1, Math.abs(x1 - px))), face: side },
    { x0: x1, x1: gate + side * 10, dur: 0.28, face: side,
      alpha0: 1, alpha1: 0, zoom0: 1, zoom1: 0.34, onEnd: next },
  ]);
}
function roomClearAnimated(side = 1) {
  if (G.walk) return;
  if (G.room && G.room.type === 'end') { showEnding(); return; }
  exitWalk(() => roomClear(), side);
}
function leaveRoomAnimated(side = 1) {
  if (G.walk) return;
  exitWalk(() => leaveRoom(), side);
}
// V79：层结算时给「下一扇门」一个可预期目标：3/6/9 层主、10 层终局，其余普通战斗。
//  用 {zh,en} 直供适配层（它不走 tr()），结算之外不再弹一层面板。
function nextFloorPreview(f) {
  if (f > BAL.MAX_FLOOR) return { zh: '塔顶 · 回声的尽头', en: 'The spire — end of the echo' };
  if (f === BAL.MAX_FLOOR) return { zh: '第 10 层 · 终局之门', en: 'Floor 10 · Final gate' };
  if (BAL.BOSS_FLOORS.includes(f)) return { zh: '第 ' + f + ' 层 · 层主房', en: 'Floor ' + f + ' · Warden' };
  return { zh: '第 ' + f + ' 层 · 战斗房', en: 'Floor ' + f + ' · Battle' };
}
function openSettle() {
  if (G.floor === 1) tutMark('done');   // V48：教程完成不在清房时误触发，留到本层结算
  if (islandLayer) islandLayer.onFloorClear({
    floor: G.floor, wicks: G.wicks, items: G.kills || 0,   // items 对齐文案「击退 N 敌」
    nextPreview: nextFloorPreview(G.floor + 1),
  });
  unlockFloor(G.floor + 1);   // 通关本层 → 解锁下一层
  G.floorCleared[G.floor] = true;   // V80：标记本层已通关，回到低层不再重复结算
  saveFloorState();
  G.scene = 'settle'; G.offerPhase = 'talent';
  rollTalentOffers(); rollSealOffers();
  if (G.extraSettle) { G.extraSettle = false; G.extraRound = true; }
  Poki.stop();
}
function advanceSettle() {
  if (G.offerPhase === 'talent') {
    G.offerPhase = 'seal';
    if (!G.sealOffers.length) rollSealOffers();
    return;
  }
  if (G.extraRound) { G.extraRound = false; G.offerPhase = 'talent'; rollTalentOffers(); return; }
  G.noNewSeal = (G.noNewSeal || 0) + 1;
  if (G.floor >= BAL.MAX_FLOOR) { showEnding(); return; }
  startFloor(G.floor + 1);
}

// ───────────────────── 13. 房间面板 ─────────────────────
function setupRoomPanel(t) {
  G.room.taken = false; G.sideCur = null; G.sideChosen = -1;
  if (t === 'reward') {
    const d = EXP_DROP(G.floor);
    G.rewardRoom = { exp: Math.round(rand(20, 60)), kind: 'exp' };
    const roll = Math.random();
    if (roll < 0.12) { G.rewardRoom.kind = 'weapon'; giveWeapon(); }
    else if (roll < 0.20) { G.rewardRoom.kind = 'talent'; }
    else if (roll < 0.30) { G.rewardRoom.kind = 'seal'; }
  } else if (t === 'shop') {
    setupShop();                              // V23：商品数据仍兼容旧面板兜底
  } else if (t.startsWith('story_')) {
    G.sideCur = t.slice(6);
    G.sideChosen = -1;
    G.sideDelivered = false;
    G.sideDotHit = [false, false, false];
    queueStory({ who: '', zh: SIDES[G.sideCur].lines, en: SIDES[G.sideCur].linesEn });
  } else if (t === 'safe') {
    healPlayer(Math.round(G.player.maxHp * 0.15));
    queueStory({ who: 'watcher', zh: ['这里没有战斗。', '歇一口气。'], en: ['No fighting here.', 'Take a breath.'] });
  }
}
function leaveRoom() {
  if (G.room) G.room.cleared = true;   // V80：领奖 / 清房后的离开，持久标记兜底
  syncRoomToDoor();   // V80：离开房间即把完成 / 领取状态回写到门
  if (G.room && (G.room.wasDone || G.floorCleared[G.floor])) { enterHub(); return; }
  if (G.roomIdx >= G.roomBudget) openSettle();
  else enterHub();   // V39：本层门固定，保留已揭晓的门
}
function handlePanelClick(p) {
  if (G.scene === 'settle') {
    for (let i = 0; i < CARDS.length; i++) if (inRect(p, CARDS[i])) {
      if (G.offerPhase === 'talent') buyTalent(i); else takeSeal(i);
      return;
    }
    if (inRect(p, BTN_LEAVE)) { if (G.offerPhase === 'talent') advanceSettle(); else advanceSettle(); return; }
    return;
  }
  if (G.scene === 'room') {
    const t = G.room.type;
    if (t.startsWith('story_')) {
      // 跳上平台拾取：点击三个平台上的发光物
      for (let i = 0; i < SIDE_DOTS.length; i++) {
        const d = SIDE_DOTS[i];
        if (!G.sideDotHit[i] && Math.abs(p.x - d.x) < 52 && Math.abs(p.y - d.y) < 26) {
          G.sideDotHit[i] = true;
          G.sideItems[G.sideCur] = Math.min(3, G.sideItems[G.sideCur] + 1);
          Sound.play('pick');
          showToast(tr('collectN', T(SIDES[G.sideCur], 'item'), G.sideItems[G.sideCur]), 1.1);
          return;
        }
      }
      if (G.sideItems[G.sideCur] >= 3 && !G.sideDelivered) {
        if (inRect(p, BTN_SIDE_A)) { deliverSide(0); return; }
        if (inRect(p, BTN_SIDE_B)) { deliverSide(1); return; }
        if (inRect(p, BTN_SIDE_VIDEO)) { deliverSide(-1); return; }
      }
      if (inRect(p, BTN_LEAVE)) { leaveRoom(); return; }
      return;
    }
    if (t === 'reward') {
      if (!G.room.taken && inRect(p, BTN_SIDE[0])) {
        G.room.taken = true; gainExp(Math.round(G.rewardRoom.exp * G.player.expGain));
        showToast('+' + G.rewardRoom.exp + ' ' + tr('exp'), 1.4); Sound.play('pick'); return;
      }
      if (inRect(p, BTN_REWARD)) {
        Poki.rewarded(() => { gainExp(Math.round(G.rewardRoom.exp * G.player.expGain)); showToast(tr('takeDouble'), 1.4); });
        return;
      }
      if (inRect(p, BTN_LEAVE)) { leaveRoom(); return; }
      return;
    }
    if (t === 'shop') {
      if (inRect(p, BTN_SHOP_REFRESH)) {
        if (G.room && G.room.wasDone) return;   // V81：已通关房间只读
        Poki.rewarded(() => { setupShop(); showToast(tr('refresh'), 1.2); }); return;
      }
      for (let i = 0; i < 3; i++) if (inRect(p, BTN_ROW[i])) { tradeBuy(i); return; }
      if (inRect(p, BTN_LEAVE)) { leaveRoom(); return; }
      return;
    }
    if (inRect(p, BTN_LEAVE)) { leaveRoom(); return; }
  }
}
function payNeed() {
  const n = G.shop.need;
  if (n.kind === 'exp') { if (G.exp < n.n) return false; G.exp -= n.n; return true; }
  if (G.materials[n.kind] < n.n) return false;
  G.materials[n.kind] -= n.n; return true;
}
function applyGoods(i) {
  const g = G.shop.goods[i];
  if (g === 'exp') { gainExp(Math.round(60 * G.player.expGain)); showToast('+60 ' + tr('exp'), 1.3); }
  else if (WEAPONS[g]) { giveWeapon(); }
  else { const s = SEAL_BY_ID[g]; if (s) { G.player.seals[s.id] = Math.min(3, (G.player.seals[s.id] || 0) + 1); showToast(tr('gotSeal', T(s)), 1.3); } }
}
function applySide(id, choice) {
  const p = G.player;
  if (id === 'forge') {
    if (choice === 0) p.flatAtk += 1;
    else p.guardReduce = Math.min(0.9, p.guardReduce + 0.10);
  } else if (id === 'oil') {
    if (choice === 0) p.absCd = Math.max(BAL.ABS_CD_MIN, p.absCd * 0.85);
    else p.showHidden = true;
  } else if (id === 'roster') {
    if (choice === 0) p.guardDurMul = 1.2;
    else { const fresh = SEALS.find(x => !p.seals[x.id]) || pick(SEALS); p.seals[fresh.id] = 1; }
  }
}
function markSideDone(id) {
  G.sideDelivered = true;
  if (G.room) G.room.exitOpen = true;   // V32：支线交付完成 → 右门开启
  if (!G.sideDone.includes(id)) { G.sideDone.push(id); saveMem(); }
  showToast(LANG === 'en' ? SIDES[id].revealEn : SIDES[id].reveal, 2.2);
  Sound.play('wick');
}
function deliverSide(choice) {
  const id = G.sideCur;
  if (G.sideDelivered || G.sideItems[id] < 3) return;
  if (choice === -1) {
    if (G.rewardedUsed >= BAL.REWARD_MAX) { showToast(tr('rewardedLeft', 0), 1.2); return; }
    // 表 26：支线 1/2「两项都拿」、支线 3「额外获得另一项」
    Poki.rewarded(() => { applySide(id, 0); applySide(id, 1); G.sideChosen = 2; markSideDone(id); });
    return;
  }
  applySide(id, choice); G.sideChosen = choice; markSideDone(id);
}

// ───────────────────── 14. 叙事弹窗 / 结局 / 死亡 ─────────────────────
function queueStory(seg, after) {
  // 合规清单 B：叙事过场属于「中断」，若当前正在游玩则先发 gameplayStop
  const wasPlaying = Poki.state === 'playing';
  if (wasPlaying) Poki.stop();
  G.story = { seg, after: after || null, idx: 0, t: 0, prevScene: G.scene, wasPlaying };
  G.scene = 'story';
}
function advanceStory() {
  if (!G.story) return;
  G.story.idx++; G.story.t = 0;
  if (G.story.idx >= (LANG === 'en' ? G.story.seg.en : G.story.seg.zh).length) {
    const after = G.story.after, prev = G.story.prevScene, wasPlaying = G.story.wasPlaying;
    G.story = null; G.scene = prev || 'playing';
    if (after) after();
    // 合规清单 B：过场结束回到可游玩场景才恢复 gameplayStart；结局链（ending/gameover）由各自函数处理，不在此处发
    if (wasPlaying && ['playing', 'room', 'hub'].includes(G.scene)) Poki.start();
  }
}
// 合规清单 A：剧情过场可跳过——Esc 直接推进到对话末句并走完正常收尾（含 gameplayStart 恢复）
function skipStory() {
  if (G.scene !== 'story' || !G.story) return;
  const zh = LANG === 'en' ? G.story.seg.en : G.story.seg.zh;
  G.story.idx = Math.max(0, (zh ? zh.length : 1) - 2);
  advanceStory();
}
function showEnding() {
  G.scene = 'ending_intro';
  G.endingEgg = G.sideDone.length >= 3;
  G.wicks = BAL.WICK_MAX;                 // 插入三枚灯芯，点亮封灯
  queueStory(STORY.king, () => {
    G.scene = 'ending';
    Sound.play('wick');
  });
}
function finishEnding() {
  G.runs++; G.best = BAL.MAX_FLOOR; saveMem();
  G.scene = 'gameover'; G.won = true;
  clearRunSave();   // V81：通关即清档，下一局从零开始
  Poki.stop();   // 合规清单 B：进入菜单只发 gameplayStop；插页信号留到 restartRun 准备回游戏时发
}
function gameOver() {
  G.scene = 'gameover'; G.won = false;
  G.best = Math.max(G.best, G.floor);
  G.runs++; saveMem();
  clearRunSave();   // V81：死亡即清档（局已终，不再提供「继续上一局」）
  G.gameoverFirst = !G.deathUsedOnce; G.deathUsedOnce = true;
  Poki.stop(); Sound.play('lose'); showToast('', 0);   // 合规清单 B：同上，死亡只发 gameplayStop
  if (islandLayer) islandLayer.onFirstDeath();
}
// ─── 记忆固化：死亡界面黄色按钮，看完激励视频后把「1 件关键物」带进下一局 ───
//   · 不是复活：本局仍判负、统计照常结算，只把跨局保留物写进 G.carryOver
//   · 携带物优先级：有灯芯(wick)则带灯芯，否则带封印(seal)
//   · 真正的携带动作发生在 restartRun()，这里只负责「标记 + 反馈」
function doMemorySolid() {
  Poki.rewarded(() => {
    G.carryOver = G.wicks > 0 ? 'wick' : 'seal';
    showToast(tr('memorySolidDesc'), 1.8);
  });
}
// ─── 立即重组：死亡界面「按 Enter / 点击任意处」的新开一局入口 ───
//   · 必须处于 gameover 场景才生效，避免误触重开
//   · 经 breakThen 插入广告断点；换场前取出 G.carryOver 并清空标记（一次性消费）
//   · resetRun(true) 重置全部局内状态；若上一步固化了灯芯，则新局补 1 根灯芯
function restartRun() {
  if (G.scene !== 'gameover') return;
  // V79：「点任意处，立刻再来一局」名副其实——不再经 breakThen 等广告结束才换场。
  //  插页信号统一收口在 layer.resumeFromPause()（关暂停回玩法）；死亡重开只发
  //  gameplayStop → gameplayStart，既缩短失败→再开路径，也不绕开唯一广告出口。
  if (islandLayer) islandLayer.beginNewRun();
  const carry = G.carryOver; G.carryOver = null;
  resetRun(true);
  if (carry === 'wick') G.wicks = 1;
  Poki.start();
}

function backToSelect() { if (G.scene !== 'gameover') return; Poki.stop(); G.scene = 'select'; G.selectHover = -1; }
function togglePause() {
  if (G.scene === 'playing') { G.scene = 'paused'; Poki.stop(); }
  else if (G.scene === 'paused') {
    // 表 25：离开暂停是插页信号点；此时 state 为 idle，顺序 stop → break → start
    // V77：经 layer 唯一出口发信号并埋点（ads/commercial_break）
    if (islandLayer) islandLayer.resumeFromPause(); else Poki.signalBreak();
    G.scene = 'playing'; Poki.start();
  }
}
function toggleWhisper() { G.settings.whisper = !G.settings.whisper; saveMem(); Sound.play('pick'); }
function toggleLang() {
  LANG = LANG === 'zh' ? 'en' : 'zh';
  try { document.documentElement.lang = LANG === 'en' ? 'en' : 'zh-CN'; document.title = LANG === 'en' ? 'Echo Dungeon' : '回声地牢'; } catch (e) {}
  saveMem(); Sound.play('pick');
  invalidateGlass();    // V18：语言切换后文字全变，磨砂底与快照立即重算，避免旧字形残留
  if (G.story) G.story.idx = Math.min(G.story.idx, (LANG === 'en' ? G.story.seg.en : G.story.seg.zh).length - 1);
}
function handleConfirm() {
  if (G.scene === 'cover') { enterFromCover(); return; }
  if (G.scene === 'intro') introAdvance();   // V26：确认键推进分镜
  else if (G.scene === 'story') advanceStory();
  else if (G.scene === 'select') {
    const f = (G.selectHover >= 0 ? G.selectHover : G.floor - 1) + 1;
    if (f <= G.unlocked) startFloor(f); else G.lockHint = 1.6;
  }
  else if (G.scene === 'gameover') restartRun();
  else if (G.scene === 'paused') togglePause();
  else if (G.scene === 'hub') { const i = G.hubSel >= 0 ? G.hubSel : 0; if (G.doors[i]) enterRoomAnimated(i); }
  else if (G.scene === 'settle') advanceSettleOrPick();
  else if (G.scene === 'room') leaveRoom();
  else if (G.scene === 'ending') finishEnding();
}
function advanceSettleOrPick() {
  if (G.scene === 'settle') {
    if (G.offerPhase === 'talent') { const i = G.talentOffers.findIndex((_, k) => !G.talentBought.includes(k)); if (i >= 0) buyTalent(i); else advanceSettle(); }
    else advanceSettle();
  }
}
function pickCard(i) {
  if (G.scene === 'hub') enterRoomAnimated(i);
  else if (G.scene === 'settle') { if (G.offerPhase === 'talent') buyTalent(i); else takeSeal(i); }
  else if (G.scene === 'room') {
    const t = G.room ? G.room.type : '';
    if (t.startsWith('story_')) {
      if (i < SIDE_DOTS.length) handlePanelClick(SIDE_DOTS[i]);
      else deliverSide(-1);
    } else handlePanelClick({ x: BTN_ROW[i].x + 60, y: BTN_ROW[i].y + 16 });
  } else if (G.scene === 'ending') { G.endingChoice = i === 0 ? 0 : 1; finishEnding(); }
}

// ───────────────────── 15. 封面 / 过场 / 开场 ─────────────────────
// 封面：加载完成后的第一屏，点击后才进开场
function startCover() {
  G.scene = 'cover'; G.cover = { t: 0 };
  G.enemies.length = 0; G.particles.length = 0; G.effects.length = 0;
  G.texts.length = 0; G.platforms = [];
  held.left = held.right = false;
}
function enterFromCover() {
  if (G.scene !== 'cover' || G.fade) return;
  startFade('intro', 'introCh', 1.1, startIntro);
}
// ═════════════════════ V32 进出场走位过场 ═════════════════════
// 一段走位 step：{ x0,x1,dur,face,alpha0,alpha1,zoom0,zoom1,onEnd }
//   alpha/zoom 由绘制层读取；onEnd 在该段结束时触发（可切场景并再启一段走位）。
// 走位期间锁输入，主角位置/朝向/动作由这里驱动；updateCombat 因 inputEnabled=false 自动冻结。
function walkEase(u) { return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2; }
function startWalk(steps, onDone) {
  const list = Array.isArray(steps) ? steps.slice() : [steps];
  if (!list.length) { if (onDone) onDone(); return; }
  G.walk = { list, idx: 0, t: 0, onDone: onDone || null, a: 1, z: 1 };
  G.inputEnabled = false;
  held.left = held.right = false;
  slide.left = slide.right = slide.active = false; slide.dx = 0;
  const s = list[0], p = G.player;
  G.walk.a = s.alpha0 == null ? 1 : s.alpha0;
  G.walk.z = s.zoom0 == null ? 1 : s.zoom0;
  if (p) {
    p.x = s.x0; p.y = GROUND_Y; p.vy = 0; p.onGround = true;
    p.facing = s.face || (s.x1 >= s.x0 ? 1 : -1);
    setPlayerAction('walk', 99);   // V34：单帧走姿，避免 run 4 帧循环导致进场主角抖
  }
}
function updateWalk(dt) {
  const w = G.walk; if (!w) return;
  const s = w.list[w.idx]; if (!s) { G.walk = null; G.inputEnabled = true; return; }
  w.t += dt;
  const u = clamp(w.t / Math.max(0.01, s.dur), 0, 1);
  const e = walkEase(u), p = G.player;
  if (p) {
    p.x = s.x0 + (s.x1 - s.x0) * e; p.y = GROUND_Y; p.vy = 0; p.onGround = true;
    if (s.face) p.facing = s.face;
  }
  // V54：透明度/缩放/门栅栏统一走 easeInOut，与位移曲线一致——进出房不再匀速突变
  const eu = easeInOut(u);
  w.a = s.alpha0 == null ? 1 : s.alpha0 + (s.alpha1 - s.alpha0) * eu;
  w.z = s.zoom0 == null ? 1 : s.zoom0 + (s.zoom1 - s.zoom0) * eu;
  // V38：同步当前门的栅栏升起进度
  if (G.gateEnter && s.gateOpen0 != null) {
    G.gateEnter.open = s.gateOpen0 + (s.gateOpen1 - s.gateOpen0) * eu;
  }
  if (u >= 1) {
    const end = s.onEnd;
    w.idx++; w.t = 0;
    if (end) end();                       // 可切场景 / 再 startWalk（替换 G.walk）
    if (w.idx >= w.list.length && G.walk === w) {
      G.walk = null; G.inputEnabled = true;
      if (w.onDone) w.onDone();
    }
  }
}
function walkVisual() { const w = G.walk; return w ? { alpha: w.a, zoom: w.z } : null; }
function walkDur(dist) { return clamp(dist / 380, 0.28, 1.2); }

// 通用黑幕过场：淡入 → 最暗时切场景 → 淡出，中间浮一行章节字
function startFade(to, label, dur = 1.0, onMid = null) {
  G.fade = { t: 0, dur, to, label, onMid, fired: false };
  G.inputEnabled = false;
}
function updateFade(dt) {
  const f = G.fade; if (!f) return;
  f.t += dt;
  if (!f.fired && f.t >= f.dur * 0.5) {
    f.fired = true;
    if (f.onMid) f.onMid(); else G.scene = f.to;
  }
  if (f.t >= f.dur) { G.fade = null; G.inputEnabled = true; }
}
function drawFade() {
  const f = G.fade; if (!f) return;
  const u = clamp(f.t / f.dur, 0, 1);
  // V54：快淡入 → 全黑停留（中点切场景）→ 快淡出，透明度走缓入曲线避免匀速突变
  const a = easeIn(clamp(Math.min(u / 0.22, (1 - u) / 0.22), 0, 1));
  ctx.save();
  ctx.fillStyle = 'rgba(6,4,10,' + (a * 0.995) + ')'; ctx.fillRect(0, 0, W, H);
  if (f.label) {
    ctx.globalAlpha = clamp((a - 0.72) / 0.28, 0, 1);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#e8d6b0'; ctx.font = 'bold 15px ' + FONT;
    ctx.fillText(tr(f.label), W / 2, 176);
    ctx.strokeStyle = 'rgba(200,160,100,.65)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(W / 2 - 46, 188); ctx.lineTo(W / 2 + 46, 188); ctx.stroke();
  }
  ctx.restore();
}
function startIntro() {
  G.scene = 'intro'; G.intro = { t: 0, tt: 0, beat: -1, px: 0, bx: 0, wait: false };
  G.player = newPlayer(); G.player.x = 176;
  generatePlatforms();
  G.enemies.length = 0; spawnEnemy('boss', 468);
  G.enemies[0].scale = 5.6;
  G.enemies[0].cutscene = true;             // V22：开场层主只演出，不跑攻击 AI
  G.enemies[0].x = 700; G.player.x = -60;
  G.storySeq = STORY.intro; G.storyIdx = 0; G.storyT = 0;
}
// V26：「按任意键继续」开场 —— 每一拍（分镜）进入时重置拍内计时并触发该拍的
//   动作 / 站位 / 光效 / 独白；拍演完后等待玩家输入，由 introAdvance() 推进下一拍。
function introEnterBeat(bi) {
  const q = G.intro; if (!q) return;
  q.beat = clamp(bi, 0, INTRO_BEATS.length - 1);
  q.t = 0; q.wait = false;
  const b = INTRO_BEATS[q.beat], p = G.player;
  if (p) {
    p.facing = b.face;
    const beatHold = INTRO_BEAT_DUR + 0.15;
    // V34：开场入场拍也用单帧走姿（原 run 4帧循环 → 脚底补偿把人做得 ±1.42px 方波抖）
    if (b.act === 'walk') setPlayerAction('walk', beatHold);
    else if (b.act === 'look') setPlayerAction('stand', beatHold);
    else if (b.act === 'idle') setPlayerAction('idle', beatHold);
    else if (b.act === 'guard') setPlayerAction('defend', beatHold);
    else {                                   // draw「亮械」：静立持械，武器走 weapon_sheet 叠层
      //   旧实现按 SHAPE_ANIM[playerShape()] 触发 daggerStab 等攻击帧，
      //   那些帧武器烘焙在本体里且是平头半截匕首（「半把剑/剑不尖」）。
      //   改用 stand：本体徒手静立 + 叠层画修好的斜尖武器，亮械更清晰完整。
      setPlayerAction('stand', beatHold);
    }
    const alert = b.fx === 'alert', draw = b.fx === 'draw';
    // 光环只在「亮械 / 回头戒备」两拍出现，前三拍只用零散火星，形成由静到动的递进
    if (b.ring) addEffect('ring', p.x, p.y - CUT_LIFT - 34, 0.7,
      { radius: alert ? 42 : 26, color: alert ? '#ff9a5c' : '#ffd08a' });
    addParticles(p.x, p.y - CUT_LIFT - 26, draw || alert ? 12 : 4,
      alert ? '#ffb45c' : '#ffcf8a',
      { speed: draw || alert ? 90 : 34, gravity: -10, size: 2 });
  }
  const boss = G.enemies[0];
  if (boss) {
    boss.bossAct = b.boss; boss.bossActT = INTRO_BEAT_DUR + 0.2; boss.animT = 0;
    boss.fly = (b.boss === 'fly');
  }
  G.storyT = 0; G.storyIdx = q.beat;         // 一拍一句独白
}
// 玩家输入推进：最后一拍时结束开场进选层；演出未完也允许随时推进（分镜快进）
function introAdvance() {
  const q = G.intro; if (!q || G.scene !== 'intro' || G.fade) return;
  if (q.beat >= INTRO_BEATS.length - 1) { skipIntro(); return; }
  introEnterBeat(q.beat + 1);
}
function updateIntro(dt) {
  const q = G.intro; if (!q) return;
  q.tt = (q.tt || 0) + dt;
  if (q.beat < 0) introEnterBeat(0);
  q.t += dt;
  // 入场位移缓动用不重置的总时间 tt（每拍重置的 t 只驱动拍内演出与「按任意键继续」判定）
  const e1 = 1 - Math.pow(1 - clamp((q.tt - 0.18) / 1.75, 0, 1), 3);
  const e2 = 1 - Math.pow(1 - clamp((q.tt - 0.55) / 1.75, 0, 1), 3);
  // V26：本拍演出完毕进入等待，显示「按任意键继续」；不再自动换拍 / 自动结束
  if (q.t >= INTRO_BEAT_DUR + 0.35) q.wait = true;
  // 站位：入场缓动 + 每拍的轻微前后位移，指数插值保证整段是连续动作而非跳切
  const b = INTRO_BEATS[q.beat] || INTRO_BEATS[0];
  const k = 1 - Math.exp(-dt * 3.2);
  q.px += (b.px - q.px) * k;
  q.bx += ((b.boss === 'fly' ? 0 : -b.px * 0.45) - q.bx) * k;
  if (G.player) G.player.x = -60 + (176 + 60) * e1 + q.px;
  if (G.enemies[0]) G.enemies[0].x = 700 - (700 - 468) * e2 + q.bx;
  if (Math.random() < dt * 14) addParticles(rand(60, 580), rand(120, 252), 1, '#ffb45c', { speed: 18, gravity: -18, size: 2 });
}
function skipIntro() {
  if (G.scene !== 'intro' || G.fade) return;
  startFade('select', 'introCh', 1.15, () => {
    G.scene = 'select'; G.selectHover = -1;
    held.left = held.right = false;
    G.enemies.length = 0; G.platforms = [];
  });
}
function floorAt(p) {
  for (let i = 0; i < FLOOR_NODES.length; i++) {
    const n = FLOOR_NODES[i];
    if (inRect(p, n) || inRect(p, { x: n.x + n.w - 26, y: n.y + n.h - 30, w: 34, h: 42 })) return i;
  }
  return -1;
}

// ───────────────────── 16. 更新 ─────────────────────
function updateVisual(dt) {
  G.time += dt;
  // V15 帧率精度：敌人动作时钟改用真实 dt（原在渲染层固定 +0.016，与刷新率脱钩、且非战斗场景不走）
  for (const _e of G.enemies) _e.animT = (_e.animT || 0) + dt;
  const _ap = G.player;
  if (_ap) {
    _ap.animT = (_ap.animT || 0) + dt;
    _ap.actionHold = Math.max(0, (_ap.actionHold || 0) - dt);
    // 静止计时：仅在实际可操控角色的场景累加，满 3 秒进入待机动效
    //   （移动 / 跳跃 / 出招 / 受击都重置）。封面 / 开场 / 选层 / 结算等界面
    //   不计入待机，避免一进 hub 就因历史累计而立刻播放待机动效。
    const playable = G.scene === 'hub' || G.scene === 'playing' || G.scene === 'room';
    if (!playable) { _ap.idleT = 0; _ap.idleCalm = false; }
    else {
      const busy = held.left || held.right || slide.left || slide.right || !_ap.onGround ||
        _ap.actionHold > 0 || _ap.hitFlash > 0 || _ap.superTime > 0 || _ap.guardTime > 0;
      _ap.idleT = busy ? 0 : (_ap.idleT || 0) + dt;
      _ap.idleCalm = _ap.idleT >= 3;
    }
  }
  if (G.unlockFlash) { G.unlockFlash.t -= dt; if (G.unlockFlash.t <= 0) G.unlockFlash = null; }
  if (G.lockHint > 0) G.lockHint = Math.max(0, G.lockHint - dt);
  // V54：非线性衰减——震屏/闪白用「指数 + 线性」混合，冲击瞬间强、随后快速收敛，
  //   不再是匀速直线回落（那会让余震拖沓、闪白发灰）
  G.shake = Math.max(0, G.shake * (1 - Math.min(0.92, dt * 9)) - dt * 0.5);
  G.flash = Math.max(0, G.flash * (1 - Math.min(0.92, dt * 7)) - dt * 0.3);
  // V70：打击冲击计时——两段独立推进，到时归零；非线性曲线在绘制时按进度求值
  const im = G.impact;
  if (im.zT < im.zDur) im.zT = Math.min(im.zDur, im.zT + dt);
  if (im.kT < im.kDur) im.kT = Math.min(im.kDur, im.kT + dt);
  G.amuletCrack = Math.max(0, G.amuletCrack - dt);
  G.whisperCd = Math.max(0, G.whisperCd - dt);
  if (G.toast.t > 0) G.toast.t -= dt;
  // V81：四组粒子清理改「单遍压缩」——splice 每删一项都搬移尾部，清场高峰 O(n²)；
  //   现在一次遍历就地压缩为 O(n)，顺序不变、行为不变。
  {
    let w = 0;
    for (let i = 0; i < G.particles.length; i++) {
      const q = G.particles[i];
      q.life -= dt; q.x += q.vx * dt; q.y += q.vy * dt; q.vy += q.gravity * dt;
      if (q.life > 0) G.particles[w++] = q;
    }
    G.particles.length = w;
  }
  {
    const tDecay = frameDecay(0.94, dt);   // V81：帧率无关衰减提到循环外，不再逐条求幂
    let w = 0;
    for (let i = 0; i < G.texts.length; i++) {
      const t = G.texts[i]; t.life -= dt; t.y += t.vy * dt; t.vy *= tDecay;
      if (t.life > 0) G.texts[w++] = t;
    }
    G.texts.length = w;
  }
  {
    let w = 0;
    for (let i = 0; i < G.effects.length; i++) {
      const e = G.effects[i]; e.t += dt;
      if (e.t < e.dur) G.effects[w++] = e;
    }
    G.effects.length = w;
  }
  // V22：经验光点——快速弹落 → 地面 0.5px 微跳（停留 0.9~1.5s）→ 飘向主角消散
  {
    let w = 0;
    for (let i = 0; i < G.expDrops.length; i++) {
      const d = G.expDrops[i];
      d.t += dt;
      let dead = false;
      if (!d.landed) {
        d.vy += 600 * dt; d.y += d.vy * dt;
        if (d.y >= d.gy) { d.y = d.gy; d.vy = 0; d.landed = true; d.t = 0; }
      } else if (d.t > d.hold && G.player) {
        // V54：吸附缓入加速——起步轻、越靠近越快，呈现被主角「吸走」的速度感
        const p = G.player, prog = clamp((d.t - d.hold) / 0.7, 0, 1);
        const k = Math.min(1, dt * (1.6 + easeIn(prog) * 7.5));
        d.x += (p.x - d.x) * k; d.y += ((p.y - 30) - d.y) * k;
        dead = d.t > d.hold + 0.7 || Math.abs(d.x - p.x) < 12;
      }
      if (!dead) G.expDrops[w++] = d;
    }
    G.expDrops.length = w;
  }
  if (G.chest && G.chest.opened) G.chest.t += dt;
}
function updateCombat(dt) {
  const p = G.player;
  for (const a of ACTIONS) p.cooldowns[a.id] = Math.max(0, p.cooldowns[a.id] - dt);
  const wasSuper = p.superTime > 0;
  p.guardTime = Math.max(0, p.guardTime - dt);
  p.superTime = Math.max(0, p.superTime - dt);
  p.guardSuccess = Math.max(0, p.guardSuccess - dt);
  p.landBoost = Math.max(0, (p.landBoost || 0) - dt);
  if (wasSuper && p.superTime <= 0) {
    healPlayer(BAL.ABS_HEAL);   // 无敌结束时回复 10 点血
    // 反击裁决：结束时释放冲击波
    if (p.absEndShock) landingShock(p.x, p.y, weaponDmg(p) * 0.8, 120);
    // 绝对余震：按累计受击层数爆炸
    if (p.absEcho && (p.absHits || 0) > 0) eachEnemy(e => { if (!e.dead && Math.abs(e.x - p.x) < 150)
      damageEnemy(e, weaponDmg(p) * 0.3 * Math.min(6, p.absHits), { color: '#ffd76e', particle: '#ffd76e', knock: Math.sign(e.x - p.x) * 60 }); });
    // 破晓盾爆：未受击则获盾并强化下次普攻
    if (p.absDawn && !p.absTookHit) { p.shield += p.maxHp * 0.20; p.absDawnAtk = 0.5; addText(p.x, p.y - 80, '盾爆', '#9fe0ff', 14); }
    // 盾中蓄能：结束获得 20% 技能伤害
    if (p.absCharge) p.absSkillBonus = Math.min(1.0, (p.absSkillBonus || 0) + 0.20);
    p.absHits = 0; p.absTookHit = false; p.absChargeT = 0;
  }
  if (p.superTime > 0 && p.absCharge) { p.absChargeT += dt; if (p.absChargeT >= 0.5) { p.absChargeT -= 0.5; addEffect('ring', p.x, p.y - 34, 0.25, { radius: 50, color: '#ffd76e' }); } }
  p.hitFlash = Math.max(0, p.hitFlash - dt);
  p.attackAnim = Math.max(0, p.attackAnim - dt);
  p.invuln = Math.max(0, p.invuln - dt);
  p.squash = Math.max(0, p.squash - dt * 2.4);
  p.coyote = Math.max(0, p.coyote - dt);
  p.bob += dt;
  // 天赋计时器衰减
  p.sacrificeT = Math.max(0, (p.sacrificeT || 0) - dt);
  p.djAtkT = Math.max(0, (p.djAtkT || 0) - dt);
  p.breakPunishT = Math.max(0, (p.breakPunishT || 0) - dt);
  p.hitInvulnCd = Math.max(0, (p.hitInvulnCd || 0) - dt);
  p.airDashCd = Math.max(0, (p.airDashCd || 0) - dt);
  if (p.swarmT > 0) { p.swarmT -= dt; if (p.swarmT <= 0) p.swarmStacks = 0; }
  if (p.guardTime <= 0) p.blockCombo = 0;
  if (p.regen > 0) healPlayer(p.regen * dt);

  // 低频低语：仅生命 < 30% 且绝对防御冷却中，每局最多 2 次
  if (G.settings.whisper && p.hp / p.maxHp < BAL.LOW_HP && p.cooldowns.superGuard > 0 &&
      G.whispersUsed < BAL.WHISPER_MAX && G.whisperCd <= 0) {
    G.whispersUsed++; G.whisperCd = 22;
    showToast(tr('whisper'), 2.0); Sound.play('whisper');
  }

  // 移动：普通防御期间 -30%；铁壁行者允许绝对防御期间移动跳跃
  // V22：地面保持「即停即走」；空中允许自由改向 + 轻微惯性，跃起后不再被锁死起跳方向
  let vx = ((held.right || slide.right) ? 1 : 0) - ((held.left || slide.left) ? 1 : 0);
  let spd = 172 * p.moveSpd * (p.landBoost > 0 ? 1.2 : 1);
  if (p.guardTime > 0) spd *= 0.7;
  if (p.superTime > 0) spd = p.absMove ? 172 * p.moveSpd * 1.2 : 0;
  let moveVx = p.moveVx || 0;
  const targetVx = vx * spd;
  if (p.onGround || p.coyote > 0) {
    moveVx = targetVx;                            // 地面：与旧版逐帧一致，手感不变
  } else {
    moveVx += (targetVx - moveVx) * Math.min(1, 11 * dt);   // 空中：约 0.2s 完成转向
    if (Math.abs(moveVx) < 1) moveVx = 0;
  }
  p.moveVx = moveVx;
  if (moveVx !== 0) { p.x = clamp(p.x + moveVx * dt, MIN_X, MAX_X); tutMark('move'); }
  if (vx !== 0) p.facing = vx;                   // 空中立即翻转，朝向反馈不延迟
  if (p.knockX) { p.x = clamp(p.x + p.knockX * dt, MIN_X, MAX_X); p.knockX *= frameDecay(0.84, dt); if (Math.abs(p.knockX) < 3) p.knockX = 0; }
  if (p.echoDash > 0) {
    p.echoDash -= dt;
    p.x = clamp(p.x + p.facing * 260 * dt, MIN_X, MAX_X);
    addParticles(p.x - p.facing * 10, p.y - 30, 2, '#c9a0ff', { speed: 30, gravity: 0, size: 4 });
  }
  // 墓风冲刺：空中短冲刺
  if (p.airDashT > 0) {
    p.airDashT -= dt;
    p.x = clamp(p.x + p.facing * 300 * dt, MIN_X, MAX_X);
    addParticles(p.x - p.facing * 10, p.y - 30, 2, '#cfe0ff', { speed: 30, gravity: 0, size: 4 });
  }

  const pr = stepGravity(p, dt, 10);
  if (pr.landed) {
    p.coyote = 0.1;
    if (p.doubleJump) p.jumpsLeft = 1;
    if (pr.wasAir) onPlayerLand(pr.fall, pr.impact);
  }
  // V44：奖励房——跳上道具平台即弹领取确认框（三选一）
  if (pr.landed && pr.wasAir && G.scene === 'playing' && G.room && G.room.type === 'reward' && G.rewardRoom) {
    const rr = G.rewardRoom;
    if (rr.confirm < 0 && rr.chosen < 0 && !rr.allTaken) {
      for (let i = 0; i < RW_PLATS.length; i++) {
        const pl = RW_PLATS[i];
        if (Math.abs(pr.y - pl.y) < 3 && p.x > pl.x - 4 && p.x < pl.x + pl.w + 4) {
          rr.confirm = i; held.left = held.right = false; slide.left = slide.right = false;
          Sound.play('pick'); break;
        }
      }
    }
  }

  // 支线收集物：碰到即拾取
  for (const it of G.pickups) {
    if (it.taken) continue;
    if (Math.abs(it.x - p.x) < 20 && Math.abs(it.y - (p.y - 30)) < 34) {
      it.taken = true;
      G.sideItems[it.side] = Math.min(3, G.sideItems[it.side] + 1);
      addParticles(it.x, it.y, 10, '#ffe0a0', { speed: 90 }); Sound.play('pick');
      showToast(tr('collectN', T(SIDES[it.side], 'item'), G.sideItems[it.side]), 1.3);
    }
  }

  // 敌人 AI
  for (const e of G.enemies) {
    // V22：开场 / 剧情中的层主只是演出角色，绝不执行追击、前摇、投射物或伤害
    if (e.cutscene) {
      e.hitFlash = Math.max(0, e.hitFlash - dt);
      e.bossActT = Math.max(0, (e.bossActT || 0) - dt);
      continue;
    }
    // V80：精英 / 层主半血狂暴——攻速 +28%、移速 +18%、扇形弹幕 +1 发，只触发一次
    // V81：机制按层投放——enrage 到 MECH_FLOOR.enrage 层才开放，低层层主保持只读前摇节奏
    if (!e.enraged && (e.boss || e.elite) && G.floor >= MECH_FLOOR.enrage && e.hp > 0 && e.hp < e.maxHp * 0.5) {
      e.enraged = true;
      e.interval *= 0.78; e.speed *= 1.18;
      if (e.fan) e.fan += 1;
      addEffect('ring', e.x, e.y - 18 * e.scale, 0.6, { radius: 64, color: e.color });
      addText(e.x, e.y - 26 * e.scale - 20, LANG === 'en' ? 'ENRAGED' : '狂暴', e.color, 13);
      if (islandLayer) islandLayer.hint('enrage');
    }
    e.hitFlash = Math.max(0, e.hitFlash - dt);
    e.bossActT = Math.max(0, (e.bossActT || 0) - dt);
    e.stun = Math.max(0, e.stun - dt);
    e.slow = Math.max(0, e.slow - dt);
    e.vuln = Math.max(0, (e.vuln || 0) - dt * 0.1);
    // 余烬符文 / 跳跃余烬：灼烧持续伤害
    if (e.burnT > 0) {
      e.burnT -= dt; e.hp -= (e.burnDps || 0) * dt;
      if (Math.random() < 0.25) addParticles(e.x, e.y - 10 * e.scale, 1, '#ff8a3a', { speed: 30, gravity: -10, size: 3 });
      if (e.hp <= 0 && !e.dead) killEnemy(e, { skill: true });
    }
    e.squash = Math.max(0, e.squash - dt * 2.6);
    e.bob += dt;
    if (e.knock) { e.x += e.knock * dt * 3; e.knock *= frameDecay(0.86, dt); if (Math.abs(e.knock) < 1) e.knock = 0; }
    if (!e.fly) {
      const er = stepGravity(e, dt, 8);
      if (er.landed && er.wasAir) addParticles(e.x, e.y, 5, '#b8a898', { speed: 60, gravity: 120, size: 3 });
    }
    // V56：飞行怪高度感知——平滑追踪到玩家头顶上方（落入 dy<52 的攻击带），
    //   这样能真正攻击地面玩家，也会跟着玩家上平台；不再固定在半空够不到。
    if (e.fly && e.stun <= 0 && !(e.tele > 0)) {
      const targetY = p.y - AI.HOVER_ABOVE;
      e.y += (targetY - e.y) * Math.min(1, AI.HOVER_LERP * dt);
    }
    e.hopCD = Math.max(0, (e.hopCD || 0) - dt);
    const dx = p.x - e.x, dist = Math.abs(dx), dy = Math.abs(e.y - p.y);
    // V56：感知唤醒——层主与精英常驻激活（避免结局房 / 精英房卡关），普通怪进入范围才主动追击
    const aware = !!(e.boss || e.elite) || dist < AI.AGGRO;
    if (e.stun <= 0) {
      // ── V80：分类型复杂机制 ──────────────────────────────────────
      // ① 蓄力冲锋：前摇前半段高速逼近，冲过头由 clamp 收住，头顶「!」仍在
      if (e.chargeT > 0) {
        e.chargeT -= dt;
        e.x += e.chargeDir * 300 * dt;
        addParticles(e.x - e.chargeDir * 12, e.y - 8, 1, e.color, { speed: 26, gravity: 0, size: 3 });
      }
      // ② 闪现包夹：定期瞬移到玩家另一侧，制造两面夹击；太近 / 太远都不触发
      if (e.blink && dist > 96 && dist < AI.AGGRO) {
        e.blinkCD -= dt;
        if (e.blinkCD <= 0) {
          e.blinkCD = rand(3.4, 5.6);
          addEffect('ring', e.x, e.y - 18, 0.30, { radius: 32, color: e.color });
          e.x = clamp(p.x - Math.sign(dx) * rand(54, 86), MIN_X, MAX_X);
          addEffect('ring', e.x, e.y - 18, 0.30, { radius: 32, color: e.color });
          addParticles(e.x, e.y - 16, 8, e.color, { speed: 70, gravity: 0 });
          Sound.play('pick');
          if (islandLayer) islandLayer.hint('blink');
        }
      }
      // ③ 召唤：层主 / 精英 / 法师定期叫小怪，场上上限 6 只、每只最多 4 次
      if (e.summon && (e.boss || e.elite || e.ranged)) {
        e.summonCD -= dt;
        if (e.summonCD <= 0) {
          e.summonCD = rand(5.2, 7.6);
          const alive = aliveCount();
          if (alive < 6 && e.summonCount < 4) {
            e.summonCount++;
            spawnEnemy(e.summon, clamp(e.x + rand(-46, 46), MIN_X, MAX_X));
            addEffect('ring', e.x, e.y - 20, 0.42, { radius: 48, color: e.color });
            addText(e.x, e.y - 28 * e.scale - 16, LANG === 'en' ? 'SUMMON' : '召唤', e.color, 12);
            if (islandLayer) islandLayer.hint('summon');
          }
        }
      }
      // V56：错峰——每只怪移速带独立相位扰动，避免整排整齐划一地平移
      const phase = 1 + Math.sin(G.time * 2 + (e.aiPhase || 0)) * AI.PHASE_SPREAD;
      const mv = e.speed * (e.slow > 0 ? 0.6 : 1) * phase;
      if (dist > 0.01) e.facing = Math.sign(dx);
      if (aware && !(e.tele > 0)) {
        if (e.ranged && dist < AI.KITE_NEAR) {
          // V56：远程 kiting——过近则后退拉开射线，太远则靠近，保持射程优势
          e.x -= Math.sign(dx) * mv * 0.75 * dt; bossSetAct(e, 'walk', 0.14);
        } else if (dist > e.range - 6) {
          e.x += Math.sign(dx) * mv * dt; bossSetAct(e, 'walk', 0.14);
        } else if (dy < 52) {
          // V56：近身侧向游走——进入射程后小幅横移，制造绕身感而非钉在原地
          e.x += e.strafeDir * mv * AI.STRAFE * dt;
        }
      } else if (!aware) {
        // 未感知：原地小幅踱步（呼吸感），不主动接近玩家
        e.x += Math.sin(G.time * 1.3 + (e.aiPhase || 0)) * AI.IDLE_WANDER * dt;
      }
      // V56：地面怪上平台——玩家明显在上方且水平接近时起跳追击（带冷却，非飞行/非层主）
      if (!e.fly && !e.boss && e.onGround && e.hopCD <= 0 && p.y < e.y - AI.HOP_DY &&
          dist < e.range + 40 && !(e.tele > 0)) {
        e.vy = AI.HOP_V; e.onGround = false; e.fallFrom = e.y; e.hopCD = AI.HOP_CD;
      }
      e.atkTimer -= dt;
      // 攻击前摇：进入射程后先明显蓄力（头顶「!」+ 微光），再出招
      // V80：冲锋怪可在中距离主动起手，前摇加长 0.18s 并触发高速突进
      const meleeReady = dist < e.range + 12 && dy < 52;
      const chargeReady = !!(e.charge && dist > 76 && dist < 200 && dy < 80);
      if (e.atkTimer <= 0 && (meleeReady || chargeReady) && !(e.tele > 0)) {
        e.atkTimer = e.interval * rand(0.85, 1.2);
        e.tele = e.teleMax = BAL.TELE_DUR + (chargeReady ? 0.18 : 0); e.teleBlocked = false;
        if (chargeReady) {
          e.chargeT = 0.34; e.chargeDir = Math.sign(dx) || 1; e.charged = true;
        }
        bossSetAct(e, (e.ranged && dist > 46) ? 'staffCast' : 'forcePush', e.teleMax + 0.08);
        // ⑨ 首次起手就把「前摇可格挡 / 中距离突进」讲清，别让玩家靠挨打摸索
        if (islandLayer) islandLayer.hint(chargeReady ? 'charge' : 'telegraph');
      }
      if (e.tele > 0) {
        // 新防御策略：一定距离内，在前摇窗口内举盾即可完全抵挡这次攻击
        if (p.guardTime > 0 && dist < BAL.TELE_BLOCK_DIST && dy < 70) e.teleBlocked = true;
        e.tele -= dt;
        if (e.tele <= 0) {
          e.tele = 0;
          // V56：出招瞬间重新判定——目标仍在攻击范围/高度带内才算命中，否则挥空，
          //   玩家可凭走位或跳跃躲避；投射物同样校验，避免对空气放箭。
          const hitDist = Math.abs(p.x - e.x), hitDy = Math.abs(e.y - p.y);
          const inReach = hitDist < e.range + AI.MISS_TOL && hitDy < AI.MISS_TOL_Y;
          if (e.teleBlocked) {
            p.guardSuccess = 0.45;
            addEffect('ring', p.x, p.y - 34, 0.3, { radius: 42, color: '#79c8ff' });
            addText(p.x, p.y - 82, tr('block'), '#79c8ff', 13);
            addParticles(p.x + Math.sign(e.x - p.x) * 16, p.y - 34, 6, '#9fd0ff', { speed: 70, gravity: 0 });
            Sound.play('guard');
          } else if (!inReach) {
            // 挥空：只播放收招动作与一道极淡刀光，不造成伤害
            bossSetAct(e, 'forcePush', 0.26);
            addEffect('slash', e.x + Math.sign(e.facing) * 16, p.y - 34, 0.18,
              { dir: e.facing, range: 26, color: e.color });
            e.missSwing = (e.missSwing || 0) + 1;
          } else if (e.ranged && hitDist > 46) {
            bossSetAct(e, 'staffCast', 0.35);
            // V80：法师 / 层主 / 旧王改打扇形弹幕，弹数由 fan 指定（半血狂暴再 +1）；
            //   多发时单发伤害按 0.72 折算，总威胁上升但不至于一梭子秒杀。
            const baseAng = Math.atan2((p.y - 34) - (e.y - 26), p.x - e.x);
            const shots = Math.max(1, e.fan || 1);
            if (shots > 1 && islandLayer) islandLayer.hint('fan');
            for (let s = 0; s < shots; s++) {
              const ang = baseAng + (s - (shots - 1) / 2) * 0.24;
              G.projectiles.push({ owner: 'enemy', kind: 'bolt', x: e.x, y: e.y - 26,
                vx: Math.cos(ang) * 190, vy: Math.sin(ang) * 190, r: 8,
                dmg: shots > 1 ? e.dmg * 0.72 : e.dmg, life: 3, en: e });
            }
            addParticles(e.x, e.y - 26, 6 + shots, e.color, { speed: 60, gravity: 0 });
          } else {
            bossSetAct(e, 'forcePush', 0.30);
            addEffect('slash', e.x, p.y - 34, 0.2, { dir: Math.sign(dx), range: 30, color: '#ff9b8a' });
            if (e.charged) {
              addEffect('ring', p.x, p.y - 34, 0.28, { radius: 40, color: '#ff9b8a' });
              addText(p.x, p.y - 86, LANG === 'en' ? 'CHARGE' : '突进', '#ff9b8a', 12);
              e.charged = false;
            }
            damagePlayer(e.dmg, e);
          }
        }
      }
    } else if (e.tele > 0) { e.tele = 0; e.teleBlocked = false; }   // 被打断：取消前摇
    e.x = clamp(e.x, MIN_X, 700);
  }
  for (let i = 0; i < G.enemies.length; i++) for (let j = i + 1; j < G.enemies.length; j++) {
    const a = G.enemies[i], b = G.enemies[j], d = b.x - a.x;
    if (Math.abs(d) < 30 && Math.abs(d) > 0.01) {
      const push = (30 - Math.abs(d)) * 0.5 * dt * 6;
      a.x -= Math.sign(d) * push; b.x += Math.sign(d) * push;
    }
  }

  // 投射物 / 回声残影
  for (let i = G.projectiles.length - 1; i >= 0; i--) {
    const b = G.projectiles[i];
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    if (b.owner === 'player') {
      const qi = b.kind === 'bladeqi';
      addParticles(b.x, b.y, 1, qi ? '#cfd8e0' : '#ff9a3c', { speed: 20, gravity: 0, size: 4 });
      let hit = null;
      for (const e of G.enemies) if (!e.dead && Math.abs(e.x - b.x) < b.r + 12 && Math.abs(e.y - b.y) < 40 + 6 * e.scale) { hit = e; break; }
      if (hit) {
        if (b.skillTag) { b.hits = (b.hits || 0) + 1; G._skillHitCount = (G._skillHitCount || 0) + 1; }
        addEffect('burst', b.x, b.y, 0.4, { radius: 62, color: qi ? '#cfd8e0' : '#ff8a3a' });
        addParticles(b.x, b.y, 22, qi ? '#dfe6ef' : '#ffb04a', { speed: 180 }); G.shake = Math.max(G.shake, 5);
        eachEnemy(e => { if (!e.dead && Math.abs(e.x - b.x) < 62 && Math.abs(e.y - b.y) < 90)
          damageEnemy(e, b.dmg, qi ? { basic: true, color: '#dfe6ef', particle: '#cfd8e0' }
                                      : { skill: true, color: '#ffc27a', particle: '#ff8a3a' }); });
        G.projectiles.splice(i, 1); continue;
      }
      // V22：技能 / 刀气同样能打开奖励房宝箱
      const ch = G.chest;
      if (ch && !ch.opened && Math.abs(ch.x - b.x) < b.r + 24 && Math.abs(ch.y - 16 - b.y) < 44) {
        openChest(); G.projectiles.splice(i, 1); continue;
      }
    } else if (b.owner === 'shade') {
      // 0.8 秒后残影爆开，造成范围伤害
      if (b.life <= 0) {
        addEffect('burst', b.x, b.y, 0.35, { radius: 46, color: '#c9a0ff' });
        let any = false;
        eachEnemy(e => { if (!e.dead && Math.abs(e.x - b.x) < 52 && Math.abs(e.y - b.y) < 80) { any = true; damageEnemy(e, b.dmg, { skill: true, color: '#e0c8ff' }); } });
        if (b.skillTag && any) { b.hits = (b.hits || 0) + 1; G._skillHitCount = (G._skillHitCount || 0) + 1; }
        if (b.skillTag && !any && G.player.skillMissRefund) refundSkillCd(b.skillId);
        G.projectiles.splice(i, 1); continue;
      }
    } else {
      addParticles(b.x, b.y, 1, '#b98cff', { speed: 15, gravity: 0, size: 3 });
      if (Math.abs(b.x - p.x) < 16 && Math.abs(b.y - (p.y - 34)) < 34) {
        // 绝对反射：绝对防御期间反弹 30% 远程伤害
        if (p.superTime > 0 && p.absReflect) {
          const fb = nearestEnemy(p.x);
          if (fb) damageEnemy(fb, b.dmg * 0.3, { color: '#ffd76e', particle: '#ffd76e' });
          addEffect('ring', p.x, p.y - 34, 0.3, { radius: 46, color: '#ffd76e' });
          addText(p.x, p.y - 78, tr('immune'), '#ffd76e', 13);
        } else {
          damagePlayer(b.dmg, b.en);
        }
        G.projectiles.splice(i, 1); continue;
      }
    }
    if (b.life <= 0 || b.x < -30 || b.x > W + 80 || b.y < -30 || b.y > H + 30) {
      // 静默冷却：技能未命中（火球/刀气）返还 20% 冷却，最多 1 秒
      if (b.skillTag && (b.hits || 0) === 0 && G.player.skillMissRefund) refundSkillCd(b.skillId);
      G.projectiles.splice(i, 1);
    }
  }
  for (let i = G.enemies.length - 1; i >= 0; i--) if (G.enemies[i].dead) G.enemies.splice(i, 1);

  if (G.spawnQueue.length) {
    G.spawnTimer -= dt;
    const alive = aliveCount();
    if (G.spawnTimer <= 0 && alive < 2) { spawnNextEnemy(); G.spawnTimer = 1.5; }
  }
  // V22/V23：奖励房、交易房无敌人也不自动结算，玩家可自由走动 / 跳跃 / 攻击，直到主动离开
  if (G.room && (G.room.type === 'reward' || G.room.type === 'shop' || G.room.type === 'safe')) G.waveClearTimer = -1;
  else if (G.enemies.length === 0 && G.spawnQueue.length === 0) {
    // V47：房间清空后不再强制自动退出——标记完成、开启右门、玩家自由活动，
    //   走到右门（或点顶部离开）才结算。end 结局房仍自动进入结局，避免卡关。
    if (G.room && G.room.type === 'end') {
      if (G.waveClearTimer < 0) G.waveClearTimer = 0.7;
      else { G.waveClearTimer -= dt; if (G.waveClearTimer <= 0) { G.waveClearTimer = -1; showEnding(); } }
    } else if (G.room && !G.room.done) {
      G.room.done = true;
      G.room.exitOpen = true;
      G.waveClearTimer = -1;
      tutMark('clear');   // V48：教学——清房达成
      showToast(tr('roomClearFree'), 2.2);
      Sound.play('unlock');
    } else G.waveClearTimer = -1;
  } else G.waveClearTimer = -1;
  // V66：入口/出口都改为通道——玩家走到任一通道区域即离开房间（替代已删除的岛退出键）。
  //   左通道=放弃房间返回通道间；右通道=已清房/已领奖则正常结算，否则放弃。
  if (G.room && !G.walk && G.player) {
    const atLeft = G.player.x <= ROOM_LEFT_GATE + 6;
    const atRight = G.player.x >= ROOM_RIGHT_GATE - 6;
    if (atLeft || atRight) {
      const side = atLeft ? -1 : 1;
      if (G.room.done) { G.room.done = false; roomClearAnimated(side); }
      else {
        const claimed = !!(G.room.type === 'reward' && G.rewardRoom && (G.rewardRoom.chosen >= 0 || G.rewardRoom.allTaken))
                     || !!(G.room.type === 'shop' && G.trade.bought);
        if (claimed) leaveRoomAnimated(side); else abandonRoom();
      }
    }
  }
}
// ───────── V18：连续统一的 UI 过渡动画 ─────────
// 原则：过渡作用于「整组控件（含文字）」，文字与底板一起变换、绝不错位；
//   不改动控件矩形（零遮挡审计不受影响），也不依赖内部 globalAlpha 是否被重置。
const UIA = { IN: 0.46, MODAL: 0.26, STAGGER: 0.10 };
// V73：帧率无关衰减——把「每帧乘固定比例 k（隐含 60fps）」改写为按真实 dt 的指数衰减。
//   factor = k^(dt·60)：dt=1/60 时恰为 k（60fps 逐帧等价、像素不变）；
//   30fps 时衰减两帧的量、144fps 时衰减半帧的量，任意刷新率下「每秒衰减量」恒定。
//   解决 Poki 移动端混合刷新率下飘字 / 击退动画快慢不一的问题。
function frameDecay(k, dt) { return Math.pow(k, clamp(dt, 0, 0.25) * 60); }
// ── V54：统一非线性缓动库（打击感 / 速度感 / 动态）─────────────────
// 原则：所有随时间推进的视觉量（位移/缩放/透明度/幅度）都经缓动曲线，
//   让「起手爆发、收尾从容」符合运动直觉，取代匀速直线带来的机械感。
function easeOut(u) { u = clamp(u, 0, 1); return 1 - Math.pow(1 - u, 3); }          // 快起缓停（出场/淡出）
function easeIn(u) { u = clamp(u, 0, 1); return u * u * u; }                       // 慢起快收（吸附/吸入）
function easeInOut(u) { u = clamp(u, 0, 1); return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; }
function easeOutBack(u) { u = clamp(u, 0, 1); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2); } // 轻微过冲回弹（开盖/弹出）
function easeOutElastic(u) { u = clamp(u, 0, 1); if (u <= 0) return 0; if (u >= 1) return 1; const c4 = (2 * Math.PI) / 3; return Math.pow(2, -10 * u) * Math.sin((u * 10 - 0.75) * c4) + 1; }
// V70：五次 smootherstep——两端一阶「且二阶」导数均为 0（C2 连续），
//   比三次 easeInOut 少了起停时的加速度跳变，展开/收回的运动更顺滑无顿。
function easeSmoother(u) { u = clamp(u, 0, 1); return u * u * u * (u * (u * 6 - 15) + 10); }
function easeSmootherD(u) { u = clamp(u, 0, 1); return 30 * u * u * (u - 1) * (u - 1); }
function easeSmootherDD(u) { u = clamp(u, 0, 1); return 60 * u * (u - 1) * (2 * u - 1); }
// V70：C1 连续 Hermite 段——起点值 from / 起点速度 v0(每秒) / 终点值 to / 终点速度恒 0。
//   仅用于「目标翻转但新方向与原速度同向」的同向续接（如展开中再下拉 big），带入速度免顿挫。
function hermite(u, from, to, v0, dur) {
  u = clamp(u, 0, 1); const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * from + (u3 - 2 * u2 + u) * dur * v0 + (-2 * u3 + 3 * u2) * to;
}
function hermiteVel(u, from, to, v0, dur) {
  u = clamp(u, 0, 1); const u2 = u * u;
  return ((6 * u2 - 6 * u) * from + (3 * u2 - 4 * u + 1) * dur * v0 + (-6 * u2 + 6 * u) * to) / dur;
}
function uiLayer(key, open) {
  let L = G.ui.layers[key];
  if (!L) L = G.ui.layers[key] = { t: open ? 1 : 0, target: open ? 1 : 0 };
  const target = open ? 1 : 0;
  if (L.target !== target) {
    L.target = target;
    invalidateGlass();       // 浮层进出改变了「玻璃下的画面」，磨砂底与快照立即重算
  }
  return L;
}
function sceneEnter(delay = 0) { return easeOut((G.ui.sceneIn - delay) / (UIA.IN - delay)); }
// V24：控件逐项错峰入场——同一组列表按索引依次淡入，文字与底板作为同一变换单元。
//   base 为该组起始延迟，step 为相邻项间隔；审计模式下返回 1（不做任何变换，矩形完整）。
function listEnter(i, base, step) {
  if (G._collectRects || G.fade) return 1;
  return sceneEnter(base + i * step);
}
// V24：把一段控件绘制包进「轻微上移滑入」的同一变换（含文字/底板整体）。
//   与 V18 group 一致只用 translate —— 部分控件（drawButton）内部会重置 globalAlpha，
//   靠外层 alpha 做淡入会被覆盖，故统一用位移错峰表达连续入场。
function withEnter(t, fn, lift = 9) {
  if (t >= 0.999) { fn(); return; }
  if (t <= 0.004) return;
  ctx.save(); ctx.translate(0, (1 - t) * lift);
  try { fn(); } finally { ctx.restore(); }
}
// V24：模态浮层内的逐项错峰进度（用该浮层的进出 t，而非场景入场）
function modalListEnter(key, i, step = 0.07) {
  if (G._collectRects) return 1;
  const L = G.ui.layers[key];
  const t = L ? L.t : 1;
  return easeOut((t - i * step) / (1 - i * step));
}
// V24：通用按钮 hover 进度（0..1，连续插值）；返回矩形签名作为缓存 key
function btnKey(r) { return (r.cx !== undefined ? r.cx + 'x' + r.cy : r.x + 'x' + r.y) + '_' + (r.w || r.r * 2); }
function btnHover(key) { return G.ui.hover[key] || 0; }
function updateUI(dt) {
  // 场景切换：重置入场进度，磨砂缓存立即失效（避免旧场景底色滞后数帧）
  if (G.scene !== G.ui.lastScene) {
    G.ui.lastScene = G.scene; G.ui.sceneIn = 0; invalidateGlass();
  }
  G.ui.sceneIn = Math.min(UIA.IN, G.ui.sceneIn + dt);
  for (const k in G.ui.layers) {
    const L = G.ui.layers[k];
    if (L.t === L.target) continue;
    const sp = dt / UIA.MODAL;
    L.t = L.t < L.target ? Math.min(L.target, L.t + sp) : Math.max(L.target, L.t - sp);
  }
  // 背包按钮 hover 亮度连续插值（不再瞬间跳变）
  const want = (G.ptr && (G.scene === 'playing' || G.scene === 'hub') && inRect(G.ptr, INV.btn)) ? 1 : 0;
  G.ui.bagHover += clamp(want - G.ui.bagHover, -dt * 5, dt * 5);
  // V24：通用按钮 hover —— 各控件目标由上一帧 render 登记，这里统一连续插值（约 0.16s 到位）
  for (const key in G.ui.hoverTarget) {
    const cur = G.ui.hover[key] || 0, tgt = G.ui.hoverTarget[key];
    if (cur === tgt) continue;
    G.ui.hover[key] = cur + clamp(tgt - cur, -dt * 7, dt * 7);
  }
  // V62：按钮按压反馈——press 由点击瞬间置 1，按 easeOut 曲线快速回落到 0（弹性缩放）
  for (const key in G.ui.press) {
    const v = G.ui.press[key];
    if (v > 0.001) G.ui.press[key] = Math.max(0, v - dt * 4.2);
    else delete G.ui.press[key];
  }
  // V23：交易窗口商品悬停 → 商人台词切换（淡入）；成交提示短暂覆盖
  if (G.trade.open) {
    let hi = -1;
    if (G.ptr) for (let i = 0; i < TRADE_ROW.length; i++) if (inRect(G.ptr, TRADE_ROW[i])) { hi = i; break; }
    if (hi !== G.trade.hover) { G.trade.hover = hi; G.trade.lineT = 0; }
  } else G.trade.hover = -1;
  G.trade.lineT = Math.min(1, (G.trade.lineT || 0) + dt * 4.5);
  if (G.trade.flash > 0) G.trade.flash = Math.max(0, G.trade.flash - dt);
  // HP 显示值向真实值平滑靠拢，血条与数字不再瞬跳
  const p = G.player;
  if (p) {
    if (G.ui.hpShown === null) G.ui.hpShown = p.hp;
    // V54：血条按剩余差值指数逼近——大掉血快追、尾段平稳收束；保留最小步进避免无限逼近
    const diff = p.hp - G.ui.hpShown;
    const step = Math.max(2.5, p.maxHp * 0.4) * dt;
    G.ui.hpShown += Math.abs(diff) <= step ? diff
      : diff * (1 - Math.pow(0.0009, dt)) + Math.sign(diff) * step * 0.35;
  } else G.ui.hpShown = null;
  // V61 灵动岛：展开/全屏度指数逼近目标态，平滑回弹。
  // 自动展开后 3 秒倒计时到点自动收回；用户手势(manual)或测试钉住(pin)则不自动收回。
  const isl = G.island;
  if (!isl.manual && !isl.pin && isl.autoT > 0) {
    isl.autoT -= dt;
    if (isl.autoT <= 0) { isl.autoT = 0; isl.wantOpen = false; isl.wantBig = false; }
  }
  // V70：时间驱动 + C1 连续 Hermite——目标翻转时锁住起点、带入当前速度，按收尾速度为 0 的
  //   Hermite 段推进；v0=0 时与 V67 的 easeInOut 完全一致，v0≠0 时消除中途翻转的顿挫。
  //   展开 0.46s / 收回 0.34s / 下拉成整框 0.56s / 退回 0.40s，时长保持不变。
  const wo = isl.wantOpen ? 1 : 0, wb = isl.wantBig ? 1 : 0;
  if (wo !== isl._wO) {
    // 速度限幅：仅保留与新目标同向的分量，且上限 2·|剩余距离|/时长（< 单调阈值 3·delta/dur），
    //   保证任意中途翻转都单调逼近目标、不回弹过冲。
    const dur = wo ? 0.46 : 0.34, delta = Math.abs(wo - isl.open);
    const carry = Math.sign(wo - isl.open) === Math.sign(isl.vOpen)
      ? Math.min(Math.abs(isl.vOpen), 2 * delta / dur) * Math.sign(isl.vOpen) : 0;
    isl._wO = wo; isl.oFrom = isl.open; isl.vOpen = carry; isl.tOpen = 0;
    isl.durOpen = dur;
  }
  if (wb !== isl._wB) {
    const dur = wb ? 0.56 : 0.40, delta = Math.abs(wb - isl.big);
    const carry = Math.sign(wb - isl.big) === Math.sign(isl.vBig)
      ? Math.min(Math.abs(isl.vBig), 2 * delta / dur) * Math.sign(isl.vBig) : 0;
    isl._wB = wb; isl.bFrom = isl.big; isl.vBig = carry; isl.tBig = 0;
    isl.durBig = dur;
  }
  const seg = (tKey, from, to, v0, vKey, dur) => {
    if (isl[tKey] >= dur) { isl[tKey] = dur; isl[vKey] = 0; return to; }
    isl[tKey] = Math.min(dur, isl[tKey] + dt);
    const u = isl[tKey] / dur;
    const val = v0 === 0 ? from + (to - from) * easeSmoother(u) : hermite(u, from, to, v0, dur);
    isl[vKey] = v0 === 0 ? (to - from) * easeSmootherD(u) / dur : hermiteVel(u, from, to, v0, dur);
    return val;
  };
  isl.open = seg('tOpen', isl.oFrom, wo, isl.vOpen, 'vOpen', isl.durOpen || 1);
  isl.big  = seg('tBig',  isl.bFrom, wb, isl.vBig,  'vBig',  isl.durBig  || 1);
  // V70 过冲：展开末尾(82%→100%)给一个弹性缩放，仅作用于绘制，不改几何/命中。
  //   sin² 包络在两端值「且斜率」均为 0，起停无折角；峰值仍在 91% 处 0.045。
  const pq = isl.durOpen ? (isl.tOpen / isl.durOpen - 0.82) / 0.18 : 0;
  isl.pop = (wo && pq > 0 && pq < 1) ? Math.sin(pq * Math.PI) ** 2 * 0.045 : 0;
  if (isl.open < 0.002) isl.open = 0;
  if (isl.big  < 0.002) isl.big  = 0;
}
function resetCtxState() {
  // 每帧从确定状态开始：杜绝 textAlign / globalAlpha / shadow 跨帧残留造成的文字偏移
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.shadowBlur = 0; ctx.shadowColor = 'rgba(0,0,0,0)';
  ctx.lineWidth = 1; ctx.imageSmoothingEnabled = false;
  G.ui.btnHits.length = 0;   // V62：按钮命中表逐帧重建（供 pointerdown 触发按压反馈）
}
// 浮层（V25 手机 App 风）：打开 = 由小放大 0.94→1 + 从下方 14px 滑入 + 暗幕渐强（easeOut 快进缓停）；
//   关闭 = 打开的时间反演（立即启动、缓停消失：scale→0.94 向下滑出 + 暗幕渐弱）。
//   旧实现关闭时直接把 easeOut 反着走一遍，前半段视觉进度几乎不动（画面静止），
//   末段才飞快消失 —— 感知为「打开有动画、关闭没动画」；镜像缓动让开/关观感完全对称。
function modalLayer(key, open, fn) {
  const L = uiLayer(key, open);
  if (G._collectRects) { if (open) fn(); return; }   // 审计模式跳过过渡，矩形完整
  if (L.t <= 0.002) return;
  const closing = L.target === 0;
  const t = closing ? 1 - easeOut(1 - L.t) : easeOut(L.t);
  ctx.save();
  const s = 0.94 + 0.06 * t;
  ctx.translate(W / 2, H / 2); ctx.scale(s, s); ctx.translate(-W / 2, -H / 2);
  ctx.translate(0, (1 - t) * 14);
  const prev = MODAL_T; MODAL_T = t;
  try { fn(); } finally { MODAL_T = prev; ctx.restore(); }
}
function update(dt, visualDt = dt) {
  if (islandLayer) islandLayer.update(visualDt);   // V77：气泡队列 / 目标同步 / 玻璃档采样
  updateVisual(visualDt);
  updateUI(visualDt);
  if (G.fade) updateFade(dt);
  if (G.scene === 'cover') G.cover.t += dt;
  if (G.scene === 'intro' && !G.fade) updateIntro(dt);
  if (G.scene === 'story') {
    G.story.t += dt;
    // V21：剧情演出里主角保持持械待机的呼吸循环，而不是定格成一张空手静帧
    if (G.player) setPlayerAction('idle', 0.22);
    if (G.story.t > 4) advanceStory();
  }
  if (G.hitstop > 0) { G.hitstop -= dt; return; }
  // V32：进出场走位过场——走位期间独占更新，冻结战斗 / hub，敌人不会趁入场偷袭
  if (G.walk) { updateWalk(dt); return; }
  // V23：交易房第一次走到商人身边自动触发交易窗口；窗口打开期间暂停战斗更新（角色静止）
  if (G.scene === 'playing' && G.merchant && !G.trade.open && !G.merchant.greeted) {
    if (G.player && Math.abs(G.player.x - G.merchant.x) < 54) { G.merchant.greeted = true; openTrade(); }
  }
  // V79：首次输入前不推进战斗 / 通道逻辑——首屏直达玩法后，怪不会趁玩家还没动手就偷袭。
  //  firstInput() 在 pointerdown / keydown 最前面触发，玩家第一下输入当帧即解冻。
  const awaitingFirstInput = !!(islandLayer && !islandLayer.firstInputDone);
  if (!awaitingFirstInput) {
    if (G.scene === 'playing' && G.inputEnabled && !G.trade.open) updateCombat(dt);
    if (G.scene === 'hub' && G.inputEnabled) updateHub(dt);
  }
}

// ───────────────────── 17. 渲染 ─────────────────────
function drawLoading() {
  ctx.fillStyle = '#0b0710'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center'; ctx.fillStyle = '#e8d6b0'; ctx.font = 'bold 22px ' + FONT;
  ctx.fillText(tr('title'), W / 2, 150);
  ctx.fillStyle = '#9b8aa8'; ctx.font = '12px ' + FONT; ctx.fillText(tr('loading'), W / 2, 176);
  const w = 260, x = (W - w) / 2, y = 200;
  glass(x, y, w, 10, 'pill', { r: 5, blur: 0 });
  ctx.fillStyle = '#ffab4a'; ctx.fillRect(x, y, w * G.loadProgress, 10);
  ctx.fillStyle = 'rgba(255,255,255,.22)'; ctx.fillRect(x, y, w * G.loadProgress, 2);
  ctx.fillStyle = '#8f7f96'; ctx.font = '11px ' + FONT;
  ctx.fillText(Math.round(G.loadProgress * 100) + '%', W / 2, 230);
}
function drawBar(x, y, w, h, frac, color, bg = '#1a1220') {
  const rr = Math.min(4, h / 2);
  roundRect(x, y, w, h, rr); ctx.fillStyle = bg; ctx.fill();
  const fw = w * clamp(frac, 0, 1);
  if (fw > 0) {
    ctx.save(); roundRect(x, y, w, h, rr); ctx.clip();
    // V33：渐变改为「局部坐标(0..h)」，缓存键去掉 y —— y 随敌人位置每帧变化，
    //   旧键含 y 导致永不命中、每敌每帧新建渐变且反复清空缓存。绘制时 translate 到 y。
    const g = cachedGrad('bar|' + h + '|' + color, () => {
      const q = ctx.createLinearGradient(0, 0, 0, h);
      q.addColorStop(0, color); q.addColorStop(1, 'rgba(0,0,0,.38)');
      return q;
    });
    ctx.translate(0, y);
    ctx.fillStyle = g; ctx.fillRect(x, 0, fw, h);
    ctx.fillStyle = 'rgba(255,255,255,.24)'; ctx.fillRect(x, 0, fw, Math.max(1, h * 0.28));
    ctx.restore();
  }
}
function drawPlatforms() {
  // hub 是通道走廊，不画随机平台，避免压住通道门；战斗房由 beginRoom() 重新生成
  if (G.scene === 'intro' || G.scene === 'select' || G.scene === 'ending' || G.scene === 'hub') return;
  const im = IMG.platform;
  for (const pl of G.platforms) {
    ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(pl.x + 6, pl.y + 24, pl.w, 9);
    if (im && im.complete && im.naturalWidth) {
      // 高清石台：跳过纯亮黄顶面，取中段蓝灰砖身铺满，再叠亮黄顶边，形体更像实体石台
      const sy = Math.round(im.naturalHeight * 0.30);
      const sh = Math.round(im.naturalHeight * 0.42);
      ctx.imageSmoothingEnabled = true;
      try { ctx.drawImage(im, 0, sy, im.naturalWidth, sh, pl.x, pl.y, pl.w, 24); } catch (e) {}
      ctx.imageSmoothingEnabled = false;
    } else { ctx.fillStyle = '#7e889e'; ctx.fillRect(pl.x, pl.y, pl.w, 24); }
    ctx.strokeStyle = 'rgba(12,9,22,.9)'; ctx.lineWidth = 1.5; ctx.strokeRect(pl.x + 0.75, pl.y + 0.75, pl.w - 1.5, 22.5);
    ctx.fillStyle = 'rgba(255,242,204,.85)'; ctx.fillRect(pl.x, pl.y, pl.w, 3);
  }
  // 隐藏平台（带走灯油后显示）
  if (G.player && G.player.showHidden) {
    ctx.save(); ctx.globalAlpha = 0.5; ctx.strokeStyle = '#8ad4ff'; ctx.setLineDash([4, 3]);
    for (const pl of G.hiddenPlatforms || []) ctx.strokeRect(pl.x, pl.y, pl.w, 16);
    ctx.restore();
  }
}
// ═══════════════════════════════════════════════════════════════
// V21 主角「持械精灵图」：按当前装备叠加不同武器造型，主角不再始终空手
//  · weapon_sheet.png 与 player_sheet.png 同格（177x169），9 种造型 x 4 帧，
//    绘制坐标与主角帧完全对齐，flip / squash 由外层变换统一处理；
//  · 攻击 / 格挡 / 受击行本身自带武器，只有待机 / 跑跳这类基础行需要叠加；
//  · 目录武器按 12 类 CAT_ANIM 映射造型，未装备目录武器时按基础武器回退。
// ═══════════════════════════════════════════════════════════════
const WEAPON_SHEET = {
  file: 'weapon_sheet.png', key: 'weaponSheet',
  fw: 177, fh: 169, frames: 4,
  shapes: ['bare', 'sword', 'dagger', 'spear', 'bow', 'staff', 'hammer', 'shield', 'axe'],
  // V25：独立 fpsIdle/fpsMove 已移除 —— 武器帧号严格跟随本体动作帧，彻底消除不同步摆动
  // V36：必须包含 walk —— 开场入场 / 选门走进房走位用单帧 walk，
  //   漏配会让 drawPlayerSheet 的 overlay[act] 判定为假，手持武器整段不画（「武器消失」）。
  // V37：加入 attack / staffCast —— 这两个攻击行(player_sheet row2/row8)本体是徒手，
  //   不带武器；默认未装备时攻击用 attack，漏配会让攻击期间及 actionHold 滞留期
  //   手持武器整段消失（「攻击后武器消失」）。这两行叠层斜武器，且武器统一斜指右上。
  //   其余攻击行(swordSlash/axeChop/... )本体已烘焙武器，绝不叠加以免双武器。
  overlay: { stand: 1, idle: 1, run: 1, walk: 1, jump: 1, fall: 1, attack: 1, staffCast: 1 },
};
// V38：图鉴像素武器图集（12 类×5 把=60 格，每格 96），图鉴界面直接渲染与手持同款武器图
const WEAPON_ICONS = { file: 'weapon_icons.png', key: 'weaponIcons', cell: 96, cols: 5, rows: 12 };
function ensureWeaponIcons() {
  if (IMG[WEAPON_ICONS.key]) return IMG[WEAPON_ICONS.key];
  const embedded = (window.GAME_ASSETS || {})[WEAPON_ICONS.file];
  if (!embedded) return null;                 // 未内嵌时不发任何外部请求（Poki 合规）
  const im = new Image(); im.src = embedded; IMG[WEAPON_ICONS.key] = im; return im;
}
function weaponIconReady() {
  const im = ensureWeaponIcons();
  return !!(im && im.complete && im.naturalWidth > 0);
}
// 按武器 id（w{类}_{序}，如 w1_2=短刃类第3把）取图集对应格绘制到图鉴格子
function drawWeaponIcon(id, x, y, size) {
  const im = IMG[WEAPON_ICONS.key]; if (!im || !im.naturalWidth) return;
  const m = /^w(\d+)_(\d+)$/.exec(id || ''); if (!m) return;
  const cat = +m[1], idx = +m[2], C = WEAPON_ICONS.cell;
  if (cat >= WEAPON_ICONS.rows || idx >= WEAPON_ICONS.cols) return;
  ctx.save(); ctx.imageSmoothingEnabled = false;
  try { ctx.drawImage(im, idx * C, cat * C, C, C, x, y, size, size); } catch (e) {}
  ctx.restore();
}
const ANIM_SHAPE = { attack: 'bare', swordSlash: 'sword', daggerStab: 'dagger',
  spearThrust: 'spear', bowShoot: 'bow', staffCast: 'staff', hammerSmash: 'hammer',
  axeChop: 'axe', shieldBlock: 'shield', defend: 'shield', super: 'shield' };
// V40：默认持剑玩法——未装备目录武器时返回 bare 造型（其图案已从空手拳头
//   换成受击帧那只冷银白剑）。BASE_SHAPE 保留兼容 p.weapon 基础武器字段。
const BASE_SHAPE = { knife: 'bare', short: 'sword', pole: 'spear', hammer: 'hammer' };
function ensureWeaponSheet() {
  if (IMG[WEAPON_SHEET.key]) return IMG[WEAPON_SHEET.key];
  const embedded = (window.GAME_ASSETS || {})[WEAPON_SHEET.file];
  if (!embedded) return null;               // 未内嵌时不发任何外部请求（Poki 合规）
  const im = new Image(); im.src = embedded; IMG[WEAPON_SHEET.key] = im; return im;
}
function weaponSheetReady() {
  const im = ensureWeaponSheet();
  return !!(im && im.complete && im.naturalWidth > 0);
}
function playerShape() {
  const id = equippedWeapon(), meta = id && WEP_BY_ID[id];
  if (meta) return ANIM_SHAPE[CAT_ANIM[meta[1]]] || 'bare';
  // V40：默认持冷银白剑——未装备目录武器时用 bare 造型（图案已是剑）。
  return BASE_SHAPE[(G.player || {}).weapon] || 'bare';
}
// V42：默认冷银白剑已直接重绘进 bare 行（灰色主体 + 银色刃口高光 + 加长 + 优化握柄），
//   基础造型恒用静帧 0，手位稳定不抖。
// V44：攻击 / 施法动作的手部逐帧位移（源像素 177×169 格，相对本动作 f0 实测质心差）
//   —— 武器叠层随帧平移贴合挥摆的手。此前剑恒定在原地而手臂在挥（「挥剑不随手摆」）。
//   idle/run 的微幅呼吸保持不动（V40 手位稳定约定，避免「剑抖」回归）。
const WEAPON_TRACK = {
  attack:    [[0, 0], [5, -1.8], [9.3, -2.9], [2, 0]],
  staffCast: [[0, 0], [4.4, -1.9], [6.8, -4.5], [2, 0]],
};
// V45：攻击挥摆——weapon_sheet bare 行 4 列为挥摆角度序列（col0=准备姿、
//   col1=挥出、col2=斩击、col3=回收），攻击时按本体帧号取列，剑随挥砍旋转；
//   其余基础动作（idle/run/…）恒取 col0 静帧，手位稳定不抖（V40 约定不变）。
const WEAPON_SWING = { attack: 1, staffCast: 1 };
function drawWeaponOverlay(w, h, action, frame) {
  const im = IMG[WEAPON_SHEET.key]; if (!im || !im.naturalWidth) return;
  const shape = playerShape();
  const row = WEAPON_SHEET.shapes.indexOf(shape);
  if (row < 0) return;
  const col = WEAPON_SWING[action] ? (Math.min(frame | 0, 3)) : 0;
  const moving = action === 'run' || action === 'walk' || action === 'jump' || action === 'fall';
  let dx = moving ? -8 * (w / WEAPON_SHEET.fw) : 0;
  let dy = 0;
  const trk = WEAPON_TRACK[action];
  if (trk) {
    const t = trk[Math.min(frame | 0, trk.length - 1)] || trk[0];
    dx += t[0] * (w / WEAPON_SHEET.fw);
    dy += t[1] * (h / WEAPON_SHEET.fh);
  }
  const ox = -w / 2 + dx, oy = -h + dy;
  ctx.save(); ctx.imageSmoothingEnabled = false;
  try { ctx.drawImage(im, col * WEAPON_SHEET.fw, row * WEAPON_SHEET.fh,
                      WEAPON_SHEET.fw, WEAPON_SHEET.fh, ox, oy, w, h); } catch (err) {}
  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════
// V8 主角多动作精灵图（用户提供 playerSpriteSheet.png）
//  · 已重排为 12 行 × 4 帧规整透明图集 player_sheet.png（fw=177 fh=169），
//    内嵌进 index.html 的 window.GAME_ASSETS，ensureSprite() 自动启用。
//  · 每行一个动作；stand 用 idle 首帧静立，静止满 3 秒切 idle 循环待机动效。
// ═══════════════════════════════════════════════════════════════
const SPRITE = {
  file: 'player_sheet.png', key: 'playerSheet',
  enabled: 'auto',          // 'auto'（检测到图即启用）| true | false
  fw: 177, fh: 169,
  // V21 减速：4 帧动作原来 26~34fps（一轮仅 0.12~0.15s，肉眼来不及看清），
  //   统一降到 11~16fps（一轮 0.25~0.36s），重锤最慢、匕首最快，动作长短有区分；
  //   循环待机 / 跑动同步放缓到 12 / 16fps，避免「抖」而不是「动」。
  actions: {
    stand:       { row: 0,  frames: 1, fps: 1,  loop: false },  // 静立（静止 <3s）
    idle:        { row: 0,  frames: 4, fps: 7,  loop: true  },  // 待机呼吸（V27：12→7，一轮约0.57s，不再急促）
    run:         { row: 1,  frames: 4, fps: 16, loop: true  },
    // V34：进出场走位专用单帧走姿（取 run 首帧）。走位时若循环 run 4 帧，因源图
    //   4 帧身高不齐(脚底154/151/154/157)，脚底补偿钉住脚后头顶/整个人以脚为轴
    //   上下方波起伏(±1.42px@16fps)——即「进场主角抖」。单帧无帧切换、footFix 恒 0，
    //   配合水平平移与 drawSprite 平滑 bob 仍是走路观感，但不抖。战斗 run 不受影响。
    walk:        { row: 1,  frames: 1, fps: 1,  loop: false },
    jump:        { row: 1,  frames: 1, fps: 1,  loop: false },
    fall:        { row: 1,  frames: 1, fps: 1,  loop: false },
    attack:      { row: 2,  frames: 4, fps: 14, loop: false },  // 徒手/投掷
    swordIdle:   { row: 3,  frames: 4, fps: 7,  loop: true  },
    swordSlash:  { row: 4,  frames: 4, fps: 14, loop: false },
    axeChop:     { row: 5,  frames: 4, fps: 12, loop: false },
    spearThrust: { row: 6,  frames: 4, fps: 12, loop: false },
    bowShoot:    { row: 7,  frames: 4, fps: 13, loop: false },
    staffCast:   { row: 8,  frames: 4, fps: 13, loop: false },
    daggerStab:  { row: 9,  frames: 4, fps: 15, loop: false },
    shieldBlock: { row: 10, frames: 4, fps: 12, loop: false },
    hammerSmash: { row: 11, frames: 4, fps: 12, loop: false },
    defend:      { row: 10, frames: 4, fps: 12, loop: false },
    super:       { row: 10, frames: 4, fps: 12, loop: false },
    hurt:        { row: 12, frames: 4, fps: 14, loop: false },  // 受击：后仰 + 白闪衰减（第 12 行）
    death:       { row: 3,  frames: 1, fps: 1,  loop: false },
  },
};
// V29：修复「主角入场时明显上下弹跳」——根因是 idle/run 精灵 4 帧脚底未对齐：
//   源图实测 row0/row1 四帧脚底 y = 154/151/154/157（相差 6px），16fps 循环播放时
//   脚底在物理 390.96↔396.64px 之间做方波跳动 ≈ 5.7px，肉眼明显（开场第一拍 walk=run 最突出）。
//   对策：绘制时按当前帧脚底相对基准帧（首帧）的差做整体垂直补偿，让脚底恒定贴地；
//   本体与武器叠层共用同一 ctx 变换，二者同步位移、相对关系不变。
//   仅补偿 idle/run 循环基础姿态（jump/fall/stand 为单帧自动无补偿），不改攻击/受击帧的动作动势。
const FOOT_ALIGN = {
  0: [154, 151, 154, 157],   // idle 待机呼吸
  1: [154, 151, 154, 157],   // run  跑步（开场 walk）
};
function ensureSprite() {
  if (IMG[SPRITE.key]) return IMG[SPRITE.key];
  const embedded = (window.GAME_ASSETS || {})[SPRITE.file];
  const src = embedded || (SPRITE.enabled === true ? 'assets/' + SPRITE.file : null);
  if (!src) return null;                       // 未提供图时不发请求、不报错
  const im = new Image(); im.src = src; IMG[SPRITE.key] = im; return im;
}
function spriteReady() {
  if (SPRITE.enabled === false) return false;
  const im = ensureSprite();
  return !!(im && im.complete && im.naturalWidth > 0);
}
// V21：动作保持时长与该动作「完整播完一轮」的时间对齐，避免减速后挥到一半就切回待机
function playerActionDur(action) {
  const a = SPRITE.actions[action];
  return a && a.frames > 1 ? a.frames / a.fps + 0.03 : 0.24;
}
function setPlayerAction(action, hold = 0.24) {
  const p = G.player; if (!p || !SPRITE.actions[action]) return;
  const a = SPRITE.actions[action];
  if (p.action !== action) { p.action = action; p.animT = 0; }
  // V44：一次性动作（挥砍/受击/格挡…）同名重触发 → 重置 animT 重播整段动画。
  //   否则连击第二刀起 animT 已越过末帧、画面被钳在收势帧（「连击变静态贴图」）。
  //   循环动作（idle/run）不重置，保留呼吸/跑动的连续相位；单帧动作（walk/stand）无影响。
  else if (!a.loop && a.frames > 1) p.animT = 0;
  p.actionHold = Math.max(p.actionHold || 0, hold);
  p.idleT = 0;                               // 一有动作就重置待机计时
}
function playerActionNow() {
  const p = G.player; if (!p) return 'stand';
  if (p.hp <= 0) return 'death';
  if (p.hitFlash > 0) return 'hurt';
  if (p.superTime > 0) return 'super';
  if (p.guardTime > 0) return 'defend';
  if ((p.actionHold || 0) > 0 && p.action) return p.action;
  if (!p.onGround) return p.vy < 0 ? 'jump' : 'fall';
  if (held.left || held.right || slide.left || slide.right) return 'run';
  // V21：过场 / 剧情演出里默认保持持械待机呼吸，不再是定格的一张空手静帧
  if (G.scene === 'intro' || G.scene === 'story') return 'idle';
  return p.idleCalm ? 'idle' : 'stand';      // 静止 3s 后进入待机动效
}
function drawPlayerSheet(w, h) {
  const im = IMG[SPRITE.key]; if (!im || !im.naturalWidth) return;
  const p = G.player || {};
  const act = playerActionNow();
  const a = SPRITE.actions[act] || SPRITE.actions.stand;
  let f = Math.floor((p.animT || 0) * a.fps);
  f = a.loop ? (f % a.frames) : Math.min(f, a.frames - 1);
  p.lastFrame = f;                            // V25：QA 自检用（本体帧号，供武器同步验证）
  // V29：脚底对齐补偿——精灵图 idle/run 4 帧脚底差 6px，循环时人物会整体上下弹跳。
  //   把当前帧脚底拉回基准帧高度；本体 4 帧自身起伏刚好抵消，脚底恒定贴地。
  // V33：补偿只能作用于「本体动帧」。武器叠层是静帧 0，没有自身帧起伏来抵消补偿，
  //   若与本体共用 translate(footFix) 就会被当方波 (±3px) 高频带着抖（16fps run 尤甚，
  //   即「进场剑上下抖」）。故把补偿直接内联到本体 drawImage 的 dy，武器画在基准手位，
  //   二者仍贴合（本体补偿后手位也回到基准），但武器不再抖动。
  // V35：脚底补偿范围收窄——只对战斗 run 保留，开场 / 待机 / 走位一律不补偿。
  //   根因：源图 idle/run 4 帧身高 103/101/103/101（脚底 154/151/154/157）。
  //   · 补偿把身高差全转嫁到头顶 → 以脚为轴 ±1.42px 方波抖（即三轮反馈的「进场抖」）。
  //   · 开场入场已改单帧 walk（f 恒 0，补偿本就为 0）；待机 idle 不补偿则整体柔和呼吸。
  //   · 战斗 run 保留 V29 钉脚补偿（奔跑动势、用户无异议），故仅 act==='run' 时启用。
  const fa = FOOT_ALIGN[a.row];
  const footFix = act === 'run' && fa && fa[f] !== undefined ? (fa[0] - fa[f]) * (h / SPRITE.fh) : 0;
  ctx.save(); ctx.imageSmoothingEnabled = false;
  try {
    ctx.drawImage(im, f * SPRITE.fw, a.row * SPRITE.fh, SPRITE.fw, SPRITE.fh,
                  -w / 2, -h + footFix, w, h);
    // V21/V26：基础动作叠加持械静帧武器（与本体帧号解耦，不随 footFix 抖）
    if (WEAPON_SHEET.overlay[act] && weaponSheetReady()) drawWeaponOverlay(w, h, act, f);
  } catch (e) {}
  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// V8 武器 → 攻击动效：按《武器.docx》12 类映射到精灵图动作，仅改表现不改数值
// ═══════════════════════════════════════════════════════════════
const WEP_COLOR = ['#ffe0a0', '#cfe4ff', '#ffd9a0', '#b9e8c0', '#ffb45c', '#ffcf8a',
                   '#b9e0ff', '#e6c0ff', '#c8d4e0', '#ffe0a0', '#ff9a5c', '#d8b0ff'];
const ANIM_RANGE = { swordSlash: 1.06, daggerStab: 0.88, spearThrust: 1.16, bowShoot: 0.92,
                     hammerSmash: 1.10, staffCast: 1.00, axeChop: 1.08, attack: 1.00 };
function equippedWeapon() { return G.inventory.equipped || null; }
function weaponStyle() {
  const id = equippedWeapon(), meta = id && WEP_BY_ID[id];
  if (!meta) return { anim: 'attack', color: '#ffd9a0', rangeK: 1.0, name: '' };
  const ci = meta[1], anim = CAT_ANIM[ci] || 'attack';
  return { anim: anim, color: WEP_COLOR[ci] || '#ffd9a0',
           rangeK: ANIM_RANGE[anim] || 1.0, name: meta[0] };
}
function equipWeapon(id) {
  if (!WEP_BY_ID[id]) return false;
  G.inventory.equipped = id;
  if (!G.inventory.weapons.includes(id)) G.inventory.weapons.push(id);
  showToast(tr('codexEquip') + ' · ' + WEP_BY_ID[id][0], 1.4);
  Sound.play('pick'); return true;
}

// ═══════════════════════════════════════════════════════════════
// BOSS 巫妖精灵图（用户提供 bossLichSpriteSheet.png + 资料库节点附带说明）
//  节点说明列出 6 个动作：idle / walk / fly / staffCast / forcePush / shellImpact
//  原图 2056×1732，6 行 × 8 帧，格子 240×176；已抠透明重排为
//  boss_sheet.png（1880×1056，fw=235 fh=176），内嵌进 index.html 后自动启用。
//  第 6 行图上标签写作 spellImpact，按说明定为 shellImpact 并保留别名。
//  6 个动作全部接入真实战斗状态（见 bossSetAct 调用点），不是摆设。
// ═══════════════════════════════════════════════════════════════
const BOSS_SPRITE = {
  file: 'boss_sheet.png', key: 'bossSheet', enabled: 'auto',
  fw: 235, fh: 176,
  // V21 减速：8 帧一轮由 0.30~0.44s 放慢到 0.44~0.57s，施法/推力仍能完整读完前摇
  actions: {
    idle:        { row: 0, frames: 8, fps: 14, loop: true  },  // 待机
    walk:        { row: 1, frames: 8, fps: 16, loop: true  },  // 追击移动
    fly:         { row: 2, frames: 8, fps: 14, loop: true  },  // 半血悬浮阶段
    staffCast:   { row: 3, frames: 8, fps: 18, loop: false },  // 远程法术
    forcePush:   { row: 4, frames: 8, fps: 18, loop: false },  // 近身推力
    shellImpact: { row: 5, frames: 8, fps: 16, loop: false },  // 受击 / 消散
    spellImpact: { row: 5, frames: 8, fps: 16, loop: false },  // 图上标签别名
  },
};
function ensureBossSprite() {
  if (IMG[BOSS_SPRITE.key]) return IMG[BOSS_SPRITE.key];
  const embedded = (window.GAME_ASSETS || {})[BOSS_SPRITE.file];
  const src = embedded || (BOSS_SPRITE.enabled === true ? 'assets/' + BOSS_SPRITE.file : null);
  if (!src) return null;
  const im = new Image(); im.src = src; IMG[BOSS_SPRITE.key] = im; return im;
}
function bossSpriteReady() {
  if (BOSS_SPRITE.enabled === false) return false;
  const im = ensureBossSprite();
  return !!(im && im.complete && im.naturalWidth > 0);
}
// 攻击 / 受击动作期间不被 walk 打断，保证一次动画完整播放
const BOSS_ACT_LOCK = { staffCast: 1, forcePush: 1, shellImpact: 1, spellImpact: 1 };
function bossSetAct(e, act, dur) {
  if (!e) return;   // 普通敌人也走同一套动作驱动（ENEMY_SHEETS 按行取帧）
  if (BOSS_ACT_LOCK[e.bossAct] && (e.bossActT || 0) > 0 && !BOSS_ACT_LOCK[act]) return;
  if (e.bossAct !== act) { e.bossAct = act; e.bossActT = dur; e.animT = 0; }
  else e.bossActT = Math.max(e.bossActT || 0, dur);
}
function bossActionNow(e) {
  if (!e) return 'idle';
  if (e.dead) return 'shellImpact';
  if (e.hitFlash > 0) return 'shellImpact';
  if ((e.bossActT || 0) > 0 && e.bossAct) return e.bossAct;
  if (e.hp < e.maxHp * 0.5) return 'fly';       // 半血进入悬浮阶段
  return 'idle';
}
function drawBossSheet(w, h, e) {
  const im = IMG[BOSS_SPRITE.key]; if (!im || !im.naturalWidth) return;
  const a = BOSS_SPRITE.actions[bossActionNow(e)] || BOSS_SPRITE.actions.idle;
  const t = (e.animT || 0);
  let f = Math.floor(t * a.fps);
  f = a.loop ? (f % a.frames) : Math.min(f, a.frames - 1);
  // 帧宽高比 235/176≈1.335：按原始比例绘制，避免把宽帧压成正方形导致人物变形
  // V15：宽度取偶数整数，保证 -dw/2 落在整像素上
  const dw = 2 * Math.round(h * (BOSS_SPRITE.fw / BOSS_SPRITE.fh) / 2);
  ctx.save(); ctx.imageSmoothingEnabled = false;
  try { ctx.drawImage(im, f * BOSS_SPRITE.fw, a.row * BOSS_SPRITE.fh,
                      BOSS_SPRITE.fw, BOSS_SPRITE.fh, -dw / 2, -h, dw, h); } catch (err) {}
  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// 普通敌人 / 法师的多帧精灵图（与主角、BOSS 同一套驱动机制）
//  · V15 高像素精度：4 行 x 6 帧，32x32/帧 -> 192x128
//    （从 16x16/帧 + 4 帧升级：像素量 4 倍 + 描边/高光/阴影，帧数 +50%）
//  · 行 0 idle / 行 1 move / 行 2 attack / 行 3 hurt
//  · bossSetAct 已放开给普通敌人：walk/staffCast/forcePush 直接复用
// ═══════════════════════════════════════════════════════════════
// V21 减速：6 帧一轮由 0.20~0.38s 放慢到 0.40~0.67s；
//   攻击 13~14fps 与 0.5s 前摇基本等长，举盾抵挡窗口内动作不会一闪而过。
const ENEMY_SHEETS = {
  bat:    { file: 'sheet_bat.png',    key: 'sheetBat',    fw: 32, fh: 32, actions: {
            idle: { row: 0, frames: 6, fps: 10, loop: true }, walk: { row: 1, frames: 6, fps: 13, loop: true },
            attack: { row: 2, frames: 6, fps: 14, loop: false }, hurt: { row: 3, frames: 6, fps: 16, loop: false } } },
  crab:   { file: 'sheet_crab.png',   key: 'sheetCrab',   fw: 32, fh: 32, actions: {
            idle: { row: 0, frames: 6, fps: 9, loop: true }, walk: { row: 1, frames: 6, fps: 12, loop: true },
            attack: { row: 2, frames: 6, fps: 13, loop: false }, hurt: { row: 3, frames: 6, fps: 15, loop: false } } },
  skull:  { file: 'sheet_skull.png',  key: 'sheetSkull',  fw: 32, fh: 32, actions: {
            idle: { row: 0, frames: 6, fps: 9, loop: true }, walk: { row: 1, frames: 6, fps: 13, loop: true },
            attack: { row: 2, frames: 6, fps: 14, loop: false }, hurt: { row: 3, frames: 6, fps: 16, loop: false } } },
  slime:  { file: 'sheet_slime.png',  key: 'sheetSlime',  fw: 32, fh: 32, actions: {
            idle: { row: 0, frames: 6, fps: 9, loop: true }, walk: { row: 1, frames: 6, fps: 12, loop: true },
            attack: { row: 2, frames: 6, fps: 13, loop: false }, hurt: { row: 3, frames: 6, fps: 15, loop: false } } },
  spider: { file: 'sheet_spider.png', key: 'sheetSpider', fw: 32, fh: 32, actions: {
            idle: { row: 0, frames: 6, fps: 10, loop: true }, walk: { row: 1, frames: 6, fps: 13, loop: true },
            attack: { row: 2, frames: 6, fps: 14, loop: false }, hurt: { row: 3, frames: 6, fps: 16, loop: false } } },
  mage:   { file: 'sheet_mage.png',   key: 'sheetMage',   fw: 32, fh: 32, actions: {
            idle: { row: 0, frames: 6, fps: 9, loop: true }, walk: { row: 1, frames: 6, fps: 13, loop: true },
            attack: { row: 2, frames: 6, fps: 14, loop: false }, hurt: { row: 3, frames: 6, fps: 15, loop: false } } },
};
function ensureEnemySheet(type) {
  const s = ENEMY_SHEETS[type]; if (!s) return null;
  if (IMG[s.key]) return IMG[s.key];
  const embedded = (window.GAME_ASSETS || {})[s.file];
  const src = embedded || (s.enabled === true ? 'assets/' + s.file : null);
  if (!src) return null;
  const im = new Image(); im.src = src; IMG[s.key] = im; return im;
}
function enemySheetReady(type) {
  const s = ENEMY_SHEETS[type]; if (!s) return false;
  const im = ensureEnemySheet(type);
  return !!(im && im.complete && im.naturalWidth > 0);
}
function enemyActionNow(e) {
  if (!e) return 'idle';
  if (e.dead || e.hitFlash > 0 || e.stun > 0) return 'hurt';
  if ((e.bossActT || 0) > 0 && e.bossAct) {
    if (e.bossAct === 'walk') return 'walk';
    if (e.bossAct === 'staffCast' || e.bossAct === 'forcePush') return 'attack';
  }
  return 'idle';
}
function drawEnemySheet(w, h, e) {
  const s = ENEMY_SHEETS[e.type]; const im = IMG[s.key];
  if (!im || !im.naturalWidth) return;
  const a = s.actions[enemyActionNow(e)] || s.actions.idle;
  const t = (e.animT || 0);
  let f = Math.floor(t * a.fps);
  f = a.loop ? (f % a.frames) : Math.min(f, a.frames - 1);
  ctx.save(); ctx.imageSmoothingEnabled = false;
  try { ctx.drawImage(im, f * s.fw, a.row * s.fh, s.fw, s.fh, -w / 2, -h, w, h); } catch (err) {}
  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// 背包栏（武器 + 材料速览 + 背包按钮）
//  · 常驻 playing / hub 顶部（语言按钮下方）；V16 由 5 格 / 158 宽缩到
//    4 格 / 136 宽：1 武器 + 2 材料只做速览，末格换成「背包按钮」，
//    明确这是一处可点开的背包功能入口，而非一排单纯的道具格；
//  · 材料数据层仍是 4 种（掉落 / 交易房逻辑不变）；完整持有物进「背包」查看，
//    全部武器 / 材料条目与配方则进独立的「图鉴」查阅；
//  · addItem() 是「主角获得武器 / 材料」的统一入口，不改动任何战斗数值。
// ═══════════════════════════════════════════════════════════════
const INV = {
  // 左右各留出与顶部两片 HUD 的独立空隙（左 HUD 右沿 236 / 右 HUD 左沿 398），控件零遮挡
  bar: { x: 244, y: 70, w: 120, h: 28 },   // V60：下移到左右面板底端(y66)之下，顶端玻璃正好与面板底端齐平
  matKeys: ['iron', 'ash', 'blade', 'dust'],
  matColors: ['#b9c2d0', '#c8a0e0', '#ffab5c', '#9fd8b0'],
  slotW: 26, slotH: 22, gap: 4,
  showMats: 2,   // 栏内展示的材料槽数（其余收进背包）
  btnW: 30,      // V18：末格改为纯图标按钮，收窄成近方形、图标更醒目
};
// 末格矩形由栏起点与格距推导，保证按钮右沿与缩短后的栏右沿严格对齐
INV.btn = {
  x: INV.bar.x + (1 + INV.showMats) * (INV.slotW + INV.gap),
  y: INV.bar.y + 3, w: INV.btnW, h: INV.slotH,
};
function invView() {
  const p = G.player || {};
  const eq = G.inventory.equipped;
  // V43：单趟构建替代 keys→filter→map 三层数组中转，降低每帧小对象分配
  const owned = G.inventory.mats || {};
  const mats = [];
  for (const k in owned) {
    if (mats.length >= INV.showMats) break;
    if (owned[k] > 0) mats.push({ key: k, label: (MAT_BY_ID[k] || [k])[0], n: owned[k] });
  }
  while (mats.length < INV.showMats) mats.push({ key: '', label: '', n: 0 });
  return {
    weapon: { id: p.weapon || 'knife', plus: p.plus || 0,
              label: eq && WEP_BY_ID[eq] ? WEP_BY_ID[eq][0] : tr('fist') },
    materials: mats,
  };
}
function addItem(kind, id, n = 1) {
  if (kind === 'weapon') {
    const p = G.player; if (!p) return false;
    const catalog = !!WEP_BY_ID[id];
    (p.spare || (p.spare = [])).push(id);
    (G.inventory.weapons || (G.inventory.weapons = [])).push(id);
    (G.inventory.log || (G.inventory.log = [])).push({ kind, id, t: G.time });
    const name = catalog ? WEP_BY_ID[id][0] : T(WEAPONS[id] || { name: id });
    showToast(tr('invGetWeapon', name), 1.4);
    Sound.play('pick'); return true;
  }
  if (kind === 'material') {
    (G.inventory.mats[id] = (G.inventory.mats[id] || 0) + n);
    if (INV.matKeys.includes(id)) G.materials[id] = (G.materials[id] || 0) + n;
    (G.inventory.log || (G.inventory.log = [])).push({ kind, id, n, t: G.time });
    const name = (MAT_BY_ID[id] || [id])[0];
    showToast(tr('invGetWeapon', name + ' ×' + n), 1.1); return true;
  }
  return false;
}
function drawInventory() {
  const v = invView(), b = INV.bar;
  glass(b.x - 7, b.y - 4, b.w + 14, b.h + 8, 'pill', { alpha: 0.46, dim: 0.78, blur: 6, r: 11 });
  const y = b.y + 3, sw = INV.slotW, sh = INV.slotH;
  let x = b.x;
  // 武器槽：当前装备（真实目录武器名）
  glass(x, y, sw, sh, 'card', { alpha: 0.58, dim: 0.52, blur: 5, r: 7, tint: [40, 30, 34] });
  ctx.fillStyle = 'rgba(255,208,138,.62)'; ctx.fillRect(x + 3, y + 2, sw - 6, 2);
  // V19：武器槽改为「小剑」剪影（旧图形是倒三角，容易被误读成下载箭头），
  //      与背包界面「当前装备」卡片的剑形保持同一套图标语言。
  const wc = x + sw / 2;
  ctx.fillStyle = '#ffdfa8';
  ctx.beginPath();
  ctx.moveTo(wc, y + 4); ctx.lineTo(wc + 2.5, y + 7); ctx.lineTo(wc + 2.5, y + 13);
  ctx.lineTo(wc - 2.5, y + 13); ctx.lineTo(wc - 2.5, y + 7); ctx.closePath(); ctx.fill();
  ctx.fillRect(wc - 5, y + 13, 10, 1.6);
  ctx.fillRect(wc - 1, y + 14, 2, 4);
  if (G.inventory.equipped) {
    ctx.textAlign = 'center'; ctx.fillStyle = '#ffd76e'; ctx.font = 'bold 8px ' + FONT;
    ctx.fillText('✦', x + sw - 6, y + 9);
  }
  x += sw + INV.gap;
  // 材料槽（速览）：显示真实持有材料的数量，其余收进背包
  v.materials.forEach((m, i) => {
    glass(x, y, sw, sh, 'card', { alpha: 0.52, dim: 0.56, blur: 5, r: 7, tint: [30, 26, 38] });
    ctx.fillStyle = INV.matColors[i]; ctx.globalAlpha = m.n > 0 ? 0.95 : 0.40;
    ctx.beginPath(); ctx.arc(x + sw / 2, y + 8, 3.2, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
    ctx.textAlign = 'center'; ctx.fillStyle = m.n > 0 ? '#f2e4c8' : '#9a8da8'; ctx.font = 'bold 9px ' + FONT;
    ctx.fillText(String(m.n), x + sw / 2, y + sh - 3);
    x += sw + INV.gap;
  });
  // 末格：V19 纯图标双肩包按钮（按钮内无文字），把这一排从「道具栏」点明为「背包功能」
  drawBagButton(x, y);
  // 栏外说明小字：V19 只写「背包」，与设置面板里的「图鉴」明确分成两个独立功能
  ctx.textAlign = 'center'; ctx.fillStyle = '#b6a2bd'; ctx.font = '7px ' + FONT;
  ctx.fillText(tr('bagTitle'), INV.btn.x + INV.btn.w / 2, b.y + b.h + 9);
}

// V19 末格「背包按钮」：纯图标（无文字、无箭头），半透明柔光玻璃双肩包，点开独立「背包」界面
function drawBagButton(x, y) {
  const w = INV.btnW, h = INV.slotH;
  const hot = G.ui.bagHover;                    // V18：连续插值的悬停亮度，不再瞬间跳变
  const pulse = 0.5 + 0.5 * Math.sin(G.time * 2.3);
  // ① 暖色柔光玻璃底：比道具卡更亮更暖，像一枚可点的按钮
  glass(x, y, w, h, 'button', {
    alpha: 0.58 + hot * 0.14, dim: 0.16, blur: 5, r: 7, tint: [66, 44, 30],
  });
  // ② 暖金描边（V55：大幅减弱呼吸光，只留稳定描边 + 悬停高亮）
  ctx.save();
  ctx.strokeStyle = 'rgba(255,214,150,' + (0.52 + hot * 0.22).toFixed(3) + ')';
  ctx.lineWidth = 1;
  if (hot > 0.01) { ctx.shadowColor = 'rgba(255,196,116,.5)'; ctx.shadowBlur = 3 + hot * 5; }
  roundRect(x + 0.5, y + 0.5, w - 1, h - 1, 7); ctx.stroke();
  ctx.restore();
  // ③ 顶部高光条（与 drawButton 同一套按钮语言）
  ctx.fillStyle = 'rgba(255,232,190,.42)';
  roundRect(x + 4, y + 2, w - 8, 2, 1); ctx.fill();
  // ④ 纯图标：放大居中的双肩包，随 hover 轻微放大；取代原先「图标 + 文字 + 箭头」
  drawBagIcon(x + w / 2, y + h / 2 + 0.5, 0.88 + hot * 0.08, pulse);
}

// V19：传统「双肩包」图标 —— 半透明柔光玻璃质感。
//   两条弧形肩带 + 顶部提手 + 圆润包体 + 顶盖 + 前袋拉链，取代原先的箱式/翻盖手提包；
//   填充全部用 rgba 半透明 + 线性渐变 + 折射高光 + 暖光外晕，透出按钮的柔光玻璃底。
function drawBagIcon(cx, cy, sc, pulse) {
  ctx.save();
  ctx.translate(cx, cy); ctx.scale(sc, sc);
  // ① 两条肩带：双肩包最明显的特征（V55：去掉呼吸柔光外晕，只留稳定描边）
  ctx.strokeStyle = 'rgba(255,220,164,.62)'; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(s * 5, -5.5);
    ctx.bezierCurveTo(s * 11.5, -4, s * 11.5, 4.5, s * 7, 8);
    ctx.stroke();
  }
  // ② 顶部提手：小弧（V55：去掉呼吸起伏，固定形状）
  ctx.strokeStyle = 'rgba(255,236,198,.85)'; ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-3, -6.5); ctx.quadraticCurveTo(0, -10, 3, -6.5); ctx.stroke();
  // ③ 包体：上亮下暗的半透明暖金玻璃渐变（透出按钮玻璃底）
  const g = ctx.createLinearGradient(0, -7, 0, 9);
  g.addColorStop(0, 'rgba(255,238,200,.72)');
  g.addColorStop(0.55, 'rgba(255,202,124,.44)');
  g.addColorStop(1, 'rgba(206,138,70,.40)');
  ctx.shadowColor = 'rgba(255,205,125,.35)'; ctx.shadowBlur = 3;
  ctx.fillStyle = g; roundRect(-8, -6, 16, 15, 4.5); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,240,206,.72)'; ctx.lineWidth = 1;
  roundRect(-8, -6, 16, 15, 4.5); ctx.stroke();
  // ④ 顶盖：更亮的一层玻璃 + 下沿折射线
  ctx.fillStyle = 'rgba(255,244,216,.50)';
  roundRect(-8, -6, 16, 5.6, 4.2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.34)'; ctx.lineWidth = 0.8;
  ctx.beginPath(); ctx.moveTo(-6.6, -0.5); ctx.lineTo(6.6, -0.5); ctx.stroke();
  // ⑤ 前袋 + 拉链 + 拉链头
  ctx.fillStyle = 'rgba(255,218,158,.34)';
  roundRect(-5.4, 2, 10.8, 6.2, 2.2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,242,214,.58)'; ctx.lineWidth = 0.8;
  roundRect(-5.4, 2, 10.8, 6.2, 2.2); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,248,226,.76)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(-4, 3.4); ctx.lineTo(4, 3.4); ctx.stroke();
  ctx.fillStyle = 'rgba(255,250,232,.88)'; ctx.fillRect(2.6, 2.5, 1.8, 1.8);
  // ⑥ 左上柔光高光（玻璃折射）
  ctx.fillStyle = 'rgba(255,255,255,.44)';
  roundRect(-6.4, -4.8, 6.2, 1.3, 0.6); ctx.fill();
  ctx.restore();
}

// V43：drawSprite 选项 scratch——调用方每次写全 8 个键后同步消费，drawSprite 不保留引用
const DRAW_SPRITE_OPT = { flip: false, flash: 0, fly: undefined, seed: 0, squash: 0, glow: true, alpha: undefined, __e: undefined, contrast: true };
function drawSprite(key, x, y, scale, opt = {}) {
  // V15 像素精度：显示尺寸取「偶数整数」、绘制坐标取整，避免半像素采样让像素画边缘发虚
  const w = 2 * Math.round(8 * scale), h = w;
  // V21：浮动频率随精灵图一起放缓（飞行 12→8、步行 7→5 rad/s），不再高频抖动
  // V27：开场演绎反馈浮动仍偏快——整体再放缓（飞行 8→4.2、步行 5→2.6 rad/s），
  //   一次上下往返约 1.5s / 2.4s，呼吸感更从容；飞行幅度 7→5.5，大体型层主不至于晃眼
  const bob = opt.fly ? Math.sin(G.time * 4.2 + (opt.seed || 0)) * 5.5 : Math.sin(G.time * 2.6 + (opt.seed || 0)) * 2.2;
  if (!opt.fly) { ctx.fillStyle = 'rgba(0,0,0,.34)'; ctx.beginPath(); ctx.ellipse(x, y + 3, w * 0.34, 5, 0, 0, Math.PI * 2); ctx.fill(); }
  // V54：受击闪白强度走缓出曲线——命中瞬间抖动最强、随即收敛
  const fl = opt.flash > 0 ? easeOut(opt.flash / 0.3) : 0;
  ctx.save();
  ctx.translate(Math.round(x + (fl > 0 ? rand(-2.6, 2.6) * fl : 0)), Math.round(y + bob));
  if (opt.flip) ctx.scale(-1, 1);
  // V54：挤压回弹非线性——对挤压量取缓入曲线映射，压扁/拉伸幅度随进度非线性收敛，
  //   比直线缩放更有「果冻回弹」质感（缩放中心不变，不影响命中/碰撞）
  const sq = opt.squash || 0;
  if (sq > 0) { const e = easeOut(sq / 0.5); ctx.scale(1 + e * 0.30, 1 - e * 0.40); }
  // V80：前景可读性——精灵背后垫一层深色柔晕，把角色 / 怪物从减噪后的砖墙
  //   纹理里「抠」出来。形状只随精灵尺寸变，走 gradientPlate 离屏缓存，不逐帧重算渐变。
  if (opt.contrast) {
    const lw = Math.ceil(w * 1.30), lh = h;
    const ce = gradientPlate('spriteContrast|' + lw + '|' + lh + '|' + w, lw, lh, (c2, LW, LH) => {
      const g = c2.createRadialGradient(LW / 2, LH * 0.52, 2, LW / 2, LH * 0.52, w * 0.66);
      g.addColorStop(0, 'rgba(6,4,16,.62)'); g.addColorStop(1, 'rgba(6,4,16,0)');
      c2.fillStyle = g; c2.fillRect(0, 0, LW, LH);
    });
    blitPlate(ce, -w * 0.65, -h, lw, lh);
  }
  if (opt.glow) {
    const a = opt.glow === 'faint' ? 0.035 : 0.06;
    if (VIS_CACHE_ON) {
      // V22：光晕渐变形状只随精灵尺寸变，预渲染一次后每帧只 drawImage + globalAlpha
      const lw = Math.ceil(w * 1.24), lh = h;
      const e = gradientPlate('spriteGlow|' + lw + '|' + lh + '|' + w, lw, lh, (c2, LW, LH) => {
        const g = c2.createRadialGradient(LW / 2, LH / 2, 2, LW / 2, LH / 2, w * 0.62);
        g.addColorStop(0, 'rgba(255,222,160,1)'); g.addColorStop(1, 'rgba(255,222,160,0)');
        c2.fillStyle = g; c2.fillRect(0, 0, LW, LH);
      });
      ctx.globalAlpha = a;
      blitPlate(e, -w * 0.62, -h, lw, lh);
      ctx.globalAlpha = 1;
    } else {
      const g = ctx.createRadialGradient(0, -h * 0.5, 2, 0, -h * 0.5, w * 0.62);
      g.addColorStop(0, 'rgba(255,222,160,' + a + ')'); g.addColorStop(1, 'rgba(255,222,160,0)');
      ctx.fillStyle = g; ctx.fillRect(-w * 0.62, -h, w * 1.24, h);
    }
  }
  if (fl > 0) { ctx.shadowColor = '#ffffff'; ctx.shadowBlur = 6 + fl * 16; }   // V54：闪白光晕随强度非线性收放
  // V32：进出场走位淡入淡出（走进/走出门洞时渐隐渐现）
  if (opt.alpha != null) ctx.globalAlpha = opt.alpha;
  if (key === 'player' && spriteReady()) drawPlayerSheet(w, h);
  else if (opt.__e && opt.__e.boss && bossSpriteReady()) drawBossSheet(w, h, opt.__e);
  else if (opt.__e && enemySheetReady(opt.__e.type)) drawEnemySheet(w, h, opt.__e);
  else drawImg(key, -w / 2, -h, w, h);
  ctx.restore();
}
// V24：按武器类型绘制差异化攻击轨迹。所有轨迹都在本地坐标（朝右）绘制，
//   由 e.dir 镜像到朝向；effects 属世界层、不产生控件矩形，零遮挡审计不受影响。
//   轨迹时长与武器动作时长同步（由 addEffect 的 dur 控制），快匕慢锤各有节奏。
// V46 扫掠刀光：随进度从起手角 a0 扫到收招角 a1（非线性 ease，前快后缓），
//   已扫过的弧段按「距刀锋越远越淡」形成拖尾，刀锋处带高亮光点——
//   取代原先「整段静态弧整体淡出」的呆板观感，赋予真实斩击的扫过感。
function sweepSlashArc(R, a0, a1, k, amp, color, thick) {
  const ease = 1 - Math.pow(1 - Math.min(1, k), 1.9);   // 起手快、收招缓
  const cur = a0 + (a1 - a0) * ease;
  const N = 13;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let s = 0; s < N; s++) {
    const a = a0 + (cur - a0) * (s / N), b = a0 + (cur - a0) * ((s + 1) / N);
    if (b - a < 1e-4) continue;
    const tail = (s + 1) / N;                            // 0=尾(早) → 1=刀锋
    // V55：大幅减弱柔光外晕——只留极淡轮廓，避免整段光波盖住画面
    ctx.globalAlpha = amp * (0.03 + 0.12 * tail * tail);
    ctx.strokeStyle = color; ctx.lineWidth = thick * (0.35 + 0.45 * tail);
    ctx.beginPath(); ctx.arc(0, 0, R, a, b, false); ctx.stroke();
    // 白芯（越靠刀锋越亮越细，收窄以保持刀锋可辨但不刺眼）
    ctx.globalAlpha = amp * (0.06 + 0.40 * tail * tail * tail);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(0.7, thick * 0.22 * (0.5 + 0.6 * tail));
    ctx.beginPath(); ctx.arc(0, 0, R, a, b, false); ctx.stroke();
  }
  // 刀锋高光点（保留一点亮点表示挥砍到位，去掉外发光）
  if (cur > a0 + 0.06) {
    const hx = Math.cos(cur) * R, hy = Math.sin(cur) * R;
    ctx.globalAlpha = amp * 0.55; ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(hx, hy, thick * 0.32, 0, Math.PI * 2); ctx.fill();
  }
}
function drawWeaponSlash(e, k) {
  const dir = e.dir || 1, range = e.range || 40, st = e.style || 'attack';
  ctx.save();
  ctx.translate(e.x, e.y); ctx.scale(dir, 1);
  let fade = 1 - k;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (st === 'spearThrust' || st === 'daggerStab') {
    // 直线突刺：矛长匕短，快速刺出 + 白色尖头
    const L = range * (st === 'spearThrust' ? 1.18 : 0.78);
    const ext = L * (0.32 + 0.68 * Math.min(1, k * 2.2));
    ctx.globalAlpha = fade * 0.9; ctx.strokeStyle = e.color;
    ctx.lineWidth = st === 'spearThrust' ? 5 : 4;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(ext - 10, 0); ctx.stroke();
    ctx.globalAlpha = fade; ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.moveTo(ext, 0); ctx.lineTo(ext - 12, -5); ctx.lineTo(ext - 12, 5); ctx.closePath(); ctx.fill();
  } else if (st === 'bowShoot') {
    // 箭矢：细箭身 + 尾羽 + 箭头，射出后带一段拖影
    const ext = range * (0.4 + 0.6 * Math.min(1, k * 2.4));
    ctx.globalAlpha = fade * 0.45; ctx.strokeStyle = e.color; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(ext - 52, 0); ctx.lineTo(ext - 34, 0); ctx.stroke();
    ctx.globalAlpha = fade; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(ext - 34, 0); ctx.lineTo(ext, 0); ctx.stroke();
    ctx.strokeStyle = e.color;
    ctx.beginPath(); ctx.moveTo(ext - 34, -5); ctx.lineTo(ext - 34, 5); ctx.stroke();
    ctx.fillStyle = e.color;
    ctx.beginPath(); ctx.moveTo(ext + 4, 0); ctx.lineTo(ext - 5, -4); ctx.lineTo(ext - 5, 4); ctx.closePath(); ctx.fill();
  } else if (st === 'staffCast') {
    // 法杖：飞行光球 + 渐隐尾迹（V55：减弱尾迹与外发光，只留小球芯）
    const px = range * Math.min(1, k * 1.7);
    ctx.globalAlpha = fade * 0.20; ctx.fillStyle = e.color;
    for (let i = 1; i <= 3; i++) { ctx.beginPath(); ctx.arc(px - i * 8, 0, 4 - i, 0, Math.PI * 2); ctx.fill(); }
    ctx.globalAlpha = fade * 0.8; ctx.fillStyle = e.color;
    ctx.beginPath(); ctx.arc(px, 0, 4.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(px, 0, 2, 0, Math.PI * 2); ctx.fill();
  } else if (st === 'hammerSmash') {
    // 重锤：竖直下砸 + 地面横向震波
    ctx.globalAlpha = fade * 0.9; ctx.strokeStyle = e.color; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(0, -34); ctx.lineTo(0, 10); ctx.stroke();
    ctx.globalAlpha = Math.max(0, fade * (1 - Math.abs(k - 0.45) * 1.7)) * 0.6;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    const w = 12 + k * 32;
    ctx.beginPath(); ctx.moveTo(-w, 16); ctx.quadraticCurveTo(0, 23, w, 16); ctx.stroke();
  } else if (st === 'axeChop') {
    // 斧：大角度斜劈——更陡更宽的扫掠刀光
    const amp = fade * Math.min(1, 0.35 + k * 5);
    sweepSlashArc(range * 0.96, -1.5, 0.55, k, amp, e.color, 8);
  } else {
    // 空手 / 剑：圆弧挥砍扫掠（起手→斩击→收招），范围略有区分
    const R = range * (st === 'attack' ? 0.86 : 0.98);
    const amp = fade * Math.min(1, 0.3 + k * 6);   // 起手快速显影，斩击段最亮，尾段随 fade 收
    sweepSlashArc(R, -1.35, 1.25, k, amp, e.color, 6);
  }
  ctx.restore();
}
// V66 房间左右通道（世界层，不进零遮挡审计）：入口/出口都改成常开通道，走到任一侧即离房
function drawRoomGates() {
  if (!G.room || (G.scene !== 'playing' && G.scene !== 'room')) return;
  const cy = GROUND_Y;
  drawSideGate(ROOM_LEFT_GATE, cy, true, tr('gateIn'), '#7fd0c0', false);
  drawSideGate(ROOM_RIGHT_GATE, cy, true, tr('gateOut'), '#ffcf8a', true);
}
function drawSideGate(cx, cy, open, label, accent, isRight) {
  ctx.save();
  const dw = 40, dx = cx - dw / 2, dy = cy - 92;   // 门洞宽 40、高 92
  // 门后微光（暖=出口开启 / 冷青=入口 / 暗=关闭），离屏缓存
  const glowCol = open ? (isRight ? '255,172,84' : '120,210,196') : '70,58,84';
  const ge = gradientPlate('sideGate|' + glowCol, 96, 120, c => {
    const g = c.createRadialGradient(48, 58, 3, 48, 58, 56);
    g.addColorStop(0, 'rgba(' + glowCol + ',1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(0, 0, 96, 120);
  });
  // V55：门后微光大幅减弱——去掉呼吸起伏，只留极淡静态底色（开启态仍略亮于关闭态）
  ctx.globalAlpha = open ? 0.09 : 0.035;
  blitPlate(ge, cx - 48, cy - 116, 96, 120); ctx.globalAlpha = 1;
  // 门洞 + 阶梯拱顶
  ctx.fillStyle = '#0a0710'; ctx.fillRect(dx, dy, dw, cy - dy);
  ctx.fillRect(dx + 5, dy - 7, dw - 10, 7);
  ctx.fillRect(dx + 12, dy - 13, dw - 24, 6);
  // 门洞内渐变
  const dg = cachedGrad('sideDg|' + (open ? 1 : 0) + '|' + cy, () => {
    const q = ctx.createLinearGradient(0, dy - 13, 0, cy);
    q.addColorStop(0, open ? 'rgba(255,190,110,.30)' : 'rgba(90,78,104,.18)');
    q.addColorStop(1, 'rgba(0,0,0,0)'); return q;
  });
  ctx.fillStyle = dg; ctx.fillRect(dx, dy - 13, dw, cy - dy + 13);
  // 铁栅：关闭时落下（密），开启时收起（仅顶部一小截）
  ctx.strokeStyle = 'rgba(48,40,58,.95)'; ctx.lineWidth = 3;
  const barBottom = open ? dy + 12 : cy;
  for (let i = 1; i <= 3; i++) {
    const gx = dx + dw * i / 4;
    ctx.beginPath(); ctx.moveTo(gx, dy - 2); ctx.lineTo(gx, barBottom); ctx.stroke();
  }
  ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(dx, dy + 34); ctx.lineTo(dx + dw, dy + 34); ctx.stroke();
  // 石砌门框
  ctx.fillStyle = '#565a6c';
  ctx.fillRect(dx - 9, dy - 18, 9, cy - dy + 18);
  ctx.fillRect(dx + dw, dy - 18, 9, cy - dy + 18);
  ctx.fillRect(dx - 9, dy - 26, dw + 18, 10);
  ctx.strokeStyle = 'rgba(16,12,22,.8)'; ctx.lineWidth = 1;
  for (let yy = dy - 8; yy < cy; yy += 13) {
    ctx.beginPath(); ctx.moveTo(dx - 9, yy); ctx.lineTo(dx, yy); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(dx + dw, yy + 6); ctx.lineTo(dx + dw + 9, yy + 6); ctx.stroke();
  }
  for (let xx = dx + 2; xx < dx + dw; xx += 14) {
    ctx.beginPath(); ctx.moveTo(xx, dy - 26); ctx.lineTo(xx, dy - 16); ctx.stroke();
  }
  // 门槛 + 类型色条
  ctx.fillStyle = '#898377'; ctx.fillRect(dx - 12, cy - 4, dw + 24, 4);
  ctx.fillStyle = accent; ctx.globalAlpha = open ? 0.9 : 0.45;
  ctx.fillRect(dx, cy - 4, dw, 2); ctx.globalAlpha = 1;
  // 门楣木牌
  worldPlate(cx - 30, cy - 118, 60, 20, label, { hot: open });
  ctx.restore();
}
function drawEffects() {
  for (const e of G.effects) {
    const k = e.t / e.dur; ctx.save();
    if (e.kind === 'ring') {
      // V55：大幅减弱冲击环——保留快冲缓停的动态，但只留极淡细环，不再有明显光波扩散
      const r = e.radius * (0.7 + easeOut(k) * 0.5); ctx.globalAlpha = (1 - easeIn(k)) * 0.26;
      ctx.strokeStyle = e.color; ctx.lineWidth = e.thick ? 2 : 1.2;
      ctx.beginPath(); ctx.arc(e.x, e.y, r, 0, Math.PI * 2); ctx.stroke();
    } else if (e.kind === 'slash') {
      drawWeaponSlash(e, k);      // V24：按武器类型差异化轨迹（含 dir 镜像），不再全武器共用一段圆弧
    } else if (e.kind === 'spark') {
      // V55：大幅减弱命中冲击——去掉扩张光环，只留极短星芒 + 小亮点，保留命中"顿点"而不扩散光波
      const big = !!e.big;
      const a = Math.pow(1 - k, 1.8);
      // 四向星芒（缩短到原来约一半，末段收细）
      const spike = (big ? 8 : 5.5) * (0.35 + Math.sin(Math.min(1, k * 1.4) * Math.PI) * 0.75);
      ctx.globalAlpha = a * 0.8; ctx.strokeStyle = e.color || '#fff'; ctx.lineWidth = big ? 2 : 1.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(e.x - spike, e.y); ctx.lineTo(e.x + spike, e.y);
      ctx.moveTo(e.x, e.y - spike); ctx.lineTo(e.x, e.y + spike);
      ctx.stroke();
      // 中心亮点
      ctx.globalAlpha = a * 0.8; ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(e.x, e.y, (big ? 2.6 : 1.8) * (1 - k * 0.5), 0, Math.PI * 2); ctx.fill();
    } else if (e.kind === 'burst') {
      // V55：大幅减弱爆发圈——只留极淡的柔和小圆，去掉明显的光波扩散与亮边
      const r = e.radius * easeOut(k) * 0.7; ctx.globalAlpha = (1 - easeIn(k)) * 0.22; ctx.fillStyle = e.color;
      ctx.beginPath(); ctx.arc(e.x, e.y, r, 0, Math.PI * 2); ctx.fill();
    } else if (e.kind === 'thunder') {
      ctx.globalAlpha = 1 - k; ctx.fillStyle = 'rgba(190,225,255,.35)'; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = '#e8f6ff'; ctx.lineWidth = 3;
      for (let n = 0; n < 4; n++) { let px = rand(60, W - 60), py = 0; ctx.beginPath(); ctx.moveTo(px, 0); while (py < GROUND_Y) { px += rand(-24, 24); py += 24; ctx.lineTo(px, py); } ctx.stroke(); }
    } else if (e.kind === 'bolt') {
      ctx.globalAlpha = 1 - k; ctx.strokeStyle = '#e8f6ff'; ctx.lineWidth = 3;
      let px = e.x, py = 0; ctx.beginPath(); ctx.moveTo(px, 0);
      while (py < e.y) { px += rand(-20, 20); py += 20; ctx.lineTo(px, py); } ctx.stroke();
    }
    ctx.restore();
  }
}
function drawPickups() {
  for (const it of G.pickups) {
    if (it.taken) continue;
    const y = it.y + Math.sin(G.time * 4 + it.bob) * 3;
    ctx.save(); ctx.shadowColor = '#ffe0a0'; ctx.shadowBlur = 10;
    ctx.fillStyle = '#ffd76e'; ctx.beginPath(); ctx.arc(it.x, y, 5, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#fff6d8'; ctx.fillRect(it.x - 1, y - 2, 2, 4);
  }
}
// V22：地面经验光点——黄色、贴地、以 0.5 逻辑像素幅度正弦跳动
function drawExpDrops() {
  for (const d of G.expDrops) {
    const a = (d.landed && d.t > d.hold) ? clamp(1 - (d.t - d.hold) / 0.7, 0, 1) : 1;
    const yy = d.y + Math.sin(G.time * 5 + d.seed) * EXP_BOB;
    ctx.globalAlpha = a * 0.20;                 // 贴地小光斑，强化「落在地上」
    ctx.fillStyle = '#ffcf5a'; ctx.fillRect(d.x - 5, d.gy + 1, 10, 2);
    ctx.globalAlpha = a * 0.42;                 // 暖黄柔光晕
    ctx.fillStyle = '#ffbf3c'; ctx.fillRect(d.x - 3.5, yy - 3.5, 7, 7);
    ctx.globalAlpha = a;                        // 光点本体
    ctx.fillStyle = '#ffe78a'; ctx.fillRect(d.x - 1.5, yy - 2, 3, 4);
    ctx.globalAlpha = a * 0.9;                  // 白心
    ctx.fillStyle = '#fffbe0'; ctx.fillRect(d.x - 0.5, yy - 1.5, 1.5, 2);
  }
  ctx.globalAlpha = 1;
}
// V22：奖励房宝箱（世界层像素绘制，不产生任何 UI 控件矩形）
function drawChest() {
  const c = G.chest; if (!c) return;
  const x = c.x, y = c.y, w = c.w, h = c.h;
  const bob = Math.sin(G.time * 2.2) * 0.8;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,.42)';
  ctx.beginPath(); ctx.ellipse(x, y + 2, w * 0.6, 5, 0, 0, Math.PI * 2); ctx.fill();
  if (!c.opened) {
    // V55：宝箱光晕大幅减弱——去掉呼吸脉动，只留极淡静态柔光提示可交互
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.045;
    ctx.fillStyle = '#ffcf70';
    ctx.beginPath(); ctx.arc(x, y - h * 0.6, 26, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }
  ctx.translate(0, bob);
  ctx.fillStyle = '#4a3324'; ctx.fillRect(x - w / 2, y - h, w, h);
  ctx.fillStyle = '#6b4a2e'; ctx.fillRect(x - w / 2 + 2, y - h + 2, w - 4, h - 4);
  ctx.fillStyle = 'rgba(30,18,10,.45)';
  for (let i = 1; i < 4; i++) ctx.fillRect(x - w / 2 + w * i / 4, y - h + 2, 2, h - 4);
  ctx.fillStyle = c.opened ? '#8a7452' : '#d8ae5e';
  ctx.fillRect(x - w / 2, y - h, w, 3); ctx.fillRect(x - w / 2, y - 4, w, 4);
  ctx.fillRect(x - w / 2, y - h, 3, h); ctx.fillRect(x + w / 2 - 3, y - h, 3, h);
  if (c.opened) {
    // V54：开盖用 easeOutBack——先掀过位再轻轻回落，比匀速旋转更有弹性手感
    const k = easeOutBack(clamp(c.t / 0.35, 0, 1));
    ctx.save(); ctx.translate(x - w / 2, y - h); ctx.rotate(-k * 0.9);
    ctx.fillStyle = '#5c3f27'; ctx.fillRect(0, -9, w, 9);
    ctx.fillStyle = '#d8ae5e'; ctx.fillRect(0, -9, w, 2);
    ctx.restore();
    ctx.globalAlpha = 0.18 + 0.55 * (1 - easeOut(clamp(c.t / 1.4, 0, 1)));
    ctx.fillStyle = '#ffe6a0'; ctx.fillRect(x - w / 2 + 4, y - h + 3, w - 8, 8);
    ctx.globalAlpha = 1;
  } else {
    ctx.fillStyle = '#5c3f27'; ctx.fillRect(x - w / 2, y - h - 9, w, 9);
    ctx.fillStyle = '#d8ae5e'; ctx.fillRect(x - w / 2, y - h - 9, w, 2);
    ctx.fillStyle = '#f0d07a'; ctx.fillRect(x - 5, y - h - 2, 10, 8);
    ctx.fillStyle = '#5a4020'; ctx.fillRect(x - 2, y - h + 1, 4, 4);
  }
  ctx.restore();
  if (!c.opened) {
    ctx.save(); ctx.textAlign = 'center'; ctx.font = 'bold 10px ' + FONT;
    ctx.globalAlpha = 0.82; ctx.fillStyle = '#ffe0a0';
    ctx.fillText(tr('chestHint'), x, y - h - 18);
    ctx.restore();
  }
}
// V81：已通关房间浮动印记——回访时房内一枚「✓ 已通关」小铭牌（纯展示，无交互）
function drawClearedMark() {
  if (!G.room || !G.room.wasDone || G.scene !== 'playing') return;
  const label = LANG === 'en' ? 'CLEARED' : '已通关';
  const cx = W / 2, cy = 122 + Math.sin(G.time * 1.8) * 2.5;
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 12px ' + FONT;
  const tw = ctx.measureText(label).width;
  const w = tw + 46, h = 24;
  ctx.globalAlpha = 0.88;
  ctx.fillStyle = 'rgba(28,20,40,.62)';
  roundRect(cx - w / 2, cy - h / 2, w, h, 12); ctx.fill();
  ctx.strokeStyle = 'rgba(159,224,138,.5)'; ctx.lineWidth = 1;
  roundRect(cx - w / 2 + 0.5, cy - h / 2 + 0.5, w - 1, h - 1, 12); ctx.stroke();
  ctx.fillStyle = '#9fe08a'; ctx.textAlign = 'left';
  ctx.fillText('✓', cx - w / 2 + 13, cy + 1);
  ctx.fillStyle = '#cfe8c2'; ctx.textAlign = 'center';
  ctx.fillText(label, cx + 11, cy + 1);
  ctx.restore();
}
// V44：奖励房三选一——平台上的道具名牌 + 中间平台上方「全都拿」按钮（世界层）
function drawRewardRoom() {
  const rr = G.rewardRoom;
  if (!rr || !G.room || G.room.type !== 'reward') return;
  const picked = rr.chosen >= 0 || rr.allTaken;
  // 三个道具贴图：摆在平台上方，领取后变暗（V49：不再在平台写道具名）
  for (let i = 0; i < RW_PLATS.length; i++) {
    const pl = RW_PLATS[i], it = rr.items[i]; if (!it) continue;
    const cx = pl.x + pl.w / 2;
    const got = rr.allTaken || rr.chosen === i;
    const dim = picked && !got;
    const y = pl.y - 30;
    ctx.save();
    if (dim) ctx.globalAlpha = 0.42;
    if (!picked && rr.confirm === i) { ctx.shadowColor = '#ffe8a0'; ctx.shadowBlur = 14; }
    drawRewardItemIcon(it, cx, y + 11, 36);
    ctx.restore();
    // 序号徽标（1/2/3）
    ctx.fillStyle = got ? '#9fe08a' : (dim ? '#6a5a72' : '#ffd08a');
    ctx.beginPath(); ctx.arc(pl.x + 12, y + 11, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1a1220'; ctx.font = 'bold 10px ' + FONT; ctx.textAlign = 'center';
    ctx.fillText(String(i + 1), pl.x + 12, y + 14);
    if (got) { ctx.fillStyle = '#9fe08a'; ctx.font = 'bold 10px ' + FONT; ctx.fillText('✓', cx + pl.w / 2 - 20, y + 14); }
  }
  // 全都拿按钮：中间平台继续往上，看视频（金色 + 播放图标，非绿）
  // 确认框打开时不再绘制/登记「全都拿」按钮：它被模态遮罩覆盖且点击已被拦截
  if (!picked && rr.confirm < 0) {
    drawButton(RW_BTN_ALL, 'videoGift', '#ffd76e', G.rewardedUsed < BAL.REWARD_MAX, true, true);
  }
}
// V44：奖励房领取确认框（UI 层，与交易窗同级的模态面板）
function drawRewardConfirm() {
  const rr = G.rewardRoom;
  if (!rr || rr.confirm < 0 || G.scene !== 'playing' || !G.room || G.room.type !== 'reward') return;
  const it = rr.items[rr.confirm]; if (!it) return;
  // 审计模式：直接登记两个按钮矩形，不走过渡动画
  if (G._collectRects) { drawButton(RW_BTN_YES, 'check'); drawButton(RW_BTN_NO, 'cross'); return; }
  // V49：上=贴图，中=放大名称，下=详细属性，最下=两个图标按钮
  drawPanel(RW_CONFIRM.x, RW_CONFIRM.y, RW_CONFIRM.w, RW_CONFIRM.h, tr('rwTitle'), null, 'gift');
  drawRewardItemIcon(it, W / 2, RW_CONFIRM.y + 62, 46);
  ctx.textAlign = 'center'; ctx.fillStyle = '#ffd76e'; ctx.font = 'bold 16px ' + FONT;
  ctx.fillText(rewardItemName(it), W / 2, RW_CONFIRM.y + 96);
  const lines = rewardItemDetails(it);
  ctx.font = '10px ' + FONT;
  for (let i = 0; i < lines.length && i < 3; i++) {
    ctx.fillStyle = i === 1 ? '#e8d6b0' : '#b9a8c0';
    ctx.fillText(lines[i], W / 2, RW_CONFIRM.y + 106 + i * 11);
  }
  drawButton(RW_BTN_YES, 'check', '#9fe08a');
  drawButton(RW_BTN_NO, 'cross', '#8ad4ff');
}
// V23：交易房商人（世界层，纯像素绘制，不产生任何 UI 控件矩形）
function drawMerchant() {
  const m = G.merchant; if (!m) return;
  const x = m.x, y = m.y, p = G.player;
  const near = !!(p && Math.abs(p.x - x) < 56);
  const bob = Math.sin(G.time * 2.0) * 1.4;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,.42)';
  ctx.beginPath(); ctx.ellipse(x, y + 2, 26, 5, 0, 0, Math.PI * 2); ctx.fill();
  // 暖金柔光晕：靠近时更亮，形成「可交互」的暗示
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = (near ? 0.16 : 0.09) + 0.04 * Math.sin(G.time * 2.4);
  ctx.fillStyle = '#ffcf70';
  ctx.beginPath(); ctx.arc(x, y - 34, 42, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  // 复用已有 NPC 贴图 npc_mage.png（紫帽白胡子法师）
  const im = IMG.mage;
  if (im && im.complete && im.naturalWidth) {
    ctx.imageSmoothingEnabled = true;
    try { ctx.drawImage(im, x - 26, y - 68 + bob, 52, 68); } catch (e) {}
    ctx.imageSmoothingEnabled = false;
  }
  // 头顶世界层小牌：远离显示身份，靠近显示交互提示
  ctx.textAlign = 'center'; ctx.font = 'bold 10px ' + FONT;
  const label = near ? tr('merchantNear') : tr('merchantName');
  const tw = ctx.measureText(label).width, bw = tw + 16, bx = x - bw / 2, by = y - 92 + bob;
  ctx.fillStyle = 'rgba(10,7,18,.74)'; roundRect(bx, by, bw, 17, 4); ctx.fill();
  ctx.strokeStyle = near ? 'rgba(255,208,138,.85)' : 'rgba(255,180,92,.34)';
  ctx.lineWidth = 1; roundRect(bx, by, bw, 17, 4); ctx.stroke();
  ctx.fillStyle = near ? '#ffe0a0' : '#d8c0a0';
  ctx.fillText(label, x, by + 12);
  ctx.restore();
}
// V33：世界光晕的固定参数提到模块级，避免每帧新建坐标数组与 paint 闭包
const WORLD_GLOW_PTS = [[112, 104], [528, 104], [320, 80]];
function paintWorldGlow(c2, lw, lh) {
  const g = c2.createRadialGradient(62, 62, 2, 62, 62, 62);
  g.addColorStop(0, 'rgba(255,170,60,1)'); g.addColorStop(1, 'rgba(255,140,40,0)');
  c2.fillStyle = g; c2.fillRect(0, 0, lw, lh);
}
// V39：主角世界层绘制抽成独立函数，使 drawHub 的门之后可再画一次主角（图层修正）：
//   hub 场景在 drawWorld 内跳过主角，改由 render 在 drawHub 之后调用，主角盖在门之上，
//   进门动画中不再被其他门压住。其余场景主角仍在 drawWorld 内原位绘制。
function drawPlayerWorld(dy) {
  const p = G.player; if (!p) return;
  if (p.superTime > 0 || p.guardTime > 0) {
    const c = p.superTime > 0 ? '#ffd76e' : '#79c8ff';
    ctx.save(); ctx.globalAlpha = 0.09; ctx.fillStyle = c;
    ctx.beginPath(); ctx.ellipse(p.x, p.y - dy - 34, 34, 44, 0, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 0.40; ctx.strokeStyle = c; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(p.x, p.y - dy - 34, 34, 44, 0, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }
  const wv = walkVisual();   // V32：进出场走位的淡入淡出 / 缩放
  const so = DRAW_SPRITE_OPT;
  so.flip = p.facing < 0; so.flash = p.hitFlash; so.squash = p.squash;
  so.glow = 'faint'; so.seed = 0; so.fly = undefined; so.__e = undefined;
  so.alpha = wv ? wv.alpha : 1;
  drawSprite('player', p.x, p.y - dy, 5 * (wv ? wv.zoom : 1), so);
}
function drawWorld() {
  const p = G.player;
  const pX = p ? p.x : 0;                     // V43：提出循环不变量
  const CUT = (G.scene === 'intro' || G.scene === 'story');
  const dy = CUT ? CUT_LIFT : 0;          // 过场人物上移量（只影响绘制）
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  // V22：三处光晕形状/配色恒定，只把随时间呼吸的透明度交给 globalAlpha；
  //   渐变预渲染成 1:1 物理像素离屏图，每帧只 3 次 drawImage（原先 3 次大面积径向渐变填充）
  for (const [x, y] of WORLD_GLOW_PTS) {
    const a = 0.10 + Math.sin(G.time * 5 + x) * 0.025;
    if (VIS_CACHE_ON) {
      const e = gradientPlate('worldGlow', 124, 124, paintWorldGlow);
      ctx.globalAlpha = a;
      blitPlate(e, x - 62, y - 62, 124, 124);
      ctx.globalAlpha = 1;
    } else {
      const g = ctx.createRadialGradient(x, y, 2, x, y, 62);
      g.addColorStop(0, 'rgba(255,170,60,' + a + ')'); g.addColorStop(1, 'rgba(255,140,40,0)');
      ctx.fillStyle = g; ctx.fillRect(x - 62, y - 62, 124, 124);
    }
  }
  ctx.restore();
  ctx.fillStyle = 'rgba(230,214,180,.16)'; ctx.fillRect(0, GROUND_Y, W, 2);
  if (CUT) {
    // 世界层（L2 阴暗地牢）石梁：给抬高的对峙人物一个落脚点，不是玻璃控件
    const sy = GROUND_Y - dy;
    ctx.fillStyle = 'rgba(8,6,14,.58)'; ctx.fillRect(0, sy + 5, W, 13);
    ctx.fillStyle = UI_WORLD.stone;      ctx.fillRect(0, sy, W, 6);
    ctx.fillStyle = UI_WORLD.stoneLit;   ctx.fillRect(0, sy, W, 2);
    ctx.fillStyle = 'rgba(255,210,150,.10)'; ctx.fillRect(0, sy - 1, W, 1);
  }
  drawPlatforms(); drawRoomGates(); drawEffects(); drawPickups(); drawChest(); drawMerchant(); drawExpDrops();
  drawRewardRoom();   // V44：三选一道具平台牌 + 全都拿按钮（世界层）
  drawClearedMark();  // V81：已通关房间「✓ 已通关」浮动印记（只读重建的收尾视觉）
  // V43：drawSprite 选项对象复用（同步只读消费、不保留引用），消除每敌每帧的字面量分配
  const so = DRAW_SPRITE_OPT;
  for (const e of G.enemies) {
    so.flip = e.x > pX;
    so.flash = Math.max(e.hitFlash, e.tele > 0 ? 0.10 + 0.08 * Math.sin(G.time * 9) : 0);
    so.fly = e.fly; so.seed = e.bob; so.squash = e.squash; so.glow = true; so.alpha = undefined; so.__e = e;
    drawSprite(e.img, e.x, e.y - dy, e.scale, so);
    // 攻击前摇提示：头顶小「!」（暖橙、低透明度脉动——看得出但不抢眼）
    if (e.tele > 0 && !e.dead && G.scene === 'playing') {
      const ta = Math.max(0.24, 0.42 + 0.24 * Math.sin(G.time * 9));
      ctx.save(); ctx.globalAlpha = ta;
      ctx.textAlign = 'center'; ctx.font = 'bold 12px ' + FONT;
      ctx.fillStyle = '#ffc98a'; ctx.fillText('!', e.x, e.y - dy - 16 * e.scale - (e.teleMax - e.tele > 0.15 ? 14 : 10));
      ctx.restore();
    }
    if (G.scene !== 'intro') {
      const bw = Math.max(30, 16 * e.scale), bx = e.x - bw / 2, by = e.y - dy - 16 * e.scale - 12;
      drawBar(bx, by, bw, 5, e.hp / e.maxHp, e.boss ? '#ff9f43' : e.elite ? '#ff6b5a' : '#e05a5a');
      if (e.boss || e.elite) { ctx.textAlign = 'center'; ctx.font = 'bold 10px ' + FONT; ctx.fillStyle = e.color; ctx.fillText(LANG === 'en' ? e.labelEn : e.label, e.x, by - 4); }
      if (e.stun > 0) { ctx.textAlign = 'center'; ctx.font = '11px ' + FONT; ctx.fillStyle = '#8ad4ff'; ctx.fillText('⚡', e.x, by - (e.boss ? 18 : 6)); }
    }
  }
  // V39：hub 场景主角延后到 drawHub(门)之后绘制，避免进门动画被其他门压住
  if (p && G.scene !== 'hub') drawPlayerWorld(dy);
  for (const b of G.projectiles) {
    ctx.save();
    if (b.owner === 'shade') {
      ctx.globalAlpha = 0.55; ctx.fillStyle = '#c9a0ff';
      ctx.fillRect(b.x - 7, b.y - 14, 14, 28);
      ctx.globalAlpha = 0.25; ctx.beginPath(); ctx.arc(b.x, b.y, 12, 0, Math.PI * 2); ctx.fill();
    } else if (b.kind === 'fire') {
      ctx.shadowColor = '#ff8a3a'; ctx.shadowBlur = 14;
      ctx.fillStyle = '#ffce6a'; ctx.beginPath(); ctx.arc(b.x, b.y, 8, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ff6a2a'; ctx.beginPath(); ctx.arc(b.x, b.y, 5, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.shadowColor = '#b98cff'; ctx.shadowBlur = 12;
      ctx.fillStyle = '#d9b6ff'; ctx.beginPath(); ctx.arc(b.x, b.y, 6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  for (const q of G.particles) {
    // V54：火花淡出走缓入曲线——明亮保持更久、尾段快速收干净；形体随剩余寿命缓缩
    const f = clamp(q.life / q.max, 0, 1), a = 1 - easeIn(1 - f);
    ctx.globalAlpha = a; ctx.fillStyle = q.color;
    const sz = q.size * (0.55 + easeOut(f) * 0.45);
    if (q.shape === 'circle') { ctx.beginPath(); ctx.arc(q.x, q.y, sz / 2, 0, Math.PI * 2); ctx.fill(); }
    else ctx.fillRect(q.x, q.y, sz, sz);
  }
  ctx.globalAlpha = 1; ctx.textAlign = 'center';
  for (const t of G.texts) {
    // V54：伤害飘字——出现瞬间弹出、随后缓入淡出，比线性渐隐更有「跳动数字」质感
    const f = clamp(t.life / 0.5, 0, 1);
    ctx.globalAlpha = 1 - easeIn(1 - f); ctx.font = 'bold ' + t.size + 'px ' + FONT;
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(20,10,20,.85)'; ctx.strokeText(t.text, t.x, t.y);
    ctx.fillStyle = t.color; ctx.fillText(t.text, t.x, t.y);
  }
  ctx.globalAlpha = 1;
}

function drawSlotIcon(a, cx, cy) {
  if (a.icon.startsWith('fx')) { drawImg(a.icon, cx - 14, cy - 14, 28, 28); return; }
  ctx.save(); ctx.translate(cx, cy);
  if (a.icon === 'shield') {
    ctx.fillStyle = a.color; ctx.beginPath();
    ctx.moveTo(0, -13); ctx.lineTo(11, -8); ctx.lineTo(9, 7); ctx.lineTo(0, 14);
    ctx.lineTo(-9, 7); ctx.lineTo(-11, -8); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#1a2230'; ctx.lineWidth = 2; ctx.stroke();
  } else {
    ctx.fillStyle = a.color; ctx.beginPath();
    for (let i = 0; i < 10; i++) { const r = i % 2 === 0 ? 14 : 6, ang = -Math.PI / 2 + i * Math.PI / 5; ctx[i ? 'lineTo' : 'moveTo'](Math.cos(ang) * r, Math.sin(ang) * r); }
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}
function drawRoundButton(b, color, label) {
  if (G._collectRects) { G._rects.push({ x: b.cx - b.r - 2, y: b.cy - b.r - 2, w: (b.r + 2) * 2, h: (b.r + 2) * 2, t: 'rbtn', label }); return; }
  // V24：hover 连续插值（亮度 + 极轻微放大），整枚按钮（含图标）同组变换
  const hk = btnKey(b), hv = btnHover(hk), pv = G.ui.press[hk] || 0;
  const hitR = { x: b.cx - b.r - 2, y: b.cy - b.r - 2, w: (b.r + 2) * 2, h: (b.r + 2) * 2 };
  G.ui.hoverTarget[hk] = (G.ptr && inRect(hitR, G.ptr)) ? 1 : 0;
  G.ui.btnHits.push({ key: hk, r: hitR });
  ctx.save();
  // V62：hover 轻微放大 + 按下回弹（easeOutBack 过冲后收敛）——整枚按钮含图标同一变换
  const s = 1 + hv * 0.035 - pv * 0.12 * easeOutBack(pv);
  if (Math.abs(s - 1) > 0.002) { ctx.translate(b.cx, b.cy); ctx.scale(s, s); ctx.translate(-b.cx, -b.cy); }
  ctx.save();
  ctx.beginPath(); ctx.arc(b.cx, b.cy, b.r + 2, 0, Math.PI * 2); ctx.clip();
  glass(b.cx - b.r - 2, b.cy - b.r - 2, (b.r + 2) * 2, (b.r + 2) * 2, 'button', { r: b.r + 2, blur: 6, alpha: 0.5 + hv * 0.16 });
  ctx.restore();
  ctx.fillStyle = color; ctx.globalAlpha = 0.20 + hv * 0.16;
  ctx.beginPath(); ctx.arc(b.cx, b.cy, b.r, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
  const bh = cachedGrad('rbtn|' + b.cy + '|' + b.r, () => {
    const q = ctx.createLinearGradient(0, b.cy - b.r, 0, b.cy);
    q.addColorStop(0, 'rgba(255,255,255,.20)'); q.addColorStop(1, 'rgba(255,255,255,0)');
    return q;
  });
  ctx.fillStyle = bh; ctx.beginPath(); ctx.arc(b.cx, b.cy, b.r, 0, Math.PI * 2); ctx.fill();
  // V48：圆按钮只保留矢量图标（label 退化为审计标识），按钮上不再写任何键位说明
  // V62：hover 时图标轻微上浮（像素对齐取整），按压时回落，强化交互活力
  const lift = Math.round(hv * 1.5 * (1 - pv * 0.5));
  drawBtnIcon(label, b.cx, b.cy - lift, 15, '#fff0d8', true);
  ctx.restore();
}
// ── 像素风交互图标（形状词汇表 + 栅格化管线）────────────────────
// 所有交互按钮一律用图标表达语义，不再写文字说明。每个图标的形状定义在
// GLYPH_BOX×GLYPH_BOX 设计盒（-10..10）内：先按矢量绘制到离屏网格，alpha
// 阈值化为硬边，再最近邻放大到目标尺寸 —— 与像素贴图本体风格统一。
// 形状只栅格化一次，按 (id,颜色) 缓存；运行期仅一次 drawImage。
const GLYPH_BOX = 20;        // 设计盒边长（逻辑单位）
const ICON_RES = GLYPH_BOX;  // 离屏栅格分辨率：每设计单位 = 1 像素
const ICON_ALPHA = 110;      // alpha 阈值：低于此值的抗锯齿边抹成透明
const _iconCache = new Map();
function drawGlyph(c, id, col) {
  c.strokeStyle = col; c.fillStyle = col;
  c.lineWidth = 2; c.lineJoin = 'round'; c.lineCap = 'round';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  const line = (...pts) => { c.beginPath(); c.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]); c.stroke(); };
  const poly = (...pts) => { c.beginPath(); c.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]); c.closePath(); c.fill(); };
  switch (id) {
    case 'check': line(-6, 0, -2, 4, 7, -5); break;
    case 'cross': line(-5, -5, 5, 5); line(5, -5, -5, 5); break;
    case 'exit':   // 门 + 向外箭头
      c.strokeRect(-9, -8, 11, 16); line(-4, 0, 9, 0); line(4, -4, 9, 0); line(4, 4, 9, 0); break;
    case 'next': line(-4, -7, 4, 0); line(-4, 7, 4, 0); break;
    case 'jumpMan': {  // 跳跃键专用——火柴人腾空跃起；大头饱满、双臂上扬、屈腿蹬地、脚下地台与冲势线，像素风清晰
      // 头顶光环留白：实心圆头略前探，饱满有神
      c.beginPath(); c.arc(1, -6.2, 2.9, 0, Math.PI * 2); c.fill();
      c.lineWidth = 2.6; c.lineCap = 'round';
      line(1, -3.3, 0, 1.8);                                                // 前倾躯干（更粗壮）
      line(0.6, -2.1, 5.6, -6.2); line(0.6, -2.1, -4.8, -4.2);             // 双臂上扬张开（错落破对称）
      line(0, 1.8, 4.2, 3.2); line(4.2, 3.2, 2.6, 5.8);                     // 前腿屈膝上抬
      line(0, 1.8, -4.6, 5.8);                                              // 后腿伸直后蹬
      c.lineWidth = 1.5;                                                    // 两侧冲势线：强化腾空速度感
      line(-7, 5.4, -5.2, 4); line(7, 5.4, 5.4, 3.6);
      line(-6.2, 7.2, -3.8, 7.2); line(3.8, 7.2, 6.2, 7.2);                // 起跳地台短线
      break;
    }
    case 'up': poly(0, -9, 7, -1, 3, -1, 3, 8, -3, 8, -3, -1, -7, -1); break;
    case 'lamp':   // 提灯 / 火焰
      poly(0, -9, 4, -2, 2, -2, 5, 5, -5, 5, -2, -2, -4, -2); c.fillStyle = '#1a1220'; poly(0, -2, 2, 3, -2, 3); break;
    case 'gift':   // 礼物盒
      c.strokeRect(-8, -2, 16, 11); line(0, -2, 0, 9); line(-8, 2, 8, 2);
      c.beginPath(); c.moveTo(0, -2); c.bezierCurveTo(-1, -8, -8, -7, -6, -2); c.bezierCurveTo(-8, -9, 1, -9, 0, -2); c.stroke(); break;
    case 'video':  // 播放三角 + 圆角框（合规清单 C：看广告按钮必带影片图标）
      roundRect(-9, -7, 18, 14, 3, c); c.stroke(); poly(-3, -4, 6, 0, -3, 4); break;
    case 'videoX2':
      roundRect(-9, -7, 18, 14, 3, c); c.stroke(); poly(-4, -4, 3, 0, -4, 4);
      c.font = 'bold 8px ' + FONT; c.fillText('2', 7, -4); break;
    case 'videoGift':
      roundRect(-10, -8, 15, 14, 3, c); c.stroke(); poly(-6, -4, -1, -1, -6, 2);
      c.strokeRect(0, -1, 9, 7); line(4.5, -1, 4.5, 6); break;
    case 'videoRefresh':
      roundRect(-10, -8, 15, 14, 3, c); c.stroke(); poly(-6, -4, -1, -1, -6, 2);
      c.beginPath(); c.arc(5, 2, 4, -0.5, Math.PI * 1.3); c.stroke(); line(5, -2.5, 5, 0.5); line(2.5, 0, 5, 0.5); line(7.5, 0, 5, 0.5); break;
    case 'videoMemory':
      roundRect(-10, -8, 15, 14, 3, c); c.stroke(); poly(-6, -4, -1, -1, -6, 2);
      poly(6, -6, 10, -1, 6, 4, 2, -1); break;
    case 'charge':  // V81 冲锋——速度线 + 前突箭头（形辨优先，不靠颜色）
      line(-6, 0, 8, 0); line(2.5, -5, 8, 0); line(2.5, 5, 8, 0);
      line(-10, -5, -5, -5); line(-10, 5, -5, 5); break;
    case 'blink':   // V81 闪现——四角星芒
      poly(0, -9, 2.2, -2.2, 9, 0, 2.2, 2.2, 0, 9, -2.2, 2.2, -9, 0, -2.2, -2.2); break;
    case 'summon':  // V81 召唤——传送环 + 升起箭头
      c.beginPath(); c.arc(0, 3, 6.5, 0, Math.PI * 2); c.stroke();
      line(0, -9, 0, -1); line(-3.5, -5, 0, -9); line(3.5, -5, 0, -9); break;
    case 'split':   // V81 分裂——一分为二
      c.beginPath(); c.arc(-5.5, 0, 3.2, 0, Math.PI * 2); c.stroke();
      c.beginPath(); c.arc(5, -5.5, 3.2, 0, Math.PI * 2); c.stroke();
      c.beginPath(); c.arc(5, 5.5, 3.2, 0, Math.PI * 2); c.stroke();
      line(-1, -1.5, 1, -3.5); line(-1, 1.5, 1, 3.5); break;
    case 'enrage':  // V81 狂暴——升腾火焰
      poly(0, -9, 4.5, -2, 2, -2, 5.5, 5, -5.5, 5, -2, -2, -4.5, -2);
      c.fillStyle = '#1a1220'; poly(0, -1, 2, 3, -2, 3); break;
    case 'fan':     // V81 扇形弹——三点放射
      line(-7, 7, 6, -3); line(-7, 7, 1, -8); line(-7, 7, -4, -8); break;
    case 'refresh': case 'retry':
      c.beginPath(); c.arc(0, 0, 7, -0.6, Math.PI * 1.35); c.stroke();
      poly(7, -3, 7, 3, 1, 1); break;
    case 'lang':   // 地球 / 语言
      c.beginPath(); c.arc(0, 0, 8, 0, Math.PI * 2); c.stroke();
      c.beginPath(); c.ellipse(0, 0, 3.5, 8, 0, 0, Math.PI * 2); c.stroke(); line(-8, 0, 8, 0); break;
    case 'sound': case 'mute':
      poly(-8, -3, -4, -3, 1, -7, 1, 7, -4, 3, -8, 3);
      if (id === 'mute') { line(3, -5, 9, 5); line(9, -5, 3, 5); }
      else { c.beginPath(); c.arc(2, 0, 4, -0.9, 0.9); c.stroke(); c.beginPath(); c.arc(2, 0, 7, -0.9, 0.9); c.stroke(); } break;
    case 'bag':    // 双肩背包（V53：旧图标像挂锁，改为双肩带 + 提手 + 横向扁前袋）
      c.lineWidth = 1.7;
      // 两条肩带在包身上方露出「双耳」，这是背包区别于挂锁的关键特征
      c.beginPath(); c.moveTo(-4, -2); c.quadraticCurveTo(-8, -9, -2.5, -7.5); c.stroke();
      c.beginPath(); c.moveTo(4, -2); c.quadraticCurveTo(8, -9, 2.5, -7.5); c.stroke();
      roundRect(-7, -2, 14, 12, 3, c); c.stroke();                             // 包身
      line(-2, -2, -2, -4); line(2, -2, 2, -4); line(-2, -4, 2, -4);          // 顶部提手
      roundRect(-4.5, 2.5, 9, 4, 1.4, c); c.stroke();                          // 横向扁前袋（非方锁孔）
      break;
    case 'book':
      c.beginPath(); c.moveTo(0, -7); c.quadraticCurveTo(-5, -9, -9, -6); c.lineTo(-9, 7); c.quadraticCurveTo(-5, 4, 0, 6);
      c.quadraticCurveTo(5, 4, 9, 7); c.lineTo(9, -6); c.quadraticCurveTo(5, -9, 0, -7); c.closePath(); c.stroke(); line(0, -7, 0, 6); break;
    case 'pause': c.fillRect(-6, -8, 4, 16); c.fillRect(2, -8, 4, 16); break;
    case 'play': poly(-5, -8, 8, 0, -5, 8); break;
    case 'ghost':  // 低语
      c.beginPath(); c.moveTo(-7, 7); c.lineTo(-7, -1); c.arc(0, -1, 7, Math.PI, 0); c.lineTo(7, 7); c.lineTo(3.5, 4); c.lineTo(0, 7); c.lineTo(-3.5, 4); c.closePath(); c.stroke();
      c.fillStyle = col; c.fillRect(-3.5, -2, 2, 2); c.fillRect(1.5, -2, 2, 2); break;
    case 'seal':   // 刻印菱形
      poly(0, -8, 7, 0, 0, 8, -7, 0); c.fillStyle = '#1a1220'; poly(0, -5, 4, 0, 0, 5, -4, 0); break;
    case 'coin':   // 经验 / 货币
      c.beginPath(); c.arc(0, 0, 8, 0, Math.PI * 2); c.stroke(); c.font = 'bold 10px ' + FONT; c.fillText('+', 0, 1); break;
    case 'sword':
      line(-6, 6, 6, -6); line(3, -8, 8, -3); line(6, -6, 8, -4);
      line(2, -7, 7, -2); break;
    case 'shield':
      c.beginPath(); c.moveTo(0, -9); c.lineTo(8, -5); c.lineTo(7, 4); c.lineTo(0, 9); c.lineTo(-7, 4); c.lineTo(-8, -5); c.closePath(); c.stroke(); break;
    case 'gem':
      poly(0, -7, 7, -2, 5, 7, -5, 7, -7, -2); line(-7, -2, 7, -2); break;
    case 'eye':
      c.beginPath(); c.moveTo(-9, 0); c.quadraticCurveTo(0, -8, 9, 0); c.quadraticCurveTo(0, 8, -9, 0); c.stroke();
      c.beginPath(); c.arc(0, 0, 2.5, 0, Math.PI * 2); c.fill(); break;
    case 'star': poly(0, -9, 2.5, -3, 9, -3, 4, 1.5, 6, 8, 0, 4.5, -6, 8, -4, 1.5, -9, -3, -2.5, -3); break;
    case 'chevL': line(3, -7, -4, 0); line(3, 7, -4, 0); break;
    case 'chevR': line(-3, -7, 4, 0); line(-3, 7, 4, 0); break;
    case 'equip':  // 盾 + 剑
      c.beginPath(); c.moveTo(-3, -9); c.lineTo(4, -6); c.lineTo(3, 2); c.lineTo(-3, 7); c.lineTo(-9, 2); c.lineTo(-10, -6); c.closePath(); c.stroke();
      line(1, 5, 9, -3); break;
    case 'move':   // 方向键
      poly(0, -8, 3, -4, -3, -4); poly(0, 8, 3, 4, -3, 4); poly(-8, 0, -4, 3, -4, -3); poly(8, 0, 4, 3, 4, -3);
      c.strokeRect(-3, -3, 6, 6); break;
    case 'swordSketch': {  // V57：斜置普通长剑——剑尖朝右上 + 中脊 + 十字护手 + 剑柄 + 圆柄头
      c.rotate(Math.PI / 4);                                  // 整体旋转 45°，由竖直改为斜置（外层 save/restore 隔离）
      poly(0, -10, 2.4, -6, 2.4, 2, -2.4, 2, -2.4, -6);       // 剑身（含剑尖），实心剪影
      c.lineWidth = 1; c.strokeStyle = '#1a1220';
      line(0, -8.5, 0, 1.5);                                    // 剑身中脊压暗，增强立体
      c.strokeStyle = col; c.lineWidth = 2.2;
      line(-6.5, 2.6, 6.5, 2.6);                                // 十字护手
      line(-6.5, 2.6, -6.5, 4.4); line(6.5, 2.6, 6.5, 4.4);
      c.lineWidth = 2.4; line(0, 3.2, 0, 7.4);                // 剑柄
      c.lineWidth = 2; c.beginPath(); c.arc(0, 8.8, 1.4, 0, Math.PI * 2); c.stroke();  // 柄头圆球
      break;
    }
    case 'slash':  // 攻击 / 斩击
      c.beginPath(); c.arc(-2, 2, 10, -1.2, 0.5); c.stroke(); line(-6, 7, 7, -6); break;
    case 'door':
      c.strokeRect(-7, -9, 14, 18); c.fillRect(4, -1, 2, 2); break;
    default: c.beginPath(); c.arc(0, 0, 6, 0, Math.PI * 2); c.stroke();
  }
}
function pixelIconCanvas(id, col) {
  const key = id + '|' + col;
  let cv = _iconCache.get(key);
  if (cv) return cv;
  cv = document.createElement('canvas');
  cv.width = cv.height = ICON_RES;
  const c = cv.getContext('2d');
  c.imageSmoothingEnabled = false;
  c.save();
  c.translate(ICON_RES / 2, ICON_RES / 2);
  const k = ICON_RES / GLYPH_BOX; c.scale(k, k);
  drawGlyph(c, id, col);
  c.restore();
  // 硬边化：抹掉抗锯齿半透明边缘，只留纯色像素块
  const im = c.getImageData(0, 0, ICON_RES, ICON_RES), d = im.data;
  for (let i = 3; i < d.length; i += 4) d[i] = d[i] >= ICON_ALPHA ? 255 : 0;
  c.putImageData(im, 0, 0);
  _iconCache.set(key, cv);
  return cv;
}
function drawBtnIcon(id, cx, cy, s, col, enabled) {
  const weapon = /^w:([^:]+)$/.exec(id || '');
  if (weapon) {
    if (weaponIconReady()) drawWeaponIcon(weapon[1], cx - s * 1.05, cy - s * 1.05, s * 2.1);
    else drawBtnIcon('sword', cx, cy, s, col, enabled);
    return;
  }
  const off = pixelIconCanvas(id, col);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(off, cx - s, cy - s, s * 2, s * 2);
  ctx.restore();
}
// 交易商品 → 语义图标（经验=钱袋；武器=武器像素图；刻印=符文）
function goodIcon(g) {
  if (g === 'exp') return 'coin';
  // V52：武器用真实图集坐标（w{类}_{序}），否则 drawWeaponIcon 不匹配 → 商品卡图标空白
  if (WEAPONS[g]) return 'w:' + rewardAtlasId({ key: g });
  return 'seal';
}
// V50：交易商品右侧预览 —— 复用奖励房武器贴图的图集映射，让武器显示真实贴图
function tradeItemIcon(g, cx, cy, size) {
  ctx.save();
  ctx.globalAlpha = 0.18; ctx.fillStyle = WEAPONS[g] ? '#ffd08a' : (g === 'exp' ? '#ffd76e' : '#c9a0ff');
  ctx.beginPath(); ctx.arc(cx, cy + 2, size * 0.56, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  if (WEAPONS[g]) {
    if (weaponIconReady()) drawWeaponIcon(rewardAtlasId({ key: g }), cx - size / 2, cy - size / 2, size);
    else drawBtnIcon('sword', cx, cy, size * 0.45, '#ffd08a', true);
  } else if (g === 'exp') drawBtnIcon('coin', cx, cy, size * 0.45, '#ffd76e', true);
  else drawBtnIcon('seal', cx, cy, size * 0.45, '#c9a0ff', true);
  ctx.restore();
}
function tradeItemDetails(g) {
  const en = LANG === 'en';
  if (g === 'exp') return en ? ['Instant gain', '+60 EXP', 'Applied on pickup']
                             : ['即时获得', '+60 经验', '成交后立即生效'];
  if (WEAPONS[g]) {
    const w = WEAPONS[g];
    return en ? ['Weapon', 'DMG ' + w.dmg + ' · SPD ' + w.spd + ' · RNG ' + w.range, 'Equipped on purchase']
              : ['武器', '伤害 ' + w.dmg + ' · 攻速 ' + w.spd + ' · 范围 ' + w.range, '成交后自动装备'];
  }
  const s = SEAL_BY_ID[g] || {};
  return en ? ['Seal · Passive', s.descEn || s.desc || '', 'Per stack: ' + (s.perEn || s.per || '')]
            : ['刻印 · 被动', s.desc || '', '每层：' + (s.per || '')];
}
function selPreview() {
  const sh = G.shop, sel = G.trade ? G.trade.sel : -1;
  const g = sel >= 0 && sh && sh.goods ? sh.goods[sel] : null;
  if (!g) return null;
  return { g, name: tradeLabel(g), details: tradeItemDetails(g) };
}
function sideOptIcon(side, i) {
  if (side === 'forge') return i === 0 ? 'sword' : 'shield';
  if (side === 'oil') return i === 0 ? 'lamp' : 'eye';
  if (side === 'roster') return i === 0 ? 'shield' : 'seal';
  return i === 0 ? 'sword' : 'shield';
}

function drawButton(r, icon, color = '#ffd08a', enabled = true, small = false, video = false) {
  if (G._collectRects) { G._rects.push({ x: r.x, y: r.y, w: r.w, h: r.h, t: 'btn', label: icon }); return; }
  // V24：hover 连续插值（亮度 + 极轻微放大），整枚按钮（含图标）同组变换
  const hk = btnKey(r), hv = enabled ? btnHover(hk) : 0, pv = enabled ? (G.ui.press[hk] || 0) : 0;
  G.ui.hoverTarget[hk] = (enabled && G.ptr && inRect(r, G.ptr)) ? 1 : 0;
  if (enabled) G.ui.btnHits.push({ key: hk, r });
  ctx.save();
  // V62：hover 放大 + 按下回弹（easeOutBack），整枚按钮含图标同一变换
  const s = 1 + hv * 0.02 - pv * 0.09 * easeOutBack(pv);
  if (Math.abs(s - 1) > 0.002) { ctx.translate(r.x + r.w / 2, r.y + r.h / 2); ctx.scale(s, s); ctx.translate(-(r.x + r.w / 2), -(r.y + r.h / 2)); }
  glass(r.x, r.y, r.w, r.h, 'button', {
    alpha: (enabled ? 0.52 : 0.34) + (enabled ? hv * 0.16 : 0), tint: enabled ? [26, 18, 34] : [14, 11, 20],
  });
  ctx.fillStyle = enabled ? color : '#5a4a62'; ctx.globalAlpha = (enabled ? 0.55 : 0.30) + hv * 0.18;
  roundRect(r.x + 5, r.y + 2, r.w - 10, 2, 1); ctx.fill(); ctx.globalAlpha = 1;
  const icol = enabled ? (hv > 0.5 ? '#fff6e2' : '#ffe6c0') : '#7d7088';
  drawBtnIcon(icon, r.x + r.w / 2, r.y + r.h / 2, small ? 9.5 : 12, icol, enabled);
  ctx.restore();
}
// V81：文本按钮（设置项专用）——图标 + 标签横排；审计模式登记与 drawButton 同构
function drawTextButton(r, text, icon, color = '#ffd08a', enabled = true) {
  if (G._collectRects) { G._rects.push({ x: r.x, y: r.y, w: r.w, h: r.h, t: 'btn', label: icon }); return; }
  const hk = btnKey(r), hv = enabled ? btnHover(hk) : 0, pv = enabled ? (G.ui.press[hk] || 0) : 0;
  G.ui.hoverTarget[hk] = (enabled && G.ptr && inRect(r, G.ptr)) ? 1 : 0;
  if (enabled) G.ui.btnHits.push({ key: hk, r });
  ctx.save();
  const s = 1 + hv * 0.02 - pv * 0.09 * easeOutBack(pv);
  if (Math.abs(s - 1) > 0.002) { ctx.translate(r.x + r.w / 2, r.y + r.h / 2); ctx.scale(s, s); ctx.translate(-(r.x + r.w / 2), -(r.y + r.h / 2)); }
  glass(r.x, r.y, r.w, r.h, 'button', {
    alpha: (enabled ? 0.52 : 0.34) + (enabled ? hv * 0.16 : 0), tint: enabled ? [26, 18, 34] : [14, 11, 20],
  });
  ctx.fillStyle = enabled ? color : '#5a4a62'; ctx.globalAlpha = (enabled ? 0.55 : 0.30) + hv * 0.18;
  roundRect(r.x + 5, r.y + 2, r.w - 10, 2, 1); ctx.fill(); ctx.globalAlpha = 1;
  const icol = enabled ? (hv > 0.5 ? '#fff6e2' : '#ffe6c0') : '#7d7088';
  drawBtnIcon(icon, r.x + 20, r.y + r.h / 2, 8, icol, enabled);
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  fitFont(text, r.w - 42, 10, 7.5);   // V81：窄按钮自动缩字（小屏不截断）
  ctx.fillStyle = icol;
  ctx.fillText(text, r.x + 34, r.y + r.h / 2 + 1);
  ctx.textBaseline = 'alphabetic';
  ctx.restore();
}

// HUD：顶部主线目标 + 玩家状态；底部滑动 / 技能栏 / 右侧两按钮
function drawHUD() {
  const p = G.player; if (!p) return;
  ctx.textAlign = 'left';
  // V65：左右 HUD 面板进一步提透（低于 hud 层默认值），底层场景更清晰可见
  // V68：按重要性重排——HP(生存核心)为第一层级、角色名次之、武器/等级为辅助信息。
  glass(10, 8, 226, 58, 'hud', { alpha: 0.26, dim: 0.16 });
  ctx.fillStyle = '#a897ad'; ctx.font = '10px ' + FONT; ctx.fillText(tr('hero'), 20, 22);
  const hpShown = G.ui.hpShown === null ? p.hp : G.ui.hpShown;   // V18：扣血连续过渡
  ctx.fillStyle = '#ffd8c4'; ctx.font = 'bold 13px ' + FONT;
  ctx.fillText('HP ' + Math.ceil(hpShown) + '/' + p.maxHp + (p.shield > 0 ? '  ' + tr('shield') + ' ' + Math.ceil(p.shield) : ''), 20, 38);
  ctx.textAlign = 'right'; ctx.fillStyle = '#c8b8d0'; ctx.font = '9px ' + FONT;
  const eqId = equippedWeapon(), eqName = eqId && WEP_BY_ID[eqId];   // V43：取一次，避免重复查表
  ctx.fillText(eqName ? tr('weapon', T(eqName[0])) : tr('weapon', tr('fist')), 224, 38);
  ctx.textAlign = 'left';
  drawBar(20, 42, 194, 7, clamp(hpShown / p.maxHp, 0, 1), '#e8544f');
  ctx.fillStyle = '#9fd8b0'; ctx.font = '9px ' + FONT;
  ctx.fillText(tr('level', G.level) + '  ' + tr('exp') + ' ' + G.exp + '/' + G.expNext, 20, 59);
  drawBar(20, 62, 194, 3, G.exp / G.expNext, '#9fd8b0', '#2a2030');
  // 护符裂纹（绝对防御冷却中）
  if (p.cooldowns.superGuard > 0 || G.amuletCrack > 0) {
    ctx.save(); ctx.strokeStyle = 'rgba(255,190,110,.75)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(224, 14); ctx.lineTo(219, 24); ctx.lineTo(226, 30); ctx.stroke(); ctx.restore();
  }

  // 顶部右：主线目标常驻（右侧收窄至 x=570，为右上角齿轮让出独立空间，互不重叠）
  glass(398, 8, 172, 58, 'hud', { alpha: 0.26, dim: 0.16 });
  ctx.textAlign = 'right'; ctx.fillStyle = '#ffd76e'; ctx.font = 'bold 12px ' + FONT;
  ctx.fillText(tr('goal', G.wicks), 562, 24);
  ctx.fillStyle = '#b9a8c0'; ctx.font = '9px ' + FONT; ctx.fillText(tr('goalSub'), 562, 38);
  ctx.fillStyle = '#e8d6b0'; ctx.font = 'bold 10px ' + FONT;
  ctx.fillText(tr('floorLabel', G.floor) + ' · ' + tr('roomLabel', G.roomIdx, G.roomBudget), 562, 52);
  ctx.fillStyle = '#8f7f96'; ctx.font = '9px ' + FONT;
  ctx.fillText(tr('rewardedLeft', BAL.REWARD_MAX - G.rewardedUsed), 562, 63);


  // 左侧滑动摇杆
  glass(MOVE_ZONE.x, MOVE_ZONE.y, MOVE_ZONE.w, MOVE_ZONE.h, 'hud', { alpha: 0.32, blur: 5, r: 14 });
  const jx = 74, jy = 318;
  ctx.fillStyle = 'rgba(255,255,255,.09)'; ctx.beginPath(); ctx.arc(jx, jy, 23, 0, Math.PI * 2); ctx.fill();
  const knobX = jx + (slide.active ? clamp(slide.dx, -18, 18) : 0);
  ctx.fillStyle = slide.active ? '#ffd08a' : '#9c8ba8'; ctx.beginPath(); ctx.arc(knobX, jy, 10, 0, Math.PI * 2); ctx.fill();
  // V48：左下摇杆区同样去掉文字说明，仅保留方向图标
  drawBtnIcon('move', jx, 344, 6, '#c8b8d0', true);

  // 技能栏：三技能一栏 + 分组分隔符
  glass(SKILL_BAR.x, SKILL_BAR.y, SKILL_BAR.w, SKILL_BAR.h, 'hud', { alpha: 0.46, blur: 7, r: 12 });
  ctx.textAlign = 'left'; ctx.fillStyle = '#8f7f96'; ctx.font = '9px ' + FONT;
  ctx.fillText(tr('skill'), SKILL_BAR.x + 4, SKILL_BAR.y - 4);
  ctx.fillText(tr('defense'), SKILL_BAR.x + 4 + 3 * 64.4, SKILL_BAR.y - 4);
  for (const s of SLOTS) {
    const a = ACTION_BY_ID[s.id];
    const total = s.id === 'superGuard' ? absCd(p) : s.id === 'attack' ? attackCd(p) : a.cd * p.cdScale;
    const cd = p.cooldowns[s.id];
    if (G._collectRects) G._rects.push({ x: s.x, y: s.y, w: s.w, h: s.h, t: 'slot', label: s.id });
    // V48：技能格也从「图标 + 键位 + 名称」改为纯图标；仅冷却剩余秒数作为状态保留
    drawSlotIcon(a, s.x + s.w / 2, s.y + 26);
    if (cd > 0) {
      const f = clamp(cd / total, 0, 1);
      ctx.fillStyle = 'rgba(6,4,10,.72)'; ctx.fillRect(s.x + 1, s.y + 1, s.w - 2, (s.h - 2) * f);
      ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.font = 'bold 14px ' + FONT;
      ctx.fillText(cd.toFixed(1), s.x + s.w / 2, s.y + 42);
    }
    const sepX = s.x + s.w;
    if (sepX < SKILL_BAR.x + SKILL_BAR.w - 2) {
      ctx.fillStyle = s.groupEnd ? 'rgba(255,208,138,.60)' : 'rgba(255,255,255,.15)';
      ctx.fillRect(sepX - 0.5, s.y + 6, s.groupEnd ? 2 : 1, s.h - 12);
      if (s.groupEnd) ctx.fillRect(sepX + 2.5, s.y + 6, 1, s.h - 12);
    }
  }
  drawRoundButton(ATTACK_BTN, '#ffa552', 'swordSketch');
  drawRoundButton(JUMP_BTN, '#7fd8e8', 'jumpMan');
}

// ── 面板与卡片 ──
function drawPanel(x, y, w, h, title, sub, icon) {
  glassScrim(0.80);
  glass(x, y, w, h, 'panel');
  const hg = cachedGrad('panelHg|' + x + '|' + y + '|' + w, () => {
    const q = ctx.createLinearGradient(x, y, x + w, y);
    q.addColorStop(0, 'rgba(255,208,138,0)');
    q.addColorStop(0.5, 'rgba(255,208,138,.34)');
    q.addColorStop(1, 'rgba(255,208,138,0)');
    return q;
  });
  ctx.fillStyle = hg; ctx.fillRect(x + 12, y + 1, w - 24, 2);
  // V68：标题区按「图标 → 标题 → 副标题」的重要性层级排布。
  //      语义图标置于标题左侧、与标题垂直居中，延续卡片/按钮的像素图标语言；
  //      "图标+标题"作为整体重新居中，避免图标挤占标题中心。
  ctx.textAlign = 'center';
  if (title) {
    ctx.font = 'bold 19px ' + FONT;
    const tw = ctx.measureText(title).width;
    const ig = 11, iw = 18;                       // 图标绘制尺寸与标题间距
    const iconCx = icon ? W / 2 - tw / 2 - ig : 0;
    if (icon) drawBtnIcon(icon, iconCx, y + 25, 9, '#ffd08a', true);
    ctx.fillStyle = '#ffd08a';
    ctx.fillText(title, icon ? iconCx + ig + tw / 2 : W / 2, y + 30);
  }
  if (sub) { ctx.fillStyle = '#9b8aa8'; ctx.font = '10px ' + FONT; ctx.fillText(sub, W / 2, y + 48); }
}
// V53：结算卡片语义图标——天赋/刻印按 id 关键词映射到统一图标词汇表，
//      让「3 选 1」卡片一眼可辨类别（攻击/防御/技能/位移/灯），不再只有数字圆圈。
function talentIcon(t) {
  const id = (t && t.id) || '';
  if (/block|shield|guard|ward|riposte|abs|cdchain|defen|barrier|undying|eternal|counter|dawn|iron|charge|reflect|firstward|secondward|wall|care/i.test(id)) return 'shield';
  if (/echo|cast|skill|rune|frost|corrupt|spark|silence|thought|rotate/i.test(id)) return 'star';
  if (/blade|sword|slash|combo|crit|backstab|dive|swarm|reap|rust|armor|chain|kill|sacrifice|glutton/i.test(id)) return 'swordSketch';
  if (/jump|dash|climb|air|fall|feather|float|double|stomp|peril|tombdrop|starfall/i.test(id)) return 'jumpMan';
  if (/lamp|ember|heal|warm|life|floor|vault|feast|climber/i.test(id)) return 'lamp';
  if (/market|reroll|curse|peek|map|guide|reveal/i.test(id)) return 'eye';
  return 'star';
}
function sealIcon(s) {
  return ({ spark: 'lamp', frost: 'gem', shield: 'shield', ember: 'lamp',
            shard: 'star', edge: 'swordSketch', lamp: 'lamp', guide: 'eye' })[(s && s.id) || ''] || 'seal';
}
function drawCardBase(c, i, color, title, lines, tag, icon) {
  glass(c.x, c.y, c.w, c.h, 'card');
  ctx.fillStyle = color; ctx.globalAlpha = 0.55;
  roundRect(c.x + 8, c.y + 2, c.w - 16, 3, 1.5); ctx.fill(); ctx.globalAlpha = 1;
  // 语义图标圆底（V53：数字圆圈 → 类别图标）
  ctx.fillStyle = color; ctx.globalAlpha = 0.55;
  ctx.beginPath(); ctx.arc(c.x + 65, c.y + 34, 18, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
  if (icon) drawBtnIcon(icon, c.x + 65, c.y + 34, 11, '#1a1220', true);
  else { ctx.fillStyle = '#1a1220'; ctx.font = 'bold 17px ' + FONT; ctx.textAlign = 'center'; ctx.fillText(String(i + 1), c.x + 65, c.y + 41); }
  // 序号小角标：保留键盘 1/2/3 的选择提示（V53 由大圆圈缩小至左上角）
  ctx.fillStyle = color; ctx.globalAlpha = 0.92;
  ctx.beginPath(); ctx.arc(c.x + 18, c.y + 18, 7.5, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
  ctx.fillStyle = '#1a1220'; ctx.font = 'bold 10px ' + FONT; ctx.textAlign = 'center';
  ctx.fillText(String(i + 1), c.x + 18, c.y + 21.5);
  ctx.fillStyle = '#ffe0b0'; ctx.font = 'bold 13px ' + FONT;
  ctx.fillText(title, c.x + 65, c.y + 72);
  ctx.fillStyle = '#d6c8dc'; ctx.font = '10px ' + FONT; ctx.textAlign = 'left';
  let yy = c.y + 90;
  for (const ln of lines) yy = wrapText(ln, c.x + 10, yy, c.w - 20, 14);
  if (tag) { ctx.textAlign = 'center'; ctx.fillStyle = '#a998ae'; ctx.font = '10px ' + FONT; ctx.fillText(tag, c.x + 65, c.y + 146); }
}

const DOOR_LABEL = {
  battle: 'doorBattle', elite: 'doorElite', boss: 'doorBoss', reward: 'doorReward',
  shop: 'doorShop', story_forge: 'doorStory', story_oil: 'doorStory', story_roster: 'doorStory',
  safe: 'doorSafe', trap: 'doorTrap', end: 'doorEnd',
};
const DOOR_COLOR = {
  battle: '#c8705a', elite: '#d8654a', boss: '#d9963c', reward: '#8fbf78',
  shop: '#c9a86a', story_forge: '#d08a4a', story_oil: '#a888c0', story_roster: '#8ba8c8',
  safe: '#7fb894', trap: '#9aa878', end: '#e0b862',
};
// ── 通道房间（hub）：进入楼层后直接加载，可走动选门、随时退出 ──
function enterHub(instant = false) {
  syncRoomToDoor(); saveFloorState();   // V80：每次回通道都固化当前层，进度不靠切层时才写
  saveRunState();                       // V81：回通道即写 localStorage（切层 / 离房后自动落盘）
  G.scene = 'hub'; G.hubSel = -1; G.hubTargetX = null;
  G.platforms = [];                             // 通道走廊保持干净，不压住通道门
  const p = G.player;
  if (p) {
    p.x = HUB_STAND_X; p.y = GROUND_Y; p.vy = 0; p.onGround = true; p.fallFrom = GROUND_Y;
    p.coyote = 0.1; p.jumped = false; p.facing = 1;
    p.guardTime = 0; p.superTime = 0; p.hitFlash = 0; p.squash = 0; p.knockX = 0;
  }
  G.enemies.length = 0; G.projectiles.length = 0; G.pickups.length = 0;
  G.effects.length = 0; G.particles.length = 0; G.texts.length = 0;
  G.chest = null; G.expDrops.length = 0; G.merchant = null; G.trade.open = false; G.trade.hover = -1;
  G.spawnQueue.length = 0; G.waveClearTimer = -1;
  // V32：从房间回到选门画面，主角从最左侧通道走回标准位（QA 钩子传 instant 跳过）
  if (p && !instant) {
    startWalk([{ x0: HUB_ENTER_X, x1: HUB_STAND_X, dur: 0.48, face: 1,
                 alpha0: 0, alpha1: 1, zoom0: 0.4, zoom1: 1 }]);
  }
  showToast(tr('hubTitle', G.floor), 1.6, ['hubTitle', G.floor]);
}
function exitHub() {
  syncRoomToDoor(); saveFloorState();   // V80：回层图前再存一次，保证选层时数据最新
  Poki.stop();                                  // 回到层图（菜单）→ 保持 SDK 线性顺序
  G.scene = 'select'; G.selectHover = -1; G.hubSel = -1; G.hubTargetX = null;
  held.left = held.right = false;
  slide.left = slide.right = slide.active = false; slide.dx = 0;
  showToast(tr('hubExitHint'), 1.2);
}
function abandonRoom() {
  // 进入房间后允许退出：退回通道，本房间不计入额度，可改选别的通道
  if (G.room && G.room.type === 'boss') G.floorBossDone = false;
  // V80：先固化房间状态，再撤销该门「已计入额度」标记；已通关房间不回退额度
  syncRoomToDoor();
  const ad = G.doors[G.room ? G.room.doorIdx : -1];
  if (ad) ad.counted = false;
  if (G.room) G.room.counted = false;   // 与门保持一致，enterHub 再次固化时不会写回 true
  if (G.room && !G.room.wasDone) G.roomIdx = Math.max(0, G.roomIdx - 1);
  G.enemies.length = 0; G.projectiles.length = 0; G.pickups.length = 0;
  G.effects.length = 0; G.particles.length = 0; G.texts.length = 0;
  G.chest = null; G.expDrops.length = 0; G.merchant = null; G.trade.open = false; G.trade.hover = -1;
  G.spawnQueue.length = 0; G.waveClearTimer = -1;
  G.story = null; G.room = null; G.hubTargetX = null;
  enterHub();   // V39：本层门固定，放弃的房间所对应的门也揭晓其名字
  // ⑨ 首次放弃房间：用岛气泡讲清「左通道退出不计额度」，之后再走原生短提示
  if (!islandLayer || !islandLayer.hint('leftGate')) showToast(tr('roomQuitHint'), 1.4);
}
function updateHub(dt) {
  // V8：通道之间主角固定站位、无法移动；只用数字键 1/2/3 或点击门选择通道。
  const p = G.player; if (!p) return;
  p.x = HUB_STAND_X; p.y = GROUND_Y; p.vy = 0; p.onGround = true; p.facing = 1;
  held.left = held.right = false;
  slide.left = slide.right = slide.active = false; slide.dx = 0;
  G.hubTargetX = null;
  p.bob += dt; p.squash = Math.max(0, p.squash - dt * 2.4);
  // 待机计时由 updateVisual 统一维护（静止满 3 秒播放精灵图待机动效）
  // hubSel 只用于鼠标悬停高亮，见 pointermove
}
function hubGateAt(p) {
  for (let i = 0; i < G.doors.length; i++) {
    const g = HUB_GATES[i];
    if (p.x > g.x - 46 && p.x < g.x + 46 && p.y > g.y - 116 && p.y < g.y + 30) return i;
  }
  const e = HUB_EXIT_GATE;
  if (p.x > e.x - 46 && p.x < e.x + 46 && p.y > e.y - 116 && p.y < e.y + 30) return -2;
  return -1;
}
function handleHubClick(p) {
  // 只认门：点击通道门或右下退出门；不再支持点地面行走 / 摇杆
  const hit = hubGateAt(p);
  if (hit === -2) { exitHub(); return; }
  if (hit >= 0) { enterRoomAnimated(hit); return; }
}
function drawHubGate(cx, cy, color, open, label, num, hot, isExit) {
  ctx.save();
  const dx = cx - 22, dw = 44, dy = cy - 58;        // 门洞：宽 44、高 58
  // ① 地面投影 + 门后微光（暖橙，退出门偏冷）
  ctx.fillStyle = 'rgba(0,0,0,.50)'; ctx.fillRect(dx - 16, cy - 2, dw + 32, 6);
  // V55：选关门微光大幅减弱——去掉呼吸起伏，只留极淡静态底色
  const a = hot ? 0.11 : 0.05;
  const glowCol = isExit ? '120,170,210' : '255,172,84';
  // V24：门后微光预渲染成离屏图（暖/冷各一张），呼吸只调 globalAlpha，省掉每帧径向渐变对象
  const ge = gradientPlate('gateGlow|' + glowCol, 124, 96, (c) => {
    const g = c.createRadialGradient(62, 30, 3, 62, 30, 62);
    g.addColorStop(0, 'rgba(' + glowCol + ',1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(0, 0, 124, 96);
  });
  ctx.globalAlpha = a; blitPlate(ge, cx - 62, cy - 92, 124, 96); ctx.globalAlpha = 1;
  // ② 门洞：主体 + 阶梯拱顶（硬边像素风，不用平滑弧）
  ctx.fillStyle = '#0b0810';
  ctx.fillRect(dx, dy, dw, cy - dy);
  ctx.fillRect(dx + 6, dy - 8, dw - 12, 8);
  ctx.fillRect(dx + 14, dy - 14, dw - 28, 6);
  // V24：门洞线性渐变按 hot 两档缓存（坐标跨帧恒定）
  const dg = cachedGrad('gateDg|' + (hot ? 1 : 0) + '|' + cy, () => {
    const q = ctx.createLinearGradient(0, dy - 14, 0, cy);
    q.addColorStop(0, 'rgba(255,176,88,' + (hot ? 0.32 : 0.16) + ')');
    q.addColorStop(1, 'rgba(0,0,0,0)');
    return q;
  });
  ctx.fillStyle = dg; ctx.fillRect(dx, dy - 14, dw, cy - dy + 14);
  // ③ 铁栅栏（V38：正在进入的门按 gateEnter.open 向上升起，露出可走入的门洞）
  let gateOpen = 0;
  if (G.gateEnter && !isExit) {
    const gi = HUB_GATES[G.gateEnter.idx];
    if (gi && Math.abs(gi.x - cx) < 1) gateOpen = clamp(G.gateEnter.open, 0, 1);
  }
  const lift = gateOpen * (cy - dy + 28);   // 栅栏整体上移量
  ctx.save();
  ctx.beginPath(); ctx.rect(dx, dy - 30, dw, cy - dy + 30); ctx.clip();  // 栅栏只在门洞内可见
  ctx.translate(0, -lift);
  ctx.strokeStyle = 'rgba(48,40,56,.95)'; ctx.lineWidth = 3;
  for (let i = 1; i <= 3; i++) {
    const gx = dx + dw * i / 4;
    ctx.beginPath(); ctx.moveTo(gx, dy - 2); ctx.lineTo(gx, cy); ctx.stroke();
  }
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(dx, dy + 22); ctx.lineTo(dx + dw, dy + 22); ctx.stroke();
  ctx.restore();
  // 门洞深处随栅栏升起变暗（吞没感）
  if (gateOpen > 0) {
    ctx.fillStyle = 'rgba(4,3,8,' + (gateOpen * 0.55) + ')';
    ctx.fillRect(dx, dy, dw, cy - dy);
  }
  // ④ 石砌门框：两侧石柱 + 顶梁 + 砖缝
  ctx.fillStyle = '#5a5e70';
  ctx.fillRect(dx - 10, dy - 20, 10, cy - dy + 20);
  ctx.fillRect(dx + dw, dy - 20, 10, cy - dy + 20);
  ctx.fillRect(dx - 10, dy - 28, dw + 20, 12);
  ctx.strokeStyle = 'rgba(16,12,22,.8)'; ctx.lineWidth = 1;
  for (let yy = dy - 8; yy < cy; yy += 12) {
    ctx.beginPath(); ctx.moveTo(dx - 10, yy); ctx.lineTo(dx, yy); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(dx + dw, yy + 6); ctx.lineTo(dx + dw + 10, yy + 6); ctx.stroke();
  }
  for (let xx = dx + 2; xx < dx + dw + 10; xx += 15) {
    ctx.beginPath(); ctx.moveTo(xx, dy - 28); ctx.lineTo(xx, dy - 16); ctx.stroke();
  }
  ctx.fillStyle = hot ? 'rgba(255,224,164,.75)' : 'rgba(186,178,158,.5)';
  ctx.fillRect(dx - 10, dy - 28, dw + 20, 2);
  ctx.fillRect(dx - 10, dy - 28, 2, cy - dy + 28);
  // ⑤ 两侧火把
  // V24：火把光晕预渲染成一张离屏图（半径 22 恒定），hot 两档只调 globalAlpha
  const te = gradientPlate('gateTorch', 44, 44, (c) => {
    const g = c.createRadialGradient(22, 22, 1, 22, 22, 22);
    g.addColorStop(0, 'rgba(255,180,80,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(0, 0, 44, 44);
  });
  for (const sx of [dx - 16, dx + dw + 16]) {
    ctx.fillStyle = '#3a2c22'; ctx.fillRect(sx - 2, dy + 2, 4, 16);
    const fl = 9 + Math.sin(G.time * 9 + sx) * 2;
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = hot ? 0.42 : 0.24;
    blitPlate(te, sx - 22, dy - 28, 44, 44);
    ctx.restore();
    ctx.fillStyle = hot ? '#ffd886' : '#e8a852';
    ctx.fillRect(sx - 4, dy - 4 - fl, 8, fl);
    ctx.fillStyle = '#fff0b8'; ctx.fillRect(sx - 1.5, dy - 4 - fl * 0.6, 3, fl * 0.55);
  }
  // ⑥ 门槛：亮石 + 类型色细条（不再整门着色）
  ctx.fillStyle = '#8c867a'; ctx.fillRect(dx - 14, cy - 4, dw + 28, 4);
  ctx.fillStyle = color; ctx.globalAlpha = hot ? 0.9 : 0.5;
  ctx.fillRect(dx, cy - 4, dw, 2); ctx.globalAlpha = 1;
  // ⑦ 门楣木牌：编号 + 类型
  // V32：五道门间距 96px，木牌收窄避免相邻重叠
  const pw = isExit ? 96 : 84, px = cx - pw / 2, py = cy - 110;
  worldPlate(px, py, pw, 22, (isExit ? '← ' : num + ' · ') + label, { hot: hot });
  ctx.restore();
}
function drawHub() {
  // 顶部：左层数 / 中语言按钮（render 统一绘制）/ 右目标与退出说明
  ctx.textAlign = 'left';
  glass(10, 8, 226, 52, 'hud');
  ctx.fillStyle = '#ffd08a'; ctx.font = 'bold 13px ' + FONT;
  ctx.fillText(tr('hubTitle', G.floor), 20, 28);
  ctx.fillStyle = '#c8b8d0'; ctx.font = '10px ' + FONT;
  ctx.fillText(tr('roomLabel', G.roomIdx, G.roomBudget) + ' · ' + tr('goalTop', G.wicks), 20, 48);
  ctx.textAlign = 'right';
  // 右侧收窄至 x=570，为右上角齿轮让出独立空间，互不重叠
  glass(398, 8, 172, 52, 'hud');
  ctx.fillStyle = '#ffe6b0'; ctx.font = 'bold 12px ' + FONT;
  ctx.fillText(tr('goal', G.wicks), 562, 28);
  ctx.fillStyle = '#9b8aa8'; ctx.font = '10px ' + FONT;
  ctx.fillText(tr('hubExitHint'), 562, 48);

  for (let i = 0; i < G.doors.length; i++) {
    const g = HUB_GATES[i], d = G.doors[i] || {};
    // V39：进入过的门退出后木牌揭晓真实房间名 + 类型色；未进入的仍「未知」
    const seen = !!d.visited;
    const cleared = seen && !!d.done;   // V80：已通关房间标勾并转绿，回低层一眼可辨
    const label = seen ? (cleared ? '✓ ' : '') + tr(DOOR_LABEL[d.type] || 'doorUnknown') : tr('doorUnknown');
    const color = cleared ? '#8fd8a0' : seen ? (DOOR_COLOR[d.type] || '#b9a48a') : '#b9a48a';
    drawHubGate(g.x, g.y, color, true, label, i + 1, G.hubSel === i, false);
  }
  const e = HUB_EXIT_GATE;
  drawHubGate(e.x, e.y, '#7fa8c8', true, tr('hubExit'), 0, false, true);

  // V8：不可移动；数字键 1/2/3 或点击门选择通道；合规清单 A：按输入设备自适应提示
  const tip = tr(IS_TOUCH ? 'hubTouchHint' : 'hubKeyHint');
  ctx.font = 'bold 11px ' + FONT;
  const tw = Math.min(500, ctx.measureText(tip).width + 26);
  glass(320 - tw / 2, 324, tw, 22, 'pill', { alpha: 0.48, blur: 6, r: 10 });
  ctx.textAlign = 'center'; ctx.fillStyle = '#ffe6b0';
  ctx.fillText(tip, 320, 339);
  // 门下数字键徽标：世界内层（阴暗地牢石牌），提示可按对应数字键
  for (let i = 0; i < G.doors.length; i++) {
    worldPlate(HUB_GATES[i].x - 13, GROUND_Y + 4, 26, 18, String(i + 1), { hot: G.hubSel === i });
  }
}
function drawSettle() {
  const talent = G.offerPhase === 'talent';
  drawPanel(50, 52, 540, 276,
    talent ? tr('settleTitle', G.floor) : tr('sealTitle'),
    talent ? tr('settleSub') : tr('sealSub'), talent ? 'star' : 'seal');
  // V18：状态可能尚未就绪（跨局 / 快速切换），统一兜底，避免 null 解引用中断整帧渲染
  const p = G.player || {}, seals = p.seals || {}, bag = p.sealBag || [];
  const boughtList = G.talentBought || [];
  const list = (talent ? G.talentOffers : G.sealOffers) || [];
  list.forEach((o, i) => {
    const c = CARDS[i]; if (!c || !o) return;
    // V24：三张卡片逐项错峰入场（底板 + 文字 + 价格同组变换，审计模式跳过过渡）
    withEnter(listEnter(i, UIA.STAGGER * 2, 0.07), () => {
      if (talent) {
        const price = Math.round((BAL.PRICES[o.tier] || 0) * G.talentPriceMul);
        const bought = boughtList.includes(i);
        const can = G.exp >= price && !bought;
        drawCardBase(c, i, bought ? '#5a4a62' : (['#8fd8a0', '#8ad4ff', '#ffd76e'][o.tier] || '#8fd8a0'),
          T(o), [T(o, 'desc')], bought ? tr('bought') : (can ? tr('price', price) : tr('cannotBuy') + ' · ' + tr('lockBtn')),
          talentIcon(o));
        if (!can && !bought) { ctx.fillStyle = 'rgba(10,7,14,.45)'; roundRect(c.x + 1, c.y + 1, c.w - 2, c.h - 2, 8); ctx.fill(); }
      } else {
        const lv = seals[o.id] || 0;
        drawCardBase(c, i, '#c9a0ff', T(o), [T(o, 'desc'), LANG === 'en' ? o.perEn : o.per],
          lv ? tr('sealLv', lv) + ' → ' + tr('sealLv', Math.min(3, lv + 1)) : tr('sealLv', 1),
          sealIcon(o));
      }
    });
  });
  ctx.textAlign = 'center'; ctx.fillStyle = '#9b8aa8'; ctx.font = '10px ' + FONT;
  ctx.fillText(tr('sealBag', bag.map(id => T(SEAL_BY_ID[id] || { name: id })).join(' · ') || '—'), W / 2, 272);
  ctx.fillText(tr('lockLeft', BAL.LOCK_MAX - G.talentLocks), W / 2, 286);
  drawButton(BTN_LEAVE, talent ? 'seal' : (G.floor >= BAL.MAX_FLOOR ? 'lamp' : 'up'), '#ffd08a');
}
function drawRoomPanel() {
  const t = G.room ? G.room.type : 'reward';
  if (t.startsWith('story_')) { drawSideRoom(); return; }
  if (t === 'reward') {
    const rr = G.rewardRoom || { exp: 0 };   // V18 状态兜底
    drawPanel(50, 52, 540, 276, tr('rewardTitle'), tr('rewardSub'), 'gift');
    ctx.textAlign = 'center'; ctx.fillStyle = '#ffe0b0'; ctx.font = 'bold 20px ' + FONT;
    ctx.fillText('+' + rr.exp + ' ' + tr('exp'), W / 2, 150);
    ctx.fillStyle = '#9b8aa8'; ctx.font = '11px ' + FONT;
    ctx.fillText(tr('takeDouble') + ' → ' + '+' + rr.exp * 2 + ' ' + tr('exp'), W / 2, 178);
    drawButton(BTN_SIDE[0], 'gift', '#9fe08a', !(G.room && G.room.taken));
    drawButton(BTN_REWARD, 'videoX2', '#ffd76e', G.rewardedUsed < BAL.REWARD_MAX, true, true);
    drawButton(BTN_LEAVE, 'exit', '#8ad4ff');
    return;
  }
  if (t === 'shop') {
    const sh = G.shop || { need: { kind: 'exp', n: 0 }, goods: [], sold: -1 };  // V18 状态兜底
    drawPanel(50, 52, 540, 276, tr('shopTitle'), tr('shopSub'), 'coin');
    const n = sh.need;
    ctx.textAlign = 'left'; ctx.fillStyle = '#ffd08a'; ctx.font = 'bold 12px ' + FONT;
    ctx.fillText(tr('need') + '：' + (n.kind === 'exp' ? n.n + ' ' + tr('exp') : matName(n.kind) + ' ×' + n.n), 78, 116);
    ctx.fillStyle = '#c8b8d0'; ctx.font = '10px ' + FONT;
    ctx.fillText(tr('goods') + '：', 78, 136);
    (sh.goods || []).forEach((g, i) => {
      const b = BTN_ROW[i]; if (!b) return;
      const sold = (sh.bought || []).includes(i);
      drawButton(b, sold ? 'check' : goodIcon(g), sold ? '#5a4a62' : '#9fe08a', !sold, true);
    });
    drawButton(BTN_SHOP_REFRESH, 'videoRefresh', '#ffd76e', G.rewardedUsed < BAL.REWARD_MAX, true, true);
    drawButton(BTN_LEAVE, 'exit', '#8ad4ff');
    return;
  }
  // 安全房 / 其它
  drawPanel(50, 52, 540, 276, tr('doorSafe'), tr('storySub'), 'shield');
  ctx.textAlign = 'center'; ctx.fillStyle = '#e8d6b0'; ctx.font = '13px ' + FONT;
  ctx.fillText('+' + Math.round((G.player ? G.player.maxHp : 0) * 0.15) + ' HP', W / 2, 170);
  drawButton(BTN_LEAVE, 'exit', '#9fe08a');
}
function matName(k) {
  return LANG === 'en'
    ? ({ iron: 'Iron', ash: 'Ash', blade: 'Shard', dust: 'Dust' })[k] || k
    : ({ iron: '铁皮', ash: '灯灰', blade: '碎刃', dust: '回响尘' })[k] || k;
}
function drawSideRoom() {
  // V18：支线房状态兜底，避免快速切场景时 s / lines 为空中断整帧渲染
  const s = SIDES[G.sideCur] || Object.values(SIDES)[0] ||
    { name: '', nameEn: '', lines: [], linesEn: [], opts: ['', ''], item: '', reveal: '', revealEn: '' };
  drawPanel(40, 46, 560, 288, T(s), null, 'eye');
  const lines = (LANG === 'en' ? s.linesEn : s.lines) || [];
  ctx.textAlign = 'center'; ctx.fillStyle = '#d8c8b0'; ctx.font = '12px ' + FONT;
  lines.forEach((l, i) => ctx.fillText(l, W / 2, 98 + i * 16));
  SIDE_DOTS.forEach((d, i) => {
    const bx = d.x - 55;
    ctx.fillStyle = '#6a5a72'; ctx.fillRect(bx, 150, 110, 12);
    ctx.fillStyle = '#fff2cc'; ctx.fillRect(bx, 150, 110, 2);
    const y = d.y + Math.sin(G.time * 4 + i) * 3;
    ctx.save(); ctx.shadowColor = '#ffe0a0'; ctx.shadowBlur = 10;
    ctx.fillStyle = G.sideDotHit[i] ? '#5a4a62' : '#ffd76e';
    ctx.beginPath(); ctx.arc(d.x, y, 6, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  });
  ctx.textAlign = 'center'; ctx.fillStyle = '#9b8aa8'; ctx.font = '10px ' + FONT;
  ctx.fillText(tr('collect') + ' · ' + tr('collectN', T(s, 'item'), G.sideItems[G.sideCur]), W / 2, 182);
  const ready = G.sideItems[G.sideCur] >= 3 && !G.sideDelivered;
  drawButton(BTN_SIDE_A, sideOptIcon(G.sideCur, 0), '#9fe08a', ready, true);
  drawButton(BTN_SIDE_B, sideOptIcon(G.sideCur, 1), '#9fe08a', ready, true);
  drawButton(BTN_SIDE_VIDEO, 'videoGift',
    '#ffd76e', ready && G.rewardedUsed < BAL.REWARD_MAX, true, true);
  ctx.textAlign = 'center'; ctx.font = '10px ' + FONT;
  if (G.sideDelivered) {
    ctx.fillStyle = '#9fe08a'; ctx.fillText(LANG === 'en' ? s.revealEn : s.reveal, W / 2, 288);
  } else if (!ready) {
    ctx.fillStyle = '#9b8aa8'; ctx.fillText(tr('deliverNeed', 3 - G.sideItems[G.sideCur]), W / 2, 288);
  }
  drawButton(BTN_LEAVE, 'exit', '#8ad4ff');
}

// ═══════════════════════════════════════════════════════════════
// V8 双层 UI 设计语言
//  L1 面向用户（玩家）：液态玻璃 —— HUD / 设置 / 图鉴 / 对话框 / 选层 / 结算。
//     glass() 半透明、模糊折射、暖光高光；softText() 柔和暗投影。
//  L2 面向游戏角色（世界内）：阴暗地牢风 —— 门牌、名牌、数字徽标、
//     伤害飘字、敌人血条、场景标识。石木铁质感、硬边、暖灯色，不用玻璃。
// ═══════════════════════════════════════════════════════════════
function worldPlate(x, y, w, h, label, opt = {}) {
  const U = UI_WORLD;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,.50)'; roundRect(x + 2, y + 3, w, h, 3); ctx.fill();
  // V24：木牌渐变仅由 y/h 决定（垂直渐变与 x 无关），跨木牌/跨帧缓存复用
  const g = cachedGrad('plate|' + y + '|' + h, () => {
    const q = ctx.createLinearGradient(0, y, 0, y + h);
    q.addColorStop(0, U.woodLit); q.addColorStop(0.48, U.wood); q.addColorStop(1, U.ink);
    return q;
  });
  roundRect(x, y, w, h, 3); ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = opt.hot ? U.lamp : U.iron; ctx.lineWidth = opt.hot ? 1.6 : 1.4;
  roundRect(x + 1, y + 1, w - 2, h - 2, 2); ctx.stroke();
  ctx.fillStyle = opt.hot ? 'rgba(255,200,120,.80)' : 'rgba(255,180,92,.38)';
  ctx.fillRect(x + 3, y + 2, w - 6, 1.5);
  ctx.fillStyle = U.stoneLit;
  for (const nx of [x + 5, x + w - 5]) {
    ctx.beginPath(); ctx.arc(nx, y + 5, 1.3, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(nx, y + h - 5, 1.3, 0, Math.PI * 2); ctx.fill();
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = opt.hot ? '#fff0d0' : U.text;
  ctx.font = (opt.big ? 'bold 15px ' : 'bold 11px ') + FONT;
  ctx.fillText(label, x + w / 2, y + h / 2 + (opt.big ? 5 : 4));
  ctx.restore();
}

// L1 用户层：对话气泡（主角 / NPC 在过场动画里说的话统一走这里）
function drawDialogue(who, line, idx, total) {
  const d = DIALOG;
  glass(d.x, d.y, d.w, d.h, 'panel', { r: 14, alpha: 0.50 });
  ctx.save();
  // 说话者名牌（玻璃 pill）—— 完全位于对话框上沿之上，不与对话框本体重叠
  ctx.font = 'bold 11px ' + FONT;
  const nw = Math.min(210, ctx.measureText(who).width + 34);
  glass(d.x + 14, d.y - 26, nw, 22, 'pill', { r: 8, alpha: 0.56 });
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffcf8a';
  // V19：名牌底板的 y 范围是 d.y-26 .. d.y-4，文字必须画在这个框内并垂直居中；
  //      旧值 d.y+3 把名字甩到名牌框下方、压在对话框边缘上，看起来像「名字不在框里」。
  ctx.fillText(who, d.x + 24, d.y - 11);
  // 主角头像缩略（精灵图首帧）—— V21 同样按手持武器叠加造型，头像也不再空手
  if (spriteReady()) {
    const im = IMG[SPRITE.key];
    ctx.save(); ctx.imageSmoothingEnabled = false;
    try {
      // V23：武器造型都在角色右侧（x 114..176），头像裁切源同步放宽到 146px，
      //      否则长矛 / 重锤 / 法杖的末端会被裁掉半个。
      ctx.drawImage(im, 30, 8, 146, 150, d.x + d.w - 60, d.y + 8, 48, 44);
      if (weaponSheetReady()) {
        const wi = IMG[WEAPON_SHEET.key];
        const row = WEAPON_SHEET.shapes.indexOf(playerShape());
        if (row >= 0) ctx.drawImage(wi, 30, row * WEAPON_SHEET.fh + 8, 146, 150,
                                    d.x + d.w - 60, d.y + 8, 48, 44);
      }
    } catch (e) {}
    ctx.restore();
  }
  // 正文
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffe6c0'; ctx.font = 'bold 14px ' + FONT;
  wrapText(line, d.x + 20, d.y + 34, d.w - 92, 20);
  // 进度 + 继续提示
  ctx.textAlign = 'right'; ctx.fillStyle = '#9b8aa8'; ctx.font = '9px ' + FONT;
  ctx.fillText((idx + 1) + '/' + total + '  ' + tr('dlgNext'), d.x + d.w - 14, d.y + d.h - 9);
  ctx.restore();
}

// 上方叙事弹窗 → 改为 UI 层对话框
function drawStoryBox() {
  if (!G.story) return;
  const lines = LANG === 'en' ? G.story.seg.en : G.story.seg.zh;
  const line = lines[Math.min(G.story.idx, lines.length - 1)] || '';
  const who = G.story.seg.who ? tr(G.story.seg.who) : tr('dlgHero');
  drawDialogue(who, line, G.story.idx, lines.length);
}

// ═══════════════════════════════════════════════════════════════
// L1 用户层：V19 把「背包」与「图鉴」拆成两个独立界面
//  · 背包：只显示玩家实际持有的东西（当前装备 / 材料 / 最近获得）；
//  · 图鉴：浏览《武器.docx》《材料.docx》的全部条目、属性与配方；
//  · 两者互斥，各有自己的浮层过渡，并可通过右上角按钮互相跳转。
// ═══════════════════════════════════════════════════════════════
function openBag() { G.codex.open = false; G.bag.open = true; }
function openCodex() { G.bag.open = false; G.codex.open = true; G.codex.page = 0; G.codex.sel = 0; }

function bagItemName(kind, id) {
  if (kind === 'weapon') {
    const w = WEP_BY_ID[id];
    return w ? w[0] : (WEAPONS[id] ? T(WEAPONS[id]) : id);
  }
  return (MAT_BY_ID[id] || [id])[0];
}
// 单行文字按卡片宽度安全截断，避免长名字越出玻璃卡片（V19：文字与控件严格对齐）
function fitText(txt, x, y, maxW) {
  const s0 = String(txt == null ? '' : txt);
  let s = s0;
  if (ctx.measureText(s).width > maxW) {
    while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
    s += '…';
  }
  ctx.fillText(s, x, y);
}
function handleBagClick(p) {
  const B = BAG_BTN;
  if (inRect(p, B.codex)) { openCodex(); return; }
  if (inRect(p, B.close) || !inRect(p, BAG)) { G.bag.open = false; return; }
}
// ───────── V23：独立液态玻璃交易窗口 ─────────
// 商人在右上角，三件商品在左侧，台词气泡在右侧；悬停不同商品商人说不同的话。
// 所有子控件矩形都被 TRADE 主面板包含，彼此零重叠（审计 source of truth）。
function drawTrade() {
  const sh = G.shop || { need: { kind: 'exp', n: 0 }, goods: [], bought: [] };
  const n = sh.need || { kind: 'exp', n: 0 };
  const sel = G.trade.sel;
  glassScrim(0.74);
  glass(TRADE.x, TRADE.y, TRADE.w, TRADE.h, 'panel');
  ctx.fillStyle = 'rgba(255,220,160,.20)';
  ctx.fillRect(TRADE.x + 14, TRADE.y + 1, TRADE.w - 28, 2);
  // 标题 / 副标题
  drawBtnIcon('coin', TRADE.x + 24, TRADE.y + 22, 8, '#ffd08a', true);
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffd08a'; ctx.font = 'bold 17px ' + FONT;
  ctx.fillText(tr('tradeTitle'), TRADE.x + 40, TRADE.y + 26);
  ctx.fillStyle = '#9b8aa8'; ctx.font = '9px ' + FONT;
  ctx.fillText(tr('tradeSub'), TRADE.x + 40, TRADE.y + 43);

  // ① 商人头像（右上标题栏，缩小以让出预览区）
  glass(TRADE_FACE.x, TRADE_FACE.y, TRADE_FACE.w, TRADE_FACE.h, 'card',
    { r: 9, alpha: 0.50, dim: 0.22, blur: 6 });
  const im = IMG.mage;
  if (im && im.complete && im.naturalWidth) {
    ctx.save(); ctx.imageSmoothingEnabled = true;
    try { ctx.drawImage(im, TRADE_FACE.x + 6, TRADE_FACE.y + 1, TRADE_FACE.w - 12, TRADE_FACE.h - 8); } catch (e) {}
    ctx.restore();
  }

  // ② 左侧商品卡：点选即预览（不再直接购买），逐项错峰滑入；审计模式矩形完整
  (sh.goods || []).slice(0, 3).forEach((g, i) => {
    withEnter(modalListEnter('trade', i, 0.11), () => {
      const b = TRADE_ROW[i], sold = (sh.bought || []).includes(i);
      const picked = sel === i && !sold;
      const hot = G.trade.hover === i && !sold;
      drawButton(b, sold ? 'check' : goodIcon(g),
        sold ? '#7d7088' : (picked ? '#ffe08a' : (hot ? '#ffe6a0' : '#9fe08a')), !sold, true);
      ctx.save(); ctx.textAlign = 'left'; ctx.font = 'bold 10px ' + FONT;
      ctx.fillStyle = picked ? '#fff2cc' : '#ad9cba';
      ctx.fillText(String(i + 1), b.x + 9, b.y + b.h / 2 + 4);
      ctx.restore();
      if (picked) { ctx.fillStyle = 'rgba(255,224,138,.42)'; roundRect(b.x + 2, b.y + b.h - 4, b.w - 4, 2, 1); ctx.fill(); }
    });
  });

  // ③ 右侧预览：上=贴图，中=放大名称，下=详细属性；纯绘制不登记控件矩形
  const P = TRADE_PREVIEW;
  glass(P.x, P.y, P.w, P.h, 'card', { r: 10, alpha: 0.46, dim: 0.26, blur: 7 });
  ctx.textAlign = 'left'; ctx.fillStyle = '#c8a878'; ctx.font = 'bold 9px ' + FONT;
  ctx.fillText(tr('goods'), P.x + 14, P.y + 17);
  const g = sel >= 0 ? (sh.goods || [])[sel] : null;
  if (g) {
    tradeItemIcon(g, P.x + P.w / 2, P.y + 62, 56);
    ctx.textAlign = 'center'; ctx.fillStyle = '#ffd76e'; ctx.font = 'bold 16px ' + FONT;
    ctx.fillText(tradeLabel(g), P.x + P.w / 2, P.y + 104);
    const lines = tradeItemDetails(g);
    ctx.font = '10px ' + FONT;
    for (let i = 0; i < lines.length && i < 3; i++) {
      ctx.fillStyle = i === 1 ? '#e8d6b0' : '#b9a8c0';
      ctx.fillText(lines[i], P.x + P.w / 2, P.y + 121 + i * 12);
    }
  } else {
    ctx.textAlign = 'center'; ctx.fillStyle = '#8d7e99'; ctx.font = '11px ' + FONT;
    ctx.fillText(tr('merchantHint'), P.x + P.w / 2, P.y + P.h / 2 + 4);
  }

  // ④ 台词 + 代价：预览卡下方、按钮上方的纯文字带
  ctx.textAlign = 'left'; ctx.fillStyle = '#b9a8c0'; ctx.font = '9px ' + FONT;
  ctx.globalAlpha = clamp(G.trade.lineT, 0, 1);
  ctx.fillText(tradeLine(), TRADE.x + 16, TRADE.y + 224);
  ctx.globalAlpha = 1;
  const needText = n.kind === 'exp'
    ? (n.n > 0 ? n.n + ' ' + tr('exp') : tr('tradeFree'))
    : matName(n.kind) + ' ×' + n.n;
  ctx.fillStyle = '#ffd08a'; ctx.font = 'bold 10px ' + FONT;
  ctx.fillText(tr('tradeNeed') + '：' + needText, TRADE.x + 16, TRADE.y + 240);

  // ⑤ 独立购买按钮 + 关闭 / 刷新
  const canBuy = sel >= 0 && !(sh.bought || []).includes(sel);
  drawButton(TRADE_BUY, 'coin', '#9fe08a', canBuy, true);
  drawButton(TRADE_CLOSE, 'cross', '#ffd08a', true, true);
  drawButton(TRADE_REFRESH, 'refresh', '#9fe08a', G.rewardedUsed < BAL.REWARD_MAX, true);
}

function drawBag() {
  glassScrim(0.72);
  const d = BAG, B = BAG_BTN, C = BAG_CARD;
  glass(d.x, d.y, d.w, d.h, 'panel');
  drawBtnIcon('bag', d.x + 20, d.y + 19, 8, '#ffd08a', true);
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffd08a'; ctx.font = 'bold 16px ' + FONT;
  ctx.fillText(tr('bagTitle'), d.x + 36, d.y + 24);
  ctx.fillStyle = '#9b8aa8'; ctx.font = '9px ' + FONT;
  ctx.fillText(tr('bagSub'), d.x + 100, d.y + 24);
  ctx.textAlign = 'right'; ctx.fillStyle = '#ad9cba'; ctx.font = '9px ' + FONT;
  ctx.fillText(tr('bagHint'), d.x + d.w - 14, d.y + 24);
  drawButton(B.codex, 'book', '#9fe08a', true, true);
  drawButton(B.close, 'cross', '#ffd08a', true, true);

  const inv = G.inventory || {};
  const weapons = inv.weapons || [], mats = inv.mats || {}, log = inv.log || [];
  const matKeys = Object.keys(mats).filter(k => mats[k] > 0);
  const eq = invView().weapon;

  // 三张柔光玻璃卡片 + 各自小标题与折射分隔线
  for (const c of [C.equip, C.mats, C.log])
    glass(c.x, c.y, c.w, c.h, 'card', { r: 9, alpha: 0.42, dim: 0.26, blur: 7 });
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffe0a8'; ctx.font = 'bold 10px ' + FONT;
  ctx.fillText(tr('bagEquipped'), C.equip.x + 10, C.equip.y + 18);
  ctx.fillText(tr('bagMats'), C.mats.x + 10, C.mats.y + 18);
  ctx.fillText(tr('bagLog'), C.log.x + 10, C.log.y + 18);
  for (const c of [C.equip, C.mats, C.log]) {
    ctx.fillStyle = 'rgba(255,220,160,.20)'; ctx.fillRect(c.x + 10, c.y + 24, c.w - 20, 1);
  }

  // ① 当前装备：武器名 + 拥有数量 + V53 真实武器贴图（与实际装备一致，不再是固定手绘剑）
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffe6b0'; ctx.font = 'bold 13px ' + FONT;
  fitText(eq.label, C.equip.x + 10, C.equip.y + 46, C.equip.w - 20);
  ctx.fillStyle = '#ad9cba'; ctx.font = '9px ' + FONT;
  ctx.fillText(tr('bagOwn', weapons.length), C.equip.x + 10, C.equip.y + 66);
  const eqId = G.inventory.equipped;
  const iconCx = C.equip.x + C.equip.w / 2, iconCy = C.equip.y + 118;
  if (eqId && weaponIconReady()) {
    // 柔光底衬，让像素贴图在暗玻璃上清晰
    ctx.save(); ctx.globalAlpha = 0.22; ctx.fillStyle = '#ffd08a';
    ctx.beginPath(); ctx.arc(iconCx, iconCy, 30, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    drawWeaponIcon(eqId, iconCx - 30, iconCy - 30, 60);
  } else {
    // 未装备目录武器：沿用默认持剑矢量剪影（与 HUD 武器槽同一套语言）
    ctx.save();
    ctx.translate(iconCx, iconCy);
    ctx.fillStyle = 'rgba(255,224,166,.42)';
    ctx.beginPath();
    ctx.moveTo(0, -40); ctx.lineTo(5, -28); ctx.lineTo(5, -10);
    ctx.lineTo(-5, -10); ctx.lineTo(-5, -28); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,236,198,.60)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.strokeStyle = 'rgba(255,214,150,.70)'; ctx.lineWidth = 3.5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-14, -8); ctx.lineTo(14, -8); ctx.stroke();
    ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(0, 17); ctx.stroke();
    ctx.fillStyle = 'rgba(255,232,186,.65)';
    ctx.beginPath(); ctx.arc(0, 20, 3.2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // ② 材料：已持有的种类与数量
  if (!matKeys.length) {
    ctx.textAlign = 'center'; ctx.fillStyle = '#7d7088'; ctx.font = '10px ' + FONT;
    ctx.fillText(tr('bagEmpty'), C.mats.x + C.mats.w / 2, C.mats.y + 80);
  } else {
    matKeys.slice(0, 6).forEach((k, i) => {
      withEnter(modalListEnter('bag', i, 0.06), () => {
        const ly = C.mats.y + 40 + i * 22;
        ctx.fillStyle = 'rgba(255,214,150,.10)';
        roundRect(C.mats.x + 8, ly - 12, C.mats.w - 16, 19, 4); ctx.fill();
        // V53：分类色圆点 → 分类宝石图标，材质一眼可辨
        drawBtnIcon('gem', C.mats.x + 18, ly - 3, 5.5,
          INV.matColors[i % INV.matColors.length] || '#ffd08a', true);
        ctx.textAlign = 'left'; ctx.fillStyle = '#f2e4c8'; ctx.font = '10px ' + FONT;
        fitText((MAT_BY_ID[k] || [k])[0], C.mats.x + 29, ly, C.mats.w - 72);
        ctx.textAlign = 'right'; ctx.fillStyle = '#9fe08a'; ctx.font = 'bold 10px ' + FONT;
        ctx.fillText('×' + mats[k], C.mats.x + C.mats.w - 12, ly);
      });
    });
  }

  // ③ 最近获得：最近的掉落 / 奖励记录
  const recent = log.slice(-6).reverse();
  if (!recent.length) {
    ctx.textAlign = 'center'; ctx.fillStyle = '#7d7088'; ctx.font = '10px ' + FONT;
    ctx.fillText(tr('bagEmpty'), C.log.x + C.log.w / 2, C.log.y + 80);
  } else {
    recent.forEach((it, i) => {
      withEnter(modalListEnter('bag', i, 0.06), () => {
        const ly = C.log.y + 40 + i * 22;
        ctx.fillStyle = 'rgba(255,214,150,.10)';
        roundRect(C.log.x + 8, ly - 12, C.log.w - 16, 19, 4); ctx.fill();
        ctx.textAlign = 'left'; ctx.fillStyle = it.kind === 'weapon' ? '#ffe0a0' : '#c8b8d0';
        ctx.font = '10px ' + FONT;
        fitText(bagItemName(it.kind, it.id), C.log.x + 16, ly, C.log.w - 62);
        ctx.textAlign = 'right'; ctx.fillStyle = '#9b8aa8'; ctx.font = '9px ' + FONT;
        ctx.fillText(it.kind === 'material' ? '×' + (it.n || 1) : tr('codexOwn'), C.log.x + C.log.w - 12, ly);
      });
    });
  }

  // 底部统计 + 关闭提示
  ctx.textAlign = 'center'; ctx.fillStyle = '#9b8aa8'; ctx.font = '9px ' + FONT;
  ctx.fillText(tr('bagStat', weapons.length, matKeys.length), W / 2, d.y + d.h - 9);
}
function codexCats() { return G.codex.tab === 'weapon' ? WEAPON_CATALOG : MATERIAL_CATALOG; }
function codexItems() { const c = codexCats()[G.codex.cat]; return c ? c.items : []; }
function codexPages() { return Math.max(1, Math.ceil(codexItems().length / CODEX_PER)); }
function codexSelItem() {
  const list = codexItems();
  return list[G.codex.page * CODEX_PER + G.codex.sel] || null;
}
function handleCodexClick(p) {
  const B = CODEX_BTN;
  if (inRect(p, B.bag)) { openBag(); return; }   // V19：跳到独立的背包界面
  if (inRect(p, B.close) || !inRect(p, CODEX)) { G.codex.open = false; return; }
  if (inRect(p, B.tabW)) { G.codex.tab = 'weapon'; G.codex.cat = 0; G.codex.page = 0; G.codex.sel = 0; return; }
  if (inRect(p, B.tabM)) { G.codex.tab = 'material'; G.codex.cat = 0; G.codex.page = 0; G.codex.sel = 0; return; }
  if (inRect(p, B.prev)) { G.codex.page = Math.max(0, G.codex.page - 1); G.codex.sel = 0; return; }
  if (inRect(p, B.next)) { G.codex.page = Math.min(codexPages() - 1, G.codex.page + 1); G.codex.sel = 0; return; }
  // 分类列
  const cats = codexCats();
  for (let i = 0; i < cats.length; i++) {
    if (inRect(p, { x: CODEX_CAT.x, y: CODEX_CAT.y + i * CODEX_CAT.rowH, w: CODEX_CAT.w, h: CODEX_CAT.rowH })) {
      G.codex.cat = i; G.codex.page = 0; G.codex.sel = 0; return;
    }
  }
  // 条目列
  const list = codexItems(), start = G.codex.page * CODEX_PER;
  for (let i = 0; i < CODEX_PER && start + i < list.length; i++) {
    if (inRect(p, { x: CODEX_LIST.x, y: CODEX_LIST.y + i * CODEX_LIST.rowH, w: CODEX_LIST.w, h: CODEX_LIST.rowH })) {
      // V53：单击仅选中预览；装备统一走右侧独立装备按钮，移除「再点一次=装备」的隐藏陈旧操作
      G.codex.sel = i;
      return;
    }
  }
  // 装备按钮
  if (inRect(p, B.equip) && G.codex.tab === 'weapon') {
    const it = codexSelItem(); if (it) equipWeapon(it[0]);
  }
}
function drawCodex() {
  glassScrim(0.72);
  const d = CODEX, B = CODEX_BTN;
  glass(d.x, d.y, d.w, d.h, 'panel');
  drawBtnIcon('book', d.x + 20, d.y + 19, 8, '#ffd08a', true);
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffd08a'; ctx.font = 'bold 16px ' + FONT;
  ctx.fillText(tr('codexTitle'), d.x + 36, d.y + 24);
  ctx.fillStyle = '#9b8aa8'; ctx.font = '9px ' + FONT;
  // V68：副标题贴住标题右缘，图标+标题+副标题作为整体
  ctx.fillText(tr('codexInfo'), d.x + 96, d.y + 24);
  const wTab = G.codex.tab === 'weapon', mTab = !wTab;
  drawButton(B.tabW, 'sword', '#ffd08a', true, true);
  drawButton(B.tabM, 'gem', '#8ad4ff', true, true);
  drawButton(B.bag, 'bag', '#9fe08a', true, true);   // V19：跳到背包
  drawButton(B.close, 'cross', '#ffd08a', true, true);
  // 当前 tab 高亮下划线
  ctx.fillStyle = '#ffd08a'; ctx.fillRect(wTab ? B.tabW.x : B.tabM.x, 92, 92, 2);

  // 左：分类列（V24：逐项错峰滑入，底板 + 文字同组变换）
  const cats = codexCats();
  cats.forEach((c, i) => {
    withEnter(modalListEnter('codex', i, 0.05), () => {
      const cy = CODEX_CAT.y + i * CODEX_CAT.rowH;
      const on = i === G.codex.cat;
      glass(CODEX_CAT.x, cy, CODEX_CAT.w, CODEX_CAT.rowH - 1, 'card',
        { r: 4, alpha: on ? 0.62 : 0.34, dim: on ? 0.22 : 0.30, blur: on ? 5 : 3, r2: 0 });
      ctx.textAlign = 'left'; ctx.fillStyle = on ? '#ffe6b0' : '#a89ab2'; ctx.font = (on ? 'bold 9px ' : '9px ') + FONT;
      ctx.fillText((LANG === 'en' ? c.en : c.name), CODEX_CAT.x + 7, cy + 9.5);
    });
  });

  // 中：条目列（V24：逐项错峰滑入，底板 + 名称 + 数值同组变换）
  const list = codexItems(), start = G.codex.page * CODEX_PER;
  for (let i = 0; i < CODEX_PER; i++) {
    const it = list[start + i]; if (!it) break;
    withEnter(modalListEnter('codex', i, 0.06), () => {
      const ly = CODEX_LIST.y + i * CODEX_LIST.rowH, on = i === G.codex.sel;
      glass(CODEX_LIST.x, ly, CODEX_LIST.w, CODEX_LIST.rowH - 2, 'card',
        { r: 5, alpha: on ? 0.60 : 0.32, dim: on ? 0.24 : 0.30, blur: on ? 6 : 3 });
      // V38：武器 tab 在每行左侧绘制图鉴像素武器缩略图（材料 tab 保持原样）
      const hasIcon = wTab && weaponIconReady();
      if (hasIcon) drawWeaponIcon(it[0], CODEX_LIST.x + 3, ly + 2, 18);
      const textX = CODEX_LIST.x + (hasIcon ? 26 : 8);
      ctx.textAlign = 'left'; ctx.fillStyle = on ? '#ffe6b0' : '#c8b8d0'; ctx.font = (on ? 'bold 11px ' : '11px ') + FONT;
      let label = it[1];
      if (G.codex.tab === 'weapon' && G.inventory.weapons.includes(it[0])) label = '✦ ' + label;
      ctx.fillText(label, textX, ly + 15);
      if (G.codex.tab === 'material') {
        const have = G.inventory.mats[it[0]] || 0;
        ctx.textAlign = 'right'; ctx.fillStyle = have > 0 ? '#9fe08a' : '#7d7088'; ctx.font = '10px ' + FONT;
        ctx.fillText('×' + have, CODEX_LIST.x + CODEX_LIST.w - 8, ly + 15);
      } else {
        ctx.textAlign = 'right'; ctx.fillStyle = '#9b8aa8'; ctx.font = '9px ' + FONT;
        ctx.fillText(it[3] + '%', CODEX_LIST.x + CODEX_LIST.w - 8, ly + 15);
      }
    });
  }
  drawButton(B.prev, 'chevL', '#8ad4ff', G.codex.page > 0, true);
  drawButton(B.next, 'chevR', '#8ad4ff', G.codex.page < codexPages() - 1, true);
  ctx.textAlign = 'center'; ctx.fillStyle = '#9b8aa8'; ctx.font = '9px ' + FONT;
  ctx.fillText((G.codex.page + 1) + ' / ' + codexPages(), 290, 307);

  // 右：详情
  const dx = 424, dw = 164;
  glass(dx, 100, dw, 166, 'card', { r: 9, alpha: 0.42, dim: 0.26, blur: 7 });
  const it = codexSelItem();
  if (it) {
    // V38：详情卡右侧中部放大展示图鉴像素武器（放在材料列表右侧空白处，绝不遮挡文字）
    if (wTab && weaponIconReady()) {
      glass(dx + 112, 180, 46, 46, 'card', { r: 8, alpha: 0.5, dim: 0.3, blur: 5 });
      drawWeaponIcon(it[0], dx + 115, 183, 40);
    }
    ctx.textAlign = 'left'; ctx.fillStyle = '#ffe0a0'; ctx.font = 'bold 12px ' + FONT;
    ctx.fillText(it[1], dx + 9, 118);
    ctx.fillStyle = '#b9a8c0'; ctx.font = '9px ' + FONT;
    let yy = 134;
    if (G.codex.tab === 'weapon') {
      ctx.fillText(it[2], dx + 9, yy); yy += 15;
      ctx.fillStyle = '#e8d6b0'; ctx.font = '10px ' + FONT;
      ctx.fillText(tr('codexDmg') + ' ' + it[3] + '%   ' + tr('codexSpd') + ' ' + it[4] + '   ' + tr('codexRange') + ' ' + it[5], dx + 9, yy); yy += 15;
      ctx.fillStyle = '#9fd8b0'; ctx.font = '9px ' + FONT;
      if (it[6]) { wrapText(it[6], dx + 9, yy, dw - 18, 12); yy += 26; }
      if (it[7]) { ctx.fillStyle = '#ff9a7a'; ctx.fillText(tr('codexCost') + '：' + it[7], dx + 9, yy); yy += 14; }
      ctx.fillStyle = '#ad9cba'; ctx.font = 'bold 9px ' + FONT;
      ctx.fillText(tr('codexRecipe'), dx + 9, yy); yy += 12;
      ctx.font = '9px ' + FONT;
      (it[8] || []).forEach(m => {
        const have = G.inventory.mats[m[0]] || 0;
        ctx.fillStyle = have >= m[2] ? '#9fe08a' : '#c8a0a0';
        ctx.fillText(m[1] + ' ×' + m[2] + ' (' + have + ')', dx + 9, yy); yy += 11;
      });
    } else {
      const have = G.inventory.mats[it[0]] || 0;
      ctx.fillStyle = '#e8d6b0'; ctx.font = '10px ' + FONT;
      ctx.fillText(tr('codexHave', have), dx + 9, yy); yy += 16;
      ctx.fillStyle = '#9b8aa8'; ctx.font = '9px ' + FONT;
      ctx.fillText((LANG === 'en' ? codexCats()[G.codex.cat].en : codexCats()[G.codex.cat].name), dx + 9, yy);
    }
  } else {
    ctx.textAlign = 'center'; ctx.fillStyle = '#7d7088'; ctx.font = '10px ' + FONT;
    ctx.fillText(tr('codexEmpty'), dx + dw / 2, 180);
  }
  if (G.codex.tab === 'weapon') {
    const eq = equippedWeapon(), sel = codexSelItem();
    const isEq = sel && eq === sel[0];
    drawButton(B.equip, isEq ? 'check' : 'equip', isEq ? '#9fe08a' : '#ffd08a', !isEq, true);
  }
  ctx.textAlign = 'right'; ctx.fillStyle = '#9b8aa8'; ctx.font = '9px ' + FONT;
  ctx.fillText(tr('codexBack'), CODEX.x + CODEX.w - 14, CODEX.y + 24);
}

// ── L1 用户层：右上角设置按钮 + 设置面板 ──
function drawSettingsButton() {
  const b = SETTINGS_BTN;
  glass(b.x, b.y, b.w, b.h, 'pill', { alpha: 0.44, blur: 5, r: 7 });
  // V51：设置入口改为暂停图标表达（点击仍进入设置 / 暂停面板）
  drawBtnIcon('pause', b.x + b.w / 2, b.y + b.h / 2, 8, '#ffe0a0', true);
}
function drawSettingsPanel() {
  glassScrim(0.62);
  const p = SETTINGS_PANEL;
  glass(p.x, p.y, p.w, p.h, 'panel');
  ctx.font = 'bold 17px ' + FONT;
  const stW = ctx.measureText(tr('settings')).width, stGap = 11, stIw = 18;
  drawBtnIcon('pause', W / 2 - (stW + stGap + stIw) / 2 + stIw / 2, p.y + 25, 8, '#ffd08a', true);
  ctx.textAlign = 'center'; ctx.fillStyle = '#ffd08a';
  ctx.fillText(tr('settings'), W / 2 + (stGap + stIw) / 2, p.y + 30);
  // V24：标题高光渐变缓存（面板坐标固定，避免每次打开浮层都新建渐变对象）
  const hg = cachedGrad('setHi', () => {
    const q = ctx.createLinearGradient(p.x, 0, p.x + p.w, 0);
    q.addColorStop(0, 'rgba(255,208,138,0)'); q.addColorStop(0.5, 'rgba(255,208,138,.40)');
    q.addColorStop(1, 'rgba(255,208,138,0)'); return q;
  });
  ctx.fillStyle = hg; ctx.fillRect(p.x + 16, p.y + 38, p.w - 32, 2);
  // V24：设置按钮逐项错峰滑入（底板 + 文字同组变换，审计模式原样绘制）
  const sRow = (i, fn) => withEnter(modalListEnter('settings', i, 0.045), fn);
  sRow(0, () => drawButton(SET_BTNS.lang, 'lang', '#ffd08a', true, true));
  sRow(1, () => drawButton(SET_BTNS.sfx, Sound.muted ? 'mute' : 'sound', '#8ad4ff', true, true));
  // V19：背包与图鉴从一条按钮拆成两枚独立按钮，各自打开独立界面
  sRow(2, () => drawButton(SET_BTNS.bag, 'bag', '#ffd08a', true, true));
  sRow(3, () => drawButton(SET_BTNS.codex, 'book', '#9fe08a', true, true));
  const canPause = G.scene === 'playing' || G.scene === 'paused';
  sRow(4, () => drawButton(SET_BTNS.pause, G.scene === 'playing' ? 'pause' : 'retry', '#c9a0ff', canPause, true));
  // V81：继续上一局——有本局存档才可点；死亡 / 通关清档后自然置灰
  sRow(5, () => drawTextButton(SET_BTNS.cont, tr('continueRun'), 'play', '#9fe08a', !!loadRunSave()));
  // V81：机制提示 开 / 关 + 重看一遍（开关状态用文字表达，不只靠颜色，色弱友好）
  const mechOn = G.settings.mechHints !== false;
  sRow(6, () => drawTextButton(SET_BTNS.mech, tr('mechHint') + ' · ' + (mechOn ? tr('on') : tr('off')), mechOn ? 'eye' : 'cross', '#8ad4ff', true));
  sRow(7, () => drawTextButton(SET_BTNS.replay, tr('replayHints'), 'refresh', '#ffd08a', mechOn && !!islandLayer));
  sRow(8, () => drawTextButton(SET_BTNS.privacy, tr('privacy'), 'exit', '#9fe08a', !!PRIVACY_URL));
  sRow(9, () => drawButton(SET_BTNS.close, 'cross', '#ffd08a', true, true));
  ctx.textAlign = 'center'; ctx.fillStyle = '#9b8aa8'; ctx.font = '9px ' + FONT;
  ctx.fillText(tr('settingHint'), W / 2, p.y + p.h - 8);
}
function handleSettingsClick(p) {
  if (inRect(p, SET_BTNS.lang)) { toggleLang(); return; }
  if (inRect(p, SET_BTNS.sfx)) { Sound.muted = !Sound.muted; Sound.play('pick'); return; }
  if (inRect(p, SET_BTNS.bag)) { G.settingsOpen = false; openBag(); return; }
  if (inRect(p, SET_BTNS.codex)) { G.settingsOpen = false; openCodex(); return; }
  if (inRect(p, SET_BTNS.pause) && (G.scene === 'playing' || G.scene === 'paused')) {
    G.settingsOpen = false; togglePause(); return;
  }
  if (inRect(p, SET_BTNS.cont)) { continueSavedRun(); return; }   // V81：继续上一局
  if (inRect(p, SET_BTNS.mech)) { toggleMechHints(); return; }    // V81：机制提示 开/关
  if (inRect(p, SET_BTNS.replay)) { replayMechHints(); return; }  // V81：重看一遍
  if (inRect(p, SET_BTNS.privacy)) { openPrivacy(); return; }     // V81：Privacy Policy
  if (inRect(p, SET_BTNS.close) || !inRect(p, SETTINGS_PANEL)) G.settingsOpen = false;
}
// V81：机制提示开关——写进 echo_settings（跨会话保留），关掉后 hint() 不再弹气泡
function toggleMechHints() {
  G.settings.mechHints = G.settings.mechHints === false;
  saveMem();
  showToast(tr('mechHint') + ' · ' + (G.settings.mechHints !== false ? tr('on') : tr('off')), 1.3);
  Sound.play('pick');
}
// V81：重看一遍——按当前投放门控重放机制提示（带图标）；关闭状态给一句反馈
function replayMechHints() {
  if (G.settings.mechHints === false) {
    showToast(tr('mechHint') + ' · ' + tr('off'), 1.2);
    Sound.play('pick');
    return;
  }
  if (!islandLayer) return;
  const n = islandLayer.replayHints();
  if (!n) showToast(LANG === 'en' ? 'No hints to replay yet' : '暂无可重看的机制提示', 1.3);
  Sound.play('pick');
}
// V81：Privacy Policy——外链新开标签（Poki 合规：设置页可点、指向已托管政策页）
function openPrivacy() {
  if (!PRIVACY_URL) return;
  try { window.open(PRIVACY_URL, '_blank', 'noopener'); } catch (e) {}
  Sound.play('pick');
}
// V81：设置页「继续上一局」——恢复 echo_run 快照并回到存档层通道
function continueSavedRun() {
  const d = loadRunSave();
  if (!d || !restoreRunState(d.sn)) {
    clearRunSave();
    showToast(tr('saveNone'), 1.2);
    return;
  }
  G.settingsOpen = false;
  if (islandLayer) islandLayer.beginNewRun();
  showToast(tr('resumedRun', G.floor), 1.8);
  Sound.play('pick');
}

function drawCover() {
  const t = G.cover.t;
  // 压暗背景，标题区沉下去
  ctx.fillStyle = 'rgba(8,5,14,.50)'; ctx.fillRect(0, 0, W, H);
  const vg = ctx.createLinearGradient(0, 0, 0, H);
  vg.addColorStop(0, 'rgba(6,4,12,.78)');
  vg.addColorStop(0.45, 'rgba(6,4,12,.04)');
  vg.addColorStop(1, 'rgba(6,4,12,.82)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  // 文字区用径向柔光罩压暗：四边自然淡出，不出现矩形硬边
  const lg = ctx.createRadialGradient(212, 152, 20, 212, 152, 300);
  lg.addColorStop(0, 'rgba(8,5,14,.90)');
  lg.addColorStop(0.55, 'rgba(8,5,14,.72)');
  lg.addColorStop(1, 'rgba(8,5,14,0)');
  ctx.fillStyle = lg; ctx.fillRect(0, 0, W, H);
  // 火光呼吸
  const breathe = 0.72 + Math.sin(t * 1.6) * 0.12;
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (const [lx, ly, rr, col] of [[486, 214, 118, '255,164,74'], [150, 250, 92, '255,190,96']]) {
    const a = 0.17 * breathe + Math.sin(t * 4 + lx) * 0.02;
    const g = ctx.createRadialGradient(lx, ly, 3, lx, ly, rr);
    g.addColorStop(0, 'rgba(' + col + ',' + a.toFixed(3) + ')');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(lx - rr, ly - rr, rr * 2, rr * 2);
  }
  ctx.restore();
  // 上升的灰烬
  for (let i = 0; i < 26; i++) {
    const sd = i * 37.7;
    const px = ((sd * 13.7) % W + Math.sin(t * 0.6 + i) * 9 + W) % W;
    const py = H - ((t * (10 + (i % 5) * 4) + sd * 2.3) % (H + 30));
    ctx.fillStyle = 'rgba(255,196,120,' + (0.16 + (i % 4) * 0.07) + ')';
    ctx.fillRect(px, py, 2, 2);
  }
  // 主角（高清贴图放大）+ 脚下的影子
  const bob = Math.sin(t * 1.8) * 2, hx = 472, hy = 302 + bob, hw = 118, hh = 118;
  ctx.fillStyle = 'rgba(0,0,0,.46)';
  ctx.beginPath(); ctx.ellipse(hx, hy + 2, 36, 8, 0, 0, Math.PI * 2); ctx.fill();
  const im = IMG.player;
  if (im && im.complete && im.naturalWidth) {
    ctx.imageSmoothingEnabled = true;
    try { ctx.drawImage(im, hx - hw / 2, hy - hh, hw, hh); } catch (e) {}
    ctx.imageSmoothingEnabled = false;
  }
  // 主角旁的一盏封灯
  const fx = hx - 70, fy = hy - 44, fh = 10 + Math.sin(t * 8) * 3;
  ctx.fillStyle = '#241b2c'; ctx.fillRect(fx - 5, fy + 4, 10, 16);
  ctx.strokeStyle = '#8a6b52'; ctx.lineWidth = 1.5; ctx.strokeRect(fx - 5, fy + 4, 10, 16);
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  const fg = ctx.createRadialGradient(fx, fy, 1, fx, fy, 28);
  fg.addColorStop(0, 'rgba(255,214,130,.62)'); fg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = fg; ctx.fillRect(fx - 28, fy - 28, 56, 56);
  ctx.restore();
  ctx.fillStyle = '#ffd27a'; ctx.fillRect(fx - 4, fy - fh, 8, fh);
  ctx.fillStyle = '#fff2c0'; ctx.fillRect(fx - 1, fy - fh * 0.6, 2, fh * 0.55);
  // 标题：V54 缓出淡入 + 上浮（先快后缓的浮现感）
  const ap = easeOut(clamp(t / 0.9, 0, 1)), rise = (1 - ap) * 12;
  ctx.save(); ctx.globalAlpha = ap; ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,208,138,.78)'; ctx.font = 'bold 12px ' + FONT;
  ctx.fillText('E C H O   D U N G E O N', 66, 112 - rise);
  ctx.font = 'bold ' + (LANG === 'en' ? 44 : 52) + 'px ' + FONT;
  softText(tr('title'), 62, 176 - rise, '#ffe6b4', 16);
  const ly = 200 - rise;
  ctx.strokeStyle = 'rgba(255,214,150,.92)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(64, ly); ctx.lineTo(330, ly); ctx.stroke();
  ctx.fillStyle = '#ffcf8a';
  ctx.beginPath(); ctx.moveTo(334, ly); ctx.lineTo(339, ly - 5);
  ctx.lineTo(344, ly); ctx.lineTo(339, ly + 5); ctx.closePath(); ctx.fill();
  ctx.font = '13px ' + FONT;
  softText(tr('coverTag'), 64, 220 - rise, '#e8d6b0', 9);
  ctx.restore();
  // 开始提示（呼吸）
  ctx.textAlign = 'center';
  ctx.globalAlpha = 0.55 + Math.sin(t * 3) * 0.35;
  ctx.fillStyle = '#ffe0a0'; ctx.font = 'bold 13px ' + FONT;
  softText(tr('coverStart'), 210, 288, '#ffe0a0', 10);
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#c8b8d0'; ctx.font = '10px ' + FONT;
  softText(tr('coverKey'), 210, 306, '#c8b8d0', 8);
}
function drawIntro() {
  const q = G.intro || { t: 0, tt: 0, beat: 0, wait: false };
  const tm = q.tt || q.t;                    // V26：呼吸 / 扫光 / 名牌淡入用不重置的总时间
  const bi = q.beat >= 0 ? q.beat : 0;       // V26：拍号由 introEnterBeat 手动推进
  ctx.fillStyle = 'rgba(6,4,12,.80)'; ctx.fillRect(0, 0, W, 40); ctx.fillRect(0, 312, W, 48);
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  // V21 双侧光晕随节拍呼吸：末两拍「亮械 / 回头戒备」逐步加强，张力累积
  const tension = bi >= 3 ? (bi === 4 ? 0.10 : 0.05) : 0;
  const swell = 0.5 + 0.5 * Math.sin(tm * 1.15);
  for (const [gx, col, base] of [[176, '255,180,90', 0.12], [468, '150,190,255', 0.10]]) {
    const a = base + 0.05 * swell + tension;
    const g = ctx.createRadialGradient(gx, 196, 4, gx, 196, 116);
    g.addColorStop(0, 'rgba(' + col + ',' + a.toFixed(3) + ')');
    g.addColorStop(1, 'rgba(' + col + ',0)');
    ctx.fillStyle = g; ctx.fillRect(gx - 116, 80, 232, 232);
  }
  // 一束缓慢扫过石梁的反光，让静止的对峙画面保持连续运动（纯世界层装饰）
  const sweep = 70 + ((tm * 34) % 500);
  const sg = ctx.createLinearGradient(sweep - 34, 0, sweep + 34, 0);
  sg.addColorStop(0, 'rgba(255,206,140,0)');
  sg.addColorStop(0.5, 'rgba(255,206,140,.055)');
  sg.addColorStop(1, 'rgba(255,206,140,0)');
  ctx.fillStyle = sg; ctx.fillRect(sweep - 34, 96, 68, 150);
  ctx.restore();
  // V54：分镜淡入统一走缓出曲线（先快后缓的浮现感）
  const baseA = easeOut(clamp(tm / 0.7, 0, 1));
  ctx.save(); ctx.globalAlpha = baseA; ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd08a'; ctx.font = 'bold 12px ' + FONT; ctx.fillText(tr('introCh'), W / 2, 62);
  if (tm > 1.7) {
    ctx.globalAlpha = easeOut(clamp((tm - 1.7) / 0.5, 0, 1)) * baseA;
    ctx.strokeStyle = 'rgba(255,208,138,.35)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(W / 2, 110); ctx.lineTo(W / 2, 232); ctx.stroke();
    // VS 随节拍轻微缩放呼吸
    const vs = 1 + 0.07 * Math.sin(tm * 1.45);
    ctx.save(); ctx.translate(W / 2, 190); ctx.scale(vs, vs);
    ctx.fillStyle = '#fff0d0'; ctx.font = 'bold 22px ' + FONT; ctx.fillText('VS', 0, 0);
    ctx.restore();
    // 世界内层名牌（阴暗地牢石牌）错峰淡入：主角先、层主后 0.4s
    ctx.save(); ctx.globalAlpha = easeOut(clamp((tm - 1.7) / 0.5, 0, 1)) * baseA;
    worldPlate(128, 100, 96, 20, tr('hero'), {}); ctx.restore();
    ctx.save(); ctx.globalAlpha = easeOut(clamp((tm - 2.1) / 0.5, 0, 1)) * baseA;
    worldPlate(420, 100, 96, 20, tr('foe'), {}); ctx.restore();
  }
  ctx.restore();
  // 主角独白 → UI 层对话框
  const seq = G.storySeq || [];                       // V18 状态兜底
  const seg = seq[Math.min(G.storyIdx || 0, Math.max(0, seq.length - 1))] || { zh: [''], en: [''] };
  const lines = LANG === 'en' ? (seg.en || ['']) : (seg.zh || ['']);
  drawDialogue(tr('dlgHero'), lines[0] || '', G.storyIdx || 0, seq.length);
  ctx.textAlign = 'center'; ctx.fillStyle = '#9b8aa8'; ctx.font = '10px ' + FONT;
  drawLangButton(LANG_BTN_MID);
  // V26：「按任意键继续」——演出等待期高亮呼吸，演出中低亮常显
  ctx.globalAlpha = q.wait ? 0.72 + Math.sin(G.time * 4) * 0.28 : 0.38;
  ctx.fillStyle = '#d8c8b0'; ctx.font = '10px ' + FONT; ctx.fillText(tr('introNext'), W / 2, 344);
  ctx.globalAlpha = 1;
}

// 右下角通道门
function drawGate(cx, cy, color, open) {
  ctx.save();
  // V55：通道门柔光大幅减弱——去掉呼吸起伏，只留极淡静态光斑
  ctx.globalAlpha = open ? 0.07 : 0.03;
  ctx.fillStyle = color; ctx.beginPath(); ctx.ellipse(cx, cy - 11, 12, 14, 0, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  const door = (r, fill) => {
    ctx.fillStyle = fill; ctx.beginPath();
    ctx.moveTo(cx - r, cy); ctx.lineTo(cx - r, cy - 13);
    ctx.arc(cx, cy - 13, r, Math.PI, 0, false); ctx.lineTo(cx + r, cy); ctx.closePath(); ctx.fill();
  };
  door(9, '#181020');
  ctx.globalAlpha = open ? 0.62 : 0.32; door(5.5, open ? color : '#3a3040'); ctx.globalAlpha = 1;
  ctx.strokeStyle = '#c8a878'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(cx - 9, cy); ctx.lineTo(cx - 9, cy - 13);
  ctx.arc(cx, cy - 13, 9, Math.PI, 0, false); ctx.lineTo(cx + 9, cy); ctx.stroke();
  ctx.strokeStyle = 'rgba(16,10,22,.85)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(cx, cy - 20); ctx.lineTo(cx, cy - 1); ctx.stroke();
  ctx.fillStyle = '#e8cf9c'; ctx.fillRect(cx - 9, cy - 1, 18, 2);
  ctx.restore();
}
function drawFloorLinks() {
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 4; i++) {
      const n = FLOOR_NODES[row * 5 + i], m = FLOOR_NODES[row * 5 + i + 1];
      const sx = n.x + n.w - 14, sy = n.y + n.h - 8;
      const ex = m.x + 10,        ey = m.y + m.h - 8;
      const path = () => { ctx.beginPath(); ctx.moveTo(sx, sy); ctx.bezierCurveTo(sx + 9, sy + 7, ex - 9, ey + 7, ex, ey); };
      ctx.save();
      ctx.strokeStyle = 'rgba(10,7,16,.85)'; ctx.lineWidth = 5; path(); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,206,138,.9)'; ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]); ctx.lineDashOffset = -G.time * 18; path(); ctx.stroke(); ctx.setLineDash([]);
      const u = (G.time * 0.45 + (row * 5 + i) * 0.2) % 1;
      ctx.fillStyle = '#fff0c0'; ctx.beginPath();
      ctx.arc(sx + (ex - sx) * u, sy + (ey - sy) * u + Math.sin(u * Math.PI) * 4, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }
  // 第 5 层 → 第 6 层：两行之间的折返走廊，不穿过卡片与底部文字
  ctx.save();
  ctx.strokeStyle = 'rgba(255,206,138,.8)'; ctx.lineWidth = 2;
  ctx.setLineDash([5, 5]); ctx.lineDashOffset = -G.time * 18;
  ctx.beginPath();
  ctx.moveTo(FLOOR_NODES[4].x + FLOOR_NODES[4].w - 14, FLOOR_NODES[4].y + FLOOR_NODES[4].h - 4);
  ctx.lineTo(608, 197); ctx.lineTo(30, 197); ctx.lineTo(30, FLOOR_NODES[5].y);
  ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = '#ffd08a'; ctx.font = 'bold 11px ' + FONT; ctx.textAlign = 'center';
  ctx.fillText('↓', 320, 200);
  ctx.restore();
}
function drawFloorSelect() {
  glassScrim(0.86);
  // V19：模态浮层（设置 / 背包 / 图鉴）打开时，选层节点是不可交互的底层控件，
  //      跳过绘制：既避免它们与浮层玻璃控件产生真实同级重叠，也让暗幕之下保持干净；
  //      浮层关闭后节点照常出现，正常游玩不受影响。
  if (G.settingsOpen || G.codex.open || G.bag.open) return;
  // V65：顶部中央让给收起态灵动岛(y21–53)，标题三行下移到岛下与首排节点(y92)之间的净空带
  ctx.textAlign = 'center'; ctx.font = 'bold 13px ' + FONT;
  softText(tr('selectTitle'), W / 2, 64, '#ffd08a', 4);
  ctx.fillStyle = '#c8b4d0'; ctx.font = '9px ' + FONT; ctx.fillText(tr('selectSub'), W / 2, 77);
  ctx.fillStyle = '#ffe6b0'; ctx.font = 'bold 9px ' + FONT; ctx.fillText(tr('goal', G.wicks), W / 2, 88);
  drawFloorLinks();   // 先画连线，节点随后盖住端点，避免虚线压住「Locked」等文字
  FLOOR_NODES.forEach((n, i) => {
    const f = FLOORS[i];
    const open = (i + 1) <= G.unlocked;                 // 锁定层仍绘制：让玩家知道还有剩下的
    const hov = open && G.selectHover === i;
    const fresh = G.unlockFlash && G.unlockFlash.floor === i + 1 && G.unlockFlash.t > 0;
    glass(n.x, n.y, n.w, n.h, 'card', {
      alpha: open ? (hov ? 0.60 : 0.46) : 0.34,
      dim: open ? 0.70 : 0.86,
      blur: open ? 8 : 4, r: 13,
      tint: open ? [22, 16, 30] : [10, 9, 15],
    });
    ctx.fillStyle = f.color; ctx.globalAlpha = open ? 0.72 : 0.14;
    roundRect(n.x + 9, n.y + 3, n.w - 18, 3, 1.5); ctx.fill(); ctx.globalAlpha = 1;
    if (fresh) {
      ctx.fillStyle = 'rgba(255,215,120,' + (0.14 + Math.sin(G.time * 6) * 0.09).toFixed(3) + ')';
      roundRect(n.x + 2, n.y + 2, n.w - 4, n.h - 4, 12); ctx.fill();
    }
    ctx.textAlign = 'left'; ctx.fillStyle = open ? f.color : '#5c5266'; ctx.font = 'bold 17px ' + FONT;
    ctx.fillText(String(i + 1).padStart(2, '0'), n.x + 9, n.y + 26);
    ctx.fillStyle = open ? '#ffe6c0' : '#6b6076'; ctx.font = 'bold 10px ' + FONT;
    ctx.fillText(T(f), n.x + 9, n.y + 45);
    ctx.fillStyle = open ? '#b9a8c0' : '#5c5266'; ctx.font = '9px ' + FONT;
    if (BAL.BOSS_FLOORS.includes(i + 1)) ctx.fillText('★ ' + tr('bossMark'), n.x + 9, n.y + 62);
    if (i + 1 === 10) ctx.fillText('✦ ' + tr('sealed'), n.x + 9, n.y + 76);
    // V80：本局已通关的层打勾，回到低层时一眼看出这一层进度仍在
    if (open && G.floorCleared[i + 1]) {
      ctx.textAlign = 'right'; ctx.fillStyle = '#8fd8a0'; ctx.font = 'bold 9px ' + FONT;
      ctx.fillText('✓ ' + (LANG === 'en' ? 'CLEARED' : '已通关'), n.x + n.w - 9, n.y + 62);
      ctx.textAlign = 'left';
    }
    if (!open) {
      const lx = n.x + n.w - 24, ly = n.y + 20;
      ctx.fillStyle = 'rgba(160,150,175,.34)';
      ctx.beginPath(); ctx.arc(lx, ly, 5, Math.PI, 0, false); ctx.fill();
      ctx.fillRect(lx - 7, ly, 14, 10);
      ctx.fillStyle = 'rgba(20,15,28,.9)';
      ctx.beginPath(); ctx.arc(lx, ly + 4, 1.6, 0, Math.PI * 2); ctx.fill();
      ctx.font = '9px ' + FONT; ctx.fillStyle = '#7d7088';
      ctx.fillText(tr('locked'), n.x + 9, n.y + 90);
    }
  });
  FLOOR_NODES.forEach((n, i) => { if (i + 1 <= G.unlocked) drawGate(n.x + n.w - 14, n.y + n.h - 4, FLOORS[i].color, true); });
  ctx.textAlign = 'center'; ctx.font = '10px ' + FONT;
  // 临时提示直接占用底部第一行，不新增浮层，避免压住楼层节点与底部说明
  if (G.lockHint > 0) {
    ctx.globalAlpha = Math.min(1, G.lockHint * 2); ctx.font = 'bold 11px ' + FONT;
    softText(tr('floorLockedHint'), W / 2, 320, '#ffd0a0', 8); ctx.globalAlpha = 1;
  } else if (G.unlockFlash && G.unlockFlash.t > 0) {
    ctx.globalAlpha = easeOut(clamp(G.unlockFlash.t / 1.2)); ctx.font = 'bold 11px ' + FONT;
    softText('✦ ' + tr('floorUnlocked', G.unlockFlash.floor), W / 2, 320, '#ffe0a0', 8); ctx.globalAlpha = 1;
  } else {
    ctx.fillStyle = '#9b8aa8'; ctx.fillText(tr('selectHint', G.unlocked), W / 2, 320);
  }
  ctx.fillStyle = '#9b8aa8'; ctx.font = '10px ' + FONT;
  ctx.fillText(tr('bestLine', G.best, G.sideDone.length, G.runs), W / 2, 338);
}
function drawLangButton(b = LANG_BTN) {
  glass(b.x, b.y, b.w, b.h, 'pill', { alpha: 0.46, blur: 6 });
  // V48：语言按钮改为地球图标表达，语言状态用图标颜色区分（不再写"中 / EN"）
  drawBtnIcon('lang', b.x + b.w / 2, b.y + b.h / 2, 9, LANG === 'zh' ? '#ffab4a' : '#8ad4ff', true);
}
// V48：新手教学提示条——位于两块顶部 HUD 之间的中央空隙，绝不与任何控件重叠
function drawTutorialHint() {
  const step = tutCur(); if (!step) return;
  // V48：放在背包栏下方（y=72），避开顶部退出按钮 y10—32 与背包栏 y34—70
  const r = { x: 238, y: 72, w: 158, h: 28 };
  glass(r.x, r.y, r.w, r.h, 'pill', { alpha: 0.52, blur: 6, r: 8 });
  drawBtnIcon(step.icon, r.x + 13, r.y + 13, 7.5, '#ffd08a', true);
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffe6c0';
  const txt = tutHintText(step);
  fitFont(txt, r.w - 25, 9.5, 7);
  ctx.fillText(txt, r.x + 22, r.y + 17);
  // 进度条：当前步 / 总步数
  ctx.fillStyle = 'rgba(255,208,138,.25)'; ctx.fillRect(r.x + 6, r.y + r.h - 3.5, r.w - 12, 2);
  ctx.fillStyle = '#ffd08a'; ctx.fillRect(r.x + 6, r.y + r.h - 3.5, (r.w - 12) * (G.tut.step + 1) / TUT_STEPS.length, 2);
}

// ── 灵动岛通知（顶端常驻玻璃小岛 → 展开面板 → 下拉全屏 → 上滑收回）──────
// open: 收起(0)→展开(1)；big: 展开(0)→全屏(1)。V67 起二者由时间驱动缓动推进。
// 三态均以顶部两 HUD 面板之间的空隙中心为轴（左面板右缘236 / 右面板左缘398 → 中心317）。
let ISLAND_GAP_CX = 317;
// 收起态高度=展开态一半(64/2=32)，围绕中线 dockCY=37 垂直居中；
// big=下滑后的全屏通知页（占满大部分画面，故自动展开不进全屏、3 秒自动收回防遮挡）
const ISLAND = { smallW: 138, smallH: 32, openW: 274, openH: 64, bigW: 592, bigH: 320, top: 8, dockCY: 37 };
function islandRect() {
  const o = G.island.open, b = G.island.big;
  const smallH = ISLAND.smallH;                 // 展开态一半，统一三场景
  const wa = ISLAND.smallW + (ISLAND.openW - ISLAND.smallW) * o;
  const ha = smallH + (ISLAND.openH - smallH) * o;
  const w = wa + (ISLAND.bigW - wa) * b;
  const h = ha + (ISLAND.bigH - ha) * b;
  // 收起态顶边由中线反推(37-16=21)保持垂直居中；展开回 top=8 与双面板齐平，中间线性过渡
  const yDock = ISLAND.dockCY - smallH / 2, yOpen = ISLAND.top;
  const y = yDock + (yOpen - yDock) * o;
  // V62：收起态两端半圆的胶囊（r=h/2）；展开/全屏态圆角收敛为适中值，随 o 平滑过渡
  const rDock = h / 2, rGrown = 12 + b * 10;
  return { x: ISLAND_GAP_CX - w / 2, y, w, h, r: rDock + (rGrown - rDock) * o };
}
// 教程步骤短标签（岛收起态用「图标 + 简短状态文字」表达当前进度，完整句子仍在展开态）
const TUT_SHORT = {
  enter: ['进门', 'Enter'], move: ['移动', 'Move'], attack: ['攻击', 'Attack'],
  guard: ['格挡', 'Guard'], skill: ['技能', 'Skill'], clear: ['清房', 'Clear'],
  reward: ['领奖', 'Reward'], done: ['完成', 'Done'],
};
function tutShort(step) {
  if (!step) return '';
  const pair = TUT_SHORT[step.key] || ['', ''];
  return LANG === 'en' ? pair[1] : pair[0];
}
// V62：有通知显示通知正文；无通知时教程中显示当前步骤完整提示、否则显示楼层——让「点击展开」始终有内容
function islandText() {
  if (G.toast.t > 0 && G.toast.text) return G.toast.dyn ? tr.apply(null, G.toast.dyn) : G.toast.text;
  const cur = tutCur();
  if (cur) return tutHintText(cur);
  return tr('floorLabel', G.floor);
}
function islandIcon() {
  if (G.toast.t > 0 && G.toast.text) return G.toast.icon || 'star';   // V81：机制提示带专属符号
  const cur = tutCur();
  return cur ? cur.icon : 'gem';
}
// V60：收起态岛的「当前状态」——教程中显示步骤图标+短标签，否则显示楼层；精简为一行
function islandDockState() {
  const dock = islandLayer && islandLayer.dockState(); if (dock) return dock;   // V77：收起态常驻「层数·灯芯」
  const t = G.tut;
  if (t && t.on && t.step < TUT_STEPS.length) {
    const step = TUT_STEPS[t.step];
    return { icon: step.icon, title: tutShort(step) };
  }
  return { icon: 'gem', title: tr('floorLabel', G.floor) };
}
// V72：岛形变期的玻璃——实时模糊 + 不掉帧两者兼得。
//   磨砂：每帧按「当前矩形」重新采样场景（frostedIslandLive 用复用槽位，不 new canvas / 不进缓存），
//         所以玻璃后方内容始终实时跟随，不再像 V71 那样冻结成静态色块。
//   皮肤：内联渐变，不建离屏 canvas、不 shadowBlur（皮肤是纯色层，与场景无关，无需实时重算）。
//   静止端点仍走完整 glass()，保证像素基线不变；形变期外晕省略肉眼不可辨（仅 ~0.5s）。
let _islSkin = null;   // V72：形变期皮肤烘焙槽位
function drawIslandGlassAnim(r, alpha, rgb, frost, blur) {
  // ① 实时磨砂：按当前岛矩形采样它下方正在变化的场景（节流 30fps 跟随）
  const fro = frostedIslandLive(r.x, r.y, r.w, r.h, blur, frost);
  // ② 皮肤烘焙到「展开态」固定尺寸的离屏图，只按样式档（alpha/rgb 量化）复用——
  //   皮肤与场景无关、是纯色渐变层，拉伸到任意外形都无损；形变期不再每帧建 3 个渐变。
  //   圆角不在图内裁剪，而在主画布统一 clip（下面），保证逐帧变化的圆角精确。
  // V74：形变期 body 与静止态 glassPanel 统一——alpha 同样乘 GLASS_TRANS，
  //   否则提透后两端亮度差被放大，形变→静止切换出现可见跳变。
  // V76：形变期皮肤只烘焙「中性」层（与光无关，样式档复用）；真实光源增量每帧实时叠加，
  //   随岛形变连续跟随光源，不进 key、不量化、不烘焙。
  const bodyAlpha = alpha * GLASS_TRANS;
  const sKey = bodyAlpha.toFixed(3) + '|' + rgb;
  if (!_islSkin || _islSkin.key !== sKey) {
    const bw = ISLAND.openW, bh = ISLAND.openH, pad = 2;
    const cv = _islSkin ? _islSkin.cv : document.createElement('canvas');
    cv.width = Math.ceil((bw + pad * 2) * RS); cv.height = Math.ceil((bh + pad * 2) * RS);
    const c = _islSkin ? _islSkin.c : cv.getContext('2d');
    c.setTransform(RS, 0, 0, RS, pad * RS, pad * RS);
    c.clearRect(0, 0, bw, bh);
    c.fillStyle = 'rgba(16,12,26,' + (Math.min(0.14, 0.24 * 0.22) * GLASS_TRANS).toFixed(3) + ')';
    c.fillRect(0, 0, bw, bh);
    const body = c.createLinearGradient(0, 0, 0, bh);
    body.addColorStop(0, 'rgba(' + rgb + ',' + (bodyAlpha * 0.32).toFixed(3) + ')');
    body.addColorStop(0.5, 'rgba(' + rgb + ',' + (bodyAlpha * 0.48).toFixed(3) + ')');
    body.addColorStop(1, 'rgba(26,20,38,' + (bodyAlpha * 0.42).toFixed(3) + ')');
    c.fillStyle = body; c.fillRect(0, 0, bw, bh);
    const topH = Math.min(34, bh * 0.5);
    const top = c.createLinearGradient(0, 0, 0, topH);
    top.addColorStop(0, 'rgba(255,246,226,.30)'); top.addColorStop(0.4, 'rgba(255,242,218,.08)');
    top.addColorStop(1, 'rgba(255,242,218,0)');
    c.fillStyle = top; c.fillRect(0, 0, bw, topH);
    _islSkin = { cv, c, key: sKey, sw: bw, sh: bh };
  }
  // ③ 统一裁剪圆角后，磨砂 + 中性皮肤各 1 次 drawImage 铺到当前外形（形变期每帧固定 2 次）
  ctx.save();
  roundRect(r.x, r.y, r.w, r.h, r.r); ctx.clip();
  const prevSmooth = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = true;
  ctx.globalAlpha = GLASS_FROST_A0 + GLASS_FROST_A1 * clamp(frost, 0, 1);
  ctx.drawImage(fro.cv, 0, 0, fro.sw, fro.sh, r.x, r.y, r.w, r.h);  // 实时磨砂
  ctx.globalAlpha = 1;
  ctx.drawImage(_islSkin.cv, r.x - 2, r.y - 2, r.w + 4, r.h + 4);    // 中性皮肤
  ctx.imageSmoothingEnabled = prevSmooth;
  // V76：真实光源连续增量——光斑随岛形变与光源位置实时滑动
  paintGlassLight(ctx, r.x, r.y, r.w, r.h, glassLight(r.x, r.y, r.w, r.h));
  ctx.restore();
}
function drawIsland() {
  if (G._collectRects) return;   // V66：岛本体不注册（覆盖层），退出键已删除无控件需审计
  if (G.scene === 'loading' || G.scene === 'cover' || G.scene === 'intro') return;
  const r = islandRect(), isl = G.island, o = isl.open, b = isl.big;
  const cx = ISLAND_GAP_CX;
  ctx.save();
  // V69：玻璃按 o 连续插值——收起(hud) / 展开(pill) / 全屏 三态参数在端点完全对齐：
  //   o=0 → alpha .30 / blur 8 / tint[46,44,58] / frost .58（原收起态）
  //   o=1 → alpha .38 / blur 9 / tint[40,34,40] / frost .40（原展开态）
  //   b=1 → tint[34,30,48] / frost .50（原全屏态）
  //   不再因 hasNotice 从收起态玻璃硬跳到展开态玻璃，通知到来即从当前样式平滑长开。
  const gAlpha = 0.30 + o * 0.08, gBlur = 8 + o;
  const gTint = b > 0.3 ? [34, 30, 48] : [46 - 6 * o, 44 - 10 * o, 58 - 18 * o];
  const gFrost = 0.58 - 0.18 * o + b * 0.10;
  // V71：形变中（open/big 未收敛）走轻量玻璃，避免逐帧重建缓存导致掉帧；静止端点走完整 glass 保像素。
  const morphing = (o > 0.001 && o < 0.999) || (b > 0.001 && b < 0.999);
  if (morphing) {
    drawIslandGlassAnim(r, gAlpha, gTint.join(','), gFrost, gBlur);
  } else {
    glass(r.x, r.y, r.w, r.h, 'pill', {
      alpha: gAlpha, blur: gBlur, r: r.r, tint: gTint, frost: gFrost
    });
  }
  const fullA = easeSmoother(clamp((b - 0.3) / 0.7, 0, 1));   // V70：全屏态总进度走 C2 平滑，无折角
  const midY = r.y + r.h / 2;
  // V67：展开末尾的弹性缩放——只作用于岛「内容」，不改玻璃几何/命中，围绕岛中心轻微过冲
  const contentScale = 1 + isl.pop;
  if (contentScale !== 1) {
    ctx.translate(cx, midY); ctx.scale(contentScale, contentScale); ctx.translate(-cx, -midY);
  }
  // ── V69 收起态内容（图标 + 状态短标签）：随 o 平滑淡出，与展开态正文交叉溶解 ──
  //   修复「展开前先自动收回」：此前 hasNotice 为真时整块跳过收起态内容，
  //   通知触发瞬间只剩一个空胶囊（观感=收起态被瞬间收回）；现在它连续淡出，
  //   全程画面都有内容，收起→展开是同一条内容的生长而非「先清空再重画」。
  const dockA = easeSmoother(clamp((0.42 - o) / 0.42, 0, 1)) * (1 - fullA);
  if (dockA > 0.01) {
    ctx.globalAlpha = dockA;
    const st = islandDockState();
    const iconCX = cx - 24;    // 收起态内容居中（退出键已删）
    drawBtnIcon(st.icon, iconCX, midY, 9, '#ffd08a', true);
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffe6c0'; ctx.font = 'bold 11px ' + FONT;
    ctx.fillText(st.title, iconCX + 12, midY);
  }
  // 内容统一透明度：文字随展开淡入。图标/文案各算一次，展开态与全屏态复用
  const textA = easeSmoother(clamp((o - 0.28) / 0.72, 0, 1));
  const txt = islandText(), icon = islandIcon();
  // V67：单行内容先退场、再逐层揭示全屏内容，避免两段标题同时出现造成重叠
  const expandOut = easeSmoother(clamp((b - 0.05) / 0.34, 0, 1));
  if (textA > 0.01) {
    // ── 展开态：左侧星标 + 单行通知文字；随 b 增大淡出，交给全屏布局 ──
    ctx.globalAlpha = textA * (1 - expandOut);
    if (ctx.globalAlpha > 0.01) {
      drawBtnIcon(icon, r.x + 19, r.y + r.h / 2, 7, '#ffd08a', true);
      ctx.fillStyle = '#ffe9c2'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      fitFont(txt, r.w - 56, 13, 9);
      softText(txt, r.x + 34, r.y + r.h / 2, '#ffe9c2', 8);
    }
    // ── 全屏态：分级揭示，像「整个提示框」长出来——图标先弹入 → 标题上浮 → 副提示淡入 ──
    if (fullA > 0.01) {
      // 图标：easeOutBack 过冲放大，最先出现（单行退场后立即接管）
      const iconP = clamp((b - 0.30) / 0.30, 0, 1), iconE = easeOutBack(iconP);
      if (iconE > 0.01) {
        ctx.globalAlpha = textA * clamp(iconP * 2.2, 0, 1);
        drawBtnIcon(icon, cx, midY - 56, 26 * iconE, '#ffd08a', true);
      }
      // 标题：随后淡入并轻微上浮
      const titleP = clamp((b - 0.48) / 0.34, 0, 1), titleE = easeOut(titleP);
      if (titleE > 0.01) {
        ctx.globalAlpha = textA * titleE;
        ctx.fillStyle = '#ffe9c2'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        fitFont(txt, r.w - 60, 26, 13);
        softText(txt, cx, midY + 6 + (1 - titleE) * 10, '#ffe9c2', 10);
      }
      // 副提示：最后淡入
      const hintP = clamp((b - 0.70) / 0.26, 0, 1);
      if (hintP > 0.01) {
        ctx.globalAlpha = textA * easeOut(hintP);
        ctx.fillStyle = '#c8b8d0'; ctx.font = '11px ' + FONT;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(LANG === 'en' ? 'Swipe up to close' : '上滑收回', cx, midY + 46);
        // 左上「收起」箭头：暗示可上滑 / 点击收回
        drawBtnIcon('chevL', r.x + 24, r.y + 24, 8, '#c8b8d0', true);
      }
      ctx.globalAlpha = textA;
    }
    ctx.globalAlpha = 1;
  }
  // 小白条（drag handle）：展开态在底部提示可下滑展开全屏；全屏态保留底部提示上滑收回
  if (o > 0.25) {
    const barA = clamp((o - 0.25) / 0.5, 0, 1) * 0.9;
    ctx.globalAlpha = barA;
    ctx.fillStyle = '#f4e8d6';
    // 展开态：底部白条（下方留有下滑空间，暗示可下滑展开全屏）
    ctx.globalAlpha = barA * (1 - fullA);
    if (ctx.globalAlpha > 0.01) { roundRect(cx - 15, r.y + r.h - 8, 30, 3, 1.5); ctx.fill(); }
    // 全屏态：底部白条常显（上滑收回手势锚点）
    ctx.globalAlpha = barA * fullA;
    if (ctx.globalAlpha > 0.01) { roundRect(cx - 18, r.y + r.h - 12, 36, 3.5, 1.75); ctx.fill(); }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}
function drawOverlay() {
  ctx.textAlign = 'center';
  if (G.scene === 'paused') {
    drawPanel(180, 108, 280, 144, tr('paused'), tr('pausedHint'), 'pause');
    drawButton(BTN_SETTING, G.settings.whisper ? 'ghost' : 'cross', '#8ad4ff', true, true);
    ctx.fillStyle = '#9b8aa8'; ctx.font = '10px ' + FONT;
    ctx.fillText(tr('fallOnly'), W / 2, 240);
  } else if (G.scene === 'gameover') {
    drawPanel(140, 46, 360, 278, G.won ? tr('endingTitle') : tr('gameover'), null, G.won ? 'lamp' : 'ghost');
    if (G.won) {
      ctx.fillStyle = '#ffe6b0'; ctx.font = 'bold 13px ' + FONT;
      ctx.fillText(G.endingChoice === 1 ? tr('endingStay') : tr('endingLine'), W / 2, 120);
      ctx.fillStyle = '#e8d6b0'; ctx.font = '12px ' + FONT;
      ctx.fillText(tr('goStats', BAL.MAX_FLOOR, G.level, G.wicks), W / 2, 164);
      ctx.fillText(tr('goStats2', G.kills, G.best), W / 2, 186);
      ctx.fillStyle = '#9b8aa8'; ctx.font = '11px ' + FONT;
      ctx.fillText(tr('memoryKeep'), W / 2, 216);
    } else {
      ctx.fillStyle = '#ff9a7a'; ctx.font = 'bold 13px ' + FONT;
      ctx.fillText(G.gameoverFirst ? tr('deathFirst') : tr('deathLater'), W / 2, 98);
      ctx.fillStyle = '#e8d6b0'; ctx.font = '12px ' + FONT;
      ctx.fillText(tr('goStats', G.floor, G.level, G.wicks), W / 2, 124);
      ctx.fillText(tr('goStats2', G.kills, G.best), W / 2, 142);
      ctx.fillStyle = '#9b8aa8'; ctx.font = '10px ' + FONT;
      ctx.fillText(tr('memoryKeep'), W / 2, 164);
      // 合规清单 C：普通「重组」按钮为主位（更大、在上方）；奖励视频按钮为次位（更小、在下方、带影片图标、非绿）
      drawButton(BTN_RETRY_MAIN, 'retry', '#9fe08a');
      drawButton(BTN_MEMSOLID, 'videoMemory', '#ffd76e', G.rewardedUsed < BAL.REWARD_MAX, true, true);
      ctx.fillStyle = '#8f7f96'; ctx.font = '9px ' + FONT;
      ctx.fillText(tr('memorySolidDesc'), W / 2, 296);
    }
    if (G.won) {
      ctx.fillStyle = '#ffe0a0'; ctx.font = 'bold 14px ' + FONT; ctx.fillText(tr('retry'), W / 2, 300);
      ctx.fillStyle = '#9b8aa8'; ctx.font = '10px ' + FONT; ctx.fillText(tr('backHint'), W / 2, 318);
    } else {
      ctx.fillStyle = '#9b8aa8'; ctx.font = '10px ' + FONT; ctx.fillText(tr('backHint'), W / 2, 314);
    }
  } else if (G.scene === 'ending') {
    drawPanel(120, 60, 400, 250, tr('endingTitle'), null, 'lamp');
    ctx.fillStyle = '#ffd76e'; ctx.font = 'bold 26px ' + FONT; ctx.fillText('✦', W / 2, 140);
    ctx.fillStyle = '#ffe6b0'; ctx.font = 'bold 13px ' + FONT; ctx.fillText(tr('endingLine'), W / 2, 176);
    if (G.endingEgg) {
      ctx.fillStyle = '#9b8aa8'; ctx.font = '10px ' + FONT; ctx.fillText(tr('endingEgg'), W / 2, 206);
      drawButton(BTN_END_A, 'exit', '#9fe08a');
      drawButton(BTN_END_B, 'lamp', '#ffd76e');
    } else {
      ctx.fillStyle = '#9b8aa8'; ctx.font = '10px ' + FONT; ctx.fillText(tr('insertWick') + ' · ' + tr('introSkip'), W / 2, 226);
    }
  }
}

function render() {
  resetCtxState();                 // V18：每帧从干净绘图状态开始，杜绝跨帧状态泄漏
  ctx.setTransform(RS, 0, 0, RS, 0, 0);
  ctx.save();
  try {
    ctx.clearRect(0, 0, W, H);
    if (G.scene === 'loading') { drawLoading(); return; }  // finally 负责 restore
    const bg = IMG.bg;
    if (bg && bg.complete && bg.naturalWidth) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(bg, 0, 0, W, H);
      ctx.imageSmoothingEnabled = false;
    } else { ctx.fillStyle = '#3a2430'; ctx.fillRect(0, 0, W, H); }
    // V80：背景「减噪」——原砖墙贴图高频纹理在小屏上和角色 / 弹幕抢注意力。
    //   纯色覆盖把整体对比压到约 60%，再叠一层中心柔光把视线收进战斗区；
    //   不用 ctx.filter（Inspector / WebView 兼容性差），也不动任何内嵌贴图资源。
    ctx.fillStyle = 'rgba(10,8,22,.34)'; ctx.fillRect(0, 0, W, H);
    if (VIS_CACHE_ON) {
      if (!VCACHE.bgFocus) VCACHE.bgFocus = gradientPlate('bgFocus', W, H, (c2, lw, lh) => {
        const g = c2.createRadialGradient(W / 2, H * 0.46, 40, W / 2, H * 0.46, 380);
        g.addColorStop(0, 'rgba(30,22,48,.10)');
        g.addColorStop(0.55, 'rgba(12,9,26,.20)');
        g.addColorStop(1, 'rgba(6,4,16,.46)');
        c2.fillStyle = g; c2.fillRect(0, 0, lw, lh);
      });
      blitPlate(VCACHE.bgFocus, 0, 0, W, H);
    }
    const noWorld = G.scene === 'select' || G.scene === 'cover';
    if (!noWorld) {
      ctx.save();
      // V70：非线性镜头冲击——缩放在画面中心 punch-in 再 easeOutBack 回弹（尾部轻微过冲=recoil），
      //   顿挫位移沿击退方向起手最大、easeOut 快收。两者均在有限时长内精确归零，静止时零变换。
      const im = G.impact;
      if (im.zT < im.zDur) {
        const zu = clamp(im.zT / im.zDur, 0, 1);
        const zoom = 1 + im.zPeak * 0.05 * (1 - easeOutBack(zu));
        if (zoom !== 1) { ctx.translate(W / 2, H / 2); ctx.scale(zoom, zoom); ctx.translate(-W / 2, -H / 2); }
      }
      if (im.kT < im.kDur) {
        const ku = clamp(im.kT / im.kDur, 0, 1);
        const kick = im.kMag * (1 - easeOut(ku)) * 9;
        ctx.translate(im.kx * kick, im.ky * kick);
      }
      if (G.shake > 0) {
        // V54：阻尼振荡式震屏——正弦主导（有回弹方向）+ 少量随机噪声，
        //   幅度经 easeOut 包络随强度收敛，取代逐帧纯随机的机械抖动
        const ph = G.time * 82, amp = G.shake * easeOut(clamp(G.shake / 9, 0, 1));
        ctx.translate((Math.sin(ph) * 0.66 + rand(-0.34, 0.34)) * amp,
                      (Math.cos(ph * 1.31) * 0.52 + rand(-0.34, 0.34)) * amp);
      }
      drawWorld(); ctx.restore();
    }
    // V22：全屏暗角预渲染成 1:1 物理像素离屏图，每帧只 1 次 drawImage
    if (VIS_CACHE_ON) {
      if (!VCACHE.vignette) VCACHE.vignette = gradientPlate('vignette', W, H, (c2, lw, lh) => {
        const g = c2.createRadialGradient(W / 2, H / 2, 130, W / 2, H / 2, 420);
        g.addColorStop(0, 'rgba(8,6,20,0)'); g.addColorStop(1, 'rgba(8,6,20,.52)');
        c2.fillStyle = g; c2.fillRect(0, 0, lw, lh);
      });
      blitPlate(VCACHE.vignette, 0, 0, W, H);
    } else {
      if (!VIGNETTE) {
        VIGNETTE = ctx.createRadialGradient(W / 2, H / 2, 130, W / 2, H / 2, 420);
        VIGNETTE.addColorStop(0, 'rgba(8,6,20,0)'); VIGNETTE.addColorStop(1, 'rgba(8,6,20,.52)');
      }
      ctx.fillStyle = VIGNETTE; ctx.fillRect(0, 0, W, H);
    }
    if (G.flash > 0) {
      // V54：闪白强度走缓入幂曲线——起手最亮、随后急速收干净，冲击更脆不过曝
      ctx.fillStyle = 'rgba(255,244,220,' + (Math.pow(clamp(G.flash / 0.5, 0, 1), 1.4) * 0.34) + ')'; ctx.fillRect(0, 0, W, H);
    }
    GLASS.frame++;
    buildLightField();        // V76：每帧从场景真实发光体构建光源场（供所有玻璃实时受光）
    glassSnapshot();
    GLASS.needSnap = false;

    // V18 场景入场：三组 UI 依次由下向上滑入，文字与控件同组变换、绝不错位
    const group = (t, fn) => {
      if (G._collectRects) { fn(); return; }   // 审计模式跳过过渡，保证控件矩形完整
      if (t <= 0.002) return;
      if (t >= 0.999) { fn(); return; }
      ctx.save(); ctx.translate(0, (1 - t) * 11); fn(); ctx.restore();
    };
    // V23：交易窗口打开时隐藏 playing 的 HUD / 背包栏 / 技能栏，
    //   让独立玻璃窗口独占画面，也与零遮挡审计一致（浮层与 HUD 不做同级叠加）。
    const tradeUI = !G.trade.open;
    group(sceneEnter(0), () => { if (G.scene === 'playing' && tradeUI) drawHUD(); });
    group(sceneEnter(UIA.STAGGER), () => { if ((G.scene === 'playing' || G.scene === 'hub') && tradeUI) drawInventory(); });
    group(sceneEnter(UIA.STAGGER * 2), () => {
      if (G.scene === 'cover') drawCover();
      if (G.scene === 'intro') drawIntro();
      if (G.scene === 'select') drawFloorSelect();
      if (G.scene === 'hub') { drawHub(); drawPlayerWorld(0); }  // V39：主角画在门之上，进门动画不被压
      if (G.scene === 'settle') drawSettle();
      if (G.scene === 'room') drawRoomPanel();
      if (G.scene === 'story') drawStoryBox();
      drawOverlay();
      // V59：新手教程状态与退出按钮已整合进收起态灵动岛（drawIsland），此处不再单独绘制，避免重叠
      if (G.scene !== 'intro' && G.scene !== 'cover' && !G.fade) drawSettingsButton();
    });
    modalLayer('settings', G.settingsOpen, drawSettingsPanel);
    modalLayer('bag', G.bag.open, drawBag);
    modalLayer('codex', G.codex.open, drawCodex);
    modalLayer('trade', G.trade.open, drawTrade);
    drawRewardConfirm();   // V44：奖励房领取确认框（顶层模态）
    drawIsland();          // 灵动岛通知：顶端常驻小岛 / 展开 / 放大，浮于所有内容之上
    // V18 分区柔光幕：画面自上而下依次点亮，形成连续的入场过渡（过场 fade / 审计时不叠加）
    if (!G._collectRects && !G.fade && G.ui.sceneIn < UIA.IN) {
      const eg = ctx.createLinearGradient(0, 0, 0, H);
      for (let i = 0; i <= 12; i++) {
        const dl = (i / 12) * UIA.STAGGER * 2;
        const a = (1 - easeOut(clamp((G.ui.sceneIn - dl) / (UIA.IN - dl), 0, 1))) * 0.60;
        eg.addColorStop(i / 12, 'rgba(9,7,18,' + a.toFixed(3) + ')');
      }
      ctx.fillStyle = eg; ctx.fillRect(0, 0, W, H);
    }
    drawFade();
    if (G._showRects) {
      ctx.save();
      for (const r of G._rects) {
        ctx.strokeStyle = 'rgba(255,0,200,.95)'; ctx.lineWidth = 1 / RS;
        ctx.strokeRect(r.x, r.y, r.w, r.h);
      }
      ctx.restore();
    }
  } finally {
    ctx.restore();               // 即使绘制抛异常也一定配对，状态栈不泄漏、主循环不中断
  }
}

// ─── V77：灵动岛 Poki 适配层（依赖全部就绪后实例化）───────────────
islandLayer = new IslandPokiLayer({
  G, showToast, poki: Poki, sdk,
  lang: () => LANG, isTouch: IS_TOUCH, tutSteps: TUT_STEPS.length,
  rotateTip: document.getElementById('rotate'),
  hooks: {
    enterFirstRoom() {                 // 跳过 cover / intro / select，直达首间房
      if (tryResumeSavedRun()) {       // V81：有合法存档 → 「继续上一局」，落回存档层通道
        resize();
        return;
      }
      resetRun(false); G.scene = 'hub'; startFloor(1);
      G.toast = { text: '', t: 0, dur0: 0, dyn: null };   // V79：清掉「第 1 层」原生提示让位首气泡；补齐字段避免读到 undefined
      enterRoom(0);
      resize();                         // 应用 viewport + 岛几何（桌面值不变，竖屏避让刘海）
    },
    onGlassProfile(p) {                 // 移动端玻璃降级，写回闭包变量
      AMBIENT_ON = p.ambient; GLASS_LITE = p.lite; FROST_TTL = p.frostTTL;
      FROST_TTL_DYN = p.dynTTL; ISL_FROST_TTL = p.islTTL;
      GLASS.compOn = p.compOn; invalidateGlass();
    },
    onUnlockTier(t) { G.unlockTier = t; },
  },
});
resize();   // 实例化后应用一次 viewport + 岛几何

// ───────────────────── 18. 主循环 / 启动 ─────────────────────
let lastTime = 0;
function frame(ts) {
  const raw = lastTime ? (ts - lastTime) / 1000 : 0;
  lastTime = ts;
  const dt = Math.min(0.033, raw);       // 物理 / 战斗逻辑步长保持受控，避免大步长穿透
  const visualDt = Math.min(0.12, raw);  // V17：视觉时钟按真实时间，慢帧下动画不再被拖成慢动作
  try { update(dt, visualDt); render(); }
  catch (err) {
    // V18：任何一帧异常都不得中断主循环；记录供自检，下一帧从干净状态完整重绘
    if (G.renderErrors.length < 20) G.renderErrors.push(String(err && err.message || err));
    resetCtxState();
  }
  requestAnimationFrame(frame);
}
resize(); requestAnimationFrame(frame);
Poki.init(() => {
  loadAssets(p => { G.loadProgress = p; })
    .catch(() => { G.loadProgress = 1; })   // V79：贴图缺失也要进游戏，drawImg 有兜底
    .then(() => {
      Poki.loadingFinished();
      try { Poki.placePill(); } catch (e) {}
      try { ensureSprite(); ensureBossSprite(); ensureWeaponSheet(); } catch (e) {}
      try { islandLayer.boot(); } catch (e) { startCover(); }   // 适配层异常时退化到原生封面，绝不白屏
    });
});

// 自动化验证钩子：仅在 ?test=1 时挂载，正常游玩不暴露、不发任何请求
if (String(location.search).indexOf('test=1') >= 0) {
  window.__echo = {



    state: () => ({ scene: G.scene, floor: G.floor, wicks: G.wicks, exp: G.exp, level: G.level,
      hp: G.player ? Math.ceil(G.player.hp) : 0, roomIdx: G.roomIdx, sealed: G.player ? G.player.seals : {},
      talents: G.player ? G.player.talents : [], sides: G.sideDone, rewardedUsed: G.rewardedUsed,
      roomDone: !!(G.room && G.room.done), roomExitOpen: !!(G.room && G.room.exitOpen),
      walking: !!G.walk, px: G.player ? +G.player.x.toFixed(1) : -1,
      _diag: { enemies: G.enemies.length, spawnQ: G.spawnQueue.length, input: G.inputEnabled,
        waveT: +G.waveClearTimer.toFixed(2), roomType: G.room && G.room.type } }),
    killAll: () => { for (const e of G.enemies) { e.hp = 0; e.dead = true; } },
    // QA：彻底清场（含待生成队列），用于验证房间清空后的退出逻辑
    clearRoomEnemies: () => { G.spawnQueue.length = 0; for (const e of G.enemies) { e.hp = 0; e.dead = true; } return G.enemies.length; },
    addExp: n => gainExp(n),
    // V48：新手教学自检
    tutState: () => ({ on: !!(G.tut && G.tut.on), step: G.tut ? G.tut.step : -1,
      total: TUT_STEPS.length, key: tutCur() ? tutCur().key : null,
      seen: G.tut ? { ...G.tut.seen } : {}, hint: tutHintText(tutCur()),
      doors: G.doors.map(d => d.type) }),
    tutMark: k => { tutMark(k); return window.__echo.tutState(); },
    tutIcons: () => TUT_STEPS.map(s => ({ key: s.key, icon: s.icon })),
    tutResetHook: () => { tutStart(); return window.__echo.tutState(); },
    // V48：按钮图标自检——列出各场景按钮的图标键（审计矩形 label 即图标名）
    btnIcons: () => (G._rects || []).filter(r => r.t === 'btn').map(r => r.label),
    setFloor: n => { G.best = Math.max(G.best, n); startFloor(n); },
    unlocked: () => G.unlocked,
    unlock: n => unlockFloor(n),
    resetUnlock: () => resetUnlock(),
    lockHint: () => G.lockHint,
    inv: () => ({ weapons: G.inventory.weapons, log: G.inventory.log, view: invView() }),
    invBar: () => ({ bar: { ...INV.bar }, btn: { ...INV.btn }, slots: 1 + INV.showMats + 1,
      matSlots: INV.showMats, btnW: INV.btnW, viewMats: invView().materials.length,
      iconOnly: true, iconStyle: 'backpack-glass',
      aligned: INV.btn.x + INV.btn.w === INV.bar.x + INV.bar.w }),
    // V18：连续过渡 / 健壮性自检
    uiAnim: () => ({ sceneIn: +G.ui.sceneIn.toFixed(3), in: UIA.IN, modal: UIA.MODAL,
      layers: Object.fromEntries(Object.entries(G.ui.layers).map(([k, v]) =>
        [k, { t: +v.t.toFixed(3), target: v.target }])),
      bagHover: +G.ui.bagHover.toFixed(3),
      hpShown: G.ui.hpShown === null ? null : +G.ui.hpShown.toFixed(1) }),
    renderErrors: () => G.renderErrors.slice(),
    // V54：缓动曲线自检——采样各曲线在 0/.25/.5/.75/1 的取值，验证非线性单调
    easeProbe: () => {
      const at = [0, 0.25, 0.5, 0.75, 1];
      const curve = fn => at.map(u => +fn(u).toFixed(4));
      return {
        at, easeOut: curve(easeOut), easeIn: curve(easeIn), easeInOut: curve(easeInOut),
        easeOutBack: curve(easeOutBack), easeOutElastic: curve(easeOutElastic),
        // V70：五次 smootherstep（C2）+ Hermite 起点速度为 0 时仍退化为三次 smoothstep
        easeSmoother: curve(easeSmoother),
        easeSmootherD: at.map(u => +easeSmootherD(u).toFixed(4)),
        easeSmootherDD: at.map(u => +easeSmootherDD(u).toFixed(4)),
        hermite0: at.map(u => +hermite(u, 0, 1, 0, 1).toFixed(4)),
      };
    },
    // V73：帧率无关衰减自检——同一 k 在 60/30/144fps 的单帧因子，验证「每秒衰减量」恒定
    motionProbe: () => {
      const ks = [0.94, 0.84, 0.86];
      const at60 = 1 / 60, at30 = 1 / 30, at144 = 1 / 144;
      return {
        UIA: { ...UIA },
        // 60fps 单帧因子必须精确等于 k（保证既有像素基线不变）
        base: ks.map(k => +frameDecay(k, at60).toFixed(6)),
        // 30fps 一帧 = 60fps 两帧的衰减量；144fps 一帧 = 60fps 0.4167 帧
        at30: ks.map(k => +frameDecay(k, at30).toFixed(6)),
        at30Squared: ks.map(k => +Math.pow(frameDecay(k, at60), 2).toFixed(6)),
        at144: ks.map(k => +frameDecay(k, at144).toFixed(6)),
        // 通用采样：frameDecay(0.9, dt) 单调、端点 1→<1
        decayCurve: [0, at144, at60, at30, 0.25].map(dt => +frameDecay(0.9, dt).toFixed(5)),
      };
    },
    // V70：物理常量自检——重力拉高后跳高保持不变
    physics: () => ({ gravity: GRAVITY, jumpV: JUMP_V, hopV: AI.HOP_V,
                      jumpH: +(JUMP_V * JUMP_V / (2 * GRAVITY)).toFixed(2),
                      hopH: +(AI.HOP_V * AI.HOP_V / (2 * GRAVITY)).toFixed(2),
                      fallImpact: 304 }),
    // V70：打击冲击动画自检——两段计时/强度/方向 + 当前镜头缩放与顿挫位移
    hitFx: () => {
      const im = G.impact;
      const zu = clamp(im.zT / im.zDur, 0, 1), ku = clamp(im.kT / im.kDur, 0, 1);
      return { zT: +im.zT.toFixed(3), zDur: im.zDur, zPeak: +im.zPeak.toFixed(3),
               kT: +im.kT.toFixed(3), kDur: im.kDur, kMag: +im.kMag.toFixed(3),
               kx: im.kx, ky: im.ky,
               zoom: +(1 + im.zPeak * 0.05 * (1 - easeOutBack(zu))).toFixed(4),
               kick: +(im.kMag * (1 - easeOut(ku)) * 9).toFixed(3),
               hitstop: +G.hitstop.toFixed(3), shake: +G.shake.toFixed(2) };
    },
    triggerImpact: (p, dx, dy) => { triggerImpact(+p || 0, +dx || 0, +dy || 0); return window.__echo.hitFx(); },
    png: () => canvas.toDataURL('image/png'),   // V44：QA 截图钩子
    // QA：命中冲击探针——在指定敌人处构造 spark，冻结进度 prog 同步渲染，返回裁剪 png
    hitProbe: (prog, big) => {
      if (!G.player) return null;
      G.effects.length = 0; G.particles.length = 0; G.texts.length = 0;
      const ex = 430, ey = GROUND_Y - 8, p = G.player;
      const dur = big ? 0.26 : 0.18;
      addEffect('spark', ex, ey - 12 * 1.9, dur,
        { radius: big ? 26 : 15, color: '#fff2d0', big: !!big });
      G.effects[0].t = Math.min(0.999, prog) * dur;
      addEffect('ring', ex, ey - 12 * 1.9, 0.3, { radius: 24, color: '#fff2d0', thick: true });
      G.effects[1].t = Math.min(0.999, prog) * 0.3;
      render();
      return { prog, big: !!big, px: ex * 2, py: (ey - 12 * 1.9) * 2, png: canvas.toDataURL('image/png'),
               hitstop: +G.hitstop.toFixed(3), shake: +G.shake.toFixed(1) };
    },
    clearRenderErrors: () => { G.renderErrors.length = 0; return 0; },
    ctxState: () => { const c = canvas.getContext('2d'); return { align: c.textAlign,
      baseline: c.textBaseline, alpha: +c.globalAlpha.toFixed(3), shadow: c.shadowBlur }; },
    setPtr: (x, y) => { G.ptr = (x === null || y === null) ? null : { x, y }; return G.ptr; },
    resetSceneIn: () => { G.ui.sceneIn = 0; return G.ui.sceneIn; },
    openModal: (k, on) => { if (k === 'settings') G.settingsOpen = !!on;
      else if (k === 'codex') { G.bag.open = false; G.codex.open = !!on; }
      else if (k === 'bag') { G.codex.open = false; G.bag.open = !!on; } return true; },
    // V17 性能基准：稳定态单帧渲染耗时（ms）；frostTTL(1) 可切回「每帧重算」做 A/B 对比
    benchRender: n => {
      const N = Math.max(1, Math.min(240, n | 0)), t0 = performance.now();
      for (let i = 0; i < N; i++) { G.time += 0.016; render(); }
      return +((performance.now() - t0) / N).toFixed(3);
    },
    frostTTL: n => { FROST_TTL = Math.max(1, Math.min(30, n | 0)); return FROST_TTL; },
    clearFrost: () => { invalidateGlass(); GLASS.frostHits = 0; GLASS.frostMisses = 0; },
    // V20：整屏快照降频开关，用于 A/B 对比
    snapCache: on => { GLASS.snapOn = !!on; GLASS.snapFrame = -9999; return GLASS.snapOn; },
    // V20：玻璃静态层缓存开关 + 同帧像素一致性自检（缓存开/关渲染两遍比对）
    skinCache: on => { GLASS.skinOn = !!on; return GLASS.skinOn; },
    clearSkin: () => { GLASS.skin.clear(); GLASS.skinHits = 0; GLASS.skinMisses = 0; return 0; },
    // V28：合成玻璃层开关（A/B 对照）+ 同帧像素一致性自检（合成开/关渲染两遍比对）
    compCache: on => { GLASS.compOn = !!on; invalidateGlass(); return GLASS.compOn; },
    // V28：同路径基线自检——不做任何开关切换、同参数渲染两遍的固有差异（衡量测量噪声）
    frameDiff: () => {
      const f0 = GLASS.frame;
      GLASS.frame = f0; invalidateGlass(); GLASS.needSnap = true; render();
      const a = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      GLASS.frame = f0; invalidateGlass(); GLASS.needSnap = true; render();
      const b = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      invalidateGlass();
      let diff = 0, maxd = 0;
      for (let i = 0; i < a.length; i += 4) {
        const d = Math.abs(a[i] - b[i]) + Math.abs(a[i+1] - b[i+1]) + Math.abs(a[i+2] - b[i+2]);
        if (d > 0) diff++;
        if (d > maxd) maxd = d;
      }
      return { diffPixels: diff, maxDelta: maxd };
    },
    compDiff: () => {
      const prev = GLASS.compOn, f0 = GLASS.frame;
      GLASS.compOn = true; GLASS.frame = f0; invalidateGlass(); GLASS.needSnap = true; render();
      const a = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      GLASS.compOn = false; GLASS.frame = f0; invalidateGlass(); GLASS.needSnap = true; render();
      const b = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      GLASS.compOn = prev; invalidateGlass();
      const W = canvas.width;
      let diff = 0, maxd = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1, sum = 0;
      for (let i = 0, px = 0; i < a.length; i += 4, px++) {
        const d = Math.abs(a[i] - b[i]) + Math.abs(a[i+1] - b[i+1]) + Math.abs(a[i+2] - b[i+2]);
        if (d > 0) { diff++; sum += d; const x = px % W, y = (px / W) | 0;
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        if (d > maxd) maxd = d;
      }
      return { diffPixels: diff, maxDelta: maxd, avg: diff ? +(sum / diff).toFixed(1) : 0,
        bbox: diff ? { logX0: x0 / RS, logX1: x1 / RS, logY0: y0 / RS, logY1: y1 / RS } : null };
    },
    pixelDiff: () => {
      const prev = GLASS.skinOn, f0 = GLASS.frame;
      // 两次渲染必须处于完全相同的磨砂缓存状态，否则 live 磨砂取样的底图会不同
      GLASS.skinOn = true; GLASS.frame = f0; invalidateGlass(); render();
      const a = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      GLASS.skinOn = false; GLASS.frame = f0; invalidateGlass(); render();
      const b = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      GLASS.skinOn = prev;
      let n = 0, sum = 0, max = 0, big = 0;
      for (let i = 0; i < a.length; i += 4) {
        const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]),
                           Math.abs(a[i + 2] - b[i + 2]), Math.abs(a[i + 3] - b[i + 3]));
        if (d) { n++; sum += d; if (d > max) max = d; if (d > 4) big++; }
      }
      const total = a.length / 4;
      return { total, diff: n, ratio: +(n / total).toFixed(6), max, big,
        bigRatio: +(big / total).toFixed(6), avg: n ? +(sum / n).toFixed(2) : 0 };
    },
    perf: () => ({ frame: GLASS.frame, cache: GLASS.cache.size, ttl: FROST_TTL,
      hits: GLASS.frostHits, misses: GLASS.frostMisses, snap: !!GLASS.snap,
      skin: GLASS.skin.size, skinOn: GLASS.skinOn,
      skinHits: GLASS.skinHits, skinMisses: GLASS.skinMisses,
      snapFrame: GLASS.snapFrame, snapOn: GLASS.snapOn, snapHits: GLASS.snapHits }),
    // V76：真实光源场自检——ambient(开关) 做 A/B；light() 读当前光源列表；probe(x,y,w,h) 读任意玻璃矩形的连续受光
    ambient: on => { if (on !== undefined) { AMBIENT_ON = !!on; invalidateGlass(); } return AMBIENT_ON; },
    light: () => {
      buildLightField();
      const srcs = LIGHTS.map(s => ({ x: +s.x.toFixed(1), y: +s.y.toFixed(1), r: +s.r.toFixed(1),
        i: +s.i.toFixed(3), warm: +s.warm.toFixed(2) }));
      return { on: AMBIENT_ON, count: srcs.length, sources: srcs.slice(0, 40) };
    },
    probe: (x, y, w, h) => {
      const o = glassLight(+x || 0, +y || 0, +w || 1, +h || 1);
      return { level: +o.level.toFixed(4), warm: +o.warm.toFixed(4),
        dirX: +o.dirX.toFixed(4), dirY: +o.dirY.toFixed(4), count: o.count };
    },
    // V76：注入/覆盖一个真实光源（QA 像素级验证「移动光源→玻璃受光连续变化」）；null 恢复场景光源
    lightForce: o => {
      if (!o) { LIGHT_FORCE = null; invalidateGlass(); return null; }
      LIGHT_FORCE = { pos: { x: +o.x || 0, y: +o.y || 0, r: +o.r || 220,
        i: o.i === undefined ? 0.9 : +o.i, warm: o.warm === undefined ? 1 : +o.warm } };
      invalidateGlass();
      return { ...LIGHT_FORCE.pos };
    },
    addItem: (k, id, nn) => addItem(k, id, nn),
    sprite: () => ({ enabled: SPRITE.enabled, ready: spriteReady(), action: G.player ? playerActionNow() : null,
      idleT: G.player ? (G.player.idleT || 0) : 0, idleCalm: !!(G.player && G.player.idleCalm) }),
    boss: () => {
      const b = G.enemies.find(x => x.boss) || null;
      return { enabled: BOSS_SPRITE.enabled, ready: bossSpriteReady(),
        fw: BOSS_SPRITE.fw, fh: BOSS_SPRITE.fh,
        actions: Object.keys(BOSS_SPRITE.actions),
        act: b ? bossActionNow(b) : null, bossAct: b ? (b.bossAct || null) : null };
    },
    settings: () => ({ open: G.settingsOpen, lang: LANG }),
    openSettings: () => { G.settingsOpen = true; },
    codex: () => ({ ...G.codex, cats: codexCats().length, items: codexItems().length,
      selItem: codexSelItem() ? codexSelItem()[0] : null }),
    openCodex: () => openCodex(),
    codexEquip: () => { const it = codexSelItem(); return it ? equipWeapon(it[0]) : false; },
    // V53：图鉴条目单击选中（不再双击装备），返回选中序号供回归验证
    codexSelect: i => { G.codex.sel = i; return G.codex.sel; },
    // V19：背包独立界面状态与入口
    bag: () => ({ ...G.bag, weapons: G.inventory.weapons.length,
      matKinds: Object.keys(G.inventory.mats || {}).filter(k => G.inventory.mats[k] > 0).length,
      log: (G.inventory.log || []).length,
      equipped: G.inventory.equipped || null,
      toCodex: { ...BAG_BTN.codex }, close: { ...BAG_BTN.close } }),
    openBag: () => openBag(),
    // V19：仅用于展示图的示例持有物（只写 inventory 展示数据，不碰战斗数值 / 存档）
    demoBag: () => {
      const m = G.inventory.mats, lg = G.inventory.log;
      [['m0_0', 6], ['m1_2', 4], ['m2_3', 3], ['m4_7', 8], ['m3_8', 2]].forEach(([k, n]) => {
        m[k] = (m[k] || 0) + n;
      });
      if (!G.inventory.weapons.includes('w0_0')) G.inventory.weapons.push('w0_0');
      if (!G.inventory.equipped) G.inventory.equipped = 'w0_0';   // V53：让背包预览展示真实装备贴图
      lg.push({ kind: 'material', id: 'm0_0', n: 6, t: G.time });
      lg.push({ kind: 'weapon', id: 'w0_0', t: G.time });
      lg.push({ kind: 'material', id: 'm4_7', n: 8, t: G.time });
      lg.push({ kind: 'material', id: 'm2_3', n: 3, t: G.time });
      return { matKinds: Object.keys(m).filter(k => m[k] > 0).length, log: lg.length };
    },
    // V19：说话者名牌与名字文字的确定性几何，供「名字是否在框内」自检
    dialogue: () => {
      const d = DIALOG, c = canvas.getContext('2d');
      c.save(); c.font = 'bold 11px ' + FONT;
      const who = tr('dlgHero'), tw = c.measureText(who).width;
      c.restore();
      return { plate: { x: d.x + 14, y: d.y - 26, w: Math.min(210, tw + 34), h: 22 },
        text: { x: d.x + 24, y: d.y - 11, w: tw }, dialog: { ...d } };
    },
    equip: id => equipWeapon(id),
    weaponStyle: () => weaponStyle(),
    // V25：浮层过渡自检（对称缓动 / 关闭立即启动）与武器帧同步自检（仅 ?test=1）
    layers: key => { const L = G.ui.layers[key];
      return L ? { t: +L.t.toFixed(3), target: L.target } : null; },
    setModal: (key, on) => {
      if (key === 'settings') G.settingsOpen = !!on;
      else if (key === 'bag') G.bag.open = !!on;
      else if (key === 'codex') G.codex.open = !!on;
      else if (key === 'trade') G.trade.open = !!on;
      return true; },
    playerFrame: () => G.player ? { f: G.player.lastFrame | 0, act: playerActionNow(),
      overlayF: playerActionNow() } : null,
    // V21：主角持械精灵图 / 开场分镜自检（仅 ?test=1 挂载）
    weaponSprite: () => ({ ready: weaponSheetReady(), shape: playerShape(),
      action: G.player ? playerActionNow() : null,
      overlay: !!(G.player && WEAPON_SHEET.overlay[playerActionNow()]),
      shapes: WEAPON_SHEET.shapes.slice(), rows: WEAPON_SHEET.shapes.length,
      frames: WEAPON_SHEET.frames, size: [WEAPON_SHEET.fw, WEAPON_SHEET.fh],
      equipped: equippedWeapon(), base: G.player ? G.player.weapon : null }),
    introBeat: () => { const q = G.intro || {}; return { scene: G.scene, t: +(q.t || 0).toFixed(2),
      beat: q.beat === undefined ? -1 : q.beat,
      act: G.player ? playerActionNow() : null,
      shape: playerShape(), bossAct: G.enemies[0] ? G.enemies[0].bossAct : null,
      px: G.player ? Math.round(G.player.x) : null, facing: G.player ? G.player.facing : null }; },
    // V26：开场改为手动分镜推进；保留秒数参数兼容 QA/预览脚本（秒 → 拍号）
    introSeek: n => { if (G.scene === 'intro' && G.intro) {
      const bi = clamp(Math.floor(n / INTRO_BEAT_DUR), 0, INTRO_BEATS.length - 1);
      introEnterBeat(bi);
      return { beat: G.intro.beat, t: +(G.intro.t || 0).toFixed(2) }; } return null; },
    catalog: () => ({ weapons: ALL_WEAPON_IDS.length, materials: ALL_MATERIAL_IDS.length,
      wCats: WEAPON_CATALOG.length, mCats: MATERIAL_CATALOG.length,
      ownedW: G.inventory.weapons.slice(), mats: { ...G.inventory.mats }, equipped: equippedWeapon() }),
    hubX: () => G.player ? Math.round(G.player.x) : -1,
    giveWicks: n => { G.wicks = n; },
    setSides: a => { G.sideDone = a; saveMem(); },
    setHp: n => { if (G.player) G.player.hp = n; },
    // QA 专用：冻结主角动作在指定帧并同步 render()，返回该帧 canvas dataURL。
    //   toDataURL 与 render 同一 JS 任务内完成，无帧推进竞态，逐帧像素精确。
    animFreeze: (act, t) => {
      if (!G.player || !SPRITE.actions[act]) return null;
      setPlayerAction(act, 10);
      G.player.animT = t || 0;
      render();
      return { act, animT: G.player.animT, frame: G.player.lastFrame | 0,
               png: canvas.toDataURL('image/png') };
    },
    // QA 专用：把普攻定格在进度 prog(0..1)，同步构造剑气/粒子并 render，
    //   返回以主角为中心的裁剪 png，逐帧精确查看攻击动效（本体+剑气+粒子合成）。
    atkProbe: (prog, act) => {
      if (!G.player) return null;
      const p = G.player, ac = act || 'attack', A = SPRITE.actions[ac] || SPRITE.actions.attack;
      p.facing = 1;
      setPlayerAction(ac, 10);
      p.animT = Math.min(0.999, prog) * A.frames / A.fps;
      const ws = weaponStyle();
      G.effects.length = 0; G.particles.length = 0;
      const sx = p.x + p.facing * 34, sy = p.y - 36, dur = 0.34;
      addEffect('slash', sx, sy, dur, { dir: p.facing, range: 64, color: ws.color, style: ws.anim });
      G.effects[0].t = Math.min(0.999, prog) * dur;
      addParticles(p.x + p.facing * 40, p.y - 34, 9, ws.color, { speed: 110, gravity: 0, vx: p.facing * 95, vy: -30 });
      render();
      return { frame: p.lastFrame | 0, prog, style: ws.anim,
               px: Math.round(p.x), py: Math.round(p.y), png: canvas.toDataURL('image/png') };
    },
    collect: () => { for (const it of G.pickups) { it.taken = true; G.sideItems[it.side] = 3; } },
    sideItems: n => { for (const k of Object.keys(G.sideItems)) G.sideItems[k] = n; },
    dotHit: () => { G.sideDotHit = [true, true, true]; if (G.sideCur) G.sideItems[G.sideCur] = 3; },
    scene: s => { G.scene = s; },
    cover: () => startCover(),
    enterCover: () => enterFromCover(),
    // V77：灵动岛 Poki 适配层自检
    layer: () => islandLayer ? {
      on: true, portrait: islandLayer.viewport().portrait, centerX: islandLayer.centerX(),
      dock: islandLayer.dockState(), objective: islandLayer.objective,
      tier: islandLayer.unlockTier(), profile: islandLayer.glassProfile(),
      queue: islandLayer.queue.map(q => ({ text: q.text, hold: q.hold, priority: q.priority, tag: q.tag })),
      cur: islandLayer.cur ? { text: islandLayer.cur.text, left: +islandLayer.cur.left.toFixed(2) } : null,
      ownsToast: islandLayer.ownsToast, firstInputDone: islandLayer.firstInputDone,
      time: +islandLayer.time.toFixed(2),
    } : { on: false },
    layerPush: (text, prio, hold) => { if (islandLayer) islandLayer.pushBubble(text, { priority: prio || 0, hold: hold || 2.2 }); return window.__echo.layer(); },
    layerSkip: () => { if (islandLayer) islandLayer.skipBubbles(); return window.__echo.layer(); },
    layerCall: (name, arg) => { if (!islandLayer || typeof islandLayer[name] !== 'function') return null; const r = islandLayer[name](arg); return r === undefined ? window.__echo.layer() : r; },
    layerMeasured: () => islandLayer ? [...islandLayer._measured] : [],
    layerRaw: () => ({ top: ISLAND.top, dockCY: ISLAND.dockCY, gapCX: ISLAND_GAP_CX,
      assets: Object.keys(IMG).length, glassLite: GLASS_LITE, loadProgress: +G.loadProgress.toFixed(2),
      pokiState: Poki.state, runs: G.runs, toast: { text: G.toast.text, t: +G.toast.t.toFixed(2) },
      rotateDisplay: (document.getElementById('rotate') || {}).style ? document.getElementById('rotate').style.display : 'n/a' }),
    fade: () => G.fade ? { t: +G.fade.t.toFixed(2), dur: G.fade.dur, fired: G.fade.fired } : null,
    die: () => gameOver(),
    settle: () => openSettle(),
    // V53：结算卡片语义图标映射自检
    settleIcons: () => ({
      talent: (G.talentOffers || []).map(t => talentIcon(t)),
      seal: (G.sealOffers || []).map(s => sealIcon(s)),
    }),
    ending: () => { G.sideDone = ['forge', 'oil', 'roster']; showEnding(); },
    sideRoom: id => {
      G.room = { type: 'story_' + id, preview: null, done: false, taken: false };
      setupRoomPanel('story_' + id);
      G.story = null; G.scene = 'room';
    },
    door: i => enterRoom(i),
    gates: () => G.doors.map(d => d.type),
    gateXs: () => HUB_GATES.map(g => g.x),
    hub: () => { makeDoors(); enterHub(true); },
    // V32 进出场走位 / 门的开合自检
    walk: () => G.walk ? { phase: G.walk.list[G.walk.idx] && G.walk.list[G.walk.idx].phase || '',
      idx: G.walk.idx, n: G.walk.list.length,
      x: G.player ? +G.player.x.toFixed(1) : 0, alpha: +G.walk.a.toFixed(2), zoom: +G.walk.z.toFixed(2) } : null,
    doorEnter: i => enterRoomAnimated(i),
    exitRoom: () => roomClearAnimated(),
    exitOpen: () => !!(G.room && G.room.exitOpen),
    setExitOpen: b => { if (G.room) G.room.exitOpen = !!b; return !!(G.room && G.room.exitOpen); },
    quit: () => abandonRoom(),
    exitHub: () => exitHub(),
    hubSel: () => G.hubSel,
    px: () => G.player ? Math.round(G.player.x) : 0,
    begin: () => beginRoom(),
    toast: t => showToast(t, 2),
    // V61 灵动岛自检：几何 / 三态 / 交互（点击展开、上滑收回、下滑全屏）/ 自动收回倒计时
    island: () => ({ ...G.island, rect: islandRect(), toastT: +G.toast.t.toFixed(2), text: islandText(), icon: islandIcon(),
                     dockText: islandDockState().title, pressCount: Object.keys(G.ui.press).length,
                     tOpen: +G.island.tOpen.toFixed(3), tBig: +G.island.tBig.toFixed(3),
                     durOpen: G.island.durOpen, durBig: G.island.durBig, pop: +G.island.pop.toFixed(3),
                     vOpen: +G.island.vOpen.toFixed(3), vBig: +G.island.vBig.toFixed(3) }),
    // V67：液态玻璃动态帧率自检——动态/静态 TTL 切换、岛形变期间走快帧
    glassDyn: () => ({ ttl: frostTTLNow(), base: FROST_TTL, dynTTL: FROST_TTL_DYN,
                       active: glassIsDynamic(), tOpen: +G.island.tOpen.toFixed(3),
                       durOpen: G.island.durOpen, tBig: +G.island.tBig.toFixed(3), durBig: G.island.durBig }),
    islandTap: () => { const isl = G.island; isl.manual = true; isl.autoT = 0; isl.pin = false;
      if (isl.open < 0.35) { isl.wantOpen = true; isl.wantBig = false; }
      else if (isl.big < 0.35) { isl.wantOpen = false; isl.wantBig = false; }
      else isl.wantBig = false; return window.__echo.island(); },
    islandSwipeUp: () => { const isl = G.island; isl.wantOpen = false; isl.wantBig = false;
      isl.manual = true; isl.autoT = 0; return window.__echo.island(); },
    islandSwipeDown: () => { const isl = G.island; isl.wantOpen = true; isl.wantBig = true;
      isl.manual = true; isl.autoT = 0; return window.__echo.island(); },
    islandSettle: (o, b, pin) => { const isl = G.island; if (o != null) isl.open = o; if (b != null) isl.big = b;
      isl.wantOpen = !!(o); isl.wantBig = !!(b); isl.pin = !!pin; isl.manual = false; return window.__echo.island(); },
    // V10：过场人物站位校验 + 强制生成 BOSS（回归用）
    stage: () => {
      const CUT = (G.scene === 'intro' || G.scene === 'story');
      const dy = CUT ? CUT_LIFT : 0;
      return { scene: G.scene, lift: dy, dialogTop: DIALOG.y,
        heroFoot: G.player ? G.player.y - dy : null,
        heroHead: G.player ? G.player.y - dy - 16 * 5 : null,
        foeFoot: G.enemies.length ? G.enemies[0].y - dy : null,
        foeHead: G.enemies.length ? G.enemies[0].y - dy - 16 * G.enemies[0].scale : null };
    },
    spawnBoss: () => { G.enemies.length = 0; spawnEnemy('boss', 468); return bossActionNow(G.enemies[0]); },
    enemySheetReady: t => enemySheetReady(t),
    enemySheetSize: t => { const s = ENEMY_SHEETS[t]; const im = s && IMG[s.key]; return im ? [im.naturalWidth, im.naturalHeight] : null; },
    animFps: () => ({
      player: Object.fromEntries(Object.entries(SPRITE.actions).map(([k, v]) => [k, v.fps])),
      boss: Object.fromEntries(Object.entries(BOSS_SPRITE.actions).map(([k, v]) => [k, v.fps])),
      enemy: Object.fromEntries(Object.entries(ENEMY_SHEETS).map(([k, s]) =>
        [k, { fw: s.fw, frames: s.actions.idle.frames,
              fps: Object.fromEntries(Object.entries(s.actions).map(([a, v]) => [a, v.fps])) }])),
    }),
    spawnTestEnemy: (t, x) => { G.enemies.length = 0; spawnEnemy(t, x === undefined ? 468 : x); const e = G.enemies[0]; e.hitFlash = 0; e.stun = 0; return e ? e.type : null; },
    enemyFrame: () => { const e = G.enemies[0]; if (!e) return null; const s = ENEMY_SHEETS[e.type]; if (!s) return null;
      const a = s.actions[enemyActionNow(e)] || s.actions.idle;
      return { act: enemyActionNow(e), animT: +(e.animT || 0).toFixed(3), frame: Math.floor((e.animT || 0) * a.fps) % a.frames }; },
    enemyForceAct: a => { for (const e of G.enemies) bossSetAct(e, a, 1.2); return G.enemies.map(enemyActionNow); },
    enemyHurtAll: () => { for (const e of G.enemies) e.hitFlash = 0.3; return G.enemies.length; },
    enemyInfo: () => G.enemies.map(e => ({ t: e.type, x: Math.round(e.x), y: Math.round(e.y), dead: e.dead, hp: e.hp })),
    // V56：敌人 AI 自检——完整状态 + 可控布景，验证寻路/攻击优化
    aiState: () => G.enemies.map(e => ({ t: e.type, x: +e.x.toFixed(1), y: +e.y.toFixed(1),
      vy: +(e.vy || 0).toFixed(1), onGround: !!e.onGround, fly: !!e.fly, ranged: !!e.ranged,
      facing: e.facing, hopCD: +(e.hopCD || 0).toFixed(2), phase: +(e.aiPhase || 0).toFixed(2),
      tele: +(e.tele || 0).toFixed(2), missSwing: e.missSwing || 0, stun: +(e.stun || 0).toFixed(2) })),
    setEnemyXY: (i, x, y) => { const e = G.enemies[i]; if (!e) return null;
      e.x = x; if (y !== undefined) { e.y = y; e.fallFrom = y; } return { x: e.x, y: e.y }; },
    setPlayerXY: (x, y) => { if (!G.player) return null;
      G.player.x = x; if (y !== undefined) { G.player.y = y; G.player.vy = 0;
        G.player.onGround = Math.abs(y - GROUND_Y) < 2; G.player.fallFrom = y; } return { x: G.player.x, y: G.player.y }; },
    stepAI: n => { for (let i = 0; i < (n || 1); i++) updateCombat(1 / 60); return window.__echo.aiState(); },
    spawnLineup: () => { G.enemies.length = 0; ['bat', 'crab', 'skull', 'slime', 'spider', 'mage'].forEach((t, i) => spawnEnemy(t, 220 + i * 64)); return G.enemies.length; },
    // V18 回归专用：确定性进入真实战斗房（避免随机门类型落在功能房）
    forceIntro: () => { startIntro(); return G.scene; },   // V26：开场「按任意键继续」自检
    forceBattle: () => {
      if (!G.player) G.player = newPlayer();
      G.room = { type: 'battle', preview: previewFor('battle'), done: false, taken: false };
      beginRoom();
      G.enemies.length = 0;
      ['bat', 'crab', 'skull', 'slime', 'spider', 'mage'].forEach((t, i) => spawnEnemy(t, 220 + i * 64));
      return G.scene;
    },
    forceAtk: dur => { const e = G.enemies[0]; if (e) { e.atkTimer = 0.01; if (dur) { e.tele = e.teleMax = dur; e.teleBlocked = false; bossSetAct(e, (e.ranged && Math.abs(G.player.x - e.x) > 46) ? 'staffCast' : 'forcePush', dur); } } return e ? e.type : null; },
    guardHold: on => { if (G.player) G.player.guardTime = on ? 3 : 0; return G.player ? +G.player.guardTime.toFixed(2) : null; },
    teleInfo: () => { const e = G.enemies[0]; return e ? { px: Math.round(G.player.x), ex: Math.round(e.x), ey: Math.round(e.y),
      dyv: (G.scene === 'intro' || G.scene === 'story') ? CUT_LIFT : 0, scale: e.scale,
      tele: +(e.tele || 0).toFixed(2), blocked: !!e.teleBlocked, guard: +(G.player.guardTime || 0).toFixed(2), hp: Math.round(G.player.hp) } : null; },
    hurtBoss: () => { const b = G.enemies.find(x => x.boss); if (b) damageEnemy(b, 1, {}); return b ? bossActionNow(b) : null; },
    playerHurt: () => { const p = G.player; if (!p) return null; p.hitFlash = 0.3; setPlayerAction('hurt', 0.35); return playerActionNow(); },
    halfBoss: () => {
      const b = G.enemies.find(x => x.boss);
      if (b) { b.hp = b.maxHp * 0.4; b.bossActT = 0; b.hitFlash = 0; b.dead = false;
        b.atkTimer = 99; if (G.player) b.x = G.player.x + 30; }   // 静止半血：不移动不出招
      return b ? bossActionNow(b) : null;
    },
    bossAct: () => { const b = G.enemies.find(x => x.boss); return b ? bossActionNow(b) : null; },
    // 把 BOSS 放到距主角 d 的位置并让攻击计时归零：由真实 AI 分支触发动作
    bossNear: d => { const b = G.enemies.find(x => x.boss); if (b && G.player) { b.x = G.player.x + d; b.atkTimer = 0.01; b.bossActT = 0; } return b ? b.x : null; },
    // 回归专用：强制 BOSS 处于某动作并重置动画计时，用于逐一验证图集 6 行渲染
    bossForce: a => {
      const b = G.enemies.find(x => x.boss);
      if (b) { b.dead = false; b.hitFlash = 0; b.hp = b.maxHp; b.bossAct = a; b.bossActT = 1; b.animT = 0.12; }
      return b ? bossActionNow(b) : null;
    },
    storyDemo: () => queueStory(STORY.king, null),
    lang: () => LANG,
    setLang: l => { if (l === 'zh' || l === 'en') { LANG = l; invalidateGlass(); } return LANG; },
    // V22：空中手感 / 房间与宝箱 / 经验光点 / 视觉缓存 A-B 自检
    player: () => { const p = G.player; return p ? { x: +p.x.toFixed(2), y: +p.y.toFixed(2),
      facing: p.facing, onGround: p.onGround, moveVx: +(p.moveVx || 0).toFixed(2),
      held: { left: held.left, right: held.right } } : null; },
    slideState: () => ({ active: slide.active, id: slide.id === undefined ? null : slide.id,
      left: slide.left, right: slide.right, dx: slide.dx }),
    chest: () => G.chest ? { x: G.chest.x, y: G.chest.y, opened: G.chest.opened,
      t: +G.chest.t.toFixed(2) } : null,
    expDrops: () => G.expDrops.length,
    expDropInfo: () => G.expDrops.map(d => ({ x: Math.round(d.x), y: Math.round(d.y),
      gy: Math.round(d.gy), landed: d.landed, t: +d.t.toFixed(2) })),
    expBobAmp: () => EXP_BOB,
    killOne: () => { const e = G.enemies.find(x => !x.dead); if (e) killEnemy(e, {}); return G.expDrops.length; },
    roomType: () => G.room ? G.room.type : null,
    toastText: () => G.toast.t > 0 ? G.toast.text : '',
    forceReward: () => {
      if (!G.player) G.player = newPlayer();
      G.room = { type: 'reward', preview: null, done: false, taken: false };
      beginRoom();
      return G.scene;
    },
    // V44：奖励房三选一自检
    rewardState: () => {
      const rr = G.rewardRoom;
      if (!rr) return null;
      return { items: rr.items.map(it => ({ kind: it.kind, key: it.key || null, name: rewardItemName(it) })),
        chosen: rr.chosen, allTaken: rr.allTaken, confirm: rr.confirm,
        plats: RW_PLATS.map(pl => ({ x: pl.x, y: pl.y, w: pl.w })),
        exitOpen: !!(G.room && G.room.exitOpen) };
    },
    stepOnReward: i => {                         // 模拟跳上平台 i（真实落地判定）
      if (!G.rewardRoom || !G.player || i < 0 || i >= RW_PLATS.length) return false;
      const pl = RW_PLATS[i], p = G.player;
      p.x = pl.x + pl.w / 2; p.y = pl.y; p.vy = 40; p.onGround = false;
      return true;
    },
    rewardConfirm: () => G.rewardRoom ? G.rewardRoom.confirm : -1,
    takeReward: i => { takeRewardItem(i); return G.rewardRoom ? { chosen: G.rewardRoom.chosen, allTaken: G.rewardRoom.allTaken } : null; },
    takeAll: () => { takeAllRewards(); return G.rewardRoom ? { chosen: G.rewardRoom.chosen, allTaken: G.rewardRoom.allTaken } : null; },
    // V23：交易房 / 商人 / 悬停台词自检
    forceShop: () => {
      if (!G.player) G.player = newPlayer();
      G.room = { type: 'shop', preview: null, done: false, taken: false };
      beginRoom();
      return G.scene;
    },
    trade: () => ({ open: G.trade.open, hover: G.trade.hover, sel: G.trade.sel, line: tradeLine(),
      bought: G.trade.bought, flash: +G.trade.flash.toFixed(2),
      goods: G.shop && G.shop.goods ? G.shop.goods.slice() : [],
      boughtIdx: G.shop && G.shop.bought ? G.shop.bought.slice() : [],
      preview: selPreview() }),
    openTrade: () => openTrade(),
    closeTrade: () => { closeTrade(); return false; },
    tradeSelect: i => { if (!(G.shop && (G.shop.bought || []).includes(i))) G.trade.sel = i; return G.trade.sel; },
    tradeHover: i => {
      const r = TRADE_ROW[i];
      G.ptr = r ? { x: r.x + 20, y: r.y + 20 } : null;
      return G.ptr;
    },
    tradeBuy: i => tradeBuy(i),
    freeShopNeed: () => { if (G.shop) G.shop.need = { kind: 'exp', n: 0 }; return G.shop ? G.shop.need : null; },
    merchant: () => G.merchant ? { x: G.merchant.x, y: G.merchant.y,
      greeted: G.merchant.greeted } : null,
    openChest: () => { openChest(); return G.chest ? G.chest.opened : false; },
    hitChest: () => {                       // 走到宝箱前真实普攻一次
      if (!G.chest || !G.player) return false;
      const p = G.player; p.x = G.chest.x - 40; p.facing = 1; p.cooldowns.attack = 0;
      useAction('attack');
      return G.chest.opened;
    },
    // V24：武器差异化特效探针 —— 手动触发一次普攻，读回轨迹 style / 时长 / 颜色
    strike: () => {
      if (!G.player) return null;
      const p = G.player; p.cooldowns.attack = 0;
      const before = G.effects.length;
      useAction('attack');
      const e = G.effects.slice(before).find(x => x.kind === 'slash');
      return e ? { style: e.style || 'attack', dur: +e.dur.toFixed(3),
        color: e.color, dir: e.dir, range: +e.range.toFixed(1) } : null;
    },
    visualCounts: () => ({ plates: VCACHE.worldGlow.size, grads: VCACHE.grad.size,
      skins: GLASS.skin.size, snap: !!GLASS.snap }),
    visCache: on => { VIS_CACHE_ON = !!on; return VIS_CACHE_ON; },
    // 同一帧、同一磨砂状态下渲染「缓存关 / 开」两遍，量化证明画面未改变
    visualDiff: () => {
      const prev = VIS_CACHE_ON, f0 = GLASS.frame;
      VIS_CACHE_ON = false; GLASS.frame = f0; invalidateGlass(); render();
      const a = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      VIS_CACHE_ON = true; GLASS.frame = f0; invalidateGlass(); render();
      const b = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      VIS_CACHE_ON = prev;
      let n = 0, sum = 0, max = 0, big = 0;
      for (let i = 0; i < a.length; i += 4) {
        const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i+1] - b[i+1]),
                           Math.abs(a[i+2] - b[i+2]), Math.abs(a[i+3] - b[i+3]));
        if (d) { n++; sum += d; if (d > max) max = d; if (d > 4) big++; }
      }
      const total = a.length / 4;
      return { total, diff: n, ratio: +(n / total).toFixed(6), max, big,
        bigRatio: +(big / total).toFixed(6), avg: n ? +(sum / n).toFixed(2) : 0 };
    },
    // V11：控件矩形收集（用于确定性重叠审计）
    collectRects: on => { G._collectRects = !!on; G._rects = []; },
    showRects: on => { G._showRects = !!on; },
    rects: () => G._rects.slice(),
  };
}

})();
