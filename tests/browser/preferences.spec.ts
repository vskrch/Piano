import { test, expect } from "@playwright/test";

test("saved audio preferences are not overwritten by the default mount state", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("piano61.welcome.v1", "done"));
  await page.goto("/");
  const volume = page.getByLabel("Master volume");
  await expect(volume).toHaveValue("0.8");
  await page.waitForTimeout(300);

  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("piano61", 2);
      req.onupgradeneeded = () => {
        const database = req.result;
        for (const name of ["prefs", "takes", "journal", "pointers", "install", "staging", "favorites", "chunks"]) {
          if (!database.objectStoreNames.contains(name)) database.createObjectStore(name);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("prefs", "readwrite");
      tx.objectStore("prefs").put({ master: 0.37, transpose: 0, a4Hz: 440, view: "2" }, "current");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });

  await page.reload();
  await expect(page.getByLabel("Master volume")).toHaveValue("0.37");
});
