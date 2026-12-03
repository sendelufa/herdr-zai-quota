import json
import os
import tempfile
from pathlib import Path


SOURCE = Path(__file__).resolve().parent
APP_HOME = Path(os.environ.get("HERDR_APP_HOME", "~/.config/herdr-app")).expanduser().resolve()


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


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


def install_json(path, value):
    install_file(path, (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode())


def quota_layout():
    layout = read_json(APP_HOME / "layouts/main.json")
    work = next(node for node in layout["children"] if node["id"] == "work")
    status = next(node for node in work["children"] if node["id"] == "status")
    original = {"id": "workspace-status", "type": "block", "content": status.pop("content")}
    status.update(type="row", resizable=False, children=[
        original,
        {
            "id": "zai-quota",
            "type": "block",
            "size": {"px": 224},
            "content": {"mod": "zai-quota"},
        },
    ])
    return layout


def main():
    layout_path = APP_HOME / "layouts/zai.json"
    layout = None if layout_path.exists() else quota_layout()

    for name in ("credentials.js", "main.js", "quota.js", "mod.json"):
        relative = Path("mods/zai-quota") / name
        install_file(APP_HOME / relative, (SOURCE / relative).read_bytes())

    if layout is not None:
        install_json(layout_path, layout)


if __name__ == "__main__":
    main()
