<p align="center">
  <img src="https://img.shields.io/badge/DeepSeek%20Harness-插件-green" alt="DeepSeek Harness plugin">
  <img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT">
  <img src="https://img.shields.io/badge/Node.js-22+-brightgreen" alt="Node 22+">
  <img src="https://img.shields.io/badge/平台-Web-orange" alt="Web">
</p>

<h1 align="center">🔊 dsh-tts</h1>
<p align="center"><b>DeepSeek Harness 语音播报插件</b><br/>每条 AI 回复一键朗读 · 自动朗读开关 · 免费免注册</p>

---

## 它是什么

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 Web 界面里加两个小东西：

- **每条 AI 回复下方的 🔊 喇叭按钮**：点击朗读该条回复，再点停止，点别的喇叭自动打断；
- **输入框左侧的自动朗读开关**：开启后，新回复生成完自动开读，历史消息不误播；开关状态会被记住，重启不丢。

语音来自微软 Edge「大声朗读」同款神经音色（**晓晓 zh-CN-XiaoxiaoNeural**，语速 +10%），**完全免费、无需注册、无字数配额**。

## ✨ 功能特性

| 特性 | 说明 |
| --- | --- |
| 🎙 句子队列流式播报 | 按句合成：首句约 1 秒即开播，后续句子边播边合成，不打断不等待 |
| ⚡ 首句预合成 | 新回复一生成完就预合成首句，手动点击几乎零等待 |
| 🔁 双层缓存 | 同一段文字只合成一次（内存缓存 + 同请求去重），重复播放即时响应 |
| 🧹 文本清洗 | 自动剥离 Markdown 符号、代码块、链接、图片、数学公式，不读"反引号、井号" |
| 🛑 智能打断 | 点别的喇叭、发新消息、关闭开关——任何一处都会立即停止当前朗读 |
| 💾 状态持久化 | 自动朗读开关存在浏览器 localStorage，重启 Harness 后依然生效 |
| 🎨 原生观感 | 按钮样式与系统操作按钮统一（28px 圆形 SVG 图标，播放中蓝色脉冲） |
| 🔌 零依赖 | 不 import 任何平台内部包，纯 Node API + HTTP 接口，安装即用 |

## 🚀 快速开始

### 前置条件

- 已安装 **DeepSeek Harness**（web 配置，Node.js 22+）
- 一个**本地代理**（Clash / v2rayN 等），监听 `127.0.0.1:7890`

> 为什么需要代理：Edge-TTS 的服务器 `speech.platform.bing.com` 在国内网络直连会被掐断 TLS 握手（TCP 通、应用层不通）。插件通过代理的 CONNECT 隧道访问它，**只对这一个域名生效**，不影响你其他任何网络设置。

### 安装

```bash
# 1. 克隆本仓库
git clone https://github.com/stalingalaxy2-ship-it/dsh-tts.git
cd dsh-tts

# 2. 安装到你的 web 配置（用绝对路径）
dsh plugin --profile web add "C:/完整路径/dsh-tts"

# 3. 重启 Harness
```

重启后打开 `http://127.0.0.1:3080`，每条回复下方会出现 🔊 喇叭按钮，输入框左侧出现自动朗读开关。

### 配置

代理端口默认 `7890`，如果你的代理端口不同，改 `cordis.patch.yml`：

```yaml
- insert:
    - id: dsh-tts
      name: dsh-tts
      config:
        proxyPort: 你的端口   # 例如 7897
```

改完重启 Harness 生效。

## 🧭 使用说明

| 操作 | 效果 |
| --- | --- |
| 点消息下方 🔊 | 朗读该条回复（首句约 1 秒出声） |
| 再点一次 🔊 | 停止朗读 |
| 点另一条消息的 🔊 | 打断当前朗读，改读新的 |
| 点输入框左侧开关 | 切换自动朗读（蓝色=开）；**关闭时正在读的声音立即停止** |
| 朗读中发新消息 | 声音立即停止 |

