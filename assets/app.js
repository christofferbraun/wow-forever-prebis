(function () {
  "use strict";

  var STORAGE_KEY = "wow-forever-prebis:have";
  var app = document.getElementById("app");
  var WIDE = window.matchMedia("(min-width: 900px)");
  var scoring = { cfg: null, sets: new Map() };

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

  function slotItems(slot) {
    return [slot.pick].concat(slot.alternatives || []);
  }

  function itemUrl(item) {
    if (item && item.item_id != null) return "https://www.wowhead.com/classic/item=" + encodeURIComponent(item.item_id);
    return "https://www.wowhead.com/classic/search?q=" + encodeURIComponent(item.item || item.name || "");
  }

  function itemLink(item) {
    var name = item.item || item.name;
    var id = item.item_id;
    var attrs = ' href="' + esc(itemUrl({ item: name, item_id: id })) + '" target="_blank" rel="noopener noreferrer"';
    return "<a" + attrs + ">" + esc(name) + "</a>";
  }

  function buildCatalog(guide) {
    var map = new Map();
    guide.slots.forEach(function (slot) {
      slotItems(slot).forEach(function (item) {
        var key = norm(item.item);
        if (!map.has(key) || (map.get(key).item_id == null && item.item_id != null)) map.set(key, item);
      });
    });
    return map;
  }

  function indexItems(db) {
    var byId = new Map();
    var byName = new Map();
    if (!db || typeof db !== "object") return { byId: byId, byName: byName };
    Object.keys(db).forEach(function (id) {
      var record = db[id];
      if (!record || typeof record !== "object") return;
      byId.set(String(id), record);
      if (record.name) byName.set(norm(record.name), record);
    });
    return { byId: byId, byName: byName };
  }

  function lookupRecord(item, db) {
    if (!item || !db) return null;
    if (item.item_id != null && db.byId.has(String(item.item_id))) return db.byId.get(String(item.item_id));
    if (item.item && db.byName.has(norm(item.item))) return db.byName.get(norm(item.item));
    return null;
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

  function isEquipped(item, index) {
    if (!index || index.count === 0 || !item) return false;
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
    return slots.filter(function (other) { return other.group === slot.group; });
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
    var seen = new Set();
    guide.slots.forEach(function (slot) {
      var key = slot.group || slot.id;
      if (seen.has(key)) return;
      seen.add(key);
      assignGroup(groupOf(slot, guide.slots), owned, index).forEach(function (item, slotId) {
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

  function diffMarkup(difficulty) {
    if (!difficulty || difficulty === "—") return esc(difficulty || "—");
    return String(difficulty)
      .split(/\s*→\s*/)
      .map(function (part) {
        var key = part.trim().toLowerCase().replace(/\s+/g, "-");
        if (key === "easy" || key === "medium" || key === "hard" || key === "very-hard") {
          return '<span class="diff"><i class="' + key + '"></i>' + esc(part.trim()) + "</span>";
        }
        return esc(part);
      })
      .join(" ");
  }

  function statsHtml(item, db, pickParts) {
    var list = PrebisStats.parts(lookupRecord(item, db));
    if (!list.length) return '<span class="muted">—</span>';
    var pickMap = {};
    (pickParts || []).forEach(function (part) { pickMap[part.key] = part.value; });
    return list
      .map(function (part) {
        var better = pickParts && part.key !== "ilvl" && part.value > (pickMap[part.key] || 0);
        return "<span" + (better ? ' class="up"' : "") + ">" + esc(part.text) + "</span>";
      })
      .join('<span class="sep"> · </span>');
  }

  function setTag(item, db) {
    var record = lookupRecord(item, db);
    if (!record || !record.set_name) return "";
    return '<span class="tag set">' + esc(record.set_name) + "</span>";
  }

  function setIndex(guide) {
    var map = new Map();
    (guide.sets || []).forEach(function (set) {
      if (!set.picks || !set.picks.length) return;
      (set.pieces || []).forEach(function (name) { map.set(norm(name), set); });
    });
    return map;
  }

  function fmtPct(value) {
    return Math.round(value * 100) + "%";
  }

  function setNote(item, ref, alt, base) {
    var refSet = scoring.sets.get(norm(ref.item));
    var altSet = scoring.sets.get(norm(item.item));
    return lossNote(item, ref, alt, base, refSet, altSet) + gainNote(alt, base, refSet, altSet);
  }

  function lossNote(item, ref, alt, base, refSet, altSet) {
    if (refSet && altSet !== refSet && (refSet.picks || []).map(norm).indexOf(norm(ref.item)) !== -1) {
      var have = refSet.picks.length;
      var lost = (refSet.bonuses || []).filter(function (bonus) { return bonus.count === have; });
      if (!lost.length) return "";
      var priced = 0;
      var unpriced = [];
      lost.forEach(function (bonus) {
        var value = PrebisScore.bonusValue(bonus.text, scoring.cfg);
        if (value == null) unpriced.push(bonus.text);
        else priced += value;
      });
      var title = "Swapping drops " + refSet.name + " from " + have + " to " + (have - 1) + " pieces and turns off the " + have + "-piece bonus: " + lost.map(function (b) { return b.text; }).join(" ");
      if (priced) {
        return '<span class="pct-set" title="' + esc(title + " Its value is taken off this figure.") + '">' + fmtPct((alt.value - priced) / base.value) + " after set loss</span>";
      }
      return '<span class="pct-set" title="' + esc(title + " It has no published rate and is not in the %.") + '">drops ' + have + "-pc</span>";
    }
    return "";
  }

  function gainNote(alt, base, refSet, altSet) {
    if (altSet && altSet !== refSet) {
      var picks = altSet.picks.length;
      var next = (altSet.bonuses || []).filter(function (bonus) { return bonus.count === picks + 1; });
      var gain = 0;
      next.forEach(function (bonus) { gain += PrebisScore.bonusValue(bonus.text, scoring.cfg) || 0; });
      if (gain) {
        return '<span class="pct-set" title="' + esc("Adds the " + (picks + 1) + "-piece " + altSet.name + " bonus.") + '">' + fmtPct((alt.value + gain) / base.value) + " with " + (picks + 1) + "-pc</span>";
      }
      var after = (altSet.bonuses || []).filter(function (bonus) { return bonus.count === picks + 2; });
      var share = 0;
      after.forEach(function (bonus) { share += PrebisScore.bonusValue(bonus.text, scoring.cfg) || 0; });
      if (share) {
        var text = after.map(function (b) { return b.text; }).join(" ");
        return '<span class="pct-set" title="' + esc("Needs a second extra " + altSet.name + " piece. Half of the " + (picks + 2) + "-piece bonus (" + text + ") is credited to this item.") + '">' + fmtPct((alt.value + share / 2) / base.value) + " at " + (picks + 2) + "-pc</span>";
      }
    }
    return "";
  }

  function pctBadge(item, ref, db) {
    if (!scoring.cfg || !ref || norm(item.item) === norm(ref.item)) return "";
    var base = PrebisScore.score(lookupRecord(ref, db), scoring.cfg);
    var alt = PrebisScore.score(lookupRecord(item, db), scoring.cfg);
    if (!base || !alt) {
      return '<span class="pcts"><span class="pct none" title="No % of BiS: stats are missing or an effect has no value in the model.">—</span></span>';
    }
    var ratio = alt.value / base.value;
    var estimate = alt.estimate || base.estimate;
    var title = "Score " + alt.value.toFixed(1) + " vs " + base.value.toFixed(1) + " for " + ref.item + (estimate ? ". Includes estimated effects." : ".");
    return (
      '<span class="pcts"><span class="pct' + (ratio >= 0.995 ? " hi" : "") + '" title="' + esc(title) + '">' +
      (estimate ? "≈" : "") + fmtPct(ratio) +
      "</span>" +
      setNote(item, ref, alt, base) +
      "</span>"
    );
  }

  function scoringNote(guide) {
    var s = guide.scoring;
    if (!s || !s.weights) return "";
    var w = s.weights;
    var src = s.source && s.source.url
      ? ' (<a href="' + esc(s.source.url) + '" target="_blank" rel="noopener noreferrer">' + esc(s.source.name) + "</a>)"
      : "";
    return (
      '<p class="note">% of BiS: score per point, healing 1, Spirit ' + esc(w.spirit) + ", Intellect " + esc(w.intellect) +
      ", mp5 " + esc(w.mp5) + ", 1% crit " + esc(w.crit_pct) + src + ". " + esc(s.note || "") + "</p>"
    );
  }

  function checkbox(item, owned) {
    var key = norm(item.item);
    return (
      '<label class="check"><input type="checkbox" data-item="' +
      esc(key) +
      '"' +
      (owned[key] ? " checked" : "") +
      ' aria-label="Obtained: ' +
      esc(item.item) +
      '"></label>'
    );
  }

  function rowHtml(item, owned, index, db, pickParts, isPick, ref) {
    var tag = isEquipped(item, index) ? '<span class="tag">equipped</span>' : "";
    return (
      '<div class="row' +
      (isPick ? " pick" : "") +
      '">' +
      '<div class="have">' +
      checkbox(item, owned) +
      "</div>" +
      '<div class="name">' +
      itemLink(item) +
      tag +
      setTag(item, db) +
      (isPick ? "" : pctBadge(item, ref, db)) +
      "</div>" +
      '<div class="where">' +
      esc(item.where) +
      "</div>" +
      '<div class="odds">' +
      esc(item.odds) +
      "</div>" +
      '<div class="difficulty">' +
      diffMarkup(item.difficulty) +
      "</div>" +
      '<div class="stats">' +
      statsHtml(item, db, isPick ? null : pickParts) +
      "</div></div>"
    );
  }

  function headerRow() {
    return (
      '<div class="row head" aria-hidden="true"><span></span><span>Item</span><span>Source</span>' +
      "<span>Odds</span><span>Difficulty</span><span>Stats</span></div>"
    );
  }

  function wearingText(entry, slot) {
    if (!entry || !entry.name) return "—";
    var linked = itemLink({ item: entry.name, item_id: entry.item_id });
    var onList = slot && slotItems(slot).some(function (item) {
      if (item.item_id != null && entry.item_id != null && Number(item.item_id) === Number(entry.item_id)) return true;
      return norm(item.item) === norm(entry.name);
    });
    return linked + (onList ? '<span class="tag">on list</span>' : "");
  }

  function specLabel(spec) {
    var trees = spec && Array.isArray(spec.trees) ? spec.trees : [];
    var points = trees.map(function (tree) { return tree.points == null ? "?" : tree.points; }).join("/");
    var primary = trees.slice().sort(function (a, b) { return (b.points || 0) - (a.points || 0); })[0];
    var name = primary && primary.name ? primary.name : "Spec";
    if (name === "Restoration") name = "Resto";
    return name + " " + points + " (" + (spec && spec.active ? "active" : "inactive") + ")";
  }

  function renderCharacter(character) {
    if (!character || !character.name) {
      return '<section class="block" id="character"><h2>Character</h2><p class="note">No character sync yet.</p></section>';
    }
    var specs = (character.specs || [])
      .map(function (spec) {
        return '<li class="' + (spec.active ? "spec-active" : "spec-inactive") + '">' + esc(specLabel(spec)) + "</li>";
      })
      .join("");
    var active = (character.specs || []).filter(function (spec) { return spec.active; })[0];
    var bits = [];
    if (character.level != null) bits.push("<li>Level " + esc(character.level) + "</li>");
    if (character.region) bits.push("<li>" + esc(character.region) + "</li>");
    if (character.ruleset) bits.push("<li>" + esc(character.ruleset) + "</li>");
    bits.push("<li>Last sync " + esc(character.synced_at ? formatSync(character.synced_at) : "not recorded") + "</li>");
    var armory = character.armory
      ? '<a href="' + esc(character.armory) + '" target="_blank" rel="noopener noreferrer">Armory</a>'
      : "";
    var compactBits = [];
    if (character.level != null) compactBits.push("Level " + esc(character.level));
    if (active) compactBits.push(esc(specLabel(active).replace(" (active)", "")));
    return (
      '<section class="block" id="character">' +
      '<div class="char-compact"><p class="char-line"><span class="char-name">' +
      esc(character.name) +
      "</span> <span class=\"muted\">" +
      compactBits.join(" · ") +
      "</span> " +
      armory +
      "</p></div>" +
      '<div class="char-full"><h2>' +
      esc(character.name) +
      "</h2><ul class=\"meta\">" +
      bits.join("") +
      "</ul>" +
      (specs ? '<ul class="specs">' + specs + "</ul>" : "") +
      '<p class="note">' +
      armory +
      (armory ? " · " : "") +
      "Blizzard updates equipped gear on logout, so a sync can lag the current session.</p></div></section>"
    );
  }

  function fold(id, title, inner, extraClass) {
    return (
      '<details class="block fold-block' + (extraClass ? " " + extraClass : "") + '" id="' + esc(id) + '"><summary><h2>' +
      title +
      "</h2></summary>" +
      inner +
      "</details>"
    );
  }

  function scoredAlts(slot, ref, groupPicks, db) {
    var base = scoring.cfg ? PrebisScore.score(lookupRecord(ref, db), scoring.cfg) : null;
    return slotItems(slot)
      .filter(function (item) { return !groupPicks.has(norm(item.item)); })
      .map(function (item) {
        var s = scoring.cfg ? PrebisScore.score(lookupRecord(item, db), scoring.cfg) : null;
        return { item: item, ratio: base && s ? s.value / base.value : null, estimate: !!(base && s && (s.estimate || base.estimate)) };
      })
      .sort(function (a, b) { return (b.ratio == null ? -1 : b.ratio) - (a.ratio == null ? -1 : a.ratio); });
  }

  function renderGlance(guide, assignment, catalog, db) {
    var bySlot = new Map();
    guide.slots.forEach(function (slot) { bySlot.set(slot.id, slot); });
    var groupRank = {};
    var rows = guide.at_a_glance
      .map(function (row) {
        var slot = bySlot.get(row.slot_id);
        var on = assignment.has(row.slot_id);
        var pickHtml;
        if (row.pick_parts && row.pick_parts.length) {
          pickHtml = row.pick_parts.map(function (name) { return itemLink(catalog.get(norm(name)) || { item: name }); }).join(" → ");
        } else {
          pickHtml = itemLink(catalog.get(norm(row.pick)) || { item: row.pick });
        }
        var altHtml = '<span class="muted">—</span>';
        if (slot) {
          var members = groupOf(slot, guide.slots);
          var tableSlot = members.filter(function (m) { return m.table; })[0] || members[0];
          var groupPicks = new Set(members.map(function (m) { return norm(m.pick.item); }));
          var key = slot.group || slot.id;
          var rank = groupRank[key] || 0;
          groupRank[key] = rank + 1;
          (row.pick_parts || []).forEach(function (name) { groupPicks.add(norm(name)); });
          var alts = scoredAlts(slot, tableSlot.pick, groupPicks, db);
          var best = alts[rank];
          if (best) {
            var badge = best.ratio == null
              ? '<span class="pct none">—</span>'
              : '<span class="pct' + (best.ratio >= 0.995 ? " hi" : "") + '">' + (best.estimate ? "≈" : "") + fmtPct(best.ratio) + "</span>";
            altHtml = '<span class="galt-label">Best alternative: </span>' + itemLink(best.item) + badge;
          }
        }
        var section = slot ? slot.section : row.slot_id;
        return (
          '<div class="grow"><span class="state' + (on ? " on" : "") + '">' + (on ? "Filled" : "Open") + "</span>" +
          '<a class="gslot" href="#slot-' + esc(section) + '">' + esc(row.slot) + "</a>" +
          '<span class="gpick">' + pickHtml + "</span>" +
          '<span class="gwhere" title="' + esc(row.where + " · " + row.odds) + '">' + esc(row.where) + ' <span class="muted">· ' + esc(row.odds) + "</span></span>" +
          '<span class="gdiff">' + diffMarkup(row.difficulty) + "</span>" +
          '<span class="galt">' + altHtml + "</span></div>"
        );
      })
      .join("");
    return (
      '<section class="block" id="glance"><h2>At a glance</h2>' +
      '<div class="glance"><div class="grow ghead" aria-hidden="true"><span></span><span>Slot</span><span>Pick</span><span>Source</span><span>Difficulty</span><span>Best alternative</span></div>' +
      rows +
      "</div></section>"
    );
  }

  function renderAbout(guide) {
    var legend = (guide.difficulty_legend.levels || [])
      .map(function (level) {
        var key = String(level.key || "").replace(/_/g, "-");
        return "<li><span class=\"diff\"><i class=\"" + esc(key) + "\"></i>" + esc(level.label) + "</span> " + esc(level.description) + "</li>";
      })
      .join("");
    return fold(
      "about",
      "How to read this list",
      '<p class="note">' + esc(guide.meta.summary) + "</p>" +
        '<p class="note">' + esc(guide.slots_intro) + "</p>" +
        '<p class="note">A slot is filled when the pick or an alternative is checked or equipped. Rings and trinkets need two different items. A higher stat on an alternative is marked in green.</p>' +
        scoringNote(guide) +
        '<p class="note">' + esc(guide.difficulty_legend.intro) + '</p><ul class="legend">' + legend + "</ul>" +
        '<p class="note">' + esc(guide.reals_note) + "</p>"
    );
  }

  function itemsMatch(item, entry) {
    if (!item || !entry) return false;
    if (item.item_id != null && entry.item_id != null && Number(item.item_id) === Number(entry.item_id)) return true;
    return norm(item.item || item.name) === norm(entry.name || entry.item);
  }

  function altCountLabel(count) {
    return count + " alternative" + (count === 1 ? "" : "s");
  }

  function stackHtml(item, owned, index, db, pickParts, ref) {
    var equipped = isEquipped(item, index);
    return (
      '<div class="stack">' +
      '<div class="stack-top"><div class="stack-name">' +
      itemLink(item) +
      (equipped ? '<span class="tag">Equipped</span>' : "") +
      setTag(item, db) +
      pctBadge(item, ref, db) +
      '</div><div class="stack-check">' +
      checkbox(item, owned) +
      "</div></div>" +
      '<p class="where">' +
      esc(item.where) +
      '</p><p class="odds-line"><span class="odds">' +
      esc(item.odds) +
      "</span>" +
      diffMarkup(item.difficulty) +
      '</p><p class="stats">' +
      statsHtml(item, db, pickParts) +
      "</p></div>"
    );
  }

  function slotCard(slot, owned, index, wearing, db, ref) {
    var items = slotItems(slot);
    var pick = items[0];
    var pickParts = PrebisStats.parts(lookupRecord(pick, db));
    var worn = wearing.get(slot.id);
    var wornHtml = worn && worn.name && !itemsMatch(pick, worn)
      ? '<p class="worn">Worn: ' + itemLink({ item: worn.name, item_id: worn.item_id }) + "</p>"
      : "";
    var alts = items.slice(1).map(function (item) {
      return stackHtml(item, owned, index, db, pickParts, ref);
    }).join("");
    var pickEquipped = isEquipped(pick, index);
    return (
      '<article class="card">' +
      '<div class="card-head"><h3>' +
      esc(slot.name) +
      '</h3><div class="card-status">' +
      (pickEquipped ? '<span class="tag">Equipped</span>' : "") +
      checkbox(pick, owned) +
      "</div></div>" +
      '<p class="pick-name">' +
      itemLink(pick) +
      setTag(pick, db) +
      pctBadge(pick, ref, db) +
      "</p>" +
      '<p class="where">' +
      esc(pick.where) +
      '</p><p class="odds-line"><span class="odds">' +
      esc(pick.odds) +
      "</span>" +
      diffMarkup(pick.difficulty) +
      '</p><p class="stats">' +
      statsHtml(pick, db, null) +
      "</p>" +
      wornHtml +
      (alts
        ? '<details class="alts"><summary>' +
          altCountLabel(items.length - 1) +
          '</summary><div class="alt-body">' +
          alts +
          "</div></details>"
        : "") +
      "</article>"
    );
  }

  function renderSlots(guide, owned, index, wearing, db, assignment) {
    return sections(guide.slots)
      .map(function (section) {
        var got = section.slots.filter(function (slot) { return assignment.has(slot.id); }).length;
        var slot = section.tableSlot || section.slots[0];
        var items = slotItems(slot);
        var pickParts = PrebisStats.parts(lookupRecord(items[0], db));
        var alts = items.slice(1).map(function (item) {
          return rowHtml(item, owned, index, db, pickParts, false, items[0]);
        }).join("");
        var worn = section.slots
          .map(function (entrySlot) {
            var label = section.slots.length > 1 ? esc(entrySlot.name) + ": " : "";
            return "<p class=\"note\">Wearing " + label + wearingText(wearing.get(entrySlot.id), entrySlot) + "</p>";
          })
          .join("");
        var state = got === section.slots.length ? "Filled" : got > 0 ? got + "/" + section.slots.length : "Open";
        var stateClass = got === section.slots.length ? " on" : "";
        var cards = section.slots.map(function (entrySlot) {
          return slotCard(entrySlot, owned, index, wearing, db, items[0]);
        }).join("");
        var picks = section.slots.map(function (entrySlot) { return esc(entrySlot.pick.item); }).join(" + ");
        return (
          '<details class="slot-group" id="slot-' +
          esc(section.id) +
          '"><summary class="slot-sum"><span class="ss-name">' +
          esc(section.title) +
          '</span><span class="ss-pick">' +
          picks +
          '</span><span class="state' +
          stateClass +
          '">' +
          state +
          "</span></summary>" +
          '<section class="slot desk">' +
          (section.blurb ? '<p class="note">' + esc(section.blurb) + "</p>" : "") +
          worn +
          headerRow() +
          rowHtml(items[0], owned, index, db, null, true) +
          (alts
            ? '<details class="alts"><summary>' +
              altCountLabel(items.length - 1) +
              '</summary><div class="alt-body">' +
              alts +
              "</div></details>"
            : "") +
          '</section><div class="cards">' +
          cards +
          "</div></details>"
        );
      })
      .join("");
  }

  function renderSets(guide, owned, index, catalog) {
    var sets = Array.isArray(guide.sets) ? guide.sets : [];
    if (!sets.length) return "";
    var body = sets
      .map(function (set) {
        var picks = new Set((set.picks || []).map(norm));
        var have = 0;
        var pieces = (set.pieces || [])
          .map(function (name) {
            var item = catalog.get(norm(name)) || { item: name };
            var got = isObtained(item, owned, index);
            if (got && picks.has(norm(name))) have += 1;
            var label = catalog.has(norm(name)) ? itemLink(item) : esc(name);
            return (
              "<li" + (picks.has(norm(name)) ? ' class="set-pick"' : "") + ">" +
              label +
              (picks.has(norm(name)) ? '<span class="tag">pick</span>' : "") +
              (got ? '<span class="tag">have</span>' : "") +
              "</li>"
            );
          })
          .join("");
        var worn = picks.size;
        var bonuses = (set.bonuses || [])
          .map(function (bonus) {
            var on = worn >= bonus.count;
            return "<li" + (on ? ' class="on"' : "") + "><span class=\"set-count\">(" + esc(bonus.count) + ")</span> " + esc(bonus.text) + "</li>";
          })
          .join("");
        var links = (set.sources || [])
          .map(function (url, i) {
            return '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">source ' + (i + 1) + "</a>";
          })
          .join(" · ");
        var status = worn
          ? "Picks wear " + worn + " of " + (set.pieces || []).length + ". " + have + " of " + worn + " obtained."
          : "No picks from this set.";
        return (
          '<div class="set"><h3>' +
          esc(set.name) +
          ' <span class="muted">' +
          esc(set.kind || "") +
          "</span></h3><p class=\"note\">" +
          esc(status) +
          '</p><ul class="set-bonuses">' +
          bonuses +
          '</ul><ul class="set-pieces">' +
          pieces +
          '</ul><p class="note">' +
          esc(set.decision) +
          "</p>" +
          (links ? '<p class="note">' + links + "</p>" : "") +
          "</div>"
        );
      })
      .join("");
    return fold("sets", "Set bonuses", (guide.sets_intro ? '<p class="note">' + esc(guide.sets_intro) + "</p>" : "") + body);
  }

  function renderEnchants(enchants) {
    var rows = enchants.rows
      .map(function (row) {
        return (
          "<tr><td data-label=\"Slot\">" +
          esc(row.slot) +
          "</td><td data-label=\"Enchant\">" +
          esc(row.enchant) +
          "</td><td data-label=\"Also fine\">" +
          esc(row.also_fine) +
          "</td></tr>"
        );
      })
      .join("");
    return fold(
      "enchants",
      "Enchants",
      '<p class="note">' + esc(enchants.intro) +
        '</p><table class="enchants"><thead><tr><th>Slot</th><th>Enchant</th><th>Also fine</th></tr></thead><tbody>' +
        rows +
        "</tbody></table>"
    );
  }

  function applyWide() {
    document.body.classList.toggle("wide", WIDE.matches);
    if (WIDE.matches) {
      document.querySelectorAll(".desk details.alts").forEach(function (node) { node.open = true; });
    }
  }

  function openFromHash() {
    var id = decodeURIComponent(location.hash.slice(1));
    var node = id ? document.getElementById(id) : null;
    if (node && node.tagName === "DETAILS") {
      node.open = true;
      node.scrollIntoView();
    }
  }

  function render(guide, character, itemDb, owned) {
    var index = equippedIndex(character);
    var wearing = wearingBySlot(character);
    var catalog = buildCatalog(guide);
    var db = indexItems(itemDb);
    scoring = { cfg: typeof PrebisScore === "undefined" ? null : PrebisScore.config(guide), sets: setIndex(guide) };
    var assignment = assignmentFor(guide, owned, index);
    var filled = assignment.size;
    var total = guide.slots.length;
    var pct = total ? Math.round((filled / total) * 100) : 0;
    document.title = guide.meta.title;
    var scrollY = window.scrollY;

    var plan = (guide.farming_plan.steps || []).map(function (step) { return "<li>" + esc(step) + "</li>"; }).join("");
    var notes = (guide.notes || []).map(function (note) { return "<li>" + esc(note) + "</li>"; }).join("");
    var sources = (guide.sources || [])
      .map(function (source) {
        var updated = source.updated ? ' <span class="muted">(' + esc(source.updated) + ")</span>" : "";
        return '<li><a href="' + esc(source.url) + '" target="_blank" rel="noopener noreferrer">' + esc(source.name) + "</a>" + updated + "</li>";
      })
      .join("");
    var changes = (guide.changelog || [])
      .map(function (entry) {
        var items = (entry.changes || []).map(function (change) { return "<li>" + esc(change) + "</li>"; }).join("");
        return "<details><summary>" + esc(entry.title) + " <span class=\"muted\">" + esc(formatDate(entry.date)) + "</span></summary><ul>" + items + "</ul></details>";
      })
      .join("");

    var openIds = [];
    app.querySelectorAll("details[id]").forEach(function (node) { if (node.open) openIds.push(node.id); });
    var firstRender = !app.querySelector("details[id]");

    var navLinks = [["glance", "Glance"], ["slots", "Slots"], ["sets", "Sets"], ["plan", "Plan"], ["enchants", "Enchants"], ["notes", "Notes"], ["sources", "Sources"], ["changelog", "Changes"]]
      .map(function (link) { return '<a href="#' + link[0] + '">' + link[1] + "</a>"; })
      .join('<span class="dot"> · </span>');

    app.className = "";
    app.innerHTML =
      '<header class="top"><div class="top-line"><h1>' +
      esc(guide.meta.title) +
      '</h1><span class="count">' +
      filled +
      "/" +
      total +
      '</span></div><div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="' +
      total +
      '" aria-valuenow="' +
      filled +
      '" aria-label="Slots filled"><span style="width:' +
      pct +
      '%"></span></div></header>' +
      '<div class="wrap"><p class="nav">' + navLinks + "</p>" +
      '<ul class="meta intro-meta"><li>Updated ' +
      esc(formatDate(guide.meta.updated)) +
      "</li><li>Raids open " +
      esc(formatDate(guide.meta.raid_open)) +
      "</li></ul>" +
      renderCharacter(character) +
      renderGlance(guide, assignment, catalog, db) +
      renderAbout(guide) +
      '<div id="slots">' +
      '<div class="slot-tools"><h2>Slots</h2><span class="tools"><button type="button" class="linkish" id="toggle-slots">Open all</button><button type="button" class="linkish" id="clear-checks">Clear checkmarks</button></span></div>' +
      renderSlots(guide, owned, index, wearing, db, assignment) +
      "</div>" +
      fold("plan", "Farming plan", '<p class="note">' + esc(guide.farming_plan.intro) + "</p><ol>" + plan + "</ol>") +
      renderSets(guide, owned, index, catalog) +
      renderEnchants(guide.enchants) +
      fold("notes", "Horde notes", '<ul class="plain">' + notes + "</ul>") +
      fold("sources", "Sources", '<p class="note">' + esc(guide.sources_intro) + '</p><ul class="plain">' + sources + "</ul>") +
      fold("changelog", "Changes", changes, "changelog") +
      '<p class="foot">Checkmarks stay in this browser. Item stats come from data/items.json.</p></div>';

    openIds.forEach(function (id) {
      var node = document.getElementById(id);
      if (node) node.open = true;
    });
    if (firstRender) openFromHash();

    app.querySelectorAll('input[type="checkbox"][data-item]').forEach(function (input) {
      input.addEventListener("change", function () {
        owned[input.getAttribute("data-item")] = input.checked;
        saveOwned(owned);
        render(guide, character, itemDb, owned);
      });
    });
    app.querySelectorAll('a[href^="#"]').forEach(function (link) {
      link.addEventListener("click", function () {
        var node = document.getElementById(link.getAttribute("href").slice(1));
        if (node && node.tagName === "DETAILS") node.open = true;
      });
    });
    var toggle = document.getElementById("toggle-slots");
    if (toggle) {
      var slotFolds = app.querySelectorAll("details.slot-group");
      var syncLabel = function () {
        var allOpen = Array.prototype.every.call(slotFolds, function (node) { return node.open; });
        toggle.textContent = allOpen ? "Close all" : "Open all";
      };
      slotFolds.forEach(function (node) { node.addEventListener("toggle", syncLabel); });
      syncLabel();
      toggle.addEventListener("click", function () {
        var open = toggle.textContent === "Open all";
        slotFolds.forEach(function (node) { node.open = open; });
        syncLabel();
      });
    }
    var clear = document.getElementById("clear-checks");
    if (clear) {
      clear.addEventListener("click", function () {
        Object.keys(owned).forEach(function (key) { delete owned[key]; });
        saveOwned(owned);
        render(guide, character, itemDb, owned);
      });
    }
    applyWide();
    if (scrollY) window.scrollTo(0, scrollY);
  }

  function fetchJson(path) {
    return fetch(path + "?t=" + Date.now(), { cache: "no-store" });
  }

  WIDE.addEventListener("change", applyWide);
  window.addEventListener("hashchange", openFromHash);

  Promise.all([
    fetchJson("data/prebis.json").then(function (response) {
      if (!response.ok) throw new Error("Could not load data/prebis.json");
      return response.json();
    }),
    fetchJson("data/character.json").then(function (response) {
      return response.ok ? response.json() : null;
    }).catch(function () { return null; }),
    fetchJson("data/items.json").then(function (response) {
      return response.ok ? response.json() : {};
    }).catch(function () { return {}; })
  ]).then(function (results) {
    render(results[0], results[1], results[2], loadOwned());
  }).catch(function (err) {
    app.className = "error";
    app.textContent = err && err.message ? err.message : "The list failed to load.";
  });
})();
