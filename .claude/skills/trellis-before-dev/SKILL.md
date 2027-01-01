---
name: trellis-before-dev
description: "Reads project-specific coding guidelines from .trellis/spec/ and AGENTS.md before implementation. Use before writing any code or refreshing conventions."
---

Read the relevant development guidelines before starting any task.

1. Read `AGENTS.md` (single policy entry; `docs/agent-guidance-report.md` explains what is executable).
2. Read current task artifacts if present: `prd.md`, `design.md`, `implement.md`.
3. Run `python ./.trellis/scripts/get_context.py --mode packages` and read the active spec index:
   - 数据层/仓储：`.trellis/spec/backend/index.md`
   - 路由/组件/hooks：`.trellis/spec/frontend/index.md`
   - 跨层复用清单：`.trellis/spec/guides/index.md`
4. Read the guideline files linked from that index that apply to the files you will touch.
5. Verify before reporting: `npm run typecheck`, `npm test`, `npm run check:agent`.

If a convention is machine-verifiable, add or update a test or a rule in `scripts/agent-guidance/rules.mjs` instead of adding prose to AGENTS.md.
