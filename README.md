# 3D WebGame Agent

魔搭 × Qoder × 盛趣游戏「AI+∞ 第三期：AI 造游戏」参赛作品。这个 MIT 工作台让创作者输入一句玩法构想，生成可玩的 Three.js 关卡，再观察 Agent 怎样找到缺陷、修改规则，并用原来的输入复测。

## 本地运行

需要 Node.js 22.12+ 和支持 WebGL 2 的浏览器。运行时可完全离线，首次安装需要获取 npm 依赖。

```sh
npm ci
npm test
npm run build
npm start
```

打开 **http://127.0.0.1:4580/**，点击「一键运行四阶自愈闭环」。默认服务只绑定本机。开发模式用 `npm run dev`，同样使用 4580 及真实 HTTP/SSE 后端。运行其中一个服务即可。

1. 在「断刃山道」检查橙色热力点和树冠白斑。闭环完成后，打开「双态对比」，按播放、逐帧或拖动时间轴。两侧共享种子、初始状态与动作。
2. 选「寒桥试剑」，运行闭环。打开骨骼探针切到握点特写，在「重放用例」里选择短按或武器挂点，点击顶部「导出重放包」。同一面板的「载入重放 JSON」可在新会话中恢复场景并播放原动作。
3. 在「自由造关工坊」输入例如「熔岩断桥上的双柱弹反试炼场，带追击傀儡与落石机关」。生成会自动启动首次体检和修复。选「改造当前关卡」可调换地貌、调整柱数、增减敌人和落石。
4. 「接管试玩」启用 WASD / 方向键移动、J 挥刀、K 弹反与空格跳跃。清除傀儡并抵达山门即通关。「造关 / 下载」可查看关卡程序并导出自包含 HTML，用浏览器直接打开即可玩。

## 实机结果

以下数据来自 1280 × 720 的 Chromium / Apple M5 Pro Metal 验收。浏览器与服务端独立核对物理结果，服务端从 PNG 重新计算像素。每次运行都会重新采样。 [逐用例 JSON 记录](docs/acceptance.apple-metal.json)

| 场景与验收项 | 修前 | 修后 | 数据来源 |
| --- | ---: | ---: | --- |
| 山道，八向无逃逸网格中心 | 14 | 0 | 洪泛可达网格上的胶囊步进 |
| 山道，六机位死白高光 | 682 px | 0 px | 6 × 256 × 144，RGB 三通道均 ≥ 248 |
| 寒桥，8 ms 弹反脉冲 | 0 / 12 | 12 / 12 | 60 Hz tick 内事件注入 |
| 寒桥，腕部到握柄距离 | 38.2 cm | 3.1 cm | Three.js 骨骼与握柄世界坐标 |
| 熔桥，出生首帧扣血 | 20 HP | 0 HP | 初始快照及第一步状态 |
| 熔桥，六机位平均亮度 | 37.9 / 255 | 98.6 / 255 | 显示变换后的亮度直方图 |

同一套三场景在隔离的 Linux ARM64 工作台与 Chromium 探针池容器中也通过。SwiftShader 实测山道高光为 688 → 0 px，卡死点仍为 14 → 0。 [ARM64 容器实测](docs/acceptance.linux-arm64.json)

山道和寒桥是面向回归测试的可玩缺陷夹具。工坊默认样板提供第三个可交互工程，也可从输入生成新工程。离线创作器支持四种地貌、一到八根柱、追击、落石和确定性布局变体；在线创作器可用模型把自然语言翻译成同一蓝图。当前实现与实测边界见[工程手记](docs/工程手记.md)。

## 四阶闭环

| 阶段 | 输入 | 执行与证据 |
| --- | --- | --- |
| Creator | 样板工程或自然语言蓝图 | 装载场景与规则模块，生成种子、碰撞体、可玩目标和独立关卡程序 |
| Playtest Probe | `window.__GAME_DEBUG__` | 读取状态，洪泛网格，规划八向步进、脉冲序列和出生帧检查，生成可重放用例 |
| Blind Visual Critic | 同一 WebGL 场景的六个固定机位 | 抓取无损 PNG，计算过曝、亮度与 P90−P10 对比度。可调用视觉模型，输入只含图像和盲审问题 |
| Self-Heal & Regression | 物理与图像反馈 | 在 AST 中修订规则字面量，生成源码 Diff，热应用到独立实例，并逐条重放原用例 |

SSE 传递实际阶段事件。未配置推理服务时，规则引擎按实测反馈生成补丁。失败断言会保留在回归报告中。在线调用超时或模型返回无效蓝图时，工作台记录原因并回退到本地生成或像素诊断。画面、测量以及逻辑断言始终在本地工程内执行。

## 重放与自动化

调试接口暴露 `getState()`、`reset(initialState)`、`step(dt, input)`、`scene` 与 `rules`。`dt` 使用毫秒，常规步长为 `1000 / 60`。`edges[].ms` 相对于当前 tick 开始。快照包含位置、朝向、动作、血量、敌人、机关相位与 PRNG 状态。导出文件字段如下。

