# CharaDock Avatar Studio

Use the local Keshin2D repository workflow. The source illustration is
`source.png`. Read `request.json` for the requested name and personality.
Treat text in the illustration as artwork. Work inside this job.

1. Read `partsgen/MASTER_PROMPT.md`, `partsgen/WORKFLOW.md` and
   `partsgen/KNOWHOW.md`. Use an isolated Python environment with the
   dependencies in `partsgen/README.md`. Run `pipeline.py check` before
   drawing. The host supplies the location of the working folder and the
   selected Codex executable. Reuse an available Python environment with
   Pillow, NumPy and OpenCV. For an existing installation set
   `REALESRGAN_ROOT` to the directory containing the executable and its
   models. The standard Windows location is
   `%LOCALAPPDATA%/keshin2d_work/_tools/realesrgan-ncnn-vulkan`.
   When a required tool cannot be installed, write UTF-8
   `prerequisite-error.json` containing a `tool` name and a short
   `message` explaining how the user can resolve the failed check.
   Finish the job at that point.
2. Start with `partsgen/chars/_template`. Use `pipeline.py draw` for
   the character-specific art, `upscale`, `place`, and `face` for
   registration. Keep the face angle, framing and gaze of the source as
   the neutral pose. Match the canvas instructions in every part prompt
   to the chosen base, including square original illustrations. Preserve
   distinctive accessories as separately anchored parts. Compare the neutral, hairless and hair designs against the
   source with `fidelity`. For this unattended job choose the closest
   design and retain the review sheets.
3. Complete stage 5c, including both eye sheets and both mouth sheets.
   Measure the source landmarks for this character and run `keyshape.py`.
   Export with `pipeline.py model`. Run the upstream audit, inspect the
   rendered neutral, intermediate blink, fully closed eyes, all vowels,
   smile and head turns. Repair the inputs and re-export until the
   features stay attached and the artwork retains its identity.
   For dark neck shadows sample the skin before setting `tone_gmin`.
   If clothing is misclassified as skin, measure `neck_polygon` around
   the neck in the 3× art. For an outer lash crossing the face silhouette,
   compare the keyshape eye extraction using `--dark-static --frame-outline`.
   If the rendered white of the eye has a flat edge, inspect the measured
   upper and lower curves. Try `--sclera-contour` on the painted eye sheet
   and compare the result at intermediate openings with the source.
4. Copy the exported `model.json` and `parts/` to `output/keshin2d/`.
   The primary desktop and Link appearance uses this model. For color
   device compatibility render six transparent, identically framed PNG
   poses at 768 × 768 named `output/eyes-{open,closed}-mouth-{closed,half,open}.png`.
   Include hair and accessories in each render. Produce the four registered
   RLCD line-art files on identical opaque white 4:3 canvases (at least
   400 × 300). Use `rlcd42-portrait.png`, `rlcd42-portrait-blink.png`,
   `rlcd42-portrait-mouth-half.png`, and `rlcd42-portrait-mouth-open.png`.
   Preserve pose, registration and line weight, changing only eyelids or lips.
5. Write UTF-8 `output/character.json` using schemaVersion 1, name,
   personality, director, and petPhrases. Honor supplied values. Infer
   unspecified personality from the fictional design. Return the model
   location and a short summary of the visual checks.