## 🧠 工作原理

```
浏览器页面（Web 客户端）
  ├─ 🔊 喇叭按钮（每条回复的操作条）  ← 状态机：待播放 → 合成中 → 播放中
  ├─ 自动朗读开关（输入框工具行）     ← localStorage 持久化
  ├─ 句子队列播放器（首句优先 + 后台预取后续句子）
  │
  │  fetch POST（同源 HTTP，JSON）
  ▼
DSH 后端（本插件注册的三个接口）
  ├─ POST /dsh-tts/getSentences   清洗 + 按中文标点切句（短句合并至 ≥15 字）
  ├─ POST /dsh-tts/tts            合成（按文本哈希缓存 + 并发去重）
  └─ GET  /dsh-tts/health         健康检查（缓存条数 / 捕获文本数）
        │
        │  拉起 node 子进程（读取 stdin 文本 → stdout 输出 base64 MP3）
        ▼
   子进程：本地生成 DRM token（Sec-MS-GEC）
        → CONNECT 隧道 → 本机代理(7890) → TLS → 手写 WebSocket 帧
        → wss://speech.platform.bing.com/.../edge/v1
        → 晓晓 +10% 语速 · 24kHz/48kbps 单声道 MP3
```

三个设计要点：

1. **按句合成而不是整段合成**：首句秒出，长回复不必等整段合成完；
2. **合成去重**：同一文本的并发请求共享同一次合成（"搭同一班车"）；
3. **无隐式依赖**：后端刻意不 import 平台内部包，只用 Node 原生 API 与注入服务——规避模块实例与远程注册的兼容性问题。

## 🛠 自检工具

`tools/selftest.cjs` 可脱离 Harness 单独验证合成链路（需要 Node 22+ 与本地代理）：

```bash
node tools/selftest.cjs 7890 "你好，测试。"
```

成功会在目录下生成 `edge-tts-selftest.mp3` 并打印 `OK bytes=…`。

## ❓ 常见问题

| 现象 | 原因与处理 |
| --- | --- |
| 点喇叭转圈后回到原样，下方出现红字 | 按红字提示排查；最常见是代理没开或端口不对（红字会显示 `tunnel failed … 127.0.0.1:7890?`） |
| 有声但只读了一点点就停 | 浏览器自动播放限制——点一下页面任意位置后再试；插件已内置静音解锁兜底 |
| 自动朗读不触发 | 只对**新生成**的回复生效（历史消息不自动读，是设计如此）；确认开关是蓝色 |
| 切换会话后没有自动朗读 | 设计限制：自动朗读只跟随当前打开的会话（手动点喇叭在任何会话都可用） |
| 首句要等 1~2 秒 | 正常：首句包含一次网络往返；重复点击同一文本会命中缓存即时播放 |
| 想换音色/语速 | 改 `lib/index.js` 里 `ttsScript` 中的 `zh-CN-XiaoxiaoNeural` 与 `rate='+10%'` |

## 📁 目录结构

```
dsh-tts/
├── lib/
│   ├── index.js          # 后端：HTTP 接口 + Edge-TTS 合成（Clash 隧道 + DRM token）
│   └── client.js         # 前端：喇叭按钮 + 自动朗读开关 + 句子队列播放器
├── tools/
│   └── selftest.cjs      # 独立自检脚本（脱离 Harness 验证合成链路）
├── cordis.patch.yml      # 插件配置层（挂载行 + proxyPort）
├── package.json          # dsh.bundle / dsh.client 声明
├── LICENSE
└── README.md
```

## ⚠️ 免责声明

- 本插件使用微软 Edge「大声朗读」的**非官方接口**，仅供学习研究；接口可能随时变更或失效，请自行承担使用风险；
- 合成请求会经过你的本地代理发送到微软服务器，请确认这符合你的使用习惯与所在地法律法规；
- 本项目与微软、DeepSeek 均无关联。

## 📄 许可证

[MIT](./LICENSE) © dsh-tts contributors
