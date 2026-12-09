import { expect, test } from './fixtures/ai-history';
import { openDesktopAi } from './fixtures/desktop-ai';

test.skip(({ isMobile }) => isMobile, 'Проверка вкладок настольного клиента');

for (const tab of ['Чаты', 'Агенты']) {
  test(`Пересылка выбранных сообщений в обычный диалог, ${tab}`, async ({
    page
  }, testInfo) => {
    await page.route(tab === 'Агенты' ? '**/desktop-workspace/stream' : '**/api/agents/generalAgent/stream*', route =>
      route.fulfill({
        contentType: 'text/event-stream',
        body: 'data: {"type":"text-delta","payload":{"text":"Получено"}}\n\ndata: {"type":"finish"}\n\n'
      })
    );
    await openDesktopAi(page);
    await page.getByRole('tab', { name: tab, exact: true }).click();
    if (tab === 'Агенты') {
      await page
        .getByRole('button', { name: 'Выбрать папку проекта', exact: true })
        .click();
      await expect(page.getByRole('button', { name: 'Сменить папку проекта' })).toBeEnabled();
    }

    const question = 'Подготовь сводку';
    const composer = page.locator(
      '.ai-assistant__editor:has(.ProseMirror):visible'
    );
    await composer.locator('.ProseMirror').fill(question);
    await composer.locator('.toolbar-button.right:visible').click();
    const answer = page
      .locator('.ai-assistant__answer')
      .getByText('Получено', { exact: true });
    await expect(answer).toBeVisible();

    const selectQuestion = async (): Promise<void> => {
      await page
        .locator('.ai-assistant__message--user')
        .getByText(question)
        .click({ button: 'right' });
      await page
        .locator('.message-context-menu:visible')
        .getByRole('button', { name: 'Выбрать', exact: true })
        .click();
    };
    const bar = page.getByTestId('AI-Assistant-SelectedMessages-Container');
    const remove = bar.getByTestId(
      'AI-Assistant-SelectedMessages-DeleteButton'
    );
    const forward = bar.getByRole('button', { name: 'Переслать' });
    await selectQuestion();
    await expect(remove).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(bar).toHaveCount(0);

    await selectQuestion();
    await answer.click();
    await expect(remove).toBeHidden();
    await expect(bar).toContainText('Выбрано 2 сообщения');
    for (const width of [1100, 553, 460]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(forward).toBeInViewport();
      const bounds = await bar.evaluate(element => {
        const [left, count, right] = Array.from(element.children, child =>
          child.getBoundingClientRect()
        );
        const panel = element.getBoundingClientRect();

        return {
          deleteWidth: left.width,
          forwardWidth: right.width,
          offset: Math.abs(
            (count.left + count.right - panel.left - panel.right) / 2
          ),
          rightSpace: panel.right - right.right
        };
      });
      expect(bounds.deleteWidth).toBeGreaterThan(0);
      expect(bounds.offset).toBeLessThan(20);
      expect(bounds.forwardWidth).toBeLessThan(width <= 480 ? 45 : 125);
      expect(bounds.rightSpace).toBeGreaterThan(0);
      if (width === 553) {
        await bar.screenshot({
          path: testInfo.outputPath('forward-selection.png')
        });
      }
    }

    await page.setViewportSize({ width: 1100, height: 800 });
    const topicId = '01f0a010-7ff7-4e7b-b97b-000000000100';
    await page.evaluate(async id => {
      const topicsPath = '/src/composables/useTopics.ts';
      const { setTopics } = await import(/* @vite-ignore */ topicsPath);
      const peer = {
        id: 'test-recipient',
        name: 'Получатель',
        surname: 'Тестовый',
        initials: 'Получатель Т.'
      };
      setTopics([
        {
          id,
          type: 'DM',
          name: 'Получатель Тестовый',
          user: peer,
          members: [peer]
        }
      ]);
    }, topicId);

    await forward.click();
    const dialog = page.locator('dialog.message-forward-modal[open]');
    await expect(dialog).toBeVisible();
    await dialog.locator('.new-contact__button-close').click();
    await expect(bar).toContainText('Выбрано 2 сообщения');
    await forward.click();
    const target = dialog
      .locator('.contact-selector__item')
      .filter({ hasText: 'Получатель' });
    await expect(target).toBeVisible();
    let requests = 0;
    let finishLookup!: () => void;
    const pendingLookup = new Promise<void>(resolve => {
      finishLookup = resolve;
    });
    await page.route('**/conversations/*/info', async route => {
      const attempt = ++requests;
      if (attempt === 1) await pendingLookup;
      if (attempt === 2) return route.fulfill({ status: 503, body: '' });

      return route.fulfill({
        json: {
          threadId: new URL(route.request().url()).pathname.split('/').at(-2),
          title: 'Сводка',
          ownerId: 'local-ui-test-user',
          organizationId: 'local',
          generation: 1,
          deleted: false,
          muted: false
        }
      });
    });
    if (tab === 'Чаты') {
      await target.click();
      await expect.poll(() => requests).toBe(1);
      await dialog.locator('.new-contact__button-close').click();
      finishLookup();
      await expect(bar).toContainText('Выбрано 2 сообщения');
      await forward.click();
      await target.click();
      await expect(
        page
          .getByText('Не удалось проверить исходный ИИ-диалог.', {
            exact: false
          })
          .first()
      ).toBeVisible();
      await expect(target).toBeVisible();
    }
    await target.click();
    await expect(page).toHaveURL(new RegExp('/dialogs/' + topicId));
    const draft = page.locator('.ProseMirror:visible');
    await expect(draft).toContainText(question);
    await expect(draft).toContainText('Получено');
    expect(requests).toBe(tab === 'Чаты' ? 3 : 0);
  });
}
