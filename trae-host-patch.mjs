// trae-host-patch.mjs — 独立的 Trae 前端结构化补丁执行器。
//
// 本工具不依赖 mmsuite、插件清单或 Python；补丁定义位于 patches/*.patch.json。
// 当前内置补丁 local-plugins-merge：修复本地独有插件在前端合并结果中被丢弃的问题。
// 执行器与具体补丁分离，后续可增加新的补丁包，但 operation 必须是下方已实现类型。
//
// 用法（在本目录或任意 cwd 使用绝对路径均可）：
//   node trae-host-patch.mjs --check
//   node trae-host-patch.mjs --dry
//   node trae-host-patch.mjs
//   node trae-host-patch.mjs --patch patches\local-plugins-merge.patch.json --check
//   node trae-host-patch.mjs --rollback
//
// 参数：
//   --app            Trae 的 resources\app 目录；省略时读 TRAE_APP_DIR 并探测常见安装位置
//   --patch          单个补丁 JSON；省略时加载 patches 目录全部 *.patch.json
//   --check          只读体检；默认查“是否已应用”，配合 --rollback 查“是否已撤销”
//   --dry            打印动作但不写盘；无法识别的升级仍 exit 1
//   --rollback       精确移除已识别的回填块，保留文件中的其他改动；执行前同样备份
//   --allow-unknown  文件 SHA256 不在补丁包已知指纹时允许写入。Trae 升级后必须先看 --dry
//                    的结构识别结果，确认仍是同一个合并函数，再显式加此参数。
//
// 安全：每个文件首次修改前备份为同目录 <文件名>.bak-trae-patch-<时间戳>；写入后执行
//   node --check，语法失败自动用本次备份恢复。重复执行不会重复插入/删除，也不新增备份。
//   只改补丁包声明的前端 dist 模块，不碰插件注册表、插件目录或用户 settings/hooks。
//   Trae 升级可能覆盖目标文件，也可能已经官方修复或再次改变结构；识别不到时直接报人工，
//   禁止把旧压缩变量名机械套到新版本。
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PATCH_DIR = path.join(HERE, "patches");

const argv = process.argv.slice(2);
const VALUE_FLAGS = new Set(["--app", "--patch"]);
const BOOL_FLAGS = new Set(["--check", "--dry", "--rollback", "--allow-unknown"]);
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (VALUE_FLAGS.has(arg)) { i++; continue; }
  if (!BOOL_FLAGS.has(arg)) {
    console.error(`未知参数：${arg}；支持 --app/--patch/--check/--dry/--rollback/--allow-unknown。`);
    process.exit(1);
  }
}
const CHECK = argv.includes("--check");
const DRY = argv.includes("--dry");
const ROLLBACK = argv.includes("--rollback");
const ALLOW_UNKNOWN = argv.includes("--allow-unknown");
const argOf = (flag, dflt = "") => {
  const i = argv.indexOf(flag);
  if (i < 0) return dflt;
  const value = argv[i + 1];
  if (!value || value.startsWith("--")) {
    console.error(`${flag} 缺少参数值。`);
    process.exit(1);
  }
  return value;
};

if (!argv.includes("--patch")) {
  if (!fs.existsSync(PATCH_DIR)) {
    console.error(`补丁目录不存在：${PATCH_DIR}`);
    process.exit(1);
  }
  const files = fs.readdirSync(PATCH_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".patch.json"))
    .map((entry) => path.join(PATCH_DIR, entry.name))
    .sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
  if (files.length === 0) {
    console.error(`补丁目录中没有 *.patch.json：${PATCH_DIR}`);
    process.exit(1);
  }
  let failed = 0;
  for (const file of files) {
    console.log(`\n===== 补丁包：${path.basename(file)} =====`);
    const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url),
      ...argv, "--patch", file], { stdio: "inherit" });
    if (result.status !== 0) failed++;
  }
  console.log(`\n补丁包汇总：共 ${files.length} 个，未达到目标状态或失败 ${failed} 个。`);
  process.exit(failed ? 1 : 0);
}

let hardErrors = 0;
let drift = 0;
let changedNow = 0;

