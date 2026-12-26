# Third-Party Notices

PuruPuru PNGTuber vendors the MediaPipe face-tracking runtime assets used by the optional camera tracking feature so the app does not need to execute JavaScript from external CDNs at runtime.

## Vendored libraries and model assets

### PuruPuru PNGTuber

- Project: PuruPuru PNGTuber
- Author: masa / rotejin
- Source: https://github.com/rotejin/PuruPuruPNGTuber
- License: Apache License 2.0

CharaDock is an unofficial modified work. The upstream demo character
images and favicon are intentionally excluded from the packaged desktop binary.
Any upstream samples retained in the source tree for browser-editor compatibility
remain governed by their separate asset terms in ASSET_LICENSE.md.

### AIニケちゃん / AI Nike-chan

- Character: AIニケちゃん / AI Nike-chan
- Credit: tegnike
- Creator link: https://x.com/tegnike
- Official site: https://nikechan.com/
- Terms: included as a bundled CharaDock character with permission; not licensed under Apache License 2.0

The desktop and RLCD eye and mouth variants under `assets/nike-avatar` are included with
permission for use as part of CharaDock. This permission does not grant a
standalone extraction, redistribution, resale, model-training, or reuse
license. See `assets/nike-avatar/ASSET_NOTICE.md` and
`DISTRIBUTION_ASSET_LICENSE.md`.

### Electron

- Project: Electron
- Copyright: Electron contributors; GitHub Inc.
- Source: https://github.com/electron/electron
- License: MIT License

The packaged Electron runtime also supplies `LICENSE.electron.txt` and
`LICENSES.chromium.html` alongside the executable.

### Steinberg VST 3 SDK (Beatrice 2 host helper)

- Project: VST 3 Plug-in SDK
- Copyright: Steinberg Media Technologies GmbH
- Source: https://github.com/steinbergmedia/vst3sdk
- License: MIT License

CharaDock's optional Beatrice 2 integration includes a small, independently
built VST3 host helper linked against the SDK's MIT-licensed hosting sources.
The Beatrice VST3 plug-in and voice models are not redistributed by CharaDock.
Users select their separately obtained Beatrice folder at runtime and remain
responsible for the model's terms. In particular, the sample JVS model included
with Beatrice 2.0.0-rc.2 prohibits unauthorized commercial use.

MIT License — Copyright (c) 2025, Steinberg Media Technologies GmbH

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

### Lucide Icons

- Project: Lucide
- Copyright: Lucide Contributors
- Source: https://github.com/lucide-icons/lucide
- License: ISC License

The `chip.svg` and `device-link.svg` icons are original CharaDock artwork under
the project's Apache-2.0 license, not Lucide assets.

The original `companion.svg` interface icon is licensed under Apache-2.0.

Selected SVG interface icons are vendored under `assets/ui/icons/` and retain a
license marker in each file. Permission to use, copy, modify, and/or distribute
this software for any purpose with or without fee is hereby granted, provided
that the above copyright notice and this permission notice appear in all copies.
THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.

### Noto Sans JP

- Project: Noto CJK / Noto Sans JP
- Copyright: 2014-2021 Adobe; Google and the Noto Project Authors
- Source: https://github.com/notofonts/noto-cjk
- Source commit: `f8d157532fbfaeda587e826d4cd5b21a49186f7c`
- Bundled file: `assets/fonts/NotoSansJP-VF.ttf`
- SHA-256: `f4b373b226668ee33a6e54b02823dcd2d1209f17159f777421ae8c2275160369`
- License: SIL Open Font License 1.1

The variable Japanese subset is bundled so every CharaDock window can render
Japanese text consistently without downloading a web font at runtime. The
complete license is retained at `assets/fonts/LICENSE-NotoSansJP.txt`.

### pngjs

- Project: pngjs
- Copyright: Luke Page, Kuba Niegowski, and contributors
- Source: https://github.com/pngjs/pngjs
- License: MIT License

The MIT permission notices for Electron and pngjs are retained with the
corresponding installed packages and packaged runtime license files.

### node-qrcode

- Project: node-qrcode
- Copyright: Ryan Day and contributors
- Source: https://github.com/soldair/node-qrcode
- Runtime package: `qrcode` 1.5.4
- License: MIT License

The package generates CharaDock Link pairing QR codes locally. Pairing tokens
are not sent to an external QR-code service. The MIT license is retained with
the installed package and packaged runtime license files.

