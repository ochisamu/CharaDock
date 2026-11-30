---
name: build-windows-binaries
description: Build and verify CharaDock Windows NSIS, portable and MSIX packages from WSL. Use for Windows builds, full CharaDock releases, Microsoft Store listings, submissions and publication checks.
---

# Build Windows Binaries

Build through Windows Node, not WSL electron-builder. The WSL path fails at NSIS signing with `wine ENOENT`; invoking Windows Node directly on a UNC project also pollutes `npm list` output. The bundled batch file uses `pushd` to map the UNC repository to a temporary Windows drive before running electron-builder.

## Fast Windows development launch

Do not package an installer for routine UI, audio, WebGPU, or transparent-window checks. From WSL, run `npm run desktop:win:dev`. It incrementally mirrors source files into `%LOCALAPPDATA%\CharaDockDev\source`, installs Windows dependencies only on the first launch or after `package.json`/`package-lock.json` changes, and starts the Windows Electron runtime directly. Linux `node_modules` is never modified.

The default command uses the persistent isolated profile at `%LOCALAPPDATA%\CharaDockDev\profile`. Use `npm run desktop:win:dev:profile` only when a test explicitly requires the installed CharaDock settings and downloaded models. Close installed and portable CharaDock instances first; the shared profile participates in Electron's single-instance lock and development code may migrate its settings.

## Workflow

1. Run `npm test` in WSL and stop on failures.
   Use the patched Node version in `.node-version` (`nvm install && nvm use` when using nvm). The build rejects Node versions affected by CVE-2026-111497. If the Windows system Node is older, set `CHARADOCK_NODE` to a verified patched `node.exe` before invoking the batch file; the same security check runs on Windows.
2. Resolve this skill's batch file with `wslpath -w` and invoke it from a Windows-backed working directory:

   ```bash
   skill_script_win=$(wslpath -w "$PWD/.agents/skills/build-windows-binaries/scripts/build-windows.cmd")
   (cd /mnt/c && cmd.exe /d /c "$skill_script_win")
   ```

   The batch file also fetches the matching `sherpa-onnx-win-x64` tarball with `npm pack` when WSL's shared `node_modules` contains only the Linux native addon, then extracts only that package. Do not use `npm install` from Windows against the mapped WSL repository: it can prune Linux dependencies and unrelated workspace files.

   For a Microsoft Store submission package, pass `store` to the same script:

   ```bash
   skill_script_win=$(wslpath -w "$PWD/.agents/skills/build-windows-binaries/scripts/build-windows.cmd")
   (cd /mnt/c && cmd.exe /d /c "$skill_script_win" store)
   ```

   This creates `dist/store/CharaDock-<version>-store-x64-unsigned.msix`. The Store signs submitted packages, so the local artifact intentionally remains unsigned. Before delivery, inspect `AppxManifest.xml` and require the Partner Center identity values configured in `package.json#build.appx`; the desktop `appId` is not the Store package identity.

3. For NSIS and portable builds, require both fresh artifacts:
   - `dist/CharaDock Setup <version>.exe`
   - `dist/CharaDock <version>.exe`

   Reject either file if it is missing or smaller than 100 MB. A failed WSL NSIS run can leave a small, invalid installer stub.
4. Verify the packaged files needed by the change are present in `dist/win-unpacked/resources/app.asar`. For TTS changes, explicitly verify the relevant worker/client files.
   Also require `dist/win-unpacked/resources/app.asar.unpacked/node_modules/sherpa-onnx-win-x64/sherpa-onnx.node`; a Windows package containing only `sherpa-onnx-linux-*` will fail during startup.
5. Smoke-test from an explicit temporary directory under Windows `%TEMP%` and pass a separate `--charadock-user-data "C:\absolute\temporary\profile"` (the application's explicit profile override). Verify the process command line and profile log location before treating the run as isolated. In PowerShell, construct each complete quoted argument before passing it to `Start-Process`; unparenthesized concatenation inside an argument array can introduce spaces into a path. Do not execute `dist/win-unpacked/*.exe` directly from the WSL filesystem; Windows interop may return `Permission denied`. Copy `dist/win-unpacked` into the temporary Windows directory first. A fresh full `--smoke-test` profile can use `codexAuthMode: "codex"` to test model discovery without requiring a new ChatGPT sign-in; never borrow the user's profile just to satisfy a UI assertion.
6. Compute SHA-256 hashes. If the user supplied an output folder, copy the requested artifacts there and re-hash the delivered copies.
7. Remove only the exact temporary smoke directory after validation. Preserve unrelated build output and user files.

## Microsoft Store releases

Include the Microsoft Store alongside GitHub in a full CharaDock release. For a build-only request, deliver the requested artifacts locally. The following steps apply to an update of the existing packaged Windows product.

1. Build the Store target above. Compare the MSIX manifest's four-part version to `package.json#storePackageVersion` and the release version, check that it advances the published version, and verify the x64 identity and publisher. Compare the packaged `resources/app.asar` and required unpacked Windows native modules with the tested build. Copy just the verified MSIX to a Windows-local upload directory and compare its SHA-256 with the original.
2. Use the configured Windows Store CLI. Set `$productId = '9NXD2K8FXV3V'`, then run `msstore apps get $productId` and `msstore submission status $productId` to identify CharaDock and any active submission. If authentication needs renewing, use `msstore reconfigure` interactively with the Partner Center Entra application's client ID, secret value and developer role. The Seller ID is the numeric 販売者 ID in Partner Center → Account settings → Legal info. Keep credentials out of release files and logs.
3. For an authorized Store upload, run `msstore publish "$projectDir" --appId $productId --inputDirectory "$uploadDir" --noCommit` from Windows, with the Electron project root and the single-package directory from step 1. Check `msstore publish --help` for the installed version's input option. This creates a remote draft and can replace an existing one. If resuming, inspect the pending draft and its package first. Reuse a matching upload; resolve unrelated pending edits before replacing a draft. If a transfer times out, inspect the remote package before retrying. Preserve pricing and rollout settings.
4. After upload, save the complete JSON from `msstore submission get $productId` to a local UTF-8 file outside the repository. Edit the returned Japanese and English listing keys in a copy. Lead with what users can do, give a concrete example, and align the short description, full description, feature bullets and release notes with the shipped version. State relevant account, model or hardware requirements. Preserve package references, images, other languages and unrelated settings. Send the full updated JSON with `msstore submission updateMetadata $productId --payload "$editedJson"`. Fetch the draft again and compare the target package and both listings with the intended changes.
5. When the release request includes Store publication, submit the verified draft once with `msstore submission publish $productId`. Use `msstore submission status $productId` or `msstore submission poll $productId` to follow the same submission. Report its ID, package version and observed state. On certification failure, read the reported reason before retrying. Verify publication and the updated public listing before announcing Store availability. [CharaDock on Microsoft Store](https://apps.microsoft.com/detail/9nxd2k8fxv3v) · [Microsoft Store CLI commands for MSIX](https://learn.microsoft.com/en-us/windows/apps/publish/msstore-dev-cli/commands)

## Failure handling

- On `wine ENOENT`, do not install Wine and do not retry the WSL build. Use the batch file.
- On `No JSON content found in output`, the build ran against an unmapped UNC path. Use the batch file so `pushd` assigns a drive letter.
- If only the installer is tiny, rebuild both targets; do not deliver the stub alongside an older portable executable.
- If Windows Node is missing, report that `node.exe` is required instead of silently falling back to Wine.
