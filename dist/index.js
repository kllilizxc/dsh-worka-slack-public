// src/index.ts
import { mkdirSync, readFileSync as readFileSync2, writeFileSync as writeFileSync2, statSync, renameSync as renameSync2 } from "node:fs";
import { join } from "node:path";
import { createHash as createHash2 } from "node:crypto";

// src/inbox.ts
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, renameSync } from "node:fs";

class Inbox {
  path;
  state = { threads: {}, queue: [], retryAt: 0, cursors: {}, pages: {} };
  constructor(path) {
    this.path = path;
    try {
      this.state = JSON.parse(readFileSync(path, "utf8"));
      this.state.pages ??= {};
    } catch (e) {
      if (e.code !== "ENOENT")
        throw e;
    }
  }
  save() {
    writeFileSync(this.path + ".tmp", JSON.stringify(this.state), { mode: 384 });
    renameSync(this.path + ".tmp", this.path);
  }
  ingest(event, self, selected, selfDM) {
    const m = event.subtype === "message_changed" ? event.message : event;
    const channel = event.channel;
    if (!m?.ts || !channel || typeof m.text !== "string")
      return;
    if (m.user === self && channel !== selfDM)
      return;
    const key = channel + "/" + (m.thread_ts || m.ts);
    if (!this.state.threads[key] && !channel.startsWith("D") && !selected.includes(channel) && !m.text.includes("<@" + self + ">"))
      return;
    const thread = this.state.threads[key] ??= { items: {}, read: false, fingerprint: "" };
    thread.items[m.ts] = { ts: m.ts, text: m.text, user: m.user };
    const ordered = Object.values(thread.items).sort((a, b) => a.ts.localeCompare(b.ts));
    const fp = createHash("sha256").update(JSON.stringify([key, ordered])).digest("hex");
    if (fp !== thread.fingerprint) {
      thread.read = false;
      thread.fingerprint = fp;
      this.save();
    }
  }
}

// src/protocol.ts
class SlackError extends Error {
  retryAt;
  constructor(message, retryAt = 0) {
    super(message);
    this.retryAt = retryAt;
  }
}

class SlackAPI {
  base;
  constructor(base = "https://slack.com/api/") {
    this.base = base;
  }
  async call(method, token, params = {}, signal) {
    const response = await fetch(this.base + method, {
      method: "POST",
      redirect: "error",
      signal,
      headers: { authorization: "Bearer " + token },
      body: new URLSearchParams(params)
    });
    if (response.status === 429)
      throw new SlackError("ratelimited", Date.now() + 1000 * Math.max(1, Number(response.headers.get("retry-after")) || 60));
    if (!response.ok)
      throw new SlackError("HTTP " + response.status);
    const data = await response.json();
    if (!data.ok)
      throw new SlackError(data.error);
    return { data, scopes: (response.headers.get("x-oauth-scopes") ?? "").split(",").map((x) => x.trim()).filter(Boolean) };
  }
  async diagnose(kind, token, required) {
    if (!token.startsWith(kind + "-"))
      throw new SlackError("wrong_token_type");
    const { data, scopes } = await this.call(kind === "xapp" ? "apps.connections.open" : "auth.test", token);
    return { team: data.team_id, user: data.user_id, missing: required.filter((scope) => !(kind === "xapp" && scope === "connections:write") && !scopes.includes(scope)) };
  }
}

