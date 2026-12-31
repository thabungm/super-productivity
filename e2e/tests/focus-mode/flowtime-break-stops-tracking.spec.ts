import { Page } from '@playwright/test';
import { expect, test as base } from '../../fixtures/test.fixture';
import { skipOnboardingForE2E, waitForAppReady } from '../../utils/waits';

// After a Flowtime break ends, tracking stays stopped and the task stays ready for
// one press on Start (#12923); a Pomodoro break still resumes the task and session.

type State = {
  tasks: {
    currentTaskId: string | null;
    entities: Record<string, { title: string; isDone: boolean; timeSpent: number }>;
  };
  focusMode: { timer: { purpose: string | null; isRunning: boolean } };
};
type TestWindow = Window & {
  __e2eTestHelpers: {
    store: {
      dispatch: (action: { type: string; [key: string]: unknown }) => void;
      subscribe: (fn: (state: State) => void) => { unsubscribe: () => void };
    };
  };
};
const test = base.extend({
  page: async ({ isolatedContext }, use) => {
    const page = await isolatedContext.newPage();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install({ time: new Date('2026-10-23T10:00:00') });
    await page.addInitScript(skipOnboardingForE2E);
    await page.goto('/');
    await waitForAppReady(page);
    try {
      await use(page);
    } finally {
      await page.close();
    }
  },
});
const read = (page: Page): Promise<State> =>
  page.evaluate(() => {
    let state!: State;
    (window as unknown as TestWindow).__e2eTestHelpers.store
      .subscribe((s) => (state = s))
      .unsubscribe();
    return {
      tasks: state.tasks,
      focusMode: {
        timer: {
          purpose: state.focusMode.timer.purpose,
          isRunning: state.focusMode.timer.isRunning,
        },
      },
    };
  });
const dispatch = (
  page: Page,
  action: { type: string; [key: string]: unknown },
): Promise<void> =>
  page.evaluate(
    (a) => (window as unknown as TestWindow).__e2eTestHelpers.store.dispatch(a),
    action,
  );
const findTaskId = async (page: Page, title: string): Promise<string> => {
  await page.waitForFunction(() => !!(window as unknown as TestWindow).__e2eTestHelpers);
  const { entities } = (await read(page)).tasks;
  const id = Object.keys(entities).find((key) => entities[key].title.endsWith(title));
  expect(id).toBeTruthy();
  return id!;
};
const startSession = async (
  page: Page,
  title: string,
  mode: 'Flowtime' | 'Pomodoro',
  duration: number,
): Promise<string> => {
  const id = await findTaskId(page, title);
  await dispatch(page, { type: '[FocusMode] Show Overlay' });
  await page.locator('focus-mode-main').waitFor();
  await dispatch(page, { type: '[FocusMode] Set Mode', mode });
  await dispatch(page, { type: '[FocusMode] Start Session', duration, taskId: id });
  await expect.poll(async () => (await read(page)).tasks.currentTaskId).toBe(id);
  return id;
};
const enableFlowtimeBreaks = (page: Page): Promise<void> =>
  dispatch(page, {
    type: '[Global Config] Update Global Config Section',
    sectionKey: 'flowtime',
    sectionCfg: { isBreakEnabled: true, breakMode: 'ratio', breakPercentage: 20 },
    isSkipSnack: true,
  });
// A 5 min Flowtime session at 20 % gives the 60 s minimum break.
const endFlowtimeToBreak = async (page: Page): Promise<void> => {
  await page.clock.fastForward(5 * 60_000);
  await page.locator('focus-mode-main button.complete-session-btn').click();
  await expect(page.locator('focus-mode-break')).toBeVisible();
  await expect.poll(async () => (await read(page)).tasks.currentTaskId).toBeNull();
};
const endBreak = async (page: Page, ending: string, breakMs: number): Promise<void> => {
  if (ending === 'complete') {
    await page.clock.fastForward(breakMs);
    await page
      .getByRole('button', { name: 'Start next focus session', exact: true })
      .click();
  } else {
    await page.getByRole('button', { name: 'Skip break', exact: true }).click();
  }
};

