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

  var CITIES = ["Чебоксары", "Новочебоксарск", "Канаш", "Шумерля", "Алатырь", "Цивильск"];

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
        wrap.querySelector(".ryadom-city-label").textContent = city;
        menu.hidden = true;
        btn.setAttribute("aria-expanded", "false");
        var select = document.getElementById("cityFilter");
        if (select) {
          var match = Array.prototype.slice.call(select.options).filter(function (o) {
            return o.value === city || o.textContent.trim() === city;
          })[0];
          if (match) {
            select.value = match.value;
            select.dispatchEvent(new Event("change", { bubbles: true }));
          }
        }
      });
      li.appendChild(b);
      menu.appendChild(li);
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
    brand.insertAdjacentElement("afterend", wrap);
  }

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

  function init() {
    buildCity();
    buildTrust();
    syncSearchPlacement();
    window.addEventListener("resize", syncSearchPlacement);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();