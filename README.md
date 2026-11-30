# 3D WebGame Agent 2.1

魔搭 × Qoder × 盛趣游戏「AI+∞ 第三期：AI 造游戏」参赛作品。这个 MIT 工作台让创作者输入一句玩法构想，生成可玩的 Three.js 关卡，再观察 Agent 怎样找到缺陷、修改规则，并用原来的输入复测。

## 本地运行

需要 Node.js 22.12+ 和支持 WebGL 2 的浏览器。运行时可完全离线，首次安装需要获取 npm 依赖。

```sh
npm ci
npm test
npm run build
npm start
```

打开 **http://127.0.0.1:4580/**，点击「一键运行四阶自愈闭环」。默认服务只绑定本机。开发模式用 `npm run dev`，同样使用真实 HTTP/SSE 后端。开发和生产服务均接受 `PORT` 与 `HOST` 环境变量。

1. 在「断刃山道」检查橙色热力点和树冠白斑。闭环完成后，打开「双态对比」，按播放、逐帧或拖动时间轴。两侧共享种子、初始状态与动作。
2. 选「寒桥试剑」，运行闭环。打开骨骼探针切到握点特写，在「重放用例」里选择短按或武器挂点，点击顶部「导出重放包」。同一面板的「载入重放 JSON」可在新会话中恢复场景并播放原动作。
3. 在「自由造关工坊」输入例如「熔岩断桥上的双柱弹反试炼场，带追击傀儡与落石机关」。生成会自动启动首次体检和修复。选「改造当前关卡」可调换地貌、调整柱数、增减敌人和落石。
4. 「接管试玩」启用 WASD / 方向键移动、J 挥刀、K 弹反与空格跳跃。清除傀儡并抵达山门即通关。「造关 / 下载」可查看关卡程序并导出自包含 HTML，用浏览器直接打开即可玩。

## 实机结果

以下 2.1 数据来自加入泛光限幅前的 1280 × 720 Chromium / Apple M5 Pro Metal 验收。浏览器与服务端独立核对物理结果，服务端从 PNG 重新计算像素。山道首次调整反射增益后仍有 624 个白点，下一轮根据残余机位诊断同时调整粗糙度、金属度及反射强度，降至 0。每次运行都会重新采样。 [逐用例 JSON 记录](docs/acceptance.apple-metal.json)

| 场景与验收项 | 修前 | 修后 | 数据来源 |
| --- | ---: | ---: | --- |
| 山道，八向无逃逸网格中心 | 14 | 0 | 洪泛可达网格上的胶囊步进 |
| 山道，六机位死白高光 | 682 px | 0 px | 6 × 256 × 144，RGB 三通道均 ≥ 248 |
| 寒桥，8 ms 弹反脉冲 | 0 / 12 | 12 / 12 | 60 Hz tick 内事件注入 |
| 寒桥，腕部到握柄距离 | 38.2 cm | 3.1 cm | Three.js 骨骼与握柄世界坐标 |
| 封路审计夹具，出生到终点 | BFS 阻断，Bot 在第 73 tick 停下 | 开路后第 115 tick 通关 | 原始 8 m 横墙与修后 2.9 m 墙体各自实跑 |
| 熔桥，出生首帧扣血 | 20 HP | 0 HP | 初始快照及第一步状态 |
| 熔桥，六机位平均亮度 | 37.9 / 255 | 82.2 / 255 | 显示变换后的亮度直方图 |

同一套三场景在隔离的 Linux ARM64 工作台与 Chromium 探针池容器中也通过。SwiftShader 实测山道高光为 688 → 0 px，卡死点仍为 14 → 0。 [ARM64 容器实测](docs/acceptance.linux-arm64.json)

山道和寒桥是面向回归测试的可玩缺陷夹具。工坊默认样板提供第三个可交互工程，也可从输入生成新工程。离线创作器支持四种地貌、一到八根柱、追击、最多六段落石、可搭乘的移动平台、最多八把钥匙和带门禁的山门。工坊对账单展示已编译机制、数量上限及未编译片段；在线创作器可用模型把自然语言翻译成同一蓝图。完整开发过程、现场录像、截图和实测边界见手记。 [六节开发者实践手记](docs/开发者实践手记.md) · [探针实现笔记](docs/工程手记.md)

## 四阶闭环

| 阶段 | 输入 | 执行与证据 |
| --- | --- | --- |
| Creator | 样板工程或自然语言蓝图 | 装载场景与规则模块，生成种子、碰撞体、可玩目标和独立关卡程序 |
| Playtest Probe | `window.__GAME_DEBUG__` | 读取状态，洪泛网格，验证出生点经钥匙、门到终点的连续胶囊路径，在 900 tick 内用真实输入驱动通关，另测八向步进、跨帧短按及出生伤害，生成可重放用例 |
| Blind Visual Critic | 同一 WebGL 场景的六个固定机位 | 抓取无损 PNG，计算过曝、亮度与 P90−P10 对比度。可调用视觉模型，输入只含图像和盲审问题 |
| Self-Heal & Regression | 物理与图像反馈 | 消费机位诊断，生成 AST 规则修改与阻断墙几何改动。每个候选均重跑物理、Bot 与六机位，最多三轮。高光改善不足 50% 或新增暗机位时切换材质策略。保留通过最多断言的实测候选，只有全部通过时报告 PASS |

界面可切换修前及修后网格，每侧使用对应的可达格、卡点及终点路线。T=0 和 T=12 按钮可恢复盲审器实际使用的起始状态与动作，两者相机编号分别为 C05 和 C06。双态 Diff 保留每轮补丁和实跑结论。SSE 传递实际阶段事件。未配置推理服务时，规则引擎按实测反馈生成补丁。失败断言会保留在回归报告中。在线调用超时或模型返回无效蓝图时，工作台记录原因并回退到本地生成或像素诊断。画面、测量以及逻辑断言始终在本地工程内执行。

