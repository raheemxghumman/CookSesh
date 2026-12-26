---
name: no
description: "Say no to someone or something that is waiting"
argument-hint: "[name, number or all]"
allowed-tools: mcp__plugin_cooksesh_cooksesh__control_room, mcp__cooksesh__control_room
disable-model-invocation: true
---

Call the CookSesh tool `control_room` with action "no" and who "$ARGUMENTS". Show the user its answer as it is, without adding to it, and do nothing else. If it refuses or fails, say why in one sentence.