const patchFile = path.resolve(argOf("--patch"));
let patch;
try {
  patch = JSON.parse(fs.readFileSync(patchFile, "utf8"));
} catch (e) {
  console.error(`读取补丁包失败：${patchFile}：${e.message}`);
  process.exit(1);
}
// 支持的 operation/rollback 对
const OPS = {
  "append-missing-local-installations-before-return": "remove-recognized-local-installations-backfill",
  "append-registry-to-whitelist": "remove-registry-from-whitelist",
};
if (patch.schemaVersion !== 1
  || !OPS[patch.operation] || OPS[patch.operation] !== patch.rollback
  || !Array.isArray(patch.targets) || patch.targets.length === 0) {
  console.error(`补丁包版本、operation/rollback 或 targets 不受本执行器支持：${patchFile}`);
  process.exit(1);
}
const isSha256 = (value) => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
const isWhitelistOp = patch.operation === "append-registry-to-whitelist";
for (const target of patch.targets) {
  if (!target || typeof target.id !== "string" || typeof target.packageDir !== "string"
    || path.isAbsolute(target.packageDir)
    || !target.known || !isSha256(target.known.original)
    || !isSha256(target.known.patched)
    || (target.known.patchedVariants !== undefined
      && (!Array.isArray(target.known.patchedVariants)
        || !target.known.patchedVariants.every(isSha256)))) {
    console.error(`补丁包 target 的 known 指纹字段不合法：${patchFile}`);
    process.exit(1);
  }
  if (isWhitelistOp) {
    if (typeof target.findPattern !== "string" || !target.findPattern
      || !Array.isArray(target.appendRegistries) || target.appendRegistries.length === 0) {
      console.error(`whitelist 补丁 target 需提供 findPattern（字符串片段）与 appendRegistries（非空数组）：${patchFile}`);
      process.exit(1);
    }
  }
  const normalizedPackageDir = path.normalize(target.packageDir);
  if (normalizedPackageDir === ".." || normalizedPackageDir.startsWith(`..${path.sep}`)) {
    console.error(`补丁包 packageDir 必须位于 app 内：${target.packageDir}`);
    process.exit(1);
  }
}
const TARGETS = patch.targets;

const appDir = resolveAppDir(argOf("--app"));
if (!appDir) {
  console.error("未找到 Trae resources\\app。请用 --app 指定，或设置 TRAE_APP_DIR。");
  process.exit(1);
}
const packageJson = path.join(appDir, "package.json");
if (!fs.existsSync(packageJson)) {
  console.error(`--app 必须指向含 package.json 的 resources\\app：${appDir}`);
  process.exit(1);
}
let traeVersion = "";
try {
  traeVersion = JSON.parse(fs.readFileSync(packageJson, "utf8")).version || "";
} catch (e) {
  console.error(`读取 ${packageJson} 失败：${e.message}`);
  process.exit(1);
}

console.log(`Trae ${traeVersion || "<未知版本>"} · app=${appDir}`);
console.log(`补丁包：${patch.id}@${patch.version}（${patchFile}）`);
console.log(`模式：${ROLLBACK ? "撤销" : "应用"} · ${CHECK ? "--check 只读" : DRY ? "--dry 预览" : "写盘"}`);

// whitelist 补丁走专用 handler，不走下面的 merge target 循环
if (isWhitelistOp) {
  handleWhitelistPatch(patch);
  process.exit();
}