探针面板还显示三项发行检查。实时视口与独立游戏沿镜头到玩家的三条射线检测前景网格，挡住角色时将相应景物设为 30% 不透明度，移开后恢复。六机位盲审用实心材质保存可比画面，另外从 GPU 回读泛光限幅前后的线性 RGB 峰值，阈值为 3.0，最终图像中的死白像素仍独立计数。工坊单文件内嵌运行时及场景，浏览器回归在断网的 `file://` 页面中检查按键、重启与零子资源请求。

## 重放与自动化

调试接口暴露 `getState()`、`reset(initialState)`、`step(dt, input)`、`scene` 与 `rules`。`dt` 使用毫秒，常规步长为 `1000 / 60`。`edges[].ms` 相对于当前 tick 开始。快照包含位置、朝向、动作、血量、敌人、机关相位与 PRNG 状态。导出文件字段如下。

| 字段 | 用途 |
| --- | --- |
| `schemaVersion`、`caseId`、`seed` | 新导出为 `1.1`，兼容 `1.0`，保存缺陷用例与场景种子 |
| `initialState` | 包含 tick 和 RNG 的完整起始快照 |
| `actions[]` | 依次执行的 `{tick, dt, input}` |
| `detectedDefect` | `{severity, code, evidence}`，证据含实际测量值 |
| `scene`、`rules`、`engineVersion` | 原始工程、规则及引擎版本。可使用外部场景 ID 和受支持的历史参数 |
| `beforeRules`、`afterRules`、`afterScene` | 两个可独立执行的版本，包含修后的碰撞几何 |
| `playthrough` | 机器人分别从出生点执行的两份完整通关尝试 |
| `visualWitness` | 独立采样轨迹和阈值、前后各六张内嵌 PNG、机位编号、tick、亮度、溢出像素与 PNG SHA-256 |

1.1 重放精确支持引擎 `2.0.0` 与 `2.1.0`，新包写入 `2.1.0`。其他发行版需要独立的兼容性验证。结构可用 Draft 2020-12 验证器检查。工作台也在 `/schemas/replay-1.1.schema.json` 提供同一文件。[机器可读 Schema](schemas/replay-1.1.schema.json)

2.1 规划器将移动轴取整到 0.0001。浏览器提交的动作逐 tick 在服务端执行，连续位置和握点距离的绝对容差为 0.0001，可达性、胜负、帧号和卡点数量要求完全一致。

浏览器导入时在 HTTPS 或回环地址使用 Web Crypto 复核前后各六张 PNG 的 SHA-256，并在离屏 Canvas 解码像素、重算裁剪数、亮度、对比度和帧摘要。任一机位失败会显示错误，当前工程继续可用。

CLI 读取导出包，解码全部 PNG 并重算直方图、SHA-256 与双态物理断言，再执行实际通关轨迹。视觉部分复验包内采样，可在工作台导入并运行闭环重新绘制 GPU 画面。`1.0` 文件迁移缺失的状态字段，仅在原始规则缺项时按样板补齐。

需要浏览器测试时，macOS 默认选择已安装的 Google Chrome 并请求 ANGLE Metal。Linux 默认找系统 Chromium 并使用 SwiftShader。可设置 `CHROMIUM_PATH` 指向可执行文件，或运行 `npx playwright-core install chromium` 安装对应版本。下列浏览器命令需要工作台已运行。

仓库附带从工作台界面实际导出的七个用例。可直接载入其中一个 JSON，或在终端复算第 42 帧。 [重放包目录](examples/replays) · [帧间短按用例](examples/replays/parry-interframe-drop.json)

```sh
mkdir -p artifacts
npm test
npm run replay -- examples/replays/parry-interframe-drop.json --tick 42
npm run replay -- examples/replays/goal-unreachable.json --side after
npm run probe -- --scene bridge --output artifacts/bridge-report.json --replay artifacts/bridge-case.json
npm run replay -- artifacts/bridge-case.json --tick 42
npm run probe -- --prompt '冰峡中的四柱剑阵，带追击守卫'
npm run test:e2e -- --out artifacts/review-1280w
# 在 Apple 芯片上要求实际 Metal 渲染器
npm run test:e2e -- --metal --out artifacts/metal --report artifacts/metal.json
npm run test:release -- --metal --report artifacts/release.json
```

`npm test` 检查缺陷可达性、动作与骨骼测量、AST 改写、无副作用的复测、生成和改造、序列化重放以及 OpenAI 兼容 HTTP 协议。`test:e2e` 从界面点击运行按钮，验证双态播放、进度条、单步、导出、键盘接管、六机位图像和部署抽屉；它在断网的独立浏览器上下文里重新打开下载的 HTML 游戏。它也检查三种桌面尺寸、控制台与请求、16 轮 GPU buffer 计数，以及原始封路夹具从检出 P0 到实际通关的完整过程。脚本写出六张固定尺寸截图和机器可读报告。

配套的 `test:release` 重跑种子 1784586863，可选参数 `--compare-container <容器ID>` 会将浏览器原始探针请求原样发给回环端口上的第二个 Node 运行时。脚本还分别篡改包内摘要、裁剪数和亮度，并在 1280 × 720 测量导入提示与主按钮的重叠面积。两种上游建议由隔离的 HTTP 测试端点指定，画面、补丁和逐轮回归都在生产工作台执行。真实 GB10 的双模型推理另由部署脚本验收。[2.1 Apple Metal 验收记录](docs/acceptance.v2.1.apple-metal.json)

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
