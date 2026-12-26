<p align="center">
  <img src="./app-icon.png" width="88" height="88" alt="CharaDock アプリアイコン">
</p>

<h1 align="center">CharaDock</h1>

<p align="center"><strong>キャラクターに、居場所と鼓動を。</strong></p>
<p align="center">話して、覚えて、一緒に作業する。透過キャラクターとCodexをつないだWindowsデスクトップコンパニオン。</p>

<p align="center">
  <a href="./README.md">English</a>
</p>

<p align="center">
  <img alt="Code: Apache-2.0" src="https://img.shields.io/badge/code-Apache--2.0-20201f?style=flat-square">
  <img alt="Platform: Windows; macOS source preview" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20source-20201f?style=flat-square">
  <img alt="Electron 43" src="https://img.shields.io/badge/Electron-43-20201f?style=flat-square">
  <img alt="Status: pre-release" src="https://img.shields.io/badge/status-pre--release-df9848?style=flat-square">
</p>

<p align="center">
  <a href="#クイックスタート">クイックスタート</a> ·
  <a href="#できること">できること</a> ·
  <a href="#一枚絵からキャラクターを追加">Avatar Studio</a> ·
  <a href="#keshin2dの見た目を使う">Keshin2D</a> ·
  <a href="./DESKTOP_APP.md">デスクトップ版ガイド</a> ·
  <a href="./docs/usage.md">ブラウザー版ガイド</a>
</p>

<p align="center">
  <img src="./docs/images/charadock-hero.webp" alt="CharaDockに収録されたコハク、セピア、トワ、セージ" width="960">
</p>