### highlight.js

- Project: highlight.js
- Copyright: Ivan Sagalaev and contributors
- Source: https://github.com/highlightjs/highlight.js
- Vendored browser runtime: 11.11.1
- License: BSD 3-Clause License

The local browser build and GitHub Dark Dimmed theme are used only to highlight
text and source-code artifact previews. CharaDock does not load highlighting
scripts from a CDN. The complete BSD 3-Clause license is retained at
`vendor/highlightjs/11.11.1/LICENSE`.

### markdown-it

- Project: markdown-it
- Copyright: Vitaly Puzrin, Alex Kocharin, and contributors
- Source: https://github.com/markdown-it/markdown-it
- Vendored browser runtime: 14.3.0
- License: MIT License

The local browser build renders Markdown artifacts without enabling embedded
HTML. The complete MIT license is retained at
`vendor/markdown-it/14.3.0/LICENSE`.

### DOMPurify

- Project: DOMPurify
- Copyright: Mario Heiderich and contributors
- Source: https://github.com/cure53/DOMPurify
- Vendored browser runtime: 3.4.13
- License used by CharaDock: Apache License 2.0

The local browser build sanitizes rendered Markdown before it enters the
document. CharaDock uses the Apache-2.0 option offered by the project. The
complete license is retained at `vendor/dompurify/3.4.13/LICENSE`.

### CMU Pronouncing Dictionary

- Project: CMU Pronouncing Dictionary (CMUdict)
- Provider: Carnegie Mellon University
- Source: https://github.com/cmusphinx/cmudict
- Runtime package: `cmu-pronouncing-dictionary` 3.0.0
- Package copyright: Zeke Sikelianos and contributors
- Package license: ISC License
- Dictionary terms: public domain; use is unrestricted

CMUdict supplies ARPABET pronunciations for the local English-to-Katakana
fallback used only at the text-to-speech boundary. The original displayed text
is not replaced. The ISC permission and warranty notice is retained with the
installed package.

### BudouX

- Project: BudouX
- Copyright: Google LLC
- Source: https://github.com/google/budoux
- Runtime package: `budoux` 0.7.0
- License: Apache License 2.0

The Japanese phrase segmenter is used locally to choose natural text-to-speech
chunk boundaries. Its model and parser remain inside the packaged application;
no response text is sent to an additional service.

### piper-plus (optional external runtime)

- Project: piper-plus
- Author: ayutaz and contributors
- Source: https://github.com/ayutaz/piper-plus
- License: MIT License

piper-plus's MIT-licensed multilingual WebAssembly G2P runtime is bundled for
Japanese phonemization (`piper-plus` npm 0.8.0). The native piper-plus executable and voice models are
not bundled. On Windows, the user may choose to download the pinned official
v2.0.0 `piper-plus-rs-cli-win-x64.zip` runtime (Rust CLI 0.5.2) and Tsukuyomi-chan FP16 model from their original
distribution servers. Each file is verified against a fixed SHA-256 digest and
stored in the app user-data directory. A separately obtained compatible runtime
and voice model can still be selected manually.

The optional sample voice is based on the Tsukuyomi-chan Corpus. Its required
credit and use restrictions are shown prominently in the model download UI:

> 本ソフトウェアの音声合成には、フリー素材キャラクター「つくよみちゃん」（© Rei Yumesaki）が無料公開している音声データを使用しています。
>
> ■つくよみちゃんコーパス（CV.夢前黎）
> https://tyc.rei-yumesaki.net/material/corpus/

The corpus terms prohibit using this voice for attacks or criticism of people,
calls to support or oppose political positions, religions, or ideologies,
publication of strong content without appropriate zoning, or publication that
permits the generated audio to be reused as material. The complete current
terms at the URL above control.

### Kokoro 82M (optional model)

- Project: Kokoro
- Author: hexgrad and contributors
- Source: https://github.com/hexgrad/kokoro
- Model: https://huggingface.co/hexgrad/Kokoro-82M
- License: Apache License 2.0

Kokoro model and Japanese voice files are not bundled. The user may download
the pinned q8 ONNX WebGPU/CPU files and five Japanese voice style files from
the original model repository. Every file is verified against a fixed SHA-256
digest and stored in the app user-data directory. Inference and Japanese G2P
then run locally.

### sherpa-onnx

