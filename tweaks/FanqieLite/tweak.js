// 番茄净化 Lite - jinsb app tweak for 番茄小说 (com.dragon.read)
//
// What it does:
//   - Bottom bar: hides the 短剧 / 福利(赚钱) tabs (plus any titles you add),
//     and re-lays-out the remaining tabs so there is no empty slot.
//     Works on a standard UITabBarController/UITabBar and on a custom bar
//     (found by the tab labels near the bottom of the screen).
//   - Ads: stops the known ad SDKs (Pangle/BU, GDT, ABU mediation, ...) from
//     loading splash/banner ads, hides ad views that still appear, hides
//     feed cards carrying an exact 「广告」 badge, and taps 开屏「跳过」.
//   - Rewarded ads (主动看视频领奖励) are deliberately NOT touched.
//
// It does not replace network-level blocking: keep your Surge 番茄 module on.
// Injection lasts until 番茄小说 is closed; inject again on the next cold start.
//
// If a tab or an ad survives, turn on nothing new - just send back the jinsb
// log line starting with "FanqieLite:"; it lists the tab titles and ad SDK
// classes actually present, which is what a v2 needs.

"use strict";

// ---------- small safe helpers (every message can throw across the bridge) ----------
const safe = (fn, fb) => { try { const v = fn(); return v === undefined ? fb : v; } catch (e) { return fb; } };
const clsName = o => safe(() => String(o.class()), "");
const textOf = o => safe(() => { const t = o.text(); return t == null ? "" : String(t); }, "");
const titleOf = o => safe(() => { const t = o.title(); return t == null ? "" : String(t); }, "");
const frameOf = o => safe(() => o.frame(), null);
const subviewsOf = o => safe(() => o.subviews() || [], []);
const superviewOf = o => safe(() => o.superview(), null);
const isHidden = o => safe(() => !!o.isHidden(), false);
const keyOf = o => safe(() => String(o), "");
const trim = s => String(s == null ? "" : s).trim();
const responds = (o, sel) => safe(() => !!o.respondsToSelector_(sel), false);
// Tab titles on iOS 26 live in accessibilityLabel, not in a UILabel.
const a11yOf = o => responds(o, "accessibilityLabel")
  ? safe(() => { const t = o.accessibilityLabel(); return t == null ? "" : String(t); }, "") : "";
// Swift private Label classes are not UILabel; read text() from anything.
const textOfAny = o => responds(o, "text") ? textOf(o) : "";

// Frame in window coordinates (nil view = window), falling back to local frame.
function windowRect(o) {
  const r = safe(() => o.convertRect_toView_(o.bounds(), null), null);
  return Array.isArray(r) && r.length === 4 ? r : frameOf(o);
}

// ---------- settings ----------
function hiddenTitles() {
  const set = new Set();
  if (pref("hideShortDrama")) { set.add("短剧"); set.add("漫剧"); }
  if (pref("hideWelfare")) { set.add("福利"); set.add("赚钱"); }
  for (const t of String(pref("hiddenTabs") || "").split(/[,，、]/)) {
    const s = trim(t); if (s) set.add(s);
  }
  return set;
}
const KNOWN_TABS = ["书城", "短剧", "漫剧", "书架", "福利", "赚钱", "我的", "听书", "发现", "首页", "推荐", "圈子"];

// ---------- remember what we touched, so switching off puts it back ----------
const touched = new Map(); // key -> {obj, frame, hidden}
function remember(o) {
  const k = keyOf(o);
  if (k && !touched.has(k)) touched.set(k, { obj: o, frame: frameOf(o), hidden: isHidden(o) });
}
function hide(o) { remember(o); safe(() => o.setHidden_(true)); }
const transformed = new Set();
const interactionOff = new Set();
function restoreAll() {
  for (const rec of touched.values()) {
    safe(() => rec.obj.setHidden_(rec.hidden));
    if (rec.frame) safe(() => rec.obj.setFrame_(rec.frame));
  }
  touched.clear();
  for (const o of transformed) safe(() => o.setTransform_([1, 0, 0, 1, 0, 0]));
  transformed.clear();
  for (const o of interactionOff) safe(() => o.setUserInteractionEnabled_(true));
  interactionOff.clear();
}

// ---------- bottom bar, standard UIKit path ----------
function tabTitleOfVC(vc) {
  const item = safe(() => vc.tabBarItem(), null);
  return trim(item ? titleOf(item) : "") || trim(titleOf(vc));
}
function filterVCs(vcs) {
  if (!Array.isArray(vcs) || !vcs.length) return vcs;
  const hidden = hiddenTitles();
  if (!hidden.size) return vcs;
  const kept = vcs.filter(vc => !hidden.has(tabTitleOfVC(vc)));
  return kept.length ? kept : vcs;
}
function filterItems(items) {
  if (!Array.isArray(items) || !items.length) return items;
  const hidden = hiddenTitles();
  if (!hidden.size) return items;
  const kept = items.filter(it => !hidden.has(trim(titleOf(it))));
  return kept.length ? kept : items;
}
hook("UITabBarController", "setViewControllers:animated:",
  (self, orig, vcs, animated) => orig(filterVCs(vcs), animated));
