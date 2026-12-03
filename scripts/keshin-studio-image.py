"""Recover only the output named by the Codex image job being processed."""
import os
import re
from pathlib import Path


def image_prompt(prompt):
    return (prompt + "\nIf saving the generated PNG into the job folder fails, "
            "return the exact PNG path provided by image generation and finish. "
            "The host can recover that image from this job's log.")


def job_images(job):
    home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
    log = (Path(job) / "out.txt").read_text(encoding="utf-8", errors="replace").replace("\\", "/")
    session = re.search(r"(?im)^session id:[ \t]*([a-f0-9-]{36})[ \t]*$", log.partition("\nuser\n")[0])
    if not session:
        return []
    thread = session[1].lower()
    pattern = r"generated_images/+" + re.escape(thread) + r"/+(exec-[a-f0-9-]{36}\.png)"
    files = [home / "generated_images" / thread / png for png in set(re.findall(pattern, log))]
    return [str(file) for file in files if file.is_file()]
