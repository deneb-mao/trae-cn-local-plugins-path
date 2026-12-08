"""test_host_patch.py — 独立 Trae 补丁执行器的隔离测试。

只操作临时伪 app，不读取或修改真实 Trae 安装。
"""
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

TOOL_ROOT = Path(__file__).resolve().parents[1]
HOST_PATCH = TOOL_ROOT / "trae-host-patch.mjs"
PATCH_FILE = TOOL_ROOT / "patches" / "local-plugins-merge.patch.json"
NODE = shutil.which("node")

MERGE_MODULE = r'''var M=(()=>{function key(e){return `${e.registry||""}:${e.originPluginName||e.name||""}`}
function merge(e,t){let r=new Map(t.map(e=>[key(e),e])),a=new Map;
for(let t of e){if(!t.marketplacePluginId)continue;let e=key(t),o=r.get(e);
a.set(e,{...t,...o,installed:o?.installed===!0})}return[...a.values()]}
function localOnly(e){return!!(e.localSourceType||e.localSourceLabel||e.localScope)}
return{merge,localOnly}})();'''


@unittest.skipUnless(NODE, "本机无 node，跳过 Trae 宿主补丁测试")
class TestTraeHostPatch(unittest.TestCase):
    """伪 app + 两份结构相同的压缩模块；不读取或修改真实 Trae 安装。"""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.app = Path(self._tmp.name) / "Trae" / "resources" / "app"
        (self.app / "package.json").parent.mkdir(parents=True)
        (self.app / "package.json").write_text(
            json.dumps({"name": "Trae CN", "version": "0.0.0-test"}),
            encoding="utf-8")
        self.files = []
        for rel in (
            "node_modules/@byted-icube/solo-lite/dist/9999.deadbeef.mjs",
            "node_modules/@byted-icube/ai-modules-chat/dist/marketplace.mjs",
        ):
            path = self.app / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(MERGE_MODULE, encoding="utf-8")
            self.files.append(path)

    def _run(self, *args, patch=True):
        command = [NODE, str(HOST_PATCH), "--app", str(self.app)]
        if patch:
            command += ["--patch", str(PATCH_FILE)]
        return subprocess.run(command + list(args), capture_output=True,
                              text=True, encoding="utf-8")

    def _merge_names(self, path):
        evaluator = r'''
const fs=require("fs");
const M=new Function(fs.readFileSync(process.argv[1],"utf8")+"\nreturn M;")();
const cloud={registry:"trae-remote-official",originPluginName:"cloud",marketplacePluginId:"c1"};
const localOnly={registry:"mm-plugins",originPluginName:"mmsuite"};
const out=M.merge([cloud],[cloud,localOnly]);
process.stdout.write(JSON.stringify(out.map(x=>x.originPluginName).sort()));
'''
        result = subprocess.run([NODE, "-e", evaluator, str(path)],
                                capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(0, result.returncode, result.stdout + result.stderr)
        return json.loads(result.stdout)

    def test_merge_behavior_changes_from_dropping_to_preserving_local(self):
        self.assertEqual(["cloud"], self._merge_names(self.files[0]),
                         "夹具必须先复现原始缺陷：本地独有项被丢弃")
        self.assertEqual(0, self._run("--allow-unknown").returncode)
        self.assertEqual(["cloud", "mmsuite"], self._merge_names(self.files[0]),
                         "补丁后必须保留云端项并追加本地独有项")

    def test_check_red_then_patch_idempotent_and_backup(self):
        r = self._run("--check")
        self.assertEqual(1, r.returncode, r.stdout + r.stderr)
        self.assertIn("待应用 2 处", r.stdout)
        for path in self.files:
            self.assertIn("if(!t.marketplacePluginId)continue",
                          path.read_text(encoding="utf-8"))
            self.assertNotIn("if(!a.has(", path.read_text(encoding="utf-8"))

        r = self._run("--dry")
        self.assertEqual(0, r.returncode, r.stdout + r.stderr)
        self.assertEqual(MERGE_MODULE, self.files[0].read_text(encoding="utf-8"),
                         "--dry 不得写文件")

        r = self._run("--allow-unknown")
        self.assertEqual(0, r.returncode, r.stdout + r.stderr)
        self.assertIn("本次变更 2 处", r.stdout)
        for path in self.files:
            text = path.read_text(encoding="utf-8")
            self.assertIn("for(const mmItem of t)", text)
            self.assertIn("if(!a.has(mmKey))a.set(mmKey,mmItem)", text)
            backups = list(path.parent.glob(path.name + ".bak-trae-patch-*"))
            self.assertEqual(1, len(backups))
            self.assertEqual(MERGE_MODULE, backups[0].read_text(encoding="utf-8"))

        before = {p: p.read_bytes() for p in self.files}
        r = self._run("--check")
        self.assertEqual(0, r.returncode, r.stdout + r.stderr)
        self.assertIn("待应用 0 处", r.stdout)
        r = self._run("--allow-unknown")
        self.assertEqual(0, r.returncode, r.stdout + r.stderr)
        self.assertIn("本次变更 0 处", r.stdout)
        self.assertEqual(before, {p: p.read_bytes() for p in self.files},
                         "重复执行不得重写已补丁文件")
        for path in self.files:
            self.assertEqual(1, len(list(path.parent.glob(path.name + ".bak-trae-patch-*"))),
                             "幂等重跑不得新增备份")

    def test_rollback_removes_only_backfill_and_can_reapply(self):
        self.assertEqual(0, self._run("--allow-unknown").returncode)
        patched_text = self.files[0].read_text(encoding="utf-8")
        self.assertNotEqual(MERGE_MODULE, patched_text)

        r = self._run("--rollback", "--check")
        self.assertEqual(1, r.returncode, r.stdout + r.stderr)
        self.assertIn("待撤销 2 处", r.stdout)
        self.assertEqual(patched_text, self.files[0].read_text(encoding="utf-8"),
                         "rollback --check 不得写盘")

        r = self._run("--rollback", "--allow-unknown")
        self.assertEqual(0, r.returncode, r.stdout + r.stderr)
        self.assertIn("本次变更 2 处", r.stdout)
        self.assertEqual(MERGE_MODULE, self.files[0].read_text(encoding="utf-8"),
                         "精确撤销后应只去掉回填块，本夹具其余内容保持不变")
        self.assertEqual(["cloud"], self._merge_names(self.files[0]))
        backups = list(self.files[0].parent.glob(self.files[0].name + ".bak-trae-patch-*"))
        self.assertEqual(2, len(backups), "应用与撤销各应留一份备份")

        r = self._run("--rollback")
        self.assertEqual(0, r.returncode, r.stdout + r.stderr)
        self.assertIn("本次变更 0 处", r.stdout)

        self.assertEqual(0, self._run("--allow-unknown").returncode)
        self.assertEqual(patched_text, self.files[0].read_text(encoding="utf-8"),
                         "撤销后重新应用应恢复同一份回填内容")
        self.assertEqual(["cloud", "mmsuite"], self._merge_names(self.files[0]))

    def test_unknown_fingerprint_requires_explicit_override(self):
        r = self._run()
        self.assertEqual(1, r.returncode, r.stdout + r.stderr)
        self.assertIn("文件指纹未知，默认不写入", r.stdout)
        self.assertEqual(MERGE_MODULE, self.files[0].read_text(encoding="utf-8"))
        self.assertEqual([], list(self.files[0].parent.glob("*.bak-trae-patch-*")))

    def test_changed_structure_is_manual_not_guessed(self):
        changed = MERGE_MODULE.replace("function merge(e,t)", "const merge=(e,t)=>")
        for path in self.files:
            path.write_text(changed, encoding="utf-8")
        r = self._run("--allow-unknown")
        self.assertEqual(1, r.returncode, r.stdout + r.stderr)
        self.assertIn("未找到预期合并函数", r.stdout)
        self.assertNotIn("本次变更 2 处", r.stdout)
        self.assertEqual(changed, self.files[0].read_text(encoding="utf-8"))

    def test_multiple_merge_points_are_rejected(self):
        path = self.files[0]
        path.write_text(MERGE_MODULE + "\n" + MERGE_MODULE, encoding="utf-8")
        r = self._run("--allow-unknown")
        self.assertEqual(1, r.returncode, r.stdout + r.stderr)
        self.assertIn("匹配到 2 个合并点", r.stdout)
        self.assertEqual(MERGE_MODULE + "\n" + MERGE_MODULE,
                         path.read_text(encoding="utf-8"))

    def test_patch_directory_auto_discovery(self):
        r = self._run("--check", patch=False)
        self.assertEqual(1, r.returncode, r.stdout + r.stderr)
        self.assertIn("补丁包：trae-local-plugins-merge@1.0.0", r.stdout)
        self.assertIn("补丁包汇总：共 1 个", r.stdout)


if __name__ == "__main__":
    unittest.main()