hook("UITabBarController", "setViewControllers:",
  (self, orig, vcs) => orig(filterVCs(vcs)));
hook("UITabBar", "setItems:animated:",
  (self, orig, items, animated) => orig(filterItems(items), animated));
hook("UITabBar", "setItems:",
  (self, orig, items) => orig(filterItems(items)));
// iOS 18+ tab model, if this build has it: filter UITab objects by title.
const tabBarControllerClass = cls("UITabBarController");
if (tabBarControllerClass && safe(() => tabBarControllerClass.instancesRespondToSelector_("setTabs:animated:"), false))
  hook("UITabBarController", "setTabs:animated:",
    (self, orig, tabs, animated) => orig(filterItems(tabs), animated));
if (tabBarControllerClass && safe(() => tabBarControllerClass.instancesRespondToSelector_("setTabs:"), false))
  hook("UITabBarController", "setTabs:",
    (self, orig, tabs) => orig(filterItems(tabs)));

// The bar was built before injection: find its controller and re-set a
// filtered list once. The hooks above cover anything the app re-sets later,
// so this scan stops after its first success (and never calls a method a
// responder does not have - that spammed the bridge log in v1.0.0).
let standardDone = false;
function fixStandardTabBar() {
  if (standardDone || !hiddenTitles().size) return;
  for (const bar of views("UITabBar")) {
    let r = safe(() => bar.nextResponder(), null);
    for (let depth = 0; r && depth < 8; depth++) {
      if (responds(r, "viewControllers")) {
        const vcs = safe(() => r.viewControllers(), null);
        if (Array.isArray(vcs) && vcs.length) {
          const kept = filterVCs(vcs);
          if (kept.length !== vcs.length) {
            safe(() => r.setViewControllers_animated_(kept, false));
            if (responds(r, "setSelectedIndex:")) safe(() => r.setSelectedIndex_(0));
            log("FanqieLite: tabs now " + kept.map(tabTitleOfVC).join("/"));
          }
          standardDone = true;
        }
        break;
      }
      r = safe(() => r.nextResponder(), null);
    }
    if (standardDone) break;
  }
}

// iOS 26 tab bar: filtering viewControllers may leave the buttons on screen
// (tab groups rebuild them). Hide the buttons themselves, found by their
// accessibilityLabel / label text inside the UITabBar subtree, and re-lay-out
// their siblings. Also logs the subtree once, so a surviving tab can be
// identified by class name from the log alone.
let barDiagnosed = false;
function fixTabBarButtons() {
  const hidden = hiddenTitles();
  for (const bar of views("UITabBar")) {
    const diag = [];
    const containers = new Set();
    const walk = (o, depth) => {
      if (depth < 0 || !o) return;
      const f = frameOf(o);
      const label = trim(a11yOf(o)) || trim(textOfAny(o));
      if (!barDiagnosed && diag.length < 40 && (label || /Button|Tab/i.test(clsName(o))))
        diag.push(clsName(o) + (f ? "@" + f.map(n => Math.round(n)).join(",") : "") + (label ? ":" + label : ""));
      if (hidden.has(label) && o !== bar) {
        // Climb to the button: parent is a wide container (group view / bar).
        let button = o;
        for (let d = 0; d < 5; d++) {
          const parent = superviewOf(button);
          if (!parent) break;
          const pf = frameOf(parent);
          if (!pf || pf[2] >= device.width * 0.6) { if (parent) containers.add(parent); break; }
          button = parent;
        }
        hide(button);
      }
      for (const sub of subviewsOf(o)) walk(sub, depth - 1);
    };
    walk(bar, 5);
    if (!barDiagnosed) { barDiagnosed = true; log("FanqieLite: tabbar " + diag.join(" | ")); }
    for (const container of containers) relayoutBar(container);
  }
}

