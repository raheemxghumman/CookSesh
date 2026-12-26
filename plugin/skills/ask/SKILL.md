---
name: ask
description: "Ask another person's Claude something"
argument-hint: "<name> <question>"
allowed-tools: mcp__plugin_cooksesh_cooksesh__ask_claude, mcp__cooksesh__ask_claude
disable-model-invocation: true
---

Use the CookSesh tool `ask_claude`. The user typed: "$ARGUMENTS". The first word is whose Claude to ask (`to`), the rest is the question. Add what the other Claude needs to understand it, such as file names, but no secrets. Then tell the user the answer.
