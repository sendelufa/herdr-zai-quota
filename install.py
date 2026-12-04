import os
import tempfile
from pathlib import Path


SOURCE = Path(__file__).resolve().parent
APP_HOME = Path(os.environ.get("HERDR_APP_HOME", "~/.config/herdr-app")).expanduser().resolve()


def install_file(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        temporary = Path(handle.name)
    try:
        temporary.write_bytes(content)
        temporary.chmod(0o644)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def main():
    for name in ("credentials.js", "diagnostics.js", "main.js", "quota.js", "mod.json", "invite_logo.webp"):
        relative = Path("mods/zai-quota") / name
        install_file(APP_HOME / relative, (SOURCE / relative).read_bytes())


if __name__ == "__main__":
    main()
