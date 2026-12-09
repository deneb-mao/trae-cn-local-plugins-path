# INSTALL.md — 手工安装与恢复指南

本指南面向亲自在终端操作的用户。自动执行交给 AI 时请使用 [AGENT.md](AGENT.md)。

## 1. 前置条件

- Windows，已安装 Trae CN。
- Node.js 18+。在 PowerShell 中检查：

```powershell
node --version
```

普通安装不需要 Python、Git、mmsuite 或 npm install。

## 2. 获取代码

```powershell
git clone https://github.com/deneb-mao/trae-cn-local-plugins-path.git
Set-Location .\trae-cn-local-plugins-path
```

也可以直接下载发布页的 Source code ZIP 并解压，然后进入包含 `trae-host-patch.mjs` 的目录。

## 3. 找到 Trae 安装目录

典型位置包括：

```text
D:\Path\To\Trae CN\resources\app
%LOCALAPPDATA%\Programs\Trae CN\resources\app
C:\Program Files\Trae CN\resources\app
```

真正的 `app` 目录应直接包含 `package.json`。脚本会尝试自动探测；如果找不到，用 `--app` 显式指定：

```powershell
$app = "D:\Path\To\Trae CN\resources\app"
node .\trae-host-patch.mjs --app $app --check
```

## 4. 先检查，不要急着写入

```powershell
node .\trae-host-patch.mjs --check
```

可能出现三种情况：

| 输出 | 含义与动作 |
|---|---|
| `待应用 0 处`，退出码 0 | 已安装，无需重复操作 |
| `待应用 N 处`，退出码 1 | 补丁尚未应用；先执行 `--dry` 预览 |
| `未知文件指纹` | 文件与已知版本不同；继续看结构识别结果和下一节 |
| `未找到/匹配到多个合并函数` | 停止，不要强行应用；可能需要适配新版本 |

预览：

```powershell
node .\trae-host-patch.mjs --dry
```

确认输出只涉及预期的两个模块，并且待插入逻辑是“保留结果 Map 中缺失的本地安装项”。

## 5. 应用补丁

已验证环境为 Trae CN 应用版本 3.4.30（`product.json.appVersion`；VS Code 基座 `package.json.version` 为 1.107.1），对应文件直接执行：

```powershell
node .\trae-host-patch.mjs
```

如果结构识别成功、只是指纹未知，并且你已核对预览，可执行：

```powershell
node .\trae-host-patch.mjs --allow-unknown
```

成功后每个文件应显示“已应用并通过 node --check”。再检查一次：

```powershell
node .\trae-host-patch.mjs --check
```

期望 `待应用 0 处`、退出码 0。

每次写入前，脚本会在被修改的 `.mjs` 同目录生成：

```text
<原文件名>.bak-trae-patch-<yyyyMMddHHmmssSSS>
```

请保留这些备份，直到重启 Trae 并确认正常。

## 6. 让 Trae 重新加载

重载 Trae 窗口或完全退出后重新启动，然后**新建 Agent 会话**。

分别检查：

1. 插件市场/管理页是否出现目标本地插件；
2. 技能或 `/` 命令是否可见、可调用；
3. 如需角色代理，检查新会话的 `subagent_type` 是否出现目标类型；
4. 如需 hooks，通过真实事件和日志确认。

第 1、2 项成功不代表第 3、4 项也自动成功。

## 7. 撤销

先预览：

```powershell
node .\trae-host-patch.mjs --rollback --dry
```

确认后：

```powershell
node .\trae-host-patch.mjs --rollback
```

撤销只删除能精确识别的补丁代码块，不会用旧文件覆盖整个新版本。完成后重启 Trae。

如果只想撤销一个补丁包：

```powershell
node .\trae-host-patch.mjs --patch .\patches\local-plugins-merge.patch.json --rollback
```

## 8. 恢复整个旧文件（最后手段）

如果文件还有其他损坏，或精确撤销无法识别：

1. 关闭 Trae；
2. 找到本次操作前生成的 `.bak-trae-patch-*` 文件；
3. 核对它对应的 Trae 版本和文件路径；
4. 用备份覆盖原 `.mjs`；
5. 执行 `node --check <文件>`；
6. 重新启动 Trae。

**不要跨 Trae 版本覆盖整个文件。** 旧版本整文件可能缺少新版本的其他修复。

## 9. Trae 升级后的处理

升级可能覆盖补丁，也可能改变压缩代码结构：

```powershell
node .\trae-host-patch.mjs --check
node .\trae-host-patch.mjs --dry
```

- 只是被覆盖、结构未变：重新应用即可。
- 指纹未知但结构相同：人工核对后考虑 `--allow-unknown`。
- 零匹配或多匹配：停止；不要使用旧的固定变量名查找替换。
- 官方已修复：无需继续打补丁，可保留工具用于体检和撤销历史修改。

## 10. 卸载本工具

本工具不向系统目录安装程序，也不修改 PATH。直接删除本项目目录即可。若已修改 Trae，请先执行第 7 节撤销，再删除工具和你自行保留的备份。
