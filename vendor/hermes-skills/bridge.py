"""Run the pinned Hermes functions on proposal data, outside the user's skill tree."""
import json
import os
import stat
import sys
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory

root = Path(__file__).resolve().parent
sys.path.insert(0, str(root))
from tools import skills_guard_credentials
from tools.skills_guard import scan_skill, should_allow_install
from tools.fuzzy_match import fuzzy_find_and_replace
from finding_baseline import _finding_keys, _introduced_findings


def mirror_structure(directory, shadow):
    """Only names, sizes and modes are needed for Hermes' directory-wide checks.
    Content scanning uses the proposed files. Mirror their in-tree symlink aliases
    so the same bytes are checked under each name, as in Hermes' _scan_scope.
    """
    if not directory or not Path(directory).is_dir():
        return []
    root = Path(directory).resolve()
    links = []
    for parent, dirs, files in os.walk(root, followlinks=False):
        for name in dirs.copy() + files:
            source = Path(parent, name)
            dest = shadow / source.relative_to(root)
            info = source.lstat()
            if source.is_symlink() or getattr(info, "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0):
                if name in dirs:
                    dirs.remove(name)
                target = source.resolve()
                # External aliases are unchanged and the app never writes through them.
                if target.is_relative_to(root) and target.is_file():
                    links.append((dest, shadow / target.relative_to(root)))
            elif stat.S_ISDIR(info.st_mode):
                dest.mkdir(exist_ok=True)
            elif stat.S_ISREG(info.st_mode):
                with dest.open("wb") as handle:
                    handle.truncate(info.st_size)
                dest.chmod(stat.S_IMODE(info.st_mode) | stat.S_IWUSR)
    return links


def scan(groups, key_names):
    names = json.loads((root / "provider_key_names.json").read_text("utf-8"))
    skills_guard_credentials.model_provider_key_names = lambda: frozenset(names + key_names)
    for group in groups:
        files = group['files']
        with TemporaryDirectory() as directory:
            skill = Path(directory).resolve()
            aliases = mirror_structure(group.get('directory'), skill)
            for side in ("before", "after"):
                scope = []
                for change in files:
                    path = (skill / change["file"]).resolve()
                    if not path.is_relative_to(skill) or path == skill:
                        raise ValueError("Invalid skill path")
                    scope.append(path)
                    content = change[side]
                    if content is None:
                        path.unlink(missing_ok=True)
                    else:
                        path.parent.mkdir(parents=True, exist_ok=True)
                        path.write_bytes(content.encode("utf-8"))
                for alias, target in aliases:
                    if target in scope:
                        if target.exists():
                            alias.write_bytes(target.read_bytes())
                        else:
                            alias.unlink(missing_ok=True)
                        scope.append(alias)
                result = scan_skill(skill, source="agent-created", files=scope)
                if side == "before":
                    baseline = Counter(_finding_keys(skill, result.findings))
                else:
                    introduced = _introduced_findings(skill, result, baseline)
                    allowed, _ = should_allow_install(introduced)
                    if allowed is not True:
                        # No excerpts from possibly sensitive file content in diagnostics.
                        issues = sorted({f"{f.file}:{f.line} {f.pattern_id}" for f in introduced.findings})
                        raise ValueError("Hermes 内容扫描阻止写入：" + ", ".join(issues))
    return True


def main(request):
    if request["action"] == "scan":
        return scan(request["groups"], request.get("keyNames", []))
    if request["action"] == "patch":
        result, _, _, error = fuzzy_find_and_replace(request["text"], request["old"], request["new"], request["all"])
        if error:
            raise ValueError("原文不匹配或替换有歧义：" + error)
        return result
    raise ValueError("Unknown action")


try:
    response = {"value": main(json.loads(sys.stdin.buffer.read().decode("utf-8")))}
except Exception as exc:
    response = {"error": str(exc)}
sys.stdout.buffer.write(json.dumps(response, ensure_ascii=True).encode("ascii"))
