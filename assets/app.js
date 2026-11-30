(function () {
  "use strict";

  var STORAGE_KEY = "wow-forever-prebis:have";
  var app = document.getElementById("app");

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function norm(name) {
    return String(name || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
  }

  function loadOwned() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (err) {
      return {};
    }
  }

  function saveOwned(owned) {
    var compact = {};
    Object.keys(owned).forEach(function (key) {
      if (owned[key]) compact[key] = true;
    });
    localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
  }

  function formatDate(iso) {
    if (!iso) return "";
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!match) return iso;
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return months[Number(match[2]) - 1] + " " + Number(match[3]) + ", " + match[1];
  }

  function formatSync(value) {
    if (!value) return "";
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit"
    });
  }

  function difficultyKey(label) {
    return String(label || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "-");
  }

  function badges(difficulty) {
    if (!difficulty || difficulty === "—") return esc(difficulty || "");
    return String(difficulty)
      .split(/\s*→\s*/)
      .map(function (part) {
        var key = difficultyKey(part);
        if (key === "easy" || key === "medium" || key === "hard" || key === "very-hard") {
          return '<span class="badge ' + key + '">' + esc(part) + "</span>";
        }
        return esc(part);
      })
      .join(" ");
  }

  function itemUrl(item) {
    if (item && item.item_id != null) {
      return "https://www.wowhead.com/classic/item=" + encodeURIComponent(item.item_id);
    }
    return "https://www.wowhead.com/classic/search?q=" + encodeURIComponent(item.item);
  }

  function itemLink(item, catalog) {
    var record = item;
    if (typeof item === "string") {
      record = catalog.get(norm(item)) || { item: item, item_id: null };
    }
    var href = itemUrl(record);
    var attrs = ' href="' + esc(href) + '" target="_blank" rel="noopener noreferrer"';
    if (record.item_id != null) attrs += ' data-wowhead="item=' + esc(record.item_id) + '&domain=classic"';
    return "<a" + attrs + ">" + esc(record.item) + "</a>";
  }

  function slotItems(slot) {
    return [slot.pick].concat(slot.alternatives || []);
  }

  function buildCatalog(guide) {
    var map = new Map();
    guide.slots.forEach(function (slot) {
      slotItems(slot).forEach(function (item) {
        var key = norm(item.item);
        if (!map.has(key) || (map.get(key).item_id == null && item.item_id != null)) {
          map.set(key, item);
        }
      });
    });
    return map;
  }

  var BLIZZARD_SLOT = {
    HEAD: "head",
    NECK: "neck",
    SHOULDER: "shoulders",
    BACK: "back",
    CHEST: "chest",
    WRIST: "wrists",
    HANDS: "hands",
    WAIST: "waist",
    LEGS: "legs",
    FEET: "feet",
    FINGER_1: "ring-1",
    FINGER_2: "ring-2",
    TRINKET_1: "trinket-1",
    TRINKET_2: "trinket-2",
    MAIN_HAND: "main-hand",
    OFF_HAND: "off-hand",
    RANGED: "relic"
  };

  function wearingBySlot(character) {
    var map = new Map();
    var list = character && Array.isArray(character.equipped) ? character.equipped : [];
    list.forEach(function (entry) {
      if (!entry || !entry.slot) return;
      var id = BLIZZARD_SLOT[entry.slot];
      if (id) map.set(id, entry);
    });
    return map;
  }

  function guideSlot(guide, id) {
    for (var i = 0; i < guide.slots.length; i++) {
      if (guide.slots[i].id === id) return guide.slots[i];
    }
    return null;
  }

  function wornMatchesSlot(entry, slot) {
    if (!entry || !slot) return false;
    return slotItems(slot).some(function (item) {
      if (item.item_id != null && entry.item_id != null && Number(item.item_id) === Number(entry.item_id)) {
        return true;
      }
      return norm(item.item) === norm(entry.name);
    });
  }

  function wearingMarkup(entry, slot) {
    if (!entry || !entry.name) return '<span class="wearing-empty">—</span>';
    var linked = itemLink({ item: entry.name, item_id: entry.item_id });
    if (wornMatchesSlot(entry, slot)) {
      return linked + ' <span class="equipped-tag">On list</span>';
    }
    return linked;
  }

  function specLabel(spec) {
    var trees = spec && Array.isArray(spec.trees) ? spec.trees : [];
    var points = trees
      .map(function (tree) {
        return tree.points == null ? "?" : tree.points;
      })
      .join("/");
    var primary = trees.slice().sort(function (a, b) {
      return (b.points || 0) - (a.points || 0);
    })[0];
    var name = primary && primary.name ? primary.name : "Spec";
    if (name === "Restoration") name = "Resto";
    return name + " " + points + " (" + (spec && spec.active ? "active" : "inactive") + ")";
  }

  function equippedIndex(character) {
    var byName = new Map();
    var byId = new Map();
    var list = character && Array.isArray(character.equipped) ? character.equipped : [];
    list.forEach(function (entry) {
      if (!entry) return;
      if (entry.item_id != null) byId.set(Number(entry.item_id), entry);
      if (entry.name) byName.set(norm(entry.name), entry);
    });
    return { byName: byName, byId: byId, count: list.length };
  }

  function isEquipped(item, index) {
    if (!index || index.count === 0) return false;
    if (item.item_id != null && index.byId.has(Number(item.item_id))) return true;
    return index.byName.has(norm(item.item));
  }

  function isManual(item, owned) {
    return !!owned[norm(item.item)];
  }

  function isObtained(item, owned, index) {
    return isManual(item, owned) || isEquipped(item, index);
  }

  function groupOf(slot, slots) {
    if (!slot.group) return [slot];
    return slots.filter(function (other) {
      return other.group === slot.group;
    });
  }

  function uniqueObtained(slotsInGroup, owned, index) {
    var seen = new Set();
    var found = [];
    slotsInGroup.forEach(function (slot) {
      slotItems(slot).forEach(function (item) {
        var key = norm(item.item);
        if (seen.has(key)) return;
        seen.add(key);
        if (isObtained(item, owned, index)) found.push(item);
      });
    });
    return found;
  }

  function assignGroup(slotsInGroup, owned, index) {
    var assigned = new Map();
    var used = new Set();
    slotsInGroup.forEach(function (slot) {
      var key = norm(slot.pick.item);
      if (!used.has(key) && isObtained(slot.pick, owned, index)) {
        assigned.set(slot.id, slot.pick);
        used.add(key);
      }
    });
    var leftovers = uniqueObtained(slotsInGroup, owned, index).filter(function (item) {
      return !used.has(norm(item.item));
    });
    slotsInGroup.forEach(function (slot) {
      if (assigned.has(slot.id)) return;
      var next = leftovers.shift();
      if (next) assigned.set(slot.id, next);
    });
    return assigned;
  }

  function assignmentFor(guide, owned, index) {
    var result = new Map();
    var seenGroups = new Set();
    guide.slots.forEach(function (slot) {
      var key = slot.group || slot.id;
      if (seenGroups.has(key)) return;
      seenGroups.add(key);
      var group = groupOf(slot, guide.slots);
      assignGroup(group, owned, index).forEach(function (item, slotId) {
        result.set(slotId, item);
      });
    });
    return result;
  }

  function sections(slots) {
    var out = [];
    slots.forEach(function (slot) {
      var last = out[out.length - 1];
      if (!last || last.id !== slot.section) {
        out.push({
          id: slot.section,
          title: slot.section_title,
          blurb: slot.blurb,
          slots: [slot],
          tableSlot: slot.table ? slot : null
        });
      } else {
        last.slots.push(slot);
        if (slot.blurb && !last.blurb) last.blurb = slot.blurb;
        if (slot.table) last.tableSlot = slot;
      }
    });
    return out;
  }

  function checkbox(item, owned) {
    var key = norm(item.item);
    var checked = owned[key] ? " checked" : "";
    return (
      '<label class="check"><input type="checkbox" data-item="' +
      esc(key) +
      '"' +
      checked +
      ' aria-label="I have ' +
      esc(item.item) +
      '"></label>'
    );
  }

  function itemCell(item, index) {
    var notes = item.notes ? '<span class="item-notes">' + esc(item.notes) + "</span>" : "";
    var tag = isEquipped(item, index) ? '<span class="equipped-tag">Equipped</span>' : "";
    return '<span class="item-name">' + itemLink(item) + tag + "</span>" + notes;
  }

  function rowClass(item, owned, index, isPick) {
    var classes = [];
    if (isPick) classes.push("pick");
    if (isEquipped(item, index)) classes.push("equipped");
    else if (isManual(item, owned)) classes.push("have");
    return classes.length ? ' class="' + classes.join(" ") + '"' : "";
  }

  function cell(label, html, extraClass) {
    var cls = extraClass ? ' class="' + extraClass + '"' : "";
    return "<td" + cls + ' data-label="' + esc(label) + '">' + html + "</td>";
  }

  function renderGlance(guide, assignment, catalog, wearing) {
    var rows = guide.at_a_glance
      .map(function (row) {
        var filled = assignment.has(row.slot_id);
        var status = filled
          ? '<span class="status filled">Filled</span>'
          : '<span class="status">Open</span>';
        var pickHtml;
        if (row.pick_parts && row.pick_parts.length) {
          pickHtml = row.pick_parts
            .map(function (name) {
              return itemLink(name, catalog);
            })
            .join(" → ");
        } else {
          pickHtml = itemLink(row.pick, catalog);
        }
        var worn = wearingMarkup(wearing.get(row.slot_id), guideSlot(guide, row.slot_id));
        return (
          "<tr>" +
          cell("Status", status) +
          cell("Slot", esc(row.slot)) +
          cell("Pick", pickHtml) +
          cell("Wearing", worn) +
          cell("Where", esc(row.where)) +
          cell("Odds / cost", esc(row.odds)) +
          cell("Difficulty", badges(row.difficulty)) +
          "</tr>"
        );
      })
      .join("");

    return (
      '<div class="table-scroll"><table class="responsive glance"><thead><tr>' +
      "<th>Status</th><th>Slot</th><th>Pick</th><th>Wearing</th><th>Where</th><th>Odds / cost</th><th>Difficulty</th>" +
      "</tr></thead><tbody>" +
      rows +
      "</tbody></table></div>"
    );
  }

  function renderItemTable(slot, owned, index) {
    var items = slotItems(slot);
    var rows = items
      .map(function (item, i) {
        return (
          "<tr" +
          rowClass(item, owned, index, i === 0) +
          ">" +
          cell("Have", checkbox(item, owned), "check-cell") +
          cell("Item", itemCell(item, index)) +
          cell("Where", esc(item.where)) +
          cell("Odds / cost", esc(item.odds)) +
          cell("Difficulty", badges(item.difficulty)) +
          "</tr>"
        );
      })
      .join("");
    return (
      '<div class="table-scroll"><table class="responsive"><thead><tr>' +
      "<th>Have</th><th>Item</th><th>Where</th><th>Odds / cost</th><th>Difficulty</th>" +
      "</tr></thead><tbody>" +
      rows +
      "</tbody></table></div>"
    );
  }

  function renderSlots(guide, owned, index, wearing) {
    return sections(guide.slots)
      .map(function (section) {
        var got = section.slots.filter(function (slot) {
          return currentAssignment.has(slot.id);
        }).length;
        var total = section.slots.length;
        var status =
          total > 1
            ? '<p class="note">' +
              got +
              " of " +
              total +
              " filled. Either the listed pick or another piece in this table counts.</p>"
            : "";
        var blurb = section.blurb ? '<p class="blurb">' + esc(section.blurb) + "</p>" : "";
        var worn = section.slots
          .map(function (slot) {
            var label = section.slots.length > 1 ? esc(slot.name) + ": " : "";
            return '<p class="wearing">Wearing ' + label + wearingMarkup(wearing.get(slot.id), slot) + "</p>";
          })
          .join("");
        var table = section.tableSlot ? renderItemTable(section.tableSlot, owned, index) : "";
        return (
          '<section class="panel section" id="slot-' +
          esc(section.id) +
          '"><p class="section-kicker">Slot</p><h2>' +
          esc(section.title) +
          "</h2>" +
          blurb +
          worn +
          status +
          table +
          "</section>"
        );
      })
      .join("");
  }

  var currentAssignment = new Map();

  function renderEnchants(enchants) {
    var rows = enchants.rows
      .map(function (row) {
        return (
          "<tr>" +
          cell("Slot", esc(row.slot)) +
          cell("Enchant", esc(row.enchant)) +
          cell("Also fine", esc(row.also_fine)) +
          "</tr>"
        );
      })
      .join("");
    return (
      '<div class="table-scroll"><table class="responsive"><thead><tr>' +
      "<th>Slot</th><th>Enchant</th><th>Also fine</th>" +
      "</tr></thead><tbody>" +
      rows +
      "</tbody></table></div>"
    );
  }

  function renderChangelog(entries) {
    return entries
      .map(function (entry, i) {
        var items = (entry.changes || [])
          .map(function (change) {
            return "<li>" + esc(change) + "</li>";
          })
          .join("");
        return (
          "<details" +
          (i === 0 ? " open" : "") +
          "><summary>" +
          esc(entry.title) +
          ' <span>' +
          esc(formatDate(entry.date)) +
          "</span></summary><ul class=\"changes\">" +
          items +
          "</ul></details>"
        );
      })
      .join("");
  }

  function render(guide, character, owned) {
    var index = equippedIndex(character);
    var wearing = wearingBySlot(character);
    var catalog = buildCatalog(guide);
    currentAssignment = assignmentFor(guide, owned, index);
    var filled = currentAssignment.size;
    var total = guide.slots.length;
    var pct = total ? Math.round((filled / total) * 100) : 0;
    var meta = guide.meta;
    document.title = meta.title;

    var characterCard = renderCharacter(character);

    var legend = (guide.difficulty_legend.levels || [])
      .map(function (level) {
        return (
          "<li><span class=\"badge " +
          esc(level.key.replace(/_/g, "-")) +
          "\">" +
          esc(level.label) +
          "</span> " +
          esc(level.description) +
          "</li>"
        );
      })
      .join("");

    var sources = guide.sources
      .map(function (source) {
        var updated = source.updated ? ' <span class="source-updated">(' + esc(source.updated) + ")</span>" : "";
        return (
          "<li><a href=\"" +
          esc(source.url) +
          '" target="_blank" rel="noopener noreferrer">' +
          esc(source.name) +
          "</a>" +
          updated +
          "</li>"
        );
      })
      .join("");

    var plan = guide.farming_plan.steps
      .map(function (step) {
        return "<li>" + esc(step) + "</li>";
      })
      .join("");

    var notes = guide.notes
      .map(function (note) {
        return "<li>" + esc(note) + "</li>";
      })
      .join("");

    var scrollY = window.scrollY;
    app.className = "";
    app.innerHTML =
      '<header class="site-header wrap">' +
      '<p class="eyebrow">' +
      esc(meta.race) +
      " " +
      esc(meta.spec) +
      " " +
      esc(meta.class) +
      " · " +
      esc(meta.character) +
      "</p>" +
      "<h1>" +
      esc(meta.title) +
      "</h1>" +
      '<p class="lede">' +
      esc(meta.summary) +
      "</p>" +
      '<ul class="meta-row">' +
      "<li>Last updated " +
      esc(formatDate(meta.updated)) +
      "</li>" +
      "<li>Raids open " +
      esc(formatDate(meta.raid_open)) +
      "</li>" +
      "<li>" +
      filled +
      " / " +
      total +
      " slots</li>" +
      "</ul></header>" +
      '<nav class="nav" aria-label="On this page"><div class="wrap"><ul>' +
      '<li><a href="#character">Character</a></li>' +
      '<li><a href="#progress">Progress</a></li>' +
      '<li><a href="#glance">At a glance</a></li>' +
      '<li><a href="#slots">Slot by slot</a></li>' +
      '<li><a href="#plan">Farming plan</a></li>' +
      '<li><a href="#enchants">Enchants</a></li>' +
      '<li><a href="#notes">Notes</a></li>' +
      '<li><a href="#sources">Sources</a></li>' +
      '<li><a href="#changelog">What changed</a></li>' +
      "</ul></div></nav>" +
      '<main class="wrap">' +
      characterCard +
      '<section class="panel" id="progress">' +
      '<div class="progress-top"><h2>Progress</h2><p class="progress-count">' +
      filled +
      " of " +
      total +
      " slots · " +
      pct +
      "%</p></div>" +
      '<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="' +
      total +
      '" aria-valuenow="' +
      filled +
      '" aria-label="Slots filled"><span style="width:' +
      pct +
      '%"></span></div>' +
      '<p class="note">A slot counts once the pick or any acceptable alternative is checked, or is currently equipped. Rings and trinkets need two different pieces. A worn piece counts only when its item id or name is on that slot’s list.</p>' +
      '<p class="actions"><button type="button" class="linkish" id="clear-checks">Clear checkmarks</button></p>' +
      "</section>" +
      '<section class="panel section" id="glance">' +
      '<p class="section-kicker">Set</p><h2>At a glance</h2>' +
      '<p class="prose">' +
      esc(guide.difficulty_legend.intro) +
      "</p>" +
      '<ul class="legend">' +
      legend +
      "</ul>" +
      renderGlance(guide, currentAssignment, catalog, wearing) +
      '<p class="note">' +
      esc(guide.reals_note) +
      "</p></section>" +
      '<section id="slots">' +
      '<div class="panel"><p class="section-kicker">Detail</p><h2>Slot by slot</h2>' +
      '<p class="prose">' +
      esc(guide.slots_intro) +
      "</p></div>" +
      renderSlots(guide, owned, index, wearing) +
      "</section>" +
      '<section class="panel section" id="plan">' +
      '<p class="section-kicker">Route</p><h2>Farming plan</h2>' +
      '<p class="prose">' +
      esc(guide.farming_plan.intro) +
      "</p>" +
      '<ol class="plan">' +
      plan +
      "</ol></section>" +
      '<section class="panel section" id="enchants">' +
      '<p class="section-kicker">Enchants</p><h2>Enchants</h2>' +
      '<p class="prose">' +
      esc(guide.enchants.intro) +
      "</p>" +
      renderEnchants(guide.enchants) +
      "</section>" +
      '<section class="panel section" id="notes">' +
      '<p class="section-kicker">Horde</p><h2>Notes for a Tauren</h2>' +
      '<ul class="notes">' +
      notes +
      "</ul></section>" +
      '<section class="panel section" id="sources">' +
      '<p class="section-kicker">Sources</p><h2>Sources</h2>' +
      '<p class="prose">' +
      esc(guide.sources_intro) +
      "</p>" +
      '<ul class="sources">' +
      sources +
      "</ul></section>" +
      '<section class="panel section changelog" id="changelog">' +
      '<p class="section-kicker">History</p><h2>What changed</h2>' +
      renderChangelog(guide.changelog || []) +
      "</section>" +
      "</main>" +
      '<footer class="site-footer wrap"><p>Checkmarks stay in this browser. The guide itself is data/prebis.json.</p></footer>';

    app.querySelectorAll('input[type="checkbox"][data-item]').forEach(function (input) {
      input.addEventListener("change", function () {
        owned[input.getAttribute("data-item")] = input.checked;
        saveOwned(owned);
        render(guide, character, owned);
      });
    });

    var clear = document.getElementById("clear-checks");
    if (clear) {
      clear.addEventListener("click", function () {
        Object.keys(owned).forEach(function (key) {
          delete owned[key];
        });
        saveOwned(owned);
        render(guide, character, owned);
      });
    }
    if (scrollY) window.scrollTo(0, scrollY);
  }

  function fetchJson(path) {
    var bust = path + "?t=" + Date.now();
    return fetch(bust, { cache: "no-store" });
  }

  function renderCharacter(character) {
    if (!character || (!character.name && !(character.equipped && character.equipped.length))) {
      return (
        '<section class="panel" id="character"><p class="section-kicker">Character</p><h2>Gear sync</h2>' +
        '<p class="prose">No character sync yet. The hourly job writes data/character.json after the Blizzard secrets are set.</p></section>'
      );
    }
    var specs = (character.specs || [])
      .map(function (spec) {
        var active = spec && spec.active;
        return '<li class="' + (active ? "spec-active" : "spec-inactive") + '">' + esc(specLabel(spec)) + "</li>";
      })
      .join("");
    var level = character.level == null ? "" : '<li>Level ' + esc(character.level) + "</li>";
    var region = character.region ? "<li>" + esc(character.region) + "</li>" : "";
    var ruleset = character.ruleset ? "<li>" + esc(character.ruleset) + "</li>" : "";
    var synced = character.synced_at
      ? "<li>Last sync " + esc(formatSync(character.synced_at)) + "</li>"
      : "<li>Last sync not recorded</li>";
    var armory = character.armory
      ? '<a href="' + esc(character.armory) + '" target="_blank" rel="noopener noreferrer">Armory</a>'
      : "";
    return (
      '<section class="panel character-card" id="character">' +
      '<p class="section-kicker">Character</p>' +
      "<h2>" +
      esc(character.name || "Character") +
      "</h2>" +
      '<ul class="meta-row">' +
      level +
      region +
      ruleset +
      synced +
      "</ul>" +
      (specs ? '<ul class="specs">' + specs + "</ul>" : "") +
      '<p class="sync-line">' +
      armory +
      (armory ? " · " : "") +
      "Blizzard updates equipped gear on logout, so a sync can lag the current session." +
      "</p></section>"
    );
  }

  Promise.all([
    fetchJson("data/prebis.json").then(function (response) {
      if (!response.ok) throw new Error("Could not load data/prebis.json");
      return response.json();
    }),
    fetchJson("data/character.json")
      .then(function (response) {
        if (!response.ok) return null;
        return response.json();
      })
      .catch(function () {
        return null;
      })
  ])
    .then(function (results) {
      render(results[0], results[1], loadOwned());
    })
    .catch(function (err) {
      app.className = "error";
      app.textContent = err && err.message ? err.message : "The guide failed to load.";
    });
})();
