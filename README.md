# Trae CN Local Plugins Path

一个**非官方、与 Trae 官方无关**的 Trae CN 前端结构化补丁工具，用于修复本地独有插件在“云端目录 + 本地安装”合并过程中被丢弃、导致插件市场或管理页不显示的问题。

> **背景说明**  
> 社区类似需求已存在约半年有余长期未获官方回应，因此在迫不得已的情况下整理了这套自定义补丁。全套nodejs 不影响任何其他功能。作者仅在3.4.30版本通过。不保证其他版本的可行性，但是代码全部开源，网友可以自行修改。
> 算是给社区一点点回馈。
> 希望大家用不到这个，当官方支持这个功能以后该项目会移除。
> **用途声明**  
> 本项目仅供学习、技术研究和个人故障排查。使用者应遵守所在地法律、Trae 的用户协议及所在单位的管理规定。本项目不隶属于、不受背书于 Trae 或其运营方。

## 它解决什么问题

Trae CN 插件市场/管理页显示本地插件的链路存在**两层硬编码白名单**，非官方 registry 名会被区别对待甚至完全过滤：

| 层级 | 机制 | 原始逻辑 | 补丁 |
|---|---|---|---|
| L1 | Registry 白名单 Set | `LOCAL_INSTALL_PLUGIN_REGISTRIES = Set(["trae-remote-official","trae-code-official","trae-user-upload"])` | ✅ `patches/registry-whitelist.patch.json` 追加自定义 registry 名 |
| L2 | 合并回填 | 云端目录不存在的本地独有插件在合并时被丢弃 | ✅ `patches/local-plugins-merge.patch.json` 在合并返回前回填 |

**v1.0.x 缺陷**：只修了 L2，漏掉 L1。导致合并函数虽能回填本地插件，但前端仍因 registry 不在白名单而把它们标记为 `sourceType: "user"` 而非 `"marketplace"`，最终 UI 过滤掉。

**v1.1.0 完整修复**：两层补丁同时应用，Trae CN 3.4.32 + VS Code base 1.107.1 验证通过。

**本项目只修复前端合并与显示，不是完整的插件安装器，也不替代插件自身的角色派发和 hooks 机制。** 以 mmsuite 为例，它自带角色提示词和 hooks 配置，完整安装流程还会注册插件并同步 `skills/`、`agents/`、`hooks/` 等资源；其编排器也可以读取角色文件并通过通用代理执行任务。但“角色文件已同步”不等于 Trae 已把每个角色注册为原生 `subagent_type`，“存在 hooks 配置”也不等于当前 Trae 会自动加载执行。插件注册、技能投影、原生 Agent 类型、hooks 触发是不同层次，需在对应 Trae 版本的新会话中分别验证。

## 特性

- 只依赖 Node.js 标准库，不需要 Python、虚拟环境或 mmsuite。
- 按函数结构定位，不写死旧版本的压缩变量名。
- 默认发现并执行 `patches/*.patch.json`，也可用 `--patch` 指定单个补丁。
- 支持应用、预览、体检和精确撤销。
- 写入前自动备份，写入后执行 `node --check`，语法失败自动恢复本次备份。
- 未知文件指纹默认拒绝写入；零匹配、多匹配或结构变化时停止。
- 不分发、不覆盖 Trae 的完整安装包，不上传任何 Trae 专有文件。

当前补丁包：`patches/registry-whitelist.patch.json`（L1）+ `patches/local-plugins-merge.patch.json`（L2）。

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
    registry-whitelist.patch.json      # L1 registry 白名单追加
    local-plugins-merge.patch.json     # L2 合并回填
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

## 许可：禁止商用，衍生作品必须公开源码

本项目采用 [Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International（CC BY-NC-SA 4.0）](https://creativecommons.org/licenses/by-nc-sa/4.0/) 许可，完整条款见 [LICENSE](LICENSE)。

- **禁止商业使用**：不得将本项目或其衍生作品用于以取得商业优势、报酬、收费服务、商业推广或其他商业利益为主要目的的活动；属于该范围的使用需另行取得版权方书面许可。
- **必须署名**：复制、修改、发布或向公众传播时，须保留版权与许可声明，注明原项目及所做修改，并提供许可链接。
- **相同方式共享**：修改、转换或基于本项目创作衍生作品后，若再发布或向公众传播，必须以 CC BY-NC-SA 4.0 或版权方认可的兼容许可共享，并提供对应源代码及构建/安装所需说明。不得仅发布二进制或压缩混淆结果而隐去源码。
- **不得增加额外限制**：不得通过技术措施或附加条款限制他人行使本许可授予的权利。
- **内部修改与网络服务的边界**：仅内部使用且不发布、不向公众传播时，本许可不强制公开内部修改；CC BY-NC-SA 也不是 AGPL，不单独以“通过网络提供服务”作为强制开源条件。若需要网络服务层面的 copyleft，应另行选择或制定相应许可证。

严格来说，“禁止商用”限制了使用领域，因此本项目**不是 OSI 定义的开源软件**，而是“源代码公开、禁止商业使用、衍生作品须同样公开”的**源码可用非商业 Copyleft 项目**。“代码全部开源”在本项目中指源代码可查看、可修改、可按上述条件再发布，不代表允许无限制商业使用。

本项目按“现状”提供，不承担因修改第三方客户端、版本升级、配置错误或无法启动造成的损失。使用前请自行备份，生产环境请先在测试机器验证。
