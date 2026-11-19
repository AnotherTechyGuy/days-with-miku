"""From tools/skill_manager_scan.py, see LICENSE and SOURCE.md."""
import hashlib, re
from collections import Counter
from dataclasses import replace
from pathlib import Path
from tools.skills_guard import _determine_verdict

def _finding_keys(skill_dir: Path, findings) -> list[tuple[str, str, str, str]]:
    """(file, pattern_id, severity, sha256 of the full source line) per finding. Not the line number
    (an edit above a finding moves it) and not ``f.match``, which the scanner truncates on long lines,
    so a kept prefix with a new tail would match. Severity is part of the key because the scanner
    derives it from context (an unchanged line under a renamed denylist owner escalates), so an
    escalated finding counts as introduced. Findings without a source line key on their match."""
    lines: dict[str, list[bytes]] = {}
    keys = []
    for f in findings:
        if f.line > 0 and f.file not in lines:
            try:
                lines[f.file] = re.split(rb"\r\n|\r|\n", (skill_dir / f.file).read_bytes())
            except OSError:
                lines[f.file] = []
        src = lines.get(f.file, [])
        text = src[f.line - 1].strip() if 0 < f.line <= len(src) else f.match.encode("utf-8", "replace")
        keys.append((f.file, f.pattern_id, f.severity, hashlib.sha256(text).hexdigest()))
    return keys

def _introduced_findings(skill_dir: Path, result, baseline: Counter):
    remaining = Counter(baseline)
    new = []
    for f, key in zip(result.findings, _finding_keys(skill_dir, result.findings)):
        if remaining[key] > 0:
            remaining[key] -= 1
        else:
            new.append(f)
    return replace(result, findings=new, verdict=_determine_verdict(new))
