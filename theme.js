/* Рядом Чувашия — тема, DOM-дополнения. Подключать ПОСЛЕ app.js. */
(function () {
  "use strict";

  var DESKTOP_MIN = 981;

  var ICON = {
    pin: '<svg viewBox="0 0 24 24"><path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11z"/><circle cx="12" cy="10" r="2.6"/></svg>',
    caret: '<svg class="caret" viewBox="0 0 24 24"><path d="M9 5.5 15.5 12 9 18.5"/></svg>',
    shield: '<svg viewBox="0 0 24 24"><path d="M12 3 19 6v6c0 4.6-3 7.8-7 9-4-1.2-7-4.4-7-9V6z"/><path d="M9 12l2.2 2.2L15.5 10"/></svg>',
    chat: '<svg viewBox="0 0 24 24"><path d="M20.5 11.8a8 8 0 0 1-11.7 7.1L4 20.5l1.7-4.7a8 8 0 1 1 14.8-4z"/></svg>',
    bolt: '<svg viewBox="0 0 24 24"><path d="M13.2 2.5 4.8 13.8h5.4l-.9 7.7 8.4-11.3h-5.4z"/></svg>',
    heart: '<svg viewBox="0 0 24 24"><path d="M12 20.3S4.6 15.6 4.6 10.4A4.4 4.4 0 0 1 12 7.2a4.4 4.4 0 0 1 7.4 3.2c0 5.2-7.4 9.9-7.4 9.9z"/></svg>'
  };

  var CITIES = ["Алатырь", "Канаш", "Козловка", "Мариинский Посад", "Новочебоксарск", "Цивильск", "Чебоксары", "Шумерля", "Ядрин"];

  function buildCity() {
    var topbar = document.querySelector(".topbar");
    var brand = topbar && topbar.querySelector(".brand");
    if (!topbar || !brand || topbar.querySelector(".ryadom-city")) return;

    var wrap = document.createElement("div");
    wrap.className = "ryadom-city";

    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ryadom-city-btn";
    btn.setAttribute("aria-haspopup", "listbox");
    btn.setAttribute("aria-expanded", "false");
    btn.innerHTML = ICON.pin + '<span class="ryadom-city-label">Чебоксары</span>' + ICON.caret;

    var menu = document.createElement("ul");
    menu.className = "ryadom-city-menu";
    menu.setAttribute("role", "listbox");
    menu.hidden = true;

    CITIES.forEach(function (city) {
      var li = document.createElement("li");
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "option");
      b.textContent = city;
      b.addEventListener("click", function () {
        menu.hidden = true;
        btn.setAttribute("aria-expanded", "false");
        var select = document.getElementById("cityFilter");
        if (select) {
          select.value = city;
          select.dispatchEvent(new Event("change", { bubbles: true }));
        }
        wrap.querySelector(".ryadom-city-label").textContent = city;
      });
      li.appendChild(b);
      menu.appendChild(li);
    });

    var customLi = document.createElement("li");
    var customButton = document.createElement("button");
    customButton.type = "button";
    customButton.setAttribute("role", "option");
    customButton.textContent = "Другое село или деревня…";
    customButton.addEventListener("click", function () {
      menu.hidden = true;
      btn.setAttribute("aria-expanded", "false");
      var select = document.getElementById("cityFilter");
      if (select) {
        select.value = "__custom__";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
      wrap.querySelector(".ryadom-city-label").textContent = "Своё село";
      var customInput = document.getElementById("customCityFilter");
      if (customInput) customInput.focus();
    });
    customLi.appendChild(customButton);
    menu.appendChild(customLi);

    var citySelect = document.getElementById("cityFilter");
    if (citySelect) {
      citySelect.addEventListener("change", function () {
        var label = wrap.querySelector(".ryadom-city-label");
        if (label) label.textContent = citySelect.value === "__custom__" ? "Своё село" :
          (citySelect.value || "Все города");
      });
    }
    var customInputSync = document.getElementById("customCityFilter");
    if (customInputSync) customInputSync.addEventListener("input", function () {
      var label = wrap.querySelector(".ryadom-city-label");
      if (label && citySelect && citySelect.value === "__custom__") {
        label.textContent = customInputSync.value.trim() || "Своё село";
      }
    });

    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      menu.hidden = !menu.hidden;
      btn.setAttribute("aria-expanded", String(!menu.hidden));
    });

    document.addEventListener("click", function (e) {
      if (!menu.hidden && !wrap.contains(e.target)) {
        menu.hidden = true;
        btn.setAttribute("aria-expanded", "false");
      }
    });

    wrap.appendChild(btn);
    wrap.appendChild(menu);
    cityHome = document.createComment("ryadom-city-home");
    brand.insertAdjacentElement("afterend", cityHome);
    cityHome.parentNode.insertBefore(wrap, cityHome.nextSibling);
  }

  var cityHome = null;
  var quickFilters = null;
  var searchHome = null;
  var searchNode = null;

  function moveSearchToHeader() {
    var topbar = document.querySelector(".topbar");
    var actions = topbar && topbar.querySelector(".top-actions");
    var line = document.querySelector(".search-line");
    if (!topbar || !actions || !line) return;
    if (line.parentElement === topbar) return;
    if (!searchHome) {
      searchHome = { parent: line.parentElement, next: line.nextElementSibling };
    }
    searchNode = line;
    topbar.insertBefore(line, actions);
  }

  function restoreSearch() {
    if (!searchNode || !searchHome || !searchHome.parent) return;
    if (searchHome.next && searchHome.next.parentElement === searchHome.parent) {
      searchHome.parent.insertBefore(searchNode, searchHome.next);
    } else {
      searchHome.parent.appendChild(searchNode);
    }
  }

  function syncSearchPlacement() {
    try {
      if (window.innerWidth >= DESKTOP_MIN) moveSearchToHeader();
      else restoreSearch();
    } catch (err) {}
  }

  function buildTrust() {
    var wrap = document.querySelector(".wrap");
    if (!wrap || wrap.querySelector(".ryadom-trust")) return;

    var items = [
      { icon: ICON.shield, text: "Безопасные сделки" },
      { icon: ICON.chat, text: "Удобный чат" },
      { icon: ICON.bolt, text: "Быстрый поиск" },
      { icon: ICON.heart, text: "Избранное" }
    ];

    var strip = document.createElement("section");
    strip.className = "ryadom-trust";
    strip.setAttribute("aria-label", "Преимущества");

    items.forEach(function (it) {
      var div = document.createElement("div");
      div.className = "ryadom-trust-item";
      div.innerHTML = it.icon + "<span>" + it.text + "</span>";
      strip.appendChild(div);
    });

    wrap.appendChild(strip);
  }

  function buildMobileQuickFilters() {
    var search = document.querySelector(".wrap .search-line");
    var city = document.querySelector(".ryadom-city");
    var category = document.getElementById("categoryFilter");
    if (!search || !category) return;
    if (!quickFilters) {
      quickFilters = document.createElement("div");
      quickFilters.className = "mobile-quick-filters";
      var select = document.createElement("select");
      select.className = "mobile-category-select";
      select.setAttribute("aria-label", "Категория объявлений");
      Array.prototype.forEach.call(category.options, function (o) {
        var option = document.createElement("option");
        option.value = o.value; option.textContent = o.textContent; select.appendChild(option);
      });
      select.addEventListener("change", function () {
        category.value = select.value;
        category.dispatchEvent(new Event("change", { bubbles: true }));
      });
      category.addEventListener("change", function () { select.value = category.value; });
      quickFilters.appendChild(select);
    }
    if (search.nextElementSibling !== quickFilters) search.insertAdjacentElement("afterend", quickFilters);
    if (city && city.parentElement !== quickFilters) quickFilters.insertBefore(city, quickFilters.firstChild);
  }

  function syncCityPlacement() {
    var city = document.querySelector(".ryadom-city");
    if (!city) return;
    if (window.innerWidth <= 980) buildMobileQuickFilters();
    else { var brand = document.querySelector(".topbar .brand"); if (brand && city.parentElement !== brand.parentElement) brand.insertAdjacentElement("afterend", city); }
  }

  function buildMobileCreateAction() {
    var heading = document.querySelector(".section-heading");
    if (!heading || heading.querySelector(".mobile-create-quick")) return;
    var button = document.createElement("button");
    button.type = "button";
    button.className = "mobile-create-quick";
    button.setAttribute("aria-label", "Создать объявление");
    button.title = "Создать объявление";
    button.textContent = "+";
    button.addEventListener("click", function () {
      var create = document.getElementById("navCreate") || document.getElementById("openFormTop");
      if (create) create.click();
    });
    heading.appendChild(button);
  }

  function bindMobileFavorites() {
    var button = document.getElementById("navFavorites");
    var tab = document.querySelector('.tab[data-view="favorites"]');
    if (!button || button.dataset.bound === "1") return;
    button.dataset.bound = "1";
    button.addEventListener("click", function () {
      if (tab) tab.click();
      document.querySelectorAll(".mobile-nav-item").forEach(function (b) { b.classList.remove("active"); });
      button.classList.add("active");
    });
  }

  function init() {
    buildCity();
    buildTrust();
    syncSearchPlacement();
    syncCityPlacement();
    bindMobileFavorites();
    buildMobileCreateAction();
    window.addEventListener("resize", function () { syncSearchPlacement(); syncCityPlacement(); });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();