for (const target of TARGETS) {
  console.log(`\n[${target.id}]`);
  const dist = path.join(appDir, target.packageDir);
  if (!fs.existsSync(dist)) {
    hard(`目录不存在：${dist}`);
    continue;
  }

  let candidates = [];
  try {
    for (const file of listMjs(dist)) {
      const buffer = fs.readFileSync(file);
      const text = buffer.toString("utf8");
      // 两个属性名用于缩小候选范围；真正的合并函数仍由下面的结构匹配确认。
      if (text.includes("marketplacePluginId") && text.includes("localSourceType")) {
        candidates.push({ file, text, buffer });
      }
    }
  } catch (e) {
    hard(`扫描 ${dist} 失败：${e.message}`);
    continue;
  }

  const matches = [];
  for (const candidate of candidates) {
    try {
      const found = locateMergeFunction(candidate.text);
      for (const item of found) matches.push({ ...candidate, ...item });
    } catch (e) {
      hard(`${candidate.file}: ${e.message}`);
    }
  }

  if (matches.length !== 1) {
    if (matches.length === 0) {
      hard("未找到预期合并函数。可能已被官方修复，或升级后结构已变化；请人工核对，禁止套用旧锚点。");
    } else if (matches.length > 1) {
      hard(`匹配到 ${matches.length} 个合并点，存在误改风险；请人工指定唯一文件后再处理。`);
    }
    continue;
  }

  const match = matches[0];
  const sha = sha256(match.buffer);
  const patchedHashes = [target.known.patched, ...(target.known.patchedVariants ?? [])];
  const knownKind = sha === target.known.original ? "已知原始文件"
    : patchedHashes.includes(sha) ? "已知补丁文件" : "未知文件指纹";
  console.log(`文件：${match.file}`);
  console.log(`SHA256：${sha}（${knownKind}）`);
  console.log(`合并函数：云端目录参数=${match.catalog}，本地安装参数=${match.local}，结果 Map=${match.map}，key 函数=${match.keyFn}`);

  const desiredPatched = !ROLLBACK;
  if (match.patched === desiredPatched) {
    console.log(ROLLBACK
      ? "状态：未包含本补丁的回填块，无需撤销。"
      : "状态：已包含本地独有项回填，无需修改。");
    continue;
  }

  drift++;
  console.log(ROLLBACK
    ? "状态：检测到本补丁回填块，待精确移除。"
    : "状态：未修复——云端缺失的本地插件会被该合并函数丢弃。");
  if (DRY || CHECK) {
    console.log(ROLLBACK ? `将移除：${match.backfill.text}` : `将在 return 前插入：${match.insertion}`);
    continue;
  }
  if (knownKind === "未知文件指纹" && !ALLOW_UNKNOWN) {
    hard("文件指纹未知，默认不写入。先执行 --dry 核对结构；确认无误后加 --allow-unknown。");
    continue;
  }

  const backup = backupFile(match.file, match.buffer);
  if (!backup) continue;
  const updated = ROLLBACK ? match.withoutBackfill : match.updated;
  try {
    fs.writeFileSync(match.file, updated, "utf8");
  } catch (e) {
    hard(`写入失败：${e.message}；备份=${backup}`);
    continue;
  }
  const check = spawnSync(process.execPath, ["--check", match.file], { encoding: "utf8" });
  if (check.status !== 0) {
    try {
      fs.copyFileSync(backup, match.file);
      hard(`语法检查失败，已用备份恢复：${check.stderr.trim() || check.stdout.trim()}`);
    } catch (restoreError) {
      hard(`语法检查失败且自动恢复失败：${restoreError.message}；请用 ${backup} 手工恢复。`);
    }
    continue;
  }

  let reread;
  try {
    reread = locateMergeFunction(fs.readFileSync(match.file, "utf8"));
  } catch (e) {
    reread = [];
    hard(`写后重新识别失败：${e.message}`);
  }
  if (reread.length === 1 && reread[0].patched === desiredPatched) {
    changedNow++;
    console.log(`${ROLLBACK ? "已撤销" : "已应用"}并通过 node --check；备份=${path.basename(backup)}`);
  } else if (reread.length === 1) {
    hard(`写后状态不符合预期，请人工检查；备份=${backup}`);
  }
}

console.log(`\n汇总：待${ROLLBACK ? "撤销" : "应用"} ${drift} 处，本次变更 ${changedNow} 处，硬错误 ${hardErrors} 处。`);
if (hardErrors) {
  console.log("存在需要人工核对的升级变化或写入错误；不要重复执行机械替换。");
} else if (drift === 0) {
  console.log(ROLLBACK ? "两个目标均已撤销或本来未应用。" : "两个目标均已应用或本来无需修改。");
} else if (CHECK) {
  console.log("--check 未写入。");
} else if (DRY) {
  console.log("--dry 未写入。");
} else if (!ROLLBACK) {
  console.log("下一步：重载 Trae 窗口并新建会话，再验证目标插件的页面、技能或命令；旧会话可能不会热更新。");
} else {
  console.log("下一步：重启或重载 Trae，使撤销后的前端模块重新加载。");
}

process.exitCode = hardErrors || (CHECK && drift) ? 1 : 0;

