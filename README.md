# 番茄净化 Lite（jinsb 插件）

给 [jinsb](https://github.com/34306/jinsb) 用的番茄小说（`com.dragon.read`）注入插件：
底栏优化 + 去广告。

## 功能

- 底栏隐藏「短剧」「福利/赚钱」（可分别开关，也可填额外要隐藏的 tab 名），
  剩余 tab 自动均分排版，不留空位；可选隐藏底栏红点。
- 去广告：拦截已知广告 SDK（穿山甲 BU、优量汇 GDT、ABU 聚合等）的开屏/Banner 加载，
  隐藏仍出现的广告视图，隐藏带「广告」角标的信息流卡片，自动点开屏「跳过」。
- 激励广告（主动看视频领金币/奖励）不拦截。
- 不替代网络层拦截：Surge 的番茄模块建议继续开着，两边互补。

## 安装

前提：iOS 27.0–27.2.1；jinsb 直接签名安装（保留 arm64e），不能放 LiveContainer。

1. jinsb → Sources 标签 → 添加源：
   `https://raw.githubusercontent.com/budongshi-bds/fanqie-lite-jinsb/main/repo.json`
2. 安装「番茄净化 Lite」，按需调开关。
3. 打开番茄小说，jinsb → Apps 标签 → 选番茄小说 → Inject。
   注入只持续到番茄关闭，冷启动后重新注入一次。

## 没生效时

把 jinsb 日志里 `FanqieLite:` 开头那行发回来：它列了实际找到的底栏 tab 名和
广告 SDK 类名。有了那行就能针对你这版番茄出 v2，而不是靠猜类名。

## 改完重新打包

改 `tweaks/FanqieLite/tweak.js` 或 `package.json`（记得升 version）后，
跑 `python3 build_repo.py` 重新生成 `repo.json`，再推到本仓库。