CharaDockは、[rotejin/PuruPuruPNGTuber](https://github.com/rotejin/PuruPuruPNGTuber)を基にした非公式派生アプリです。キャラクターが呼吸し、視線を動かし、声で会話し、必要なら選択したフォルダーの中でCodexと作業します。入力欄や履歴は必要なときだけ現れ、普段はデスクトップの片隅で静かに過ごします。

> [!IMPORTANT]
> 現在はプレリリースです。コードはApache-2.0ですが、画像には別の利用条件があります。公開・フォーク・配布前に[ライセンスと素材](#ライセンスと素材)を確認してください。

## できること

| 話す | 作業する | 自分のキャラを作る |
| --- | --- | --- |
| 顔の近くへ返答をストリーミング。音声入力、読み上げ、表情、リップシンクをキャラごとに設定できます。 | 会話の入力欄で作業先を選択。選択した1フォルダーだけでCodexが作業し、進行と結果を履歴へ残します。 | `Codex Avatar Studio`が一枚絵から目・口・表情差分、髪レイヤー、初期リグ、性格を生成・検証します。 |

### デスクトップに馴染む動き

- VRMをバストアップで表示し、口パク・表情・まばたきに対応。標準の見た目と切替でき、Linkでも使えます。[VRMの読込](docs/vrm-avatar.md)
- 透明・最前面のフレームレス表示
- 呼吸、まばたき、髪揺れ、静かな待機視線、実音声波形による3段階リップシンク
- キャラクター上にカーソルがある間だけ有効なマウス追従
- モニター端への吸着、位置ロック、マルチモニター対応
- サイズ、可動範囲、追従速度、揺れ、性格、話し方、吹き出し位置をキャラごとに保存
- OSのライト／ダーク、高コントラスト、視差・透明効果の設定へ追従

### 会話を続けられる

- 任意の[Jev連携](./docs/jev.md): アプリ内でAPIキーを設定し、Windowsの曲送り等と表情・仕草を判定。既定OFF、会話モデルやTTSは変更しません。
- **会話 / 作業** にはこのPCのCodexログインを使用。Liveの接続は「声とマイク」で確認できます。
- 現在読み上げている文を吹き出しへ表示し、完了後は全文へ戻る長文表示
- 会話履歴と作業履歴をアプリ終了後も復元
- キャラクターごとに最大20往復の会話履歴を保持
- 呼び名、好み、関係性、継続目標を自動抽出するキャラクター別の長期メモリ
- 長期メモリは端末内に最大24件。内容の確認、個別削除、一括削除が可能
- キャラごとの永続的なキャラクターホームと、元ファイルを移動せず切り替えられる既存プロジェクト参照
- テキスト、画像、音声、動画、PDF、フォルダー、静的Web成果物をアプリ内で確認できる成果物カード
- Next.js、Vite、Nuxt、Astro、SvelteKitなどを、開発サーバーの状態・ログと一緒に確認できるライブプレビュー

一時的な依頼、推測、外部サイトの内容、秘密情報、住所・連絡先・センシティブな属性は長期メモリへ保存しません。メモリはキャラクター間で共有されません。

### CharaDock Link — リモートアクセス（実験的）

設定から明示的に有効化すると、同じプライベートWi-Fiにあるスマートフォンなどへキャラ中心の画面を表示できます。短時間だけ有効なQRコードで端末ごとにペアリングすると、CharaDock側で解除するまでは再スキャンなしで再接続できます。文字によるChat、個別に許可したWork、経過時間付きの進捗タイムライン、現在の応答を安全に中断して送るフォローアップ、全画面履歴、成果物カードを利用できます。キャラクター、準備済みの通常TTS方式、方式ごとの音声モデルをリモート画面から切り替え、モデルはキャラクターごとに保存されます。PCとスマートフォンの再生も個別にON / OFFできます。GPT-Liveはスマートフォンから開始・停止でき、回答音声と字幕もスマートフォンへ直接届きます。HTTPSで開いた場合はスマートフォンのマイクをそのままLive入力に利用できます。スマートフォン直結LiveではBeatrice 2を経由せず、選択したGPT-Live音声を再生します。

確認済みのTailscale HTTPS接続では、設定で許可したブラウザー操作・PC操作をスマートフォンから依頼できます。画面の単発共有にも対応します。同じ安全な経路からCharaDock Linkをホーム画面PWAとして追加し、Work・Live中の画面点灯や、Linkがバックグラウンドで動作している間の完了・承認待ち通知を任意で有効化できます。Tailscale Serveが有効な間は、ペアリングQRコードとコピーURLもローカルIPから確認済みのHTTPS接続先へ自動的に切り替わります。通常LANのHTTP接続から機密性の高い承認へ回答することはできません。

ペアリングURLは最初の端末が使用するか10分経過すると無効になります。ペアリング済み端末の信頼情報はPCへ安全なハッシュとして保存され、短い操作セッションが切れても自動で再接続します。端末の信頼期限は180日で、PC側から端末ごとまたは一括でいつでも解除できます。Cookie削除、信頼期限切れ、解除後は再ペアリングが必要です。

通常のローカルLAN経路はHTTPのままなので文字操作用です。ブラウザのマイクAPIにはHTTPSが必要なため、音声入力や外出先からの利用には、任意で[Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)を利用できます。設定画面からローカル待受ポートとTailscale HTTPSポートを選び、状態確認、開始、停止まで行えます。CharaDockは既存のServe設定を検出した場合は上書きせず、CharaDock自身が開始した設定だけを停止します。Tailscaleは必須ではなく、ルーターのポート開放や公開用のTailscale Funnelは使用しないでください。

### ESP32音声デバイス

別リポジトリの [CharaDock-ESP32](https://github.com/ochisamu/CharaDock-ESP32) は、M5Stack ATOM Voice（旧製品名 ATOM Echo）を小型の無線音声デバイスとして使うファームウェアを提供します。USB経由で一度Wi-Fi設定を行うと、ボタンまたはハンズフリーで話し、通常TTS、GPT-Live、Beatrice 2の音声を内蔵スピーカーで再生できます。Chat／Work、キャラクター、声、作業フォルダーはPC版の設定を引き継ぎます。

> **対応製品名について:** 商品コード `M5STACK-C008-C` は、2026年4月に販売名が「ATOM Echo」から「ATOM Voice」へ変更されました。同じ旧ESP32-PICO-D4搭載製品です。購入・仕様確認は [スイッチサイエンスのATOM Voice商品ページ](https://www.switch-science.com/products/6347) を参照してください。CharaDock v0.5.1の設定画面とファームウェア名では互換性のため「ATOM Echo」表記を使用しています。

設定には独立した **ESP32デバイス** ページがあり、全体ゲイン、リアルタイムのマイクレベルと開始閾値、デバイスのLive接続だけを最後の会話から5分で終了する任意設定を用意しています。自動終了は初期状態OFFです。機種固有の設定を分離し、将来のハードウェアをATOM Echoの設定へ混在させず追加できる構成です。

通信は信頼できるプライベートLAN向けで、設定時に生成したランダムなペアリング鍵によりデバイスを認証します。ルーターのポートを公開せず、OpenAI認証情報をファームウェアへ保存しません。動作とトラブルシューティングは [ATOM Echoガイド](./docs/atom-echo-mvp.md) を参照してください。

### 声を選べる

音声入力方式は設定で明示的に選びます。Codex Realtimeを自動起動したり、失敗時に別方式へ勝手に切り替えたりしません。

- **入力:** Codex Realtime、ローカルsherpa-onnx、端末音声認識、OpenAI文字起こし
- **ストリーミング認識**　「声とマイク」で音声入力を「ストリーミング音声認識」にすると、精度を重視するReazonSpeechと軽量なChibi ASRを選べます。新規プロファイルは同梱のChibi ASRで、追加ダウンロードなしで日本語を認識できます。既存の設定は維持されます。
- **ローカル認識:** 日本語Parakeet CTC、ReazonSpeech Zipformer、SenseVoice、Whisper base / tiny
- **VAD:** Silero VADによる無音区切り、自動送信、3段階の感度
- **会話の間合い**　Windowsの「声とマイク」で「自然な会話（MaAI VAP・試験版）」を選ぶと、PCのCPUで話の続きがありそうか判定します。初回に約257 MBをダウンロードします。CharaDock Linkや対応するESP32でも利用できます。端末には[ファームウェア v0.10.0](https://github.com/ochisamu/CharaDock-ESP32/releases/tag/v0.10.0)を推奨します。
- **出力**　Chibi TTS（標準）、Irodori TTS v5、AivisSpeech / SBV2 JP-Extra。その他にWindows標準音声、Supertonic 3、外部Style-Bert-VITS2 APIも利用できます。
- **Realtime:** キャラクターごとにLive音声を選択。録音ボタンを押した間だけ接続し、文字入力にも同じLive音声で応答。Windowsでは、別途導入したBeatrice 2 VST3へ48 kHz音声を流し、複数の参照モデルと声・ピッチ・フォルマント・音量・イントネーション・ピッチ補正をキャラクターごとに設定可能
- **読み上げ整形:** URL、メール、パス、コード、長いハッシュ、Markdown記号を除外。ユーザー辞書と英字語の日本語読みへ対応

<details>
<summary><strong>ローカル音声モデルについて</strong></summary>

新規プロファイルでは、同梱のChibi TTSがCPUで日本語を読み上げます。初回の音声モデルのダウンロードは不要です。コハク、セピア、AIニケちゃんはMio、トワとセージはYamatoで話します。声と速度はキャラクターごとに変更できます。

追加のモデルは必要なものだけ設定画面からダウンロードし、SHA-256検証後に選択します。

- **参照音声から作る**　Windows x64ではIrodori TTS v5を使えます。「声の詳細とモデル管理」で、短い応答にはPDD 2step（初期値）、長文にはPDD 4step、演技を細かく調整する場合はv5 Smallを選べます。モデルはキャラクターごとに選択できます。使用許可のある音声を登録してください。
- **音声モデルを読み込む**　AIVMXファイルを登録して、AivisSpeech / SBV2 JP-Extraで使えます。
- **実行エンジン**　Irodoriの「高度な音声設定」で変更できます。自動では対応GPUを検出するとspeech.cppを使い、検出できずCPU版が同梱されている場合はirodori-cpuを使います。どちらも同じモデルファイルを参照します。

旧Irodori WebGPU、Kokoro、Piperの設定はキャラクターに合わせて同梱のChibi TTSに移行します。旧ネイティブモデルはPDD 2stepに移行します。未導入の場合はモデルを取得してください。「声とマイク → ダウンロード済みの音声モデル」で容量と使用中のキャラクターを確認し、旧モデルや未使用のモデルをごみ箱に移せます。参照音声や読み込んだモデルは整理の対象外です。

長文は句点や自然な区切りで分割し、現在の区間を再生しながら次の区間を合成します。Style-Bert-VITS2はローカルAPIのURL、モデルID、速度を指定できます。
</details>

## 収録キャラクター

デスクトップ配布物には5キャラクターを収録します。

| コハク | セピア | トワ | セージ | AIニケちゃん |
|:---:|:---:|:---:|:---:|:---:|
| <img src="./docs/images/characters/amber-complete-v2.png" alt="コハク" width="160"> | <img src="./docs/images/characters/bronze-complete-v2.png" alt="セピア" width="160"> | <img src="./docs/images/characters/towa-complete-v1.png" alt="トワ" width="160"> | <img src="./docs/images/characters/sage-complete-v1.png" alt="セージ" width="160"> | <img src="./docs/images/characters/nike-complete-v1.png" alt="AIニケちゃん" width="160"> |
| 快活で素直。前向きに背中を押す。 | 余裕と洞察があり、頼れる。 | 機転が利き、発見を一緒に試す。 | 穏やかな知性派。複雑なことを整理する。 | AIキャラクターの調査・創作と実践をつなぐ。 |

コハク、セピア、トワ、セージは通常の目・口差分に加え、嬉しい・驚き・やさしい表情差分を持ちます。AIニケちゃんは許諾済みキャラクター素材を元に、目の開閉と口3段階の差分を収録しています。選択キャラに合わせて設定画面とコンパニオンUIのアクセントも変化します。

AIニケちゃんは許可を受けて収録しています。クレジット: [tegnike](https://x.com/tegnike) · [AIニケちゃん公式サイト](https://nikechan.com/)。キャラクター素材はApache-2.0の対象外です。詳細は[アセット通知](./assets/nike-avatar/ASSET_NOTICE.md)をご確認ください。

## クイックスタート

### Windows — リリース版をダウンロード

[Microsoft Store](https://apps.microsoft.com/detail/9nxd2k8fxv3v)でCharaDockをインストールできます。インストーラー版・ポータブル版は[GitHub Releases](https://github.com/ochisamu/CharaDock/releases)からダウンロードできます。

- **インストーラー版:** `CharaDock.Setup.*.exe`をダウンロードしてセットアップを実行
- **ポータブル版:** `CharaDock.*.exe`をダウンロードし、任意のフォルダーから直接起動

現在のプレリリース版はコード署名されていないため、Windows SmartScreenの警告が表示される場合があります。アプリは起動時にGitHub Releasesを確認し、インストーラー版・ポータブル版それぞれに合った最新版への更新方法を案内します。

### ソースから起動する場合の必要環境

- Windows 10 / 11 x64
- Node.js 22.23.4以降、24.22.1以降、または26.12.1以降の各系列（CI・ビルドの基準は `.node-version`。[HTTP2Shellの調査結果](docs/security/http2shell.md)）
- Codex機能を使う場合は、ログイン可能な[Codex CLI](https://github.com/openai/codex)
- Python検査を行う場合のみPython 3.11と[uv](https://docs.astral.sh/uv/)

### 開発版を起動

```bash
npm ci
npm run desktop
```

Chibi ASR・TTS・Yomi・英語辞書の実体はGit管理外です。開発起動、デスクトップテスト、パッケージ作成前に、固定版の `chibi-runtime` が指定する4ファイルを `desktop/chibi/` に取得してSHA-256を検証します。単独での準備は `npm run prepare:chibi` です。配布版は同梱ファイルを読み込みます。

`npm run chibi:check` は上流のモデル、ライセンス、ランタイムを確認します。週次のGitHub Actionsも同じ検査を実行します。差分を検出したら、対応する `chibi-runtime` の固定バージョンと `THIRD_PARTY_NOTICES.md` を更新し、`npm run test:desktop` で確認してください。

WSLからWindows固有の表示、音声、WebGPUを確認するときは、配布用EXEを作らずWindows Electronを直接起動できます。

```bash
npm run desktop:win:dev
```

初回または依存関係の変更時だけWindows用`npm ci`を実行し、以後は`%LOCALAPPDATA%\CharaDockDev\source`への差分同期だけで起動します。設定とダウンロード済みモデルは専用の`CharaDockDev`プロファイルへ保持されます。通常版の設定・モデルを使う必要がある場合のみ、通常版を終了してから`npm run desktop:win:dev:profile`を使用してください。開発コードが通常版の設定を更新する可能性があるため、常用は非推奨です。

### macOS — 実験的なソース起動

現時点では署名済みmacOSアプリ、DMG、ZIPを配布していません。macOSで試す場合はNode.js 24を用意し、リポジトリをcloneしてElectron開発版を起動してください。

```bash
git clone https://github.com/ochisamu/CharaDock.git
cd CharaDock
npm ci
npm run desktop
```

macOS対応は未署名・実験用のarm64プレビューで、Windows版のリリーステスト対象外です。GitHub ReleaseからmacOS用DMGまたはZIPを取得してください。アプリにはBeatriceネイティブホストを同梱しているため、ホストの手動配置は不要です。macOSのコンピューター操作は、利用可能な場合にCodex同梱の公式Computer Useスキルへ委譲します。Windows標準音声は利用できません。そのほかのローカル音声やWebGPU機能もMacの機種・OSバージョンによって動作が異なる可能性があります。ソース起動版は最新版を確認できますが、自動的な本体更新は行いません。

初回はCodexにログインすると、音声の準備をスキップして文字で話せます。Windows Store版Codexも自動検出します。`codex`が`PATH`にない場合は`CODEX_CLI_PATH`で実行ファイルを指定できます。

1. キャラクター右下の`✦`へマウスを重ね、入力欄を開きます。
2. そのまま話しかけるか、「＋作業」で作業先を表示します。フォルダー名を押して変更し、「×」で会話に戻ります。
3. 設定の「会話」では、作業先を選び「会話から引用」で必要な発言だけを入力欄に追加できます。
4. 「すべて」で会話と作業の履歴を時系列に表示します。履歴を絞り込んでも依頼先は変わりません。「ここで続ける」を押すと、元の作業先で依頼と結果の抜粋が下書きに入ります。

| 操作 | キー |
| --- | --- |
| 現在のモードの入力欄を開く | `Ctrl + Shift + Enter` |
| 設定を開く | `Ctrl + Shift + M` |
| クリック透過 | `Ctrl + Shift + L` |
| キャラクター表示 | `Ctrl + Shift + H` |

## 安全な作業と画面操作

- Chatはread-only
- Workは現在のホーム／担当プロジェクトと、選択中キャラの管理ホームだけをworkspace-write
- 担当プロジェクトは元の場所に残り、切り替えや解除をしても元ファイルを削除しない
- 静的Web成果物はネットワーク通信を無効化したサンドボックス内でプレビュー
- 動的Webプレビューは、同時に1つのローカル開発サーバーだけを起動。`dev`、`preview`、`start`のうち実行するpackage scriptを事前に表示して確認し、依存関係を勝手にインストールしない
- 開発サーバーは`127.0.0.1`だけで待ち受け、プロジェクト切替時とアプリ終了時に停止。表示ログは件数を制限し、保存しない。プレビューしたアプリ自身の外部通信は、そのプロジェクトの実装に従う
- 会話と作業は別スレッド・別権限。モデルとreasoning effortもそれぞれ設定可能
- 実行中ターンは履歴パネルから中断可能
- 「PC・ブラウザー操作を許可」は初期オフです。オンにすると画面の読み取り・クリック・文字入力をまとめて許可し、一つの依頼でブラウザーとPCを行き来できます。「agent-browser を使う」をオンにすると、初回に専用のChromeをダウンロードします。
- 「agent-desktop を使う」は、PC操作を許可すると標準で有効です。ボタンや入力欄を名前で探し、操作後の画面を読み直します。
- 「さっきの注文ページを見て」のように頼むと、Windows上で開いているEdge・Chromeのタブを会話と照合します。拡張は任意です。特定のタブやウィンドウを自分で指定するにはChatの「＋」を使えます。選択すると「受付番号を読んで」のような短い依頼でも対象が伝わります。
- Windowsの画面操作は設定で実行ファイル名（例：`excel.exe, chrome.exe`）を指定すると、そのアプリに限定できます。空欄ではすべてのアプリが対象です。コマンドラインの許可は独立しています。画面内のドラッグや横スクロールにも対応します。
- 普段のChromeで開いているページを直接操作するには、サイト欄は空欄のまま「既存Chromeタブを使う」をオンにします。「Chrome拡張フォルダーを開く」を押し、そのフォルダーを `chrome://extensions` のデベロッパーモードで読み込みます。専用ブラウザーと拡張の対象を絞る場合は「操作を許可するサイト」にホスト名をカンマ区切りで入力します。範囲を変更したらフォルダーを再度開き、Chromeで拡張を再読み込みします。生成した拡張にはこのPC用の接続情報が含まれます。
- 専用ブラウザーは複数タブに対応します。設定の「専用ブラウザーのログインを保持」をオンにすると、内蔵ブラウザーは専用プロファイルを再利用し、agent-browserは許可したサイトのCookieを暗号化して引き継ぎます。サイト欄が空なら、SSOのログイン先にもそのまま移動できます。ホストを限定した場合はログイン先も含めてください。
- 資料のダウンロード先は作業フォルダー内の個別フォルダーです。アップロードにはその依頼に添付したファイルを使えます（1件32 MBまで）。添付PDFはページを指定して読み、宛名などをフォームへ転記できます。PDFの読み取りにはコマンドラインの許可は不要です。同じ依頼で選択済みMCPや許可済みのコマンドラインと組み合わせられます。
- 専用ブラウザーや対象のWindowsアプリで本人操作が必要になったら、Tailscale HTTPSのLinkで「操作画面を表示」を押します。ページをタップして欄を選び、入力を終えたら「再開」を押してください。
- 「コマンドライン操作を許可」をオンにすると、同じ依頼でCLIも使えます。たとえば「ブラウザーの受付番号とアプリに表示された番号を、作業フォルダーにCSVで保存して」と頼めます。Linkで実行時間・終了コードを確認でき、HTTPS接続では直近の出力も開けます。コマンドには選択中の作業フォルダーを使い、未選択ならアプリデータ内の `control-workspace` を使います。
- PCで許可した操作は、ペアリング済みのCharaDock LinkやESP32の通常音声入力からも依頼できます。本人操作や復旧が必要になると、PCとLinkに理由と「再開」または「再試行」が表示されます。PC側の対象画面で操作を終え、ボタンを押すか端末に「続けて」と話すと、画面を読み直して残りを進めます。「中止」で終了します。確認待ちの依頼は、アプリ再起動後も同じキャラクター・モード・作業先で再開できます。
- CLIではCodexのシェルから、作業環境に入っているプログラム、引数、パイプを利用できます。書き込み範囲・ネットワーク・OSの権限には、その作業環境のサンドボックス設定が適用されます。
- 同じ操作を5分以内に「続けて」と依頼すると、直前のページから再開
- 別サイトや別目的の依頼では操作セッションを新しくします。設定の許可はオフにするまで有効です。
- 削除、送信、購入、インストール、認証・支払い設定、秘密情報の入力は自動操作しない
- 一時スクリーンショットは回答後に削除

専用ブラウザーではページの閲覧・入力・スクロール・タブ切替に加え、エクスポートボタンから生成した資料を作業フォルダーに保存できます。通常ブラウザーのタブは agent-desktop で操作できます。長い依頼でも新しい結果を確認できる間は作業を続けます。途中で手伝うときは、PCの操作表示またはLinkの「自分で操作」から引き取り、「再開」で同じ依頼に戻れます。

Linkの通常Chat・Workでは「＋」から写真やPDFなどを添付できます（最大8件、合計16 MB）。対応端末で通知をオンにしておくと、Linkを閉じてもPCから作業完了や確認待ちの通知が届きます。PCが稼働し、通知サービスに接続できる必要があります。

## AI接続とプライバシー

ローカル保存、外部AI・音声サービス、端末権限、リモート接続、保存期間、削除手段の詳細は[CharaDockプライバシーポリシー](https://ochisamu.github.io/CharaDock/privacy.html)をご確認ください。

### Codex app-server

アプリはローカルの`codex app-server --stdio`を起動します。ChatGPTの認証トークンはCodexが管理し、CharaDockは受け取りません。app-serverから取得したモデル一覧をプルダウン表示し、会話と作業で別々にモデルとreasoning effortを設定できます。

GPT-Live / Codex Voiceは実験機能です。利用可否はアカウントや上流実装に依存します。Realtimeセッションは新しい空のタスクとして、録音ボタンを押したときだけ開始します。Workでは選択フォルダー限定のworkspace-writeスレッドへ接続し、音声で依頼した作業も履歴へ残します。

CharaDockのBeatrice 2声変換連携は、Windowsでは`charadock-beatrice-host.exe`、macOSでは実験用アプリに同梱した拡張子なしのarm64ヘルパーという独自の小さなネイティブVST3ホストを利用します。CharaDockはBeatrice本体・推論ライブラリ・音声モデルを再配布しません。音声設定から別途展開した公式Beatriceフォルダーを選び、参照モデル一覧へモデルフォルダーを追加してください。CharaDockは外部モデルをコピー・削除しません。モデルごとの利用条件は別途確認が必要で、Beatrice 2.0.0-rc.2付属のJVSモデルは許可のない営利利用を禁止しています。ソースからホストを作る場合は[ネイティブホストのビルドガイド](./native/beatrice-host/README.md)を参照してください。

### OpenAI APIとローカル処理

会話と作業はCodex app-serverを使います。「アプリ → ログインとAI」で接続を確認できます。Live用のCodexログインは「声とマイク → GPT-Liveの声と接続」で管理します。

OpenAI APIキーは **アプリ → 判断アシスト** のDecisions API専用です。保存済みのキーは引き継ぎます。APIキーによる会話とOpenAI文字起こしは廃止しました。ローカル音声認識、口パク、対応TTSは維持し、クラウドへ音声を送るのはLiveを選んだ場合だけです。

## 一枚絵からキャラクターを追加

Codex app-server接続時は、設定の `Codex Avatar Studio` からPNG・JPEG・WebPを選べます。StudioはKeshin2Dの制作ツールで髪・顔・瞳を分け、瞬きと口の形を作成します。生成したキャラクターには、PCとCharaDock Linkで使うKeshin2Dモデル、カラー端末向けの目2段階×口3段階の画像、RLCD向けの線画が入ります。名前と性格は作成時に指定できます。

利用者は、アップロード・加工・利用に必要な権利を持つ画像だけを使用してください。

既存の`.purupuru`もキャラクター設定から追加・削除できます。PNGの表情差分とキャラクター設定は、画像込みのポータブルな `.purupuru` アバターパッケージとして保存できます。元のPNG素材フォルダに依存しないので、そのまま別のPCに移せます。Keshin2Dの外見を移すときは、モデルの`model.json`と`parts/`を一緒にコピーします。

## Keshin2Dの見た目を使う

セピア・トワ・セージには、元のイラストの向きと表情を生かしたKeshin2D原画版が同梱されています。見た目をまだ選んでいないキャラクターは原画版で表示されます。以前の見た目は **キャラクター → 見た目** から選べます。

コハクを選び、**キャラクター → 見た目** で「Keshin2D · コハク（原画版）」と「Keshin2D · コハク（カートゥーン版）」を切り替えられます。どちらも同じコハクの見た目で、「喜ぶ」とそれぞれのモデルに描かれた笑い目になります。話している間もその表情のまま口元が動きます。[コハク2種の動作動画（15秒・無音）](site/assets/keshin2d-kohaku.mp4)

手持ちのモデルを使うには、追加先のキャラクターを選んでから読み込みます。

- **PC** では **キャラクター → 見た目 → Keshin2Dを読み込む** から、`parts/` と同じ階層の `model.json`、またはモデル1体分のZIPを選びます。
- **スマホ** ではペアリング済みのCharaDock Linkで **設定 → Keshin2Dを読み込む（ZIP）** を開きます。ZIPの上限はPC・Linkともに80 MBです。

モデルは選択したキャラクターの見た目としてPCに保存されます。PC・OBS・Linkでは音声から推定した母音に合わせて口の形が変わり、音量だけを取得できる場合は音の強弱で口が開閉します。待機中はときどき視線を動かし、少し遅れて顔を向けます。「動きを減らす」でこの動きを抑えられます。

描画には、ろてじん氏のKeshin2DをCharaDock向けに調整したものを使っています。[Keshin2D](https://github.com/rotejin/Keshin2D) · [ライセンスとクレジット](THIRD_PARTY_NOTICES.md#keshin2d)

## WindowsバイナリとGitHub Pages

通常のWindows利用者は[GitHub Releases](https://github.com/ochisamu/CharaDock/releases)からインストーラー版またはポータブル版をダウンロードしてください。以下はメンテナーがローカルで配布物を生成する場合の手順です。

ローカルでNSISインストーラーとportable版を生成します。

```bash
npm run dist:win:installer
```

[`Windows package`](./.github/workflows/release.yml)はWindowsランナーで同じビルドを行います。手動実行では14日間保持する成果物を生成し、`v0.1.0`のようなタグでは`.exe` 2種と`SHA256SUMS.txt`をDraft Releaseへ添付します。現在の開発ビルドはコード署名されていません。

ランディングページは[`site/`](./site/)にあります。`npm run site:build`で`site-dist/`へ生成し、[`GitHub Pages`](./.github/workflows/pages.yml)が`main`更新時に公開用成果物を組み立てます。

## ブラウザー版PuruPuruエディター

元のPuruPuru編集画面とOBS向け透過表示も残しています。

```bash
uv run python scripts/run_local_server.py
```

表示された`http://127.0.0.1:8223/`をChromeまたはChromiumで開きます。素材形式、OBS、調整方法は[docs/usage.md](./docs/usage.md)を参照してください。

## 開発とテスト

```bash
npm test
npm run site:build
```

| パス | 内容 |
| --- | --- |
| `desktop/` | Electronメインプロセス、preload、設定・会話UI |
| `assets/` | キャラクター画像とPuruPuru設定 |
| `.agents/skills/` | 一枚絵からキャラクターを追加するCodex Skill |
| `site/` | GitHub Pages用ランディングページ |
| `vendor/mediapipe/` | オフライン顔追従に必要なMediaPipe、WASM、モデル |
| `scripts/` | ローカルサーバー、サイト生成、検証補助 |
| `tests/` | Node / JavaScript / Pythonテスト |

`vendor/`に残すのは、`npm install`では復元できないMediaPipeランタイムとモデルだけです。更新方法は[docs/vendor-update.md](./docs/vendor-update.md)を参照してください。

## ライセンスと素材

- ソフトウェアコードとドキュメント: [Apache License 2.0](./LICENSE)
- 元プロジェクトと変更点: [NOTICE](./NOTICE)、[MODIFICATIONS.md](./MODIFICATIONS.md)
- 第三者依存関係: [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)
- 同梱Irodori参照音声: `hiro.wav`はochisamu本人の録音・許諾音声、`kohaku.wav`は[あみたろの声素材工房](https://amitaro.net/)の音声素材を[現行の利用規約](https://amitaro.net/voice/voice_rule/)に基づいて使用
- プロジェクトオリジナルのデスクトップ版4キャラクターとCharaDockアイコン: [DISTRIBUTION_ASSET_LICENSE.md](./DISTRIBUTION_ASSET_LICENSE.md)
- AIニケちゃん: 許可を受けて収録。クレジットは[tegnike](https://x.com/tegnike)および[公式サイト](https://nikechan.com/)。詳細は[assets/nike-avatar/ASSET_NOTICE.md](./assets/nike-avatar/ASSET_NOTICE.md)
- 元ブラウザー版に残る上流サンプル素材: [ASSET_LICENSE.md](./ASSET_LICENSE.md)

デスクトップ配布物には上流の旧デモキャラクターと旧faviconを含めません。ソースツリーに残る上流サンプルは、ブラウザー編集画面の互換性・検証用であり、Apache-2.0の対象ではありません。

### 組み込みビジュアル素材の来歴

コハク、セピア、トワ、セージの元絵と生成差分は、このプロジェクトのためにOpenAI `gpt-image-2`で作成したもので、上流リポジトリの旧デモキャラクターではありません。CharaDockアイコンもOpenAIの画像生成で作成し、マルチ解像度のアプリアセットとしてローカルで仕上げています。[OpenAI利用規約](https://openai.com/policies/terms-of-use/)では、OpenAIと作成者との関係において、適用法で認められる範囲で作成者が生成Outputを所有するとされています。一方で、生成Outputは一意とは限らず、独立して存在する第三者の権利まで放棄・保証するものではありません。配布時の利用条件は[DISTRIBUTION_ASSET_LICENSE.md](./DISTRIBUTION_ASSET_LICENSE.md)に記録しています。

AIニケちゃんは上記のプロジェクトオリジナル素材とは別の許諾キャラクターです。CharaDock profileに保存されていたキャラクターデータを元にした目・口差分を、tegnikeさんの許可を受けて収録しています。この許可から、素材単体の再利用に関する広いライセンスが付与されるものではありません。

## コントリビューション

- [GitHub SponsorsでCharaDockの開発を支援](https://github.com/sponsors/ochisamu)
- [Contributing](./.github/CONTRIBUTING.md)
- [Security policy](./.github/SECURITY.md)
- [Support](./.github/SUPPORT.md)
- [GitHub公開チェックリスト](./docs/github-release-checklist.md)

CharaDock is not endorsed by or affiliated with the original PuruPuru PNGTuber developer.
