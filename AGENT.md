# AGENT.md — AI 自动安装引导

你是执行本任务的 AI。目标是在用户明确授权后，对**当前这台 Windows 机器上的 Trae CN** 应用本地插件合并补丁。严格按本文件执行，不要把“插件已注册”“技能可见”“subagent 已注册”“hooks 已执行”混为一谈。

## 0. 不可越过的边界

1. 先读 [README.md](README.md) 与 [INSTALL.md](INSTALL.md)，再检查环境。
2. 不克隆或执行来源不明的远程脚本；只使用用户指定目录中的本项目。
3. 不修改 `installed-plugins.json`、`plugin-config.json`、插件目录、注册表、hosts 或 API 地址来替代本补丁。
4. 不伪造云端插件 ID，不绕过认证，不启动 mock API，不抓取或上传 Trae 专有文件。
5. 未经用户再次确认，不执行 `--rollback` 以外的删除操作，不删除旧备份，不结束 Trae 进程。
6. 若需要写入真实 Trae 安装目录而权限不足，停止并把失败命令、完整错误和需要人工执行的步骤交给用户。
7. 不把 `--allow-unknown` 当作“升级后无脑继续”的开关；必须先完成第 3 步的结构核对。

v1.1.0 起存在两层补丁，执行器会自动发现并处理 `patches/*.patch.json`：
- L1 `registry-whitelist.patch.json`：追加自定义 registry 到前端 `LOCAL_INSTALL_PLUGIN_REGISTRIES` 白名单 Set
- L2 `local-plugins-merge.patch.json`：合并函数回填本地独有插件

两层同时应用才算完整；只应用一层会导致插件仍被 UI 过滤掉。

## 1. 确认环境

```powershell
node --version
```

要求 Node.js 18+。然后定位 Trae 的 `resources\app`：

- 优先使用用户显式提供的 `--app <路径>`。
- 其次使用环境变量 `TRAE_APP_DIR`。
- 再次检查常见安装目录和正在运行的 Trae 进程路径。
- 无法唯一确认时，列出候选并询问用户，禁止猜测。

`resources\app` 必须直接包含 `package.json`。版本要读两处并分别记录：`product.json` 的 `appVersion` 是 Trae 应用版本（本机已验证为 3.4.30），`package.json` 的 `version` 是 VS Code 基座版本（本机为 1.107.1）。不要把二者混用，也不要只根据安装目录名判断版本。

## 2. 只读体检

在本项目根目录执行：

```powershell
node .\trae-host-patch.mjs --check
```

判读：

- `exit 0`：所有补丁已处于应用状态。**停止，不重复写入**。
- `exit 1` 且输出“待应用”：继续第 3 步。
- `exit 1` 且输出“未知文件指纹”：不是单独的停止理由；继续只读预览和结构核对。
- `exit 1` 且“未找到预期合并函数”“匹配到多个合并点”或 JSON/路径错误：**停止自动修补**，收集 Trae 版本、完整错误、相关函数结构（可做最小必要摘录）并请用户或维护者适配。

同时确认输出中每个目标文件唯一、路径位于所确认的 `resources\app` 内。

## 3. 预览并核对升级后的结构

```powershell
node .\trae-host-patch.mjs --dry
```

对每个目标逐项确认：

1. 存在“云端目录参数、本地安装参数、结果 Map、key 函数”的有效识别输出。
2. 待插入代码只做一件事：遍历本地安装列表，按同一 key 在结果 Map 缺失时补入。
3. 目标仍是 `@byted-icube/solo-lite` 或 `@byted-icube/ai-modules-chat` 的预期模块。
4. 没有多个候选、路径越界、无法识别的 return 或参数方向异常。

若结构与上述语义不符，停止，不要加 `--allow-unknown`。

## 4. 申请写入确认

向用户报告：

- Trae 版本与 `resources\app` 实际路径；
- 将修改的文件完整路径；
- 是否为已知指纹；
- 备份位置规则 `.bak-trae-patch-<时间戳>`；
- 需要重载/重启 Trae 才会重新加载前端；
- 可使用 `--rollback` 精确撤销。

只有用户明确同意“写入/应用补丁”后才继续。用户此前的通用安装意愿不自动扩展到新的 Trae 版本或新的目标文件。

## 5. 应用

已知原始/已补丁指纹：

```powershell
node .\trae-host-patch.mjs
```

结构核对通过但指纹未知，且用户已确认写入：

```powershell
node .\trae-host-patch.mjs --allow-unknown
```

执行后检查：

- 每个目标显示“已应用并通过 node --check”；
- 没有硬错误；
- 再执行 `node .\trae-host-patch.mjs --check` 返回 0；
- 记录本次生成的备份路径。

若语法检查失败，执行器应自动恢复本次备份；若自动恢复失败，立即停止并报告备份路径，不要继续重复写入。

## 6. 运行时验证（不能用磁盘结果替代）

请用户重载 Trae 窗口或重启 Trae，然后新建 Agent 会话。按需验证并分别报告：

| 层级 | 验证方式 |
|---|---|
| 前端合并 | 插件市场/管理页实际出现目标本地插件，数量与来源正确 |
| 技能/斜杠命令 | 新会话中对应技能或 `/插件命令` 实际可见、可调用 |
| Agent 角色注册 | 新会话 Agent 工具的 `subagent_type` 枚举实际出现目标类型 |
| hooks | 对应事件真实触发并留下预期日志/副作用 |

没有某一层证据时，明确写“未验证”，不得声称全部成功。旧会话的工具枚举可能在会话创建时固化，不能用于否定或证明新注册结果。

## 7. 撤销

用户要求撤销时：

```powershell
node .\trae-host-patch.mjs --rollback --dry
node .\trae-host-patch.mjs --rollback
```

撤销后再跑 `--rollback --check`，期望 exit 0（没有待撤销项）。需要恢复功能时重新执行第 5 步。不要用其他 Trae 版本的整文件备份跨版本覆盖。

## 8. 最终回报模板

```text
Trae 版本：
app 路径：
处理的补丁包：
修改文件：
备份文件：
应用结果与 node --check：
二次 --check：
市场/管理页：已验证 / 未验证
技能与斜杠命令：已验证 / 未验证
subagent_type：已验证 / 未验证
hooks：已验证 / 未验证
遗留问题：
```

失败时附上完整命令、退出码、stdout/stderr 的关键段落，不要只报告“安装失败”。
