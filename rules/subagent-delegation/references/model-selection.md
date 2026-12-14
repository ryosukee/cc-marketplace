---
paths:
  - "never-match-reference-only"
note: |
  モデル情報・契約枠・公開ベンチマークの確認日: 2026-12-13。
  作業への割り当ては公開情報からの運用上の判断であり、この repo の作業で実測した結果ではない。
---

# 委譲モデルの選択根拠

モデル選択を見直すときに、公開ベンチマークの測定対象と条件、価格と契約枠を確かめるための資料。
数値は測定者が公表した結果であり、手元の CodingAgent での完了率や所要時間を保証しない。

## 表 1 の割り当ての理由

いまの契約では、契約の使用量より、成果物の性能と実行時間を優先して委譲先を選ぶ。
起動前に契約の残量を確かめる手順は持たない。

- 「抽出・分類・定型変換」の Codex の候補は `gpt-6.2-sol` / low にする。
  表 4 で Sol の low は Luna の max より点数が高く、所要時間は約 3 分の 1 である。
  ChatGPT の Plus プランの 5 時間あたりの目安では Luna の約 20 倍を消費するが、性能と実行時間を優先する
- 「複雑な判断・長時間の実装・監査」の Codex の候補は `gpt-6.3-astra` / medium にする。
  表 4 で Astra の medium は Sol の high より点数が 3 高く、所要時間は同じ程度である。
  表 8 の 5 時間あたりの目安では、Astra と Sol の消費はほぼ同じ範囲にある
- Claude では、Opus 5.5 の effort を `high` まで上げても足りない作業を、Opus の `xhigh`・`max` ではなく Fable 5.2 / high に渡す。
  表 4 で Fable 5.2 の high は Opus 5.5 の max と同じ点数を、約 6 割の API 費用と約半分の時間で出す。
  Opus の high・xhigh と Fable の high を比べた値は無いので、Opus の high までは Opus を使う
- Claude の subagent の effort は引き継ぎに任せ、引き継がれる値と違う effort にしたいときだけ渡す

## ベンチマークを作業の選択に使う

- 抽出・分類・要約と、長時間の実装・研究を別の作業として評価する。
  coding の点数だけで文章の意味の判定や規範の欠落を探す能力を推定しない
- モデルの版、ベンチマークの版、effort、ツール、ハーネス、試行回数を確かめる。
  条件が不明な値は、その限界を添えて使う。別の発表や測定者の値を混ぜて厳密な順位を作らない
- 同じ入力と受け入れ条件で手元の代表的な作業を比較し、満たした候補の中から使用量と所要時間で選ぶ。
  公開ベンチマークで僅差の候補は、点数だけで置き換えない

why: ベンチマークは特定の問題と実行環境を測る。
依頼したい作業や条件が違う場合、その点数は委譲の成功を直接測ったものではない。

## Claude の coding と知識作業

Haiku 5.5 の発表に載った、Anthropic の公表値を使う。
Terminal-Bench 4.0 はコマンドライン環境で複雑な多段の作業を完了する能力、
GDPval-AA v2.1 は職業上の成果物を作る能力を評価する。

| 評価 | Haiku 5.5 | GPT-6 Luna | Sonnet 5.5（参考値） |
| --- | --- | --- | --- |
| Terminal-Bench 4.0 | 39.2% | 16.4% | 70.6% |
| GDPval-AA v2.1 | 1620 | 1437 | 1840 |

※ 表 1 Haiku 5.5 発表内の公表値。GDPval-AA は Elo、Terminal-Bench は成功率