for (const ending of ['skip', 'complete']) {
  test(`a Flowtime break ${ending === 'skip' ? 'skipped' : 'finished'} keeps tracking stopped and the task ready (flowtime-break-tracking ${ending === 'skip' ? 'AC1' : 'AC2'}, AC10)`, async ({
    page,
    workViewPage,
  }) => {
    const title = `Flowtime ${ending} task`;
    await workViewPage.waitForTaskList();
    await workViewPage.addTask(title);
    await enableFlowtimeBreaks(page);
    const id = await startSession(page, title, 'Flowtime', 0);
    await endFlowtimeToBreak(page);
    await endBreak(page, ending, 61_000);

    await expect(page.locator('focus-mode-main')).toBeVisible();
    await expect(page.locator('focus-mode-main focus-mode-task-row')).toContainText(
      title,
    );
    await expect(page.locator('focus-mode-main button.play-button')).toBeEnabled();
    expect((await read(page)).tasks.currentTaskId).toBeNull();
    expect((await read(page)).focusMode.timer.purpose).toBeNull();

    const timeSpent = (await read(page)).tasks.entities[id].timeSpent;
    await page.clock.fastForward(30_000);
    expect((await read(page)).tasks.entities[id].timeSpent).toBe(timeSpent);
    expect((await read(page)).tasks.currentTaskId).toBeNull();

    await page.locator('focus-mode-overlay button.close-btn').click();
    await expect(page.locator('focus-mode-overlay')).toBeHidden();
    await expect(page.locator('tracked-task-pill')).not.toContainText(title);
    expect((await read(page)).tasks.currentTaskId).toBeNull();
  });
}

test('starting the next Flowtime session after a break tracks the task again (flowtime-break-tracking AC3, AC10)', async ({
  page,
  workViewPage,
}) => {
  const title = 'Flowtime restart task';
  await workViewPage.waitForTaskList();
  await workViewPage.addTask(title);
  await enableFlowtimeBreaks(page);
  const id = await startSession(page, title, 'Flowtime', 0);
  await endFlowtimeToBreak(page);
  await endBreak(page, 'skip', 0);
  await expect(page.locator('focus-mode-main focus-mode-task-row')).toContainText(title);

  await page.locator('focus-mode-main button.play-button').click();

  await expect
    .poll(async () => (await read(page)).focusMode.timer)
    .toEqual({ purpose: 'work', isRunning: true });
  await expect(page.locator('focus-mode-task-selector')).toBeHidden();
  expect((await read(page)).tasks.currentTaskId).toBe(id);
  const timeSpent = (await read(page)).tasks.entities[id].timeSpent;
  await page.clock.fastForward(30_000);
  await expect
    .poll(async () => (await read(page)).tasks.entities[id].timeSpent)
    .toBeGreaterThan(timeSpent);
});

for (const ending of ['skip', 'complete']) {
  test(`a Pomodoro break ${ending === 'skip' ? 'skipped' : 'finished'} still resumes tracking and the next session (flowtime-break-tracking ${ending === 'skip' ? 'AC4' : 'AC5'})`, async ({
    page,
    workViewPage,
  }) => {
    const title = `Pomodoro ${ending} task`;
    await workViewPage.waitForTaskList();
    await workViewPage.addTask(title);
    const id = await startSession(page, title, 'Pomodoro', 60_000);
    await page.clock.fastForward(61_000);
    await expect(page.locator('focus-mode-break')).toBeVisible();
    await expect.poll(async () => (await read(page)).tasks.currentTaskId).toBeNull();

    await endBreak(page, ending, 301_000);

    await expect
      .poll(async () => (await read(page)).focusMode.timer)
      .toEqual({ purpose: 'work', isRunning: true });
    await expect.poll(async () => (await read(page)).tasks.currentTaskId).toBe(id);
  });
}