// ---------- bottom bar, custom-bar path (by tab label) ----------
function labelTextsIn(o, depth) {
  const out = [];
  if (depth < 0 || !o) return out;
  { const t = trim(textOfAny(o)); if (t) out.push(t); }
  for (const sub of subviewsOf(o)) out.push(...labelTextsIn(sub, depth - 1));
  return out;
}
function isTabButton(o) {
  if (KNOWN_TABS.includes(trim(a11yOf(o)))) return true;
  return labelTextsIn(o, 3).some(t => KNOWN_TABS.includes(t));
}
function relayoutBar(bar) {
  const bf = frameOf(bar);
  if (!bf) return;
  const kids = subviewsOf(bar)
    .filter(k => !isHidden(k))
    .filter(k => { const f = frameOf(k); return f && f[2] >= 28 && f[2] <= device.width * 0.5 && f[3] >= 28; })
    .filter(k => !/Background|Indicator|Glass|Pill|Selection|Highlight|Separator/i.test(clsName(k)))
    .filter(isTabButton)
    .sort((a, b) => frameOf(a)[0] - frameOf(b)[0]);
  if (kids.length < 2) return;
  const slot = bf[2] / kids.length;
  kids.forEach((k, i) => {
    const f = frameOf(k);
    if (!f) return;
    remember(k);
    safe(() => k.setFrame_([Math.round(slot * i), f[1], Math.round(slot), f[3]]));
  });
}
function hideBadgesIn(bar) {
  const walk = (o, depth) => {
    if (depth < 0) return;
    const f = frameOf(o);
    if (f && f[2] >= 4 && f[2] <= 14 && f[3] >= 4 && f[3] <= 14 &&
        /Badge|Dot|RedPoint|Unread/i.test(clsName(o))) hide(o);
    for (const sub of subviewsOf(o)) walk(sub, depth - 1);
  };
  walk(bar, 3);
}
// views("UILabel") is capped and misses Swift label classes, so collect
// bottom-area text nodes by walking the window hierarchy. On device the
// whole hierarchy was 116 views; cap the walk anyway.
function collectBottomNodes() {
  const out = [];
  let visited = 0;
  const walk = (o, depth) => {
    if (depth < 0 || !o || visited >= 3000) return;
    visited++;
    const t = trim(textOfAny(o)) || trim(a11yOf(o));
    if (KNOWN_TABS.includes(t)) {
      const rect = windowRect(o);
      if (rect && rect[1] >= device.height - 180) out.push(o);
    }
    for (const sub of subviewsOf(o)) walk(sub, depth - 1);
  };
  for (const root of safe(() => views("UIWindow"), [])) walk(root, 14);
  return out;
}
function fixCustomTabBar(labels) {
  const hidden = hiddenTitles();
  if (!hidden.size && !pref("hideBadge")) return;
  const bars = new Set();
  const nodes = [...labels, ...collectBottomNodes()];
  for (const label of nodes) {
    const t = trim(textOfAny(label)) || trim(a11yOf(label));
    if (!KNOWN_TABS.includes(t)) continue;
    const rect = windowRect(label);
    if (!rect || rect[1] < device.height - 170) continue; // only the bottom bar
    // Climb from the label to the tab button (parent is the full-width bar).
    let button = label;
    for (let depth = 0; depth < 6; depth++) {
      const parent = superviewOf(button);
      if (!parent) break;
      const pf = frameOf(parent);
      if (!pf || pf[2] >= device.width * 0.6 || pf[3] > 140) break;
      button = parent;
    }
    const bar = superviewOf(button);
    const bf = bar && frameOf(bar);
    if (bar && bf && bf[2] >= device.width * 0.6 && bf[3] <= 140) bars.add(bar);
    if (hidden.has(t) && button !== label) hide(button);
    else if (hidden.has(t)) hide(label);
  }
  for (const bar of bars) {
    if (pref("hideBadge")) hideBadgesIn(bar);
    // SSTabBar is aligned by transform in fixSSTabBar; frame relayout here
    // would fight it (and AutoLayout resets frames on device anyway).
    if (clsName(bar) !== "SSTabBar") relayoutBar(bar);
  }
}

