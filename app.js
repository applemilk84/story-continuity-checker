/* story-continuity-checker UI. All data stays in localStorage. */
(function () {
  "use strict";
  var Core = window.StoryCore;
  var STORAGE_KEY = "story-continuity-checker/project-v1";

  var isDemo = new URLSearchParams(window.location.search).get("demo") === "1";
  var project = isDemo ? makeDemo() : load() || Core.createProject("未命名作品");

  function makeDemo() {
    var sample = window.StorySample.buildSampleProject(Core);
    sample.findings = Core.runChecks(sample);
    return sample;
  }

  function load() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      return raw ? Core.importBackup(raw) : null;
    } catch (e) {
      return null;
    }
  }
  function save() {
    if (!isDemo) localStorage.setItem(STORAGE_KEY, Core.exportBackup(project));
  }
  function $(id) { return document.getElementById(id); }
  function esc(text) {
    return String(text == null ? "" : text)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function setStatus(message) { $("status").textContent = message; }
  function numOrNull(value) {
    var n = parseInt(value, 10);
    return isNaN(n) ? null : n;
  }

  function render() {
    $("project-title").value = project.title;
    renderChapters();
    renderEntities();
    renderClaims();
    renderEvents();
    renderForeshadows();
    renderFindings();
    save();
  }

  function deleteButton(kind, id) {
    return '<button type="button" data-delete="' + kind + '" data-id="' +
      esc(id) + '">刪除</button>';
  }

  function renderChapters() {
    var chapters = project.chapters.slice().sort(function (a, b) {
      return a.number - b.number;
    });
    $("chapter-list").innerHTML = chapters.map(function (ch) {
      return '<div class="card"><strong>第 ' + ch.number + " 章 " +
        esc(ch.title) + '</strong> <span class="meta">hash ' +
        esc(ch.contentHash) + "・" + ch.paragraphs.length + " 段</span> " +
        deleteButton("chapters", ch.id) +
        ch.paragraphs.map(function (p) {
          return '<div class="evidence">[' + p.id + "] " + esc(p.text) + "</div>";
        }).join("") + "</div>";
    }).join("") || "<p>尚無章節。可匯入 TXT/Markdown，或載入示範。</p>";
  }

  function renderEntities() {
    $("entity-list").innerHTML = project.entities.map(function (e) {
      return '<div class="card"><strong>' + esc(e.canonicalName) +
        '</strong> <span class="meta">' + esc(e.type) +
        ((e.aliases || []).length ? "・別名：" + esc(e.aliases.join("、")) : "") +
        "</span> " + deleteButton("entities", e.id) + "</div>";
    }).join("") || "<p>尚無實體。</p>";
    $("claim-entity").innerHTML = project.entities.map(function (e) {
      return '<option value="' + esc(e.id) + '">' + esc(e.canonicalName) + "</option>";
    }).join("");
  }

  function renderClaims() {
    $("claim-list").innerHTML = project.claims.map(function (c) {
      var entity = Core.findEntity(project, c.entityId);
      return '<div class="card"><strong>' +
        esc(entity ? entity.canonicalName : c.entityId) + "</strong> " +
        esc(c.propertyKey) + " = " + esc(c.value) +
        ' <span class="meta">第 ' + (c.validFrom == null ? 1 : c.validFrom) +
        " 章起" + (c.validTo == null ? "" : "至第 " + c.validTo + " 章") +
        "・" + esc(c.status) + "</span> " + deleteButton("claims", c.id) + "</div>";
    }).join("") || "<p>尚無主張。</p>";
  }

  function renderEvents() {
    $("event-list").innerHTML = project.events.map(function (ev) {
      var names = (ev.participants || []).map(function (id) {
        var entity = Core.findEntity(project, id);
        return entity ? entity.canonicalName : id;
      });
      return '<div class="card"><strong>' + esc(ev.title) +
        '</strong> <span class="meta">第 ' + esc(ev.chapterNumber) + " 章" +
        (names.length ? "・參與：" + esc(names.join("、")) : "") +
        ((ev.tags || []).length ? "・標籤：" + esc(ev.tags.join("、")) : "") +
        ((ev.before || []).length ? "・before: " + esc(ev.before.join(",")) : "") +
        ((ev.after || []).length ? "・after: " + esc(ev.after.join(",")) : "") +
        "</span> " + deleteButton("events", ev.id) + "</div>";
    }).join("") || "<p>尚無事件。</p>";
  }

  function renderForeshadows() {
    $("foreshadow-list").innerHTML = project.foreshadows.map(function (f) {
      return '<div class="card"><strong>' + esc(f.title) +
        '</strong> <span class="meta">埋於第 ' + f.plantedChapter + " 章" +
        (f.expectedPayoffChapter == null
          ? ""
          : "・預計第 " + f.expectedPayoffChapter + " 章回收") +
        "・" + esc(f.status) + "</span> " +
        deleteButton("foreshadows", f.id) + "</div>";
    }).join("") || "<p>尚無伏筆。</p>";
  }

  function renderFindings() {
    $("finding-list").innerHTML = project.findings.map(function (f) {
      var evidence = (f.evidence || []).map(function (ev) {
        return '<div class="evidence">第 ' + esc(ev.chapterNumber) + " 章 [" +
          esc(ev.paragraphId) + "] " + esc(ev.exactQuote) + "</div>";
      }).join("");
      var options = Core.FINDING_STATES.map(function (state) {
        return '<option' + (state === f.state ? " selected" : "") + ">" +
          state + "</option>";
      }).join("");
      return '<div class="card"><span class="sev-' + esc(f.severity) + '">' +
        esc(f.severity) + '</span> <span class="meta">' + esc(f.ruleId) +
        "</span><div>" + esc(f.explanation) + "</div>" + evidence +
        '<label>狀態 <select data-finding-state="' + esc(f.id) + '">' +
        options + "</select></label></div>";
    }).join("") || "<p>尚無檢查結果。按「執行規則檢查」。</p>";
  }

  /* ---------------- wiring ---------------- */

  document.querySelectorAll("#tabs button").forEach(function (button) {
    button.addEventListener("click", function () {
      document.querySelectorAll("#tabs button").forEach(function (b) {
        b.classList.toggle("active", b === button);
      });
      document.querySelectorAll(".tab").forEach(function (tab) {
        tab.classList.toggle("active", tab.id === "tab-" + button.dataset.tab);
      });
    });
  });

  document.body.addEventListener("click", function (event) {
    var kind = event.target.dataset && event.target.dataset.delete;
    if (!kind) return;
    var id = event.target.dataset.id;
    project[kind] = project[kind].filter(function (item) { return item.id !== id; });
    render();
  });
  document.body.addEventListener("change", function (event) {
    var findingId = event.target.dataset && event.target.dataset.findingState;
    if (!findingId) return;
    project.findings.forEach(function (f) {
      if (f.id === findingId) f.state = event.target.value;
    });
    save();
  });

  $("project-title").addEventListener("change", function (event) {
    project.title = event.target.value;
    save();
  });

  function announceDemo() {
    setStatus("已載入 10 話示範並執行檢查：共 " + project.findings.length +
      " 個結果（刻意矛盾、合法變化與回憶豁免都在裡面）。");
  }

  if (isDemo) {
    $("btn-sample").hidden = true;
    $("btn-demo-reset").hidden = false;
    $("btn-demo-exit").hidden = false;
    $("demo-notice").hidden = false;
    document.title = "示範模式 — " + document.title;
    $("btn-demo-reset").addEventListener("click", function () {
      if (!window.confirm("重設示範？本分頁的修改將被清除；你的正式作品不受影響。")) return;
      project = makeDemo();
      render();
      announceDemo();
    });
  }

  $("btn-check").addEventListener("click", function () {
    project.findings = Core.runChecks(project);
    render();
    setStatus("規則檢查完成：共 " + project.findings.length + " 個結果。");
  });

  $("btn-export").addEventListener("click", function () {
    var blob = new Blob([Core.exportBackup(project)], { type: "application/json" });
    var link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = isDemo ? "story-continuity-demo-backup.json" : "story-continuity-backup.json";
    link.click();
    URL.revokeObjectURL(link.href);
  });

  $("import-backup").addEventListener("change", function (event) {
    var file = event.target.files[0];
    if (!file) return;
    file.text().then(function (text) {
      try {
        project = Core.importBackup(text);
        render();
        setStatus("備份匯入完成。");
      } catch (e) {
        setStatus(e.message);
      }
    });
  });

  $("import-chapters").addEventListener("change", function (event) {
    var files = Array.from(event.target.files);
    var next = Core.latestChapterNumber(project) + 1;
    Promise.all(files.map(function (file) {
      return file.text().then(function (text) {
        return { name: file.name, text: text };
      });
    })).then(function (loaded) {
      loaded.forEach(function (item, index) {
        var title = item.name.replace(/\.(txt|md)$/i, "");
        project.chapters.push(Core.makeChapter(next + index, title, item.text));
      });
      render();
      setStatus("已匯入 " + loaded.length + " 個章節檔。");
    });
  });

  $("chapter-form").addEventListener("submit", function (event) {
    event.preventDefault();
    var data = new FormData(event.target);
    project.chapters.push(Core.makeChapter(
      parseInt(data.get("number"), 10),
      data.get("title"),
      data.get("rawText")
    ));
    event.target.reset();
    render();
  });

  $("entity-form").addEventListener("submit", function (event) {
    event.preventDefault();
    var data = new FormData(event.target);
    project.entities.push({
      id: Core.uid("ent"),
      type: data.get("type"),
      canonicalName: data.get("canonicalName"),
      aliases: String(data.get("aliases") || "")
        .split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean)
    });
    event.target.reset();
    render();
  });

  $("claim-form").addEventListener("submit", function (event) {
    event.preventDefault();
    var data = new FormData(event.target);
    project.claims.push({
      id: Core.uid("claim"),
      entityId: data.get("entityId"),
      propertyKey: data.get("propertyKey"),
      value: data.get("value"),
      validFrom: numOrNull(data.get("validFrom")),
      validTo: numOrNull(data.get("validTo")),
      status: data.get("status")
    });
    event.target.reset();
    render();
  });

  $("event-form").addEventListener("submit", function (event) {
    event.preventDefault();
    var data = new FormData(event.target);
    var names = String(data.get("participants") || "")
      .split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean);
    var participants = names.map(function (name) {
      var entity = project.entities.find(function (e) {
        return Core.entityNames(e).indexOf(name) !== -1;
      });
      return entity ? entity.id : name;
    });
    project.events.push({
      id: Core.uid("ev"),
      title: data.get("title"),
      chapterNumber: numOrNull(data.get("chapterNumber")),
      participants: participants,
      location: null,
      before: [],
      after: [],
      tags: String(data.get("tags") || "")
        .split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean)
    });
    event.target.reset();
    render();
  });

  $("foreshadow-form").addEventListener("submit", function (event) {
    event.preventDefault();
    var data = new FormData(event.target);
    project.foreshadows.push({
      id: Core.uid("fore"),
      title: data.get("title"),
      plantedChapter: parseInt(data.get("plantedChapter"), 10),
      expectedPayoffChapter: numOrNull(data.get("expectedPayoffChapter")),
      status: data.get("status")
    });
    event.target.reset();
    render();
  });

  $("search-form").addEventListener("submit", function (event) {
    event.preventDefault();
    var query = new FormData(event.target).get("query");
    var results = Core.searchText(project, query);
    $("search-results").innerHTML = results.map(function (ref) {
      return '<div class="evidence">第 ' + ref.chapterNumber + " 章 [" +
        ref.paragraphId + "] " + esc(ref.exactQuote) + "</div>";
    }).join("") || "<p>找不到「" + esc(query) + "」。</p>";
  });

  $("btn-ai-pack").addEventListener("click", function () {
    var raw = $("ai-chapters").value.trim();
    var numbers = raw
      ? raw.split(/[,，]/).map(function (s) { return parseInt(s, 10); })
          .filter(function (n) { return !isNaN(n); })
      : null;
    $("ai-pack").value = Core.buildAnalysisPack(project, numbers);
    $("ai-pack").select();
  });

  $("btn-ai-import").addEventListener("click", function () {
    var result = Core.validateAiReturn($("ai-return").value, project);
    if (result.errors.length) {
      setStatus("回傳驗證失敗：" + result.errors.join("；"));
      return;
    }
    project.findings = project.findings.concat(result.findings);
    render();
    setStatus("已匯入 " + result.findings.length + " 個 AI 檢查結果（待確認）。");
  });

  render();
  if (isDemo) announceDemo();
})();
