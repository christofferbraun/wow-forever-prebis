(function () {
  "use strict";

  var STORAGE_KEY = "wow-forever-prebis:have";
  var RAID_STORAGE_KEY = "wow-forever-prebis:raid-have";
  var BALANCE_STORAGE_KEY = "wow-forever-prebis:balance-have";
  var hasDocument = typeof document !== "undefined";
  var app = hasDocument ? document.getElementById("app") : null;
  var WIDE = hasDocument && typeof window.matchMedia === "function"
    ? window.matchMedia("(min-width: 900px)")
    : { matches: false, addEventListener: function () {} };
  var scoring = { cfg: null, sets: new Map() };
  var glanceView = { sort: "slot", dir: "asc", location: "" };
  var glanceFocus = "";
  var page = { guide: null, character: null, items: null, owned: null, raidGuide: null, raidItems: null, balanceGuide: null, balanceItems: null };
  var renderedView = "";
  var viewToken = 0;
  var menuOpen = false;
  var headerSyncBound = false;
  var NAV_WIDE = hasDocument && typeof window.matchMedia === "function"
    ? window.matchMedia("(min-width: 1100px)")
    : { matches: false, addEventListener: function () {} };
  var PREBIS_NAV = [
    ["glance", "At a glance"],
    ["character", "Character"],
    ["about", "How to read"],
    ["slots", "Slots"],
    ["sets", "Sets"],
    ["plan", "Plan"],
    ["enchants", "Enchants"],
    ["notes", "Notes"],
    ["sources", "Sources"],
    ["changelog", "Changes"]
  ];
  var RAID_NAV = [
    ["raid-slots", "Slots"],
    ["raid-sets", "Sets"],
    ["raid-changes", "Changes"]
  ];
  var BALANCE_NAV = [
    ["balance-slots", "Slots"],
    ["balance-enchants", "Enchants"],
    ["balance-notes", "Notes"]
  ];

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

  function loadOwned(storageKey) {
    try {
      var raw = localStorage.getItem(storageKey || STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (err) {
      return {};
    }
  }

  function saveOwned(owned, storageKey) {
    var compact = {};
    Object.keys(owned).forEach(function (key) {
      if (owned[key]) compact[key] = true;
    });
    localStorage.setItem(storageKey || STORAGE_KEY, JSON.stringify(compact));
  }

  // A scored enchant, or an optional recipe that can actually be applied.
  // The cloak's Greater Resistance filler counts. Shoulders do not: that row
  // has no option and no materials. Rings, trinkets, the waist, and the relic
  // are absent from the enchant list.
  function slotCanBeEnchanted(row) {
    if (!row || !row.slot_id) return false;
    var options = row.options || [];
    var i;
    for (i = 0; i < options.length; i += 1) {
      if (options[i] && options[i].enchant) return true;
    }
    return !!(row.optional && (row.mats || []).length);
  }

  function enchantableSlotIds(guide) {
    var ids = [];
    var rows = (guide && guide.enchants && guide.enchants.rows) || [];
    rows.forEach(function (row) {
      if (slotCanBeEnchanted(row)) ids.push(row.slot_id);
    });
    return ids;
  }

  function enchantName(enchant) {
    if (!enchant || typeof enchant !== "object") return "";
    if (enchant.name) return String(enchant.name);
    var display = String(enchant.display || "").replace(/^Enchanted:\s*/i, "");
    if (display) return display;
    if (enchant.id != null) return "Enchant " + enchant.id;
    return "";
  }

  function glanceEnchantHtml(guide, slotId, slotLabel, worn, tracked) {
    var allowed = false;
    enchantableSlotIds(guide).forEach(function (id) {
      if (id === slotId) allowed = true;
    });
    if (!allowed || !tracked) return "";
    var enchant = worn && worn.enchant;
    var name = enchantName(enchant);
    if (!name) {
      return '<span class="gench">' +
        '<span class="gench-label">Enchanted</span>' +
        '<span class="gench-value">No</span></span>';
    }
    var title = enchant && enchant.display && enchant.display !== name ? String(enchant.display) : "";
    return '<span class="gench">' +
      '<span class="gench-label">Enchanted</span>' +
      '<span class="gench-value on"' + (title ? ' title="' + esc(title) + '"' : "") + ">" +
      esc(name) + "</span></span>";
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
    if (item && item.item_id != null) return "https://www.wowhead.com/forever/item=" + encodeURIComponent(item.item_id);
    return "https://www.wowhead.com/forever/search?q=" + encodeURIComponent(item.item || item.name || "");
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

  // Open: nothing obtained. Filled: an alternative is checked or equipped.
  // Pre-BiS: that slot's pick is checked or equipped. Rank order is Open < Filled < Pre-BiS.
  function fillStatus(slot, assignment) {
    var got = assignment && slot ? assignment.get(slot.id) : null;
    if (!got) return { rank: "open", word: "Open" };
    if (norm(got.item) === norm(slot.pick && slot.pick.item)) return { rank: "prebis", word: "Pre-BiS" };
    return { rank: "filled", word: "Filled" };
  }

  function statusRank(rank) {
    if (rank === "prebis") return 2;
    if (rank === "filled") return 1;
    return 0;
  }

  // A shared rings or trinkets summary is Pre-BiS only when every slot is the pick.
  // The count (1/2) appears only when coverage is partial, next to the status of what is covered.
  function sectionStatus(section, assignment) {
    var fills = section.slots.map(function (slot) { return fillStatus(slot, assignment); });
    var total = fills.length;
    var covered = 0;
    var prebis = 0;
    fills.forEach(function (fill) {
      if (fill.rank !== "open") covered += 1;
      if (fill.rank === "prebis") prebis += 1;
    });
    var rank = "open";
    var word = "Open";
    if (covered === 0) {
      rank = "open";
      word = "Open";
    } else if (prebis === total) {
      rank = "prebis";
      word = "Pre-BiS";
    } else if (covered < total && prebis === covered) {
      rank = "prebis";
      word = "Pre-BiS";
    } else {
      rank = "filled";
      word = "Filled";
    }
    var count = total > 1 && covered > 0 && covered < total ? covered + "/" + total : "";
    var title = total > 1
      ? section.slots.map(function (slot, i) { return slot.name + ": " + fills[i].word; }).join(". ")
      : "";
    return { rank: rank, word: word, count: count, title: title, fills: fills };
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

  function dungeonName(text) {
    var lower = String(text || "").toLowerCase();
    // The Living Crown line names Warpwood Treant in Dire Maul; that mob is the east wing.
    if (/warpwood treant/.test(lower)) return "Dire Maul East";
    if (/dire maul east/.test(lower)) return "Dire Maul East";
    if (/dire maul west/.test(lower)) return "Dire Maul West";
    if (/dire maul north/.test(lower)) return "Dire Maul North";
    if (/lower blackrock spire/.test(lower)) return "Lower Blackrock Spire";
    if (/upper blackrock spire/.test(lower)) return "Upper Blackrock Spire";
    if (/blackrock depths/.test(lower)) return "Blackrock Depths";
    if (/stratholme\s*\(\s*undead\s*\)/.test(lower) || /stratholme undead/.test(lower)) return "Stratholme Undead";
    // Undead is always marked. An unmarked Stratholme line is the live side.
    if (/stratholme/.test(lower)) return "Stratholme Live";
    if (/scholomance/.test(lower)) return "Scholomance";
    if (/sunken temple/.test(lower)) return "Sunken Temple";
    if (/maraudon/.test(lower)) return "Maraudon";
    if (/blackmaw hold/.test(lower)) return "Blackmaw Hold";
    if (/drowned city/.test(lower)) return "The Drowned City";
    if (/western plaguelands/.test(lower)) return "Western Plaguelands";
    if (/dire maul\b/.test(lower)) return "Dire Maul";
    return "";
  }

  function itemLocation(where, odds) {
    var text = String(where || "");
    var lower = text.toLowerCase();
    var oddsText = String(odds || "").trim();
    if (/tier\s*0\.5/.test(lower)) return "Tier 0.5 quest";
    if (/darkmoon faire/.test(lower)) return "Darkmoon Faire";
    if (/auction house/.test(lower) || /world drop/.test(lower)) return "Auction House";
    if (/pix xizzix/.test(lower) || /\breals?\b/.test(lower) || /\breals?\b/i.test(oddsText)) return "Reals vendor";
    if (/^\s*(druid\s+)?quest\b/i.test(text) || /^quest$/i.test(oddsText)) return "Quest";
    if (/^rep$/i.test(oddsText) || /\brep\b/i.test(text)) return "Reputation";
    var dungeon = dungeonName(text);
    var pattern = /\bpattern\b/.test(lower);
    var crafted = /leatherworking|tailoring|enchanting|blacksmithing|alchemy/.test(lower) || /^craft$/i.test(oddsText);
    if (pattern && dungeon) return dungeon + " (pattern)";
    if (dungeon) return dungeon;
    if (crafted || pattern) return "Crafted";
    return "Other";
  }

  function difficultyRank(value) {
    var text = String(value || "").toLowerCase();
    var rank = 0;
    if (text.indexOf("very hard") !== -1) rank = Math.max(rank, 4);
    if (/\bhard\b/.test(text)) rank = Math.max(rank, 3);
    if (text.indexOf("medium") !== -1) rank = Math.max(rank, 2);
    if (text.indexOf("easy") !== -1) rank = Math.max(rank, 1);
    return rank;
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

  function bonusSum(bonuses, ctx) {
    var cfg = (ctx || scoring).cfg;
    var out = { value: 0, estimate: false, unpriced: [] };
    bonuses.forEach(function (bonus) {
      var priced = PrebisScore.bonusValue(bonus.text, cfg);
      if (priced) {
        out.value += priced.value;
        out.estimate = out.estimate || priced.estimate;
      } else {
        out.unpriced.push(bonus);
      }
    });
    return out;
  }

  function isSetPick(set, item) {
    return !!set && (set.picks || []).map(norm).indexOf(norm(item.item)) !== -1;
  }

  // Score of an item against a reference pick, after the set bonuses a swap would turn off or on.
  // ctx, when passed, is a separate {cfg, sets} so another list cannot change the pre-raid scores.
  function compare(item, ref, db, ctx) {
    var active = ctx || scoring;
    var base = PrebisScore.score(lookupRecord(ref, db), active.cfg);
    var alt = PrebisScore.score(lookupRecord(item, db), active.cfg);
    if (!base || !alt) return null;
    var refSet = active.sets.get(norm(ref.item));
    var altSet = active.sets.get(norm(item.item));
    var adjust = 0;
    var estimate = alt.estimate || base.estimate;
    var notes = [];
    if (altSet !== refSet && isSetPick(refSet, ref)) {
      var have = refSet.picks.length;
      var lost = bonusSum((refSet.bonuses || []).filter(function (bonus) { return bonus.count === have; }), active);
      if (lost.value) {
        adjust -= lost.value;
        estimate = estimate || lost.estimate;
        notes.push({ text: "−" + have + "-pc", title: "Includes losing the " + refSet.name + " " + have + "-piece bonus (" + refSet.bonuses.filter(function (b) { return b.count === have; }).map(function (b) { return b.text; }).join(" ") + ")." });
      }
      if (lost.unpriced.length) {
        notes.push({ text: "drops " + have + "-pc", title: "Turns off the " + refSet.name + " " + have + "-piece bonus, which has no value in the model: " + lost.unpriced.map(function (b) { return b.text; }).join(" ") });
      }
    }
    if (altSet && altSet !== refSet && !isSetPick(altSet, item)) {
      var worn = (altSet.picks || []).length;
      var gain = bonusSum((altSet.bonuses || []).filter(function (bonus) { return bonus.count === worn + 1; }), active);
      if (gain.value) {
        adjust += gain.value;
        estimate = estimate || gain.estimate;
        notes.push({ text: "+" + (worn + 1) + "-pc", title: "Includes the " + altSet.name + " " + (worn + 1) + "-piece bonus." });
      }
    }
    return {
      ratio: (alt.value + adjust) / base.value,
      estimate: estimate,
      notes: notes,
      title: "Score " + alt.value.toFixed(1) + (adjust ? (adjust > 0 ? " + " : " − ") + Math.abs(adjust).toFixed(1) + " set" : "") + " vs " + base.value.toFixed(1) + " for " + ref.item + (estimate ? ". Includes estimates." : ".")
    };
  }

  function pctHtml(result) {
    if (!result) return '<span class="pct none" title="Use effect not priced">??%</span>';
    return (
      '<span class="pct' + (result.ratio >= 0.995 ? " hi" : "") + '" title="' + esc(result.title) + '">' +
      (result.estimate ? "≈" : "") + fmtPct(result.ratio) +
      "</span>" +
      result.notes.map(function (note) { return '<span class="pct-set" title="' + esc(note.title) + '">' + esc(note.text) + "</span>"; }).join("")
    );
  }

  function pctBadge(item, ref, db) {
    if (!scoring.cfg || !ref || norm(item.item) === norm(ref.item)) return "";
    return '<span class="pcts">' + pctHtml(compare(item, ref, db)) + "</span>";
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
      return '<section class="block" id="character"' + paneAttrs("character") + '><h2>Character</h2><p class="note">No character sync yet.</p></section>';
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
      '<section class="block" id="character"' + paneAttrs("character") + ">" +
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
      '<details class="block fold-block' + (extraClass ? " " + extraClass : "") + '" id="' + esc(id) + '"' + paneAttrs(id) + '><summary><h2>' +
      title +
      "</h2></summary>" +
      inner +
      "</details>"
    );
  }

  function scoredAlts(slot, ref, groupPicks, db) {
    return slotItems(slot)
      .filter(function (item) { return !groupPicks.has(norm(item.item)); })
      .map(function (item) { return { item: item, result: scoring.cfg ? compare(item, ref, db) : null }; })
      .sort(function (a, b) { return (b.result ? b.result.ratio : -1) - (a.result ? a.result.ratio : -1); });
  }

  function glanceLocation(row, slot) {
    if (slot && slot.pick && (!row.pick_parts || row.pick_parts.length < 2) && norm(slot.pick.item) === norm(row.pick)) {
      return itemLocation(slot.pick.where, slot.pick.odds);
    }
    return itemLocation(row.where, row.odds);
  }

  function sortAria(key) {
    if (glanceView.sort !== key) return "none";
    return glanceView.dir === "desc" ? "descending" : "ascending";
  }

  function renderGlance(guide, assignment, catalog, db, lead, wearing) {
    var bySlot = new Map();
    guide.slots.forEach(function (slot) { bySlot.set(slot.id, slot); });
    var groupRank = {};
    var models = guide.at_a_glance.map(function (row, index) {
      var slot = bySlot.get(row.slot_id);
      var status = slot ? fillStatus(slot, assignment) : { rank: "open", word: "Open" };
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
          var badge = pctHtml(best.result);
          altHtml = '<span class="galt-label">Best alternative: </span>' + itemLink(best.item) + badge;
        }
      }
      return {
        index: index,
        row: row,
        slot: slot,
        status: status,
        location: glanceLocation(row, slot),
        pickHtml: pickHtml,
        altHtml: altHtml,
        hold: slot ? glanceHold(slot, guide, assignment, wearing, db) : null,
        section: slot ? slot.section : row.slot_id
      };
    });

    var seenLoc = {};
    var locations = [];
    models.forEach(function (model) {
      if (seenLoc[model.location]) return;
      seenLoc[model.location] = true;
      locations.push(model.location);
    });
    locations.sort(function (a, b) { return a.localeCompare(b); });
    if (glanceView.location && !seenLoc[glanceView.location]) glanceView.location = "";

    var dir = glanceView.dir === "desc" ? -1 : 1;
    var shown = models.filter(function (model) {
      return !glanceView.location || model.location === glanceView.location;
    });
    shown.sort(function (a, b) {
      var cmp = 0;
      if (glanceView.sort === "location") cmp = a.location.localeCompare(b.location);
      else if (glanceView.sort === "difficulty") cmp = difficultyRank(a.row.difficulty) - difficultyRank(b.row.difficulty);
      else if (glanceView.sort === "status") cmp = statusRank(a.status.rank) - statusRank(b.status.rank);
      else cmp = a.index - b.index;
      if (cmp === 0) cmp = a.index - b.index;
      return cmp * dir;
    });

    var enchantTracked = false;
    if (wearing) {
      wearing.forEach(function (entry) {
        if (entry && Object.prototype.hasOwnProperty.call(entry, "enchant")) enchantTracked = true;
      });
    }
    var options = '<option value="">All</option>' + locations.map(function (loc) {
      return '<option value="' + esc(loc) + '"' + (loc === glanceView.location ? " selected" : "") + ">" + esc(loc) + "</option>";
    }).join("");
    var rows = shown.map(function (model) {
      var row = model.row;
      var source = row.where + " · " + row.odds;
      var stateClass = model.status.rank === "prebis" ? " prebis" : model.status.rank === "filled" ? " on" : "";
      var worn = wearing && wearing.get(row.slot_id);
      var enchHtml = glanceEnchantHtml(guide, row.slot_id, row.slot, worn, enchantTracked);
      return (
        '<div class="grow" data-slot="' + esc(row.slot) + '" data-location="' + esc(model.location) + '" data-status="' + esc(model.status.word) + '" data-difficulty="' + esc(row.difficulty) + '">' +
        '<span class="gstate"><span class="state' + stateClass + '">' + esc(model.status.word) + "</span>" +
        holdMarkup(model.hold) + "</span>" +
        enchHtml +
        '<a class="gslot" href="#slot-' + esc(model.section) + '">' + esc(row.slot) + "</a>" +
        '<span class="gpick">' + model.pickHtml + "</span>" +
        '<span class="gloc"><span class="gloc-label">Location </span>' + esc(model.location) + "</span>" +
        '<span class="gwhere" title="' + esc(source) + '">' + esc(row.where) + ' <span class="muted">· ' + esc(row.odds) + "</span></span>" +
        '<span class="gdiff">' + diffMarkup(row.difficulty) + "</span>" +
        '<span class="galt">' + model.altHtml + "</span></div>"
      );
    }).join("");
    var empty = shown.length ? "" : '<p class="note glance-empty">No pieces in this location.</p>';
    return (
      '<section class="block" id="glance"' + paneAttrs("glance") + ">" + (lead || "") + '<div class="glance-bar"><h2>At a glance</h2>' +
      '<label class="loc-filter" for="glance-location">Location <select id="glance-location">' + options + "</select></label></div>" +
      '<div class="glance"><div class="grow ghead">' +
      '<button type="button" class="gsort ga-state" data-sort="status" aria-sort="' + sortAria("status") + '">Status</button>' +
      '<button type="button" class="gsort ga-slot" data-sort="slot" aria-sort="' + sortAria("slot") + '">Slot</button>' +
      '<span class="gstatic ga-pick">Pick</span>' +
      '<button type="button" class="gsort ga-loc" data-sort="location" aria-sort="' + sortAria("location") + '">Location</button>' +
      '<span class="gstatic ga-where">Source</span>' +
      '<button type="button" class="gsort ga-diff" data-sort="difficulty" aria-sort="' + sortAria("difficulty") + '">Difficulty</button>' +
      '<span class="gstatic ga-alt">Best alternative</span></div>' +
      rows +
      "</div>" + empty + "</section>"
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
        '<p class="note">Open: nothing in the slot is checked or equipped. Filled: an alternative is checked or equipped. Pre-BiS: the pick is checked or equipped. Rings and trinkets need two different items. Their summary says Pre-BiS only when both picks are obtained, and shows a count such as 1/2 when only one of the two is covered. A higher stat on an alternative is marked in green.</p>' +
        '<p class="note">The percent beside a slot\'s status is the equipped item, on the same score as the rest of the list. A single slot is compared with that slot\'s pick. Rings and trinkets use the Ring 1 and Trinket 1 pick, labeled R1, R2, T1, and T2; a dash is an empty piece of the pair. A two-hand weapon is scored against the main-hand pick plus the off-hand pick, and the off hand then reads Covered. An empty slot shows no percent. ??% of BiS means the equipped item cannot be priced.</p>' +
        '<p class="note">At a glance, a row that is not Pre-BiS also names how good the piece you have is. The pick is #1 and each alternative follows in the same order as the slot list. Beside Filled, that number and its % of pre-BiS use the item this row was given, including the shared ring and trinket pairing. A worn piece that is not on the list stays Open and, when it can be scored, shows that percent with "not on list". Slots that can take an enchant, including the cloak, show the enchant on the equipped item, or No when that item has none. The name comes from the character sync. It does not change the status or the percent.</p>' +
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
        var status = sectionStatus(section, assignment);
        var bisHtml = sectionBisHtml(section, guide, wearing, db);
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
          '</span><span class="ss-meta">' +
          bisHtml +
          statusMarkup(status) +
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

  function renderSets(guide, owned, index, catalog, paneId) {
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
    return fold(paneId || "sets", "Set bonuses", (guide.sets_intro ? '<p class="note">' + esc(guide.sets_intro) + "</p>" : "") + body);
  }

  function formatCopper(copper) {
    if (copper == null || !Number.isFinite(copper)) return "—";
    copper = Math.round(copper);
    if (copper <= 0) return "0g";
    var gold = Math.floor(copper / 10000);
    var silver = Math.floor((copper % 10000) / 100);
    var coins = copper % 100;
    if (gold > 0) return gold + "g" + (silver ? " " + silver + "s" : "");
    if (silver > 0) return silver + "s" + (coins ? " " + coins + "c" : "");
    return coins + "c";
  }

  function formatPriceWhen(iso) {
    if (!iso) return "";
    var date = new Date(iso);
    if (Number.isNaN(date.getTime())) return String(iso);
    var map = {};
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true
    }).formatToParts(date).forEach(function (part) {
      if (part.type !== "literal") map[part.type] = part.value;
    });
    return map.month + " " + Number(map.day) + ", " + map.year + ", " + map.hour + ":" + map.minute + " " + map.dayPeriod + " ET";
  }

  function materialIndex(enchants) {
    var map = new Map();
    (enchants.materials || []).forEach(function (mat) {
      if (mat && mat.name) map.set(mat.name, mat);
    });
    return map;
  }

  function rowCopper(row, mats) {
    var total = 0;
    var priced = false;
    (row.mats || []).forEach(function (mat) {
      var src = mats.get(mat.name);
      if (!src || src.unit_copper == null) return;
      priced = true;
      total += Number(mat.qty) * Number(src.unit_copper);
    });
    if (!priced) return (row.mats || []).length ? null : 0;
    return total;
  }

  function slotById(guide, id) {
    var found = null;
    (guide.slots || []).forEach(function (slot) {
      if (slot.id === id) found = slot;
    });
    return found;
  }

  // A fishing pole is a weapon slot in the client and still is not a piece to enchant.
  // Any other main-hand record whose slot is not a weapon is treated the same way.
  function nonWeaponMainHand(record, equipped) {
    var name = String((equipped && equipped.name) || (record && record.name) || "");
    if (/fishing pole/i.test(name)) return true;
    if (!record || !record.slot) return false;
    return record.slot !== "Main Hand" && record.slot !== "One-Hand" && record.slot !== "Two-Hand";
  }

  function mainHandHeld(wearing, db) {
    var equipped = wearing && wearing.get("main-hand");
    if (!equipped || !equipped.name) return null;
    var item = { item: equipped.name, item_id: equipped.item_id };
    var record = lookupRecord(item, db);
    var name = String(equipped.name || (record && record.name) || "");
    return {
      item: item,
      record: record,
      name: equipped.name,
      fishing: /fishing pole/i.test(name),
      twoHand: (record && record.slot === "Two-Hand") || /fishing pole/i.test(name)
    };
  }

  // A staff replaces both weapon slots. The notes score one against Gift of the Elven Magi
  // plus Penelope's Rose, not against the main-hand pick alone. The slot table does not
  // list two-handers, so this is the comparison the guide already uses for them.
  function twoHandStanding(held, guide, db, cutoff) {
    var weapon = scoring.cfg && typeof PrebisScore !== "undefined" ? PrebisScore.score(held.record, scoring.cfg) : null;
    var main = slotById(guide, "main-hand");
    var off = slotById(guide, "off-hand");
    var mainScore = scoring.cfg && main && main.pick ? PrebisScore.score(lookupRecord(main.pick, db), scoring.cfg) : null;
    var offScore = scoring.cfg && off && off.pick ? PrebisScore.score(lookupRecord(off.pick, db), scoring.cfg) : null;
    if (!weapon || !mainScore || !offScore || !(mainScore.value + offScore.value > 0)) {
      return { state: "unknown", name: held.name, item: held.item, twoHand: true };
    }
    var base = mainScore.value + offScore.value;
    var pct = Math.round((weapon.value / base) * 100);
    var estimate = weapon.estimate || mainScore.estimate || offScore.estimate;
    return {
      state: pct >= cutoff ? "yes" : "no",
      name: held.name,
      item: held.item,
      pct: pct,
      estimate: estimate,
      twoHand: true,
      title: "Score " + weapon.value.toFixed(1) + " vs " + base.toFixed(1) + " for " + main.pick.item + " plus " + off.pick.item + (estimate ? ". Includes estimates." : ".")
    };
  }

  // Rings and trinkets share the Ring 1 / Trinket 1 pick, the same reference as the slot table.
  function referencePick(slot, guide) {
    var members = groupOf(slot, guide.slots || []);
    var tableSlot = null;
    members.forEach(function (member) {
      if (member.table) tableSlot = member;
    });
    var refSlot = tableSlot || members[0] || slot;
    return refSlot && refSlot.pick;
  }

  // Equipped % of BiS for one slot. Same comparison the Enchants section uses:
  // the slot pick, except a two-hand weapon against the main-hand pick plus the off-hand pick.
  function equippedStanding(slot, guide, wearing, db) {
    var held = mainHandHeld(wearing, db);
    if (slot && slot.id === "off-hand" && held && held.twoHand) {
      return {
        state: "covered",
        name: held.name,
        item: held.item,
        title: "Covered by " + held.name + ". A two-hand weapon is scored against the main-hand and off-hand picks together."
      };
    }
    var equipped = wearing && slot ? wearing.get(slot.id) : null;
    if (!equipped || !equipped.name) return { state: "empty" };
    var item = { item: equipped.name, item_id: equipped.item_id };
    var record = lookupRecord(item, db);
    if (slot.id === "main-hand" && nonWeaponMainHand(record, equipped)) {
      return { state: "unpriced", name: equipped.name, item: item, title: "Not priced" };
    }
    if (slot.id === "main-hand" && record && record.slot === "Two-Hand") {
      var weapon = twoHandStanding(held, guide, db, 0);
      if (weapon.pct == null) return { state: "unpriced", name: held.name, item: held.item, twoHand: true, title: "Not priced" };
      return {
        state: "score",
        name: weapon.name,
        item: weapon.item,
        pct: weapon.pct,
        estimate: weapon.estimate,
        twoHand: true,
        title: weapon.title
      };
    }
    var ref = referencePick(slot, guide);
    var result = scoring.cfg && ref ? compare(item, ref, db) : null;
    if (!result || !isFinite(result.ratio)) return { state: "unpriced", name: equipped.name, item: item, title: "Not priced" };
    var noteText = (result.notes || []).map(function (note) { return note.text; }).filter(Boolean).join(", ");
    return {
      state: "score",
      name: equipped.name,
      item: item,
      pct: Math.round(result.ratio * 100),
      estimate: result.estimate,
      title: result.title + (noteText ? " " + noteText + "." : "")
    };
  }

  function enchantStanding(row, guide, wearing, db) {
    var cutoff = Number(guide.enchants && guide.enchants.worth_cutoff);
    if (!Number.isFinite(cutoff)) cutoff = 85;
    var slot = slotById(guide, row.slot_id);
    if (!slot || !slot.pick) return { state: "unknown", empty: true };
    var standing = equippedStanding(slot, guide, wearing, db);
    if (standing.state === "covered") return { state: "covered", name: standing.name, item: standing.item };
    if (standing.state === "empty") return { state: "unknown", empty: true };
    if (standing.state !== "score") return { state: "unknown", name: standing.name, item: standing.item, twoHand: standing.twoHand };
    return {
      state: standing.pct >= cutoff ? "yes" : "no",
      name: standing.name,
      item: standing.item,
      pct: standing.pct,
      estimate: standing.estimate,
      twoHand: standing.twoHand,
      title: standing.title
    };
  }

  function pairKey(slot) {
    if (slot.id === "ring-1") return "R1";
    if (slot.id === "ring-2") return "R2";
    if (slot.id === "trinket-1") return "T1";
    if (slot.id === "trinket-2") return "T2";
    return slot.name;
  }

  function bisCore(standing) {
    if (!standing || standing.state === "empty") return "—";
    if (standing.state === "covered") return "Covered";
    if (standing.state !== "score" || standing.pct == null) return "??%";
    return (standing.estimate ? "≈" : "") + standing.pct + "%";
  }

  function bisPhrase(standing) {
    if (!standing || standing.state === "empty") return "";
    if (standing.state === "covered") return "Covered";
    return bisCore(standing) + " of BiS";
  }

  function sectionBisModel(section, guide, wearing, db) {
    var parts = section.slots.map(function (slot) {
      var standing = equippedStanding(slot, guide, wearing, db);
      return {
        id: slot.id,
        key: section.slots.length > 1 ? pairKey(slot) : "",
        standing: standing,
        core: bisCore(standing),
        phrase: bisPhrase(standing)
      };
    });
    var text = "";
    if (parts.length === 1) text = parts[0].phrase;
    else if (parts.some(function (part) { return part.standing.state !== "empty"; })) {
      var scale = parts.some(function (part) {
        return part.standing.state === "score" || part.standing.state === "unpriced";
      });
      text = parts.map(function (part) { return part.key + " " + part.core; }).join(" · ") + (scale ? " of BiS" : "");
    }
    return { parts: parts, text: text };
  }

  function bisSpan(text, standing) {
    if (!text) return "";
    var cls = "pct";
    if (standing && standing.state === "score" && standing.pct >= 100) cls += " hi";
    else if (!standing || standing.state !== "score") cls += " none";
    var title = standing && standing.title ? ' title="' + esc(standing.title) + '"' : "";
    return '<span class="' + cls + '"' + title + ">" + esc(text) + "</span>";
  }

  function sectionBisHtml(section, guide, wearing, db) {
    var model = sectionBisModel(section, guide, wearing, db);
    if (!model.text) return "";
    if (model.parts.length === 1) return '<span class="ss-bis">' + bisSpan(model.parts[0].phrase, model.parts[0].standing) + "</span>";
    var bits = model.parts.map(function (part) {
      return '<span class="ss-one"><span class="ss-k">' + esc(part.key) + "</span> " + bisSpan(part.core, part.standing) + "</span>";
    }).join('<span class="sep"> · </span>');
    var scale = model.text.slice(-7) === " of BiS";
    return '<span class="ss-bis">' + bits + (scale ? ' <span class="ss-of">of BiS</span>' : "") + "</span>";
  }

  function statusMarkup(status) {
    var cls = status.rank === "prebis" ? " prebis" : status.rank === "filled" ? " on" : "";
    var title = status.title ? ' title="' + esc(status.title) + '"' : "";
    var count = status.count ? '<span class="state-count">' + esc(status.count) + "</span>" : "";
    return '<span class="ss-status"' + title + '><span class="state' + cls + '">' + esc(status.word) + "</span>" + count + "</span>";
  }

  function listIndex(slot, item) {
    if (!slot || !item) return null;
    var key = norm(item.item || item.name);
    var found = null;
    slotItems(slot).forEach(function (entry, index) {
      if (found == null && norm(entry.item) === key) found = index + 1;
    });
    return found;
  }

  function onGroupList(slot, guide, item) {
    if (!slot || !item) return false;
    var members = slot.group ? groupOf(slot, guide.slots || []) : [slot];
    var found = false;
    members.forEach(function (member) {
      if (listIndex(member, item) != null) found = true;
    });
    return found;
  }

  function holdTitle(result) {
    var noteText = (result.notes || []).map(function (note) { return note.text; }).filter(Boolean).join(", ");
    return result.title + (noteText ? " " + noteText + "." : "");
  }

  // What the character has, when the row is not already Pre-BiS.
  // Filled: the item assignment gave this slot, numbered on that slot's list (#1 is the pick).
  // Open: a worn piece that is not on the list, and only when the scorer can price it.
  function glanceHold(slot, guide, assignment, wearing, db) {
    if (!slot) return null;
    var status = fillStatus(slot, assignment);
    if (status.rank === "prebis") return null;
    if (status.rank === "filled") {
      var got = assignment.get(slot.id);
      var ref = referencePick(slot, guide);
      var result = scoring.cfg && ref && got ? compare(got, ref, db) : null;
      var priced = !!(result && isFinite(result.ratio));
      var hold = {
        pick: listIndex(slot, got),
        offList: false,
        pct: priced ? Math.round(result.ratio * 100) : null,
        estimate: !!(priced && result.estimate),
        priced: priced,
        item: got ? got.item : "",
        title: priced ? holdTitle(result) : "Not priced"
      };
      hold.text = holdText(hold);
      return hold;
    }
    var standing = equippedStanding(slot, guide, wearing, db);
    if (!standing || standing.state !== "score" || standing.pct == null) return null;
    if (onGroupList(slot, guide, standing.item || { item: standing.name })) return null;
    var openHold = {
      pick: null,
      offList: true,
      pct: standing.pct,
      estimate: !!standing.estimate,
      priced: true,
      item: standing.name || "",
      title: standing.title || ""
    };
    openHold.text = holdText(openHold);
    return openHold;
  }

  function holdText(hold) {
    if (!hold) return "";
    var pct = hold.priced ? (hold.estimate ? "≈" : "") + hold.pct + "%" : "??%";
    var phrase = pct + " of pre-BiS";
    if (hold.offList) return "not on list · " + phrase;
    if (hold.pick == null) return phrase;
    return "#" + hold.pick + " · " + phrase;
  }

  function holdMarkup(hold) {
    if (!hold) return "";
    var pct = hold.priced ? (hold.estimate ? "≈" : "") + hold.pct + "%" : "??%";
    var cls = "pct" + (hold.priced ? (hold.pct >= 100 ? " hi" : "") : " none");
    var lead = hold.offList ? "not on list" : "#" + hold.pick;
    var leadCls = hold.offList ? "ghold-k off" : "ghold-k num";
    return '<span class="ghold" title="' + esc(hold.title) + '"><span class="' + leadCls + '">' + esc(lead) +
      '</span><span class="sep"> · </span><span class="' + cls + '">' + esc(pct) + '</span> <span class="ghold-of">of pre-BiS</span></span>';
  }

  function summarizeCharacter(guide, character, itemDb, owned) {
    var db = indexItems(itemDb);
    scoring = { cfg: typeof PrebisScore === "undefined" ? null : PrebisScore.config(guide), sets: setIndex(guide) };
    var wearing = wearingBySlot(character);
    var assignment = assignmentFor(guide, owned || {}, equippedIndex(character));
    return {
      slots: (guide.slots || []).map(function (slot) {
        var standing = equippedStanding(slot, guide, wearing, db);
        var status = fillStatus(slot, assignment);
        return {
          id: slot.id,
          name: slot.name,
          section: slot.section,
          status: status.word,
          rank: status.rank,
          bis: bisPhrase(standing),
          standing: standing.state,
          pct: standing.pct == null ? null : standing.pct,
          estimate: !!standing.estimate,
          hold: glanceHold(slot, guide, assignment, wearing, db)
        };
      }),
      sections: sections(guide.slots).map(function (section) {
        var status = sectionStatus(section, assignment);
        var bis = sectionBisModel(section, guide, wearing, db);
        return {
          id: section.id,
          title: section.title,
          status: status.word,
          count: status.count,
          rank: status.rank,
          label: status.word + (status.count ? " " + status.count : ""),
          bis: bis.text
        };
      })
    };
  }

  function joinList(names) {
    if (names.length <= 1) return names[0] || "";
    if (names.length === 2) return names[0] + " and " + names[1];
    return names.slice(0, -1).join(", ") + ", and " + names[names.length - 1];
  }

  function enchantCost(matsList, matIndex) {
    var list = matsList || [];
    var copper = rowCopper({ mats: list }, matIndex);
    var missing = [];
    list.forEach(function (mat) {
      var src = matIndex.get(mat.name);
      if (!src || src.unit_copper == null) missing.push((mat.qty == null ? "" : mat.qty + " ") + mat.name);
    });
    var text = "—";
    if (list.length && copper != null) text = formatCopper(copper) + (missing.length ? " +" : "");
    var title = missing.length ? "Priced materials only. Not included: " + missing.join(", ") + "." : "";
    return { copper: copper, missing: missing, text: text, title: title };
  }

  // Highest score first. The percent is this enchant divided by the slot's best score.
  function rankEnchantOptions(row, cfg) {
    var ranked = (row.options || []).map(function (option) {
      var scored = cfg && typeof PrebisScore !== "undefined"
        ? PrebisScore.score({ stats: option.score_stats || [], effects: option.effects || [] }, cfg)
        : null;
      return { option: option, score: scored ? scored.value : null, estimate: !!(scored && scored.estimate) };
    }).filter(function (entry) { return entry.score != null; });
    ranked.sort(function (a, b) { return b.score - a.score || 0; });
    var best = ranked.length ? ranked[0].score : null;
    var bestName = ranked.length ? ranked[0].option.enchant : "";
    return ranked.map(function (entry) {
      var ratio = best ? entry.score / best : null;
      return {
        enchant: entry.option.enchant,
        stats: entry.option.stats || "",
        mats: entry.option.mats || [],
        score: entry.score,
        estimate: entry.estimate,
        pct: ratio == null ? null : Math.round(ratio * 100),
        best: best,
        bestName: bestName
      };
    });
  }

  function enchantViews(guide) {
    var enchants = guide.enchants || { rows: [] };
    var cfg = typeof PrebisScore === "undefined" ? null : PrebisScore.config(guide);
    var mats = materialIndex(enchants);
    return (enchants.rows || []).map(function (row) {
      var ranked = rankEnchantOptions(row, cfg);
      return {
        slot: row.slot,
        slot_id: row.slot_id,
        note: row.note || "",
        optional: !!row.optional,
        in_total: row.in_total !== false,
        mats: row.mats || [],
        top: ranked.slice(0, 3).map(function (entry) {
          var cost = enchantCost(entry.mats, mats);
          return {
            enchant: entry.enchant,
            stats: entry.stats,
            score: entry.score,
            estimate: entry.estimate,
            pct: entry.pct,
            copper: cost.copper,
            missing: cost.missing,
            costText: cost.text
          };
        }),
        all: ranked.map(function (entry) {
          return { enchant: entry.enchant, score: entry.score, pct: entry.pct };
        })
      };
    });
  }

  function matLine(matsList, matIndex) {
    return (matsList || []).map(function (mat) {
      var src = matIndex.get(mat.name);
      var tag = "";
      if (!src || src.unit_copper == null) tag = ' <span class="muted">(not priced)</span>';
      else if (src.kind === "craft") tag = ' <span class="muted">(crafted)</span>';
      var title = src && src.note ? ' title="' + esc(src.note) + '"' : "";
      return "<span" + title + ">" + esc((mat.qty == null ? "" : mat.qty + " ") + mat.name) + tag + "</span>";
    }).join('<span class="sep"> · </span>');
  }

  function enchantPctHtml(entry) {
    var text = (entry.estimate ? "≈" : "") + entry.pct + "% of BiS enchant";
    var title = "Score " + entry.score.toFixed(1) + " vs " + entry.best.toFixed(1) + " for " + entry.bestName +
      (entry.estimate ? ". Includes estimates." : ".");
    var cls = "pct" + (entry.pct >= 100 ? " hi" : "");
    return '<span class="' + cls + '" title="' + esc(title) + '">' + esc(text) + "</span>";
  }

  function worthMarkup(standing, cutoff) {
    var word = standing.state === "yes" ? "Yes" : standing.state === "no" ? "No" : standing.state === "covered" ? "Not applicable" : "Unknown";
    var title = standing.state === "covered"
      ? "A two-hand weapon fills both weapon slots, so the off hand is not enchanted separately."
      : standing.state === "yes"
        ? (standing.twoHand ? "The two-hand weapon is " + cutoff + "% of the main-hand plus off-hand picks or higher." : "Equipped piece is " + cutoff + "% of this slot's pre-BiS pick or higher.")
        : standing.state === "no"
          ? (standing.twoHand ? "The two-hand weapon is below " + cutoff + "% of the main-hand plus off-hand picks." : "Equipped piece is below " + cutoff + "% of this slot's pre-BiS pick.")
          : "Nothing is equipped, the main hand is not a weapon, or the scorer cannot price the piece.";
    return '<span class="worth ' + standing.state + '" title="' + esc(title) + '">' + word + "</span>";
  }

  function wornEnchantLine(standing) {
    if (standing.state === "covered" && standing.item) {
      return '<p class="note">Covered by ' + itemLink(standing.item) + ". A two-hand weapon fills both weapon slots, so the off hand is not enchanted separately.</p>";
    }
    if (standing.empty || !standing.item) return '<p class="note">Nothing equipped.</p>';
    var pct = standing.pct == null
      ? '<span class="pct none" title="Not priced">??% of BiS</span>'
      : '<span class="pct' + (standing.pct >= 100 ? " hi" : "") + '" title="' + esc(standing.title || "") + '">' +
        (standing.estimate ? "≈" : "") + standing.pct + "% of BiS</span>";
    return "<p class=\"note\">Wearing " + itemLink(standing.item) + " " + pct + "</p>";
  }

  function renderEnchants(guide, wearing, db) {
    var enchants = guide.enchants || { rows: [] };
    var mats = materialIndex(enchants);
    var cfg = scoring.cfg;
    var cutoff = Number(enchants.worth_cutoff);
    if (!Number.isFinite(cutoff)) cutoff = 85;
    var all = 0;
    var worth = 0;
    var allPartial = false;
    var worthPartial = false;
    var worthNames = [];
    var unknownNames = [];
    var tuberCount = 0;
    var optionalSlots = [];
    var rows = (enchants.rows || []).map(function (row) {
      var ranked = rankEnchantOptions(row, cfg);
      var shown = ranked.slice(0, 3);
      var chosenMats = shown.length ? shown[0].mats : (row.mats || []);
      var chosenCost = enchantCost(chosenMats, mats);
      var standing = enchantStanding(row, guide, wearing, db);
      if (row.in_total !== false && chosenCost.copper) {
        all += chosenCost.copper;
        if (chosenCost.missing.length) allPartial = true;
      }
      if (standing.state === "yes" && chosenCost.copper) {
        worth += chosenCost.copper;
        worthNames.push(row.slot);
        if (chosenCost.missing.length) worthPartial = true;
      }
      if (standing.state === "unknown") unknownNames.push(row.slot);
      if (row.optional && row.in_total === false) optionalSlots.push(row.slot);
      chosenMats.forEach(function (mat) {
        if (mat.name === "Whipper Root Tuber") tuberCount += Number(mat.qty) || 0;
      });
      var worthHtml = worthMarkup(standing, cutoff);
      if (!shown.length) {
        var note = row.note || "No scoring enchant.";
        if ((row.mats || []).length && chosenCost.text !== "—") note += " Rough cost " + chosenCost.text + ".";
        var noteTitle = chosenCost.title ? ' title="' + esc(chosenCost.title) + '"' : "";
        return (
          '<div class="ench-note">' +
          '<span class="ss-name">' + esc(row.slot) + "</span>" +
          '<span class="ench-note-text"' + noteTitle + ">" + esc(note) + "</span>" +
          '<span class="ss-meta">' + worthHtml + "</span></div>"
        );
      }
      var costTitle = chosenCost.title ? ' title="' + esc(chosenCost.title) + '"' : "";
      var options = shown.map(function (entry) {
        var cost = enchantCost(entry.mats, mats);
        var costAttr = cost.title ? ' title="' + esc(cost.title) + '"' : "";
        var matsHtml = matLine(entry.mats, mats);
        return (
          '<div class="ench-opt">' +
          '<div class="ench-opt-top"><p class="ench-opt-name">' + esc(entry.enchant) + " " + enchantPctHtml(entry) + "</p>" +
          '<p class="ench-opt-cost"' + costAttr + ">" + esc(cost.text) + "</p></div>" +
          (entry.stats ? '<p class="ench-meta">' + esc(entry.stats) + "</p>" : "") +
          (matsHtml ? '<p class="ench-mats">' + matsHtml + "</p>" : "") +
          "</div>"
        );
      }).join("");
      return (
        '<details class="ench-group" id="enchant-' + esc(row.slot_id) + '">' +
        '<summary class="slot-sum"><span class="ss-name">' + esc(row.slot) + "</span>" +
        '<span class="ss-pick">' + esc(shown[0].enchant) + "</span>" +
        '<span class="ss-meta"><span class="ench-head-cost"' + costTitle + ">" + esc(chosenCost.text) + "</span>" +
        worthHtml + "</span></summary>" +
        '<div class="ench-body">' +
        wornEnchantLine(standing) +
        (row.note ? '<p class="note">' + esc(row.note) + "</p>" : "") +
        options +
        "</div></details>"
      );
    }).join("");

    var prices = enchants.prices || {};
    var when = formatPriceWhen(prices.as_of);
    var source = prices.source ? " (" + prices.source + ")" : "";
    var note = "Rough prices from " + (when || "an unknown date") + source + ", refreshed weekly.";
    if (prices.added_as_of && prices.added_as_of !== prices.as_of) {
      note += " Materials added for the ranked list were read " + formatPriceWhen(prices.added_as_of) + ".";
    }
    if (allPartial || worthPartial) note += " A cost with + leaves out materials that have no auction price.";
    if (tuberCount) {
      note += " " + tuberCount + " Whipper Root Tuber" + (tuberCount === 1 ? " is a quest item" : "s are quest items") + " and not priced.";
    }
    optionalSlots.forEach(function (name) {
      note += " The " + name.toLowerCase() + " enchant is optional and is not included in the all-enchants total.";
    });
    var which = worthNames.length
      ? joinList(worthNames)
      : "No equipped piece is at " + cutoff + "% or higher.";
    var unknown = unknownNames.length
      ? joinList(unknownNames) + (unknownNames.length === 1 ? " is" : " are") + " unknown and left out of the worth-enchanting total."
      : "";
    return fold(
      "enchants",
      "Enchants",
      '<p class="note">' + esc(enchants.intro || "") + "</p>" +
      '<div class="ench-sum">' +
      '<p class="ench-total"><span>All enchants</span><strong>' + esc(formatCopper(all) + (allPartial ? " +" : "")) + "</strong></p>" +
      '<p class="ench-total"><span>Worth enchanting</span><strong>' + esc(formatCopper(worth) + (worthPartial ? " +" : "")) + "</strong></p>" +
      '<p class="ench-which">' + esc(which) + "</p>" +
      (unknown ? '<p class="ench-which">' + esc(unknown) + "</p>" : "") +
      '<p class="note">' + esc(note) + "</p></div>" +
      '<div class="enchant-list">' + rows + "</div>"
    );
  }

  function applyWide() {
    document.body.classList.toggle("wide", WIDE.matches);
    if (WIDE.matches) {
      document.querySelectorAll(".desk details.alts").forEach(function (node) { node.open = true; });
    }
  }

  function hashId() {
    var raw = location.hash ? location.hash.slice(1) : "";
    if (!raw) return "";
    try { return decodeURIComponent(raw); }
    catch (err) { return raw; }
  }

  function isRaidHash() {
    var id = hashId();
    return id === "raid" || id.indexOf("raid-") === 0;
  }

  function isBalanceHash() {
    var id = hashId();
    return id === "balance" || id.indexOf("balance-") === 0;
  }

  function paneForLocation() {
    var id = hashId();
    if (isBalanceHash()) {
      if (id === "balance-enchants") return "balance-enchants";
      if (id === "balance-notes") return "balance-notes";
      return "balance-slots";
    }
    if (isRaidHash()) {
      if (id === "raid-sets") return "raid-sets";
      if (id === "raid-changes") return "raid-changes";
      return "raid-slots";
    }
    if (!id || id === "prebis") return "glance";
    if (id.indexOf("slot-") === 0) return "slots";
    if (id.indexOf("enchant-") === 0) return "enchants";
    var known = false;
    PREBIS_NAV.forEach(function (item) { if (item[0] === id) known = true; });
    return known ? id : "glance";
  }

  function paneAttrs(id) {
    return ' data-pane="' + esc(id) + '"' + (paneForLocation() === id ? "" : " hidden");
  }

  function viewKey() {
    var which = isBalanceHash() ? "balance" : (isRaidHash() ? "raid" : "prebis");
    return which + ":" + paneForLocation();
  }

  function sideNav(items) {
    var pane = paneForLocation();
    var links = items.map(function (item) {
      var on = item[0] === pane;
      return '<a href="#' + item[0] + '" data-pane="' + item[0] + '"' +
        (on ? ' aria-current="page"' : "") + ">" + esc(item[1]) + "</a>";
    }).join("");
    return '<nav class="sidenav" id="sidenav" aria-label="Sections"><p class="sidenav-label">Sections</p>' + links + "</nav>";
  }

  function headerHtml(tab, title, countHtml, max, now, label) {
    var pct = max ? Math.round((now / max) * 100) : 0;
    return '<header class="top"><div class="top-row">' +
      '<button type="button" class="menu-btn" id="menu-btn" aria-expanded="' + (menuOpen ? "true" : "false") +
      '" aria-controls="sidenav"><span class="menu-bars" aria-hidden="true"></span><span class="menu-word">Menu</span></button>' +
      tabBar(tab) +
      '</div><div class="top-line"><h1>' + title + '</h1><span class="count">' + countHtml + "</span></div>" +
      '<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="' + max + '" aria-valuenow="' + now +
      '" aria-label="' + esc(label) + '"><span style="width:' + pct + '%"></span></div></header>';
  }

  function shellOpen(tab, items) {
    return '<div class="shell">' + sideNav(items) + '<div class="backdrop" id="nav-backdrop"></div><div class="wrap" id="panel-' + tab + '">';
  }

  function setMenu(open) {
    menuOpen = !!open && !NAV_WIDE.matches;
    document.body.classList.toggle("menu-open", menuOpen);
    var btn = document.getElementById("menu-btn");
    if (btn) btn.setAttribute("aria-expanded", menuOpen ? "true" : "false");
  }

  function syncHeaderOffset() {
    var header = document.querySelector(".top");
    if (header) document.documentElement.style.setProperty("--header-h", header.offsetHeight + "px");
    if (NAV_WIDE.matches && menuOpen) setMenu(false);
    if (!headerSyncBound) {
      headerSyncBound = true;
      window.addEventListener("resize", syncHeaderOffset);
      document.addEventListener("keydown", function (event) {
        if (event.key === "Escape") setMenu(false);
      });
      NAV_WIDE.addEventListener("change", syncHeaderOffset);
    }
  }

  // Opens the fold named by the hash. Nested folds (a slot, an enchant) also scroll into view.
  function openFromHash(scroll) {
    var id = hashId();
    if (!id || id === "prebis" || id === "raid" || id === "balance") return;
    var node = document.getElementById(id);
    if (!node) return;
    var walker = node;
    while (walker && walker !== document.body) {
      if (walker.tagName === "DETAILS") walker.open = true;
      walker = walker.parentElement;
    }
    if (scroll) window.requestAnimationFrame(function () { node.scrollIntoView({ block: "start" }); });
  }

  function applyPane(opts) {
    var pane = paneForLocation();
    var openPane = opts && (opts.scroll || opts.openPane);
    app.querySelectorAll(".wrap > [data-pane]").forEach(function (node) {
      var on = node.getAttribute("data-pane") === pane;
      if (on) node.removeAttribute("hidden");
      else node.setAttribute("hidden", "");
      if (on && openPane && node.tagName === "DETAILS") node.open = true;
    });
    app.querySelectorAll("#sidenav a").forEach(function (link) {
      if (link.getAttribute("data-pane") === pane) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    app.dataset.pane = pane;
    renderedView = viewKey();
    if (opts && opts.scroll) {
      var id = hashId();
      var node = id ? document.getElementById(id) : null;
      if (node && node.getAttribute("data-pane") !== pane) openFromHash(true);
      else window.scrollTo(0, 0);
    }
    syncHeaderOffset();
  }

  function bindShell(opts) {
    var btn = document.getElementById("menu-btn");
    if (btn) btn.addEventListener("click", function () { setMenu(!menuOpen); });
    var backdrop = document.getElementById("nav-backdrop");
    if (backdrop) backdrop.addEventListener("click", function () { setMenu(false); });
    app.querySelectorAll('a[href^="#"]').forEach(function (link) {
      link.addEventListener("click", function () {
        setMenu(false);
        var node = document.getElementById(link.getAttribute("href").slice(1));
        if (node && node.tagName === "DETAILS") node.open = true;
      });
    });
    applyPane(opts || { scroll: false });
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
    document.title = guide.meta.title;
    var sameView = app.dataset.view === "prebis";
    var scrollY = rememberScroll(viewKey());
    app.dataset.view = "prebis";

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
    if (sameView) {
      app.querySelectorAll("details[id]").forEach(function (node) { if (node.open) openIds.push(node.id); });
    }
    var firstPaint = !sameView;
    var metaHtml = '<ul class="meta intro-meta"><li>Updated ' +
      esc(formatDate(guide.meta.updated)) +
      "</li><li>Raids open " +
      esc(formatDate(guide.meta.raid_open)) +
      "</li></ul>";

    app.className = "";
    app.innerHTML =
      headerHtml("prebis", esc(guide.meta.title), filled + "/" + total, total, filled, "Slots covered") +
      shellOpen("prebis", PREBIS_NAV) +
      renderGlance(guide, assignment, catalog, db, metaHtml, wearing) +
      renderCharacter(character) +
      renderAbout(guide) +
      '<div id="slots"' + paneAttrs("slots") + ">" +
      '<div class="slot-tools"><h2>Slots</h2><span class="tools"><button type="button" class="linkish" id="toggle-slots">Open all</button><button type="button" class="linkish" id="clear-checks">Clear checkmarks</button></span></div>' +
      renderSlots(guide, owned, index, wearing, db, assignment) +
      "</div>" +
      fold("plan", "Farming plan", '<p class="note">' + esc(guide.farming_plan.intro) + "</p><ol>" + plan + "</ol>") +
      renderSets(guide, owned, index, catalog) +
      renderEnchants(guide, wearing, db) +
      fold("notes", "Horde notes", '<ul class="plain">' + notes + "</ul>") +
      fold("sources", "Sources", '<p class="note">' + esc(guide.sources_intro) + '</p><ul class="plain">' + sources + "</ul>") +
      fold("changelog", "Changes", changes, "changelog") +
      '<p class="foot">Checkmarks stay in this browser. Enchants come from the character sync. Item stats come from data/items.json.</p></div></div>';

    openIds.forEach(function (id) {
      var node = document.getElementById(id);
      if (node) node.open = true;
    });
    bindShell({ openPane: firstPaint });

    app.querySelectorAll('input[type="checkbox"][data-item]').forEach(function (input) {
      input.addEventListener("change", function () {
        owned[input.getAttribute("data-item")] = input.checked;
        saveOwned(owned);
        render(guide, character, itemDb, owned);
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
    var locSelect = document.getElementById("glance-location");
    if (locSelect) {
      locSelect.addEventListener("change", function () {
        glanceView.location = locSelect.value;
        glanceFocus = "filter";
        render(guide, character, itemDb, owned);
      });
    }
    app.querySelectorAll(".ghead button[data-sort]").forEach(function (button) {
      button.addEventListener("click", function () {
        var key = button.getAttribute("data-sort");
        if (glanceView.sort === key) glanceView.dir = glanceView.dir === "asc" ? "desc" : "asc";
        else {
          glanceView.sort = key;
          glanceView.dir = "asc";
        }
        glanceFocus = "sort:" + key;
        render(guide, character, itemDb, owned);
      });
    });
    applyWide();
    if (scrollY) window.scrollTo(0, scrollY);
    else if (firstPaint) {
      var deepNode = hashId() ? document.getElementById(hashId()) : null;
      if (deepNode && deepNode.getAttribute("data-pane") !== paneForLocation()) openFromHash(true);
    }
    if (glanceFocus.indexOf("sort:") === 0) {
      var sortBtn = app.querySelector('.ghead button[data-sort="' + glanceFocus.slice(5) + '"]');
      if (sortBtn) sortBtn.focus();
    } else if (glanceFocus === "filter") {
      var filterEl = document.getElementById("glance-location");
      if (filterEl) filterEl.focus();
    }
    glanceFocus = "";
  }

  function fetchJson(path) {
    return fetch(path + "?t=" + Date.now(), { cache: "no-store" });
  }

  function tabBar(active) {
    function tab(id, href, label) {
      var on = active === id;
      return '<a role="tab" href="' + href + '" id="tab-' + id + '" aria-controls="panel-' + id + '" aria-selected="' +
        (on ? "true" : "false") + '"' + (on ? ' aria-current="page"' : "") + ">" + label + "</a>";
    }
    return '<div class="tabs" role="tablist" aria-label="List">' +
      tab("prebis", "#prebis", "Pre-raid BiS") +
      tab("balance", "#balance", "Balance") +
      tab("raid", "#raid", "Raid BiS") +
      "</div>";
  }

  function rememberScroll(next) {
    var y = renderedView === next ? window.scrollY : 0;
    renderedView = next;
    return y;
  }

  function roundScore(scored) {
    return scored ? Math.round(scored.value * 10) / 10 : null;
  }

  function scoreBeats(higher, lower) {
    var a = roundScore(higher);
    var b = roundScore(lower);
    return a != null && b != null && a > b;
  }

  function listedRaidItems(slot) {
    return [slot.pick].concat(slot.alternatives || []).filter(Boolean);
  }

  function raidContext(prebisGuide, raidGuide) {
    return {
      cfg: typeof PrebisScore === "undefined" ? null : PrebisScore.config(prebisGuide),
      sets: setIndex(raidGuide)
    };
  }

  function lookupEither(item, primary, secondary) {
    return lookupRecord(item, primary) || lookupRecord(item, secondary);
  }

  function raidStatus(slot, owned, index) {
    if (!slot.pick) return null;
    if (isObtained(slot.pick, owned, index)) return { rank: "raid", word: "Raid BiS" };
    var haveAlt = (slot.alternatives || []).some(function (item) { return isObtained(item, owned, index); });
    if (haveAlt) return { rank: "filled", word: "Filled" };
    return { rank: "open", word: "Open" };
  }

  function downgradeNotes(bestScore, preScore, equippedScore) {
    var notes = [];
    if (scoreBeats(preScore, bestScore)) notes.push("Pre-raid pick scores higher");
    if (scoreBeats(equippedScore, bestScore)) notes.push("Equipped item scores higher");
    return notes;
  }

  // Raid list scored with the pre-raid weights. Set bonuses come only from the raid guide.
  function raidModel(raidGuide, prebisGuide, raidItemDb, prebisItemDb, character, owned) {
    var ctx = raidContext(prebisGuide, raidGuide);
    var raidDb = indexItems(raidItemDb);
    var preDb = indexItems(prebisItemDb);
    var wearing = wearingBySlot(character);
    var index = equippedIndex(character);
    var ownedMap = owned || {};
    var preById = {};
    (prebisGuide.slots || []).forEach(function (slot) { preById[slot.id] = slot; });
    var held = mainHandHeld(wearing, preDb);
    var slots = (raidGuide.slots || []).map(function (slot) {
      var pick = slot.pick || null;
      var pickScore = pick && ctx.cfg ? PrebisScore.score(lookupRecord(pick, raidDb), ctx.cfg) : null;
      var alternatives = (slot.alternatives || []).map(function (item) {
        return {
          item: item,
          result: pick && ctx.cfg ? compare(item, pick, raidDb, ctx) : null
        };
      });
      var equipped = wearing.get(slot.id) || null;
      var equippedItem = equipped && equipped.name ? { item: equipped.name, item_id: equipped.item_id } : null;
      var equippedScore = equippedItem && ctx.cfg ? PrebisScore.score(lookupEither(equippedItem, raidDb, preDb), ctx.cfg) : null;
      var preSlot = preById[slot.id];
      var prePick = preSlot && preSlot.pick ? preSlot.pick : null;
      var preScore = prePick && ctx.cfg ? PrebisScore.score(lookupRecord(prePick, preDb), ctx.cfg) : null;
      var best = pick || (slot.alternatives || [])[0] || null;
      var bestScore = best && ctx.cfg ? PrebisScore.score(lookupRecord(best, raidDb), ctx.cfg) : null;
      var notes = bestScore ? downgradeNotes(bestScore, preScore, equippedScore) : [];
      var covered = slot.id === "off-hand" && held && held.twoHand;
      var standing = { text: "", kind: "empty", title: "" };
      if (covered && !pick) {
        standing = {
          text: "Covered",
          kind: "none",
          title: "Covered by " + held.name + "."
        };
      } else if (equippedItem && pick) {
        if (!equippedScore || !pickScore) {
          standing = { text: "??% of raid pick", kind: "none", title: "Not priced" };
        } else {
          var pct = Math.round((equippedScore.value / pickScore.value) * 100);
          var estimate = equippedScore.estimate || pickScore.estimate;
          standing = {
            text: (estimate ? "≈" : "") + pct + "% of raid pick",
            kind: pct >= 100 ? "hi" : "score",
            title: "Score " + equippedScore.value.toFixed(1) + " vs " + pickScore.value.toFixed(1) + " for " + pick.item + (estimate ? ". Includes estimates." : "."),
            pct: pct
          };
        }
      }
      return {
        id: slot.id,
        name: slot.name,
        blurb: slot.blurb || "",
        pick: pick,
        alternatives: alternatives,
        equipped: equippedItem,
        covered: covered,
        coveredBy: covered ? held.name : "",
        standing: standing,
        summaryNotes: pick ? notes : [],
        itemNotes: pick ? [] : notes,
        empty: !listedRaidItems(slot).length,
        status: raidStatus(slot, ownedMap, index)
      };
    });
    var withPick = slots.filter(function (slot) { return slot.pick; });
    var obtained = withPick.filter(function (slot) { return slot.status && slot.status.rank === "raid"; }).length;
    return { slots: slots, obtained: obtained, total: withPick.length, ctx: ctx };
  }

  function confirmTag(item) {
    if (!item || item.confirmed == null) return "";
    return item.confirmed
      ? '<span class="tag confirm">Confirmed</span>'
      : '<span class="tag unconfirmed">Unconfirmed</span>';
  }

  function raidBisSpan(standing) {
    if (!standing || !standing.text) return "";
    var cls = "pct";
    if (standing.kind === "hi") cls += " hi";
    else if (standing.kind !== "score") cls += " none";
    var title = standing.title ? ' title="' + esc(standing.title) + '"' : "";
    return '<span class="' + cls + '"' + title + ">" + esc(standing.text) + "</span>";
  }

  function noteSentence(notes) {
    if (!notes || !notes.length) return "";
    return notes.map(function (note) { return note + "."; }).join(" ");
  }

  function raidPct(result, comparable) {
    if (!comparable) return "";
    return '<span class="pcts">' + pctHtml(result) + "</span>";
  }

  function raidRow(item, owned, index, db, pickParts, isPick, result, comparable) {
    var equipped = isEquipped(item, index);
    return (
      '<div class="row raid' + (isPick ? " pick" : "") + '">' +
      '<div class="have">' + checkbox(item, owned) + "</div>" +
      '<div class="name">' + itemLink(item) +
      (equipped ? '<span class="tag">equipped</span>' : "") +
      setTag(item, db) +
      (isPick ? "" : raidPct(result, comparable)) +
      "</div>" +
      '<div class="where">' + esc(item.where) + confirmTag(item) + "</div>" +
      '<div class="stats">' + statsHtml(item, db, isPick ? null : pickParts) + "</div></div>"
    );
  }

  function raidStack(item, owned, index, db, pickParts, result, comparable) {
    var equipped = isEquipped(item, index);
    return (
      '<div class="stack">' +
      '<div class="stack-top"><div class="stack-name">' + itemLink(item) +
      (equipped ? '<span class="tag">Equipped</span>' : "") +
      setTag(item, db) +
      raidPct(result, comparable) +
      '</div><div class="stack-check">' + checkbox(item, owned) + "</div></div>" +
      '<p class="where">' + esc(item.where) + '</p><p class="odds-line">' + confirmTag(item) + "</p>" +
      '<p class="stats">' + statsHtml(item, db, pickParts) + "</p></div>"
    );
  }

  function renderRaid(raidGuide, prebisGuide, raidItemDb, prebisItemDb, character, owned) {
    var model = raidModel(raidGuide, prebisGuide, raidItemDb, prebisItemDb, character, owned);
    var raidDb = indexItems(raidItemDb);
    var index = equippedIndex(character);
    var sameView = app.dataset.view === "raid";
    var scrollY = rememberScroll(viewKey());
    app.dataset.view = "raid";
    document.title = raidGuide.meta && raidGuide.meta.title ? raidGuide.meta.title : "Raid BiS";
    var updated = "";
    var changes = raidGuide.changelog || [];
    if (raidGuide.meta && raidGuide.meta.updated) updated = formatDate(raidGuide.meta.updated);
    else if (changes[0]) updated = formatDate(changes[0].date);
    var changeBody = changes.map(function (entry) {
      var items = (entry.changes || []).map(function (change) { return "<li>" + esc(change) + "</li>"; }).join("");
      var label = entry.title ? esc(entry.title) + " " : "";
      return "<details><summary>" + label + '<span class="muted">' + esc(formatDate(entry.date)) + "</span></summary><ul>" + items + "</ul></details>";
    }).join("");
    var who = character && character.name
      ? '<p class="note">Equipped percents use ' + esc(character.name) +
        (character.synced_at ? ", synced " + esc(formatSync(character.synced_at)) : "") + ".</p>"
      : "";
    var rows = model.slots.map(function (slot) {
      var pick = slot.pick;
      var pickParts = pick ? PrebisStats.parts(lookupRecord(pick, raidDb)) : [];
      var summaryPick = "No raid item known yet";
      if (pick) summaryPick = pick.item;
      else if (slot.id === "off-hand") summaryPick = "Covered by the staff";
      else if (slot.id === "relic") summaryPick = "No Restoration pick";
      var statusHtml = "";
      if (slot.status && slot.status.rank === "raid") {
        statusHtml = '<span class="ss-status"><span class="state raidbis">' + esc(slot.status.word) + "</span></span>";
      } else if (slot.status) {
        statusHtml = statusMarkup(slot.status);
      }
      var bisHtml = slot.pick && slot.standing.text ? '<span class="ss-bis">' + raidBisSpan(slot.standing) + "</span>" : "";
      var summaryNote = noteSentence(slot.summaryNotes);
      var itemNote = noteSentence(slot.itemNotes);
      var comparable = !!slot.pick || slot.id === "relic";
      var altRows = slot.alternatives.map(function (alt) {
        return raidRow(alt.item, owned, index, raidDb, pickParts, false, alt.result, comparable);
      }).join("");
      var altCards = slot.alternatives.map(function (alt) {
        return raidStack(alt.item, owned, index, raidDb, pickParts, alt.result, comparable);
      }).join("");
      var itemNoteHtml = itemNote ? '<p class="note raid-warn">' + esc(itemNote) + "</p>" : "";
      var worn = "";
      if (slot.equipped && (!pick || norm(slot.equipped.item) !== norm(pick.item))) {
        worn = '<p class="note">Wearing ' + itemLink(slot.equipped) + "</p>";
      } else if (slot.covered && slot.coveredBy) {
        worn = '<p class="note">Wearing ' + esc(slot.coveredBy) + ", which covers the off hand.</p>";
      }
      var emptyCopy = slot.empty ? '<p class="note">No raid item known yet.</p>' : "";
      var deskBody = slot.empty
        ? emptyCopy + (slot.blurb ? '<p class="note">' + esc(slot.blurb) + "</p>" : "") + worn
        : (slot.blurb ? '<p class="note">' + esc(slot.blurb) + "</p>" : "") +
          worn +
          itemNoteHtml +
          '<div class="row head raid" aria-hidden="true"><span></span><span>Item</span><span>Source</span><span>Stats</span></div>' +
          (pick ? raidRow(pick, owned, index, raidDb, null, true, null, false) : "") +
          (altRows
            ? '<details class="alts"><summary>' + altCountLabel(slot.alternatives.length) + '</summary><div class="alt-body">' + altRows + "</div></details>"
            : "");
      var pickCard = pick
        ? '<article class="card"><div class="card-head"><h3>' + esc(slot.name) + '</h3><div class="card-status">' +
          (slot.equipped && norm(slot.equipped.item) === norm(pick.item) ? '<span class="tag">Equipped</span>' : "") +
          checkbox(pick, owned) + "</div></div>" +
          '<p class="pick-name">' + itemLink(pick) + setTag(pick, raidDb) + "</p>" +
          '<p class="where">' + esc(pick.where) + '</p><p class="odds-line">' + confirmTag(pick) + "</p>" +
          '<p class="stats">' + statsHtml(pick, raidDb, null) + "</p>" + worn +
          (altCards
            ? '<details class="alts"><summary>' + altCountLabel(slot.alternatives.length) + '</summary><div class="alt-body">' + altCards + "</div></details>"
            : "") +
          "</article>"
        : '<article class="card"><div class="card-head"><h3>' + esc(slot.name) + "</h3></div>" +
          '<p class="note">' + (slot.empty ? "No raid item known yet." : esc(summaryPick)) + "</p>" +
          (slot.blurb ? '<p class="note">' + esc(slot.blurb) + "</p>" : "") +
          worn + itemNoteHtml + altCards + "</article>";
      return (
        '<details class="slot-group" id="raid-slot-' + esc(slot.id) + '"><summary class="slot-sum"><span class="ss-name">' +
        esc(slot.name) + '</span><span class="ss-pick">' + esc(summaryPick) + '</span><span class="ss-meta">' +
        bisHtml + statusHtml + "</span>" +
        (summaryNote ? '<span class="ss-note">' + esc(summaryNote) + "</span>" : "") +
        "</summary>" +
        '<section class="slot desk">' + deskBody + "</section>" +
        '<div class="cards">' + pickCard + "</div></details>"
      );
    }).join("");
    var catalog = new Map();
    (raidGuide.slots || []).forEach(function (slot) {
      listedRaidItems(slot).forEach(function (item) {
        var key = norm(item.item);
        if (!catalog.has(key) || (catalog.get(key).item_id == null && item.item_id != null)) catalog.set(key, item);
      });
    });
    var openIds = [];
    if (sameView) {
      app.querySelectorAll("details[id]").forEach(function (node) { if (node.open) openIds.push(node.id); });
    }
    var firstPaint = !sameView;

    app.className = "";
    app.innerHTML =
      headerHtml("raid", esc(raidGuide.meta.title), model.obtained + "/" + model.total, model.total, model.obtained, "Raid picks obtained") +
      shellOpen("raid", RAID_NAV) +
      '<div id="raid-slots"' + paneAttrs("raid-slots") + ">" +
      '<p class="note raid-updated">Last updated ' + esc(updated) + ".</p>" +
      '<p class="note">' + esc(raidGuide.meta.summary || "") + "</p>" +
      who +
      '<div class="slot-tools"><h2>Slots</h2><span class="tools">' +
      '<button type="button" class="linkish" id="toggle-slots">Open all</button>' +
      '<button type="button" class="linkish" id="clear-checks">Clear checkmarks</button></span></div>' +
      rows + "</div>" +
      renderSets(raidGuide, owned, index, catalog, "raid-sets") +
      '<section class="block" id="raid-changes"' + paneAttrs("raid-changes") + '><h2>Changes</h2><div class="changelog">' +
      (changeBody || '<p class="note">No changes yet.</p>') + "</div></section>" +
      '<p class="foot">Raid checkmarks stay in this browser and are separate from the pre-raid list. Item stats come from data/raid-items.json.</p></div></div>';

    openIds.forEach(function (id) {
      var node = document.getElementById(id);
      if (node) node.open = true;
    });
    bindShell({ openPane: firstPaint });
    app.querySelectorAll('input[type="checkbox"][data-item]').forEach(function (input) {
      input.addEventListener("change", function () {
        owned[input.getAttribute("data-item")] = input.checked;
        saveOwned(owned, RAID_STORAGE_KEY);
        renderRaid(raidGuide, prebisGuide, raidItemDb, prebisItemDb, character, owned);
      });
    });
    var toggle = document.getElementById("toggle-slots");
    if (toggle) {
      var slotFolds = app.querySelectorAll("#raid-slots details.slot-group");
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
        saveOwned(owned, RAID_STORAGE_KEY);
        renderRaid(raidGuide, prebisGuide, raidItemDb, prebisItemDb, character, owned);
      });
    }
    applyWide();
    if (scrollY) window.scrollTo(0, scrollY);
    else if (firstPaint) {
      var deepNode = hashId() ? document.getElementById(hashId()) : null;
      if (deepNode && deepNode.getAttribute("data-pane") !== paneForLocation()) openFromHash(true);
    }
  }

  function balanceLookup(item, balanceDb, sharedDb) {
    return lookupRecord(item, balanceDb) || lookupRecord(item, sharedDb);
  }

  function balanceScoreText(scored) {
    if (!scored) return '<span class="muted">not scored</span>';
    return '<span class="state">' + (Math.round(scored.value * 10) / 10) + "</span>";
  }

  function balanceModel(guide, balanceItemDb, sharedItemDb) {
    var cfg = typeof PrebisScore === "undefined" ? null : PrebisScore.casterConfig(guide);
    var balanceDb = indexItems(balanceItemDb);
    var sharedDb = indexItems(sharedItemDb);
    var slots = (guide.slots || []).map(function (slot) {
      function priced(item) {
        var record = balanceLookup(item, balanceDb, sharedDb);
        var scored = cfg && typeof PrebisScore !== "undefined" ? PrebisScore.scoreCaster(record, cfg) : null;
        return { item: item, score: scored ? Math.round(scored.value * 10) / 10 : null };
      }
      return {
        id: slot.id,
        name: slot.name,
        pick: priced(slot.pick),
        alternatives: (slot.alternatives || []).map(priced)
      };
    });
    return { slots: slots, cfg: cfg };
  }

  function balanceRow(item, owned, index, balanceDb, sharedDb, isPick) {
    var recordDb = balanceLookup(item, balanceDb, sharedDb) ? balanceDb : sharedDb;
    var shown = balanceLookup(item, balanceDb, sharedDb);
    var cfg = page.balanceGuide ? PrebisScore.casterConfig(page.balanceGuide) : null;
    var scored = shown && cfg ? PrebisScore.scoreCaster(shown, cfg) : null;
    var equipped = isEquipped(item, index);
    return (
      '<div class="row raid' + (isPick ? " pick" : "") + '">' +
      '<div class="have">' + checkbox(item, owned) + "</div>" +
      '<div class="name">' + itemLink(item) +
      (equipped ? '<span class="tag">equipped</span>' : "") +
      setTag(item, recordDb) + " " + balanceScoreText(scored) + "</div>" +
      '<div class="where">' + esc(item.where) + '<span class="tag">' + esc(item.cost || "") + "</span></div>" +
      '<div class="stats">' + statsHtml(item, balanceLookup(item, balanceDb, sharedDb) === lookupRecord(item, balanceDb) && lookupRecord(item, balanceDb) ? balanceDb : sharedDb, null) + "</div></div>"
    );
  }

  function balanceStack(item, owned, index, balanceDb, sharedDb) {
    var primary = lookupRecord(item, balanceDb) ? balanceDb : sharedDb;
    var shown = balanceLookup(item, balanceDb, sharedDb);
    var cfg = page.balanceGuide ? PrebisScore.casterConfig(page.balanceGuide) : null;
    var scored = shown && cfg ? PrebisScore.scoreCaster(shown, cfg) : null;
    var equipped = isEquipped(item, index);
    return (
      '<div class="stack">' +
      '<div class="stack-top"><div class="stack-name">' + itemLink(item) +
      (equipped ? '<span class="tag">Equipped</span>' : "") +
      " " + balanceScoreText(scored) +
      '</div><div class="stack-check">' + checkbox(item, owned) + "</div></div>" +
      '<p class="where">' + esc(item.where) + '</p><p class="odds-line"><span class="tag">' + esc(item.cost || "") + "</span></p>" +
      (item.note ? '<p class="note">' + esc(item.note) + "</p>" : "") +
      '<p class="stats">' + statsHtml(item, primary, null) + "</p></div>"
    );
  }

  function renderBalance(guide, balanceItemDb, sharedItemDb, character, owned) {
    var model = balanceModel(guide, balanceItemDb, sharedItemDb);
    var balanceDb = indexItems(balanceItemDb);
    var sharedDb = indexItems(sharedItemDb);
    var index = equippedIndex(character);
    var sameView = app.dataset.view === "balance";
    var scrollY = rememberScroll(viewKey());
    app.dataset.view = "balance";
    document.title = guide.meta && guide.meta.title ? guide.meta.title : "Balance";
    var got = 0;
    model.slots.forEach(function (slot) { if (isObtained(slot.pick.item, owned, index)) got += 1; });
    var rows = model.slots.map(function (slot) {
      var pick = slot.pick.item;
      var altRows = slot.alternatives.map(function (alt) {
        return balanceRow(alt.item, owned, index, balanceDb, sharedDb, false);
      }).join("");
      var altCards = slot.alternatives.map(function (alt) {
        return balanceStack(alt.item, owned, index, balanceDb, sharedDb);
      }).join("");
      var desk = '<p class="note">' + esc(pick.note || "") + "</p>" +
        '<div class="row head raid" aria-hidden="true"><span></span><span>Item</span><span>Source</span><span>Stats</span></div>' +
        balanceRow(pick, owned, index, balanceDb, sharedDb, true) +
        (altRows ? '<details class="alts"><summary>' + altCountLabel(slot.alternatives.length) + '</summary><div class="alt-body">' + altRows + "</div></details>" : "");
      var card = '<article class="card"><div class="card-head"><h3>' + esc(slot.name) + '</h3><div class="card-status">' +
        checkbox(pick, owned) + "</div></div>" +
        '<p class="pick-name">' + itemLink(pick) + " " +
        balanceScoreText(slot.pick.score == null ? null : { value: slot.pick.score }) + "</p>" +
        '<p class="where">' + esc(pick.where) + '</p><p class="odds-line"><span class="tag">' + esc(pick.cost || "") + "</span></p>" +
        '<p class="note">' + esc(pick.note || "") + "</p>" +
        '<p class="stats">' + statsHtml(pick, lookupRecord(pick, balanceDb) ? balanceDb : sharedDb, null) + "</p>" +
        (altCards ? '<details class="alts"><summary>' + altCountLabel(slot.alternatives.length) + '</summary><div class="alt-body">' + altCards + "</div></details>" : "") +
        "</article>";
      return '<details class="slot-group" id="balance-slot-' + esc(slot.id) + '"><summary class="slot-sum"><span class="ss-name">' +
        esc(slot.name) + '</span><span class="ss-pick">' + esc(pick.item) + " · " + esc(pick.cost || "") + "</span></summary>" +
        '<section class="slot desk">' + desk + "</section>" +
        '<div class="cards">' + card + "</div></details>";
    }).join("");
    var enchantRows = (guide.enchants || []).map(function (row) {
      return "<li><strong>" + esc(row.slot) + ".</strong> " + esc(row.enchant) + " (" + esc(row.effect) + "). " +
        esc(row.cost) + ". " + esc(row.note) + "</li>";
    }).join("");
    var weight = guide.scoring && guide.scoring.weights;
    var weightLine = weight
      ? "Spell damage " + weight.spell_damage + ", nature damage " + weight.nature_damage +
        ", arcane damage " + weight.arcane_damage + ", spell hit " + weight.spell_hit_pct +
        ", 1% spell crit " + weight.spell_crit_pct + ", intellect " + weight.intellect + "."
      : "";
    var sources = ((guide.scoring && guide.scoring.sources) || []).map(function (src) {
      return '<li><a href="' + esc(src.url) + '" target="_blank" rel="noopener noreferrer">' + esc(src.name) + "</a>. " + esc(src.used_for) + "</li>";
    }).join("");
    var tier = guide.tier05 || {};
    var tierSources = (tier.sources || []).map(function (src) {
      return '<li><a href="' + esc(src.url) + '" target="_blank" rel="noopener noreferrer">' + esc(src.name) + "</a></li>";
    }).join("");
    var setLine = (guide.sets || []).map(function (set) {
      return esc(set.name) + ": " + esc(set.bonus) + ". " + esc(set.note || "");
    }).join(" ");
    var openIds = [];
    if (sameView) app.querySelectorAll("details[id]").forEach(function (node) { if (node.open) openIds.push(node.id); });
    var firstPaint = !sameView;
    app.className = "";
    app.innerHTML =
      headerHtml("balance", esc(guide.meta.title), got + "/" + model.slots.length, model.slots.length, got, "Balance picks obtained") +
      shellOpen("balance", BALANCE_NAV) +
      '<div id="balance-slots"' + paneAttrs("balance-slots") + ">" +
      '<p class="note">' + esc(guide.meta.summary || "") + "</p>" +
      '<p class="note">' + esc(guide.meta.total_note || "") + "</p>" +
      (setLine ? '<p class="note">' + setLine + "</p>" : "") +
      '<div class="slot-tools"><h2>Slots</h2><span class="tools">' +
      '<button type="button" class="linkish" id="toggle-slots">Open all</button>' +
      '<button type="button" class="linkish" id="clear-checks">Clear checkmarks</button></span></div>' +
      rows + "</div>" +
      '<section class="block" id="balance-enchants"' + paneAttrs("balance-enchants") + "><h2>Enchants</h2><ul>" +
      enchantRows + "</ul></section>" +
      '<section class="block" id="balance-notes"' + paneAttrs("balance-notes") + "><h2>Notes</h2>" +
      '<p class="note">' + esc(weightLine) + " " + esc((guide.scoring && guide.scoring.note) || "") + "</p>" +
      "<ul>" + sources + "</ul>" +
      '<h2>Tier 0.5</h2><p class="note">' + esc(tier.summary || "") + "</p>" +
      '<p class="note">' + esc(tier.confirmed || "") + "</p>" +
      '<p class="note">' + esc(tier.unconfirmed || "") + "</p>" +
      "<ul>" + tierSources + "</ul></section>" +
      '<p class="foot">Balance checkmarks stay in this browser. They are separate from the Restoration lists. Prices are Normal Horde US auction minimums from AHledger on 11 Dec 2026.</p></div></div>';
    openIds.forEach(function (id) {
      var node = document.getElementById(id);
      if (node) node.open = true;
    });
    bindShell({ openPane: firstPaint });
    app.querySelectorAll('input[type="checkbox"][data-item]').forEach(function (input) {
      input.addEventListener("change", function () {
        owned[input.getAttribute("data-item")] = input.checked;
        saveOwned(owned, BALANCE_STORAGE_KEY);
        renderBalance(guide, balanceItemDb, sharedItemDb, character, owned);
      });
    });
    var toggle = document.getElementById("toggle-slots");
    if (toggle) {
      var slotFolds = app.querySelectorAll("#balance-slots details.slot-group");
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
        saveOwned(owned, BALANCE_STORAGE_KEY);
        renderBalance(guide, balanceItemDb, sharedItemDb, character, owned);
      });
    }
    applyWide();
    if (scrollY) window.scrollTo(0, scrollY);
    else if (firstPaint) {
      var deepNode = hashId() ? document.getElementById(hashId()) : null;
      if (deepNode && deepNode.getAttribute("data-pane") !== paneForLocation()) openFromHash(true);
    }
  }

  function renderBalanceShell(message) {
    app.dataset.view = "balance";
    renderedView = "";
    app.className = "";
    document.title = "Balance Druid — affordable set";
    app.innerHTML =
      headerHtml("balance", "Balance Druid — affordable set", "", 0, 0, "Balance picks obtained") +
      shellOpen("balance", BALANCE_NAV) +
      '<p class="loading">' + esc(message) + "</p></div></div>";
    bindShell({ scroll: false });
  }

  function loadBalanceData() {
    if (page.balanceGuide && page.balanceItems) return Promise.resolve(page);
    if (!page.balanceLoading) {
      page.balanceLoading = Promise.all([
        fetchJson("data/balance.json").then(function (response) {
          if (!response.ok) throw new Error("Could not load data/balance.json");
          return response.json();
        }),
        fetchJson("data/balance-items.json").then(function (response) {
          if (!response.ok) throw new Error("Could not load data/balance-items.json");
          return response.json();
        })
      ]).then(function (results) {
        page.balanceGuide = results[0];
        page.balanceItems = results[1];
        return page;
      });
    }
    return page.balanceLoading;
  }

  function showBalance() {
    var token = ++viewToken;
    if (!page.balanceGuide || !page.balanceItems) renderBalanceShell("Loading the Balance list…");
    loadBalanceData().then(function () {
      if (token !== viewToken) return;
      if (!isBalanceHash()) return;
      renderBalance(page.balanceGuide, page.balanceItems, page.items, page.character, loadOwned(BALANCE_STORAGE_KEY));
    }).catch(function (err) {
      if (token !== viewToken) return;
      if (!isBalanceHash()) return;
      page.balanceLoading = null;
      renderBalanceShell(err && err.message ? err.message : "The Balance list failed to load.");
    });
  }

  function renderRaidShell(message) {
    app.dataset.view = "raid";
    renderedView = "";
    app.className = "";
    document.title = "Restoration Druid Raid BiS — WoW Forever";
    app.innerHTML =
      headerHtml("raid", "Restoration Druid Raid BiS — WoW Forever", "", 0, 0, "Raid picks obtained") +
      shellOpen("raid", RAID_NAV) +
      '<p class="loading">' + esc(message) + "</p></div></div>";
    bindShell({ scroll: false });
  }

  function loadRaidData() {
    if (page.raidGuide && page.raidItems) return Promise.resolve(page);
    if (!page.raidLoading) {
      page.raidLoading = Promise.all([
        fetchJson("data/raidbis.json").then(function (response) {
          if (!response.ok) throw new Error("Could not load data/raidbis.json");
          return response.json();
        }),
        fetchJson("data/raid-items.json").then(function (response) {
          if (!response.ok) throw new Error("Could not load data/raid-items.json");
          return response.json();
        })
      ]).then(function (results) {
        page.raidGuide = results[0];
        page.raidItems = results[1];
        return page;
      });
    }
    return page.raidLoading;
  }

  function showPrebis() {
    render(page.guide, page.character, page.items, page.owned);
  }

  function showRaid() {
    var token = ++viewToken;
    if (!page.raidGuide || !page.raidItems) renderRaidShell("Loading the raid list…");
    loadRaidData().then(function () {
      if (token !== viewToken) return;
      if (!isRaidHash()) return;
      renderRaid(page.raidGuide, page.guide, page.raidItems, page.items, page.character, loadOwned(RAID_STORAGE_KEY));
    }).catch(function (err) {
      if (token !== viewToken) return;
      if (!isRaidHash()) return;
      page.raidLoading = null;
      renderRaidShell(err && err.message ? err.message : "The raid list failed to load.");
    });
  }

  function routeHash() {
    if (!page.guide) return;
    setMenu(false);
    if (isBalanceHash()) {
      if (app.dataset.view === "balance" && page.balanceGuide && page.balanceItems && app.querySelector("#panel-balance [data-pane]")) {
        applyPane({ scroll: true });
        return;
      }
      showBalance();
      return;
    }
    if (isRaidHash()) {
      if (app.dataset.view === "raid" && page.raidGuide && page.raidItems && app.querySelector("#panel-raid [data-pane]")) {
        applyPane({ scroll: true });
        return;
      }
      showRaid();
      return;
    }
    viewToken += 1;
    if (app.dataset.view !== "prebis") showPrebis();
    else applyPane({ scroll: true });
  }

  function scoringSetNames() {
    var names = [];
    scoring.sets.forEach(function (set) {
      if (names.indexOf(set.name) === -1) names.push(set.name);
    });
    return names;
  }

  if (!hasDocument && typeof globalThis !== "undefined") {
    globalThis.PrebisSlots = {
      summarize: summarizeCharacter,
      statusRank: statusRank,
      enchantViews: enchantViews,
      scoringSetNames: scoringSetNames,
      enchantableSlotIds: enchantableSlotIds,
      glanceEnchantHtml: glanceEnchantHtml
    };
    globalThis.PrebisRaid = {
      model: raidModel,
      storageKey: RAID_STORAGE_KEY,
      prebisStorageKey: STORAGE_KEY
    };
    globalThis.PrebisBalance = {
      model: balanceModel,
      storageKey: BALANCE_STORAGE_KEY
    };
  }

  if (app) {
  WIDE.addEventListener("change", applyWide);
  window.addEventListener("hashchange", routeHash);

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
    page.guide = results[0];
    page.character = results[1];
    page.items = results[2];
    page.owned = loadOwned();
    routeHash();
  }).catch(function (err) {
    app.className = "error";
    app.textContent = err && err.message ? err.message : "The list failed to load.";
  });
  }
})();