// Fanqie's visual bottom bar is SSTabBar with SSTabBarTextButton children
// (found in the v1.0.3 bottom diagnostic), laid over the CYLTabBar whose
// buttons actually receive taps. Hide the unwanted text buttons and align
// the rest onto the CYL buttons' frames so look and tap area match.
// Device-confirmed original tab order (selidx log: 书架 tap = index 3).
const SS_ORIGINAL_ORDER = ["书城", "短剧", "福利", "书架", "我的"];
function ssTitleOf(b) {
  const t = trim(textOfAny(b)) || trim(a11yOf(b));
  if (KNOWN_TABS.includes(t)) return t;
  return labelTextsIn(b, 3).find(x => KNOWN_TABS.includes(x)) || t;
}
let ssFixing = false;
const ssDxCache = {};
const cylDxCache = {};
function fixSSTabBar() {
  if (ssFixing) return;
  ssFixing = true;
  try { fixSSTabBarInner(); } finally { ssFixing = false; }
}
function fixSSTabBarInner() {
  const hidden = hiddenTitles();
  if (!hidden.size) return;
  const buttons = safe(() => views("SSTabBarTextButton"), [])
    .filter(b => { const f = frameOf(b); return f && f[3] > 0; });
  if (!buttons.length) return;
  const titleOfButton = ssTitleOf;
  const visible = [];
  for (const b of buttons) {
    if (hidden.has(titleOfButton(b))) hide(b);
    else visible.push(b);
  }
  // Sort by known tab order, NOT frame x: after a while the app re-lays
  // out the SST buttons and frame order flips (我的/书架/书城 on device),
  // which would assign targets in reverse. Title order never changes.
  visible.sort((a, b) =>
    SS_ORIGINAL_ORDER.indexOf(titleOfButton(a)) -
    SS_ORIGINAL_ORDER.indexOf(titleOfButton(b)));
  // Taps stay on the SST buttons (the CYL buttons beneath do not receive
  // them - v1.0.7 pass-through made every tab dead). The button hook below
  // remaps original indices to filtered ones.
  // Tap targets: _UITabButton frames in window coordinates, deduped by x
  // (the platter renders the same buttons twice).
  const targets = [];
  for (const tb of safe(() => views("_UITabButton"), [])) {
    const r = windowRect(tb);
    if (r && r[1] >= device.height - 180 && !targets.some(t => Math.abs(t[0] - r[0]) < 2))
      targets.push(r);
  }
  targets.sort((a, b) => a[0] - b[0]);
  // AutoLayout resets frames immediately (v1.0.4 setFrame did nothing on
  // device), but it does not touch transform: shift each button sideways
  // onto its tap target with a translation transform.
  const diag = [];
  visible.forEach((b, i) => {
    const title = titleOfButton(b);
    const rect = windowRect(b);
    if (!rect) return;
    remember(b);
    // Even centers, NOT the CYL button frames: on device the CYL layer
    // now keeps 5 slots (buttons at x 4/196/260 in a 348-wide platter),
    // so aligning to it leaves the hidden tabs' blanks in place, and its
    // platter width flips between layouts, which made dx alternate.
    const targetCenter = device.width * (i + 0.5) / visible.length;
    // windowRect already includes the current transform; subtract it back
    // out, otherwise each tick recomputes dx=0 and the bar oscillates.
    const curTx = safe(() => b.transform()[4], 0) || 0;
    // Cache dx per title after first compute: recomputing from live
    // frames/targets each tick can alternate on device and the bar
    // jitters. A cached dx can only ever re-apply the same shift.
    const computed = Math.round(targetCenter - (rect[0] + rect[2] / 2 - curTx));
    // Only cache a trustworthy dx: real targets present and a real shift.
    // Caching a first-tick dx=0 (buttons still carrying the previous
    // injection's transform) froze the bar at its original positions.
    if (!(title in ssDxCache) && Math.abs(computed) >= 10)
      ssDxCache[title] = computed;
    const dx = title in ssDxCache ? ssDxCache[title] : computed;
    if (Math.abs(dx - curTx) > 1) safe(() => b.setTransform_([1, 0, 0, 1, dx, 0]));
    transformed.add(b);
    diag.push(title + " dx=" + dx);
  });
  // The CYL layer is visible now too (5 slots, buttons at 0/3/4), so
  // shift its buttons to the same even centers. Duplicated platter
  // copies share the title and get the same cached dx.
  const cylDiag = [];
  for (const tb of safe(() => views("_UITabButton"), [])) {
    const title = labelTextsIn(tb, 3).find(x => SS_ORIGINAL_ORDER.includes(x));
    if (!title || hiddenTitles().has(title)) continue;
    const r = windowRect(tb);
    if (!r || r[1] < device.height - 180) continue;
    const idx = visible.findIndex(b => titleOfButton(b) === title);
    if (idx < 0) continue;
    const target = device.width * (idx + 0.5) / visible.length;
    const curTx = safe(() => tb.transform()[4], 0) || 0;
    const computed = Math.round(target - (r[0] + r[2] / 2 - curTx));
    if (!(title in cylDxCache) && Math.abs(computed) >= 10)
      cylDxCache[title] = computed;
    const dx = title in cylDxCache ? cylDxCache[title] : computed;
    if (Math.abs(dx - curTx) > 1) safe(() => tb.setTransform_([1, 0, 0, 1, dx, 0]));
    transformed.add(tb);
    if (!cylDiag.some(d => d.startsWith(title))) cylDiag.push(title + " dx=" + dx);
  }
  const cylStr = cylDiag.join(" | ");
  if (cylStr && fixSSTabBar.lastCyl !== cylStr) {
    fixSSTabBar.lastCyl = cylStr;
    log("FanqieLite: cylalign " + cylStr);
  }
  const diagStr = diag.join(" | ");
  if (fixSSTabBar.lastDiag !== diagStr) {
    fixSSTabBar.lastDiag = diagStr;
    log("FanqieLite: ssalign " + diagStr);
  }
}

