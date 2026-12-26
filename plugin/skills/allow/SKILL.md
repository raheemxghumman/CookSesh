---
name: allow
description: "Change what a guest may do"
argument-hint: "<name> <watch, suggest, once, prompts or control>"
allowed-tools: mcp__plugin_cooksesh_cooksesh__control_room, mcp__cooksesh__control_room
disable-model-invocation: true
---

Call the CookSesh tool `control_room` with action "allow", from this: "$ARGUMENTS". The last word is the access and goes into `value`, everything before it is the name and goes into `who`. Show the user its answer as it is, without adding to it, and do nothing else. If it refuses or fails, say why in one sentence.