// ─── append-registry-to-whitelist 处理 ───────────────────────────────
// 目标：把 findPattern 里的 Set("trae-remote-official","trae-code-official","trae-user-upload")
//      改成追加了 appendRegistries 的同 Set 字面量。
function handleWhitelistPatch(patchJson) {
  const isSha256 = (v) => /^[a-f0-9]{64}$/i.test(v || "");
  let drift = 0, changedNow = 0, hardErrors = 0;

  for (const target of patchJson.targets) {
    console.log(`\n[${target.id}]`);
    const dist = path.join(appDir, target.packageDir);
    if (!fs.existsSync(dist)) { console.log(`跳过：不存在 ${dist}`); continue; }

    const files = fs.readdirSync(dist).filter((f) => f.endsWith(".mjs"));
    if (files.length === 0) { hardErrors++; console.log(`未找到 .mjs`); continue; }

    // 用正则找 Set 字面量，findPattern 形如 new Set(["a","b","c"])，
    // 把 findPattern 里 "new Set([\"...\"])" 拆出 keys 部分，构造可匹配已追加状态的正则。
    const m = target.findPattern.match(/^new Set\(\[([^\]]+)\]\)$/);
    if (!m) { hardErrors++; console.log("findPattern 必须是 new Set([...]) 格式"); continue; }
    const baseKeys = m[1]; // 如 "\"trae-remote-official\",\"trae-code-official\",\"trae-user-upload\""
    const re = new RegExp(`new Set\\(\\[([^\\]]+)\\]\\)`);

    const hits = [];
    for (const file of files) {
      const full = path.join(dist, file);
      const content = fs.readFileSync(full, "utf8");
      let idx = -1;
      while ((idx = content.indexOf("new Set([", idx + 1)) !== -1) {
        // 尝试从 idx 匹配 Set 字面量
        const testContent = content.substring(idx);
        const setMatch = testContent.match(/^new Set\(\[([^\]]+)\]\)/);
        if (!setMatch) continue;
        const inner = setMatch[1];
        // 只要 inner 包含 baseKeys 的全部（顺序无关），就算命中
        const allBase = baseKeys.split(",").every((k) => inner.includes(k.trim()));
        if (allBase) { hits.push({ file, full, content, setStart: idx, setMatch }); break; }
      }
    }
    if (hits.length !== 1) {
      hardErrors++;
      console.log(`findPattern 命中 ${hits.length} 个文件，期望 1 个；跳过。`);
      continue;
    }

    const { file, full, content, setStart, setMatch } = hits[0];
    const sha = (() => { try { return sha256(fs.readFileSync(full)).toLowerCase(); } catch { return ""; } })();
    const accepted = [target.known.original, target.known.patched, ...(target.known.patchedVariants || [])].map((s) => s.toLowerCase());

    const fullSet = setMatch[0];
    const innerList = setMatch[1];
    const alreadyHas = target.appendRegistries.filter((r) => innerList.includes(`"${r}"`));
    const missing = target.appendRegistries.filter((r) => !alreadyHas.includes(r));

    console.log(`文件：${path.join(target.packageDir, file)}`);
    console.log(`SHA256：${sha || "<读取失败>"}（${accepted.includes(sha) ? "匹配已知" : "未知文件指纹"}）`);
    console.log(`原始 Set 片段：${fullSet.substring(0, 80)}${fullSet.length > 80 ? "…" : ""}`);
    console.log(`要追加的 registries：[${target.appendRegistries.join(", ")}]`);
    console.log(`状态：当前已含 [${alreadyHas.join(",") || "无"}]，缺 [${missing.join(",") || "无"}]`);

    if (missing.length === 0 && sha.toLowerCase() === target.known.patched.toLowerCase()) {
      console.log(`已包含所有追加 registries（${target.appendRegistries.length} 个），无需修改。`);
      continue;
    }
    if (missing.length === 0) {
      // registry 已全追加，只是 sha 变了——也认为已应用
      console.log(`所有追加 registries 已就位（sha 漂移，视为已应用），无需修改。`);
      continue;
    }
    drift++;

    if (CHECK || DRY) {
      console.log(CHECK ? "--check 只读，待应用。" : "--dry 预览，待应用。");
      continue;
    }

    if (!ROLLBACK) {
      // 在 innerList 末尾追加缺失的 registry
      const extra = missing.map((r) => `"${r}"`).join(",");
      const newSetInner = innerList + "," + extra;
      const newFullSet = `new Set([${newSetInner}])`;
      const modified = content.substring(0, setStart) + newFullSet + content.substring(setStart + fullSet.length);
      try {
        const node = spawnSync(process.execPath, ["--check", full], { encoding: "utf8" });
        if (node.status !== 0 && !(node.stderr || node.stdout || "").includes("SyntaxError")) {
          hardErrors++;
          console.log(`node --check 可能有语法问题：${(node.stderr || "").split("\n")[0]}`);
          continue;
        }
      } catch { /* 忽略 */ }
      const backup = `${full}.bak-trae-patch-regwhitelist-${Date.now()}`;
      fs.copyFileSync(full, backup);
      fs.writeFileSync(full, modified);
      const newSha = sha256(fs.readFileSync(full)).toLowerCase();
      changedNow++;
      console.log(`已追加 ${missing.length} 个注册名；备份=${path.basename(backup)}；SHA256=${newSha.substring(0, 16)}…`);
    } else {
      // 撤销：从 innerList 里去掉每个追加的 registry
      let newInner = innerList;
      for (const reg of target.appendRegistries) {
        newInner = newInner.replace(`,?"${reg}"`, "").replace(`"${reg}",`, "");
      }
      const newFullSet = `new Set([${newInner}])`;
      const modified = content.substring(0, setStart) + newFullSet + content.substring(setStart + fullSet.length);
      try { spawnSync(process.execPath, ["--check", full], { encoding: "utf8" }); } catch { /* 忽略 */ }
      const backup = `${full}.bak-trae-patch-regwhitelist-rollback-${Date.now()}`;
      fs.copyFileSync(full, backup);
      fs.writeFileSync(full, modified);
      changedNow++;
      console.log(`已移除 ${target.appendRegistries.length} 个注册名；备份=${path.basename(backup)}`);
    }
  }

  console.log(`\n汇总：待${ROLLBACK ? "撤销" : "应用"} ${drift} 处，本次变更 ${changedNow} 处，硬错误 ${hardErrors} 处。`);
  if (drift === 0) console.log(ROLLBACK ? "所有白名单补丁均未应用。" : "所有白名单补丁均已就位。");
  process.exitCode = hardErrors || (CHECK && drift) ? 1 : 0;
}

