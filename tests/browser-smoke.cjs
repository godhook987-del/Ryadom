const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".ttf": "font/ttf",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
  } catch {
    res.writeHead(400).end("Bad request");
    return;
  }
  if (pathname === "/") pathname = "/index.html";
  const file = path.resolve(root, "." + pathname);
  if (!file.startsWith(root + path.sep)) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  fs.readFile(file, (error, data) => {
    if (error) {
      res.writeHead(404).end("Not found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": mime[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(data);
  });
});

async function main() {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(4173, "127.0.0.1", resolve);
  });

  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));

  try {
    await page.goto("http://127.0.0.1:4173/", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForSelector("#searchInput", { timeout: 20000 });
    await page.waitForSelector("#heroSearchLink", { timeout: 20000 });
    await page.waitForTimeout(3500);

    const desktop = await page.evaluate(() => ({
      title: document.title,
      font: getComputedStyle(document.body).fontFamily,
      width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      headerHeight: document.querySelector(".topbar")?.getBoundingClientRect().height || 0,
    }));
    assert.match(desktop.title, /Рядом/, "The page title must identify the site");
    assert.ok(desktop.font.includes("RyadomGolos"), "The embedded Golos Text font must be applied");
    const chatFont = await page.evaluate(() => {
      const root = document.querySelector("#messagesPage");
      const probe = document.createElement("div");
      probe.className = "chat-message-text";
      root.appendChild(probe);
      const family = getComputedStyle(probe).fontFamily;
      probe.remove();
      return family;
    });
    assert.ok(chatFont.includes("RyadomGolos"), "Chat message text must use the embedded Golos Text font");
    assert.ok(desktop.headerHeight >= 60 && desktop.headerHeight <= 68, "Desktop header must stay compact");
    assert.ok(desktop.scrollWidth <= desktop.width + 1, "Desktop layout must not overflow horizontally");

    // Every primary category must expose its own selectable subcategories.
    for (const category of ["Электроника", "Для дома", "Одежда", "Транспорт", "Услуги", "Другое"]) {
      await page.locator(`.category[data-category="${category}"]`).click();
      const panel = page.locator("#electronicsSubcategories");
      assert.ok(!(await panel.evaluate(el => el.classList.contains("hidden"))), `Subcategories must open for ${category}`);
      assert.ok(await panel.locator(".subcategory-chip").count() > 1, `${category} must have selectable subcategories`);
    }
    await page.locator('.category[data-category="Все"]').click();

    // The filter panel must support a custom village/settlement name.
    await page.locator("#toggleFilters").click();
    assert.ok(!(await page.locator(".filters-panel").evaluate(el => el.classList.contains("filters-collapsed"))), "Filters must open");
    await page.locator("#cityFilter").selectOption("__custom__");
    assert.ok(!(await page.locator("#customCityFilter").evaluate(el => el.classList.contains("hidden"))), "Custom settlement input must appear");
    await page.locator("#customCityFilter").fill("Тестовая деревня");
    await page.locator("#resetFilters").click();
    assert.equal(await page.locator("#cityFilter").inputValue(), "", "Reset must clear the city filter");
    assert.ok(await page.locator("#customCityFilter").evaluate(el => el.classList.contains("hidden")), "Reset must hide the custom settlement input");

    const firstListingTitle = (await page.locator("#listings .listing-title").first().textContent().catch(() => ""))?.trim();
    if (firstListingTitle) {
      await page.locator("#searchInput").fill(firstListingTitle);
      await page.locator("#heroSearchLink").click();
      await page.waitForFunction(() => document.querySelectorAll("#listings .listing").length > 0, null, { timeout: 10000 });
      const matchingTitles = await page.locator("#listings .listing-title").allTextContents();
      assert.ok(matchingTitles.some(title => title.includes(firstListingTitle)), "Search CTA must show matching listings");
    }

    await page.locator("#searchInput").fill("ryadom-browser-smoke-no-match-84721");
    await page.locator("#heroSearchLink").click();
    await page.waitForFunction(() => document.querySelector("#emptyState") && !document.querySelector("#emptyState").classList.contains("hidden"), null, { timeout: 10000 });
    await page.locator("#searchInput").fill("");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const mobile = await page.evaluate(() => ({
      width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      searchVisible: !!document.querySelector("#searchInput") && getComputedStyle(document.querySelector("#searchInput")).display !== "none",
    }));
    assert.ok(mobile.scrollWidth <= mobile.width + 1, "Mobile layout must not overflow horizontally");
    assert.ok(mobile.searchVisible, "Search must remain visible on a mobile screen");
    for (const width of [360, 320]) {
      await page.setViewportSize({ width, height: 800 });
      const narrow = await page.evaluate(() => ({
        width: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }));
      assert.ok(narrow.scrollWidth <= narrow.width + 1, `Layout must not overflow at ${width}px`);
    }

    await page.locator("#searchInput").fill("");
    const firstListing = page.locator("#listings .listing").first();
    if (await firstListing.count()) {
      await firstListing.click();
      await page.waitForFunction(() => !document.querySelector("#detailPage")?.classList.contains("hidden"), null, { timeout: 10000 });
      const mapToggle = page.locator("#toggleListingMap");
      if (await mapToggle.count()) {
        assert.ok(await page.locator("#listingMapPanel").evaluate(el => el.classList.contains("hidden")), "Listing map must be hidden until the city is clicked");
        await mapToggle.click();
        assert.ok(!(await page.locator("#listingMapPanel").evaluate(el => el.classList.contains("hidden"))), "Listing map must open after an explicit click");
      }
      const openPhoto = page.locator("#openPhotoViewer");
      if (await openPhoto.count()) {
        await openPhoto.click();
        assert.ok(await page.locator("body").evaluate(el => el.classList.contains("photo-viewer-open")), "Photo viewer must open");
        await page.keyboard.press("Escape");
        assert.ok(!(await page.locator("body").evaluate(el => el.classList.contains("photo-viewer-open"))), "Escape must close the photo viewer");
      }
    }

    assert.deepEqual(pageErrors, [], "The page must not throw uncaught JavaScript errors");
    console.log("Browser smoke tests passed: desktop, mobile, search, map, and photo viewer");
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
