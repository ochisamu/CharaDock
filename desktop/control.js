// SPDX-License-Identifier: Apache-2.0
(() => {
  "use strict";

  const api = window.mascotDesktop;
  const i18n = window.CharaDockI18n;
  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];
  const localized = (japanese, english) => state?.language === "en" ? english : japanese;
  let state = null;
  const livlivControls=window.CharaDockLivlivControlsUI.create({container:$('#livlivControls'),
    onPatch:input=>api.setLivlivControls(input),onCommand:input=>api.livlivCommand(input),onSnapshot:input=>api.saveLivlivSnapshot(input),
    onRemove: async input => {
      try {
        state = await api.removeVrmAvatar(input);
        syncUi();
        setStatus($('#characterAppearanceStatus'), localized('VRMを削除し、標準の見た目に戻しました。', 'VRM removed. The original appearance is now selected.'));
      } catch (error) {
        setStatus($('#characterAppearanceStatus'), error.message, true);
      }
    }});
  let companionBusy = false;
  function renderCodexCompanion(snapshot = state?.codexCompanion || {}) {
    const labels = { idle: "待機中", unknown: "状態未確認", running: "作業中", "needs-input": "入力待ち", completed: "完了", interrupted: "中断", error: "エラー" };
    $("#companionBadge").textContent = snapshot.enabled ? snapshot.stale ? "更新待ち" : labels[snapshot.status] || "状態未確認" : "停止中";
    $("#companionActivityCard").hidden = !snapshot.enabled && !snapshot.error;
    $("#companionResultCard").hidden = !snapshot.result && !snapshot.lastResult?.text;
    $("#companionTitle").textContent = snapshot.title || "";
    $("#companionActivity").textContent = snapshot.error || (snapshot.stale ? "更新がありません。現在も動作中かはCodex側で確認してください。" : snapshot.activity || "開始すると自動で作業を見つけます。");
    $("#companionScope").textContent = snapshot.enabled ? `${snapshot.watchingMode === "pinned" ? "会話を固定中" : "自動見守り"} · ${snapshot.watchedCount || 0}件` : "";
    $("#companionResult").textContent = snapshot.result || snapshot.lastResult?.text || "完了した回答がここに表示されます。";
    $("#companionResultSource").textContent = snapshot.result ? snapshot.title || "" : snapshot.lastResult ? `直近の表示結果 · ${snapshot.lastResult.title}` : "";
    $("#companionUpdated").textContent = snapshot.updatedAt ? `最終イベント: ${new Date(snapshot.updatedAt).toLocaleString()}` : "";
    const events = $("#companionEvents"); events.replaceChildren();
    for (const event of snapshot.events || []) { const li = document.createElement("li"); li.textContent = event.text; events.append(li); }
    $("#companionStart").disabled = companionBusy || snapshot.enabled;
    $("#companionStart").textContent = $("#companionThread").value ? "固定して見守りを開始" : "自動見守りを開始";
    $("#companionStop").disabled = companionBusy || !snapshot.enabled;
    $("#companionChooseRoot").disabled = companionBusy || snapshot.enabled;
    $("#companionRefresh").disabled = companionBusy;
    $("#companionThread").disabled = companionBusy;
    if (snapshot.enabled) {
      const select = $("#companionThread");
      if (snapshot.pinnedKey && ![...select.options].some(o => o.value === snapshot.pinnedKey)) {
        const option = document.createElement("option"); option.value = snapshot.pinnedKey;
        option.textContent = snapshot.title || "固定中の会話（一覧の対象外）"; select.append(option);
      }
      select.value = snapshot.pinnedKey || "";
    }
    $("#chatInput").disabled = snapshot.enabled === true;
    $("#chatCompanionSettings").hidden = !snapshot.enabled;
    if (snapshot.enabled) $("#sendButton").disabled = true;
    else if (!chatBusy) $("#sendButton").disabled = false;
  }
  function renderCompanionThreads(entries) {
    const select = $("#companionThread"), previous = select.value; select.replaceChildren();
    const empty = document.createElement("option"); empty.value = ""; empty.textContent = "自動で見守る（Codex Desktop）"; select.append(empty);
    for (const entry of entries) { const option = document.createElement("option"); option.value = entry.key;
      option.textContent = `${entry.title} · ${new Date(entry.updatedAt).toLocaleString()}`; select.append(option); }
    if (entries.some(e => e.key === previous)) select.value = previous;
  }
  async function companionAction(action) {
    if (companionBusy) return;
    companionBusy = true; renderCodexCompanion();
    try { await action(); $("#companionNotice").textContent = "閲覧専用です。操作・承認はCodex側で行ってください。"; }
    catch (error) { $("#companionNotice").textContent = error.message; }
    finally { companionBusy = false; renderCodexCompanion(); }
  }
  let jevBusy = false;
  let atomEchoPorts = [];
  let rlcd42Ports = [];
  let audioStream = null;
  let audioContext = null;
  const playbackVowel = (samples, rate) => state?.avatarAppearance?.keshin ? window.CharaDockKeshinSpeech.vowel(samples, rate) : '';
  let analyser = null;
  let meterFrame = 0;
  let lipSyncActive = false;
  let lastVoiceSentAt = 0;
  let speechRecognition = null;
  let mediaRecorder = null;
  let streamingSpeechSessionId = "";
  let streamingSpeechContext = null;
  let streamingSpeechSource = null;
  let streamingSpeechProcessor = null;
  let streamingSpeechQueue = Promise.resolve();
  let streamingSpeechStopping = false;
  let realtimePeerConnection = null;
  let realtimeDataChannel = null;
  let realtimeInputBridge = null;
  let realtimeRemoteAudio = null;
  let realtimeBeatriceConverter = null;
  let realtimeMeterContext = null;
  let realtimeMeterSource = null;
  let realtimeMeterAnalyser = null;
  let realtimeMeterSilence = null;
  let realtimeMeterFrame = 0;
  let realtimeMeterSamples = null;
  let realtimeMeterLastSentAt = 0;
  const realtimeSpeechEnvelope = window.CharaDockAudioEnvelope.createAdaptiveSpeechEnvelope();
  let realtimeStarting = false;
  let realtimeStartGeneration = 0;
  let realtimeUserTranscript = "";
  let realtimeAssistantMessage = null;
  let realtimeAssistantText = "";
  let realtimeAssistantActive = false;
  let realtimePendingTypedText = "";
  let realtimeTypedChatTurnActive = false;
  let realtimeOutputSuppressed = false;
  let realtimeUnavailable = false;
  let speechPulseTimer = null;
  let pcmSpeechPlayback = null;
  let speechAudio = null;
  let speechAudioContext = null;
  let speechAudioAnalyser = null;
  let speechAudioSource = null;
  let speechAudioFrame = 0;
  let speechAudioSamples = null;
  let speechAudioGraphConnected = false;
  const speechEnvelope = window.CharaDockAudioEnvelope.createAdaptiveSpeechEnvelope();
  let speechTtsStreamId = "";
  let speechPlaybackToken = 0;
  let previewButton = null;
  let streamingMessage = null;
  let streamingMessageMode = "";
  let activeStreamMode = "";
  let activeStreamTurnId = "";
  let activeStreamWorkRunId = "";
  let localChatSendPending = false;
  let renderedConversationCharacterId = "";
  let renderedContinuationSignature = "";
  let inspectedSkill = null;
  let trustedSkillCatalog = [];
  let trustedSkillCatalogLoaded = false;
  let trustedSkillCatalogLoading = false;
  let skillCatalogView = "active";
  let skillCatalogSource = "all";
  let skillCatalogQuery = "";
  const BUILTIN_SKILL_CREATOR_ID = "charadock-skill-creator";
  const installingSkillIds = new Set();
  const mutatingSkillIds = new Set();
  let pendingSkillRemoval = null;
  let skillRemoveFocusReturn = null;
  let mcpDialogFocusReturn = null;
  const mcpTestResults = new Map();
  const mcpMutatingIds = new Set();
  let characterDirectorFocusReturn = null;
  let chatBusy = false;
  let pendingChatFollowUp = null;
  let chatAttachments = [];
  let chatSelectedSkillIds = [];
  let chatSelectedMcpServerIds = [];
  let chatSkillPickerIndex = 0;
  let chatSkillTrigger = null;
  let chatHistoryView = "timeline";
  let viewedWorkspace = "";
  let viewedHistory = null;
  let historyEpoch = 0;
  let historyOwner = "";
  let draftOwner = "";
  const composerDrafts = new Map();
  let workHistoryState = { activeWorkRunId: null, runs: [] };
  let activeArtifactPreview = null;
  let activeArtifactPreviewData = null;
  let generatorFile = null;
  let generatorBusy = false;
  let codexAccount = null;
  let accountChecked = false;
  let accountCheckError = "";
  let onboardingLoginPending = false;
  let onboardingLoginStarting = false;
  let liveAccount = null;
  let loginPollEpoch = 0;
  let codexModels = [];
  let codexModelsRefreshEpoch = 0;
  let realtimeVoices = { voices: [], defaultVoice: "cove", loaded: false };
  const realtimeVoiceProfiles = Object.freeze({
    arbor: { impression: "中性的", description: "気さくで万能" },
    breeze: { impression: "女性寄り", description: "活発で誠実" },
    cove: { impression: "男性寄り", description: "落ち着いて率直" },
    ember: { impression: "男性寄り", description: "自信があり前向き" },
    juniper: { impression: "女性寄り", description: "開放的で明るい" },
    maple: { impression: "女性寄り", description: "陽気で率直" },
    sol: { impression: "女性寄り", description: "聡明でリラックス" },
    spruce: { impression: "男性寄り", description: "穏やかで肯定的" },
    vale: { impression: "女性寄り", description: "明るく好奇心旺盛" },
  });
  const setupReturnStepKey = "charadock.setupReturnStep";
  let onboardingStep = Number(sessionStorage.getItem(setupReturnStepKey)) || 0;
  let onboardingWasOpen = false;
  let onboardingInSettings = false;
  let onboardingFocusReturn = null;
  let onboardingFinishing = false;
  let vapPending = false;
  let vadDownloadPending = false;
  let vadDownloadError = "";
  let onboardingMissionStarting = false;
  const CODEX_WINDOWS_APP_URL = "https://openai.com/codex/";
  const CODEX_CLI_GUIDE_URL = "https://learn.chatgpt.com/docs/codex/cli";
  const CODEX_CLI_INSTALL_COMMAND = "npm install --global @openai/codex";
  let lastDiagnostics = null;
  let dismissedUpdateVersion = "";
  let motionPreviewTimer = 0;
  const motionFields = [
    "avatarSize", "rangeLeft", "rangeRight", "rangeUp", "rangeDown",
    "followSpeed", "breathStrength", "rollStrength", "pyokoStrength", "hairSpring", "hairWarp",
  ];
  const settingsSearchItems = Object.freeze([
    { target: "#chatLog", ja: "Chat履歴", en: "Chat history", keywords: "conversation history 過去 ログ" },
    { target: "#characterLibraryTitle", ja: "キャラクターを切り替える", en: "Switch character", keywords: "avatar select library キャラ", popular: true },
    { target: "#characterAppearanceTitle", ja: "アバターを読み込む", en: "Import an avatar", keywords: "vrm livliv mesh avatar studio import appearance 見た目 素材 インポート" },
    { target: "#characterModelControls", fallback: "#characterAppearanceSelect", ja: "読み込んだアバターの調整・削除", en: "Adjust or remove an imported avatar", keywords: "vrm livliv model framing camera lens 150mm 150 mm expression delete remove バストアップ リップシンク 焦点距離 カメラ 構図" },
    { target: "#characterExpressionPreview", ja: "表情を試す", en: "Preview expressions", keywords: "expression preview リップシンク 表情 プレビュー" },
    { target: "#characterPerformanceSettings", ja: "身振りと表現拡張", en: "Gestures and performance", keywords: "pose gesture nike kohaku しぐさ ニケ コハク JEV Decisions" },
    { target: "#characterProfileCard", ja: "名前と性格", en: "Name and personality", keywords: "profile persona director プロフィール 話し方" },
    { target: "#characterMemoryDetails", ja: "キャラクターの記憶", en: "Character memory", keywords: "memory forget メモリ 忘れる 消去" },
    { target: "#characterAddDetails", ja: "キャラクターを追加", en: "Add a character", keywords: "import image generator purupuru 画像" },
    { target: "#characterManagement", ja: "キャラクターの初期化・削除", en: "Reset or delete a character", keywords: "delete remove reset 元に戻す" },
    { target: "#voiceInputCard", ja: "マイクと音声認識", en: "Microphone and speech recognition", keywords: "stt sherpa vad realtime 音声入力", popular: true },
    { target: "#testMic", ja: "マイクの入力テスト", en: "Test microphone input", keywords: "音量 マイクチェック level" },
    { target: "#voiceRoute", ja: "通常の会話とLiveの切り替え", en: "Standard or Live voice", keywords: "GPT-Live リアルタイム 認識方式" },
    { target: "#streamingSpeechModelSelect", fallback: "#speechInputProviderSelect", ja: "ストリーミング認識モデル", en: "Streaming recognition model", keywords: "chibi asr ちび 軽量 精度優先 音声認識 reazonspeech accuracy" },
    { target: "#voiceCaptureDetails", fallback: "#speechInputProviderSelect", ja: "マイク感度と自動送信の待ち時間", en: "Microphone sensitivity and auto-send delay", keywords: "vad countdown threshold カウントダウン" },
    { target: "#maaiVapSettings", ja: "会話の間合い（MaAI VAP）", en: "Conversation timing (MaAI VAP)", keywords: "vap 話し終わり 待ち時間 ハンズフリー 発話 turn taking" },
    { target: "#sileroVadSettings", ja: "音声区間の検出（Silero VAD）", en: "Speech detection (Silero VAD)", keywords: "vad 発話検出 マイク ハンズフリー モデル ダウンロード microphone hands-free model download" },
    { target: "#speechNoiseDetails", ja: "音声入力のノイズ低減", en: "Microphone noise reduction", keywords: "re-use reuse denoise ノイズオフ" },
    { target: "#modelDownloadProxySettings", ja: "音声モデルのダウンロード用プロキシ", en: "Speech model download proxy", keywords: "network http https socks proxy download silero stackchan 接続 ネットワーク" },
    { target: "#handsFreeAddressSettings", ja: "ハンズフリーの呼びかけ判定", en: "Hands-free address detection", keywords: "vad jev decisions リビング 独り言" },
    { target: "#characterVoiceCard", ja: "キャラクターの声", en: "Character voice", keywords: "tts live realtime speaker voice 読み上げ", popular: true },
    { target: "#codexLiveSettings", ja: "Liveのログインと声", en: "Live sign-in and voice", keywords: "codex gpt-live realtime chatgpt sign-in 接続 音声" },
    { target: "#liveAutoStartDetails", ja: "PCでのLive自動開始", en: "Auto-start Live on the PC", keywords: "auto start microphone text tap マイク テキスト タップ" },
    { target: "#beatriceLibraryDetails", ja: "Beatrice 2の本体とモデル", en: "Beatrice 2 runtime and models", keywords: "vst voice conversion 声変換" },
    { target: "#voiceStorage", ja: "ダウンロード済みの音声モデル", en: "Downloaded voice models", keywords: "旧モデル 容量 整理 削除 cleanup storage" },
    { target: "#standardVoiceDetails", ja: "通常TTSと音声モデル", en: "Standard TTS and voice models", keywords: "irodori sbv2 chibi ちび supertonic style bert model 読み上げ" },
    { target: "#sbv2DeviceSelect", fallback: "#ttsProviderSelect", ja: "AivisSpeech（Style-Bert-VITS2 JP-Extra）", en: "AivisSpeech (Style-Bert-VITS2 JP-Extra)", keywords: "aivmx sbv2 処理方法 読み上げ" },
    { target: "#speechCppRuntimeSelect", fallback: "#speechCppModelSelect", ja: "Irodori v5 実行エンジン", en: "Irodori v5 runtime", keywords: "irodori-cpu speech.cpp GPU CPU専用" },
    { target: "#speechCppPddDecoderSelect", fallback: "#speechCppModelSelect", ja: "PDDの音声デコーダー", en: "PDD audio decoder", keywords: "irodori speech.cpp pdd 2step 4step w768 w384 デコーダー 高速" },
    { target: "#speechCppQualitySettings", fallback: "#ttsProviderSelect", ja: "speech.cppのStep数", en: "speech.cpp inference steps", keywords: "irodori v5 model step steps ステップ 音質" },
    { target: "#pronunciationSettings", ja: "発音辞書", en: "Pronunciation dictionary", keywords: "english pronunciation dictionary 読み方 英単語" },
    { target: "#chatWorkSignInCard", ja: "Codexログイン", en: "Codex sign-in", keywords: "backend provider login ai connection 接続 api", popular: true },
    { target: "#codexChatModelInput", ja: "Chatのモデル", en: "Chat model", keywords: "app server model" },
    { target: "#codexChatReasoningEffortSelect", ja: "Chatの推論の深さ", en: "Chat reasoning effort", keywords: "thinking reasoning effort" },
    { target: "#characterWorkspaceCard", ja: "Workの作業先プロジェクト", en: "Work project folder", keywords: "directory folder project home output 成果物 担当 ホーム", popular: true },
    { target: "#characterContinuation", ja: "作業の続きと起動時の声かけ", en: "Work continuation and startup greeting", keywords: "continuation resume summary 継続 再開 前回 次の一手" },
    { target: "#codexWorkModelInput", ja: "Workのモデル", en: "Work model", keywords: "model" },
    { target: "#codexWorkReasoningEffortSelect", ja: "Workの推論の深さ", en: "Work reasoning effort", keywords: "thinking reasoning effort" },
    { target: "#codexWorkNetworkAccessToggle", ja: "Workの外部ネットワーク接続", en: "Work network access", keywords: "network api permissions 権限 ネットワーク" },
    { target: "#decisionConnection", ja: "判断サービスとAPIキー", en: "Decision service and API key", keywords: "key decisions jev 判断アシスト", popular: true },
    { target: "#decisionFeaturesTitle", fallback: "#jevEnabledToggle", ja: "判断アシストで使う機能", en: "Decision Assist features", keywords: "music media expression fillers 音楽 メディア 表情 フィラー" },
    { target: "#companionSetupCard", ja: "Codex Companion", en: "Codex Companion", keywords: "codex desktop companion コンパニオン" },
    { target: "#remoteAccessCard", ja: "スマートフォンをペアリング", en: "Pair a smartphone", keywords: "remote mobile lan qr smartphone リモート スマホ Link", popular: true },
    { target: "#remoteNetworkDetails", fallback: "#remoteAccessToggle", ja: "LinkのネットワークとTailscale", en: "Link network and Tailscale", keywords: "vpn https port lan wi-fi wifi ポート ネットワーク リモート" },
    { target: "#atomEchoCard", ja: "ATOM Echo", en: "ATOM Echo", keywords: "esp32 wifi voice satellite デバイス スピーカー" },
    { target: "#atomEchoSetupDetails", fallback: "#atomEchoEnabledToggle", ja: "ATOM EchoのWi-Fi設定", en: "ATOM Echo Wi-Fi setup", keywords: "esp32 usb wifi wi-fi setup ワイファイ" },
    { target: "#rlcd42SetupDetails", fallback: "#rlcd42EnabledToggle", ja: "会話デバイスのWi-Fi設定", en: "Conversation device Wi-Fi setup", keywords: "stackchan rlcd esp32 usb wifi wi-fi setup 電子ペーパー ワイファイ" },
    { target: "#rlcd42SensorDetails", fallback: "#rlcd42EnabledToggle", ja: "RLCD 4.2のセンサーとスリープ", en: "RLCD 4.2 sensors and sleep", keywords: "esp32 sensor sleep 省電力" },
    { target: "#skillAssignmentCard", ja: "キャラクターのSkills", en: "Character skills", keywords: "skill capabilities workflow 得意 能力 割り当て" },
    { target: "#skillLibraryCard", ja: "Skillを追加", en: "Add a skill", keywords: "skill install github url openai anthropic curated 追加" },
    { target: "#mcpAssignmentCard", ja: "MCP連携", en: "MCP connections", keywords: "mcp model context protocol streamable http api key ツール 接続 server 割り当て" },
    { target: "#mascotWindowCard", ja: "ウィンドウの表示と位置", en: "Window visibility and position", keywords: "monitor display size position top lock snap モニター 最前面 固定" },
    { target: "#windowSettingsCard", ja: "クリック透過とマウス操作", en: "Click-through and pointer controls", keywords: "auto hide pointer click through tracking 退避 透過 追従" },
    { target: "#motionEditorTitle", ja: "キャラクターサイズと動き", en: "Character size and motion", keywords: "avatar motion animation scale 大きさ サイズ" },
    { target: "#faceMotionSettings", ja: "顔が向く範囲", en: "Head movement range", keywords: "motion tracking left right up down 視線 左右 上下" },
    { target: "#motionTextureSettings", ja: "追従・呼吸・髪揺れ", en: "Tracking, breathing, and hair motion", keywords: "motion spring animation hair 揺れ しなり 体 弾み" },
    { target: "#bubbleLayoutSettings", ja: "吹き出しの位置と幅", en: "Speech bubble position and width", keywords: "speech bubble position layout 左 上" },
    { target: "#computerBrowserControlEnabledToggle", ja: "PC・ブラウザー操作を許可", en: "Allow computer and browser control", keywords: "権限 承認 ブラウザ computer use browser use permissions Chrome", popular: true },
    { target: "#controlShellEnabledToggle", ja: "コマンドライン操作の許可", en: "Allow command-line control", keywords: "ターミナル powershell shell permissions 権限" },
    { target: "#controlBrowserHosts", ja: "ブラウザー操作の対象サイト", en: "Sites for browser control", keywords: "サイト ドメイン 許可 chrome browser hosts" },
    { target: "#controlWindowsApps", ja: "画面操作の対象アプリ", en: "Apps for desktop control", keywords: "許可 アプリ windows desktop" },
    { target: "#personalTabsToggle", ja: "開いているChromeタブを使う", en: "Use existing Chrome tabs", keywords: "ブラウザ 拡張機能 タブ personal tabs" },
    { target: "#inworldSavaToggle", ja: "ハンズフリーの発話検出", en: "Hands-free speech detection", keywords: "マイク 音声認識 SAVA vad" },
    { target: "#shortcutSettings", ja: "キーボードショートカット", en: "Keyboard shortcuts", keywords: "keyboard hotkey ctrl key" },
    { target: "#languageSettingsCard", ja: "表示言語と起動設定", en: "Language and startup", keywords: "language english japanese boot 日本語 英語 自動起動" },
    { target: "#reopenOnboardingButton", ja: "初回セットアップ", en: "Initial setup", keywords: "チュートリアル ガイド やり直す はじめに tutorial guide onboarding wizard reset setup" },
    { target: "#appUpdateCard", ja: "アプリのアップデート", en: "App updates", keywords: "update release version beta 最新 バージョン チャンネル" },
    { target: ".support-diagnostics-card", ja: "診断とログ", en: "Diagnostics and logs", keywords: "support log zip gpu error サポート" },
    { target: "#licenseDetails", ja: "ライセンス", en: "Licenses", keywords: "license legal privacy terms プライバシー 利用規約" },
  ]);
  let settingsSearchMatches = [];
  let settingsSearchActiveIndex = -1;

  function setStatus(element, message, error = false) {
    if (element.id === "chatStatus") {
      $("#chatRecovery").hidden = true;
      $("#chatRecovery").onclick = null;
    }
    element.textContent = String(message || "");
    element.classList.toggle("is-error", Boolean(error));
  }

  function friendlyTtsErrorMessage(error) {
    const detail = String(error?.message || error || "")
      .replace(/^Error invoking remote method ['"][^'"]+['"]:\s*/i, "")
      .replace(/^Error:\s*/i, "")
      .split(/\r?\n/, 1)[0]
      .trim();
    if (/WebGPU/i.test(detail)) {
      return localized(
        "この音声ではWebGPUを利用できません。別の声を選んでください。",
        "WebGPU is unavailable for this voice. Choose another voice.",
      );
    }
    if (/(?:モデル|model).*(?:ありません|見つかりません|not found|no usable)|ダウンロード|download/i.test(detail)) {
      return localized(
        "この音声モデルが見つかりません。モデルを追加するか、別の声を選んでください。",
        "This voice model is unavailable. Add the model or choose another voice.",
      );
    }
    if (/fetch failed|接続できません|connection|ECONN|network|timed?\s*out|timeout/i.test(detail)) {
      return localized(
        "音声合成へ接続できません。接続先を確認するか、別の声を選んでください。",
        "Could not connect to speech synthesis. Check the connection or choose another voice.",
      );
    }
    if (/再生|デコード|decode|playback|audio format|音声形式/i.test(detail)) {
      return localized(
        "音声を再生できませんでした。音声設定を確認してください。",
        "Audio playback failed. Check the voice settings.",
      );
    }
    return localized(
      "音声を生成できませんでした。音声設定を確認してください。",
      "Speech generation failed. Check the voice settings.",
    );
  }

  function showConversationError(error) {
    const detail = String(error?.message || error || "")
      .replace(/^Error invoking remote method ['"][^'"]+['"]:\s*/i, "")
      .replace(/^Error:\s*/i, "")
      .split(/\r?\n/, 1)[0]
      .trim();
    function offer(message, label, target) {
      setStatus($("#chatStatus"), message, true);
      const action = $("#chatRecovery");
      action.hidden = false;
      action.textContent = label;
      action.onclick = () => {
        if (target === "#chatInput") $("#chatInput").focus();
        else jumpToSettingsTarget($(target));
      };
    }
    if (/sign[ -]?in|log[ -]?in|unauthorized|authentication|ログイン|認証|\b401\b/i.test(detail) && !/\bMCP\b|Realtime|\bLive\b/i.test(detail)) {
      return offer(localized("Codexのログイン状態を確認してください。", "Check your Codex sign-in."),
        localized("ログイン設定", "Sign-in settings"), "#chatWorkSignInCard");
    }
    if (/ENOENT|No such file or directory|chdir|cwd=|作業先.*(?:ありません|見つかりません)|フォルダー.*(?:ありません|見つかりません)/i.test(detail)) {
      return offer(localized("作業先フォルダーを開けません。作業先を選び直してください。", "The Work folder is unavailable. Choose it again."),
        localized("作業先を選ぶ", "Choose workspace"), "#chatWorkProjectSelect");
    }
    if (/\bMCP\b/i.test(detail)) {
      return offer(localized("選択したMCPへ接続できません。MCP設定で接続を確認してください。", "The selected MCP connection is unavailable. Test it in MCP settings."),
        localized("MCP設定", "MCP settings"), "#mcpServersCard");
    }
    if (/Realtime|\bLive\b/i.test(detail)) {
      return offer(localized("Liveの処理を続けられませんでした。接続し直すか、通常のChatを利用してください。", "Live could not continue. Reconnect or use standard Chat."),
        localized("会話方式を選ぶ", "Voice mode"), "#voiceRoute");
    }
    if (/fetch failed|接続できません|connection|ECONN|network|timed?\s*out|timeout|app-server/i.test(detail)) {
      return offer(localized("AIへ接続できません。接続を確認して、もう一度試してください。", "Could not connect to the AI. Check the connection and try again."),
        localized("接続を確認", "Check connection"), "#chatWorkSignInCard");
    }
    const technical = /Error invoking|remote method|(?:^|\s)at\s+\S|[A-Z]:\\|\/home\/|AppData|\.cjs:\d|\.js:\d|CreateProcess|stack/i.test(detail);
    const message = detail && !technical && detail.length <= 180 ? detail : localized("処理を完了できませんでした。もう一度試してください。", "The request could not be completed. Please try again.");
    offer(message, localized("入力に戻る", "Review draft"), "#chatInput");
  }

  function mcpSettingsBusy() {
    return Boolean(workHistoryState.activeWorkRunId || realtimePeerConnection || realtimeStarting);
  }

  function mcpServerById(serverId) {
    return (state?.mcpServers || []).find((server) => server.id === serverId) || null;
  }

  function mcpAssignmentTarget() {
    const value = String($("#mcpAssignmentTargetSelect")?.value || "");
    return value === "all" ? { scope: "all", characterId: "" } : { scope: "character", characterId: value || state.characterId };
  }

  function currentMcpAssignmentSets() {
    const assignments = state?.mcpAssignments || { all: [], characters: {} };
    const target = mcpAssignmentTarget();
    return {
      target,
      allAssigned: new Set(assignments.all || []),
      characterAssigned: new Set(assignments.characters?.[target.characterId] || []),
    };
  }

  function mcpAssignmentState(serverId, assignmentSets = currentMcpAssignmentSets()) {
    const global = assignmentSets.allAssigned.has(serverId);
    const direct = assignmentSets.target.scope === "character" && assignmentSets.characterAssigned.has(serverId);
    return {
      global,
      direct,
      inherited: assignmentSets.target.scope === "character" && global,
      active: assignmentSets.target.scope === "all" ? global : global || direct,
    };
  }

  function renderMcpAssignmentTarget() {
    const select = $("#mcpAssignmentTargetSelect");
    if (!select || !state) return;
    const previous = select.value || state.characterId;
    select.replaceChildren(new Option(localized("全キャラクター", "All characters"), "all"));
    for (const character of state.characters || []) select.appendChild(new Option(character.name, character.id));
    select.value = [...select.options].some((option) => option.value === previous) ? previous : state.characterId;
    const target = mcpAssignmentTarget();
    $("#mcpTargetSummary").textContent = target.scope === "all"
      ? localized("全キャラクター", "All characters")
      : state.characters.find((character) => character.id === target.characterId)?.name || localized("このキャラクター", "This character");
    select.disabled = mcpMutatingIds.size > 0;
    $("#mcpTargetHint").textContent = target.scope === "all"
      ? localized("ここでONにすると全キャラで使用", "Connections enabled here apply to every character")
      : localized("下のスイッチでこのキャラへつけ外し", "Use the switches below to attach or detach for this character");
  }

  function syncMcpAuthFields() {
    const authType = $("#mcpServerAuthSelect").value;
    const fields = $("#mcpApiKeyFields");
    const server = mcpServerById($("#mcpServerIdInput").value);
    fields.hidden = authType !== "api-key";
    const keyInput = $("#mcpServerApiKeyInput");
    keyInput.required = authType === "api-key" && !server?.hasApiKey;
    $("#mcpApiKeyHint").textContent = server?.hasApiKey
      ? localized("APIキーは保存済みです。空欄のまま保存すると現在のキーを維持します。", "An API key is saved. Leave this blank to keep it.")
      : localized("既定では Authorization: Bearer として送信します。", "By default, this is sent as Authorization: Bearer.");
  }

  function closeMcpServerDialog({ returnFocus = true } = {}) {
    $("#mcpServerDialog").hidden = true;
    $("#mcpServerForm").reset();
    $("#mcpServerIdInput").value = "";
    $("#mcpServerHeaderInput").value = "Authorization";
    $("#mcpServerPrefixInput").value = "Bearer";
    setStatus($("#mcpDialogStatus"), "");
    if (returnFocus) mcpDialogFocusReturn?.focus?.({ preventScroll: true });
    mcpDialogFocusReturn = null;
  }

  function openMcpServerDialog(server = null) {
    if (mcpSettingsBusy()) {
      setStatus($("#mcpStatus"), localized("現在のWorkまたはLiveが終わってから変更してください。", "Make changes after the current Work or Live session finishes."), true);
      return;
    }
    mcpDialogFocusReturn = document.activeElement;
    $("#mcpServerIdInput").value = server?.id || "";
    $("#mcpServerNameInput").value = server?.name || "";
    $("#mcpServerUrlInput").value = server?.url || "";
    $("#mcpServerAuthSelect").value = server?.authType === "api-key" ? "api-key" : "none";
    $("#mcpServerApiKeyInput").value = "";
    $("#mcpServerHeaderInput").value = server?.apiKeyHeader || "Authorization";
    $("#mcpServerPrefixInput").value = server?.apiKeyPrefix ?? "Bearer";
    $("#mcpServerDialogTitle").textContent = server
      ? localized("MCPサーバーを編集", "Edit MCP server")
      : localized("MCPサーバーを追加", "Add MCP server");
    $("#saveMcpServerButton").textContent = localized("保存して接続確認", "Save and test");
    $("#mcpServerDialog").hidden = false;
    syncMcpAuthFields();
    setStatus($("#mcpDialogStatus"), "");
    requestAnimationFrame(() => $("#mcpServerNameInput").focus());
  }

  function mcpResultText(server, result, assignment) {
    if (!assignment.active) return localized("この相手では未使用。今回だけ選ぶこともできます。", "Not used for this target. You can still select it for one turn.");
    if (server.authType === "api-key" && !server.hasApiKey) return localized("APIキーを設定してください。", "Set an API key.");
    if (result?.ok) {
      const version = result.serverVersion ? ` · v${result.serverVersion}` : "";
      return localized(`${result.toolCount}個のツールを確認しました${version}`, `Connected · ${result.toolCount} tool(s)${version}`);
    }
    if (result?.error) return result.error;
    return localized("準備済み。次のChat・Work・Liveから接続します。", "Ready. Connects from the next Chat, Work, or Live session.");
  }

  function renderMcpServers() {
    const list = $("#mcpServerList");
    if (!list || !state) return;
    const servers = Array.isArray(state.mcpServers) ? state.mcpServers : [];
    const blocked = mcpSettingsBusy();
    renderMcpAssignmentTarget();
    const assignmentSets = currentMcpAssignmentSets();
    $("#mcpServerCount").textContent = String(servers.length);
    $("#mcpActiveCount").textContent = String(servers.filter((server) => mcpAssignmentState(server.id, assignmentSets).active && (server.authType !== "api-key" || server.hasApiKey)).length);
    $("#addMcpServerButton").disabled = blocked;
    list.replaceChildren();
    if (!servers.length) {
      const empty = document.createElement("div");
      empty.className = "mcp-server-empty";
      const title = document.createElement("strong");
      title.textContent = localized("まだMCPサーバーはありません", "No MCP servers yet");
      const detail = document.createElement("small");
      detail.textContent = localized("URLを追加すると、キャラクターがWorkで外部ツールを使えるようになります。", "Add a URL to let your character use external tools in Work.");
      empty.append(title, detail);
      list.appendChild(empty);
      return;
    }
    for (const server of servers) {
      const result = mcpTestResults.get(server.id);
      const missingKey = server.authType === "api-key" && !server.hasApiKey;
      const assignment = mcpAssignmentState(server.id, assignmentSets);
      const article = document.createElement("article");
      article.className = `mcp-server-card${assignment.active ? "" : " is-disabled"}${result?.ok ? " is-ready" : result?.error || missingKey ? " is-error" : ""}`;

      const main = document.createElement("div");
      main.className = "mcp-server-main";
      const heading = document.createElement("div");
      heading.className = "mcp-server-heading";
      const name = document.createElement("h3");
      name.textContent = server.name;
      const auth = document.createElement("span");
      auth.className = "mcp-server-badge";
      auth.textContent = server.authType === "api-key" ? localized("APIキー", "API key") : localized("認証なし", "No auth");
      heading.append(name, auth);
      const url = document.createElement("code");
      url.className = "mcp-server-url";
      url.textContent = server.url;
      url.title = server.url;
      const status = document.createElement("p");
      status.className = "mcp-server-status";
      status.textContent = mcpResultText(server, result, assignment);
      main.append(heading, url, status);

      const side = document.createElement("div");
      side.className = "mcp-server-side";
      const toggle = document.createElement("label");
      toggle.className = "switch-row mcp-server-toggle";
      toggle.title = assignment.inherited
        ? localized("全キャラから外す", "Detach from all characters")
        : assignment.active ? localized("この相手から外す", "Detach from this target") : localized("この相手につける", "Attach to this target");
      const toggleCopy = document.createElement("span");
      const toggleTitle = document.createElement("strong");
      toggleTitle.textContent = assignment.inherited
        ? localized("全員共通でON", "On for everyone")
        : assignment.active ? localized("この相手でON", "On for this target") : localized("この相手でOFF", "Off for this target");
      const toggleHint = document.createElement("small");
      toggleHint.textContent = assignment.inherited
        ? localized("外すと全員でOFF", "Turning off affects everyone")
        : localized("次の会話から反映", "Applies next conversation");
      toggleCopy.append(toggleTitle, toggleHint);
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = assignment.active;
      // A session-only key disappears after restart. In that state an already
      // enabled server must still be switchable off without re-entering it.
      checkbox.disabled = mcpMutatingIds.has(server.id) || (missingKey && !assignment.active);
      checkbox.setAttribute("aria-label", toggle.title);
      checkbox.addEventListener("change", async () => {
        mcpMutatingIds.add(server.id);
        renderMcpServers();
        try {
          const selectedTarget = mcpAssignmentTarget();
          const target = !checkbox.checked && assignment.inherited ? { scope: "all", characterId: "" } : selectedTarget;
          state = await api.setMcpAssignment({ serverId: server.id, scope: target.scope, characterId: target.characterId, enabled: checkbox.checked });
          mcpTestResults.delete(server.id);
          syncUi();
          setStatus($("#mcpStatus"), checkbox.checked
            ? localized(`「${server.name}」をこの相手で使用します。`, `Enabled “${server.name}” for this target.`)
            : assignment.inherited
              ? localized(`「${server.name}」を全キャラクターから外しました。`, `Detached “${server.name}” from all characters.`)
              : localized(`「${server.name}」をこの相手から外しました。`, `Detached “${server.name}” from this target.`));
        } catch (error) {
          setStatus($("#mcpStatus"), error.message, true);
          state = await api.getState().catch(() => state);
          syncUi();
        } finally {
          mcpMutatingIds.delete(server.id);
          renderMcpServers();
        }
      });
      toggle.append(toggleCopy, checkbox, document.createElement("i"));
      side.append(toggle);

      const toolbar = document.createElement("div");
      toolbar.className = "mcp-server-toolbar";
      const testButton = document.createElement("button");
      testButton.className = "button button-secondary";
      testButton.type = "button";
      testButton.textContent = localized("接続確認", "Test");
      testButton.disabled = blocked || missingKey || mcpMutatingIds.has(server.id);
      testButton.addEventListener("click", () => testSavedMcpServer(server.id));
      const editButton = document.createElement("button");
      editButton.className = "button button-quiet";
      editButton.type = "button";
      editButton.textContent = localized("編集", "Edit");
      editButton.disabled = blocked || mcpMutatingIds.has(server.id);
      editButton.addEventListener("click", () => openMcpServerDialog(server));
      const removeButton = document.createElement("button");
      removeButton.className = "button button-quiet";
      removeButton.type = "button";
      removeButton.textContent = localized("削除", "Remove");
      removeButton.disabled = blocked || mcpMutatingIds.has(server.id);
      removeButton.addEventListener("click", () => removeSavedMcpServer(server));
      toolbar.append(testButton, editButton, removeButton);
      article.append(main, side, toolbar);
      list.appendChild(article);
    }
  }

  async function testSavedMcpServer(serverId, statusElement = $("#mcpStatus")) {
    const server = mcpServerById(serverId);
    if (!server || mcpMutatingIds.has(serverId)) return null;
    mcpMutatingIds.add(serverId);
    setStatus(statusElement, localized(`「${server.name}」へ接続しています…`, `Connecting to “${server.name}”…`));
    renderMcpServers();
    try {
      const result = await api.testMcpServer(serverId);
      mcpTestResults.set(serverId, result);
      const message = localized(
        `接続できました。${result.toolCount}個のツールを確認しました。`,
        `Connected. Found ${result.toolCount} tool(s).`,
      );
      setStatus(statusElement, message);
      return result;
    } catch (error) {
      mcpTestResults.set(serverId, { ok: false, error: error.message });
      setStatus(statusElement, error.message, true);
      return null;
    } finally {
      mcpMutatingIds.delete(serverId);
      renderMcpServers();
    }
  }

  async function removeSavedMcpServer(server) {
    if (!window.confirm(localized(
      `「${server.name}」を削除しますか？ 保存したAPIキーも端末から削除します。`,
      `Remove “${server.name}”? Its saved API key will also be deleted from this device.`,
    ))) return;
    mcpMutatingIds.add(server.id);
    renderMcpServers();
    try {
      state = await api.removeMcpServer(server.id);
      mcpTestResults.delete(server.id);
      syncUi();
      setStatus($("#mcpStatus"), localized(`「${server.name}」を削除しました。`, `Removed “${server.name}”.`));
    } catch (error) {
      setStatus($("#mcpStatus"), error.message, true);
    } finally {
      mcpMutatingIds.delete(server.id);
      renderMcpServers();
    }
  }

  async function saveMcpServerFromDialog() {
    const saveButton = $("#saveMcpServerButton");
    saveButton.disabled = true;
    saveButton.textContent = localized("保存中…", "Saving…");
    const apiKey = $("#mcpServerApiKeyInput").value.trim();
    const existingId = $("#mcpServerIdInput").value;
    const existing = mcpServerById(existingId);
    const payload = {
      id: existingId || undefined,
      name: $("#mcpServerNameInput").value.trim(),
      url: $("#mcpServerUrlInput").value.trim(),
      authType: $("#mcpServerAuthSelect").value,
      apiKeyHeader: $("#mcpServerHeaderInput").value.trim() || "Authorization",
      apiKeyPrefix: $("#mcpServerPrefixInput").value.trim(),
      enabled: existing ? existing.enabled !== false : true,
      ...(!existing ? { assignment: mcpAssignmentTarget() } : {}),
    };
    if (apiKey) payload.apiKey = apiKey;
    try {
      const saved = await api.saveMcpServer(payload);
      state = saved.state;
      $("#mcpServerIdInput").value = saved.serverId;
      $("#mcpServerApiKeyInput").value = "";
      syncMcpAuthFields();
      syncUi();
      const result = await testSavedMcpServer(saved.serverId, $("#mcpDialogStatus"));
      if (result) {
        closeMcpServerDialog({ returnFocus: true });
        setStatus($("#mcpStatus"), localized(
          `保存して接続できました。${result.toolCount}個のツールを次のChat・Work・Liveから利用できます。`,
          `Saved and connected. ${result.toolCount} tool(s) are available from the next Chat, Work, or Live session.`,
        ));
      }
    } catch (error) {
      setStatus($("#mcpDialogStatus"), error.message, true);
    } finally {
      saveButton.disabled = false;
      saveButton.textContent = localized("保存して接続確認", "Save and test");
    }
  }

  function bindFileDropZone(element, onFiles) {
    let dragDepth = 0;
    const containsFiles = (event) => [...(event.dataTransfer?.types || [])].includes("Files");
    element.addEventListener("dragenter", (event) => {
      if (!containsFiles(event)) return;
      event.preventDefault();
      dragDepth += 1;
      element.classList.add("is-drag-over");
    });
    element.addEventListener("dragover", (event) => {
      if (!containsFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    });
    element.addEventListener("dragleave", (event) => {
      if (!containsFiles(event)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) element.classList.remove("is-drag-over");
    });
    element.addEventListener("drop", (event) => {
      if (!containsFiles(event)) return;
      event.preventDefault();
      dragDepth = 0;
      element.classList.remove("is-drag-over");
      onFiles([...(event.dataTransfer?.files || [])]);
    });
  }

  function renderChatAttachments() {
    const list = $("#chatAttachmentList");
    list.replaceChildren();
    list.hidden = !chatAttachments.length;
    chatAttachments.forEach((attachment, index) => {
      const chip = document.createElement("span");
      chip.className = "chat-attachment-chip";
      const icon = document.createElement("span");
      icon.className = "ui-symbol ui-symbol-document";
      icon.setAttribute("aria-hidden", "true");
      const name = document.createElement("span");
      name.textContent = attachment.name;
      name.title = attachment.path;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.setAttribute("aria-label", localized(`${attachment.name}を外す`, `Remove ${attachment.name}`));
      remove.innerHTML = '<span class="ui-symbol ui-symbol-close" aria-hidden="true"></span>';
      remove.addEventListener("click", () => {
        chatAttachments.splice(index, 1);
        renderChatAttachments();
      });
      chip.append(icon, name, remove);
      list.appendChild(chip);
    });
  }

  function addChatAttachments(files) {
    const additions = [];
    for (const file of files) {
      let filePath = "";
      try { filePath = api.getPathForFile(file); } catch {}
      if (!filePath) continue;
      additions.push({ path: filePath, name: file.name || filePath.split(/[\\/]/).pop() || "file" });
    }
    const unique = new Map(chatAttachments.map((item) => [item.path.toLowerCase(), item]));
    additions.forEach((item) => unique.set(item.path.toLowerCase(), item));
    chatAttachments = [...unique.values()].slice(0, 8);
    renderChatAttachments();
    if (!additions.length) setStatus($("#chatStatus"), localized("ファイルの場所を取得できませんでした。", "Could not access the selected file path."), true);
    else if (unique.size > 8) setStatus($("#chatStatus"), localized("添付は8ファイルまでです。", "You can attach up to 8 files."), true);
    else setStatus($("#chatStatus"), localized(`${chatAttachments.length}件のファイルを添付しました。`, `${chatAttachments.length} file(s) attached.`));
  }

  function chatSkillRecords(query = "") {
    const normalizedQuery = String(query || "").trim().toLocaleLowerCase();
    const skills = (state?.skills?.installed || [])
      .filter((skill) => skill.health !== "missing")
      .filter((skill) => !normalizedQuery || [skill.name, skill.description, skill.sourceName]
        .some((value) => String(value || "").toLocaleLowerCase().includes(normalizedQuery)))
      .map((skill) => ({ ...skill, kind: "skill", pickerKey: `skill:${skill.id}` }));
    const assignments = state?.mcpAssignments || { all: [], characters: {} };
    const activeMcpIds = new Set([...(assignments.all || []), ...(assignments.characters?.[state?.characterId] || [])]);
    const mcps = (state?.mcpServers || [])
      .filter((server) => !normalizedQuery || [server.name, server.url, "mcp", "model context protocol"]
        .some((value) => String(value || "").toLocaleLowerCase().includes(normalizedQuery)))
      .map((server) => ({
        ...server,
        kind: "mcp",
        pickerKey: `mcp:${server.id}`,
        active: activeMcpIds.has(server.id),
        unavailable: server.authType === "api-key" && !server.hasApiKey,
      }));
    return [...skills, ...mcps]
      .sort((left, right) => Number(Boolean(right.active)) - Number(Boolean(left.active))
        || String(left.kind).localeCompare(String(right.kind)) || String(left.name).localeCompare(String(right.name)));
  }

  function renderChatSelectedSkills() {
    const list = $("#chatSelectedSkillList");
    const records = new Map((state?.skills?.installed || []).map((skill) => [skill.id, skill]));
    chatSelectedSkillIds = chatSelectedSkillIds.filter((id) => records.get(id)?.health !== "missing");
    list.replaceChildren();
    chatSelectedSkillIds.forEach((id) => {
      const skill = records.get(id);
      if (!skill) return;
      const chip = document.createElement("span");
      chip.className = "chat-attachment-chip is-skill";
      const icon = document.createElement("span");
      icon.className = "ui-symbol ui-symbol-sparkle";
      icon.setAttribute("aria-hidden", "true");
      const name = document.createElement("span");
      name.textContent = skill.name;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.setAttribute("aria-label", localized(`${skill.name}を今回の送信から外す`, `Remove ${skill.name} from this turn`));
      remove.innerHTML = '<span class="ui-symbol ui-symbol-close" aria-hidden="true"></span>';
      remove.addEventListener("click", () => {
        toggleChatSkill(id);
      });
      chip.append(icon, name, remove);
      list.appendChild(chip);
    });
    const mcpList = $("#chatSelectedMcpList");
    const mcpRecords = new Map((state?.mcpServers || []).map((server) => [server.id, server]));
    chatSelectedMcpServerIds = chatSelectedMcpServerIds.filter((id) => mcpRecords.has(id));
    mcpList.replaceChildren();
    chatSelectedMcpServerIds.forEach((id) => {
      const server = mcpRecords.get(id);
      const chip = document.createElement("span");
      chip.className = "chat-attachment-chip is-mcp";
      const icon = document.createElement("span");
      icon.className = "ui-symbol ui-symbol-mcp";
      icon.setAttribute("aria-hidden", "true");
      const name = document.createElement("span");
      name.textContent = server.name;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.setAttribute("aria-label", localized(`${server.name}を今回の送信から外す`, `Remove ${server.name} from this turn`));
      remove.innerHTML = '<span class="ui-symbol ui-symbol-close" aria-hidden="true"></span>';
      remove.addEventListener("click", () => toggleChatMcp(server.id));
      chip.append(icon, name, remove);
      mcpList.appendChild(chip);
    });
  }

  function renderChatSkillPicker() {
    const list = $("#chatSkillPickerList");
    const records = chatSkillRecords($("#chatSkillPickerSearch").value);
    chatSkillPickerIndex = Math.max(0, Math.min(chatSkillPickerIndex, Math.max(0, records.length - 1)));
    list.replaceChildren();
    if (!records.length) {
      const empty = document.createElement("p");
      empty.className = "composer-skill-empty";
      empty.textContent = localized("該当する拡張がありません。", "No matching extensions.");
      list.appendChild(empty);
      return;
    }
    records.forEach((record, index) => {
      const selected = record.kind === "mcp"
        ? chatSelectedMcpServerIds.includes(record.id)
        : chatSelectedSkillIds.includes(record.id);
      const button = document.createElement("button");
      button.type = "button";
      button.className = `composer-skill-option${record.kind === "mcp" ? " is-mcp" : ""}${index === chatSkillPickerIndex ? " is-keyboard-active" : ""}`;
      button.dataset.pickerKey = record.pickerKey;
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", String(selected));
      button.disabled = Boolean(record.unavailable);
      const icon = document.createElement("span");
      icon.className = `ui-symbol ${record.kind === "mcp" ? "ui-symbol-mcp" : "ui-symbol-sparkle"}`;
      icon.setAttribute("aria-hidden", "true");
      const copy = document.createElement("span");
      const name = document.createElement("strong");
      name.textContent = record.name;
      const description = document.createElement("small");
      description.textContent = record.kind === "mcp"
        ? record.url
        : record.description || record.sourceName || localized("端末に追加済み", "Installed on this device");
      copy.append(name, description);
      const status = document.createElement("em");
      status.textContent = record.unavailable
        ? localized("要設定", "Setup")
        : selected ? localized("選択中", "Selected") : record.active ? localized("使用中", "Active") : localized("今回のみ", "This turn");
      button.append(icon, copy, status);
      button.addEventListener("pointermove", () => {
        if (chatSkillPickerIndex === index) return;
        chatSkillPickerIndex = index;
        list.querySelectorAll(".composer-skill-option").forEach((candidate, candidateIndex) => candidate.classList.toggle("is-keyboard-active", candidateIndex === index));
      });
      button.addEventListener("click", () => toggleChatExtension(record));
      list.appendChild(button);
    });
  }

  function toggleChatExtension(record) {
    if (!record) return;
    if (record.kind === "mcp") toggleChatMcp(record.id);
    else toggleChatSkill(record.id);
  }

  function toggleChatSkill(skillId) {
    const removing = chatSelectedSkillIds.includes(skillId);
    if (!removing && realtimePeerConnection && state?.interactionMode !== "work") {
      setStatus($("#chatStatus"), localized("LiveでSkillを指定できるのはWorkモードだけです。", "Skills can be selected in Live Work only."), true);
      return;
    }
    if (removing) {
      chatSelectedSkillIds = chatSelectedSkillIds.filter((id) => id !== skillId);
    } else if (chatSelectedSkillIds.length >= 8) {
      setStatus($("#chatStatus"), localized("1回に指定できるSkillは8件までです。", "You can select up to 8 Skills per turn."), true);
      return;
    } else {
      chatSelectedSkillIds.push(skillId);
    }
    if (chatSkillTrigger) {
      const input = $("#chatInput");
      const before = input.value.slice(0, chatSkillTrigger.start);
      const after = input.value.slice(chatSkillTrigger.end);
      input.value = `${before}${after}`;
      input.setSelectionRange(before.length, before.length);
      closeChatAddPopover({ returnFocus: true });
    }
    renderChatSelectedSkills();
    renderChatSkillPicker();
    if (realtimePeerConnection && state?.interactionMode === "work") {
      api.setCodexRealtimeTurnSkills(chatSelectedSkillIds).catch((error) => {
        setStatus($("#chatStatus"), error.message, true);
      });
    }
  }

  async function toggleChatMcp(serverId) {
    const server = mcpServerById(serverId);
    if (!server) return;
    if (server.authType === "api-key" && !server.hasApiKey) {
      setStatus($("#chatStatus"), localized(`「${server.name}」のAPIキーをMCP設定で追加してください。`, `Add the API key for “${server.name}” in MCP settings.`), true);
      return;
    }
    const previous = [...chatSelectedMcpServerIds];
    if (chatSelectedMcpServerIds.includes(serverId)) {
      chatSelectedMcpServerIds = chatSelectedMcpServerIds.filter((id) => id !== serverId);
    } else if (chatSelectedMcpServerIds.length >= 8) {
      setStatus($("#chatStatus"), localized("1回に指定できるMCP接続は8件までです。", "You can select up to 8 MCP connections per turn."), true);
      return;
    } else {
      chatSelectedMcpServerIds.push(serverId);
    }
    if (chatSkillTrigger) {
      const input = $("#chatInput");
      const before = input.value.slice(0, chatSkillTrigger.start);
      const after = input.value.slice(chatSkillTrigger.end);
      input.value = `${before}${after}`;
      input.setSelectionRange(before.length, before.length);
      closeChatAddPopover({ returnFocus: true });
    }
    renderChatSelectedSkills();
    renderChatSkillPicker();
    if (realtimePeerConnection) {
      try {
        await api.setCodexRealtimeTurnMcp(chatSelectedMcpServerIds);
      } catch (error) {
        const reconnectRequired = /再接続|reconnect/i.test(String(error?.message || ""));
        if (!reconnectRequired) chatSelectedMcpServerIds = previous;
        renderChatSelectedSkills();
        renderChatSkillPicker();
        setStatus($("#chatStatus"), error.message, true);
      }
    }
  }

  function closeChatAddPopover({ returnFocus = false } = {}) {
    const popover = $("#chatAddPopover");
    if (popover.hidden) return;
    popover.hidden = true;
    $("#chatAddButton").setAttribute("aria-expanded", "false");
    chatSkillTrigger = null;
    if (returnFocus) $("#chatInput").focus({ preventScroll: true });
  }

  function openChatAddPopover({ query = "", trigger = null, focusSearch = true } = {}) {
    chatSkillTrigger = trigger;
    chatSkillPickerIndex = 0;
    $("#chatAddPopover").hidden = false;
    $("#chatAddButton").setAttribute("aria-expanded", "true");
    $("#chatSkillPickerSearch").value = query;
    renderChatSkillPicker();
    if (focusSearch) requestAnimationFrame(() => $("#chatSkillPickerSearch").focus({ preventScroll: true }));
  }

  function chatSkillTriggerAtCursor() {
    const input = $("#chatInput");
    const cursor = input.selectionStart;
    const before = input.value.slice(0, cursor);
    const match = before.match(/(?:^|[\s\n])([/@])([^\s/@]*)$/u);
    if (!match) return null;
    return { start: cursor - match[1].length - match[2].length, end: cursor, query: match[2] };
  }

  async function importPuruPuruFile(file) {
    if (!file) return;
    if (!/\.purupuru$/i.test(file.name)) {
      setStatus($("#purupuruImportStatus"), ".purupuruファイルを選択してください。", true);
      return;
    }
    if (file.size > 80 * 1024 * 1024) {
      setStatus($("#purupuruImportStatus"), ".purupuruは80MB以下にしてください。", true);
      return;
    }
    const button = $("#purupuruImportButton");
    button.disabled = true;
    setStatus($("#purupuruImportStatus"), `${file.name} を確認しています…`);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      state = await api.importPuruPuruCharacter({ bytes, fileName: file.name });
      syncUi();
      setStatus($("#purupuruImportStatus"), `${currentCharacter().name}を追加しました。`);
    } catch (error) {
      setStatus($("#purupuruImportStatus"), error.message, true);
    } finally {
      button.disabled = false;
    }
  }

  function selectGeneratorFile(file) {
    generatorFile = null;
    $("#avatarImageDrop").classList.remove("has-image");
    if (!file) {
      updateGeneratorProgress({ phase: "idle", message: "画像を選択してください。" });
      syncGeneratorUi();
      return;
    }
    if (!/^image\/(?:png|jpeg|webp)$/i.test(file.type) && !/\.(?:png|jpe?g|webp)$/i.test(file.name)) {
      updateGeneratorProgress({ phase: "error", message: "PNG・JPEG・WebP画像を選択してください。" });
      syncGeneratorUi();
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      updateGeneratorProgress({ phase: "error", message: "画像は15MB以下にしてください。" });
      syncGeneratorUi();
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      $("#avatarImagePreview").src = String(reader.result || "");
      $("#avatarImageDrop").classList.add("has-image");
    };
    reader.readAsDataURL(file);
    generatorFile = file;
    updateGeneratorProgress({ phase: "ready", message: `${file.name} を使用します。` });
    syncGeneratorUi();
  }

  function syncSherpaModelUi(model = {}) {
    const status = $("#sherpaModelStatus");
    const progress = $("#sherpaModelProgress");
    const download = $("#sherpaModelDownloadButton");
    const remove = $("#sherpaModelRemoveButton");
    const select = $("#sherpaModelSelect");
    const hint = $("#sherpaModelHint");
    if (!status || !progress || !download || !remove || !select || !hint) return;
    const models = Array.isArray(model.models) ? model.models : [];
    if (models.length) {
      select.replaceChildren(...models.map((item) => new Option(
        `${item.label}${item.recommended ? "（推奨）" : ""}${item.installed ? " · 導入済み" : ""}`,
        item.modelId,
      )));
      select.value = model.modelId || models[0].modelId;
    }
    const transfer = model.progress || {};
    const total = Number(transfer.totalBytes || model.downloadBytes) || 116_204_861;
    const received = Number(transfer.receivedBytes) || 0;
    if (model.downloading || transfer.phase === "downloading" || transfer.phase === "extracting") {
      progress.hidden = false;
      if (transfer.phase === "extracting") {
        progress.removeAttribute("value");
        status.textContent = "モデルを展開しています…";
      } else {
        const percent = Math.min(100, Math.round(received / total * 100));
        progress.value = percent;
        status.textContent = `モデルをダウンロードしています… ${percent}%`;
      }
    } else {
      progress.hidden = true;
      progress.value = 0;
      status.textContent = model.installed
        ? `${model.label || "日本語音声モデル"} · 利用できます`
        : "日本語音声モデルはまだダウンロードされていません。";
    }
    download.hidden = Boolean(model.installed);
    download.disabled = Boolean(model.downloading);
    remove.hidden = !model.installed;
    remove.disabled = Boolean(model.downloading);
    select.disabled = Boolean(model.downloading);
    const downloadMb = Math.max(1, Math.round(Number(model.downloadBytes || 0) / 1024 / 1024));
    download.textContent = `ダウンロード（約${downloadMb}MB）`;
    hint.textContent = `${model.description || "日本語音声認識モデル"}。初回ダウンロード約${downloadMb}MB。認識処理と音声データは端末内で完結します。`;
  }

  function syncSpeechEnhancementUi(model = state?.speechEnhancement || {}) {
    const local = ["streaming-local", "sherpa-onnx"].includes($("#speechInputProviderSelect").value);
    const toggle = $("#speechEnhancementToggle");
    $("#inworldSavaToggle").checked = state?.inworldSavaEnabled === true;
    $("#inworldSavaToggle").disabled = !local || state?.platform !== "win32" || Boolean(state?.maaiVapEnabled && state?.maaiVap?.installed);
    toggle.checked = state?.speechEnhancementEnabled === true;
    const progress = model.progress;
    const usable = model.installed || model.upgradeAvailable;
    toggle.disabled = !local || !usable || model.downloading;
    $("#speechEnhancementStatus").textContent = model.downloading
      ? localized("ノイズ低減モデルを準備しています…", "Preparing the noise reduction model…")
      : model.installed ? localized("RE-USEを使えます", "RE-USE is ready")
      : model.upgradeAvailable ? localized("モデルを再利用してspeech.cpp v0.12.0へ更新できます。", "Update to speech.cpp v0.12.0 using the existing model.")
      : localized("モデルと音声エンジンを追加します（約68MB）", "Add the model and speech engine (about 68 MB)");
    $("#speechEnhancementProgress").hidden = !model.downloading;
    $("#speechEnhancementProgress").value = Math.min(100, 100 * (progress?.receivedBytes || 0) / (progress?.totalBytes || model.downloadBytes || 1));
    $("#speechEnhancementDownloadButton").hidden = Boolean(model.installed);
    $("#speechEnhancementDownloadButton").disabled = model.downloading || model.supported === false;
    $("#speechEnhancementDownloadButton").textContent = model.upgradeAvailable
      ? localized("speech.cppを更新（約30MB）", "Update speech.cpp (about 30 MB)")
      : localized("モデルをダウンロード", "Download model");
    $("#speechEnhancementRemoveButton").hidden = !usable;
    $("#speechEnhancementRemoveButton").disabled = Boolean(model.downloading);
  }

  function syncStreamingSpeechModelUi(model = {}) {
    const status = $("#streamingSpeechModelStatus");
    const progress = $("#streamingSpeechModelProgress");
    const download = $("#streamingSpeechModelDownloadButton");
    const remove = $("#streamingSpeechModelRemoveButton");
    const select = $("#streamingSpeechModelSelect");
    const hint = $("#streamingSpeechModelHint");
    if (!status || !progress || !download || !remove || !select || !hint) return;
    const models = Array.isArray(model.models) ? model.models : [];
    const displayLabel = (item) => state?.language === "en" ? (item.labelEn || item.label) : item.label;
    const displayDescription = (item) => state?.language === "en" ? (item.descriptionEn || item.description) : item.description;
    const modelSize = item => Math.round(item.downloadBytes / 1_000_000) + " MB";
    if (models.length) {
      select.replaceChildren(...models.map(item => {
        let label = displayLabel(item);
        if (item.experimental) label += localized(" · 実験的", " · experimental");
        if (!item.bundled && item.installed) label += localized(" · 導入済み", " · installed");
        else if (!item.bundled && item.downloadBytes) label += localized(" · 初回約", " · download ~") + modelSize(item);
        return new Option(label, item.modelId);
      }));
      select.value = model.modelId || models[0].modelId;
    }
    const selected = models.find((item) => item.modelId === select.value) || model;
    const transfer = model.progress || {};
    const total = Number(transfer.totalBytes || selected.downloadBytes) || 1;
    const received = Number(transfer.receivedBytes) || 0;
    if (model.downloading || ["downloading", "extracting"].includes(transfer.phase)) {
      progress.hidden = false;
      if (transfer.phase === "extracting") {
        progress.removeAttribute("value");
        status.textContent = "モデルを展開しています…";
      } else {
        const percent = Math.min(100, Math.round(received / total * 100));
        progress.value = percent;
        status.textContent = `モデルをダウンロードしています… ${percent}%`;
      }
    } else {
      progress.hidden = true;
      progress.value = 0;
      status.textContent = !selected.supported
        ? "このOS・CPUでは利用できません。"
        : selected.installed ? `${displayLabel(selected) || localized("ストリーミング音声モデル", "Streaming speech model")} · ${localized("利用できます", "Ready")}`
          : "選択したモデルはまだダウンロードされていません。";
    }
    if (selected.bundled && !selected.installed) {
      status.textContent = localized("同梱モデルが見つかりません。アプリを再インストールしてください。", "Bundled model missing. Reinstall the app.");
    }
    download.hidden = selected.bundled || Boolean(selected.installed) || selected.supported === false;
    download.disabled = Boolean(model.downloading);
    remove.hidden = selected.bundled || !selected.installed;
    remove.disabled = Boolean(model.downloading);
    select.disabled = Boolean(model.downloading);
    if (selected.bundled) {
      hint.textContent = displayDescription(selected) + localized("。追加ダウンロードは不要です。音声は端末内で処理します。", ". No download required. Audio stays on this device.");
      return;
    }
    const size = modelSize(selected);
    download.textContent = localized(`ダウンロード（約${size}）`, `Download (about ${size})`);
    const sharedNote = selected.shared
      ? localized(" 従来のsherpa-onnx設定とモデルを共用し、削除も両方へ反映されます。", " It shares the model with the existing sherpa-onnx option; deleting it affects both.")
      : "";
    const downloadNote = selected.installed ? "" : localized("初回ダウンロード約" + size + "。", "First download about " + size + ". ");
    hint.textContent = displayDescription(selected) + localized("。", ". ") + downloadNote +
      localized("音声は端末内で処理します。", "Audio stays on this device.") + sharedNote;
  }

  function downloadSizeLabel(bytes) {
    const value = Number(bytes) || 0;
    if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)}GB`;
    return `${Math.max(1, Math.round(value / 1024 / 1024))}MB`;
  }

  function syncTtsSampleModelUi(prefix, model = {}) {
    const status = $(`#${prefix}ModelDownloadStatus`);
    const progress = $(`#${prefix}ModelDownloadProgress`);
    const download = $(`#${prefix}ModelDownloadButton`);
    const remove = $(`#${prefix}ModelRemoveButton`);
    const hint = $(`#${prefix}ModelDownloadHint`);
    if (!status || !progress || !download || !remove || !hint) return;
    const transfer = model.progress || {};
    const total = Number(transfer.totalBytes || model.downloadBytes) || 1;
    const received = Number(transfer.receivedBytes) || 0;
    const size = downloadSizeLabel(model.downloadBytes);
    if (model.downloading || ["verifying", "reusing", "downloading", "extracting"].includes(transfer.phase)) {
      progress.hidden = false;
      if (transfer.phase === "extracting") {
        progress.removeAttribute("value");
        setStatus(status, "モデルを展開しています…");
      } else if (transfer.phase === "verifying") {
        progress.removeAttribute("value");
        const current = transfer.currentFile ? ` · ${transfer.currentFile}` : "";
        setStatus(status, `${localized("既存モデルを検証しています…", "Verifying the existing model…")}${current}`);
      } else if (transfer.phase === "reusing") {
        const percent = Math.min(100, Math.round(received / total * 100));
        progress.value = percent;
        const current = transfer.currentFile ? ` · ${transfer.currentFile}` : "";
        setStatus(status, `${localized("変更のないモデルデータを再利用しています…", "Reusing unchanged model data…")} ${percent}%${current}`);
      } else {
        const percent = Math.min(100, Math.round(received / total * 100));
        progress.value = percent;
        const current = transfer.currentFile ? ` · ${transfer.currentFile}` : "";
        setStatus(status, `モデルをダウンロードしています… ${percent}%${current}`);
      }
    } else {
      progress.hidden = true;
      progress.value = 0;
      if (model.supported === false) setStatus(status, "このサンプルの自動導入はWindows版で利用できます。");
      else if (model.installed) setStatus(status, `${model.label || "サンプルモデル"} · 導入済み`);
      else if (model.upgradeAvailable) setStatus(status, localized("新しいバージョンを利用できます。", "An update is available."));
      else setStatus(status, "サンプルモデルはまだダウンロードされていません。");
    }
    download.hidden = Boolean(model.installed);
    download.disabled = Boolean(model.downloading) || model.supported === false;
    remove.hidden = !model.installed && !model.upgradeAvailable;
    remove.disabled = Boolean(model.downloading);
    const incrementalSize = downloadSizeLabel(model.incrementalDownloadBytes);
    const upgradeVersion = model.version || model.label;
    download.textContent = model.upgradeAvailable
      ? localized(`${upgradeVersion}へ更新（通常約${incrementalSize}）`, `Update to ${upgradeVersion} (usually about ${incrementalSize})`)
      : `ダウンロード（約${size}）`;
    hint.textContent = model.upgradeAvailable
      ? localized(`${model.description || "ローカル音声合成モデル"} 変更のない大容量ファイルはSHA-256検証後に再利用し、差分だけ取得します。`, `${model.description || "Local speech model"} Unchanged large files are reused after SHA-256 verification, and only the update is downloaded.`)
      : `${model.description || "ローカル音声合成モデル"} 初回ダウンロード約${size}。音声生成は端末内で完結します。`;
  }

  function setCodexModelOptions(select, selectedValue) {
    const value = String(selectedValue || "");
    const knownModels = { "gpt-6-astra": "GPT-6 Astra", "gpt-6-sol": "GPT-6 Sol", "gpt-6.1-terra": "GPT-6.1 Terra", "gpt-6-luna": "GPT-6 Luna" };
    select.replaceChildren(new Option("既定（GPT-6 Astra）", ""));
    for (const model of codexModels) {
      if (!model || typeof model.model !== "string" || !model.model.trim() || model.hidden) continue;
      if ([...select.options].some((option) => option.value === model.model)) continue;
      const label = Object.hasOwn(knownModels, model.model) ? knownModels[model.model] : model.displayName || model.model;
      const option = new Option(label, model.model);
      option.title = model.description || "";
      select.appendChild(option);
    }
    // Older Codex installations may omit newly released models from model/list.
    // Keep the explicit ID selectable without silently changing saved defaults.
    for (const [id, label] of Object.entries(knownModels)) {
      if ([...select.options].some((option) => option.value === id)) continue;
      const option = new Option(label, id);
      option.title = localized("利用にはCodex側のモデルアクセス権が必要です。", "Requires model access in your Codex account.");
      select.appendChild(option);
    }
    if (value && ![...select.options].some((option) => option.value === value)) {
      select.appendChild(new Option(`${value}（保存済み）`, value));
    }
    select.value = value;
  }

  async function refreshCodexModels() {
    const epoch = ++codexModelsRefreshEpoch;
    const loginEpoch = loginPollEpoch;
    const statuses = [$("#chatModelStatus"), $("#workModelStatus")];
    const isCurrent = () => epoch === codexModelsRefreshEpoch && loginEpoch === loginPollEpoch;
    const render = () => {
      for (const [selector, saved] of [["#codexChatModelInput", state.codexChatModel], ["#codexWorkModelInput", state.codexWorkModel]]) {
        const select = $(selector);
        // A catalog refresh must not undo a selection whose save is still pending.
        setCodexModelOptions(select, select.value ?? saved ?? state.codexModel ?? "");
      }
    };
    try {
      const models = await api.getCodexModels();
      if (!isCurrent()) return;
      codexModels = Array.isArray(models) ? models.filter((model) => typeof model?.model === "string" && model.model.trim() && !model.hidden) : [];
      render();
      for (const status of statuses) if (status.dataset.catalogError) {
        delete status.dataset.catalogError;
        setStatus(status, "");
      }
    } catch (error) {
      if (!isCurrent()) return;
      render();
      const message = localized("Codexのモデル一覧を取得できません", "Could not load Codex models") + ": " + error.message;
      for (const status of statuses) {
        status.dataset.catalogError = "true";
        setStatus(status, message, true);
      }
    }
  }

  function syncRealtimeVoiceUi() {
    const select = $("#realtimeVoiceSelect");
    const status = $("#realtimeVoiceStatus");
    if (!select || !status || !state) return;
    const selected = state.realtimeVoice || state.characterTts?.realtimeVoice || realtimeVoices.defaultVoice || "cove";
    select.replaceChildren();
    const addGroup = (impression, voices) => {
      if (!voices.length) return;
      const group = document.createElement("optgroup");
      group.label = `${impression}（声の印象）`;
      for (const voice of voices) {
        const profile = realtimeVoiceProfiles[voice];
        const display = `${voice.charAt(0).toUpperCase()}${voice.slice(1)} — ${profile?.description || "Realtime音声"}${voice === realtimeVoices.defaultVoice ? "（標準）" : ""}`;
        group.appendChild(new Option(display, voice));
      }
      select.appendChild(group);
    };
    for (const impression of ["男性寄り", "女性寄り", "中性的"]) {
      addGroup(impression, realtimeVoices.voices.filter((voice) => realtimeVoiceProfiles[voice]?.impression === impression));
    }
    if (![...select.options].some((option) => option.value === selected)) {
      select.appendChild(new Option(`${selected.charAt(0).toUpperCase()}${selected.slice(1)}（保存済み）`, selected));
    }
    select.value = selected;
    select.disabled = state.backend !== "codex" || state.speechInputProvider !== "realtime";
    if (state.backend !== "codex") setStatus(status, "Realtime音声はCodex app-server接続時に使用します。");
    else if (realtimeVoices.loaded) setStatus(status, `${realtimeVoices.voices.length}種類のRealtime音声を利用できます。`);
    else setStatus(status, "保存済みの声を表示しています。接続時に音声一覧を更新します。");
  }

  function updateRangeProgress(input) {
    const value = Number(input.value) || 0;
    const min = Number(input.min) || 0;
    const max = Number(input.max) || 100;
    input.style.setProperty("--range-progress", `${Math.max(0, Math.min(100, ((value - min) / Math.max(1, max - min)) * 100))}%`);
  }

  function syncBeatriceReadouts() {
    const values = [
      ["beatricePitchShift", (value) => `${value > 0 ? "+" : ""}${value.toFixed(2).replace(/\.00$/, "")} st`],
      ["beatriceFormantShift", (value) => `${value > 0 ? "+" : ""}${value.toFixed(2).replace(/\.00$/, "")} st`],
      ["beatriceOutputGain", (value) => `${value > 0 ? "+" : ""}${Math.round(value)} dB`],
      ["beatriceInputGain", (value) => `${value > 0 ? "+" : ""}${Math.round(value)} dB`],
      ["beatriceIntonation", (value) => value.toFixed(1)],
      ["beatricePitchCorrection", (value) => `${Math.round(value * 100)}%`],
    ];
    for (const [key, format] of values) {
      const input = $(`#${key}Input`);
      if (!input) continue;
      updateRangeProgress(input);
      $(`#${key}Output`).textContent = format(Number(input.value) || 0);
    }
  }

  function populateBeatriceVoices(modelId, preferredVoiceId) {
    const voiceSelect = $("#beatriceVoiceSelect");
    const model = (state.beatrice?.models || []).find((item) => item.id === modelId);
    voiceSelect.replaceChildren();
    for (const voice of model?.voices || []) voiceSelect.appendChild(new Option(`${voice.id} · ${voice.name}`, String(voice.id)));
    if (!voiceSelect.options.length) voiceSelect.appendChild(new Option(localized("声がありません", "No voices"), "0"));
    const selected = String(preferredVoiceId ?? 0);
    voiceSelect.value = [...voiceSelect.options].some((option) => option.value === selected)
      ? selected : voiceSelect.options[0].value;
    return model;
  }

  function appendBeatriceDescription(container, value) {
    const description = String(value || "").trim();
    container.replaceChildren();
    if (!description) {
      container.textContent = localized("TOMLにdescriptionの記載はありません。", "No description is provided in the TOML.");
      container.classList.add("is-empty");
      return;
    }
    container.classList.remove("is-empty");
    const urlPattern = /https?:\/\/[^\s<>"']+/g;
    let cursor = 0;
    for (const match of description.matchAll(urlPattern)) {
      if (match.index > cursor) container.append(document.createTextNode(description.slice(cursor, match.index)));
      let url = match[0];
      let trailing = "";
      while (/[.,;:!?、。）」』】》]$/.test(url)) {
        trailing = url.slice(-1) + trailing;
        url = url.slice(0, -1);
      }
      let safeUrl = null;
      try {
        const parsed = new URL(url);
        if (["https:", "http:"].includes(parsed.protocol) && !parsed.username && !parsed.password) safeUrl = parsed.toString();
      } catch {}
      if (safeUrl) {
        const link = document.createElement("a");
        link.href = safeUrl;
        link.textContent = url;
        link.addEventListener("click", (event) => {
          event.preventDefault();
          api.openExternalUrl(safeUrl).catch((error) => setStatus($("#beatriceStatus"), error.message, true));
        });
        container.append(link);
      } else container.append(document.createTextNode(url));
      if (trailing) container.append(document.createTextNode(trailing));
      cursor = match.index + match[0].length;
    }
    if (cursor < description.length) container.append(document.createTextNode(description.slice(cursor)));
  }

  function syncBeatriceDescriptionUi(model) {
    const card = $("#beatriceDescriptionCard");
    if (!model) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    const voiceId = Number($("#beatriceVoiceSelect").value) || 0;
    const voice = (model.voices || []).find((item) => item.id === voiceId) || model.voices?.[0] || null;
    $("#beatriceModelDescriptionTitle").textContent = [model.name || "Beatrice model", model.version].filter(Boolean).join(" · ");
    $("#beatriceVoiceDescriptionTitle").textContent = voice ? `${voice.id} · ${voice.name}` : localized("声がありません", "No voices");
    appendBeatriceDescription($("#beatriceModelDescription"), model.description);
    appendBeatriceDescription($("#beatriceVoiceDescription"), voice?.description);
  }

  function renderBeatriceModelLibrary(selectedModelId) {
    const list = $("#beatriceModelLibraryList");
    const models = state.beatrice?.models || [];
    list.replaceChildren();
    if (!models.length) {
      const empty = document.createElement("p");
      empty.className = "beatrice-model-empty";
      empty.textContent = localized("まだモデルがありません。Beatriceのモデルフォルダーを追加してください。", "No models yet. Add a Beatrice model folder.");
      list.appendChild(empty);
      return;
    }
    for (const model of models) {
      const row = document.createElement("div");
      row.className = "beatrice-model-row";
      row.classList.toggle("is-selected", model.id === selectedModelId);
      const copy = document.createElement("div");
      copy.className = "beatrice-model-copy";
      const title = document.createElement("strong");
      title.textContent = model.name || "Beatrice model";
      const detail = document.createElement("small");
      detail.textContent = [model.version, `${model.voices?.length || 0} voices`, model.ready ? "" : localized("参照切れ", "Missing")].filter(Boolean).join(" · ");
      copy.append(title, detail);
      const remove = document.createElement("button");
      remove.className = "beatrice-model-remove";
      remove.type = "button";
      const removeIcon = document.createElement("span");
      removeIcon.className = "ui-symbol ui-symbol-close";
      removeIcon.setAttribute("aria-hidden", "true");
      remove.appendChild(removeIcon);
      remove.title = localized("一覧から外す（元ファイルは削除しません）", "Remove reference (does not delete files)");
      remove.setAttribute("aria-label", `${title.textContent}${localized("を一覧から外す", ": remove reference")}`);
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        try {
          if (realtimePeerConnection || realtimeStarting) await stopCodexRealtimeVoice({ quiet: true });
          state = await api.removeBeatriceModel(model.id);
          syncUi();
          setStatus($("#beatriceLibraryStatus"), localized("モデルの参照を一覧から外しました。元ファイルは残っています。", "The model reference was removed. Its files remain untouched."));
        } catch (error) {
          remove.disabled = false;
          setStatus($("#beatriceLibraryStatus"), error.message, true);
        }
      });
      row.append(copy, remove);
      list.appendChild(row);
    }
  }

  function syncBeatriceUi() {
    const beatrice = state.beatrice || {};
    const models = beatrice.models || [];
    const conversion = state.realtimeVoiceConversion || state.characterTts?.realtimeVoiceConversion || "none";
    const live = state.backend === "codex" && state.speechInputProvider === "realtime";
    const selectedModelId = models.some((model) => model.id === state.beatriceModelId)
      ? state.beatriceModelId : beatrice.selectedModelId || models[0]?.id || "";
    const conversionSelect = $("#realtimeVoiceConversionSelect");
    const modelSelect = $("#beatriceModelSelect");
    const badge = $("#beatriceLibraryBadge");
    conversionSelect.value = conversion;
    conversionSelect.disabled = !live;
    $("#beatriceCharacterSettings").hidden = conversion !== "beatrice-v2";

    badge.classList.remove("is-ready", "is-warning");
    if (beatrice.ready) {
      badge.textContent = localized("利用可能", "Ready");
      badge.classList.add("is-ready");
    } else if (beatrice.installed || models.length) {
      badge.textContent = localized("要確認", "Needs attention");
      badge.classList.add("is-warning");
    } else badge.textContent = localized("未設定", "Not set");
    $("#beatriceInstallName").textContent = beatrice.installName || localized("フォルダー未選択", "No folder selected");
    if (!beatrice.installed) setStatus($("#beatriceLibraryStatus"), localized("公式サイトから取得したBeatrice 2の展開フォルダーを選択してください。", "Select the extracted Beatrice 2 folder downloaded from the official site."));
    else if (!beatrice.vstReady) setStatus($("#beatriceLibraryStatus"), localized("VST3が見つかりません。展開フォルダーを選び直してください。", "The VST3 is missing. Choose the extracted folder again."), true);
    else if (!models.length) setStatus($("#beatriceLibraryStatus"), localized("本体を確認しました。次にモデルを追加してください。", "Beatrice is ready. Add a model next."));
    else setStatus($("#beatriceLibraryStatus"), localized(`${models.length}件のモデルを参照しています。`, `${models.length} model${models.length === 1 ? "" : "s"} referenced.`));

    renderBeatriceModelLibrary(selectedModelId);
    modelSelect.replaceChildren();
    for (const model of models) modelSelect.appendChild(new Option(`${model.name}${model.version ? ` · ${model.version}` : ""}`, model.id));
    if (!modelSelect.options.length) modelSelect.appendChild(new Option(localized("モデル未追加", "No models added"), ""));
    modelSelect.value = selectedModelId;
    const selectedModel = populateBeatriceVoices(selectedModelId, state.beatriceVoiceId ?? state.characterTts?.beatriceVoiceId ?? 0);
    syncBeatriceDescriptionUi(selectedModel);

    const tuning = {
      beatricePitchShift: 0,
      beatriceFormantShift: 0,
      beatriceInputGain: 0,
      beatriceOutputGain: 0,
      beatriceIntonation: 1,
      beatricePitchCorrection: 0,
    };
    for (const [key, fallback] of Object.entries(tuning)) {
      $(`#${key}Input`).value = Number.isFinite(Number(state[key])) ? Number(state[key]) : fallback;
    }
    $("#beatricePitchCorrectionTypeSelect").value = Number(state.beatricePitchCorrectionType) === 1 ? "1" : "0";
    syncBeatriceReadouts();

    const controlsEnabled = live && conversion === "beatrice-v2" && Boolean(selectedModel?.ready) && beatrice.vstReady;
    modelSelect.disabled = !live || conversion !== "beatrice-v2" || !models.length;
    $("#beatriceVoiceSelect").disabled = !controlsEnabled || !(selectedModel?.voices?.length);
    $$("#beatriceCharacterSettings input, #beatriceCharacterSettings select, #beatriceCharacterSettings button")
      .filter((element) => element !== modelSelect && element !== $("#beatriceVoiceSelect"))
      .forEach((element) => { element.disabled = !controlsEnabled; });
    if (beatrice.ready && selectedModel) setStatus($("#beatriceStatus"), localized(`${selectedModel.name} · ${selectedModel.voices?.length || 0} voices`, `${selectedModel.name} · ${selectedModel.voices?.length || 0} voices`));
    else if (conversion === "beatrice-v2" && !beatrice.vstReady) setStatus($("#beatriceStatus"), localized("上のBeatrice本体を設定してください。", "Set up Beatrice above first."), true);
    else if (conversion === "beatrice-v2" && !models.length) setStatus($("#beatriceStatus"), localized("上の一覧へモデルを追加してください。", "Add a model to the library above."), true);
    else if (conversion === "beatrice-v2") setStatus($("#beatriceStatus"), localized("選択したモデルを確認できません。", "The selected model is unavailable."), true);
    else setStatus($("#beatriceStatus"), localized("必要な場合だけBeatrice 2でRealtime音声を変換できます。", "Use Beatrice 2 only when you want to convert Realtime audio."));
  }

  function syncLiveBadge() {
    if (state?.speechInputProvider !== "realtime") {
      $("#voiceRoutingBadge").textContent = localized("通常", "Standard");
      return;
    }
    const status = realtimePeerConnection?.connectionState === "connected" ? localized("接続中", "Connected")
      : realtimeStarting || realtimePeerConnection?.connectionState === "connecting" ? localized("接続しています…", "Connecting…")
      : liveAccount?.signedIn ? localized("待機中", "Idle") : localized("未接続", "Offline");
    $("#voiceRoutingBadge").textContent = "Live · " + status;
  }

  function syncCharacterOverview(live, issue) {
    const character = currentCharacter();
    $("#overviewName").textContent = character?.name || "";
    const personality = character?.personality || localized("標準プロフィール", "Default profile");
    $("#overviewPersonality").textContent = personality;
    $("#overviewPersonality").title = personality;
    const appearance = $("#characterAppearanceSelect").selectedOptions[0]?.textContent;
    $("#overviewAppearance").textContent = appearance || localized("標準の見た目", "Original appearance");
    const count = state.memories?.length || 0;
    $("#overviewMemories").textContent = count
      ? localized(count + "件を確認", count + (count === 1 ? " memory" : " memories"))
      : localized("まだありません", "No memories yet");
    $("#overviewVoice").textContent = $("#voiceRoutingTitle").textContent + (live ? ""
      : !state.ttsEnabled ? localized(" · 読み上げオフ", " · Read aloud off")
      : issue ? localized(" · 要準備", " · Setup needed") : "");
  }

  function syncVoiceRoutingUi() {
    const live = state.backend === "codex" && state.speechInputProvider === "realtime";
    const standardPanel = $("#standardTtsSettings");
    const providerNames = {
      system: localized("Windows標準", "Windows system voice"),
      "style-bert-vits2": "Style-Bert-VITS2",
      "supertonic-3": "Supertonic 3",
      "chibi-tts": "Chibi TTS",
      "speech-cpp": nativeTtsLabel(),
      "sbv2-jp-extra": "Style-Bert-VITS2 JP-Extra",
    };
    syncLiveBadge();
    $("#voiceRoutingTitle").textContent = live
      ? `GPT-Live · ${(state.realtimeVoice || "cove").replace(/^./, (value) => value.toUpperCase())}${state.realtimeVoiceConversion === "beatrice-v2" ? " → Beatrice 2" : ""}`
      : `${providerNames[state.ttsProvider] || "通常TTS"}${state.ttsEnabled ? " · 読み上げON" : " · 読み上げOFF"}`;
    const liveTextAutoStart = state.realtimeAutoStartOnText !== false;
    const livePetAutoStart = state.realtimeAutoStartOnPet === true;
    $("#voiceRoutingDescription").textContent = live
      ? liveTextAutoStart && livePetAutoStart
        ? localized("テキスト送信またはキャラタップでマイク付きLiveを開始し、この声で返します。", "Sending text or tapping the character starts Live with the microphone and replies in this voice.")
        : liveTextAutoStart
          ? localized("テキスト送信でマイク付きLiveを開始します。タップは未接続時のみ通常TTSです。", "Sending text starts Live with the microphone. Taps use standard TTS only while disconnected.")
          : livePetAutoStart
            ? localized("キャラタップでマイク付きLiveを開始します。テキストは未接続時のみ通常TTSです。", "Tapping the character starts Live with the microphone. Text uses standard TTS only while disconnected.")
            : localized("音声ボタンでLiveを開始します。未接続時のテキストとタップは通常TTSです。", "Use the voice button to start Live. Text and taps use standard TTS while disconnected.")
      : localized("通常会話の返答をこの音声方式で読み上げます。", "This synthesizer reads standard conversation replies aloud.");
    const liveDetails = $("#liveVoiceDetails");
    const standardDetails = $("#standardVoiceDetails");
    const activeDetails = live ? liveDetails : standardDetails;
    const inactiveDetails = live ? standardDetails : liveDetails;
    const route = live ? "live" : "standard";
    const voiceCard = $("#characterVoiceCard");
    $("#standardRoute").setAttribute("aria-pressed", String(!live));
    $("#liveRoute").setAttribute("aria-pressed", String(live));
    $("#ttsTestButton").hidden = live;
    $("#ttsToggle").closest("label").hidden = live;
    $("#voiceChoices").hidden = live;
    const issue = state.voicePreviewIssue || state.ttsSetupIssue;
    $("#voicePreparation").hidden = live || !issue;
    $("#ttsTestButton").disabled = Boolean(issue);
    $("#continueText").hidden = state.voiceSetupSkipped || !state.ttsEnabled;
    const model = selectedNativeModel();
    const sample = state.speechCpp?.[model.sample];
    const size = sample?.installed ? localized("導入済み", "Installed") : sample?.downloadBytes ? downloadSizeLabel(sample.downloadBytes) : "";
    const chibiName = state.chibiVoice === "kohaku" ? localized("コハク（試作）", "Kohaku (experimental)")
      : state.chibiVoice === "yamato" ? "Yamato" : "Mio";
    $("#chibiVoiceInfo").textContent = "Chibi TTS · " + chibiName + localized(" · 日本語・追加取得なし", " · Japanese, no download");
    const name = state.ttsProvider === "chibi-tts" ? "Chibi TTS · " + chibiName
      : state.ttsProvider === "speech-cpp" ? model.label + (state.speechCpp?.runtime === "irodori-cpu" ? " · irodori-cpu" : "") : providerNames[state.ttsProvider];
    const voiceKey = JSON.stringify([state.characterId, route, state.ttsProvider, state.chibiVoice, state.chibiSpeed, state.speechCppModelVariant, state.speechCppRuntime, state.irodoriMode, state.irodoriVoiceId]);
    if (voiceCard.dataset.voiceKey !== voiceKey) {
      if (previewButton) stopSpeechPlayback({ stopDevice: false });
      setStatus($("#ttsStatus"), "");
      setStatus($("#firstPreviewStatus"), "");
      voiceCard.dataset.voiceKey = voiceKey;
    }
    const ready = state.speechCpp?.modelReady && state.speechCpp?.referenceReady;
    const referenceStatus = !state.speechCpp?.modelReady ? size
      : !state.speechCpp.referenceReady ? localized("参照音声が必要です", "Add a reference recording")
      : localized("準備完了", "Ready");
    $("#referenceVoiceInfo").textContent = ["Irodori v5", referenceStatus].filter(Boolean).join(" · ");
    $("#referenceVoicePreview").disabled = !ready;
    $("#referenceVoicePreview").title = ready ? "" : referenceStatus;
    const isReference = state.ttsProvider === "speech-cpp" && state.speechCpp?.referenceRequired !== false;
    for (const [id, selected] of [["chibiVoiceChoice", state.ttsProvider === "chibi-tts"], ["referenceVoiceChoice", isReference]]) {
      const needsSetup = id === "referenceVoiceChoice" && !ready;
      const button = $("#" + id);
      button.disabled = selected && !needsSetup;
      button.textContent = needsSetup && !selected ? localized("切り替えて準備", "Switch and set up")
        : needsSetup ? localized("準備する", "Set up") : selected
        ? localized("使用中", "In use") : localized("この声を使う", "Use voice");
    }
    if (!live) {
      $("#voiceRoutingTitle").textContent = name;
      $("#voiceRoutingDescription").textContent = issue?.message || (state.ttsEnabled
        ? localized("読み上げオン", "Read aloud on") : localized("読み上げオフ · 試聴できます", "Read aloud off · Preview available"));
    }
    syncCharacterOverview(live, issue);
    $("#liveVoiceEnableHint").hidden = live;
    $("#standardVoiceEnableHint").hidden = !live;
    if (voiceCard.dataset.route !== route) {
      if (inactiveDetails.nextElementSibling === activeDetails) inactiveDetails.before(activeDetails);
      activeDetails.open = false;
      $("#voiceChoices").open = false;
      inactiveDetails.open = false;
      voiceCard.dataset.route = route;
    }
    inactiveDetails.hidden = true;
    activeDetails.hidden = false;
    liveDetails.classList.toggle("is-active", live);
    standardDetails.classList.toggle("is-active", !live);
    standardPanel.disabled = live;
    $("#realtimeVoiceSelect").disabled = !live;
    $("#realtimeAutoStartSettings").classList.toggle("is-disabled", !live);
    $("#realtimeAutoStartOnTextToggle").disabled = !live;
    $("#realtimeAutoStartOnPetToggle").disabled = !live;
  }

  async function refreshRealtimeVoices() {
    try {
      const result = await api.getRealtimeVoices();
      realtimeVoices = {
        voices: Array.isArray(result?.voices) ? result.voices : [],
        defaultVoice: result?.defaultVoice || "cove",
        loaded: true,
      };
      syncRealtimeVoiceUi();
    } catch (error) {
      syncRealtimeVoiceUi();
      setStatus($("#realtimeVoiceStatus"), `音声一覧を取得できません: ${error.message}`, true);
    }
  }

  function settingsPanel(page) {
    return $$("[data-page-panel]").find((panel) => panel.dataset.pagePanel === page);
  }

  function settingsPageLabel(panel) {
    const page = panel.dataset.pagePanel;
    const group = panel.closest("[data-settings-group]");
    const category = group?.dataset.settingsGroup || page;
    const primary = $$(".nav-tab").find((button) => button.dataset.page === category)?.textContent.trim();
    const secondary = group && [...group.querySelectorAll(".settings-subnav button")].find((button) => button.dataset.page === page)?.textContent.trim();
    return secondary ? [primary, secondary].join(" › ") : primary || page;
  }

  // Read labels once, before forms acquire user-entered data or dynamic choices.
  const settingsFieldLabels = new Map();
  for (const label of $$("[data-page-panel]:not([data-page-panel='chat']) label")) {
    const field = label.control;
    if (!field?.id || field.type === "hidden") continue;
    const title = label.querySelector("strong")?.textContent.trim()
      || [...label.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent.trim()).filter(Boolean).join(" ");
    if (!title) continue;
    const choices = [...(field.options || [])].flatMap((option) => {
      const choice = option.textContent.trim();
      return [choice, i18n.translateText(choice, "en")];
    });
    settingsFieldLabels.set("#" + CSS.escape(field.id), { ja: title, en: i18n.translateText(title, "en"), choices: choices.join(" ") });
  }
  const searchIndex = settingsSearchItems.map((item) => {
    const label = settingsFieldLabels.get(item.target);
    settingsFieldLabels.delete(item.target);
    return { ...item, label };
  }).concat([...settingsFieldLabels].map(([target, label]) => ({ target, ...label, field: true })));

  function closeSettingsSearch({ clear = false } = {}) {
    const input = $("#settingsSearchInput");
    if (clear) input.value = "";
    $("#settingsSearchResults").hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    settingsSearchMatches = [];
    settingsSearchActiveIndex = -1;
  }

  function setSettingsSearchActive(index) {
    const buttons = $$("#settingsSearchResults .settings-search-result");
    if (!buttons.length) return;
    settingsSearchActiveIndex = (index + buttons.length) % buttons.length;
    buttons.forEach((button, buttonIndex) => {
      const active = buttonIndex === settingsSearchActiveIndex;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
      if (active) {
        $("#settingsSearchInput").setAttribute("aria-activedescendant", button.id);
        button.scrollIntoView({ block: "nearest" });
      }
    });
  }

  function jumpToSettingsTarget(source, fallback) {
    const panel = source.closest("[data-page-panel]");
    if (!panel || !showPage(panel.dataset.pagePanel)) return;
    if (source.closest("#standardVoiceDetails[hidden], #liveVoiceDetails[hidden]")) source = $("#voiceRoute");
    const hidden = source.closest("[hidden]");
    let target = hidden ? fallback || hidden.closest(".card") || panel : source;
    if (target.matches(":disabled") && target.closest("#standardTtsSettings:disabled")) {
      target = $("#standardVoiceEnableHint button");
    }
    if (target.matches("details")) target.open = true;
    for (let details = target.parentElement?.closest("details"); details; details = details.parentElement?.closest("details")) {
      details.open = true;
    }
    const heading = target.matches("details") ? target.querySelector(":scope > summary")
      : target.matches(".card, section, .backend-grid, .character-section-heading") ? target.querySelector("h2, h3, h4, legend")
      : null;
    const control = heading || (target.disabled ? target.closest("label") : null) || target;
    if (control.tabIndex < 0) control.tabIndex = -1;
    control.focus({ preventScroll: true });
    const destination = target.closest(".switch-row") || target;
    destination.classList.remove("settings-focus-flash");
    requestAnimationFrame(() => {
      if (!panel.classList.contains("is-active")) return;
      const scroller = $(".main-panel");
      const header = panel.closest("[data-settings-group]")?.querySelector(".settings-group-header")
        || panel.querySelector(".page-header");
      const offset = header?.offsetHeight || 0;
      const top = destination.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      scroller.scrollTo({
        top: scroller.scrollTop + top - offset - 14,
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
      destination.classList.add("settings-focus-flash");
      setTimeout(() => destination.classList.remove("settings-focus-flash"), 1100);
    });
  }

  function navigateToSetting(item) {
    closeSettingsSearch({ clear: true });
    jumpToSettingsTarget(item.source, item.fallback && $(item.fallback));
  }

  function renderSettingsSearch(query = "") {
    const results = $("#settingsSearchResults");
    const input = $("#settingsSearchInput");
    const terms = query.normalize("NFKC").toLowerCase().trim().split(/\s+/).filter(Boolean);
    const matching = searchIndex.flatMap((item) => {
      if (!terms.length && !item.popular) return [];
      const source = $(item.target);
      const panel = source?.closest("[data-page-panel]");
      if (!panel || (item.field && (panel.contains(source.closest("[hidden]")) || source.matches(":disabled")))) return [];
      const page = settingsPageLabel(panel);
      const titles = [item.ja, item.en, item.label?.ja, item.label?.en].filter(Boolean)
        .map((title) => title.normalize("NFKC").toLowerCase());
      const title = titles.join(" ");
      const text = [title, item.keywords, item.choices, item.label?.choices, page].join(" ").normalize("NFKC").toLowerCase();
      if (!terms.every((term) => text.includes(term))) return [];
      const rank = (titles.includes(terms.join(" ")) ? 2 : 0) + terms.filter((term) => title.includes(term)).length;
      return [{ ...item, source, page, rank }];
    });
    settingsSearchMatches = matching.sort((first, second) => second.rank - first.rank).slice(0, 8);
    settingsSearchActiveIndex = -1;
    input.removeAttribute("aria-activedescendant");
    results.replaceChildren();
    if (!settingsSearchMatches.length) {
      const empty = document.createElement("p");
      empty.className = "settings-search-empty";
      empty.setAttribute("role", "status");
      empty.textContent = localized("一致する設定がありません", "No matching settings");
      results.appendChild(empty);
    } else {
      settingsSearchMatches.forEach((item, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.id = "settingsSearchResult-" + index;
        button.tabIndex = -1;
        button.className = "settings-search-result";
        button.setAttribute("role", "option");
        button.setAttribute("aria-selected", "false");
        const title = document.createElement("strong");
        title.textContent = localized(item.ja, item.en);
        const page = document.createElement("small");
        page.textContent = item.page;
        button.append(title, page);
        button.addEventListener("pointerenter", () => setSettingsSearchActive(index));
        button.addEventListener("click", () => navigateToSetting(item));
        results.appendChild(button);
      });
    }
    results.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  function showPage(name) {
    if (name === "voice-input") {
      jumpToSettingsTarget($("#recognitionDetails"));
      return true;
    }
    if (name !== "voice") {
      stopMicTest();
      $("#micResult").textContent = "";
    }
    const panel = settingsPanel(name);
    if (!panel) return false;
    const scroller = $(".main-panel");
    const previous = $("[data-page-panel].is-active")?.dataset.pagePanel;
    const group = panel.closest("[data-settings-group]");
    const category = group?.dataset.settingsGroup || name;
    if (previous && previous !== name) sessionStorage.setItem("charadock.pageScroll." + previous, String(scroller.scrollTop));
    sessionStorage.setItem("charadock.activePage", name);
    $$("[data-settings-group]").forEach((element) => { element.hidden = element !== group; });
    $$(".nav-tab, .settings-subnav button").forEach((button) => {
      const active = button.dataset.page === (button.classList.contains("nav-tab") ? category : name);
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    $$("[data-page-panel]").forEach((element) => {
      element.classList.toggle("is-active", element === panel);
      element.setAttribute("aria-hidden", String(element !== panel));
    });
    if (previous !== name) {
      scroller.scrollTop = Number(sessionStorage.getItem("charadock.pageScroll." + name)) || 0;
      if (name === "connection" || name === "work") void refreshCodexModels();
      if (name === "support" && !lastDiagnostics) void refreshSupportDiagnostics();
      if (name === "skills" && !trustedSkillCatalogLoaded) void loadTrustedSkills();
    }
    return true;
  }

  function appendMessage(role, text, thinking = false, scroll = true) {
    const article = document.createElement("article");
    article.className = `message is-${role}${thinking ? " is-thinking" : ""}`;
    const avatar = document.createElement("span");
    avatar.className = "message-avatar";
    const character = currentCharacter();
    avatar.textContent = role === "user" ? "YOU" : [...(character?.name || "AI")][0];
    const content = document.createElement("div");
    const label = document.createElement("small");
    label.textContent = role === "user" ? "あなた" : character?.name || "キャラクター";
    const paragraph = document.createElement("p");
    paragraph.textContent = text;
    content.append(label, paragraph);
    article.append(avatar, content);
    $("#chatLog").appendChild(article);
    if (scroll) $("#chatLog").scrollTop = $("#chatLog").scrollHeight;
    return article;
  }

  function renderConversationHistory(entries = []) {
    const log = $("#chatLog");
    log.historyKey = "";
    log.replaceChildren();
    const history = Array.isArray(entries) ? entries : [];
    if (!history.length) {
      appendMessage("assistant", localized("こんにちは。今日は何をしようか？", "Hi! What would you like to do today?"));
      return;
    }
    for (const entry of history) {
      if (!["user", "assistant"].includes(entry?.role) || !String(entry?.text || "").trim()) continue;
      appendMessage(entry.role, String(entry.text));
    }
    log.scrollTop = log.scrollHeight;
  }

  function workStatusLabel(status) {
    const labels = state?.language === "en"
      ? { "needs-input": "Waiting for you", running: "Running", stopping: "Stopping", completed: "Completed", interrupted: "Stopped", failed: "Error" }
      : { "needs-input": "操作待ち", running: "作業中", stopping: "中断中", completed: "完了", interrupted: "中断", failed: "エラー" };
    return labels[status] || status;
  }

  function formatHistoryTime(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    return date.toLocaleString(state?.language === "en" ? "en-US" : "ja-JP", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function closeArtifactPreview() {
    const panel = $("#artifactPreview");
    panel.hidden = true;
    $("#artifactPreviewBody").replaceChildren();
    activeArtifactPreview = null;
    activeArtifactPreviewData = null;
  }

  function webFrameworkLabel(value) {
    return ({ nextjs: "Next.js", vite: "Vite", nuxt: "Nuxt", astro: "Astro", sveltekit: "SvelteKit", "node-web": "Web app" })[value] || "Web app";
  }

  function webPreviewLogs(server = {}) {
    const details = document.createElement("details");
    details.className = "web-preview-logs";
    const summary = document.createElement("summary");
    summary.textContent = localized("起動ログ", "Server logs");
    const pre = document.createElement("pre");
    pre.textContent = (server.logs || []).join("\n") || localized("ログはまだありません。", "No logs yet.");
    details.append(summary, pre);
    return details;
  }

  function renderDynamicWebPreview(preview, body) {
    const project = preview.project || {};
    const server = preview.server || { status: "idle", logs: [] };
    const running = server.status === "running";
    const busy = ["starting", "stopping"].includes(server.status);
    if (running) {
      const live = document.createElement("div");
      live.className = "web-live-preview";
      const frame = document.createElement("iframe");
      frame.title = `${project.name || preview.name} · Live preview`;
      frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
      frame.src = server.url;
      const footer = document.createElement("footer");
      const status = document.createElement("span");
      status.className = "web-preview-running";
      status.textContent = `${webFrameworkLabel(project.framework)} · ${localized("ライブ更新中", "Live updating")}`;
      const stop = document.createElement("button");
      stop.type = "button";
      stop.className = "button button-quiet";
      stop.textContent = localized("停止", "Stop");
      stop.addEventListener("click", async () => { stop.disabled = true; await api.stopWebPreview().catch((error) => setStatus($("#chatStatus"), error.message, true)); });
      footer.append(status, stop);
      live.append(frame, footer, webPreviewLogs(server));
      body.appendChild(live);
      return;
    }

    const card = document.createElement("section");
    card.className = "web-preview-launch";
    const mark = document.createElement("span");
    mark.className = "web-preview-framework";
    mark.textContent = webFrameworkLabel(project.framework).slice(0, 2);
    const intro = document.createElement("div");
    const eyebrow = document.createElement("p");
    eyebrow.className = "eyebrow";
    eyebrow.textContent = webFrameworkLabel(project.framework);
    const title = document.createElement("h3");
    title.textContent = project.name || preview.name || localized("動的Webアプリ", "Dynamic web app");
    const description = document.createElement("p");
    description.textContent = localized(
      "開発サーバーをローカルで起動し、変更をFast Refreshでこの画面へ反映します。",
      "Start the local development server and show Fast Refresh changes here.",
    );
    intro.append(eyebrow, title, description);
    const controls = document.createElement("div");
    controls.className = "web-preview-launch-controls";
    const scriptLabel = document.createElement("label");
    scriptLabel.append(document.createTextNode(localized("起動スクリプト", "Start script")));
    const scriptSelect = document.createElement("select");
    for (const script of project.scripts || []) {
      const option = document.createElement("option");
      option.value = script;
      option.textContent = `${project.packageManager || "npm"} run ${script}`;
      scriptSelect.appendChild(option);
    }
    scriptSelect.value = project.preferredScript || project.scripts?.[0] || "dev";
    scriptLabel.appendChild(scriptSelect);
    const runtimeLabel = document.createElement("label");
    runtimeLabel.append(document.createTextNode(localized("実行環境", "Runtime")));
    const runtimeSelect = document.createElement("select");
    const runtimeLabels = { auto: localized("自動", "Auto"), windows: "Windows Node.js", wsl: "WSL Node.js" };
    for (const runtime of project.runtimeOptions || ["auto"]) {
      const option = document.createElement("option");
      option.value = runtime;
      option.textContent = runtimeLabels[runtime] || runtime;
      runtimeSelect.appendChild(option);
    }
    runtimeSelect.value = project.runtime || "auto";
    runtimeLabel.appendChild(runtimeSelect);
    controls.append(scriptLabel, runtimeLabel);
    const command = document.createElement("code");
    const refreshCommand = () => {
      const hostFlag = project.framework === "nextjs" ? "--hostname" : "--host";
      command.textContent = `${runtimeSelect.value === "wsl" ? "WSL · " : ""}${project.packageManager || "npm"} run ${scriptSelect.value} -- ${hostFlag} 127.0.0.1 --port <auto>`;
    };
    scriptSelect.addEventListener("change", refreshCommand);
    runtimeSelect.addEventListener("change", refreshCommand);
    refreshCommand();
    const note = document.createElement("p");
    note.className = `web-preview-readiness${project.dependenciesReady ? " is-ready" : " is-warning"}`;
    note.textContent = project.dependenciesReady
      ? localized("依存パッケージを確認しました。外部通信はプロジェクトの実装に従います。", "Dependencies are present. External requests follow the project's implementation.")
      : localized("依存パッケージが見つかりません。インストールは自動実行せず、起動に失敗した場合はログへ表示します。", "Dependencies were not found. CharaDock will not install them automatically; startup errors appear in the log.");
    const start = document.createElement("button");
    start.type = "button";
    start.className = "button button-primary";
    start.textContent = busy ? localized("起動しています…", "Starting…") : localized("ライブプレビューを起動", "Start live preview");
    start.disabled = busy;
    start.addEventListener("click", async () => {
      const confirmed = window.confirm(localized(
        `選択中のプロジェクトで次のコマンドを実行します。\n\n${command.textContent}\n\n依存関係のインストールは行いません。起動しますか？`,
        `Run this command in the selected project?\n\n${command.textContent}\n\nDependencies will not be installed automatically.`,
      ));
      if (!confirmed || !activeArtifactPreview) return;
      start.disabled = true;
      try {
        const next = await api.startWebPreview({ ...activeArtifactPreview, projectId: project.id, script: scriptSelect.value, runtime: runtimeSelect.value });
        if (activeArtifactPreviewData?.project?.id === project.id) {
          activeArtifactPreviewData.server = next;
          renderArtifactPreview(activeArtifactPreviewData);
        }
      } catch (error) {
        setStatus($("#chatStatus"), error.message, true);
        const current = await api.getWebPreview().catch(() => ({ status: "error", error: error.message, logs: [] }));
        if (activeArtifactPreviewData?.project?.id === project.id) {
          activeArtifactPreviewData.server = current;
          renderArtifactPreview(activeArtifactPreviewData);
        }
      }
    });
    card.append(mark, intro, controls, command, note, start);
    if (server.error) {
      const error = document.createElement("p");
      error.className = "web-preview-error";
      error.textContent = server.error;
      card.appendChild(error);
    }
    if (busy || server.error || server.logs?.length) card.appendChild(webPreviewLogs(server));
    body.appendChild(card);
  }

  const artifactLanguageAliases = Object.freeze({
    js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript",
    ts: "typescript", tsx: "typescript", html: "xml", htm: "xml", svg: "xml",
    yml: "yaml", md: "markdown", markdown: "markdown", sh: "bash", ps1: "powershell",
    bat: "dos", py: "python", rb: "ruby", rs: "rust", kt: "kotlin",
    h: "c", cpp: "cpp", hpp: "cpp", scss: "scss", jsonc: "json",
  });

  function renderHighlightedArtifact(preview) {
    const source = String(preview.text || "");
    const requested = artifactLanguageAliases[preview.language] || String(preview.language || "plaintext").toLowerCase();
    const language = window.hljs?.getLanguage?.(requested) ? requested : "plaintext";
    const wrapper = document.createElement("section");
    wrapper.className = "artifact-code-preview";
    const toolbar = document.createElement("header");
    const label = document.createElement("span");
    label.textContent = language === "plaintext" ? localized("テキスト", "Plain text") : language;
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = localized("コピー", "Copy");
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(source);
        copy.textContent = localized("コピーしました", "Copied");
        setTimeout(() => { copy.textContent = localized("コピー", "Copy"); }, 1400);
      } catch (error) { setStatus($("#chatStatus"), error.message, true); }
    });
    toolbar.append(label, copy);
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.className = `hljs language-${language}`;
    try {
      code.innerHTML = language === "plaintext" || !window.hljs
        ? window.hljs?.highlight(source, { language: "plaintext", ignoreIllegals: true }).value || ""
        : window.hljs.highlight(source, { language, ignoreIllegals: true }).value;
      if (!window.hljs) code.textContent = source;
    } catch { code.textContent = source; }
    pre.appendChild(code);
    wrapper.append(toolbar, pre);
    return wrapper;
  }

  function sameRunArtifactUrl(value, preview) {
    if (!value || !preview.url) return null;
    try {
      const base = new URL(preview.url);
      const resolved = new URL(value, base);
      return resolved.protocol === "charadock-artifact:" && resolved.hostname === base.hostname ? resolved : null;
    } catch { return null; }
  }

  function renderMarkdownArtifact(preview) {
    if (typeof window.markdownit !== "function" || !window.DOMPurify) return renderHighlightedArtifact(preview);
    const markdown = window.markdownit({
      html: false,
      linkify: true,
      typographer: true,
      highlight(source, requested) {
        const language = artifactLanguageAliases[requested] || String(requested || "plaintext").toLowerCase();
        if (window.hljs?.getLanguage?.(language)) {
          try { return `<pre><code class="hljs language-${language}">${window.hljs.highlight(source, { language, ignoreIllegals: true }).value}</code></pre>`; }
          catch {}
        }
        return `<pre><code class="hljs language-plaintext">${markdown.utils.escapeHtml(source)}</code></pre>`;
      },
    });
    const rendered = markdown.render(String(preview.text || ""));
    const fragment = window.DOMPurify.sanitize(rendered, {
      RETURN_DOM_FRAGMENT: true,
      ALLOWED_TAGS: ["a", "article", "blockquote", "br", "code", "del", "em", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "img", "li", "ol", "p", "pre", "s", "span", "strong", "table", "tbody", "td", "th", "thead", "tr", "ul"],
      ALLOWED_ATTR: ["alt", "class", "colspan", "href", "rowspan", "src", "start", "title"],
      ALLOW_DATA_ATTR: false,
      FORBID_TAGS: ["form", "iframe", "input", "object", "script", "style", "template"],
      FORBID_ATTR: ["style"],
    });
    for (const image of fragment.querySelectorAll("img[src]")) {
      const resolved = sameRunArtifactUrl(image.getAttribute("src"), preview);
      if (resolved) {
        image.src = resolved.toString();
        image.loading = "lazy";
      } else {
        const placeholder = document.createElement("span");
        placeholder.className = "artifact-markdown-image-placeholder";
        placeholder.textContent = localized(`外部画像: ${image.alt || "画像"}`, `External image: ${image.alt || "image"}`);
        image.replaceWith(placeholder);
      }
    }
    for (const link of fragment.querySelectorAll("a[href]")) {
      const href = link.getAttribute("href");
      const internal = sameRunArtifactUrl(href, preview);
      let external = null;
      try {
        const parsed = new URL(href);
        if (["https:", "http:"].includes(parsed.protocol) && !parsed.username && !parsed.password) external = parsed;
      } catch {}
      link.addEventListener("click", async (event) => {
        event.preventDefault();
        try {
          if (internal && activeArtifactPreview) {
            const relativePath = decodeURIComponent(internal.pathname).replace(/^\/+/, "");
            await showArtifactPreview(activeArtifactPreview.runId, { path: relativePath, name: relativePath.split("/").pop() });
          } else if (external) await api.openExternalUrl(external.toString());
        } catch (error) { setStatus($("#chatStatus"), error.message, true); }
      });
      if (!internal && !external) {
        link.removeAttribute("href");
        link.classList.add("is-disabled");
      }
    }
    const wrapper = document.createElement("section");
    wrapper.className = "artifact-markdown-preview";
    const article = document.createElement("article");
    article.appendChild(fragment);
    wrapper.appendChild(article);
    return wrapper;
  }

  function renderArtifactPreview(preview) {
    activeArtifactPreviewData = preview;
    const panel = $("#artifactPreview");
    const body = $("#artifactPreviewBody");
    body.replaceChildren();
    $("#artifactPreviewTitle").textContent = preview.name || localized("成果物", "Output");
    $("#artifactPreviewPath").textContent = preview.path || "";
    $("#openPreviewArtifactButton").textContent = preview.type === "web-project" && preview.server?.status === "running"
      ? localized("ブラウザーで開く", "Open in browser") : localized("外部で開く", "Open externally");
    if (preview.type === "web-project") {
      renderDynamicWebPreview(preview, body);
    } else if (["web", "pdf"].includes(preview.type)) {
      const frame = document.createElement("iframe");
      frame.title = preview.name || localized("成果物プレビュー", "Output preview");
      if (preview.type === "web") frame.setAttribute("sandbox", "allow-scripts");
      frame.src = preview.url;
      body.appendChild(frame);
    } else if (preview.type === "image") {
      const image = document.createElement("img");
      image.src = preview.url;
      image.alt = preview.name || localized("成果物", "Output");
      body.appendChild(image);
    } else if (["audio", "video"].includes(preview.type)) {
      const media = document.createElement(preview.type);
      media.src = preview.url;
      media.controls = true;
      media.preload = "metadata";
      body.appendChild(media);
    } else if (preview.type === "text") {
      body.appendChild(["md", "markdown"].includes(String(preview.language || "").toLowerCase())
        ? renderMarkdownArtifact(preview)
        : renderHighlightedArtifact(preview));
    } else if (preview.type === "directory") {
      const list = document.createElement("div");
      list.className = "artifact-directory-list";
      for (const item of preview.items || []) {
        const row = document.createElement("span");
        const icon = document.createElement("i");
        icon.className = `ui-symbol ${item.kind === "directory" ? "ui-symbol-folder" : "ui-symbol-document"}`;
        row.append(icon, document.createTextNode(item.name));
        list.appendChild(row);
      }
      if (!list.childElementCount) list.textContent = localized("フォルダーは空です。", "This folder is empty.");
      body.appendChild(list);
    } else {
      const empty = document.createElement("div");
      empty.className = "artifact-preview-empty";
      empty.textContent = localized("この形式はアプリ内表示に対応していません。「外部で開く」を使ってください。", "This format cannot be shown in the app. Use Open externally.");
      body.appendChild(empty);
    }
    panel.hidden = false;
    panel.focus?.();
  }

  async function showArtifactPreview(runId, artifact) {
    activeArtifactPreview = { runId, path: artifact.path };
    $("#artifactPreviewTitle").textContent = localized("読み込み中…", "Loading…");
    $("#artifactPreviewPath").textContent = artifact.path || "";
    $("#artifactPreviewBody").replaceChildren();
    $("#artifactPreview").hidden = false;
    try {
      const preview = await api.previewWorkArtifact(activeArtifactPreview);
      if (!activeArtifactPreview || activeArtifactPreview.runId !== runId || activeArtifactPreview.path !== artifact.path) return;
      renderArtifactPreview(preview);
    } catch (error) {
      closeArtifactPreview();
      setStatus($("#chatStatus"), error.message, true);
    }
  }

  function appendWorkArtifactActions(container, artifacts, runId) {
    const entries = Array.isArray(artifacts) ? artifacts : [];
    if (!entries.length || !runId) return;
    const actions = document.createElement("div");
    actions.className = "work-artifact-actions";
    const label = document.createElement("span");
    label.className = "work-artifact-label";
    label.textContent = localized("成果物", "Outputs");
    actions.appendChild(label);
    for (const artifact of entries) {
      const group = document.createElement("span");
      group.className = "work-artifact-group";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "work-artifact-button";
      const icon = document.createElement("span");
      icon.className = `ui-symbol ${artifact.kind === "directory" ? "ui-symbol-folder" : "ui-symbol-document"}`;
      icon.setAttribute("aria-hidden", "true");
      button.append(icon, document.createTextNode(artifact.name || artifact.path));
      button.title = artifact.path;
      button.addEventListener("click", () => showArtifactPreview(runId, artifact));
      const open = document.createElement("button");
      open.type = "button";
      open.className = "work-artifact-open";
      open.title = localized("外部で開く", "Open externally");
      open.setAttribute("aria-label", `${artifact.name || artifact.path} · ${localized("外部で開く", "Open externally")}`);
      const openIcon = document.createElement("span");
      openIcon.className = "ui-symbol ui-symbol-external";
      openIcon.setAttribute("aria-hidden", "true");
      open.appendChild(openIcon);
      open.addEventListener("click", async () => {
        open.disabled = true;
        try { await api.openWorkArtifact({ runId, path: artifact.path }); }
        catch (error) { setStatus($("#chatStatus"), error.message, true); }
        finally { open.disabled = false; }
      });
      group.append(button, open);
      actions.appendChild(group);
    }
    container.appendChild(actions);
  }

  let commandClock;
  function renderControlCommands(jobs = []) {
    const job = jobs.findLast(j => !j.endedAt) || jobs.at(-1);
    const box = $("#controlCommand");
    clearInterval(commandClock);
    box.hidden = !job;
    box.querySelector("pre").textContent = job?.output || "";
    if (!job) return;
    const update = () => {
      const seconds = Math.max(0, Math.floor(((job.endedAt || Date.now()) - job.startedAt) / 1000));
      const label = !job.endedAt ? localized("コマンド実行中", "Command running")
        : job.status === "interrupted" ? localized("コマンド中断", "Command interrupted")
        : job.status === "failed" || job.exitCode ? localized("コマンド失敗", "Command failed") : localized("コマンド終了", "Command finished");
      box.querySelector("summary").textContent = label + " · " + seconds + localized("秒", "s") + (job.exitCode == null ? "" : " · exit " + job.exitCode);
    };
    update();
    if (!job.endedAt) commandClock = setInterval(update, 1000);
  }

  function renderWorkHistory(payload = workHistoryState) {
    const runs = viewedHistory?.runs || payload.runs;
    const combined = chatHistoryView === "timeline";
    const log = $("#chatLog");
    const key = JSON.stringify([historyOwner, viewedWorkspace, chatHistoryView, state.language, runs,
      combined && state.conversationHistory, state.companionEnabled, chatBusy, workHistoryState.activeWorkRunId]);
    if (log.historyKey === key && log.childElementCount) return;
    log.historyKey = key;
    log.replaceChildren();
    if (combined && !runs.length) {
      renderConversationHistory(state.conversationHistory);
      log.historyKey = key;
      return;
    }
    if (!runs.length) {
      const empty = document.createElement("article");
      empty.className = "work-history-entry";
      const title = document.createElement("h3");
      title.textContent = localized("まだ作業履歴はありません", "No work history yet");
      const text = document.createElement("p");
      text.textContent = localized("Workで実行した依頼と結果がここに残ります。", "Work requests and results will appear here.");
      empty.append(title, text);
      log.appendChild(empty);
      return;
    }
    const items = runs.map(run => ({run, at: Date.parse(run.startedAt) || 0}));
    if (combined) {
      for (const message of state.conversationHistory || []) items.push({message, at: Date.parse(message.createdAt) || 0});
      items.sort((a,b) => a.at - b.at);
    }
    const projectId = viewedWorkspace || state.characterWorkspace?.activeProjectId || "home";
    for (const {run, message} of items) {
      if (message) {
        appendMessage(message.role, message.text, false, false);
        continue;
      }
      const item = document.createElement("article");
      item.className = `work-history-entry is-${run.status || "failed"}`;
      const head = document.createElement("header");
      head.className = "work-history-head";
      const metaGroup = document.createElement("div");
      const status = document.createElement("span");
      status.className = "work-history-status";
      status.textContent = workStatusLabel(run.status);
      const meta = document.createElement("span");
      meta.className = "work-history-meta";
      meta.textContent = [formatHistoryTime(run.startedAt), run.workDirectoryName, run.characterName].filter(Boolean).join(" · ");
      metaGroup.append(status, meta);
      head.appendChild(metaGroup);
      if (["running", "stopping"].includes(run.status) && run.id === workHistoryState.activeWorkRunId) {
        const stop = document.createElement("button");
        stop.type = "button";
        stop.className = "button button-danger";
        stop.textContent = run.status === "stopping" ? localized("中断中…", "Stopping…") : localized("中断", "Stop");
        stop.disabled = run.status === "stopping";
        stop.addEventListener("click", async () => {
          stop.disabled = true;
          try { await api.interruptChat(); } catch (error) { setStatus($("#chatStatus"), error.message, true); stop.disabled = false; }
        });
        head.appendChild(stop);
      }
      if (!["running","stopping"].includes(run.status)) {
        const resume = document.createElement("button");
        resume.type = "button";
        resume.className = "button button-quiet work-history-resume";
        resume.textContent = localized("ここで続ける", "Continue here");
        resume.disabled = Boolean(chatBusy || state.companionEnabled || workHistoryState.activeWorkRunId);
        resume.addEventListener("click", async () => {
          resume.disabled = true;
          try {
            state = await api.continueWork(projectId, run.id);
            closeArtifactPreview();
            resetHistoryFilter();
            syncUi();
            setChatHistoryView("work");
            const input = $("#chatInput");
            const note = localized("続きの作業", "Continue work") + " · " + run.request.slice(0, 500)
              + (run.result ? "\n" + localized("前回の結果", "Previous result") + " · " + run.result.slice(-800) : "");
            const quote = note.replace(/^/gm, "> ") + "\n";
            if (!input.value.includes(quote)) {
              if (quote.length + input.value.length > input.maxLength) {
                setStatus($("#chatStatus"), localized("下書きが長いため、前回の内容を引用できませんでした。", "Draft too long to quote the previous task."), true);
              } else input.value = quote + input.value;
            }
            input.focus();
            input.setSelectionRange(input.value.length, input.value.length);
          } catch (error) { setStatus($("#chatStatus"), error.message, true); resume.disabled = false; }
        });
        head.appendChild(resume);
      }
      const title = document.createElement("h3");
      title.textContent = String(run.request || "");
      item.append(head, title);
      const result = String(run.result || "").trim();
      if (result) {
        const text = document.createElement("p");
        text.textContent = result;
        item.appendChild(text);
      }
      if (!viewedWorkspace) appendWorkArtifactActions(item, run.artifacts, run.id);
      if (Array.isArray(run.activities) && run.activities.length) {
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = localized("進捗を表示", "Show progress");
        const list = document.createElement("ul");
        for (const activity of run.activities) {
          const row = document.createElement("li");
          row.textContent = String(activity || "");
          list.appendChild(row);
        }
        details.append(summary, list);
        item.appendChild(details);
      }
      log.appendChild(item);
    }
    log.scrollTop = combined ? log.scrollHeight : 0;
  }

  function setChatHistoryView(view, followSend = false) {
    if (followSend) resetHistoryFilter();
    chatHistoryView = view;
    syncHistoryDestination();
    $("#timelineTab").setAttribute("aria-selected", String(view === "timeline"));
    $("#conversationHistoryTab").setAttribute("aria-selected", String(chatHistoryView === "conversation"));
    $("#workHistoryTab").setAttribute("aria-selected", String(chatHistoryView === "work"));
    if (chatHistoryView !== "conversation") renderWorkHistory(workHistoryState);
    else renderConversationHistory(state?.conversationHistory || []);
    if (streamingMessage && !streamingMessage.isConnected) {
      streamingMessage = null;
      streamingMessageMode = "";
    }
    if (realtimeAssistantMessage && !realtimeAssistantMessage.isConnected) realtimeAssistantMessage = null;
  }

  function historyViewForMode(mode) {
    return mode === "work" ? "work" : "conversation";
  }

  function historyShowsMode(mode) {
    return chatHistoryView === historyViewForMode(mode);
  }

  function showOptimisticCharacterSelection(characterId, selector) {
    $$(selector).forEach((item) => {
      const selected = item.dataset.characterId === characterId;
      item.classList.toggle("is-active", selected);
      item.setAttribute("aria-pressed", String(selected));
    });
  }

  function syncCharacterSwitchAvailability() {
    const workRunning = Boolean(workHistoryState.activeWorkRunId);
    const interactionBusy = Boolean(chatBusy || workRunning || realtimeStarting);
    for (const field of $$("#chatWorkProjectSelect, #leaveWorkspace, .work-history-resume")) {
      field.disabled = interactionBusy || Boolean(state?.companionEnabled) || state?.backend !== "codex";
    }
    for (const button of $$("#characterGrid .character-card")) {
      button.disabled = interactionBusy;
      button.title = interactionBusy
        ? localized("現在の応答が完了するか、中断すると切り替えられます", "Available after the current response finishes or is stopped")
        : "";
    }
  }

  function renderCharacters() {
    const grid = $("#characterGrid");
    grid.replaceChildren();
    for (const character of state.characters) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `character-card${character.id === state.characterId ? " is-active" : ""}`;
      button.dataset.characterId = character.id;
      button.setAttribute("aria-pressed", String(character.id === state.characterId));
      const image = document.createElement("img");
      image.src = character.thumbnailUrl;
      image.alt = `${character.name}のプレビュー`;
      const copy = document.createElement("span");
      copy.className = "character-card-copy";
      const name = document.createElement("strong");
      name.textContent = character.name;
      const summary = document.createElement("small");
      summary.textContent = String(character.personality || "会話スタイルを設定できます").split(/[。！!]/)[0];
      const selected = document.createElement("span");
      selected.className = "selected";
      selected.textContent = "✓";
      copy.append(name, summary);
      button.append(image, copy, selected);
      if (character.generated) {
        const badge = document.createElement("span");
        badge.className = "generated-badge";
        badge.textContent = character.imported ? "読込" : "作成済み";
        button.appendChild(badge);
      }
      button.addEventListener("click", async () => {
        showOptimisticCharacterSelection(character.id, "#characterGrid .character-card");
        try {
          if (realtimePeerConnection || realtimeStarting) await stopCodexRealtimeVoice({ quiet: true });
          state = await api.setCharacter(character.id);
          syncUi();
          setStatus($("#chatStatus"), `${state.characters.find((item) => item.id === character.id)?.name || character.name}に切り替えました。`);
        } catch (error) {
          renderCharacters();
          setStatus($("#chatStatus"), error.message, true);
        }
      });
      grid.appendChild(button);
    }
    syncCharacterSwitchAvailability();
  }

  function renderOnboardingCharacters() {
    const grid = $("#onboardingCharacterGrid");
    grid.replaceChildren();
    for (const character of state.characters) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `onboarding-character${character.id === state.characterId ? " is-active" : ""}`;
      button.dataset.characterId = character.id;
      button.setAttribute("aria-pressed", String(character.id === state.characterId));
      const image = document.createElement("img");
      image.src = character.thumbnailUrl;
      image.alt = `${character.name}のプレビュー`;
      const name = document.createElement("strong");
      name.textContent = character.name;
      button.append(image, name);
      button.addEventListener("click", async () => {
        showOptimisticCharacterSelection(character.id, "#onboardingCharacterGrid .onboarding-character");
        try {
          state = await api.setCharacter(character.id);
          renderCharacters();
          renderOnboardingCharacters();
          syncCharacterEditor();
          const legal = $(".onboarding-legal");
          legal.classList.remove("is-error");
          legal.textContent = "画像を追加する場合、その画像をアップロード・加工・利用する権利が必要です。生成処理では画像がCodexへ送信されます。";
        } catch (error) {
          renderOnboardingCharacters();
          const legal = $(".onboarding-legal");
          legal.textContent = `切り替えられませんでした: ${error.message}`;
          legal.classList.add("is-error");
        }
      });
      grid.appendChild(button);
    }
  }

  function currentCharacter() {
    return state.characters.find((character) => character.id === state.characterId) || state.characters[0];
  }

  function renderCharacterMemories() {
    const list = $("#characterMemoryList");
    const memories = Array.isArray(state.memories) ? state.memories : [];
    const labels = {
      identity: "呼び名",
      preference: "好み",
      relationship: "関係性",
      goal: "目標",
      background: "背景",
      recent: localized("最近の話題（14日間）", "Recent topic (14 days)"),
      other: "その他",
    };
    list.replaceChildren();
    $("#clearCharacterMemoriesButton").hidden = !memories.length;
    if (!memories.length) {
      const empty = document.createElement("p");
      empty.className = "character-memory-empty";
      empty.textContent = state.backend === "codex"
        ? "まだメモリはありません。普段どおり会話すると、今後も役立つ好みや呼び名をこのキャラだけが自動で覚えます。"
        : "まだメモリはありません。会話から自動で覚える機能はCodex app-server接続で利用できます。";
      list.appendChild(empty);
      return;
    }
    for (const memory of memories) {
      const item = document.createElement("article");
      item.className = "character-memory-item";
      const category = document.createElement("span");
      category.className = "character-memory-category";
      category.textContent = labels[memory.category] || labels.other;
      const content = document.createElement("p");
      content.textContent = String(memory.content || "");
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "character-memory-remove";
      remove.dataset.memoryId = memory.id;
      remove.setAttribute("aria-label", `メモリ「${content.textContent}」を削除`);
      const icon = document.createElement("span");
      icon.className = "ui-symbol ui-symbol-close";
      icon.setAttribute("aria-hidden", "true");
      remove.appendChild(icon);
      item.append(category, content, remove);
      list.appendChild(item);
    }
  }

  function renderContinuationEditor() {
    const continuation = state?.continuation || { startupSpeechEnabled: true, scope: { type: "character", key: "common", projectName: "" }, summary: null };
    const startupSpeechEnabled = continuation.startupSpeechEnabled !== false;
    const summary = continuation.summary || null;
    const scope = continuation.scope || { type: "character", key: "common", projectName: "" };
    $("#chatContinuationToggle").checked = startupSpeechEnabled;
    $("#continuationModeToggle").checked = startupSpeechEnabled;
    const busy = Boolean(chatBusy || workHistoryState.activeWorkRunId || realtimePeerConnection || realtimeStarting);
    $("#chatContinuationToggle").disabled = busy;
    $("#continuationModeToggle").disabled = busy;
    $("#saveContinuationButton").disabled = busy;
    $("#clearContinuationButton").disabled = busy;
    const projectScope = scope.type === "project";
    const homeScope = scope.type === "home";
    $("#continuationScopeLabel").textContent = projectScope
      ? localized(`${scope.projectName || "現在のプロジェクト"} 専用`, `${scope.projectName || "Current project"} only`)
      : homeScope
        ? localized(`${currentCharacter()?.name || "このキャラ"} ホーム`, `${currentCharacter()?.name || "This character"} · Home`)
        : localized(`${currentCharacter()?.name || "このキャラ"} 共通`, `${currentCharacter()?.name || "This character"} · shared`);
    $("#continuationScopeHint").textContent = projectScope
      ? localized("この記録は現在のプロジェクトだけで使われ、別プロジェクトやキャラクターホームには表示されません。", "This record is used only for the current project, never another project or Character Home.")
      : homeScope
        ? localized("この記録はキャラクターホーム内のWorkだけで使われ、共通の会話や追加プロジェクトには表示されません。", "This record is used only for Work inside Character Home, never shared chat or an attached project.")
        : localized("キャラ共通では、特定プロジェクトに依存しない会話上の目的と次の一手だけを扱います。", "The shared character scope stores only conversation goals and next steps that do not depend on a specific project.");
    const updated = summary?.updatedAt ? formatHistoryTime(summary.updatedAt) : "";
    $("#continuationUpdatedAt").textContent = updated
      ? localized(`最終更新 ${updated}`, `Updated ${updated}`)
      : "";
    const badge = $("#continuationFreshnessBadge");
    badge.classList.toggle("is-ready", Boolean(continuation.eligible));
    badge.classList.toggle("is-stale", Boolean(continuation.stale));
    badge.textContent = !summary
      ? localized("記録なし", "No record")
      : continuation.stale
        ? localized("古い記録", "Stale")
        : continuation.eligible
          ? localized("再開できます", "Ready to resume")
          : localized("次の一手なし", "No next step");
    $("#clearContinuationButton").hidden = !summary;
    const signature = `${state.characterId}:${scope.key}:${summary?.updatedAt || "empty"}`;
    if (signature === renderedContinuationSignature && $("#characterContinuation").contains(document.activeElement)) return;
    renderedContinuationSignature = signature;
    $("#continuationGoalInput").value = summary?.goal || "";
    $("#continuationDecisionsInput").value = (summary?.decisions || []).join("\n");
    $("#continuationCompletedInput").value = (summary?.completed || []).map((item) => item.text || item).join("\n");
    $("#continuationPendingInput").value = (summary?.pending || []).join("\n");
    $("#continuationNextStepInput").value = summary?.nextStep || "";
    const goalPreview = $("#continuationGoalPreview");
    const nextStepPreview = $("#continuationNextStepPreview");
    goalPreview.textContent = summary?.goal || localized("未設定", "Not set");
    nextStepPreview.textContent = summary?.nextStep
      || (summary?.goal
        ? localized("起動時に目的から提案します", "A suggestion will be derived from the goal at startup")
        : localized("未設定", "Not set"));
    goalPreview.classList.toggle("is-empty", !summary?.goal);
    nextStepPreview.classList.toggle("is-empty", !summary?.nextStep);
    const decisionCount = summary?.decisions?.length || 0;
    const completedCount = summary?.completed?.length || 0;
    const pendingCount = summary?.pending?.length || 0;
    $("#continuationDetailCount").textContent = decisionCount + completedCount + pendingCount
      ? localized(`決定 ${decisionCount} · 完了 ${completedCount} · 未完了 ${pendingCount}`, `Decisions ${decisionCount} · Done ${completedCount} · Open ${pendingCount}`)
      : localized("詳細なし", "No details");
    setStatus($("#continuationStatus"), summary
      ? localized("起動時は必要な内容だけを短い継続サマリーとして使います。", "Only the relevant details are used as a brief continuation summary at startup.")
      : localized("この範囲にはまだ継続記録がありません。", "There is no continuation record for this scope yet."));
  }

  const characterIdentityFields = ["characterNameInput", "characterPersonalityInput"];
  const characterDisplayFields = ["bubbleLeftInput", "bubbleTopInput", "bubbleWidthInput", ...motionFields.map((key) => key + "Input")];
  let characterEditorScope = "";

  function syncCharacterField(id, saved, scopeChanged) {
    const input = document.getElementById(id);
    const value = String(saved);
    if (scopeChanged || input.dataset.savedValue !== value) input.value = value;
    input.dataset.savedValue = value;
  }

  function acceptCharacterEdits(fields) {
    for (const id of fields) delete document.getElementById(id).dataset.savedValue;
  }

  function syncCharacterEditor() {
    const character = currentCharacter();
    if (!character) return;
    const scope = character.id + ":" + (state.language || "ja");
    const scopeChanged = characterEditorScope !== scope;
    characterEditorScope = scope;
    if (scopeChanged) {
      setStatus($("#characterProfileStatus"), "");
      setStatus($("#characterDisplayStatus"), "");
      setStatus($("#characterMemoryStatus"), "");
    }
    syncCharacterField("characterNameInput", character.name || "", scopeChanged);
    syncCharacterField("characterPersonalityInput", character.personality || "", scopeChanged);
    $("#characterAppearanceTitle").textContent = localized("見た目", "Appearance");
    $("#characterAppearanceLabel").textContent = localized("表示するアバター", "Avatar appearance");
    $("#importKeshinAvatarButton").textContent = localized("Keshin2Dを読み込む", "Import Keshin2D");
    $("#importMeshAvatarButton").textContent = localized("Mesh Avatarを読み込む", "Import Mesh Avatar");
    $("#characterAppearanceHint").textContent = localized(
      "見た目を切り替えても、声・性格・会話は引き継がれます。",
      "Voice, personality, and conversations carry over when you switch appearances."
    );
    const appearanceSelect = $("#characterAppearanceSelect");
    appearanceSelect.replaceChildren();
    for (const option of state.avatarAppearance?.options || [{id:"standard",label:localized("標準の見た目","Original appearance")}]) appearanceSelect.add(new Option(option.label,option.id));
    appearanceSelect.value = state.avatarAppearance?.selected || "standard";
    $("#importLivlivAvatarButton").textContent=localized("VRM・LivLivを読み込む","Import VRM / LivLiv");
    const model = state.avatarAppearance?.livliv;
    const modelControls = $("#characterModelControls");
    const modelKey = model ? `${character.id}:${model.id}:${model.version}` : "";
    if (modelControls.dataset.modelKey !== modelKey) {
      modelControls.open = false;
      modelControls.dataset.modelKey = modelKey;
    }
    modelControls.hidden = !model;
    livlivControls.sync(model, character.id, state.language);
    const director = character.director || {};
    $("#characterDirectorRoleSummary").textContent = director.role || localized("役割はまだ設定されていません。", "No role has been set yet.");
    $("#characterDirectorCustomizationBadge").textContent = director.customized
      ? localized("このキャラ用に調整済み", "Customized for this character")
      : localized("標準プロフィール", "Default profile");
    $("#characterDirectorCustomizationBadge").classList.toggle("is-customized", Boolean(director.customized));
    const directorEditingLocked = characterDirectorEditingLocked();
    $("#saveCharacterDirectorButton").disabled = directorEditingLocked;
    $("#resetCharacterDirectorButton").disabled = directorEditingLocked;
    if (!$("#characterDirectorDialog").hidden && directorEditingLocked) {
      setStatus($("#characterDirectorStatus"), localized("現在の応答が終わると保存できます。", "You can save after the current response finishes."));
    }
    syncCharacterField("bubbleLeftInput", character.ui?.bubbleLeft ?? 18, scopeChanged);
    syncCharacterField("bubbleTopInput", character.ui?.bubbleTop ?? 24, scopeChanged);
    syncCharacterField("bubbleWidthInput", character.ui?.bubbleWidth ?? 68, scopeChanged);
    for (const key of motionFields) {
      syncCharacterField(key + "Input", character.motion?.[key] ?? (key === "avatarSize" ? 100 : 30), scopeChanged);
    }
    const credits = Array.isArray(character.credits) ? character.credits : [];
    $("#characterCreditsDetails").hidden = !credits.length;
    $("#characterCreditText").textContent = String(character.creditText || "");
    const creditLinks = $("#characterCreditLinks");
    creditLinks.replaceChildren();
    for (const credit of credits) {
      if (!/^https:\/\//.test(String(credit?.url || ""))) continue;
      const link = document.createElement("a");
      link.href = credit.url;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = credit.label;
      creditLinks.appendChild(link);
    }
    $("#removeCharacterButton").hidden = !character.generated;
    $("#removeCharacterButton").disabled = false;
    renderCharacterMemories();
    renderContinuationEditor();
    syncMotionReadouts();
  }

  const characterDirectorListFields = Object.freeze({
    values: "#characterDirectorValuesInput",
    preferredPhrases: "#characterDirectorPreferredInput",
    avoidPhrases: "#characterDirectorAvoidInput",
    thinkingPhrases: "#characterDirectorThinkingInput",
    touchHeadPhrases: "#characterDirectorTouchHeadInput",
    touchBodyPhrases: "#characterDirectorTouchBodyInput",
  });

  const characterDirectorTextFields = Object.freeze({
    role: "#characterDirectorRoleInput",
    relationship: "#characterDirectorRelationshipInput",
    speechStyle: "#characterDirectorSpeechStyleInput",
  });

  function characterDirectorEditingLocked() {
    return Boolean(chatBusy || workHistoryState.activeWorkRunId || realtimePeerConnection || realtimeStarting);
  }

  function populateCharacterDirectorDialog(director = currentCharacter()?.director || {}) {
    for (const [key, selector] of Object.entries(characterDirectorTextFields)) $(selector).value = director[key] || "";
    for (const [key, selector] of Object.entries(characterDirectorListFields)) $(selector).value = (director[key] || []).join("\n");
    $("#characterDirectorTitle").textContent = localized(
      `${currentCharacter()?.name || "キャラクター"}のキャラクター性`,
      `${currentCharacter()?.name || "Character"} identity`,
    );
    $("#characterDirectorAdvanced")?.removeAttribute?.("open");
    const editingLocked = characterDirectorEditingLocked();
    $("#saveCharacterDirectorButton").disabled = editingLocked;
    $("#resetCharacterDirectorButton").disabled = editingLocked;
    setStatus($("#characterDirectorStatus"), editingLocked
      ? localized("現在の応答が終わると保存できます。", "You can save after the current response finishes.")
      : director.customized
        ? localized("このキャラクター用の調整が保存されています。", "Custom settings are saved for this character.")
        : localized("現在は標準プロフィールを使用しています。", "This character currently uses the default profile."));
  }

  function openCharacterDirectorDialog() {
    characterDirectorFocusReturn = document.activeElement;
    populateCharacterDirectorDialog();
    $("#characterDirectorDialog").hidden = false;
    requestAnimationFrame(() => $("#characterDirectorRoleInput").focus());
  }

  function closeCharacterDirectorDialog() {
    $("#characterDirectorDialog").hidden = true;
    characterDirectorFocusReturn?.focus?.({ preventScroll: true });
    characterDirectorFocusReturn = null;
  }

  function characterDirectorFormValue() {
    const result = {};
    for (const [key, selector] of Object.entries(characterDirectorTextFields)) result[key] = $(selector).value.trim();
    for (const [key, selector] of Object.entries(characterDirectorListFields)) {
      result[key] = $(selector).value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
    }
    return result;
  }

  async function saveCharacterDirector() {
    const button = $("#saveCharacterDirectorButton");
    button.disabled = true;
    $("#resetCharacterDirectorButton").disabled = true;
    setStatus($("#characterDirectorStatus"), localized("保存しています…", "Saving…"));
    try {
      state = await api.configureCharacterDirector({ id: currentCharacter().id, director: characterDirectorFormValue() });
      syncUi();
      closeCharacterDirectorDialog();
      setStatus($("#characterProfileStatus"), localized("キャラクター性を保存し、すべての応答へ反映しました。", "Character identity saved and applied to all responses."));
    } catch (error) {
      setStatus($("#characterDirectorStatus"), error.message, true);
    } finally {
      button.disabled = characterDirectorEditingLocked();
      $("#resetCharacterDirectorButton").disabled = characterDirectorEditingLocked();
    }
  }

  async function resetCharacterDirector() {
    if (!window.confirm(localized(
      "詳しいキャラクター性だけを標準プロフィールへ戻しますか？名前・性格欄・表示位置・音声設定は変わりません。",
      "Reset only the detailed character identity to its default profile? Name, personality note, layout, and voice settings will not change.",
    ))) return;
    const button = $("#resetCharacterDirectorButton");
    button.disabled = true;
    try {
      state = await api.configureCharacterDirector({ id: currentCharacter().id, reset: true });
      syncUi();
      populateCharacterDirectorDialog();
      setStatus($("#characterDirectorStatus"), localized("標準プロフィールへ戻しました。", "Restored the default profile."));
    } catch (error) {
      setStatus($("#characterDirectorStatus"), error.message, true);
    } finally {
      button.disabled = characterDirectorEditingLocked();
    }
  }

  function skillAssignmentTarget() {
    const value = String($("#skillAssignmentTargetSelect")?.value || "");
    return value === "all" ? { scope: "all", characterId: "" } : { scope: "character", characterId: value || state.characterId };
  }

  function skillCategoryLabel(category) {
    return ({
      documents: localized("文書", "Documents"),
      design: localized("デザイン", "Design"),
      development: localized("開発", "Development"),
      communication: localized("コミュニケーション", "Communication"),
      productivity: localized("生産性", "Productivity"),
    })[category] || localized("その他", "Other");
  }

  function skillSizeLabel(bytes) {
    const size = Math.max(0, Number(bytes) || 0);
    if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(size / 1024))} KB`;
  }

  function currentSkillAssignmentSets() {
    const assignments = state.skills?.assignments || { all: [], characters: {} };
    const target = skillAssignmentTarget();
    return {
      target,
      allAssigned: new Set(assignments.all || []),
      characterAssigned: new Set(assignments.characters?.[target.characterId] || []),
    };
  }

  function skillIsAssignedToTarget(skillId, target) {
    if (skillId === BUILTIN_SKILL_CREATOR_ID) return true;
    const assignments = state.skills?.assignments || { all: [], characters: {} };
    if ((assignments.all || []).includes(skillId)) return true;
    return target.scope === "character" && (assignments.characters?.[target.characterId] || []).includes(skillId);
  }

  function skillAssignmentState(skillId, assignmentSets = currentSkillAssignmentSets()) {
    if (skillId === BUILTIN_SKILL_CREATOR_ID) {
      return { global: true, direct: false, inherited: assignmentSets.target.scope === "character", active: true };
    }
    const global = assignmentSets.allAssigned.has(skillId);
    const direct = assignmentSets.target.scope === "character" && assignmentSets.characterAssigned.has(skillId);
    return {
      global,
      direct,
      inherited: assignmentSets.target.scope === "character" && global,
      active: assignmentSets.target.scope === "all" ? global : global || direct,
    };
  }

  function skillSourceId(skill) {
    if (skill.sourceId) return skill.sourceId;
    if (skill.builtIn || skill.sourceKind === "charadock-builtin" || skill.sourceKind === "charadock-created") return "charadock";
    if (skill.sourceKind === "openai-curated") return "openai";
    if (skill.sourceKind === "anthropic-official") return "anthropic";
    return "github";
  }

  function skillDisplayRecords() {
    const records = new Map(trustedSkillCatalog.map((skill) => [skill.id, skill]));
    for (const installed of state.skills?.installed || []) {
      const catalog = records.get(installed.id);
      records.set(installed.id, {
        ...installed,
        ...catalog,
        id: installed.id,
        name: catalog?.name || installed.name,
        description: catalog?.description || installed.description,
        sourceId: skillSourceId(catalog || installed),
        sourceName: catalog?.sourceName || installed.sourceName || installed.repository || "GitHub",
        fileCount: catalog?.fileCount || 0,
        totalBytes: catalog?.totalBytes || 0,
        installedRecord: installed,
        updateAvailable: Boolean(catalog?.contentSha && (installed.contentSha
          ? catalog.contentSha !== installed.contentSha
          : catalog.commitSha && installed.commitSha && catalog.commitSha !== installed.commitSha)),
      });
    }
    return [...records.values()].sort((left, right) => Number(Boolean(right.builtIn)) - Number(Boolean(left.builtIn)));
  }

  function updateSkillSummary() {
    const installed = state.skills?.installed || [];
    const assignmentSets = currentSkillAssignmentSets();
    const activeCount = installed.filter((skill) => skillAssignmentState(skill.id, assignmentSets).active && skill.health !== "missing").length;
    const issueCount = installed.filter((skill) => skillAssignmentState(skill.id, assignmentSets).active && skill.health === "missing").length;
    $("#skillActiveCount").textContent = String(activeCount);
    const pickerMeta = $("#chatSkillPickerMeta");
    if (pickerMeta) {
      const mcpAssignments = state?.mcpAssignments || { all: [], characters: {} };
      const mcpIds = new Set([...(mcpAssignments.all || []), ...(mcpAssignments.characters?.[state?.characterId] || [])]);
      const activeMcpCount = (state?.mcpServers || []).filter((server) => mcpIds.has(server.id) && (server.authType !== "api-key" || server.hasApiKey)).length;
      pickerMeta.textContent = localized(
        `${activeCount} Skills · ${activeMcpCount} MCPが通常使用中 · / または @ でも検索`,
        `${activeCount} Skills · ${activeMcpCount} MCP active by default · Type / or @ to search`,
      );
    }
    $("#skillInstalledCount").textContent = String(installed.length);
    $("#skillIssueCount").textContent = String(issueCount);
    $("#skillIssueMetric").hidden = issueCount === 0;
    $("#skillActiveViewCount").textContent = String(activeCount + issueCount);
    $("#skillInstalledViewCount").textContent = String(installed.length);
    $("#skillCatalogViewCount").textContent = String(skillDisplayRecords().length);
    $("#skillCountBadge").textContent = issueCount
      ? localized(`使用中 ${activeCount} · 要確認 ${issueCount}`, `${activeCount} active · ${issueCount} needs attention`)
      : localized(`使用中 ${activeCount}`, `${activeCount} active`);
  }

  function skillAssignedCharacterCount(skillId) {
    const assignments = state.skills?.assignments || { all: [], characters: {} };
    if ((assignments.all || []).includes(skillId)) return (state.characters || []).length;
    return Object.values(assignments.characters || {}).filter((ids) => Array.isArray(ids) && ids.includes(skillId)).length;
  }

  function skillEditingLocked() {
    return Boolean(workHistoryState.activeWorkRunId || realtimePeerConnection || realtimeStarting);
  }

  async function setCatalogSkillEnabled(skill, enabled) {
    if (!skill?.id || mutatingSkillIds.has(skill.id)) return;
    const assignment = skillAssignmentState(skill.id);
    if (!enabled && assignment.inherited) {
      skillCatalogView = "active";
      $("#skillAssignmentTargetSelect").value = "all";
      renderSkills();
      setStatus($("#skillLibraryStatus"), localized("このSkillは全キャラクター共通です。全キャラクター設定へ切り替えました。", "This skill is enabled for all characters. Switched to All characters settings."));
      return;
    }
    mutatingSkillIds.add(skill.id);
    renderSkills();
    try {
      const target = skillAssignmentTarget();
      state = await api.setSkillAssignment({ skillId: skill.id, scope: target.scope, characterId: target.characterId, enabled });
      renderSkills();
      setStatus($("#skillLibraryStatus"), enabled
        ? localized(`「${skill.name}」を使用中にしました。次のWorkから適用されます。`, `Enabled “${skill.name}”. It applies from the next Work request.`)
        : localized(`「${skill.name}」を停止しました。端末には残っています。`, `Disabled “${skill.name}”. It remains stored on this device.`));
    } catch (error) {
      setStatus($("#skillLibraryStatus"), error.message, true);
    } finally {
      mutatingSkillIds.delete(skill.id);
      renderSkills();
    }
  }

  async function removeCatalogSkill(skill) {
    if (!skill?.id || mutatingSkillIds.has(skill.id)) return;
    const affected = skillAssignedCharacterCount(skill.id);
    pendingSkillRemoval = skill;
    skillRemoveFocusReturn = document.activeElement;
    $("#skillRemoveMessage").textContent = affected
      ? localized(`「${skill.name}」を端末から削除しますか？ ${affected}キャラクターの割り当ても解除されます。`, `Remove “${skill.name}” from this device? It will also be unassigned from ${affected} character(s).`)
      : localized(`「${skill.name}」を端末から削除しますか？`, `Remove “${skill.name}” from this device?`);
    $("#skillRemoveDialog").hidden = false;
    requestAnimationFrame(() => $("#cancelSkillRemoveButton").focus());
  }

  function closeSkillRemoveDialog() {
    $("#skillRemoveDialog").hidden = true;
    pendingSkillRemoval = null;
    skillRemoveFocusReturn?.focus?.({ preventScroll: true });
    skillRemoveFocusReturn = null;
  }

  async function confirmSkillRemoval() {
    const skill = pendingSkillRemoval;
    if (!skill?.id || mutatingSkillIds.has(skill.id)) return;
    mutatingSkillIds.add(skill.id);
    $("#confirmSkillRemoveButton").disabled = true;
    $("#cancelSkillRemoveButton").disabled = true;
    renderSkills();
    try {
      state = await api.removeSkill(skill.id);
      closeSkillRemoveDialog();
      renderSkills();
      setStatus($("#skillLibraryStatus"), localized(`「${skill.name}」を端末から削除しました。`, `Removed “${skill.name}” from this device.`));
    } catch (error) {
      $("#skillRemoveMessage").textContent = localized(`削除できませんでした: ${error.message}`, `Could not remove the Skill: ${error.message}`);
      setStatus($("#skillLibraryStatus"), error.message, true);
    } finally {
      mutatingSkillIds.delete(skill.id);
      $("#confirmSkillRemoveButton").disabled = false;
      $("#cancelSkillRemoveButton").disabled = false;
      renderSkills();
    }
  }

  function renderTrustedSkillCatalog() {
    const catalog = $("#trustedSkillCatalog");
    if (!catalog) return;
    updateSkillSummary();
    catalog.setAttribute("aria-busy", String(trustedSkillCatalogLoading));
    if (trustedSkillCatalogLoading && !trustedSkillCatalog.length && !(state.skills?.installed || []).length) {
      catalog.replaceChildren(...[0, 1, 2, 3].map(() => {
        const skeleton = document.createElement("div");
        skeleton.className = "skill-catalog-skeleton";
        return skeleton;
      }));
      return;
    }
    const normalizedQuery = skillCatalogQuery.trim().toLocaleLowerCase(state?.language === "en" ? "en" : "ja");
    const installedById = new Map((state.skills?.installed || []).map((skill) => [skill.id, skill]));
    const assignmentSets = currentSkillAssignmentSets();
    const skills = skillDisplayRecords().filter((skill) => {
      const installed = installedById.get(skill.id);
      const assignment = installed ? skillAssignmentState(skill.id, assignmentSets) : { active: false };
      if (skillCatalogView === "active" && !assignment.active) return false;
      if (skillCatalogView === "installed" && !installed) return false;
      if (skillCatalogSource !== "all" && skillSourceId(skill) !== skillCatalogSource) return false;
      if (!normalizedQuery) return true;
      return [skill.name, skill.description, skill.sourceName, skillCategoryLabel(skill.category)]
        .some((value) => String(value || "").toLocaleLowerCase(state?.language === "en" ? "en" : "ja").includes(normalizedQuery));
    });
    catalog.replaceChildren();
    if (!skills.length) {
      const empty = document.createElement("p");
      empty.className = "skill-catalog-empty";
      empty.textContent = skillCatalogView === "active" && !normalizedQuery
        ? localized("この対象で使用中のSkillはありません。「探す」から能力を追加できます。", "No skills are active for this target. Add capabilities from Find.")
        : skillCatalogView === "installed" && !normalizedQuery
          ? localized("端末に保存されているSkillはありません。", "No skills are stored on this device.")
          : trustedSkillCatalogLoaded
            ? localized("条件に合うSkillがありません。検索語や配布元を変えてください。", "No skills match. Try another search or source.")
            : localized("公式カタログを取得できませんでした。", "The official catalog could not be loaded.");
      catalog.appendChild(empty);
      return;
    }
    for (const skill of skills) {
      const installed = installedById.get(skill.id);
      const assignment = installed ? skillAssignmentState(skill.id, assignmentSets) : { active: false, inherited: false };
      const needsRepair = installed?.health === "missing";
      const localRepairUnavailable = needsRepair && skill.sourceKind === "charadock-created";
      const installing = installingSkillIds.has(skill.id) || mutatingSkillIds.has(skill.id);
      const editingLocked = skillEditingLocked();
      const article = document.createElement("article");
      article.className = `skill-catalog-card${assignment.active && !needsRepair ? " is-active" : installed ? " is-stored" : ""}${installing ? " is-installing" : ""}`;

      const top = document.createElement("div");
      top.className = "skill-card-top";
      const source = document.createElement("span");
      source.className = `skill-card-source${skillSourceId(skill) === "anthropic" ? " is-anthropic" : skillSourceId(skill) === "charadock" ? " is-charadock" : ""}`;
      source.textContent = skill.sourceName;
      const category = document.createElement("span");
      category.className = "skill-card-category";
      category.textContent = skillCategoryLabel(skill.category);
      top.append(source, category);

      const title = document.createElement("h3");
      title.textContent = skill.name;
      const description = document.createElement("p");
      description.textContent = skill.description;

      const status = document.createElement("span");
      status.className = `skill-card-state${needsRepair ? " is-warning" : assignment.active ? " is-active" : installed ? " is-stored" : ""}`;
      status.textContent = skill.builtIn
        ? localized("標準で常に使用中", "Always active by default")
        : needsRepair
        ? localized("保存ファイルが見つかりません・要修復", "Stored files missing · Repair needed")
        : assignment.inherited
        ? localized("全キャラクター共通で使用中", "Active for all characters")
        : assignment.active
          ? localized("この対象で使用中", "Active for this target")
          : installed
            ? skill.updateAvailable ? localized("端末に保存・更新あり", "Stored on device · Update available") : localized("端末に保存・停止中", "Stored on device · Off")
            : localized("未追加", "Not added");

      const footer = document.createElement("div");
      footer.className = "skill-card-footer";
      const meta = document.createElement("div");
      meta.className = "skill-card-meta";
      const license = document.createElement("span");
      license.textContent = skill.license === "User-created"
        ? localized("ユーザー作成", "User-created")
        : skill.license || localized("ライセンス未確認", "License unverified");
      if (skill.license === "Anthropic Terms") license.className = "has-terms";
      meta.appendChild(license);
      if (Number(skill.fileCount) > 0 || Number(skill.totalBytes) > 0) {
        const size = document.createElement("span");
        size.textContent = localized(`${skill.fileCount}ファイル · ${skillSizeLabel(skill.totalBytes)}`, `${skill.fileCount} files · ${skillSizeLabel(skill.totalBytes)}`);
        meta.appendChild(size);
      }
      const actions = document.createElement("div");
      actions.className = "skill-card-actions";
      if (skill.builtIn) {
        const builtIn = document.createElement("span");
        builtIn.className = "skill-builtin-badge";
        builtIn.textContent = localized("標準搭載", "Built in");
        actions.appendChild(builtIn);
      } else {
        const primary = document.createElement("button");
        primary.type = "button";
        primary.className = `button ${assignment.active && !needsRepair ? "button-secondary is-active" : installed ? "button-secondary" : "button-primary"} skill-card-primary`;
        primary.disabled = installing || editingLocked || localRepairUnavailable;
        primary.textContent = installing
          ? localized("追加中…", "Adding…")
          : needsRepair
            ? localRepairUnavailable ? localized("再作成が必要", "Recreation needed") : localized("修復", "Repair")
            : skill.updateAvailable
              ? assignment.active ? localized("更新", "Update") : localized("更新して使う", "Update & enable")
              : assignment.inherited
                ? localized("全キャラ設定", "All settings")
                : assignment.active
                  ? localized("使用を停止", "Disable")
                  : installed
                    ? localized("この対象で使う", "Enable here")
                    : localized("追加して使う", "Add & enable");
        primary.setAttribute("aria-label", assignment.active
          ? localized(`${skill.name}の使用設定を変更`, `Change usage for ${skill.name}`)
          : localized(`${skill.name}を追加または有効化`, `Add or enable ${skill.name}`));
        primary.addEventListener("click", () => {
          if (!installed || needsRepair || skill.updateAvailable) installCatalogSkill(skill);
          else setCatalogSkillEnabled(skill, !assignment.active);
        });
        actions.appendChild(primary);
      }
      if (installed && !skill.builtIn) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "button button-quiet skill-card-delete";
        remove.disabled = installing || editingLocked;
        remove.title = localized("端末から削除", "Remove from device");
        remove.setAttribute("aria-label", localized(`${skill.name}を端末から削除`, `Remove ${skill.name} from this device`));
        const icon = document.createElement("span");
        icon.className = "ui-symbol ui-symbol-trash";
        icon.setAttribute("aria-hidden", "true");
        remove.appendChild(icon);
        remove.addEventListener("click", () => removeCatalogSkill(skill));
        actions.appendChild(remove);
      }
      footer.append(meta, actions);
      article.append(top, title, description, status, footer);
      catalog.appendChild(article);
    }
  }

  async function installCatalogSkill(skill) {
    if (!skill?.id || installingSkillIds.has(skill.id)) return;
    const target = skillAssignmentTarget();
    installingSkillIds.add(skill.id);
    renderSkills();
    setStatus($("#skillLibraryStatus"), localized(`「${skill.name}」を追加しています…`, `Adding “${skill.name}”…`));
    try {
      const installed = (state.skills?.installed || []).find((item) => item.id === skill.id);
      if (!installed || installed.health === "missing" || skill.updateAvailable) {
        state = await api.installSkill({
          sourceUrl: skill.sourceUrl,
          expectedCommitSha: skill.commitSha,
          expectedId: skill.id,
          assignment: target,
        });
      }
      if (installed && !skillIsAssignedToTarget(skill.id, target)) {
        state = await api.setSkillAssignment({ skillId: skill.id, scope: target.scope, characterId: target.characterId, enabled: true });
      }
      renderSkills();
      const targetName = target.scope === "all"
        ? localized("全キャラクター", "all characters")
        : state.characters.find((character) => character.id === target.characterId)?.name || localized("このキャラクター", "this character");
      setStatus($("#skillLibraryStatus"), localized(`「${skill.name}」を${targetName}へ追加しました。`, `Added “${skill.name}” for ${targetName}.`));
    } catch (error) {
      setStatus($("#skillLibraryStatus"), error.message, true);
    } finally {
      installingSkillIds.delete(skill.id);
      renderSkills();
    }
  }

  function renderSkills() {
    const targetSelect = $("#skillAssignmentTargetSelect");
    const previousTarget = targetSelect.value || state.characterId;
    targetSelect.replaceChildren(new Option(localized("全キャラクター", "All characters"), "all"));
    for (const character of state.characters || []) targetSelect.appendChild(new Option(character.name, character.id));
    targetSelect.value = [...targetSelect.options].some((option) => option.value === previousTarget) ? previousTarget : state.characterId;
    const target = skillAssignmentTarget();
    const targetName = target.scope === "all" ? localized("全キャラクター", "All characters") : state.characters.find((character) => character.id === target.characterId)?.name || localized("このキャラクター", "This character");
    $("#skillTargetSummary").textContent = targetName;
    $("#skillAssignmentTargetSelect").disabled = skillEditingLocked() || installingSkillIds.size > 0 || mutatingSkillIds.size > 0;
    $$("#skillCatalogViews [data-skill-view]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.skillView === skillCatalogView)));
    renderTrustedSkillCatalog();
  }

  function clearSkillInspection() {
    inspectedSkill = null;
    $("#skillInspectionPreview").hidden = true;
  }

  async function inspectSelectedSkill() {
    const sourceUrl = $("#skillSourceUrlInput").value.trim();
    if (!sourceUrl) {
      setStatus($("#customSkillStatus"), localized("Skillフォルダー、またはSKILL.mdのGitHub URLを入力してください。", "Enter the GitHub URL of a skill folder or SKILL.md."), true);
      return;
    }
    const button = $("#inspectSkillButton");
    button.disabled = true;
    clearSkillInspection();
    setStatus($("#customSkillStatus"), localized("配布元とSKILL.mdを確認しています…", "Inspecting the source and SKILL.md…"));
    try {
      inspectedSkill = await api.inspectSkill(sourceUrl);
      inspectedSkill.requestedUrl = sourceUrl;
      $("#skillInspectionName").textContent = inspectedSkill.name;
      $("#skillInspectionDescription").textContent = inspectedSkill.description;
      $("#skillInspectionMeta").textContent = `${inspectedSkill.repository} · ${inspectedSkill.fileCount} files · ${(inspectedSkill.totalBytes / 1024).toFixed(1)} KB · ${inspectedSkill.license}`;
      const trust = $("#skillInspectionTrust");
      trust.textContent = inspectedSkill.trusted ? inspectedSkill.sourceName || localized("公式", "Official") : localized("GitHub・要確認", "GitHub · Review");
      trust.classList.toggle("is-trusted", Boolean(inspectedSkill.trusted));
      trust.classList.toggle("is-anthropic", inspectedSkill.sourceKind === "anthropic-official");
      $("#skillInspectionPreview").hidden = false;
      setStatus($("#customSkillStatus"), localized("固定コミットまで確認しました。説明と配布元を確認して追加してください。", "Pinned to a commit. Review the description and source before adding."));
    } catch (error) {
      setStatus($("#customSkillStatus"), error.message, true);
    } finally {
      button.disabled = false;
    }
  }

  async function loadTrustedSkills({ force = false } = {}) {
    if (trustedSkillCatalogLoading || (trustedSkillCatalogLoaded && !force)) return;
    trustedSkillCatalogLoading = true;
    if (force) trustedSkillCatalog = [];
    $("#retrySkillCatalogButton").hidden = true;
    setStatus($("#skillLibraryStatus"), localized("OpenAI・Anthropic公式カタログを準備しています…", "Loading the OpenAI and Anthropic catalogs…"));
    renderTrustedSkillCatalog();
    try {
      trustedSkillCatalog = (await api.listTrustedSkills()).filter((skill) => !(
        skill.sourceId === "anthropic" && String(skill.name || "").toLowerCase() === "skill-creator"
      ));
      trustedSkillCatalogLoaded = true;
      const openAiCount = trustedSkillCatalog.filter((skill) => skill.sourceId === "openai").length;
      const anthropicCount = trustedSkillCatalog.filter((skill) => skill.sourceId === "anthropic").length;
      setStatus($("#skillLibraryStatus"), localized(`${trustedSkillCatalog.length}件（OpenAI ${openAiCount}・Anthropic ${anthropicCount}）から選べます。`, `${trustedSkillCatalog.length} skills available (${openAiCount} OpenAI, ${anthropicCount} Anthropic).`));
    } catch (error) {
      setStatus($("#skillLibraryStatus"), error.message, true);
      $("#retrySkillCatalogButton").hidden = false;
    } finally {
      trustedSkillCatalogLoading = false;
      renderTrustedSkillCatalog();
    }
  }

  function syncMotionReadouts() {
    for (const key of motionFields) {
      const input = $(`#${key}Input`);
      const value = Number(input.value) || 0;
      const min = Number(input.min) || 0;
      const max = Number(input.max) || 100;
      input.style.setProperty("--range-progress", `${Math.max(0, Math.min(100, ((value - min) / Math.max(1, max - min)) * 100))}%`);
      $(`#${key}Output`).textContent = `${Math.round(value)}%`;
    }
  }

  function currentMotionValues() {
    return Object.fromEntries(motionFields.map((key) => [key, Number($(`#${key}Input`).value)]));
  }

  function previewCharacterMotion() {
    cancelAnimationFrame(motionPreviewTimer);
    motionPreviewTimer = requestAnimationFrame(() => {
      const character = currentCharacter();
      if (!character) return;
      api.previewCharacterMotion({ id: character.id, motion: currentMotionValues() }).catch((error) => {
        setStatus($("#characterDisplayStatus"), error.message, true);
      });
    });
  }

  function setOnboardingStep(step) {
    const nextStep = Math.max(0, Math.min(2, Number(step) || 0));
    const modal = $(".onboarding-window");
    modal.dataset.stepDirection = nextStep < onboardingStep ? "back" : "forward";
    onboardingStep = nextStep;
    syncFirstVoice();
    sessionStorage.setItem(setupReturnStepKey, String(onboardingStep));
    modal.classList.toggle("is-welcome", nextStep === 0);
    $("#onboardingBackButton").hidden = nextStep === 0;
    $$("[data-onboarding-step]").forEach((panel) => panel.classList.toggle("is-active", Number(panel.dataset.onboardingStep) === onboardingStep));
    $$(".onboarding-progress i").forEach((item, index) => {
      item.classList.toggle("is-active", index < onboardingStep);
      if (index === onboardingStep - 1) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    });
    $("#onboardingBackButton").disabled = onboardingStep === 0;
    $("#onboardingCustomizeButton").textContent = onboardingStep === 0
      ? localized("キャラクターを選ぶ", "Choose a character") : localized("最初の作業を試す", "Try a first task");
    $("#onboardingStepLabel").textContent = `${onboardingStep} / 2`;
    $("#onboardingNextButton").textContent = onboardingStep === 2
      ? localized("最初の仕事を始める", "Start the first task")
      : localized("会話を始める", "Start chatting");
    syncOnboardingStepAvailability();
    requestAnimationFrame(() => {
      const heading = $(`[data-onboarding-step="${onboardingStep}"] h2`);
      heading?.setAttribute("tabindex", "-1");
      const focusTarget = onboardingStep === 0 && !$("#onboardingChatForm").hidden ? $("#onboardingMessage") : heading;
      focusTarget?.focus({ preventScroll: true });
    });
  }

  function syncOnboardingStepAvailability() {
    const next = $("#onboardingNextButton");
    if (!next) return;
    const signedIn = Boolean(state?.codexAvailable && codexAccount?.signedIn);
    const goalReady = Boolean($("#onboardingFirstWorkGoal")?.value.trim());
    const quickStart = onboardingStep === 0 && !$("#onboardingChatForm").hidden;
    $("#onboarding").setAttribute("aria-labelledby", quickStart ? "onboardingWelcomeHeading" : "onboardingTitle");
    if (onboardingStep === 0) next.textContent = quickStart
      ? localized("Chatを開く", "Open Chat") : localized("会話を始める", "Start chatting");
    $("#onboardingSkipButton").hidden = signedIn;
    next.hidden = onboardingStep === 0 && !signedIn;
    $("#onboardingCustomizeButton").hidden = onboardingStep === 2 || !signedIn;
    next.disabled = onboardingMissionStarting
      || !signedIn
      || (onboardingStep === 2 && (!signedIn || !goalReady));
  }

  function syncOnboardingDelivery() {
    const liveInput = $("input[name='onboardingDelivery'][value='live']");
    if (!liveInput) return;
    const liveAvailable = Boolean(state?.codexAvailable && liveAccount?.signedIn);
    liveInput.disabled = !liveAvailable;
    if (!liveAvailable && liveInput.checked) {
      const textInput = $("input[name='onboardingDelivery'][value='text']");
      if (textInput) textInput.checked = true;
    }
    const delivery = $("input[name='onboardingDelivery']:checked")?.value || "text";
    const live = delivery === "live";
    $("#onboardingDeliveryTitle").textContent = live
      ? localized("ローカル音声モデルは不要", "No local voice model required")
      : localized("最初の仕事は読み上げなし", "The first task stays silent");
    $("#onboardingDeliveryDetail").textContent = live
      ? localized("開始するとマイクを有効にして、キャラクターと話しながら最初の仕事を進めます。", "Your microphone turns on and the character guides the first task through GPT-Live.")
      : localized("音声モデルのダウンロードや読み上げは行いません。音声は後から設定できます。", "No voice model is downloaded and nothing is read aloud. You can configure speech later.");
  }

  function syncOnboardingReadiness() {
    if (!state) return;
    const available = Boolean(state.codexAvailable);
    const signedIn = Boolean(available && codexAccount?.signedIn);
    const status = $("#onboardingCodexStatus");
    const button = $("#onboardingLoginButton");
    const detail = $("#onboardingCodexDetail");
    const firstChat = $("#onboardingChatForm");
    const offerFirstChat = signedIn && canStartFirstChat();
    const justReady = firstChat.hidden && offerFirstChat;
    firstChat.hidden = !offerFirstChat;
    status.hidden = offerFirstChat;
    $("#onboardingWelcomeDetail").textContent = offerFirstChat
      ? localized("メッセージを入力するか、下の会話例を選んで送ってみよう。", "Type your own message or choose one below to send it.")
      : signedIn ? localized("「会話を始める」でChatが開きます。キャラクターや声はあとから選べます。", "Select Start chatting to open Chat. You can choose a character or voice later.")
      : localized("文字での会話には、このPCのCodexを使います。", "Text chat uses Codex on this PC.");
    if (justReady && onboardingStep === 0 && !$("#onboarding").hidden &&
        [document.body, $("#onboardingWelcomeHeading"), button].includes(document.activeElement)) {
      $("#onboardingMessage").focus({ preventScroll: true });
    }
    $("#onboardingInstallChoices").hidden = available || !accountChecked || Boolean(accountCheckError);
    $("#onboardingOpenConnectionButton").hidden = signedIn || !accountChecked;
    button.hidden = signedIn || !accountChecked;
    const character = currentCharacter();
    if (character) {
      $("#onboardingPortrait").src = character.thumbnailUrl;
      $("#onboardingWelcomeHeading").textContent = localized(character.name + "と話してみよう", "Chat with " + character.name);
    }
    status.classList.toggle("is-ready", signedIn);
    status.classList.toggle("is-warning", !available);
    if (!accountChecked) {
      $("#onboardingAccountState").textContent = localized("Codexを確認しています…", "Checking Codex…");
      detail.textContent = "";
    } else if (accountCheckError) {
      $("#onboardingAccountState").textContent = localized("ログイン状態を確認できませんでした", "Could not check sign-in");
      detail.textContent = accountCheckError;
      button.textContent = localized("再確認", "Check again");
      button.disabled = false;
    } else if (onboardingLoginPending && !signedIn) {
      $("#onboardingAccountState").textContent = localized("ブラウザーでログインしてください", "Finish signing in in your browser");
      detail.textContent = localized("ログインが完了すると自動で確認します。", "Sign-in is checked automatically when you finish.");
      button.textContent = localized("ログインに戻る", "Back to sign-in");
      button.disabled = false;
    } else if (signedIn) {
      $("#onboardingAccountState").textContent = localized("Codexにログイン済み", "Signed in to Codex");
      detail.textContent = "";
      button.textContent = localized("接続済み", "Connected");
      button.disabled = true;
    } else if (available) {
      $("#onboardingAccountState").textContent = localized("Codexを確認しました", "Codex detected");
      detail.textContent = localized("続けるにはCodexにログインしてください。", "Sign in to Codex to continue.");
      button.textContent = localized("Codexでログイン", "Sign in with Codex");
      button.disabled = onboardingLoginStarting || Boolean(codexAccount?.pending);
    } else {
      $("#onboardingAccountState").textContent = localized("Codexが見つかりません", "Codex was not found");
      detail.textContent = localized("下から公式アプリまたはCLIを導入し、再確認してください。", "Install the official app or CLI below, then check again.");
      button.textContent = localized("インストールを再確認", "Check installation again");
      button.disabled = false;
    }
    syncOnboardingDelivery();
    syncOnboardingStepAvailability();
    syncMissingVoiceNotice();
  }

  function syncSupportSummary() {
    if (!state) return;
    const inputNames = {
      realtime: "GPT-Live / Codex Voice",
      "streaming-local": localized("ストリーミング音声認識", "Streaming speech recognition"),
      "sherpa-onnx": "sherpa-onnx",
      browser: localized("端末音声認識", "System speech recognition"),
    };
    const ttsNames = {
      system: localized("Windows標準", "Windows system voice"),
      "style-bert-vits2": "Style-Bert-VITS2",
      "supertonic-3": "Supertonic 3",
      "chibi-tts": "Chibi TTS",
      "speech-cpp": nativeTtsLabel(),
      "sbv2-jp-extra": "Style-Bert-VITS2 JP-Extra",
    };
    $("#supportBackendSummary").textContent = `${"Codex"} · ${codexAccount?.signedIn ? localized("接続済み", "Connected") : localized("未接続", "Disconnected")}`;
    $("#supportInputSummary").textContent = inputNames[state.speechInputProvider] || state.speechInputProvider || localized("未選択", "Not selected");
    $("#supportTtsSummary").textContent = state.ttsEnabled ? (ttsNames[state.ttsProvider] || state.ttsProvider) : localized("読み上げOFF", "Read-aloud off");
  }

  function readableReleaseNotes(value) {
    return String(value || "")
      .replace(/\[([^\]]+)\]\([^\)]+\)/g, "$1")
      .replace(/^#{1,6}\s*/gm, "")
      .replace(/^[-*]\s+/gm, "• ")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, 700);
  }

  function syncUpdateUi() {
    if (!state) return;
    const update = state.appUpdate || { status: "idle", currentVersion: "", channel: state.updateChannel || "stable" };
    const isStoreEdition = update.packageKind === "store";
    const statusLabels = {
      idle: localized("未確認", "Not checked"),
      checking: localized("確認中", "Checking"),
      current: localized("最新版", "Up to date"),
      available: localized("更新あり", "Update available"),
      error: localized("確認失敗", "Check failed"),
    };
    const badge = $("#updateStatusBadge");
    badge.textContent = statusLabels[update.status] || statusLabels.idle;
    badge.classList.toggle("is-current", update.status === "current");
    badge.classList.toggle("is-available", update.status === "available");
    badge.classList.toggle("is-error", update.status === "error");
    $("#updateCurrentVersion").textContent = update.currentVersion ? `v${update.currentVersion}` : "—";
    $("#updateLatestVersion").textContent = update.latestVersion ? `v${update.latestVersion}` : "—";
    $("#updateChecksToggle").checked = state.updateChecksEnabled !== false;
    $("#updateChannelSelect").value = state.updateChannel === "beta" ? "beta" : "stable";
    $("#updateChannelField").hidden = isStoreEdition;
    $("#updateDescription").textContent = isStoreEdition
      ? localized("更新がある場合は、Microsoft Storeの製品ページから安全に更新します。", "When an update is available, install it safely from the Microsoft Store product page.")
      : localized("GitHub Releasesで最新版を確認し、公式リリースから更新します。", "Checks the latest version and updates from the official GitHub release.");
    const checkButton = $("#checkUpdatesButton");
    checkButton.disabled = update.status === "checking";
    checkButton.textContent = update.status === "checking" ? localized("確認しています…", "Checking…") : localized("今すぐ確認", "Check now");
    const openButton = $("#openUpdateReleaseButton");
    openButton.hidden = update.status !== "available";
    $("#openUpdateReleaseLabel").textContent = isStoreEdition
      ? localized("Microsoft Storeで更新", "Update in Microsoft Store")
      : localized("更新内容を見る", "View update");
    const notes = readableReleaseNotes(update.releaseNotes);
    $("#updateReleaseNotes").textContent = update.status === "available"
      ? notes || localized(`${update.releaseName || `v${update.latestVersion}`}が公開されています。`, `${update.releaseName || `v${update.latestVersion}`} is available.`)
      : update.status === "current"
        ? localized("現在のCharaDockは最新版です。", "This CharaDock installation is up to date.")
        : update.status === "error"
          ? update.error || localized("最新版を確認できませんでした。", "Could not check for updates.")
          : isStoreEdition
            ? localized("「今すぐ確認」で公開済みの最新版を確認できます。", "Choose Check now to check the latest published version.")
            : localized("「今すぐ確認」でGitHub Releasesを確認できます。", "Choose Check now to query GitHub Releases.");
    $("#updatePackageHint").textContent = isStoreEdition
      ? localized("Microsoft Store版ではストアが更新を管理します。更新がある場合は製品ページから適用できます。", "Microsoft Store manages updates for this edition. When an update is available, apply it from the product page.")
      : update.packageKind === "portable"
      ? localized("ポータブル版では、新しいEXEをダウンロードして置き換えてください。設定とモデルはそのまま引き継がれます。", "For the portable edition, download the new EXE and replace the old one. Settings and models remain available.")
      : update.packageKind === "installer"
        ? localized("インストーラー版では、リリース画面から新しいSetupを実行すると現在の設定を保ったまま更新できます。", "For the installed edition, run the new Setup from the release page to update while keeping current settings.")
        : localized("開発版では更新の有無だけを確認します。", "Development builds only check whether a release is available.");
    const banner = $("#updateBanner");
    const showBanner = update.status === "available" && update.latestVersion !== dismissedUpdateVersion;
    banner.hidden = !showBanner;
    if (showBanner) {
      $("#updateBannerTitle").textContent = localized("新しいバージョンがあります", "A new version is available");
      $("#updateBannerDetail").textContent = `CharaDock v${update.latestVersion}`;
      $("#updateBannerOpenButton").textContent = isStoreEdition
        ? localized("Microsoft Storeで更新", "Update in Microsoft Store")
        : localized("更新内容を見る", "View update");
    }
  }

  async function refreshSupportDiagnostics() {
    const button = $("#refreshDiagnosticsButton");
    button.disabled = true;
    setStatus($("#supportStatus"), localized("端末情報を確認しています…", "Checking device information…"));
    try {
      lastDiagnostics = await api.getDiagnostics();
      $("#supportAppVersion").textContent = `${lastDiagnostics.app?.name || "CharaDock"} ${lastDiagnostics.app?.version || ""}`.trim();
      $("#supportPlatform").textContent = `${lastDiagnostics.runtime?.platform || ""} ${lastDiagnostics.runtime?.architecture || ""} · Electron ${lastDiagnostics.runtime?.electron || ""}`.trim();
      const gpu = lastDiagnostics.hardware?.gpuDevices?.find((item) => item.active) || lastDiagnostics.hardware?.gpuDevices?.[0];
      $("#supportGpu").textContent = gpu
        ? `${gpu.driverVendor || "GPU"} · ${gpu.driverVersion || `${gpu.vendorId || "?"}:${gpu.deviceId || "?"}`}`
        : localized("取得できませんでした", "Unavailable");
      $("#supportGeneratedAt").textContent = lastDiagnostics.generatedAt
        ? new Date(lastDiagnostics.generatedAt).toLocaleString(state.language === "en" ? "en-US" : "ja-JP")
        : localized("未取得", "Not collected");
      setStatus($("#supportStatus"), localized("診断情報を更新しました。共有前にZIPの内容を確認できます。", "Diagnostics updated. You can review the ZIP before sharing."));
    } catch (error) {
      setStatus($("#supportStatus"), error.message, true);
    } finally {
      button.disabled = false;
    }
  }

  // The welcome screen records one short, editable draft. It never auto-sends.
  let firstRecording = null;
  let firstMicPreparing = false;

  function firstInputModel() {
    return state.speechInputProvider === "sherpa-onnx" ? state.sherpaModel : state.streamingSpeechModel;
  }

  function syncFirstVoice() {
    const panel = $("#firstVoice");
    panel.hidden = $("#onboarding").hidden || $("#onboardingChatForm").hidden || onboardingStep !== 0;
    if (panel.hidden) {
      stopFirstVoice();
      return;
    }
    const system = Boolean(state.ttsSetupIssue && !$("#useSystemVoice").hidden);
    const ready = !state.voicePreviewIssue || system;
    $("#firstPreview").hidden = !ready;
    $("#firstPreview").dataset.system = String(system);
    $("#firstUseWindows").hidden = !system;
    $("#firstUseWindows").disabled = Boolean(firstRecording || $("#useSystemVoice").disabled);
    $("#firstVoiceLabel").textContent = system ? localized("Windows標準の声 · 追加取得なし", "Windows voice · No download")
      : !ready ? localized("声の準備が必要です", "Voice setup needed")
      : $("#voiceRoutingTitle").textContent + (state.ttsEnabled ? "" : localized(" · 読み上げオフ", " · Read aloud off"));
    const model = firstInputModel();
    const live = state.speechInputProvider === "realtime";
    const busy = firstMicPreparing || model?.downloading;
    const progress = model?.progress;
    const percent = progress?.totalBytes ? " " + Math.min(100, Math.round(progress.receivedBytes * 100 / progress.totalBytes)) + "%" : "";
    const mic = $("#firstMic");
    $("#firstInputRow").hidden = live;
    $("#firstPreview").disabled = Boolean(firstRecording);
    $("#onboardingChatForm").inert = Boolean(firstRecording);
    mic.disabled = busy || firstRecording?.phase === "recognizing";
    const enable = state.speechInputProvider === "browser";
    $("#firstMicLabel").textContent = firstRecording?.phase === "recording"
      ? localized("録音中 · 最長25秒", "Recording · Up to 25 seconds")
      : firstRecording?.phase === "opening" ? localized("マイクを開いています…", "Opening microphone…")
      : enable ? localized("マイク入力 · 日本語をPCで認識", "Microphone · Local Japanese recognition")
      : localized("マイクで入力 · 送信前に確認", "Dictate and check before sending");
    mic.textContent = busy ? localized("準備中…", "Preparing…") + percent
      : firstRecording?.phase === "recognizing" ? localized("認識中…", "Transcribing…")
      : firstRecording ? localized("停止", "Stop")
      : !model?.installed ? localized("モデル取得", "Download") + (model?.downloadBytes ? " · " + downloadSizeLabel(model.downloadBytes) : "")
      : enable ? localized("有効にする", "Enable") : localized("録音する", "Record");
  }

  function releaseFirstRecording(recording) {
    clearTimeout(recording.timer);
    recording.stream?.getTracks().forEach(track => track.stop());
  }

  function stopFirstVoice() {
    if (previewButton?.id === "firstPreview") stopSpeechPlayback({ stopDevice: false });
    const recording = firstRecording;
    firstRecording = null;
    $("#onboardingChatForm").inert = false;
    if (!recording) return;
    if (recording.recorder?.state === "recording") recording.recorder.stop();
    releaseFirstRecording(recording);
    $("#firstMicStatus").textContent = "";
  }

  function firstInputError(error) {
    if (error?.name === "NotAllowedError") return localized("Windowsの設定でマイクへのアクセスを許可し、もう一度お試しください。", "Allow microphone access in Windows settings, then retry.");
    if (error?.name === "NotFoundError") return localized("マイクが見つかりません。接続を確認してください。", "No microphone found. Check its connection.");
    if (error?.name === "NotReadableError") return localized("マイクを開けません。他のアプリで使用中か確認してください。", "Check whether another app is using your microphone.");
    return localized("音声入力を開始できません。マイクと認識モデルを確認してください。", "Check your microphone and recognition model.");
  }

  async function toggleFirstMic() {
    const feedback = $("#firstMicStatus");
    if (firstRecording) {
      if (firstRecording.recorder?.state === "recording") firstRecording.recorder.stop();
      else stopFirstVoice();
      syncFirstVoice();
      return;
    }
    if (firstMicPreparing || !$("#firstVoice").open || $("#firstVoice").hidden) return;
    const provider = state.speechInputProvider;
    if (provider === "realtime") return;
    const model = firstInputModel();
    $("#firstMicSettings").hidden = true;
    setStatus(feedback, "");
    if (!model?.installed || provider === "browser") {
      firstMicPreparing = true;
      syncFirstVoice();
      try {
        if (!model?.installed) {
          if (provider === "sherpa-onnx") await api.downloadSherpaModel(model?.modelId);
          else await api.downloadStreamingSpeechModel(model?.modelId);
          state = await api.getState();
        } else {
          state = await api.enableLocalInput();
        }
        syncUi();
        setStatus(feedback, state.speechInputProvider === "browser"
          ? localized("取得しました。「有効にする」で通常の会話にも使えます。", "Downloaded. Enable it to use it for regular conversations.")
          : localized("「録音する」で話し、終わったら停止してください。", "Select Record, speak, then stop."));
      } catch {
        state = await api.getState().catch(() => state);
        setStatus(feedback, localized("準備できませんでした。接続と空き容量を確認して再試行してください。文字でも続けられます。", "Check your connection and free space, then retry or continue by text."), true);
        $("#firstMicSettings").hidden = false;
      } finally {
        firstMicPreparing = false;
        syncFirstVoice();
      }
      return;
    }
    if (previewButton) stopSpeechPlayback({ stopDevice: false });
    const recording = firstRecording = { phase: "opening" };
    syncFirstVoice();
    try {
      recording.stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (recording !== firstRecording) return;
      const recorder = recording.recorder = new MediaRecorder(recording.stream);
      const chunks = [];
      const audio = new Promise((resolve, reject) => {
        recorder.ondataavailable = event => chunks.push(event.data);
        recorder.onerror = event => reject(event.error);
        recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }));
        recorder.start();
      });
      recording.phase = "recording";
      recording.timer = setTimeout(() => { if (recorder.state === "recording") recorder.stop(); }, 25000);
      syncFirstVoice();
      const blob = await audio;
      releaseFirstRecording(recording);
      if (recording !== firstRecording) return;
      recording.phase = "recognizing";
      syncFirstVoice();
      const text = provider === "sherpa-onnx" ? await transcribeWithSherpaOnnx(blob)
        : await api.transcribeStreamingSpeech({ ...await decodeRecordedAudio(blob), modelId: model.modelId });
      if (recording !== firstRecording) return;
      const input = $("#onboardingMessage");
      if (!text?.trim()) {
        setStatus(feedback, localized("聞き取れませんでした。マイクに近づいてもう一度どうぞ。", "No speech detected. Move closer and try again."), true);
        return;
      }
      const combined = [input.value, text.trim()].filter(Boolean).join("\n");
      if (combined.length > input.maxLength) {
        setStatus(feedback, localized("文字数の上限です。入力欄を短くして再度お試しください。", "Shorten your message and try again."), true);
        return;
      }
      input.value = combined;
      $("#onboardingChatForm").inert = false;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
      setStatus(feedback, localized("入力しました。内容を確認して送信してください。", "Check the text before sending."));
    } catch (error) {
      if (recording !== firstRecording) return;
      setStatus(feedback, firstInputError(error), true);
      $("#firstMicSettings").hidden = false;
    } finally {
      releaseFirstRecording(recording);
      if (recording === firstRecording) {
        firstRecording = null;
        syncFirstVoice();
      }
    }
  }

  function syncVap() {
    const model = state?.maaiVap;
    $("#maaiVapSettings").hidden = !model?.supported;
    if (!model?.supported) return;
    const select = $("#maaiVapSelect");
    const busy = vapPending || model.downloading;
    select.disabled = busy;
    $("#maaiVapRemove").hidden = busy || !model.installed;
    $("#maaiVapHint").textContent = localized(
      "言い切ったときは早めに応答し、言いよどみでは続きを待ちます。PC・Link・対応ESP32のローカル音声入力用です。有効時はSAVAより優先します。Live・手動停止は対象外です。",
      "Respond sooner at the end of a sentence and wait through hesitations. For local hands-free input on PC, Link and compatible ESP32 devices. Takes priority over SAVA. Excludes Live and manual stop.");
    if (busy) return;
    select.value = state.maaiVapEnabled && model.installed ? "on" : "off";
    $("#inworldSavaToggle").disabled = select.value === "on" || !["streaming-local", "sherpa-onnx"].includes($("#speechInputProviderSelect").value);
    $("#maaiVapStatus").textContent = !model.installed
      ? localized("初回選択時に約258 MBを取得します（Silero VADを含む）。", "First use downloads about 258 MB including Silero VAD.")
      : state.maaiVapEnabled ? localized("有効・PCのCPUで処理します。", "Enabled · runs on your PC’s CPU.")
        : localized("取得済み・標準の判定を使用中", "Installed · standard timing active");
  }

  function syncMissingVoiceNotice() {
    if (!state) return;
    syncVap();
    const installed = state.sileroVad?.installed === true;
    const vadStatus = installed ? localized("取得済み", "Installed") : vadDownloadPending
      ? localized("取得中…", "Downloading…") : vadDownloadError || localized("未取得", "Not installed");
    $("#sileroVadStatus").textContent = vadStatus;
    $("#guideVadStatus").textContent = vadDownloadPending || vadDownloadError ? vadStatus : "";
    $("#settingsDownloadVad").hidden = installed;
    $("#settingsDownloadVad").disabled = vadDownloadPending;
    $("#onboardingDownloadVad").disabled = vadDownloadPending;
    const notice = $("#missingVoiceSetup");
    const inGuide = !$("#onboarding").hidden;
    const slot = $(inGuide ? "#onboardingVoiceSetupSlot" : "#chatVoiceSetupSlot");
    if (notice.parentElement !== slot) slot.append(notice);
    const usesLive = realtimeStarting || realtimePeerConnection
      || (state?.backend === "codex" && state.speechInputProvider === "realtime" && state.realtimeAutoStartOnText !== false);
    const issue = state?.ttsSetupIssue;
    const offerVad = inGuide && (state.sileroVad?.usedByPc || state.sileroVad?.usedByDevice) && !installed;
    notice.hidden = state.voiceSetupSkipped === true || (!issue && !offerVad) || Boolean(usesLive) || (inGuide && !codexAccount?.signedIn);
    $("#voiceSetupVadActions").hidden = !offerVad;
    $("#guidePcVadHint").hidden = !state.sileroVad?.usedByPc;
    $("#guideDeviceVadHint").hidden = !state.sileroVad?.usedByDevice;
    $("#voiceSetupTtsActions").hidden = !issue;
    $("#missingVoiceReason").hidden = !issue;
    $("#missingVoiceReason").textContent = issue?.message || "";
    const language = (state.speechLanguage || "ja-JP").split("-")[0].toLowerCase();
    const hasVoice = window.speechSynthesis?.getVoices().some((voice) =>
      voice.localService && voice.lang.toLowerCase().split(/[-_]/)[0] === language);
    $("#useSystemVoice").hidden = !issue?.systemVoiceAvailable || !hasVoice;
    const quickVoice = inGuide && !$("#useSystemVoice").hidden && !$("#onboardingChatForm").hidden;
    $("#voiceSetupTtsActions").classList.toggle("has-quick-voice", quickVoice);
    if (quickVoice) $("#missingVoiceReason").hidden = true;
    $("#openMissingVoiceSetting").textContent = quickVoice
      ? localized("キャラ専用の声を設定", "Set up a character voice") : localized("声を準備する", "Set up voice");
    $("#skipVoiceSetup").textContent = inGuide
      ? localized("あとで", "Later") : localized("音声の準備をスキップ", "Skip voice setup");
    syncFirstVoice();
  }

  function syncOnboarding() {
    if (state.onboardingComplete) {
      onboardingInSettings = false;
      sessionStorage.removeItem(setupReturnStepKey);
    }
    const open = !state.onboardingComplete && !onboardingInSettings;
    $("#resumeOnboardingButton").hidden = !onboardingInSettings;
    const opening = open && !onboardingWasOpen;
    const onboarding = $("#onboarding");
    if (opening) onboardingFocusReturn = document.activeElement;
    onboarding.hidden = !open;
    $(".app-shell").inert = open;
    if (!open && onboardingWasOpen && onboardingFocusReturn?.focus) onboardingFocusReturn.focus({ preventScroll: true });
    onboardingWasOpen = open;
    if (open) {
      renderOnboardingCharacters();
      syncOnboardingReadiness();
    } else syncMissingVoiceNotice();
    syncSupportSummary();
    if (opening) setOnboardingStep(onboardingStep);
  }

  function canStartFirstChat(draft = "") {
    return state?.interactionMode === "chat" && !(state.speechInputProvider === "realtime" && state.realtimeAutoStartOnText !== false)
      && !chatBusy && !localChatSendPending && !realtimeStarting && !realtimePeerConnection
      && !selectedControlWindow && !chatAttachments.length && !chatSelectedSkillIds.length && !chatSelectedMcpServerIds.length
      && !$("#chatInput").disabled && $("#chatInput").value === draft;
  }

  async function finishOnboarding(page = "chat", message = "") {
    if (onboardingFinishing || $("#onboarding").hidden) return;
    const input = $("#chatInput");
    if (message) {
      if (!codexAccount?.signedIn || !canStartFirstChat()) {
        syncOnboardingReadiness();
        $("#onboardingError").textContent = localized("Chatの状態が変わりました。「会話を始める」から続きを開いてください。", "Chat has changed. Select Start chatting to continue.");
        return;
      }
      input.value = message;
    }
    onboardingFinishing = true;
    $("#onboarding").inert = true;
    try {
      state = await api.completeOnboarding(true);
    } catch (error) {
      if (message && input.value === message) input.value = "";
      $("#onboardingError").textContent = error.message;
      return;
    } finally {
      onboardingFinishing = false;
      $("#onboarding").inert = false;
    }
    $("#onboardingError").textContent = "";
    syncUi();
    if (page === "connection") {
      jumpToSettingsTarget($("#chatWorkSignInCard"));
      return;
    }
    showPage("chat");
    setChatHistoryView("conversation");
    const welcomeDraft = $("#onboardingMessage").value;
    if (message) {
      if (canStartFirstChat(message)) input.form.requestSubmit();
      else setStatus($("#chatStatus"), localized("Chatの状態が変わりました。入力欄を確認して送信してください。", "Chat has changed. Review the composer before sending."), true);
    } else if (!input.value && welcomeDraft) {
      input.value = welcomeDraft;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (!welcomeDraft || message || input.value === welcomeDraft) {
      $("#onboardingChatForm").reset();
      $("#onboardingSendButton").disabled = true;
      $("#onboardingChatForm [role='group']").hidden = false;
    }
    requestAnimationFrame(() => $("#chatInput")?.focus({ preventScroll: true }));
  }

  async function startOnboardingFirstWork() {
    const goal = $("#onboardingFirstWorkGoal").value.trim();
    const theme = $("input[name='onboardingTheme']:checked")?.value || "calm";
    const delivery = $("input[name='onboardingDelivery']:checked")?.value || "text";
    if (!goal || onboardingMissionStarting) return;
    onboardingMissionStarting = true;
    syncOnboardingStepAvailability();
    $("#onboardingNextButton").textContent = localized("準備しています…", "Preparing…");
    try {
      const result = await api.startOnboardingFirstWork({ goal, theme, delivery });
      state = result.state || await api.getState();
      syncUi();
      showPage("chat");
    } catch (error) {
      $("#onboardingFirstWorkGoal").setCustomValidity(error.message);
      $("#onboardingFirstWorkGoal").reportValidity();
      $("#onboardingFirstWorkGoal").setCustomValidity("");
    } finally {
      onboardingMissionStarting = false;
      if (!state?.onboardingComplete) setOnboardingStep(2);
    }
  }

  function syncGeneratorUi() {
    const available = state?.backend === "codex";
    $("#avatarGeneratorCard").classList.toggle("is-unavailable", !available);
    $("#generateCharacterButton").disabled = !available || !generatorFile || !$("#avatarRightsConfirm").checked || generatorBusy;
  }


  function syncSupertonicUi(info = state?.supertonic || {}) {
    $("#supertonicModelName").textContent = info.directoryName || "未選択";
    const status = $("#supertonicStatus");
    if (info.ready) setStatus(status, "Supertonic 3のローカル音声合成を利用できます。");
    else if (info.directoryName) setStatus(status, `モデルファイルが不足しています（${(info.missingFiles || []).length}件）。`, true);
    else setStatus(status, "モデルは未導入です。後からフォルダーを選択できます。");
    syncTtsSampleModelUi("supertonic", info.sampleModel);
  }


  const nativeModels = {
    "v5-pdd4": { provider: "speech-cpp-v5-pdd4", sample: "v5Pdd4SampleModel", pdd: true, initial: 4, label: "v5 Small PDD 4step" },
    "v5-pdd2": { provider: "speech-cpp-v5-pdd2", sample: "v5Pdd2SampleModel", pdd: true, initial: 2, label: "v5 Small PDD 2step" },
    v5: { provider: "speech-cpp-v5", sample: "v5SampleModel", steps: "speechCppV5Steps", initial: 40, label: "v5 Small" },
  };
  const nativeSampleKeys = Object.fromEntries(Object.values(nativeModels).map(model => [model.provider, model.sample]));
  function nativeTtsLabel() {
    return state?.speechCpp?.runtime === "irodori-cpu" ? "Irodori TTS · irodori-cpu" : "Irodori TTS · speech.cpp";
  }
  function selectedNativeModel() { return nativeModels[$("#speechCppModelSelect").value] || nativeModels["v5-pdd2"]; }
  function selectedSpeechCppProvider() { return selectedNativeModel().provider; }

  function syncIrodoriUi(info = state?.irodori || {}) {
    // Keep hidden reference controls in sync when switching between characters.
    info = { ...info, ...state.speechCpp };
    const nativeModel = selectedNativeModel();
    const pdd = Boolean(nativeModel.pdd);
    $("#speechCppQualitySettings").hidden = pdd;
    $("#speechCppPddSettings").hidden = !pdd;
    $("#speechCppDecoderLabel").textContent = localized("音声デコーダー", "Audio decoder");
    const decoder = $("#speechCppPddDecoderSelect");
    decoder.options[0].textContent = localized("バランス（W768）", "Balanced (W768)");
    decoder.options[1].textContent = localized("速度優先（W384）", "Fast (W384)");
    decoder.options[2].textContent = localized("オリジナル", "Original");
    $("#speechCppPddHint").textContent = nativeModel.initial === 2
      ? localized("2ステップ固定。短い返答向けです。長文で発音が崩れる場合は4stepを選んでください。", "Fixed at 2 steps for short replies. For longer passages, choose 4step.")
      : localized("4ステップ固定。会話や長文におすすめです。速度を優先する場合はW384を選んでください。", "Fixed at 4 steps for conversations and longer text. Choose W384 for speed.");
    const runtime = $("#speechCppRuntimeSelect");
    $("#speechCppRuntimeRow").hidden = !state.speechCpp?.cpuAvailable;
    $("#speechCppRuntimeLabel").textContent = localized("実行エンジン", "Runtime");
    runtime.options[0].textContent = localized("自動（推奨）", "Automatic (recommended)");
    runtime.options[1].textContent = localized("speech.cpp（GPU優先）", "speech.cpp (prefer GPU)");
    runtime.options[2].textContent = localized("irodori-cpu（CPU専用）", "irodori-cpu (CPU only)");
    $("#speechCppHeading").textContent = "Irodori TTS v5";
    $("#speechCppRuntimeHint").textContent = localized("現在の実行エンジン", "Active runtime") + " · " + state.speechCpp.runtime;
    syncTtsSampleModelUi("speechCpp", state.speechCpp?.[nativeModel.sample]);
    $("#speechCppStepsHint").textContent = localized("v5 Small の標準は40ステップです。", "v5 Small defaults to 40 steps.");
    $("#irodoriReferenceHint").textContent = localized("使用許可のある音声を選んでください。最大120秒。", "Choose a recording you may use, up to 120 seconds.");
    const select = $("#irodoriVoiceSelect");
    const voices = Array.isArray(info.voices) ? info.voices : [];
    select.replaceChildren();
    if (!voices.length) select.append(new Option("未追加", ""));
    for (const voice of voices) select.append(new Option(`${voice.name}${voice.ready ? "" : "（ファイルなし）"}`, voice.id));
    select.value = info.voiceId || "";
    select.disabled = !voices.length;
    const selectedVoice = voices.find((voice) => voice.id === info.voiceId);
    $("#irodoriVoiceRenameButton").disabled = !selectedVoice || selectedVoice.builtIn;
    $("#irodoriVoiceRemoveButton").disabled = !selectedVoice || selectedVoice.builtIn;
    const status = $("#irodoriStatus");
    if (!info.modelReady) setStatus(status, localized(`上の「ダウンロード」から${nativeModel.label}を導入してください。`, `Download ${nativeModel.label} above.`));
    else if (info.referenceRequired && !info.referenceReady) setStatus(status, "本人の許可がある参照音声を追加してください。");
    else setStatus(status, localized(`${nativeModel.label}モデルの準備ができています。初回はエンジンを起動します。`, `The ${nativeModel.label} model is ready. The engine starts on first use.`));
    $("#irodoriReferenceSettings").hidden = $("#irodoriModeSelect").value === "design";
    $("#irodoriEmotionStrengthSettings").classList.toggle("is-disabled", !$("#irodoriAutoEmotionToggle").checked);
    $("#irodoriEmotionStrengthSelect").disabled = !$("#irodoriAutoEmotionToggle").checked;
  }

  function syncSbv2Ui(info = state?.sbv2 || {}) {
    const models = Array.isArray(info.models) ? info.models : [];
    const modelSelect = $("#sbv2ModelSelect");
    modelSelect.replaceChildren();
    if (!models.length) modelSelect.append(new Option(localized("未追加", "Not added"), ""));
    for (const model of models) modelSelect.append(new Option(`${model.name}${model.ready ? "" : localized("（ファイルなし）", " (file missing)")}`, model.id));
    modelSelect.value = info.modelId || "";
    modelSelect.disabled = !models.length;
    const model = models.find((item) => item.id === modelSelect.value);
    $("#sbv2ModelRenameButton").disabled = !model;
    $("#sbv2ModelRemoveButton").disabled = !model;
    const styleSelect = $("#sbv2StyleSelect");
    styleSelect.replaceChildren();
    for (const speaker of model?.speakers || []) {
      for (const style of speaker.styles || []) styleSelect.append(new Option(`${speaker.name} · ${style.name}`, `${speaker.localId}:${style.localId}`));
    }
    if (!styleSelect.options.length) styleSelect.append(new Option(localized("未選択", "Not selected"), "0:0"));
    const selected = `${Number(info.speakerId) || 0}:${Number(info.styleId) || 0}`;
    styleSelect.value = [...styleSelect.options].some((option) => option.value === selected) ? selected : styleSelect.options[0].value;
    styleSelect.disabled = !model;
    const progress = info.runtimeProgress;
    const progressElement = $("#sbv2Progress");
    if (progress && ["dictionary", "deberta", "aivis-download"].includes(progress.phase) && Number(progress.total) > 0) {
      progressElement.hidden = false;
      progressElement.value = Math.min(100, Math.round((Number(progress.loaded) / Number(progress.total)) * 100));
    } else progressElement.hidden = true;
    const status = $("#sbv2Status");
    if (!model) setStatus(status, localized("JP-ExtraのAIVMXモデルを追加してください。", "Add a JP-Extra AIVMX model."));
    else if (!model.ready) setStatus(status, localized("保存したモデルファイルが見つかりません。再度追加してください。", "The saved model file is missing. Add it again."), true);
    else if (info.device === "aivis") {
      const messages = {
        "aivis-download": localized("AivisSpeechをダウンロードしています…", "Downloading AivisSpeech…"),
        "aivis-start": localized("AivisSpeechを起動しています。初回は辞書などの取得に時間がかかります。", "Starting AivisSpeech. The first launch also downloads language resources."),
        "aivis-ready": localized("AivisSpeechを利用できます。", "AivisSpeech is ready."),
      };
      setStatus(status, messages[progress?.phase] || localized("初回の発話時にAivisSpeechを準備します。", "AivisSpeech will be prepared on first use."));
    }
    else if (progress?.phase === "dictionary") setStatus(status, localized("日本語辞書を初回ダウンロードしています…", "Downloading the Japanese dictionary for first use…"));
    else if (progress?.phase === "deberta") setStatus(status, localized("日本語DeBERTaを初回ダウンロードしています…", "Downloading Japanese DeBERTa for first use…"));
    else if (progress?.phase === "loading") setStatus(status, `${progress.device === "webgpu" ? "WebGPU" : "CPU"}${localized("へモデルを読み込んでいます…", " is loading the model…")}`);
    else if (progress?.phase === "ready") setStatus(status, `${progress.device === "webgpu" ? "WebGPU" : "CPU"}${localized("でJP-Extraを利用できます。", " is ready for JP-Extra.")}`);
    else setStatus(status, localized("JP-Extraモデルを利用できます。初回の音声生成では共通モデルを取得します。", "The JP-Extra model is ready. Shared assets will be downloaded on first synthesis."));
  }

  function updateGeneratorProgress(payload = {}) {
    const progress = $("#generatorProgress");
    progress.classList.toggle("is-active", !["done", "error"].includes(payload.phase) && generatorBusy);
    progress.classList.toggle("is-done", payload.phase === "done");
    progress.classList.toggle("is-error", payload.phase === "error");
    if (payload.message) $("#generatorStatus").textContent = payload.message;
  }

  // Drafts only live in this window. Window tokens expire and must never follow a draft.
  function switchComposerDraft(next) {
    if (next === draftOwner) return;
    if (!draftOwner) { draftOwner = next; return; }
    const input = $("#chatInput");
    if (pendingChatFollowUp) {
      restoreChatFollowUp(pendingChatFollowUp);
      pendingChatFollowUp = null;
    }
    if (input.value || chatAttachments.length || chatSelectedSkillIds.length || chatSelectedMcpServerIds.length) {
      composerDrafts.set(draftOwner, {
        text: input.value, attachments: chatAttachments, skills: chatSelectedSkillIds, servers: chatSelectedMcpServerIds,
      });
    }
    const saved = composerDrafts.get(next);
    composerDrafts.delete(next);
    draftOwner = next;
    setStatus($("#chatStatus"), "");
    input.value = saved?.text || "";
    chatAttachments = saved?.attachments || [];
    chatSelectedSkillIds = saved?.skills || [];
    chatSelectedMcpServerIds = saved?.servers || [];
    setControlWindow(null);
    closeChatAddPopover();
    renderChatAttachments();
    renderChatSelectedSkills();
  }

  function syncHistoryDestination() {
    const filter = $("#historyWorkspace");
    const notice = $("#historyNotice");
    const projects = state.characterWorkspace?.projects || [];
    filter.hidden = chatHistoryView === "conversation" || projects.length < 2;
    notice.hidden = filter.hidden || !viewedWorkspace;
    if (notice.hidden) return;
    const source = projects.find(project => project.id === viewedWorkspace)?.name;
    const destination = state.interactionMode === "work"
      ? state.characterWorkspace.activeProjectName : localized("会話", "Chat");
    $("#historyNotice span").textContent = localized(
      "表示中の履歴　" + source + "　／　送信先　" + destination,
      "Viewing " + source + " · Sending to " + destination);
  }

  function resetHistoryFilter() {
    historyEpoch++;
    viewedWorkspace = "";
    viewedHistory = null;
    $("#historyWorkspace").value = "";
  }

  function renderContextPicker() {
    const messages = state.conversationHistory || [];
    const picker = $("#contextPicker");
    picker.hidden = !messages.length || state.interactionMode !== "work" || state.companionEnabled;
    const list = $("#contextMessages");
    const key = JSON.stringify([state.characterId, state.characterWorkspace?.activeProjectId, messages]);
    if (list.contextKey === key && !picker.hidden) return;
    list.contextKey = key;
    picker.open = false;
    list.replaceChildren();
    if (picker.hidden) { list.contextKey = ""; return; }
    for (const message of messages) {
      const label = document.createElement("label");
      const check = document.createElement("input");
      check.type = "checkbox";
      check.value = message.text;
      label.append(check, document.createTextNode(message.text));
      list.append(label);
    }
  }

  function renderCharacterWorkspace() {
    const workspace = state.characterWorkspace || { activeProjectId: "home", projects: [] };
    const projects = Array.isArray(workspace.projects) ? workspace.projects : [];
    const select = $("#chatWorkProjectSelect");
    select.replaceChildren();
    for (const project of projects) {
      const option = document.createElement("option");
      option.value = project.id;
      option.textContent = `${project.home ? "⌂ " : ""}${project.name}${project.available === false ? localized("（見つかりません）", " (missing)") : ""}`;
      option.disabled = project.available === false;
      select.appendChild(option);
    }
    const work = state.interactionMode === "work";
    switchComposerDraft(JSON.stringify([state.characterId, work ? workspace.activeProjectId || "home" : null]));
    const owner = [state.characterId, workspace.activeProjectId].join("/");
    if (historyOwner !== owner || (viewedWorkspace && !projects.some(p => p.id === viewedWorkspace && p.available !== false))) resetHistoryFilter();
    historyOwner = owner;
    const filter = $("#historyWorkspace");
    const historyLabel = work ? localized("現在の作業先", "Current workspace") : localized("作業履歴", "Work history");
    filter.replaceChildren(new Option(historyLabel + " · " + (workspace.activeProjectName || ""), ""));
    for (const option of select.options) if (option.value !== workspace.activeProjectId) filter.append(option.cloneNode(true));
    filter.value = viewedWorkspace;
    syncHistoryDestination();
    select.add(new Option(localized("別のフォルダーを選ぶ…", "Choose another folder…"), "browse"));
    if (!work) {
      const add = new Option(localized("＋ 作業先を追加", "+ Add workspace"), "");
      add.disabled = true;
      select.prepend(add);
    }
    $("#workspaceLabel").hidden = !work;
    $(".work-settings-link").hidden = !work;
    select.value = work ? workspace.activeProjectId || "home" : "";
    $("#openChatWorkDirectoryButton").hidden = !work;
    $("#leaveWorkspace").hidden = !work;
    $("#interactionModeBadge").hidden = !work && !state.companionEnabled;
    renderContextPicker();
    select.disabled = state.backend !== "codex" || projects.length === 0;
    $("#addCharacterProjectButton").disabled = state.backend !== "codex";

    const list = $("#characterProjectList");
    list.replaceChildren();
    for (const project of projects) {
      const row = document.createElement("article");
      row.className = `character-project-row${project.id === workspace.activeProjectId ? " is-active" : ""}${project.available === false ? " is-missing" : ""}`;
      const info = document.createElement("div");
      const icon = document.createElement("span");
      icon.className = `ui-symbol ${project.home ? "ui-symbol-character" : "ui-symbol-folder"}`;
      icon.setAttribute("aria-hidden", "true");
      const text = document.createElement("span");
      const name = document.createElement("strong");
      name.textContent = project.name;
      const detail = document.createElement("small");
      detail.textContent = project.home
        ? localized("キャラ専用 · 記憶、メモ、生成物", "Character-owned · context, notes, outputs")
        : project.available === false
          ? localized("元のフォルダーが見つかりません", "Original folder is missing")
          : project.id === workspace.activeProjectId
            ? localized("現在の作業先", "Current workspace")
            : localized("既存フォルダーへの参照", "Attached existing folder");
      text.append(name, detail);
      info.append(icon, text);
      const actions = document.createElement("div");
      if (project.available !== false) {
        const use = document.createElement("button");
        use.type = "button";
        use.className = "button button-quiet";
        use.textContent = project.id === workspace.activeProjectId ? localized("開く", "Open") : localized("切り替え", "Switch");
        use.addEventListener("click", async () => {
          use.disabled = true;
          try {
            if (project.id !== workspace.activeProjectId) state = await api.activateWorkProject(project.id);
            else await api.openWorkDirectory();
            syncUi();
          } catch (error) { setStatus($("#characterWorkspaceStatus"), error.message, true); }
          finally { use.disabled = false; }
        });
        actions.appendChild(use);
      }
      if (!project.home) {
        const detach = document.createElement("button");
        detach.type = "button";
        detach.className = "button button-quiet character-project-detach";
        detach.textContent = localized("解除", "Remove");
        detach.addEventListener("click", async () => {
          if (!window.confirm(localized(`「${project.name}」をこのキャラの担当から外しますか？\n元のフォルダーやファイルは削除されません。`, `Remove “${project.name}” from this character?\nThe original folder and files will not be deleted.`))) return;
          try { state = await api.detachWorkProject(project.id); syncUi(); }
          catch (error) { setStatus($("#characterWorkspaceStatus"), error.message, true); }
        });
        actions.appendChild(detach);
      }
      row.append(info, actions);
      list.appendChild(row);
    }
  }

  function renderRemoteDevices(remote) {
    const list = $("#remoteDeviceList");
    const devices = Array.isArray(remote.devices) ? remote.devices : [];
    list.replaceChildren();
    $("#remoteDeviceCount").textContent = localized(`${devices.length}台`, `${devices.length} device${devices.length === 1 ? "" : "s"}`);
    if (!devices.length) {
      const empty = document.createElement("p");
      empty.className = "remote-device-empty";
      empty.textContent = localized("まだペアリングした端末はありません。", "No paired devices yet.");
      list.appendChild(empty);
      return;
    }
    const date = (value) => {
      const parsed = new Date(value);
      return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat(state?.language === "en" ? "en" : "ja", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(parsed) : "—";
    };
    for (const device of devices) {
      const row = document.createElement("article");
      row.className = "remote-device-row";
      const copy = document.createElement("div");
      copy.className = "remote-device-copy";
      const title = document.createElement("div");
      title.className = "remote-device-title";
      const dot = document.createElement("i");
      dot.classList.toggle("is-connected", Boolean(device.connected));
      const name = document.createElement("strong");
      name.textContent = device.name || localized("名前のない端末", "Unnamed device");
      title.append(dot, name);
      const detail = document.createElement("small");
      detail.textContent = device.connected
        ? localized(`表示中 · ${device.address}`, `Open now · ${device.address}`)
        : localized(`最終接続 ${date(device.lastSeenAt)} · 信頼期限 ${date(device.expiresAt)}`, `Last seen ${date(device.lastSeenAt)} · Trusted until ${date(device.expiresAt)}`);
      copy.append(title, detail);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "remote-device-remove";
      remove.textContent = localized("解除", "Disconnect");
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        try { state = await api.revokeRemoteSession(device.id); syncUi(); }
        catch (error) { setStatus($("#remoteConnectionSummary"), error.message, true); }
        finally { remove.disabled = false; }
      });
      row.append(copy, remove);
      list.appendChild(row);
    }
  }

  function syncRemoteUi() {
    const remote = state?.remote || {};
    const enabled = Boolean(remote.enabled);
    const active = Boolean(remote.active);
    $("#remoteAccessToggle").checked = enabled;
    $("#remoteEnabledSettings").hidden = !enabled;
    $("#remoteWorkToggle").checked = Boolean(remote.workEnabled);
    $("#remoteTtsToggle").checked = remote.ttsEnabled !== false;
    $("#remoteStartupGreetingToggle").checked = remote.startupGreetingEnabled !== false;
    $("#remotePcAudioToggle").checked = remote.pcAudioEnabled !== false;
    $("#remoteResponseModeSelect").value = remote.responseMode === "live" ? "live" : "tts";
    const remoteLiveOption = [...$("#remoteResponseModeSelect").options].find((option) => option.value === "live");
    if (remoteLiveOption) remoteLiveOption.disabled = state.backend !== "codex";
    $("#remoteTtsToggle").disabled = remote.responseMode === "live";
    $("#remoteSessionSelect").value = String(remote.sessionMinutes || state.remoteSessionMinutes || 60);
    $("#remotePortInput").value = String(remote.port || state.remotePort || 41317);
    const addressSelect = $("#remoteAddressSelect");
    const selectedAddress = remote.bindAddress || remote.address || "";
    addressSelect.replaceChildren();
    for (const item of remote.availableAddresses || []) {
      const option = document.createElement("option");
      option.value = item.address;
      option.textContent = `${item.interfaceName} · ${item.address}`;
      addressSelect.appendChild(option);
    }
    if (!addressSelect.options.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = localized("プライベートLANが見つかりません", "No private LAN found");
      addressSelect.appendChild(option);
    }
    addressSelect.value = [...addressSelect.options].some((option) => option.value === selectedAddress) ? selectedAddress : addressSelect.options[0].value;
    addressSelect.disabled = !enabled || !remote.availableAddresses?.length;
    const tailscale = remote.tailscale || {};
    const tailscaleManaged = Boolean(tailscale.managed);
    $("#remotePortInput").disabled = !enabled || tailscaleManaged;
    $("#remoteTailscaleHttpsPortInput").value = String(tailscale.httpsPort || state.remoteTailscaleHttpsPort || 443);
    $("#remoteTailscaleHttpsPortInput").disabled = !enabled || tailscaleManaged;
    $("#remoteTailscaleCommand").textContent = tailscale.command || `tailscale serve --bg --https=443 ${remote.port || 41317}`;
    const tailscaleBadge = $("#remoteTailscaleBadge");
    tailscaleBadge.textContent = tailscale.active ? localized("接続中", "Active") : tailscale.installed === false ? localized("未導入", "Not installed") : tailscale.installed === true ? localized("停止中", "Off") : localized("未確認", "Not checked");
    tailscaleBadge.classList.toggle("is-ready", Boolean(tailscale.active));
    const tailscaleUrl = $("#remoteTailscaleUrl");
    tailscaleUrl.hidden = !tailscale.url;
    tailscaleUrl.dataset.url = tailscale.pairingUrl || tailscale.url || "";
    tailscaleUrl.textContent = tailscale.url || localized("HTTPS URLを開く", "Open HTTPS URL");
    $("#refreshRemoteTailscaleButton").disabled = !enabled;
    $("#startRemoteTailscaleButton").disabled = !active || Boolean(tailscale.active);
    $("#stopRemoteTailscaleButton").hidden = !tailscaleManaged;
    $("#stopRemoteTailscaleButton").disabled = !tailscaleManaged;
    setStatus($("#remoteTailscaleStatus"), tailscale.error || (tailscale.active
      ? tailscaleManaged ? localized("CharaDockが管理しているHTTPS接続です。", "This HTTPS route is managed by CharaDock.") : localized("既存のTailscale Serve設定を検出しました。上書きしません。", "An existing Tailscale Serve route was detected and will not be overwritten.")
      : localized("Tailscaleは任意です。通常LANの文字操作だけなら不要です。", "Tailscale is optional and is not needed for text control on the LAN.")), Boolean(tailscale.error));
    const badge = $("#remoteStatusBadge");
    badge.classList.toggle("is-active", active);
    badge.textContent = active ? localized("接続受付中", "Available") : enabled ? localized("開始できません", "Unavailable") : localized("停止中", "Off");
    const qr = $("#remoteQrImage");
    qr.src = active ? remote.qrDataUrl || "" : "";
    const securePairing = Boolean(active && remote.securePairing && remote.pairingTransport === "tailscale");
    qr.alt = securePairing ? localized("Tailscale HTTPS接続用QRコード", "QR code for Tailscale HTTPS") : localized("スマートフォンLAN接続用QRコード", "QR code for phone LAN access");
    $("#remoteQrPlaceholder").textContent = remote.error || (active ? localized("QRコードを準備中…", "Preparing QR code…") : localized("接続を有効にしてください", "Enable phone access"));
    $("#remoteAccessUrl").textContent = remote.url || localized("接続先を準備中", "Preparing address");
    $("#remotePairingTitle").textContent = securePairing ? localized("Tailscale HTTPSで接続", "Connect with Tailscale HTTPS") : localized("QRコードを読み取る", "Scan the QR code");
    const pairingTransport = $("#remotePairingTransport");
    pairingTransport.textContent = securePairing ? "TAILSCALE · HTTPS" : "LOCAL · LAN";
    pairingTransport.classList.toggle("is-secure", securePairing);
    const pairingRouteHint = $("#remotePairingRouteHint");
    pairingRouteHint.textContent = securePairing
      ? localized("このQRコードとコピーURLは、安全なTailscale HTTPSへ直接接続します。", "This QR code and copied URL connect directly over secure Tailscale HTTPS.")
      : localized("Tailscale HTTPSを開始すると、QRコードとコピーURLも安全な接続先へ切り替わります。", "Start Tailscale HTTPS to switch the QR code and copied URL to the secure route.");
    pairingRouteHint.classList.toggle("is-secure", securePairing);
    $("#remotePairingCode").textContent = remote.pairingCode || "--------";
    $("#copyRemoteUrlButton").disabled = !remote.pairingUrl;
    $("#regenerateRemotePairingButton").disabled = !active;
    $("#revokeRemoteSessionsButton").disabled = !active;
    const clients = Number(remote.clients) || 0;
    const connected = Number(remote.connectedClients) || 0;
    setStatus($("#remoteConnectionSummary"), remote.error
      ? remote.error
      : active
        ? localized(`${clients}台をペアリング済み · ${connected}台が表示中`, `${clients} paired · ${connected} currently open`)
        : localized("ローカルLAN接続は停止しています。", "Local LAN access is off."), Boolean(remote.error));
    renderRemoteDevices(remote);
  }

  async function saveRemoteSettings() {
    const toggle = $("#remoteAccessToggle");
    toggle.disabled = true;
    try {
      state = await api.setRemoteConfig({
        enabled: toggle.checked,
        bindAddress: $("#remoteAddressSelect").value,
        workEnabled: $("#remoteWorkToggle").checked,
        ttsEnabled: $("#remoteTtsToggle").checked,
        startupGreetingEnabled: $("#remoteStartupGreetingToggle").checked,
        pcAudioEnabled: $("#remotePcAudioToggle").checked,
        responseMode: $("#remoteResponseModeSelect").value,
        port: Number($("#remotePortInput").value),
        tailscaleHttpsPort: Number($("#remoteTailscaleHttpsPortInput").value),
        sessionMinutes: Number($("#remoteSessionSelect").value),
      });
      syncUi();
    } catch (error) {
      state = await api.getState().catch(() => state);
      if (state?.remote) state.remote.error = error.message;
      syncRemoteUi();
    } finally {
      toggle.disabled = false;
    }
  }

  function renderAtomEchoPorts() {
    const select = $("#atomEchoPortSelect");
    const selected = String(state?.atomEcho?.requestedPort || "");
    select.replaceChildren(new Option(localized("自動検出（FTDI 0403:6001）", "Auto-detect (FTDI 0403:6001)"), ""));
    for (const port of atomEchoPorts) {
      const detail = [port.path, port.manufacturer || port.friendlyName, port.vendorId && port.productId ? `${port.vendorId}:${port.productId}` : ""].filter(Boolean).join(" · ");
      select.appendChild(new Option(detail, port.path));
    }
    if (selected && ![...select.options].some((option) => option.value === selected)) {
      select.appendChild(new Option(localized(`${selected}（現在見つかりません）`, `${selected} (not currently found)`), selected));
    }
    select.value = selected;
  }

  function atomEchoVadThresholdLabel(value) {
    const threshold = Math.max(80, Math.min(800, Math.round(Number(value) || 120)));
    const sensitivity = threshold <= 140
      ? localized("高感度", "High sensitivity")
      : threshold <= 280
        ? localized("標準", "Standard")
        : localized("控えめ", "Reduced sensitivity");
    return `${threshold} · ${sensitivity}`;
  }

  function renderAtomEchoVadStatus() {
    const atom = state?.atomEcho || {};
    const handsFree = atom.captureMode === "hands-free";
    const settings = $("#atomEchoVadThresholdSettings");
    const input = $("#atomEchoVadThresholdInput");
    settings.classList.toggle("is-disabled", !handsFree);
    input.disabled = !handsFree;
    const status = atom.vadStatus;
    let message = localized(
      "小さい値ほど離れた声を拾いやすくなります。周囲の音には自動で追従します。",
      "Lower values pick up voices from farther away. Ambient noise is compensated automatically.",
    );
    if (!handsFree) {
      message = localized("ハンズフリーを選ぶと調整できます。", "Choose hands-free to adjust this setting.");
    } else if (status?.calibrationChunks) {
      message = localized("周囲の音を確認しています…", "Measuring ambient sound…");
    } else if (status?.monitoring || status?.active) {
      message = localized(
        `現在の音声 ${status.rms} · 実効しきい値 ${status.startThreshold} · 周囲ノイズ ${status.noiseFloor}`,
        `Current voice ${status.rms} · effective threshold ${status.startThreshold} · ambient noise ${status.noiseFloor}`,
      );
    }
    setStatus($("#atomEchoVadStatus"), message);
  }

  function syncAtomEchoUi() {
    const atom = state?.atomEcho || {};
    const enabled = Boolean(atom.enabled);
    $("#atomEchoEnabledToggle").checked = enabled;
    $("#atomEchoEnabledSettings").hidden = !enabled;
    const setupDetails = $("#atomEchoSetupDetails");
    const needsWifi = enabled && ["setup-required", "usb-ready"].includes(atom.connectionState) && !atom.wifiSsid;
    if (needsWifi && setupDetails.dataset.needsWifi !== "true") setupDetails.open = true;
    setupDetails.dataset.needsWifi = String(needsWifi);
    $("#atomEchoLiveIdleTimeoutToggle").checked = atom.liveIdleTimeoutEnabled === true;
    renderAtomEchoPorts();
    const captureMode = atom.captureMode === "hands-free" ? "hands-free" : "push-to-talk";
    $("#atomEchoCaptureModeSelect").value = captureMode;
    const vadThresholdInput = $("#atomEchoVadThresholdInput");
    if (document.activeElement !== vadThresholdInput) vadThresholdInput.value = String(Math.max(80, Math.min(800, Number(atom.vadThreshold) || 120)));
    $("#atomEchoVadThresholdOutput").textContent = atomEchoVadThresholdLabel(vadThresholdInput.value);
    updateRangeProgress(vadThresholdInput);
    renderAtomEchoVadStatus();
    const outputGainInput = $("#atomEchoOutputGainInput");
    if (document.activeElement !== outputGainInput) outputGainInput.value = String(Math.max(50, Math.min(150, Number(atom.outputGain) || 100)));
    $("#atomEchoOutputGainOutput").textContent = `${Math.round(Number(outputGainInput.value) || 100)}%`;
    updateRangeProgress(outputGainInput);
    const badge = $("#atomEchoStatusBadge");
    const labels = {
      off: localized("停止中", "Off"),
      connecting: localized("接続中", "Connecting"),
      "setup-required": localized("初期設定", "Setup required"),
      "usb-ready": localized("USB設定可", "USB setup ready"),
      ready: localized("Wi-Fi接続済み", "Wi-Fi connected"),
      error: localized("要確認", "Needs attention"),
    };
    badge.textContent = labels[atom.connectionState] || labels.off;
    badge.classList.toggle("is-ready", Boolean(atom.wirelessConnected));
    $("#testAtomEchoSpeakerButton").disabled = !atom.connected || !atom.ttsReady;
    $("#provisionAtomEchoWifiButton").disabled = !atom.usb?.connected;
    const ssidInput = $("#atomEchoWifiSsidInput");
    if (document.activeElement !== ssidInput && !ssidInput.value && atom.wifiSsid) ssidInput.value = atom.wifiSsid;
    const setup = atom.wifiSetup || {};
    let setupMessage = "";
    if (setup.error) setupMessage = setup.error;
    else if (setup.phase === "connected") setupMessage = localized("Wi-Fi設定を保存し、ネットワークへ接続しました。", "Wi-Fi settings were saved and the device joined the network.");
    else if (setup.phase === "connecting") setupMessage = localized("ATOM EchoをWi-Fiへ接続しています…", "Connecting ATOM Echo to Wi-Fi…");
    else if (atom.usb?.connected) setupMessage = localized("USBを認識しました。Wi-Fi情報を入力して設定できます。", "USB detected. Enter Wi-Fi details to configure the device.");
    else setupMessage = localized("初期設定するときだけATOM EchoをPCへUSB接続します。", "Connect ATOM Echo to this PC over USB only for initial setup.");
    setStatus($("#atomEchoWifiSetupStatus"), setupMessage, Boolean(setup.error));
    let message = atom.error || "";
    if (!message && atom.liveError) message = atom.liveError;
    if (!message && atom.wirelessConnected) {
      const interaction = atom.interactionMode === "work"
        ? localized("Work", "Work")
        : localized("Chat", "Chat");
      const route = atom.inputMode === "live"
        ? atom.beatriceActive
          ? localized(`GPT-Live ${interaction} · Beatrice 2`, `GPT-Live ${interaction} · Beatrice 2`)
          : localized(`GPT-Live ${interaction}`, `GPT-Live ${interaction}`)
        : localized(`${interaction} · キャラクターTTS`, `${interaction} · character TTS`);
      message = localized(
        captureMode === "hands-free"
          ? `${atom.wifiSsid || "Wi-Fi"}から無線接続中 · ${route} · ハンズフリー待受中です。そのまま話しかけてください。`
          : `${atom.wifiSsid || "Wi-Fi"}から無線接続中 · ${route} · ボタンを押したまま話してください。`,
        captureMode === "hands-free"
          ? `Connected wirelessly through ${atom.wifiSsid || "Wi-Fi"} · ${route} · Hands-free listening is active. Just start speaking.`
          : `Connected wirelessly through ${atom.wifiSsid || "Wi-Fi"} · ${route} · Hold the button while speaking.`,
      );
    } else if (!message && atom.usb?.connected) {
      message = localized("USB接続済みです。上のWi-Fi初期設定を完了してください。", "Connected over USB. Complete Wi-Fi setup above.");
    } else if (!message && atom.paired) {
      message = localized(`${atom.wifiSsid || "設定済みWi-Fi"}上のATOM Echoを待っています…`, `Waiting for ATOM Echo on ${atom.wifiSsid || "the configured Wi-Fi"}…`);
    } else if (!message && enabled) {
      message = localized("初期設定用USBまたは設定済みATOM Echoを探しています…", "Looking for setup USB or a configured ATOM Echo…");
    } else if (!message) {
      message = localized("ATOM Echoは停止しています。", "ATOM Echo is off.");
    }
    if (enabled && atom.inputMode !== "live" && !atom.streamingSpeechReady) {
      message += localized(" 音声入力にはストリーミング音声認識モデルの導入が必要です。", " Install a streaming speech model for voice input.");
    }
    if (enabled && atom.inputMode !== "live" && !atom.ttsReady) {
      message += localized(" 音声出力にはWindows標準以外の通常TTSを選んでください。", " Choose a non-system standard TTS provider for audio output.");
    }
    setStatus($("#atomEchoStatus"), message, Boolean(atom.error));
  }

  async function refreshAtomEchoPorts() {
    const button = $("#refreshAtomEchoPortsButton");
    button.disabled = true;
    try {
      atomEchoPorts = await api.listAtomEchoPorts();
      renderAtomEchoPorts();
      if (!atomEchoPorts.length) setStatus($("#atomEchoStatus"), localized("USBシリアルポートが見つかりません。", "No USB serial ports were found."), true);
    } catch (error) {
      setStatus($("#atomEchoStatus"), error.message, true);
    } finally {
      button.disabled = false;
    }
  }

  async function saveAtomEchoSettings() {
    const toggle = $("#atomEchoEnabledToggle");
    toggle.disabled = true;
    try {
      state = await api.setAtomEchoConfig({
        enabled: toggle.checked,
        port: $("#atomEchoPortSelect").value,
        outputGain: Number($("#atomEchoOutputGainInput").value),
        captureMode: $("#atomEchoCaptureModeSelect").value,
        vadThreshold: Number($("#atomEchoVadThresholdInput").value),
        liveIdleTimeoutEnabled: $("#atomEchoLiveIdleTimeoutToggle").checked,
      });
      syncUi();
    } catch (error) {
      state = await api.getState().catch(() => state);
      if (state?.atomEcho) state.atomEcho.error = error.message;
      syncAtomEchoUi();
    } finally {
      toggle.disabled = false;
    }
  }

  async function provisionAtomEchoWifi() {
    const button = $("#provisionAtomEchoWifiButton");
    button.disabled = true;
    setStatus($("#atomEchoWifiSetupStatus"), localized("Wi-Fi情報をATOM Echoへ安全に渡しています…", "Sending Wi-Fi settings directly to ATOM Echo…"));
    try {
      state = await api.provisionAtomEchoWifi({
        ssid: $("#atomEchoWifiSsidInput").value,
        password: $("#atomEchoWifiPasswordInput").value,
      });
      $("#atomEchoWifiPasswordInput").value = "";
      syncUi();
      setStatus($("#atomEchoWifiSetupStatus"), localized("設定を保存しました。無線接続を待っています…", "Settings saved. Waiting for the wireless connection…"));
    } catch (error) {
      setStatus($("#atomEchoWifiSetupStatus"), error.message, true);
    } finally {
      button.disabled = !state?.atomEcho?.usb?.connected;
    }
  }

  function renderRlcd42Ports() {
    const select = $("#rlcd42PortSelect");
    const selected = String(state?.rlcd42?.requestedPort || "");
    select.replaceChildren(new Option(localized("自動検出（ESP32-S3）", "Auto-detect (ESP32-S3)"), ""));
    for (const port of rlcd42Ports) {
      const detail = [port.path, port.manufacturer || port.friendlyName, port.vendorId && port.productId ? `${port.vendorId}:${port.productId}` : ""].filter(Boolean).join(" · ");
      select.appendChild(new Option(detail, port.path));
    }
    if (selected && ![...select.options].some((option) => option.value === selected)) {
      select.appendChild(new Option(localized(`${selected}（現在見つかりません）`, `${selected} (not currently found)`), selected));
    }
    select.value = selected;
  }

  function renderRlcd42VadStatus() {
    const rlcd = state?.rlcd42 || {};
    const enabled = rlcd.microphoneEnabled !== false;
    const handsFree = enabled && ["hands-free", "camera-hands-free"].includes(rlcd.captureMode);
    const settings = $("#rlcd42VadThresholdSettings");
    const input = $("#rlcd42VadThresholdInput");
    settings.classList.toggle("is-disabled", !handsFree);
    input.disabled = !handsFree;
    const status = rlcd.vadStatus;
    let message = localized(
      "小さい値ほど離れた声を拾いやすくなります。周囲の音には自動で追従します。",
      "Lower values pick up voices from farther away. Ambient noise is compensated automatically.",
    );
    if (!enabled) message = localized("マイクは停止しています。", "The microphone is off.");
    else if (!rlcd.microphoneReady && rlcd.connected) {
      message = localized("マイク対応のCharaDockファームウェアへ更新してください。", "Update to the microphone-enabled CharaDock firmware.");
    } else if (rlcd.captureMode === "camera-hands-free" && !rlcd.cameraHandsFreeReady) {
      message = localized("顔と声で会話を始めるには対応ファームウェアが必要です。", "Camera-assisted conversation requires compatible firmware.");
    } else if (!handsFree) message = rlcd.boardType === "m5stack-stackchan-k151"
      ? rlcd.headTapReady ? localized("タップして話すか、長押しして話せます。", "Tap to talk or hold while speaking.") : localized("頭に触れている間だけ録音します。", "Recording runs while you hold the head sensor.")
      : localized("KEYを押している間だけ録音します。", "Recording runs only while KEY is held.");
    else if (status?.calibrationChunks) message = localized("周囲の音を確認しています…", "Measuring ambient sound…");
    else if (status?.monitoring || status?.active) {
      message = localized(
        `現在の音声 ${status.rms} · 実効しきい値 ${status.startThreshold} · 周囲ノイズ ${status.noiseFloor}`,
        `Current voice ${status.rms} · effective threshold ${status.startThreshold} · ambient noise ${status.noiseFloor}`,
      );
    }
    setStatus($("#rlcd42VadStatus"), message, Boolean(enabled && rlcd.connected && !rlcd.microphoneReady));
  }

  function activeCharacterDeviceName() {
    return state?.rlcd42?.boardType === "m5stack-stackchan-k151" ? "StackChan" : "RLCD 4.2";
  }

  let infraredBusy = false;
  let infraredLearning = false;
  let infraredView = "";
  function syncInfrared(rlcd, stackchan) {
    $("#stackchanInfrared").hidden = !stackchan;
    if (!stackchan) return;
    $("#infraredHelp").textContent = rlcd.infraredReady
      ? "操作名を入力して学習を開始し、15秒以内に頭の上面中央（IR）に向けてボタンを一度押し、そのまま1秒保ってください。エアコンは「冷房26度」のように状態ごとに登録できます。"
      : "赤外線対応ファームウェアのStackChanを接続すると、信号の学習とテストができます。";
    $("#infraredLearn").disabled = !rlcd.infraredReady || infraredBusy || !$("#infraredName").value.trim();
    $("#infraredDiagnose").hidden = !rlcd.infraredOpticalCheck;
    $("#infraredDiagnose").disabled = infraredBusy;
    $("#infraredCancel").hidden = !infraredLearning;
    for (const selector of ["#infraredName", "#infraredAlias"]) $(selector).disabled = infraredBusy;
    const rows = rlcd.infraredActions || [];
    const view = JSON.stringify([rows, rlcd.deviceId, rlcd.infraredReady, infraredBusy, localized("ja", "en")]);
    if (view === infraredView) return;
    infraredView = view;
    const list = $("#infraredList");
    list.replaceChildren();
    for (const row of rows) {
      const item = document.createElement("div");
      item.className = "button-row";
      const label = document.createElement("span");
      label.textContent = row.alias ? row.name + "　「" + row.alias + "」" : row.name;
      item.append(label);
      for (const [cmd, title] of [["test", "送信テスト"], ["relearn", "再学習"], ["delete", "削除"]]) {
        const button = document.createElement("button");
        button.type = "button"; button.textContent = localized(title, {test: "Test signal", relearn: "Learn again", delete: "Delete"}[cmd]);
        button.setAttribute("aria-label", row.name + " " + button.textContent);
        button.disabled = infraredBusy || (cmd !== "delete" && (!rlcd.infraredReady || row.deviceId !== rlcd.deviceId));
        button.onclick = () => cmd === "relearn" ? runInfrared("learn", row, row.name) : runInfrared(cmd, row.id, row.name);
        item.append(button);
      }
      list.append(item);
    }
  }
  async function runInfrared(command, input, name) {
    if (infraredBusy) return;
    infraredBusy = true;
    infraredLearning = command === "learn";
    const status = $("#infraredStatus");
    status.textContent = infraredLearning ? "StackChanに接続しています…" : command === "test" ? "送信中…" : "";
    syncRlcd42Ui();
    try {
      const result = await api.stackchanInfrared(command, input);
      if (command === "diagnose") {
        status.textContent = result.detected ? "頭から送った試験信号を、本体の受光部で確認できました。"
          : "反射光を確認できませんでした。白い紙を頭の上面から2〜5cmの位置にかざし、もう一度試してください。";
        return;
      }
      if (command === "learn") {
        $("#infraredName").value = ""; $("#infraredAlias").value = "";
        status.textContent = localized(`「${name}」を登録しました。頭の上面中央（IR）を家電の受光部に向けて送信テストを試せます。`,
          `Saved “${name}”. Point the IR window on top of the head toward the appliance and test the signal.`);
      } else status.textContent = command === "test" ? localized(`「${name}」の信号を送信しました。`, `Sent the signal for “${name}”.`)
        : localized(`「${name}」を削除しました。`, `Deleted “${name}”.`);
    } catch (error) {
      status.textContent = String(error.message || error).replace(/^.*?Error: /, "");
    } finally {
      infraredBusy = infraredLearning = false;
      syncRlcd42Ui();
    }
  }

  function syncRlcd42Ui() {
    const rlcd = state?.rlcd42 || {};
    const enabled = Boolean(rlcd.enabled);
    const stackchan = rlcd.boardType === "m5stack-stackchan-k151";
    $("#characterDeviceBoardSelect").value = stackchan ? "m5stack-stackchan-k151" : "waveshare-rlcd-4.2";
    $("#characterDeviceBoardLabel").textContent = localized("設定する端末", "Device to configure");
    $("#characterDeviceConnections").textContent = (state?.characterDevices || []).map(device => {
      const status = device.connected ? device.transport === "wifi" ? localized("Wi-Fi接続", "Connected over Wi-Fi")
        : localized("USB接続", "Connected over USB")
        : device.enabled ? localized("接続待ち", "Waiting for connection")
        : localized("オフ", "Off");
      return device.name + " " + status;
    }).join("　·　");
    $("#rlcd42Title").textContent = activeCharacterDeviceName();
    syncInfrared(rlcd, stackchan);
    $("#stackchanFeatureNote").hidden = !stackchan;
    $("#stackchanMotionControls").hidden = !stackchan;
    $("#stackchanMotionEnable").disabled = !rlcd.connected;
    $("#stackchanMotionDisable").disabled = !rlcd.connected;
    $("#stackchanMotionStatus").textContent = rlcd.connected && rlcd.motionEnabled
      ? localized("首の動き：オン", "Head movement on") : localized("首の動き：オフ", "Head movement off");
    $("#stackchanPitchSettings").hidden = !stackchan || !rlcd.homePitchReady;
    $("#stackchanPitchLabel").textContent = localized("首の基本角度", "Head resting angle");
    $("#stackchanPitchHelp").textContent = localized("数値を上げると上を向きます。動きを有効にすると適用されます。", "Higher values look upward. Applies when head movement is enabled.");
    const pitch = $("#stackchanPitchInput");
    if (document.activeElement !== pitch) pitch.value = String(rlcd.homePitch ?? 8);
    $("#stackchanPitchValue").textContent = pitch.value + "°";
    updateRangeProgress(pitch);
    $("#rlcd42ArtStyleSelect").closest("section").hidden = stackchan;
    $("#rlcd42SensorDetails").hidden = stackchan;
    $("#rlcd42CaptureModeSelect").querySelector('[value="hands-free"]').disabled = stackchan && !rlcd.handsFreeReady;
    const cameraMode = $("#rlcd42CaptureModeSelect").querySelector('[value="camera-hands-free"]');
    cameraMode.hidden = !stackchan;
    cameraMode.disabled = !rlcd.cameraHandsFreeReady;
    cameraMode.textContent = localized("顔と声で会話を始める", "Start conversations with face and voice");
    $("#stackchanCameraControls").hidden = !stackchan;
    $("#stackchanCameraPreview").disabled = !rlcd.cameraPreviewReady;
    $("#rlcd42QuickControls").hidden = !enabled;
    $("#rlcd42QuickTitle").textContent = stackchan
      ? localized("本体のマイク・スピーカー・カメラ", "Device mic, speaker and camera")
      : localized("本体のマイクとスピーカー", "Device mic and speaker");
    $("#rlcd42QuickMicrophoneLabel").textContent = localized("マイク", "Microphone");
    $("#rlcd42QuickSpeakerLabel").textContent = localized("スピーカー", "Speaker");
    $("#stackchanQuickCamera").hidden = !stackchan;
    $("#stackchanQuickCameraLabel").textContent = localized("カメラ", "Camera");
    const privacyMuted = rlcd.privacyMuted === true;
    const privacyStatus = $("#stackchanPrivacyStatus");
    privacyStatus.hidden = !stackchan && !privacyMuted;
    privacyStatus.textContent = !stackchan ? localized("本体は会議ミュート中です。解除するにはBOOTを1回短押ししてください。", "The device is meeting-muted. Briefly press BOOT on the device to unmute.") : privacyMuted
      ? localized("一括オフ中。画面右上の鍵を長押しすると解除します。", "All off. Hold the lock on the device screen to restore access.")
      : localized("本体の画面右上の鍵を長押しすると、3つをまとめてオフにできます。", "Hold the lock on the device screen to switch all three off.");
    $("#rlcd42MicrophoneToggle").disabled = privacyMuted;
    $("#rlcd42SpeakerToggle").disabled = privacyMuted;
    $("#stackchanCameraToggle").checked = !privacyMuted && rlcd.cameraEnabled !== false;
    $("#stackchanCameraToggle").disabled = privacyMuted || (rlcd.connected && !rlcd.cameraControlsReady);
    $("#stackchanTrackFaceLabel").textContent = localized("顔に首を向ける", "Turn toward faces");
    $("#stackchanTrackFaceHelp").textContent = localized(
      "待機中に本体内で顔の位置を検出します。首の動きとカメラがオンのときに動きます。",
      "Detects face position on the device while idle. Requires head movement and camera access.");
    $("#stackchanTrackFaceToggle").checked = rlcd.faceTrackingEnabled === true;
    $("#stackchanTrackFaceToggle").disabled = privacyMuted || !rlcd.cameraControlsReady || rlcd.cameraEnabled === false;
    $("#rlcd42CaptureModeSelect").querySelector('[value="push-to-talk"]').textContent = rlcd.headTapReady ? localized("頭をタップ・長押しして話す", "Tap or hold to speak") : stackchan ? "頭に触れたまま話す" : "KEYを押して話す";
    $("#rlcd42EnabledToggle").checked = enabled;
    $("#rlcd42EnabledSettings").hidden = !enabled;
    $("#rlcd42LiveIdleTimeoutToggle").checked = rlcd.liveIdleTimeoutEnabled === true;
    renderRlcd42Ports();
    $("#rlcd42TransportSelect").value = ["usb", "wifi"].includes(rlcd.transportPreference) ? rlcd.transportPreference : "auto";
    $("#rlcd42ArtStyleSelect").value = rlcd.artStyle === "manga" ? "manga" : "illustration";
    $("#rlcd42CaptionModeSelect").value = rlcd.captionMode === "off" ? "off" : "auto";
    $("#rlcd42SpeakerToggle").checked = !privacyMuted && rlcd.speakerEnabled !== false;
    const outputGainInput = $("#rlcd42OutputGainInput");
    if (document.activeElement !== outputGainInput) outputGainInput.value = String(Math.max(50, Math.min(150, Number(rlcd.outputGain) || 100)));
    $("#rlcd42OutputGainOutput").textContent = `${Math.round(Number(outputGainInput.value) || 100)}%`;
    updateRangeProgress(outputGainInput);
    $("#rlcd42MicrophoneToggle").checked = !privacyMuted && rlcd.microphoneEnabled !== false;
    $("#rlcd42CaptureModeSelect").value = rlcd.captureMode || "push-to-talk";
    const addressMode = $("#rlcd42AddressModeSelect");
    addressMode.value = rlcd.jevAddressMode || "inherit";
    $("#rlcd42AddressModeLabel").textContent = localized("この端末の呼びかけ判定", "Address detection on this device");
    $("#rlcd42AddressModeHelp").textContent = localized("ハンズフリーで通常TTSを使うときに適用します。", "Applies to hands-free input with standard TTS.");
    const addressOptions = {
      inherit: ["共通設定に従う", "Use shared setting"], off: ["オフ", "Off"],
      standard: ["標準", "Standard"], strict: ["厳しめ", "Strict"], living: ["リビング向け", "Living room"],
    };
    for (const option of addressMode.options) option.textContent = localized(...addressOptions[option.value]);
    const cameraConversation = rlcd.captureMode === "camera-hands-free";
    const handsFree = rlcd.captureMode === "hands-free" || cameraConversation;
    $("#stackchanFeatureNote").textContent = rlcd.headTapReady
      ? localized("頭を一度タップして話しかけてください。話し終えると送信します。長押しで話したり、もう一度タップして録音を終えたりできます。", "Tap once and speak. Pause to send, tap again to finish, or hold to talk.")
      : cameraConversation && rlcd.cameraTapReady
      ? localized("顔と声で会話を始められます。頭を一度タップして話すこともできます。話し終えると録音が止まります。",
        "Start a conversation with your face and voice, or tap the head once and speak. Recording stops when you finish.")
      : localized("頭に触れたまま話し、再生中のタッチで割り込みます。話す声に口が合い、動きを有効にすると相づちや返事に首の仕草が加わります。",
        "Hold the head sensor to speak, and touch it during playback to interrupt. Mouth movement follows speech. Enable motion for head gestures.");
    const faceHold = $("#stackchanFaceHoldInput");
    $("#stackchanFaceHoldSettings").hidden = !cameraConversation || !rlcd.faceHoldReady || rlcd.cameraEnabled === false;
    $("#stackchanFaceHoldLabel").textContent = localized("顔を検知してからの待ち時間", "Face detection delay");
    $("#stackchanFaceHoldHelp").textContent = localized("長くすると、通りすがりに反応しにくくなります。", "A longer delay reduces activation when someone walks past.");
    faceHold.disabled = rlcd.microphoneEnabled === false || privacyMuted;
    if (document.activeElement !== faceHold) faceHold.value = String(rlcd.faceHoldMs || 1000);
    $("#stackchanFaceHoldValue").textContent = localized(`${Number(faceHold.value) / 1000}秒`, `${Number(faceHold.value) / 1000} s`);
    updateRangeProgress(faceHold);
    $("#rlcd42CaptureModeSelect").disabled = rlcd.microphoneEnabled === false;
    const vadThresholdInput = $("#rlcd42VadThresholdInput");
    if (document.activeElement !== vadThresholdInput) vadThresholdInput.value = String(Math.max(80, Math.min(800, Number(rlcd.vadThreshold) || 120)));
    $("#rlcd42VadThresholdOutput").textContent = atomEchoVadThresholdLabel(vadThresholdInput.value);
    updateRangeProgress(vadThresholdInput);
    renderRlcd42VadStatus();

    const activeTransport = rlcd.connected && ["usb", "wifi"].includes(rlcd.transport) ? rlcd.transport : "";
    const transportLabel = activeTransport === "usb" ? "USB" : activeTransport === "wifi" ? "Wi-Fi" : "";
    const badge = $("#rlcd42StatusBadge");
    const labels = {
      off: localized("停止中", "Off"),
      connecting: localized("接続中", "Connecting"),
      "setup-required": localized("初期設定", "Setup required"),
      "usb-ready": localized("USB接続", "USB connected"),
      ready: transportLabel ? localized(`${transportLabel}接続`, `${transportLabel} connected`) : localized("接続済み", "Connected"),
      error: localized("要確認", "Needs attention"),
    };
    badge.textContent = labels[rlcd.connectionState] || labels.off;
    const connectionDetail = activeTransport === "usb" ? rlcd.port : activeTransport === "wifi" ? rlcd.wifiSsid : "";
    $("#rlcd42ActiveConnection").textContent = transportLabel
      ? localized(`現在の接続 ${transportLabel}${connectionDetail ? `（${connectionDetail}）` : ""}`,
        `Current connection ${transportLabel}${connectionDetail ? ` (${connectionDetail})` : ""}`)
      : localized("現在は接続されていません", "No active connection");
    badge.classList.toggle("is-ready", Boolean(rlcd.connected));
    badge.classList.toggle("is-warning", rlcd.connectionState === "error");
    const battery = stackchan && rlcd.connected ? rlcd.device?.battery : null;
    const batteryStatus = $("#stackchanBatteryStatus");
    batteryStatus.hidden = !battery;
    if (battery) {
      const percent = `${battery.percent}%`;
      const level = localized(`電池 ${percent}`, `Battery ${percent}`);
      const charging = battery.state === "charging";
      const full = battery.state === "full";
      const condition = charging ? localized("充電中", "Charging") : full ? localized("充電済み", "Charged") : "";
      const description = condition ? `${level} · ${condition}` : level;
      $("#stackchanBatteryPercent").textContent = percent;
      batteryStatus.title = description;
      batteryStatus.setAttribute("aria-label", description);
      batteryStatus.style.setProperty("--battery-level", percent);
      batteryStatus.classList.toggle("is-charging", charging);
      batteryStatus.classList.toggle("is-full", full);
      batteryStatus.classList.toggle("is-low", battery.percent <= 15 && battery.state === "discharging");
    }
    $("#syncRlcd42DisplayButton").disabled = !rlcd.connected;
    $("#testRlcd42SpeakerButton").disabled = !rlcd.connected
      || rlcd.speakerEnabled === false
      || !rlcd.playbackReady
      || !rlcd.ttsReady;
    $("#provisionRlcd42WifiButton").disabled = !rlcd.usb?.connected;
    const ssidInput = $("#rlcd42WifiSsidInput");
    if (document.activeElement !== ssidInput && !ssidInput.value && rlcd.wifiSsid) ssidInput.value = rlcd.wifiSsid;
    const setup = rlcd.wifiSetup || {};
    let setupMessage = "";
    if (setup.error) setupMessage = setup.error;
    else if (setup.phase === "connected" || setup.connected) setupMessage = localized("Wi-Fi設定を保存し、ネットワークへ接続しました。", "Wi-Fi settings were saved and the device joined the network.");
    else if (setup.phase === "connecting") setupMessage = localized(`${activeCharacterDeviceName()}をWi-Fiへ接続しています…`, `Connecting ${activeCharacterDeviceName()} to Wi-Fi…`);
    else if (rlcd.usb?.connected) setupMessage = localized("USBを認識しました。Wi-Fi情報を入力して設定できます。", "USB detected. Enter Wi-Fi details to configure the device.");
    else setupMessage = localized(`初回設定では${activeCharacterDeviceName()}をUSBで接続します。`, `Connect ${activeCharacterDeviceName()} over USB for initial setup.`);
    setStatus($("#rlcd42WifiSetupStatus"), setupMessage, Boolean(setup.error));

    let audioMessage;
    let audioError = false;
    if (rlcd.speakerEnabled === false) {
      audioMessage = localized("音声はPC側で再生します。", "Speech plays on the PC.");
    } else if (!rlcd.connected) {
      audioMessage = localized("USBまたはWi-Fi接続後にスピーカーを確認できます。", "Connect over USB or Wi-Fi to check the speaker.");
    } else if (!rlcd.playbackReady) {
      audioMessage = localized("スピーカー対応のCharaDockファームウェアへ更新してください。", "Update to the speaker-enabled CharaDock firmware.");
      audioError = true;
    } else if (!rlcd.ttsReady) {
      audioMessage = localized("「キャラクターの声」で通常TTSを選ぶと本体から再生できます。", "Choose a standard TTS provider under Character Voice to play on the device.");
    } else {
      audioMessage = localized(
        `${rlcd.inputMode === "live" ? "GPT-Live" : rlcd.ttsProvider || "通常TTS"}のPC生成音声を本体スピーカーへ送ります。`,
        `${rlcd.inputMode === "live" ? "GPT-Live" : rlcd.ttsProvider || "Standard TTS"} audio generated on the PC will play on the device speaker.`,
      );
    }
    setStatus($("#rlcd42AudioStatus"), audioMessage, audioError);

    const sensors = rlcd.sensors || {};
    const available = sensors.available || {};
    $("#rlcd42Temperature").textContent = available.temperatureHumidity && Number.isFinite(Number(sensors.temperatureC))
      ? `${Number(sensors.temperatureC).toFixed(1)} °C` : "--";
    $("#rlcd42Humidity").textContent = available.temperatureHumidity && Number.isFinite(Number(sensors.humidityPercent))
      ? `${Math.round(Number(sensors.humidityPercent))}%` : "--";
    $("#rlcd42Battery").textContent = available.battery && Number.isFinite(Number(sensors.batteryPercent))
      ? `${Math.round(Number(sensors.batteryPercent))}%` : "--";
    $("#rlcd42Firmware").textContent = String(rlcd.device?.firmware || "--");

    let message = String(rlcd.error || "");
    if (!message && activeTransport === "wifi") {
      const route = rlcd.inputMode === "live"
        ? rlcd.beatriceActive ? "GPT-Live · Beatrice 2" : "GPT-Live"
        : rlcd.interactionMode === "work" ? "Work · キャラクターTTS" : "Chat · キャラクターTTS";
      message = localized(
        `${rlcd.wifiSsid || "Wi-Fi"}から無線接続中 · ${route} · ${cameraConversation ? "本体に顔を向けて話してください。" : handsFree ? "そのまま話しかけられます。" : rlcd.headTapReady ? "頭をタップして話してください。" : stackchan ? "頭に触れたまま話してください。" : "KEYを押したまま話してください。"}`,
        `Connected wirelessly through ${rlcd.wifiSsid || "Wi-Fi"} · ${route} · ${cameraConversation ? "Face StackChan and speak." : handsFree ? "Just start speaking." : stackchan ? "Hold the head sensor while speaking." : "Hold KEY while speaking."}`,
      );
    } else if (!message && rlcd.connected) {
      message = localized(
        `${rlcd.port || "USB"}で接続中です。${cameraConversation ? "本体に顔を向けて話してください。" : handsFree ? "そのまま話しかけられます。" : rlcd.headTapReady ? "頭をタップして話してください。" : stackchan ? "頭に触れたまま話してください。" : "KEYを押したまま話してください。"}`,
        `Connected through ${rlcd.port || "USB"}. ${cameraConversation ? "Face StackChan and speak." : handsFree ? "Just start speaking." : stackchan ? "Hold the head sensor while speaking." : "Hold KEY while speaking."}`,
      );
    } else if (!message && rlcd.paired) {
      message = localized(`${rlcd.wifiSsid || "設定済みWi-Fi"}上のRLCD 4.2を待っています…`, `Waiting for RLCD 4.2 on ${rlcd.wifiSsid || "the configured Wi-Fi"}…`);
    } else if (!message && enabled) {
      message = localized("初期設定用USBまたは設定済みRLCD 4.2を探しています…", "Looking for setup USB or a configured RLCD 4.2…");
    } else if (!message) {
      message = localized("RLCD 4.2は停止しています。", "RLCD 4.2 is off.");
    }
    if (enabled && rlcd.microphoneEnabled !== false && rlcd.inputMode !== "live" && !rlcd.streamingSpeechReady) {
      message += localized(" 音声入力にはストリーミング音声認識モデルの導入が必要です。", " Install a streaming speech model for voice input.");
    }
    if (stackchan) message = message.replaceAll("RLCD 4.2", "StackChan").replaceAll("KEYを押したまま", "頭に触れたまま").replaceAll("Hold KEY", "Touch and hold the head");
    setStatus($("#rlcd42Status"), message, Boolean(rlcd.error));
  }

  async function refreshRlcd42Ports() {
    const button = $("#refreshRlcd42PortsButton");
    button.disabled = true;
    try {
      rlcd42Ports = await api.listRlcd42Ports();
      renderRlcd42Ports();
      if (!rlcd42Ports.length) setStatus($("#rlcd42Status"), localized("USBシリアルポートが見つかりません。", "No USB serial ports were found."), true);
    } catch (error) {
      setStatus($("#rlcd42Status"), error.message, true);
    } finally {
      button.disabled = false;
    }
  }

  async function saveRlcd42Settings() {
    const toggle = $("#rlcd42EnabledToggle");
    toggle.disabled = true;
    try {
      state = await api.setRlcd42Config({
        boardType: $("#characterDeviceBoardSelect").value,
        enabled: toggle.checked,
        transport: $("#rlcd42TransportSelect").value,
        port: $("#rlcd42PortSelect").value,
        artStyle: $("#rlcd42ArtStyleSelect").value,
        captionMode: $("#rlcd42CaptionModeSelect").value,
        outputGain: Number($("#rlcd42OutputGainInput").value),
        captureMode: $("#rlcd42CaptureModeSelect").value,
        vadThreshold: Number($("#rlcd42VadThresholdInput").value),
        liveIdleTimeoutEnabled: $("#rlcd42LiveIdleTimeoutToggle").checked,
      });
      syncUi();
    } catch (error) {
      state = await api.getState().catch(() => state);
      if (state?.rlcd42) state.rlcd42.error = error.message;
      syncRlcd42Ui();
    } finally {
      toggle.disabled = false;
    }
  }

  async function provisionRlcd42Wifi() {
    const button = $("#provisionRlcd42WifiButton");
    button.disabled = true;
    setStatus($("#rlcd42WifiSetupStatus"), localized(`Wi-Fi情報を${activeCharacterDeviceName()}へ送信しています…`, `Sending Wi-Fi settings to ${activeCharacterDeviceName()}…`));
    try {
      state = await api.provisionRlcd42Wifi({
        ssid: $("#rlcd42WifiSsidInput").value,
        password: $("#rlcd42WifiPasswordInput").value,
      });
      $("#rlcd42WifiPasswordInput").value = "";
      syncUi();
      setStatus($("#rlcd42WifiSetupStatus"), localized("設定を保存しました。無線接続を待っています…", "Settings saved. Waiting for the wireless connection…"));
    } catch (error) {
      setStatus($("#rlcd42WifiSetupStatus"), error.message, true);
    } finally {
      button.disabled = !state?.rlcd42?.usb?.connected;
    }
  }

  function decisionKeyConfigured() {
    return state?.decisionProvider === "decisions" ? state?.hasApiKey === true : state?.jevApiKeyConfigured === true;
  }

  function syncJevUi() {
    for (const element of $$("[data-jev-ja]")) {
      element.textContent = localized(element.dataset.jevJa, element.dataset.jevEn);
    }
    const decisions = state?.decisionProvider === "decisions";
    $("#decisionProviderSelect").value = decisions ? "decisions" : "jev";
    $("#decisionProviderSelect").disabled = jevBusy;
    $("#decisionJevKeySettings").hidden = decisions;
    $("#decisionOpenAIKeySettings").hidden = !decisions;
    $("#apiKeyInput").disabled = jevBusy;
    $("#saveApiKeyButton").disabled = jevBusy || !$("#apiKeyInput").value.trim();
    $("#clearApiKeyButton").disabled = jevBusy || !state?.hasApiKey;
    const enabled = state?.jevEnabled === true;
    $("#decisionFeaturesCard").hidden = !enabled;
    const connection = $("#decisionConnection");
    if (connection.dataset.enabled !== String(enabled)) {
      connection.open = enabled && !decisionKeyConfigured();
      connection.dataset.enabled = String(enabled);
    }
    $("#jevEnabledToggle").checked = enabled;
    $("#jevEnabledToggle").disabled = jevBusy;
    $("#jevMediaEnabledToggle").checked = state?.jevMediaEnabled !== false;
    $("#jevExpressionEnabledToggle").checked = state?.jevExpressionEnabled !== false;
    $("#thinkingFillerEnabledToggle").checked = state?.thinkingFillerEnabled !== false;
    $("#thinkingFillerEnabledToggle").disabled = jevBusy || !enabled;
    $("#jevNikePerformanceEnabledToggle").checked = state?.jevNikePerformanceEnabled === true;
    $("#jevKohakuPerformanceEnabledToggle").checked = state?.jevKohakuPerformanceEnabled === true;
    $("#jevKohakuPerformanceEnabledToggle").disabled = jevBusy || !enabled || state?.jevExpressionEnabled === false;
    $("#jevAddressModeSelect").value = state?.jevAddressMode || "off";
    $("#jevAddressModeSelect").disabled = jevBusy;
    $("#jevNikePerformanceEnabledToggle").disabled = jevBusy || !enabled || state?.jevExpressionEnabled === false;
    const kohaku = state?.characterId === "amber-avatar";
    const performanceOn = kohaku ? state?.jevKohakuPerformanceEnabled === true
      : state?.characterId === "nike-avatar" && state?.jevNikePerformanceEnabled === true;
    for (const button of $$("[data-jev-preview]")) button.disabled = jevBusy || !enabled || !decisionKeyConfigured()
      || state?.jevExpressionEnabled === false || !performanceOn
      || (kohaku && ["joy", "worried", "proud", "exasperated"].includes(button.dataset.jevPreview));
    $("#jevMediaEnabledToggle").disabled = jevBusy || !enabled;
    $("#jevExpressionEnabledToggle").disabled = jevBusy || !enabled;
    $("#jevApiKeyInput").disabled = jevBusy;
    $("#saveJevApiKeyButton").disabled = jevBusy || !$("#jevApiKeyInput").value.trim();
    $("#clearJevApiKeyButton").disabled = jevBusy || !state?.jevApiKeyConfigured;
    $("#testJevConnectionButton").disabled = jevBusy || !enabled || !decisionKeyConfigured() || (!decisions && Boolean($("#jevApiKeyInput").value.trim()));
    $("#jevApiKeyState").textContent = !state?.jevApiKeyConfigured
      ? localized("APIキー未設定", "API key not configured")
      : state.jevApiKeyPersistence === "encrypted"
        ? localized("APIキー設定済み（暗号化保存）", "API key configured (encrypted storage)")
        : localized("APIキー設定済み（今回のみ）", "API key configured (this session only)");
  }

  async function saveJevConfig(keyAction, status = $("#jevStatus")) {
    if (jevBusy) return;
    const payload = {
      provider: $("#decisionProviderSelect").value,
      enabled: $("#jevEnabledToggle").checked,
      mediaEnabled: $("#jevMediaEnabledToggle").checked,
      expressionEnabled: $("#jevExpressionEnabledToggle").checked,
      fillerEnabled: $("#thinkingFillerEnabledToggle").checked,
      nikePerformanceEnabled: $("#jevNikePerformanceEnabledToggle").checked,
      kohakuPerformanceEnabled: $("#jevKohakuPerformanceEnabledToggle").checked,
      addressMode: $("#jevAddressModeSelect").value,
    };
    if (keyAction === "save") {
      const key = $("#jevApiKeyInput").value.trim();
      if (!key) return;
      payload.apiKey = key;
    } else if (keyAction === "clear") payload.apiKey = "";
    jevBusy = true;
    if (keyAction) $("#jevApiKeyInput").value = "";
    syncJevUi();
    try {
      state = await api.setJevConfig(payload);
      syncUi();
      setStatus(status, localized("判断アシスト設定を保存しました。", "Decision assist settings saved."));
    } catch {
      setStatus(status, localized("判断アシスト設定を保存できませんでした。", "Could not save decision assist settings."), true);
    } finally {
      jevBusy = false;
      syncJevUi();
    }
  }

  async function testJevConnection() {
    if (jevBusy || !state?.jevEnabled || !decisionKeyConfigured()
      || (state?.decisionProvider !== "decisions" && $("#jevApiKeyInput").value.trim())) return;
    jevBusy = true;
    syncJevUi();
    setStatus($("#jevStatus"), localized("接続を確認しています…", "Testing connection…"));
    try {
      const result = await api.testJevConnection();
      const latency = Number.isFinite(result?.latencyMs) ? ` (${Math.max(0, Math.round(result.latencyMs))} ms)` : "";
      setStatus($("#jevStatus"), result?.ok
        ? localized("接続できました。", "Connected.") + latency
        : localized("接続できませんでした。APIキーと接続を確認してください。", "Connection failed. Check the API key and connection."), !result?.ok);
    } catch {
      // Do not render raw IPC/provider errors, which may contain credentials.
      setStatus($("#jevStatus"), localized("接続テストに失敗しました。", "Connection test failed."), true);
    } finally {
      jevBusy = false;
      syncJevUi();
    }
  }

  function syncUi() {
    i18n?.setLanguage(state.language || "ja");
    $("#modelDownloadProxyInput").defaultValue = state.modelDownloadProxy || "";
    syncJevUi();
    renderCodexCompanion();
    document.documentElement.dataset.character = state.characterId || "amber-avatar";
    const sidebarCharacter = currentCharacter();
    if (sidebarCharacter) {
      $("#sidebarCharacterPreview").src = sidebarCharacter.thumbnailUrl;
      const initialAssistantLabel = $("#initialAssistantLabel");
      if (initialAssistantLabel) initialAssistantLabel.textContent = sidebarCharacter.name;
      const initialAvatar = $("#chatLog .message.is-assistant .message-avatar");
      if (initialAvatar) initialAvatar.textContent = [...sidebarCharacter.name][0];
    }
    if (renderedConversationCharacterId !== state.characterId && chatHistoryView === "conversation") {
      renderedConversationCharacterId = state.characterId;
      renderConversationHistory(state.conversationHistory);
    }
    renderControlCommands(state.commandJobs);
    workHistoryState = state.workHistory && Array.isArray(state.workHistory.runs) ? state.workHistory : workHistoryState;
    $("#interactionModeBadge").textContent = state.companionEnabled ? "Companion" : state.interactionMode === "work" ? "Work" : "Chat";
    renderCharacterWorkspace();
    syncRemoteUi();
    syncAtomEchoUi();
    syncRlcd42Ui();
    $("#openChatWorkDirectoryButton").disabled = !state.hasWorkDirectory;
    $("#chatComposerHint").textContent = state.companionEnabled
      ? localized("Companionは閲覧専用 · 会話するにはCompanionを停止", "Companion is read-only · Stop it to chat")
      : state.interactionMode === "work"
      ? localized("この作業先のファイルを変更できます", "Can edit files in this workspace")
      : state.speechInputProvider === "streaming-local" && state.streamingSpeechModel?.installed
        ? localized("音声入力はキャラ横のマイクから", "Use the mic beside the character to speak")
        : localized("文字で会話", "Text chat");
    if (chatHistoryView !== "conversation" && !streamingMessage && !realtimeAssistantActive) renderWorkHistory(workHistoryState);
    renderCharacters();
    syncCharacterEditor();
    renderSkills();
    renderMcpServers();
    renderChatSelectedSkills();
    if (!$("#chatAddPopover").hidden) renderChatSkillPicker();
    syncGeneratorUi();
    setCodexModelOptions($("#codexChatModelInput"), state.codexChatModel || state.codexModel || "");
    $("#codexChatReasoningEffortSelect").value = state.codexChatReasoningEffort || "";
    setCodexModelOptions($("#codexWorkModelInput"), state.codexWorkModel || state.codexModel || "");
    $("#codexWorkReasoningEffortSelect").value = state.codexWorkReasoningEffort || "";
    $("#codexWorkNetworkAccessToggle").checked = state.workNetworkAccess === true;
    $("#codexWorkNetworkAccessToggle").disabled = Boolean(chatBusy || workHistoryState.activeWorkRunId || realtimePeerConnection || realtimeStarting);
    $("#languageSelect").value = state.language || "ja";
    $("#controlShellEnabledToggle").checked = state.controlShellEnabled === true;
    $("#controlShellEnabledToggle").disabled = !state.computerBrowserControlEnabled;
    $("#agentDesktopEnabledToggle").checked = state.agentDesktopEnabled !== false;
    $("#agentDesktopEnabledToggle").disabled = !state.computerBrowserControlEnabled;
    $("#chatChooseControlWindow").hidden = !state.computerBrowserControlEnabled || state.agentDesktopEnabled === false;
    $("#personalTabsToggle").checked = state.personalTabsEnabled === true;
    $("#personalTabSetup").disabled = !state.personalTabsEnabled || !state.computerBrowserControlEnabled;
    if (document.activeElement !== $("#controlWindowsApps")) $("#controlWindowsApps").value = state.controlWindowsApps || "";
    if (document.activeElement !== $("#controlBrowserHosts")) $("#controlBrowserHosts").value = state.controlBrowserHosts || "";
    $("#rememberControlBrowserToggle").checked = state.rememberControlBrowser === true;
    $("#rememberControlBrowserToggle").disabled = !state.computerBrowserControlEnabled;
    $("#agentBrowserEnabledToggle").checked = state.agentBrowserEnabled === true;
    $("#agentBrowserEnabledToggle").disabled = preparingAgentBrowser || !state.computerBrowserControlEnabled;
    $("#computerBrowserControlEnabledToggle").checked = state.computerBrowserControlEnabled === true;
    $("#alwaysOnTopToggle").checked = Boolean(state.alwaysOnTop);
    const pointerMode = state.mascotPointerMode || (state.clickThrough ? "click-through" : "interactive");
    const pointerModeInput = $(`input[name="mascotPointerMode"][value="${pointerMode}"]`);
    if (pointerModeInput) pointerModeInput.checked = true;
    $("#mouseFollowToggle").checked = Boolean(state.mouseFollow);
    $("#launchAtLoginToggle").checked = Boolean(state.launchAtLogin);
    $("#ttsToggle").checked = Boolean(state.ttsEnabled);
    $("#characterTtsLabel").textContent = state.characterTts?.characterName || "このキャラクター";
    syncRealtimeVoiceUi();
    syncBeatriceUi();
    $("#ttsProviderSelect").value = state.ttsProvider || "chibi-tts";
    $("#styleBertVits2UrlInput").value = state.styleBertVits2Url || "http://localhost:5000";
    $("#styleBertVits2ModelIdInput").value = Number(state.styleBertVits2ModelId) || 0;
    $("#styleBertVits2SpeedInput").value = Number(state.styleBertVits2Speed) || 1;
    $("#styleBertVits2Settings").hidden = $("#ttsProviderSelect").value !== "style-bert-vits2";
    $("#sbv2StyleWeightInput").value = Number.isFinite(Number(state.sbv2StyleWeight)) ? Number(state.sbv2StyleWeight) : 1;
    $("#sbv2SpeedInput").value = Number(state.sbv2Speed) || 1;
    $("#sbv2DeviceSelect").value = state.sbv2Device || "auto";
    $("#sbv2Settings").hidden = $("#ttsProviderSelect").value !== "sbv2-jp-extra";
    syncSbv2Ui();
    $("#supertonicVoiceSelect").value = state.supertonicVoice || "F1";
    $("#supertonicSpeedInput").value = Number(state.supertonicSpeed) || 1;
    $("#supertonicStepsInput").value = Number(state.supertonicSteps) || 8;
    $("#supertonicSettings").hidden = $("#ttsProviderSelect").value !== "supertonic-3";
    syncSupertonicUi();
    const chibiSelect = $("#chibiVoiceSelect");
    const localVoice = state.chibiVoices?.includes("kohaku");
    const localOption = chibiSelect.querySelector('[value="kohaku"]');
    if (localVoice && !localOption) chibiSelect.add(new Option(localized("コハク（試作）", "Kohaku (experimental)"), "kohaku"));
    if (!localVoice) localOption?.remove();
    chibiSelect.value = state.chibiVoice || "mio";
    $("#chibiCredit").hidden = chibiSelect.value !== "kohaku";
    $("#chibiSpeedInput").value = Number(state.chibiSpeed) || 1;
    $("#chibiSettings").hidden = $("#ttsProviderSelect").value !== "chibi-tts";
    $("#speechCppRuntimeSelect").value = state.speechCppRuntime || "auto";
    $("#speechCppPddDecoderSelect").value = state.speechCppPddDecoder || "w768-48k";
    $("#speechCppModelSelect").value = Object.hasOwn(nativeModels, state.speechCppModelVariant) ? state.speechCppModelVariant : "v5-pdd2";
    $("#speechCppStepsInput").value = state[selectedNativeModel().steps] || selectedNativeModel().initial;
    $("#irodoriSpeedInput").value = Number(state.irodoriSpeed) || 1;
    $("#irodoriModeSelect").value = state.irodoriMode || "reference";
    $("#irodoriCaptionInput").value = state.irodoriCaption || "自然で明瞭な日本語。落ち着いた親しみやすい口調で話す。";
    $("#irodoriAutoEmotionToggle").checked = state.irodoriAutoEmotion !== false;
    $("#irodoriEmotionStrengthSelect").value = ["subtle", "natural", "expressive"].includes(state.irodoriEmotionStrength) ? state.irodoriEmotionStrength : "natural";
    $("#irodoriSeedInput").value = Number(state.irodoriSeed) || 0;
    $("#irodoriSettings").hidden = $("#ttsProviderSelect").value !== "speech-cpp";
    syncIrodoriUi();
    $("#englishPronunciationToggle").checked = state.englishPronunciationEnabled !== false;
    $("#englishPronunciationDictionaryInput").value = state.englishPronunciationDictionary || "";
    $("#speechInputProviderSelect").value = state.speechInputProvider || "browser";
    $("#realtimeAutoStartOnTextToggle").checked = state.realtimeAutoStartOnText !== false;
    $("#realtimeAutoStartOnPetToggle").checked = state.realtimeAutoStartOnPet === true;
    $("#sherpaOnnxSettings").hidden = $("#speechInputProviderSelect").value !== "sherpa-onnx";
    $("#streamingSpeechSettings").hidden = $("#speechInputProviderSelect").value !== "streaming-local";
    const recordedSpeechSelected = ["streaming-local", "sherpa-onnx"].includes($("#speechInputProviderSelect").value);
    $("#voiceActivationSettings").hidden = !recordedSpeechSelected;
    $("#voiceActivationModeSelect").value = state.voiceActivationMode || "vad";
    $("#vadSensitivitySelect").value = state.vadSensitivity || "normal";
    $("#voiceAutoSendToggle").checked = state.voiceAutoSend !== false;
    $("#voiceAutoSendCountdownToggle").checked = state.voiceAutoSendCountdown !== false;
    const autoSendDelay = [1000, 1500, 2000, 3000, 5000].includes(Number(state.voiceAutoSendDelayMs)) ? Number(state.voiceAutoSendDelayMs) : 1500;
    $("#voiceAutoSendDelaySelect").value = String(autoSendDelay);
    const countdownSettings = $("#voiceAutoSendCountdownSettings");
    countdownSettings.classList.toggle("is-disabled", !$("#voiceAutoSendToggle").checked);
    $("#voiceAutoSendCountdownToggle").disabled = !$("#voiceAutoSendToggle").checked;
    $("#voiceAutoSendDelaySelect").disabled = !$("#voiceAutoSendToggle").checked || !$("#voiceAutoSendCountdownToggle").checked;
    syncSherpaModelUi(state.sherpaModel);
    syncStreamingSpeechModelUi(state.streamingSpeechModel);
    syncSpeechEnhancementUi();
    syncVoiceRoutingUi();
    const storagePanel = $("#voiceStorage");
    const assignment = JSON.stringify([state.characterId, state.ttsProvider, state.speechCppModelVariant,
      ...Object.values(nativeModels).map(model => state.speechCpp?.[model.sample]?.installed),
      state.supertonic?.sampleModel?.installed]);
    if (storagePanel.dataset.assignment !== assignment) {
      storagePanel.dataset.assignment = assignment;
      if (storagePanel.open) storagePanel.dispatchEvent(new Event("voice-storage-change"));
    }
    $("#positionLockedToggle").checked = Boolean(state.positionLocked);
    $("#edgeSnapToggle").checked = Boolean(state.edgeSnap);
    const displaySelect = $("#displaySelect");
    displaySelect.replaceChildren(new Option("自動（メインモニター）", ""));
    for (const display of state.displays || []) displaySelect.appendChild(new Option(display.label, display.id));
    displaySelect.value = state.preferredDisplayId || "";
    $("#apiKeyState").textContent = state.hasApiKey
      ? `APIキー設定済み（${state.apiKeyPersistence === "encrypted" ? "暗号化保存" : "今回のみ"}）`
      : "APIキー未設定";
    $("#connectionLabel").textContent = "Codex";
    $("#connectionDetail").textContent = codexAccount?.signedIn ? localized("接続済み", "Connected") : localized("ログインしてください", "Sign in to connect");
    $("#connectionPill").classList.toggle("is-error", Boolean(codexAccount && !codexAccount.signedIn));
    syncUpdateUi();
    syncOnboarding();
  }

  async function refreshCodexAccount() {
    const button = $("#codexLoginButton"), onboardingButton = $("#onboardingLoginButton");
    button.disabled = true;
    try {
      const account = await api.getCodexAccount();
      accountCheckError = "";
      codexAccount = account;
      if (typeof account.available === "boolean") state.codexAvailable = account.available;
      button.dataset.action = account.signedIn || account.pending ? "logout" : "login";
      button.textContent = account.pending ? localized("ログインを中止", "Cancel sign-in") : account.signedIn
        ? localized("接続を解除", "Disconnect") : localized("Codex用にログイン", "Sign in for Codex");
      button.classList.toggle("button-secondary", !account.signedIn);
      button.classList.toggle("button-quiet", account.signedIn);
      const message = account.pending ? localized("ブラウザでログインと利用許可を完了してください。", "Complete sign-in and authorization in your browser.")
        : account.signedIn ? localized("Codexに接続済み", "Connected to Codex")
        : account.error ? localized("もう一度Codexにログインしてください。", "Sign in to Codex again.")
        : localized("Codexにログインしていません。", "Not signed in to Codex.");
      $("#codexAccountState").textContent = message;
      $("#onboardingAccountState").textContent = message;
      $("#connectionLabel").textContent = "Codex";
      $("#connectionDetail").textContent = message;
      $("#connectionPill").classList.toggle("is-error", !account.signedIn && !account.pending);
      return account.signedIn;
    } catch (error) {
      accountCheckError = error.message;
      codexAccount = null;
      $("#codexAccountState").textContent = error.message;
      return false;
    } finally {
      button.disabled = Boolean(chatBusy || workHistoryState.activeWorkRunId || realtimePeerConnection || realtimeStarting);
      accountChecked = true;
      onboardingButton.disabled = Boolean(codexAccount?.signedIn || codexAccount?.pending);
      syncOnboardingReadiness();
    }
  }

  async function refreshLiveAccount() {
    try {
      liveAccount = await api.getLiveAccount();
      syncLiveBadge();
      $("#codexLiveAccountState").textContent = liveAccount.signedIn ? localized("Live用のCodexログイン済み", "Signed in to Codex for Live") : localized("Live用にCodexへのログインが必要です。", "Sign in to Codex to use Live.");
      $("#codexLiveLoginButton").disabled = Boolean(liveAccount.signedIn || chatBusy || workHistoryState.activeWorkRunId || realtimePeerConnection || realtimeStarting);
      syncOnboardingDelivery();
      return liveAccount.signedIn;
    } catch (error) { $("#codexLiveAccountState").textContent = error.message; return false; }
  }

  async function waitForCodexLogin() {
    const epoch = ++loginPollEpoch;
    for (let attempt = 0; attempt < 300; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      if (epoch !== loginPollEpoch) return;
      if (await refreshCodexAccount()) {
        await refreshCodexModels();
        await refreshLiveAccount();
        setStatus($("#connectionStatus"), localized("Codexへの接続を確認しました。", "Connected to Codex."));
        return;
      }
    }
    setStatus($("#connectionStatus"), localized("ログインを再開してください。", "Start sign-in again."), true);
  }

  let preparingAgentBrowser = false;

  async function saveSettings() {
    state = await api.saveSettings({
      language: $("#languageSelect").value,
      backend: "codex",
      codexChatModel: $("#codexChatModelInput").value.trim(),
      codexChatReasoningEffort: $("#codexChatReasoningEffortSelect").value,
      codexWorkModel: $("#codexWorkModelInput").value.trim(),
      codexWorkReasoningEffort: $("#codexWorkReasoningEffortSelect").value,
      workNetworkAccess: $("#codexWorkNetworkAccessToggle").checked,
      controlShellEnabled: $("#controlShellEnabledToggle").checked,
      agentDesktopEnabled: $("#agentDesktopEnabledToggle").checked,
      personalTabsEnabled: $("#personalTabsToggle").checked,
      controlWindowsApps: $("#controlWindowsApps").value,
      controlBrowserHosts: $("#controlBrowserHosts").value,
      rememberControlBrowser: $("#rememberControlBrowserToggle").checked,
      agentBrowserEnabled: $("#agentBrowserEnabledToggle").checked,
      computerBrowserControlEnabled: $("#computerBrowserControlEnabledToggle").checked,
      alwaysOnTop: $("#alwaysOnTopToggle").checked,
      mascotPointerMode: $('input[name="mascotPointerMode"]:checked')?.value || "interactive",
      mouseFollow: $("#mouseFollowToggle").checked,
      launchAtLogin: $("#launchAtLoginToggle").checked,
      ttsEnabled: $("#ttsToggle").checked,
      ttsProvider: $("#ttsProviderSelect").value,
      realtimeVoice: $("#realtimeVoiceSelect").value,
      realtimeVoiceConversion: $("#realtimeVoiceConversionSelect").value,
      beatriceModelId: $("#beatriceModelSelect").value,
      beatriceVoiceId: Number($("#beatriceVoiceSelect").value) || 0,
      beatricePitchShift: Number($("#beatricePitchShiftInput").value),
      beatriceFormantShift: Number($("#beatriceFormantShiftInput").value),
      beatriceInputGain: Number($("#beatriceInputGainInput").value),
      beatriceOutputGain: Number($("#beatriceOutputGainInput").value),
      beatriceIntonation: Number($("#beatriceIntonationInput").value),
      beatricePitchCorrection: Number($("#beatricePitchCorrectionInput").value),
      beatricePitchCorrectionType: Number($("#beatricePitchCorrectionTypeSelect").value),
      styleBertVits2Url: $("#styleBertVits2UrlInput").value.trim(),
      styleBertVits2ModelId: Number($("#styleBertVits2ModelIdInput").value),
      styleBertVits2Speed: Number($("#styleBertVits2SpeedInput").value),
      supertonicVoice: $("#supertonicVoiceSelect").value,
      supertonicSpeed: Number($("#supertonicSpeedInput").value),
      supertonicSteps: Number($("#supertonicStepsInput").value),
      speechCppRuntime: $("#speechCppRuntimeSelect").value,
      speechCppModelVariant: $("#speechCppModelSelect").value,
      speechCppPddDecoder: $("#speechCppPddDecoderSelect").value,
      speechCppV5Steps: $("#speechCppModelSelect").value === "v5" ? Number($("#speechCppStepsInput").value) : state.speechCppV5Steps,
      chibiVoice: $("#chibiVoiceSelect").value,
      chibiSpeed: Number($("#chibiSpeedInput").value),
      irodoriVoiceId: $("#irodoriVoiceSelect").value,
      irodoriMode: $("#irodoriModeSelect").value,
      irodoriCaption: $("#irodoriCaptionInput").value,
      irodoriAutoEmotion: $("#irodoriAutoEmotionToggle").checked,
      irodoriEmotionStrength: $("#irodoriEmotionStrengthSelect").value,
      irodoriSpeed: Number($("#irodoriSpeedInput").value),
      irodoriSeed: Number($("#irodoriSeedInput").value),
      sbv2ModelId: $("#sbv2ModelSelect").value,
      sbv2SpeakerId: Number($("#sbv2StyleSelect").value.split(":")[0]) || 0,
      sbv2StyleId: Number($("#sbv2StyleSelect").value.split(":")[1]) || 0,
      sbv2StyleWeight: Number($("#sbv2StyleWeightInput").value),
      sbv2Speed: Number($("#sbv2SpeedInput").value),
      sbv2Device: $("#sbv2DeviceSelect").value,
      englishPronunciationEnabled: $("#englishPronunciationToggle").checked,
      englishPronunciationDictionary: $("#englishPronunciationDictionaryInput").value,
      speechInputProvider: $("#speechInputProviderSelect").value,
      realtimeAutoStartOnText: $("#realtimeAutoStartOnTextToggle").checked,
      realtimeAutoStartOnPet: $("#realtimeAutoStartOnPetToggle").checked,
      sherpaModelId: $("#sherpaModelSelect").value || state?.sherpaModelId,
      streamingSpeechModelId: $("#streamingSpeechModelSelect").value || state?.streamingSpeechModelId,
      speechEnhancementEnabled: $("#speechEnhancementToggle").checked,
      inworldSavaEnabled: $("#inworldSavaToggle").checked,
      speechLanguage: state?.speechLanguage || "ja-JP",
      voiceActivationMode: $("#voiceActivationModeSelect").value,
      vadSensitivity: $("#vadSensitivitySelect").value,
      voiceAutoSend: $("#voiceAutoSendToggle").checked,
      voiceAutoSendCountdown: $("#voiceAutoSendCountdownToggle").checked,
      voiceAutoSendDelayMs: Number($("#voiceAutoSendDelaySelect").value),
      updateChecksEnabled: $("#updateChecksToggle").checked,
      updateChannel: $("#updateChannelSelect").value,
      positionLocked: $("#positionLockedToggle").checked,
      edgeSnap: $("#edgeSnapToggle").checked,
      preferredDisplayId: $("#displaySelect").value,
    });
    syncUi();
  }

  let micTest = null;
  function stopMicTest() {
    if (!micTest) return;
    const test = micTest;
    micTest = null;
    cancelAnimationFrame(test.frame);
    clearTimeout(test.timer);
    test.stream?.getTracks().forEach(track => track.stop());
    test.context?.close().catch(() => {});
    $("#testMic").textContent = localized("入力テスト", "Test input");
    $("#micMeter").hidden = true;
    $("#micResult").textContent = test.peak > 0.015
      ? localized("マイクの入力を確認しました。", "Microphone input detected.")
      : localized("音を検出できませんでした。マイクを確認してください。", "No sound detected. Check your microphone.");
  }

  async function testMicrophone() {
    if (micTest) return stopMicTest();
    const test = micTest = { peak: 0 };
    $("#testMic").textContent = localized("停止", "Stop");
    $("#micResult").textContent = localized("話しかけてください。音量だけを確認します。", "Speak to check your input level.");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({audio: {autoGainControl: false, echoCancellation: false, noiseSuppression: false}, video: false});
      if (test !== micTest) return stream.getTracks().forEach(track => track.stop());
      test.stream = stream;
      test.context = new AudioContext();
      await test.context.resume();
      if (test !== micTest) return;
      const analyser = test.context.createAnalyser();
      const silence = test.context.createGain();
      silence.gain.value = 0;
      test.context.createMediaStreamSource(stream).connect(analyser).connect(silence).connect(test.context.destination);
      const data = new Float32Array(analyser.fftSize);
      const meter = $("#micMeter");
      meter.hidden = false;
      const read = () => {
        if (micTest !== test) return;
        analyser.getFloatTimeDomainData(data);
        const rms = Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length);
        test.peak = Math.max(test.peak, rms);
        meter.value = Math.min(1, rms * 8);
        test.frame = requestAnimationFrame(read);
      };
      read();
      test.timer = setTimeout(stopMicTest, 8000);
    } catch (error) {
      if (test !== micTest) return;
      stopMicTest();
      $("#micResult").textContent = firstInputError(error);
    }
  }

  async function ensureAudioStream() {
    if (audioStream?.active) return audioStream;
    audioStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
    return audioStream;
  }

  async function startLipSync() {
    await ensureAudioStream();
    audioContext ||= new AudioContext();
    analyser ||= audioContext.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.45;
    const source = audioContext.createMediaStreamSource(audioStream);
    source.connect(analyser);
    lipSyncActive = true;
    $("#micLipSyncButton")?.setAttribute("aria-pressed", "true");
    const samples = new Float32Array(analyser.fftSize);
    const update = (now) => {
      if (!lipSyncActive) return;
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const value of samples) {
        const sample = value;
        sum += sample * sample;
      }
      const rms = Math.sqrt(sum / samples.length);
      const level = Math.min(2, rms * 9);
      const meter = $("#micMeter i");
      if (meter) meter.style.width = `${Math.min(100, level * 85)}%`;
      if (now - lastVoiceSentAt > 48) {
        lastVoiceSentAt = now;
        api.sendVoiceLevel(level, playbackVowel(samples, audioContext.sampleRate)).catch(() => {});
      }
      meterFrame = requestAnimationFrame(update);
    };
    meterFrame = requestAnimationFrame(update);
  }

  function stopLipSync() {
    lipSyncActive = false;
    cancelAnimationFrame(meterFrame);
    $("#micLipSyncButton")?.setAttribute("aria-pressed", "false");
    const meter = $("#micMeter i");
    if (meter) meter.style.width = "0%";
    api.sendVoiceLevel(0).catch(() => {});
  }

  async function toggleLipSync() {
    try {
      if (lipSyncActive) stopLipSync();
      else await startLipSync();
    } catch (error) {
      setStatus($("#chatStatus"), `マイクを開始できません: ${error.message}`, true);
    }
  }

  function startBrowserSpeechRecognition() {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) return false;
    if (speechRecognition) {
      speechRecognition.stop();
      return true;
    }
    speechRecognition = new Recognition();
    speechRecognition.lang = state.speechLanguage || "ja-JP";
    speechRecognition.interimResults = true;
    speechRecognition.continuous = false;
    let finalText = "";
    speechRecognition.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const value = event.results[i][0]?.transcript || "";
        if (event.results[i].isFinal) finalText += value;
        else interim += value;
      }
      $("#chatInput").value = finalText + interim;
    };
    speechRecognition.onerror = (event) => setStatus($("#chatStatus"), `音声入力: ${event.error}`, true);
    speechRecognition.onend = () => {
      speechRecognition = null;
      $("#speechInputButton")?.setAttribute("aria-pressed", "false");
      setStatus($("#chatStatus"), finalText ? "音声を入力欄へ追加しました。" : "音声入力を終了しました。");
    };
    speechRecognition.start();
    $("#speechInputButton")?.setAttribute("aria-pressed", "true");
    setStatus($("#chatStatus"), "話してください…");
    return true;
  }

  async function startFallbackSpeechInput(message = "端末音声認識へ切り替えました。") {
    setStatus($("#chatStatus"), message, true);
    try {
      if (speechRecognition || mediaRecorder?.state === "recording") return true;
      if (startBrowserSpeechRecognition()) return true;
      await toggleRecordedSpeechInput();
      return true;
    } catch (error) {
      setStatus($("#chatStatus"), `音声入力を開始できません: ${error.message}`, true);
      return false;
    }
  }

  async function decodeRecordedAudio(blob) {
    audioContext ||= new AudioContext();
    await audioContext.resume();
    const decoded = await audioContext.decodeAudioData(await blob.arrayBuffer());
    const samples = new Float32Array(decoded.length);
    for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
      const values = decoded.getChannelData(channel);
      for (let index = 0; index < values.length; index += 1) samples[index] += values[index] / decoded.numberOfChannels;
    }
    return { samples, sampleRate: Math.round(decoded.sampleRate) };
  }

  async function transcribeWithSherpaOnnx(blob) {
    const { samples, sampleRate } = await decodeRecordedAudio(blob);
    if (!samples.length) throw new Error("録音された音声が空です。");
    if (samples.byteLength > 60 * 1024 * 1024) throw new Error("録音が長すぎます。短く区切ってください。");
    return api.transcribeSherpa({ samples, sampleRate });
  }

  function closeRealtimeAudio() {
    realtimeStartGeneration += 1;
    try { realtimeDataChannel?.close(); } catch {}
    try { realtimePeerConnection?.close(); } catch {}
    realtimeInputBridge?.close();
    realtimeRemoteAudio?.pause();
    if (realtimeRemoteAudio) realtimeRemoteAudio.srcObject = null;
    realtimeDataChannel = null;
    realtimePeerConnection = null;
    realtimeInputBridge = null;
    realtimeRemoteAudio = null;
    stopRealtimeOutputMeter();
    realtimeBeatriceConverter?.stop().catch(() => {});
    realtimeBeatriceConverter = null;
    realtimeStarting = false;
    syncLiveBadge();
    realtimeUserTranscript = "";
    realtimePendingTypedText = "";
    realtimeTypedChatTurnActive = false;
    realtimeAssistantMessage = null;
    realtimeAssistantText = "";
    realtimeAssistantActive = false;
    realtimeOutputSuppressed = false;
    $("#speechInputButton")?.setAttribute("aria-pressed", "false");
    syncMissingVoiceNotice();
  }

  function setRealtimeOutputSuppressed(suppressed) {
    realtimeOutputSuppressed = Boolean(suppressed);
    if (realtimeRemoteAudio) realtimeRemoteAudio.muted = realtimeOutputSuppressed;
    realtimeBeatriceConverter?.setMuted(realtimeOutputSuppressed);
    if (realtimeOutputSuppressed) api.sendVoiceLevel(0).catch(() => {});
  }

  function reportRealtimeOutputRms(rawRms, now = performance.now(), samples, rate) {
    if (realtimeOutputSuppressed) return;
    if (!(Number(rawRms) > 0)) {
      realtimeSpeechEnvelope.reset();
      api.sendVoiceLevel(0).catch(() => {});
      return;
    }
    const level = realtimeSpeechEnvelope.sample(rawRms, now);
    if (now - realtimeMeterLastSentAt < 32) return;
    realtimeMeterLastSentAt = now;
    api.sendVoiceLevel(level, playbackVowel(samples, rate)).catch(() => {});
  }

  function stopRealtimeOutputMeter() {
    cancelAnimationFrame(realtimeMeterFrame);
    realtimeMeterFrame = 0;
    try { realtimeMeterSource?.disconnect(); } catch {}
    try { realtimeMeterAnalyser?.disconnect(); } catch {}
    try { realtimeMeterSilence?.disconnect(); } catch {}
    realtimeMeterSource = null;
    realtimeMeterAnalyser = null;
    realtimeMeterSilence = null;
    realtimeMeterSamples = null;
    realtimeMeterLastSentAt = 0;
    const context = realtimeMeterContext;
    realtimeMeterContext = null;
    context?.close().catch(() => {});
    reportRealtimeOutputRms(0);
  }

  async function startRealtimeOutputMeter(stream) {
    stopRealtimeOutputMeter();
    const context = new AudioContext({ latencyHint: "interactive" });
    const source = context.createMediaStreamSource(stream);
    const analyserNode = context.createAnalyser();
    const silence = context.createGain();
    analyserNode.fftSize = 1024;
    analyserNode.smoothingTimeConstant = .1;
    silence.gain.value = 0;
    source.connect(analyserNode);
    analyserNode.connect(silence);
    silence.connect(context.destination);
    realtimeMeterContext = context;
    realtimeMeterSource = source;
    realtimeMeterAnalyser = analyserNode;
    realtimeMeterSilence = silence;
    realtimeMeterSamples = new Float32Array(analyserNode.fftSize);
    await context.resume();
    const update = (now) => {
      if (realtimeMeterContext !== context) return;
      analyserNode.getFloatTimeDomainData(realtimeMeterSamples);
      let sum = 0;
      for (const sample of realtimeMeterSamples) sum += sample * sample;
      reportRealtimeOutputRms(Math.sqrt(sum / realtimeMeterSamples.length), now, realtimeMeterSamples, context.sampleRate);
      realtimeMeterFrame = requestAnimationFrame(update);
    };
    realtimeMeterFrame = requestAnimationFrame(update);
  }

  async function stopCodexRealtimeVoice({ quiet = false } = {}) {
    if (!realtimePeerConnection && !realtimeStarting) return false;
    try {
      await api.stopCodexRealtime();
    } catch (error) {
      if (!quiet) setStatus($("#chatStatus"), `音声会話の終了: ${error.message}`, true);
    } finally {
      closeRealtimeAudio();
    }
    if (!quiet) setStatus($("#chatStatus"), "Codex Realtime音声入力を終了しました。");
    return true;
  }

  function playRealtimeRemoteStream(stream) {
    realtimeRemoteAudio?.pause();
    realtimeRemoteAudio = new Audio();
    realtimeRemoteAudio.autoplay = true;
    realtimeRemoteAudio.muted = realtimeOutputSuppressed;
    realtimeRemoteAudio.srcObject = stream;
    realtimeRemoteAudio.play().catch(() => {});
    startRealtimeOutputMeter(stream).catch(() => reportRealtimeOutputRms(0));
  }

  async function startCodexRealtimeVoice() {
    const startGeneration = ++realtimeStartGeneration;
    realtimeStarting = true;
    stopSpeechPlayback();
    try {
      const stream = await ensureAudioStream();
      if (startGeneration !== realtimeStartGeneration) throw new Error("Live connection was cancelled.");
      realtimeInputBridge?.close();
      realtimeInputBridge = await window.CharaDockRealtimeTurnDetection.createInputBridge(stream);
      const outgoingStream = realtimeInputBridge.stream;
      const peer = new RTCPeerConnection();
      realtimePeerConnection = peer;
      peer.addEventListener("connectionstatechange", syncLiveBadge);
      syncLiveBadge();
      syncMissingVoiceNotice();
      realtimeUserTranscript = "";
      realtimeAssistantMessage = null;
      realtimeAssistantText = "";
      realtimeAssistantActive = false;
      for (const track of outgoingStream.getAudioTracks()) peer.addTrack(track, outgoingStream);
      peer.addEventListener("track", async (event) => {
        const remoteStream = event.streams[0] || new MediaStream([event.track]);
        if (state.realtimeVoiceConversion === "beatrice-v2") {
          try {
            const converter = new window.RealtimeBeatriceConverter(api, (error) => {
              if (realtimeBeatriceConverter !== converter || !realtimePeerConnection) return;
              setStatus($("#chatStatus"), `Beatrice 2の変換を継続できないため元の声へ戻しました: ${error.message}`, true);
              realtimeBeatriceConverter = null;
              converter.stop().finally(() => { if (realtimePeerConnection) playRealtimeRemoteStream(remoteStream); });
            }, reportRealtimeOutputRms);
            realtimeBeatriceConverter = converter;
            converter.setMuted(realtimeOutputSuppressed);
            await converter.start(remoteStream);
            setStatus($("#chatStatus"), "Beatrice 2でRealtime音声を変換中です。");
            return;
          } catch (error) {
            realtimeBeatriceConverter?.stop().catch(() => {});
            realtimeBeatriceConverter = null;
            setStatus($("#chatStatus"), `Beatrice 2を開始できないため元の声で再生します: ${error.message}`, true);
          }
        }
        playRealtimeRemoteStream(remoteStream);
      });
      realtimeDataChannel = peer.createDataChannel("oai-events");
      peer.addEventListener("connectionstatechange", () => {
        if (["failed", "disconnected"].includes(peer.connectionState)) {
          setStatus($("#chatStatus"), "Codex Realtime音声接続が切れました。", true);
          api.stopCodexRealtime().catch(() => {});
          closeRealtimeAudio();
        }
      });
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      if (startGeneration !== realtimeStartGeneration) throw new Error("Live connection was cancelled.");
      await api.startCodexRealtime({
        sdp: peer.localDescription?.sdp || offer.sdp,
        selectedSkillIds: state?.interactionMode === "work" ? chatSelectedSkillIds : [],
        selectedMcpServerIds: chatSelectedMcpServerIds,
      });
      if (startGeneration !== realtimeStartGeneration) {
        await api.stopCodexRealtime().catch(() => {});
        throw new Error("Live connection was cancelled.");
      }
      realtimeStarting = false;
      $("#speechInputButton")?.setAttribute("aria-pressed", "true");
      setStatus($("#chatStatus"), "Codex Realtimeへ接続中…そのまま話してください。");
    } catch (error) {
      if (startGeneration === realtimeStartGeneration) realtimeStarting = false;
      throw error;
    }
  }

  async function handleCodexRealtimeEvent(message = {}) {
    const method = String(message.method || "");
    const params = message.params || {};
    if (method === "thread/realtime/sdp") {
      if (realtimePeerConnection && params.sdp) {
        await realtimePeerConnection.setRemoteDescription({ type: "answer", sdp: String(params.sdp) });
      }
      return;
    }
    if (method === "thread/realtime/started") {
      setStatus($("#chatStatus"), "Codex Realtime音声入力中。もう一度押すと終了します。");
      return;
    }
    if (method === "thread/realtime/transcript/delta") {
      const delta = String(params.delta || "");
      if (params.role === "user") {
        setRealtimeOutputSuppressed(false);
        realtimeUserTranscript += delta;
        $("#chatInput").value = realtimeUserTranscript;
        setStatus($("#chatStatus"), "聞き取っています…");
      }
      if (params.role === "assistant") {
        if (params.suppressed) {
          setRealtimeOutputSuppressed(true);
          return;
        }
        setRealtimeOutputSuppressed(false);
        if (!realtimeAssistantActive) {
          realtimeAssistantActive = true;
          realtimeAssistantText = "";
        }
        realtimeAssistantText += delta;
        if (state?.interactionMode !== "work" && historyShowsMode("chat")) {
          // Realtime can emit an acknowledgement and then the grounded final
          // answer without another user transcript. Keep one bubble for that
          // turn and replace the acknowledgement instead of appending a
          // second answer.
          if (!realtimeAssistantMessage?.isConnected && realtimeTypedChatTurnActive) {
            realtimeAssistantMessage = [...$("#chatLog").querySelectorAll(".message.is-assistant")].at(-1) || null;
          }
          if (!realtimeAssistantMessage?.isConnected) realtimeAssistantMessage = appendMessage("assistant", "");
          realtimeAssistantMessage.querySelector("p").textContent = realtimeAssistantText;
          $("#chatLog").scrollTop = $("#chatLog").scrollHeight;
        }
      }
      return;
    }
    if (method === "thread/realtime/transcript/done") {
      const text = String(params.text || "").trim();
      if (params.role === "user" && text) {
        setRealtimeOutputSuppressed(false);
        const typedEcho = realtimeTypedChatTurnActive || text === realtimePendingTypedText;
        if (!typedEcho && state?.interactionMode !== "work" && historyShowsMode("chat")) appendMessage("user", text);
        if (!typedEcho) realtimePendingTypedText = "";
        realtimeUserTranscript = "";
        realtimeAssistantMessage = typedEcho && state?.interactionMode !== "work" && historyShowsMode("chat")
          ? [...$("#chatLog").querySelectorAll(".message.is-assistant")].at(-1) || null
          : null;
        realtimeAssistantText = "";
        realtimeAssistantActive = false;
        $("#chatInput").value = "";
        if (state?.interactionMode === "work") setChatBusy(true);
        setStatus($("#chatStatus"), "Codexが考えています…");
      }
      if (params.role === "assistant") {
        if (params.suppressed) {
          setRealtimeOutputSuppressed(method !== "thread/realtime/transcript/done");
          realtimeAssistantActive = false;
          if (method === "thread/realtime/transcript/done" && state?.interactionMode !== "work") {
            realtimePendingTypedText = "";
            realtimeTypedChatTurnActive = false;
            setChatBusy(false);
            setStatus($("#chatStatus"), "Codex Realtime音声入力中。もう一度押すと終了します。");
          }
          return;
        }
        if (text) {
          if (state?.interactionMode !== "work" && historyShowsMode("chat")) {
            if (!realtimeAssistantMessage?.isConnected) realtimeAssistantMessage = appendMessage("assistant", text);
            else realtimeAssistantMessage.querySelector("p").textContent = text;
          }
          realtimeAssistantText = text;
          setStatus($("#chatStatus"), "Codex Realtimeから応答しました。");
        }
        realtimePendingTypedText = "";
        realtimeTypedChatTurnActive = false;
        realtimeAssistantActive = false;
        if (state?.interactionMode !== "work") setChatBusy(false);
      }
      return;
    }
    if (method === "thread/realtime/error") {
      realtimeUnavailable ||= Boolean(params.unavailable);
      closeRealtimeAudio();
      setChatBusy(false);
      setStatus($("#chatStatus"), params.message || "Codex Realtime音声接続を開始できませんでした。", true);
      return;
    }
    if (method === "thread/realtime/closed") {
      closeRealtimeAudio();
      setChatBusy(false);
      setStatus($("#chatStatus"), "Codex Realtime音声入力を終了しました。");
    }
  }

  async function toggleRecordedSpeechInput(provider = "sherpa-onnx") {
    if (mediaRecorder?.state === "recording") {
      mediaRecorder.stop();
      return;
    }
    const stream = await ensureAudioStream();
    const chunks = [];
    const recorder = new MediaRecorder(stream);
    mediaRecorder = recorder;
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = async () => {
      if (mediaRecorder !== recorder) return;
      $("#speechInputButton")?.setAttribute("aria-pressed", "false");
      try {
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        let transcript;
        setStatus($("#chatStatus"), "sherpa-onnxで音声を文字にしています…");
        transcript = await transcribeWithSherpaOnnx(blob);
        if (mediaRecorder !== recorder) return;
        $("#chatInput").value = transcript;
        setStatus($("#chatStatus"), "音声を入力欄へ追加しました。");
      } catch (error) {
        if (mediaRecorder === recorder) setStatus($("#chatStatus"), error.message, true);
      }
    };
    recorder.start();
    $("#speechInputButton")?.setAttribute("aria-pressed", "true");
    setStatus($("#chatStatus"), `${provider === "sherpa-onnx" ? "sherpa-onnx用に" : ""}録音中…もう一度押すと文字に変換します。`);
  }

  function resampleSpeechChunk(samples, sourceRate) {
    if (sourceRate === 16_000) return samples.slice();
    const length = Math.max(1, Math.floor(samples.length * 16_000 / sourceRate));
    const output = new Float32Array(length);
    const ratio = sourceRate / 16_000;
    for (let index = 0; index < length; index += 1) {
      const start = Math.floor(index * ratio);
      const end = Math.max(start + 1, Math.min(samples.length, Math.floor((index + 1) * ratio)));
      let sum = 0;
      for (let sourceIndex = start; sourceIndex < end; sourceIndex += 1) sum += samples[sourceIndex];
      output[index] = sum / (end - start);
    }
    return output;
  }

  async function stopStreamingSpeechInput({ cancel = false } = {}) {
    const sessionId = streamingSpeechSessionId;
    if (!sessionId || streamingSpeechStopping) return;
    streamingSpeechStopping = true;
    $("#speechInputButton")?.setAttribute("aria-pressed", "false");
    try { streamingSpeechProcessor?.disconnect(); } catch {}
    try { streamingSpeechSource?.disconnect(); } catch {}
    streamingSpeechProcessor = null;
    streamingSpeechSource = null;
    const context = streamingSpeechContext;
    streamingSpeechContext = null;
    await context?.close?.().catch(() => {});
    try {
      await streamingSpeechQueue;
      if (streamingSpeechSessionId === sessionId) streamingSpeechSessionId = "";
      if (cancel) {
        await api.cancelStreamingSpeech({ sessionId });
        return;
      }
      const result = await api.finishStreamingSpeech({ sessionId });
      if (sessionId && result?.text) $("#chatInput").value = result.text;
      setStatus($("#chatStatus"), result?.text ? "音声を入力欄へ追加しました。" : "音声を認識できませんでした。もう一度お試しください。");
    } catch (error) {
      if (streamingSpeechSessionId === sessionId) streamingSpeechSessionId = "";
      await api.cancelStreamingSpeech({ sessionId }).catch(() => {});
      setStatus($("#chatStatus"), error.message, true);
    } finally {
      streamingSpeechStopping = false;
      streamingSpeechQueue = Promise.resolve();
    }
  }

  async function toggleStreamingSpeechInput() {
    if (streamingSpeechSessionId) {
      await stopStreamingSpeechInput();
      return;
    }
    const selected = state.streamingSpeechModel?.models?.find((item) => item.modelId === state.streamingSpeechModelId);
    if (!selected?.installed) throw new Error("設定からストリーミング音声モデルをダウンロードしてください。");
    const stream = await ensureAudioStream();
    const sessionId = `control-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await api.startStreamingSpeech({ sessionId, modelId: state.streamingSpeechModelId });
    streamingSpeechSessionId = sessionId;
    streamingSpeechQueue = Promise.resolve();
    const context = new AudioContext({ latencyHint: "interactive" });
    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(2048, 1, 1);
    const silence = context.createGain();
    silence.gain.value = 0;
    source.connect(processor);
    processor.connect(silence);
    silence.connect(context.destination);
    streamingSpeechContext = context;
    streamingSpeechSource = source;
    streamingSpeechProcessor = processor;
    processor.onaudioprocess = (event) => {
      if (streamingSpeechSessionId !== sessionId) return;
      const samples = resampleSpeechChunk(event.inputBuffer.getChannelData(0), context.sampleRate);
      streamingSpeechQueue = streamingSpeechQueue.then(async () => {
        if (streamingSpeechSessionId !== sessionId) return;
        const result = await api.appendStreamingSpeech({ sessionId, samples, sampleRate: 16_000 });
        if (streamingSpeechSessionId === sessionId && result?.text) $("#chatInput").value = result.text;
      }).catch((error) => {
        if (streamingSpeechSessionId === sessionId) setStatus($("#chatStatus"), error.message, true);
      });
    };
    await context.resume();
    $("#speechInputButton")?.setAttribute("aria-pressed", "true");
    setStatus($("#chatStatus"), "話してください…認識結果を途中から表示します。");
  }

  async function toggleSpeechInput() {
    if (speechRecognition) {
      speechRecognition.stop();
      return;
    }
    if (mediaRecorder?.state === "recording") {
      await toggleRecordedSpeechInput();
      return;
    }
    if (streamingSpeechSessionId) {
      await stopStreamingSpeechInput();
      return;
    }
    if (realtimePeerConnection || realtimeStarting) {
      await stopCodexRealtimeVoice();
      return;
    }
    const provider = state.speechInputProvider || "browser";
    if (provider === "browser") {
      if (!startBrowserSpeechRecognition()) setStatus($("#chatStatus"), "この端末では音声認識を利用できません。", true);
      return;
    }
    if (provider === "sherpa-onnx") {
      await toggleRecordedSpeechInput("sherpa-onnx");
      return;
    }
    if (provider === "streaming-local") {
      await toggleStreamingSpeechInput();
      return;
    }
    if (provider === "realtime" && state.backend !== "codex") {
      setStatus($("#chatStatus"), "Codex RealtimeはCodex app-server接続時のみ利用できます。", true);
      return;
    }
    if (provider === "realtime" && state.backend === "codex" && !realtimeUnavailable) {
      try {
        await startCodexRealtimeVoice();
        return;
      } catch (error) {
        api.stopCodexRealtime().catch(() => {});
        closeRealtimeAudio();
        realtimeUnavailable ||= /まだ提供されていません/.test(error.message);
        setStatus($("#chatStatus"), `Codex Realtimeを利用できません: ${error.message}`, true);
        return;
      }
    }
    if (provider === "realtime") {
      setStatus($("#chatStatus"), "Codex Realtimeは現在利用できません。設定から別の認識方式を選んでください。", true);
      return;
    }
    await startFallbackSpeechInput("端末音声認識を使います。");
  }

  function stopSpeechPulse() {
    clearInterval(speechPulseTimer);
    speechPulseTimer = null;
    cancelAnimationFrame(speechAudioFrame);
    speechAudioFrame = 0;
    try { speechAudioSource?.disconnect(); } catch {}
    speechAudioSource = null;
    speechEnvelope.reset();
    api.sendVoiceLevel(0).catch(() => {});
  }

  async function startMeasuredSpeechPulse(audio) {
    stopSpeechPulse();
    speechAudioContext ||= new AudioContext();
    if (speechAudioContext.state === "suspended") await speechAudioContext.resume();
    speechAudioAnalyser ||= speechAudioContext.createAnalyser();
    speechAudioAnalyser.fftSize = 1024;
    speechAudioAnalyser.smoothingTimeConstant = 0.1;
    speechAudioSamples ||= new Float32Array(speechAudioAnalyser.fftSize);
    speechAudioSource = speechAudioContext.createMediaElementSource(audio);
    speechAudioSource.connect(speechAudioAnalyser);
    if (!speechAudioGraphConnected) {
      speechAudioAnalyser.connect(speechAudioContext.destination);
      speechAudioGraphConnected = true;
    }
    let lastSentAt = 0;
    const update = (now) => {
      if (audio !== speechAudio || audio.paused || audio.ended) return;
      speechAudioAnalyser.getFloatTimeDomainData(speechAudioSamples);
      let sum = 0;
      for (const sample of speechAudioSamples) sum += sample * sample;
      const level = speechEnvelope.sample(Math.sqrt(sum / speechAudioSamples.length), now);
      if (now - lastSentAt >= 32) {
        lastSentAt = now;
        api.sendVoiceLevel(level, playbackVowel(speechAudioSamples, speechAudioContext.sampleRate)).catch(() => {});
      }
      speechAudioFrame = requestAnimationFrame(update);
    };
    speechAudioFrame = requestAnimationFrame(update);
  }

  function resetPreviewButton() {
    if (!previewButton) return;
    previewButton.textContent = localized("試聴", "Preview");
    previewButton = null;
  }

  function stopSpeechPlayback({ stopDevice = true } = {}) {
    speechPlaybackToken += 1;
    if (previewButton) {
      setStatus(previewButton.id === "firstPreview" ? $("#firstPreviewStatus") : $("#ttsStatus"), "");
      resetPreviewButton();
    }
    pcmSpeechPlayback?.stop(); pcmSpeechPlayback = null;
    api.cancelTtsStream("speech-cpp-pending").catch(() => {});
    if (stopDevice) api.stopRlcd42Speaker?.().catch(() => {});
    if (speechTtsStreamId) api.cancelTtsStream(speechTtsStreamId).catch(() => {});
    speechTtsStreamId = "";
    window.speechSynthesis?.cancel();
    if (speechAudio) {
      speechAudio.pause();
      speechAudio.src = "";
      speechAudio = null;
    }
    stopSpeechPulse();
  }

  function playGeneratedAudio(source, token, playbackRate = 1) {
    return new Promise((resolve, reject) => {
      if (token !== speechPlaybackToken) return resolve();
      speechAudio = new Audio(source);
      speechAudio.preload = "auto";
      speechAudio.muted = false;
      speechAudio.volume = 1;
      speechAudio.playbackRate = Math.min(2, Math.max(.5, Number(playbackRate) || 1));
      speechAudio.preservesPitch = true;
      speechAudio.onplay = () => startMeasuredSpeechPulse(speechAudio).catch(() => {});
      speechAudio.onended = () => {
        stopSpeechPulse();
        resolve();
      };
      speechAudio.onerror = () => {
        const detail = ({ 1: "再生が中断されました", 2: "音声データを読み込めません", 3: "音声形式をデコードできません", 4: "音声形式に対応していません" })[speechAudio.error?.code];
        reject(new Error(`生成した音声を再生できません${detail ? `（${detail}）` : ""}。`));
      };
      speechAudio.play().catch(reject);
    });
  }

  async function playGeneratedResult(result, token) {
    if (token !== speechPlaybackToken) {
      if (result?.streamId) await api.cancelTtsStream(result.streamId);
      return;
    }
    if (result?.pcmChunk) {
      speechAudioContext ||= new AudioContext();
      const player = window.CharaDockPcmSpeech.create({ context: speechAudioContext,
        next: id => api.nextTtsChunk(id), cancel: () => result.streamId ? api.cancelTtsStream(result.streamId) : undefined,
        isCurrent: () => token === speechPlaybackToken,
        onLevel: (level, samples, rate) => api.sendVoiceLevel(level, playbackVowel(samples, rate)).catch(() => {}),
      });
      pcmSpeechPlayback = player;
      try { await player.play(result); } finally { if (pcmSpeechPlayback === player) pcmSpeechPlayback = null; }
      return;
    }
    let sources = Array.isArray(result?.audioDataUrls) ? result.audioDataUrls : [];
    let streamId = String(result?.streamId || "");
    speechTtsStreamId = streamId;
    try {
      while (sources.length) {
        const nextPromise = streamId ? api.nextTtsChunk(streamId) : null;
        for (const source of sources) {
          if (token !== speechPlaybackToken) return;
          await playGeneratedAudio(source, token, result?.playbackRate);
        }
        if (!nextPromise || token !== speechPlaybackToken) break;
        const next = await nextPromise;
        if (token !== speechPlaybackToken) return;
        sources = next?.audioDataUrl ? [next.audioDataUrl] : [];
        if (next?.done) streamId = "";
        speechTtsStreamId = streamId;
      }
    } finally {
      if (streamId) api.cancelTtsStream(streamId).catch(() => {});
      if (token === speechPlaybackToken) speechTtsStreamId = "";
    }
  }

  async function previewVoice(text, preview, button) {
    const provider = preview === "chibi-tts" ? preview : preview === "system" ? "system" : preview === "reference" ? "speech-cpp" : state.ttsProvider;
    if (provider === "chibi-tts" && state.language === "en") text = "こんにちは。今日は何をしようか？";
    const feedback = button.id === "firstPreview" ? $("#firstPreviewStatus") : $("#ttsStatus");
    const stopping = previewButton === button;
    stopSpeechPlayback({ stopDevice: false });
    if (stopping) return;
    previewButton = button;
    button.textContent = localized("停止", "Stop");
    const token = speechPlaybackToken;
    if (["style-bert-vits2", "supertonic-3", "speech-cpp", "chibi-tts", "sbv2-jp-extra"].includes(provider)) {
      try {
        const providerName = { "supertonic-3": "Supertonic 3", "speech-cpp": nativeTtsLabel(), "chibi-tts": "Chibi TTS", "style-bert-vits2": "Style-Bert-VITS2", "sbv2-jp-extra": "Style-Bert-VITS2 JP-Extra" }[provider];
        setStatus(feedback, localized(providerName + "で生成しています…", "Generating with " + providerName + "…"));
        const result = await api.synthesizeTts(text, preview);
        if (result?.error) throw new Error(result.error);
        if (result?.externalPlayback === "rlcd42") {
          if (token === speechPlaybackToken) setStatus(feedback, localized(`${activeCharacterDeviceName()}で再生しました。`, `Played on ${activeCharacterDeviceName()}.`));
          return;
        }
        const sources = result?.audioDataUrls || [];
        if (!sources.length && !result?.pcmChunk) throw new Error(localized(
          providerName + "から音声データが返されませんでした。", providerName + " returned no audio."));
        if (token === speechPlaybackToken) setStatus(feedback, localized("試聴中…", "Playing preview…"));
        await playGeneratedResult(result, token);
        if (token === speechPlaybackToken) setStatus(feedback, localized("試聴が完了しました。", "Preview finished."));
      } catch (error) {
        if (token === speechPlaybackToken) setStatus(feedback, friendlyTtsErrorMessage(error), true);
      } finally {
        if (token === speechPlaybackToken) {
          speechAudio = null;
          resetPreviewButton();
          stopSpeechPulse();
        }
      }
      return;
    }
    if (!window.speechSynthesis) throw new Error(localized("Windowsの音声を利用できません。", "Windows voice is unavailable."));
    const spokenText = await api.normalizeTtsText(text).catch(() => text);
    if (token !== speechPlaybackToken) return;
    const utterance = new SpeechSynthesisUtterance(spokenText);
    utterance.lang = state.speechLanguage || "ja-JP";
    utterance.rate = 1.03;
    utterance.pitch = 1.05;
    const voices = speechSynthesis.getVoices();
    utterance.voice = voices.find((voice) => voice.lang.toLowerCase().startsWith("ja")) || null;
    utterance.onstart = () => {
      if (token !== speechPlaybackToken) return;
      let phase = 0;
      speechPulseTimer = setInterval(() => {
        phase += 0.8;
        api.sendVoiceLevel(0.12 + Math.abs(Math.sin(phase)) * 0.28).catch(() => {});
      }, 80);
    };
    utterance.onend = () => {
      if (token !== speechPlaybackToken) return;
      stopSpeechPulse();
      resetPreviewButton();
      setStatus(feedback, localized("試聴が完了しました。", "Preview finished."));
    };
    utterance.onerror = () => {
      if (token !== speechPlaybackToken) return;
      stopSpeechPulse();
      resetPreviewButton();
      setStatus(feedback, localized("Windowsの音声を再生できませんでした。", "Windows voice could not play."), true);
    };
    setStatus(feedback, localized("Windows標準の声を試聴中…", "Previewing Windows voice…"));
    speechSynthesis.speak(utterance);
  }

  function setChatBusy(busy) {
    chatBusy = Boolean(busy);
    $("#sendButton").disabled = false;
    $("#sendButton").hidden = false;
    $("#sendButton").firstChild.textContent = chatBusy ? localized("差し込む ", "Follow up ") : localized("送信 ", "Send ");
    $("#stopButton").hidden = !chatBusy;
    $("#stopButton").disabled = false;
    $("#useSystemVoice").disabled = chatBusy;
    $("#chatContinuationToggle").disabled = chatBusy || Boolean(workHistoryState.activeWorkRunId || realtimePeerConnection || realtimeStarting);
    $("#continuationModeToggle").disabled = $("#chatContinuationToggle").disabled;
    $("#saveContinuationButton").disabled = $("#chatContinuationToggle").disabled;
    $("#clearContinuationButton").disabled = $("#chatContinuationToggle").disabled;
    $("#codexWorkNetworkAccessToggle").disabled = chatBusy || Boolean(workHistoryState.activeWorkRunId || realtimePeerConnection || realtimeStarting);
    syncCharacterSwitchAvailability();
  }

  function restoreChatFollowUp(followUp) {
    const input = $("#chatInput");
    const draft = input.value.trim();
    input.value = draft && draft !== followUp.message ? `${followUp.message}\n\n${draft}` : followUp.message;
    chatAttachments = [...new Map([...followUp.attachments, ...chatAttachments].map((item) => [item.path, item])).values()];
    chatSelectedSkillIds = [...new Set([...(followUp.selectedSkillIds || []), ...chatSelectedSkillIds])];
    chatSelectedMcpServerIds = [...new Set([...(followUp.selectedMcpServerIds || []), ...chatSelectedMcpServerIds])];
    renderChatAttachments();
    renderChatSelectedSkills();
  }

  function drainPendingChatFollowUp() {
    if (!pendingChatFollowUp || pendingChatFollowUp.interrupting || chatBusy || localChatSendPending) return;
    queueMicrotask(() => {
      const followUp = pendingChatFollowUp;
      if (!followUp || followUp.interrupting || chatBusy || localChatSendPending) return;
      // Claim once, after both stream termination and local IPC cleanup. The
      // saved payload must not consume text the user has since begun drafting.
      pendingChatFollowUp = null;
      sendChatPayload(followUp);
    });
  }

  let selectedControlWindow = null;
  function setControlWindow(item) {
    selectedControlWindow = item;
    const button = $("#chatWindowSelection");
    button.hidden = !item;
    button.textContent = item ? item.label + " ×" : "";
    button.title = localized("対象を外す", "Remove target");
  }
  function sendChat() {
    // DOM event arguments never represent a saved follow-up payload.
    return sendChatPayload();
  }

  async function sendChatPayload(queuedFollowUp = null) {
    const input = $("#chatInput");
    const attachments = (queuedFollowUp?.attachments || chatAttachments).map((item) => ({ ...item }));
    const selectedSkillIds = [...(queuedFollowUp?.selectedSkillIds || chatSelectedSkillIds)];
    const selectedMcpServerIds = [...(queuedFollowUp?.selectedMcpServerIds || chatSelectedMcpServerIds)];
    const message = queuedFollowUp?.message || input.value.trim() || (attachments.length ? localized("添付したファイルを確認してください。", "Please review the attached files.") : "");
    if (!message) return;
    if (realtimeStarting) {
      setStatus($("#chatStatus"), localized("Liveへの接続が完了してから送信してください。", "Wait for Live to finish connecting before sending."), true);
      if (queuedFollowUp) restoreChatFollowUp(queuedFollowUp);
      return;
    }
    const shouldAutoStartLive = !selectedControlWindow && !realtimePeerConnection
      && state?.backend === "codex"
      && state?.speechInputProvider === "realtime"
      && state?.realtimeAutoStartOnText !== false;
    if (shouldAutoStartLive) {
      if (attachments.length) {
        setStatus($("#chatStatus"), localized("ファイル添付を外すか、Liveの「テキスト送信で開始」をOFFにしてください。", "Remove the attachment or turn off “Start when sending text” for Live."), true);
        if (queuedFollowUp) restoreChatFollowUp(queuedFollowUp);
        return;
      }
      if (selectedSkillIds.length && state?.interactionMode !== "work") {
        setStatus($("#chatStatus"), localized("Skillを指定したLive送信はWorkで利用してください。", "Use Work to send selected Skills through Live."), true);
        if (queuedFollowUp) restoreChatFollowUp(queuedFollowUp);
        return;
      }
      if (realtimeUnavailable) {
        setStatus($("#chatStatus"), localized("Liveを開始できません。設定を確認するか通常の音声入力へ変更してください。", "Live cannot start. Check the settings or choose another voice input method."), true);
        if (queuedFollowUp) restoreChatFollowUp(queuedFollowUp);
        return;
      }
      setStatus($("#chatStatus"), localized("マイクを有効にしてLiveへ接続しています…", "Enabling the microphone and connecting to Live…"));
      try {
        await startCodexRealtimeVoice();
      } catch (error) {
        api.stopCodexRealtime().catch(() => {});
        closeRealtimeAudio();
        realtimeUnavailable ||= /まだ提供されていません/.test(error.message);
        showConversationError(error);
        if (queuedFollowUp) restoreChatFollowUp(queuedFollowUp);
        return;
      }
    }
    if (attachments.length && realtimePeerConnection) {
      setStatus($("#chatStatus"), localized("Live音声を停止してからファイルを送信してください。", "Stop Live voice before sending files."), true);
      if (queuedFollowUp) restoreChatFollowUp(queuedFollowUp);
      return;
    }
    if (selectedSkillIds.length && realtimePeerConnection && state?.interactionMode !== "work") {
      setStatus($("#chatStatus"), localized("Skillを指定できるのはLive Workだけです。Workへ切り替えるかLiveを停止してください。", "Selected Skills are available in Live Work only. Switch to Work or stop Live."), true);
      if (queuedFollowUp) restoreChatFollowUp(queuedFollowUp);
      return;
    }
    if (!queuedFollowUp) {
      input.value = "";
      chatAttachments = [];
      chatSelectedSkillIds = [];
      chatSelectedMcpServerIds = [];
    }
    renderChatAttachments();
    renderChatSelectedSkills();
    closeChatAddPopover();
    const liveWorkFollowUp = chatBusy && Boolean(realtimePeerConnection) && state?.interactionMode === "work";
    if (liveWorkFollowUp) {
      realtimePendingTypedText = message;
      setRealtimeOutputSuppressed(false);
      setStatus($("#chatStatus"), localized("追加の指示を同じ作業へ反映しています…", "Applying the follow-up to the current Work…"));
      try {
        const route = await api.appendCodexRealtimeText(message, selectedSkillIds, selectedMcpServerIds);
        const accepted = typeof route === "object" ? Boolean(route?.accepted) : Boolean(route);
        if (!accepted) throw new Error(localized("実行中のWorkへ追加できませんでした。", "The follow-up could not be added to the current Work."));
        realtimePendingTypedText = "";
      } catch (error) {
        realtimePendingTypedText = "";
        restoreChatFollowUp({ message, attachments, selectedSkillIds, selectedMcpServerIds });
        showConversationError(error);
      }
      input.focus();
      return;
    }
    if (chatBusy) {
      let followUp = null;
      try {
        const route = await api.followUpChat({
          message,
          attachmentPaths: attachments.map((item) => item.path),
          selectedSkillIds,
          selectedMcpServerIds,
        });
        if (route?.accepted) {
          if (route.mode === "chat" && historyShowsMode("chat")) {
            appendMessage("user", message);
            const activeAssistant = realtimeAssistantMessage?.isConnected
              ? realtimeAssistantMessage
              : streamingMessage?.isConnected && streamingMessageMode === "chat" ? streamingMessage : null;
            if (activeAssistant) $("#chatLog").appendChild(activeAssistant);
            $("#chatLog").scrollTop = $("#chatLog").scrollHeight;
          }
          setStatus($("#chatStatus"), route.mode === "work"
            ? localized("追加の指示を同じ作業へ反映しています…", "Applying the follow-up to the current Work…")
            : localized("追加の指示を同じ会話へ反映しています…", "Applying the follow-up to the current conversation…"));
          input.focus();
          return;
        }
        if (!route?.retryAsNewTurn) throw new Error(localized("追加入力を反映できませんでした。", "The follow-up could not be applied."));
        followUp = { message, attachments, selectedSkillIds, selectedMcpServerIds, interrupting: true };
        pendingChatFollowUp = followUp;
        setStatus($("#chatStatus"), localized("この接続では差し込みに対応していないため、現在の応答を止めています…", "This connection cannot steer an active response, so the current response is being stopped…"));
        $("#stopButton").disabled = true;
        if (chatBusy) await api.interruptChat();
        followUp.interrupting = false;
        drainPendingChatFollowUp();
      } catch (error) {
        if (!followUp || pendingChatFollowUp === followUp) {
          pendingChatFollowUp = null;
          restoreChatFollowUp({ message, attachments, selectedSkillIds, selectedMcpServerIds });
        }
        showConversationError(error);
        $("#stopButton").disabled = false;
      }
      return;
    }
    const requestedMode = state?.interactionMode === "work" ? "work" : "chat";
    setChatHistoryView(historyViewForMode(requestedMode), true);
    localChatSendPending = true;
    if (realtimePeerConnection) {
      const liveWork = state?.interactionMode === "work";
      const liveEcho = liveWork ? null : appendMessage("user", message);
      if (!liveWork) {
        realtimeTypedChatTurnActive = true;
        realtimeAssistantMessage = null;
        realtimeAssistantText = "";
        realtimeAssistantActive = false;
      }
      setChatBusy(true);
      realtimePendingTypedText = message;
      setRealtimeOutputSuppressed(false);
      setStatus($("#chatStatus"), "Live音声で応答を生成しています…");
      try {
        const route = await api.appendCodexRealtimeText(message, selectedSkillIds, selectedMcpServerIds);
        const accepted = typeof route === "object" ? Boolean(route?.accepted) : Boolean(route);
        if (!accepted) throw new Error("Liveセッションへ文字を送信できませんでした。");
        if (route?.conversation) setChatHistoryView("conversation");
      } catch (error) {
        liveEcho?.remove();
        realtimePendingTypedText = "";
        realtimeTypedChatTurnActive = false;
        restoreChatFollowUp({ message, attachments, selectedSkillIds, selectedMcpServerIds });
        setChatBusy(false);
        showConversationError(error);
      } finally {
        localChatSendPending = false;
      }
      input.focus();
      return;
    }
    const attachmentLabel = attachments.length ? `\n${attachments.map((item) => `📎 ${item.name}`).join("\n")}` : "";
    const pendingEcho = requestedMode === "chat" ? appendMessage("user", `${message}${attachmentLabel}`) : null;
    setChatBusy(true);
    setStatus($("#chatStatus"), "応答を待っています…");
    let autoFollowUpAccepted = false;
    try {
      const windowToken = selectedControlWindow?.token;
      if (windowToken) setControlWindow(null);
      const result = await api.sendChat({
        windowToken,
        message,
        attachmentPaths: attachments.map((item) => item.path),
        selectedSkillIds,
        selectedMcpServerIds,
      });
      if (result?.followUp) {
        autoFollowUpAccepted = true;
        setStatus($("#chatStatus"), result.mode === "work"
          ? localized("追加の指示を同じ作業へ反映しています…", "Applying the follow-up to the current Work…")
          : localized("追加の指示を同じ会話へ反映しています…", "Applying the follow-up to the current conversation…"));
        return;
      }
      if (result?.permissionRequest) {
        if (result.permissionRequest.type === "handoff") {
          setStatus($("#chatStatus"), result.permissionRequest.title + " · " + result.permissionRequest.question, true);
          return;
        }
        appendMessage("assistant", result.text);
        setStatus($("#chatStatus"), localized("確認待ち · 許可するか、やめるかを入力してください。", "Awaiting approval · Reply to allow or cancel."));
        return;
      }
      const resultMode = result?.mode === "work" ? "work" : "chat";
      if (resultMode !== requestedMode) setChatHistoryView(historyViewForMode(resultMode));
      setStatus($("#chatStatus"), localized("応答を受け取りました。", "Response received."));
    } catch (error) {
      const interrupted = /interrupt|cancel|abort|中断/i.test(String(error.message || ""));
      if (!interrupted) {
        restoreChatFollowUp({ message, attachments, selectedSkillIds, selectedMcpServerIds });
        if (!streamingMessage?.querySelector("p")?.textContent?.trim()) pendingEcho?.remove();
      }
      if (interrupted) setStatus($("#chatStatus"), localized("応答を中断しました。続けて修正を送れます。", "Response stopped. You can send a revision now."));
      else showConversationError(error);
    } finally {
      localChatSendPending = false;
      if (!autoFollowUpAccepted) {
        setChatBusy(false);
        streamingMessage = null;
        streamingMessageMode = "";
      }
      input.focus();
      drainPendingChatFollowUp();
    }
  }

  function finishDetachedRealtimeWork(workRunId = "") {
    const expectedRunId = String(workRunId || "");
    if (activeStreamMode !== "work") return;
    if (expectedRunId && activeStreamWorkRunId && activeStreamWorkRunId !== expectedRunId) return;
    setChatBusy(false);
    streamingMessage = null;
    streamingMessageMode = "";
    activeStreamMode = "";
    activeStreamTurnId = "";
    activeStreamWorkRunId = "";
    $("#chatInput").focus();
    drainPendingChatFollowUp();
  }

  function bindEvents() {
    api.onCodexCompanionState?.((snapshot) => {
      if (state) state.codexCompanion = snapshot;
      renderCodexCompanion(snapshot);
    });
    $("#companionRefresh").addEventListener("click", () => companionAction(async () => renderCompanionThreads(await api.listCodexCompanionThreads())));
    $("#companionChooseRoot").addEventListener("click", () => companionAction(async () => { const entries = await api.chooseCodexCompanionRoot(); if (entries) renderCompanionThreads(entries); }));
    $("#companionThread").addEventListener("change", () => {
      const key = $("#companionThread").value;
      if (state?.codexCompanion?.enabled) companionAction(async () => { state.codexCompanion = await api.pinCodexCompanion(key); });
      else renderCodexCompanion();
    });
    $("#companionStart").addEventListener("click", () => companionAction(async () => { state.codexCompanion = await api.startCodexCompanion($("#companionThread").value); }));
    $("#companionStop").addEventListener("click", () => companionAction(async () => { state.codexCompanion = await api.stopCodexCompanion(); }));
    api.onStateChanged?.((nextState) => {
      const previousProvider = state?.speechInputProvider;
      state = nextState;
      if (state?.companionEnabled) closeRealtimeAudio();
      if (previousProvider === "realtime" && state?.speechInputProvider !== "realtime") closeRealtimeAudio();
      syncUi();
    });
    api.onAtomEchoCaptureStatus?.((status) => {
      if (!state?.atomEcho) return;
      state.atomEcho.vadStatus = status;
      renderAtomEchoVadStatus();
    });
    api.onRlcd42CaptureStatus?.((status) => {
      if (!state?.rlcd42 || (status.profileId && status.profileId !== state.rlcd42.profileId)) return;
      state.rlcd42.vadStatus = status;
      renderRlcd42VadStatus();
    });
    api.onUpdateStatus?.((update) => {
      state.appUpdate = update;
      syncUpdateUi();
    });
    api.onBeatriceSettingsChanged?.((payload) => {
      closeRealtimeAudio();
      const message = payload?.message || "Beatrice 2の設定変更を反映するためLive接続を終了しました。";
      setStatus($("#chatStatus"), message);
      setStatus($("#beatriceStatus"), message);
    });
    $("#speechCaptionFull").addEventListener("click", () => {
      const expanded = $("#speechCaptionFull").getAttribute("aria-expanded") !== "true";
      $("#speechCaptionFull").setAttribute("aria-expanded", String(expanded));
      $("#speechCaptionFull").textContent = expanded
        ? localized("全文・履歴を閉じる", "Close full text / history")
        : localized("全文・履歴を開く", "Open full text / history");
      $("#chatLog").hidden = !expanded;
    });
    api.onSpeechCaption?.((payload) => {
      if (payload.done) {
        $("#speechCaptionStatus").textContent = localized("再生終了 · 全文は下のボタンから", "Playback ended · Open full text below");
        return;
      }
      if (!payload.text) return;
      const first = $("#speechCaptionPanel").hidden;
      $("#speechCaptionPanel").hidden = false;
      $("#speechCaptionText").textContent = payload.displayText || payload.text;
      $("#speechCaptionStatus").textContent = localized("前の文 ＋ いま話している文", "Previous + now speaking");
      if (first) {
        $("#speechCaptionFull").setAttribute("aria-expanded", "false");
        $("#speechCaptionFull").textContent = localized("全文・履歴を開く", "Open full text / history");
        $("#chatLog").hidden = true;
      }
    });
    api.onChatStream?.((payload) => {
      const phase = String(payload?.phase || "");
      const mode = payload?.mode === "work" ? "work" : "chat";
      const turnId = String(payload?.turnId || "");
      if (phase === "follow-up") {
        activeStreamMode = mode;
        activeStreamTurnId = turnId || activeStreamTurnId;
        activeStreamWorkRunId = String(payload?.workRunId || activeStreamWorkRunId || "");
        setChatBusy(true);
        setStatus($("#chatStatus"), String(payload.statusText || localized("追加の指示を同じ作業へ反映しています…", "Applying the follow-up to the current Work…")));
        return;
      }
      if (phase === "start") {
        $("#speechCaptionPanel").hidden = true;
        $("#chatLog").hidden = false;
        activeStreamMode = mode;
        activeStreamTurnId = turnId;
        activeStreamWorkRunId = String(payload?.workRunId || "");
        if (localChatSendPending) setChatHistoryView(historyViewForMode(mode), true);
        setChatBusy(true);
        if (mode !== "chat" || !historyShowsMode("chat")) {
          streamingMessage = null;
          streamingMessageMode = "";
        }
        if (payload?.realtimeOutput && mode === "work") realtimePendingTypedText = "";
      }
      if (activeStreamTurnId && turnId && activeStreamTurnId !== turnId) return;

      // Work history is rendered exclusively from work:history. Never write a
      // Work delta into the shared Chat DOM, even when the user is currently
      // looking at the other tab.
      if (mode === "work") {
        if (phase === "realtime-work-complete"
          || phase === "error"
          || (phase === "done" && !payload?.realtimeSpeechPending)) {
          finishDetachedRealtimeWork(payload?.workRunId);
        }
        return;
      }
      if (!historyShowsMode("chat")) {
        if (["done", "error", "interrupted"].includes(phase)) {
          setChatBusy(false);
          activeStreamMode = "";
          activeStreamTurnId = "";
          drainPendingChatFollowUp();
        }
        return;
      }
      if (["delta", "announcement", "realtime-caption"].includes(phase)) {
        if (!streamingMessage?.isConnected || streamingMessageMode !== "chat") {
          streamingMessage = appendMessage("assistant", "");
          streamingMessageMode = "chat";
        }
        const paragraph = streamingMessage.querySelector("p");
        streamingMessage.classList.remove("is-thinking");
        paragraph.textContent = String(payload.displayText || payload.text || "");
        $("#chatLog").scrollTop = $("#chatLog").scrollHeight;
      }
      if (phase === "done") {
        if (!streamingMessage?.isConnected || streamingMessageMode !== "chat") {
          streamingMessage = appendMessage("assistant", "");
          streamingMessageMode = "chat";
        }
        const paragraph = streamingMessage.querySelector("p");
        streamingMessage.classList.remove("is-thinking");
        if (!payload?.deferDisplayToRealtime) paragraph.textContent = String(payload.displayText || payload.text || "");
        appendWorkArtifactActions(streamingMessage, payload.artifacts, payload.workRunId);
      }
      if (phase === "error") {
        if (streamingMessage?.isConnected && streamingMessageMode === "chat") {
          const paragraph = streamingMessage.querySelector("p");
          streamingMessage.classList.remove("is-thinking");
          if (!paragraph?.textContent?.trim()) streamingMessage.remove();
        }
        showConversationError(payload.message);
      }
      if (["done", "error", "interrupted"].includes(phase)) {
        setChatBusy(false);
        streamingMessage = null;
        streamingMessageMode = "";
        activeStreamMode = "";
        activeStreamTurnId = "";
        drainPendingChatFollowUp();
      }
    });
    api.onChatHistory?.((entries) => {
      state.conversationHistory = Array.isArray(entries) ? entries : [];
      renderContextPicker();
      if (chatHistoryView === "timeline" && !streamingMessage && !realtimeAssistantActive) renderWorkHistory();
      if (streamingMessage || realtimeAssistantActive || chatHistoryView !== "conversation") return;
      renderedConversationCharacterId = state.characterId;
      renderConversationHistory(state.conversationHistory);
      if (realtimePeerConnection && (realtimePendingTypedText || realtimeTypedChatTurnActive)) {
        realtimeAssistantMessage = [...$("#chatLog").querySelectorAll(".message.is-assistant")].at(-1) || null;
      }
    });
    api.onControlCommands?.(jobs => { if (state) state.commandJobs = jobs; renderControlCommands(jobs); });
    api.onWorkHistory?.((payload) => {
      workHistoryState = payload && Array.isArray(payload.runs) ? payload : { activeWorkRunId: null, runs: [] };
      if (state) state.workHistory = workHistoryState;
      syncCharacterSwitchAvailability();
      if (chatHistoryView !== "conversation" && !streamingMessage && !realtimeAssistantActive) renderWorkHistory(workHistoryState);
    });
    api.onWebPreview?.((previewState) => {
      if (state) state.webPreview = previewState;
      const projectId = activeArtifactPreviewData?.project?.id;
      if (!projectId || previewState?.projectId !== projectId) return;
      const previousStatus = activeArtifactPreviewData.server?.status;
      activeArtifactPreviewData.server = previewState;
      if (previousStatus === previewState.status) {
        const log = $("#artifactPreviewBody .web-preview-logs pre");
        if (log) log.textContent = (previewState.logs || []).join("\n") || localized("ログはまだありません。", "No logs yet.");
        return;
      }
      renderArtifactPreview(activeArtifactPreviewData);
    });
    api.onCodexRealtime?.((message) => {
      handleCodexRealtimeEvent(message).catch((error) => {
        showConversationError(error);
        closeRealtimeAudio();
      });
    });
    api.onCodexRealtimeTurnSkills?.((payload) => {
      chatSelectedSkillIds = Array.isArray(payload?.selectedSkillIds) ? payload.selectedSkillIds : [];
      chatSelectedMcpServerIds = Array.isArray(payload?.selectedMcpServerIds) ? payload.selectedMcpServerIds : [];
      renderChatSelectedSkills();
      if (!$("#chatAddPopover").hidden) renderChatSkillPicker();
    });
    api.onRemotePcAudio?.((payload) => {
      // This preference applies to phone-originated responses. A Live session
      // created in this renderer is PC-owned and must remain audible here.
      void payload;
    });
    api.onStopNormalSpeech?.(() => stopSpeechPlayback());
    api.onCharacterGeneration?.((payload) => updateGeneratorProgress(payload));
    $("#skillAssignmentTargetSelect").addEventListener("change", renderSkills);
    $("#mcpAssignmentTargetSelect").addEventListener("change", renderMcpServers);
    $$("#skillCatalogViews [data-skill-view]").forEach((button) => button.addEventListener("click", () => {
      skillCatalogView = button.dataset.skillView || "active";
      $$("#skillCatalogViews [data-skill-view]").forEach((candidate) => candidate.setAttribute("aria-pressed", String(candidate === button)));
      renderTrustedSkillCatalog();
    }));
    $("#skillCatalogSearchInput").addEventListener("input", (event) => {
      skillCatalogQuery = event.currentTarget.value;
      renderTrustedSkillCatalog();
    });
    $$("#skillSourceFilters [data-skill-source]").forEach((button) => button.addEventListener("click", () => {
      skillCatalogSource = button.dataset.skillSource || "all";
      $$("#skillSourceFilters [data-skill-source]").forEach((candidate) => candidate.setAttribute("aria-pressed", String(candidate === button)));
      renderTrustedSkillCatalog();
    }));
    $("#retrySkillCatalogButton").addEventListener("click", () => loadTrustedSkills({ force: true }));
    $("#cancelSkillRemoveButton").addEventListener("click", closeSkillRemoveDialog);
    $("#confirmSkillRemoveButton").addEventListener("click", confirmSkillRemoval);
    $("#skillRemoveDialog").addEventListener("click", (event) => {
      if (event.target === event.currentTarget) closeSkillRemoveDialog();
    });
    $("#openCharacterDirectorButton").addEventListener("click", openCharacterDirectorDialog);
    $("#closeCharacterDirectorButton").addEventListener("click", closeCharacterDirectorDialog);
    $("#cancelCharacterDirectorButton").addEventListener("click", closeCharacterDirectorDialog);
    $("#saveCharacterDirectorButton").addEventListener("click", saveCharacterDirector);
    $("#resetCharacterDirectorButton").addEventListener("click", resetCharacterDirector);
    $("#characterDirectorDialog").addEventListener("click", (event) => {
      if (event.target === event.currentTarget) closeCharacterDirectorDialog();
    });
    $("#skillSourceUrlInput").addEventListener("input", () => {
      clearSkillInspection();
    });
    $("#inspectSkillButton").addEventListener("click", inspectSelectedSkill);
    $("#installSkillButton").addEventListener("click", async () => {
      if (!inspectedSkill?.requestedUrl) return;
      const button = $("#installSkillButton");
      button.disabled = true;
      setStatus($("#customSkillStatus"), localized("Skillを端末へ保存しています…", "Saving the skill on this device…"));
      try {
        const target = skillAssignmentTarget();
        const installedName = inspectedSkill.name;
        state = await api.installSkill({
          sourceUrl: inspectedSkill.requestedUrl,
          expectedCommitSha: inspectedSkill.commitSha,
          expectedId: inspectedSkill.id,
          assignment: target,
        });
        clearSkillInspection();
        renderSkills();
        setStatus($("#customSkillStatus"), localized(`「${installedName}」を追加し、選択中の割り当て先で有効にしました。`, "Skill added and enabled for the selected target."));
      } catch (error) {
        setStatus($("#customSkillStatus"), error.message, true);
      } finally {
        button.disabled = false;
      }
    });
    $("#remoteAccessToggle").addEventListener("change", saveRemoteSettings);
    ["#remoteAddressSelect", "#remotePortInput", "#remoteSessionSelect", "#remoteResponseModeSelect", "#remoteWorkToggle", "#remoteTtsToggle", "#remoteStartupGreetingToggle", "#remotePcAudioToggle", "#remoteTailscaleHttpsPortInput"].forEach((selector) => {
      $(selector).addEventListener("change", saveRemoteSettings);
    });
    $("#atomEchoEnabledToggle").addEventListener("change", saveAtomEchoSettings);
    $("#atomEchoPortSelect").addEventListener("change", saveAtomEchoSettings);
    $("#atomEchoCaptureModeSelect").addEventListener("change", saveAtomEchoSettings);
    $("#atomEchoLiveIdleTimeoutToggle").addEventListener("change", saveAtomEchoSettings);
    $("#atomEchoVadThresholdInput").addEventListener("input", () => {
      const input = $("#atomEchoVadThresholdInput");
      $("#atomEchoVadThresholdOutput").textContent = atomEchoVadThresholdLabel(input.value);
      updateRangeProgress(input);
    });
    $("#atomEchoVadThresholdInput").addEventListener("change", saveAtomEchoSettings);
    $("#atomEchoOutputGainInput").addEventListener("input", () => {
      const input = $("#atomEchoOutputGainInput");
      $("#atomEchoOutputGainOutput").textContent = `${Math.round(Number(input.value) || 100)}%`;
      updateRangeProgress(input);
    });
    $("#atomEchoOutputGainInput").addEventListener("change", saveAtomEchoSettings);
    $("#refreshAtomEchoPortsButton").addEventListener("click", refreshAtomEchoPorts);
    $("#provisionAtomEchoWifiButton").addEventListener("click", provisionAtomEchoWifi);
    $("#testAtomEchoSpeakerButton").addEventListener("click", async () => {
      const button = $("#testAtomEchoSpeakerButton");
      button.disabled = true;
      setStatus($("#atomEchoStatus"), localized("キャラクターの声を準備しています…", "Preparing the character voice…"));
      try {
        state = await api.testAtomEchoSpeaker();
        syncUi();
        setStatus($("#atomEchoStatus"), localized("ATOM Echoからテスト音声を再生しました。", "The test voice played on ATOM Echo."));
      } catch (error) {
        setStatus($("#atomEchoStatus"), error.message, true);
      } finally {
        button.disabled = !state?.atomEcho?.connected || !state?.atomEcho?.ttsReady;
      }
    });
    $("#rlcd42EnabledToggle").addEventListener("change", saveRlcd42Settings);
    $("#rlcd42TransportSelect").addEventListener("change", saveRlcd42Settings);
    $("#rlcd42PortSelect").addEventListener("change", saveRlcd42Settings);
    $("#characterDeviceBoardSelect").addEventListener("change", async (event) => {
      const select = event.currentTarget;
      select.disabled = true;
      try {
        state = await api.setRlcd42Config({ boardType: select.value, selectDevice: true });
        syncUi();
      } catch (error) {
        syncRlcd42Ui();
        setStatus($("#rlcd42Status"), error.message, true);
      } finally {
        select.disabled = false;
      }
    });
    for (const [id, motionEnabled] of [["stackchanMotionEnable",true],["stackchanMotionDisable",false]]) {
      $("#"+id).addEventListener("click", async () => {
        try {
          state = await api.setRlcd42Config({ motionEnabled });
          setStatus($("#rlcd42Status"), motionEnabled
            ? localized("会話に合わせた動きを有効にしました。再接続時に解除されます。", "Conversation gestures are enabled until the next connection.")
            : localized("会話に合わせた動きを停止しました。", "Conversation gestures stopped."));
        } catch(error) { setStatus($("#rlcd42Status"), error.message, true); }
      });
    }
    $("#stackchanPitchInput").addEventListener("input", (event) => {
      $("#stackchanPitchValue").textContent = event.target.value + "°";
      updateRangeProgress(event.target);
    });
    $("#stackchanPitchInput").addEventListener("change", async (event) => {
      try {
        state = await api.setRlcd42Config({ homePitch: Number(event.target.value) });
        syncRlcd42Ui();
      } catch (error) { setStatus($("#rlcd42Status"), error.message, true); }
    });
    $("#rlcd42ArtStyleSelect").addEventListener("change", saveRlcd42Settings);
    $("#rlcd42CaptionModeSelect").addEventListener("change", saveRlcd42Settings);
    const deviceSwitches = {
      rlcd42MicrophoneToggle: "microphoneEnabled",
      rlcd42SpeakerToggle: "speakerEnabled",
      stackchanCameraToggle: "cameraEnabled",
      stackchanTrackFaceToggle: "faceTrackingEnabled",
    };
    for (const [id, key] of Object.entries(deviceSwitches)) {
      const input = $("#" + id);
      input.addEventListener("change", async () => {
        try {
          state = await api.setRlcd42Config({ [key]: input.checked });
          syncUi();
        } catch (error) {
          state = await api.getState().catch(() => state);
          syncRlcd42Ui();
          setStatus($("#rlcd42Status"), error.message, true);
        }
      });
    }
    $("#rlcd42OutputGainInput").addEventListener("input", () => {
      const input = $("#rlcd42OutputGainInput");
      $("#rlcd42OutputGainOutput").textContent = `${Math.round(Number(input.value) || 100)}%`;
      updateRangeProgress(input);
    });
    $("#rlcd42OutputGainInput").addEventListener("change", saveRlcd42Settings);
    $("#rlcd42CaptureModeSelect").addEventListener("change", saveRlcd42Settings);
    $("#rlcd42AddressModeSelect").addEventListener("change", async (event) => {
      try {
        state = await api.setRlcd42Config({
          boardType: $("#characterDeviceBoardSelect").value,
          jevAddressMode: event.currentTarget.value,
        });
        syncRlcd42Ui();
      } catch (error) {
        state = await api.getState().catch(() => state);
        syncRlcd42Ui();
        setStatus($("#rlcd42Status"), error.message, true);
      }
    });
    $("#stackchanFaceHoldInput").addEventListener("input", (event) => {
      const input = event.currentTarget;
      $("#stackchanFaceHoldValue").textContent = localized(`${Number(input.value) / 1000}秒`, `${Number(input.value) / 1000} s`);
      updateRangeProgress(input);
    });
    $("#stackchanFaceHoldInput").addEventListener("change", async (event) => {
      try {
        state = await api.setRlcd42Config({ boardType: "m5stack-stackchan-k151", faceHoldMs: Number(event.target.value) });
        syncRlcd42Ui();
      } catch (error) { setStatus($("#rlcd42Status"), error.message, true); }
    });
    $("#rlcd42LiveIdleTimeoutToggle").addEventListener("change", saveRlcd42Settings);
    $("#rlcd42VadThresholdInput").addEventListener("input", () => {
      const input = $("#rlcd42VadThresholdInput");
      $("#rlcd42VadThresholdOutput").textContent = atomEchoVadThresholdLabel(input.value);
      updateRangeProgress(input);
    });
    $("#rlcd42VadThresholdInput").addEventListener("change", saveRlcd42Settings);
    $("#refreshRlcd42PortsButton").addEventListener("click", refreshRlcd42Ports);
    $("#provisionRlcd42WifiButton").addEventListener("click", provisionRlcd42Wifi);
    api.onStackchanInfraredListening?.(() => {
      if (infraredLearning) $("#infraredStatus").textContent = "受信待ち… 頭の上面中央（IR）に向けて一度押し、そのまま1秒保ってください。";
    });
    $("#infraredName").addEventListener("input", syncRlcd42Ui);
    $("#infraredLearn").addEventListener("click", () => {
      const name = $("#infraredName").value.trim();
      void runInfrared("learn", { name, alias: $("#infraredAlias").value.trim() }, name);
    });
    $("#infraredDiagnose").addEventListener("click", () => runInfrared("diagnose"));
    $("#infraredCancel").addEventListener("click", () => api.stackchanInfrared("cancel").catch(() => {}));
    $("#stackchanCameraPreview").addEventListener("click", async () => {
      const status = $("#stackchanCameraStatus");
      try {
        await api.startStackchanCameraPreview();
        setStatus(status, localized("本体に最大15秒表示します。", "Shows on the device for up to 15 seconds."));
      } catch {
        setStatus(status, localized("待機中にもう一度お試しください。", "Try again while StackChan is idle."));
      }
    });
    $("#testRlcd42SpeakerButton").addEventListener("click", async () => {
      const button = $("#testRlcd42SpeakerButton");
      button.disabled = true;
      setStatus($("#rlcd42AudioStatus"), localized("キャラクターの声を準備しています…", "Preparing the character voice…"));
      try {
        state = await api.testRlcd42Speaker();
        syncUi();
        setStatus($("#rlcd42AudioStatus"), localized(`${activeCharacterDeviceName()}からテスト音声を再生しました。`, `The test voice played on ${activeCharacterDeviceName()}.`));
      } catch (error) {
        setStatus($("#rlcd42AudioStatus"), error.message, true);
      } finally {
        button.disabled = !state?.rlcd42?.connected
          || state?.rlcd42?.speakerEnabled === false
          || !state?.rlcd42?.playbackReady
          || !state?.rlcd42?.ttsReady;
      }
    });
    $("#syncRlcd42DisplayButton").addEventListener("click", async () => {
      const button = $("#syncRlcd42DisplayButton");
      button.disabled = true;
      setStatus($("#rlcd42Status"), localized("キャラクター画像と表示状態を同期しています…", "Syncing the character image and display state…"));
      try {
        state = await api.syncRlcd42Display();
        syncUi();
        setStatus($("#rlcd42Status"), localized(`選択中のキャラクターを${activeCharacterDeviceName()}へ同期しました。`, `The selected character is now synced to ${activeCharacterDeviceName()}.`));
      } catch (error) {
        setStatus($("#rlcd42Status"), error.message, true);
      } finally {
        button.disabled = !state?.rlcd42?.connected;
      }
    });
    $("#refreshRemoteTailscaleButton").addEventListener("click", async () => {
      const button = $("#refreshRemoteTailscaleButton");
      button.disabled = true;
      setStatus($("#remoteTailscaleStatus"), localized("Tailscaleの状態を確認しています…", "Checking Tailscale…"));
      try { state = await api.refreshRemoteTailscale(); syncUi(); }
      catch (error) { setStatus($("#remoteTailscaleStatus"), error.message, true); }
      finally { button.disabled = false; }
    });
    $("#startRemoteTailscaleButton").addEventListener("click", async () => {
      const button = $("#startRemoteTailscaleButton");
      button.disabled = true;
      setStatus($("#remoteTailscaleStatus"), localized("HTTPS接続を準備しています…", "Preparing HTTPS access…"));
      try { state = await api.startRemoteTailscale(); syncUi(); }
      catch (error) { setStatus($("#remoteTailscaleStatus"), error.message, true); }
      finally { button.disabled = false; }
    });
    $("#stopRemoteTailscaleButton").addEventListener("click", async () => {
      const button = $("#stopRemoteTailscaleButton");
      button.disabled = true;
      try { state = await api.stopRemoteTailscale(); syncUi(); }
      catch (error) { setStatus($("#remoteTailscaleStatus"), error.message, true); }
      finally { button.disabled = false; }
    });
    $("#remoteTailscaleUrl").addEventListener("click", (event) => {
      event.preventDefault();
      const url = event.currentTarget.dataset.url;
      if (url) api.openExternalUrl(url).catch((error) => setStatus($("#remoteTailscaleStatus"), error.message, true));
    });
    $("#copyRemoteUrlButton").addEventListener("click", async () => {
      const pairingUrl = state?.remote?.pairingUrl || "";
      if (!pairingUrl) return;
      try {
        await navigator.clipboard.writeText(pairingUrl);
        const button = $("#copyRemoteUrlButton");
        button.textContent = localized("コピーしました", "Copied");
        setTimeout(() => { button.textContent = localized("URLをコピー", "Copy URL"); }, 1400);
      } catch (error) { setStatus($("#remoteConnectionSummary"), error.message, true); }
    });
    $("#regenerateRemotePairingButton").addEventListener("click", async () => {
      const button = $("#regenerateRemotePairingButton");
      button.disabled = true;
      try { state = await api.regenerateRemotePairing(); syncUi(); }
      catch (error) { setStatus($("#remoteConnectionSummary"), error.message, true); }
      finally { button.disabled = false; }
    });
    $("#revokeRemoteSessionsButton").addEventListener("click", async () => {
      if (!window.confirm(localized("接続中を含むすべてのスマートフォンを解除しますか？", "Disconnect every paired phone, including active connections?"))) return;
      const button = $("#revokeRemoteSessionsButton");
      button.disabled = true;
      try { state = await api.revokeRemoteSessions(); syncUi(); }
      catch (error) { setStatus($("#remoteConnectionSummary"), error.message, true); }
      finally { button.disabled = false; }
    });
    $("#purupuruImportButton").addEventListener("click", () => $("#purupuruImportInput").click());
    $("#purupuruImportInput").addEventListener("change", async (event) => {
      const input = event.currentTarget;
      const file = input.files?.[0] || null;
      input.value = "";
      await importPuruPuruFile(file);
    });
    bindFileDropZone($("#purupuruImportDrop"), (files) => importPuruPuruFile(files[0]));
    $("#avatarImageInput").addEventListener("change", (event) => selectGeneratorFile(event.target.files?.[0] || null));
    bindFileDropZone($("#avatarImageDrop"), (files) => selectGeneratorFile(files[0]));
    $("#avatarRightsConfirm").addEventListener("change", syncGeneratorUi);
    $("#generateCharacterButton").addEventListener("click", async () => {
      if (!generatorFile || generatorBusy) return;
      generatorBusy = true;
      syncGeneratorUi();
      updateGeneratorProgress({ phase: "start", message: "画像を読み込んでいます…" });
      try {
        const bytes = new Uint8Array(await generatorFile.arrayBuffer());
        state = await api.generateCharacter({
          bytes,
          fileName: generatorFile.name,
          mimeType: generatorFile.type,
          name: $("#generatedCharacterNameInput").value.trim(),
          personality: $("#generatedCharacterPersonalityInput").value.trim(),
        });
        generatorFile = null;
        $("#avatarImageInput").value = "";
        $("#generatedCharacterNameInput").value = "";
        $("#generatedCharacterPersonalityInput").value = "";
        $("#avatarRightsConfirm").checked = false;
        $("#avatarImageDrop").classList.remove("has-image");
        syncUi();
      } catch (error) {
        updateGeneratorProgress({ phase: "error", message: error.message });
      } finally {
        generatorBusy = false;
        syncGeneratorUi();
      }
    });
    $$(".nav-tab, .settings-subnav button").forEach((button) => {
      button.addEventListener("click", () => {
        closeSettingsSearch();
        const page = button.dataset.page;
        showPage(page);
      });
      button.addEventListener("keydown", (event) => {
        const sidebar = button.classList.contains("nav-tab");
        const forward = sidebar ? "ArrowDown" : "ArrowRight";
        const backward = sidebar ? "ArrowUp" : "ArrowLeft";
        if (![forward, backward, "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const buttons = [...button.closest("nav").querySelectorAll("button[data-page]")];
        const current = buttons.indexOf(button);
        const step = event.key === forward ? 1 : -1;
        const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
          : (current + step + buttons.length) % buttons.length;
        buttons[index].focus();
        buttons[index].click();
      });
    });
    $$("[data-settings-jump]").forEach((button) => button.addEventListener("click", () => {
      const source = $(button.dataset.settingsJump);
      if (source) jumpToSettingsTarget(source);
    }));
    const settingsSearchInput = $("#settingsSearchInput");
    settingsSearchInput.addEventListener("focus", () => renderSettingsSearch(settingsSearchInput.value));
    settingsSearchInput.addEventListener("input", () => renderSettingsSearch(settingsSearchInput.value));
    settingsSearchInput.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Tab") closeSettingsSearch();
      if (event.key === "Escape") {
        event.preventDefault();
        closeSettingsSearch({ clear: true });
        settingsSearchInput.blur();
        return;
      }
      if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
      event.preventDefault();
      if (event.key === "Enter") {
        const item = settingsSearchMatches[settingsSearchActiveIndex >= 0 ? settingsSearchActiveIndex : 0];
        if (item) navigateToSetting(item);
        return;
      }
      const forward = event.key === "ArrowDown";
      const index = settingsSearchActiveIndex < 0 ? (forward ? 0 : settingsSearchMatches.length - 1)
        : settingsSearchActiveIndex + (forward ? 1 : -1);
      setSettingsSearchActive(index);
    });
    document.addEventListener("keydown", (event) => {
      if (!$("#mcpServerDialog").hidden && event.key === "Escape") {
        event.preventDefault();
        closeMcpServerDialog();
        return;
      }
      if (!$("#characterDirectorDialog").hidden && event.key === "Escape") {
        event.preventDefault();
        closeCharacterDirectorDialog();
        return;
      }
      if (!$("#skillRemoveDialog").hidden && event.key === "Escape") {
        event.preventDefault();
        closeSkillRemoveDialog();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        settingsSearchInput.focus();
        settingsSearchInput.select();
      }
    });
    $("#skillRemoveDialog").addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const focusable = $$("#skillRemoveDialog button:not(:disabled)");
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
    $("#mcpServerDialog").addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const focusable = $$("#mcpServerDialog button:not(:disabled), #mcpServerDialog input:not(:disabled), #mcpServerDialog select:not(:disabled), #mcpServerDialog summary").filter((item) => item.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
    $("#characterDirectorDialog").addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const focusable = $$("#characterDirectorDialog button:not(:disabled), #characterDirectorDialog textarea:not(:disabled), #characterDirectorDialog summary");
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
    document.addEventListener("pointerdown", (event) => {
      if (!event.target.closest(".settings-search")) closeSettingsSearch();
      if (!event.target.closest("#chatAddPopover, #chatAddButton")) closeChatAddPopover();
    });
    $("#chatChooseControlWindow").onclick = async () => {
      try {
        const item = await api.chooseControlWindow();
        if (item) { setControlWindow(item); closeChatAddPopover(); $("#chatInput").focus(); }
      } catch (error) { setStatus($("#chatStatus"), error.message, true); }
    };
    $("#chatWindowSelection").onclick = () => setControlWindow(null);
    $("#chatForm").addEventListener("submit", (event) => { event.preventDefault(); sendChat(); });
    $("#addMcpServerButton").addEventListener("click", () => openMcpServerDialog());
    $("#closeMcpServerDialogButton").addEventListener("click", () => closeMcpServerDialog());
    $("#cancelMcpServerButton").addEventListener("click", () => closeMcpServerDialog());
    $("#mcpServerAuthSelect").addEventListener("change", syncMcpAuthFields);
    $("#mcpServerForm").addEventListener("submit", (event) => {
      event.preventDefault();
      saveMcpServerFromDialog();
    });
    $("#mcpServerDialog").addEventListener("pointerdown", (event) => {
      if (event.target === $("#mcpServerDialog")) closeMcpServerDialog();
    });
    $("#chatAddButton").addEventListener("click", () => {
      if (!$("#chatAddPopover").hidden) closeChatAddPopover({ returnFocus: true });
      else openChatAddPopover();
    });
    $("#chatAddFileAction").addEventListener("click", () => {
      closeChatAddPopover();
      $("#chatAttachmentInput").click();
    });
    $("#chatManageSkillsButton").addEventListener("click", () => {
      closeChatAddPopover();
      jumpToSettingsTarget($("#skillAssignmentCard"));
    });
    $("#chatManageMcpButton").addEventListener("click", () => {
      closeChatAddPopover();
      jumpToSettingsTarget($("#mcpAssignmentCard"));
    });
    $("#chatSkillPickerSearch").addEventListener("input", () => {
      chatSkillPickerIndex = 0;
      renderChatSkillPicker();
    });
    $("#chatSkillPickerSearch").addEventListener("keydown", (event) => {
      const records = chatSkillRecords(event.currentTarget.value);
      if (event.key === "Escape") { event.preventDefault(); closeChatAddPopover({ returnFocus: true }); return; }
      if (["ArrowDown", "ArrowUp"].includes(event.key) && records.length) {
        event.preventDefault();
        chatSkillPickerIndex = (chatSkillPickerIndex + (event.key === "ArrowDown" ? 1 : -1) + records.length) % records.length;
        renderChatSkillPicker();
        return;
      }
      if (event.key === "Enter" && records[chatSkillPickerIndex]) {
        event.preventDefault();
        toggleChatExtension(records[chatSkillPickerIndex]);
      }
    });
    $("#chatAttachmentInput").addEventListener("change", (event) => {
      addChatAttachments([...(event.currentTarget.files || [])]);
      event.currentTarget.value = "";
    });
    bindFileDropZone($("#chatForm"), addChatAttachments);
    $("#conversationHistoryTab").addEventListener("click", () => setChatHistoryView("conversation"));
    $("#workHistoryTab").addEventListener("click", () => setChatHistoryView("work"));
    $("#timelineTab").addEventListener("click", () => setChatHistoryView("timeline"));
    $("#clearHistoryFilter").addEventListener("click", () => {
      resetHistoryFilter();
      setChatHistoryView(chatHistoryView);
    });
    $("#historyWorkspace").addEventListener("change", async event => {
      const id = event.currentTarget.value;
      const epoch = ++historyEpoch;
      try {
        const result = id ? await api.getWorkHistory(id) : null;
        if (epoch !== historyEpoch) return;
        viewedWorkspace = id;
        viewedHistory = result;
        setChatHistoryView(chatHistoryView);
      } catch (error) {
        $("#historyWorkspace").value = viewedWorkspace;
        setStatus($("#chatStatus"), error.message, true);
      }
    });
    $("#leaveWorkspace").addEventListener("click", async () => {
      try {
        state = await api.leaveWorkspace();
        closeArtifactPreview();
        resetHistoryFilter();
        syncUi();
        setChatHistoryView("conversation");
        $("#chatInput").focus();
      } catch (error) { setStatus($("#chatStatus"), error.message, true); }
    });
    $("#quoteMessages").addEventListener("click", () => {
      const selected = $$("#contextMessages input:checked").map(field => field.value.replace(/^/gm, "> "));
      if (!selected.length) return;
      const input = $("#chatInput");
      const text = [input.value, ...selected].filter(Boolean).join("\n") + "\n";
      if (text.length > input.maxLength) return setStatus($("#chatStatus"), localized("引用を短くしてください。", "Choose fewer messages."), true);
      input.value = text;
      $("#contextPicker").open = false;
      for (const field of $$("#contextMessages input:checked")) field.checked = false;
      input.focus();
    });
    $("#openChatWorkDirectoryButton").addEventListener("click", async () => {
      try { await api.openWorkDirectory(); } catch (error) { setStatus($("#chatStatus"), error.message, true); }
    });
    $("#chatWorkProjectSelect").addEventListener("change", async (event) => {
      const previous = state.interactionMode === "work" ? state.characterWorkspace?.activeProjectId || "home" : "";
      const project = event.currentTarget.value;
      if (project === "browse") event.currentTarget.value = previous;
      try {
        const before = draftOwner;
        state = project === "browse" ? await api.chooseWorkDirectory() : await api.activateWorkProject(project);
        syncUi();
        if (before !== draftOwner) { closeArtifactPreview(); setChatHistoryView("timeline", true); }
      } catch (error) {
        $("#chatWorkProjectSelect").value = previous;
        setStatus($("#chatStatus"), error.message, true);
      }
    });
    $("#addCharacterProjectButton").addEventListener("click", async () => {
      try { state = await api.chooseWorkDirectory(); syncUi(); setStatus($("#characterWorkspaceStatus"), localized("担当プロジェクトを追加しました。", "Project attached.")); }
      catch (error) { setStatus($("#characterWorkspaceStatus"), error.message, true); }
    });
    $("#closeArtifactPreviewButton").addEventListener("click", closeArtifactPreview);
    $("#openPreviewArtifactButton").addEventListener("click", async () => {
      if (!activeArtifactPreview) return;
      try {
        if (activeArtifactPreviewData?.type === "web-project" && activeArtifactPreviewData.server?.status === "running") await api.openWebPreview();
        else await api.openWorkArtifact(activeArtifactPreview);
      }
      catch (error) { setStatus($("#chatStatus"), error.message, true); }
    });
    $("#stopButton").addEventListener("click", async () => {
      const button = $("#stopButton");
      if (pendingChatFollowUp) restoreChatFollowUp(pendingChatFollowUp);
      pendingChatFollowUp = null;
      button.disabled = true;
      setStatus($("#chatStatus"), "中断しています…");
      try {
        await api.interruptChat();
      } catch (error) {
        button.disabled = false;
        setStatus($("#chatStatus"), error.message, true);
      }
    });
    $("#chatInput").addEventListener("input", () => {
      const trigger = chatSkillTriggerAtCursor();
      if (trigger) openChatAddPopover({ query: trigger.query, trigger, focusSearch: false });
      else if (chatSkillTrigger) closeChatAddPopover();
    });
    $("#chatInput").addEventListener("keydown", (event) => {
      if (chatSkillTrigger && !$("#chatAddPopover").hidden) {
        const records = chatSkillRecords(chatSkillTrigger.query);
        if (event.key === "Escape") { event.preventDefault(); closeChatAddPopover(); return; }
        if (["ArrowDown", "ArrowUp"].includes(event.key) && records.length) {
          event.preventDefault();
          chatSkillPickerIndex = (chatSkillPickerIndex + (event.key === "ArrowDown" ? 1 : -1) + records.length) % records.length;
          renderChatSkillPicker();
          return;
        }
        if (event.key === "Enter" && !event.shiftKey && records[chatSkillPickerIndex]) {
          event.preventDefault();
          toggleChatExtension(records[chatSkillPickerIndex]);
          return;
        }
      }
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); sendChat(); }
    });
    $("#micLipSyncButton")?.addEventListener("click", toggleLipSync);
    $("#speechInputButton")?.addEventListener("click", toggleSpeechInput);
    $$("[data-expression]").forEach((button) => button.addEventListener("click", () => {
      const expressions = {
        neutral: { forceMouth: 0, forceEyesClosed: false, durationMs: 1000 },
        happy: { forceMouth: 1, forceEyesClosed: false, emotion: "happy", durationMs: 1800 },
        surprised: { forceMouth: 2, forceEyesClosed: false, emotion: "surprised", durationMs: 1500 },
        soft: { forceMouth: 0, forceEyesClosed: false, emotion: "soft", durationMs: 2000 },
        sleepy: { forceMouth: 0, forceEyesClosed: true, durationMs: 2200 },
      };
      api.setExpression(expressions[button.dataset.expression]);
      $$("[data-expression]").forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
      setTimeout(() => button.setAttribute("aria-pressed", "false"), expressions[button.dataset.expression].durationMs);
    }));
    $("#resetChatButton").addEventListener("click", async () => {
      await api.resetChat();
      setChatHistoryView("conversation");
      $("#chatLog").replaceChildren();
      appendMessage("assistant", "新しい会話を始めよう。何を話す？");
    });
    $("#saveCharacterProfileButton").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      const scope = characterEditorScope;
      button.disabled = true;
      try {
        state = await api.configureCharacter({
          id: currentCharacter().id,
          name: $("#characterNameInput").value,
          personality: $("#characterPersonalityInput").value,
        });
        if (characterEditorScope === scope) acceptCharacterEdits(characterIdentityFields);
        syncUi();
        if (characterEditorScope === scope) setStatus($("#characterProfileStatus"), localized("名前と性格を保存しました。", "Name and personality saved."));
      } catch (error) {
        setStatus($("#characterProfileStatus"), error.message, true);
      } finally {
        button.disabled = false;
      }
    });
    $("#saveCharacterDisplayButton").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      const scope = characterEditorScope;
      button.disabled = true;
      try {
        state = await api.configureCharacter({
          id: currentCharacter().id,
          ui: {
            bubbleLeft: $("#bubbleLeftInput").valueAsNumber,
            bubbleTop: $("#bubbleTopInput").valueAsNumber,
            bubbleWidth: $("#bubbleWidthInput").valueAsNumber,
          },
          motion: currentMotionValues(),
        });
        if (characterEditorScope === scope) acceptCharacterEdits(characterDisplayFields);
        syncUi();
        if (characterEditorScope === scope) setStatus($("#characterDisplayStatus"), localized("表示と動きを保存しました。", "Appearance and motion saved."));
      } catch (error) {
        setStatus($("#characterDisplayStatus"), error.message, true);
      } finally {
        button.disabled = false;
      }
    });
    $('#importKeshinAvatarButton').addEventListener('click', async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try { state = await api.importKeshinAvatar(); syncUi(); }
      catch (error) { setStatus($('#characterAppearanceStatus'), error.message, true); }
      finally { button.disabled = false; }
    });
    $('#importLivlivAvatarButton').addEventListener('click',async()=>{
      const button=$('#importLivlivAvatarButton');button.disabled=true;
      try{state=await api.importLivlivAvatar();syncUi();}catch(error){setStatus($('#characterAppearanceStatus'),error.message,true);}finally{button.disabled=false;}
    });
    $("#importMeshAvatarButton").addEventListener("click", async () => {
      const button = $("#importMeshAvatarButton"); button.disabled = true;
      try { const previous = state.avatarAppearance?.selected; state = await api.importMeshAvatar(); syncUi(); if (state.avatarAppearance?.selected !== previous) setStatus($("#characterAppearanceStatus"),localized("見た目を読み込みました。標準の見た目にも戻せます。","Appearance loaded. You can switch back to the original.")); }
      catch (error) { setStatus($("#characterAppearanceStatus"),error.message,true); }
      finally { button.disabled = false; }
    });
    $("#characterAppearanceSelect").addEventListener("change", async event => {
      const select = event.target; select.disabled = true;
      try { state = await api.setCharacterAppearance(select.value); syncUi(); setStatus($("#characterAppearanceStatus"),localized("見た目を切り替えました。","Appearance changed.")); }
      catch (error) { syncUi(); setStatus($("#characterAppearanceStatus"),error.message,true); }
      finally { select.disabled = false; }
    });
    $("#resetCharacterProfileButton").addEventListener("click", async () => {
      try {
        state = await api.configureCharacter({ id: currentCharacter().id, reset: true });
        characterEditorScope = "";
        syncUi();
        setStatus($("#characterManagementStatus"), "初期設定へ戻しました。");
      } catch (error) {
        setStatus($("#characterManagementStatus"), error.message, true);
      }
    });
    $("#characterMemoryList").addEventListener("click", async (event) => {
      const button = event.target.closest(".character-memory-remove");
      if (!button?.dataset.memoryId) return;
      button.disabled = true;
      try {
        state = await api.removeMemory(button.dataset.memoryId);
        syncUi();
        setStatus($("#characterMemoryStatus"), "このキャラのメモリから削除しました。");
      } catch (error) {
        button.disabled = false;
        setStatus($("#characterMemoryStatus"), error.message, true);
      }
    });
    $("#clearCharacterMemoriesButton").addEventListener("click", async () => {
      const character = currentCharacter();
      if (!state.memories?.length || !window.confirm(localized(
        `${character.name}が覚えている利用者メモリをすべて削除しますか？`,
        `Forget everything ${character.name} remembers about you?`,
      ))) return;
      try {
        state = await api.clearMemories();
        syncUi();
        setStatus($("#characterMemoryStatus"), `${character.name}のメモリをすべて削除しました。`);
      } catch (error) {
        setStatus($("#characterMemoryStatus"), error.message, true);
      }
    });
    const changeContinuationStartupSpeech = async (event) => {
      const requested = Boolean(event.currentTarget.checked);
      const toggles = [$("#chatContinuationToggle"), $("#continuationModeToggle")];
      toggles.forEach((toggle) => { toggle.checked = requested; toggle.disabled = true; });
      try {
        state = await api.setContinuationStartupSpeech(requested);
        syncUi();
        setStatus($("#continuationStatus"), requested
          ? localized("起動時の声かけを有効にしました。最近の話題や作業の続きから一度話します。", "Startup greeting is on. It may mention a recent topic or something to resume.")
          : localized("起動時の声かけを停止しました。記憶と作業の続きはそのまま保持します。", "Startup greeting is off. Memories and work continuation remain available."));
      } catch (error) {
        toggles.forEach((toggle) => { toggle.checked = state?.continuation?.startupSpeechEnabled !== false; toggle.disabled = false; });
        setStatus(event.currentTarget.id === "chatContinuationToggle" ? $("#chatStatus") : $("#continuationStatus"), error.message, true);
      }
    };
    $("#chatContinuationToggle").addEventListener("change", changeContinuationStartupSpeech);
    $("#continuationModeToggle").addEventListener("change", changeContinuationStartupSpeech);
    $("#saveContinuationButton").addEventListener("click", async () => {
      const button = $("#saveContinuationButton");
      button.disabled = true;
      setStatus($("#continuationStatus"), localized("継続サマリーを確認して保存しています…", "Validating and saving the continuation summary…"));
      try {
        state = await api.saveContinuationSummary({
          goal: $("#continuationGoalInput").value,
          decisions: $("#continuationDecisionsInput").value,
          completed: $("#continuationCompletedInput").value,
          pending: $("#continuationPendingInput").value,
          nextStep: $("#continuationNextStepInput").value,
        });
        renderedContinuationSignature = "";
        syncUi();
        setStatus($("#continuationStatus"), localized("このキャラと現在の範囲に保存しました。", "Saved for this character and current scope."));
      } catch (error) {
        setStatus($("#continuationStatus"), error.message, true);
      } finally {
        button.disabled = Boolean(chatBusy || workHistoryState.activeWorkRunId || realtimePeerConnection || realtimeStarting);
      }
    });
    $("#clearContinuationButton").addEventListener("click", async () => {
      const scopeLabel = $("#continuationScopeLabel").textContent;
      if (!window.confirm(localized(
        `「${scopeLabel}」の継続サマリーを削除しますか？利用者メモリや会話・Work履歴は削除されません。`,
        `Delete the continuation summary for “${scopeLabel}”? User memory and Chat/Work history are not deleted.`,
      ))) return;
      const button = $("#clearContinuationButton");
      button.disabled = true;
      try {
        state = await api.clearContinuationSummary();
        renderedContinuationSignature = "";
        syncUi();
        setStatus($("#continuationStatus"), localized("この範囲の継続サマリーを削除しました。", "Deleted the continuation summary for this scope."));
      } catch (error) {
        setStatus($("#continuationStatus"), error.message, true);
      } finally {
        button.disabled = Boolean(chatBusy || workHistoryState.activeWorkRunId || realtimePeerConnection || realtimeStarting);
      }
    });
    $("#removeCharacterButton").addEventListener("click", async () => {
      const character = currentCharacter();
      if (!character?.generated) return;
      const confirmed = window.confirm(localized(
        `追加したキャラ「${character.name}」を削除しますか？\n\n画像と、このキャラ専用の設定・音声設定・メモリも端末から削除されます。この操作は元に戻せません。`,
        `Delete the custom character “${character.name}”?\n\nIts images, character-specific settings, voice settings, and memories will be removed from this device. This cannot be undone.`,
      ));
      if (!confirmed) return;
      const button = $("#removeCharacterButton");
      button.disabled = true;
      try {
        if (realtimePeerConnection || realtimeStarting) await stopCodexRealtimeVoice({ quiet: true });
        state = await api.removeCharacter(character.id);
        syncUi();
        setStatus($("#characterManagementStatus"), `${character.name}を削除しました。`);
      } catch (error) {
        button.disabled = false;
        setStatus($("#characterManagementStatus"), error.message, true);
      }
    });
    $("#agentBrowserEnabledToggle").addEventListener("change", async (event) => {
      const checkbox = event.currentTarget;
      const status = $("#agentBrowserSetupStatus");
      try {
        if (checkbox.checked) {
          preparingAgentBrowser = true;
          checkbox.checked = false;
          checkbox.disabled = true;
          setStatus(status, localized("専用ブラウザーを準備しています…", "Preparing the dedicated browser…"));
          await api.prepareAgentBrowser();
          checkbox.checked = $("#computerBrowserControlEnabledToggle").checked;
        }
        await saveSettings();
        setStatus(status, "");
      } catch (error) {
        checkbox.checked = Boolean(state.agentBrowserEnabled);
        setStatus(status, error.message, true);
      } finally {
        preparingAgentBrowser = false;
        checkbox.disabled = !state.computerBrowserControlEnabled;
      }
    });
    $("#chooseAllowedWindowsApps").addEventListener("click", async () => {
      try {
        const selected = await api.chooseAllowedWindowsApps();
        if (!selected.length) return;
        const field = $("#controlWindowsApps");
        const names = field.value.split(",").map(name => name.trim().toLowerCase()).filter(Boolean);
        field.value = [...new Set([...names, ...selected])].join(", ");
        await saveSettings();
      } catch (error) { setStatus($("#agentBrowserSetupStatus"), error.message, true); }
    });
    $("#personalTabSetup").addEventListener("click", async () => {
      const status = $("#agentBrowserSetupStatus");
      try {
        if ($("#controlBrowserHosts").value !== (state.controlBrowserHosts || "")) await saveSettings();
        await api.personalTabExtension();
        setStatus(status, localized("Chromeでこのフォルダーを読み込んでください。読み込み済みの場合は拡張を再読み込みしてください。", "Load this folder in Chrome, or reload the extension if it is already installed."));
      } catch (error) { setStatus(status, error.message, true); }
    });
    ["#languageSelect", "#personalTabsToggle", "#controlWindowsApps", "#controlBrowserHosts", "#rememberControlBrowserToggle", "#controlShellEnabledToggle", "#agentDesktopEnabledToggle", "#computerBrowserControlEnabledToggle", "#alwaysOnTopToggle", "#launchAtLoginToggle", "#ttsToggle", "#englishPronunciationToggle", "#positionLockedToggle", "#edgeSnapToggle"]
      .forEach((selector) => $(selector).addEventListener("change", saveSettings));
    ["#updateChecksToggle", "#updateChannelSelect"].forEach((selector) => $(selector).addEventListener("change", () => {
      saveSettings().catch((error) => {
        state.appUpdate = { ...(state.appUpdate || {}), status: "error", error: error.message };
        syncUpdateUi();
      });
    }));
    $("#checkUpdatesButton").addEventListener("click", async () => {
      try {
        state.appUpdate = { ...(state.appUpdate || {}), status: "checking" };
        syncUpdateUi();
        state.appUpdate = await api.checkForUpdates();
      } catch (error) {
        state.appUpdate = { ...(state.appUpdate || {}), status: "error", error: error.message };
      }
      syncUpdateUi();
    });
    const openUpdateRelease = () => api.openUpdateRelease().catch((error) => {
      state.appUpdate = { ...(state.appUpdate || {}), status: "error", error: error.message };
      syncUpdateUi();
    });
    $("#openUpdateReleaseButton").addEventListener("click", openUpdateRelease);
    $("#updateBannerOpenButton").addEventListener("click", openUpdateRelease);
    $("#updateBannerDismissButton").addEventListener("click", () => {
      dismissedUpdateVersion = state.appUpdate?.latestVersion || "";
      syncUpdateUi();
    });
    $$('input[name="mascotPointerMode"]').forEach((input) => input.addEventListener("change", saveSettings));
    $("#ttsProviderSelect").addEventListener("change", () => {
      syncIrodoriUi();
      $("#styleBertVits2Settings").hidden = $("#ttsProviderSelect").value !== "style-bert-vits2";
      $("#sbv2Settings").hidden = $("#ttsProviderSelect").value !== "sbv2-jp-extra";
      $("#supertonicSettings").hidden = $("#ttsProviderSelect").value !== "supertonic-3";
      $("#chibiSettings").hidden = $("#ttsProviderSelect").value !== "chibi-tts";
      $("#irodoriSettings").hidden = $("#ttsProviderSelect").value !== "speech-cpp";
      if ($("#ttsProviderSelect").value !== "system") {
        setTimeout(() => {
          const scroller = $(".main-panel");
          const container = $("#ttsProviderSelect").closest(".tts-settings");
          const overflow = container.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom + 24;
          if (overflow > 0) scroller.scrollBy({
            top: overflow,
            behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
          });
        }, 30);
      }
      saveSettings().catch((error) => setStatus($("#ttsStatus"), error.message, true));
    });
    $("#realtimeVoiceSelect").addEventListener("change", async () => {
      try {
        const stopped = realtimePeerConnection || realtimeStarting
          ? await stopCodexRealtimeVoice({ quiet: true })
          : await api.stopCodexRealtime().catch(() => false);
        await saveSettings();
        setStatus($("#realtimeVoiceStatus"), stopped
          ? "接続中のRealtimeを終了し、この音声へ切り替えました。"
          : "このキャラクターのRealtime音声を保存しました。");
      } catch (error) {
        setStatus($("#realtimeVoiceStatus"), error.message, true);
      }
    });
    $("#realtimeVoiceConversionSelect").addEventListener("change", async () => {
      try {
        if (realtimePeerConnection || realtimeStarting) await stopCodexRealtimeVoice({ quiet: true });
        await saveSettings();
        syncBeatriceUi();
        setStatus($("#realtimeVoiceStatus"), "このキャラクターのRealtime声変換を保存しました。");
      } catch (error) {
        setStatus($("#beatriceStatus"), error.message, true);
      }
    });
    $("#beatriceVoiceSelect").addEventListener("change", async () => {
      try {
        syncBeatriceDescriptionUi((state.beatrice?.models || []).find((model) => model.id === $("#beatriceModelSelect").value));
        if (realtimePeerConnection || realtimeStarting) await stopCodexRealtimeVoice({ quiet: true });
        await saveSettings();
        syncBeatriceUi();
        setStatus($("#beatriceStatus"), localized("このキャラクターのBeatrice音声を保存しました。", "Saved the Beatrice voice for this character."));
      } catch (error) {
        setStatus($("#beatriceStatus"), error.message, true);
      }
    });
    $("#beatriceModelSelect").addEventListener("change", async () => {
      try {
        if (realtimePeerConnection || realtimeStarting) await stopCodexRealtimeVoice({ quiet: true });
        const selectedModel = populateBeatriceVoices($("#beatriceModelSelect").value, 0);
        syncBeatriceDescriptionUi(selectedModel);
        await saveSettings();
        syncBeatriceUi();
        setStatus($("#beatriceStatus"), localized("このキャラクターのBeatriceモデルを保存しました。", "Saved the Beatrice model for this character."));
      } catch (error) {
        setStatus($("#beatriceStatus"), error.message, true);
      }
    });
    [
      "#beatricePitchShiftInput", "#beatriceFormantShiftInput", "#beatriceInputGainInput",
      "#beatriceOutputGainInput", "#beatriceIntonationInput", "#beatricePitchCorrectionInput",
    ].forEach((selector) => {
      $(selector).addEventListener("input", syncBeatriceReadouts);
      $(selector).addEventListener("change", async () => {
        try {
          if (realtimePeerConnection || realtimeStarting) await stopCodexRealtimeVoice({ quiet: true });
          await saveSettings();
          syncBeatriceReadouts();
          setStatus($("#beatriceStatus"), localized("声質調整を保存しました。次の接続から反映します。", "Voice tuning saved. It will apply to the next session."));
        } catch (error) {
          setStatus($("#beatriceStatus"), error.message, true);
        }
      });
    });
    $("#beatricePitchCorrectionTypeSelect").addEventListener("change", async () => {
      try {
        if (realtimePeerConnection || realtimeStarting) await stopCodexRealtimeVoice({ quiet: true });
        await saveSettings();
        setStatus($("#beatriceStatus"), localized("ピッチ補正方法を保存しました。", "Pitch correction type saved."));
      } catch (error) {
        setStatus($("#beatriceStatus"), error.message, true);
      }
    });
    $("#beatriceResetButton").addEventListener("click", async () => {
      const defaults = {
        beatricePitchShift: 0,
        beatriceFormantShift: 0,
        beatriceInputGain: 0,
        beatriceOutputGain: 0,
        beatriceIntonation: 1,
        beatricePitchCorrection: 0,
      };
      for (const [key, value] of Object.entries(defaults)) $(`#${key}Input`).value = value;
      $("#beatricePitchCorrectionTypeSelect").value = "0";
      syncBeatriceReadouts();
      try {
        if (realtimePeerConnection || realtimeStarting) await stopCodexRealtimeVoice({ quiet: true });
        await saveSettings();
        setStatus($("#beatriceStatus"), localized("Beatriceの声質を標準値へ戻しました。", "Reset Beatrice voice tuning to defaults."));
      } catch (error) {
        setStatus($("#beatriceStatus"), error.message, true);
      }
    });
    $("#beatriceChooseButton").addEventListener("click", async () => {
      try {
        if (realtimePeerConnection || realtimeStarting) await stopCodexRealtimeVoice({ quiet: true });
        const result = await api.chooseBeatriceInstallation();
        if (result.canceled) return;
        state = await api.getState();
        syncUi();
        setStatus($("#beatriceLibraryStatus"), localized("Beatrice 2のVST3を設定しました。", "Beatrice 2 VST3 configured."));
      } catch (error) {
        setStatus($("#beatriceLibraryStatus"), error.message, true);
      }
    });
    $("#beatriceOfficialSiteButton").addEventListener("click", async () => {
      const button = $("#beatriceOfficialSiteButton");
      button.disabled = true;
      try {
        await api.openBeatriceOfficialSite();
        setStatus($("#beatriceLibraryStatus"), localized("Beatrice 2公式サイトをブラウザで開きました。", "Opened the official Beatrice 2 website in your browser."));
      } catch (error) {
        setStatus($("#beatriceLibraryStatus"), error.message, true);
      } finally {
        button.disabled = false;
      }
    });
    $("#beatriceModelAddButton").addEventListener("click", async () => {
      try {
        const result = await api.addBeatriceModels();
        if (result.canceled) return;
        state = await api.getState();
        syncUi();
        setStatus($("#beatriceLibraryStatus"), localized(`${result.added || 0}件のモデルを追加しました。`, `Added ${result.added || 0} model${result.added === 1 ? "" : "s"}.`));
      } catch (error) {
        setStatus($("#beatriceLibraryStatus"), error.message, true);
      }
    });
    $("#supertonicModelButton").addEventListener("click", async () => {
      try {
        state = await api.chooseSupertonicModel();
        syncUi();
      } catch (error) {
        setStatus($("#supertonicStatus"), error.message, true);
      }
    });
    $("#irodoriReferenceButton").addEventListener("click", async () => {
      try {
        state = await api.chooseIrodoriReference();
        syncUi();
      } catch (error) {
        setStatus($("#irodoriStatus"), error.message, true);
      }
    });
    $("#irodoriVoiceSelect").addEventListener("change", async () => {
      try {
        state = await api.selectIrodoriVoice($("#irodoriVoiceSelect").value);
        syncUi();
      } catch (error) {
        setStatus($("#irodoriStatus"), error.message, true);
      }
    });
    $("#irodoriModeSelect").addEventListener("change", () => {
      syncIrodoriUi();
      saveSettings().catch((error) => setStatus($("#irodoriStatus"), error.message, true));
    });
    $("#speechCppModelSelect").addEventListener("change", async () => {
      $("#speechCppStepsInput").value = state[selectedNativeModel().steps] || selectedNativeModel().initial;
      syncIrodoriUi();
      try { await saveSettings(); } catch (error) { syncUi(); setStatus($("#ttsStatus"), error.message, true); }
    });
    $("#irodoriVoiceRenameButton").addEventListener("click", async () => {
      const voice = state.irodori?.voices?.find((item) => item.id === state.irodori.voiceId);
      if (!voice) return;
      const name = window.prompt(localized("参照音声の名前", "Reference voice name"), voice.name);
      if (name == null || !name.trim()) return;
      try {
        state = await api.renameIrodoriVoice({ id: voice.id, name });
        syncUi();
      } catch (error) {
        setStatus($("#irodoriStatus"), error.message, true);
      }
    });
    $("#irodoriVoiceRemoveButton").addEventListener("click", async () => {
      const voice = state.irodori?.voices?.find((item) => item.id === state.irodori.voiceId);
      if (!voice || !window.confirm(localized(
        `参照音声「${voice.name}」をアプリ内から削除しますか？`,
        `Delete the reference voice “${voice.name}” from the app?`,
      ))) return;
      try {
        state = await api.removeIrodoriVoice(voice.id);
        syncUi();
      } catch (error) {
        setStatus($("#irodoriStatus"), error.message, true);
      }
    });
    $("#sbv2ModelAddButton").addEventListener("click", async () => {
      try {
        setStatus($("#sbv2Status"), localized("AIVMXモデルを確認してアプリ内へコピーしています…", "Checking and copying the AIVMX model into the app…"));
        state = await api.chooseSbv2Model();
        syncUi();
      } catch (error) {
        setStatus($("#sbv2Status"), error.message, true);
      }
    });
    $("#sbv2ModelRenameButton").addEventListener("click", async () => {
      const model = state.sbv2?.models?.find((item) => item.id === state.sbv2.modelId);
      if (!model) return;
      const name = window.prompt(localized("JP-Extraモデルの名前", "JP-Extra model name"), model.name);
      if (name == null || !name.trim()) return;
      try {
        state = await api.renameSbv2Model({ id: model.id, name });
        syncUi();
      } catch (error) {
        setStatus($("#sbv2Status"), error.message, true);
      }
    });
    $("#sbv2ModelRemoveButton").addEventListener("click", async () => {
      const model = state.sbv2?.models?.find((item) => item.id === state.sbv2.modelId);
      if (!model || !window.confirm(localized(
        `JP-Extraモデル「${model.name}」をアプリ内から削除しますか？`,
        `Delete the JP-Extra model “${model.name}” from the app?`,
      ))) return;
      try {
        state = await api.removeSbv2Model(model.id);
        syncUi();
      } catch (error) {
        setStatus($("#sbv2Status"), error.message, true);
      }
    });
    const storage = $("#voiceStorage");
    const storageList = $("#voiceStorageList");
    const storageStatus = $("#voiceStorageStatus");
    const clearOld = $("#clearOldVoices");
    const storageSize = rows => {
      const mib = rows.reduce((sum, row) => sum + row.bytes, 0) / 1048576;
      return mib >= 1024 ? (mib / 1024).toFixed(2) + " GiB" : Math.ceil(mib) + " MiB";
    };
    let storageRequest = 0;
    let removingDownloads = false;
    async function refreshVoiceStorage() {
      if (removingDownloads) return;
      const request = ++storageRequest;
      clearOld.hidden = true;
      storageList.replaceChildren();
      setStatus(storageStatus, localized("容量を確認しています…", "Checking storage…"));
      try {
        const rows = await api.voiceStorage();
        if (request !== storageRequest) return;
        const old = rows.filter(row => row.retired && row.safe && !row.users.length);
        const total = storageSize(rows);
        setStatus(storageStatus, localized("合計 " + total + " · 整理できる旧モデル " + storageSize(old),
          "Total " + total + " · Removable legacy models " + storageSize(old)));
        for (const row of rows) {
          const line = document.createElement("div");
          line.className = "voice-choice";
          const text = document.createElement("div");
          text.textContent = row.label + " · " + storageSize([row]);
          const status = document.createElement("small");
          status.textContent = row.users.length ? localized("使用中 · ", "Used by · ") + row.users.join(", ")
            : !row.safe ? localized("管理対象外のファイルあり", "Contains unmanaged files")
            : row.retired ? localized("旧モデル", "Legacy") : localized("未使用", "Unused");
          text.append(status);
          line.append(text);
          if (row.safe && !row.users.length) {
            const button = document.createElement("button");
            button.className = "button button-quiet";
            button.type = "button";
            button.textContent = localized("整理", "Remove");
            button.onclick = () => removeDownloads([row]);
            line.append(button);
          }
          storageList.append(line);
        }
        clearOld.hidden = !old.length;
        clearOld.onclick = () => removeDownloads(old);
      } catch (error) { setStatus(storageStatus, error.message, true); }
    }
    async function removeDownloads(rows) {
      const labels = rows.map(row => row.label).join("\n");
      if (!window.confirm(localized("次のモデルをごみ箱に移しますか？", "Move these models to the trash?") +
        " (" + storageSize(rows) + ")\n" + labels)) return;
      removingDownloads = true;
      ++storageRequest;
      storageList.replaceChildren();
      clearOld.hidden = true;
      setStatus(storageStatus, localized("整理しています…", "Moving to trash…"));
      let failure;
      try {
        for (const row of rows) state = await api.removeTtsModel(row.id);
        syncUi();
      } catch (error) { failure = error; }
      finally { removingDownloads = false; }
      await refreshVoiceStorage();
      if (failure) setStatus(storageStatus, failure.message, true);
    }
    storage.addEventListener("voice-storage-change", refreshVoiceStorage);
    storage.addEventListener("toggle", () => { if (storage.open) refreshVoiceStorage(); });
    for (const { prefix, provider } of [
      { prefix: "speechCpp", provider: "speech-cpp" },
      { prefix: "supertonic", provider: "supertonic-3" },
    ]) {
      $(`#${prefix}ModelDownloadButton`).addEventListener("click", async () => {
        const selectedProvider = prefix === "speechCpp" ? selectedSpeechCppProvider() : provider;
        const stateKey = prefix;
        const sampleKey = nativeSampleKeys[selectedProvider] || "sampleModel";
        try {
          syncTtsSampleModelUi(prefix, {
            ...(state[stateKey]?.[sampleKey] || {}),
            downloading: true,
            progress: { phase: "downloading", receivedBytes: 0, totalBytes: state[stateKey]?.[sampleKey]?.downloadBytes || 1 },
          });
          state = await api.downloadTtsModel(selectedProvider);
          syncUi();
        } catch (error) {
          syncUi();
          setStatus($(`#${prefix}ModelDownloadStatus`), error.message, true);
        }
      });
      $(`#${prefix}ModelRemoveButton`).addEventListener("click", async () => {
        if (storage.open) refreshVoiceStorage();
        storage.open = true;
        storage.scrollIntoView({ block: "center" });
      });
    }
    $("#testMic").addEventListener("click", testMicrophone);
    window.addEventListener("pagehide", stopMicTest);
    document.addEventListener("visibilitychange", () => { if (document.hidden) stopMicTest(); });
    $("#prepareCurrentVoice").addEventListener("click", () => {
      const target = document.getElementById(state.voicePreviewIssue?.target || state.ttsSetupIssue?.target);
      jumpToSettingsTarget(target || $("#ttsProviderSelect"), $("#ttsProviderSelect"));
    });
    $("#continueText").addEventListener("click", async () => {
      try {
        state = await api.skipVoiceSetup();
        syncUi();
      } catch (error) { setStatus($("#ttsStatus"), error.message, true); return; }
      showPage("chat");
      $("#chatInput").focus();
    });
    $("#importVoiceChoice").addEventListener("click", async () => {
      try {
        if (!state.sbv2?.models?.length) {
          const imported = await api.chooseSbv2Model();
          if (!imported.sbv2?.models?.length) return;
          state = imported;
          syncUi();
        }
        $("#ttsProviderSelect").value = "sbv2-jp-extra";
        await saveSettings();
        $("#voiceChoices").open = false;
        jumpToSettingsTarget(state.sbv2?.models?.length ? $("#sbv2ModelSelect") : $("#sbv2ModelAddButton"), $("#ttsProviderSelect"));
      } catch (error) { syncUi(); setStatus($("#ttsStatus"), error.message, true); }
    });
    for (const [id, provider] of [["chibiVoiceChoice","chibi-tts"], ["referenceVoiceChoice","speech-cpp"]]) {
      $("#" + id).addEventListener("click", async () => {
        $("#ttsProviderSelect").value = provider;
        if (provider === "speech-cpp") $("#irodoriModeSelect").value = "reference";
        try {
          await saveSettings();
          $("#voiceChoices").open = false;
          if (provider === "speech-cpp" && state.voicePreviewIssue) {
            const next = document.getElementById(state.voicePreviewIssue.target) || $("#irodoriVoiceSelect");
            jumpToSettingsTarget(next, $("#speechCppModelSelect"));
          }
        } catch (error) { syncUi(); setStatus($("#ttsStatus"), error.message, true); }
      });
    }
    for (const id of ["standardRoute","liveRoute"]) {
      $("#" + id).addEventListener("click", () => {
        const select = $("#speechInputProviderSelect");
        const next = id === "liveRoute" ? "realtime" : state.standardSpeechInputProvider || "browser";
        if ((id === "liveRoute") === (state.speechInputProvider === "realtime")) return;
        select.value = next;
        select.dispatchEvent(new Event("change", {bubbles:true}));
      });
    }
    $("#speechInputProviderSelect").addEventListener("change", async () => {
      stopMicTest();
      $("#standardRoute").disabled = $("#liveRoute").disabled = true;
      syncSpeechEnhancementUi();
      $("#sherpaOnnxSettings").hidden = $("#speechInputProviderSelect").value !== "sherpa-onnx";
      $("#streamingSpeechSettings").hidden = $("#speechInputProviderSelect").value !== "streaming-local";
      $("#voiceActivationSettings").hidden = !["streaming-local", "sherpa-onnx"].includes($("#speechInputProviderSelect").value);
      try {
        if ($("#speechInputProviderSelect").value !== "streaming-local" && streamingSpeechSessionId) {
          await stopStreamingSpeechInput({ cancel: true });
        }
        if ($("#speechInputProviderSelect").value !== "realtime" && (realtimePeerConnection || realtimeStarting)) {
          await stopCodexRealtimeVoice({ quiet: true });
        }
        await saveSettings();
      } catch (error) {
        syncUi();
        setStatus($("#voiceInputStatus"), error.message, true);
      } finally { $("#standardRoute").disabled = $("#liveRoute").disabled = false; }
    });
    for (const input of [$("#speechEnhancementToggle"), $("#inworldSavaToggle")]) input.addEventListener("change", async () => {
      try {
        if (streamingSpeechSessionId) await stopStreamingSpeechInput({ cancel: true });
        await saveSettings();
      } catch (error) { setStatus($("#voiceInputStatus"), error.message, true); }
    });
    $("#speechEnhancementDownloadButton").addEventListener("click", async () => {
      try {
        syncSpeechEnhancementUi({ ...(state.speechEnhancement || {}), downloading: true });
        state.speechEnhancement = await api.downloadSpeechEnhancement();
      } catch (error) {
        state.speechEnhancement = { ...state.speechEnhancement, downloading: false, progress: null };
        setStatus($("#voiceInputStatus"), error.message, true);
      }
      finally { syncSpeechEnhancementUi(); }
    });
    $("#speechEnhancementRemoveButton").addEventListener("click", async () => {
      if (!window.confirm(localized("RE-USEのノイズ低減モデルを削除しますか？", "Delete the RE-USE noise reduction model?"))) return;
      try { state.speechEnhancement = await api.removeSpeechEnhancement(); }
      catch (error) { setStatus($("#voiceInputStatus"), error.message, true); }
      finally { syncSpeechEnhancementUi(); }
    });
    $("#modelDownloadProxyForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = $("#modelDownloadProxyInput");
      const button = $("#saveModelDownloadProxyButton");
      const status = $("#modelDownloadProxyStatus");
      if (button.disabled) return;
      button.disabled = input.disabled = true;
      try {
        const result = await api.setModelDownloadProxy(input.value);
        if (result.error) {
          setStatus(status, result.error, true);
          return;
        }
        state.modelDownloadProxy = input.defaultValue = input.value = result.proxy;
        setStatus(status, result.proxy
          ? localized("指定したプロキシを使います。", "The specified proxy will be used.")
          : localized("システムのプロキシ設定を使います。", "System proxy settings will be used."));
      } catch {
        setStatus(status, localized("プロキシ設定を保存できませんでした。", "Could not save the proxy settings."), true);
      } finally {
        button.disabled = input.disabled = false;
        if (status.classList.contains("is-error")) input.focus();
      }
    });
    $("#modelDownloadProxyInput").addEventListener("input", () => setStatus($("#modelDownloadProxyStatus"), ""));
    $("#sherpaModelSelect").addEventListener("change", () => {
      saveSettings().catch((error) => setStatus($("#voiceInputStatus"), error.message, true));
    });
    $("#streamingSpeechModelSelect").addEventListener("change", async () => {
      try {
        await saveSettings();
        syncStreamingSpeechModelUi(state.streamingSpeechModel);
        syncSpeechEnhancementUi();
      } catch (error) {
        setStatus($("#voiceInputStatus"), error.message, true);
      }
    });
    ["#voiceActivationModeSelect", "#vadSensitivitySelect", "#voiceAutoSendToggle", "#voiceAutoSendCountdownToggle", "#voiceAutoSendDelaySelect"].forEach((selector) => $(selector).addEventListener("change", () => {
      saveSettings().catch((error) => setStatus($("#voiceInputStatus"), error.message, true));
    }));
    ["#realtimeAutoStartOnTextToggle", "#realtimeAutoStartOnPetToggle"].forEach((selector) => $(selector).addEventListener("change", () => {
      saveSettings().catch((error) => setStatus($("#realtimeVoiceStatus"), error.message, true));
    }));
    $("#sherpaModelDownloadButton").addEventListener("click", async () => {
      try {
        syncSherpaModelUi({ ...(state.sherpaModel || {}), downloading: true, progress: { phase: "downloading", receivedBytes: 0, totalBytes: state.sherpaModel?.downloadBytes || 116204861 } });
        state.sherpaModel = await api.downloadSherpaModel($("#sherpaModelSelect").value);
        syncSherpaModelUi(state.sherpaModel);
      } catch (error) {
        syncSherpaModelUi(state.sherpaModel);
        setStatus($("#ttsStatus"), error.message, true);
      }
    });
    $("#sherpaModelRemoveButton").addEventListener("click", async () => {
      const label = state.sherpaModel?.label || localized("ダウンロード済みのsherpa-onnx音声モデル", "the downloaded sherpa-onnx speech model");
      if (!window.confirm(localized(`${label}を削除しますか？`, `Delete ${label}?`))) return;
      state.sherpaModel = await api.removeSherpaModel($("#sherpaModelSelect").value);
      syncSherpaModelUi(state.sherpaModel);
    });
    $("#streamingSpeechModelDownloadButton").addEventListener("click", async () => {
      try {
        const modelId = $("#streamingSpeechModelSelect").value;
        syncStreamingSpeechModelUi({ ...(state.streamingSpeechModel || {}), downloading: true, downloadingModelId: modelId, progress: { modelId, phase: "downloading", receivedBytes: 0, totalBytes: state.streamingSpeechModel?.models?.find((item) => item.modelId === modelId)?.downloadBytes || 1 } });
        state.streamingSpeechModel = await api.downloadStreamingSpeechModel(modelId);
        syncStreamingSpeechModelUi(state.streamingSpeechModel);
        syncSpeechEnhancementUi();
      } catch (error) {
        syncStreamingSpeechModelUi(state.streamingSpeechModel);
        syncSpeechEnhancementUi();
        setStatus($("#voiceInputStatus"), error.message, true);
      }
    });
    $("#streamingSpeechModelRemoveButton").addEventListener("click", async () => {
      const modelId = $("#streamingSpeechModelSelect").value;
      const selected = state.streamingSpeechModel?.models?.find((item) => item.modelId === modelId);
      const label = (state.language === "en" ? selected?.labelEn : selected?.label) || localized("ダウンロード済みモデル", "the downloaded model");
      if (!window.confirm(localized(`${label}を削除しますか？`, `Delete ${label}?`))) return;
      try {
        state.streamingSpeechModel = await api.removeStreamingSpeechModel(modelId);
        syncStreamingSpeechModelUi(state.streamingSpeechModel);
        syncSpeechEnhancementUi();
      } catch (error) {
        setStatus($("#voiceInputStatus"), error.message, true);
      }
    });
    ["#speechCppRuntimeSelect", "#speechCppPddDecoderSelect", "#speechCppStepsInput", "#styleBertVits2UrlInput", "#styleBertVits2ModelIdInput", "#styleBertVits2SpeedInput", "#sbv2ModelSelect", "#sbv2StyleSelect", "#sbv2StyleWeightInput", "#sbv2SpeedInput", "#sbv2DeviceSelect", "#supertonicVoiceSelect", "#supertonicSpeedInput", "#supertonicStepsInput", "#chibiVoiceSelect", "#chibiSpeedInput", "#irodoriSpeedInput", "#irodoriSeedInput", "#irodoriCaptionInput", "#irodoriAutoEmotionToggle", "#irodoriEmotionStrengthSelect", "#englishPronunciationDictionaryInput"]
      .forEach((selector) => $(selector).addEventListener("change", () => {
        if (selector === "#irodoriAutoEmotionToggle" || selector === "#speechCppRuntimeSelect") syncIrodoriUi();
        saveSettings().catch((error) => setStatus($("#ttsStatus"), error.message, true));
      }));
    for (const [id, preview] of [["ttsTestButton", true], ["chibiVoicePreview", "chibi-tts"], ["referenceVoicePreview", "reference"]]) {
      $("#" + id).addEventListener("click", async () => {
        try {
          await previewVoice(localized("こんにちは。今日は何をしようか？", "Hi! What shall we do today?"), preview, $("#" + id));
        } catch (error) {
          resetPreviewButton();
          setStatus($("#ttsStatus"), error.message, true);
        }
      });
    }
    $("#mouseFollowToggle").addEventListener("change", () => {
      saveSettings().catch((error) => setStatus($("#pointerSettingsStatus"), error.message, true));
    });
    for (const [selectors, status] of [
      ["#codexChatModelInput, #codexChatReasoningEffortSelect", "#chatModelStatus"],
      ["#codexWorkModelInput, #codexWorkReasoningEffortSelect, #codexWorkNetworkAccessToggle", "#workModelStatus"],
    ]) {
      $$(selectors).forEach((field) => field.addEventListener("change", () => {
        saveSettings().catch((error) => setStatus($(status), error.message, true));
      }));
    }
    $("#displaySelect").addEventListener("change", saveSettings);
    motionFields.forEach((key) => $(`#${key}Input`).addEventListener("input", () => {
      syncMotionReadouts();
      previewCharacterMotion();
      setStatus($("#characterDisplayStatus"), localized("プレビュー中。保存すると次回も反映されます。", "Previewing. Save to keep these settings."));
    }));
    async function saveDecisionKey(clear = false) {
      jevBusy = true; syncJevUi();
      try {
        state = await api.setDecisionApiKey(clear ? "" : $("#apiKeyInput").value);
        $("#apiKeyInput").value = "";
        syncUi();
        setStatus($("#jevStatus"), clear ? localized("Decisions APIキーを削除しました。", "Decisions API key cleared.") : localized("Decisions APIキーを保存しました。", "Decisions API key saved."));
      } catch (error) { setStatus($("#jevStatus"), error.message, true); }
      finally { jevBusy = false; syncJevUi(); }
    }
    $("#apiKeyInput").addEventListener("input", syncJevUi);
    $("#saveApiKeyButton").addEventListener("click", () => saveDecisionKey());
    $("#clearApiKeyButton").addEventListener("click", () => saveDecisionKey(true));
    $("#codexLiveLoginButton").addEventListener("click", async () => {
      try {
        $("#codexLiveLoginButton").disabled = true;
        await api.startLiveLogin();
        $("#codexLiveAccountState").textContent = localized("ブラウザでログインしてください。", "Complete sign-in in your browser.");
        for (let attempt = 0; attempt < 150; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 2000));
          if (await refreshLiveAccount()) { await refreshCodexAccount(); return; }
        }
      } catch (error) { $("#codexLiveAccountState").textContent = error.message; }
      finally { $("#codexLiveLoginButton").disabled = Boolean(liveAccount?.signedIn); }
    });
    for (const button of $$("[data-jev-preview]")) button.addEventListener("click", async () => {
      try {
        await api.previewJevPerformance(button.dataset.jevPreview);
        setStatus($("#characterPerformanceStatus"), localized("例文を選択したサービスで判定しています（音声なし）。", "Classifying a sample with the selected service (no audio)."));
      } catch {
        setStatus($("#characterPerformanceStatus"), localized("選択中のキャラの表現拡張と、判断サービスのAPIキーを確認してください。", "Check performance settings for the active character and the decision service API key."), true);
      }
    });
    for (const [selectors, status] of [
      ["#decisionProviderSelect, #jevEnabledToggle", "#jevStatus"],
      ["#jevMediaEnabledToggle, #jevExpressionEnabledToggle, #thinkingFillerEnabledToggle", "#decisionFeaturesStatus"],
      ["#jevNikePerformanceEnabledToggle, #jevKohakuPerformanceEnabledToggle", "#characterPerformanceStatus"],
      ["#jevAddressModeSelect", "#handsFreeAddressStatus"],
    ]) {
      $$(selectors).forEach((field) => field.addEventListener("change", () => saveJevConfig(undefined, $(status))));
    }
    $("#jevApiKeyInput").addEventListener("input", () => {
      setStatus($("#jevStatus"), "");
      syncJevUi();
    });
    $("#saveJevApiKeyButton").addEventListener("click", () => saveJevConfig("save"));
    $("#clearJevApiKeyButton").addEventListener("click", () => saveJevConfig("clear"));
    $("#testJevConnectionButton").addEventListener("click", testJevConnection);
    $("#testBackendButton").addEventListener("click", async () => {
      const backend = "codex";
      try {
        await saveSettings();
        setStatus($("#connectionStatus"), "接続を確認しています…");
        const result = await api.testBackend(backend);
        setStatus($("#connectionStatus"), result.message);
        if (backend === "codex") {
          refreshCodexAccount();
          refreshCodexModels();
          refreshRealtimeVoices();
        }
      } catch (error) {
        setStatus($("#connectionStatus"), error.message, true);
      }
    });
    $("#codexLoginButton").addEventListener("click", async () => {
      try {
        if ($("#codexLoginButton").dataset.action === "logout") {
          if (!window.confirm(localized(
            "Codexからログアウトします。Codex CLI全体のログインも解除されます。続けますか？",
            "Sign out of Codex? This also signs the entire Codex CLI out. Continue?",
          ))) return;
          $("#codexLoginButton").disabled = true;
          setStatus($("#connectionStatus"), "Codexからログアウトしています…");
          ++loginPollEpoch;
          await api.logoutCodex();
          await refreshCodexAccount();
          await refreshLiveAccount();
          setStatus($("#connectionStatus"), localized("接続を解除しました。", "Disconnected."));
          return;
        }
        setStatus($("#connectionStatus"), "Codexのログインページを開いています…");
        await api.startCodexLogin();
        setStatus($("#connectionStatus"), "ブラウザでログインを完了してください。この画面で自動確認します。");
        waitForCodexLogin();
      } catch (error) {
        $("#codexLoginButton").disabled = false;
        setStatus($("#connectionStatus"), error.message, true);
      }
    });
    $("#onboardingLoginButton").addEventListener("click", async () => {
      if (codexAccount?.signedIn || onboardingLoginStarting) return;
      if (onboardingLoginPending) {
        ++loginPollEpoch;
        onboardingLoginPending = false;
        await refreshCodexAccount();
        return;
      }
      if (accountCheckError) { await refreshCodexAccount(); return; }
      onboardingLoginStarting = true;
      $("#onboardingLoginButton").disabled = true;
      try {
        if (!state.codexAvailable) {
          $("#onboardingAccountState").textContent = localized("Codexを再確認しています…", "Checking for Codex again…");
          state = await api.detectCodex();
          syncUi();
          if (!state.codexAvailable || await refreshCodexAccount()) return;
        }
        await api.startCodexLogin();
      } catch (error) {
        $("#onboardingError").textContent = error.message;
        return;
      } finally {
        onboardingLoginStarting = false;
        syncOnboardingReadiness();
      }
      $("#onboardingError").textContent = "";
      onboardingLoginPending = true;
      syncOnboardingReadiness();
      const polling = waitForCodexLogin();
      const epoch = loginPollEpoch;
      try {
        await polling;
      } finally {
        if (epoch === loginPollEpoch) {
          onboardingLoginPending = false;
          syncOnboardingReadiness();
        }
      }
    });
    $("#onboardingInstallDesktopButton").addEventListener("click", () => api.openExternalUrl(CODEX_WINDOWS_APP_URL));
    $("#onboardingOpenCliGuideButton").addEventListener("click", () => api.openExternalUrl(CODEX_CLI_GUIDE_URL));
    $("#onboardingCopyCliButton").addEventListener("click", async () => {
      await navigator.clipboard.writeText(CODEX_CLI_INSTALL_COMMAND);
      const button = $("#onboardingCopyCliButton");
      button.textContent = localized("コピーしました", "Copied");
      setTimeout(() => { button.textContent = localized("コマンドをコピー", "Copy command"); }, 1800);
    });
    const firstMessage = $("#onboardingMessage");
    firstMessage.addEventListener("input", () => {
      const hasMessage = Boolean(firstMessage.value.trim());
      $("#onboardingSendButton").disabled = !hasMessage;
      $("#onboardingChatForm [role='group']").hidden = hasMessage;
    });
    firstMessage.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 || event.shiftKey) return;
      event.preventDefault();
      if (!event.repeat) firstMessage.form.requestSubmit();
    });
    $("#onboardingChatForm").addEventListener("submit", (event) => {
      event.preventDefault();
      const text = firstMessage.value.trim();
      if (text) void finishOnboarding("chat", text);
    });
    $$("[data-conversation-starter]").forEach((button) => button.addEventListener("click", () => {
      void finishOnboarding("chat", button.textContent.trim());
    }));
    window.speechSynthesis?.addEventListener("voiceschanged", syncMissingVoiceNotice);
    async function downloadVad() {
      if (vadDownloadPending) return;
      vadDownloadPending = true;
      vadDownloadError = "";
      syncMissingVoiceNotice();
      try {
        await api.downloadSileroVad();
        state = await api.getState();
      } catch (error) {
        vadDownloadError = error.message;
      } finally {
        vadDownloadPending = false;
        syncMissingVoiceNotice();
      }
    }
    $("#firstMic").addEventListener("click", toggleFirstMic);
    $("#firstVoice").addEventListener("toggle", event => {
      if (!event.currentTarget.open) stopFirstVoice();
      syncFirstVoice();
    });
    $("#firstPreview").addEventListener("click", async event => {
      const button = event.currentTarget;
      try {
        await previewVoice(localized("こんにちは。今日は何をしようか？", "Hi! What shall we do today?"),
          button.dataset.system === "true" ? "system" : true, button);
      } catch (error) {
        resetPreviewButton();
        setStatus($("#firstPreviewStatus"), friendlyTtsErrorMessage(error), true);
      }
    });
    $("#firstUseWindows").addEventListener("click", () => $("#useSystemVoice").click());
    $("#firstMicSettings").addEventListener("click", () => visitSetupSetting("#recognitionDetails"));
    $("#onboardingDownloadVad").addEventListener("click", downloadVad);
    $("#settingsDownloadVad").addEventListener("click", downloadVad);
    api.onMaaiVapProgress(progress => {
      if (!progress?.totalBytes) return;
      $("#maaiVapStatus").textContent = localized("取得中", "Downloading") + " " +
        Math.floor(100 * progress.receivedBytes / progress.totalBytes) + "%";
    });
    async function changeVap(action) {
      if (vapPending) return;
      vapPending = true;
      syncVap();
      $("#maaiVapStatus").textContent = localized("準備中…", "Preparing…");
      let error;
      try { state = await api.setMaaiVap(action); }
      catch (cause) { error = cause; }
      finally {
        vapPending = false;
        syncMissingVoiceNotice();
        if (error) $("#maaiVapStatus").textContent = error.message;
      }
    }
    $("#maaiVapSelect").addEventListener("change", event => changeVap(event.target.value === "on" ? "enable" : "disable"));
    $("#maaiVapRemove").addEventListener("click", () => changeVap("remove"));
    $("#skipVoiceSetup").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        state = await api.skipVoiceSetup();
        syncMissingVoiceNotice();
        const focus = $("#onboarding").hidden ? $("#chatInput") : $("#onboardingChatForm").hidden
          ? $("#onboardingNextButton") : $("#onboardingMessage");
        focus.focus({ preventScroll: true });
      } catch (error) {
        setStatus($("#onboarding").hidden ? $("#chatStatus") : $("#onboardingError"), error.message, true);
      } finally {
        button.disabled = false;
      }
    });
    $("#openMissingVoiceSetting").addEventListener("click", () => {
      const target = state?.ttsSetupIssue && document.getElementById(state.ttsSetupIssue.target);
      if (!target) return;
      if (!$("#onboarding").hidden) {
        onboardingInSettings = true;
        syncOnboarding();
      }
      jumpToSettingsTarget(target, $("#ttsProviderSelect"));
    });
    $("#useSystemVoice").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      $("#firstUseWindows").disabled = true;
      try {
        state = await api.useSystemVoice({ characterId: state.characterId, provider: state.ttsProvider });
        syncUi();
        const input = $("#onboarding").hidden ? $("#chatInput") : $("#onboardingMessage");
        if (input.getClientRects().length) input.focus();
      } catch (error) {
        setStatus($("#onboarding").hidden ? $("#missingVoiceReason") : $("#firstPreviewStatus"), error.message, true);
      } finally {
        button.disabled = false;
        syncFirstVoice();
      }
    });
    const visitSetupSetting = (target) => {
      onboardingInSettings = true;
      syncOnboarding();
      jumpToSettingsTarget($(target));
    };
    $("#onboardingOpenConnectionButton").addEventListener("click", () => visitSetupSetting("#chatWorkSignInCard"));
    $("#resumeOnboardingButton").addEventListener("click", () => {
      onboardingInSettings = false;
      syncOnboarding();
    });
    $("#onboardingCustomizeButton").addEventListener("click", () => setOnboardingStep(onboardingStep + 1));
    $("#onboardingBackButton").addEventListener("click", () => setOnboardingStep(onboardingStep - 1));
    $("#onboardingNextButton").addEventListener("click", async () => {
      if (onboardingStep < 2) await finishOnboarding();
      else await startOnboardingFirstWork();
    });
    $("#onboardingSkipButton").addEventListener("click", () => finishOnboarding("connection"));
    $("#onboardingFinishWithoutMissionButton").addEventListener("click", () => finishOnboarding());
    $("#onboardingOpenGeneratorButton").addEventListener("click", () => visitSetupSetting("#avatarGeneratorCard"));
    $("#onboardingFirstWorkGoal").addEventListener("input", syncOnboardingStepAvailability);
    $$("input[name='onboardingDelivery']").forEach((input) => input.addEventListener("change", () => {
      syncOnboardingDelivery();
    }));
    $$('[data-onboarding-goal]').forEach((button) => button.addEventListener("click", () => {
      $("#onboardingFirstWorkGoal").value = localized(button.dataset.onboardingGoal, {
        "新しいアプリのアイデアを形にしたい": "Turn a new app idea into something concrete",
        "今週やることを整理して進めたい": "Organize and make progress on this week's work",
        "学びたいテーマの計画を立てたい": "Plan how to learn a topic",
      }[button.dataset.onboardingGoal]);
      syncOnboardingStepAvailability();
      $("#onboardingFirstWorkGoal").focus();
    }));
    $("#reopenOnboardingButton").addEventListener("click", async () => {
      state = await api.completeOnboarding(false);
      onboardingInSettings = false;
      sessionStorage.removeItem(setupReturnStepKey);
      onboardingStep = 0;
      syncOnboarding();
    });
    $("#refreshDiagnosticsButton").addEventListener("click", refreshSupportDiagnostics);
    $("#copyDiagnosticsButton").addEventListener("click", async () => {
      const button = $("#copyDiagnosticsButton");
      button.disabled = true;
      try {
        await api.copyDiagnostics();
        setStatus($("#supportStatus"), localized("診断情報をクリップボードへコピーしました。", "Diagnostics copied to the clipboard."));
      } catch (error) {
        setStatus($("#supportStatus"), error.message, true);
      } finally {
        button.disabled = false;
      }
    });
    $("#exportSupportBundleButton").addEventListener("click", async () => {
      const button = $("#exportSupportBundleButton");
      button.disabled = true;
      setStatus($("#supportStatus"), localized("診断ZIPを準備しています…", "Preparing diagnostics ZIP…"));
      try {
        const result = await api.exportSupportBundle();
        setStatus($("#supportStatus"), result.canceled
          ? localized("保存をキャンセルしました。", "Save canceled.")
          : localized(`${result.fileName} を保存しました。`, `Saved ${result.fileName}.`));
      } catch (error) {
        setStatus($("#supportStatus"), error.message, true);
      } finally {
        button.disabled = false;
      }
    });
    $("#openLogsButton").addEventListener("click", async () => {
      try {
        await api.openLogs();
        setStatus($("#supportStatus"), localized("ログフォルダーを開きました。", "Opened the log folder."));
      } catch (error) {
        setStatus($("#supportStatus"), error.message, true);
      }
    });
    $("#showMascotButton").addEventListener("click", () => api.controlMascotWindow("show"));
    $("#hideMascotButton").addEventListener("click", () => api.controlMascotWindow("hide"));
    $("#sizeDownButton").addEventListener("click", () => api.controlMascotWindow("sizeDown"));
    $("#sizeUpButton").addEventListener("click", () => api.controlMascotWindow("sizeUp"));
    $("#resetPositionButton").addEventListener("click", () => api.controlMascotWindow("resetPosition"));
    $("#onboarding").addEventListener("keydown", (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        event.preventDefault();
        finishOnboarding();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = $$("#onboarding button:not(:disabled), #onboarding input:not(:disabled), #onboarding textarea:not(:disabled), #onboarding [tabindex='0']").filter((item) => item.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
    window.addEventListener("pagehide", () => {
      const page = $("[data-page-panel].is-active")?.dataset.pagePanel;
      if (page) sessionStorage.setItem("charadock.pageScroll." + page, String($(".main-panel").scrollTop));
    });
    document.addEventListener("visibilitychange", async () => {
      if (!document.hidden) {
        state = await api.getState();
        syncUi();
      }
    });
  }

  async function init() {
    if (!api) throw new Error("Electron bridge is unavailable");
    state = await api.getState();
    const follow=window.mountFollowUps({
      button:$("#followOpen"),call:body=>api.follow(body),english:()=>document.documentElement.lang==="en",
      compose:value=>{
        showPage("chat");
        const input=$("#chatInput");
        input.value+=value;input.dispatchEvent(new Event("input"));input.focus();
      }
    });
    api.onFollow(follow.refresh);
    follow.refresh();
    api.onNavigateSettings?.(({ page, openFollow } = {}) => {showPage(page);if(openFollow)follow.open()});
    api.onSherpaModelProgress((model) => {
      state.sherpaModel = model;
      syncSherpaModelUi(model);
      if (firstMicPreparing) syncFirstVoice();
    });
    api.onSpeechEnhancementProgress((model) => {
      state.speechEnhancement = model;
      syncSpeechEnhancementUi(model);
    });
    api.onStreamingSpeechModelProgress((model) => {
      state.streamingSpeechModel = model;
      syncStreamingSpeechModelUi(model);
      if (firstMicPreparing) syncFirstVoice();
    });
    api.onTtsModelProgress((model) => {
      const mapping = nativeSampleKeys[model?.provider] ? ["speechCpp", "speechCpp"] : {
        "supertonic-3": ["supertonic", "supertonic"],
      }[model?.provider];
      if (!mapping) return;
      state[mapping[0]] ||= {};
      const sampleKey = nativeSampleKeys[model?.provider] || "sampleModel";
      state[mapping[0]][sampleKey] = model;
      if (mapping[1] === "speechCpp") {
        if (model.provider === selectedSpeechCppProvider()) { state.speechCpp.sampleModel = model; syncTtsSampleModelUi("speechCpp", model); }
      } else {
        syncTtsSampleModelUi(mapping[1], model);
      }
    });
    api.onSbv2Progress((progress) => {
      state.sbv2 ||= {};
      state.sbv2.runtimeProgress = progress;
      syncSbv2Ui(state.sbv2);
    });
    bindEvents();
    syncUi();
    if (state?.atomEcho?.enabled) queueMicrotask(() => refreshAtomEchoPorts());
    if (state?.rlcd42?.enabled) queueMicrotask(() => refreshRlcd42Ports());
    const page = sessionStorage.getItem("charadock.activePage") || "chat";
    if (!showPage(page)) showPage("chat");
    refreshCodexAccount();
    refreshLiveAccount();
    if (page !== "connection" && page !== "work") refreshCodexModels();
    refreshRealtimeVoices();
  }

  init().catch((error) => {
    setStatus($("#chatStatus"), `起動エラー: ${error.message}`, true);
    $("#connectionPill").classList.add("is-error");
    $("#connectionLabel").textContent = "起動エラー";
  });
})();
