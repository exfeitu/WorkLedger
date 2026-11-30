import { expect, test } from "@playwright/test";

test("ledger undo survives client-side route navigation", async ({ page }) => {
  await page.goto("/WorkLedger");
  await page.getByRole("button", { name: "+ 添加任务" }).click();
  await page.getByLabel("任务标题").fill("V2 cross route task");
  await page.getByRole("button", { name: "保存任务" }).click();
  const task = page.getByRole("button", { name: "编辑任务：V2 cross route task", exact: true });
  await expect(task).toBeVisible();

  await page.getByRole("link", { name: "日历", exact: true }).click();
  await expect(page).toHaveURL(/calendar/);
  await expect(page.getByRole("link", { name: "日历", exact: true })).toHaveClass(/active/);
  await page.keyboard.press("Control+z");

  await page.getByRole("link", { name: "时间轴", exact: true }).click();
  await expect(page.getByTitle("撤销上一步 (Ctrl+Z)")).toBeDisabled();
  await expect(task).toHaveCount(0);
  await page.reload();
  await expect(page.getByTitle("撤销上一步 (Ctrl+Z)")).toBeDisabled();
  await expect(task).toHaveCount(0);
});

test("memo updates and undo survive navigation independently", async ({ page }) => {
  await page.goto("/WorkLedger");
  await page.getByRole("link", { name: "备忘录", exact: true }).click();
  await page.getByRole("button", { name: "+ 新建心得" }).click();
  await page.getByRole("textbox", { name: "标题" }).fill("V2 cross route memo");
  await page.locator(".rich-text-area").fill("V2 independent history");
  await page.getByRole("button", { name: "保存" }).click();

  await page.getByRole("link", { name: "时间轴", exact: true }).click();
  await page.getByRole("textbox", { name: "搜索", exact: true }).fill("V2 cross route memo");
  await expect(page.getByRole("search").getByRole("heading", { name: "V2 cross route memo" })).toBeVisible();

  await page.getByRole("link", { name: "备忘录", exact: true }).click();
  await expect(page.getByText("V2 cross route memo", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "\u5907\u5fd8\u5f55", exact: true })).toHaveClass(/active/);
  await page.getByRole("heading", { name: "\u590d\u76d8\u5fc3\u5f97", exact: true }).click();
  await page.keyboard.press("Control+z");
  await expect(page.getByText("V2 cross route memo", { exact: true })).toHaveCount(0);
});
