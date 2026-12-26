---
name: usage
description: "Your plan, limits and cost, and whether guests see them"
argument-hint: "[show | hide]"
allowed-tools: mcp__plugin_cooksesh_cooksesh__control_room, mcp__cooksesh__control_room
disable-model-invocation: true
---

Call the CookSesh tool `control_room` with action "usage" and value "$ARGUMENTS" (leave value out if that is empty). Show the user its answer as it is, and do nothing else. If it refuses or fails, say why in one sentence.
