# PuruPuru Desktop Mascot

The Electron desktop app reuses the existing PuruPuru canvas renderer in a
transparent, frameless, always-on-top window. A separate control window handles
character selection, chat, microphone lip sync, speech input, expressions, and
desktop behavior.

## Start

```bash
npm install
npm run desktop
```

起動時は透明なキャラクターだけが表示されます。右下の `✦` へマウスを重ねるかクリックすると小さな会話欄が開き、離れると自動で収納されます。返答は顔へテールを向けた短いバブルへストリーミング表示されます。キャラクターへマウスを重ねている間は視線がカーソルを追い、離れると呼吸・揺れ・視線移動の待機モーションへ戻ります。顔付近をクリックするとキャラごとの短い反応が表示され、読み上げが有効なら選択中の音声でも再生されます。

小さな会話欄の「＋作業」を押すと、現在の作業先が表示されます。作業先を押すと別のフォルダーを選択でき、「×」で会話に戻ります。設定画面の「会話」でも、入力欄で作業先を選べます。「会話から引用」で選んだ発言を下書きに追加できます。作業先を選ぶとCodexがそのフォルダーで作業できるようになります。PC・ブラウザーとコマンド操作の許可は「作業と権限」で管理します。

キャラクター画面では、画像から想定した初期性格・話し方をキャラごとに編集できます。名前、性格、吹き出し位置は保存され、Chat/Workへ反映されます。追加キャラ3人には通常差分に加え、嬉しい・驚き・やさしく心配する表情PNGを収録しています。

「Codexのログイン」を選択した場合、キャラクター画面の「一枚絵からキャラクターを追加」からPNG・JPEG・WebPを選べます。同梱の `$build-purupuru-avatar` Skillを隔離されたworkspace-writeジョブで実行し、標準の目2段階×口3段階、前髪レイヤー、推定した性格・話し方・触れ合い文を検証してからライブラリへ追加します。この機能はログインと画像生成対応モデルが必要です。

Global shortcuts:

- `Ctrl+Shift+Enter`: open the compact character chat
- `Ctrl+Shift+M`: open settings and chat
- `Ctrl+Shift+L`: toggle click-through
- `Ctrl+Shift+H`: show or hide the character

## Chat / Work authentication

### Codex app-server

Use the Codex account on this computer. The app launches the locally
installed `codex app-server --stdio`, performs the required JSON-RPC
initialization, and creates an ephemeral read-only conversation. It uses the
existing Codex login. Set `CODEX_CLI_PATH` if `codex` is not on `PATH`.
On Windows, the app also detects the Microsoft Store Codex installation. Its
protected CLI binary is copied into this app's user-data cache before launch so
that Windows permits app-server child-process execution.

初回起動時は、Codexにログイン済みなら **会話を始める** を押して入力できます。キャラクターや最初の作業は任意で選べます。

未ログインの場合は設定の **アプリ → ログインとAI** で **Codexでログイン** を押します。app-serverの
managed ChatGPT OAuthを開始し、既定ブラウザでログインした後、画面が
`Codexにログイン済み` へ自動更新されます。認証トークンの保存・更新はCodex側が
担当し、このアプリはトークンを受け取りません。
Codex設定では、app-serverから取得したプルダウンを使い、会話と作業それぞれに
モデルと推論の深さを指定できます。Codex既定を選ぶとCodex側の既定値を使い、
深い推論ほど応答に時間がかかる場合があります。

## Remote audio on variable networks

CharaDock Linkの音声は、通常TTSの次の音声を再生中に先読みし、PCMとLive変換音声は約300msをためてから再生します。途切れが起きた場合は再開時のバッファを最大1秒まで増やします。対応ブラウザーではWebRTC受信バッファも回線の揺らぎに合わせて調整し、一時的な切断は8秒まで回復を待ちます。
スマートフォンのBeatrice 2は接続完了時のPC側設定を優先し、先に音声トラックが届いても変換の初期化を省略しません。AudioWorkletで音声を取り出し、VPNが遅い場合はPCM16の送信を最大1秒分にまとめます。順序を保ち、古い80ms音声を捨てて追いつく方式は使いません。長い圏外・帯域不足まで補えるものではなく、変換に失敗した場合は原音への切り替え理由を表示します。
通信エラー時は再接続を待ち、認証が拒否された場合だけ再ペアリングを案内します。`scripts/verify-remote-network-audio.cjs` はWindows Electronで `SOURCE PROFILE FRESH_OUTPUT` を渡し、コピーしたプロフィール・合成マイク・200msのHTTP遅延で実Live/Beatriceと通常TTSを検証します。元プロフィールは変更しません。

## Decision assist

設定の **アプリ → 判断アシスト → 判断サービス** で **JEV · TypeSafe** と
**OpenAI Decisions** を切り替えられます。有効化と各機能の設定は共通です。
Decisionsは **判断アシスト** 内の専用入力欄からOpenAI APIキーを管理します。保存済みのキーは引き継ぎ、会話と文字起こしには使用しません。キーを変更しても会話・Workはリセットしません。
JEVは専用のアプリAPIキーを使います。既存プロフィールの既定はJEVです。