// SST buttons carry original indices (书城0 短剧1 书架2 福利3 我的4); after
// filtering only 0/1/2 exist. Intercept the button's action, translate the
// title to its filtered index, and select it directly.
// Anti-flash: returning from background, the app unhides/re-lays out the
// bar and the 1.5s tick fixes it a beat later - visible flash. Force the
// hidden tabs hidden at the setter, and re-align synchronously on layout.
if (cls("SSTabBarTextButton")) {
  hook("SSTabBarTextButton", "setHidden:", (self, orig, value) => {
    orig(hiddenTitles().has(ssTitleOf(self)) ? true : value);
  });
}
if (cls("SSTabBar")) {
  hook("SSTabBar", "didMoveToWindow", (self, orig) => {
    orig();
    safe(() => fixSSTabBar());
  });
}
let internalSelect = false;
function selectTab(controller, idx) {
  internalSelect = true;
  safe(() => controller.setSelectedIndex_(idx));
  internalSelect = false;
}
hook("SSTabBarTextButton", "sendActionsForControlEvents:", (self, orig, events) => {
  const title = trim(textOfAny(self)) || trim(a11yOf(self)) ||
    labelTextsIn(self, 3).find(x => KNOWN_TABS.includes(x)) || "";
  const kept = KNOWN_TABS.filter(t => !hiddenTitles().has(t));
  const idx = kept.indexOf(title);
  if (idx < 0) return; // hidden tab: swallow
  let r = safe(() => self.nextResponder(), null);
  for (let depth = 0; r && depth < 10; depth++) {
    if (responds(r, "viewControllers") && responds(r, "setSelectedIndex:")) {
      const vcs = safe(() => r.viewControllers(), null);
      let target = idx;
      if (Array.isArray(vcs)) {
        const found = vcs.findIndex(vc => tabTitleOfVC(vc) === title);
        if (found >= 0) target = found;
      }
      log("FanqieLite: sstap " + title + " -> " + target);
      selectTab(r, target);
      return;
    }
    r = safe(() => r.nextResponder(), null);
  }
  orig(events); // no controller found: let the app handle it
});
// On device the tap never reached sendActionsForControlEvents: (no sstap
// log), so the SST handler must call setSelectedIndex: with the ORIGINAL
// index itself. Remap those calls: 0->0, 2->1, 4->2; 1/3 are hidden tabs.
// CYL buttons receive no taps (v1.0.7), so tap-driven calls are SST's.
hook("UITabBarController", "setSelectedIndex:", (self, orig, idx) => {
  if (internalSelect) { orig(idx); return; }
  const title = SS_ORIGINAL_ORDER[idx];
  if (!title) { orig(idx); return; }
  if (hiddenTitles().has(title)) {
    log("FanqieLite: selidx " + idx + " (" + title + ") swallowed");
    return;
  }
  const target = SS_ORIGINAL_ORDER.filter(t => !hiddenTitles().has(t)).indexOf(title);
  log("FanqieLite: selidx " + idx + " (" + title + ") -> " + target);
  if (target >= 0) orig(target);
});

// ---------- ads: known SDK classes ----------
const AD_VIEW_CLASSES = [
  "BUSplashAdView", "BUNativeExpressSplashView", "BUNativeExpressBannerView",
  "BUNativeExpressAdView", "BUNativeAdRelatedView",
  "ABUSplashAdView", "ABUNativeExpressAdView", "ABUNativeExpressBannerView",
  "GDTUnifiedBannerView", "GDTNativeExpressAdView",
  "BaiduMobAdView", "WindBannerAdView", "WindNativeAdView",
  "KSAdFeedView", "KSSplashAdView",
];
// [class, selector] pairs made to do nothing. Guarded by existence checks,
// so a missing SDK or a renamed method is a no-op, not an error.
// Rewarded-video classes are intentionally absent.
const AD_LOAD_BLOCKERS = [
  ["BUSplashAdView", "loadAdData"],
  ["BUNativeExpressSplashView", "loadAdData"],
  ["BUNativeExpressBannerView", "loadAdData"],
  ["ABUSplashAd", "loadAdData"],
  ["GDTUnifiedBannerView", "loadAdAndShow"],
  ["GDTSplashAd", "loadAdAndShowInWindow:withBottomView:skipView:"],
  ["GDTSplashAd", "loadAdAndShowInWindow:"],
  ["GDTUnifiedInterstitialAd", "loadAd"],
  ["BUNativeExpressFullscreenVideoAd", "loadAdData"],
];
const presentAdClasses = [];
const loadBlockers = [];
for (const name of AD_VIEW_CLASSES) if (cls(name)) presentAdClasses.push(name);
for (const [name, sel] of AD_LOAD_BLOCKERS) {
  const k = cls(name);
  if (!k) continue;
  if (!presentAdClasses.includes(name)) presentAdClasses.push(name);
  if (safe(() => k.instancesRespondToSelector_(sel), false)) loadBlockers.push(always(name, sel, 0));
}
function hideAdViews() {
  if (!pref("noAds")) return;
  for (const name of presentAdClasses) {
    for (const v of views(name)) if (!isHidden(v)) hide(v);
  }
}

