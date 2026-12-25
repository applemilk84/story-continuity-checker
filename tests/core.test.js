/* Automated tests for the core rules. Run: node --test tests/*.test.js */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Core = require("../core.js");
const Sample = require("../sample.js");

function rules(findings) {
  return findings.map((f) => f.ruleId).sort();
}

test("sample project yields exactly the expected findings", () => {
  const project = Sample.buildSampleProject(Core);
  const findings = Core.runChecks(project);
  assert.deepEqual(rules(findings), Sample.EXPECTED_RULES.slice().sort());
});

test("legitimate change (learns to swim) is not flagged", () => {
  const project = Sample.buildSampleProject(Core);
  const findings = Core.runChecks(project);
  assert.ok(!findings.some((f) => f.explanation.includes("游泳")));
});

test("flashback of a dead character is not flagged", () => {
  const project = Sample.buildSampleProject(Core);
  const findings = Core.checkClaims(project);
  const death = findings.filter((f) => f.ruleId === "claim-keyword-conflict");
  assert.equal(death.length, 1);
  assert.equal(death[0].evidence[0].chapterNumber, 10);
});

test("every text finding carries source evidence", () => {
  const project = Sample.buildSampleProject(Core);
  for (const finding of Core.runChecks(project)) {
    if (finding.ruleId === "alias-spelling" ||
        finding.ruleId === "claim-keyword-conflict") {
      assert.ok(finding.evidence.length >= 1);
      assert.ok(finding.evidence[0].exactQuote.length > 0);
      assert.ok(finding.evidence[0].paragraphId);
    }
  }
});

test("alias shared by two entities is a definite conflict", () => {
  const project = Core.createProject("t");
  project.entities = [
    { id: "a", type: "character", canonicalName: "甲", aliases: ["小甲"] },
    { id: "b", type: "character", canonicalName: "乙", aliases: ["小甲"] }
  ];
  const findings = Core.checkAliases(project);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, "確定衝突");
});

test("event before/after cycle is detected", () => {
  const project = Core.createProject("t");
  project.events = [
    { id: "e1", title: "一", before: ["e2"], after: [] },
    { id: "e2", title: "二", before: [], after: ["e1"] },
    { id: "e3", title: "三", before: ["e1"], after: [] }
  ];
  // e1->e2 and e1->e2 again (after), e3->e1: no cycle.
  assert.equal(Core.checkEventCycles(project).length, 0);
  project.events[1].before = ["e1"];
  assert.equal(Core.checkEventCycles(project).length, 1);
});

test("overlapping claims conflict; time-scoped change does not", () => {
  const project = Core.createProject("t");
  project.entities = [
    { id: "a", type: "character", canonicalName: "甲", aliases: [] }
  ];
  project.claims = [
    { id: "c1", entityId: "a", propertyKey: "eye", value: "黑",
      validFrom: 1, validTo: 5, status: "approved" },
    { id: "c2", entityId: "a", propertyKey: "eye", value: "藍",
      validFrom: 6, validTo: null, status: "approved" }
  ];
  assert.equal(Core.checkClaims(project).length, 0);
  project.claims[0].validTo = null;
  assert.equal(Core.checkClaims(project).length, 1);
});

test("pending claims are ignored by checks", () => {
  const project = Core.createProject("t");
  project.entities = [
    { id: "a", type: "character", canonicalName: "甲", aliases: [] }
  ];
  project.claims = [
    { id: "c1", entityId: "a", propertyKey: "eye", value: "黑",
      validFrom: 1, validTo: null, status: "approved" },
    { id: "c2", entityId: "a", propertyKey: "eye", value: "藍",
      validFrom: 1, validTo: null, status: "pending" }
  ];
  assert.equal(Core.checkClaims(project).length, 0);
});

test("overdue foreshadow is a reminder, not an error", () => {
  const project = Core.createProject("t");
  project.chapters = [Core.makeChapter(10, "十", "內文")];
  project.foreshadows = [
    { id: "f1", title: "鑰匙", plantedChapter: 2,
      expectedPayoffChapter: 8, status: "未回收" },
    { id: "f2", title: "帽子", plantedChapter: 3,
      expectedPayoffChapter: 8, status: "已回收" },
    { id: "f3", title: "謎", plantedChapter: 3,
      expectedPayoffChapter: null, status: "未回收" }
  ];
  const findings = Core.checkForeshadows(project);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, "提醒");
});

test("chapter hashing and paragraph splitting", () => {
  const chapter = Core.makeChapter(1, "一", "第一段。\n\n第二段。");
  assert.equal(chapter.paragraphs.length, 2);
  assert.equal(chapter.paragraphs[1].id, "p2");
  assert.equal(chapter.contentHash, Core.hashContent("第一段。\n\n第二段。"));
});

