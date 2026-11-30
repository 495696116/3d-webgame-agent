# 3D WebGame Agent

**面向 Three.js 3D 游戏的自动试玩、确定性双态重放与多机位视觉盲审自愈工作台**

[![在线试玩 · ModelScope Studio](https://img.shields.io/badge/ModelScope_Studio-在线实机试玩-624aff?style=for-the-badge)](https://www.modelscope.cn/studios/QiaoRan2979/3d-webgame-agent)
[![推理引擎 · Qwen3 + Qwen2.5-VL](https://img.shields.io/badge/Qwen3--32B_+_Qwen2.5--VL-Live_Inference-0f766e?style=for-the-badge)](https://www.modelscope.cn/studios/QiaoRan2979/3d-webgame-agent)
[![License · MIT](https://img.shields.io/badge/License-MIT-d97706?style=for-the-badge)](LICENSE)

魔搭 × Qoder × 盛趣游戏「AI+∞ 第三期：AI 造游戏」参赛作品（赛道：**AI 原生游戏创作工具／Agent** · 命题 A 创作反馈自修 + 命题 C 自动试玩测试）。创作者输入一句关卡构想即可生成可玩的 Three.js 3D 关卡，并直观检视 Agent 如何用真实输入探出卡死与封路、从六个固定机位盲审 WebGL 画面、通过 AST 改写规则与碰撞体自愈缺陷，再用同一份种子与输入流逐帧复测验证。

> **在线公开试玩地址**：[https://www.modelscope.cn/studios/QiaoRan2979/3d-webgame-agent](https://www.modelscope.cn/studios/QiaoRan2979/3d-webgame-agent)（已接入魔搭 `Qwen/Qwen3-32B` 与 `Qwen/Qwen2.5-VL-32B-Instruct` 在线推理，亦支持零密钥确定性引擎本地运行）

![3D WebGame Agent 工作台首屏：实时可玩视口、六机位盲审胶片与四阶自愈流水线](docs/review/00-first-screen.png)

## 为什么做这个工具：解决只读源码看不见的四类 3D 游戏真故障

在开发 3D Web 动作游戏的过程中，许多致命问题无法靠静态阅读代码发现——工程能正常编译，帧率稳定在 60 FPS，但玩家一上手就翻车：

1. **「假可达、真封路」**：出生点前有 675 个可活动网格，但一堵 8 米横墙把山门彻底堵死，普通网格计数误判通过，玩家却永远走不到终点。
2. **「凹角吞输入与帧间漏按」**：石碑与护栏夹角让八向步进全部锁死；一次 8 毫秒的快速弹反按下与松开落在同一 60 Hz 帧内，传统轮询直接漏掉整次招架。
3. **「骨骼挂点偏移」**：武器确实绑在 `RightHand` 骨骼上随手挥动，但世界坐标下刀柄距手腕虎口偏离了 38.2 厘米，握在半空。
4. **「特定机位死白过曝与前景挡人」**：顺光机位一切正常，转到逆光仰视机位树冠泛光峰值飙到 153.9、糊成一片死白，或寒松巨石把镜头前的角色严严实实挡住。

`3D WebGame Agent` 给创作工具装上**「一双手」**（60 Hz 确定性胶囊寻路 + 真实按键 Bot + 帧内脉冲探针）和**「一双眼」**（六机位无标签 WebGL 抓帧 + 服务端 PNG 独立像素复核 + GPU 泛光峰值与射线遮挡探针），修完之后必须用**同一组种子、初态与动作流**在修前/修后两个独立世界里同屏复跑对账。

| 断刃山道：双态同输入分屏重放与两轮 AST 材质自修 | 寒桥试剑：骨骼握点 38.2→3.1 cm 校准与 8 ms 脉冲复测 |
| --- | --- |
| ![断刃山道双态分屏对比与 AST 补丁 Diff](docs/review/03-deterministic-split.png) | ![寒桥骨骼握点特写与帧间短按复测](docs/review/04-bridge-socket-input.png) |
| **8 米横墙封路：第 73 tick 检出 P0 阻断 vs 缩墙后第 115 tick 通关** | **自由造关工坊：一句话编译多机关关卡与单文件离线 HTML 导出** |
| ![8米横墙封路前后的同输入双态通关对比](docs/review/02-p0-blocked-wall-heal.jpg) | ![自由造关工坊实机与编译对账单](docs/review/05-forge-playable.png) |

## 四阶自愈闭环架构

![从关卡蓝图到自动试玩、六机位盲审、AST/几何补丁与双态重放回归的完整架构](docs/review/07-workflow-architecture.png)

| 阶段 | 输入 | 执行机制与可核验凭证 |
| --- | --- | --- |
| **01 Creator** | 样板工程或自然语言蓝图 | `Qwen3-32B`（或本地编译器）解析地貌、柱阵、追击守卫、落石波次、移动平台与钥匙门禁，输出编译对账单与独立关卡代码 |
| **02 Playtest Probe** | `window.__GAME_DEBUG__` | 胶囊半径洪泛网格，验证「出生点 → 钥匙 → 机关门 → 终点」有序连通性；900 tick 内以真实输入驱动通关，并检测 1,086 点八向步进、8 ms 帧间短按、骨骼握持欧氏距离、前景射线遮挡半透明（`1.00 → 0.30 → 1.00`）及出生首帧扣血 |
| **03 Blind Visual Critic** | 同一场景六个固定机位 PNG | 抓取 `C01–C06` 无标签无损 PNG（正视、俯视 45°、侧视特写、逆光仰视、运动 `T+0` / `T+12`），`Qwen2.5-VL` 盲审定位问题机位，服务端用 `pngjs` 独立重算死白像素、最暗机位亮度与 GPU 泛光限幅峰值（`<= 3.0`） |
| **04 Self-Heal & Regression** | 物理与视觉缺陷报告 | Acorn 解析并改写规则 AST 字面量、裁剪阻断墙体几何；每轮候选重跑物理、Bot 与六机位（最多三轮，首轮高光改善不足 50% 自动切换互补材质策略），仅当全部断言清零才签发 `PASS` |

## 实机验收数据

以下数据由浏览器与服务端独立复算（服务端直接解码无损 PNG 重算直方图，不信任前端自报值）。断刃山道首轮仅下调反射增益后仍残留白斑，第二轮自动切换粗糙度 + 金属度 + 反射强度组合策略清零，同时守住最暗机位平均亮度 `>= 56` 底线。 [Apple Metal 逐用例记录](docs/acceptance.apple-metal.json) · [2.1 跨运行时回归记录](docs/acceptance.v2.1.apple-metal.json) · [Linux ARM64 容器记录](docs/acceptance.linux-arm64.json)

| 场景与验收项 | 修前实测 | 修后复测 | 核验方式 |
| --- | ---: | ---: | --- |
| 断刃山道 · 八向无逃逸卡死点 | 14 处 | **0 处** | 1,086 个可达网格中心胶囊八向步进 |
| 断刃山道 · 六机位死白过曝像素 | 682 px（限幅后 603 px） | **0 px** | `6 × 256 × 144` PNG，RGB 三通道均 `>= 248` |
| 断刃山道 · GPU 线性泛光峰值与视线遮挡 | 153.9 / 遮挡不透明 | **<= 3.0 / 遮挡自动 30% 透明** | WebGL 帧缓冲峰值回读 + 镜头至角色三射线检测 |
| 寒桥试剑 · 8 ms 帧间弹反短按触发率 | 0 / 12 | **12 / 12** | 60 Hz 单 tick 内按下—抬起脉冲边沿锁存 |
| 寒桥试剑 · `RightHand` 到刀柄握点距离 | 38.2 cm | **3.1 cm** | Three.js 蒙皮骨骼与 `GripAnchor` 世界坐标测量 |
| 封路审计夹具 · 8 m 横墙出生至山门 | BFS 阻断，Bot 停于 73 tick | **缩墙开路，115 tick 通关** | 原始 8 m 墙与修后 2.9 m 墙各自独立载入实跑 |
| 工坊熔桥 · 出生首帧扣血 / 六机位均亮 | 20 HP / 37.9 | **0 HP / 82.2** | 初始快照首帧血量差与显示变换后亮度直方图 |
| 单文件 HTML 离线导出可玩性 | — | **0 外部请求 / 0 CSP 违规** | 断网 `file://` 独立浏览器实测移动、挥刀、弹反、跳跃与重置 |

## 本地快速运行

需要 Node.js `22.12+` 和支持 WebGL 2 的浏览器。运行时可完全离线工作，无须配置任何外部密钥即可完整跑通全部样板、造关与自愈闭环。

```sh
npm ci
npm test
npm run build
npm start
```

打开 **http://127.0.0.1:4580/**（开发热更新可用 `npm run dev`，同样挂载真实 HTTP/SSE 后端，支持 `PORT` 与 `HOST` 环境变量）：

1. **断刃山道**：点击右上角「一键运行四阶自愈闭环」，观察橙色卡死热力点与树冠过曝两轮清零；随后切开「双态对比」拖动时间轴，左右两个独立实例共享同一份种子与输入动作流，修前卡碑与修后脱困同屏可查。
2. **寒桥试剑**：运行闭环后点开骨骼探针查看握点特写，或在「重放用例」中切换短按脉冲 / 横墙封路夹具，支持一键「导出重放包」与跨会话「载入重放 JSON」。
3. **自由造关工坊**：输入如「六根玄武柱，一个追击守卫与两段落石，经过会移动的升降台开启第二扇门，拾取三把钥匙后通关」，自动编译生成关卡并执行首轮体检自修；亦可用「改造当前关卡」增量增减机关。
4. **接管试玩与单文件交付**：点击「接管试玩」使用 `WASD` / 方向键移动、`J` 挥刀、`K` 弹反、`Space` 跳跃亲自通关；点击「导出单文件 HTML」即可获得内嵌 Three.js 与自愈后规则的独立网页游戏文件，双击即可断网畅玩。

## 接入外部 Three.js 游戏与确定性重放协议

任何自研 Web 3D 游戏只需在 `window.__GAME_DEBUG__` 暴露五个轻量接口即可接入本工作台的自动试玩、盲审与双态重放：

- `scene`：当前碰撞几何与目标点描述
- `rules`：可被 AST 检视与热替换的规则参数模块
- `getState()`：返回含坐标、朝向、动作、敌人、机关相位与 PRNG 游标的完整确定性快照
- `reset(initialState)`：无副作用地将世界恢复到指定快照
- `step(dt, input)`：按固定步长（`1000 / 60` ms）推进单步输入（方向轴量化至 `1e-4`，保证 Apple Metal、浏览器与 Linux Node 容器跨平台逐帧一致）

仓库内置机器可读 Schema（[schemas/replay-1.1.schema.json](schemas/replay-1.1.schema.json)）及 7 份真实导出的故障重放包（[examples/replays/](examples/replays)），支持命令行无界面复算任意 tick 与完整回归套件：

```sh
mkdir -p artifacts
npm test
npm run replay -- examples/replays/parry-interframe-drop.json --tick 42
npm run replay -- examples/replays/goal-unreachable.json --side after
npm run probe -- --scene bridge --output artifacts/bridge-report.json --replay artifacts/bridge-case.json
npm run probe -- --prompt '冰峡中的四柱剑阵，带追击守卫'
npm run test:e2e -- --out artifacts/review-1280w
npm run test:release -- --metal --report artifacts/release.json
```

| 重放包字段 | 作用说明 |
| --- | --- |
| `schemaVersion`、`caseId`、`seed` | `1.1` 格式（向下兼容 `1.0`），记录缺陷编号与确定性随机种子 |
| `initialState`、`actions[]` | 含 tick 与 RNG 游标的起始快照及逐帧 `{tick, dt, input}` 输入序列 |
| `detectedDefect` | `{severity, code, evidence}`，保留真实物理或像素实测读数 |
| `beforeRules`、`afterRules`、`afterScene` | 修前与修后两套独立规则与碰撞几何，确保双态重放绝不偷用新版地图 |
| `playthrough`、`visualWitness` | 修前/修后两份完整机器人通关轨迹，以及前后各 6 张内嵌 PNG、采样 tick、亮度直方图与 Web Crypto `SHA-256` 摘要 |

## 推理端点配置、Docker 创空间与单台 NVIDIA DGX Spark 部署

服务端按显式 `AI_PROVIDER` → `MODELSCOPE_API_KEY` → `DASHSCOPE_API_KEY` → `OPENAI_BASE_URL` → 本地确定性引擎依次自动选择（在线超时或返回越界结构时自动降级回退并留痕）：

| 运行模式 | 环境变量 | 默认模型与端点 |
| --- | --- | --- |
| **ModelScope API-Inference** | `MODELSCOPE_API_KEY` | `https://api-inference.modelscope.cn/v1` · `Qwen/Qwen3-32B` + `Qwen/Qwen2.5-VL-32B-Instruct` |
| **DashScope** | `DASHSCOPE_API_KEY` | 阿里云兼容端点 · `qwen-plus` + `qwen-vl-plus` |
| **OpenAI 兼容 / vLLM / SGLang** | `OPENAI_BASE_URL`（可选 `VISION_BASE_URL`） | 支持本地或专有云多图视觉推理服务 |
| **NVIDIA DGX Spark 单机闭环** | `AI_PROVIDER=dgx` | Compose 内网 `text:30000/v1` + `vision:30000/v1` |
| **离线确定性引擎** | 留空或 `AI_PROVIDER=offline` | 本地编译器 + 像素直方图诊断 + AST 规则自愈 |

仓库根目录自带多阶段 [Dockerfile](Dockerfile)，默认 `studio` 阶段监听 `0.0.0.0:7860`，冷启动约 `1.08s`：

```sh
docker build -t webgame-agent .
docker run --rm -p 127.0.0.1:4580:7860 webgame-agent
```

针对单台 **NVIDIA DGX Spark（GB10 Grace Blackwell，128 GB 统一内存）**，[deploy/dgx-spark/](deploy/dgx-spark/README.md) 提供了完整单机部署拓扑、SGLang 双量化模型（`Qwen3-32B-AWQ` + `Qwen2.5-VL-32B-Instruct-AWQ`）启动脚本、Chromium 探针池编排、65–97 GiB 统一内存预算表及 `verify-live.py` 真模型挑战验收脚本：

![单台 NVIDIA DGX Spark 双模型、工作台与探针池部署拓扑](docs/review/06-dgx-topology.png)

## 目录结构与开源协议

- `scenes/*/rules.ts`：断刃山道、寒桥试剑与造关工坊三套可热修规则模块
- `src/core/`：自然语言关卡编译器、60 Hz 确定性物理模拟器、胶囊寻路与探针、Acorn 规则 AST 改写器及双态重放核验
- `src/render/`：程序化 3D 地貌与机关网格、角色骨骼挂载、前景射线遮挡半透明、HDR 泛光限幅与六机位离屏抓帧
- `server/`：HTTP/SSE 流水线服务、多端大模型结构化适配、`pngjs` 服务端独立像素复核与跨轮次回归策略切换
- `deploy/` & `scripts/`：Chromium 并发探针池、DGX Spark 部署套件、CLI 重放器与 Playwright 全链路端到端验收脚本
- `docs/`：[六节开发者实践手记](docs/开发者实践手记.md)、[探针工程笔记](docs/工程手记.md)与跨平台实测 JSON 凭证

原创代码采用 [MIT License](LICENSE) 开源；Three.js、Acorn、`pngjs` 等依赖保留各自开源许可声明。
