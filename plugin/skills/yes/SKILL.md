---
name: yes
description: "Say yes: let someone in, approve a prompt, a question from another Claude, or a file"
argument-hint: "[name, number or all] [watch, suggest, once, prompts or control]"
allowed-tools: mcp__plugin_cooksesh_cooksesh__control_room, mcp__cooksesh__control_room
disable-model-invocation: true
---

Call the CookSesh tool `control_room` with action "yes", from this: "$ARGUMENTS". The name or number goes into `who`. If an access level follows (watch, suggest, once, prompts, control), it goes into `value`. Leave both out if nothing is given. Show the user its answer as it is, without adding to it, and do nothing else. If it refuses or fails, say why in one sentence.
