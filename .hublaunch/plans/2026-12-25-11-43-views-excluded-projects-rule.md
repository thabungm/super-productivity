# Views: add an "Excluded Projects" rule (every project except the chosen ones)

## Plan Summary

- **What and why:** view sections (the former "Smart Lists"/boards) can only list projects one by one. A user can't leave out one project, such as "Someday/Maybe", and projects created later are never picked up. This adds a separate **Excluded Projects** rule: the section takes tasks from every project except the ticked ones, and projects created later are included without editing the view (upstream issue #12910).
- **Key decision:** a **new optional stored field `excludedProjectIds?: string[]`** on the panel, not an "inverted" flag on `projectIds`. Released clients read `projectIds` as the allowed projects in their filter, move and new-task code. An inverted flag would make them show, move and create tasks in exactly the excluded projects. A new field is ignored by them (they show a few extra tasks), and the locked stored vocabulary in `src/app/features/boards/boards.model.ts:46-52` requires this shape.
- **Behaviour:** a task of an excluded project never matches. Moving one in is refused with the existing "can't be moved here" message, and no project is guessed for it. A new task added in such a section goes to the default project (configured default, else the Inbox). If that project is excluded too, the add-task bar shows the existing "Hidden by this view" note. The editor offers the rule under **Where**, right after **Project**, and the two can't be added next to each other.
- **Most important files:** `src/app/features/boards/boards.model.ts`, `src/app/features/boards/boards.util.ts`, `src/app/features/tasks/task-criteria/task-criteria.ts` (+ `.model.ts`), `src/app/features/boards/board-panel/panel-rules.ts`, `src/app/features/boards/view-editor/view-editor.util.ts` and its chip/section/value components, `src/assets/i18n/en.json`, `e2e/tests/boards/views-rules.spec.ts`.
- **Priority / complexity:** medium priority (one direct request, one earlier duplicate #8615, and a maintainer research note on views missing new projects). Medium complexity: about 10 source files, no schema bump, no new actions, effects or migrations.

## Problem Statement

A user who runs a weekly review with view sections ("needs estimate", "needs project", "needs deadline", "needs tag") reports two problems:

1. Tasks from a "Someday/Maybe" project show up in those sections, and there is no way to leave one project out.
2. A section that lists projects one by one does not pick up projects created later.

Today the rule engine only knows the inclusion list `TaskCriteria.projectIds` (`src/app/features/tasks/task-criteria/task-criteria.model.ts:49-50`), checked at `src/app/features/tasks/task-criteria/task-criteria.ts:149-151`. A section without a project rule already shows every project, including later ones, but nothing can take one out. The issue suggests an "inverted" flag on the existing project rule or a new rule.

The project rule is used in three places, and all three must stay correct:
- **which tasks a section shows:** `panelToCriteria` → `matchesTaskCriteria`
- **which project a moved task goes to:** `getChangesToMatch`, `task-criteria.ts:304-307`
- **which project a new task gets:** `getNewTaskFields`, `panel-rules.ts:72-88`

Boards are a persisted, synced `MODEL_CONFIGS` slice (`src/app/op-log/model/model-config.ts:54,121`), so released clients must keep reading the saved data correctly.

**Repo drift:** the planning snapshot is commit `6104ba7bb7abc7e4e5a256ad0e139d5fed6ef0f8` on `master`. The current checkout (branch `exclude-projects-rule`, commit `ce9581e99`) is that commit plus one commit that only adds an earlier, rejected draft of this plan (`.hublaunch/plans/2026-12-25-11-36-views-excluded-projects-rule.md`). No source file changed, and every `file:line` below was re-checked at the current checkout. **Follow this file, not the earlier draft**; the draft's test-case section was rejected, and this file replaces it.

#### Planning Context

- **Requirements:**
  - A section can exclude chosen projects.
  - Every other project is included, the Inbox and projects created later included.
  - Moves and new tasks never put a task into an excluded project.
  - The existing **Project** rule, "Save as view…" and the filter menu behave exactly as before.
  - Saved data stays readable by released clients (v20.4.0 has the view editor).
- **Decisions made (with rationale):**
  - *Separate optional field `excludedProjectIds`, not an inverted flag.* This was chosen explicitly over the "as requested" flag. The locked vocabulary says "a new rule is a new word or a new optional field, not a new meaning for an old one" (`docs/plans/2026-10-30-saved-views.md:108-118`). With an inverted `projectIds`, released clients would show, move into and create tasks in exactly the excluded projects. With a new field they ignore it: they show extra tasks, and nothing is lost. The PR body repeats this sentence: *"This adds a separate Excluded Projects rule instead of the inverted flag the issue sketched, because released clients would read an inverted project list as the allowed projects."*
  - *No schema bump, no migration, no new action types or effects.* The field is optional and absent means "no exclusion" (sync rules 10–11). It rides the existing `[Boards] Update Board` / `Add Board` ops.
  - *No match mode* (unlike Excluded Tags). A task has exactly one project, so "any/all" means nothing.
  - *Moves are refused, never redirected.* A task of an excluded project is refused (the existing snack, and the drag is not accepted). The app never guesses a target project, the Inbox included, because changing a task's project is a big hidden side effect.
  - *New tasks go to the default project.* If that default is excluded, the existing "Hidden by this view" note warns, and the user can change the project chip. No new auto-pick logic.
  - *Project and Excluded Projects conflict in the Add-rule menu.* Excluding projects from an explicit project list only shortens that list, so the editor offers one or the other. A stored panel with both (for example, a released client later added a Project rule) shows both chips, and matching applies both.
- **Out of scope:**
  - Changes to the task-list filter menu or "Save as view…" (they only produce `projectIds`, so they get regression coverage only).
  - Project-deletion cleanup of board ids.
  - Plugin API and shared sync schema (there are no board types in `packages/plugin-api/src` or `packages/shared-schema/src`).
  - A `docs/public/` page (none covers view rules yet). Changes to the existing Project rule's label or behaviour (principle 5: muscle memory).
  - Posting anything on the upstream project. A person does that later.

### Assumptions

Nobody could be asked, so each open point was decided by following what the codebase already does:

1. **Field and rule names.** The stored field is `excludedProjectIds?: string[]` (mirrors `excludedTagIds`), and the editor rule id is `excludedProjects` (mirrors `excludedTags`). The label is **"Excluded Projects"** (mirrors "Excluded Tags", `F.BOARDS.FORM.TAGS_EXCLUDED`, `en.json:239`), under the new key `F.BOARDS.EDITOR.RULE_EXCLUDED_PROJECTS` next to `RULE_BACKLOG`/`RULE_DONE`/`RULE_UNTAGGED` (`en.json:217-219`).
2. **Defaults stay clean.** The field is not added to `DEFAULT_PANEL_CFG` (`src/app/features/boards/boards.const.ts:123-134`) or to the default boards. `toEditorModel` merges that constant into every panel, which would write the field into every view.
3. **No empty values reach an op.** `sanitizePanelCfg` deletes `excludedProjectIds` when it is not an array or ends up empty after dropping `''` and non-string entries. So no op ever carries `[]`, `null` or `['']`, and "all projects" stays a property of `projectIds` alone.
4. **The Inbox can be excluded** like any project. It is an unarchived project, so it is listed by `ProjectService.listInTreeOrder()` (`src/app/features/project/project.service.ts:146-149`), which the chip's project menu uses.
5. **Missing ids are kept.** Ids of deleted or archived projects stay in the list and are counted on the chip ("1 archived or deleted project"), as with the Project rule. They never block a move.
6. **Both rules on one stored panel:** both apply (AND). The move target is the first included project that isn't excluded, else the move is refused. A new task gets the first included project that isn't excluded, else the default project.
7. **Released-client degradation is accepted.** Until they update, released clients show the excluded project's tasks in that section and allow moving them in without a project change. Their editor spreads the panel, so a later edit there keeps the exclusion (proven for unknown keys by `e2e/tests/boards/view-editor.spec.ts:170-229`).
8. **Docs.** No `docs/public/` page owns view rules, so per `docs/documentation-guide.md:32` this makes a minimal correction in `docs/wiki/4.05-Board-View.md` and names the intended public page in the PR. The field is also added to the stored-vocabulary note in `docs/plans/2026-10-30-saved-views.md` and in the `boards.model.ts` comment.
9. **E2E placement.** E2E tests go in `e2e/tests/boards/views-rules.spec.ts`, which the project's sandbox e2e command already runs, in a new `test.describe('Excluded Projects rule', …)` block inside the existing `test.describe('View rules', …)` (line 27). Each test name ends with `(exclude-projects-rule ACn)`, and each runnable case script runs exactly that test by its label.
10. **Each case owns its data and runs safely beside the others.** Every test runs in its own fresh browser context (`e2e/fixtures/test.fixture.ts`), so app data (IndexedDB) is never shared. On top of that, the case script derives a token from `$HULA_E2E_CASE_TOKEN` (fallback: `$HULA_E2E_RUN_ID-<ACn>`) and uses it for (a) its own temp folder with the log and a private Playwright `--output` folder (Playwright empties its output folder when a run starts, so the shared default `.tmp/e2e-test-results/test-results` from `e2e/playwright.config.ts:200` would let parallel cases wipe each other's artifacts), and (b) the env var `E2E_CASE_TOKEN`, which the new tests add to every project, task and view name they create. Without the env var (a plain `npm run e2e:file` run) names fall back to `testPrefix` alone, so upstream runs are unaffected. All active cases are marked `"parallelSafe": true`.
11. **Not a sync fix.** This is not a sync bug fix, so sync rules 12–16 (conflict-fix evidence, sync PR cap) don't apply. The persisted-model review (`docs/feature-review-guide.md` § Long-term cost of a change) does, and its answer goes in the PR body.
12. **No upstream references.** The commit message carries no issue number (contribution-mode rule). The PR body on the fork uses one closing keyword, `Fixes #12910`, and no `owner/repo#n` cross-reference or upstream issue URL, so nothing is posted to the upstream issue's timeline.

## Detailed Requirements

### Functional

1. **Filtering:** a section with the Excluded Projects rule shows every task whose project is not in the list. That includes Inbox tasks and tasks of projects created after the view was saved. It shows no task from an excluded project. Subtasks follow their own `projectId`, which equals the parent's.
2. **Moving into the section** (drag, keyboard `Ctrl+Shift+Arrow`, menu move):
   - A task of an excluded project is refused with `T.F.BOARDS.V.S_CANT_MOVE_HERE` ("No change makes this task fit the column's rules, so it can't be moved here", `en.json:275`), and the drag predicate rejects it. It keeps its project and every other field.
   - A task of an allowed project gets the section's other rules (priority, tags, dates…), and its project doesn't change.
3. **Adding a task in the section:**
   - The task gets the default project (`board-panel.component.ts:977-980`: the configured default project, else the Inbox) and shows in the section.
   - If that default is excluded, the add-task bar shows "Hidden by this view" before adding (existing `isHiddenInView`, `add-task-bar.component.ts:238-249`; label `en.json:1857`).
   - The add row is not hidden, because the user can change the project chip.
4. **View editor:**
   - **Excluded Projects** is offered in the Add-rule menu's **Where** group, right after **Project**.
   - Adding it opens its project menu (filter from 9 projects, folder paths), like the Project rule.
   - Its chip shows `Excluded Projects:` with the chosen projects and a count of missing ones.
   - Its × removes it.
   - Left empty, it saves as no rule.
5. **Conflict:** while a section shows a Project rule, **Excluded Projects** is disabled in Add rule with "Conflicts with Project" (`T.F.BOARDS.EDITOR.CONFLICTS_WITH`, `en.json:187`), and the other way round.
6. **Unchanged behaviour:** the Project rule, "Save as view…", the filter menu, default views and untouched saves behave exactly as before.

### Technical

- `BoardSrcCfg.excludedProjectIds?: string[]`: optional, plain string array, never stored empty, absent from `DEFAULT_PANEL_CFG`.
- `TaskCriteria.excludedProjectIds?: string[]`: in memory only. It is set by `panelToCriteria` only when the list is non-empty, and mapped back by `criteriaToPanelFields`.
- Every write-back keeps going through `getPanelChangesToMatch` (`panel-rules.ts:31-40`). There is no new path that changes a task.
- No `CURRENT_SCHEMA_VERSION` bump, no migration, no new NgRx action/effect/meta-reducer, no change to `op-log/validation` (`createValidate<BoardsState>()` at `src/app/op-log/validation/validation-fn.ts:50` ignores unknown properties on released clients and accepts the new optional array here).

### Non-Functional

- **Performance:** one `Array.includes` on a short list per task match. The task component hot path is not touched.
- **Privacy/offline:** local data only. Nothing is logged or sent.
- **Code style:** no `any`, signals/`computed` for derived state, no template function calls (a `computed` is used instead), `npm run checkFile` on every changed `.ts`/`.scss`.
- **Compatibility:** released clients read and keep the field (they ignore it), so there is no data loss and no repair prompt.

## Proposed Solution

Add one optional stored field and carry it through the existing pipeline. The matcher rejects excluded projects, the move target and the new-task project skip them, and the editor gets one more list rule built from the existing project-rule pieces.

```
stored panel (BoardPanelCfg)            in memory (TaskCriteria)          effects of the rule
┌───────────────────────────┐  panelToCriteria  ┌────────────────────────┐
│ projectIds: ['']          │ ───────────────▶ │ excludedProjectIds: [S]│──▶ matchesTaskCriteria: task.projectId ∈ S → false
│ excludedProjectIds: [S]   │ ◀─────────────── │                        │──▶ getChangesToMatch: target = first projectIds ∉ S,
└───────────────────────────┘ criteriaToPanel  └────────────────────────┘      else null (refused move / "Hidden by this view")
      ▲ sanitizePanelCfg (drop [], null, '')                               ──▶ getNewTaskFields: first projectIds ∉ S, else default
      │
view editor: VIEW_RULES.excludedProjects row + RULE_CONFLICTS pair + project chip (rule-aware)
```

`sanitizePanelCfg` (run by the reducer on `loadAllData`, `addBoard` and `updateBoard`, `src/app/features/boards/store/boards.reducer.ts:10-13,149-180`) normalizes the field. So the editor, the panels and every op only ever see a non-empty array or no key. The view editor needs one new `VIEW_RULES` row, a conflict pair, and three small "is this a project rule?" branches in the chip, section and value components, which already render the Project rule.

<details><summary><b>Implementation Detail</b></summary>

## Implementation Steps

Style survey (follow the majority idioms already in these files):
- **Rule metadata:** lookup tables (`Record`-typed `VIEW_RULES`, `RULE_CONFLICTS`), not `switch`.
- **Matchers:** early-return guards (`if (…) return false;`).
- **`sanitizePanelCfg`:** `delete (out as Partial<BoardPanelCfg>).field` for absent fields (`boards.util.ts:130-135`).
- **Editor model:** `without(panel, key)` (`view-editor.util.ts:117`).
- **Derived state:** signals with `computed`.
- **Tests:** Jasmine `describe`/`it`, added inside the existing `describe` blocks named below.

### Phase 1: Stored model and criteria

1. **`src/app/features/boards/boards.model.ts`**
   - After `projectIds?: string[];` (line 34) add:
     ```ts
     // "Excluded Projects": tasks of these projects never match. Absent = none
     // excluded; never stored empty (`sanitizePanelCfg`), not in
     // DEFAULT_PANEL_CFG. Released clients don't know it and show those tasks.
     excludedProjectIds?: string[];
     ```
   - In the locked-vocabulary comment (lines 46-52), extend the "Types:" sentence: `…, \`isUntagged\` boolean, \`excludedProjectIds\` string array, \`BoardCfg.boardCols\` number.`
2. **`src/app/features/tasks/task-criteria/task-criteria.model.ts`**: after `projectIds?: string[];` (line 50) add:
   ```ts
   /** Tasks of these projects never match. Absent = none excluded. */
   excludedProjectIds?: string[];
   ```
3. **`src/app/features/tasks/task-criteria/task-criteria.ts`**
   - `matchesTaskCriteria`: right after the `projectIds` check (lines 149-151) add:
     ```ts
     if (criteria.excludedProjectIds?.includes(task.projectId)) return false;
     ```
   - `getChangesToMatch`: replace the project block (lines 304-307) with:
     ```ts
     if (criteria.projectIds && !criteria.projectIds.includes(task.projectId)) {
       // Never into an excluded project; none left refuses the move.
       const target = criteria.projectIds.find(
         (id) => !criteria.excludedProjectIds?.includes(id),
       );
       if (!target) return null;
       changes.projectId = target;
     }
     ```
     This keeps today's behaviour for an empty `projectIds` (`find` gives `undefined` → `null`, same as the removed `if (!criteria.projectIds.length) return null;`). A task of an excluded project gets no project change, so the existing re-check of the simulated task (lines 363-368) returns `null` and the move is refused. Add one sentence saying so to the function's JSDoc (lines 289-294).
   - `isCriteriaUnreachableForNewTasks` (lines 433-438) stays unchanged, because the user can still pick another project in the bar.
4. **`src/app/features/boards/boards.util.ts`**
   - `sanitizePanelCfg` (lines 75-139): after the `isUntagged` block (lines 133-135), before `return out;`, add:
     ```ts
     const excludedProjectIds = Array.isArray(out.excludedProjectIds)
       ? out.excludedProjectIds.filter((id) => typeof id === 'string' && id !== '')
       : [];
     if (excludedProjectIds.length) {
       out.excludedProjectIds = excludedProjectIds;
     } else {
       delete (out as Partial<BoardPanelCfg>).excludedProjectIds;
     }
     ```
     Add a bullet to its JSDoc: "Drops an empty or malformed `excludedProjectIds` and its `''` entries, so no op carries an empty exclusion." The function must stay idempotent, and a panel without the field must stay without the key.
   - `panelToCriteria` (lines 269-312): after the `projectIds` block (lines 279-284) add:
     ```ts
     if (panel.excludedProjectIds?.length) {
       criteria.excludedProjectIds = panel.excludedProjectIds;
     }
     ```
   - `criteriaToPanelFields` (lines 461-482): after the `projectIds` line (470) add `if (criteria.excludedProjectIds?.length) fields.excludedProjectIds = criteria.excludedProjectIds;`.
   - Do **not** touch `toEditorModel`/`normalizeBoardForSave`/`DEFAULT_PANEL_CFG`. They already spread the panel and run `sanitizePanelCfg`.
5. **`src/app/features/boards/board-panel/panel-rules.ts`** `getNewTaskFields` (lines 72-88): skip excluded ids:
   ```ts
   const excluded = criteria.excludedProjectIds ?? [];
   const firstProjectId = isAllProjects(cfg.projectIds)
     ? undefined
     : firstSpecificProjectId(cfg.projectIds?.filter((id) => !excluded.includes(id)));
   ```
   (`firstSpecificProjectId` takes `string[] | undefined`, `boards.util.ts:61-63`.) Update the JSDoc: "project: the rule's first project that isn't excluded, else none (the panel falls back to the default project)."
   - `board-panel.component.ts` needs no change. `newTaskTarget`/`newTaskPrefill`/`_defaultProjectId` (lines 923-980) already fall back to the default project and compute "Hidden by this view" through `getPanelChangesToMatch`.

### Phase 2: View editor

6. **`src/app/features/boards/view-editor/view-editor.util.ts`**
   - `ViewRuleId` (lines 27-39): add `| 'excludedProjects'` after `'project'`.
   - `VIEW_RULE_GROUPS` (line 46): `rules: ['project', 'excludedProjects', 'backlog']`.
   - `SelectRuleId` (lines 69-72): add `'excludedProjects'` to the excluded union.
   - `VIEW_RULES` (lines 172-180): add a row right after `project`, following the `excludedTags` row (lines 210-215):
     ```ts
     excludedProjects: {
       label: T.F.BOARDS.EDITOR.RULE_EXCLUDED_PROJECTS,
       isSet: (panel) => (panel.excludedProjectIds ?? []).length > 0,
       remove: (panel) => without(panel, 'excludedProjectIds'),
       items: { of: 'projects', ids: (panel) => panel.excludedProjectIds },
     },
     ```
     It has no `add`, so it starts empty and its menu opens.
   - `RULE_CONFLICTS` (lines 343-355): add `project: ['excludedProjects']` and `excludedProjects: ['project']`. Extend the comment: "Project and Excluded Projects: excluding projects from a project list only shortens that list, so the editor offers one or the other; a stored panel with both (a released client added projects later) applies both."
   - Next to `TagRuleId` (line 505) add:
     ```ts
     export type ProjectRuleId = 'project' | 'excludedProjects';
     export const isProjectRule = (rule: ViewRuleId): rule is ProjectRuleId =>
       rule === 'project' || rule === 'excludedProjects';
     ```
   - After `withProjectToggled` (lines 621-627) add:
     ```ts
     /**
      * Toggles a project of the Excluded Projects rule, keeping the others
      * (unknown ones too) in order; none left removes the field.
      */
     export const withExcludedProjectToggled = (
       panel: BoardPanelCfg,
       id: string,
     ): BoardPanelCfg => {
       const ids = withIdToggled(panel.excludedProjectIds ?? [], id);
       return ids.length
         ? { ...panel, excludedProjectIds: ids }
         : without(panel, 'excludedProjectIds');
     };
     ```
     (`withIdToggled` is at line 614.)
7. **`src/app/features/boards/view-editor/view-rule-chip/view-rule-chip.component.ts`**
   - `kind` (line 126): `return isProjectRule(rule) ? 'project' : 'flag';`
   - Add, mirroring `_tagIds` (lines 141-146):
     ```ts
     private readonly _projectIds = computed(() =>
       this.part().rule === 'excludedProjects'
         ? this.panel().excludedProjectIds
         : this.panel().projectIds,
     );
     ```
     Use it in `projectRows` (line 192): `new Set(this._projectIds() ?? [])`.
   - `toggleProject` (lines 289-291): branch on the rule:
     ```ts
     this.panelChange.emit(
       this.part().rule === 'excludedProjects'
         ? withExcludedProjectToggled(this.panel(), id)
         : withProjectToggled(this.panel(), id),
     );
     ```
   - The template (`view-rule-chip.component.html:118-145`) already renders `@case ('project')` and needs no change.
8. **`src/app/features/boards/view-editor/view-editor-section/view-editor-section.component.ts`**
   - `EMPTY_ADDED_RULES` (lines 50-54): add `'excludedProjects'`.
   - `_toShown` (line 282): `items: isProjectRule(part.rule) ? this._projectsById() : this._tagsById(),`
9. **`src/app/features/boards/view-editor/view-rule-value/view-rule-value.component.ts` + `.html`**: add `readonly isProjectPart = computed(() => isProjectRule(this.part().rule));`. In the template (line 16) replace `@if (part().rule === 'project')` with `@if (isProjectPart())`, so the missing-id note reads "archived or deleted project(s)" for this rule too.
10. **`src/assets/i18n/en.json`**: in `F.BOARDS.EDITOR`, between `RULE_DONE` (line 218) and `RULE_UNTAGGED` (line 219), add `"RULE_EXCLUDED_PROJECTS": "Excluded Projects",`. Edit only `en.json` (it has no placeholders), then run `npm run int` (`tools/extract-i18n-single.js` → `tools/extract-i18n.js`) to regenerate `src/app/t.const.ts`. Don't hand-edit `t.const.ts`.

### Phase 3: Unit tests (next to the existing ones)

11. **`src/app/features/tasks/task-criteria/task-criteria.spec.ts`**
    - In `describe('matchesTaskCriteria')` (line 89): add tests for these cases:
      - the excluded project's task does not match
      - an Inbox task and another project's task do match
      - with both `projectIds` and `excludedProjectIds`, both apply
    - In `describe('getChangesToMatch')` (line 226): add tests for these cases:
      - task in an excluded project, no project rule → `null`
      - `projectIds: ['A','B']`, `excludedProjectIds: ['A']`, task in `C` → `projectId: 'B'`
      - `projectIds: ['A']`, `excludedProjectIds: ['A']` → `null`
      - task in an allowed project with `priority: 3` → `{ priority: 3 }` and no `projectId`
      - `projectIds: []` still gives `null` (unchanged behaviour)
12. **`src/app/features/boards/boards.util.spec.ts`**
    - In `describe('sanitizePanelCfg: rule fields')` (line 920), add tests for these cases:
      - `[]`, `null`, `['']`, the string `'p1'` and `[1]` each delete the key
      - `['', 'p1', 'p2']` → `['p1','p2']`
      - a panel without the field gets no key
      - running the function twice gives the same result
    - In `describe('panelToCriteria: rules added for views')` (line 792): a non-empty list is mapped, and an absent one gives no key.
    - In `describe('criteriaToPanelFields')` (line 1049): the list maps back.
    - In `describe('doesTaskMatchPanel')`, next to `describe('projectIds')` (line 564): the panel hides the excluded project's tasks and shows the Inbox's.
13. **`src/app/features/boards/testing/view-editor-fixtures.ts`** (`UNTOUCHED_SAVE_FIXTURES`, line 48): add `same('an excludedProjectIds panel, a deleted id kept', board('excludedProjects', [panel({ id: 'a', excludedProjectIds: ['p1', 'deleted-project'] })]))`. This one fixture is shared by `boards.util.spec.ts:1014`, `view-editor.util.spec.ts:355` and `board-edit.component.spec.ts:140`, which prove an untouched save keeps the field. The existing fixtures without the field prove that no key is added.
14. **`src/app/features/boards/board-panel/panel-rules.spec.ts`**
    - In `describe('new tasks')` (line 99), add tests for these cases:
      - `projectIds: ['A','B']` + excluded `['A']` → `projectId: 'B'`
      - excluded only → no `projectId`
      - `projectIds: ['A']` + excluded `['A']` → no `projectId`
    - In `describe('add-task bar choices')` (line 139): a new Inbox task with `excludedProjectIds: ['INBOX_PROJECT']` → `getPanelChangesToMatch` gives `null`, and `isHiddenByBarChoices(null)` is `true`.
15. **`src/app/features/boards/view-editor/view-editor.util.spec.ts`**
    - Extend `'reads rule presence from stored values'` (line 56): add `excludedProjectIds: ['x']` and expect `'excludedProjects'` right after `'project'`. The loop test `'adds every rule and removes it again…'` (line 89) then covers removal automatically.
    - In `'adds rules with the first useful option'`: `withRuleAdded(panel(), 'excludedProjects')` (`withRuleAdded` at `view-editor.util.ts:388`) equals `panel()`.
    - `getAddRuleMenu(['project'])` (`view-editor.util.ts:371`) marks `excludedProjects` with `conflictsWith: 'project'`, and the other way round.
    - `withExcludedProjectToggled`: adds; removes; the last id removed deletes the key; an unknown id is kept.
    - `getRuleParts` (`view-editor.util.ts:577`): a deleted id gives `missingCount: 1`.
16. **`src/app/features/boards/view-editor/view-editor-section/view-editor-section.component.spec.ts`**: adding `excludedProjects` opens the chip's project menu, and the shown part maps ids to projects, not tags. Follow the project-filter test at line 75 for setup.
17. **`src/app/features/boards/board-panel/board-panel.component.spec.ts`**
    - In `describe('multi-project filtering')` (line 634): a panel with `excludedProjectIds` hides those tasks.
    - In `describe('additionalTaskFields - projectId assignment')` (line 661): the excluded project is skipped.
    - Following `describe('a rule naming a tag that does not exist')` (lines 1901-1942): `canEnter`/`canEnterCard` are `false` for a task of an excluded project and `true` for an Inbox task.
18. **`src/app/features/boards/store/boards.reducer.spec.ts`**: `updateBoard` with a panel `excludedProjectIds: []` stores no key, and `['p1']` is kept. `addBoard` with `['']` stores no key.

### Phase 4: E2E tests (project suite) and case scripts

19. **`e2e/tests/boards/views-rules.spec.ts`**
    - Extend the file docstring (lines 14-17) with "the Excluded Projects rule".
    - Add the missing imports from `../../utils/view-helpers` (`addViewRule`, `readBoard`, `viewRuleChip`; the file already imports `createView`, `openViewEditor`, `saveViewEditor`, `viewEditorSection` at lines 4-12) and reuse the file's own `viewIdFromUrl` (line 19).
    - Add local helpers at the top of the file. Follow `storedTagIds` in `e2e/tests/boards/views-missing-tags.spec.ts:5-23`, which reads through `window.__e2eTestHelpers.store`:
      - `projectIdByTitle(page, title)`
      - `storedTask(page, id) → { projectId, priority }`
    - Add a name helper for the case namespace (Assumption 10):
      ```ts
      // A harness running cases side by side passes a token so every name a
      // test creates is unique to its run; plain runs use testPrefix alone.
      const caseToken = process.env.E2E_CASE_TOKEN;
      const ownName = (testPrefix: string, name: string): string =>
        caseToken ? `${testPrefix}-${caseToken}-${name}` : `${testPrefix}-${name}`;
      ```
      Every project, task and view title in the new tests is built with `ownName(testPrefix, '…')`.
    - Add a `test.describe('Excluded Projects rule', () => { … })` block inside `test.describe('View rules', …)`. Each test:
      - creates its own projects (`projectPage.createProject(ownName(testPrefix, 'Someday'))`, `e2e/pages/project.page.ts:48`) and tasks (`projectPage.navigateToProjectByName`, then `workViewPage.waitForTaskList()` and `workViewPage.addTask`)
      - creates its own view with `createView` from `e2e/utils/view-helpers.ts:353`; `addViewRule` (lines 189-207) already ticks projects in any rule menu that opens a project list
      - uses web-first assertions only (`toHaveCount`, `toBeVisible`, `toContainText`) and no fixed sleeps
      - has a name that ends with its label
    - The tests, one per label:
    - **AC1** `an Excluded Projects section lists every other project, the Inbox too (exclude-projects-rule AC1)`
      - Setup: projects `Someday` and `Work` (via `ownName`), one task in each plus one Inbox task.
      - View: one section with `{ rule: 'Excluded Projects', projects: [someday] }`.
      - Assert in `boards board-panel task`: the Inbox and Work tasks have count 1, and the Someday task has count 0.
    - **AC2** `a project created after the view is saved shows in an Excluded Projects section (exclude-projects-rule AC2)`
      - Create `Someday` and save the view excluding it.
      - Then create `Later` with one task, and go back to `#/boards/<id>` (use `viewIdFromUrl`).
      - The Later task is listed.
    - **AC3** `a task of an excluded project can't be moved into the section (exclude-projects-rule AC3)`
      - View: `layout: 'board'` with columns `Any` and `High, not Someday` (rules: Excluded Projects = Someday, Priority = High).
      - Focus the Someday task's card (`planner-task`) in column 0 and press `Control+Shift+ArrowRight`.
      - The snack `snack-custom` filtered by "can't be moved here" has count 1. The card stays in column 0 (count 1) and column 1 has count 0.
      - `storedTask` gives the Someday id and no priority, and the task is still listed on the Someday project page. Pattern: `e2e/tests/boards/views-missing-tags.spec.ts:57-68`.
    - **AC4** `a task of another project moved in keeps its project and gets the other rules (exclude-projects-rule AC4)`
      - Same board. Move an Inbox task into column 1.
      - Column 1 shows it, and `storedTask` gives `projectId: 'INBOX_PROJECT'` and `priority: 3`.
      - It is still listed on the Inbox page.
    - **AC5** `a task added in an Excluded Projects section goes to the Inbox (exclude-projects-rule AC5)`
      - One-section view excluding Someday.
      - `workViewPage.addTask(ownName(testPrefix, 'Added here'), false, null)`, following `e2e/tests/boards/views-sections.spec.ts:229-255`.
      - The task is listed in the section and on the Inbox page, and has count 0 on the Someday page.
    - **AC6** `excluding the default project warns "Hidden by this view" in the add-task bar (exclude-projects-rule AC6)`
      - One-section view with Excluded Projects = `Inbox`.
      - Open the global bar (`.tour-addBtn`) and type a title into `add-task-bar.global .main-input`.
      - `add-task-bar.global .view-hidden-note` is visible and contains "Hidden by this view".
      - Close the bar with Escape and don't submit.
    - **AC7** `the view editor adds, keeps and removes the Excluded Projects rule (exclude-projects-rule AC7)`
      - Create the view via the editor and save.
      - `readBoard` (lines 68-89) gives `excludedProjectIds` equal to `[somedayId]`.
      - Reopen with `openViewEditor`. `viewRuleChip(section, 'Excluded Projects')` contains the Someday title.
      - Click `Remove rule: Excluded Projects` (pattern `e2e/tests/boards/view-editor.spec.ts:76-78`) and save.
      - The Someday task is listed, and `'excludedProjectIds' in panel` is `false`.
    - **AC8** `Project and Excluded Projects are not offered next to each other (exclude-projects-rule AC8)`
      - In the editor, section 0 gets a Project rule. Open its **Add rule** menu.
      - The `menuitem` named `/^Excluded Projects/` is disabled and contains "Conflicts with Project". Press Escape.
      - Section 1 gets Excluded Projects. The `menuitem` named `/^Project/` is disabled and contains "Conflicts with Excluded Projects".
    - **AC9** `the Project rule still filters, moves and adds into its project (exclude-projects-rule AC9)`
      - Board with columns `Any` and `Work only` (Project = Work).
      - Column 1 lists only Work tasks.
      - Keyboard-move an Inbox task in. `storedTask` gives the Work id, and the task is listed on the Work page.
      - Add a task with column 1's `/^Add task to /` button, typing into `add-task-bar .main-input` inside that panel (pattern `e2e/tests/boards/views-sections.spec.ts:220-226`). It is listed on the Work page and not on the Inbox page.
    - **AC10** `Save as view from a project still limits the view to that project (exclude-projects-rule AC10)`
      - On the `Work` project, filter Planned Date = Not specified and save the view. Follow `views-rules.spec.ts:85-128`.
      - The view lists the Work task and not an Inbox task.
      - `readBoard` gives `projectIds: [workId]`, and `'excludedProjectIds' in panel` is `false`.
    - **AC11** `the view editor keeps an exclusion it doesn't touch and writes none into other views (exclude-projects-rule AC11)`
      - Dispatch `[Boards] Add Board` as at `e2e/tests/boards/view-editor.spec.ts:175-207` with two views (ids and titles built with `ownName`):
        - view A: panel with `excludedProjectIds: [somedayId]` and `energyLevel: 'high'`
        - view B: old shape, no `excludedProjectIds`
      - Also dispatch a third view C with `excludedProjectIds: []`, as a faulty client might write.
      - Open A's editor. Assert that the `Excluded Projects` chip names Someday, add Priority = High, and save.
      - `readBoard(A)` panel contains `excludedProjectIds: [somedayId]`, `energyLevel: 'high'` and `priorityRule: '3'`.
      - Rename B and save. `'excludedProjectIds' in panel` is `false`.
      - `readBoard(C)` panel has no `excludedProjectIds` key.
    - **AC12** `an Excluded Projects view survives a reload without a repair prompt (exclude-projects-rule AC12)`
      - Register a `page.on('dialog', …)` collector for repair messages, adapting `captureRepairDialogs`/`REPAIR_DIALOG_RE` from `e2e/tests/sync/supersync-simple-counter-delete-update-7330.spec.ts:44-68`.
      - Create the view excluding Someday, then `waitForStatePersistence(page)` (already imported, line 3) and `page.reload()` (pattern `views-sections.spec.ts:113-116`), and go back to the view.
      - The Someday task has count 0 and the Inbox task has count 1. Reopening the editor shows the chip naming Someday.
      - The collected repair messages are an empty list.
20. **Case scripts.** Write the following and `chmod +x` all of them. They never call `hula`, so no `gh` stub is needed.
    - **`.hublaunch/e2e/cases/exclude-projects-rule/_run.sh`**: a plan-local helper.
      ```bash
      #!/usr/bin/env bash
      # Runs this plan's one labelled Playwright test: _run.sh AC<n>
      # Each case owns its namespace: names in the app, its log and its
      # Playwright output folder all carry the case token.
      set -uo pipefail
      ac="${1:?usage: _run.sh AC<n>}"
      cd "${HULA_E2E_REPO_ROOT:?HULA_E2E_REPO_ROOT is not set}" || exit 1
      raw="${HULA_E2E_CASE_TOKEN:-${HULA_E2E_RUN_ID:-local}-${ac}}"
      token="$(printf '%s' "$raw" | tr -c 'A-Za-z0-9-' '-' | cut -c1-24)"
      work="$(mktemp -d "${TMPDIR:-/tmp}/exclude-projects-rule-${token}.XXXXXX")" || exit 1
      trap 'rm -rf "$work"' EXIT
      E2E_CASE_TOKEN="$token" \
      E2E_BASE_URL="${HULA_E2E_BASE_URL:-${HULA_E2E_PREVIEW_URL:-http://localhost:4242}}" \
      E2E_WORKERS=1 \
        npx playwright test --config e2e/playwright.config.ts --project=chromium \
        --reporter=list --retries=0 --output "$work/results" \
        --grep "\\(exclude-projects-rule ${ac}\\)" \
        e2e/tests/boards/views-rules.spec.ts >"$work/log" 2>&1
      status=$?
      passed="$(grep -Eo '[0-9]+ passed' "$work/log" | tail -n1 | grep -Eo '[0-9]+' || true)"
      if [ "$status" -eq 0 ] && [ "${passed:-0}" -ge 1 ] && ! grep -Eq '[0-9]+ failed' "$work/log"; then
        echo "${ac} OK passed=${passed} token=${token}"
        exit 0
      fi
      tail -n 40 "$work/log"
      echo "${ac} FAIL passed=${passed:-0} exit=${status} token=${token}"
      exit 1
      ```
      - The escaped `)` makes `AC1` never match `AC10`–`AC12`. "No tests found" exits non-zero, and `0 passed` fails.
      - `--output "$work/results"` keeps each case's artifacts private. The config's shared `outputDir` (`e2e/playwright.config.ts:200`) is emptied by every run that starts, so two cases at once would otherwise delete each other's files.
      - `E2E_BASE_URL` being set means the config starts no dev server of its own (`e2e/playwright.config.ts:186`), so parallel cases never fight over port 4242.
      - The global setup builds the bundled plugins only when their manifest is missing (`e2e/global-setup.ts:53-84`). The sandbox's own e2e command and any earlier run already build it, so parallel cases normally skip that step.
    - **`.hublaunch/e2e/cases/exclude-projects-rule/<n>.sh`** for n = 1..12. Each holds `#!/usr/bin/env bash` and the single line `exec bash "$HULA_E2E_REPO_ROOT/.hublaunch/e2e/cases/exclude-projects-rule/_run.sh" AC<n>`.
21. **Self-check the cases the way the harness runs them.**
    1. Start the app on port 4242 in the background with `npm run startFrontend:e2e`. The first compile can take minutes.
    2. For each `n`, run:
       ```bash
       env -i PATH="$PATH" HOME="$(mktemp -d)" LANG=C HULA_E2E_REPO_ROOT="$PWD" \
         HULA_E2E_BASE_URL=http://localhost:4242 HULA_E2E_RUN_ID=selfcheck-1 \
         HULA_E2E_CASE_TOKEN="selfcheck-1-<n>" \
         bash .hublaunch/e2e/cases/exclude-projects-rule/<n>.sh "" "" <n>
       ```
       If Playwright's browsers live under the real home, add `PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright"`, expanded before `env -i`, so the throwaway `HOME` still finds Chromium.
    3. Run each case twice on the branch. Both runs must pass.
    4. Run two cases at the same time (for example `1.sh` and `7.sh` as two background jobs with different tokens, then `wait`). Both must pass, which shows the cases don't share state.
    5. Stop the server. Run once in a `git worktree add ../sp-master master` checkout with the new `views-rules.spec.ts` tests and the case scripts copied in, and that worktree's own `npm run startFrontend:e2e`.
    6. Record the results in the PR description:
       - AC1–AC8, AC11 and AC12 fail on `master` (the rule isn't offered, or the empty exclusion is kept).
       - AC9 and AC10 are regression guards that pass on both.
    7. Never revert the fix on the branch to watch a case fail.

### Phase 5: Docs and checks

22. **Docs.** Change `docs/wiki/4.05-Board-View.md` and `docs/plans/2026-10-30-saved-views.md` as described in Documentation Updates below.
23. **Checks.**
    - Run `npm run checkFile` on every changed `.ts` file in one call, specs and e2e included.
    - Run `npm run quiet -- test:affected`.
    - Run `E2E_WORKERS=2 npm run quiet -- e2e:file e2e/tests/boards/views-rules.spec.ts --retries=0` (no `E2E_CASE_TOKEN`, to prove the plain run works too).
    - Run `npm run typecheck`.
    - `npm run docs:public:check` is not needed, because no `docs/public` page changes. Follow `docs/wiki/0.01-Style-Guide.md` for the wiki edit.
24. **PR body.** It must include:
    - the sentence about departing from the issue's sketch (Planning Context)
    - the persisted-model answer: "a client that never heard of `excludedProjectIds` validates it as an unknown property (ignored), shows the excluded project's tasks in that section, lets them be moved in without a project change, and keeps the field when its editor saves (it spreads the panel). No data loss, no repair prompt."
    - the base-branch self-check results
    - the intended public docs page ("a `docs/public` how-to for view rules")
    - `Fixes #12910`
    - no upstream cross-references

## Edge Cases

| Case | Expected behaviour | Where handled |
|---|---|---|
| A task of an excluded project is dragged, keyboard-moved or menu-moved into the section | Refused: the drag is rejected, keyboard/menu moves show `S_CANT_MOVE_HERE`, and the task is unchanged | `getChangesToMatch` re-check (`task-criteria.ts:363-368`) → `canEnter`/`moveTasks` (`board-panel.component.ts:178-193, 505-517`) |
| Multi-selection with one excluded-project task | Whole move refused (existing rule) | `board-panel.component.ts:505-517` |
| Default project (Inbox) excluded | Task still created in the Inbox if the user ignores it; the bar shows "Hidden by this view" first | `newTaskPrefill` + `isHiddenByBarChoices(null)` (`panel-rules.ts:118-119`) |
| Every project excluded | Section empty, all moves refused, new tasks warn "Hidden by this view" | Same paths; no special case |
| Stored panel with both Project and Excluded Projects (a released client added projects later) | Both chips shown; matching ANDs them; move target is the first included project that isn't excluded, else refused; new task gets that project, else the default | `getChangesToMatch`, `getNewTaskFields` |
| Excluded id of a deleted or archived project | Kept and counted on the chip ("1 archived or deleted project"); never blocks anything | `getItemsPart`/`getRuleParts` (`view-editor.util.ts:549-598`), `view-rule-value` template |
| `excludedProjectIds` is `[]`, `null`, `['']`, a string or holds non-strings (faulty or newer client) | Normalized on load/add/update: invalid entries dropped, an empty result deletes the key | `sanitizePanelCfg` |
| Subtasks | Follow their own `projectId` (same as the parent's), so subtasks of an excluded parent are excluded too | `matchesTaskCriteria` |
| Released client (v20.4.0) edits the view | Shows extra tasks; its editor keeps the field (spreads the panel) | Existing spread behaviour, AC13 manual check |
| Rule added then left empty | Saves as no rule; no key written | `withExcludedProjectToggled` + `sanitizePanelCfg` |
| "Save as view…" / filter menu | Unchanged; never produce an exclusion | `filter-to-criteria.ts:61-68`, `save-as-view.ts:96-98,120-125` (AC10) |

## Technical Considerations

- **Dependencies:** none added (project rule: never add root dependencies).
- **Persisted model / sync (feature-review-guide § Long-term cost):**
  - The new field is optional, has no runtime default (absent = no exclusion), is not in any default constant, and is never stored empty.
  - No schema bump (rule 10) and no migration.
  - `frozen-state.spec.ts` must stay green unchanged. If it fails, fix the model, never the fixture (rule 11).
  - No new actions, effects or multi-entity writes (rules 1–3, 13, 14 unaffected).
  - Replay is deterministic: matching is pure, and the field travels inside the existing board ops.
  - Concurrent edits of the same board keep resolving through the existing board-entity conflict path. A released client's edit keeps the field because it spreads the panel.
- **Validation:** `createValidate<BoardsState>()` (`validation-fn.ts:50`). Released clients ignore the unknown property, and this client accepts `string[]`. `sanitizePanelCfg` guarantees no `null` reaches typia. `is-related-model-data-valid.ts`/`data-repair.ts` have no board/project cross-checks, so a deleted id can't trigger repair.
- **Security/privacy:** no new logging. Ids only, never titles (rule 9 not triggered). No network.
- **Translations:** one new `en.json` key with no placeholders. `t.const.ts` is regenerated via `npm run int`.
- **E2E namespace:** the only test-side addition for parallel cases is the optional `E2E_CASE_TOKEN` read in `views-rules.spec.ts`. Other e2e specs already read `process.env` (for example `e2e/tests/plugins/plugin-loading.spec.ts`), so this follows existing practice. Without the variable, names are exactly `testPrefix`-based as in every other spec.
- **Agent-control files:** `AGENTS.md`/`CLAUDE.md` are not touched.

## Testing Strategy

- **Unit (Jasmine, Karma):** steps 11–18 cover:
  - the matcher
  - the move target
  - sanitize (idempotence, empty/invalid inputs, no key added)
  - criteria mapping both ways
  - new-task project
  - editor rule table, conflicts, toggle and missing count
  - section menu opening
  - panel `canEnter`
  - reducer normalization
  - untouched-save fixtures (shared by three specs)

  Run with `npm run quiet -- test:affected`.
- **E2E (Playwright, project suite):** the twelve labelled tests in `e2e/tests/boards/views-rules.spec.ts` (step 19). The project's sandbox e2e command already runs this file and credits each test through its `(exclude-projects-rule ACn)` label. Each case script runs one test by its label in its own namespace. The `## End-to-End Test Cases` section below is the single source of truth for the end-to-end scenarios and the manual check (case 13).
- **Manual (post-merge, a person):** case 13. A released v20.4.0 client synced with this build opens and edits a view that excludes a project.

## Documentation Updates

- **`docs/wiki/4.05-Board-View.md`**: a minimal correction, with no new wiki note and no restructuring.
  - "How Boards Work" filters list: change "one or multiple projects" to "one or multiple projects, or every project except some".
  - "Moving Tasks Between Columns" bullets: add "**Excluded Projects**: a task from an excluded project can't be moved in (change its project first); other tasks keep their project."
  - "One List of Every Open Task" section, after step 4: add a short paragraph. "To leave some projects out, for example a Someday/Maybe project, add **Excluded Projects** under **Where** and tick them. Projects you create later are included automatically. A task added in such a view goes to your default project; if that project is excluded, the add-task bar says **Hidden by this view**. **Project** and **Excluded Projects** can't be combined in one section."
- **`docs/plans/2026-10-30-saved-views.md`** § Stored vocabulary (lines 108-118): add "`excludedProjectIds` a string array (added 2026-12 for #12910: absent or empty = no exclusion; released clients ignore it)".
- **`src/app/features/boards/boards.model.ts`**: the field comment and the vocabulary comment, as in step 1.
- **PR:** name the intended public page (a `docs/public` how-to for view rules), per `docs/documentation-guide.md:32`.

## Dependencies & Related Work

- Upstream issue #12910 (the request), with the earlier duplicate #8615 ("all projects except a selected subset").
- Maintainer research `docs/research/2026-12-23-adoption-barriers.md:76`: "views miss new projects until you add them by hand".
- Precedent for a new view capability with a new stored word: commit `b9df772d1` "feat(boards): sort views by project (#11846)". It touched the model comment, `boards.util`, `task-criteria`, `view-editor.util`, `board-panel`, specs and the wiki.
- Saved-views design: `docs/plans/2026-10-30-saved-views.md` (Decisions at lines 94-118).
- Nothing blocks this work. HubLaunch removes `.hublaunch/e2e/cases/exclude-projects-rule/` before merge. The person who submits upstream may drop the ` (exclude-projects-rule ACn)` suffixes and the optional `E2E_CASE_TOKEN` read from the e2e tests.

</details>

## Commit message

```
feat(boards): add an Excluded Projects rule to views

A view section can now list every project except the chosen ones, so a
Someday/Maybe project can be left out and projects created later are
included without editing the view.

The rule is stored as a new optional panel field, excludedProjectIds,
never as a new meaning of projectIds: released clients ignore it and
show a few extra tasks, while an inverted project list would make them
show, move and create tasks in exactly the excluded projects. No schema
bump or migration.

A task of an excluded project is refused when moved into the section,
and no project is guessed for it. New tasks go to the default project;
if it is excluded, the add-task bar warns "Hidden by this view". In the
view editor the rule sits under Where, after Project, and the two can't
be added to the same section.
```

## Acceptance Criteria

- AC1: A view section with the Excluded Projects rule lists tasks from every other project (including the Inbox) and none from the excluded project.
- AC2: A project created after the view was saved is included in a section with the Excluded Projects rule automatically.
- AC3: Moving a task that belongs to an excluded project into that section is refused with the existing message; the task keeps its project and stays where it was.
- AC4: Moving a task from an allowed project into a section with excluded projects applies the section's other rules and leaves the task's project unchanged.
- AC5: A task added from inside a section with excluded projects is created in the default project (the Inbox) and shows in that section; it is never created in an excluded project.
- AC6: When the default project (the Inbox) is itself excluded, the section's add-task bar warns 'Hidden by this view' before the task is added.
- AC7: In the view editor the Excluded Projects rule can be added, shows the chosen projects on its chip, survives save and reopen, and removing it shows the excluded project's tasks again.
- AC8: The Add-rule menu does not offer Excluded Projects next to a Project rule, and vice versa.
- AC9: The existing Project rule works as before: its section lists only the chosen project, a task moved in moves to that project, and a task added there is created in that project.
- AC10: 'Save as view…' from a project's task list still creates a view limited to that project and stores no excluded projects.
- AC11: Saving the view editor keeps excluded projects when only other rules change, and a view without excluded projects is saved without the new field (no empty or null value written).
- AC12: After a reload, a view with excluded projects still excludes them and the app opens without a data-repair prompt.
- AC13: Released clients that don't know the rule keep the stored exclusion and only show extra tasks in that section; no data is lost or rejected.

## End-to-End Test Cases

Every runnable case is a Playwright test in `e2e/tests/boards/views-rules.spec.ts` whose name ends with `(exclude-projects-rule ACn)`, run by its case script (`.hublaunch/e2e/cases/exclude-projects-rule/<n>.sh` → `_run.sh AC<n>`). Each case owns its data: the test runs in its own fresh browser context, every name it creates carries the token from `$HULA_E2E_CASE_TOKEN`, and its log and Playwright output folder live in a private temp folder named after that token and removed on exit. So every case runs on its own and beside the others.

```json
{
  "version": 1,
  "cases": [
    {
      "index": 1,
      "item": "A list view section with the rule Excluded Projects = 'Someday' lists open tasks from the Inbox and from another project, and none from 'Someday'",
      "driver": "cli",
      "script": ".hublaunch/e2e/cases/exclude-projects-rule/1.sh",
      "expectRegex": "^AC1 OK passed=[1-9]",
      "expected": "The Inbox task and the 'Work' task are listed in the section and the 'Someday' task is not. Fails if the Someday task is still listed or a task from another project is missing.",
      "needsRealClaude": false,
      "criterion": "AC1",
      "parallelSafe": true,
      "setup": "Test creates projects '<prefix>-<token>-Someday' and '<prefix>-<token>-Work' (token from $HULA_E2E_CASE_TOKEN), one task in each plus one Inbox task, then a one-section view with Excluded Projects = Someday, all in its own browser context."
    },
    {
      "index": 2,
      "item": "After saving a view that excludes 'Someday', create a brand-new project with a task; the task appears in the section without editing the view",
      "driver": "cli",
      "script": ".hublaunch/e2e/cases/exclude-projects-rule/2.sh",
      "expectRegex": "^AC2 OK passed=[1-9]",
      "expected": "The new project's task is listed in the section. Fails if projects created later are left out, as they are with a hand-picked project list.",
      "needsRealClaude": false,
      "criterion": "AC2",
      "parallelSafe": true,
      "setup": "Test creates '<prefix>-<token>-Someday' (token from $HULA_E2E_CASE_TOKEN), saves the view, then creates '<prefix>-<token>-Later' with one task and reopens the view, all in its own browser context."
    },
    {
      "index": 3,
      "item": "Board view with columns 'Any' and 'High, not Someday' (Excluded Projects = Someday + Priority = High); keyboard-move (Ctrl+Shift+ArrowRight/Down) the Someday task from 'Any' into the second column",
      "driver": "cli",
      "script": ".hublaunch/e2e/cases/exclude-projects-rule/3.sh",
      "expectRegex": "^AC3 OK passed=[1-9]",
      "expected": "The snack 'can't be moved here' appears, the task stays in 'Any' only, and on the Someday project page it is still listed with no priority set. Fails if the task enters the column, changes project (e.g. shows up in the Inbox) or gets the column's priority.",
      "needsRealClaude": false,
      "criterion": "AC3",
      "parallelSafe": true,
      "setup": "Test creates its own 'Someday' project, one Someday task, one Inbox task and the two-column board, all named with the case token from $HULA_E2E_CASE_TOKEN in its own browser context."
    },
    {
      "index": 4,
      "item": "Same board; keyboard-move an Inbox task from 'Any' into 'High, not Someday'",
      "driver": "cli",
      "script": ".hublaunch/e2e/cases/exclude-projects-rule/4.sh",
      "expectRegex": "^AC4 OK passed=[1-9]",
      "expected": "The task appears in the second column with High priority and is still listed on the Inbox page. Fails if the move is refused or the task is moved to another project.",
      "needsRealClaude": false,
      "criterion": "AC4",
      "parallelSafe": true,
      "setup": "Test builds the same two-column board itself (it does not reuse case 3's data): its own 'Someday' project, an Inbox task and the board, all named with the case token from $HULA_E2E_CASE_TOKEN in its own browser context."
    },
    {
      "index": 5,
      "item": "In a one-section view with Excluded Projects = Someday, add a task through the view's add-task bar",
      "driver": "cli",
      "script": ".hublaunch/e2e/cases/exclude-projects-rule/5.sh",
      "expectRegex": "^AC5 OK passed=[1-9]",
      "expected": "The new task shows in the section, is listed on the Inbox page and not on the Someday page. Fails if it is created in Someday or doesn't show in the section.",
      "needsRealClaude": false,
      "criterion": "AC5",
      "parallelSafe": true,
      "setup": "Test creates its own 'Someday' project and one-section view, and adds a task titled with the case token from $HULA_E2E_CASE_TOKEN, in its own browser context."
    },
    {
      "index": 6,
      "item": "In a one-section view with Excluded Projects = Inbox, open the view's add-task bar and type a title",
      "driver": "cli",
      "script": ".hublaunch/e2e/cases/exclude-projects-rule/6.sh",
      "expectRegex": "^AC6 OK passed=[1-9]",
      "expected": "The bar shows the 'Hidden by this view' note before the task is added. Fails if no note appears, so the user would silently create a task that never shows in the view.",
      "needsRealClaude": false,
      "criterion": "AC6",
      "parallelSafe": true,
      "setup": "Test creates its own view excluding the Inbox and types a title carrying the case token from $HULA_E2E_CASE_TOKEN, in its own browser context; nothing is submitted."
    },
    {
      "index": 7,
      "item": "In the view editor, add the 'Excluded Projects' rule, tick 'Someday', save, reopen the editor, then remove the rule with its × and save",
      "driver": "cli",
      "script": ".hublaunch/e2e/cases/exclude-projects-rule/7.sh",
      "expectRegex": "^AC7 OK passed=[1-9]",
      "expected": "After the first save the chip reads 'Excluded Projects' with 'Someday' and the stored panel has excludedProjectIds = [Someday id]. After removal the Someday task is listed again and the stored panel has no excludedProjectIds key. Fails if the rule is not offered, is lost on reopen, or removal leaves the exclusion (or an empty/null value) behind.",
      "needsRealClaude": false,
      "criterion": "AC7",
      "parallelSafe": true,
      "setup": "Test creates its own 'Someday' project, task and view, all named with the case token from $HULA_E2E_CASE_TOKEN in its own browser context, and reads the stored board by the id it created."
    },
    {
      "index": 8,
      "item": "In the view editor, add a 'Project' rule to a section and open 'Add rule'; then on another section add 'Excluded Projects' and open 'Add rule'",
      "driver": "cli",
      "script": ".hublaunch/e2e/cases/exclude-projects-rule/8.sh",
      "expectRegex": "^AC8 OK passed=[1-9]",
      "expected": "'Excluded Projects' is disabled (with its conflict reason) next to a 'Project' rule, and 'Project' is disabled next to an 'Excluded Projects' rule. Fails if both can be added to the same section.",
      "needsRealClaude": false,
      "criterion": "AC8",
      "parallelSafe": true,
      "setup": "Test creates its own project and a two-section view in the editor, named with the case token from $HULA_E2E_CASE_TOKEN in its own browser context."
    },
    {
      "index": 9,
      "item": "Regression of the existing Project rule: board with columns 'Any' and 'Work only' (Project = Work); check the listed tasks, keyboard-move an Inbox task into 'Work only', and add a task in 'Work only'",
      "driver": "cli",
      "script": ".hublaunch/e2e/cases/exclude-projects-rule/9.sh",
      "expectRegex": "^AC9 OK passed=[1-9]",
      "expected": "'Work only' lists only Work tasks; the moved task and the added task are both listed on the Work project page and no longer/never in the Inbox. Fails if the column shows other projects, the move keeps the Inbox, or the new task lands in the Inbox.",
      "needsRealClaude": false,
      "criterion": "AC9",
      "parallelSafe": true,
      "setup": "Test creates its own 'Work' project, Work and Inbox tasks and the two-column board, all named with the case token from $HULA_E2E_CASE_TOKEN in its own browser context."
    },
    {
      "index": 10,
      "item": "Regression of Save as view: on project 'Work' filter the list (e.g. Planned Date = Not specified), choose 'Save as view…' and save",
      "driver": "cli",
      "script": ".hublaunch/e2e/cases/exclude-projects-rule/10.sh",
      "expectRegex": "^AC10 OK passed=[1-9]",
      "expected": "The new view lists the Work task and not an Inbox task, and the stored panel has projectIds = [Work id] and no excludedProjectIds key. Fails if the view shows tasks from other projects or stores an exclusion list.",
      "needsRealClaude": false,
      "criterion": "AC10",
      "parallelSafe": true,
      "setup": "Test creates its own 'Work' project with one task and one Inbox task, named with the case token from $HULA_E2E_CASE_TOKEN in its own browser context, and reads the stored board by the id of the view it saved."
    },
    {
      "index": 11,
      "item": "Stored-data safety: dispatch a view whose panel has excludedProjectIds = [Someday id] plus an unknown field (as another client would store it), edit only its Priority rule in the editor and save; separately save an old-shape view (no excludedProjectIds) after renaming it",
      "driver": "cli",
      "script": ".hublaunch/e2e/cases/exclude-projects-rule/11.sh",
      "expectRegex": "^AC11 OK passed=[1-9]",
      "expected": "readBoard shows the first panel still with excludedProjectIds = [Someday id], the unknown field and the new priorityRule; the old-shape panel is saved without any excludedProjectIds key. Fails if the exclusion is dropped by an unrelated edit, or an empty/null excludedProjectIds is written into views that never had one.",
      "needsRealClaude": false,
      "criterion": "AC11",
      "parallelSafe": true,
      "setup": "Test creates its own 'Someday' project and dispatches three views whose ids and titles carry the case token from $HULA_E2E_CASE_TOKEN, in its own browser context."
    },
    {
      "index": 12,
      "item": "Create a view excluding 'Someday', wait for persistence, reload the page and reopen the view",
      "driver": "cli",
      "script": ".hublaunch/e2e/cases/exclude-projects-rule/12.sh",
      "expectRegex": "^AC12 OK passed=[1-9]",
      "expected": "After reload the Someday task is still hidden, the Inbox task is listed, the editor chip still names 'Someday', and no data-repair dialog appears. Fails if the rule is lost on load or the stored data fails validation.",
      "needsRealClaude": false,
      "criterion": "AC12",
      "parallelSafe": true,
      "setup": "Test creates its own 'Someday' project, tasks and view, named with the case token from $HULA_E2E_CASE_TOKEN in its own browser context, and reloads only its own page."
    },
    {
      "index": 13,
      "item": "Released-client degradation: a released app (v20.4.0) synced with a build of this branch opens a view that excludes 'Someday', and its editor saves a change to another rule",
      "driver": "not-testable",
      "phase": "postMerge",
      "reason": "Needs a released v20.4.0 install and a sync account alongside the new build, which the sandbox harness cannot run. A person checks it once the change is on the edge channel.",
      "expected": "The released app opens the view without errors or a repair prompt, shows the section with the Someday tasks too (an extra task, never a missing one), and after its edit the new build still excludes Someday. Fails if the released app rejects the data, shows only Someday tasks, or its save drops the exclusion.",
      "needsRealClaude": false,
      "criterion": "AC13"
    }
  ]
}
```
