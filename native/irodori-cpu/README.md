# Windows x64 Irodori CPU worker

CharaDock bundles the [Windows fork of irodori-cpu](https://github.com/ochisamu/irodori-cpu). The fork's [Windows workflow](https://github.com/ochisamu/irodori-cpu/actions/workflows/windows.yml) cross-compiles the offline worker with LLVM-MinGW, tests the ZIP on Windows and publishes it for tags named `windows-v<upstream version>-<revision>`.

## CharaDock builds

The Electron Builder hook for Windows packages, the Windows development launcher and the Windows desktop npm commands prepare the worker automatically. To prefetch for an offline build, run `npm run prepare:irodori-cpu` after `npm ci`. Files in this directory are reusable when all three SHA-256 hashes match [the release pin](../../desktop/lib/irodori-cpu-release.json). No user download is required for the worker. The v5 models and voice recordings are shared with speech.cpp.

Select **声とマイク → 声の詳細とモデル管理**, the local Irodori provider, a v5 model and **実行エンジン → irodori-cpu**. This applies to v5 models across characters. v4.1 continues to use speech.cpp.

## Updating the fork

1. Merge the desired upstream version into the fork, review changes and wait for the Windows workflow to pass on main. Run the worker against CharaDock's v5 reference and voice design cases.
2. Push a new Windows tag. Never move a published tag. Verify the release ZIP and its contents against an independent build from the tag using `windows/build.sh`.
3. Update the version, revision and SHA-256 values in the release pin and the attribution in [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md). Only the ZIP's three named files are installed. Keep the executable out of Git.
4. Run `npm run prepare:irodori-cpu`, `npm test` and test the Windows package on Windows. Check the version handshake, preview, cancellation and switching back to speech.cpp.
