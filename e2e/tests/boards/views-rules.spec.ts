import { Locator, Page } from '@playwright/test';
import { expect, test } from '../../fixtures/test.fixture';
import { waitForMenuSettled, waitForStatePersistence } from '../../utils/waits';
import {
  addViewRule,
  createView,
  expandViewSection,
  fillViewEditor,
  openCreateViewDialog,
  openViewEditor,
  readBoard,
  saveViewEditor,
  setViewSort,
  sideNavViewRow,
  viewEditorName,
  viewEditorSection,
  viewRuleChip,
} from '../../utils/view-helpers';

/**
 * Views (boards) with the filter menu's rules: priority and deadline columns,
 * "Save as view…" from a task list's filter menu, the view's title bar, and
 * the Excluded Projects rule.
 */

// A harness running cases side by side passes a token so every name a test
// creates is unique to its run; plain runs use testPrefix alone.
const caseToken = process.env.E2E_CASE_TOKEN;
const ownName = (testPrefix: string, name: string): string =>
  caseToken ? `${testPrefix}-${caseToken}-${name}` : `${testPrefix}-${name}`;

// The app's data-repair and cleanup prompts (native dialogs).
const REPAIR_DIALOG_RE =
  /Repair attempted but failed|Data Cleanup Needed|automatic cleanup|references are inconsistent/i;

type E2EStore = {
  subscribe: (next: (state: unknown) => void) => { unsubscribe: () => void };
  dispatch: (action: unknown) => void;
};

/** A project's id by its title, from the store. */
const projectIdByTitle = (page: Page, title: string): Promise<string | undefined> =>
  page.evaluate((projectTitle) => {
    type State = {
      projects: { entities: Record<string, { id: string; title: string }> };
    };
    let id: string | undefined;
    (
      window as unknown as { __e2eTestHelpers: { store: E2EStore } }
    ).__e2eTestHelpers.store
      .subscribe((state) => {
        id = Object.values((state as State).projects.entities).find(
          (project) => project.title === projectTitle,
        )?.id;
      })
      .unsubscribe();
    return id;
  }, title);

/** A task's project and priority by its title, from the store. */
const storedTask = (
  page: Page,
  title: string,
): Promise<{ projectId: string; priority?: number } | undefined> =>
  page.evaluate((taskTitle) => {
    type StoredTask = { title: string; projectId: string; priority?: number };
    type State = { tasks: { entities: Record<string, StoredTask> } };
    let found: { projectId: string; priority?: number } | undefined;
    (
      window as unknown as { __e2eTestHelpers: { store: E2EStore } }
    ).__e2eTestHelpers.store
      .subscribe((state) => {
        const task = Object.values((state as State).tasks.entities).find(
          (t) => t.title === taskTitle,
        );
        found = task && { projectId: task.projectId, priority: task.priority };
      })
      .unsubscribe();
    return found;
  }, title);

