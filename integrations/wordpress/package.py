"""Build an installable WordPress plugin from the canonical Story Review source."""
import argparse
from pathlib import Path
import shutil
import subprocess
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="Destination .zip file")
    args = parser.parse_args()
    runtime = shutil.which("bun") or shutil.which("node")
    if not runtime:
        parser.error("Install Bun or Node to build the distribution.")
    with tempfile.TemporaryDirectory() as workspace:
        plugin = Path(workspace) / "synthesis-story-review"
        subprocess.run([runtime, str(Path(__file__).with_name("build.mjs")), str(plugin)], check=True)
        archive = Path(workspace) / "plugin.zip"
        with ZipFile(archive, "w", compression=ZIP_DEFLATED) as target:
            for path in sorted(plugin.rglob("*")):
                if path.is_file():
                    entry = ZipInfo(path.relative_to(plugin.parent).as_posix(), (1980, 1, 1, 0, 0, 0))
                    entry.external_attr = 0o100644 << 16
                    entry.compress_type = ZIP_DEFLATED
                    target.writestr(entry, path.read_bytes())
        args.output.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(archive, args.output)

if __name__ == "__main__":
    main()
