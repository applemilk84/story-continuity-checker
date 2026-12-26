# story-continuity-checker

A local-first continuity checker for long-form fiction. Track entities,
time-scoped setting claims, events and foreshadows next to your
chapters, and let rule checks flag contradictions — with the original
text quoted as evidence for every warning.

Phase 1 MVP: no three-column UI, no AI API integration, no paid
services. Everything runs offline in the browser; your manuscript never
leaves your machine.

## Quick start

Open `index.html` in a browser (double-click works — no server or
build step needed), then click **載入 10 話示範** to load the built-in
10-chapter demo story in a separate tab and see the checks in action.
The demo cannot read or overwrite the saved manuscript. Demo edits live
only in that tab; refreshing resets the demo. Close the tab to return to
your original work, or use its return link. Exports from the demo have
a distinct filename. The normal workspace still saves to the existing
localStorage key.

Data is stored in `localStorage`. Use **匯出 JSON 備份** /
**匯入備份** to back up or move a project.

## Data model

- **Entity** — `character` / `item` / `place` / `faction` / `concept`,
  with a `canonicalName` and `aliases`.
- **Claim** — a time-scoped assertion, not a current value:
  `entityId`, `propertyKey`, `value`, `validFrom` / `validTo`
  (chapter numbers), `status`
  (`pending` / `approved` / `rejected` / `superseded`).
  "Cannot swim, chapters 1–5" followed by "can swim, chapter 6+" is a
  legitimate change, not a contradiction.
- **Chapter** — number, title, raw text, content hash, paragraph split.
- **Event** — chapter, participants, location, `before` / `after`
  relations, tags (e.g. `learning` for transition events).
- **Foreshadow** — planted chapter, optional expected payoff chapter,
  status （未回收 / 部分 / 已回收 / 取消 / 刻意開放）.
- **SourceRef** — chapter, paragraph and exact quote. Every
  text-based finding carries evidence.
- **Finding** — rule id, severity
  （確定衝突 / 可能衝突 / 資訊不足 / 提醒）, explanation, evidence, and a
  review state （待確認 / 確認矛盾 / 刻意安排 / 誤報 / 已修正）.

## Rule checks

1. **Alias conflicts / spelling variants** — the same name claimed by
   two entities is a definite conflict. Spelling variants are flagged
   conservatively, because Chinese has no word boundaries: 580+
   common words （小心/小姐/星空/星星 …) are never flagged; names of
   3+ characters are checked anywhere in the sentence, including a
   wrong surname/first character （陳小滿 → 晨小滿）, while ordinary
   "verb + alias" syntax （問小滿/陪小滿） is not flagged;
   two-character names keep the same-first-character requirement and
   are only flagged in name-like contexts (dialogue label `X：`,
   honorific suffix, or clause start + optional adverb + speech/action
   verb, e.g. 小秋也說）. Transposed names （春小 for 小春） are flagged
   in name-like contexts. Slicing is by code point, so rare
   characters outside the BMP are handled.
2. **Event order cycles** — `before` / `after` relations forming a
   cycle are definite conflicts.
3. **Claim conflicts** — overlapping approved claims with different
   values; and ability/status claims (cannot swim, dead, blind, …)
   contradicted by later chapter keywords with no transition event
   (learning / recovery / revival) in between. Flashback and memory
   mentions are exempt.
4. **Foreshadow reminders** — past the expected payoff chapter and
   still unrecovered. A reminder, not an error.

## Demo story

The built-in sample 《霧港的銀鑰匙》 is an original 10-chapter mini
story containing a legitimate change (learning to swim), a flashback
of a dead character, and five deliberate problems: a name-spelling
variant, an event-order cycle, an overlapping eye-colour claim, a
dead character appearing in the present, and an overdue foreshadow.

## Manual AI analysis pack

Phase 1 does not call any AI API. Instead, the **AI 分析包** tab
assembles selected chapters + approved claims + foreshadows into a
copyable prompt with a strict JSON return format. Paste the AI's JSON
reply back; it is schema-validated and added as pending findings for
your review.

## Limitations

- Rule checks cannot catch semantic contradictions (motivation,
  tone, implied knowledge). Use the AI analysis pack for those.
- Keyword-based claim checks cover common ability/status patterns and
  are intentionally conservative; review states let you mark
  deliberate choices and false positives.
- Spelling-variant checks trade recall for precision: a
  two-character name typo in mid-sentence position (not a dialogue
  label, honorific, or clause-start action context) will be missed,
  a wrong first character in a two-character name is not checked,
  and the common-word exclusion list cannot cover every word. This
  keeps false positives near zero on real manuscripts — on a
  98-chapter test corpus, two-character names such as 小春/星璃
  previously produced 9 false positives （小心/小傷/小姐/星空/星星）,
  reduced to zero by the context rules and exclusion list.
- `localStorage` is per-browser. Export JSON backups regularly.

## Privacy

Local-first by design: chapters are stored only in your browser's
`localStorage`, checks run on-device, and nothing is uploaded. The
only way text leaves the machine is if you paste an analysis pack
into an AI service yourself.

## Development

Static files only: `index.html`, `styles.css`, `app.js` (UI),
`core.js` (model + rules, shared with tests), `sample.js` (demo).

Run the automated tests (Node 18+):

```bash
node --test tests/*.test.js
```

## License

MIT — see [LICENSE](LICENSE).