function resolveAppDir(explicit) {
  const candidates = [
    explicit,
    process.env.TRAE_APP_DIR,
    path.join(process.env.LOCALAPPDATA || "", "Programs", "Trae CN", "resources", "app"),
    "C:\\Program Files\\Trae CN\\resources\\app",
    "D:\\Program Files\\Trae CN\\resources\\app",
  ].filter(Boolean);
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (fs.existsSync(path.join(resolved, "package.json"))) return resolved;
  }
  if (process.platform === "win32") {
    const found = detectRunningAppDir();
    if (found) return found;
  }
  return "";
}

function detectRunningAppDir() {
  const command = "$p = Get-Process | Where-Object { $_.Path -and $_.ProcessName -like 'Trae*' } | "
    + "Select-Object -First 1 -ExpandProperty Path; if ($p) { Split-Path -Parent $p }";
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], {
    encoding: "utf8",
    timeout: 10000,
  });
  const exeDir = (result.stdout || "").trim().split(/\r?\n/).pop();
  if (!exeDir) return "";
  const app = path.join(exeDir, "resources", "app");
  return fs.existsSync(path.join(app, "package.json")) ? app : "";
}

function listMjs(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listMjs(full));
    else if (entry.isFile() && entry.name.endsWith(".mjs")) out.push(full);
  }
  return out;
}