- Project: sherpa-onnx
- Copyright: sherpa-onnx contributors / k2-fsa
- Source: https://github.com/k2-fsa/sherpa-onnx
- Runtime package: `sherpa-onnx-node`
- License: Apache License 2.0

The native runtime is packaged with the desktop app. Speech-recognition models
(Japanese ReazonSpeech Zipformer, Japanese NeMo Parakeet CTC, SenseVoice, and
multilingual Whisper base/tiny) are not bundled. The model selected by the user
is downloaded on demand from the official sherpa-onnx GitHub releases, verified
against its pinned SHA-256 digest, and stored in the app user-data directory.

The Silero VAD ONNX model used for neural voice activity detection is also not
bundled. It is downloaded on first use from the official sherpa-onnx release,
verified against a pinned SHA-256 digest, and stored beside the ASR models.

Supertonic 3 model files are not bundled. The user may download the official
sherpa-onnx int8 archive on demand; it is verified against a pinned SHA-256
digest and stored in the app user-data directory. The model archive includes
the Supertonic 3 MIT license and copyright notice (Copyright (c) 2025 Supertone
Inc.).

### Irodori TTS WebGPU runtime

- Project: irodori-tts-webgpu
- Copyright: 2026 NOGUCHI Shoji
- Source: https://github.com/ngc-shj/irodori-tts-webgpu
- License: MIT License

CharaDock includes modified, environment-specific WebGPU inference cores for
Irodori-TTS 500M-v3 and Irodori-TTS v4 Small.
The MIT copyright and permission notice are retained in the vendored source.
Irodori model files are not bundled. Users may download the pinned v4 Small
FP16 ONNX conversion from
https://github.com/ochisamu/irodori-tts-v4-webgpu-models through the app; every
asset is verified against its fixed byte size and SHA-256 digest before it is
installed. The app also retains the pinned Irodori-TTS 500M-v3 FP16 ONNX set
from https://huggingface.co/noguchis/irodori-tts-onnx for compatibility with
existing CharaDock voices. Its runtime is derived from
https://github.com/ngc-shj/irodori-tts-webgpu. A compatible local conversion
folder can also be selected manually for either generation.
Two reference WAV files are bundled as described below, and users may also
select a consented reference WAV from local storage.
Inference stays on the device. The v4 model is based on
Aratako/Irodori-TTS-v4-Small, Aratako/Semantic-DACVAE-Japanese-32dim, and
sbintuitions/modernbert-ja-310m. Their license notices must remain with any
distributed model artifacts. Voice cloning or impersonation without explicit
consent, deepfakes, and misleading speech are prohibited by the ethical-use
notice carried from the model card.

### Chibi TTS and Chibi ASR

