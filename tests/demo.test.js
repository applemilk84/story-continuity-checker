/* Exercise the actual UI handlers with a small DOM/storage test double. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Core = require("../core.js");
const Sample = require("../sample.js");
const app = fs.readFileSync(path.join(__dirname, "../app.js"), "utf8");
const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
const KEY = "story-continuity-checker/project-v1";

function start(search, storage, options = {}) {
  const elements = new Map();
  const downloads = [];
  const reads = [], writes = [];
  function element(id) {
    if (!elements.has(id)) {
      const handlers = {};
      elements.set(id, {
        id, value: "", innerHTML: "", textContent: "", hidden: false,
        addEventListener(name, fn) { handlers[name] = fn; },
        fire(name, data = {}) { return handlers[name]?.(data); },
        select() {}
      });
    }
    return elements.get(id);
  }
  const doc = {
    title: "checker", body: element("body"), getElementById: element,
    querySelectorAll: () => [],
    createElement: () => ({
      click() { downloads.push(this.download); }
    })
  };
  const window = {
    StoryCore: Core, StorySample: Sample,
    location: { search },
    confirm: () => options.confirm !== false
  };
  vm.runInNewContext(app, {
    window, document: doc, URLSearchParams, Blob,
    URL: { createObjectURL: () => "blob:test", revokeObjectURL() {} },
    localStorage: {
      getItem(k) { reads.push(k); return storage.get(k) ?? null; },
      setItem(k, v) { writes.push(k); storage.set(k, v); }
    }
  });
  return { element, reads, writes, downloads, doc };
}

function manuscript() {
  const project = Core.createProject("測試作品（虛構）");
  project.chapters.push(Core.makeChapter(1, "原始章節", "虛構原始文字"));
  return new Map([[KEY, Core.exportBackup(project)]]);
}

test("demo link opens a separate tab; existing workspace remains on the same URL", () => {
  const link = html.match(/<a id="btn-sample"[^>]+>/)[0];
  assert.match(link, /href="\?demo=1"/);
  assert.match(link, /target="_blank"/);
  assert.match(link, /rel="noopener"/);
  assert.match(html, /<a id="btn-demo-exit"[^>]*href="\?"/);
});

test("demo never reads or writes manuscript, even after edits, checks, deletion and reload", () => {
  const storage = manuscript();
  const before = storage.get(KEY);
  const ui = start("?demo=1", storage);
  assert.equal(ui.element("demo-notice").hidden, false);
  assert.equal(ui.element("btn-sample").hidden, true);
  assert.match(ui.element("status").textContent, /共 5 個結果/);
  assert.doesNotMatch(ui.element("chapter-list").innerHTML, /虛構原始文字/);
  ui.element("project-title").fire("change", { target: { value: "示範編輯" } });
  const firstId = ui.element("chapter-list").innerHTML.match(/data-id="([^"]+)"/)[1];
  ui.element("body").fire("click", { target: { dataset: { delete: "chapters", id: firstId } } });
  ui.element("btn-check").fire("click");
  ui.element("btn-export").fire("click");
  assert.deepEqual(ui.downloads, ["story-continuity-demo-backup.json"]);
  assert.deepEqual(ui.reads, []);
  assert.deepEqual(ui.writes, []);
  assert.equal(storage.get(KEY), before);
  const reloaded = start("?demo=1", storage);
  assert.match(reloaded.element("status").textContent, /共 5 個結果/);
  assert.notEqual(reloaded.element("project-title").value, "示範編輯");
  assert.equal(storage.get(KEY), before);
  const real = start("", storage);
  assert.equal(real.element("project-title").value, "測試作品（虛構）");
  assert.match(real.element("chapter-list").innerHTML, /虛構原始文字/);
});

test("cancel demo reset preserves demo edits; confirm resets demo only", () => {
  const storage = manuscript();
  const before = storage.get(KEY);
  const cancelled = start("?demo=1", storage, { confirm: false });
  cancelled.element("project-title").fire("change", { target: { value: "示範編輯" } });
  cancelled.element("btn-check").fire("click");
  cancelled.element("btn-demo-reset").fire("click");
  assert.equal(cancelled.element("project-title").value, "示範編輯");
  const confirmed = start("?demo=1", storage);
  confirmed.element("project-title").fire("change", { target: { value: "示範編輯" } });
  confirmed.element("btn-demo-reset").fire("click");
  assert.notEqual(confirmed.element("project-title").value, "示範編輯");
  assert.equal(storage.get(KEY), before);
});

test("normal workspace still saves and uses the original backup filename", () => {
  const storage = manuscript();
  const ui = start("", storage);
  ui.element("project-title").fire("change", { target: { value: "新的正式作品名稱" } });
  ui.element("btn-export").fire("click");
  assert.deepEqual(ui.downloads, ["story-continuity-backup.json"]);
  assert.ok(ui.writes.includes(KEY));
  const reopened = start("", storage);
  assert.equal(reopened.element("project-title").value, "新的正式作品名稱");
  assert.match(reopened.element("chapter-list").innerHTML, /虛構原始文字/);
});

test("demo backup and chapter imports remain isolated from the manuscript", async () => {
  const storage = manuscript();
  const before = storage.get(KEY);
  const ui = start("?demo=1", storage);
  const imported = Core.createProject("匯入測試");
  imported.chapters.push(Core.makeChapter(1, "備份章節", "虛構備份原文"));
  ui.element("import-backup").fire("change", {
    target: { files: [{ text: async () => Core.exportBackup(imported) }] }
  });
  await new Promise(setImmediate);
  assert.equal(ui.element("project-title").value, "匯入測試");
  assert.match(ui.element("chapter-list").innerHTML, /虛構備份原文/);
  ui.element("import-chapters").fire("change", {
    target: { files: [{ name: "下一章.txt", text: async () => "虛構匯入原文" }] }
  });
  await new Promise(setImmediate);
  assert.match(ui.element("chapter-list").innerHTML, /虛構匯入原文/);
  assert.deepEqual(ui.reads, []);
  assert.deepEqual(ui.writes, []);
  assert.equal(storage.get(KEY), before);
});