対象はメディア操作、表情・身振り、通常TTSのハンズフリー呼びかけ判定です。
PC・設定チャット・Link・ATOM Echo・RLCDから同じ判断クライアントを使います。
切り替え中の古い判定は無効化し、接続失敗時に別サービスへ自動送信しません。

Decisionsは `POST https://api.openai.com/v1/decisions` / `gpt-6-luna` を使います。
LiveではCodexの音声接続を維持したまま、聞き取り途中の意味のある文と返答の文から表情・しぐさを更新します。判定は各発話で最大5回、途中の更新間隔は650ms以上に抑えます。音楽操作は確定したユーザー発話だけを使い、確定通知の重複やCodexのツール呼び出しが重なっても同じ操作を再実行しません。切断・セッション切り替え後の遅い判定は反映しません。
公開Live APIの `session.triggers` は現在のCodex Liveでは未対応のため、CharaDockが文字起こしから外部Decisions APIを呼び出します。口の動きとまばたきは従来どおり音声・アニメーション側が管理します。
既存の候補選択を `choice`、明示的な操作の確率判定を `predicate` に変換し、
候補別の確率へ既存のしきい値を適用します（`confidence` とは区別します）。
参照: [OpenAI Decisions guide](https://developers.openai.com/api/docs/guides/decisions)。

`npm run desktop:win:dev:profile` は通常版と共通の
`%APPDATA%\charadock` プロフィールを使います。APIキーを更新したら保存後に
判断アシストの接続テストを実行してください。

検証スクリプト:
- `scripts/decisions-ui-smoke.cjs`: 隔離プロフィール、合成キー・API応答で実Windows設定画面とIPCを検証。
- `scripts/verify-decisions-profile.cjs`: Windows Electronで指定プロフィールの暗号化キーを読み、実APIを検証。引数は `SOURCE PROFILE FRESH_OUTPUT`。元プロフィールは変更しません。
- `scripts/verify-live-decisions-profile.cjs`: プロフィールのコピーで実Codex Live・Decisionsと本番の文字起こし処理を検証します。音楽の実行先だけを記録用に差し替え、Windowsのプレイヤーは操作しません。`--activate` は通常プロフィールをDecisionsに切り替えて接続・設定保持を確認し、アプリを開いたままにします。

## Voice and animation

- **Chibi TTS** is the default for new profiles and speaks Japanese on the CPU.
  Saved voice settings and Live voices are preserved. In the character voice
  settings, choose Mio or Yamato and adjust speed (0.7–1.4×). Each
  character remembers its voice and speed. The app bundles both voices and
  the reading dictionary. A worker generates 24 kHz mono audio offline, and
  CharaDock Link and the external speakers use the PC-generated audio.
  A developer can add the experimental Kohaku voice by placing its converted
  chibi-runtime checkpoint in `tts-models/chibi-tts/kohaku-int4.gguf` under
  the profile directory and restarting. Keep that model and its credits together.

- **Mic link** continuously measures microphone volume locally and sends only a
  numeric level to the mascot renderer for three-stage lip sync.
- **Voice input** can automatically prefer local Japanese recognition, or use explicit experimental Codex Realtime,
  stable Codex 0.145 local-audio turn input, the embedded sherpa-onnx runtime
  with a selectable on-demand Japanese ASR model, Chromium device speech recognition,
  or OpenAI transcription. The selected provider works from both
  the control chat and the compact mascot composer.
- The sherpa-onnx model selector offers Japanese ReazonSpeech Zipformer,
  Japanese NeMo Parakeet CTC, SenseVoice, and multilingual Whisper base/tiny.
  Models are downloaded only when selected, verified against pinned SHA-256
  digests, and can be removed from the settings screen.
- sherpa-onnx and OpenAI transcription use the official Silero neural VAD in
  the compact composer. Its small model is downloaded on first use and verified;
  the existing local energy detector remains available automatically if neural
  VAD initialization fails. Low/normal/high sensitivity changes speech and
  silence thresholds, and completed utterances can be sent automatically.
- Codex 0.145 audio input uses the same VAD and sends the completed recording
  directly as `localAudio`, without an extra API key or ASR model. Temporary
  recordings are deleted after the turn and on next boot.
- Reply read-aloud uses the operating system speech voice or a local
  Style-Bert-VITS2 server. Completed visible sentences enter a bounded queue so
  playback begins after the first sentence is synthesized instead of after the
  whole response. The bubble follows the sentence currently being spoken and
  restores the full reply afterward. Expressions follow each sentence while
  Style-Bert-VITS2 mouth motion follows the actual decoded audio envelope;
  system speech uses boundary-aware Japanese text timing. Speech movement is
  smoothed to avoid rapid whole-body or mouth jitter, and a thinking filler is
  allowed to finish before answer playback begins.
- Codex and OpenAI replies stream into both the control chat and the desktop
  speech bubble, with a light mouth pulse while text arrives.
- When the mouse rests, breathing, swaying, blinking, hair spring, and small
  autonomous gaze changes form the idle loop.
- Cursor following is active only while the pointer is over the mascot; follow
  speed, breathing, body lean/bounce, and hair motion are saved per character.
- One-off screen-share permission prompts are read aloud when speech is
  enabled; while VAD is active, saying `いいよ` or `やめて` approves or declines.
- Screen and computer snapshots temporarily exclude the mascot through native
  capture protection without hiding its window, avoiding visible flicker.
- Approved browser turns disable built-in web search and require the visible
  dedicated browser. In addition to reading and navigation, it exposes bounded
  referenced clicks, safe text entry, option selection, keys, and scrolling.
- A Windows control turn enabled in App settings can inspect the active display
  and perform bounded foreground clicks, Unicode typing, hotkeys, and scrolling.
  Tasks continue while new results are observed and pause after 40 calls without a new observation or 600 total calls. Users can also take over from the desktop indicator or Link. The agent must hand sensitive,
  destructive, representational, financial, installation, and security actions
  back to the user.
- The hooded character clips its hair layer to the hood opening; other custom
  characters use face-following spring hair.

## Build

Create an unpacked application directory:

```bash
npm run dist
```

Create an unpacked Windows application directory (also works from WSL):

```bash
npm run dist:win
```

`dist:win` はWineなしでも生成できるWindows用フォルダ版です。Windows上でNSISインストーラー／単体portable版を生成する場合は `npm run dist:win:installer` を使います。

### Piper Plus v2.0.0

The Windows sample download installs the official v2.0.0 Rust CLI 0.5.2,
Tsukuyomi-chan FP16, and the upstream English/Chinese phonemizer dictionaries.
Existing v1.13.0 models are SHA-256 verified and reused during the upgrade.
The bundled Japanese G2P dependency is independently versioned at npm 0.8.0.

Settings → Voice → Character voice → Piper Plus has an optional reference
WAV setting, saved per character. It requires the Rust CLI, an ONNX
model with a `speaker_embedding` input, and that model's compatible speaker
encoder ONNX. Select the model under manual files, select the encoder, and
choose a 1–30 second WAV. The sample has speaker embedding inputs, but voice
cloning quality depends on the model training and a compatible encoder.
Incomplete reference settings stop synthesis with setup guidance; they never
silently substitute the sample voice. Desktop and remote read-aloud use
the same main-process synthesis route. Full local reference paths stay private.

The default Tsukuyomi sample requires a 256-dimensional speaker embedding;
the publicly tested CAM++ encoder emits 192 dimensions, so that pair cannot
synthesize reference-conditioned speech. A matching zero-shot model and encoder
must be obtained separately. Reference-conditioned end-to-end synthesis has
not been validated; the settings UI alone does not establish voice cloning.


### Windows ローカル音声

「音声合成」で SBV2 の AIVMX モデルを選び、処理方式を AivisSpeech にすると、最初の発話でエンジンと辞書などを取得します。次回以降はインストール済みのエンジンを起動します。AIVMX は AivisSpeech Engine のユーザー用モデルフォルダーにも登録されます。AivisSpeech のエディターを開く必要はありません。

「声とマイク → 認識方法とハンズフリー」の Inworld SAVA は Windows x64 のハンズフリーで発話区間を検出します。初回に必要なモデルを取得します。音声モデル取得用のプロキシは「アプリ設定」で変更できます。

#### 会話の間合い（MaAI VAP・試験版）

Windows x64 の「声とマイク → 認識方法とハンズフリー → 会話の間合い」で「自然な会話」を選ぶと、初回に Silero VAD、MaAI VAP v3 Medium MC（Kyoto 日本語版）、専用の speech.cpp v0.20.1 を取得します。合計約258 MBです。ファイルはプロファイルごとに保存し、音声合成のランタイムとは別に管理します。標準に戻してもファイルは残り、同じ画面で削除できます。

PC ではローカル認識のハンズフリーで Silero が話し始めを検出します。VAP は直近の音声から発話の続きを予測し、途中の認識文や音量と合わせて録音を終える時刻を調整します。SAVA の設定は保持し、標準に戻したときに再び適用します。自動送信のカウントダウンは独立した設定です。

- Link はストリーミング音声認識で PC の予測を利用します。通信が遅れた場合はスマホ側の無音判定を使います。
- スタックチャンはホスト制御対応のハンズフリーと頭タップで利用できます。RLCD 4.2 と ATOM Echo は録音終了制御対応ファームのハンズフリーで利用できます。旧ファームの端末は今までの終了条件を使います。
- Live と押し続けて録音する操作は対象外です。言語モデルの推論や音声合成そのものの所要時間には影響しません。

予測は PC の CPU で処理し、VAP 用の外部サービスには送信しません。予測が遅れたとき、ワーカーが起動できないとき、別の端末が予測を使用しているときは各入力経路の通常の判定を使います。
