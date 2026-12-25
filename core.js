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
    // this trades recall for precision:
    // - Common words are never flagged (小心/小姐/星空/星星 ...), even
    //   when they differ from a two-character name by one character.
    // - Names of 3+ characters: one character different (including the
    //   surname/first character, e.g. 陳小滿 -> 晨小滿), anywhere in the
    //   sentence. Three-character collisions with ordinary words are
    //   rare, and the exclusion list covers the common ones.
    // - Two-character names are far noisier: same first character and
    //   a name-like context only (dialogue label "X：", honorific
    //   suffix, or clause start + optional adverb + speech/action
    //   verb). A two-character typo mid-sentence will be missed.
    // - Transposed names (春小 for 小春) are flagged in name-like
    //   contexts only.
    // - All slicing is by code point (Array.from), so rare characters
    //   outside the BMP (surrogate pairs) are not split.
    var COMMON_WORDS = {};
    [
      "中午", "丹法", "事情", "井泉", "人們", "今天", "仙法", "做法",
      "傘店", "公園", "兵法", "冬天", "冬雪", "冰雪", "刀店", "刀法",
      "劍店", "劍法", "功法", "勇者", "包店", "句法", "吃法", "同學",
      "名店", "唱法", "商店", "問題", "喝法", "器法", "地方", "夏天",
      "夏日", "大事", "大人", "大傘", "大兔", "大冊", "大刀", "大列",
      "大劇", "大劍", "大包", "大卷", "大句", "大叫", "大吃", "大名",
      "大哭", "大喊", "大喜", "大喝", "大園", "大土", "大地", "大堂",
      "大場", "大夜", "大天", "大姓", "大字", "大學", "大宮", "大家",
      "大屋", "大山", "大帽", "大床", "大廳", "大弓", "大影", "大忙",
      "大怒", "大怕", "大恨", "大悲", "大想", "大愛", "大戲", "大房",
      "大扇", "大排", "大文", "大旗", "大早", "大晚", "大晶", "大書",
      "大木", "大本", "大杯", "大果", "大校", "大桌", "大椅", "大槍",
      "大樓", "大樹", "大歌", "大段", "大殿", "大水", "大海", "大火",
      "大熊", "大燈", "大燭", "大牛", "大狗", "大狼", "大玉", "大珠",
      "大班", "大琴", "大瓶", "大甲", "大畫", "大盒", "大盤", "大盾",
      "大看", "大睡", "大石", "大碗", "大窗", "大章", "大笑", "大笛",
      "大箭", "大箱", "大節", "大篇", "大簫", "大組", "大羊", "大聲",
      "大聽", "大舞", "大花", "大草", "大葉", "大虎", "大號", "大蛇",
      "大蜂", "大蝦", "大蝶", "大蟲", "大蟹", "大蟻", "大行", "大衣",
      "大袋", "大褲", "大襪", "大詞", "大詩", "大話", "大說", "大豬",
      "大貓", "大貝", "大走", "大跑", "大跳", "大金", "大鏡", "大鐘",
      "大鑽", "大門", "大閒", "大閣", "大院", "大隊", "大雞", "大雨",
      "大鞋", "大頁", "大風", "大館", "大馬", "大驚", "大魚", "大鳥",
      "大鴨", "大鵝", "大鹿", "大鼓", "大鼠", "大龍", "天氣", "天空",
      "太陽", "女子", "妖法", "姓店", "字店", "字法", "學園", "學校",
      "學法", "寫法", "寶法", "小丁", "小事", "小人", "小任", "小何",
      "小余", "小侯", "小傅", "小傷", "小刀", "小史", "小吃", "小名",
      "小吳", "小呂", "小周", "小哥", "小唐", "小嘴", "小坐", "小城",
      "小夏", "小妹", "小姐", "小姓", "小姚", "小姜", "小孔", "小字",
      "小孟", "小孩", "小孫", "小學", "小宋", "小尹", "小屋", "小山",
      "小島", "小崔", "小巷", "小常", "小床", "小店", "小康", "小廖",
      "小弟", "小張", "小彭", "小徐", "小心", "小戴", "小房", "小手",
      "小文", "小方", "小於", "小易", "小時", "小書", "小曹", "小曾",
      "小朱", "小李", "小杜", "小杯", "小林", "小桌", "小梁", "小椅",
      "小樓", "小樹", "小橋", "小步", "小武", "小段", "小毛", "小氣",
      "小江", "小汪", "小沈", "小河", "小海", "小湯", "小潘", "小熊",
      "小燈", "小狗", "小王", "小田", "小白", "小盤", "小盧", "小眼",
      "小睡", "小石", "小碗", "小秦", "小程", "小窗", "小節", "小組",
      "小羅", "小聲", "小胡", "小腳", "小臉", "小船", "小花", "小范",
      "小草", "小莫", "小萬", "小葉", "小董", "小蔡", "小蔣", "小蕭",
      "小薛", "小蘇", "小袁", "小許", "小說", "小謝", "小譚", "小貓",
      "小費", "小賀", "小賈", "小賴", "小跑", "小路", "小車", "小邱",
      "小邵", "小郝", "小郭", "小鄒", "小鄧", "小鄭", "小金", "小錢",
      "小鍾", "小鎮", "小門", "小閻", "小院", "小陳", "小陸", "小隊",
      "小雨", "小雪", "小雷", "小韓", "小顧", "小風", "小馬", "小馮",
      "小高", "小魏", "小鳥", "小黃", "小黎", "小龍", "小龔", "少女",
      "少年", "山水", "島嶼", "巷弄", "市場", "帽店", "廣場", "弓店",
      "心中", "心情", "心意", "心法", "心裡", "心跳", "心頭", "情況",
      "想法", "感受", "感情", "感覺", "扇店", "拳法", "教法", "文店",
      "文法", "方式", "方法", "旅館", "旗店", "日夜", "早上", "明天",
      "星光", "星區", "星原", "星圖", "星團", "星土", "星城", "星塔",
      "星塵", "星夜", "星子", "星宮", "星展", "星島", "星徽", "星旗",
      "星星", "星晶", "星會", "星月", "星期", "星木", "星村", "星校",
      "星樓", "星橋", "星殿", "星水", "星河", "星海", "星港", "星火",
      "星煙", "星燈", "星燭", "星牌", "星獎", "星玉", "星珠", "星班",
      "星球", "星盤", "星石", "星社", "星空", "星章", "星系", "星級",
      "星組", "星艦", "星號", "星象", "星賽", "星路", "星軌", "星辰",
      "星野", "星金", "星銀", "星銅", "星鋼", "星鎮", "星鏡", "星鐵",
      "星鑽", "星門", "星閣", "星院", "星隊", "星際", "星雨", "星雪",
      "星雲", "星霜", "星霧", "星露", "星風", "星體", "星點", "春夏",
      "春雨", "春風", "昨天", "時候", "時間", "晚上", "晝夜", "晨昏",
      "書店", "書法", "月亮", "月光", "月夜", "朋友", "桃花", "梅花",
      "森林", "槍店", "槍法", "橋樑", "櫻花", "步法", "武店", "江河",
      "池塘", "沙漠", "湖海", "溪流", "溫泉", "瀑布", "火山", "煙塵",
      "燈店", "狀況", "玩法", "琴店", "甲店", "男子", "畫店", "畫法",
      "盾店", "看法", "眼淚", "眾人", "睡法", "神法", "秋冬", "秋天",
      "秋風", "章法", "笑容", "符法", "箭店", "練法", "老師", "聲音",
      "聽法", "腿法", "舞法", "花園", "花店", "花朵", "花瓣", "茶館",
      "草原", "菊花", "蓮花", "藥店", "號店", "術法", "街道", "衣店",
      "語法", "說法", "講法", "讀法", "走法", "跑法", "跳法", "身法",
      "道路", "酒館", "錶店", "鏡店", "關係", "陣法", "陰晴", "陽光",
      "雨聲", "雪山", "雲霧", "雷電", "霜露", "靈法", "鞋店", "風景",
      "風聲", "風雨", "飯店", "餐廳", "鬼法", "魔力", "魔法", "魔王"
    ].forEach(function (word) { COMMON_WORDS[word] = true; });
    var HONORIFICS = ["同學", "老師", "小姐", "先生", "姐姐", "哥哥",
      "妹妹", "弟弟", "學姐", "學長", "前輩", "大人", "殿下"];
    var ACTION_VERBS = "說道問喊叫哭笑想看望聽走跑站坐提拿放推拉開關點搖揮轉回進出到來去給把被讓使";
    var ADVERBS = "也就才又還都卻便總先再";
    var CLAUSE_START = "。！？「『、，；：\n ";

    function isNameLikeContext(chars, start, length) {
      var after = chars.slice(start + length, start + length + 2).join("");
      if (after[0] === "：" || after[0] === ":") return true;
      if (HONORIFICS.indexOf(after) !== -1) return true;
      var before = start === 0 ? "" : chars[start - 1];
      var atClauseStart = !before || CLAUSE_START.indexOf(before) !== -1;
      if (!atClauseStart || !after) return false;
      if (ACTION_VERBS.indexOf(after[0]) !== -1) return true;
      // Adverb insertion: 小秋也說 / 小秋就走 ...
      return after.length > 1 && ADVERBS.indexOf(after[0]) !== -1 &&
        ACTION_VERBS.indexOf(after[1]) !== -1;
    }

    function isTransposition(sliceChars, nameChars) {
      if (sliceChars.length !== nameChars.length) return false;
      var diffs = [];
      for (var k = 0; k < nameChars.length; k++) {
        if (sliceChars[k] !== nameChars[k]) diffs.push(k);
      }
      return diffs.length === 2 && diffs[1] === diffs[0] + 1 &&
        sliceChars[diffs[0]] === nameChars[diffs[1]] &&
        sliceChars[diffs[1]] === nameChars[diffs[0]];
    }

    var known = {};
    project.entities
      .filter(function (entity) { return entity.type === "character"; })
      .forEach(function (entity) {
        entityNames(entity).forEach(function (name) { known[name] = entity; });
      });
    var names = project.entities
      .filter(function (entity) { return entity.type === "character"; })
      .map(function (entity) { return entity.canonicalName; })
      .filter(function (n) { return n && Array.from(n).length >= 2; });
    var reported = {};
    project.chapters.forEach(function (chapter) {
      chapter.paragraphs.forEach(function (paragraph) {
        var chars = Array.from(paragraph.text);
        names.forEach(function (name) {
          var nameChars = Array.from(name);
          for (var i = 0; i + nameChars.length <= chars.length; i++) {
            var sliceChars = chars.slice(i, i + nameChars.length);
            var slice = sliceChars.join("");
            if (known[slice] || COMMON_WORDS[slice] || reported[slice]) continue;
            if (/[，。！？「『、；：\s]/.test(slice)) continue;
            // X + alias (問小滿/陪小滿) is ordinary syntax, not a typo of
            // the full name; only flag it in a name-like context, where
            // a surname typo (晨小滿走來) would actually appear.
            var containsAlias = Object.keys(known).some(function (knownName) {
              return knownName.length >= 2 &&
                knownName.length < slice.length &&
                slice.indexOf(knownName) !== -1;
            });
            if (containsAlias &&
                ("問陪著在給把被讓使向對跟和與同從到為替幫叫請看見找等".indexOf(sliceChars[0]) !== -1 ||
                 !isNameLikeContext(chars, i, nameChars.length))) continue;
            var transposed = isTransposition(sliceChars, nameChars);
            var oneDiff = editDistanceOne(sliceChars, nameChars);
            if (!transposed && !oneDiff) continue;
            if (nameChars.length === 2) {
              if (!transposed && sliceChars[0] !== nameChars[0]) continue;
              if (!isNameLikeContext(chars, i, nameChars.length)) continue;
            } else if (transposed &&
                !isNameLikeContext(chars, i, nameChars.length)) {
              continue;
            }
            reported[slice] = true;
            findings.push(makeFinding(
              "alias-spelling", "可能衝突",
              "原文出現「" + slice + "」，與「" + known[name].canonicalName +
                "」的名稱「" + name + "」" +
                (transposed ? "字序顛倒" : "只差一字") +
                "，可能是姓名拼法不一致。",
              [sourceRef(chapter, paragraph)]
            ));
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
    validateAiReturn: validateAiReturn,
    SPELLING_COMMON_WORD_COUNT: 584
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  global.StoryCore = api;
})(typeof window !== "undefined" ? window : globalThis);