test("backup export/import round-trips and validates", () => {
  const project = Sample.buildSampleProject(Core);
  const restored = Core.importBackup(Core.exportBackup(project));
  assert.equal(restored.entities.length, project.entities.length);
  assert.equal(restored.chapters.length, 10);
  assert.deepEqual(rules(Core.runChecks(restored)),
    Sample.EXPECTED_RULES.slice().sort());
  assert.throws(() => Core.importBackup("{not json"), /解析失敗/);
  assert.throws(() => Core.importBackup('{"entities":[]}'), /驗證失敗/);
});

test("search finds paragraphs with source refs", () => {
  const project = Sample.buildSampleProject(Core);
  const results = Core.searchText(project, "銀鑰匙");
  assert.ok(results.length >= 3);
  assert.ok(results.every((r) => r.exactQuote.includes("銀鑰匙")));
});

test("AI analysis pack contains claims, chapters and return format", () => {
  const project = Sample.buildSampleProject(Core);
  const pack = Core.buildAnalysisPack(project, [1, 2]);
  assert.ok(pack.includes("林小滿"));
  assert.ok(pack.includes("ability:swimming"));
  assert.ok(pack.includes("第 1 章"));
  assert.ok(!pack.includes("第 10 章"));
  assert.ok(pack.includes('"findings"'));
});

test("AI return validation accepts good and rejects bad payloads", () => {
  const good = Core.validateAiReturn(JSON.stringify({
    findings: [{
      ruleId: "ai-semantic", severity: "可能衝突",
      explanation: "動機不一致",
      evidence: [{ chapterNumber: 2, paragraphId: "p1", exactQuote: "原文" }]
    }]
  }));
  assert.deepEqual(good.errors, []);
  assert.equal(good.findings.length, 1);
  assert.equal(good.findings[0].state, "待確認");

  const bad = Core.validateAiReturn('{"findings":[{"severity":"嚴重"}]}');
  assert.ok(bad.errors.length >= 1);
  assert.equal(Core.validateAiReturn("nope").findings.length, 0);
});

test("BOM and CRLF are normalized in chapters and paragraphs", () => {
  const chapter = Core.makeChapter(1, "一", "\uFEFF第一段。\r\n\r\n第二段。\r\n第三行。");
  assert.equal(chapter.paragraphs.length, 2);
  assert.equal(chapter.paragraphs[0].text, "第一段。");
  assert.equal(chapter.paragraphs[1].text, "第二段。\n第三行。");
  assert.equal(chapter.contentHash, Core.hashContent("第一段。\n\n第二段。\n第三行。"));
});

test("iterative event cycle check handles large graphs without stack overflow", () => {
  const project = Core.createProject("large");
  const count = 5000;
  for (let i = 0; i < count; i++) {
    project.events.push({
      id: "e" + i,
      title: "ev" + i,
      before: i + 1 < count ? ["e" + (i + 1)] : [],
      after: []
    });
  }
  assert.equal(Core.checkEventCycles(project).length, 0);
  project.events[count - 1].before.push("e0");
  assert.equal(Core.checkEventCycles(project).length, 1);
});

test("validateProject rejects malformed events, foreshadows, findings and aliases", () => {
  const base = { entities: [], claims: [], chapters: [], events: [], foreshadows: [] };
  assert.ok(Core.validateProject({ ...base, events: [{ id: "e1" }] }).length > 0);
  assert.ok(Core.validateProject({ ...base, foreshadows: [{ id: "f1", title: "t", status: "bad" }] }).length > 0);
  assert.ok(Core.validateProject({ ...base, findings: "nope" }).length > 0);
  assert.ok(Core.validateProject({
    ...base,
    entities: [{ id: "a", type: "character", canonicalName: "甲", aliases: "not-array" }]
  }).length > 0);
});

test("AI return quote verification flags fabricated quotes", () => {
  const project = Sample.buildSampleProject(Core);
  const res = Core.validateAiReturn(JSON.stringify({
    findings: [
      {
        ruleId: "ai-semantic", severity: "可能衝突",
        explanation: "測試真實引句",
        evidence: [{ chapterNumber: 1, paragraphId: "p1", exactQuote: "林小滿站在霧港的碼頭邊" }]
      },
      {
        ruleId: "ai-semantic", severity: "可能衝突",
        explanation: "測試偽造引句",
        evidence: [{ chapterNumber: 1, paragraphId: "p1", exactQuote: "這句話根本不存在" }]
      }
    ]
  }), project);
  assert.deepEqual(res.errors, []);
  assert.equal(res.warnings.length, 1);
  assert.ok(!res.findings[0].explanation.includes("警告"));
  assert.ok(res.findings[1].explanation.includes("引句未在原文找到"));
});