CharaDock includes [chibi-runtime 0.4.0](https://www.npmjs.com/package/chibi-runtime/v/0.4.0)
from simulacra-inc and the unmodified INT4 models and English reading dictionary
listed below, under the Apache License 2.0 (see LICENSE).

- [chibi-tts](https://huggingface.co/simulacra-inc/chibi-tts/tree/f1d97065f3bd87586e2af41aef24e9acc8569c95), Mio and Yamato. The project credits tiny-voca by Muhammed Nazeem (n4ze3m).
- [chibi-yomi and words.tsv](https://huggingface.co/simulacra-inc/chibi-yomi/tree/d76d99c3c193db5bdd3086cb1723e80fb70749fd).

The unmodified [Chibi ASR INT8 model](https://huggingface.co/simulacra-inc/chibi-asr/tree/bee9f64dd4298ae1edae0ddcab22ff058512387f) from simulacra-inc is bundled under the Apache License 2.0 (see LICENSE).

The optional experimental Kohaku model is local to the test profile. It uses
Irodori-generated audio based on the Kohaku material credited below.

### Bundled Irodori reference voices

`assets/reference-voices/hiro.wav` is a recording of ochisamu and is bundled
with the speaker and rights holder's permission.

`assets/reference-voices/kohaku.wav` is derived from `rusuden_02`, a voice
material from あみたろの声素材工房.

- Credit: あみたろの声素材工房（https://amitaro.net/）
- Terms: https://amitaro.net/voice/voice_rule/

These files are included only as application reference voices and are not a
standalone voice-material pack. `kohaku.wav` remains subject to the current
upstream terms, including the restrictions on standalone redistribution,
prohibited content, impersonation, fraud, and misleading use. If this summary
and the upstream terms differ, the current upstream terms control.

### ONNX Runtime Web

- Project: ONNX Runtime
- Provider: Microsoft
- Source: https://github.com/microsoft/onnxruntime
- Runtime package: `onnxruntime-web` 1.27.0
- License: MIT License

### Style-Bert-VITS2 JP-Extra local runtime

- Project: sbv2-web
- Author: hdae and contributors
- Source: https://github.com/hdae/sbv2-web
- Runtime package: `@hdae/sbv2-web` 0.4.1
- License: MIT License

The optional local JP-Extra provider imports user-selected AIVMX models into
the app user-data directory and runs inference with ONNX Runtime Node. Native
WebGPU is preferred and CPU is available as a fallback. CharaDock does not
bundle or redistribute an AIVMX voice model; each model remains subject to the
license shown by its creator.

Japanese text analysis uses `@hdae/yomi` 0.4.2 (MIT) and its pinned NAIST-JDIC
derived dictionary (`hdae/yomi-dict`, BSD 3-Clause). The quantized Japanese
DeBERTa assets are downloaded on first use from the revision pinned by
`@hdae/sbv2-web`, verified by the runtime, and cached locally. Those model
assets are a derivative of `ku-nlp/deberta-v2-large-japanese-char-wwm` and are
provided under CC BY-SA 4.0. They are not bundled in CharaDock.

The runtime also uses `@hdae/fetch-cache` 0.3.1 (MIT) and `onnxruntime-node`
1.27.0 (MIT). Package license files remain included in the packaged app.

### Tokenizers.js

- Project: Tokenizers.js
- Provider: Hugging Face
- Source: https://github.com/huggingface/tokenizers.js
- Runtime package: `@huggingface/tokenizers` 0.1.3
- License: Apache License 2.0

### MediaPipe Tasks Vision

- Project: MediaPipe Tasks Vision / Face Landmarker
- Provider: Google
- Version referenced by the app: `@mediapipe/tasks-vision@0.10.35`
- Runtime module path: `vendor/mediapipe/tasks-vision/0.10.35/vision_bundle.mjs`
- Runtime WASM path: `vendor/mediapipe/tasks-vision/0.10.35/wasm/`
- Face Landmarker model path: `vendor/mediapipe/face_landmarker/float16/face_landmarker.task`
- License: Apache License 2.0

MediaPipe assets are loaded from the local `vendor/` directory at runtime only when camera-based face tracking is used. If face tracking is not used, the core PNG avatar rendering can still run without loading MediaPipe.

Vendored MediaPipe file checksums are recorded in `vendor/mediapipe/SHASUMS256.txt`. See `docs/vendor-update.md` for verification and update notes.

## Browser and platform APIs

The app uses standard browser APIs including Canvas 2D, WebGL, MediaDevices, Web Audio, FileReader, localStorage, EventSource, and fetch.

## jose

CharaDock uses [jose](https://github.com/panva/jose) 6.2.12 to validate Sign in with ChatGPT identity tokens against the issuer's public keys. Copyright (c) Filip Skokan. MIT licensed; the package's complete `LICENSE.md` is included with the dependency in distributed builds.

## Mesh Avatar Studio runtime

The engine, rig validation and lighting code under `vendor/mesh-avatar-studio` comes from [Mesh Avatar Studio](https://github.com/shinshin86/mesh-avatar-studio), revision `3e8f4e972aa9c1824773a5aca090651db0c8870a`. Copyright (c) 2026 Yuki Shindo. Licensed under MIT; the complete license and modification details are included in that directory. Sample character images are not included.

## Irodori CPU for Windows x64

CharaDock includes the [Windows x64 fork](https://github.com/ochisamu/irodori-cpu/releases/tag/windows-v0.2.1-1) of [irodori-cpu v0.2.1](https://github.com/nyosegawa/irodori-cpu/tree/v0.2.1), copyright 2026 Sakasegawa, under the [Apache License 2.0](https://github.com/ochisamu/irodori-cpu/blob/windows-v0.2.1-1/LICENSE). It adds a Windows worker with Unicode paths, read-only GGUF mapping and in-memory WAV voice encoding. The worker, license and [runtime notices](https://github.com/ochisamu/irodori-cpu/blob/windows-v0.2.1-1/windows/NOTICE.txt) ship in `resources/bin/irodori-cpu`. It uses the optional v5 models listed below.

## Optional speech.cpp voice engine

CharaDock downloads the official, unmodified speech.cpp **v0.12.0** Windows x64 Vulkan runtime from [nyosegawa/speech.cpp](https://github.com/nyosegawa/speech.cpp/releases/tag/v0.12.0). The archive and the Irodori Small / Small MF GGUF weights are version pinned and SHA-256 verified. Executables, model weights, and user reference audio are stored in the selected application profile, outside this source repository.

- speech.cpp: MIT, Copyright (c) 2026 Sakasegawa. Full license: [speech-cpp-MIT.txt](vendor/speech-cpp-licenses/speech-cpp-MIT.txt).
- ggml, pinned upstream submodule `79b50d239d0b88852814c873db0d85d43ed66d9b`: MIT. Full license: [ggml-MIT.txt](vendor/speech-cpp-licenses/ggml-MIT.txt).
- cpp-httplib: MIT. Full license: [cpp-httplib-MIT.txt](vendor/speech-cpp-licenses/cpp-httplib-MIT.txt).
- miniaudio: upstream MIT / public-domain license text: [miniaudio.txt](vendor/speech-cpp-licenses/miniaudio.txt).

These notices are packaged with CharaDock and copied beside the downloaded runtime. The model's original license files and conversion model card are downloaded beside its GGUF under `licenses/model/`. [Aratako/Irodori-TTS-v4.1-Small-MF](https://huggingface.co/Aratako/Irodori-TTS-v4.1-Small-MF) is MIT licensed; the conversion also supplies an Apache-2.0 license. Reference audio must be owned or permitted by the speaker. Follow the model card's restrictions against impersonation without explicit consent and deceptive use.

The optional standard Small GGUF is distributed by [sakasegawa/Irodori-TTS-v4.1-Small-GGUF](https://huggingface.co/sakasegawa/Irodori-TTS-v4.1-Small-GGUF), pinned to revision `3ebbd5ad88a3847c52f9e158d9dbe35178de5b98`. Its model card and MIT / Apache-2.0 license files are downloaded and verified with the model. It uses the same unmodified speech.cpp runtime and runtime notices.
The v5 Small selection downloads the [v0.15.0 Windows Vulkan runtime](https://github.com/nyosegawa/speech.cpp/releases/tag/v0.15.0) and the [v5 Small Q8_0 model and notices](https://huggingface.co/sakasegawa/Irodori-TTS-v5-Small-GGUF/tree/2ee8d8a2446038ea34ef09d55f5c0ad51251af33). This runtime uses ggml revision `2e0321200c448d94b3528ff69e432125967a8430`.

The v5 Small MF selection downloads the unmodified [speech.cpp v0.16.0 Windows Vulkan runtime](https://github.com/nyosegawa/speech.cpp/releases/tag/v0.16.0) and [v5 Small MF Q8_0 model, model card and licenses](https://huggingface.co/sakasegawa/Irodori-TTS-v5-Small-MF-GGUF/tree/6b7f6db8ff613a2c176af66abca74abef3164246). The installer verifies each download against its pinned SHA-256 digest.

The optional v5 Small PDD downloads use [speech.cpp v0.19.0 for Windows x64 Vulkan](https://github.com/nyosegawa/speech.cpp/releases/tag/v0.19.0) and the Q8_0 GGUF files for [DeNA PDD 4step](https://huggingface.co/sakasegawa/Irodori-TTS-v5-Small-PDD-4step-GGUF/tree/555e378bc9b97d75ea17888bfc2c03dcd256d479) and [DeNA PDD 2step](https://huggingface.co/sakasegawa/Irodori-TTS-v5-Small-PDD-2step-GGUF/tree/e74afc94f947742e59ffbbcd85f5ce6c851b72a5). Each includes the original and two distilled 48 kHz decoders. The installer checks SHA-256 digests for the runtime archive, GGUF, model card, and MIT and Apache-2.0 licenses.

## Optional local voice engines

CharaDock can download [AivisSpeech Engine 1.3.1](https://github.com/Aivis-Project/AivisSpeech-Engine/releases/tag/1.3.1) on first use. The engine keeps its upstream resources and notices. Imported AIVMX voices retain their individual terms.

Microphone processing can use [Inworld SAVA](https://huggingface.co/inworld/sava). Its official Python distribution runs locally in an optional environment provisioned by [uv](https://github.com/astral-sh/uv).

## LivLiv Player

Copyright 2026 LivLiv. Apache License 2.0. This product includes software developed by LivLiv (https://livliv.ai). Pinned source and a local manual-frame patch are in `vendor/livliv-player`; see its LICENSE, NOTICE and UPSTREAM.md. No LivLiv featured characters or hosted generator are bundled. The Kohaku model is locally derived from existing CharaDock artwork and retains the project character terms.

## Local VRM renderer

The optional local VRM renderer bundles [Three.js](https://github.com/mrdoob/three.js) 0.180.0 (Copyright Three.js authors) and [@pixiv/three-vrm](https://github.com/pixiv/three-vrm) 3.5.5 (Copyright pixiv Inc.), including its MIT-licensed companion packages. Complete notices and exact versions are retained in [vrm-licenses](vendor/livliv-player/vrm-licenses/README.md) and distributed with `vendor/livliv-player/vrm.js`. It loads only when a VRM appearance is selected. User-imported VRM files and their embedded author/usage metadata remain in the application profile and are not bundled with CharaDock.

## Keshin2D

Avatar Studio includes the upstream Keshin2D authoring guides, partsgen tools, templates and preview code in `desktop/avatar-studio/keshin-workflow.zip`. The archive includes the MIT license. CharaDock uses ephemeral Codex image jobs, recovers an image from its own job log, and adds optional skin, neck and eyelash extraction settings for original illustrations. The Real-ESRGAN executable and its models are installed separately.

The WebGL2 avatar renderer and key-shape code in `vendor/keshin2d` come from [Keshin2D](https://github.com/rotejin/Keshin2D), copyright © 2026 ろてじん. Its MIT license is included in `vendor/keshin2d/LICENSE`. CharaDock adapted the renderer for model selection, animation inputs and playback. The playback vowel estimator in `speech.js` uses the LPC and formant calculations from Keshin2D’s `js/lipsync.js`. The sandboxed mascot preload embeds the same estimator.

The iris bounce and shimmer calculations in `vendor/keshin2d/player.js` derive from PuruPuru PNGTuber, copyright 2026 masa, under the Apache License 2.0, as documented in [Keshin2D’s third-party notices](https://github.com/rotejin/Keshin2D/blob/main/THIRD_PARTY_NOTICES.md). See the bundled `LICENSE` and `NOTICE`.

The original and cartoon Kohaku illustrations and their image layers are covered by `DISTRIBUTION_ASSET_LICENSE.md`.

## web-push

CharaDock Link uses [web-push](https://github.com/web-push-libs/web-push) for optional browser notifications. Copyright 2015 Marco Castelluccio. The package includes its [Mozilla Public License 2.0 notice](https://www.mozilla.org/MPL/2.0/).

## agent-browser

The optional browser backend uses the agent-browser 0.45.0 native CLI from Vercel Labs, distributed under the Apache License 2.0. The application includes the platform-specific CLI. Enabling the backend downloads Chrome for Testing separately. [Upstream project and license](https://github.com/vercel-labs/agent-browser/tree/v0.45.0).

## agent-desktop

CharaDock includes the agent-desktop 1.3.1 native CLI from Vercel Labs, distributed under the Apache License 2.0. [Upstream project](https://github.com/vercel-labs/agent-desktop).

## Optional MaAI VAP v3 turn taking

The Windows turn-taking option downloads [speech.cpp v0.20.1](https://github.com/nyosegawa/speech.cpp/releases/tag/v0.20.1) (MIT) and the [Medium MC Kyoto Japanese GGUF](https://huggingface.co/sakasegawa/vap_jp_kyoto-GGUF/tree/41fb7b468da7f0ed620099790bd1a5b60b08e4bb) converted by Sakasegawa.
The checkpoint is from the [MaAI Development Team](https://huggingface.co/maai-kyoto/vap_jp_kyoto) (Copyright 2025, MIT).
The continuous encoder from [Kyutai Mimi](https://huggingface.co/kyutai/mimi) is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
The upstream conversion extracts the encoder, omits the quantizers and decoder, and converts it to GGUF. CharaDock uses the converted file unchanged.
The download includes the model card, LICENSE-MaAI, LICENSE-Mimi, and runtime notices. The weights are outside the source repository.
