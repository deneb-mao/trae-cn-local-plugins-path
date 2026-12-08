# Trae CN Local Plugins Path

一个**非官方、与 Trae 官方无关**的 Trae CN 前端结构化补丁工具，用于修复本地独有插件在“云端目录 + 本地安装”合并过程中被丢弃、导致插件市场或管理页不显示的问题。

> **背景说明**  
> 项目发起者陈述：社区类似需求已存在约半年，长期未获官方处理，因此在迫不得已的情况下整理了这套自定义补丁。该背景尚未附原帖链接并独立核验，不代表对官方立场的事实认定。
>
> **用途声明**  
> 本项目仅供学习、技术研究和个人故障排查。使用者应遵守所在地法律、Trae 的用户协议及所在单位的管理规定。本项目不隶属于、不受背书于 Trae 或其运营方。

## 它解决什么问题

已验证的 Trae CN 1.107.1 中，插件合并函数先以本地安装列表建立索引，再遍历云端目录生成结果。云端项缺少 `marketplacePluginId` 时会被跳过，而最终结果又只来自这次云端遍历，因此云端目录中不存在的本地独有插件不会进入返回值。

本补丁在合并结果返回前，将结果 Map 中尚不存在的本地安装项按原插件 key 补入，使它们有机会继续进入市场和管理页的后续流程。

**它不是插件安装器，也不负责注册 Agent 子代理类型或 hooks。** 插件注册、技能投影、`subagent_type`、hooks 自动执行是不同层次的问题，必须分别验证。

## 特性

- 只依赖 Node.js 标准库，不需要 Python、虚拟环境或 mmsuite。
- 按函数结构定位，不写死旧版本的压缩变量名。
- 默认发现并执行 `patches/*.patch.json`，也可用 `--patch` 指定单个补丁。
- 支持应用、预览、体检和精确撤销。
- 写入前自动备份，写入后执行 `node --check`，语法失败自动恢复本次备份。
- 未知文件指纹默认拒绝写入；零匹配、多匹配或结构变化时停止。
- 不分发、不覆盖 Trae 的完整安装包，不上传任何 Trae 专有文件。

当前补丁包：`patches/local-plugins-merge.patch.json`。

## 快速开始

要求：Windows + Node.js 18+。其他平台未验证。

```powershell
git clone https://github.com/deneb-mao/trae-cn-local-plugins-path.git
cd trae-cn-local-plugins-path

# 只读检查；退出码 1 可能表示“尚未应用”，不一定是故障
node .\trae-host-patch.mjs --check

# 预览后应用
node .\trae-host-patch.mjs --dry
node .\trae-host-patch.mjs
```

如果 Trae 没装在自动探测到的位置：

```powershell
node .\trae-host-patch.mjs --app "D:\Path\To\Trae CN\resources\app" --check
```

完整手工步骤见 [INSTALL.md](INSTALL.md)。让 AI 自动执行时，向它提供 [AGENT.md](AGENT.md)。

## 常用命令

```powershell
# 检查全部补丁 / 只检查一个补丁
node .\trae-host-patch.mjs --check
node .\trae-host-patch.mjs --patch .\patches\local-plugins-merge.patch.json --check

# 撤销预览 / 精确撤销 / 再次应用
node .\trae-host-patch.mjs --rollback --dry
node .\trae-host-patch.mjs --rollback
node .\trae-host-patch.mjs
```

`--check` 退出码：

- `0`：所有目标均达到期望状态。
- `1`：仍有待应用或待撤销项、结构无法识别，或发生写入错误。

因此，`--rollback --check` 返回 1 并列出待移除代码，表示“补丁当前仍已应用、尚未撤销”，不是脚本异常。

## Trae 升级后

1. 先运行 `--check`。
2. 如果文件指纹未知但结构仍能识别，运行 `--dry`，人工确认仍是同一个合并函数。
3. 确认后才可使用 `--allow-unknown`。该参数只放宽 SHA-256 指纹限制，**不会跳过结构校验**。
4. 如果提示零个或多个合并点，停止自动写入。此时可能是官方已修复，也可能是代码结构变化；请先核对新版本，再更新执行器与测试。

## 目录

```text
trae-cn-local-plugins-path/
  trae-host-patch.mjs
  patches/
    local-plugins-merge.patch.json
  tests/
    test_host_patch.py
  AGENT.md
  INSTALL.md
  LICENSE
  NOTICE
```

## 测试

测试仅创建临时伪 app，不读写真实 Trae 安装。运行测试需要 Python 3.10+；普通安装和使用**不需要 Python**。

```powershell
python -m unittest discover -s .\tests -p "test_*.py" -v
```

## 许可与免责

代码按 [MIT License](LICENSE) 开源。MIT 允许包括商业使用在内的权利；如果你需要法律意义上的“禁止商业使用”，应另行选择非商业许可证，这与 OSI 定义的开源不同。

本项目按“现状”提供，不承担因修改第三方客户端、版本升级、配置错误或无法启动造成的损失。使用前请自行备份，生产环境请先在测试机器验证。