// ---------- ads: feed cards with an exact 「广告」 badge ----------
function hideAdCards(labels) {
  if (!pref("noAds") || !pref("hideAdCards")) return;
  for (const label of labels) {
    const t = trim(textOf(label));
    if (t !== "广告" && !/^广告[·・|]/.test(t)) continue;
    const rect = windowRect(label);
    if (!rect || rect[2] > 90) continue; // a badge, not body text
    let cur = label;
    for (let depth = 0; depth < 8; depth++) {
      const parent = superviewOf(cur);
      if (!parent) break;
      cur = parent;
      const f = frameOf(cur);
      if (!f) continue;
      const looksLikeCard = /Cell|Card|Ad|Feed|Banner|Promo/i.test(clsName(cur));
      const parentName = clsName(superviewOf(cur) || {});
      const inList = /Collection|Table/.test(parentName);
      if (f[2] >= device.width * 0.55 && f[3] >= 50 && f[3] <= 450 && (looksLikeCard || inList)) {
        hide(cur);
        break;
      }
      if (f[3] > 450) break; // climbed into the page itself; stop
    }
  }
}

// ---------- reader promo card (AI互动剧「去试玩」整页卡) ----------
// 2027-01-02 user screenshot: full-page promo card inside the reader.
// Anchor on the button text, climb to the card container, hide it.
const readerPromoHooked = new Set();
let readerPromoLogged = false;
function hideReaderPromo(labels) {
  if (!pref("noAds")) return;
  for (const label of labels) {
    const t = trim(textOf(label));
    if (!["去试玩", "立即试玩", "AI互动剧", "立即下载", "点击下载",
          "马上下载", "立即体验", "免费试玩"].includes(t)) continue;
    let cur = label, card = null;
    for (let depth = 0; depth < 10; depth++) {
      const parent = superviewOf(cur);
      if (!parent) break;
      cur = parent;
      const f = frameOf(cur);
      if (!f) continue;
      if (f[2] >= 280 && f[3] >= 120 && f[3] <= 720) card = cur;
      if (f[3] > 720) break;
    }
    if (!card) continue;
    if (!isHidden(card)) {
      hide(card);
      if (!readerPromoLogged) {
        readerPromoLogged = true;
        const r = windowRect(card);
        log("FanqieLite: hid reader promo " + clsName(card) +
            (r ? "@" + r.map(n => Math.round(n)).join(",") : ""));
      }
    }
    // Anti-flash: force-hide at the setter, but only for promo-looking
    // classes - never generic containers that normal pages reuse.
    const name = clsName(card);
    if (/Ad|Promo|Banner|Interact|Drama|Game/i.test(name) &&
        !readerPromoHooked.has(name) && cls(name)) {
      readerPromoHooked.add(name);
      hook(name, "setHidden:", (self, orig, value) => {
        orig(pref("noAds") ? true : value);
      });
    }
  }
}

// ---------- discovered ad-like views ----------
// No known ad SDK class exists on device (adSDK=none-found), so discover
// ad-looking containers in the live hierarchy and hide them. Rewarded
// video classes are excluded: user-initiated watch-for-reward stays.
const adViewHooked = new Set();
const adViewLogged = new Set();
function isAdLikeClass(name) {
  if (/Reader|Download|Header|Shadow|Adapter|Loading|Badge|Address|Admin|Advance|Reward/i.test(name)) return false;
  return /(^|[^a-z])Ad|Splash|Banner|Promo|Interstitial/i.test(name);
}
function hideDiscoveredAdViews() {
  if (!pref("noAds")) return;
  let visited = 0;
  const walk = (o, depth) => {
    if (depth < 0 || !o || visited >= 3000) return;
    visited++;
    const name = clsName(o);
    if (isAdLikeClass(name) && !isHidden(o)) {
      const r = windowRect(o);
      if (r && r[2] >= 200 && r[3] >= 40 && r[3] <= 760 &&
          r[1] < device.height - 100 && !/TabBar/.test(name)) {
        hide(o);
        if (!adViewLogged.has(name)) {
          adViewLogged.add(name);
          log("FanqieLite: hid adview " + name + "@" + r.map(n => Math.round(n)).join(","));
        }
        if (!adViewHooked.has(name) && cls(name)) {
          adViewHooked.add(name);
          hook(name, "setHidden:", (self, orig, value) => {
            orig(pref("noAds") ? true : value);
          });
        }
      }
    }
    for (const sub of subviewsOf(o)) walk(sub, depth - 1);
  };
  for (const root of safe(() => views("UIWindow"), [])) walk(root, 14);
}

