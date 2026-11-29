"""Build and check a fresh local Three.js release before switching the application lock."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / "animation"
OUTPUT = ROOT / "scene-assets"
EXPORTER = ROOT / "scripts/export-three-scene.py"
SOURCE_FILES = [
    ART / "scene/dayswithmiku.blend",
    ART / "scene/media/night-circuit.mp4",
    ART / "scene/media/crt-glass.png",
    ART / "characters/miku.blend",
    ART / "characters/source.json",
    ART / "actions/typing.blend",
    ART / "actions/fufu-idle.blend",
    ART / "tools/export-fufu-idle.py",
    ART / "transitions.json",
    EXPORTER,
]


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def source_versions():
    versions = {}
    for path in SOURCE_FILES:
        if path.suffix in {".py", ".json"}:
            # A Git checkout may use CRLF on Windows. Source identity uses LF.
            sha = hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()
        else:
            sha = digest(path)
        versions[path.relative_to(ROOT).as_posix()] = sha
    return versions


def art_revision():
    if not (ART / ".git").exists() or not shutil.which("git"):
        return None
    status = subprocess.check_output(["git", "status", "--porcelain"], cwd=ART)
    if status.strip():
        return None
    return subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ART, text=True).strip()


def reuse_room_for_fufu(inputs, package):
    lock_path = ROOT / "scene-assets.lock.json"
    if not lock_path.exists():
        return False
    lock = json.loads(lock_path.read_text("utf8"))
    previous = lock["sources"]
    changed = {key for key in inputs.keys() | previous.keys() if inputs.get(key) != previous.get(key)}
    if not changed or changed - {"animation/actions/fufu-idle.blend", "animation/tools/export-fufu-idle.py"}:
        return False
    if "fufu-idle.glb" not in lock["files"] or not (OUTPUT / lock["bundle"]).is_dir():
        return False
    # Validate the content-addressed package before carrying its room and performer forward.
    check = "import {sceneAssets} from './scripts/scene-assets.mjs'; console.log(await sceneAssets());"
    result = subprocess.run(["node", "--input-type=module", "-e", check], cwd=ROOT,
                            capture_output=True, text=True)
    if result.returncode or Path(result.stdout.strip()) != OUTPUT / lock["bundle"]:
        return False
    for name in lock["files"]:
        if name != "fufu-idle.glb":
            dest = package / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(OUTPUT / lock["bundle"] / name, dest)
    return True


def export_room_and_performer(blender, archive, original, work, package):
    # Extract the chosen costume under staging, retaining its relative texture paths.
    with ZipFile(archive, metadata_encoding="cp932") as source:
        model = Path(original["model"])
        for member in source.infolist():
            relative = Path(member.filename)
            if relative.is_relative_to(model.parent) and not member.is_dir():
                dest = (work / "original" / relative).resolve()
                if not dest.is_relative_to(work / "original"):
                    raise ValueError("Invalid source package path")
                dest.parent.mkdir(parents=True, exist_ok=True)
                with source.open(member) as src, dest.open("wb") as dst:
                    shutil.copyfileobj(src, dst)
    textures = work / "original" / model.parent
    for source_file, mode in [(SOURCE_FILES[0], "room"), (ART / "actions/typing.blend", "performer")]:
        subprocess.run([blender, "-b", "--disable-autoexec", str(source_file), "--python-exit-code",
                        "19", "-P", str(EXPORTER), "--", mode, str(textures), str(package)], check=True)
    subprocess.run(["node", str(ROOT / "scripts/check-three-motion.mjs"), str(package / "typing.glb")],
                   cwd=ROOT, check=True)


def build(blender, archive):
    inputs = source_versions()
    revision = art_revision()
    original = json.loads((ART / "characters/source.json").read_text("utf8"))
    if digest(archive) != original["sha256"]:
        raise ValueError("Miku archive differs from animation/characters/source.json")
    OUTPUT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUTPUT) as temp:
        work = Path(temp)
        package = work / "package"
        package.mkdir()
        if not reuse_room_for_fufu(inputs, package):
            export_room_and_performer(blender, archive, original, work, package)
        subprocess.run([blender, "-b", "--disable-autoexec", str(ART / "actions/fufu-idle.blend"),
                        "--python-exit-code", "19", "-P", str(ART / "tools/export-fufu-idle.py"),
                        "--", str(package / "fufu-idle.glb")], check=True)
        shutil.copyfile(ART / "transitions.json", package / "transitions.json")
        room = json.loads((package / "room.json").read_text("utf8"))
        arcade = room["arcadeScreen"]
        media_names = (arcade["video"], arcade["glass"]) if arcade else ("night-circuit.mp4", "crt-glass.png")
        for name in media_names:
            media = ART / "scene/media" / name
            if media not in SOURCE_FILES or Path(name).name != name:
                raise ValueError(f"Unregistered CRT asset: {name}")
            shutil.copyfile(media, package / name)
        if room["sha256"] != inputs["animation/scene/dayswithmiku.blend"] or inputs != source_versions():
            raise RuntimeError("Source files changed during export. Run again with the new sources.")
        files = {p.relative_to(package).as_posix(): digest(p) for p in sorted(package.rglob("*")) if p.is_file()}
        if room["chairShadowPlate"] not in files:
            raise RuntimeError("Missing the chair's dark-band render")
        bundle = hashlib.sha256(json.dumps(files, sort_keys=True, ensure_ascii=False,
                                           separators=(",", ":")).encode()).hexdigest()
        destination = OUTPUT / bundle
        if destination.exists():
            if any(digest(destination / name) != sha for name, sha in files.items()):
                raise RuntimeError(f"Existing local package is damaged: {destination}")
        else:
            package.rename(destination)
        lock = {"format": 1, "bundle": bundle, "artRevision": revision, "sources": inputs, "files": files}
        # Commit the pointer last. Readers already serving the previous package keep using it.
        pending = work / "lock.json"
        pending.write_text(json.dumps(lock, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
        os.replace(pending, ROOT / "scene-assets.lock.json")
        print(f"Scene ready: {destination}")


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--blender", required=True, help="Goo Blender 5.2.1 executable")
    args.add_argument("--archive", required=True, type=Path, help="Original Miku_V4.zip")
    options = args.parse_args()
    build(options.blender, options.archive)

