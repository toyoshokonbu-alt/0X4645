// ============================================================
// 0x4645 — Core Engine (Student + Admin/Projector)
// ============================================================
(function () {
  "use strict";

  const MODE_LOCK = window.APP_MODE_LOCK || "BOTH"; // "STUDENT" | "ADMIN" | "BOTH"
  const CFG = window.GAME_CONFIG;
  const MISSIONS = window.MISSIONS;

  // ---------- Audio Synthesizer (Web Audio API) ----------
  const Sound = {
    ctx: null,
    muted: false,
    ensure() {
      if (this.muted) return null;
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    },
    tone(freq, dur, type = "sine", vol = 0.08, delay = 0) {
      const ctx = this.ensure();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur);
    },
    correct() {
      this.tone(587.33, 0.11, "triangle", 0.09, 0);
      this.tone(880, 0.18, "triangle", 0.09, 0.09);
    },
    wrong() {
      this.tone(196, 0.2, "sawtooth", 0.07, 0);
      this.tone(146.83, 0.3, "sawtooth", 0.07, 0.15);
    },
    unlock() {
      this.tone(440, 0.12, "triangle", 0.09, 0);
      this.tone(554.37, 0.12, "triangle", 0.09, 0.1);
      this.tone(659.25, 0.24, "triangle", 0.1, 0.2);
    },
    missionClear() {
      [440, 554.37, 659.25, 880].forEach((f, i) => {
        this.tone(f, 0.26, "triangle", 0.1, i * 0.11);
      });
    }
  };

  const ROOT_PATH = "fe0x4645_rooms/";
  const ADMIN_ROOM_KEY = "fe0x4645_admin_room";

  // ---------- Safe Storage & Sync Engine (Firebase + Local Demo Fallback) ----------
  const Sync = {
    isFirebase: false,
    db: null,
    roomId: "FE2026",
    listeners: [],
    roomData: { settings: { groupCount: CFG.DEFAULT_GROUP_COUNT || 8, startedAt: null }, teams: {} },
    serverOffset: 0,

    // サーバー時刻に合わせた現在時刻（端末ごとの時計のズレを補正）
    now() {
      return Date.now() + (this.serverOffset || 0);
    },
    bc: null,
    fbRef: null,

    init() {
      const fc = window.FIREBASE_CONFIG || {};
      if (fc.apiKey && fc.databaseURL && typeof window.firebase !== "undefined") {
        try {
          if (!window.firebase.apps.length) {
            window.firebase.initializeApp(fc);
          }
          this.db = window.firebase.database();
          this.isFirebase = true;
          this.db.ref(".info/serverTimeOffset").on("value", (snap) => {
            this.serverOffset = Number(snap.val()) || 0;
          });
        } catch (e) {
          this.isFirebase = false;
        }
      }
      if (!this.isFirebase) {
        try {
          if (typeof BroadcastChannel !== "undefined") {
            this.bc = new BroadcastChannel("vivant_fusion_demo_sync");
            this.bc.onmessage = (ev) => {
              if (ev.data && ev.data.roomId === this.roomId) {
                this.loadLocal();
                this.emit();
              }
            };
          }
        } catch (e) {}
        try {
          window.addEventListener("storage", (ev) => {
            if (ev.key === this.storageKey()) {
              this.loadLocal();
              this.emit();
            }
          });
        } catch (e) {}
      }
    },

    storageKey() {
      return "vivant_fusion_room_" + this.roomId;
    },

    normalizeRoom(raw) {
      const base = raw && typeof raw === "object" ? raw : {};
      const gc = Number(base.settings && base.settings.groupCount) || CFG.DEFAULT_GROUP_COUNT || 8;
      const st = Number(base.settings && base.settings.startedAt) || null;
      return {
        settings: { groupCount: Math.max(2, Math.min(20, gc)), startedAt: st },
        teams: base.teams && typeof base.teams === "object" ? base.teams : {}
      };
    },

    loadLocal() {
      try {
        const raw = window.localStorage.getItem(this.storageKey());
        this.roomData = this.normalizeRoom(raw ? JSON.parse(raw) : null);
      } catch (e) {
        this.roomData = this.normalizeRoom(this.roomData);
      }
    },

    saveLocal() {
      try {
        window.localStorage.setItem(this.storageKey(), JSON.stringify(this.roomData));
      } catch (e) {}
      try {
        if (this.bc) this.bc.postMessage({ roomId: this.roomId, ts: Date.now() });
      } catch (e) {}
    },

    setRoom(roomId) {
      const clean = (roomId || "FE2026").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "") || "FE2026";
      if (this.fbRef) {
        this.fbRef.off();
        this.fbRef = null;
      }
      this.roomId = clean;
      this.roomData = this.normalizeRoom(null);
      if (this.isFirebase && this.db) {
        this.fbRef = this.db.ref(ROOT_PATH + this.roomId);
        this.fbRef.on("value", (snap) => {
          this.roomData = this.normalizeRoom(snap.val());
          this.emit();
        });
      } else {
        this.loadLocal();
        this.emit();
      }
    },

    subscribe(fn) {
      this.listeners.push(fn);
    },

    emit() {
      this.listeners.forEach((fn) => fn(this.roomData));
    },

    getTeams() {
      return (this.roomData && this.roomData.teams) || {};
    },

    getGroupCount() {
      return (this.roomData && this.roomData.settings && this.roomData.settings.groupCount) || CFG.DEFAULT_GROUP_COUNT || 8;
    },

    setGroupCount(count) {
      const n = Math.max(2, Math.min(20, Number(count) || 8));
      if (this.isFirebase && this.db) {
        this.db.ref(ROOT_PATH + this.roomId + "/settings/groupCount").set(n);
      } else {
        this.loadLocal();
        this.roomData.settings.groupCount = n;
        this.saveLocal();
        this.emit();
      }
    },

    getStartedAt() {
      return (this.roomData && this.roomData.settings && this.roomData.settings.startedAt) || null;
    },

    // val: "server"=今すぐ開始 / null=開始前に戻す
    setStartedAt(val) {
      if (this.isFirebase && this.db) {
        const ref = this.db.ref(ROOT_PATH + this.roomId + "/settings/startedAt");
        if (val === "server") ref.set(window.firebase.database.ServerValue.TIMESTAMP);
        else ref.remove();
      } else {
        this.loadLocal();
        this.roomData.settings.startedAt = val === "server" ? Date.now() : null;
        this.saveLocal();
        this.emit();
      }
    },

    mutateTeam(teamKey, updater) {
      if (this.isFirebase && this.db) {
        const ref = this.db.ref(ROOT_PATH + this.roomId + "/teams/" + teamKey);
        ref.transaction((current) => {
          return updater(current ? JSON.parse(JSON.stringify(current)) : null);
        });
      } else {
        this.loadLocal();
        const current = this.roomData.teams[teamKey] ? JSON.parse(JSON.stringify(this.roomData.teams[teamKey])) : null;
        const next = updater(current);
        if (next === null) {
          delete this.roomData.teams[teamKey];
        } else {
          this.roomData.teams[teamKey] = next;
        }
        this.saveLocal();
        this.emit();
      }
    },

    deleteTeam(teamKey) {
      this.mutateTeam(teamKey, () => null);
    },

    // ---- 接続状態（プレゼンス） ----
    presence: null,

    memberRef(teamKey, memberKey) {
      return this.db.ref(ROOT_PATH + this.roomId + "/teams/" + teamKey + "/members/" + memberKey);
    },

    // 自分のメンバー情報が「まだ存在する場合だけ」更新する（退出させられた後に復活させない）
    touchMember(teamKey, memberKey, online) {
      if (this.isFirebase && this.db) {
        this.memberRef(teamKey, memberKey).transaction((cur) => {
          if (!cur || !cur.name) return; // undefined = 中止
          cur.online = online;
          cur.lastSeen = Date.now();
          return cur;
        });
      } else {
        this.loadLocal();
        const t = this.roomData.teams[teamKey];
        const m = t && t.members && t.members[memberKey];
        if (m && m.name) {
          m.online = online;
          m.lastSeen = Date.now();
          this.saveLocal();
        }
      }
    },

    presenceStart(teamKey, memberKey) {
      this.presenceStop();
      const pres = { teamKey, memberKey, timer: null, connRef: null };
      this.presence = pres;
      if (this.isFirebase && this.db) {
        pres.connRef = this.db.ref(".info/connected");
        pres.connRef.on("value", (snap) => {
          if (snap.val() === true && this.presence === pres) {
            // 回線が切れたらサーバー側で自動的に「切断」にする
            this.memberRef(teamKey, memberKey).onDisconnect().update({ online: false });
            this.touchMember(teamKey, memberKey, true);
          }
        });
      }
      pres.timer = setInterval(() => this.touchMember(teamKey, memberKey, true), 20000);
    },

    presenceStop(markOffline) {
      const pres = this.presence;
      if (!pres) return;
      this.presence = null;
      if (pres.timer) clearInterval(pres.timer);
      if (pres.connRef) pres.connRef.off();
      if (this.isFirebase && this.db) {
        try { this.memberRef(pres.teamKey, pres.memberKey).onDisconnect().cancel(); } catch (e) {}
      }
      if (markOffline) this.touchMember(pres.teamKey, pres.memberKey, false);
    },

    // 教員による退出：メンバー削除＋その人の「解析中」表示を消す（解読済み断片の記録は残す）
    kickMember(teamKey, memberKey, name) {
      this.mutateTeam(teamKey, (cur) => {
        if (!cur) return cur;
        if (cur.members) delete cur.members[memberKey];
        Object.values(cur.missions || {}).forEach((ms) => {
          if (!ms || !ms.claiming) return;
          Object.keys(ms.claiming).forEach((fid) => {
            if (ms.claiming[fid] && ms.claiming[fid].by === name) delete ms.claiming[fid];
          });
        });
        return cur;
      });
    },

    clearRoom() {
      if (this.isFirebase && this.db) {
        this.db.ref(ROOT_PATH + this.roomId + "/teams").remove();
        this.db.ref(ROOT_PATH + this.roomId + "/settings/startedAt").remove();
      } else {
        this.loadLocal();
        this.roomData.teams = {};
        this.roomData.settings.startedAt = null;
        this.saveLocal();
        this.emit();
      }
    }
  };

  // ---------- Helpers ----------
  function escHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeKey(name) {
    const clean = String(name || "").trim().replace(/[.#$\[\]\/]/g, "_");
    return clean || "team_1";
  }

  // 全チーム共通：教員がスタートを押した時刻からの経過
  function isStarted() {
    return Boolean(Sync.getStartedAt());
  }

  function gameElapsed(team) {
    const st = Sync.getStartedAt();
    if (!st) return 0;
    const end = team && team.completedAt ? team.completedAt : Sync.now();
    return Math.max(0, end - st);
  }

  function formatDuration(ms) {
    if (!ms || ms < 0) return "00:00";
    const totalSec = Math.floor(ms / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  }

  function ensureMissionState(team, missionId) {
    if (!team.missions) team.missions = {};
    const key = String(missionId);
    if (!team.missions[key]) {
      team.missions[key] = {
        unlockedFiles: {},
        claiming: {},
        pwAttempts: 0,
        pwLocked: false,
        pwCooldownUntil: 0,
        clearedAt: null
      };
    }
    if (!team.missions[key].unlockedFiles) team.missions[key].unlockedFiles = {};
    if (!team.missions[key].claiming) team.missions[key].claiming = {};
    return team.missions[key];
  }

  function countUnlocked(team, missionId) {
    if (!team || !team.missions || !team.missions[String(missionId)]) return 0;
    return Object.keys(team.missions[String(missionId)].unlockedFiles || {}).length;
  }

  // 名前のあるメンバーだけを数える（切断処理で残った名前なしの残骸は無視）
  function namedMembers(team) {
    return Object.entries((team && team.members) || {}).filter(([, m]) => m && m.name);
  }

  function memberStatus(m, now) {
    if (!m) return "unknown";
    if (m.online === false) return "off";
    if (m.online === true) return m.lastSeen && now - m.lastSeen > 75000 ? "idle" : "on";
    return "unknown";
  }

  // 生徒画面の再描画判定用：接続状態の更新（lastSeen 等）では描き直さない
  function teamSig(team) {
    if (!team) return "null";
    const copy = Object.assign({}, team);
    copy.members = namedMembers(team).map(([k, m]) => k + ":" + m.name).sort();
    return JSON.stringify(copy);
  }

  // 断片は「解読した本人」と「自力で閲覧権を取った人」にだけ見える
  function holderOf(entry) {
    return entry && typeof entry === "object" ? (entry.by || "") : "";
  }

  function canViewFragment(entry) {
    if (!entry || typeof entry !== "object") return false;
    if (entry.by && entry.by === State.playerName) return true;
    const v = entry.viewers || {};
    return Boolean(v[sanitizeKey(State.playerName)]);
  }

  // セッション保持（リロードしても同じチームに自動復帰）
  const SESSION_KEY = "fe0x4645_session";
  function saveSession(obj) {
    try { window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(obj)); } catch (e) {}
  }
  function loadSession() {
    try { return JSON.parse(window.sessionStorage.getItem(SESSION_KEY) || "null"); } catch (e) { return null; }
  }
  function clearSession() {
    try { window.sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
  }

  function normalizeAnswer(val) {
    return String(val || "")
      .trim()
      .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (s) => String.fromCharCode(s.charCodeAt(0) - 0xFEE0))
      .replace(/[\s,、]/g, "")
      .toUpperCase();
  }

  function fragmentBadgeClass(type) {
    switch (type) {
      case "数値トークン": return "bg-red-600/20 text-red-400 border-red-600/50";
      case "DBレコード": return "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
      case "対応ルール":
      case "SQL条件": return "bg-yellow-500/15 text-yellow-200 border-yellow-500/40";
      case "暗号仕様":
      case "層の特定": return "bg-red-600/25 text-red-200 border-red-500/60";
      case "単位・条件": return "bg-orange-500/20 text-orange-200 border-orange-500/40";
      default: return "bg-stone-700/60 text-zinc-200 border-stone-500/40";
    }
  }

  // VIVANT Emblem SVG
  const VIVANT_CREST_SVG = `
    <svg viewBox="0 0 48 48" class="w-9 h-9 shrink-0" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <polygon points="24,3 44,14 44,34 24,45 4,34 4,14" stroke="#dc2626" stroke-width="2" fill="#050505"/>
      <polygon points="24,9 38,17 38,31 24,39 10,31 10,17" stroke="rgba(255,255,255,0.22)" stroke-width="1" fill="none"/>
      <circle cx="24" cy="21" r="4.5" stroke="#ff2424" stroke-width="2.6"/>
      <path d="M24 25.5 L24 34" stroke="#ff2424" stroke-width="2.8" stroke-linecap="square"/>
      <circle cx="24" cy="21" r="1.5" fill="#ffffff"/>
    </svg>
  `;

  // ---------- Application State ----------
  const State = {
    view: MODE_LOCK === "ADMIN" ? "ADMIN" : "STUDENT",
    projectorMode: false,
    isProjectorWindow: false,
    lastStarted: null,
    showAnswerSheet: false,
    roomId: "FE2026",
    selectedTeamNum: 1,
    teamKey: null,
    teamName: "",
    playerName: "",
    activeFileId: null,
    activeMissionId: null,
    quizStep: 0,
    quizLockUntil: 0,
    quizFeedback: null,
    quizViewerMode: false,
    seenSelf: false,
    clearedModalMission: null,
    confirmModal: null,
    toasts: []
  };

  function showToast(msg, type = "info") {
    const id = Date.now() + Math.random();
    State.toasts.push({ id, msg, type });
    renderToasts();
    setTimeout(() => {
      State.toasts = State.toasts.filter((t) => t.id !== id);
      renderToasts();
    }, 3400);
  }

  function renderToasts() {
    const el = document.getElementById("toast-container");
    if (!el) return;
    el.innerHTML = State.toasts.map((t) => {
      const colors =
        t.type === "success" ? "bg-emerald-950/95 border-emerald-500/60 text-emerald-200" :
        t.type === "error" ? "bg-red-950/95 border-red-500/70 text-red-200" :
        t.type === "warn" ? "bg-amber-950/95 border-amber-500/60 text-red-300" :
        "bg-zinc-900/95 border-amber-500/50 text-white";
      return `<div class="toast-enter px-4 py-2.5 rounded-lg border shadow-xl text-sm font-medium ${colors}">${escHtml(t.msg)}</div>`;
    }).join("");
  }

  // ---------- Student Actions ----------
  function joinTeam(roomId, teamNum, playerName, opts) {
    const silent = Boolean(opts && opts.silent);
    const r = (roomId || "FE2026").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "") || "FE2026";
    const num = Math.max(1, Number(teamNum) || 1);
    const tn = "チーム" + num;
    const pn = (playerName || "").trim();
    if (!pn) {
      showToast("自分の名前を入力してください。", "warn");
      return;
    }
    State.roomId = r;
    State.selectedTeamNum = num;
    State.teamName = tn;
    State.teamKey = "team_" + num;
    State.playerName = pn;
    lastTeamSig = null;
    State.seenSelf = false;
    saveSession({ roomId: r, teamNum: num, playerName: pn, quizLockUntil: State.quizLockUntil || 0 });
    Sync.setRoom(r);

    const now = Date.now();
    Sync.mutateTeam(State.teamKey, (cur) => {
      const team = cur || {
        teamName: tn,
        teamNumber: num,
        members: {},
        startedAt: now,
        currentMissionIdx: 0,
        completedAt: null,
        knowledgeMistakes: 0,
        totalPasswordMistakes: 0,
        missions: {}
      };
      team.teamName = tn;
      team.teamNumber = num;
      if (!team.members) team.members = {};
      team.members[sanitizeKey(pn)] = { name: pn, lastSeen: now, online: true };
      ensureMissionState(team, MISSIONS[0].id);
      return team;
    });

    Sync.presenceStart(State.teamKey, sanitizeKey(pn));

    if (silent) {
      showToast(`「${tn}」に再接続しました。`, "info");
    } else {
      Sound.unlock();
      showToast(`「${tn}」として極秘任務に参加しました。`, "success");
    }
    renderApp();
  }

  function openFileQuiz(missionId, fileId) {
    if (!isStarted()) {
      showToast("まだ作戦開始前です。教員の合図を待とう。", "warn");
      return;
    }
    const team = Sync.getTeams()[State.teamKey];
    if (!team) return;
    const ms = ensureMissionState(team, missionId);
    const done = ms.unlockedFiles && ms.unlockedFiles[fileId];
    if (done && canViewFragment(done)) {
      showToast("この断片はすでにあなたの画面に表示されています。", "info");
      return;
    }
    State.activeMissionId = missionId;
    State.activeFileId = fileId;
    State.quizStep = 0;
    State.quizFeedback = null;
    State.quizViewerMode = Boolean(done);

    if (done) {
      // 解読済みファイルの「閲覧権取得」モード：解析中表示は付けない
      renderModal();
      return;
    }

    Sync.mutateTeam(State.teamKey, (cur) => {
      if (!cur) return cur;
      const mState = ensureMissionState(cur, missionId);
      mState.claiming[fileId] = { by: State.playerName, at: Date.now() };
      return cur;
    });
    renderModal();
  }

  function closeFileQuiz() {
    if (State.activeFileId && State.activeMissionId && State.teamKey) {
      const mId = State.activeMissionId;
      const fId = State.activeFileId;
      Sync.mutateTeam(State.teamKey, (cur) => {
        if (!cur) return cur;
        const mState = ensureMissionState(cur, mId);
        if (mState.claiming && mState.claiming[fId] && mState.claiming[fId].by === State.playerName) {
          delete mState.claiming[fId];
        }
        return cur;
      });
    }
    State.activeFileId = null;
    State.activeMissionId = null;
    State.quizStep = 0;
    State.quizFeedback = null;
    State.quizViewerMode = false;
    renderModal();
  }

  function answerQuiz(choiceIdx) {
    if (Date.now() < State.quizLockUntil) return;
    const mission = MISSIONS.find((m) => m.id === State.activeMissionId);
    if (!mission) return;
    const file = mission.files.find((f) => f.id === State.activeFileId);
    if (!file) return;
    const q = file.questions[State.quizStep];
    if (!q) return;

    if (choiceIdx === q.ans) {
      Sound.correct();
      if (State.quizStep + 1 < file.questions.length) {
        State.quizStep += 1;
        State.quizFeedback = { type: "ok", text: `認証通過！第${State.quizStep + 1}問へ進みます。` };
        renderModal();
      } else {
        const mId = mission.id;
        const fId = file.id;
        const me = State.playerName;
        const wasViewerMode = State.quizViewerMode;
        Sync.mutateTeam(State.teamKey, (cur) => {
          if (!cur) return cur;
          const mState = ensureMissionState(cur, mId);
          const existing = mState.unlockedFiles[fId];
          if (existing && typeof existing === "object" && existing.by && existing.by !== me) {
            // 先に別メンバーが解読済み → 閲覧権だけ追加
            if (!existing.viewers) existing.viewers = {};
            existing.viewers[sanitizeKey(me)] = true;
          } else if (!existing || typeof existing !== "object") {
            mState.unlockedFiles[fId] = { by: me, at: Date.now() };
          }
          if (mState.claiming && mState.claiming[fId] && mState.claiming[fId].by === me) delete mState.claiming[fId];
          return cur;
        });
        Sound.unlock();
        State.activeFileId = null;
        State.activeMissionId = null;
        State.quizStep = 0;
        State.quizFeedback = null;
        State.quizViewerMode = false;
        renderModal();
        showToast(wasViewerMode
          ? `🔓 ${file.code} の閲覧権を取得しました。`
          : `🔓 ${file.code}（${file.domain}）解読成功！断片はあなたの画面にだけ表示されます。チームに口頭で伝えよう！`, "success");
      }
    } else {
      Sound.wrong();
      State.quizLockUntil = Date.now() + CFG.KNOWLEDGE_LOCK_SECONDS * 1000;
      const sess = loadSession();
      if (sess) { sess.quizLockUntil = State.quizLockUntil; saveSession(sess); }
      State.quizFeedback = {
        type: "ng",
        text: `認証失敗！セキュリティロック発動（${CFG.KNOWLEDGE_LOCK_SECONDS}秒待機）。チームの順位タイムに＋${CFG.KNOWLEDGE_PENALTY_SECONDS}秒のペナルティ。`
      };
      Sync.mutateTeam(State.teamKey, (cur) => {
        if (!cur) return cur;
        cur.knowledgeMistakes = (cur.knowledgeMistakes || 0) + 1;
        return cur;
      });
      renderModal();
    }
  }

  function submitMasterPassword() {
    const input = document.getElementById("master-pw-input");
    if (!input) return;
    const rawVal = input.value;
    if (!rawVal.trim()) {
      showToast("マスターパスワードを入力してください。", "warn");
      return;
    }
    const team = Sync.getTeams()[State.teamKey];
    if (!team) return;
    const mission = MISSIONS[team.currentMissionIdx];
    if (!mission) return;
    const ms = ensureMissionState(team, mission.id);
    const now = Date.now();
    const tnow = Sync.now();
    if (!isStarted()) {
      showToast("まだ作戦開始前です。", "warn");
      return;
    }

    if (ms.pwLocked) {
      showToast("入力回数上限によりロック中です。司令官（教員）に解除を依頼してください。", "error");
      return;
    }
    if (ms.pwCooldownUntil && now < ms.pwCooldownUntil) {
      const rem = Math.ceil((ms.pwCooldownUntil - now) / 1000);
      showToast(`クールダウン中です（残り${rem}秒）。変換ルールと計算を再確認しよう！`, "warn");
      return;
    }

    const accepted = (mission.answers && mission.answers.length ? mission.answers : [mission.answer]).map(normalizeAnswer);
    if (accepted.includes(normalizeAnswer(rawVal))) {
      Sound.missionClear();
      input.value = "";
      Sync.mutateTeam(State.teamKey, (cur) => {
        if (!cur) return cur;
        const mState = ensureMissionState(cur, mission.id);
        mState.clearedAt = tnow;
        const nextIdx = (cur.currentMissionIdx || 0) + 1;
        cur.currentMissionIdx = nextIdx;
        if (nextIdx >= MISSIONS.length) {
          cur.completedAt = tnow;
        } else {
          ensureMissionState(cur, MISSIONS[nextIdx].id);
        }
        return cur;
      });
      State.clearedModalMission = mission;
      renderModal();
    } else {
      Sound.wrong();
      let becameLocked = false;
      Sync.mutateTeam(State.teamKey, (cur) => {
        if (!cur) return cur;
        const mState = ensureMissionState(cur, mission.id);
        mState.pwAttempts = (mState.pwAttempts || 0) + 1;
        cur.totalPasswordMistakes = (cur.totalPasswordMistakes || 0) + 1;
        if (mState.pwAttempts >= CFG.PASSWORD_MAX_ATTEMPTS) {
          mState.pwLocked = true;
          becameLocked = true;
        } else {
          mState.pwCooldownUntil = now + CFG.PASSWORD_COOLDOWN_SECONDS * 1000;
        }
        return cur;
      });
      if (becameLocked) {
        showToast("🚨 3回誤答のため完全ロックされました！教員に解除を申請してください。", "error");
      } else {
        showToast(`コード不一致！${CFG.PASSWORD_COOLDOWN_SECONDS}秒ロック。暗号仕様と計算を見直そう！`, "error");
      }
    }
  }

  // ---------- Admin Actions ----------
  function adminUnlockTeam(teamKey) {
    Sync.mutateTeam(teamKey, (cur) => {
      if (!cur) return cur;
      const mission = MISSIONS[cur.currentMissionIdx];
      if (mission) {
        const mState = ensureMissionState(cur, mission.id);
        mState.pwLocked = false;
        mState.pwAttempts = 0;
        mState.pwCooldownUntil = 0;
      }
      return cur;
    });
    Sound.unlock();
    showToast("チームのパスワードロックを解除しました。", "success");
  }

  function adminAdvanceTeam(teamKey) {
    const now = Sync.now();
    Sync.mutateTeam(teamKey, (cur) => {
      if (!cur) return cur;
      if (cur.currentMissionIdx >= MISSIONS.length) return cur;
      const mission = MISSIONS[cur.currentMissionIdx];
      if (mission) {
        const mState = ensureMissionState(cur, mission.id);
        mState.clearedAt = now;
      }
      cur.currentMissionIdx += 1;
      if (cur.currentMissionIdx >= MISSIONS.length) {
        cur.completedAt = now;
      } else {
        ensureMissionState(cur, MISSIONS[cur.currentMissionIdx].id);
      }
      return cur;
    });
    showToast("チームを次のミッションへ進めました。", "info");
  }

  function adminSpawnDemoTeams() {
    const now = Date.now();
    const demos = [
      {
        key: "team_1",
        data: {
          teamName: "チーム1",
          teamNumber: 1,
          members: { a: { name: "佐藤" }, b: { name: "鈴木" }, c: { name: "高橋" }, d: { name: "田中" } },
          startedAt: now - 16 * 60 * 1000,
          currentMissionIdx: 1,
          completedAt: null,
          knowledgeMistakes: 2,
          totalPasswordMistakes: 0,
          missions: {
            "1": { unlockedFiles: { m1_f1: 1, m1_f2: 1, m1_f3: 1, m1_f4: 1, m1_f5: 1, m1_f6: 1, m1_f7: 1, m1_f8: 1 }, pwAttempts: 0, pwLocked: false, clearedAt: now - 4 * 60 * 1000 },
            "2": { unlockedFiles: { m2_f1: 1, m2_f2: 1, m2_f5: 1, m2_f6: 1 }, claiming: { m2_f3: { by: "高橋" } }, pwAttempts: 0, pwLocked: false, clearedAt: null }
          }
        }
      },
      {
        key: "team_2",
        data: {
          teamName: "チーム2",
          teamNumber: 2,
          members: { a: { name: "伊藤" }, b: { name: "渡辺" }, c: { name: "山本" } },
          startedAt: now - 16 * 60 * 1000,
          currentMissionIdx: 0,
          completedAt: null,
          knowledgeMistakes: 4,
          totalPasswordMistakes: 3,
          missions: {
            "1": { unlockedFiles: { m1_f1: 1, m1_f2: 1, m1_f3: 1, m1_f4: 1, m1_f5: 1, m1_f6: 1, m1_f7: 1 }, pwAttempts: 3, pwLocked: true, clearedAt: null }
          }
        }
      },
      {
        key: "team_3",
        data: {
          teamName: "チーム3",
          teamNumber: 3,
          members: { a: { name: "中村" }, b: { name: "小林" }, c: { name: "加藤" }, d: { name: "吉田" } },
          startedAt: now - 24 * 60 * 1000,
          currentMissionIdx: 3,
          completedAt: now - 2 * 60 * 1000,
          knowledgeMistakes: 1,
          totalPasswordMistakes: 1,
          missions: {
            "1": { unlockedFiles: { m1_f1: 1, m1_f2: 1, m1_f3: 1, m1_f4: 1, m1_f5: 1, m1_f6: 1, m1_f7: 1, m1_f8: 1 }, pwAttempts: 0, pwLocked: false, clearedAt: now - 15 * 60 * 1000 },
            "2": { unlockedFiles: { m2_f1: 1, m2_f2: 1, m2_f3: 1, m2_f4: 1, m2_f5: 1, m2_f6: 1, m2_f7: 1, m2_f8: 1 }, pwAttempts: 1, pwLocked: false, clearedAt: now - 8 * 60 * 1000 },
            "3": { unlockedFiles: { m3_f1: 1, m3_f2: 1, m3_f3: 1, m3_f4: 1, m3_f5: 1, m3_f6: 1, m3_f7: 1, m3_f8: 1 }, pwAttempts: 0, pwLocked: false, clearedAt: now - 2 * 60 * 1000 }
          }
        }
      }
    ];
    demos.forEach((d) => Sync.mutateTeam(d.key, () => d.data));
    if (!isStarted()) Sync.setStartedAt("server");
    showToast("デモ用チーム（チーム1〜3）を追加しました！投影モードも確認できます。", "success");
  }

  function penaltyMs(team) {
    return (Number(team && team.knowledgeMistakes) || 0) * (Number(CFG.KNOWLEDGE_PENALTY_SECONDS) || 0) * 1000;
  }

  function sortTeams(teamsObj) {
    const now = Date.now();
    return Object.entries(teamsObj || {}).map(([key, t]) => {
      const mIdx = t.currentMissionIdx || 0;
      const isClear = mIdx >= MISSIONS.length;
      const curMission = MISSIONS[Math.min(mIdx, MISSIONS.length - 1)];
      const unlocked = isClear ? 8 : countUnlocked(t, curMission.id);
      const elapsed = gameElapsed(t);
      const curState = (!isClear && t.missions && t.missions[String(curMission.id)]) || {};
      const penalty = penaltyMs(t);
      const score = elapsed + penalty;
      return { key, team: t, mIdx, isClear, unlocked, elapsed, penalty, score, curState };
    }).sort((a, b) => {
      if (b.mIdx !== a.mIdx) return b.mIdx - a.mIdx;
      if (a.isClear && b.isClear) return a.score - b.score;
      if (b.unlocked !== a.unlocked) return b.unlocked - a.unlocked;
      return (a.team.knowledgeMistakes || 0) - (b.team.knowledgeMistakes || 0);
    });
  }

  // ---------- Rendering ----------
  function renderHeader() {
    if (State.projectorMode) return "";
    const connBadge = Sync.isFirebase
      ? `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-950/80 text-emerald-300 border border-emerald-500/40"><span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>Firebase同期中</span>`
      : `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-red-950/60 text-red-300 border border-red-600/50"><span class="w-2 h-2 rounded-full bg-red-500"></span>デモモード</span>`;

    const modeTabs = MODE_LOCK === "BOTH" ? `
      <div class="flex items-center bg-zinc-950 p-1 rounded-lg border border-red-600/40">
        <button data-action="switch-view" data-view="STUDENT" class="px-3 py-1.5 rounded-md text-xs font-bold transition ${State.view === "STUDENT" ? "bg-gradient-to-r from-red-700 to-red-600 text-white shadow" : "text-zinc-400 hover:text-red-300"}">生徒画面</button>
        <button data-action="switch-view" data-view="ADMIN" class="px-3 py-1.5 rounded-md text-xs font-bold transition ${State.view === "ADMIN" ? "bg-red-700 text-white shadow" : "text-zinc-400 hover:text-red-300"}">教員モニター</button>
      </div>
    ` : "";

    return `
      <header class="sticky top-0 z-30 border-b border-red-600/35 bg-black/95 backdrop-blur-md">
        <div class="max-w-7xl mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            ${VIVANT_CREST_SVG}
            <div>
              <div class="flex items-center gap-2.5">
                <h1 class="text-lg md:text-xl font-black tracking-[0.28em] font-vivant vivant-red-text leading-none">${escHtml(CFG.GAME_TITLE)}</h1>
                <span class="crimson-seal px-1.5 py-0.5 rounded text-[10px] font-mincho font-bold">極秘</span>
              </div>
            </div>
          </div>
          <div class="flex items-center gap-2 sm:gap-3 flex-wrap">
            ${connBadge}
            ${modeTabs}
            <button data-action="toggle-mute" class="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-zinc-300 hover:text-red-300 hover:border-amber-500/50 transition" title="効果音切替">
              ${Sound.muted ? "🔇 消音" : "🔊 音ON"}
            </button>
          </div>
        </div>
      </header>
    `;
  }

  function buildTeamOptions(selectedNum) {
    const groupCount = Sync.getGroupCount();
    const teams = Sync.getTeams();
    return Array.from({ length: groupCount }, (_, i) => {
      const n = i + 1;
      const t = teams["team_" + n];
      const count = namedMembers(t).length;
      const suffix = count > 0 ? `（${count}名参加中）` : "";
      const sel = Number(selectedNum) === n ? "selected" : "";
      return `<option value="${n}" ${sel}>チーム${n}${suffix}</option>`;
    }).join("");
  }

  // ロビー表示中のリアルタイム更新：入力欄には触れず、チーム一覧だけ差し替える
  function updateLobbyLive() {
    const sel = document.getElementById("input-team");
    if (!sel) { scheduleRender(); return; }
    if (document.activeElement !== sel) {
      sel.innerHTML = buildTeamOptions(Number(sel.value) || State.selectedTeamNum);
    }
    const lbl = document.getElementById("team-count-label");
    if (lbl) lbl.textContent = `チーム選択（全${Sync.getGroupCount()}グループ）`;
  }

  function renderStudentLobby() {
    const groupCount = Sync.getGroupCount();
    const teamOptions = buildTeamOptions(State.selectedTeamNum);
    // 再描画しても入力途中の文字を消さない
    const oldRoom = document.getElementById("input-room");
    const oldPlayer = document.getElementById("input-player");
    const roomDraft = oldRoom ? oldRoom.value : State.roomId;
    const playerDraft = oldPlayer ? oldPlayer.value : State.playerName;

    return `
      <main class="max-w-xl mx-auto px-4 py-8 md:py-14">
        <div class="glass-panel rounded-2xl p-6 md:p-9 border-red-600/45 relative overflow-hidden">
          <div class="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-transparent via-red-600 to-transparent opacity-80"></div>

          <div class="text-center mb-7">
            <div class="inline-flex items-center gap-2 mb-3">
              <span class="crimson-seal px-2.5 py-0.5 rounded text-[11px] font-mincho font-bold">機密指定 // 3〜4名編成</span>
            </div>
            <div class="text-5xl md:text-6xl font-black tracking-[0.18em] font-mono-tech vivant-red-text pl-[0.18em] mb-2">${escHtml(CFG.GAME_TITLE)}</div>
            <div class="h-px w-40 mx-auto bg-gradient-to-r from-transparent via-red-600/80 to-transparent"></div>
          </div>

          <p class="text-xs md:text-sm text-zinc-300 leading-relaxed mb-6 text-center">
            8つの機密ファイルに隠された「数値」「層・条件」「暗号仕様」を基本情報の知識テストで回収せよ。<br class="hidden sm:inline">
            回収した断片は<span class="text-red-300 font-bold">解読した本人の画面にしか映らない</span>。声で伝え合い、暗号を解読した班だけがシステムを復旧できる。
          </p>

          <form id="join-form" class="space-y-4">
            <div>
              <label class="block text-xs font-bold text-zinc-200 mb-1.5">ルームコード（教員が指定）</label>
              <div class="flex gap-2">
                <input id="input-room" type="text" value="${escHtml(roomDraft)}" required
                  class="flex-1 px-3.5 py-2.5 rounded-xl bg-black/70 border border-zinc-700 text-white font-mono-tech tracking-widest uppercase focus:outline-none focus:border-red-500" placeholder="FE2026">
                <button type="button" data-action="student-sync-room" class="px-3.5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-red-600/40 text-red-400 text-xs font-bold transition">読込</button>
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label id="team-count-label" class="block text-xs font-bold text-zinc-200 mb-1.5">チーム選択（全${groupCount}グループ）</label>
                <select id="input-team"
                  class="w-full px-3.5 py-2.5 rounded-xl bg-black/70 border border-zinc-700 text-white font-bold focus:outline-none focus:border-red-500">
                  ${teamOptions}
                </select>
              </div>
              <div>
                <label class="block text-xs font-bold text-zinc-200 mb-1.5">自分の名前（ニックネーム可）</label>
                <input id="input-player" type="text" value="${escHtml(playerDraft)}" required
                  class="w-full px-3.5 py-2.5 rounded-xl bg-black/70 border border-zinc-700 text-white focus:outline-none focus:border-red-500" placeholder="例: 田中">
              </div>
            </div>

            <div class="rounded-xl bg-black/50 border border-zinc-800 p-3.5 text-xs text-zinc-400 space-y-1">
              <p class="font-bold text-red-300">⚡ 作戦要綱（全3ミッション・通し進行）</p>
              <p>• 1ミッション＝8分野×3問（計24問）＋極秘設計書の解読＆暗号変換</p>
              <p>• 知識テスト誤答：<span class="text-red-400 font-semibold">${CFG.KNOWLEDGE_LOCK_SECONDS}秒間ロック</span>＋<span class="text-red-400 font-semibold">順位タイム＋${CFG.KNOWLEDGE_PENALTY_SECONDS}秒</span>（当てずっぽうは不利！）</p>
              <p>• 断片の中身は解読した本人だけが見られる → 口頭で共有せよ</p>
              <p>• 最終コード認証：<span class="text-red-400 font-semibold">最大${CFG.PASSWORD_MAX_ATTEMPTS}回まで</span>（3回ミスで完全ロック・教員解除が必要）</p>
            </div>

            <button type="submit"
              class="w-full py-3.5 rounded-xl bg-gradient-to-r from-red-700 via-red-600 to-red-700 hover:from-red-600 hover:to-red-500 text-white font-extrabold text-base tracking-widest shadow-lg shadow-amber-900/40 transition">
              極秘任務を開始する →
            </button>
          </form>
        </div>
      </main>
    `;
  }

  function renderStudentPlay() {
    const team = Sync.getTeams()[State.teamKey];
    if (!team) {
      return renderStudentLobby();
    }
    const now = Date.now();
    const mIdx = team.currentMissionIdx || 0;
    const members = namedMembers(team).map(([, m]) => m.name);

    if (!isStarted() && mIdx < MISSIONS.length) {
      return `
        <main class="max-w-2xl mx-auto px-4 py-10 md:py-16">
          <div class="glass-panel rounded-2xl p-7 md:p-10 text-center border-red-600/50 relative overflow-hidden">
            <div class="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-transparent via-red-600 to-transparent opacity-80"></div>
            <div class="text-xs font-vivant font-bold text-red-500 tracking-[0.3em] mb-2">STANDBY</div>
            <h2 class="text-2xl md:text-3xl font-extrabold font-mincho text-white mb-2">作戦開始の合図を待機中</h2>
            <p class="text-sm text-zinc-400 mb-6">司令官（教員）がスタートを押すと、全チーム同時に操作とタイマーが始まります。</p>
            <div class="inline-flex flex-col items-center gap-2 rounded-xl bg-black/60 border border-zinc-800 px-6 py-4 mb-6">
              <div class="text-xs text-zinc-400">ルーム <span class="font-mono-tech font-bold text-red-300">${escHtml(State.roomId)}</span></div>
              <div class="text-xl font-extrabold text-red-400">${escHtml(team.teamName)}</div>
              <div class="text-sm text-zinc-200">${escHtml(members.join("・") || "—")}</div>
            </div>
            <div class="text-left rounded-xl bg-black/50 border border-zinc-800 p-4 text-xs text-zinc-400 space-y-1 max-w-md mx-auto">
              <p class="font-bold text-red-300">⚡ 開始前に確認</p>
              <p>• 8つのファイルを誰が担当するか、今のうちに相談しておこう</p>
              <p>• 断片の中身は解読した本人にしか見えない → 声で共有</p>
              <p>• 知識ミス1回＝順位タイム＋${CFG.KNOWLEDGE_PENALTY_SECONDS}秒</p>
            </div>
            <div class="mt-6 flex items-center justify-center gap-2 text-sm text-zinc-400">
              <span class="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse"></span>待機中…
            </div>
            <button data-action="leave-team" class="mt-6 px-4 py-2 rounded-lg bg-zinc-800 hover:bg-stone-700 text-zinc-300 text-xs font-semibold transition">チームを選び直す</button>
          </div>
        </main>
      `;
    }

    if (mIdx >= MISSIONS.length) {
      const rawMs = gameElapsed(team);
      const clearTime = formatDuration(rawMs);
      const rankTime = formatDuration(rawMs + penaltyMs(team));
      return `
        <main class="max-w-3xl mx-auto px-4 py-10">
          <div class="glass-panel rounded-2xl p-8 text-center border-red-500/70 shadow-2xl">
            <div class="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-red-600/20 border border-red-500/70 text-red-400 font-vivant text-xs font-bold tracking-widest mb-4">
              ALL MISSIONS ACCOMPLISHED
            </div>
            <h2 class="text-3xl md:text-4xl font-extrabold font-mincho vivant-red-text mb-2">全任務・完全遂行</h2>
            <p class="text-zinc-300 mb-6"><span class="font-bold text-red-400">${escHtml(team.teamName)}</span>（${escHtml(members.join("・"))}）は全3ミッションの暗号を解読しました！</p>

            <div class="grid grid-cols-2 sm:grid-cols-4 gap-4 max-w-2xl mx-auto mb-8">
              <div class="rounded-xl bg-black/60 border border-red-600/60 p-4">
                <div class="text-xs text-zinc-400 mb-1">順位タイム</div>
                <div class="text-2xl font-extrabold font-mono-tech text-red-400">${rankTime}</div>
              </div>
              <div class="rounded-xl bg-black/60 border border-zinc-800 p-4">
                <div class="text-xs text-zinc-400 mb-1">実タイム</div>
                <div class="text-2xl font-extrabold font-mono-tech text-zinc-200">${clearTime}</div>
              </div>
              <div class="rounded-xl bg-black/60 border border-zinc-800 p-4">
                <div class="text-xs text-zinc-400 mb-1">知識ミス</div>
                <div class="text-2xl font-extrabold font-mono-tech text-orange-300">${team.knowledgeMistakes || 0}回</div>
              </div>
              <div class="rounded-xl bg-black/60 border border-zinc-800 p-4">
                <div class="text-xs text-zinc-400 mb-1">コードミス</div>
                <div class="text-2xl font-extrabold font-mono-tech text-red-400">${team.totalPasswordMistakes || 0}回</div>
              </div>
            </div>

            <div class="text-left rounded-xl bg-red-950/40 border-2 border-red-600/70 p-5 mb-6">
              <div class="text-xs font-vivant font-bold text-red-400 tracking-[0.2em] mb-1">NEXT ORDER</div>
              <h3 class="text-lg font-extrabold font-mincho text-white mb-2">🎖 特別任務：支援エージェント</h3>
              <p class="text-sm text-zinc-200 mb-2">司令官（教員）の指示があったら、まだ挑戦中のチームの支援に回れ。</p>
              <ul class="text-sm text-zinc-300 space-y-1">
                <li>• <span class="text-red-300 font-bold">答え・解除コードは絶対に教えない</span>（教えたら失格）</li>
                <li>• 「どの公式を使う？」「単位はそろってる？」など、考え方のヒントだけ伝える</li>
                <li>• 知識問題は「どの分野の話か」まで。選択肢は教えない</li>
              </ul>
            </div>

            <div class="text-left space-y-3 mb-6">
              <h3 class="text-sm font-bold text-red-300">📘 全ミッション解読記録</h3>
              ${MISSIONS.map((m) => `
                <div class="rounded-xl bg-black/60 border border-zinc-800 p-4">
                  <div class="flex items-center justify-between gap-2 mb-1">
                    <span class="text-xs font-mono-tech font-bold text-red-500">${escHtml(m.code)}: ${escHtml(m.title)}</span>
                    <span class="px-2.5 py-0.5 rounded bg-emerald-950 border border-emerald-500/40 text-emerald-300 font-mono-tech text-xs font-bold">CODE: ${escHtml(m.answer)}</span>
                  </div>
                  <p class="text-xs text-zinc-300 leading-relaxed">${escHtml(m.answerExplanation)}</p>
                </div>
              `).join("")}
            </div>

            <button data-action="leave-team" class="px-5 py-2.5 rounded-xl bg-zinc-800 hover:bg-stone-700 text-zinc-200 text-sm font-bold transition">ロビーへ戻る</button>
          </div>
        </main>
      `;
    }

    const mission = MISSIONS[mIdx];
    const ms = ensureMissionState(team, mission.id);
    const unlockedIds = Object.keys(ms.unlockedFiles || {});
    const unlockedCount = unlockedIds.length;
    const totalFiles = mission.files.length;
    const attemptsUsed = ms.pwAttempts || 0;
    const attemptsLeft = Math.max(0, CFG.PASSWORD_MAX_ATTEMPTS - attemptsUsed);
    const cooldownSec = ms.pwCooldownUntil && now < ms.pwCooldownUntil ? Math.ceil((ms.pwCooldownUntil - now) / 1000) : 0;
    const elapsed = formatDuration(gameElapsed(team));

    const prevInput = document.getElementById("master-pw-input");
    const savedPwDraft = prevInput ? prevInput.value : "";

    const dotsHtml = Array.from({ length: CFG.PASSWORD_MAX_ATTEMPTS }, (_, i) => {
      const alive = i < attemptsLeft;
      return `<span class="w-3 h-3 rounded-full inline-block ${alive ? "bg-red-500 shadow shadow-amber-400/50" : "bg-red-600/30 border border-red-500"}"></span>`;
    }).join("");

    const unlockedFragmentsHtml = unlockedCount === 0
      ? `<div class="rounded-xl border border-dashed border-zinc-700 p-5 text-center text-sm text-zinc-400">まだ機密断片が回収されていません。右側の「機密ファイル（FILE 01〜08）」から知識テストを突破しよう！</div>`
      : `<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          ${mission.files.filter((f) => ms.unlockedFiles && ms.unlockedFiles[f.id]).map((f) => {
            const entry = ms.unlockedFiles[f.id];
            const holder = holderOf(entry) || "隊員";
            if (canViewFragment(entry)) {
              const mine = entry.by === State.playerName;
              return `
            <div class="rounded-xl bg-black/65 border border-red-600/60 p-3">
              <div class="flex items-center justify-between gap-2 mb-1">
                <span class="px-2 py-0.5 rounded border text-[10px] font-bold ${fragmentBadgeClass(f.fragmentType)}">${escHtml(f.fragmentType)}</span>
                <span class="text-[11px] font-mono-tech ${mine ? "text-red-300 font-bold" : "text-zinc-400"}">${escHtml(f.code)}（${mine ? "あなたが保持" : escHtml(holder)}）</span>
              </div>
              <div class="text-xs font-bold text-zinc-200 mb-0.5">${escHtml(f.fragmentTitle)}</div>
              <div class="text-sm font-mono-tech font-bold text-white leading-snug">${escHtml(f.fragmentContent)}</div>
            </div>`;
            }
            return `
            <div class="rounded-xl bg-black/40 border border-dashed border-zinc-700 p-3">
              <div class="flex items-center justify-between gap-2 mb-1">
                <span class="px-2 py-0.5 rounded border text-[10px] font-bold ${fragmentBadgeClass(f.fragmentType)}">${escHtml(f.fragmentType)}</span>
                <span class="text-[11px] text-zinc-400 font-mono-tech">${escHtml(f.code)}</span>
              </div>
              <div class="text-xs font-bold text-zinc-300 mb-0.5">${escHtml(f.fragmentTitle)}</div>
              <div class="text-sm font-bold text-zinc-500 leading-snug">🔒 中身は <span class="text-red-300">${escHtml(holder)}</span> さんの画面だけに表示中 — 直接聞き出せ</div>
            </div>`;
          }).join("")}
        </div>`;

    const filesGridHtml = mission.files.map((f) => {
      const doneEntry = ms.unlockedFiles && ms.unlockedFiles[f.id];
      const isDone = Boolean(doneEntry);
      const iCanView = isDone && canViewFragment(doneEntry);
      const claim = ms.claiming && ms.claiming[f.id];
      const statusBadge = isDone
        ? `<span class="px-2 py-0.5 rounded-full bg-emerald-950 border border-emerald-500/50 text-emerald-300 text-[11px] font-bold">🔓 解読済</span>`
        : claim
        ? `<span class="px-2 py-0.5 rounded-full bg-amber-950 border border-amber-500/50 text-red-400 text-[11px] font-bold">⚡ ${escHtml(claim.by)}が解析中</span>`
        : `<span class="px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-700 text-zinc-300 text-[11px] font-semibold">🔒 未解読</span>`;

      return `
        <button data-action="open-file" data-mission="${mission.id}" data-file="${f.id}"
          class="text-left rounded-xl p-3.5 border transition flex flex-col justify-between gap-2 ${
            iCanView
              ? "bg-emerald-950/20 border-emerald-500/35 cursor-default"
              : isDone
              ? "bg-emerald-950/10 border-emerald-500/20 hover:border-zinc-500 cursor-pointer"
              : "bg-zinc-950/85 border-zinc-700/80 hover:border-red-500 hover:bg-zinc-900/90 cursor-pointer"
          }">
          <div class="flex items-start justify-between gap-2 w-full">
            <div>
              <div class="text-[11px] font-mono-tech text-red-500 font-bold tracking-wider">${escHtml(f.code)}</div>
              <div class="text-sm font-bold text-white mt-0.5">${escHtml(f.domain)}</div>
            </div>
            ${statusBadge}
          </div>
          <div class="flex items-center justify-between w-full pt-1.5 border-t border-zinc-800 text-[11px]">
            <span class="text-zinc-400">知識4択：${f.questions.length}問</span>
            <span class="${iCanView ? "text-emerald-300 font-semibold" : isDone ? "text-zinc-400 font-semibold" : "text-red-400 font-semibold"}">${iCanView ? escHtml(f.fragmentTitle) : isDone ? `保持: ${escHtml(holderOf(doneEntry) || "隊員")}` : "解析を開始 →"}</span>
          </div>
        </button>
      `;
    }).join("");

    return `
      <main class="max-w-7xl mx-auto px-4 py-5 space-y-5">
        <!-- Team Status Strip -->
        <div class="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-3">
            <span class="px-3 py-1 rounded-lg bg-red-600/20 border border-red-600/55 font-mono-tech font-bold text-red-400 text-xs">${escHtml(mission.code)} / 03</span>
            <h2 class="text-lg md:text-xl font-extrabold font-mincho text-white">${escHtml(mission.title)}</h2>
            <span class="crimson-seal px-2.5 py-0.5 rounded text-[11px] font-bold">${escHtml(mission.badge)}</span>
          </div>
          <div class="flex flex-wrap items-center gap-3 text-xs">
            <div class="px-3 py-1.5 rounded-lg bg-black/60 border border-zinc-800">
              <span class="text-zinc-400">ルーム:</span> <span class="font-mono-tech font-bold text-red-300">${escHtml(State.roomId)}</span>
              <span class="mx-1.5 text-stone-600">|</span>
              <span class="font-bold text-red-400">${escHtml(team.teamName)}</span>
              <span class="text-zinc-400 ml-1">(${members.length}名)</span>
            </div>
            <div class="px-3 py-1.5 rounded-lg bg-black/60 border border-zinc-800 font-mono-tech">
              ⏱ <span id="student-timer" class="font-bold text-white">${elapsed}</span>
              <span class="mx-1.5 text-stone-600">|</span>
              <span class="text-orange-300">知識ミス: ${team.knowledgeMistakes || 0}（+${formatDuration(penaltyMs(team))}）</span>
            </div>
            <button data-action="leave-team" class="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-stone-700 text-zinc-300 font-semibold transition">退出</button>
          </div>
        </div>

        <!-- 2-Column Workspace -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div class="lg:col-span-7 space-y-5">
            <!-- Hole-filled Confidential Blueprint -->
            <section class="glass-panel rounded-2xl p-5 border-red-600/50 relative overflow-hidden">
              <div class="flex items-center justify-between gap-2 mb-3">
                <span class="text-xs font-vivant font-bold text-red-500 tracking-[0.2em]">CONFIDENTIAL BLUEPRINT</span>
                <span class="crimson-seal px-2 py-0.5 rounded text-[10px] font-mincho font-bold">極秘設計書</span>
              </div>
              <p class="text-xs text-zinc-400 mb-3">${escHtml(mission.story)}</p>
              <div class="rounded-xl bg-black/70 border border-zinc-800 p-4">
                ${mission.puzzleHtml}
              </div>
            </section>

            <!-- Shared Unlocked Fragments Board -->
            <section class="glass-panel rounded-2xl p-5">
              <div class="flex items-center justify-between gap-2 mb-3">
                <h3 class="text-sm font-extrabold text-white">🧩 チーム解析ボード <span class="text-[11px] font-semibold text-zinc-400 ml-1">中身は解読した本人にしか見えない</span></h3>
                <span class="text-xs font-mono-tech font-bold ${unlockedCount === totalFiles ? "text-emerald-400" : "text-red-400"}">解読済 ${unlockedCount} / ${totalFiles}</span>
              </div>
              <div class="w-full h-2 rounded-full bg-zinc-800 overflow-hidden mb-4">
                <div class="h-full bg-gradient-to-r from-red-600 to-red-400 transition-all duration-300" style="width:${Math.round((unlockedCount / totalFiles) * 100)}%"></div>
              </div>
              ${unlockedFragmentsHtml}
            </section>

            <!-- Master Password Input Terminal -->
            <section class="glass-panel rounded-2xl p-5 ${ms.pwLocked ? "animate-lock-alert border-red-600" : "border-red-600/50"}">
              <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 class="text-sm font-extrabold text-white">🔑 最終コード認証ターミナル</h3>
                <div class="flex items-center gap-2 text-xs">
                  <span class="text-zinc-400">残り試行回数:</span>
                  <div class="flex items-center gap-1">${dotsHtml}</div>
                  <span class="font-mono-tech font-bold ${attemptsLeft === 0 ? "text-red-400" : "text-red-400"}">${attemptsLeft}/${CFG.PASSWORD_MAX_ATTEMPTS}</span>
                </div>
              </div>

              ${ms.pwLocked ? `
                <div class="rounded-xl bg-red-950/75 border border-red-600/80 p-4 text-center space-y-1">
                  <div class="text-base font-extrabold text-red-300">🚨 セキュリティ完全ロック発動中</div>
                  <p class="text-xs text-red-200">3回誤答したためロックされました。チームで暗号仕様と計算を見直し、教員に「ロック解除」を依頼してください。</p>
                </div>
              ` : `
                <div class="flex flex-col sm:flex-row gap-2.5">
                  <input id="master-pw-input" type="text" value="${escHtml(savedPwDraft)}"
                    ${cooldownSec > 0 ? "disabled" : ""}
                    placeholder="マスターパスワードを入力..."
                    class="flex-1 px-4 py-3 rounded-xl bg-black/75 border border-zinc-700 text-white font-mono-tech text-base tracking-widest focus:outline-none focus:border-red-500 disabled:opacity-50">
                  <button data-action="submit-pw" ${cooldownSec > 0 ? "disabled" : ""}
                    class="px-6 py-3 rounded-xl font-extrabold text-sm tracking-wider transition whitespace-nowrap ${
                      cooldownSec > 0
                        ? "bg-zinc-800 text-zinc-400 cursor-not-allowed"
                        : "bg-gradient-to-r from-red-700 to-red-600 hover:from-red-600 hover:to-red-500 text-white shadow-lg shadow-red-950/60"
                    }">
                    ${cooldownSec > 0 ? `⏳ ロック中 (${cooldownSec}秒)` : "認証を実行"}
                  </button>
                </div>
                <p class="text-[11px] text-zinc-400 mt-2">※ 入力形式や変換ルールは機密ファイルの中に隠されています（誤答は最大3回まで）。</p>
              `}
            </section>
          </div>

          <!-- Right: 8 Classified Domain Files -->
          <section class="lg:col-span-5 glass-panel rounded-2xl p-5">
            <div class="flex items-center justify-between gap-2 mb-2">
              <h3 class="text-sm font-extrabold text-white">📂 機密ファイル（8分野 × 3問）</h3>
              <span class="text-xs text-zinc-400">空いている分野から分担</span>
            </div>
            <p class="text-xs text-zinc-400 mb-4">1ファイル（3問）突破で断片を入手。<span class="text-red-300">中身は自分の画面にしか出ない</span>ので口頭で共有しよう。誤答は${CFG.KNOWLEDGE_LOCK_SECONDS}秒ロック＋順位タイム${CFG.KNOWLEDGE_PENALTY_SECONDS}秒加算。</p>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-3">
              ${filesGridHtml}
            </div>
          </section>
        </div>
      </main>
    `;
  }

  function renderAdminView() {
    const teams = sortTeams(Sync.getTeams());
    const groupCount = Sync.getGroupCount();

    if (State.projectorMode) {
      return `
        <div class="min-h-screen bg-black text-zinc-100 p-6 md:p-10 flex flex-col justify-between desert-grid">
          <div>
            <div class="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-red-600/45 mb-8">
              <div class="flex items-center gap-4">
                ${VIVANT_CREST_SVG}
                <div>
                  <div class="text-red-500 font-vivant text-xs font-bold tracking-[0.25em] mb-1">LIVE MISSION TELEMETRY // PROJECTOR VIEW</div>
                  <div class="flex items-center gap-3">
                    <h1 class="text-3xl md:text-5xl font-black font-mono-tech tracking-[0.16em] vivant-red-text">${escHtml(CFG.GAME_TITLE)}</h1>
                    <span class="crimson-seal px-3 py-1 rounded text-sm font-mincho font-bold">極秘作戦</span>
                  </div>
                </div>
              </div>
              <div class="flex items-center gap-4">
                <div class="px-5 py-3 rounded-2xl bg-zinc-950 border ${isStarted() ? "border-red-600/55" : "border-amber-500/60"} text-center min-w-[170px]">
                  <div class="text-xs text-zinc-400 font-bold tracking-wider">${isStarted() ? "MISSION TIME" : "STANDBY"}</div>
                  <div class="text-3xl font-mono-tech font-extrabold ${isStarted() ? "text-white" : "text-amber-300"} tracking-widest">${isStarted() ? formatDuration(gameElapsed(null)) : "開始待ち"}</div>
                </div>
                <div class="px-5 py-3 rounded-2xl bg-zinc-950 border border-red-600/55 text-center">
                  <div class="text-xs text-zinc-400 font-bold tracking-wider">ROOM CODE</div>
                  <div class="text-3xl font-mono-tech font-extrabold text-red-400 tracking-widest">${escHtml(State.roomId)}</div>
                </div>
                ${State.isProjectorWindow ? `
                  <button data-action="fullscreen" class="px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 text-sm font-bold border border-zinc-600 transition">⛶ 全画面</button>
                ` : `
                  <button data-action="toggle-projector" class="px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 text-sm font-bold border border-zinc-600 transition">管理画面へ戻る</button>
                `}
              </div>
            </div>

            ${teams.length === 0 ? `
              <div class="rounded-3xl border border-dashed border-red-600/45 bg-zinc-950/60 p-16 text-center">
                <p class="text-2xl font-mincho font-bold text-red-300 mb-2">各チームの接続を待機中...</p>
                <p class="text-lg text-zinc-400">ルームコード <span class="font-mono-tech text-red-400 font-bold">${escHtml(State.roomId)}</span> ／ チーム1〜チーム${groupCount} から選択して参加してください</p>
              </div>
            ` : `
              <div class="space-y-4">
                ${teams.map((item, idx) => {
                  const { team, mIdx, isClear, unlocked, elapsed, score, penalty, curState } = item;
                  const rankColors = idx === 0 ? "text-red-400" : idx === 1 ? "text-zinc-200" : idx === 2 ? "text-orange-400" : "text-stone-500";
                  const pct = isClear ? 100 : Math.round((unlocked / 8) * 100);
                  const isLocked = !isClear && curState.pwLocked;
                  const stageBadge = isClear
                    ? `<span class="px-4 py-1.5 rounded-full bg-red-600/20 border border-amber-400 text-red-300 font-extrabold text-lg">🏆 ALL CLEAR</span>`
                    : `<span class="px-4 py-1.5 rounded-full bg-zinc-900 border border-amber-500/50 text-red-400 font-mono-tech font-extrabold text-lg">MISSION 0${mIdx + 1}</span>`;

                  return `
                    <div class="rounded-2xl p-5 md:p-6 bg-zinc-950/90 border-2 ${isLocked ? "animate-lock-alert border-red-600" : isClear ? "border-red-500/80" : "border-zinc-800"} flex flex-wrap items-center justify-between gap-6">
                      <div class="flex items-center gap-5 min-w-[230px]">
                        <div class="text-4xl font-vivant font-black w-14 text-center ${rankColors}">#${idx + 1}</div>
                        <div>
                          <div class="text-2xl md:text-3xl font-extrabold text-white flex items-center gap-3">
                            ${escHtml(team.teamName)}
                            ${isLocked ? `<span class="px-3 py-1 rounded-lg bg-red-700 text-white text-sm font-bold animate-pulse">🔒 ロック中</span>` : ""}
                          </div>
                          <div class="text-sm text-zinc-400 mt-1">知識ミス: ${team.knowledgeMistakes || 0}回（+${CFG.KNOWLEDGE_PENALTY_SECONDS}秒/回） ／ コードミス: ${team.totalPasswordMistakes || 0}回</div>
                        </div>
                      </div>

                      <div class="flex-1 min-w-[250px]">
                        <div class="flex items-center justify-between text-sm font-bold mb-2">
                          <span class="text-zinc-300">${isClear ? "全3ミッション解読完了" : `機密ファイル解読：${unlocked} / 8`}</span>
                          <span class="font-mono-tech text-red-400">${pct}%</span>
                        </div>
                        <div class="w-full h-4 rounded-full bg-zinc-800 overflow-hidden">
                          <div class="h-full transition-all duration-500 ${isClear ? "bg-gradient-to-r from-emerald-500 to-emerald-300" : "bg-gradient-to-r from-red-800 via-red-600 to-red-400"}" style="width:${pct}%"></div>
                        </div>
                      </div>

                      <div class="flex items-center gap-5">
                        ${stageBadge}
                        <div class="text-right min-w-[100px]">
                          <div class="text-xs text-zinc-400">${isClear ? "順位タイム" : "経過時間"}</div>
                          <div class="text-2xl md:text-3xl font-mono-tech font-extrabold ${isClear ? "text-red-400" : "text-white"}">${isStarted() ? formatDuration(isClear ? score : elapsed) : "--:--"}</div>
                          <div class="text-xs text-zinc-500 font-mono-tech">${isClear ? `実${formatDuration(elapsed)} ＋ミス${formatDuration(penalty)}` : `ペナルティ +${formatDuration(penalty)}`}</div>
                        </div>
                      </div>
                    </div>
                  `;
                }).join("")}
              </div>
            `}
          </div>

          <div class="mt-8 pt-4 border-t border-zinc-800 flex items-center justify-between text-sm text-zinc-400">
            <span>全3ミッション（知識72問＋極秘設計書＆暗号解読3題）</span>
            <span class="font-mono-tech">参加チーム: ${teams.length} / 設定グループ数: ${groupCount}</span>
          </div>
        </div>
      `;
    }

    return `
      <main class="max-w-7xl mx-auto px-4 py-6 space-y-6">
        <!-- Admin Control Bar -->
        <section class="glass-panel rounded-2xl p-5 flex flex-wrap items-end justify-between gap-4">
          <div class="flex flex-wrap items-end gap-4">
            <div>
              <label class="block text-[11px] font-bold text-zinc-300 mb-1">監視ルームコード</label>
              <div class="flex items-center gap-2">
                <input id="admin-room-input" type="text" value="${escHtml(State.roomId)}"
                  class="w-32 px-3 py-2 rounded-lg bg-black/70 border border-zinc-700 text-white font-mono-tech font-bold uppercase focus:outline-none focus:border-red-500">
                <button data-action="admin-set-room" class="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-stone-700 text-white text-xs font-bold transition">切替</button>
              </div>
            </div>

            <div>
              <label class="block text-[11px] font-bold text-zinc-300 mb-1">グループ数（生徒プルダウン連動）</label>
              <div class="flex items-center gap-2">
                <input id="admin-group-count" type="number" min="2" max="20" value="${groupCount}"
                  class="w-20 px-3 py-2 rounded-lg bg-black/70 border border-zinc-700 text-red-300 font-mono-tech font-bold text-center focus:outline-none focus:border-red-500">
                <button data-action="admin-set-groups" class="px-3.5 py-2 rounded-lg bg-red-700 hover:bg-red-600 text-white text-xs font-extrabold transition">設定反映</button>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2.5">
            ${isStarted() ? `
              <div class="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-950/60 border border-emerald-500/50">
                <span class="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse"></span>
                <span class="text-xs text-emerald-200 font-bold">作戦中</span>
                <span class="font-mono-tech font-extrabold text-white text-lg">${formatDuration(gameElapsed(null))}</span>
                <button data-action="admin-unstart" class="ml-1 px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 text-[11px] font-bold border border-zinc-700" title="開始前の状態に戻す">■ 開始前に戻す</button>
              </div>
            ` : `
              <button data-action="admin-start"
                class="px-6 py-2.5 rounded-xl bg-gradient-to-r from-emerald-700 to-emerald-500 hover:from-emerald-600 hover:to-emerald-400 text-white font-extrabold text-base tracking-wider shadow-lg shadow-emerald-950/50 transition">
                ▶ ゲームスタート
              </button>
            `}
            <button data-action="open-projector"
              class="px-4 py-2.5 rounded-xl bg-gradient-to-r from-red-700 to-red-600 hover:from-red-600 hover:to-red-500 text-white font-extrabold text-sm shadow-lg shadow-amber-950/50 transition">
              📺 投影画面を別ウィンドウで開く
            </button>
            <button data-action="toggle-answers"
              class="px-3.5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-red-400 text-xs font-bold border border-red-600/45 transition">
              ${State.showAnswerSheet ? "🔑 正解カンペを閉じる" : "🔑 正解カンペを見る"}
            </button>
            <button data-action="spawn-demos"
              class="px-3.5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-200 text-xs font-bold border border-zinc-700 transition">
              ＋ デモチーム追加
            </button>
            <button data-action="clear-room"
              class="px-3.5 py-2.5 rounded-xl bg-red-950/70 hover:bg-red-900/70 text-red-300 text-xs font-bold border border-red-600/50 transition">
              ルーム初期化
            </button>
          </div>
        </section>

        ${State.showAnswerSheet ? `
          <section class="glass-panel rounded-2xl p-5 border-red-600/55">
            <h3 class="text-sm font-extrabold text-red-400 mb-3">🔑 司令官（教員）用：各ミッション 最終コード＆解読ルート</h3>
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
              ${MISSIONS.map((m) => `
                <div class="rounded-xl bg-black/70 border border-zinc-800 p-4">
                  <div class="flex items-center justify-between mb-1.5">
                    <span class="text-xs font-mono-tech font-bold text-red-500">${escHtml(m.code)}</span>
                    <span class="px-2.5 py-0.5 rounded bg-emerald-950 border border-emerald-500/40 text-emerald-300 font-mono-tech text-sm font-extrabold">${escHtml(m.answer)}</span>
                  </div>
                  <div class="text-sm font-bold text-white mb-1">${escHtml(m.title)}</div>
                  <p class="text-xs text-zinc-400 leading-relaxed">${escHtml(m.answerExplanation)}</p>
                </div>
              `).join("")}
            </div>
          </section>
        ` : ""}

        <section class="space-y-3">
          <div class="flex items-center justify-between">
            <h2 class="text-base font-extrabold text-white">リアルタイム進捗モニター（参加：${teams.length} / ${groupCount}チーム）</h2>
            <span class="text-xs text-zinc-400">●緑=接続中 ●黄=応答なし ●灰=切断　✕で退出（本人はロビーから再参加できます）</span>
          </div>

          ${teams.length === 0 ? `
            <div class="glass-panel rounded-2xl p-10 text-center text-zinc-400">
              <p class="text-base font-bold text-white mb-1">まだ参加チームがありません</p>
              <p class="text-xs">生徒画面でルーム「${escHtml(State.roomId)}」のチーム1〜チーム${groupCount}を選んで参加するか、「＋ デモチーム追加」で動作確認できます。</p>
            </div>
          ` : `
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              ${teams.map((item, idx) => {
                const { key, team, mIdx, isClear, unlocked, elapsed, score, penalty, curState } = item;
                const memberEntries = namedMembers(team);
                const nowTs = Date.now();
                const offCount = memberEntries.filter(([, m]) => memberStatus(m, nowTs) === "off").length;
                const memberChips = memberEntries.map(([mk, m]) => {
                  const st = memberStatus(m, nowTs);
                  const dot = st === "on" ? "bg-emerald-400" : st === "idle" ? "bg-amber-400" : st === "off" ? "bg-zinc-600" : "bg-zinc-400";
                  const label = st === "on" ? "" : st === "idle" ? "応答なし" : st === "off" ? "切断" : "";
                  return `<span class="inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 rounded-full bg-black/60 border ${st === "off" ? "border-red-700/70" : st === "idle" ? "border-amber-600/60" : "border-zinc-700"} text-[11px] text-zinc-200">
                    <span class="w-2 h-2 rounded-full ${dot}"></span>${escHtml(m.name)}${label ? `<span class="${st === "off" ? "text-red-400" : "text-amber-300"} font-bold">${label}</span>` : ""}
                    <button data-action="admin-kick" data-team="${escHtml(key)}" data-member="${escHtml(mk)}" data-name="${escHtml(m.name)}" title="このメンバーを退出させる" class="ml-0.5 w-5 h-5 rounded-full hover:bg-red-900 text-zinc-500 hover:text-red-200 font-bold leading-none">✕</button>
                  </span>`;
                }).join("");
                const isLocked = !isClear && curState.pwLocked;
                const pwUsed = curState.pwAttempts || 0;
                const pct = isClear ? 100 : Math.round((unlocked / 8) * 100);

                return `
                  <div class="glass-panel rounded-2xl p-5 ${isLocked ? "animate-lock-alert border-red-600" : isClear ? "border-red-500/70" : ""}">
                    <div class="flex items-start justify-between gap-3 mb-3">
                      <div>
                        <div class="flex items-center gap-2">
                          <span class="font-vivant font-black text-lg text-red-500">#${idx + 1}</span>
                          <h3 class="text-lg font-extrabold text-white">${escHtml(team.teamName)}</h3>
                          ${isClear
                            ? `<span class="px-2 py-0.5 rounded-full bg-red-600/20 text-red-400 text-xs font-bold">🏆 全制覇</span>`
                            : `<span class="px-2 py-0.5 rounded-full bg-zinc-900 border border-red-600/50 text-red-400 text-xs font-mono-tech font-bold">MISSION 0${mIdx + 1}</span>`}
                        </div>
                        <div class="flex flex-wrap items-center gap-1.5 mt-1.5">
                          ${memberChips || `<span class="text-xs text-zinc-500">隊員未登録</span>`}
                          ${offCount > 0 ? `<span class="text-[11px] font-bold text-red-400">⚠ 切断 ${offCount}名</span>` : ""}
                        </div>
                      </div>
                      <div class="text-right">
                        <div class="text-[11px] text-zinc-400">${isClear ? "順位タイム" : "経過"}</div>
                        <div class="text-lg font-mono-tech font-bold text-white">${isStarted() ? formatDuration(isClear ? score : elapsed) : "--:--"}</div>
                        <div class="text-[10px] text-zinc-500 font-mono-tech">ペナ +${formatDuration(penalty)}</div>
                      </div>
                    </div>

                    <div class="mb-3">
                      <div class="flex justify-between text-xs mb-1">
                        <span class="text-zinc-300">${isClear ? "全ミッション突破" : `機密ファイル解読: ${unlocked} / 8`}</span>
                        <span class="font-mono-tech text-red-400">${pct}%</span>
                      </div>
                      <div class="w-full h-2.5 rounded-full bg-zinc-800 overflow-hidden">
                        <div class="h-full ${isClear ? "bg-red-500" : "bg-gradient-to-r from-red-700 to-red-500"} transition-all" style="width:${pct}%"></div>
                      </div>
                    </div>

                    <div class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-zinc-800 text-xs">
                      <div class="flex items-center gap-3">
                        <span class="text-orange-300 font-semibold">知識ミス: ${team.knowledgeMistakes || 0}</span>
                        <span class="${isLocked ? "text-red-400 font-extrabold" : "text-zinc-300"}">
                          コード失敗: ${pwUsed}/${CFG.PASSWORD_MAX_ATTEMPTS} ${isLocked ? "（🔒ロック中）" : ""}
                        </span>
                      </div>
                      <div class="flex items-center gap-1.5">
                        ${isLocked ? `
                          <button data-action="admin-unlock" data-team="${escHtml(key)}"
                            class="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-600 text-white font-bold transition">🔓 ロック解除</button>
                        ` : ""}
                        ${!isClear ? `
                          <button data-action="admin-advance" data-team="${escHtml(key)}"
                            class="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-stone-700 text-zinc-300 font-semibold transition">⏭ 次へ</button>
                        ` : ""}
                        <button data-action="admin-delete" data-team="${escHtml(key)}"
                          class="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-red-950 text-zinc-400 hover:text-red-300 font-semibold transition">削除</button>
                      </div>
                    </div>
                  </div>
                `;
              }).join("")}
            </div>
          `}
        </section>
      </main>
    `;
  }

  function renderModal() {
    const root = document.getElementById("modal-root");
    if (!root) return;

    if (State.confirmModal) {
      root.innerHTML = `
        <div class="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div class="glass-panel rounded-2xl max-w-md w-full p-6 border-red-600/50 shadow-2xl">
            <h3 class="text-lg font-extrabold text-white mb-2">${escHtml(State.confirmModal.title)}</h3>
            <p class="text-sm text-zinc-300 mb-6">${escHtml(State.confirmModal.message)}</p>
            <div class="flex justify-end gap-3">
              <button data-action="confirm-cancel" class="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-stone-700 text-zinc-200 text-sm font-bold">キャンセル</button>
              <button data-action="confirm-ok" class="px-4 py-2 rounded-xl bg-red-700 hover:bg-red-600 text-white text-sm font-bold">実行する</button>
            </div>
          </div>
        </div>
      `;
      return;
    }

    if (State.clearedModalMission) {
      const m = State.clearedModalMission;
      root.innerHTML = `
        <div class="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div class="glass-panel rounded-2xl max-w-lg w-full p-6 md:p-8 border-red-500/70 text-center shadow-2xl">
            <div class="text-xs font-vivant font-bold text-red-500 tracking-[0.25em] mb-1">${escHtml(m.code)} CLEARED</div>
            <h3 class="text-2xl font-extrabold font-mincho vivant-red-text mb-3">暗号解読・ロック解除成功！</h3>
            <div class="rounded-xl bg-black/70 border border-zinc-800 p-4 text-left mb-6">
              <div class="text-xs font-mono-tech font-bold text-emerald-300 mb-1">解除コード：${escHtml(m.answer)}</div>
              <p class="text-xs text-zinc-300 leading-relaxed">${escHtml(m.answerExplanation)}</p>
            </div>
            <button data-action="close-cleared"
              class="w-full py-3 rounded-xl bg-gradient-to-r from-red-700 to-red-600 hover:from-red-600 hover:to-red-500 text-white font-extrabold text-sm tracking-wider transition">
              次の任務へ進む →
            </button>
          </div>
        </div>
      `;
      return;
    }

    if (State.activeFileId && State.activeMissionId) {
      const mission = MISSIONS.find((m) => m.id === State.activeMissionId);
      const file = mission && mission.files.find((f) => f.id === State.activeFileId);
      if (!file) { root.innerHTML = ""; return; }
      const q = file.questions[State.quizStep];
      const now = Date.now();
      const lockRem = State.quizLockUntil > now ? Math.ceil((State.quizLockUntil - now) / 1000) : 0;
      const labels = ["ア", "イ", "ウ", "エ"];
      const myTeam = Sync.getTeams()[State.teamKey] || {};
      const myMs = (myTeam.missions || {})[String(mission.id)] || {};
      const viewerHolder = holderOf((myMs.unlockedFiles || {})[file.id]) || "仲間";

      root.innerHTML = `
        <div class="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
          <div class="glass-panel rounded-2xl max-w-2xl w-full p-5 sm:p-6 border-red-600/55 shadow-2xl relative my-auto">
            <div class="flex items-start justify-between gap-3 pb-3 border-b border-zinc-800 mb-4">
              <div>
                <div class="flex items-center gap-2">
                  <span class="text-xs font-mono-tech font-bold text-red-500">${escHtml(file.code)}</span>
                  <span class="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-zinc-200 text-[11px] font-bold">${escHtml(file.domain)}</span>
                  <span class="text-[11px] text-stone-500">${escHtml(q.source)}</span>
                </div>
                <h3 class="text-base font-extrabold text-white mt-1">機密解読テスト（第 ${State.quizStep + 1} / ${file.questions.length} 問）</h3>
              </div>
              <button data-action="close-quiz" class="px-3 py-1 rounded-lg bg-zinc-800 hover:bg-stone-700 text-zinc-300 text-xs font-bold">閉じる</button>
            </div>

            ${State.quizViewerMode ? `
              <div class="mb-4 px-3.5 py-2.5 rounded-xl text-xs font-bold border bg-zinc-900 border-zinc-600 text-zinc-200">
                この断片は <span class="text-red-300">${escHtml(viewerHolder)}</span> さんが保持しています。まずは直接聞こう！<br>
                <span class="text-zinc-400 font-semibold">（保持者が不在などの場合のみ、3問を解けば自分の画面でも閲覧できます）</span>
              </div>
            ` : ""}

            ${State.quizFeedback ? `
              <div class="mb-4 px-3.5 py-2.5 rounded-xl text-xs font-bold border ${
                State.quizFeedback.type === "ok"
                  ? "bg-emerald-950/70 border-emerald-500/50 text-emerald-300"
                  : "bg-red-950/75 border-red-500/60 text-red-200"
              }">${escHtml(State.quizFeedback.text)}</div>
            ` : ""}

            <div class="rounded-xl bg-black/70 border border-zinc-800 p-4 mb-4">
              <p class="text-sm sm:text-base text-white font-medium leading-relaxed">${escHtml(q.q)}</p>
            </div>

            ${lockRem > 0 ? `
              <div class="rounded-xl bg-red-950/80 border-2 border-red-600 p-6 text-center space-y-2">
                <div class="text-xs font-vivant font-bold text-red-300 tracking-[0.2em]">SECURITY LOCKOUT</div>
                <div id="quiz-lock-sec" class="text-4xl font-mono-tech font-extrabold text-white">${lockRem}<span class="text-lg ml-1 text-red-300">秒</span></div>
                <p class="text-xs text-red-200">誤答ペナルティ中。仲間と相談して正しい選択肢を確認しよう！</p>
              </div>
            ` : `
              <div class="space-y-2.5">
                ${q.choices.map((c, idx) => `
                  <button data-action="answer-quiz" data-choice="${idx}"
                    class="w-full text-left p-3.5 rounded-xl bg-zinc-950/90 hover:bg-zinc-900 border border-zinc-700 hover:border-red-500 transition flex items-start gap-3 group">
                    <span class="shrink-0 w-7 h-7 rounded-lg bg-zinc-800 group-hover:bg-red-600 group-hover:text-white font-bold text-xs flex items-center justify-center text-red-400 transition">${labels[idx]}</span>
                    <span class="text-sm text-zinc-100 leading-snug pt-0.5">${escHtml(c)}</span>
                  </button>
                `).join("")}
              </div>
            `}
          </div>
        </div>
      `;
      return;
    }

    root.innerHTML = "";
  }

  // メイン画面だけ描き直す（入力中のフォーカス・カーソル位置は復元）
  function renderMain() {
    const app = document.getElementById("app-root");
    if (!app) return;
    const ae = document.activeElement;
    const focusId = ae && ae.id && app.contains(ae) ? ae.id : null;
    let selStart = null;
    let selEnd = null;
    try {
      if (focusId && typeof ae.selectionStart === "number") {
        selStart = ae.selectionStart;
        selEnd = ae.selectionEnd;
      }
    } catch (e) {}
    const bodyHtml = State.view === "ADMIN"
      ? renderAdminView()
      : State.teamKey ? renderStudentPlay() : renderStudentLobby();
    app.innerHTML = renderHeader() + bodyHtml;
    if (focusId) {
      const el = document.getElementById(focusId);
      if (el && !el.disabled) {
        el.focus();
        try { if (selStart !== null) el.setSelectionRange(selStart, selEnd); } catch (e) {}
      }
    }
  }

  function renderApp() {
    renderMain();
    renderModal();
  }

  // ---------- Render Scheduling（押している最中は描き直さない＝クリック取りこぼし防止） ----------
  let pointerDown = false;
  let pointerDownAt = 0;
  let pendingRender = false;
  let lastTeamSig = null;

  function scheduleRender() {
    if (pointerDown) {
      pendingRender = true;
      return;
    }
    renderMain();
  }

  function releasePointer() {
    pointerDown = false;
    if (pendingRender) {
      pendingRender = false;
      // click イベントが処理された後に描き直す
      setTimeout(() => {
        if (pointerDown) { pendingRender = true; return; }
        renderMain();
      }, 60);
    }
  }

  // 教員に退出させられた（またはチームが削除された）とき
  function handleKicked() {
    Sync.presenceStop(false);
    State.teamKey = null;
    State.activeFileId = null;
    State.activeMissionId = null;
    State.quizViewerMode = false;
    State.clearedModalMission = null;
    State.seenSelf = false;
    lastTeamSig = null;
    clearSession();
    renderApp();
    showToast("チームから外れました（教員による退出または通信エラー）。もう一度参加してください。", "warn");
  }

  function onSyncUpdate() {
    const started = isStarted();
    const startChanged = State.lastStarted !== null && State.lastStarted !== started;
    State.lastStarted = started;
    if (State.view !== "ADMIN" && State.teamKey && startChanged) {
      if (started) {
        Sound.missionClear();
        showToast("🚨 作戦開始！タイマーが動き始めた。", "success");
      } else {
        showToast("教員が作戦を一時停止しました。待機してください。", "warn");
        State.activeFileId = null;
        State.activeMissionId = null;
        State.quizViewerMode = false;
        renderModal();
      }
    }
    if (State.view === "ADMIN") {
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag !== "INPUT") scheduleRender();
      return;
    }
    if (!State.teamKey) {
      updateLobbyLive();
      return;
    }
    // 生徒は「自分のチーム」が変わったときだけ描き直す
    const team = Sync.getTeams()[State.teamKey];
    const myKey = sanitizeKey(State.playerName);
    const me = team && team.members && team.members[myKey];
    if (me && me.name) {
      State.seenSelf = true;
    } else if (State.seenSelf) {
      handleKicked();
      return;
    }
    const sig = teamSig(team) + "|" + (Sync.getStartedAt() || 0);
    if (sig === lastTeamSig) return;
    lastTeamSig = sig;
    scheduleRender();
  }

  // ---------- Event Delegation ----------
  function bindEvents() {
    window.addEventListener("pointerdown", () => { pointerDown = true; pointerDownAt = Date.now(); }, true);
    window.addEventListener("pointerup", releasePointer, true);
    window.addEventListener("pointercancel", releasePointer, true);
    window.addEventListener("blur", releasePointer);

    document.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-action]");
      if (!btn) return;
      const action = btn.getAttribute("data-action");

      if (action === "switch-view") {
        State.view = btn.getAttribute("data-view");
        State.projectorMode = false;
        renderApp();
      } else if (action === "toggle-mute") {
        Sound.muted = !Sound.muted;
        renderApp();
      } else if (action === "student-sync-room") {
        const inp = document.getElementById("input-room");
        if (inp) {
          State.roomId = inp.value.trim().toUpperCase() || "FE2026";
          Sync.setRoom(State.roomId);
          showToast(`ルーム「${State.roomId}」のチーム一覧を読み込みました。`, "info");
          renderApp();
        }
      } else if (action === "leave-team") {
        Sync.presenceStop(true);
        State.seenSelf = false;
        State.teamKey = null;
        State.activeFileId = null;
        State.activeMissionId = null;
        State.quizViewerMode = false;
        State.clearedModalMission = null;
        lastTeamSig = null;
        clearSession();
        renderApp();
      } else if (action === "open-file") {
        openFileQuiz(Number(btn.getAttribute("data-mission")), btn.getAttribute("data-file"));
      } else if (action === "close-quiz") {
        closeFileQuiz();
      } else if (action === "answer-quiz") {
        answerQuiz(Number(btn.getAttribute("data-choice")));
      } else if (action === "submit-pw") {
        submitMasterPassword();
      } else if (action === "close-cleared") {
        State.clearedModalMission = null;
        renderApp();
      } else if (action === "toggle-projector") {
        State.projectorMode = !State.projectorMode;
        renderApp();
      } else if (action === "toggle-answers") {
        State.showAnswerSheet = !State.showAnswerSheet;
        renderApp();
      } else if (action === "admin-set-room") {
        const inp = document.getElementById("admin-room-input");
        if (inp) {
          State.roomId = inp.value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "") || "FE2026";
          Sync.setRoom(State.roomId);
          try { window.localStorage.setItem(ADMIN_ROOM_KEY, State.roomId); } catch (e) {}
          showToast(`ルーム「${State.roomId}」に切り替えました。開いている投影画面も切り替わります。`, "info");
          renderApp();
        }
      } else if (action === "admin-set-groups") {
        const inp = document.getElementById("admin-group-count");
        if (inp) {
          const n = Math.max(2, Math.min(20, Number(inp.value) || 8));
          Sync.setGroupCount(n);
          showToast(`グループ数を「${n}」（チーム1〜チーム${n}）に設定しました。`, "success");
          renderApp();
        }
      } else if (action === "spawn-demos") {
        adminSpawnDemoTeams();
      } else if (action === "clear-room") {
        State.confirmModal = {
          title: "ルームデータを初期化しますか？",
          message: `ルーム「${State.roomId}」の全チーム進捗を削除します。`,
          onConfirm: () => {
            Sync.clearRoom();
            showToast("ルームを初期化しました。", "info");
          }
        };
        renderModal();
      } else if (action === "admin-unlock") {
        adminUnlockTeam(btn.getAttribute("data-team"));
      } else if (action === "admin-advance") {
        adminAdvanceTeam(btn.getAttribute("data-team"));
      } else if (action === "admin-start") {
        State.confirmModal = {
          title: "作戦を開始しますか？",
          message: "全チームの操作とタイマーが同時に始まります。",
          onConfirm: () => {
            Sync.setStartedAt("server");
            Sound.missionClear();
            showToast("作戦開始！タイマーが動き始めました。", "success");
          }
        };
        renderModal();
      } else if (action === "admin-unstart") {
        State.confirmModal = {
          title: "開始前の状態に戻しますか？",
          message: "タイマーが止まり、生徒は待機画面に戻ります（各チームの進捗は残ります）。もう一度スタートを押すと0:00から計測し直します。",
          onConfirm: () => {
            Sync.setStartedAt(null);
            showToast("開始前の状態に戻しました。", "info");
          }
        };
        renderModal();
      } else if (action === "open-projector") {
        const url = location.pathname + "?projector=1&room=" + encodeURIComponent(State.roomId);
        const w = window.open(url, "fe0x4645_projector", "width=1280,height=760");
        if (!w) showToast("ポップアップがブロックされました。ブラウザでこのサイトのポップアップを許可してください。", "error");
        else showToast("投影画面を別ウィンドウで開きました。プロジェクター側の画面へ移動して「全画面」を押してください。", "info");
      } else if (action === "fullscreen") {
        const el = document.documentElement;
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
      } else if (action === "admin-kick") {
        const tk = btn.getAttribute("data-team");
        const mk = btn.getAttribute("data-member");
        const nm = btn.getAttribute("data-name");
        State.confirmModal = {
          title: `${nm} さんを退出させますか？`,
          message: "本人の画面はロビーに戻ります。同じ名前で再参加すれば、解読済みの断片もまた見られます。",
          onConfirm: () => {
            Sync.kickMember(tk, mk, nm);
            showToast(`${nm} さんを退出させました。`, "info");
          }
        };
        renderModal();
      } else if (action === "admin-delete") {
        const tk = btn.getAttribute("data-team");
        State.confirmModal = {
          title: "チームを削除しますか？",
          message: "選択したチームのデータを削除します。",
          onConfirm: () => {
            Sync.deleteTeam(tk);
            showToast("チームを削除しました。", "info");
          }
        };
        renderModal();
      } else if (action === "confirm-cancel") {
        State.confirmModal = null;
        renderModal();
      } else if (action === "confirm-ok") {
        const fn = State.confirmModal && State.confirmModal.onConfirm;
        State.confirmModal = null;
        if (fn) fn();
        renderApp();
      }
    });

    document.addEventListener("change", (ev) => {
      if (ev.target && ev.target.id === "input-team") {
        State.selectedTeamNum = Number(ev.target.value) || 1;
      }
    });

    document.addEventListener("submit", (ev) => {
      if (ev.target && ev.target.id === "join-form") {
        ev.preventDefault();
        const r = document.getElementById("input-room").value;
        const tNum = document.getElementById("input-team").value;
        const p = document.getElementById("input-player").value;
        joinTeam(r, tNum, p);
      }
    });

    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && ev.target && ev.target.id === "master-pw-input") {
        ev.preventDefault();
        submitMasterPassword();
      }
      if (ev.key === "Escape" && State.projectorMode && !State.isProjectorWindow) {
        State.projectorMode = false;
        renderApp();
      }
    });
  }

  // ---------- 1-second Tick ----------
  let tickTimer = null;
  function startTick() {
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = setInterval(() => {
      const now = Date.now();
      if (State.activeFileId && State.quizLockUntil > 0) {
        if (now >= State.quizLockUntil) {
          State.quizLockUntil = 0;
          renderModal();
        } else {
          const el = document.getElementById("quiz-lock-sec");
          if (el) {
            el.innerHTML = `${Math.ceil((State.quizLockUntil - now) / 1000)}<span class="text-lg ml-1 text-red-300">秒</span>`;
          }
        }
      }
      if (State.view === "STUDENT" && State.teamKey) {
        const team = Sync.getTeams()[State.teamKey];
        if (team && (team.currentMissionIdx || 0) < MISSIONS.length) {
          const tEl = document.getElementById("student-timer");
          if (tEl) tEl.textContent = formatDuration(gameElapsed(team));
          const m = MISSIONS[team.currentMissionIdx || 0];
          const ms = team.missions && team.missions[String(m.id)];
          if (ms && ms.pwCooldownUntil && now <= ms.pwCooldownUntil + 1200) {
            scheduleRender();
          }
        }
      }
      if (State.view === "ADMIN") {
        const activeTag = document.activeElement && document.activeElement.tagName;
        if (activeTag !== "INPUT" && (isStarted() || Object.keys(Sync.getTeams()).length > 0)) {
          scheduleRender();
        }
      }
      // 万一 pointerup を取り逃したときの保険
      if (pointerDown && now - pointerDownAt > 3000) releasePointer();
    }, 1000);
  }

  window.addEventListener("DOMContentLoaded", () => {
    if (MODE_LOCK === "ADMIN") {
      const params = new URLSearchParams(location.search);
      let room = params.get("room");
      if (!room) {
        try { room = window.localStorage.getItem(ADMIN_ROOM_KEY); } catch (e) {}
      }
      if (room) State.roomId = room.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "") || "FE2026";
      if (params.get("projector") === "1") {
        State.projectorMode = true;
        State.isProjectorWindow = true;
        document.title = CFG.GAME_TITLE + "｜投影画面";
        // 管理画面でルームを切り替えたら投影画面も追従
        window.addEventListener("storage", (ev) => {
          if (ev.key === ADMIN_ROOM_KEY && ev.newValue) {
            State.roomId = ev.newValue;
            Sync.setRoom(State.roomId);
            renderApp();
          }
        });
      }
    }
    Sync.init();
    Sync.subscribe(onSyncUpdate);
    Sync.setRoom(State.roomId);
    bindEvents();
    startTick();
    renderApp();
    // リロード時：同じチーム・名前で自動復帰（誤答ロックも引き継ぐ）
    if (MODE_LOCK !== "ADMIN") {
      const sess = loadSession();
      if (sess && sess.playerName && sess.teamNum) {
        State.quizLockUntil = Number(sess.quizLockUntil) || 0;
        joinTeam(sess.roomId, sess.teamNum, sess.playerName, { silent: true });
      }
    }
  });
})();
