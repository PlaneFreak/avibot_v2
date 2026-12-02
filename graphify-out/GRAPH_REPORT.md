# Graph Report - AviBot  (2026-12-02)

## Corpus Check
- 27 files · ~15,914 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 2 file(s) not represented in the graph (top: .example 1, (none) 1)

## Summary
- 245 nodes · 658 edges · 13 communities (10 shown, 3 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 23 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- legacy.js
- community.js
- weather.js
- features/index.js
- moderation.js
- sim.js
- discord.js
- setup.js
- avibot.test.js
- AviBot
- CLAUDE.md
- 2026-12-02-photo-rating-design.md
- Card

## God Nodes (most connected - your core abstractions)
1. `embed()` - 27 edges
2. `UserError` - 24 edges
3. `getSetting()` - 24 edges
4. `show()` - 20 edges
5. `settingChannel()` - 18 edges
6. `get()` - 17 edges
7. `run()` - 17 edges
8. `discord.js` - 16 edges
9. `setSetting()` - 13 edges
10. `sendTo()` - 13 edges

## Surprising Connections (you probably didn't know these)
- `buildServer()` --calls--> `ensureHoneypot()`  [EXTRACTED]
  src/features/setup.js → src/features/honeypot.js
- `create()` --calls--> `getSetting()`  [EXTRACTED]
  src/features/honeypot.js → src/db.js
- `create()` --calls--> `setSetting()`  [EXTRACTED]
  src/features/honeypot.js → src/db.js
- `create()` --calls--> `embed()`  [EXTRACTED]
  src/features/honeypot.js → src/lib/util.js
- `onMessage()` --calls--> `getSetting()`  [EXTRACTED]
  src/features/honeypot.js → src/db.js

## Import Cycles
- None detected.

## Communities (13 total, 3 thin omitted)

### Community 0 - "legacy.js"
Cohesion: 0.40
Nodes (4): OLD_HONEYPOT, OLD_ROLES, OLD_RULES, OLD_TOPICS

### Community 1 - "community.js"
Cohesion: 0.12
Nodes (35): boardingPass(), execute(), GATES, news(), parseFeed(), parser, plain(), welcome() (+27 more)

### Community 2 - "weather.js"
Cohesion: 0.16
Nodes (21): assertCanModerate(), banTarget(), memberTarget(), checkAlerts(), commands, metarOrFail(), resolveIcao(), alertConditions() (+13 more)

### Community 3 - "features/index.js"
Cohesion: 0.25
Nodes (7): commands, components, features, jobs, quiz(), client, envFile

### Community 4 - "moderation.js"
Cohesion: 0.11
Nodes (22): busy, create(), ensureHoneypot(), execute(), onMessage(), pending, ready(), commands (+14 more)

### Community 5 - "sim.js"
Cohesion: 0.12
Nodes (30): all(), dataDir, db, get(), markSeen(), run(), spotColumns, liftTempbans() (+22 more)

### Community 6 - "discord.js"
Cohesion: 0.14
Nodes (14): dependencies, discord.js@^14.28.1, fast-xml-parser@^5.12.1, engines, node, name, private, scripts (+6 more)

### Community 7 - "setup.js"
Cohesion: 0.11
Nodes (35): discord.js, getSetting(), setSetting(), verify(), addXp(), cooldown, execute(), onMessage() (+27 more)

### Community 8 - "avibot.test.js"
Cohesion: 0.13
Nodes (11): env, file, airportData(), build(), headingFromIdent(), load(), parseCsv(), windComponents() (+3 more)

### Community 9 - "AviBot"
Cohesion: 0.22
Nodes (8): Automatisches, AviBot, Daten, Fotos, Honeypot, Setup-Passwort, Start, Verify

## Knowledge Gaps
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `discord.js` connect `setup.js` to `community.js`, `weather.js`, `features/index.js`, `moderation.js`, `sim.js`, `discord.js`, `avibot.test.js`?**
  _High betweenness centrality (0.110) - this node is a cross-community bridge._
- **Should `community.js` be split into smaller, more focused modules?**
  _Cohesion score 0.11875843454790823 - nodes in this community are weakly interconnected._
- **Why does `embed()` connect `community.js` to `weather.js`, `moderation.js`, `sim.js`, `setup.js`, `Card`?**
  _High betweenness centrality (0.074) - this node is a cross-community bridge._
- **Should `moderation.js` be split into smaller, more focused modules?**
  _Cohesion score 0.10967741935483871 - nodes in this community are weakly interconnected._
- **Why does `Card` connect `Card` to `community.js`, `moderation.js`?**
  _High betweenness centrality (0.067) - this node is a cross-community bridge._
- **Should `sim.js` be split into smaller, more focused modules?**
  _Cohesion score 0.11932773109243698 - nodes in this community are weakly interconnected._
- **Should `discord.js` be split into smaller, more focused modules?**
  _Cohesion score 0.14285714285714285 - nodes in this community are weakly interconnected._