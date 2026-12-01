"""Build the local four-camera test room, keeping the accepted release separately."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

root=Path(__file__).resolve().parents[1]
art=root/"animation"
args=argparse.ArgumentParser(description=__doc__)
args.add_argument("--blender",required=True)
args.add_argument("--work",type=Path,help="Retain intermediate captures for inspection")
sources=[art/"scene/dayswithmiku.blend",art/"props/phone.blend",art/"characters/miku.blend",
    art/"transitions.json",art/"phone-sequence.json",art/"library.lock.json"]
sources.extend(art/path for path in json.loads((art/"library.lock.json").read_text("utf8")) if path.startswith("actions/"))
sources.extend(art/"tools"/name for name in ("sample_motion.py","solve_accessories.py","dynamics.py",
    "isao_rig.py","isao_v4_rest.npz","chair.py","chair.json","contacts.py","bake.py"))
sources.extend(root/"scripts"/name for name in ("prepare-handheld.py","export-performance.py","export-test-phone.py",
    "capture-room-surfaces.py","capture-exterior.py","bake-room-atlas.py","pack-performance.py","export-message-bubble.py"))
def inputs():
    return {p.relative_to(root).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in sources}
def publish(out):
    import numpy as np
    from PIL import Image
    def linear(rgb):
        x=np.asarray(rgb,dtype=np.float32)/255.
        return np.where(x<=.04045,x/12.92,((x+.055)/1.055)**2.4)
    directory=root/"scene-assets/rehearsal"
    directory.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=directory) as staging:
        pending=Path(staging)
        payload=pending/"assets"
        payload.mkdir()
        for source in out.iterdir():
            if not source.is_file():continue
            if source.name.startswith("board-light-"):
                page=source.stem.removeprefix("board-light-")
                lit=linear(Image.open(source).convert("RGB"))
                base=linear(Image.open(out/f"surface-{page}.webp").convert("RGB"))
                delta=lit-base
                # The broad change in illumination can use fewer texels than the paper and lettering.
                channels=[np.asarray(Image.fromarray(c).resize((1024,1024),Image.Resampling.BOX)) for c in delta.transpose(2,0,1)]
                delta=np.stack(channels,axis=2)
                encoded=np.rint(128+127*np.sign(delta)*np.sqrt(np.abs(delta))).clip(0,255).astype(np.uint8)
                Image.fromarray(encoded).save(payload/f"board-delta-{page}.png")
            else:shutil.copyfile(source,payload/source.name)
        files={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(payload.iterdir())}
        version=hashlib.sha256(json.dumps(files,sort_keys=True).encode()).hexdigest()
        target=directory/version
        if not target.exists():
            try:payload.rename(target)
            except FileExistsError:
                if not target.is_dir():raise
        pointer=pending/"current.json"
        pointer.write_text(json.dumps({"version":version}),"utf8")
        pointer.replace(directory/"current.json")

def build(work,opt):
    ident=inputs()
    label=work/"inputs.json"
    if label.exists() and json.loads(label.read_text("utf8"))!=ident:
        raise ValueError("The working cache belongs to different sources. Choose a fresh --work directory.")
    work.mkdir(parents=True,exist_ok=True)
    label.write_text(json.dumps(ident,ensure_ascii=False),"utf8")
    out=work/"pack";out.mkdir(exist_ok=True)
    def blender(source,script,dest):
        command=[opt.blender,"-b","--disable-autoexec"]
        command.extend([str(art/source)] if source else ["--factory-startup"])
        subprocess.run([*command,"--python-exit-code","19","-P",str(root/"scripts"/script),
            "--",str(art),str(dest)],cwd=root,check=True)
    if not all((work/"handheld"/(f"handheld-{phase}.blend")).is_file() for phase in ("pickup","play","dock")):
        blender("actions/typing.blend","prepare-handheld.py",work/"handheld")
    blender("actions/typing.blend","export-performance.py",work/"motion")
    blender("scene/dayswithmiku.blend","capture-room-surfaces.py",work/"room")
    blender("scene/dayswithmiku.blend","capture-exterior.py",work/"room")
    blender(None,"export-test-phone.py",out)
    blender(None,"export-message-bubble.py",out)
    for script,arguments in (("bake-room-atlas.py",[work/"room",out]),("pack-performance.py",[art,work,out])):
        subprocess.run([sys.executable,str(root/"scripts"/script),*map(str,arguments)],check=True)
    if ident!=inputs():raise ValueError("Source assets changed during export")
    publish(out)
    print("Ready: /rehearsal.html")
if __name__=="__main__":
    opt=args.parse_args()
    if opt.work:build(opt.work.resolve(),opt)
    else:
        with tempfile.TemporaryDirectory() as directory:build(Path(directory),opt)