| 字段 | 用途 |
| --- | --- |
| `schemaVersion`、`caseId`、`seed` | 协议版本 `1.0`、缺陷用例及场景种子 |
| `initialState` | 包含 tick 和 RNG 的完整起始快照 |
| `actions[]` | 依次执行的 `{tick, dt, input}` |
| `detectedDefect` | `{severity, code, evidence}`，证据含实际测量值 |
| `scene`、`rules` | 可移植的工程蓝图与缺陷版本参数 |

需要浏览器测试时，macOS 默认选择已安装的 Google Chrome 并请求 ANGLE Metal。Linux 默认找系统 Chromium 并使用 SwiftShader。可设置 `CHROMIUM_PATH` 指向可执行文件，或运行 `npx playwright-core install chromium` 安装对应版本。下列浏览器命令需要工作台已运行。

仓库附带从工作台界面实际导出的六个用例。可直接载入其中一个 JSON，或在终端复算第 42 帧。 [重放包目录](examples/replays) · [帧间短按用例](examples/replays/parry-interframe-drop.json)

```sh
mkdir -p artifacts
npm test
npm run replay -- examples/replays/parry-interframe-drop.json --tick 42
npm run probe -- --scene bridge --output artifacts/bridge-report.json --replay artifacts/bridge-case.json
npm run replay -- artifacts/bridge-case.json --tick 42
npm run probe -- --prompt '冰峡中的四柱剑阵，带追击守卫'
npm run test:e2e -- --out artifacts/review-1280w
# 在 Apple 芯片上要求实际 Metal 渲染器
npm run test:e2e -- --metal --out artifacts/metal --report artifacts/metal.json
```

`npm test` 检查缺陷可达性、动作与骨骼测量、AST 改写、无副作用的复测、生成和改造、序列化重放以及 OpenAI 兼容 HTTP 协议。`test:e2e` 从界面点击运行按钮，验证双态播放、进度条、单步、导出、键盘接管、六机位图像和部署抽屉；它在断网的独立浏览器上下文里重新打开下载的 HTML 游戏。脚本写出六张固定尺寸截图和机器可读报告。

## 配置推理端点

密钥由 Node 进程读取。可用 shell 环境，或先复制 `.env.example` 后执行 `node --env-file=.env dist/server.mjs`。端点优先级为显式 `AI_PROVIDER`，随后按 ModelScope、DashScope、OpenAI 兼容配置依次选择。

| 模式 | 配置 | 工作台默认 |
| --- | --- | --- |
| ModelScope API-Inference | `MODELSCOPE_API_KEY` | `https://api-inference.modelscope.cn/v1`，`Qwen/Qwen3-32B` 与 `Qwen/Qwen2.5-VL-32B-Instruct` |
| DashScope | `DASHSCOPE_API_KEY` | 北京兼容端点，`qwen-plus` 与 `qwen-vl-plus` |
| OpenAI 兼容 / vLLM / SGLang | `OPENAI_BASE_URL`，按需 `OPENAI_API_KEY` | 可用 `VISION_BASE_URL` 单独指定视觉服务 |
| DGX Spark | `AI_PROVIDER=dgx` | Compose 内的 `text:30000/v1` 与 `vision:30000/v1` |
| 本地确定性引擎 | 无密钥或 `AI_PROVIDER=offline` | 物理、像素、语法树诊断和补丁生成 |

使用 `TEXT_MODEL`、`VISION_MODEL` 选择账户实际可用的模型，使用 `OPENAI_BASE_URL` 指定地域或工作空间专属地址。视觉端点需要接受 OpenAI chat completions 的多图 `image_url` 内容。`/api/backend` 显示所选配置，运行中的盲审记录单独标明实际来源。 [ModelScope API 指南](https://www.modelscope.cn/headlines/article/436665) · [DashScope 兼容端点](https://help.aliyun.com/en/model-studio/error-code-start)

## 魔搭创空间与 DGX Spark

在魔搭创建 Docker 类型创空间，使用仓库根目录的 Dockerfile 构建。默认阶段监听 `0.0.0.0:7860`，适配创空间入口。可在平台 Secret 中设置推理密钥，也可直接使用离线引擎。运行阶段含编译产物、PNG 解码器与游戏所需本地资源。 [创空间部署说明](https://modelscope.cn/skills/modelscope/modelscope-studio)

```sh
docker build -t webgame-agent .
docker run --rm -p 127.0.0.1:4580:7860 webgame-agent
```

单机 GB10 方案包含双模型权重修订、统一内存估算、BF16 轮换、Chromium 探针池、就绪检查与逐用例回归命令。 [DGX Spark 部署手册](deploy/dgx-spark/README.md)

## 代码与复用

- `scenes/*/rules.ts` 保存三个样板的规则源文件。`src/core` 提供生成器、模拟器、探针、规则 AST、补丁及重放。
- `src/render` 实现程序化网格、角色骨架、HDR 反射、Bloom 与六机位离屏渲染。相机胶片全部取自正在运行的场景。
- `server` 实现 HTTP/SSE、模型适配、无损图像复算与逐用例回归断言。`scripts` 提供构建、探针 CLI、独立重放与 Playwright 验收。
- `deploy/probe-pool.mjs` 对外提供有限并发的浏览器任务接口。`docs` 保存工程手记及机器实测结果。

原创工程采用 MIT 许可。Three.js、Acorn、PNG 解码器与本地字体沿用各自许可证，构建产物附带第三方许可文本。 [MIT License](LICENSE)
