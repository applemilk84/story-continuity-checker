/*
 * story-continuity-checker core logic.
 *
 * Pure, dependency-free data model + rule checks. Runs in the browser
 * (window.StoryCore) and under Node (module.exports) for tests.
 *
 * Model notes:
 * - A Claim is a time-scoped assertion ("X cannot swim, chapters 1-5"),
 *   not a current value, so legitimate change over time is not flagged.
 * - Every Finding carries SourceRef evidence (chapter, paragraph, quote).
 */
(function (global) {
  "use strict";

  var ENTITY_TYPES = ["character", "item", "place", "faction", "concept"];
  var CLAIM_STATUSES = ["pending", "approved", "rejected", "superseded"];
  var FORESHADOW_STATUSES = ["未回收", "部分", "已回收", "取消", "刻意開放"];
  var SEVERITIES = ["確定衝突", "可能衝突", "資訊不足", "提醒"];
  var FINDING_STATES = ["待確認", "確認矛盾", "刻意安排", "誤報", "已修正"];

  var _counter = 0;
  function uid(prefix) {
    _counter += 1;
    return (prefix || "id") + "-" + Date.now().toString(36) + "-" + _counter;
  }

  function hashContent(text) {
    // FNV-1a 32-bit, hex. Stable across runs; not cryptographic.
    var hash = 0x811c9dc5;
    for (var i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return ("00000000" + hash.toString(16)).slice(-8);
  }

  function normalizeText(text) {
    return String(text || "")
      .replace(/^\uFEFF/, "")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n");
  }

  function splitParagraphs(rawText) {
    return normalizeText(rawText)
      .split(/\n\s*\n/)
      .map(function (p) { return p.trim(); })
      .filter(function (p) { return p.length > 0; })
      .map(function (text, index) {
        return { id: "p" + (index + 1), text: text };
      });
  }

  function createProject(title) {
    return {
      version: 1,
      title: title || "未命名作品",
      entities: [],
      claims: [],
      chapters: [],
      events: [],
      foreshadows: [],
      findings: []
    };
  }

  function makeChapter(number, title, rawText) {
    var clean = normalizeText(rawText);
    return {
      id: uid("ch"),
      number: number,
      title: title || ("第 " + number + " 章"),
      rawText: clean,
      contentHash: hashContent(clean),
      paragraphs: splitParagraphs(clean)
    };
  }

  function refreshChapter(chapter) {
    chapter.rawText = normalizeText(chapter.rawText);
    chapter.contentHash = hashContent(chapter.rawText);
    chapter.paragraphs = splitParagraphs(chapter.rawText);
    return chapter;
  }

  function entityNames(entity) {
    return [entity.canonicalName].concat(entity.aliases || []).filter(Boolean);
  }

  function findEntity(project, entityId) {
    return project.entities.find(function (e) { return e.id === entityId; }) || null;
  }

  function latestChapterNumber(project) {
    return project.chapters.reduce(function (max, ch) {
      return Math.max(max, ch.number || 0);
    }, 0);
  }

  function sourceRef(chapter, paragraph) {
    return {
      chapterId: chapter.id,
      chapterNumber: chapter.number,
      paragraphId: paragraph.id,
      exactQuote: paragraph.text
    };
  }

  function makeFinding(ruleId, severity, explanation, evidence) {
    return {
      id: uid("find"),
      ruleId: ruleId,
      severity: severity,
      explanation: explanation,
      evidence: evidence || [],
      state: "待確認"
    };
  }

  function searchText(project, query) {
    var results = [];
    if (!query) return results;
    project.chapters.forEach(function (chapter) {
      chapter.paragraphs.forEach(function (paragraph) {
        if (paragraph.text.indexOf(query) !== -1) {
          results.push(sourceRef(chapter, paragraph));
        }
      });
    });
    return results;
  }

  /* ---------------- Rule 1: alias conflicts / spelling variants -------- */

  function editDistanceOne(a, b) {
    if (a.length !== b.length) return false;
    var diff = 0;
    for (var i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) diff += 1;
      if (diff > 1) return false;
    }
    return diff === 1;
  }

  function checkAliases(project) {
    var findings = [];
    var ownerByName = {};
    project.entities.forEach(function (entity) {
      entityNames(entity).forEach(function (name) {
        if (ownerByName[name] && ownerByName[name] !== entity.id) {
          var other = findEntity(project, ownerByName[name]);
          findings.push(makeFinding(
            "alias-conflict", "確定衝突",
            "名稱「" + name + "」同時屬於「" +
              (other ? other.canonicalName : ownerByName[name]) +
              "」與「" + entity.canonicalName + "」，別名衝突。",
            searchText(project, name).slice(0, 3)
          ));
        } else {
          ownerByName[name] = entity.id;
        }
      });
    });

    // Spelling variants in the text. Chinese has no word boundaries, so
    // this is deliberately conservative: canonical character names only,
    // the variant must share the first character, differ in exactly one
    // later character, and start a clause (preceded by punctuation or
    // the paragraph start) so ordinary word sequences are not flagged.
    var known = {};
    project.entities
      .filter(function (entity) { return entity.type === "character"; })
      .forEach(function (entity) {
        entityNames(entity).forEach(function (name) { known[name] = entity; });
      });
    var names = project.entities
      .filter(function (entity) { return entity.type === "character"; })
      .map(function (entity) { return entity.canonicalName; })
      .filter(function (n) { return n && n.length >= 2; });
    var reported = {};
    project.chapters.forEach(function (chapter) {
      chapter.paragraphs.forEach(function (paragraph) {
        names.forEach(function (name) {
          for (var i = 0; i + name.length <= paragraph.text.length; i++) {
            var slice = paragraph.text.slice(i, i + name.length);
            if (known[slice]) continue;
            if (slice[0] !== name[0]) continue;
            var before = i === 0 ? "" : paragraph.text[i - 1];
            if (before && "。！？「『、，；：\n ".indexOf(before) === -1) continue;
            if (editDistanceOne(slice, name) && !reported[slice]) {
              reported[slice] = true;
              findings.push(makeFinding(
                "alias-spelling", "可能衝突",
                "原文出現「" + slice + "」，與「" + known[name].canonicalName +
                  "」的名稱「" + name + "」只差一字，可能是姓名拼法不一致。",
                [sourceRef(chapter, paragraph)]
              ));
            }
          }
        });
      });
    });
    return findings;
  }

  /* ---------------- Rule 2: event order cycles ------------------------- */

  function checkEventCycles(project) {
    var findings = [];
    var byId = {};
    project.events.forEach(function (ev) { byId[ev.id] = ev; });
    // Edge A -> B means A happens before B.
    var edges = {};
    project.events.forEach(function (ev) {
      edges[ev.id] = edges[ev.id] || [];
      (ev.before || []).forEach(function (otherId) {
        if (byId[otherId]) edges[ev.id].push(otherId);
      });
      (ev.after || []).forEach(function (otherId) {
        if (byId[otherId]) {
          edges[otherId] = edges[otherId] || [];
          edges[otherId].push(ev.id);
        }
      });
    });

    // Iterative DFS to avoid call-stack overflow on large event graphs.
    var state = {}; // 0 unvisited, 1 in stack, 2 done
    var stack = [];
    var stackPos = {};
    var reportedCycles = {};
    project.events.forEach(function (startEv) {
      if (state[startEv.id]) return;
      state[startEv.id] = 1;
      stackPos[startEv.id] = stack.length;
      stack.push(startEv.id);
      var frames = [{ id: startEv.id, idx: 0 }];
      while (frames.length > 0) {
        var top = frames[frames.length - 1];
        var nextList = edges[top.id] || [];
        if (top.idx >= nextList.length) {
          frames.pop();
          stack.pop();
          delete stackPos[top.id];
          state[top.id] = 2;
          continue;
        }
        var next = nextList[top.idx];
        top.idx += 1;
        if (state[next] === 1) {
          var cycle = stack.slice(stackPos[next]).concat(next);
          var key = cycle.slice().sort().join(",");
          if (!reportedCycles[key]) {
            reportedCycles[key] = true;
            var titles = cycle.map(function (cid) {
              return byId[cid] ? byId[cid].title : cid;
            });
            findings.push(makeFinding(
              "event-cycle", "確定衝突",
              "事件時間順序形成循環：" + titles.join(" → ") +
                "。before/after 關係互相矛盾。",
              []
            ));
          }
        } else if (!state[next]) {
          state[next] = 1;
          stackPos[next] = stack.length;
          stack.push(next);
          frames.push({ id: next, idx: 0 });
        }
      }
    });
    return findings;
  }

  /* ---------------- Rule 3: claim conflicts ---------------------------- */

  function claimRange(claim) {
    return {
      from: claim.validFrom == null ? 1 : claim.validFrom,
      to: claim.validTo == null ? Infinity : claim.validTo
    };
  }

  function rangesOverlap(a, b) {
    return a.from <= b.to && b.from <= a.to;
  }

  // Negation/ability claims vs later positive keywords in the text.
  var KEYWORD_CONFLICTS = [
    { claim: ["不會游泳", "怕水", "不能游泳"], text: ["游泳", "下水", "潛水"] },
    { claim: ["死亡", "已死", "過世", "去世"], text: ["說話", "走來", "出現", "笑著", "開口"] },
    { claim: ["失明", "看不見"], text: ["看見", "看著", "望著"] },
    { claim: ["失去記憶", "失憶"], text: ["想起", "記得", "回憶起"] },
    { claim: ["不會飛", "不能飛"], text: ["飛起", "飛向", "騰空"] },
    { claim: ["不能說話", "失聲"], text: ["說話", "開口", "喊道"] }
  ];
  var MEMORY_MARKERS = ["回憶", "想起", "夢中", "夢裡", "照片", "遺像", "從前", "當年", "幻影"];
  var TRANSITION_MARKERS = ["學會", "康復", "復活", "訓練", "治好", "恢復", "突破", "覺醒"];

  function hasTransitionEvent(project, entityId, fromChapter, toChapter) {
    return project.events.some(function (ev) {
      var chapter = ev.chapterNumber == null ? ev.chapter : ev.chapterNumber;
      if (chapter == null || chapter < fromChapter || chapter > toChapter) {
        return false;
      }
      var participants = ev.participants || [];
      if (participants.indexOf(entityId) === -1) return false;
      var tags = (ev.tags || []).join(" ");
      var title = ev.title || "";
      return /transition|learning|recovery/.test(tags) ||
        TRANSITION_MARKERS.some(function (m) { return title.indexOf(m) !== -1; });
    });
  }

  function checkClaims(project) {
    var findings = [];
    var approved = project.claims.filter(function (c) {
      return c.status === "approved";
    });

    // 3a. Overlapping approved claims with different values.
    for (var i = 0; i < approved.length; i++) {
      for (var j = i + 1; j < approved.length; j++) {
        var a = approved[i], b = approved[j];
        if (a.entityId !== b.entityId || a.propertyKey !== b.propertyKey) continue;
        if (String(a.value) === String(b.value)) continue;
        if (!rangesOverlap(claimRange(a), claimRange(b))) continue;
        var entity = findEntity(project, a.entityId);
        findings.push(makeFinding(
          "claim-overlap", "確定衝突",
          "「" + (entity ? entity.canonicalName : a.entityId) + "」的「" +
            a.propertyKey + "」在重疊時段有兩個主張：「" + a.value +
            "」與「" + b.value + "」。若是合法變化，請把舊主張的 validTo " +
            "設為變化前一章，或將其標為 superseded。",
          []
        ));
      }
    }

    // 3b. Ability/status claim vs later chapter keywords, with no
    // transition event in between. Memory/flashback mentions are exempt.
    approved.forEach(function (claim) {
      var entity = findEntity(project, claim.entityId);
      if (!entity) return;
      var range = claimRange(claim);
      KEYWORD_CONFLICTS.forEach(function (rule) {
        var claimHit = rule.claim.some(function (kw) {
          return String(claim.value).indexOf(kw) !== -1;
        });
        if (!claimHit) return;
        project.chapters.forEach(function (chapter) {
          if (chapter.number < range.from || chapter.number > range.to) return;
          chapter.paragraphs.forEach(function (paragraph) {
            var mentionsEntity = entityNames(entity).some(function (name) {
              return paragraph.text.indexOf(name) !== -1;
            });
            if (!mentionsEntity) return;
            var keywordHit = rule.text.some(function (kw) {
              var at = paragraph.text.indexOf(kw);
              while (at !== -1) {
                var before = paragraph.text.slice(Math.max(0, at - 3), at);
                if (!/[不沒怕未]/.test(before)) return true;
                at = paragraph.text.indexOf(kw, at + 1);
              }
              return false;
            });
            if (!keywordHit) return;
            var isMemory = MEMORY_MARKERS.some(function (m) {
              return paragraph.text.indexOf(m) !== -1;
            });
            if (isMemory) return;
            if (hasTransitionEvent(project, entity.id, range.from, chapter.number)) {
              return;
            }
            findings.push(makeFinding(
              "claim-keyword-conflict", "可能衝突",
              "「" + entity.canonicalName + "」的主張「" + claim.propertyKey +
                " = " + claim.value + "」（第 " + range.from + " 章起）" +
                "與第 " + chapter.number + " 章原文關鍵詞衝突，" +
                "且期間沒有過渡事件（學習／康復／復活等）。",
              [sourceRef(chapter, paragraph)]
            ));
          });
        });
      });
    });
    return findings;
  }

  /* ---------------- Rule 4: foreshadow payoff reminders ---------------- */

  function checkForeshadows(project) {
    var findings = [];
    var latest = latestChapterNumber(project);
    project.foreshadows.forEach(function (f) {
      if (f.expectedPayoffChapter == null) return;
      if (f.status !== "未回收" && f.status !== "部分") return;
      if (f.expectedPayoffChapter < latest) {
        findings.push(makeFinding(
          "foreshadow-overdue", "提醒",
          "伏筆「" + f.title + "」預計第 " + f.expectedPayoffChapter +
            " 章回收，目前已寫到第 " + latest + " 章，狀態仍為「" +
            f.status + "」。這是提醒，不是錯誤。",
          []
        ));
      }
    });
    return findings;
  }

  function runChecks(project) {
    return []
      .concat(checkAliases(project))
      .concat(checkEventCycles(project))
      .concat(checkClaims(project))
      .concat(checkForeshadows(project));
  }

  /* ---------------- Backup / AI analysis pack -------------------------- */

  function exportBackup(project) {
    return JSON.stringify(project, null, 2);
  }

  function validateProject(data) {
    var errors = [];
    if (!data || typeof data !== "object") return ["備份不是 JSON 物件"];
    ["entities", "claims", "chapters", "events", "foreshadows"].forEach(function (key) {
      if (!Array.isArray(data[key])) errors.push("缺少陣列欄位：" + key);
    });
    if (errors.length) return errors;
    data.entities.forEach(function (e, i) {
      if (!e || typeof e !== "object" || !e.id || !e.canonicalName) {
        errors.push("entities[" + i + "] 缺少 id/canonicalName");
        return;
      }
      if (ENTITY_TYPES.indexOf(e.type) === -1) {
        errors.push("entities[" + i + "] type 不合法：" + e.type);
      }
      if (e.aliases != null && !Array.isArray(e.aliases)) {
        errors.push("entities[" + i + "] aliases 必須是陣列");
      }
    });
    data.claims.forEach(function (c, i) {
      if (!c || typeof c !== "object" || !c.entityId || !c.propertyKey) {
        errors.push("claims[" + i + "] 缺少 entityId/propertyKey");
        return;
      }
      if (CLAIM_STATUSES.indexOf(c.status) === -1) {
        errors.push("claims[" + i + "] status 不合法：" + c.status);
      }
    });
    data.chapters.forEach(function (ch, i) {
      if (!ch || typeof ch !== "object" || typeof ch.number !== "number" || typeof ch.rawText !== "string") {
        errors.push("chapters[" + i + "] 缺少 number/rawText");
      }
    });
    data.events.forEach(function (ev, i) {
      if (!ev || typeof ev !== "object" || !ev.id || !ev.title) {
        errors.push("events[" + i + "] 缺少 id/title");
        return;
      }
      ["before", "after", "participants", "tags"].forEach(function (field) {
        if (ev[field] != null && !Array.isArray(ev[field])) {
          errors.push("events[" + i + "]." + field + " 必須是陣列");
        }
      });
    });
    data.foreshadows.forEach(function (f, i) {
      if (!f || typeof f !== "object" || !f.id || !f.title) {
        errors.push("foreshadows[" + i + "] 缺少 id/title");
        return;
      }
      if (f.status != null && FORESHADOW_STATUSES.indexOf(f.status) === -1) {
        errors.push("foreshadows[" + i + "] status 不合法：" + f.status);
      }
    });
    if (data.findings != null) {
      if (!Array.isArray(data.findings)) {
        errors.push("findings 必須是陣列");
      } else {
        data.findings.forEach(function (f, i) {
          if (!f || typeof f !== "object" || typeof f.explanation !== "string") {
            errors.push("findings[" + i + "] 缺少 explanation");
            return;
          }
          if (SEVERITIES.indexOf(f.severity) === -1) {
            errors.push("findings[" + i + "] severity 不合法：" + f.severity);
          }
          if (f.state != null && FINDING_STATES.indexOf(f.state) === -1) {
            errors.push("findings[" + i + "] state 不合法：" + f.state);
          }
        });
      }
    }
    return errors;
  }

  function importBackup(jsonText) {
    var data;
    try {
      data = JSON.parse(jsonText);
    } catch (e) {
      throw new Error("備份 JSON 解析失敗：" + e.message);
    }
    var errors = validateProject(data);
    if (errors.length) throw new Error("備份驗證失敗：" + errors.join("；"));
    var project = createProject(data.title);
    project.entities = data.entities;
    project.claims = data.claims;
    project.events = data.events;
    project.foreshadows = data.foreshadows;
    project.findings = Array.isArray(data.findings) ? data.findings : [];
    project.chapters = data.chapters.map(function (ch) {
      return refreshChapter({
        id: ch.id || uid("ch"),
        number: ch.number,
        title: ch.title || ("第 " + ch.number + " 章"),
        rawText: ch.rawText,
        contentHash: "",
        paragraphs: []
      });
    });
    return project;
  }

  var AI_RETURN_FORMAT = [
    "請只回傳 JSON，格式如下：",
    "{",
    '  "findings": [',
    "    {",
    '      "ruleId": "ai-semantic",',
    '      "severity": "確定衝突 | 可能衝突 | 資訊不足 | 提醒",',
    '      "explanation": "矛盾說明",',
    '      "evidence": [',
    '        {"chapterNumber": 1, "paragraphId": "p1", "exactQuote": "原文引句"}',
    "      ]",
    "    }",
    "  ]",
    "}"
  ].join("\n");

  function buildAnalysisPack(project, chapterNumbers) {
    var selected = project.chapters.filter(function (ch) {
      return !chapterNumbers || chapterNumbers.indexOf(ch.number) !== -1;
    });
    var lines = [];
    lines.push("# 劇情連貫性分析包：《" + project.title + "》");
    lines.push("");
    lines.push("請檢查以下章節與設定主張之間是否有語意層面的矛盾。");
    lines.push("合法變化（有學習／康復等過渡）與回憶段落不要誤報。");
    lines.push("");
    lines.push("## 角色與設定主張（Claim）");
    project.entities.forEach(function (entity) {
      lines.push("- " + entity.canonicalName + "（" + entity.type + "）" +
        ((entity.aliases || []).length ? "，別名：" + entity.aliases.join("、") : ""));
      project.claims
        .filter(function (c) { return c.entityId === entity.id && c.status === "approved"; })
        .forEach(function (c) {
          lines.push("  - " + c.propertyKey + " = " + c.value +
            "（第 " + (c.validFrom == null ? 1 : c.validFrom) + " 章起" +
            (c.validTo == null ? "" : "，至第 " + c.validTo + " 章") + "）");
        });
    });
    lines.push("");
    lines.push("## 伏筆");
    project.foreshadows.forEach(function (f) {
      lines.push("- " + f.title + "（埋於第 " + f.plantedChapter + " 章" +
        (f.expectedPayoffChapter == null
          ? ""
          : "，預計第 " + f.expectedPayoffChapter + " 章回收") +
        "，狀態：" + f.status + "）");
    });
    lines.push("");
    lines.push("## 章節原文");
    selected.forEach(function (chapter) {
      lines.push("");
      lines.push("### 第 " + chapter.number + " 章 " + chapter.title);
      chapter.paragraphs.forEach(function (paragraph) {
        lines.push("[" + paragraph.id + "] " + paragraph.text);
      });
    });
    lines.push("");
    lines.push("## 回傳格式");
    lines.push(AI_RETURN_FORMAT);
    return lines.join("\n");
  }

  function quoteExistsInProject(project, ev) {
    var quote = ev.exactQuote;
    if (!quote) return false;
    var targets = project.chapters.filter(function (ch) {
      if (ev.chapterId != null) return ch.id === ev.chapterId;
      if (ev.chapterNumber != null) return ch.number === ev.chapterNumber;
      return true;
    });
    return targets.some(function (ch) {
      return (ch.rawText || "").indexOf(quote) !== -1;
    });
  }

  function validateAiReturn(jsonText, project) {
    var data;
    try {
      data = JSON.parse(jsonText);
    } catch (e) {
      return { errors: ["回傳 JSON 解析失敗：" + e.message], warnings: [], findings: [] };
    }
    var errors = [];
    var warnings = [];
    if (!data || !Array.isArray(data.findings)) {
      return { errors: ["回傳格式必須是 {\"findings\": [...]}"], warnings: [], findings: [] };
    }
    var findings = [];
    data.findings.forEach(function (raw, i) {
      if (!raw || typeof raw.explanation !== "string" || !raw.explanation) {
        errors.push("findings[" + i + "] 缺少 explanation");
        return;
      }
      if (SEVERITIES.indexOf(raw.severity) === -1) {
        errors.push("findings[" + i + "] severity 不合法：" + raw.severity);
        return;
      }
      var evidence = Array.isArray(raw.evidence) ? raw.evidence : [];
      var unverified = false;
      evidence.forEach(function (ev, j) {
        if (!ev || typeof ev.exactQuote !== "string") {
          errors.push("findings[" + i + "].evidence[" + j + "] 缺少 exactQuote");
          return;
        }
        if (project && !quoteExistsInProject(project, ev)) {
          unverified = true;
          warnings.push("findings[" + i + "].evidence[" + j + "] 引句未在原文找到");
        }
      });
      var explanation = unverified
        ? raw.explanation + "【警告：引句未在原文找到，請人工查證】"
        : raw.explanation;
      findings.push(makeFinding(
        raw.ruleId || "ai-semantic", raw.severity, explanation, evidence
      ));
    });
    return { errors: errors, warnings: warnings, findings: findings };
  }

  var api = {
    ENTITY_TYPES: ENTITY_TYPES,
    CLAIM_STATUSES: CLAIM_STATUSES,
    FORESHADOW_STATUSES: FORESHADOW_STATUSES,
    SEVERITIES: SEVERITIES,
    FINDING_STATES: FINDING_STATES,
    uid: uid,
    hashContent: hashContent,
    splitParagraphs: splitParagraphs,
    createProject: createProject,
    makeChapter: makeChapter,
    refreshChapter: refreshChapter,
    entityNames: entityNames,
    findEntity: findEntity,
    latestChapterNumber: latestChapterNumber,
    searchText: searchText,
    checkAliases: checkAliases,
    checkEventCycles: checkEventCycles,
    checkClaims: checkClaims,
    checkForeshadows: checkForeshadows,
    runChecks: runChecks,
    exportBackup: exportBackup,
    importBackup: importBackup,
    validateProject: validateProject,
    buildAnalysisPack: buildAnalysisPack,
    validateAiReturn: validateAiReturn
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  global.StoryCore = api;
})(typeof window !== "undefined" ? window : globalThis);