const viewIdFromUrl = (page: Page): string => {
  const id = page.url().match(/#\/boards\/([^/?]+)/)?.[1];
  if (!id) {
    throw new Error(`not on a view page: ${page.url()}`);
  }
  return id;
};

/** The tasks list of a project, by id. */
const gotoProject = async (page: Page, projectId: string): Promise<void> => {
  await page.goto(`/#/project/${projectId}/tasks`);
  await expect(page.locator('page-title .page-title-text')).toBeVisible();
};

test.describe('View rules', () => {
  test('a priority column sets the priority of a task moved into it', async ({
    page,
    workViewPage,
    testPrefix,
  }) => {
    await workViewPage.gotoInbox();
    const taskTitle = `${testPrefix}-Prioritize me`;
    await workViewPage.addTask(taskTitle);

    await createView(page, {
      title: `${testPrefix}-Priorities`,
      sections: [
        { title: 'No priority', rules: [{ rule: 'Priority', value: 'Not set' }] },
        { title: 'High', rules: [{ rule: 'Priority', value: 'High' }] },
      ],
    });

    const panels = page.locator('boards board-panel');
    const card = (i: number): Locator =>
      panels.nth(i).locator('task').filter({ hasText: taskTitle });
    await expect(card(0)).toHaveCount(1);

    await card(0).focus();
    await page.keyboard.press('Control+Shift+ArrowDown');
    await expect(card(1)).toHaveCount(1);
    await expect(card(0)).toHaveCount(0);
  });

  test('a "deadline today" column plans a moved task for today', async ({
    page,
    workViewPage,
    testPrefix,
  }) => {
    await workViewPage.gotoInbox();
    const taskTitle = `${testPrefix}-Due by tonight`;
    await workViewPage.addTask(taskTitle);

    await createView(page, {
      title: `${testPrefix}-Deadlines`,
      sections: [
        { title: 'Any' },
        { title: 'Due today', rules: [{ rule: 'Deadline', value: 'Today' }] },
      ],
    });

    const panels = page.locator('boards board-panel');
    const card = (i: number): Locator =>
      panels.nth(i).locator('task').filter({ hasText: taskTitle });
    await card(0).focus();
    await page.keyboard.press('Control+Shift+ArrowDown');
    await expect(card(1)).toHaveCount(1);

    // A deadline of today plans the task into Today.
    await page.goto('/#/tag/TODAY/tasks');
    await expect(page.locator('task').filter({ hasText: taskTitle })).toHaveCount(1);
  });

  test('saves a filtered list as a view with the same tasks', async ({
    page,
    workViewPage,
    testPrefix,
  }) => {
    await workViewPage.gotoInbox();
    const unplanned = `${testPrefix}-Unplanned`;
    const planned = `${testPrefix}-Planned`;
    await workViewPage.addTask(unplanned);
    await workViewPage.addTask(`${planned} @tomorrow`);
    await expect(page.locator('task').filter({ hasText: planned })).toHaveCount(1);

    // Filter the Inbox to tasks without a planned date.
    await page.locator('.task-filter-btn').click();
    await waitForMenuSettled(page);
    await page.getByRole('menuitem', { name: /Filter By/ }).click();
    // Let each parent menu settle before clicking a submenu trigger, or the
    // moving items can leave the pointer over Project and replace Planned Date.
    await expect(page.locator('.mat-mdc-menu-panel')).toHaveCount(2);
    await waitForMenuSettled(page);
    await page.getByRole('menuitem', { name: 'Planned Date', exact: true }).click();
    await expect(page.locator('.mat-mdc-menu-panel')).toHaveCount(3);
    await waitForMenuSettled(page);
    await page.getByRole('menuitem', { name: 'Not specified', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('task').filter({ hasText: planned })).toHaveCount(0);

    await page.locator('.task-filter-btn').click();
    await waitForMenuSettled(page);
    await page.getByRole('menuitem', { name: 'Save as view…' }).click();
    const dialog = page.locator('dialog-board-edit');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();

    await expect(page).toHaveURL(/#\/boards\/[^/]+$/);
    const column = page.locator('boards board-panel');
    await expect(column).toHaveCount(1);
    // One column: task rows, like the list it came from.
    await expect(column.locator('task').filter({ hasText: unplanned })).toHaveCount(1);
    await expect(column.locator('task').filter({ hasText: planned })).toHaveCount(0);
    await expect(column.locator('planner-task')).toHaveCount(0);
    await expect(page.locator('boards board')).toHaveClass(/isSingleColumn/);
  });

  test('a task completed in a view saved from a project stays inline below the open rows', async ({
    page,
    workViewPage,
    testPrefix,
  }) => {
    await workViewPage.gotoInbox();
    const title = `${testPrefix}-Finish me`;
    await workViewPage.addTask(title);

    // "Save as view…" is only offered once the list is customized.
    await page.locator('.task-filter-btn').click();
    await waitForMenuSettled(page);
    await expect(page.getByRole('menuitem', { name: 'Save as view…' })).toHaveCount(0);
    await page.getByRole('menuitem', { name: 'Sort', exact: true }).click();
    await expect(page.locator('.mat-mdc-menu-panel')).toHaveCount(2);
    await waitForMenuSettled(page);
    await page.getByRole('menuitem', { name: 'Name', exact: true }).click();
    await expect(page.locator('.mat-mdc-menu-panel')).toHaveCount(0);

    await page.locator('.task-filter-btn').click();
    await waitForMenuSettled(page);
    await page.getByRole('menuitem', { name: 'Save as view…' }).click();
    const dialog = page.locator('dialog-board-edit');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/#\/boards\/[^/]+$/);

    const column = page.locator('boards board-panel');
    const row = column.locator('task').filter({ hasText: title });
    await row.hover();
    await row.locator('done-toggle').first().click();
    // Done tasks show inline: the row moves below the open rows, no group.
    const doneRows = column.locator('task-list.done-rows');
    await expect(doneRows.locator('task').filter({ hasText: title })).toHaveCount(1);
    await expect(column.locator('task').filter({ hasText: title })).toHaveCount(1);
    await expect(
      column.locator('collapsible').filter({ hasText: 'Completed Tasks' }),
    ).toHaveCount(0);
  });

  test('saves a filtered Today as the filter alone, named after it, and turns Views on', async ({
    page,
    workViewPage,
    testPrefix,
  }) => {
    // Views off, as on a new install: "Save as view…" is still offered.
    await workViewPage.waitForTaskList();
    await page.locator('nav-view-group nav-item').first().click({ button: 'right' });
    await waitForMenuSettled(page);
    await page.getByRole('menuitem', { name: 'Disable feature' }).click();
    await expect(page.locator('nav-view-group')).toHaveCount(0);

    await workViewPage.gotoInbox();
    const later = `${testPrefix}-Later`;
    await workViewPage.addTask(later);
    await page.goto('/#/tag/TODAY/tasks');
    await workViewPage.waitForTaskList();
    const now = `${testPrefix}-Now`;
    await workViewPage.addTask(now);
    await expect(page.locator('task').filter({ hasText: later })).toHaveCount(0);

    // Today filtered to the Inbox project.
    await page.locator('.task-filter-btn').click();
    await waitForMenuSettled(page);
    await page.getByRole('menuitem', { name: /Filter By/ }).click();
    await expect(page.locator('.mat-mdc-menu-panel')).toHaveCount(2);
    await waitForMenuSettled(page);
    await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
    await page.getByPlaceholder('Filter Projects').fill('Inbox');
    // Back to the top menu: the input takes one Escape, each submenu one.
    const menus = page.locator('.mat-mdc-menu-panel');
    await expect(async () => {
      if ((await menus.count()) > 1) await page.keyboard.press('Escape');
      expect(await menus.count()).toBe(1);
    }).toPass();
    await waitForMenuSettled(page);
    await page.getByRole('menuitem', { name: 'Save as view…' }).click();
    const dialog = page.locator('dialog-board-edit');
    await expect(dialog).toBeVisible();
    await expect(viewEditorName(dialog)).toHaveText('Inbox');
    await expect(dialog).toContainText('not only today');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();

    // Every matching task, not only today's, and Views are back in the menu.
    await expect(page).toHaveURL(/#\/boards\/[^/]+$/);
    const rows = page.locator('boards board-panel task');
    await expect(rows.filter({ hasText: now })).toHaveCount(1);
    await expect(rows.filter({ hasText: later })).toHaveCount(1);
    await expect(sideNavViewRow(page, viewIdFromUrl(page))).toBeVisible();
  });

  test('a one-column view lists task rows and keeps a keyboard reorder', async ({
    page,
    workViewPage,
    testPrefix,
  }) => {
    await workViewPage.gotoInbox();
    const first = `${testPrefix}-First`;
    const second = `${testPrefix}-Second`;
    await workViewPage.addTask(first);
    await workViewPage.addTask(second);

    // Only this test's tasks, in the order they were added.
    await createView(page, {
      title: `${testPrefix}-List`,
      sections: [{ sort: 'Created' }],
    });
    const rows = page.locator('boards board-panel task');
    const titles = async (): Promise<string[]> =>
      (await rows.locator('task-title').allInnerTexts())
        .map((title) => title.trim())
        .filter((title) => title.startsWith(testPrefix));
    await expect.poll(titles).toEqual([first, second]);

    // Back to manual order, then move the second row up with the keyboard.
    const dialog = await openViewEditor(page);
    await setViewSort(page, viewEditorSection(dialog, 0), 'Manual');
    await saveViewEditor(dialog);

    await rows.filter({ hasText: second }).first().focus();
    await page.keyboard.press('Control+Shift+ArrowUp');
    await expect.poll(titles).toEqual([second, first]);

    await waitForStatePersistence(page);
    await page.reload();
    await expect.poll(titles).toEqual([second, first]);
  });

  test('the title bar menu duplicates and deletes the open view', async ({
    page,
    workViewPage,
    testPrefix,
  }) => {
    await workViewPage.waitForTaskList();
    const title = `${testPrefix}-Menu view`;
    await createView(page, { title });
    const originalId = viewIdFromUrl(page);

    const titleMenu = page
      .locator('page-title .page-title-actions')
      .getByRole('button', { name: 'More actions' });
    await titleMenu.click();
    await waitForMenuSettled(page);
    await page.getByRole('menuitem', { name: 'Duplicate' }).click();
    await expect(page).not.toHaveURL(new RegExp(`#/boards/${originalId}$`));
    const copyId = viewIdFromUrl(page);
    await expect(sideNavViewRow(page, copyId)).toContainText(`${title} (copy)`);

    await titleMenu.click();
    await waitForMenuSettled(page);
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page
      .locator('dialog-confirm')
      .getByRole('button', { name: 'Delete', exact: true })
      .click();
    await expect(sideNavViewRow(page, copyId)).toHaveCount(0);
    await expect(sideNavViewRow(page, originalId)).toHaveCount(1);
  });

  test("the view's ⋮ menu in the title bar moves with the arrow keys", async ({
    page,
    workViewPage,
  }) => {
    await workViewPage.waitForTaskList();
    await page.goto('/#/boards/KANBAN_DEFAULT');
    await expect(page.locator('board-panel')).toHaveCount(3);
    await page
      .locator('page-title .page-title-actions')
      .getByRole('button', { name: 'More actions' })
      .focus();
    await page.keyboard.press('Enter');
    // Scoped to the open menu: the side menu's rows are menu items too.
    const menu = page.locator('.mat-mdc-menu-panel');
    await expect(menu.getByRole('menuitem', { name: 'Edit', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(
      menu.getByRole('menuitem', { name: 'Duplicate', exact: true }),
    ).toBeFocused();
  });

  test('the title-bar filter on a one-column view opens the view editor', async ({
    page,
    testPrefix,
  }) => {
    await createView(page, { title: `${testPrefix}-Filtered` });
    const dialog = page.locator('dialog-board-edit');

    // Where a list has its filter menu, a view has its editor: it covers
    // every rule, the menu only some.
    await page.locator('page-title .task-filter-btn').click();
    await expect(dialog).toBeVisible();
    await expect(page.locator('.mat-mdc-menu-panel')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // The filter shortcut does the same.
    await page.keyboard.press('c');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('view-editor-section')).toHaveCount(1);
  });

  test('a view with several columns has no title-bar filter', async ({ page }) => {
    for (const id of ['KANBAN_DEFAULT', 'EISENHOWER_MATRIX']) {
      // A fresh profile lacks some of their tags, so the page may show a
      // "create tag" prompt instead of panels; the title bar is the same.
      await page.goto(`/#/boards/${id}`);
      await expect(
        page
          .locator('page-title .page-title-actions')
          .getByRole('button', { name: 'More actions' }),
      ).toBeVisible();
      await expect(page.locator('page-title .task-filter-btn')).toHaveCount(0);
    }
  });

  test('saving a list grouped by tag makes a section per tag and "Other"', async ({
    page,
    workViewPage,
    tagPage,
    testPrefix,
  }) => {
    await workViewPage.gotoInbox();
    // Pre-created, so the short syntax attaches them without a confirm dialog.
    await tagPage.createTag('alpha');
    await tagPage.createTag('beta');
    const inAlpha = `${testPrefix}-In alpha`;
    const inBeta = `${testPrefix}-In beta`;
    const untagged = `${testPrefix}-Untagged`;
    await workViewPage.addTask(`${inAlpha} #alpha`);
    await workViewPage.addTask(`${inBeta} #beta`);
    await workViewPage.addTask(untagged);

    await page.locator('.task-filter-btn').click();
    await waitForMenuSettled(page);
    await page.getByRole('menuitem', { name: /Group By/ }).click();
    await expect(page.locator('.mat-mdc-menu-panel')).toHaveCount(2);
    await waitForMenuSettled(page);
    await page.getByRole('menuitem', { name: 'Tag', exact: true }).click();
    await expect(page.locator('work-view collapsible.is-group')).toHaveCount(3);

    await page.locator('.task-filter-btn').click();
    await waitForMenuSettled(page);
    await page.getByRole('menuitem', { name: 'Save as view…' }).click();
    const dialog = page.locator('dialog-board-edit');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/#\/boards\/[^/]+$/);

    // One column, three sections in sidebar order, "Other" last.
    const sections = page.locator('boards board-panel');
    await expect(sections).toHaveCount(3);
    await expect(page.locator('boards board')).toHaveClass(/isSingleColumn/);
    const rowsIn = (i: number, title: string): Locator =>
      sections.nth(i).locator('task').filter({ hasText: title });
    await expect(sections.nth(0)).toContainText('alpha');
    await expect(rowsIn(0, inAlpha)).toHaveCount(1);
    await expect(rowsIn(0, inBeta)).toHaveCount(0);
    await expect(sections.nth(1)).toContainText('beta');
    await expect(rowsIn(1, inBeta)).toHaveCount(1);
    await expect(sections.nth(2)).toContainText('Other');
    await expect(rowsIn(2, untagged)).toHaveCount(1);
    await expect(rowsIn(2, inAlpha)).toHaveCount(0);
  });

  test.describe('Excluded Projects rule', () => {
    /** Creates a project with tasks in it, and returns its id. */
    const projectWithTasks = async (
      page: Page,
      pages: {
        projectPage: { createProject: (name: string) => Promise<void> };
        workViewPage: {
          waitForTaskList: () => Promise<void>;
          addTask: (name: string) => Promise<void>;
        };
      },
      title: string,
      taskTitles: string[],
    ): Promise<string> => {
      await pages.projectPage.createProject(title);
      await pages.workViewPage.waitForTaskList();
      for (const taskTitle of taskTitles) {
        await pages.workViewPage.addTask(taskTitle);
      }
      const id = await projectIdByTitle(page, title);
      expect(id).toBeTruthy();
      return id!;
    };
    const cardsIn = (page: Page, i: number, title: string): Locator =>
      page
        .locator('boards board-panel')
        .nth(i)
        .locator('planner-task')
        .filter({ hasText: title });
    const listedOn = async (
      page: Page,
      projectId: string,
      title: string,
    ): Promise<void> => {
      await gotoProject(page, projectId);
      await expect(page.locator('task').filter({ hasText: title })).toHaveCount(1);
    };
    const notListedOn = async (
      page: Page,
      projectId: string,
      title: string,
    ): Promise<void> => {
      await gotoProject(page, projectId);
      // The page lists its own tasks first: wait for them before a count of 0.
      await expect(page.locator('task-list').first()).toBeVisible();
      await expect(page.locator('task').filter({ hasText: title })).toHaveCount(0);
    };

    test('an Excluded Projects section lists every other project, the Inbox too (exclude-projects-rule AC1)', async ({
      page,
      workViewPage,
      projectPage,
      testPrefix,
    }) => {
      const pages = { projectPage, workViewPage };
      const someday = ownName(testPrefix, 'Someday');
      const somedayTask = ownName(testPrefix, 'Someday task');
      const workTask = ownName(testPrefix, 'Work task');
      const inboxTask = ownName(testPrefix, 'Inbox task');
      await workViewPage.gotoInbox();
      await workViewPage.addTask(inboxTask);
      await projectWithTasks(page, pages, someday, [somedayTask]);
      await projectWithTasks(page, pages, ownName(testPrefix, 'Work'), [workTask]);

      await createView(page, {
        title: ownName(testPrefix, 'Not someday'),
        sections: [{ rules: [{ rule: 'Excluded Projects', projects: [someday] }] }],
      });

      const rows = page.locator('boards board-panel task');
      await expect(rows.filter({ hasText: inboxTask })).toHaveCount(1);
      await expect(rows.filter({ hasText: workTask })).toHaveCount(1);
      await expect(rows.filter({ hasText: somedayTask })).toHaveCount(0);
    });

    test('a project created after the view is saved shows in an Excluded Projects section (exclude-projects-rule AC2)', async ({
      page,
      workViewPage,
      projectPage,
      testPrefix,
    }) => {
      const pages = { projectPage, workViewPage };
      const someday = ownName(testPrefix, 'Someday');
      await workViewPage.waitForTaskList();
      await projectWithTasks(page, pages, someday, []);
      await createView(page, {
        title: ownName(testPrefix, 'Not someday'),
        sections: [{ rules: [{ rule: 'Excluded Projects', projects: [someday] }] }],
      });
      const viewId = viewIdFromUrl(page);

      const laterTask = ownName(testPrefix, 'Later task');
      await projectWithTasks(page, pages, ownName(testPrefix, 'Later'), [laterTask]);

      await page.goto(`/#/boards/${viewId}`);
      await expect(
        page.locator('boards board-panel task').filter({ hasText: laterTask }),
      ).toHaveCount(1);
    });

    test("a task of an excluded project can't be moved into the section (exclude-projects-rule AC3)", async ({
      page,
      workViewPage,
      projectPage,
      testPrefix,
    }) => {
      const pages = { projectPage, workViewPage };
      const someday = ownName(testPrefix, 'Someday');
      const somedayTask = ownName(testPrefix, 'Someday task');
      await workViewPage.waitForTaskList();
      const somedayId = await projectWithTasks(page, pages, someday, [somedayTask]);
      const before = await storedTask(page, somedayTask);

      await createView(page, {
        title: ownName(testPrefix, 'High not someday'),
        layout: 'board',
        sections: [
          { title: 'Any' },
          {
            title: 'High, not Someday',
            rules: [
              { rule: 'Excluded Projects', projects: [someday] },
              { rule: 'Priority', value: 'High' },
            ],
          },
        ],
      });

      await expect(cardsIn(page, 0, somedayTask)).toHaveCount(1);
      await cardsIn(page, 0, somedayTask).focus();
      await page.keyboard.press('Control+Shift+ArrowRight');
      // Filtered: other snacks (e.g. the storage warning) can be up at the same time.
      await expect(
        page.locator('snack-custom').filter({ hasText: "can't be moved here" }),
      ).toHaveCount(1);
      await expect(cardsIn(page, 0, somedayTask)).toHaveCount(1);
      await expect(cardsIn(page, 1, somedayTask)).toHaveCount(0);

      // No project is guessed for it, and it gets none of the section's rules.
      expect(await storedTask(page, somedayTask)).toEqual(before);
      expect(before?.projectId).toBe(somedayId);
      await listedOn(page, somedayId, somedayTask);
    });

    test('a task of another project moved in keeps its project and gets the other rules (exclude-projects-rule AC4)', async ({
      page,
      workViewPage,
      projectPage,
      testPrefix,
    }) => {
      const pages = { projectPage, workViewPage };
      const someday = ownName(testPrefix, 'Someday');
      const inboxTask = ownName(testPrefix, 'Inbox task');
      await workViewPage.gotoInbox();
      await workViewPage.addTask(inboxTask);
      await projectWithTasks(page, pages, someday, []);

      await createView(page, {
        title: ownName(testPrefix, 'High not someday'),
        layout: 'board',
        sections: [
          { title: 'Any' },
          {
            title: 'High, not Someday',
            rules: [
              { rule: 'Excluded Projects', projects: [someday] },
              { rule: 'Priority', value: 'High' },
            ],
          },
        ],
      });

      await cardsIn(page, 0, inboxTask).focus();
      await page.keyboard.press('Control+Shift+ArrowRight');
      await expect(cardsIn(page, 1, inboxTask)).toHaveCount(1);
      expect(await storedTask(page, inboxTask)).toEqual({
        projectId: 'INBOX_PROJECT',
        priority: 3,
      });
      await workViewPage.gotoInbox();
      await expect(page.locator('task').filter({ hasText: inboxTask })).toHaveCount(1);
    });

    test('a task added in an Excluded Projects section goes to the Inbox (exclude-projects-rule AC5)', async ({
      page,
      workViewPage,
      projectPage,
      testPrefix,
    }) => {
      const pages = { projectPage, workViewPage };
      const someday = ownName(testPrefix, 'Someday');
      await workViewPage.waitForTaskList();
      const somedayId = await projectWithTasks(page, pages, someday, []);
      await createView(page, {
        title: ownName(testPrefix, 'Not someday'),
        sections: [{ rules: [{ rule: 'Excluded Projects', projects: [someday] }] }],
      });

      const added = ownName(testPrefix, 'Added here');
      await workViewPage.addTask(added, false, null);
      await expect(
        page.locator('boards board-panel task').filter({ hasText: added }),
      ).toHaveCount(1);
      expect((await storedTask(page, added))?.projectId).toBe('INBOX_PROJECT');

      await workViewPage.gotoInbox();
      await expect(page.locator('task').filter({ hasText: added })).toHaveCount(1);
      await notListedOn(page, somedayId, added);
    });

    test('excluding the default project warns "Hidden by this view" in the add-task bar (exclude-projects-rule AC6)', async ({
      page,
      workViewPage,
      testPrefix,
    }) => {
      await workViewPage.waitForTaskList();
      await createView(page, {
        title: ownName(testPrefix, 'Not inbox'),
        sections: [{ rules: [{ rule: 'Excluded Projects', projects: ['Inbox'] }] }],
      });

      const bar = page.locator('add-task-bar.global');
      if (!(await bar.locator('.main-input').isVisible())) {
        await page.locator('.tour-addBtn').click();
      }
      await bar.locator('.main-input').fill(ownName(testPrefix, 'Never shown here'));
      await expect(bar.locator('.view-hidden-note')).toBeVisible();
      await expect(bar.locator('.view-hidden-note')).toContainText('Hidden by this view');
      await bar.locator('.main-input').press('Escape');
    });

    test('the view editor adds, keeps and removes the Excluded Projects rule (exclude-projects-rule AC7)', async ({
      page,
      workViewPage,
      projectPage,
      testPrefix,
    }) => {
      const pages = { projectPage, workViewPage };
      const someday = ownName(testPrefix, 'Someday');
      const somedayTask = ownName(testPrefix, 'Someday task');
      await workViewPage.waitForTaskList();
      const somedayId = await projectWithTasks(page, pages, someday, [somedayTask]);

      await createView(page, {
        title: ownName(testPrefix, 'Not someday'),
        sections: [{ rules: [{ rule: 'Excluded Projects', projects: [someday] }] }],
      });
      const viewId = viewIdFromUrl(page);
      const rows = page.locator('boards board-panel task');
      await expect(rows.filter({ hasText: somedayTask })).toHaveCount(0);
      const saved = await readBoard(page, viewId);
      expect(saved?.panels[0]).toEqual(
        expect.objectContaining({ excludedProjectIds: [somedayId] }),
      );

      const dialog = await openViewEditor(page);
      const section = viewEditorSection(dialog, 0);
      const chip = viewRuleChip(section, 'Excluded Projects');
      await expect(chip).toContainText('Excluded Projects');
      await expect(chip).toContainText(someday);
      await section
        .getByRole('button', { name: 'Remove rule: Excluded Projects' })
        .click();
      await expect(viewRuleChip(section, 'Excluded Projects')).toHaveCount(0);
      await saveViewEditor(dialog);

      await expect(rows.filter({ hasText: somedayTask })).toHaveCount(1);
      const removed = (await readBoard(page, viewId))?.panels[0] as Record<
        string,
        unknown
      >;
      expect('excludedProjectIds' in removed).toBe(false);
    });

    test('Project and Excluded Projects are not offered next to each other (exclude-projects-rule AC8)', async ({
      page,
      workViewPage,
      projectPage,
      testPrefix,
    }) => {
      const pages = { projectPage, workViewPage };
      const work = ownName(testPrefix, 'Work');
      await workViewPage.waitForTaskList();
      await projectWithTasks(page, pages, work, []);

      const dialog = await openCreateViewDialog(page);
      await fillViewEditor(page, dialog, {
        title: ownName(testPrefix, 'Two sections'),
        sections: [
          { title: 'Only work', rules: [{ rule: 'Project', projects: [work] }] },
          { title: 'Not work', rules: [{ rule: 'Excluded Projects', projects: [work] }] },
        ],
      });

      const addRuleMenuItem = async (index: number, name: RegExp): Promise<Locator> => {
        const section = viewEditorSection(dialog, index);
        await expandViewSection(section);
        await section.getByRole('button', { name: 'Add rule', exact: true }).click();
        await waitForMenuSettled(page);
        return page.locator('.mat-mdc-menu-panel').getByRole('menuitem', { name });
      };

      const excluded = await addRuleMenuItem(0, /^Excluded Projects/);
      await expect(excluded).toBeDisabled();
      await expect(excluded).toContainText('Conflicts with Project');
      await page.keyboard.press('Escape');
      await expect(page.locator('.mat-mdc-menu-panel')).toHaveCount(0);

      const project = await addRuleMenuItem(1, /^Project/);
      await expect(project).toBeDisabled();
      await expect(project).toContainText('Conflicts with Excluded Projects');
      await page.keyboard.press('Escape');
      await expect(page.locator('.mat-mdc-menu-panel')).toHaveCount(0);
    });

    test('the Project rule still filters, moves and adds into its project (exclude-projects-rule AC9)', async ({
      page,
      workViewPage,
      projectPage,
      testPrefix,
    }) => {
      const pages = { projectPage, workViewPage };
      const work = ownName(testPrefix, 'Work');
      const workTask = ownName(testPrefix, 'Work task');
      const inboxTask = ownName(testPrefix, 'Inbox task');
      await workViewPage.gotoInbox();
      await workViewPage.addTask(inboxTask);
      const workId = await projectWithTasks(page, pages, work, [workTask]);

      await createView(page, {
        title: ownName(testPrefix, 'Work board'),
        layout: 'board',
        sections: [
          { title: 'Any' },
          { title: 'Work only', rules: [{ rule: 'Project', projects: [work] }] },
        ],
      });

      await expect(cardsIn(page, 1, workTask)).toHaveCount(1);
      await expect(cardsIn(page, 1, inboxTask)).toHaveCount(0);

      await cardsIn(page, 0, inboxTask).focus();
      await page.keyboard.press('Control+Shift+ArrowRight');
      await expect(cardsIn(page, 1, inboxTask)).toHaveCount(1);
      expect((await storedTask(page, inboxTask))?.projectId).toBe(workId);

      const section = page.locator('boards board-panel').nth(1);
      await section.getByRole('button', { name: /^Add task to / }).click();
      const input = section.locator('add-task-bar .main-input');
      await expect(input).toBeFocused();
      const added = ownName(testPrefix, 'Added to work');
      await input.fill(added);
      await page.keyboard.press('Enter');
      await expect(cardsIn(page, 1, added)).toHaveCount(1);
      await input.press('Escape');

      await listedOn(page, workId, inboxTask);
      await expect(page.locator('task').filter({ hasText: added })).toHaveCount(1);
      await workViewPage.gotoInbox();
      await expect(page.locator('task').filter({ hasText: added })).toHaveCount(0);
      await expect(page.locator('task').filter({ hasText: inboxTask })).toHaveCount(0);
    });

    test('Save as view from a project still limits the view to that project (exclude-projects-rule AC10)', async ({
      page,
      workViewPage,
      projectPage,
      testPrefix,
    }) => {
      const pages = { projectPage, workViewPage };
      const workTask = ownName(testPrefix, 'Work task');
      const inboxTask = ownName(testPrefix, 'Inbox task');
      await workViewPage.gotoInbox();
      await workViewPage.addTask(inboxTask);
      const workId = await projectWithTasks(page, pages, ownName(testPrefix, 'Work'), [
        workTask,
      ]);

      // Filter the project to tasks without a planned date, then save it.
      await page.locator('.task-filter-btn').click();
      await waitForMenuSettled(page);
      await page.getByRole('menuitem', { name: /Filter By/ }).click();
      await expect(page.locator('.mat-mdc-menu-panel')).toHaveCount(2);
      await waitForMenuSettled(page);
      await page.getByRole('menuitem', { name: 'Planned Date', exact: true }).click();
      await expect(page.locator('.mat-mdc-menu-panel')).toHaveCount(3);
      await waitForMenuSettled(page);
      await page.getByRole('menuitem', { name: 'Not specified', exact: true }).click();
      await page.keyboard.press('Escape');
      await expect(page.locator('.mat-mdc-menu-panel')).toHaveCount(0);

      await page.locator('.task-filter-btn').click();
      await waitForMenuSettled(page);
      await page.getByRole('menuitem', { name: 'Save as view…' }).click();
      const dialog = page.locator('dialog-board-edit');
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(page).toHaveURL(/#\/boards\/[^/]+$/);

      const rows = page.locator('boards board-panel task');
      await expect(rows.filter({ hasText: workTask })).toHaveCount(1);
      await expect(rows.filter({ hasText: inboxTask })).toHaveCount(0);
      const panel = (await readBoard(page, viewIdFromUrl(page)))?.panels[0] as Record<
        string,
        unknown
      >;
      expect(panel.projectIds).toEqual([workId]);
      expect('excludedProjectIds' in panel).toBe(false);
    });

    test("the view editor keeps an exclusion it doesn't touch and writes none into other views (exclude-projects-rule AC11)", async ({
      page,
      workViewPage,
      projectPage,
      testPrefix,
    }) => {
      const pages = { projectPage, workViewPage };
      const someday = ownName(testPrefix, 'Someday');
      await workViewPage.waitForTaskList();
      const somedayId = await projectWithTasks(page, pages, someday, []);

      const basePanel = {
        taskIds: [],
        includedTagIds: [],
        excludedTagIds: [],
        taskDoneState: 1,
        scheduledState: 1,
        backlogState: 1,
        isParentTasksOnly: false,
        projectIds: [''],
      };
      const viewA = ownName(testPrefix, 'view-a');
      const viewB = ownName(testPrefix, 'view-b');
      const viewC = ownName(testPrefix, 'view-c');
      const boards = [
        {
          id: viewA,
          title: viewA,
          cols: 1,
          panels: [
            {
              ...basePanel,
              id: `${viewA}-panel`,
              title: 'A',
              excludedProjectIds: [somedayId],
              // A field only a newer client knows.
              energyLevel: 'high',
            },
          ],
        },
        // The old shape: no excludedProjectIds.
        {
          id: viewB,
          title: viewB,
          cols: 1,
          panels: [{ ...basePanel, id: `${viewB}-panel`, title: 'B' }],
        },
        // As a faulty client might write it.
        {
          id: viewC,
          title: viewC,
          cols: 1,
          panels: [
            { ...basePanel, id: `${viewC}-panel`, title: 'C', excludedProjectIds: [] },
          ],
        },
      ];
      await page.evaluate((all) => {
        const store = (window as unknown as { __e2eTestHelpers: { store: E2EStore } })
          .__e2eTestHelpers.store;
        for (const board of all) {
          store.dispatch({
            type: '[Boards] Add Board',
            board,
            meta: {
              isPersistent: true,
              entityType: 'BOARD',
              entityId: board.id,
              opType: 'CRT',
            },
          });
        }
      }, boards);

      await page.goto(`/#/boards/${viewA}`);
      await expect(page.locator('boards board-panel')).toHaveCount(1);
      const dialogA = await openViewEditor(page);
      const sectionA = viewEditorSection(dialogA, 0);
      await expect(viewRuleChip(sectionA, 'Excluded Projects')).toContainText(someday);
      await addViewRule(page, sectionA, { rule: 'Priority', value: 'High' });
      await saveViewEditor(dialogA);
      expect((await readBoard(page, viewA))?.panels[0]).toEqual(
        expect.objectContaining({
          excludedProjectIds: [somedayId],
          energyLevel: 'high',
          priorityRule: '3',
        }),
      );

      await page.goto(`/#/boards/${viewB}`);
      await expect(page.locator('boards board-panel')).toHaveCount(1);
      const dialogB = await openViewEditor(page);
      await fillViewEditor(page, dialogB, {
        title: ownName(testPrefix, 'view-b renamed'),
      });
      await saveViewEditor(dialogB);
      const savedB = await readBoard(page, viewB);
      expect(savedB?.title).toBe(ownName(testPrefix, 'view-b renamed'));
      expect('excludedProjectIds' in (savedB?.panels[0] as object)).toBe(false);

      const savedC = await readBoard(page, viewC);
      expect(savedC).toBeTruthy();
      expect('excludedProjectIds' in (savedC?.panels[0] as object)).toBe(false);
    });

    test('an Excluded Projects view survives a reload without a repair prompt (exclude-projects-rule AC12)', async ({
      page,
      workViewPage,
      projectPage,
      testPrefix,
    }) => {
      const repairMessages: string[] = [];
      page.on('dialog', async (dialog) => {
        if (!REPAIR_DIALOG_RE.test(dialog.message())) return;
        repairMessages.push(dialog.message());
        try {
          await dialog.dismiss();
        } catch {
          // Already handled by another listener.
        }
      });

      const pages = { projectPage, workViewPage };
      const someday = ownName(testPrefix, 'Someday');
      const somedayTask = ownName(testPrefix, 'Someday task');
      const inboxTask = ownName(testPrefix, 'Inbox task');
      await workViewPage.gotoInbox();
      await workViewPage.addTask(inboxTask);
      await projectWithTasks(page, pages, someday, [somedayTask]);
      await createView(page, {
        title: ownName(testPrefix, 'Not someday'),
        sections: [{ rules: [{ rule: 'Excluded Projects', projects: [someday] }] }],
      });
      const viewId = viewIdFromUrl(page);

      await waitForStatePersistence(page);
      await page.reload();
      await expect(page).toHaveURL(new RegExp(`#/boards/${viewId}$`));
      const rows = page.locator('boards board-panel task');
      await expect(rows.filter({ hasText: inboxTask })).toHaveCount(1);
      await expect(rows.filter({ hasText: somedayTask })).toHaveCount(0);

      const dialog = await openViewEditor(page);
      await expect(
        viewRuleChip(viewEditorSection(dialog, 0), 'Excluded Projects'),
      ).toContainText(someday);
      expect(repairMessages).toEqual([]);
    });
  });
});
