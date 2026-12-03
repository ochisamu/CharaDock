"""Pack the MIT-licensed Keshin2D authoring workflow from a local checkout."""
from pathlib import Path
import sys
import re
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(sys.argv[1]).resolve()
out = Path(__file__).resolve().parents[1] / "desktop/avatar-studio/keshin-workflow.zip"
paths = ["LICENSE", "AGENTS.md", "README.md", "index.html", "js/*.js", "tools/serve.py", "tools/requirements.txt",
         "partsgen/*.md", "partsgen/tools/**/*", "partsgen/chars/_template/**/*",
         "partsgen/chars/chiwa/**/*", "partsgen/chars/kurage02/**/*"]
suffixes = {".py", ".ps1", ".mjs", ".js", ".txt", ".md", ".json", ".html"}
files = {p for pattern in paths for p in root.glob(pattern) if p.is_file()
         and (p.suffix in suffixes or p.name == "LICENSE")}
out.parent.mkdir(exist_ok=True)
with ZipFile(out, "w") as archive:
    archive.writestr(ZipInfo("models/index.json"), b'{"models":[]}\n', compress_type=ZIP_DEFLATED)
    for p in sorted(files):
        content = p.read_bytes()
        if p == root / "partsgen/tools/chromeclose.mjs":
            content = content.replace(b"if (process.platform === 'win32') {\n    await Promise.race",
                                      b"if (process.platform === 'win32' && chrome.exitCode === null && chrome.signalCode === null) {\n    await Promise.race")
        if p == root / "partsgen/tools/shoot.mjs":
            script = content.decode("utf-8").replace("\r\n", "\n")
            script = "import {getPreviewEndpoint} from './studio_preview.mjs';\n" + script
            script = script.replace("  const chrome = spawn(CHROME", "  const startedAt = Date.now();\n  const chrome = spawn(CHROME")
            start = script.index("  const wsUrl = await new Promise(")
            end = script.index("\n  });", start) + len("\n  });")
            script = script[:start] + """  const wsUrl = await getPreviewEndpoint(chrome, prof, startedAt).catch(async error => {
    await closeChrome(chrome);
    throw error;
  });""" + script[end:]
            script = script.replace("process.exit(bad.length ? 1 : 0);", "process.exitCode = bad.length ? 1 : 0;")
            content = script.encode("utf-8")
        if p == root / "partsgen/tools/build.py":
            # The skin in an illustrated neck shadow can be darker than the
            # upstream default. Keep the default for unconfigured projects.
            original = b"(g_ > 125)"
            if content.count(original) != 1:
                raise ValueError(f"Unexpected skin mask in {p}")
            content = content.replace(original, b"(g_ > CHAR.get('tone_gmin', 125))")
            marker = b"    ears &= ~head"
            content = content.replace(marker, marker + b'''
    if CHAR.get("ear_polygons"):
        region = np.zeros((Hh, Ww), np.uint8)
        for polygon in CHAR["ear_polygons"]:
            cv2.fillPoly(region, [np.asarray(polygon, np.int32)], 1)
        ears = region.astype(bool) & (aN > 0.05)
        head &= ~ears
        ear_n = len(CHAR["ear_polygons"])''')
        if p == root / "partsgen/tools/build2.py":
            script = content.decode("utf-8").replace("\r\n", "\n")
            if script.count("(dg > 125)") != 1 or script.count('    old_a = L["40_neck"][1]') != 1:
                raise ValueError(f"Unexpected neck mask in {p}")
            script = script.replace("(dg > 125)", "(dg > CHAR.get('tone_gmin', 125))")
            # Some costumes have the same palette as the neck. Restrict the
            # skin classifier to the measured neck region for these designs.
            script = script.replace('    old_a = L["40_neck"][1]', '''    if CHAR.get("neck_polygon"):
        region = np.zeros(toneD.shape, np.uint8)
        cv2.fillPoly(region, [np.asarray(CHAR["neck_polygon"], np.int32)], 1)
        toneD &= region.astype(bool)
    old_a = L["40_neck"][1]''')
            content = script.encode("utf-8")
            # A three-quarter portrait can show only the near ear.
            content = content.replace(b'eb_ = [_bbox(oa_ & ((xx < hcx) if i_ == 0 else (xx >= hcx))) for i_ in (0, 1)]',
                                      b'eb_ = [(i, _bbox(m)) for i, m in enumerate((oa_ & (xx < hcx), oa_ & (xx >= hcx))) if m.any()]')
            content = content.replace(b'for b_ in eb_]', b'for _, b_ in eb_]')
            content = content.replace(b'enumerate(eb_):', b'eb_:')
        if p == root / "partsgen/tools/keyshape.py":
            script = content.decode("utf-8").replace("\r\n", "\n")
            marker = '        eye_masks.rim = None\n        lash, white, under, red = eye_masks(c, skin_ref, static)'
            if script.count(marker) != 1:
                raise ValueError(f"Unexpected eye extraction in {p}")
            # An outer lash may actually cross the face silhouette in angled
            # artwork. The generated silhouette can shift between sheet cells.
            script = script.replace('    if "--dark-static" in sys.argv:',
                                    '    if "--frame-outline" in sys.argv:\n'
                                    '        FRAME_OUTLINE = True; sys.argv.remove("--frame-outline")\n'
                                    '    if "--dark-static" in sys.argv:')
            script = script.replace('def do_eye(', 'FRAME_OUTLINE = False\n\ndef do_eye(')
            # Painted anti-aliasing can leave a gap between the classified lash
            # and the white. Keep the measured sclera on these columns rather
            # than extrapolating a horizontal opening from a neighbouring one.
            script = script.replace('FRAME_OUTLINE = False\n', 'FRAME_OUTLINE = False\nSCLERA_CONTOUR = False\n')
            script = script.replace('    if "--frame-outline" in sys.argv:',
                                    '    if "--sclera-contour" in sys.argv:\n'
                                    '        SCLERA_CONTOUR = True; sys.argv.remove("--sclera-contour")\n'
                                    '    if "--frame-outline" in sys.argv:')
            script = script.replace('            if top is None:\n                continue\n            T[x], B[x], Lw[x]',
                                    '            if top is None:\n                if SCLERA_CONTOUR:\n'
                                    '                    B[x], Lw[x] = b, l\n                continue\n            T[x], B[x], Lw[x]')
            script = script.replace('    T2, B2, L2 = fill(T), fill(B), fill(Lw)',
                                    '    T2, B2, L2 = fill(T), fill(B), fill(Lw)\n'
                                    '    if has_white and SCLERA_CONTOUR:\n'
                                    '        T2 = B2 - np.interp(xs, ok, B[ok] - T[ok])')
            script = script.replace(marker, '        if FRAME_OUTLINE:\n'
                                            '            DARK_STATIC = dark_static(c)\n' + marker)
            content = script.encode("utf-8")
        if p.name in {"pipeline.py", "hairdraw.py"}:
            script = content.decode("utf-8").replace("\r\n", "\n")
            script, count = re.subn(r"""(\[exe, (['"])exec\2, )""", r"\1'--ephemeral', ", script)
            if count != 1:
                raise ValueError(f"Unexpected Codex invocation in {p}")
            script = script.replace("import kenv\n", "import kenv\nfrom studio_image import job_images, image_prompt\n")
            if script.count('input=prompt.encode(') != 1:
                raise ValueError(f"Unexpected image prompt in {p}")
            script = script.replace('input=prompt.encode(', 'input=image_prompt(prompt).encode(')
            if p.name == "pipeline.py":
                start = script.index('    a[:, a.shape[1] // 2:] = False', script.index('def ear_ref('))
                end = script.index('    ys, xs = np.where(a)', start)
                script = script[:start] + '''    right_only = not a[:, :a.shape[1] // 2].any()
    if right_only:
        a[:, :a.shape[1] // 2] = False
    else:
        a[:, a.shape[1] // 2:] = False
''' + script[end:]
                start = script.index('    s = 1000.0 / im.height', start)
                script = script[:start] + '''    if right_only:
        im = im.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
''' + script[start:]
                script, count = re.subn(r"^        c = \[p for p in glob\.glob\(.*generated_images.*$", "        c = job_images(job)", script, flags=re.M)
                if count != 1:
                    raise ValueError(f"Unexpected image recovery in {p}")
                script = script.replace('len(c) == 1 and len(res["_ns"]) == 1', 'len(c) == 1')
            else:
                target = "            got = os.path.join(job, name + '.png')\n"
                if target not in script:
                    raise ValueError(f"Unexpected image retrieval in {p}")
                script = script.replace(target, target + "            if not os.path.isfile(got):\n"
                                        "                found = job_images(job)\n"
                                        "                if len(found) == 1: shutil.copyfile(found[0], got)\n")
            content = script.encode("utf-8")
        entry = ZipInfo(p.relative_to(root).as_posix())
        archive.writestr(entry, content, compress_type=ZIP_DEFLATED)
    helper = Path(__file__).with_name("keshin-studio-image.py")
    archive.writestr(ZipInfo("partsgen/tools/studio_image.py"), helper.read_bytes(), compress_type=ZIP_DEFLATED)
    helper = Path(__file__).with_name("keshin-studio-preview.mjs")
    archive.writestr(ZipInfo("partsgen/tools/studio_preview.mjs"), helper.read_bytes(), compress_type=ZIP_DEFLATED)