// ---------- splash skip ----------
const tappedAt = new Map();
function autoSkip(labels) {
  if (!pref("noAds") || !pref("autoSkip")) return;
  const now = Date.now();
  for (const label of labels) {
    const t = trim(textOf(label));
    if (t.length > 10 || !/跳过|Skip/i.test(t)) continue;
    const rect = windowRect(label);
    if (!rect || rect[1] > 240) continue; // splash skip sits near the top
    let cur = label;
    for (let depth = 0; depth < 5 && cur; depth++) {
      if (/Button/i.test(clsName(cur)) &&
          safe(() => cur.respondsToSelector_("sendActionsForControlEvents:"), false)) {
        const k = keyOf(cur);
        if (now - (tappedAt.get(k) || 0) > 5000) {
          tappedAt.set(k, now);
          safe(() => cur.sendActionsForControlEvents_(64)); // touchUpInside
          log("FanqieLite: tapped 跳过");
        }
        break;
      }
      cur = superviewOf(cur);
    }
  }
}

// ---------- 我的 page extras: coin card + orange floating button ----------
// User circled both on 2026-12-31. Log named SSMyUserEcommerceBannerView
// on that page; text anchors cover it if the class differs. The floating
// button carries a 发表内容 label at the bottom-right (log: @372,721).
let tick = 0;
let myExtrasLogged = false;
// The app re-shows these between ticks (user: 有时候会突然出现一下), so
// polling alone flashes. Force hidden at the setter and on window attach.
for (const name of ["SSCommunityPublishButton", "SSMyUserEcommerceBannerView"]) {
  if (!cls(name)) continue;
  hook(name, "setHidden:", (self, orig, value) => {
    orig(pref("hideMyExtras") ? true : value);
  });
  hook(name, "didMoveToWindow", (self, orig) => {
    orig();
    if (pref("hideMyExtras")) safe(() => self.setHidden_(true));
  });
}
let floatLogged = false;
function hideMyPageExtras(labels) {
  if (!pref("hideMyExtras")) return;
  // Device log named the orange ball: SSCommunityPublishButton@334,710,44,44
  for (const v of safe(() => views("SSCommunityPublishButton"), [])) {
    if (!isHidden(v)) {
      hide(v);
      if (!floatLogged) { floatLogged = true; log("FanqieLite: hid float SSCommunityPublishButton"); }
    }
  }
  for (const v of safe(() => views("SSMyUserEcommerceBannerView"), [])) {
    if (!isHidden(v)) {
      hide(v);
      if (!myExtrasLogged) { myExtrasLogged = true; log("FanqieLite: hid SSMyUserEcommerceBannerView"); }
    }
  }
  for (const label of labels) {
    const t = trim(textOf(label));
    const rect = windowRect(label);
    if (!rect) continue;
    if (t.includes("微信提现") || t.includes("今日专属福利")) {
      let cur = label, card = null;
      for (let depth = 0; depth < 8; depth++) {
        const parent = superviewOf(cur);
        if (!parent) break;
        cur = parent;
        const f = frameOf(cur);
        if (!f) continue;
        if (f[2] >= 300 && f[3] >= 60 && f[3] <= 220) card = cur;
        if (f[3] > 220) break;
      }
      if (card && !isHidden(card)) {
        hide(card);
        if (!myExtrasLogged) { myExtrasLogged = true; log("FanqieLite: hid coin card " + clsName(card)); }
      }
    }
    if (t === "发表内容" && rect[1] >= device.height - 220) {
      let cur = label;
      for (let depth = 0; depth < 6; depth++) {
        const f = frameOf(cur);
        if (f && f[2] >= 36 && f[2] <= 110 && f[3] >= 36 && f[3] <= 110) {
          if (!isHidden(cur)) {
            hide(cur);
            if (!floatLogged) { floatLogged = true; log("FanqieLite: hid float " + clsName(cur)); }
          }
          break;
        }
        const parent = superviewOf(cur);
        if (!parent) break;
        cur = parent;
      }
    }
  }
  // Fallback for the floating button: small square view bottom-right with
  // a float-like class name; log candidates once if none matched.
  const cands = [];
  const walk = (o, depth) => {
    if (depth < 0 || !o || cands.length >= 20) return;
    const rect = windowRect(o);
    if (rect && rect[0] >= device.width - 100 && rect[1] >= device.height - 280 &&
        rect[1] < device.height - 60 && rect[2] >= 36 && rect[2] <= 100 &&
        rect[3] >= 36 && rect[3] <= 100 && !isHidden(o)) {
      cands.push(o);
    }
    for (const sub of subviewsOf(o)) walk(sub, depth - 1);
  };
  for (const root of safe(() => views("UIWindow"), [])) walk(root, 12);
  for (const o of cands) {
    // 书城 page float is a plain UIButton@338,702,36,44 inside an
    // SSTouchIgoringView wrapper (device log); hide the wrapper.
    if (clsName(o) === "UIButton") {
      const parent = superviewOf(o);
      const target = parent && /SSTouchIgoringView/.test(clsName(parent)) ? parent : o;
      if (!isHidden(target)) {
        hide(target);
        log("FanqieLite: hid float " + clsName(target) + " (UIButton)");
      }
      continue;
    }
    if (/Float|Suspend|Ball|Drag|Entrance/i.test(clsName(o))) {
      hide(o);
      if (!floatLogged) { floatLogged = true; log("FanqieLite: hid float " + clsName(o)); }
    }
  }
  if (!floatLogged && cands.length && tick >= 3) {
    floatLogged = true;
    log("FanqieLite: floatcand " + cands.map(o =>
      clsName(o) + "@" + windowRect(o).map(n => Math.round(n)).join(",")).join(" | "));
  }
}