class SocketFeed {
  api;
  token;
  receive;
  catchUp;
  generation = 0;
  socket;
  timer;
  pending;
  constructor(api, token, receive, catchUp) {
    this.api = api;
    this.token = token;
    this.receive = receive;
    this.catchUp = catchUp;
  }
  start() {
    this.stop();
    const generation = this.generation;
    const connect = async () => {
      if (generation !== this.generation)
        return;
      this.pending = new AbortController;
      try {
        const { data } = await this.api.call("apps.connections.open", this.token, {}, this.pending.signal);
        if (generation !== this.generation)
          return;
        const ws = this.socket = new WebSocket(data.url);
        ws.onmessage = ({ data }) => {
          if (generation !== this.generation)
            return;
          const envelope = JSON.parse(String(data));
          if (envelope.type === "disconnect") {
            ws.close();
            return;
          }
          if (envelope.type === "hello")
            this.catchUp();
          if (envelope.envelope_id) {
            this.receive(envelope.payload);
            ws.send(JSON.stringify({ envelope_id: envelope.envelope_id }));
          }
        };
        ws.onclose = () => {
          if (generation === this.generation)
            this.timer = setTimeout(connect, 250);
        };
      } catch (error) {
        if (generation === this.generation)
          this.timer = setTimeout(connect, Math.max(1000, (error instanceof SlackError ? error.retryAt : 0) - Date.now()));
      }
    };
    connect();
  }
  stop() {
    this.generation++;
    clearTimeout(this.timer);
    this.pending?.abort();
    this.socket?.close();
    this.socket = undefined;
  }
}

// src/history.ts
class History {
  api;
  token;
  box;
  self;
  selfDM;
  pending;
  timer;
  controller = new AbortController;
  constructor(api, token, box, self, selfDM) {
    this.api = api;
    this.token = token;
    this.box = box;
    this.self = self;
    this.selfDM = selfDM;
  }
  refresh(channels) {
    if (this.controller.signal.aborted)
      return Promise.resolve();
    for (const channel of channels)
      if (!this.box.state.queue.includes(channel))
        this.box.state.queue.push(channel);
    this.box.save();
    return this.pending ??= this.drain().finally(() => {
      this.pending = undefined;
    });
  }
  async drain() {
    const state = this.box.state;
    while (state.queue.length && !this.controller.signal.aborted) {
      if (state.retryAt > Date.now()) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.refresh([]).catch(() => {});
        }, state.retryAt - Date.now());
        return;
      }
      const key = state.queue[0];
      const [channel, thread] = key.split("/");
      const oldest = state.cursors[key] ?? "0";
      let { cursor, latest } = state.pages[key] ?? { cursor: "", latest: oldest };
      try {
        do {
          const { data } = await this.api.call(thread ? "conversations.replies" : "conversations.history", this.token, { channel, oldest, cursor, limit: "15", ...thread ? { ts: thread } : {} }, this.controller.signal);
          if (this.controller.signal.aborted)
            return;
          for (const m of data.messages) {
            this.box.ingest({ ...m, channel }, this.self, [channel], this.selfDM);
            if (m.ts > latest)
              latest = m.ts;
            const replyKey = channel + "/" + m.ts;
            if (!thread && m.reply_count && !state.queue.includes(replyKey))
              state.queue.push(replyKey);
          }
          cursor = data.response_metadata?.next_cursor ?? "";
          if (cursor) {
            state.pages[key] = { cursor, latest };
            this.box.save();
          }
        } while (cursor);
        state.cursors[key] = latest;
        delete state.pages[key];
        state.queue.shift();
      } catch (error) {
        if (this.controller.signal.aborted)
          return;
        if (!(error instanceof SlackError) || !error.retryAt)
          throw error;
        state.retryAt = error.retryAt;
      }
      this.box.save();
    }
  }
  async stop() {
    clearTimeout(this.timer);
    this.controller.abort();
    await this.pending;
  }
}

// template/manifest.ts
var manifest = { display_information: { name: "Worka Inbox" }, features: { bot_user: { display_name: "Worka Inbox" } }, oauth_config: { scopes: { bot: ["app_mentions:read", "channels:read", "channels:history", "groups:read", "groups:history", "im:read", "im:history"], user: ["channels:read", "channels:history", "groups:read", "groups:history", "im:read", "im:history"] } }, settings: { socket_mode_enabled: true, event_subscriptions: { bot_events: ["app_mention", "message.channels", "message.groups", "message.im"], user_events: ["message.im"] } } };

