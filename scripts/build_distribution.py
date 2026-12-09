#!/usr/bin/env python3
"""Build immutable CLI archives and native package recipes from actual bytes."""
import argparse
import gzip
import hashlib
import io
import json
import re
from pathlib import Path
import shutil
import tarfile

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    output = args.output.expanduser().absolute()
    if output.exists() or output.is_symlink():
        parser.error("Output must be a new directory; existing contents are never overwritten.")
    metadata = json.loads((ROOT / "packages/npm/package.json").read_text())
    version = metadata["version"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        parser.error("Package version must be an exact semantic release.")
    cli_digest = hashlib.sha256((ROOT / "cli/story_review.py").read_bytes()).hexdigest()
    if set(metadata.get("scripts", {})) & {"preinstall", "install", "postinstall"}:
        parser.error("Package installation must not execute setup scripts.")
    output.parent.mkdir(parents=True, exist_ok=True)
    output = output.parent.resolve() / output.name
    output.mkdir()
    members = {name: ROOT / name for name in ("cli/story_review.py", "LICENSE", "README.md")}
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w") as tar:
        for relative in sorted(members):
            data = members[relative].read_bytes()
            info = tarfile.TarInfo("synthesis-story-review-%s/%s" % (version, relative))
            info.size = len(data)
            info.mode = 0o755 if relative == "cli/story_review.py" else 0o644
            info.mtime = 0
            tar.addfile(info, io.BytesIO(data))
    archive_name = "synthesis-story-review-%s.tar.gz" % version
    with (output / archive_name).open("wb") as dest:
        with gzip.GzipFile(filename="", mode="wb", fileobj=dest, mtime=0) as compressed:
            compressed.write(stream.getvalue())
    digest = hashlib.sha256((output / archive_name).read_bytes()).hexdigest()
    installer = (ROOT / "packages/curl/install.sh").read_text().replace("@VERSION@", version).replace("@ARCHIVE_SHA256@", digest)
    (output / "install.sh").write_text(installer)
    (output / "install.sh").chmod(0o755)
    url = "https://github.com/synthesisengineering/synthesis-story-review/releases/download/v%s/%s" % (version, archive_name)
    package = output / "npm"
    (package / "bin").mkdir(parents=True)
    (package / "vendor").mkdir()
    for name in ("package.json", "README.md"):
        shutil.copyfile(ROOT / "packages/npm" / name, package / name)
    shutil.copyfile(ROOT / "packages/npm/bin/story-review.js", package / "bin/story-review.js")
    (package / "bin/story-review.js").chmod(0o755)
    shutil.copyfile(ROOT / "cli/story_review.py", package / "vendor/story_review.py")
    shutil.copyfile(ROOT / "LICENSE", package / "LICENSE")
    (output / "synthesis-story-review.rb").write_text('''class SynthesisStoryReview < Formula
  desc "Inspect writing quality with your chosen model provider"
  homepage "https://storyreview.synthesiswork.org/"
  url "%s"
  sha256 "%s"
  license "MIT"
  depends_on "python@3.12"

  def install
    libexec.install Dir["cli/*"]
    (bin/"synthesis-story-review").write <<~SHELL
      #!/bin/sh
      exec "#{Formula["python@3.12"].opt_bin}/python3.12" "#{libexec}/story_review.py" "$@"
    SHELL
    chmod 0755, bin/"synthesis-story-review"
  end

  test do
    assert_match "--provider anthropic", shell_output("#{bin}/synthesis-story-review --list-models")
  end
end
''' % (url, digest))
    (output / "PKGBUILD").write_text('''pkgname=synthesis-story-review
pkgver=%s
pkgrel=1
pkgdesc='Inspect writing quality with your chosen model provider'
arch=('any')
url='https://storyreview.synthesiswork.org/'
license=('MIT')
depends=('python>=3.9')
source=('%s')
sha256sums=('%s')

package() {
  cd "$srcdir/synthesis-story-review-$pkgver"
  install -Dm755 cli/story_review.py "$pkgdir/usr/bin/synthesis-story-review"
  install -Dm644 LICENSE "$pkgdir/usr/share/licenses/$pkgname/LICENSE"
  install -Dm644 README.md "$pkgdir/usr/share/doc/$pkgname/README.md"
}
''' % (version, url, digest))
    (output / ".SRCINFO").write_text('''pkgbase = synthesis-story-review
\tpkgdesc = Inspect writing quality with your chosen model provider
\tpkgver = %s
\tpkgrel = 1
\turl = https://storyreview.synthesiswork.org/
\tarch = any
\tlicense = MIT
\tdepends = python>=3.9
\tsource = %s
\tsha256sums = %s

pkgname = synthesis-story-review
''' % (version, url, digest))
    record = {"schema_version": 1, "version": version, "archive": {"file": archive_name, "url": url, "sha256": digest},
              "cli_sha256": cli_digest,
              "npm_package": metadata["name"],
              "installer_sha256": hashlib.sha256((output / "install.sh").read_bytes()).hexdigest()}
    (output / "release.json").write_text(json.dumps(record, indent=2) + "\n")
    print(json.dumps(record))


if __name__ == "__main__":
    main()