> 情報源: Claude Haiku 5.5<br>
> [Claude Haiku 5.5](https://www.anthropic.com/claude-haiku-5-5)の Performance と Further updates。
> Sonnet は参考値として掲載され、表の全項目で effort・ハーネス・試行回数が同じかは本文だけでは確認できない。
> Anthropic は複雑な agentic coding に Sonnet・Opus、範囲の狭い要約・compaction・subagent 作業に Haiku を勧めている。

Fable 5.2 の発表では、Anthropic が Opus 5.5 との費用対効果を次のように報告している。
どちらも Anthropic が選んだ課題での自社測定で、第三者の再現は確かめていない。

- FrontierCode 2.0 で、Fable 5.2 の high は 45.3%、Opus 5.5 の最高点は 45.5% で、1 問あたりの費用は約半分
- WANDR で、Fable 5.2 の medium は Opus 5.5 の最高点に並び、1 問あたりの費用は約 40%
- Claude Code の既定の effort である medium で、Fable 5.2 は Fable 5.1 より少ない tokens で難しい作業を終える

> 情報源: Claude Fable 5.2<br>
> [Introducing Claude Fable 5.2 and Claude Mythos 5.2](https://www.anthropic.com/claude-fable-and-mythos-5-2)。
> 原文は "At High effort, Fable 5.2 scores about the same as Opus 5.5's best score (45.3% vs. 45.5%)"、
> "At Medium effort, Fable 5.2 matches Opus 5.5's top score for about 40% of the cost per task."、
> "On Medium effort (the default in Claude apps and Claude Code), Fable 5.2 can accomplish challenging tasks with fewer tokens than Fable 5.1."。
> 表の値は "All scores show each model's highest-available effort unless otherwise noted." の条件で、費用は API の単価で計算した値。

Fable 5.2 は、low と medium の effort で、長い作業を終える前にターンを閉じやすい。
API の既定の effort は high で、Claude Code の既定は medium である。

> 情報源: Prompting Claude Fable 5.2 と Claude Code の Model configuration<br>
> [Prompting Claude Fable 5.2](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5-2)は "Claude Fable 5.2 sometimes ends a turn before the work is done. ... This happens more often at `low` and `medium` effort." と書く。
> 同じ文書は "subagents can account for a large part of what a session costs, so check which model your subagents use by default." とも書く。
> [Model configuration](https://code.claude.com/docs/en/model-config)は、Fable 5.2・Opus 5.5・Sonnet 5.5・Haiku 5.5 の Claude Code での既定を `medium` と書く。

Anthropic の Choosing a model は、ほとんどの作業を Opus 5.5 から始め、
`xhigh` か `max` でも難しい推論や長時間の作業で足りない場合に Fable 5.2 へ移るよう勧めている。
Haiku は検算可能な作業、Sonnet は範囲の明確な実装、Opus は継続的な判断を伴う作業の開始候補にする。
Fable は Opus の高 effort でも残る品質不足を補う候補にする。
これはベンチマークと公式の用途説明を踏まえた運用上の判断である。

> 情報源: Choosing the right model<br>
> [Choosing the right model](https://platform.claude.com/docs/en/about-claude/models/choosing-a-model)の Model selection matrix と Option 2。
> 原文は "Most workloads start with Claude Opus 5.5." と "If your evals at `xhigh` or `max` effort still fall short on demanding reasoning or long-horizon agentic work, move to Claude Fable 5.2."。
> Haiku 5.5 の用途の例に "subagent tasks" を挙げる。

## Codex の複雑な実装

Vals AI の Terminal-Bench 4.0 の leaderboard に載った測定値を使う。
各モデルを mini-swe-agent と bash ツールで実行している。
Terminal-Bench のページは effort を個別に書いておらず、Vals AI のモデル別ページの既定の評価設定は max effort である。

| 評価 | GPT-6 Luna | GPT-6.1 Terra | GPT-6.2 Sol | GPT-6.2 Astra | GPT-6.3 Astra |
| --- | --- | --- | --- | --- | --- |
| 成功率 | 13.64% | 49.49% | 60.61% | 63.13% | 68.69% |
| 費用 / 問 | $0.35 | $2.16 | $1.13 | $4.69 | $5.53 |
| tokens / 問 | 15.38M | 16.82M | 3.24M | 3.10M | 4.59M |
| 時間 / 問 | 32 分 46 秒 | 33 分 53 秒 | 23 分 21 秒 | 34 分 17 秒 | 32 分 31 秒 |

※ 表 2 Vals AI の Terminal-Bench 4.0 の公表値。ページの表示更新日は 2026-12-09

> 情報源: Vals AI の Terminal-Bench 4.0<br>
> [Terminal-Bench 4.0](https://www.vals.ai/benchmarks/terminal-bench-4)の leaderboard と Methodology。
> モデル別ページ（例: [GPT-6.3 Astra](https://www.vals.ai/models/openai_gpt-6.3-astra)）は "Reasoning Effort: max" と "Some benchmarks may use different provider and parameters." を書く。
> 各 task に 8 時間の上限を設け、最終成果物を verifier で検査し、部分点は与えない。
> 同じページに Claude Fable 5.2 は 65.15%、$14.56、20.62M tokens、55 分 07 秒で載っている。
> tokens は回答と推論の合計。
> Vals AI のモデル別ページの主結果は、4.0 の実行を新しい verifier で採点し直した [Terminal-Bench 4.1](https://www.vals.ai/benchmarks/terminal-bench-4-1)に移っている。
> 4.1 は実行し直していないので、tokens・費用・時間は 4.0 と同じで、成功率だけが変わる。

[Code Migration v1.1](https://www.vals.ai/benchmarks/code-migration-v1-1)は、別言語でプログラムを再実装する評価で、通常の局所修正とは作業が異なる。
GPT-6.3 Astra は 91.83%、GPT-6 Luna は 46.67% で、GPT-6.2 Sol・GPT-6.2 Astra・GPT-6.1 Terra の値は確認できていない。
掲載されていないことを低い点数として扱わない。

OpenAI の GPT-6.3 Astra の発表は、Terminal-Bench 4.1 を 67.3%、Code Migration v1.1 を 89.6% と報告していて、Vals AI の現在の掲載値と一致しない。
発表値と評価機関の掲載値は別の記録として扱い、混ぜない。

> 情報源: OpenAI の GPT-6.3 Astra の発表<br>
> [Introducing GPT-6.3 Astra](https://openai.com/index/introducing-gpt-6-3-astra/)のベンチマーク表。
> 差の原因になる実行設定やモデルの snapshot の違いは確かめていない。

Artificial Analysis の Intelligence Index v5.0.2 は、effort ごとの点数と 1 問あたりの出力 tokens を載せている。

| effort | GPT-6.3 Astra の点数 | GPT-6.3 Astra の出力 tokens | GPT-6.2 Sol の点数 | GPT-6.2 Sol の出力 tokens |
| --- | --- | --- | --- | --- |
| low | 43 | 3.13K | 41 | 5.98K |
| medium | 57 | 7.94K | 52 | 13.7K |
| high | 61 | 14.0K | 55 | 20.2K |
| xhigh | 62 | 20.2K | 56 | 24.3K |
| max | 64 | 44.6K | 57 | 40.4K |

※ 表 3 Artificial Analysis の公表値

> 情報源: Artificial Analysis のモデル別ページ<br>
> [GPT-6.3 Astra](https://artificialanalysis.ai/models/gpt-6-3-astra)と[GPT-6.2 Sol](https://artificialanalysis.ai/models/gpt-6-2-sol)の "Output tokens per Intelligence Index task"。
> 点数は複数の評価の重み付け平均で、個々の課題で品質が一致する保証ではない。回答と推論の tokens の内訳は確かめていない。

Vals AI の GPT-6.3 Astra の評価記事は、21 の評価のうち 12 で high が max の 2 ポイント以内だったと報告している。

> 情報源: Vals AI の GPT-6.3 Astra の評価<br>
> [GPT-6.3 Astra evaluation](https://www.vals.ai/blogs/gpt-6-3-astra-evaluation)の "At High, Astra scored within two points of Max on 12 of 21 benchmarks."。

表 3 では、GPT-6.3 Astra は同じ effort の GPT-6.2 Sol より点数が高く、max 以外では出力 tokens も少ない。
Astra の medium は Sol の high より点数が高く、出力 tokens は約 4 割である。
一方、Vals AI の Terminal-Bench では、Astra の tokens は Sol より多い（表 2）。
「Astra は tokens が少ない」を、作業と effort を問わない性質として扱わない。
Astra の low は Sol の medium より点数が低いので、Astra の low を Sol の medium の代わりにしない。

OpenAI の発表記事にある「tokens が半分」「5 倍の token efficiency」は顧客の証言で、比較相手と測定方法は書かれていない。

> 情報源: OpenAI の GPT-6.3 Astra の発表の証言<br>
> [Introducing GPT-6.3 Astra](https://openai.com/index/introducing-gpt-6-3-astra/)で、Datadog は "using almost half the tokens and less time to get to the same or even better results"、
> Ramp は "5x the token efficiency of the nearest competitor" と述べる。

## Claude Code と Codex をハーネスにした測定

Artificial Analysis の Coding Agent Index v2.1 は、Claude Code と Codex をハーネスにして、
FrontierCode-AA 2.0・Terminal-Bench 4.1・SWE-Atlas-QnA-AA を解かせた結果を合成する。
subagent に任せる作業に最も近い条件の公開測定で、モデルと effort ごとに 1 タスクあたりの費用と所要時間を載せる。

| ハーネス | モデル（effort） | 指数 | 費用 / タスク | 時間 / タスク |
| --- | --- | --- | --- | --- |
| Claude Code | Haiku 5.5（max） | 30 | $2.25 | 1.3 時間 |
| Claude Code | Sonnet 5.5（max） | 56 | $11.40 | 1.4 時間 |
| Claude Code | Opus 5.5（max） | 58 | $12.61 | 1.1 時間 |
| Claude Code | Fable 5.2（low） | 48 | $2.49 | 13.4 分 |
| Claude Code | Fable 5.2（medium） | 53 | $2.89 | 15.1 分 |
| Claude Code | Fable 5.2（high） | 58 | $7.51 | 31.3 分 |
| Claude Code | Fable 5.2（xhigh） | 58 | $15.47 | 53.3 分 |
| Codex | GPT-6 Luna（max） | 26 | $0.19 | 23.5 分 |
| Codex | GPT-6.1 Terra（max） | 49 | $1.53 | 28.1 分 |
| Codex | GPT-6.2 Sol（low） | 37 | $0.33 | 7.2 分 |
| Codex | GPT-6.2 Sol（medium） | 45 | $0.57 | 8.4 分 |
| Codex | GPT-6.2 Sol（high） | 47 | $0.76 | 10.6 分 |
| Codex | GPT-6.2 Sol（max） | 49 | $1.22 | 17.5 分 |
| Codex | GPT-6.3 Astra（low） | 34 | $0.52 | 6.1 分 |
| Codex | GPT-6.3 Astra（medium） | 50 | $1.05 | 8.1 分 |
| Codex | GPT-6.3 Astra（high） | 54 | $2.15 | 10.5 分 |
| Codex | GPT-6.3 Astra（max） | 55 | $6.20 | 22.7 分 |

※ 表 4 Artificial Analysis の Coding Agent Index の公表値（抜粋）

> 情報源: Artificial Analysis の Claude Code vs Codex<br>
> [Claude Code vs Codex](https://artificialanalysis.ai/agents/coding-agents/comparisons/claude-code-vs-codex)の比較表と Models 表。2026-12-14 に読み、ページに更新日は無い。
> 費用は "Average API cost per task (USD)" で、"It is intended to show pay-per-token API cost, not consumer plan pricing or the full operational cost" と書く。
> 時間は agent が動いていた時間で、環境の起動と採点を含まない。
> Haiku 5.5・Sonnet 5.5・Opus 5.5・Luna・Terra は max の 1 行だけが載っていて、他の effort の値は無い。

この表では次のことが読み取れる。

- Codex の Astra の low は、Claude Code の Haiku 5.5 の max より指数が高く、費用は約 4 分の 1、時間は約 13 分の 1 である。
  Haiku の low・medium の値が無いので、同じ effort どうしでは比べられない
- Fable 5.2 の high は Opus 5.5 の max と同じ指数を、約 6 割の費用と約半分の時間で出す。
  Opus 5.5 の medium・high の値は無い
- 同じ effort では Sol が Astra より安い。Astra の medium は Sol の high より指数が 3 高く、費用は約 1.4 倍である

汎用の Intelligence Index で同じ effort どうしを比べると、どの effort でも Haiku 5.5 が GPT-6.3 Astra より安い。
Astra の low は Haiku の high・max より安く、指数も高い。

> 情報源: Artificial Analysis の GPT-6.3 Astra vs Claude Haiku 5.5<br>
> [GPT-6.3 Astra vs Claude Haiku 5.5](https://artificialanalysis.ai/models/comparisons/gpt-6-3-astra-vs-claude-haiku-5-5)の "Cost per Task"。
> low で Astra が $0.39・43、Haiku が $0.12・19、max で Astra が $6.13・64、Haiku が $1.87・37。
> "For cost per task, Claude Haiku 5.5 is cheapest" と書く。

定額の契約の料金で 1 タスクあたりの費用を出した比較（mypriors.com のチャート）は、元データを読めず確かめていない。

## Codex の画像の読み取りと画面操作

GPT-6.1 Terra は 2026-10-26 に公開された。
OpenAI は、視覚推論・正確な画面操作・文章作成に向けた、速く効率の良いモデルと位置づけている。
勧める用途は、提供した資料に基づく簡潔な文章、成果の決まった画面操作、範囲を限ったコード修正である。
2026-12-13 の時点で、Terra の後継は公開されていない。

> 情報源: OpenAI の GPT-6.1 Terra の資料<br>
> [GPT-6.1 Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra)の説明は "A fast, efficient model for visual reasoning, precise computer use, and clear, natural writing."。
> [Model selection](https://developers.openai.com/api/docs/guides/model-selection)は "for concise writing based on supplied material, computer-use tasks with a defined outcome, and scoped code fixes." と書く。
> [Using GPT-6](https://developers.openai.com/api/docs/guides/latest-model)は、Terra の例に商品写真とカタログの照合と技術図面の比較を挙げ、effort は medium から始めるよう勧める。3D の作業への言及は無い。
> 公開日は [API Changelog](https://developers.openai.com/api/docs/changelog)の 2026-10-26 の項。

3D の作業に強いという評価は、OpenAI の資料ではなく第三者の実例から出ている。
Blender の操作や写真からの CAD 記述の生成の実例があり、図面から OBJ を起こす検証では、閉じたメッシュを作れたが寸法の向きを読み違えた。
これらはハーネス・試行回数・比較相手が揃っておらず、Sol・Astra との 3D の作業での優劣は確かめられていない。

> 情報源: 第三者の 3D の検証<br>
> [GPT-6.1 Terra drives Blender to 3D model a Roadster](https://www.whatpeoplemade.com/i/gpt-6-1-terra-drives-blender-to-3d-model-a-roadster-175105.html)は、Codex と fal plugin で Terra が Blender で車をモデリングし、カメラを動かした実例。画像生成と動画生成の別モデルを組み合わせている。
> 写真から CAD 記述を起こす速度の個人測定が Reddit の r/codex に投稿されているが、ページを取得できず原文は未確認。
> [GPT-6.1 Terra Review](https://joinoasis.com/blog/gpt-6-1-terra-review-with-benchmarks)は、図面から OBJ を起こした結果を "The dimensional reading is only a partial match." と評し、"Treat this output as a first reconstruction to review, rather than production CAD." と結ぶ。
> OpenAI の発表記事（[Introducing GPT-6.1 Terra](https://openai.com/index/introducing-gpt-6-1-terra/)）は、Agents' Last Exam と OSWorld 2.1 の課題に図面から 3D モデルを作る作業を含むと報告されているが、記事が取得できず原文は未確認。

画像を読む作業では Terra を Sol より単価の低い候補にする。
読み取った寸法・向き・位置関係は元の画像と突き合わせて検算する。
コーディングが主の作業では、表 2 の差と OpenAI の用途の説明から、Terra を候補にしない。

## 検索を伴う調査

Parallel の Search Capability Leaderboard は、DSQA・HLE・WISER 各 100 問を、検索あり・なしで測る。
コード実行を無効にし、検索と抽出のツール予算を固定する。
推論設定と token 上限はモデルによって異なりうる。

| 評価 | GPT-6 Luna | GPT-6.1 Terra | GPT-6.2 Sol | GPT-6.2 Astra |
| --- | --- | --- | --- | --- |
| Search Intelligence Score | 61.9 | 69.2 | 83.7 | 84.5 |
| 費用 / 1,000 tasks | $33.1 | $43.7 | $111 | $199 |

※ 表 5 Parallel の公表値。2026-12-09 更新。GPT-6.3 Astra は未掲載

> 情報源: Parallel の検索評価<br>
> [Search Capability Leaderboard](https://parallel.ai/leaderboard)の比較と Methodology。
> score は 3 評価の等重み平均。費用は推論・検索・抽出を含み、採点を含まない。
> 1 task あたりの時間は、今回の確認では取得していない。

この測定では GPT-6.2 Sol と GPT-6.2 Astra の score が近く、費用は Astra が約 1.8 倍になる。
調査は Sol を開始候補とし、必要な品質または時間の条件を満たさない場合に Astra を比較する。
Luna を選べば常に早く完了するとは扱わない。

## 価格と文脈の長さ

標準 API の入力・出力価格を比較する。cache、Batch、Fast mode、推論量や再試行による総費用の違いは、この表に含めない。

| 入力 / 出力（USD / 100 万 tokens） | Haiku 5.5 | Sonnet 5.5 | Opus 5.5 | Fable 5.2 |
| --- | --- | --- | --- | --- |
| 入力 100,000 tokens 以下 | 0.10 / 0.50 | 2 / 10 | 4 / 20 | 8 / 40 |
| 入力 100,000 tokens 超 | 0.50 / 2.50 | 2 / 10 | 4 / 20 | 8 / 40 |

※ 表 6 Claude API の標準単価

> 情報源: Claude のモデル仕様<br>
> [Models overview](https://platform.claude.com/docs/en/models/overview)、[Claude Haiku 5.5](https://platform.claude.com/docs/en/models/haiku-5-5/overview)と[Claude Fable 5.2](https://platform.claude.com/docs/en/models/fable-5-2/overview)の Pricing。
> 4 モデルとも context window は 1M tokens、最大出力は 128K tokens。Fable 5.1 は 10 / 50。

| 入力 / 出力（USD / 100 万 tokens） | GPT-6 Luna | GPT-6.1 Terra | GPT-6.2 Sol | GPT-6.3 Astra |
| --- | --- | --- | --- | --- |
| 入力 272,000 tokens 以下 | 0.10 / 0.50 | 1 / 5 | 2 / 10 | 8 / 40 |
| 入力 272,000 tokens 超 | 0.20 / 0.75 | 2 / 7.50 | 4 / 15 | 16 / 60 |

※ 表 7 OpenAI API の標準単価

> 情報源: OpenAI のモデル仕様<br>
> [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna)、[GPT-6.1 Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra)、[GPT-6.2 Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol)、[GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra)の Pricing。
> 入力が 272,000 tokens を超えると、リクエスト全体に長文の単価がかかる。API の context window は 4 モデルとも 1,050,000 tokens。
> GPT-6.2 Astra は GPT-6.3 Astra と同じ単価、GPT-6.1 Sol は GPT-6.2 Sol と同じ単価、GPT-6 Astra は 10 / 50。

Codex の既定の context は API の上限と異なり、GPT-6.3 Astra と GPT-6 Luna は 272,000 tokens、GPT-6.2 Sol と GPT-6.1 Terra は 500,000 tokens である。
GPT-6.3 Astra と GPT-6.2 Sol は、`model_context_window` の設定で 872,000 tokens まで広げられる。

> 情報源: Codex の Models<br>
> [Models](https://learn.chatgpt.com/docs/models)の "Default context in Codex" と "The setting supports up to 872,000 tokens for either model."。
> Terra と Luna の値は、手元の Codex のモデル一覧（`~/.codex/models_cache.json`）の値。

長い会話を fork する場合は、引き継ぐ入力も含めて費用を比較する。
同じ effort 名でもモデルごとに推論量が異なるため、単価比だけで作業の費用比を推定しない。

## 契約枠の消費

API 単価と、Claude Code・Codex の契約枠の消費は別に確認する。表 6・表 7 の単価から契約枠の残りを計算しない。

ChatGPT の契約では、GPT-6.3 Astra の契約内で使える量が、同じ契約・Standard の速度の GPT-6.2 Astra の約 3 倍に増えた。
OpenAI は Plus と Standard Business の 5 時間あたりのメッセージ数の目安を次のように公表している。

| モデル | 5 時間あたりのメッセージ数の目安 |
| --- | --- |
| GPT-6.3 Astra | 18〜150 |
| GPT-6.2 Astra | 6〜50 |
| GPT-6.2 Sol | 17〜180 |
| GPT-6.1 Sol | 15〜160 |
| GPT-6.1 Terra | 35〜285 |
| GPT-6 Luna | 350〜3,000 |

※ 表 8 Codex Pricing の公表値（Plus と Standard Business）

> 情報源: OpenAI の契約枠の資料<br>
> [Choosing a model in ChatGPT](https://help.openai.com/en/articles/20001354-choosing-a-model-in-chatgpt)は "On Plus and Pro, you get about 3× as much included usage with GPT-6.3 Astra as with GPT-6.2 Astra on the same plan at Standard speed." と書き、
> "Your overall plan limits and paid credit rates stay the same." と "This comparison doesn't apply to Enterprise, Edu, or the API." を続ける。
> [Pricing](https://learn.chatgpt.com/docs/pricing.md)は表 8 の値に加え、"Pro plans currently have no five-hour limit." と "Weekly limits may also apply." を書く。
> Fast の速度では、GPT-6.3 Astra・GPT-6.2 Astra・GPT-6.2 Sol の契約内の消費が Standard の 2 倍になる。
> クレジット購入の単価は、GPT-6.3 Astra が GPT-6.2 Sol の 4 倍（[credit rate card](https://help.openai.com/en/articles/11481834-chatgpt-rate-card-business-enterpriseedu-credit-based-pricing)）。

表 8 の目安は、context・effort・ツールの使用・作業の長さで変わる幅であり、モデル間の固定の係数ではない。
週の上限に対して Astra が Sol の何倍を消費するかは公表されておらず、表 8 の上下限から逆算しない。
5 時間あたりの目安では、GPT-6.3 Astra と GPT-6.2 Sol の消費はほぼ同じ範囲にある。

Claude の契約では、Pro と Team の標準席で Fable を使える量が週の上限の 50% までに限られ、契約と席によっては Fable の使用が usage credits に回る。
モデルごとの週の上限に対する消費比は公表されていない。

> 情報源: Claude の契約枠の資料<br>
> [Introducing Claude Fable 5.2 and Claude Mythos 5.2](https://www.anthropic.com/claude-fable-and-mythos-5-2)の "Fable is included for up to 50% of weekly usage limits for Pro plans and standard seats on the Team plan."。
> [Model configuration](https://code.claude.com/docs/en/model-config)の "Depending on your plan and seat tier, Fable usage can bill to usage credits instead of drawing on your plan's included limits."。