// src/index.ts
var name = "dsh-worka-slack-public";
var inject = ["worka"];
var title = "Slack（通用标准版 Socket Mode）";
async function apply(ctx, api = new SlackAPI) {
  const host = ctx.worka;
  const sessions = new Map;
  let closed = false;
  let serial = Promise.resolve();
  async function stop(id) {
    const session = sessions.get(id);
    if (!session)
      return;
    sessions.delete(id);
    clearInterval(session.monitor);
    session.feed.stop();
    await session.history.stop();
  }
  async function allowed(id) {
    const n = await host.app.core.getNote(id);
    return !closed && n?.value.name === title && !n.value.archived && !n.value.followingPaused && await host.app.core.desktopRunnable(n.value.desktopId);
  }
  async function invoke(method, p, caller) {
    const id = caller.noteId;
    const ownerCheck = caller.kind === "agent" && caller.controlNoteId === id && ["snapshot", "demoSnapshot", "demoHandle", "demoSelect", "demoFollow", "diagnose"].includes(method);
    if (!id || !ownerCheck && caller.kind !== "user" || !await allowed(id))
      throw Error("请在已启用的 Slack 便笺中操作");
    const dir = join(host.dataRoot, "providers", name, encodeURIComponent(id));
    mkdirSync(dir, { recursive: true, mode: 448 });
    const path = join(dir, "credentials.json");
    const prefs = join(dir, "settings.json");
    let cfg = { channels: [], catalog: [], self: "", team: "", selfDM: "" };
    try {
      cfg = JSON.parse(readFileSync2(prefs, "utf8"));
    } catch (e) {
      if (e.code !== "ENOENT")
        throw e;
    }
    const save = () => {
      writeFileSync2(prefs + ".tmp", JSON.stringify(cfg), { mode: 384 });
      renameSync2(prefs + ".tmp", prefs);
    };
    const credentials = async () => {
      let tokens = {};
      try {
        if (statSync(path).mode & 63)
          throw Error("本机旧配置权限过宽，请联系管理员修复");
        tokens = JSON.parse(readFileSync2(path, "utf8"));
      } catch (e) {
        if (e.code !== "ENOENT")
          throw e;
      }
      for (const kind of ["xapp", "xoxb", "xoxp"]) {
        const ref = "worka.slack-public." + kind;
        if (host.credentials && (await host.credentials.describe(ref))?.configured)
          tokens[kind] = await host.credentials.resolve(ref);
      }
      return tokens;
    };
    if (method === "setup")
      return { ready: true };
    const demo = ["demoSnapshot", "demoSelect", "demoHandle", "demoFollow"].includes(method);
    const demoPrefs = join(dir, "demo-selection.json");
    if (demo) {
      cfg = { catalog: [{ id: "C-release", name: "release" }, { id: "C-support", name: "support" }], channels: ["C-release"], self: "U-demo", selfDM: "D-self", team: "demo" };
      try {
        cfg.channels = JSON.parse(readFileSync2(demoPrefs, "utf8"));
      } catch (e) {
        if (e.code !== "ENOENT")
          throw e;
      }
    }
    const box = demo ? new Inbox(join(dir, "demo-inbox.json")) : sessions.get(id)?.box ?? new Inbox(join(dir, "inbox.json"));
    if (demo && !Object.keys(box.state.threads).length) {
      for (const [channel, ts, user, text, thread_ts] of [
        ["C-release", "1", "林岚", "支付回归发现重试可能重复扣款，请发布前复核。", "1"],
        ["C-release", "2", "周扬", "已复现，影响移动端重试流程。", "1"],
        ["D-customer", "3", "许宁", "客户希望周四前收到迁移计划。", "3"],
        ["D-self", "4", "U-demo", "复盘备忘：整理周一发布的时间线。", "4"],
        ["C-support", "5", "苏乔", "<@U-demo> 请确认工单 812 是否合入修复。", "5"],
        ["C-support", "6", "陈晨", "周末值班交接清单已更新。", "6"]
      ])
        box.ingest({ channel, ts, user, text, thread_ts }, cfg.self, ["C-release", "C-support"], cfg.selfDM);
      box.state.threads["C-support/6"].route = "skip";
      box.state.threads["C-support/6"].read = true;
      box.save();
    }
    if (method === "demoFollow") {
      if (p.id !== "C-release/1")
        throw Error("请选择发布回归演示线程");
      const received = Object.keys(box.state.threads["C-release/1"].items).length - 2;
      const updates = ["新增复核结果：修复已合入，等待回归。", "QA 已验证弱网重试，未出现第二笔扣款。", "发布负责人已确认，可以安排灰度。"];
      box.ingest({ channel: "C-release", ts: "8." + String(received).padStart(6, "0"), user: "周扬", text: updates[received] ?? "第 " + (received + 1) + " 次复核：交易流水一致。", thread_ts: "1" }, cfg.self, cfg.channels, cfg.selfDM);
    }
    const sources = () => [...new Set([...cfg.channels, ...cfg.catalog.filter((c) => c.is_im).map((c) => c.id)])];
    if (method === "pause")
      await stop(id);
    if (method === "diagnose") {
      const tokens = await credentials(), results = [];
      for (const kind of ["xapp", "xoxb", "xoxp"]) {
        if (p.group === "app" && kind !== "xapp" || p.group === "read" && kind === "xapp")
          continue;
        if (!tokens[kind]) {
          results.push({ kind, error: "not_configured" });
          continue;
        }
        try {
          const scopes = kind === "xapp" ? ["connections:write"] : manifest.oauth_config.scopes[kind === "xoxb" ? "bot" : "user"];
          const result = await api.diagnose(kind, tokens[kind] || "", scopes);
          results.push({ kind, ...result });
        } catch (e) {
          results.push({ kind, error: e instanceof Error ? e.message : "诊断失败" });
        }
      }
      return { results };
    }
    if (method === "catalog") {
      const tokens = await credentials(), token = tokens.xoxp || tokens.xoxb;
      const identity = await api.call("auth.test", token);
      if (cfg.team && (cfg.team !== identity.data.team_id || cfg.self !== identity.data.user_id))
        throw Error("此便笺已绑定其他 Slack 身份");
      const catalog = [];
      let cursor = "";
      do {
        const { data } = await api.call("conversations.list", token, { types: "public_channel,private_channel,im", exclude_archived: "true", limit: "200", cursor });
        for (const c of data.channels)
          catalog.push({ id: c.id, name: c.name || c.user || c.id, is_im: c.is_im, user: c.user });
        cursor = data.response_metadata?.next_cursor || "";
      } while (cursor);
      cfg = { ...cfg, catalog, self: identity.data.user_id, team: identity.data.team_id, selfDM: catalog.find((c) => c.is_im && c.user === identity.data.user_id)?.id || "" };
      save();
    }
    if (method === "demoSelect") {
      if (!Array.isArray(p.channels) || p.channels.some((c) => !cfg.catalog.some((v) => v.id === c)))
        throw Error("请选择演示频道");
      cfg.channels = [...new Set(p.channels)];
      writeFileSync2(demoPrefs, JSON.stringify(cfg.channels), { mode: 384 });
    }
    if (method === "select") {
      if (!Array.isArray(p.channels) || p.channels.some((c) => !cfg.catalog.some((v) => v.id === c && !v.is_im)))
        throw Error("请选择有效频道");
      await stop(id);
      cfg.channels = [...new Set(p.channels)];
      save();
      box.state.queue = box.state.queue.filter((c) => sources().includes(c.split("/")[0]));
      box.save();
    }
    if (method === "start") {
      if (!cfg.self)
        throw Error("请先读取频道和身份");
      const tokens = await credentials();
      if (!sessions.has(id)) {
        const history = new History(api, tokens.xoxp || tokens.xoxb, box, cfg.self, cfg.selfDM);
        const session = {
          box,
          history,
          error: "",
          feed: new SocketFeed(api, tokens.xapp, (payload) => {
            if (payload?.team_id && payload.team_id !== cfg.team)
              return;
            if (payload?.event)
              box.ingest(payload.event, cfg.self, cfg.channels, cfg.selfDM);
          }, () => {
            history.refresh(sources()).catch((e) => {
              session.error = String(e);
            });
          }),
          monitor: setInterval(() => {
            allowed(id).then((ok) => {
              if (!ok)
                return stop(id);
            }).catch(() => stop(id));
          }, 200)
        };
        sessions.set(id, session);
        session.feed.start();
      }
    }
    if (method === "refresh") {
      const session = sessions.get(id);
      if (!session)
        throw Error("请先启动收件");
      await session.history.refresh(sources());
    }
    if (method === "handle" || method === "demoHandle") {
      const thread = box.state.threads[p.id];
      if (!thread || !["read", "dispatch", "context", "skip"].includes(p.route))
        throw Error("无效线程或操作");
      const fingerprint = thread.fingerprint;
      if (p.route === "dispatch" || p.route === "context") {
        if (p.route === "context" && !thread.target)
          throw Error("请先将该线程交办到待办");
        const n = await host.app.core.getNote(id);
        const links = await host.app.skillConnections.list(n.value.desktopId);
        const targets = new Set(links.filter((l) => !l.archived && l.nodeIds.includes(id)).flatMap((l) => l.nodes.filter((n) => n.name === "待办").map((n) => n.noteId)));
        if (targets.size !== 1)
          throw Error("请将此便笺连线到唯一的待办便笺");
        const target = [...targets][0];
        if (thread.target && thread.target.noteId !== target)
          throw Error("原待办连线已变更");
        if (!thread.target || thread.routedFingerprint !== fingerprint) {
          const sourceId = createHash2("sha256").update(JSON.stringify([id, cfg.team, p.id])).digest("hex");
          const items = Object.values(thread.items).sort((a, b) => a.ts.localeCompare(b.ts));
          const marker = "[Slack " + fingerprint + "]";
          let description = "", headline = (demo ? "【演示】" : "") + items[0].text.slice(0, 88);
          if (thread.target) {
            const result = await host.app.dispatch("note.query", { noteId: target, name: "items", input: { itemId: thread.target.itemId } }, caller);
            const previous = (result?.data ?? result)?.item;
            if (!previous)
              throw Error("原待办读取失败");
            description = previous.description || "";
            headline = previous.title;
          }
          const delta = items.filter((item) => thread.sent?.[item.ts] !== item.text);
          if (!description.includes(marker))
            description = [description, marker, ...delta.map((i) => i.user + " · " + i.text)].filter(Boolean).join(`
`);
          const receipt = await host.app.dispatch("action.invoke", { noteId: target, action: "upsertExternalItem", requestId: "slack-" + sourceId + "-" + fingerprint, input: { title: headline, description, source: { kind: demo ? "slack-demo" : "slack", itemId: sourceId, taskKey: sourceId, label: "Slack" } } }, caller);
          if (!receipt?.itemId || thread.target && thread.target.itemId !== receipt.itemId)
            throw Error("原需求写入未获确认");
          thread.target = { itemId: receipt.itemId, noteId: target };
          thread.sent = Object.fromEntries(items.map((i) => [i.ts, i.text]));
          thread.routedFingerprint = fingerprint;
        }
      }
      if (p.route !== "read")
        thread.route = p.route;
      thread.read = thread.fingerprint === fingerprint;
      box.save();
    }
    const threads = Object.entries(box.state.threads).map(([id, t]) => {
      const channel = id.split("/")[0], items = Object.values(t.items).sort((a, b) => a.ts.localeCompare(b.ts));
      return { id, channel, kind: channel === cfg.selfDM ? "Self-DM" : channel.startsWith("D") ? "DM" : items.some((i) => i.text.includes("<@" + cfg.self + ">")) ? "@提及" : "重点频道", text: items[0].text, updates: items.slice(1).map((i) => i.text), read: t.read, route: t.route || "", target: t.target, canAppend: !!t.target && t.fingerprint !== t.routedFingerprint };
    });
    return { threads, catalog: cfg.catalog, selected: cfg.channels, running: sessions.has(id), retryAt: box.state.retryAt, error: sessions.get(id)?.error || "" };
  }
  const close = async () => {
    closed = true;
    await Promise.all([...sessions.keys()].map(stop));
    await serial;
    await Promise.all([...sessions.keys()].map(stop));
  };
  const dispose = await host.register("slack-public", { invoke: (method, input, caller) => {
    const job = serial.then(() => invoke(method, input, caller));
    serial = job.then(() => {}, () => {});
    return job;
  }, beginClose: close, close });
  ctx.effect(() => dispose, "Slack Socket Mode");
}
export {
  apply,
  inject,
  name,
  title
};