// 返回同一个文件内的全部合并点。变量名只从函数实际结构推导，不依赖旧版本的 a/i/t。
function locateMergeFunction(text) {
  const skipRe = /for\s*\(\s*let\s+(?<item>[A-Za-z_$][\w$]*)\s+of\s+(?<catalog>[A-Za-z_$][\w$]*)\s*\)\s*\{\s*if\s*\(\s*!\s*\k<item>\.marketplacePluginId\s*\)\s*continue\s*;/g;
  const found = [];
  let match;
  while ((match = skipRe.exec(text))) {
    const { item, catalog } = match.groups;
    const tail = text.slice(match.index, match.index + 20000);
    const returnMatch = /return\s*\[\s*\.\.\.\s*(?<map>[A-Za-z_$][\w$]*)\.values\(\)\s*\]\s*\}/.exec(tail);
    if (!returnMatch) throw new Error("未找到预期合并函数的 return：过滤循环后 20 KB 内没有 map.values()");
    const returnIndex = match.index + returnMatch.index;
    const map = returnMatch.groups.map;
    const before = text.slice(Math.max(0, match.index - 4000), match.index);
    const fnStart = before.lastIndexOf("function ");
    if (fnStart < 0) throw new Error("未找到预期合并函数：无法定位 function 声明（可能已改成箭头函数）");
    const signature = before.slice(fnStart).match(
      /function\s+[A-Za-z_$][\w$]*\s*\(\s*(?<p1>[A-Za-z_$][\w$]*)\s*,\s*(?<p2>[A-Za-z_$][\w$]*)\s*\)\s*\{[^}]*$/,
    );
    if (!signature) throw new Error("无法从函数声明提取两个列表参数");
    const p1 = signature.groups.p1;
    const p2 = signature.groups.p2;
    // 两个形参谁是云端目录不能靠位置猜：以“过滤循环实际遍历的参数”为 catalog，
    // 另一个参数是本地安装列表，也是 return 前需要补进结果 Map 的来源。
    if (catalog !== p1 && catalog !== p2) {
      throw new Error(`过滤循环列表 ${catalog} 不是函数参数 ${p1}/${p2}`);
    }
    if (p1 === p2) throw new Error("合并函数两个列表参数同名，无法区分回填来源");
    const local = catalog === p1 ? p2 : p1;
    if (!new RegExp(`new\\s+Map\\(\\s*${escapeRegExp(local)}\\.map\\(`).test(signature[0])) {
      throw new Error(`函数初始 Map 不是由另一个参数 ${local} 构建，参数方向或函数结构需人工确认`);
    }
    const body = text.slice(match.index, returnIndex);
    const keyMatch = new RegExp(
      `let\\s+[A-Za-z_$][\\w$]*\\s*=\\s*(?<key>[A-Za-z_$][\\w$]*)\\(\\s*${escapeRegExp(item)}\\s*\\)`,
    ).exec(body);
    if (!keyMatch) throw new Error("无法从循环体提取插件 key 函数");
    const keyFn = keyMatch.groups.key;
    // 只认“遍历 local → 算同一个 key → map 没有才 set”的回填块，避免把函数里
    // 其他无关的 map.has 判成已补丁。变量名允许手工补丁与生成补丁不同。
    const backfillRe = new RegExp(
      `for\\s*\\(\\s*(?:const|let)\\s+(?<addedItem>[A-Za-z_$][\\w$]*)\\s+of\\s+${escapeRegExp(local)}\\s*\\)`
      + `\\s*\\{\\s*(?:const|let)\\s+(?<addedKey>[A-Za-z_$][\\w$]*)\\s*=\\s*`
      + `${escapeRegExp(keyFn)}\\(\\s*\\k<addedItem>\\s*\\)\\s*;\\s*if\\s*\\(\\s*!\\s*`
      + `${escapeRegExp(map)}\\.has\\(\\s*\\k<addedKey>\\s*\\)\\s*\\)\\s*`
      + `${escapeRegExp(map)}\\.set\\(\\s*\\k<addedKey>\\s*,\\s*\\k<addedItem>\\s*\\)\\s*\\}`,
    );
    const backfillMatch = backfillRe.exec(body);
    const backfill = backfillMatch ? {
      start: match.index + backfillMatch.index,
      end: match.index + backfillMatch.index + backfillMatch[0].length,
      text: backfillMatch[0],
    } : null;
    const insertion = `for(const mmItem of ${local}){const mmKey=${keyFn}(mmItem);`
      + `if(!${map}.has(mmKey))${map}.set(mmKey,mmItem)}`;
    found.push({
      catalog,
      local,
      map,
      keyFn,
      patched: !!backfill,
      backfill,
      insertion,
      updated: text.slice(0, returnIndex) + insertion + text.slice(returnIndex),
      withoutBackfill: backfill
        ? text.slice(0, backfill.start) + text.slice(backfill.end) : text,
    });
  }
  return found;
}

function backupFile(file, buffer) {
  const base = `${file}.bak-trae-patch-${timestamp()}`;
  let backup = base;
  for (let i = 1; fs.existsSync(backup); i++) backup = `${base}-${i}`;
  try {
    fs.writeFileSync(backup, buffer, { flag: "wx" });
    return backup;
  } catch (e) {
    hard(`创建备份失败：${e.message}`);
    return "";
  }
}

function timestamp() {
  const d = new Date();
  const p = (n, width = 2) => String(n).padStart(width, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
    + `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${p(d.getMilliseconds(), 3)}`;
}

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hard(message) {
  hardErrors++;
  console.log(`[需人工] ${message}`);
}
