import { expect, test } from "playwright/test";

function yearInMadrid(): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Madrid", year: "numeric" }).format(new Date());
}

test("Facturas: el año en curso filtra el listado y los totales", async ({ page }) => {
  const year = yearInMadrid();
  const previous = String(Number(year) - 1);

  await page.goto("/facturas");
  await expect(page.getByRole("heading", { name: "Facturas" })).toBeVisible();
  const yearSelect = page.getByRole("combobox", { name: "Año" });
  await expect(yearSelect).toHaveValue(year);

  const current = await page.request.get(`/api/v1/sales-documents?kind=invoice&from=${year}-01-01&to=${year}-12-31&limit=1`);
  expect(current.ok()).toBe(true);
  const currentBody = (await current.json()) as { total: number };

  const all = await page.request.get("/api/v1/sales-documents?kind=invoice&limit=1");
  expect(all.ok()).toBe(true);
  const allBody = (await all.json()) as { total: number };

  if (currentBody.total > 0) {
    await expect(page.locator("[data-pagination]")).toContainText(`de ${currentBody.total.toLocaleString("es")}`);
  }
  if (allBody.total !== currentBody.total && currentBody.total > 0) {
    await expect(page.locator("[data-pagination]")).not.toContainText(`de ${allBody.total.toLocaleString("es")}`);
  }

  await yearSelect.selectOption(previous);
  await expect(page).toHaveURL(new RegExp(`year=${previous}`));
  await expect(yearSelect).toHaveValue(previous);

  await yearSelect.selectOption("all");
  await expect(page).toHaveURL(/year=all/);
  await expect(yearSelect).toHaveValue("all");
  if (allBody.total > 0) {
    await expect(page.locator("[data-pagination]")).toContainText(`de ${allBody.total.toLocaleString("es")}`);
  }
});

test("Facturas: el año en curso también está en el móvil", async ({ page }) => {
  const year = yearInMadrid();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/facturas");
  const yearSelect = page.getByRole("combobox", { name: "Año" });
  await expect(yearSelect).toBeVisible();
  await expect(yearSelect).toHaveValue(year);
});
