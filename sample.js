/*
 * Built-in demo: a 10-chapter original mini story ("霧港的銀鑰匙").
 *
 * It deliberately contains:
 * - a legitimate change (the heroine learns to swim, with a transition
 *   event and time-scoped claims) that must NOT be flagged;
 * - a flashback of a dead character that must NOT be flagged;
 * - a name-spelling variant, an overlapping eye-colour claim, an event
 *   order cycle, an overdue foreshadow, and a dead character appearing
 *   in the present, which SHOULD be flagged.
 */
(function (global) {
  "use strict";

  function buildSampleProject(Core) {
    var project = Core.createProject("霧港的銀鑰匙（示範）");

    var xiaoman = {
      id: "ent-xiaoman", type: "character",
      canonicalName: "林小滿", aliases: ["小滿"]
    };
    var ali = {
      id: "ent-ali", type: "character",
      canonicalName: "阿璃", aliases: ["璃兒"]
    };
    var zhoubo = {
      id: "ent-zhoubo", type: "character",
      canonicalName: "周伯", aliases: ["老船長"]
    };
    var key = {
      id: "ent-key", type: "item",
      canonicalName: "銀鑰匙", aliases: []
    };
    var harbor = {
      id: "ent-harbor", type: "place",
      canonicalName: "霧港", aliases: []
    };
    project.entities = [xiaoman, ali, zhoubo, key, harbor];

    project.claims = [
      {
        id: "claim-swim-1", entityId: xiaoman.id,
        propertyKey: "ability:swimming", value: "不會游泳，怕水",
        validFrom: 1, validTo: 5, status: "approved"
      },
      {
        id: "claim-swim-2", entityId: xiaoman.id,
        propertyKey: "ability:swimming", value: "學會游泳",
        validFrom: 6, validTo: null, status: "approved"
      },
      {
        id: "claim-eye-1", entityId: xiaoman.id,
        propertyKey: "appearance:eyeColor", value: "黑色",
        validFrom: 1, validTo: null, status: "approved"
      },
      {
        // Deliberate contradiction: overlaps claim-eye-1 from chapter 8.
        id: "claim-eye-2", entityId: xiaoman.id,
        propertyKey: "appearance:eyeColor", value: "藍色",
        validFrom: 8, validTo: null, status: "approved"
      },
      {
        id: "claim-death", entityId: zhoubo.id,
        propertyKey: "status", value: "死亡",
        validFrom: 3, validTo: null, status: "approved"
      }
    ];

    var texts = [
      ["霧港清晨",
        "林小滿站在霧港的碼頭邊，望著灰白色的海面。她從小怕水，不會游泳，連靠近船舷都要深呼吸。\n\n老船長周伯把纜繩拋給她，笑著說霧散之前不要出海。"],
      ["銀鑰匙",
        "阿璃從舊倉庫的樑上取下一把銀鑰匙，鑰匙柄刻著一朵浪花。\n\n「這把銀鑰匙能開燈塔下面的門，」璃兒說，「等退潮那天，我們一起去。」"],
      ["風暴夜",
        "風暴來得又急又猛。周伯為了固定漁船衝進雨裡，再也沒有回來。\n\n天亮時，村民在礁石邊找到他的帽子。周伯死亡的消息傳遍了霧港。"],
      ["回憶",
        "小滿想起從前，周伯坐在船頭說話的樣子。他總說，海不會騙人，騙人的是霧。\n\n她看著照片裡笑著的周伯，把帽子收進木箱。"],
      ["錯字",
        "阿漓提著燈走進倉庫，問小滿要不要一起整理漁網。\n\n小滿愣了一下，總覺得今天的璃兒有點不一樣。"],
      ["學會游泳",
        "整個夏天，阿璃每天陪小滿在淺灘練習。嗆了無數次水之後，小滿終於學會游泳，能自己游到浮標再回來。\n\n她浮在水面上大笑，原來海沒有那麼可怕。"],
      ["退潮之前",
        "退潮的日子近了。阿璃把銀鑰匙擦亮，說燈塔下面的門後面，藏著霧港第一代守燈人的航海日誌。\n\n小滿點點頭，心裡卻惦記著周伯的帽子。"],
      ["藍眼睛",
        "燈塔的光掃過海面。阿璃忽然盯著小滿說：「你的藍色眼睛在夜裡真亮。」\n\n小滿摸了摸自己的臉，沒有接話。"],
      ["開船",
        "村民們決定先開船出港，再等退潮露出礁石。阿璃說，順序不能亂，退潮之後才能開船。\n\n爭論了半天，船還是停在原地。"],
      ["碼頭重逢",
        "清晨的碼頭霧氣未散。周伯走來，站在小滿面前笑著開口：「丫頭，霧散了。」\n\n小滿僵在原地，手裡的銀鑰匙掉在石板上。"]
    ];
    project.chapters = texts.map(function (pair, index) {
      var chapter = Core.makeChapter(index + 1, pair[0], pair[1]);
      chapter.id = "ch-" + (index + 1);
      return chapter;
    });

    project.events = [
      {
        id: "ev-learn-swim", title: "小滿學會游泳",
        chapterNumber: 6, participants: [xiaoman.id, ali.id],
        location: harbor.id, before: [], after: [], tags: ["learning"]
      },
      {
        // Deliberate cycle with ev-sail.
        id: "ev-ebb", title: "退潮露出礁石",
        chapterNumber: 9, participants: [], location: harbor.id,
        before: ["ev-sail"], after: [], tags: []
      },
      {
        id: "ev-sail", title: "開船出港",
        chapterNumber: 9, participants: [], location: harbor.id,
        before: ["ev-ebb"], after: [], tags: []
      }
    ];

    project.foreshadows = [
      {
        id: "fore-key", title: "銀鑰匙開啟燈塔下的門",
        plantedChapter: 2, expectedPayoffChapter: 8, status: "未回收"
      },
      {
        id: "fore-hat", title: "周伯的帽子",
        plantedChapter: 3, expectedPayoffChapter: null, status: "刻意開放"
      }
    ];

    return project;
  }

  // Expected rule ids when running checks on the sample, for tests/docs.
  var EXPECTED_RULES = [
    "alias-spelling",        // 阿漓 vs 阿璃 (chapter 5)
    "event-cycle",           // 退潮 <-> 開船 (chapter 9)
    "claim-overlap",         // eye colour black vs blue (from chapter 8)
    "claim-keyword-conflict",// dead 周伯 appears in the present (chapter 10)
    "foreshadow-overdue"     // silver key, expected chapter 8, now chapter 10
  ];

  var api = {
    buildSampleProject: buildSampleProject,
    EXPECTED_RULES: EXPECTED_RULES
  };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  global.StorySample = api;
})(typeof window !== "undefined" ? window : globalThis);