// ---------- run ----------
let diagnosed = false;
function apply() {
  tick++;
  const labels = safe(() => views("UILabel"), []);
  safe(() => fixStandardTabBar());
  safe(() => fixTabBarButtons());
  safe(() => fixCustomTabBar(labels));
  safe(() => fixSSTabBar());
  if (tick % 2 === 1) {
    safe(() => hideAdViews());
    safe(() => hideDiscoveredAdViews());
  }
  safe(() => hideAdCards(labels));
  safe(() => hideMyPageExtras(labels));
  safe(() => hideReaderPromo(labels));
  safe(() => autoSkip(labels));
  if (!diagnosed) {
    diagnosed = true;
    const tabs = [];
    for (const label of labels) {
      const t = trim(textOf(label));
      const rect = windowRect(label);
      if (KNOWN_TABS.includes(t) && rect && rect[1] >= device.height - 170 && !tabs.includes(t)) tabs.push(t);
    }
    log("FanqieLite: tabs=" + (tabs.join("/") || "none-found") +
        " adSDK=" + (presentAdClasses.join(",") || "none-found") +
        " hiding=" + [...hiddenTitles()].join("/"));
  }
  // Once, ~12s in: report which tab buttons are still visible, and walk the
  // real view hierarchy (views("UIView") only returns exact-class matches,
  // 30 of them on device) listing ad-looking class names for the next version.
  if (tick === 9) {
    const visible = [];
    for (const bar of views("UITabBar")) {
      const walkBar = (o, depth) => {
        if (depth < 0 || !o) return;
        const label = trim(a11yOf(o)) || trim(textOfAny(o));
        if (KNOWN_TABS.includes(label) && !isHidden(o) && !visible.includes(label)) visible.push(label);
        for (const sub of subviewsOf(o)) walkBar(sub, depth - 1);
      };
      walkBar(bar, 5);
    }
    log("FanqieLite: visibleTabs=" + (visible.join("/") || "none-found"));
    if (!presentAdClasses.length) {
      const found = new Set();
      let visited = 0;
      const walk = (o, depth) => {
        if (depth < 0 || !o || visited >= 3000) return;
        visited++;
        const name = clsName(o);
        if (/(^|[^a-z])Ad|Splash|Banner|Promo|Interstitial|RewardVideo/i.test(name) &&
            !/Reader|Download|Header|Shadow|Adapter|Loading|Badge/i.test(name)) found.add(name);
        for (const sub of subviewsOf(o)) walk(sub, depth - 1);
      };
      for (const root of safe(() => views("UIWindow"), [])) walk(root, 14);
      log("FanqieLite: adlike visited=" + visited +
          " classes=" + ([...found].slice(0, 60).join(",") || "none"));
    }
    // What else lives at the bottom of the screen? On device the CYLTabBar
    // already had only 3 buttons while all 5 tabs stayed visible, so a
    // second visual bar must exist; name it.
    const bottom = [];
    let seen = 0;
    const walkBottom = (o, depth) => {
      if (depth < 0 || !o || seen >= 3000 || bottom.length >= 60) return;
      seen++;
      const rect = windowRect(o);
      if (rect && rect[1] >= device.height - 180 && rect[3] <= 180 && rect[2] >= 60) {
        const t = trim(textOfAny(o)) || trim(a11yOf(o));
        bottom.push(clsName(o) + "@" + rect.map(n => Math.round(n)).join(",") + (t ? ":" + t : ""));
      }
      for (const sub of subviewsOf(o)) walkBottom(sub, depth - 1);
    };
    for (const root of safe(() => views("UIWindow"), [])) walkBottom(root, 14);
    log("FanqieLite: bottom " + (bottom.join(" | ") || "none"));
  }
}
function applyPrefs() {
  for (const turn of loadBlockers) safe(() => turn(!!pref("noAds")));
}
applyPrefs();
apply();
every(1.5, apply);
onPrefs(() => { restoreAll(); standardDone = false; applyPrefs(); apply(); });
onSwitch(on => { if (on) { applyPrefs(); apply(); } else restoreAll(); });
