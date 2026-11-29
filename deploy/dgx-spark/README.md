# 单台 DGX Spark 部署

这套 Compose 在一台 128 GB GB10 上编排两个 SGLang 服务、Node 工作台和 Chromium 探针池。文本服务生成结构化关卡蓝图。视觉服务接收六张 256 × 144 的无标签 PNG。验证断言由工作台独立执行。

## 准备机器

使用 Linux/aarch64 DGX OS、支持 GB10 的 NVIDIA 驱动、Docker Engine、带 `gpus` 字段的 Compose v2.30+ 和 NVIDIA Container Toolkit。为镜像、模型分片和缓存预留至少 120 GB 磁盘；切换原始 BF16 权重时另预留约 140 GB。首次下载需要访问 Docker Hub、npm、Debian 软件源和 Hugging Face。模型缓存在 Compose 命名卷 `weights`。可在环境文件中设置 `HF_ENDPOINT` 和私有镜像地址。公开权重可留空 `HF_TOKEN`。 [NVIDIA 单机 SGLang 指南](https://build.nvidia.com/spark/sglang/instructions)

```sh
uname -sm
nvidia-smi
free -h
docker compose version
docker run --rm --gpus all nvidia/cuda:13.0.1-base-ubuntu24.04 nvidia-smi
cd deploy/dgx-spark
cp .env.dgx-spark.example .env.dgx-spark
./launch-sglang-gb10.sh config
./launch-sglang-gb10.sh up
./launch-sglang-gb10.sh status
./launch-sglang-gb10.sh verify-live
```

启动脚本先等待工作台与探针池就绪，再顺序载入两个模型，避免两个加载峰值重叠。每个模型有独立健康检查。大模型首次下载超时时，可查看日志并再次执行 `up`，已有分片会复用。默认示例固定了 ARM64/CUDA 13 镜像标签和两个 AWQ 检查点的权重修订。 [SGLang ARM64 镜像](https://hub.docker.com/layers/lmsysorg/sglang/v0.5.18-cu130/images/sha256-db37df8aded8fa169f7264404f3c893672f8046609a4a43d15bedcb4f63d692a?tab=layers)

## 服务与统一内存预算

| 进程 | 主机入口 | 默认配置 | 预算估算 |
| --- | --- | --- | --- |
| 文本 SGLang | `127.0.0.1:30000/v1` | Qwen3-32B-AWQ，4K 上下文，单请求，8K 总 token 池 | 权重约 18–20 GiB，KV 与运行时约 5–11 GiB |
| 视觉 SGLang | `127.0.0.1:30001/v1` | Qwen2.5-VL-32B-Instruct-AWQ，8K 上下文，每次最多六图，单请求 | 权重和视觉塔约 19–23 GiB，KV、编码和运行时约 9–17 GiB |
| Chromium 探针池 | `127.0.0.1:4581` | 共用一个浏览器，每个任务独立 context，默认并发 2 | 两个场景与共享内存约 2–5 GiB |
| Agent Workbench | `127.0.0.1:4580` | Node HTTP / SSE / PNG 解码，规则模块 AST 编译 | 约 0.3–1 GiB |
| DGX OS、驱动与文件缓存 | 本机 | 包含 Docker 与可回收页面 | 约 12–20 GiB |

GB10 使用统一内存，CPU 和 GPU 竞争同一容量。上述合计约 65–97 GiB，是部署前估算。表内没有 GB10 现场仪表读数。预留余量覆盖启动期临时张量、视觉编码峰值和系统缓存。`--mem-fraction-static` 管理权重与 KV 缓存占比，不能当作容器硬上限。Compose 同时限制并发、token 池和上下文，关闭 CUDA Graph 以降低启动占用。通过 `free -h`、`docker stats` 和模型启动日志核实具体镜像的实际分配。 [NVIDIA 对统一内存的说明](https://build.nvidia.com/spark/sglang/troubleshooting)

工作台使用原模型名 `Qwen/Qwen3-32B` 与 `Qwen/Qwen2.5-VL-32B-Instruct` 调用本地 OpenAI 兼容接口。默认并驻通过官方 AWQ 衍生权重和 `--served-model-name` 提供这两个别名。 [文本权重](https://huggingface.co/Qwen/Qwen3-32B-AWQ) · [视觉权重](https://huggingface.co/Qwen/Qwen2.5-VL-32B-Instruct-AWQ)

原始 BF16 每组 32B 参数单是权重就约 60 GiB。需验证原始权重时可以轮换加载，下面的两个命令分别停止另一推理服务。停用端点对应的阶段使用确定性引擎，界面会注明回退。回到双服务时执行 `up`。可设置 `BF16_TEXT_REVISION` 或 `BF16_VISION_REVISION` 固定原始权重版本。

```sh
./launch-sglang-gb10.sh bf16-text
curl -fsS http://127.0.0.1:30000/v1/models
./launch-sglang-gb10.sh bf16-vision
curl -fsS http://127.0.0.1:30001/v1/models
```

## 两个在线模型的验收凭证

在 Spark 本机运行下列命令。Python 3 标准库直接访问 Compose 发布到回环地址的两个端口，并调用工作台的同一套生产适配器。命令会输出可存档的 JSON，任何环节失败都会以非零状态退出。

```sh
set -o pipefail
./launch-sglang-gb10.sh verify-live | tee gb10-live-verification.txt
```

1. 文本端口 `30000` 必须用已配置的 Qwen3 服务返回本轮随机口令。请求启用 JSON 并通过 `chat_template_kwargs.enable_thinking=false` 关闭思考。
2. 视觉端口 `30001` 每次以随机顺序接收六张不同的 WebGL 机位 PNG，原始截图来自山道重放。挑战包含四个正常对照、一个大面积过曝视角和一个明显欠曝视角，诊断标签只在本地保存。模型需逐一匹配异常机位编号和缺陷代码。两个端点都须返回配置的模型名以及 `finish_reason=stop`。
3. 工作台经 `POST /api/verify-live` 调用生产文本蓝图和六机位盲审适配器，独立打乱顺序、解码 PNG，并将模型原始诊断和实测异常配对。文本与视觉路由均须返回指定模型、`provider=dgx`、`fallback=false`。空诊断、仅处理单图、错报机位和模型名失配均会验收失败。整套挑战通过才打印 `LIVE_MODELS_VERIFIED`。可同时存档 `nvidia-smi` 和服务日志，记录实际权重及内存高水位。

`offline` 会先停掉此 Compose 项目的 `text`、`vision`，随后以确定性模式启动工作台及浏览器池。此模式可验收真实物理、PNG 像素和 AST 自愈。探针的 `GET /health` 每次创建无头浏览器 WebGL 2 上下文，在帧缓冲清屏并读回一个像素，返回 Chromium 版本、渲染器及 RGBA。浏览器或上下文不可用返回 HTTP 503。

## 一次完整验收

```sh
curl -fsS http://127.0.0.1:4580/api/health
curl -fsS http://127.0.0.1:4580/api/backend
curl -fsS http://127.0.0.1:30000/v1/models
curl -fsS http://127.0.0.1:30001/v1/models
curl -fsS http://127.0.0.1:4581/health
curl -fsS -H 'Content-Type: application/json' -d '{"scene":"ridge"}' http://127.0.0.1:4581/jobs > ridge-job.json
curl -fsS -H 'Content-Type: application/json' -d '{"prompt":"雪夜四柱古桥，带追击傀儡与落石"}' http://127.0.0.1:4581/jobs > creator-job.json
node -e "const r=require('./creator-job.json'); console.log(r.passed,r.gpu,r.review,r.traces)"
```

服务就绪后也可以打开 `http://127.0.0.1:4580/` 并点击「一键运行四阶自愈闭环」。`/api/backend` 报告配置；实际 VL 调用可检查当前作业的 `review.provider`、`review.fallback` 和 `review.findings`。`/jobs` 启动真实 Chromium、等待 WebGL 抓帧并返回证据和可下载的重放包。并发槽占满时返回 HTTP 429，可在一个任务结束后重试。

容器默认通过 ANGLE SwiftShader 执行 WebGL 2，使浏览器绘制和推理显存开销可以独立预算。`gpu` 字段记录实际后端。需要使用 GB10 图形驱动时，为 `probes` 服务添加 `gpus: all` 与环境变量 `NVIDIA_DRIVER_CAPABILITIES=graphics,display,utility,compute`、`CHROMIUM_ANGLE=gl-egl`，重建后检查 `gpu` 返回值与容器 EGL 驱动。桌面浏览器可直接用本机硬件 WebGL 2 打开工作台。

在仓库根目录可单独复验 ARM64 的工作台与探针池。测试脚本创建隔离的 Docker 网络，逐一执行三个样板和原始封路 P0 夹具，并核实离线模式拒绝双模型在线认证，最后回收测试容器和网络。 [已记录的容器验收](../../docs/acceptance.linux-arm64.json)

```sh
docker build --platform linux/arm64 --build-arg NODE_IMAGE=node:24.20.0-bookworm --target studio -t local/webgame-agent:review-arm64 .
docker build --platform linux/arm64 --build-arg NODE_IMAGE=node:24.20.0-bookworm --target probe -t local/webgame-agent-probes:review-arm64 .
node scripts/check-containers.mjs --output artifacts/container-review.json
```

## 离线、日志与恢复

仅体验确定性引擎可直接运行下面的离线命令。工作台和探针池完成构建后，运行时不需要模型网络。容器镜像尚未缓存时首次构建仍需下载依赖。

```sh
./launch-sglang-gb10.sh offline
./launch-sglang-gb10.sh logs workbench probes
./launch-sglang-gb10.sh logs text vision
./launch-sglang-gb10.sh down
```

遇到 OOM 时先确认没有另一份同模型实例，再将 `POOL_SIZE` 降到 1，缩短上下文或减少 token 池，并按顺序重新启动。图像编码超出上下文时优先保留视觉 8K，降低文本预算。内核或量化加载错误需核对 ARM64 镜像的 CUDA/SM 支持、节点驱动与检查点。`down` 保留模型缓存卷。该仓库的自动验收记录覆盖 macOS Metal、Linux 容器入口与 Compose 配置，GB10 的吞吐与内存高水位需要在目标机器上记录。
