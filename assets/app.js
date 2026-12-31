(function () {
  "use strict";

  var STORAGE_KEY = "wow-forever-prebis:have";
  var RAID_STORAGE_KEY = "wow-forever-prebis:raid-have";
  var BALANCE_STORAGE_KEY = "wow-forever-prebis:balance-have";
  var CONSUMABLE_HAVE_KEY = "wow-forever-prebis:consumables-have";
  var CONSUMABLE_PLAN_KEY = "wow-forever-prebis:consumables-plan";
  var hasDocument = typeof document !== "undefined";
  var app = hasDocument ? document.getElementById("app") : null;
  var WIDE = hasDocument && typeof window.matchMedia === "function"
    ? window.matchMedia("(min-width: 900px)")
    : { matches: false, addEventListener: function () {} };
  var scoring = { cfg: null, sets: new Map() };
  var glanceView = { sort: "slot", dir: "asc", location: "" };
  var glanceFocus = "";
  var raidUpgradeView = { raid: "", hideOwned: false, focus: "" };
  var page = { guide: null, character: null, items: null, owned: null, raidGuide: null, raidItems: null, balanceGuide: null, balanceItems: null };
  var renderedView = "";
  var viewToken = 0;
  var menuOpen = false;
  var headerSyncBound = false;
  var linkDb = null;
  var linkDb2 = null;
  var NAV_WIDE = hasDocument && typeof window.matchMedia === "function"
    ? window.matchMedia("(min-width: 1100px)")
    : { matches: false, addEventListener: function () {} };
  var PREBIS_NAV = [
    ["glance", "At a glance"],
    ["weights", "Weights"],
    ["character", "Character"],
    ["about", "How to read"],
    ["slots", "Slots"],
    ["sets", "Sets"],
    ["plan", "Plan"],
    ["enchants", "Enchants"],
    ["consumables", "Consumables"],
    ["notes", "Notes"],
    ["sources", "Sources"],
    ["changelog", "Changes"]
  ];
  var RAID_NAV = [
    ["raid-slots", "Slots"],
    ["raid-upgrades", "Upgrades"],
    ["raid-weights", "Weights"],
    ["raid-sets", "Sets"],
    ["raid-changes", "Changes"]
  ];
  var RAID_CATALOG = [
    { id: "hyjal-summit", name: "Hyjal Summit" },
    { id: "barrow-deeps", name: "Barrow Deeps" },
    { id: "onyxias-lair", name: "Onyxia's Lair" }
  ];
  var BALANCE_NAV = [
    ["balance-slots", "Slots"],
    ["balance-weights", "Weights"],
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

  function qualityKey(source) {
    var q = String(source && source.quality || "").toLowerCase();
    if (q === "poor" || q === "common" || q === "uncommon" || q === "rare" || q === "epic" || q === "legendary") return q;
    return "";
  }

  function qualityClass(source) {
    var key = qualityKey(source);
    return key ? "q-" + key : "";
  }

  function itemQualitySource(item) {
    if (!item) return null;
    var rec = (linkDb && lookupRecord(item, linkDb)) || (linkDb2 && lookupRecord(item, linkDb2)) || null;
    if (rec && rec.quality) return rec;
    if (item.quality) return item;
    return rec;
  }

  function itemLink(item) {
    var name = item.item || item.name;
    var id = item.item_id;
    var src = itemQualitySource({ item: name, item_id: id, quality: item && item.quality });
    var q = qualityClass(src);
    var key = qualityKey(src);
    var attrs = ' href="' + esc(itemUrl({ item: name, item_id: id })) + '" target="_blank" rel="noopener noreferrer"';
    if (q) attrs += ' class="' + q + '"';
    if (key) attrs += ' data-quality="' + key + '"';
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

  // Set bonus a swap turns off or on. itemSets and refSets can differ when the two pieces
  // come from different lists. A set with no picks is absent from setIndex, so it adds nothing.
  function setAdjust(item, ref, itemSets, refSets, cfg) {
    var refSet = ref && refSets ? refSets.get(norm(ref.item)) : null;
    var altSet = item && itemSets ? itemSets.get(norm(item.item)) : null;
    var adjust = 0;
    var estimate = false;
    var notes = [];
    var active = { cfg: cfg };
    if (refSet && altSet !== refSet && isSetPick(refSet, ref)) {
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
    return { adjust: adjust, estimate: estimate, notes: notes };
  }

  // Score of an item against a reference pick, after the set bonuses a swap would turn off or on.
  // ctx, when passed, is a separate {cfg, sets} so another list cannot change the pre-raid scores.
  function compare(item, ref, db, ctx) {
    var active = ctx || scoring;
    var base = PrebisScore.score(lookupRecord(ref, db), active.cfg);
    var alt = PrebisScore.score(lookupRecord(item, db), active.cfg);
    if (!base || !alt) return null;
    var adj = setAdjust(item, ref, active.sets, active.sets, active.cfg);
    var estimate = alt.estimate || base.estimate || adj.estimate;
    return {
      ratio: (alt.value + adj.adjust) / base.value,
      estimate: estimate,
      notes: adj.notes,
      title: "Score " + alt.value.toFixed(1) + (adj.adjust ? (adj.adjust > 0 ? " + " : " − ") + Math.abs(adj.adjust).toFixed(1) + " set" : "") + " vs " + base.value.toFixed(1) + " for " + ref.item + (estimate ? ". Includes estimates." : ".")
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
      ", mp5 " + esc(w.mp5) + ", 1% crit " + esc(w.crit_pct) + src + ". " + esc(s.note || "") +
      ' <a href="#weights">Weights</a> shows the full calculation.</p>'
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
      "</div>" +
      (item.notes ? '<p class="item-note">' + esc(item.notes) + "</p>" : "") +
      "</div>"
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
    var bits = [];
    if (character.level != null) bits.push("<li>Level " + esc(character.level) + "</li>");
    if (character.region) bits.push("<li>" + esc(character.region) + "</li>");
    if (character.ruleset) bits.push("<li>" + esc(character.ruleset) + "</li>");
    bits.push("<li>Last sync " + esc(character.synced_at ? formatSync(character.synced_at) : "not recorded") + "</li>");
    var armory = character.armory
      ? '<a href="' + esc(character.armory) + '" target="_blank" rel="noopener noreferrer">Armory</a>'
      : "";
    return (
      '<section class="block sheet" id="character"' + paneAttrs("character") + ">" +
      "<h2>" + esc(character.name) + "</h2><ul class=\"meta\">" +
      bits.join("") +
      "</ul>" +
      (specs ? '<ul class="specs">' + specs + "</ul>" : "") +
      '<p class="note">' +
      armory +
      (armory ? " · " : "") +
      "Blizzard updates equipped gear on logout, so a sync can lag the current session.</p></section>"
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

  function looseName(value) {
    return norm(value).replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  }

  function enchantsAreTracked(wearing) {
    var tracked = false;
    if (!wearing) return false;
    wearing.forEach(function (entry) {
      if (entry && Object.prototype.hasOwnProperty.call(entry, "enchant")) tracked = true;
    });
    return tracked;
  }

  function bestEnchant(guide, slotId, hand) {
    var found = null;
    ((guide.enchants && guide.enchants.rows) || []).forEach(function (row) {
      if (row.slot_id === slotId) found = row;
    });
    if (!found || !scoring.cfg) return null;
    var ranked = rankEnchantOptions(found, scoring.cfg, hand || primaryEnchantHand(found));
    return ranked.length ? ranked[0] : null;
  }

  function wornHasBestEnchant(worn, best) {
    if (!worn || !best) return false;
    var have = looseName(enchantName(worn.enchant));
    var want = looseName(best.enchant);
    if (!have || !want) return false;
    return have === want || want.indexOf(have) === 0 || have.indexOf(want) === 0;
  }

  function wornIsPick(worn, pick) {
    if (!worn || !pick || !worn.name) return false;
    if (worn.item_id != null && pick.item_id != null && Number(worn.item_id) === Number(pick.item_id)) return true;
    return norm(worn.name) === norm(pick.item);
  }

  function meterHtml(now, max, label) {
    var pct = max ? Math.max(0, Math.min(100, Math.round((now / max) * 100))) : 0;
    return '<div class="meter" role="progressbar" aria-valuemin="0" aria-valuemax="' + max + '" aria-valuenow="' + now +
      '" aria-label="' + esc(label) + '"><span style="width:' + pct + '%"></span></div>';
  }

  function metricHtml(area, kicker, numberHtml, sub, bar) {
    return '<article class="metric' + (area === "m4" ? " metric-score" : "") + '" style="grid-area:' + area + '">' +
      '<p class="metric-k">' + esc(kicker) + "</p>" +
      '<p class="metric-n">' + numberHtml + "</p>" +
      (bar || "") +
      '<p class="metric-sub">' + sub + "</p></article>";
  }

  function countHtml(now, max) {
    if (max == null) return esc(String(now));
    return esc(String(now)) + '<span class="metric-of">/' + esc(String(max)) + "</span>";
  }

  function buildProgress(guide, character, db, owned) {
    var wearing = wearingBySlot(character);
    var assignment = assignmentFor(guide, owned || {}, equippedIndex(character));
    var tracked = enchantsAreTracked(wearing);
    var held = mainHandHeld(wearing, db);
    var slots = guide.slots || [];
    var prebis = 0;
    var covered = 0;
    var enchantDenom = 0;
    var enchanted = 0;
    var full = 0;
    var pctSum = 0;
    var pctCount = 0;
    var unpriced = 0;
    var upgrades = [];
    var farmMap = {};

    slots.forEach(function (slot) {
      var status = fillStatus(slot, assignment);
      if (status.rank === "prebis") prebis += 1;
      if (status.rank !== "open") covered += 1;
      var twoHandOff = slot.id === "off-hand" && held && held.twoHand;
      var hand = slot.id === "main-hand" ? equippedWeaponHand(held) : "";
      var best = tracked && !twoHandOff ? bestEnchant(guide, slot.id, hand) : null;
      var worn = wearing.get(slot.id);
      var hasEnchant = !!(best && wornHasBestEnchant(worn, best));
      if (best) {
        enchantDenom += 1;
        if (hasEnchant) enchanted += 1;
        if (status.rank === "prebis" && wornIsPick(worn, slot.pick) && hasEnchant) full += 1;
      }
      var standing = equippedStanding(slot, guide, wearing, db);
      if (standing.state === "covered") {
        // The weapon percent already stands for both hands.
      } else if (standing.state === "score" && standing.pct != null) {
        pctSum += standing.pct;
        pctCount += 1;
      } else if (standing.state === "empty") {
        pctSum += 0;
        pctCount += 1;
      } else if (standing.state === "unpriced") {
        unpriced += 1;
      }
      if (status.rank === "prebis" || twoHandOff || !slot.pick) return;
      var loc = itemLocation(slot.pick.where, slot.pick.odds);
      if (!farmMap[loc]) farmMap[loc] = [];
      farmMap[loc].push({ section: slot.section || slot.id, slot: slot.name });
      var gap = null;
      var gapText = "";
      if (standing.state === "score" && standing.pct != null) {
        gap = Math.max(0, 100 - standing.pct);
        gapText = gap + "% short";
      } else if (standing.state === "empty") {
        gap = 100;
        gapText = "empty";
      } else if (standing.state === "unpriced") {
        gap = 40;
        gapText = "not priced";
      }
      if (gap == null || (standing.state === "score" && gap <= 0)) return;
      upgrades.push({
        section: slot.section || slot.id,
        slot: slot.name,
        pick: slot.pick,
        location: loc,
        gap: gap,
        gapText: gapText,
        difficulty: slot.pick.difficulty || ""
      });
    });

    upgrades.sort(function (a, b) { return b.gap - a.gap || a.slot.localeCompare(b.slot); });
    var farms = Object.keys(farmMap).map(function (name) {
      return { name: name || "Other", items: farmMap[name] };
    });
    farms.sort(function (a, b) { return b.items.length - a.items.length || a.name.localeCompare(b.name); });
    return {
      total: slots.length,
      prebis: prebis,
      covered: covered,
      enchantTracked: tracked,
      enchantDenom: enchantDenom,
      enchanted: enchanted,
      full: full,
      avg: pctCount ? Math.round(pctSum / pctCount) : null,
      pctCount: pctCount,
      unpriced: unpriced,
      upgrades: upgrades.slice(0, 4),
      farms: farms
    };
  }

  function statBit(html) {
    return '<span class="stat-bit">' + html + "</span>";
  }

  function headerStats(progress) {
    if (!progress) return "";
    var bits = [statBit("<b>" + progress.prebis + "/" + progress.total + "</b> pre-BiS item")];
    bits.push(statBit(progress.enchantTracked
      ? "<b>" + progress.enchanted + "/" + progress.enchantDenom + "</b> BiS enchant"
      : "enchants not in the sync"));
    if (progress.enchantTracked) bits.push(statBit("<b>" + progress.full + "/" + progress.enchantDenom + "</b> complete"));
    return bits.join("");
  }

  function renderBoard(progress) {
    if (!progress) return "";
    var enchNum = progress.enchantTracked ? countHtml(progress.enchanted, progress.enchantDenom) : "—";
    var enchSub = progress.enchantTracked
      ? "Wearing the highest-scoring enchant for that slot."
      : "This character file does not record enchants.";
    var fullNum = progress.enchantTracked ? countHtml(progress.full, progress.enchantDenom) : "—";
    var fullSub = "The pre-BiS piece is worn, and it has that enchant.";
    var avg = progress.avg == null ? "—" : progress.avg + "%";
    var avgSub = progress.avg == null
      ? "No priced slot to average."
      : "Average of " + progress.pctCount + " slot percent" + (progress.pctCount === 1 ? "" : "s") +
        ". Empty counts as 0." + (progress.unpriced ? " " + progress.unpriced + " not priced." : "");
    var ring = progress.avg == null ? "" : '<div class="ring" style="--p:' + progress.avg +
      '" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + progress.avg +
      '" aria-label="Average percent of pre-BiS"><b>' + progress.avg + "%</b></div>";
    var upgrades = progress.upgrades.length
      ? "<ol class=\"next-list\">" + progress.upgrades.map(function (row) {
        return "<li><a class=\"next-slot\" href=\"#slot-" + esc(row.section) + "\">" + esc(row.slot) + "</a>" +
          '<span class="next-item">' + itemLink(row.pick) + "</span>" +
          '<span class="next-gap">' + esc(row.gapText) + "</span>" +
          '<span class="next-loc">' + esc(row.location) + "</span>" +
          diffMarkup(row.difficulty) + "</li>";
      }).join("") + "</ol>"
      : '<p class="note">Every open slot is already at the pre-BiS score.</p>';
    var farms = progress.farms.length
      ? '<ul class="farm-list">' + progress.farms.map(function (group) {
        var links = group.items.map(function (item) {
          return '<a href="#slot-' + esc(item.section) + '">' + esc(item.slot) + "</a>";
        }).join("");
        return '<li><span class="farm-count">' + group.items.length + '</span><span class="farm-name">' + esc(group.name) +
          '</span><span class="farm-slots">' + links + "</span></li>";
      }).join("") + "</ul>"
      : '<p class="note">Every slot is the pre-BiS pick.</p>';
    return '<div class="board" aria-label="Pre-BiS progress">' +
      metricHtml("m1", "Pre-BiS item", countHtml(progress.prebis, progress.total), "Slots whose pick is worn or checked.", meterHtml(progress.prebis, progress.total, "Slots with the pre-BiS item")) +
      metricHtml("m2", "BiS enchant", enchNum, enchSub, progress.enchantTracked ? meterHtml(progress.enchanted, progress.enchantDenom, "Slots with the BiS enchant") : "") +
      metricHtml("m3", "Item and enchant", fullNum, fullSub, progress.enchantTracked ? meterHtml(progress.full, progress.enchantDenom, "Slots with the pre-BiS item and the BiS enchant") : "") +
      metricHtml("m4", "Score vs pre-BiS", avg, avgSub, (progress.avg == null ? "" : meterHtml(progress.avg, 100, "Average percent of pre-BiS")) + ring) +
      '<section class="next-up" style="grid-area:next"><h2>Next upgrades</h2>' + upgrades + "</section>" +
      '<section class="farm" style="grid-area:farm"><h2>Still to farm</h2>' + farms + "</section>" +
      '<p class="board-foot">Listed piece worn or checked: ' + progress.covered + "/" + progress.total +
      ". Pre-BiS means that slot's pick, not an alternative. Rings and trinkets need two different items.</p></div>";
  }

  function raidSlug(text) {
    return String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "source";
  }

  function raidCatalog(guide) {
    var names = guide && guide.meta && Array.isArray(guide.meta.raids) ? guide.meta.raids.filter(Boolean) : [];
    if (!names.length) return RAID_CATALOG.slice();
    return names.map(function (name) {
      var known = null;
      RAID_CATALOG.forEach(function (raid) {
        if (raid.name === name) known = raid;
      });
      return known || { id: raidSlug(name), name: String(name) };
    });
  }

  function mentionedRaids(where, catalog) {
    var text = String(where || "");
    var hits = [];
    function add(raid) {
      if (!raid || !raid.name) return;
      if (hits.some(function (hit) { return hit.id === raid.id; })) return;
      hits.push(raid);
    }
    (catalog || []).forEach(function (raid) {
      if (text.toLowerCase().indexOf(String(raid.name).toLowerCase()) !== -1) add(raid);
    });
    function byPattern(re) {
      return (catalog || []).filter(function (raid) { return re.test(raid.name); })[0];
    }
    if (/hyjal/i.test(text)) add(byPattern(/hyjal/i));
    if (/barrow/i.test(text)) add(byPattern(/barrow/i));
    if (/onyxia/i.test(text)) add(byPattern(/onyxia/i));
    return hits;
  }

  function raidBucket(hits) {
    if (hits.length > 1) return { id: "several", name: "Several raids" };
    if (hits.length === 1) return { id: hits[0].id, name: hits[0].name };
    return { id: "unpinned", name: "Source not pinned" };
  }

  // Non-raid sources named on the all-sources list. Raid names win when both appear.
  function outsideSource(where) {
    var text = String(where || "");
    if (/alterac valley|frostwolf|stormpike/i.test(text)) {
      return { id: "alterac-valley", name: "Alterac Valley", kind: "reputation", boss: "Alterac Valley" };
    }
    if (/rank 14|high warlord|grand marshal/i.test(text)) {
      return { id: "pvp-rank", name: "PvP rank", kind: "pvp", boss: "Rank 14" };
    }
    if (/rank \d+|emboldened|warlord's refuge|kodohide/i.test(text)) {
      return { id: "pvp-rank", name: "PvP rank", kind: "pvp", boss: "PvP rank" };
    }
    if (/warsong|arathi|darkspear islands/i.test(text)) {
      return { id: "battleground", name: "Battleground reputation", kind: "reputation", boss: "Battleground reputation" };
    }
    if (/world drop/i.test(text)) {
      return { id: "world-drop", name: "World drop", kind: "world", boss: "World drop" };
    }
    if (/leatherworking|tailoring|enchanting|blacksmithing|\bcrafted\b|\bpattern:/i.test(text)) {
      return { id: "crafted", name: "Crafted", kind: "craft", boss: "Crafted" };
    }
    if (/darkmoon/i.test(text)) {
      return { id: "darkmoon", name: "Darkmoon Faire", kind: "quest", boss: "Darkmoon Faire" };
    }
    if (/scholomance|stratholme|dire maul|blackrock|sunken temple|maraudon|blackmaw|zul'farrak|scarlet|drowned city/i.test(text)) {
      return { id: "dungeon", name: "Dungeon", kind: "dungeon", boss: "Dungeon" };
    }
    if (/quest/i.test(text)) {
      return { id: "quest", name: "Quest", kind: "quest", boss: "Quest" };
    }
    if (/reputation|exalted|revered|honored|pix xizzix/i.test(text)) {
      return { id: "reputation", name: "Reputation", kind: "reputation", boss: "Reputation" };
    }
    return null;
  }

  function mergeItemDb(primary, secondary) {
    var merged = indexItems(secondary);
    var top = indexItems(primary);
    top.byId.forEach(function (record, id) { merged.byId.set(id, record); });
    top.byName.forEach(function (record, name) { merged.byName.set(name, record); });
    return merged;
  }

  function cleanBoss(clause, raidName) {
    var body = String(clause || "").trim().replace(/^Tier token:\s*/i, "");
    body = body.replace(/\s*\([^)]*\)\s*$/, "");
    if (raidName) {
      var escaped = raidName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      body = body.replace(new RegExp(escaped, "ig"), " ");
    }
    return body.replace(/^[\s,:;\-–—]+|[\s,:;\-–—]+$/g, "").replace(/\s{2,}/g, " ").trim();
  }

  // Raid and boss (or trash / quest / unknown) taken from a raidbis `where` string.
  // The first clause is the drop. A later clause stays in the source line on the row.
  function raidDropSource(where, guide) {
    var text = String(where || "").trim();
    var hits = mentionedRaids(text, raidCatalog(guide));
    var outside = hits.length ? null : outsideSource(text);
    var bucket = outside ? { id: outside.id, name: outside.name } : raidBucket(hits);
    var kind = outside ? outside.kind : "boss";
    var boss = outside ? outside.boss : "";
    if (/\btrash\b/i.test(text)) {
      kind = "trash";
      boss = "Trash";
    } else if (/quest/i.test(text)) {
      kind = "quest";
      var named = /:\s*(.+?)\s+quest\b/i.exec(text.split(";")[0]);
      boss = named ? named[1].trim() + " quest" : "Quest";
    } else if (/boss not yet known/i.test(text)) {
      kind = "unknown";
      boss = "Boss not yet known";
    } else if (/boss not yet confirmed/i.test(text)) {
      kind = "unknown";
      boss = "Boss not yet confirmed";
    } else {
      var raidName = bucket.id === "several" || bucket.id === "unpinned" ? "" : bucket.name;
      boss = cleanBoss(text.split(";")[0], raidName);
      if (!boss) boss = "Source not named";
    }
    return {
      raidId: bucket.id,
      raidName: bucket.name,
      boss: boss,
      bossId: raidSlug(boss),
      kind: kind
    };
  }

  function raidGroupName(where) {
    var hits = mentionedRaids(where, RAID_CATALOG);
    if (hits.length > 1) return "Several raids";
    if (hits.length === 1) return hits[0].name;
    var outside = outsideSource(where);
    if (outside) return outside.name;
    return "Source not pinned";
  }

  function buildRaidProgress(model) {
    var groups = {};
    var warns = [];
    var pctSum = 0;
    var pctN = 0;
    model.slots.forEach(function (slot) {
      if (slot.standing && (slot.standing.kind === "score" || slot.standing.kind === "hi") && slot.standing.pct != null) {
        pctSum += slot.standing.pct;
        pctN += 1;
      }
      var notes = (slot.summaryNotes || []).concat(slot.itemNotes || []);
      if (notes.length) warns.push({ id: slot.id, name: slot.name, notes: notes });
      if (!slot.pick || (slot.status && slot.status.rank === "raid")) return;
      var raid = raidGroupName(slot.pick.where);
      if (!groups[raid]) groups[raid] = [];
      groups[raid].push({ id: slot.id, name: slot.name, item: slot.pick.item });
    });
    var list = Object.keys(groups).map(function (name) { return { name: name, items: groups[name] }; });
    list.sort(function (a, b) { return b.items.length - a.items.length || a.name.localeCompare(b.name); });
    return {
      obtained: model.obtained,
      total: model.total,
      avg: pctN ? Math.round(pctSum / pctN) : null,
      warns: warns,
      groups: list
    };
  }

  function raidHeaderStats(info) {
    if (!info) return "";
    var bits = [statBit("<b>" + info.obtained + "/" + info.total + "</b> raid picks")];
    if (info.avg != null) bits.push(statBit("<b>" + info.avg + "%</b> avg of raid pick"));
    if (info.warns && info.warns.length) bits.push(statBit("<b>" + info.warns.length + "</b> scored under a pre-raid or worn piece"));
    return bits.join("");
  }

  function renderRaidBoard(info) {
    if (!info) return "";
    var left = Math.max(0, info.total - info.obtained);
    var groups = info.groups.length
      ? '<ul class="farm-list">' + info.groups.map(function (group) {
        var links = group.items.map(function (item) {
          return '<a href="#raid-slot-' + esc(item.id) + '">' + esc(item.name) + "</a>";
        }).join("");
        return '<li><span class="farm-count">' + group.items.length + '</span><span class="farm-name">' + esc(group.name) +
          '</span><span class="farm-slots">' + links + "</span></li>";
      }).join("") + "</ul>"
      : '<p class="note">Every listed raid pick is obtained.</p>';
    var warns = info.warns.length
      ? "<ul class=\"warn-list\">" + info.warns.map(function (row) {
        return '<li><a href="#raid-slot-' + esc(row.id) + '">' + esc(row.name) + "</a> " + esc(row.notes.join(" ")) + "</li>";
      }).join("") + "</ul>"
      : '<p class="note">No raid pick scores under the pre-raid pick or the equipped item.</p>';
    var avg = info.avg == null ? "—" : info.avg + "%";
    var ring = info.avg == null ? "" : '<div class="ring" style="--p:' + info.avg +
      '" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + info.avg +
      '" aria-label="Average percent of the raid pick"><b>' + info.avg + "%</b></div>";
    return '<div class="board" aria-label="Raid BiS progress">' +
      metricHtml("m1", "Raid pick", countHtml(info.obtained, info.total), "Slots whose raid pick is worn or checked.", meterHtml(info.obtained, info.total, "Raid picks obtained")) +
      metricHtml("m2", "Still open", countHtml(left, info.total), "Listed raid slots that are not the pick yet.", meterHtml(left, info.total, "Raid slots still open")) +
      metricHtml("m3", "Score warnings", countHtml(info.warns.length, info.total), "The pre-raid pick or the equipped item scores higher.", meterHtml(info.warns.length, info.total || 1, "Slots scored under another piece")) +
      metricHtml("m4", "Vs raid pick", avg, "Average equipped percent where both sides are priced.", (info.avg == null ? "" : meterHtml(info.avg, 100, "Average percent of the raid pick")) + ring) +
      '<section class="farm" style="grid-area:next"><h2>Still to get</h2>' + groups + "</section>" +
      '<section class="next-up" style="grid-area:farm"><h2>Score warnings</h2>' + warns + "</section>" +
      "</div>";
  }

  function goldAmount(cost) {
    var match = /about\s+(\d+(?:\.\d+)?)g(?:\s+(\d+)s)?/i.exec(String(cost || ""));
    if (!match) return null;
    return Number(match[1]) + (match[2] ? Number(match[2]) / 100 : 0);
  }

  function goldText(value) {
    if (value == null || !isFinite(value)) return "—";
    var rounded = Math.round(value * 10) / 10;
    return (rounded % 1 === 0 ? String(rounded) : rounded.toFixed(1)) + "g";
  }

  function balanceBucket(cost) {
    var text = String(cost || "");
    if (goldAmount(text) != null) return "Auction";
    if (/quest/i.test(text)) return "Quest";
    if (/dungeon/i.test(text)) return "Dungeon";
    if (/holiday/i.test(text)) return "Holiday";
    if (/real/i.test(text)) return "Reals";
    if (/already owned/i.test(text)) return "Noted owned";
    return "Other";
  }

  function buildBalanceProgress(guide, model, owned, index) {
    var got = 0;
    var goldLeft = 0;
    var goldAll = 0;
    var scoreHave = 0;
    var scoreMax = 0;
    var groups = {};
    model.slots.forEach(function (slot) {
      var have = isObtained(slot.pick.item, owned, index);
      if (have) got += 1;
      if (slot.pick.score != null) {
        scoreMax += slot.pick.score;
        if (have) scoreHave += slot.pick.score;
      }
      var gold = goldAmount(slot.pick.item.cost);
      if (gold != null) goldAll += gold;
      if (have) return;
      if (gold != null) goldLeft += gold;
      var bucket = balanceBucket(slot.pick.item.cost);
      if (!groups[bucket]) groups[bucket] = [];
      groups[bucket].push({ id: slot.id, name: slot.name, cost: slot.pick.item.cost || "" });
    });
    var list = Object.keys(groups).map(function (name) { return { name: name, items: groups[name] }; });
    list.sort(function (a, b) { return b.items.length - a.items.length || a.name.localeCompare(b.name); });
    return {
      got: got,
      total: model.slots.length,
      goldLeft: goldLeft,
      goldAll: goldAll,
      scoreHave: scoreHave,
      scoreMax: scoreMax,
      scorePct: scoreMax > 0 ? Math.round((scoreHave / scoreMax) * 100) : null,
      groups: list,
      totalGold: guide.meta && guide.meta.total_gold
    };
  }

  function balanceHeaderStats(info) {
    if (!info) return "";
    var bits = [statBit("<b>" + info.got + "/" + info.total + "</b> owned")];
    bits.push(statBit(info.goldLeft > 0
      ? "<b>" + goldText(info.goldLeft) + "</b> auction left"
      : "auction pieces bought"));
    if (info.scorePct != null) bits.push(statBit("<b>" + info.scorePct + "%</b> of pick score"));
    return bits.join("");
  }

  function renderBalanceBoard(info) {
    if (!info) return "";
    var left = Math.max(0, info.total - info.got);
    var score = info.scorePct == null ? "—" : info.scorePct + "%";
    var ring = info.scorePct == null ? "" : '<div class="ring" style="--p:' + info.scorePct +
      '" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + info.scorePct +
      '" aria-label="Share of the Balance pick score owned"><b>' + info.scorePct + "%</b></div>";
    var groups = info.groups.length
      ? '<ul class="farm-list">' + info.groups.map(function (group) {
        var links = group.items.map(function (item) {
          return '<a href="#balance-slot-' + esc(item.id) + '">' + esc(item.name) + "</a>";
        }).join("");
        return '<li><span class="farm-count">' + group.items.length + '</span><span class="farm-name">' + esc(group.name) +
          '</span><span class="farm-slots">' + links + "</span></li>";
      }).join("") + "</ul>"
      : '<p class="note">Every Balance pick is obtained.</p>';
    var goldSub = "About " + goldText(info.goldLeft) + " of " + goldText(info.goldAll) +
      " in auction buys still to get. The note under the list has the checked prices.";
    return '<div class="board" aria-label="Balance progress">' +
      metricHtml("m1", "Owned", countHtml(info.got, info.total), "Balance picks worn or checked.", meterHtml(info.got, info.total, "Balance picks obtained")) +
      metricHtml("m2", "Still to get", countHtml(left, info.total), "Picks that are not worn or checked.", meterHtml(left, info.total, "Balance picks still to get")) +
      metricHtml("m3", "Auction left", goldText(info.goldLeft), goldSub, info.goldAll ? meterHtml(Math.max(0, info.goldAll - info.goldLeft), info.goldAll, "Auction gold already covered") : "") +
      metricHtml("m4", "Pick score", score, "Sum of caster scores for owned picks, against every priced pick.", (info.scorePct == null ? "" : meterHtml(info.scorePct, 100, "Share of the Balance pick score owned")) + ring) +
      '<section class="farm" style="grid-area:next"><h2>Where the rest comes from</h2>' + groups + "</section>" +
      '<section class="next-up" style="grid-area:farm"><h2>What the gold covers</h2><p class="note">The published total is about ' +
      esc(goldText(info.totalGold)) + ". Prices are Normal Horde US auction minimums. Quest and dungeon picks are not in that gold.</p></section></div>";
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
    var doll = glanceView.sort === "slot" && glanceView.dir === "asc" && !glanceView.location;
    var sortBtn = function (key, label) {
      return '<button type="button" class="gsort" data-sort="' + key + '" aria-sort="' + sortAria(key) + '">' + label + "</button>";
    };
    var chips = '<button type="button" class="loc-chip" data-loc="" aria-pressed="' + (glanceView.location ? "false" : "true") + '">All</button>' +
      locations.map(function (loc) {
        var on = loc === glanceView.location;
        return '<button type="button" class="loc-chip" data-loc="' + esc(loc) + '" aria-pressed="' + (on ? "true" : "false") + '">' + esc(loc) + "</button>";
      }).join("");
    var rows = shown.map(function (model) {
      var row = model.row;
      var source = row.where + " · " + row.odds;
      var stateClass = model.status.rank === "prebis" ? " prebis" : model.status.rank === "filled" ? " on" : "";
      var worn = wearing && wearing.get(row.slot_id);
      var enchHtml = glanceEnchantHtml(guide, row.slot_id, row.slot, worn, enchantTracked);
      return (
        '<article class="grow" data-area="' + esc(row.slot_id) + '" data-slot="' + esc(row.slot) + '" data-location="' + esc(model.location) + '" data-status="' + esc(model.status.word) + '" data-difficulty="' + esc(row.difficulty) + '">' +
        '<span class="gstate"><span class="state' + stateClass + '">' + esc(model.status.word) + "</span>" +
        holdMarkup(model.hold) + "</span>" +
        enchHtml +
        '<a class="gslot" href="#slot-' + esc(model.section) + '">' + esc(row.slot) + "</a>" +
        '<span class="gpick">' + model.pickHtml + "</span>" +
        '<span class="gloc"><span class="gloc-label">Location </span>' + esc(model.location) + "</span>" +
        '<span class="gwhere" title="' + esc(source) + '">' + esc(row.where) + ' <span class="muted">· ' + esc(row.odds) + "</span></span>" +
        '<span class="gdiff">' + diffMarkup(row.difficulty) + "</span>" +
        '<span class="galt">' + model.altHtml + "</span></article>"
      );
    }).join("");
    var empty = shown.length ? "" : '<p class="note glance-empty">No pieces in this location.</p>';
    return (
      '<section class="block" id="glance"' + paneAttrs("glance") + ">" + (lead || "") +
      '<div class="glance-tools ghead">' +
      '<div class="tool-sort"><span class="tool-label">Sort</span>' +
      sortBtn("slot", "Slot") + sortBtn("status", "Status") + sortBtn("location", "Location") + sortBtn("difficulty", "Difficulty") +
      "</div>" +
      '<div class="tool-loc"><span class="tool-label">Location</span>' + chips + "</div></div>" +
      '<div class="glance' + (doll ? " layout-doll" : " layout-flow") + '">' +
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
      "</p>" +
      (item.notes ? '<p class="item-note">' + esc(item.notes) + "</p>" : "") +
      "</div>"
    );
  }

  function slotCard(slot, owned, index, wearing, db, ref, assignment) {
    var items = slotItems(slot);
    var pick = items[0];
    var pickParts = PrebisStats.parts(lookupRecord(pick, db));
    var worn = wearing.get(slot.id);
    var wornHtml = worn && worn.name && !itemsMatch(pick, worn)
      ? '<p class="worn">Worn: ' + itemLink({ item: worn.name, item_id: worn.item_id, quality: worn.quality }) + "</p>"
      : "";
    var alts = items.slice(1).map(function (item) {
      return stackHtml(item, owned, index, db, pickParts, ref);
    }).join("");
    var pickEquipped = isEquipped(pick, index);
    var status = assignment ? fillStatus(slot, assignment) : null;
    return (
      '<article class="card">' +
      '<div class="card-head"><h3>' +
      esc(slot.name) +
      '</h3><div class="card-status">' +
      (status ? statusMarkup(status) : "") +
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
      (pick.notes ? '<p class="item-note">' + esc(pick.notes) + "</p>" : "") +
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
          return slotCard(entrySlot, owned, index, wearing, db, items[0], assignment);
        }).join("");
        var picks = section.slots.map(function (entrySlot) { return itemLink(entrySlot.pick); }).join(' <span class="sep">+</span> ');
        var tone = qualityClass(lookupRecord(items[0], db));
        return (
          '<details class="slot-group' + (tone ? " " + tone : "") + '" id="slot-' +
          esc(section.id) +
          '"><summary class="slot-sum"><span class="ss-top"><span class="ss-name">' +
          esc(section.title) +
          "</span>" +
          statusMarkup(status) +
          '</span><span class="ss-pick">' +
          picks +
          '</span><span class="ss-meta">' +
          bisHtml +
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
    return fold(paneId || "sets", "Set bonuses", (guide.sets_intro ? '<p class="note">' + esc(guide.sets_intro) + "</p>" : "") + '<div class="set-grid">' + body + "</div>");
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

  function consumableRaid(data, raidId) {
    var raids = data && data.raids || [];
    for (var i = 0; i < raids.length; i += 1) if (raids[i].id === raidId) return raids[i];
    return raids[0] || { id: "", name: "", bosses: 0, players: 0 };
  }

  function consumableNeed(item, raid, hours) {
    var count = item && item.count || {};
    var length = Number(hours);
    if (!Number.isFinite(length) || length < 0) length = 0;
    if (count.basis === "duration") {
      var minutes = Number(item.duration_min);
      if (!minutes) return 0;
      var charges = Math.ceil(length * 60 / minutes);
      var perItem = Number(item.charges) > 1 ? Number(item.charges) : 1;
      return Math.ceil(charges / perItem);
    }
    if (count.basis === "per_hour") return Math.ceil(length * Number(count.per_hour || 0));
    if (count.basis === "bosses") {
      if (Array.isArray(count.raids) && count.raids.indexOf(raid && raid.id) === -1) return 0;
      var perBoss = count.raid_per_boss && raid && count.raid_per_boss[raid.id] != null
        ? Number(count.raid_per_boss[raid.id])
        : Number(count.per_boss || 0);
      return perBoss * Number(raid && raid.bosses || 0);
    }
    return 0;
  }

  function consumableEstimate(item, raid, hours, need) {
    var count = item.count || {};
    if (count.basis === "duration") {
      var charges = Math.ceil(Number(hours) * 60 / Number(item.duration_min));
      if (Number(item.charges) > 1) {
        return "Each one has " + item.charges + " charges, and a charge lasts " + item.duration + ". " +
          hours + " hours needs " + charges + " charges, which is " + need + (need === 1 ? " item." : " items.") +
          " A death that removes the weapon buff is not included.";
      }
      if (item.persists) {
        return "It lasts " + item.duration + " and persists through death. " + hours + " hours needs " + need + ".";
      }
      return "It lasts " + item.duration + ". " + hours + " hours needs " + need + ". A death that removes the buff is not included.";
    }
    if (count.basis === "per_hour") return (count.why ? count.why + " " : "") + hours + " hours is " + need + ".";
    if (count.basis === "bosses") {
      if (!need) return (count.why ? count.why + " " : "") + "This raid does not use it.";
      var bosses = Number(raid && raid.bosses || 0);
      return (count.why ? count.why + " " : "") + (raid && raid.name ? raid.name : "This raid") + " has " + bosses +
        (bosses === 1 ? " boss" : " bosses") + ", so this night is " + need + ".";
    }
    return "";
  }

  function consumableTotals(data, plan, have) {
    var raid = consumableRaid(data, plan && plan.raid);
    var hours = Number(plan && plan.hours);
    var economy = plan && plan.economy || {};
    var haveMap = have || {};
    var tiers = {
      core: { copper: 0, partial: false },
      prog: { copper: 0, partial: false }
    };
    var buy = { copper: 0, partial: false };
    var lines = [];
    (data && data.items || []).forEach(function (item) {
      var need = consumableNeed(item, raid, hours);
      var selected = economy[item.id] && item.economy ? item.economy : item;
      var unit = selected.unit_copper == null ? null : Number(selected.unit_copper);
      var lineCopper = !need ? 0 : (unit == null ? null : need * unit);
      var owned = Math.max(0, Math.floor(Number(haveMap[selected.id]) || 0));
      var short = Math.max(0, need - owned);
      var shortCopper = !short ? 0 : (unit == null ? null : short * unit);
      var tier = item.tier === "prog" ? "prog" : "core";
      if (need > 0) {
        if (lineCopper == null) tiers[tier].partial = true;
        else tiers[tier].copper += lineCopper;
        if (shortCopper == null) buy.partial = true;
        else buy.copper += shortCopper;
      }
      lines.push({
        id: item.id,
        tier: tier,
        need: need,
        selectedId: selected.id,
        unit: unit,
        lineCopper: lineCopper,
        short: short,
        shortCopper: shortCopper
      });
    });
    return { raid: raid, hours: hours, core: tiers.core, prog: tiers.prog, buy: buy, lines: lines };
  }

  function consumableMoney(copper, partial) {
    return formatCopper(copper) + (partial ? "+" : "");
  }

  function loadConsumableHave() {
    var out = {};
    if (!hasDocument) return out;
    try {
      var parsed = JSON.parse(localStorage.getItem(CONSUMABLE_HAVE_KEY) || "{}");
      Object.keys(parsed || {}).forEach(function (key) {
        var n = Math.floor(Number(parsed[key]));
        if (Number.isFinite(n) && n > 0) out[key] = n;
      });
    } catch (error) { /* keep the empty map */ }
    return out;
  }

  function loadConsumablePlan(data) {
    var plan = {
      raid: data && data.default_raid,
      hours: Number(data && data.default_hours),
      economy: {}
    };
    if (!hasDocument) return plan;
    try {
      var raw = JSON.parse(localStorage.getItem(CONSUMABLE_PLAN_KEY) || "null");
      if (raw && (data.raids || []).some(function (raid) { return raid.id === raw.raid; })) plan.raid = raw.raid;
      if (raw && (data.hours || []).indexOf(Number(raw.hours)) !== -1) plan.hours = Number(raw.hours);
      if (raw && raw.economy && typeof raw.economy === "object") {
        Object.keys(raw.economy).forEach(function (id) { if (raw.economy[id]) plan.economy[id] = true; });
      }
    } catch (error) { /* keep the defaults */ }
    return plan;
  }

  function saveConsumablePlan(plan) {
    if (!hasDocument) return;
    localStorage.setItem(CONSUMABLE_PLAN_KEY, JSON.stringify({
      raid: plan.raid,
      hours: plan.hours,
      economy: plan.economy || {}
    }));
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

  // "Enchant 2H Weapon" is the staff group. "Enchant Weapon" is the one-hand group.
  // An explicit hand of "one" or "two" wins, so a renamed row can still be grouped.
  function enchantHand(option) {
    if (!option) return "";
    if (option.hand === "one" || option.hand === "two") return option.hand;
    var name = String(option.enchant || "");
    if (/^Enchant 2H Weapon\b/i.test(name)) return "two";
    if (/^Enchant Weapon\b/i.test(name)) return "one";
    return "";
  }

  // Both hands on one row means two rankings. One-hand is primary: it matches the listed setup.
  function enchantGroupDefs(row) {
    var seen = {};
    ((row && row.options) || []).forEach(function (option) {
      var hand = enchantHand(option);
      if (hand) seen[hand] = true;
    });
    if (!seen.one || !seen.two) return null;
    var written = {};
    ((row && row.groups) || []).forEach(function (group) {
      if (group && (group.id === "one" || group.id === "two")) written[group.id] = group;
    });
    return ["one", "two"].map(function (id) {
      var group = written[id] || {};
      return {
        id: id,
        label: group.label || (id === "one" ? "One-hand" : "Two-hand / staff"),
        primary: id === "one",
        note: group.note || ""
      };
    });
  }

  function primaryEnchantHand(row) {
    var defs = enchantGroupDefs(row);
    if (!defs) return "";
    var primary = null;
    defs.forEach(function (def) { if (def.primary) primary = def.id; });
    return primary || "one";
  }

  // A record whose slot is Two-Hand uses the two-hand enchant group.
  // Main Hand and One-Hand use the one-hand group. A fishing pole is not a two-hander.
  function equippedWeaponHand(held) {
    if (held && held.record && held.record.slot === "Two-Hand") return "two";
    return "one";
  }

  // Highest score first. The percent is this enchant divided by the best score in the same group.
  function rankEnchantOptions(row, cfg, hand) {
    var options = row.options || [];
    if (hand === "one" || hand === "two") {
      options = options.filter(function (option) { return enchantHand(option) === hand; });
    }
    var ranked = options.map(function (option) {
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

  function pricedEnchant(entry, mats) {
    var cost = enchantCost(entry.mats, mats);
    return {
      enchant: entry.enchant,
      stats: entry.stats,
      score: entry.score,
      estimate: entry.estimate,
      pct: entry.pct,
      best: entry.best,
      bestName: entry.bestName,
      mats: entry.mats,
      copper: cost.copper,
      missing: cost.missing,
      costText: cost.text,
      costTitle: cost.title
    };
  }

  function enchantViews(guide) {
    var enchants = guide.enchants || { rows: [] };
    var cfg = typeof PrebisScore === "undefined" ? null : PrebisScore.config(guide);
    var mats = materialIndex(enchants);
    return (enchants.rows || []).map(function (row) {
      var defs = enchantGroupDefs(row);
      var groups = null;
      var ranked = rankEnchantOptions(row, cfg, defs ? primaryEnchantHand(row) : "");
      if (defs) {
        groups = defs.map(function (def) {
          var groupRanked = rankEnchantOptions(row, cfg, def.id);
          return {
            id: def.id,
            label: def.label,
            primary: def.primary,
            note: def.note,
            top: groupRanked.map(function (entry) { return pricedEnchant(entry, mats); }),
            all: groupRanked.map(function (entry) {
              return { enchant: entry.enchant, score: entry.score, pct: entry.pct };
            })
          };
        });
      }
      return {
        slot: row.slot,
        slot_id: row.slot_id,
        note: row.note || "",
        optional: !!row.optional,
        in_total: row.in_total !== false,
        mats: row.mats || [],
        groups: groups,
        top: ranked.slice(0, 3).map(function (entry) { return pricedEnchant(entry, mats); }),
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
    var text = (entry.estimate ? "≈" : "") + entry.pct + "%";
    var title = "Score " + entry.score.toFixed(1) + " vs " + entry.best.toFixed(1) + " for " + entry.bestName +
      " (" + entry.pct + "% of the best enchant)" +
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

  // Score per gold is computed on the rows passed in, which is one group when the weapon card is split.
  function enchantBoard(entries, matIndex) {
    var shownRows = entries.map(function (entry) {
      var cost = enchantCost(entry.mats, matIndex);
      var perGold = null;
      if (entry.score > 0 && cost.copper != null && cost.copper > 0) perGold = entry.score / (cost.copper / 10000);
      return { entry: entry, cost: cost, perGold: perGold };
    });
    var bestValue = null;
    var pricedCount = 0;
    shownRows.forEach(function (row) {
      if (row.perGold == null) return;
      pricedCount += 1;
      if (bestValue == null || row.perGold > bestValue) bestValue = row.perGold;
    });
    var options = shownRows.map(function (row, index) {
      var entry = row.entry;
      var cost = row.cost;
      var valueTitle = cost.title || "Rough auction price.";
      if (row.perGold != null && cost.missing.length) valueTitle += " Score per gold uses the priced materials only.";
      var costAttr = ' title="' + esc(valueTitle) + '"';
      var isValue = pricedCount > 1 && row.perGold != null && bestValue != null && Math.abs(row.perGold - bestValue) < 1e-9;
      var perText = row.perGold == null ? "" : (row.perGold >= 10 ? row.perGold.toFixed(1) : row.perGold.toFixed(2));
      var valueHtml = row.perGold == null
        ? '<p class="ench-value muted"' + costAttr + '><span class="k">Value </span>No gold price</p>'
        : '<p class="ench-value' + (isValue ? " is-best" : "") + '"' + costAttr + '><span class="k">Value </span>' +
          esc(perText) + ' per gold' +
          (isValue ? ' <span class="tag value-tag">Best value</span>' : "") + "</p>";
      return (
        '<div class="ench-opt' + (index === 0 ? " top" : "") + '">' +
        '<span class="ench-rank">' + (index + 1) + "</span>" +
        '<p class="ench-opt-name">' + esc(entry.enchant) + "</p>" +
        (entry.stats ? '<p class="ench-meta">' + esc(entry.stats) + "</p>" : "") +
        '<p class="ench-score"><span class="k">Score </span>' + esc(entry.score.toFixed(1)) + "</p>" +
        '<p class="ench-pct"><span class="k">Of best </span>' + enchantPctHtml(entry) + "</p>" +
        '<p class="ench-opt-cost"' + costAttr + '><span class="k">Cost </span>' + esc(cost.text) + "</p>" +
        valueHtml +
        "</div>"
      );
    }).join("");
    var detail = shownRows.map(function (row) {
      var matsHtml = matLine(row.entry.mats, matIndex);
      if (!matsHtml) return "";
      return '<div class="ench-opt-detail"><p class="ench-opt-name">' + esc(row.entry.enchant) + "</p><p class=\"ench-mats\">" + matsHtml + "</p></div>";
    }).join("");
    return { options: options, detail: detail };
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
    var held = mainHandHeld(wearing, db);
    var rows = (enchants.rows || []).map(function (row) {
      var defs = enchantGroupDefs(row);
      var listedHand = defs ? primaryEnchantHand(row) : "";
      var activeHand = defs && row.slot_id === "main-hand" ? equippedWeaponHand(held) : listedHand;
      var ranked = rankEnchantOptions(row, cfg, listedHand);
      var shown = defs ? ranked : ranked.slice(0, 3);
      var worthRanked = defs ? rankEnchantOptions(row, cfg, activeHand) : shown;
      var chosenMats = ranked.length ? ranked[0].mats : (row.mats || []);
      var worthMats = worthRanked.length ? worthRanked[0].mats : chosenMats;
      var chosenCost = enchantCost(chosenMats, mats);
      var worthCost = enchantCost(worthMats, mats);
      var standing = enchantStanding(row, guide, wearing, db);
      if (row.in_total !== false && chosenCost.copper) {
        all += chosenCost.copper;
        if (chosenCost.missing.length) allPartial = true;
      }
      if (standing.state === "yes" && worthCost.copper) {
        worth += worthCost.copper;
        worthNames.push(row.slot);
        if (worthCost.missing.length) worthPartial = true;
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
      var boards = [];
      if (defs) {
        defs.forEach(function (def) {
          var groupRanked = rankEnchantOptions(row, cfg, def.id);
          boards.push({ def: def, board: enchantBoard(groupRanked, mats), active: def.id === activeHand });
        });
      } else {
        boards.push({ def: null, board: enchantBoard(shown, mats), active: false });
      }
      var optionsHtml = boards.map(function (part) {
        var board = part.board;
        var headline = '<div class="ench-headline" aria-hidden="true"><span></span><span>Enchant</span><span>Score</span><span>% of best</span><span>Cost</span><span>Per gold</span></div>';
        var table = '<div class="ench-options" role="table" aria-label="' + esc(part.def ? row.slot + " " + part.def.label : row.slot) + ' enchants, highest score first">' +
          headline + board.options + "</div>";
        if (!part.def) return table;
        var tags = "";
        if (part.def.primary) tags += '<span class="tag value-tag">Listed setup</span>';
        if (part.active && held && held.record && (held.record.slot === "Two-Hand" || held.record.slot === "Main Hand" || held.record.slot === "One-Hand")) {
          tags += '<span class="tag equipped-tag">Equipped</span>';
        }
        return (
          '<div class="ench-group' + (part.def.primary ? " is-primary" : "") + (part.active ? " is-active" : "") + '">' +
          '<div class="ench-group-head"><h4>' + esc(part.def.label) + "</h4>" + tags + "</div>" +
          (part.def.note ? '<p class="note">' + esc(part.def.note) + "</p>" : "") +
          table +
          "</div>"
        );
      }).join("");
      var detail = boards.map(function (part) { return part.board.detail; }).join("");
      var split = !!defs;
      return (
        '<section class="ench-card' + (split ? " ench-split" : "") + '" id="enchant-' + esc(row.slot_id) + '">' +
        '<header class="ench-card-head"><h3>' + esc(row.slot) + "</h3>" + worthHtml + "</header>" +
        wornEnchantLine(standing) +
        (row.note ? '<p class="note">' + esc(row.note) + "</p>" : "") +
        (split ? '<div class="ench-groups">' + optionsHtml + "</div>" : optionsHtml) +
        (detail ? '<details class="ench-more"><summary>Materials</summary><div class="ench-body">' + detail + "</div></details>" : "") +
        "</section>"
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
    note += " Options stay in score order. Per gold is the score divided by the rough gold cost. Best value marks the highest score per gold among the options in that list, and it does not change the order. The weapon card ranks one-hand and two-hand enchants separately. The all-enchants total uses the one-hand enchant, which matches the listed weapon plus off-hand. Worth enchanting uses the group that matches the weapon that is equipped.";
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

  function trimNum(n) {
    var x = Math.round(Number(n) * 10) / 10;
    if (!Number.isFinite(x)) return "0";
    return Math.abs(x - Math.round(x)) < 1e-6 ? String(Math.round(x)) : x.toFixed(1);
  }

  function renderWeights(guide, itemDb, paneId, otherGuide) {
    var block = guide && guide.scoring;
    var weights = block && block.weights;
    if (!weights) {
      return '<section class="block weights" id="' + esc(paneId) + '"' + paneAttrs(paneId) + '><h2>Stat weights</h2><p class="note">No weights in this guide.</p></section>';
    }
    var cfg = typeof PrebisScore === "undefined" ? null : PrebisScore.config(guide);
    var db = indexItems(itemDb);
    var ctx = { cfg: cfg, sets: setIndex(guide) };
    var order = [
      ["healing", "healing"],
      ["spirit", "spirit"],
      ["intellect", "intellect"],
      ["mp5", "mp5"],
      ["crit_pct", "1% crit"]
    ];
    var formula = order.filter(function (pair) { return weights[pair[0]] != null; }).map(function (pair) {
      return '<span class="term"><span class="term-stat">' + pair[1] + '</span><span class="term-x">×</span><span class="term-n">' + esc(weights[pair[0]]) + "</span></span>";
    }).join('<span class="term-plus" aria-hidden="true">+</span>');
    var src = block.source || {};
    var srcWhen = src.date ? formatDate(src.date) : "";
    var facts = [];
    if (block.fight_seconds != null) facts.push("Use effects are one use per " + esc(block.fight_seconds) + " seconds.");
    if (block.casts_per_second != null) facts.push("Spirit procs assume " + esc(block.casts_per_second) + " casts per second.");
    if (block.proc_chance != null) facts.push("A mana proc with no printed chance uses " + esc(block.proc_chance) + ".");

    var exampleHtml = "";
    var named = null;
    var fallback = null;
    (guide.slots || []).forEach(function (slot) {
      slotItems(slot).forEach(function (item) {
        if (!named && norm(item.item) === norm("Grovekeeper Pauldrons")) named = { slot: slot, item: item };
        if (fallback || !cfg || typeof PrebisStats === "undefined") return;
        var record = lookupRecord(item, db);
        var profile = record ? PrebisStats.profile(record) : null;
        var scored = record ? PrebisScore.score(record, cfg) : null;
        if (scored && profile && profile.heal && profile.int && profile.spi && (profile.sta || profile.dmg)) {
          fallback = { slot: slot, item: item };
        }
      });
    });
    var example = named || fallback;
    if (example && cfg && typeof PrebisStats !== "undefined") {
      var record = lookupRecord(example.item, db);
      var profile = PrebisStats.profile(record);
      var scored = PrebisScore.score(record, cfg);
      var lines = [];
      function addLine(name, qty, weight, counted, effect) {
        var pts = effect ? qty : (counted && qty != null ? qty * weight : 0);
        lines.push({ name: name, qty: qty, weight: weight, pts: pts, counted: counted, effect: !!effect });
      }
      if (profile.heal) addLine("Healing", profile.heal, cfg.healing, true);
      if (profile.spi) addLine("Spirit", profile.spi, cfg.spirit, true);
      if (profile.int) addLine("Intellect", profile.int, cfg.intellect, true);
      if (profile.mp5) addLine("Mp5", profile.mp5, cfg.mp5, true);
      if (profile.crit) addLine("Crit", profile.crit, cfg.crit, true);
      if (profile.sta) addLine("Stamina", profile.sta, 0, false);
      var damageOnly = 0;
      (record.stats || []).forEach(function (stat) {
        var kind = String(stat && stat.type || "").toUpperCase();
        if (kind.indexOf("SPELL_DAMAGE") !== -1) damageOnly += Number(stat.value) || 0;
      });
      if (damageOnly) addLine("Spell damage", damageOnly, 0, false);
      (profile.extra || []).forEach(function (extra) {
        var label = String(extra.key || "Other").replace(/\b\w/g, function (ch) { return ch.toUpperCase(); });
        addLine(label, extra.value, 0, false);
      });
      var statSum = 0;
      lines.forEach(function (row) { if (row.counted && !row.effect) statSum += row.qty * row.weight; });
      if (scored && Math.abs(scored.value - statSum) > 0.05) addLine("Priced effects", scored.value - statSum, null, true, true);
      var body = lines.map(function (row) {
        var qty = row.effect || row.qty == null ? "—" : trimNum(row.qty);
        var weight = row.effect ? "—" : (row.counted ? "× " + trimNum(row.weight) : "not scored");
        var pts = row.counted ? trimNum(row.pts) : "0";
        return "<tr" + (row.counted ? "" : ' class="unscored"') + "><th scope=\"row\">" + esc(row.name) + "</th><td>" + esc(qty) + "</td><td>" + esc(weight) + "</td><td>" + esc(pts) + "</td></tr>";
      }).join("");
      var total = scored ? trimNum(scored.value) + (scored.estimate ? " ≈" : "") : "??";
      var ref = referencePick(example.slot, guide);
      var result = ref ? compare(example.item, ref, db, ctx) : null;
      var same = ref && norm(ref.item) === norm(example.item.item);
      var pctBlock = "";
      if (same) {
        pctBlock = '<p class="note">This piece is the ' + esc(example.slot.name) + " pick, so the other pieces in the slot are scored against it.</p>";
      } else if (ref) {
        var refScore = PrebisScore.score(lookupRecord(ref, db), cfg);
        pctBlock = '<p class="note">The ' + esc(example.slot.name) + " pick is " + itemLink(ref) +
          (refScore ? ", score " + esc(trimNum(refScore.value)) : "") +
          ". After set bonuses, " + itemLink(example.item) + " is " + (result ? pctHtml(result) : "??%") + " of that pick.</p>";
      }
      var critNote = profile.crit ? "" : '<p class="note">This item has no crit. One percent of crit would multiply by ' + esc(weights.crit_pct) + ".</p>";
      exampleHtml =
        "<h3>One item, line by line</h3>" +
        '<p class="example-name">' + itemLink(example.item) + ' <span class="muted">' + esc(example.slot.name) + "</span></p>" +
        '<table class="weight-table"><thead><tr><th scope="col">Stat</th><th scope="col">Amount</th><th scope="col">Weight</th><th scope="col">Points</th></tr></thead><tbody>' +
        body + '</tbody><tfoot><tr><th scope="row" colspan="3">Item score</th><td>' + esc(total) + "</td></tr></tfoot></table>" +
        critNote + pctBlock;
    }

    var set = (guide.sets || []).filter(function (entry) { return /feralheart/i.test(entry.name || ""); })[0];
    if (!set) set = (guide.sets || []).filter(function (entry) { return (entry.picks || []).length; })[0];
    var setHtml = "";
    if (set && cfg) {
      var bonuses = (set.bonuses || []).map(function (bonus) {
        var priced = PrebisScore.bonusValue(bonus.text, cfg);
        var value = priced ? trimNum(priced.value) + (priced.estimate ? " ≈" : "") : "not scored";
        return '<li><span class="set-count">' + esc(bonus.count) + "-pc</span> " + esc(bonus.text) + ' <span class="bonus-val">' + esc(value) + "</span></li>";
      }).join("");
      var margin = block.set_tie_margin;
      var tie = margin == null ? "" : '<p class="rule">Within ' + esc(margin) + " points, the armor setup with the higher priced set-bonus count wins. A complete set beats a higher raw score when the gap is inside that margin. The page shows the picks this rule already chose.</p>";
      var tieNote = block.set_tie_note ? '<p class="note">' + esc(block.set_tie_note) + "</p>" : "";
      var decision = set.decision ? '<details class="decision" open><summary>' + esc(set.name) + ' numbers</summary><p>' + esc(set.decision) + "</p></details>" : "";
      setHtml = "<h3>Set bonuses</h3><p class=\"note\">" + esc(set.name) + " is the set the list wears. Each bonus is priced with the same weights, or left unscored when the model has no value for it.</p><ul class=\"bonus-list\">" + bonuses + "</ul>" + tie + tieNote + decision;
    }

    var trinket = (guide.slots || []).filter(function (slot) { return slot.id === "trinket-1"; })[0];
    var trinketTwo = (guide.slots || []).filter(function (slot) { return slot.id === "trinket-2"; })[0];
    var trinketHtml = "";
    if (trinket && cfg) {
      var pool = slotItems(trinket).concat(trinketTwo ? slotItems(trinketTwo) : []);
      var unpriced = null;
      var estimated = null;
      pool.forEach(function (item) {
        var itemScore = PrebisScore.score(lookupRecord(item, db), cfg);
        if (!itemScore && !unpriced) unpriced = item;
        else if (itemScore && itemScore.estimate && !estimated) estimated = item;
      });
      trinketHtml = "<h3>Trinkets, rings, and ??%</h3><p class=\"note\">Both trinket slots are scored against the Trinket 1 pick" +
        (trinket.pick ? ", " + itemLink(trinket.pick) : "") +
        ". Both rings use the Ring 1 pick. An item the model cannot price shows ??%." +
        (unpriced ? " " + itemLink(unpriced) + " is one of those." : "") +
        " A priced effect that depends on an assumed cast rate shows ≈." +
        (estimated ? " " + itemLink(estimated) + " is marked that way." : "") +
        " Stamina and spell damage are not in the formula, so they add nothing. Spell power that raises healing is counted as healing.</p>";
    }

    var currentBits = order.filter(function (pair) { return weights[pair[0]] != null; }).map(function (pair) {
      return pair[1] + " " + weights[pair[0]];
    }).join(", ");
    var marginClause = block.set_tie_margin == null ? "" : " This row also sets the set tie margin at " + esc(block.set_tie_margin) + " points.";
    var history =
      "<h3>How the weights changed</h3><ol class=\"timeline\">" +
      '<li><time datetime="2026-12-01">Dec 1, 2026</time><h4>Swing Timer Restoration row</h4><p>Spirit 2.94, intellect 2.29, mp5 1.09, 1% crit 12.8. Level 60 Restoration, one target, 120 seconds, mana-limited. Source: Swing Timer.</p></li>' +
      '<li><time datetime="2026-12-03">Dec 3, 2026</time><h4>Same row, recomputed</h4><p>Swing Timer recomputed the row. The Restoration values did not change.</p></li>' +
      '<li><time datetime="2026-12-10">Dec 10, 2026</time><h4>A new Swing Timer row was read and not kept</h4><p>That row was spirit 6.09, intellect 2.76, mp5 1.78, 1% crit 12.9. The site applied it, then the same day restored the Dec 1 values on purpose.</p></li>' +
      '<li class="current"><time datetime="' + esc(src.date || "2026-12-14") + '">' + esc(srcWhen || "Dec 14, 2026") + "</time><h4>Independent model. This is the current row.</h4><p>The row in use now is " + esc(currentBits) + ". Source: " + esc(src.name || "the guide") + "." + marginClause + "</p>" +
      "<p>Swing Timer's model, one target and mana-limited, was the outlier against other sources. Those sources clustered near crit 9, mp5 1.6–2.8, intellect 1.1–1.6, and spirit 1.1–2. The independent model's raid medians were spirit 2.19, intellect 0.97, mp5 2.74, and crit 5.56. Crit 7 blends that median with outside sims at 8.5–10. Mana stats matter less in a short burst fight. Mp5 matters more on dungeon trash when the fight includes drinking.</p></li></ol>";

    var caster = "";
    var casterWeights = otherGuide && otherGuide.scoring && otherGuide.scoring.weights;
    if (casterWeights && casterWeights.spell_damage != null) {
      var bits = [];
      [["spell_damage", "spell damage"], ["nature_damage", "nature damage"], ["arcane_damage", "arcane damage"], ["spell_hit_pct", "spell hit %"], ["spell_crit_pct", "spell crit %"], ["intellect", "intellect"]].forEach(function (pair) {
        if (casterWeights[pair[0]] != null) bits.push(pair[1] + " × " + casterWeights[pair[0]]);
      });
      caster = '<aside class="caster-aside"><h3>Balance uses a different formula</h3><p>The Restoration weights above do not score this caster set. Its weights, read from the Balance guide: ' + esc(bits.join(", ")) + ".</p>" +
        (otherGuide.scoring.note ? '<p class="note">' + esc(otherGuide.scoring.note) + "</p>" : "") + "</aside>";
    } else if (paneId !== "balance-weights") {
      caster = '<p class="note">Balance gear uses its own caster weights. <a href="#balance-weights">Open them on the Balance tab</a>.</p>';
    }

    return '<section class="block weights" id="' + esc(paneId) + '"' + paneAttrs(paneId) + ">" +
      "<h2>Stat weights</h2>" +
      '<p class="weights-kicker">Current Restoration calculation</p>' +
      '<p class="formula" aria-label="Score equals the weighted sum of healing, spirit, intellect, mp5, and crit"><span class="eq-name">score</span><span class="term-plus" aria-hidden="true">=</span>' + formula + "</p>" +
      '<p class="source-line">Source: ' + esc(src.name || "the guide") + (srcWhen ? " · " + esc(srcWhen) : "") + ".</p>" +
      (facts.length ? '<p class="note">' + facts.join(" ") + "</p>" : "") +
      caster +
      '<div class="weights-grid"><div class="weights-main">' + exampleHtml + setHtml + "</div><div class=\"weights-side\">" + trinketHtml + history + "</div></div></section>";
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
      if (id === "balance-weights") return "balance-weights";
      return "balance-slots";
    }
    if (isRaidHash()) {
      if (id === "raid-sets") return "raid-sets";
      if (id === "raid-changes") return "raid-changes";
      if (id === "raid-weights") return "raid-weights";
      if (id === "raid-upgrades" || id.indexOf("raid-up-") === 0) return "raid-upgrades";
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

  function brandHtml(title, character) {
    if (!character || !character.name) return '<div class="brand"><h1>' + title + "</h1></div>";
    var active = (character.specs || []).filter(function (spec) { return spec.active; })[0];
    var extra = [];
    if (character.region || character.ruleset) extra.push(esc([character.region, character.ruleset].filter(Boolean).join(" ")));
    if (active) extra.push(esc(specLabel(active).replace(" (active)", "")));
    var level = character.level != null ? "Level " + esc(character.level) : "";
    return '<div class="brand"><p class="brand-kicker">' + title + '</p><div class="brand-line"><h1>' +
      esc(character.name) + '</h1><p class="brand-meta">' + level +
      (extra.length ? '<span class="desk-meta"> <span class="dot">·</span> ' + extra.join(' <span class="dot">·</span> ') + "</span>" : "") +
      "</p></div></div>";
  }

  function headerHtml(tab, title, statsHtml, character) {
    return '<header class="top">' + brandHtml(title, character) + tabBar(tab) +
      (statsHtml ? '<p class="top-stats">' + statsHtml + "</p>" : "") + "</header>";
  }

  function shellOpen(tab, items) {
    return '<div class="shell">' + sideNav(items) + '<div class="wrap" id="panel-' + tab + '">';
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

  function paintConsumableBuy() {
    var copper = 0;
    var partial = false;
    app.querySelectorAll("[data-cons-line]").forEach(function (card) {
      var need = Number(card.getAttribute("data-need")) || 0;
      var price = card.getAttribute("data-price");
      var input = card.querySelector("[data-have]");
      var owned = Math.max(0, Math.floor(Number(input && input.value) || 0));
      var short = Math.max(0, need - owned);
      var node = card.querySelector("[data-short]");
      if (price === "" || price == null) {
        if (short > 0) partial = true;
        if (node) node.textContent = short ? "Buy " + short + " · not priced" : "Have enough";
      } else {
        copper += short * Number(price);
        if (node) node.textContent = short ? "Buy " + short + " · " + formatCopper(short * Number(price)) : "Have enough";
      }
    });
    var total = app.querySelector("[data-cons-buy]");
    if (total) total.textContent = consumableMoney(copper, partial);
  }

  function saveConsumableHaveFromDom() {
    var have = {};
    app.querySelectorAll("[data-have]").forEach(function (input) {
      var n = Math.max(0, Math.floor(Number(input.value) || 0));
      if (n > 0) have[input.getAttribute("data-have")] = n;
    });
    localStorage.setItem(CONSUMABLE_HAVE_KEY, JSON.stringify(have));
    paintConsumableBuy();
  }

  function bindConsumables(rerender) {
    if (!app || !page.consumables) return;
    app.querySelectorAll("[data-cons-raid]").forEach(function (button) {
      button.addEventListener("click", function () {
        var plan = loadConsumablePlan(page.consumables);
        plan.raid = button.getAttribute("data-cons-raid");
        saveConsumablePlan(plan);
        rerender();
      });
    });
    app.querySelectorAll("[data-cons-hours]").forEach(function (button) {
      button.addEventListener("click", function () {
        var plan = loadConsumablePlan(page.consumables);
        plan.hours = Number(button.getAttribute("data-cons-hours"));
        saveConsumablePlan(plan);
        rerender();
      });
    });
    app.querySelectorAll("[data-cons-economy]").forEach(function (button) {
      button.addEventListener("click", function () {
        var plan = loadConsumablePlan(page.consumables);
        var id = button.getAttribute("data-cons-economy");
        if (plan.economy[id]) delete plan.economy[id];
        else plan.economy[id] = true;
        saveConsumablePlan(plan);
        rerender();
      });
    });
    app.querySelectorAll("[data-have]").forEach(function (input) {
      input.addEventListener("input", saveConsumableHaveFromDom);
      input.addEventListener("change", saveConsumableHaveFromDom);
    });
    app.querySelectorAll(".cons-have [data-step]").forEach(function (button) {
      button.addEventListener("click", function () {
        var input = button.parentNode && button.parentNode.querySelector("[data-have]");
        if (!input) return;
        input.value = String(Math.max(0, Math.floor(Number(input.value) || 0) + Number(button.getAttribute("data-step"))));
        saveConsumableHaveFromDom();
      });
    });
  }

  function renderConsumables(data) {
    if (!data) {
      return '<section id="consumables"' + paneAttrs("consumables") + '><h2>Consumables</h2><p class="note">The consumables list could not be loaded.</p></section>';
    }
    var plan = loadConsumablePlan(data);
    var have = loadConsumableHave();
    var totals = consumableTotals(data, plan, have);
    var byLine = {};
    totals.lines.forEach(function (line) { byLine[line.id] = line; });
    var raid = totals.raid;
    var hours = totals.hours;

    function chip(pressed, attrs, label) {
      return '<button type="button" class="loc-chip" role="radio" aria-checked="' + (pressed ? "true" : "false") + '" aria-pressed="' + (pressed ? "true" : "false") + '" ' + attrs + ">" + esc(label) + "</button>";
    }

    var raidChips = (data.raids || []).map(function (row) {
      return chip(row.id === plan.raid, 'data-cons-raid="' + esc(row.id) + '"', row.name);
    }).join("");
    var hourChips = (data.hours || []).map(function (value) {
      return chip(Number(value) === Number(plan.hours), 'data-cons-hours="' + esc(value) + '"', value + " hours");
    }).join("");

    function moneyLine(label, bucket) {
      return '<div class="cons-total"><span>' + esc(label) + '</span><strong>' + esc(consumableMoney(bucket.copper, bucket.partial)) + "</strong></div>";
    }

    var skipped = (data.items || []).filter(function (item) {
      var line = byLine[item.id];
      return line && !line.need && item.count && Array.isArray(item.count.raids);
    }).map(function (item) {
      return esc(item.name) + " is listed for " + item.count.raids.map(function (id) {
        var named = consumableRaid(data, id);
        return named && named.name ? named.name : id;
      }).join(" and ") + " only.";
    });

    function card(item) {
      var line = byLine[item.id];
      var selected = plan.economy[item.id] && item.economy ? item.economy : item;
      var unitText = selected.unit_copper == null ? "Not listed" : formatCopper(selected.unit_copper);
      var lineText = line.lineCopper == null ? "Not priced" : formatCopper(line.lineCopper);
      var shortText = !line.short ? "Have enough" : ("Buy " + line.short + " · " + (line.shortCopper == null ? "not priced" : formatCopper(line.shortCopper)));
      var owned = have[selected.id] || 0;
      var estimate = consumableEstimate(item, raid, hours, line.need);
      var durationNote = selected.duration_note || "";
      var alt = "";
      if (item.economy) {
        var other = selected === item.economy ? item : item.economy;
        var otherPrice = other.unit_copper == null ? "not listed" : formatCopper(other.unit_copper);
        alt = '<div class="cons-alt"><p><span class="tag">' + (selected === item.economy ? "Instead" : "Cheaper") + "</span> " +
          itemLink(other) + " · " + esc(otherPrice) + "</p><p>" + esc(other.effect || "") + "</p><p class=\"note\">" + esc(other.when || "") + "</p>" +
          '<button type="button" class="linkish" data-cons-economy="' + esc(item.id) + '" aria-pressed="' + (selected === item.economy ? "true" : "false") + '">' +
          (selected === item.economy ? "Count " + esc(item.name) + " instead" : "Count " + esc(other.name) + " instead") + "</button></div>";
      }
      var vendor = "";
      if (item.vendor_drink) {
        vendor = '<p class="note"><span class="tag">Vendor drink</span> ' + itemLink(item.vendor_drink) + " · " +
          esc(formatCopper(item.vendor_drink.unit_copper)) + ". " + esc(item.vendor_drink.effect || "") + " " + esc(item.vendor_drink.note || "") + "</p>";
      }
      return '<article class="cons-card" data-cons-line="' + esc(selected.id) + '" data-need="' + line.need + '" data-price="' +
        (selected.unit_copper == null ? "" : String(selected.unit_copper)) + '">' +
        '<header class="cons-top"><h3>' + itemLink(selected === item ? item : selected) + "</h3>" +
        '<div class="cons-have"><button type="button" data-step="-1" aria-label="One less ' + esc(selected.name) + '">−</button>' +
        '<input type="number" min="0" inputmode="numeric" value="' + owned + '" data-have="' + esc(selected.id) + '" aria-label="' + esc(selected.name) + ' on hand">' +
        '<button type="button" data-step="1" aria-label="One more ' + esc(selected.name) + '">+</button>' +
        "<span>of <strong>" + line.need + "</strong></span></div></header>" +
        "<p>" + esc(selected.effect || "") + "</p>" +
        '<p class="note">' + esc(selected.when || "") + "</p>" +
        '<p class="note">' + esc(estimate) + "</p>" +
        (durationNote ? '<p class="note">' + esc(durationNote) + "</p>" : "") +
        '<p class="cons-price"><span>Each <strong>' + esc(unitText) + '</strong></span><span>This night <strong>' + esc(lineText) +
        '</strong></span><span data-short>' + esc(shortText) + "</span></p>" +
        vendor + alt + "</article>";
    }

    var groups = [
      { id: "core", title: "Core" },
      { id: "prog", title: "Prog / optional" }
    ].map(function (group) {
      var cards = (data.items || []).filter(function (item) {
        return (item.tier === "prog" ? "prog" : "core") === group.id && byLine[item.id] && byLine[item.id].need > 0;
      }).map(card).join("");
      if (!cards) return "";
      return '<h3 class="cons-tier">' + esc(group.title) + '</h3><div class="cons-list">' + cards + "</div>";
    }).join("");

    var intro = (data.intro || []).map(function (paragraph) { return "<p>" + esc(paragraph) + "</p>"; }).join("");
    var sources = (data.sources || []).map(function (line) { return "<li>" + esc(line) + "</li>"; }).join("");
    var priceWhen = data.prices && data.prices.as_of ? formatPriceWhen(data.prices.as_of) : "";

    return '<section id="consumables"' + paneAttrs("consumables") + ">" +
      "<h2>Consumables</h2>" +
      '<div class="cons-intro">' + intro + "</div>" +
      '<div class="cons-tools">' +
      '<div class="chip-row" role="radiogroup" aria-label="Raid">' + raidChips + "</div>" +
      '<div class="chip-row" role="radiogroup" aria-label="Night length">' + hourChips + "</div>" +
      '<p class="note">' + esc(raid.name) + " · " + raid.players + " players · " + raid.bosses +
      (raid.bosses === 1 ? " boss" : " bosses") + " · " + hours + " hours</p></div>" +
      '<div class="cons-sum">' +
      moneyLine("Core", totals.core) +
      moneyLine("Prog / optional", totals.prog) +
      '<div class="cons-total"><span>Still to buy</span><strong data-cons-buy>' + esc(consumableMoney(totals.buy.copper, totals.buy.partial)) + "</strong></div>" +
      "</div>" +
      '<p class="note">Night totals are the full count. Still to buy subtracts what this browser has saved. A + means a counted line has no price.' +
      (priceWhen ? " Auction prices: " + esc(data.prices.source || "US Normal Horde") + ", " + esc(priceWhen) + "." : "") +
      (data.prices && data.prices.note ? " " + esc(data.prices.note) : "") + "</p>" +
      groups +
      (skipped.length ? '<p class="note">' + skipped.join(" ") + "</p>" : "") +
      (sources ? '<ul class="plain cons-sources">' + sources + "</ul>" : "") +
      "</section>";
  }

  function render(guide, character, itemDb, owned) {
    var index = equippedIndex(character);
    var wearing = wearingBySlot(character);
    var catalog = buildCatalog(guide);
    var db = indexItems(itemDb);
    scoring = { cfg: typeof PrebisScore === "undefined" ? null : PrebisScore.config(guide), sets: setIndex(guide) };
    var assignment = assignmentFor(guide, owned, index);
    linkDb = db;
    linkDb2 = null;
    var progress = buildProgress(guide, character, db, owned);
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
    var metaHtml = '<p class="updated-line"><span>Updated ' +
      esc(formatDate(guide.meta.updated)) +
      "</span><span>Raids open " +
      esc(formatDate(guide.meta.raid_open)) +
      "</span></p>" + renderBoard(progress);

    app.className = "";
    app.innerHTML =
      headerHtml("prebis", esc(guide.meta.title), headerStats(progress), character) +
      shellOpen("prebis", PREBIS_NAV) +
      renderGlance(guide, assignment, catalog, db, metaHtml, wearing) +
      renderCharacter(character) +
      renderAbout(guide) +
      renderWeights(guide, itemDb, "weights") +
      '<div id="slots"' + paneAttrs("slots") + ">" +
      '<div class="slot-tools"><h2>Slots</h2><span class="tools"><button type="button" class="linkish" id="toggle-slots">Open all</button><button type="button" class="linkish" id="clear-checks">Clear checkmarks</button></span></div>' +
      '<div class="slot-board">' + renderSlots(guide, owned, index, wearing, db, assignment) + "</div>" +
      "</div>" +
      fold("plan", "Farming plan", '<p class="note">' + esc(guide.farming_plan.intro) + "</p><ol>" + plan + "</ol>") +
      renderSets(guide, owned, index, catalog) +
      renderEnchants(guide, wearing, db) +
      renderConsumables(page.consumables) +
      fold("notes", "Horde notes", '<ul class="plain">' + notes + "</ul>") +
      fold("sources", "Sources", '<p class="note">' + esc(guide.sources_intro) + '</p><ul class="plain">' + sources + "</ul>") +
      fold("changelog", "Changes", changes, "changelog") +
      '<p class="foot">Checkmarks and consumable counts stay in this browser. Enchants come from the character sync. Item stats come from data/items.json.</p></div></div>';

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
    app.querySelectorAll(".loc-chip").forEach(function (chip) {
      chip.addEventListener("click", function () {
        glanceView.location = chip.getAttribute("data-loc") || "";
        glanceFocus = "filter";
        render(guide, character, itemDb, owned);
      });
    });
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
    bindConsumables(function () { render(guide, character, itemDb, owned); });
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
      var filterEl = app.querySelector('.loc-chip[aria-pressed="true"]');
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

  // Full score when every line is priced; otherwise the priced-stat floor.
  function raidPriced(record, cfg) {
    if (!record || !cfg || typeof PrebisScore === "undefined") return null;
    var full = PrebisScore.score(record, cfg);
    if (full) return { value: full.value, estimate: !!full.estimate, floor: false };
    if (typeof PrebisScore.statsScore !== "function") return null;
    var stats = PrebisScore.statsScore(record, cfg);
    if (!stats) return null;
    return { value: stats.value, estimate: !!stats.estimate, floor: !!stats.floor };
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
    var raidDb = mergeItemDb(raidItemDb, prebisItemDb);
    var preDb = indexItems(prebisItemDb);
    var wearing = wearingBySlot(character);
    var index = equippedIndex(character);
    var ownedMap = owned || {};
    var preById = {};
    (prebisGuide.slots || []).forEach(function (slot) { preById[slot.id] = slot; });
    var held = mainHandHeld(wearing, preDb);
    var slots = (raidGuide.slots || []).map(function (slot) {
      var pick = slot.pick || null;
      var pickRecord = pick ? lookupRecord(pick, raidDb) : null;
      var pickScore = pick && ctx.cfg ? PrebisScore.score(pickRecord, ctx.cfg) : null;
      var pickStats = !pickScore && pick && ctx.cfg && typeof PrebisScore.statsScore === "function"
        ? PrebisScore.statsScore(pickRecord, ctx.cfg) : null;
      var pickFloor = pickStats && pickStats.floor ? pickStats : null;
      var alternatives = (slot.alternatives || []).map(function (item) {
        var result = pick && ctx.cfg ? compare(item, pick, raidDb, ctx) : null;
        // A two-hand alternative replaces the main-hand pick and the off-hand pick.
        if (slot.id === "main-hand" && pick && ctx.cfg) {
          var itemRec = lookupRecord(item, raidDb);
          var pickRec = lookupRecord(pick, raidDb);
          var offSlot = (raidGuide.slots || []).filter(function (row) { return row.id === "off-hand"; })[0];
          var offPick = offSlot && offSlot.pick;
          var offScore = offPick ? raidPriced(lookupRecord(offPick, raidDb), ctx.cfg) : null;
          var base = pickRec ? raidPriced(pickRec, ctx.cfg) : null;
          var alt = itemRec ? raidPriced(itemRec, ctx.cfg) : null;
          if (itemRec && pickRec && itemRec.slot === "Two-Hand" && pickRec.slot !== "Two-Hand" && offScore && base && alt) {
            var pair = base.value + offScore.value;
            var estimate = !!(alt.estimate || offScore.estimate || base.estimate || alt.floor || offScore.floor || base.floor);
            result = {
              ratio: alt.value / pair,
              estimate: estimate,
              notes: result && result.notes ? result.notes : [],
              title: "Score " + alt.value.toFixed(1) + (alt.floor ? "+" : "") + " vs " + pair.toFixed(1) +
                (base.floor || offScore.floor ? "+" : "") + " for " + pick.item + " plus " + offPick.item +
                (estimate ? ". Includes estimates." : ".")
            };
          }
        }
        return { item: item, result: result };
      });
      var equipped = wearing.get(slot.id) || null;
      var equippedItem = equipped && equipped.name ? { item: equipped.name, item_id: equipped.item_id } : null;
      var equippedScore = equippedItem && ctx.cfg ? PrebisScore.score(lookupEither(equippedItem, raidDb, preDb), ctx.cfg) : null;
      var preSlot = preById[slot.id];
      var prePick = preSlot && preSlot.pick ? preSlot.pick : null;
      var preScore = prePick && ctx.cfg ? PrebisScore.score(lookupRecord(prePick, preDb), ctx.cfg) : null;
      var best = pick || (slot.alternatives || [])[0] || null;
      var bestScore = best && ctx.cfg ? raidPriced(lookupRecord(best, raidDb), ctx.cfg) : null;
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
          standing = {
            text: "??% of raid pick",
            kind: "none",
            title: pickFloor
              ? "Not priced against the bonus effect. Priced stats are at least " + (Math.round(pickFloor.value * 10) / 10).toFixed(1) + "."
              : "Not priced"
          };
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
        pickFloor: pickFloor,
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

  function floorMark(scored) {
    if (!scored || !scored.floor) return "";
    var n = (Math.round(scored.value * 10) / 10).toFixed(1);
    var title = "Bonus effect is not priced. The score is at least " + n + ".";
    return '<span class="pct floor" title="' + esc(title) + '">' + n + "+</span>";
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

  function raidRow(item, owned, index, db, pickParts, isPick, result, comparable, floorHtml) {
    var equipped = isEquipped(item, index);
    return (
      '<div class="row raid' + (isPick ? " pick" : "") + '">' +
      '<div class="have">' + checkbox(item, owned) + "</div>" +
      '<div class="name">' + itemLink(item) +
      (equipped ? '<span class="tag">equipped</span>' : "") +
      setTag(item, db) +
      (isPick ? (floorHtml ? " " + floorHtml : "") : raidPct(result, comparable)) +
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

  function preWeaponPair(prebisGuide, preDb, cfg) {
    var main = slotById(prebisGuide, "main-hand");
    var off = slotById(prebisGuide, "off-hand");
    if (!cfg || !main || !main.pick || !off || !off.pick) return null;
    var mainScore = PrebisScore.score(lookupRecord(main.pick, preDb), cfg);
    var offScore = PrebisScore.score(lookupRecord(off.pick, preDb), cfg);
    if (!mainScore || !offScore) return null;
    return {
      value: mainScore.value + offScore.value,
      estimate: !!(mainScore.estimate || offScore.estimate),
      name: main.pick.item + " + " + off.pick.item
    };
  }

  function roundPoint(value) {
    return Math.round(value * 10) / 10;
  }

  function upgradeCountText(total, needed) {
    var noun = total === 1 ? "upgrade" : "upgrades";
    return total + " " + noun + " · " + needed + " still needed";
  }

  // Encounter order inside each raid. A name that is not listed sorts after these
  // bosses and before trash, quests, and other non-boss sources.
  var ENCOUNTER_ORDER = {
    "barrow-deeps": [
      "Chillhowl",
      "Elder Tangleclaw",
      "Khalith the Dreadspinner",
      "Amethrax",
      "Well of Sorrow",
      "Del'lynar Songwood",
      "Ravus and Darlissa",
      "Sonya Darkhallow",
      "Umbrinoth"
    ],
    "hyjal-summit": [
      "Bandalar",
      "Old Gloomlurker",
      "Gharalis the Abyssal",
      "Kathris the Haunted",
      "Anara Chillwind",
      "Elder Minderel",
      "Tracker Stillwind",
      "Ancient of Decay",
      "Time-Lost Battalion",
      "Sylvestris Dusksong",
      "Council of Thorns",
      "Nythus the Dreambound",
      "The Wild King"
    ],
    "onyxias-lair": [
      "Onyxia"
    ]
  };

  // Another name for the same encounter step.
  var ENCOUNTER_ALIASES = {
    "barrow-deeps": {
      "broodweaver arrax": "khalith the dreadspinner"
    }
  };

  function bossMatchKey(name) {
    return String(name || "")
      .toLowerCase()
      .replace(/['’`]/g, "")
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function encounterRank(raidId, bossName) {
    var table = ENCOUNTER_ORDER[raidId] || [];
    var key = bossMatchKey(bossName);
    var aliases = ENCOUNTER_ALIASES[raidId] || {};
    if (aliases[key]) key = aliases[key];
    var fuzzy = -1;
    var fuzzyLen = 0;
    var i;
    for (i = 0; i < table.length; i += 1) {
      var known = bossMatchKey(table[i]);
      if (!known) continue;
      if (key === known) return i;
      // "Council of Thorns (Lady Starsong)" still contains the encounter name.
      if (known.length >= 4 && key.indexOf(known) !== -1 && known.length > fuzzyLen) {
        fuzzy = i;
        fuzzyLen = known.length;
      }
    }
    return fuzzy;
  }

  // Known bosses, then any other boss name, then trash, quests, and other non-boss sources.
  function bossSortTuple(raidId, boss) {
    var kind = boss && boss.kind;
    var name = boss && boss.name || "";
    if (kind === "boss") {
      var rank = encounterRank(raidId, name);
      if (rank >= 0) return [0, rank, bossMatchKey(name)];
      return [1, 0, bossMatchKey(name)];
    }
    if (kind === "trash") return [2, 0, bossMatchKey(name)];
    if (kind === "quest") return [3, 0, bossMatchKey(name)];
    return [4, 0, bossMatchKey(name)];
  }

  function orderBosses(raidId, bosses) {
    return (bosses || []).slice().sort(function (a, b) {
      var left = bossSortTuple(raidId, a);
      var right = bossSortTuple(raidId, b);
      var i;
      for (i = 0; i < left.length; i += 1) {
        if (left[i] < right[i]) return -1;
        if (left[i] > right[i]) return 1;
      }
      return 0;
    });
  }

  // Raid drops that beat the pre-raid pick for that slot.
  // A two-hand weapon is compared with the pre-raid main hand and off hand together.
  // Rings and trinkets use the pre-raid pick of the slot the item fills.
  // An item listed on both of a pair is kept once, on the slot where it is the pick when that slot is an upgrade.
  // A bonus effect that cannot be priced stays off unless the priced stats alone beat that pick.
  // Bosses follow the raid's encounter order. Trash, quests, and other non-boss sources come last.
  function raidUpgrades(raidGuide, prebisGuide, raidItemDb, prebisItemDb, character, owned) {
    var cfg = typeof PrebisScore === "undefined" ? null : PrebisScore.config(prebisGuide);
    var raidDb = mergeItemDb(raidItemDb, prebisItemDb);
    var preDb = indexItems(prebisItemDb);
    var raidSets = setIndex(raidGuide || {});
    var preSets = setIndex(prebisGuide || {});
    var index = equippedIndex(character);
    var ownedMap = owned || {};
    var preById = {};
    (prebisGuide && prebisGuide.slots || []).forEach(function (slot) { preById[slot.id] = slot; });
    var slotOrder = {};
    (raidGuide && raidGuide.slots || []).forEach(function (slot, order) { slotOrder[slot.id] = order; });
    var pair = preWeaponPair(prebisGuide, preDb, cfg);
    var kept = new Map();

    function consider(slot, item, isPick) {
      if (!cfg || !item || typeof PrebisScore.statsScore !== "function") return;
      var record = lookupRecord(item, raidDb);
      var scored = PrebisScore.statsScore(record, cfg);
      if (!scored) return;
      var floor = !!scored.floor;
      var preSlot = preById[slot.id];
      var twoHand = !!(record && record.slot === "Two-Hand" && (slot.id === "main-hand" || slot.id === "off-hand"));
      var baseValue = null;
      var baseEstimate = false;
      var baseName = "";
      var ref = null;
      if (twoHand) {
        if (!pair) return;
        baseValue = pair.value;
        baseEstimate = pair.estimate;
        baseName = pair.name;
      } else {
        if (!preSlot || !preSlot.pick) return;
        var preScored = PrebisScore.score(lookupRecord(preSlot.pick, preDb), cfg);
        if (!preScored) return;
        baseValue = preScored.value;
        baseEstimate = !!preScored.estimate;
        baseName = preSlot.pick.item;
        ref = preSlot.pick;
      }
      var adj = setAdjust(item, ref, raidSets, preSets, cfg);
      var effective = scored.value + adj.adjust;
      if (!(baseValue > 0)) return;
      var altRounded = roundPoint(effective);
      var baseRounded = roundPoint(baseValue);
      if (!(altRounded > baseRounded)) return;
      var estimate = !!(scored.estimate || baseEstimate || adj.estimate);
      var delta = roundPoint(altRounded - baseRounded);
      var pct = Math.round((effective / baseValue) * 100);
      var notes = [];
      if (floor) notes.push("Bonus effect is not priced, so the score is at least " + altRounded.toFixed(1));
      if (estimate) notes.push("Includes estimates");
      var title = "Score " + scored.value.toFixed(1) + (floor ? "+" : "") +
        (adj.adjust ? (adj.adjust > 0 ? " + " : " − ") + Math.abs(adj.adjust).toFixed(1) + " set = " + altRounded.toFixed(1) : "") +
        " vs " + baseValue.toFixed(1) + " for " + baseName +
        (notes.length ? ". " + notes.join(". ") + "." : ".");
      var source = raidDropSource(item.where, raidGuide);
      var equipped = isEquipped(item, index);
      var manual = isManual(item, ownedMap);
      var obtained = equipped || manual;
      var entry = {
        key: norm(item.item),
        item: item,
        slotId: twoHand ? "two-hand" : slot.id,
        slotName: twoHand ? "Two-hand" : slot.name,
        slotOrder: slotOrder[slot.id] == null ? 999 : slotOrder[slot.id],
        twoHand: twoHand,
        role: isPick ? "pick" : "alt",
        roleLabel: isPick ? "#1 Raid BiS" : "Raid upgrade",
        score: altRounded,
        baseline: baseRounded,
        baselineName: baseName,
        delta: delta,
        pct: pct,
        estimate: estimate,
        floor: floor,
        notes: adj.notes,
        title: title,
        equipped: equipped,
        obtained: obtained,
        needed: !obtained,
        status: equipped ? "Equipped" : (manual ? "Owned" : "Needed"),
        source: source
      };
      var prev = kept.get(entry.key);
      if (!prev || (entry.role === "pick" && prev.role !== "pick")) kept.set(entry.key, entry);
    }

    (raidGuide && raidGuide.slots || []).forEach(function (slot) {
      if (slot.pick) consider(slot, slot.pick, true);
      (slot.alternatives || []).forEach(function (item) { consider(slot, item, false); });
    });

    var byRaid = new Map();
    raidCatalog(raidGuide).forEach(function (raid, order) {
      byRaid.set(raid.id, { id: raid.id, name: raid.name, order: order, bosses: new Map(), seen: 0 });
    });
    function ensureRaid(source) {
      if (!byRaid.has(source.raidId)) {
        var order = source.raidId === "several" ? 100 : 101;
        byRaid.set(source.raidId, { id: source.raidId, name: source.raidName, order: order, bosses: new Map(), seen: 0 });
      }
      return byRaid.get(source.raidId);
    }
    kept.forEach(function (entry) {
      var raid = ensureRaid(entry.source);
      var bossKey = entry.source.bossId;
      if (!raid.bosses.has(bossKey)) {
        raid.bosses.set(bossKey, {
          id: bossKey,
          name: entry.source.boss,
          kind: entry.source.kind,
          seen: raid.seen,
          items: []
        });
        raid.seen += 1;
      }
      raid.bosses.get(bossKey).items.push(entry);
    });

    function tally(items) {
      var needed = 0;
      items.forEach(function (item) { if (item.needed) needed += 1; });
      return { total: items.length, needed: needed, obtained: items.length - needed };
    }

    var raids = Array.from(byRaid.values()).sort(function (a, b) { return a.order - b.order || a.name.localeCompare(b.name); });
    var all = [];
    raids.forEach(function (raid) {
      raid.bosses = orderBosses(raid.id, Array.from(raid.bosses.values()));
      raid.items = [];
      raid.bosses.forEach(function (boss) {
        boss.items.sort(function (a, b) {
          return a.slotOrder - b.slotOrder || b.delta - a.delta || a.item.item.localeCompare(b.item.item);
        });
        boss.items.forEach(function (item) { raid.items.push(item); all.push(item); });
        var bossCount = tally(boss.items);
        boss.total = bossCount.total;
        boss.needed = bossCount.needed;
        boss.obtained = bossCount.obtained;
      });
      var raidCount = tally(raid.items);
      raid.total = raidCount.total;
      raid.needed = raidCount.needed;
      raid.obtained = raidCount.obtained;
      raid.empty = raid.total === 0;
    });
    var totals = tally(all);
    return {
      raids: raids,
      items: all,
      total: totals.total,
      needed: totals.needed,
      obtained: totals.obtained
    };
  }

  function upgradeStatusTag(item) {
    if (item.status === "Equipped") return '<span class="tag">Equipped</span>';
    if (item.status === "Owned") return '<span class="state on">Owned</span>';
    return '<span class="state">Needed</span>';
  }

  function upgradeNotesHtml(notes) {
    return (notes || []).map(function (note) {
      return '<span class="pct-set" title="' + esc(note.title) + '">' + esc(note.text) + "</span>";
    }).join("");
  }

  function upgradeWhere(item) {
    var where = String(item.item && item.item.where || "");
    var simple = item.source.boss + ", " + item.source.raidName;
    if (!where || where === simple) return "";
    return '<p class="up-where">' + esc(where) + "</p>";
  }

  function upgradeRow(item, owned, db) {
    var pct = (item.estimate ? "≈" : "") + item.pct + "%";
    var scoreText = item.score.toFixed(1) + (item.floor ? "+" : "");
    var floorNote = item.floor ? ' <span class="up-floor">Bonus not priced.</span>' : "";
    var unconfirmed = item.item && item.item.confirmed === false ? '<span class="tag unconfirmed">Unconfirmed</span>' : "";
    return '<li class="up-row" data-status="' + esc(item.status) + '" data-slot="' + esc(item.slotId) + '" data-role="' + esc(item.role) + '">' +
      '<div class="up-check">' + checkbox(item.item, owned) + "</div>" +
      '<div class="up-main"><p class="up-name">' + itemLink(item.item) +
      '<span class="tag slot-tag">' + esc(item.slotName) + "</span>" +
      '<span class="state' + (item.role === "pick" ? " raidbis" : "") + '">' + esc(item.roleLabel) + "</span>" +
      upgradeStatusTag(item) + unconfirmed + setTag(item.item, db) + "</p></div>" +
      '<p class="up-delta" title="' + esc(item.title) + '">' +
      '<span class="up-score"><span class="up-k">Score</span> ' + scoreText + "</span>" +
      '<span class="up-gain"><span class="up-k">Gain</span> +' + item.delta.toFixed(1) + "</span>" +
      '<span class="up-pct"><span class="up-k">Of pre-raid</span> ' + esc(pct) + "</span></p>" +
      '<p class="up-stats">' + statsHtml(item.item, db, null) + "</p>" +
      '<p class="up-vs">vs ' + esc(item.baselineName) + (item.notes && item.notes.length ? " " : "") + upgradeNotesHtml(item.notes) + floorNote + "</p>" +
      upgradeWhere(item) + "</li>";
  }

  function upgradeMatches(item, options) {
    if (options.raid && item.source.raidId !== options.raid) return false;
    if (options.hideOwned && !item.needed) return false;
    return true;
  }

  function raidUpgradeMarkup(board, raidDb, owned, options) {
    var view = options || {};
    linkDb = raidDb;
    var filtered = !!(view.raid || view.hideOwned);
    var visibleItems = (board.items || []).filter(function (item) { return upgradeMatches(item, view); });
    var visible = visibleItems.length;
    var visibleNeeded = 0;
    visibleItems.forEach(function (item) { if (item.needed) visibleNeeded += 1; });
    var chips = [{ id: "", name: "All raids" }].concat((board.raids || []).map(function (raid) {
      return { id: raid.id, name: raid.name };
    }));
    var raidChips = chips.map(function (chip) {
      var on = (view.raid || "") === chip.id;
      var focus = "raid:" + (chip.id || "all");
      return '<button type="button" class="loc-chip" data-up-raid="' + esc(chip.id) + '" data-up-focus="' + esc(focus) + '" aria-pressed="' +
        (on ? "true" : "false") + '">' + esc(chip.name) + "</button>";
    }).join("");
    var tools = '<div class="glance-tools up-tools"><div class="tool-loc"><span class="tool-label">Raid</span>' + raidChips +
      '<button type="button" class="loc-chip" data-up-hide="1" data-up-focus="hide" aria-pressed="' +
      (view.hideOwned ? "true" : "false") + '">Hide obtained</button></div></div>';
    var summary = '<div class="up-sum" aria-label="Upgrade counts"><p class="up-total"><span>Upgrades</span><strong>' +
      visible + '</strong></p><p class="up-total"><span>Still needed</span><strong>' + visibleNeeded + "</strong></p></div>";
    var filterNote = filtered
      ? '<p class="note up-filter-note">Showing ' + visible + " of " + board.total + ".</p>"
      : "";
    var blocks = (board.raids || []).filter(function (raid) {
      return !view.raid || raid.id === view.raid;
    }).map(function (raid) {
      var bosses = (raid.bosses || []).map(function (boss) {
        var rows = boss.items.filter(function (item) { return upgradeMatches(item, view); });
        if (!rows.length) return "";
        return '<div class="up-boss" id="raid-up-' + esc(raid.id) + "-" + esc(boss.id) + '"><div class="up-head"><h4>' +
          esc(boss.name) + '</h4><p class="up-count">' + esc(upgradeCountText(boss.total, boss.needed)) + "</p></div>" +
          '<ul class="up-list">' + rows.map(function (item) { return upgradeRow(item, owned || {}, raidDb); }).join("") + "</ul></div>";
      }).join("");
      var body = bosses;
      if (!raid.total) body = '<p class="note">No priced upgrade over pre-raid BiS.</p>';
      else if (!bosses && view.hideOwned) body = '<p class="note">Every listed upgrade in this raid is obtained.</p>';
      return '<section class="up-raid" id="raid-up-' + esc(raid.id) + '" data-raid="' + esc(raid.id) + '"><div class="up-head"><h3>' +
        esc(raid.name) + '</h3><p class="up-count">' + esc(upgradeCountText(raid.total, raid.needed)) + "</p></div>" + body + "</section>";
    }).join("");
    var empty = board.total ? "" : '<p class="note">No priced raid drop scores above the pre-raid pick.</p>';
    return "<h2>Upgrades</h2>" +
      '<p class="note">Raid drops that score above the pre-raid pick for that slot. A two-hand weapon is compared with the pre-raid main hand and off hand together. Rings and trinkets use the pre-raid pick of the slot they fill. Set bonuses use the same adjustment as the rest of the list. A bonus effect that cannot be priced is included only when the priced stats alone beat that pick. The score then shows a +.</p>' +
      tools + summary + filterNote + empty + blocks;
  }

  function bindUpgradeTools(raidGuide, prebisGuide, raidItemDb, prebisItemDb, character, owned) {
    app.querySelectorAll("[data-up-raid]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        raidUpgradeView.raid = btn.getAttribute("data-up-raid") || "";
        raidUpgradeView.focus = btn.getAttribute("data-up-focus") || "";
        renderRaid(raidGuide, prebisGuide, raidItemDb, prebisItemDb, character, owned);
      });
    });
    var hideBtn = app.querySelector("[data-up-hide]");
    if (hideBtn) {
      hideBtn.addEventListener("click", function () {
        raidUpgradeView.hideOwned = !raidUpgradeView.hideOwned;
        raidUpgradeView.focus = "hide";
        renderRaid(raidGuide, prebisGuide, raidItemDb, prebisItemDb, character, owned);
      });
    }
    if (raidUpgradeView.focus) {
      var focusEl = app.querySelector('[data-up-focus="' + raidUpgradeView.focus + '"]');
      raidUpgradeView.focus = "";
      if (focusEl) focusEl.focus();
    }
  }

  function renderRaid(raidGuide, prebisGuide, raidItemDb, prebisItemDb, character, owned) {
    var model = raidModel(raidGuide, prebisGuide, raidItemDb, prebisItemDb, character, owned);
    var raidDb = mergeItemDb(raidItemDb, prebisItemDb);
    linkDb = raidDb;
    linkDb2 = indexItems(prebisItemDb);
    var raidProgress = buildRaidProgress(model);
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
      var summaryPick = slot.empty
        ? "No raid item known yet"
        : (slot.alternatives[0] ? slot.alternatives[0].item.item : "No raid pick");
      var summaryHtml = esc(summaryPick);
      var floorHtml = floorMark(slot.pickFloor);
      if (pick) summaryHtml = itemLink(pick) + (floorHtml ? " " + floorHtml : "");
      else if (slot.id === "off-hand") {
        var mainSlot = model.slots.filter(function (row) { return row.id === "main-hand"; })[0];
        var mainRec = mainSlot && mainSlot.pick ? lookupRecord(mainSlot.pick, raidDb) : null;
        summaryHtml = mainRec && mainRec.slot === "Two-Hand"
          ? esc("Covered by the staff")
          : esc(slot.alternatives[0] ? slot.alternatives[0].item.item : "No raid off-hand pick");
      }
      else if (slot.id === "relic") summaryHtml = esc("No Restoration pick");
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
          (pick ? raidRow(pick, owned, index, raidDb, null, true, null, false, floorHtml) : "") +
          (altRows
            ? '<details class="alts"><summary>' + altCountLabel(slot.alternatives.length) + '</summary><div class="alt-body">' + altRows + "</div></details>"
            : "");
      var pickCard = pick
        ? '<article class="card"><div class="card-head"><h3>' + esc(slot.name) + '</h3><div class="card-status">' +
          statusHtml +
          (slot.equipped && norm(slot.equipped.item) === norm(pick.item) ? '<span class="tag">Equipped</span>' : "") +
          checkbox(pick, owned) + "</div></div>" +
          '<p class="pick-name">' + itemLink(pick) + setTag(pick, raidDb) + (floorHtml ? " " + floorHtml : "") + "</p>" +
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
        '<details class="slot-group" id="raid-slot-' + esc(slot.id) + '"><summary class="slot-sum"><span class="ss-top"><span class="ss-name">' +
        esc(slot.name) + "</span>" + statusHtml + '</span><span class="ss-pick">' + summaryHtml + '</span><span class="ss-meta">' +
        bisHtml + "</span>" +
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
      headerHtml("raid", esc(raidGuide.meta.title), raidHeaderStats(raidProgress), character) +
      shellOpen("raid", RAID_NAV) +
      '<div id="raid-slots"' + paneAttrs("raid-slots") + ">" +
      '<p class="note raid-updated">Last updated ' + esc(updated) + ".</p>" +
      renderRaidBoard(raidProgress) +
      '<p class="note">' + esc(raidGuide.meta.summary || "") + "</p>" +
      who +
      '<div class="slot-tools"><h2>Slots</h2><span class="tools">' +
      '<button type="button" class="linkish" id="toggle-slots">Open all</button>' +
      '<button type="button" class="linkish" id="clear-checks">Clear checkmarks</button></span></div>' +
      '<div class="slot-board">' + rows + "</div></div>" +
      '<section class="block" id="raid-upgrades"' + paneAttrs("raid-upgrades") + ">" +
      raidUpgradeMarkup(raidUpgrades(raidGuide, prebisGuide, raidItemDb, prebisItemDb, character, owned), raidDb, owned, raidUpgradeView) +
      "</section>" +
      renderWeights(prebisGuide, prebisItemDb, "raid-weights") +
      renderSets(raidGuide, owned, index, catalog, "raid-sets") +
      '<section class="block" id="raid-changes"' + paneAttrs("raid-changes") + '><h2>Changes</h2><div class="changelog">' +
      (changeBody || '<p class="note">No changes yet.</p>') + "</div></section>" +
      '<p class="foot">Raid checkmarks stay in this browser and are separate from the pre-raid list. Item stats come from data/raid-items.json, then data/items.json.</p></div></div>';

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
    bindUpgradeTools(raidGuide, prebisGuide, raidItemDb, prebisItemDb, character, owned);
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
      '<div class="stats">' + statsHtml(item, balanceLookup(item, balanceDb, sharedDb) === lookupRecord(item, balanceDb) && lookupRecord(item, balanceDb) ? balanceDb : sharedDb, null) + "</div>" +
      (item.note ? '<p class="item-note">' + esc(item.note) + "</p>" : "") + "</div>"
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
    linkDb = balanceDb;
    linkDb2 = sharedDb;
    var index = equippedIndex(character);
    var balanceProgress = buildBalanceProgress(guide, model, owned, index);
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
      return '<details class="slot-group" id="balance-slot-' + esc(slot.id) + '"><summary class="slot-sum"><span class="ss-top"><span class="ss-name">' +
        esc(slot.name) + '</span></span><span class="ss-pick">' + itemLink(pick) + ' <span class="tag">' + esc(pick.cost || "") + "</span></span></summary>" +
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
      headerHtml("balance", esc(guide.meta.title), balanceHeaderStats(balanceProgress), character) +
      shellOpen("balance", BALANCE_NAV) +
      '<div id="balance-slots"' + paneAttrs("balance-slots") + ">" +
      renderBalanceBoard(balanceProgress) +
      '<p class="note">' + esc(guide.meta.summary || "") + "</p>" +
      '<p class="note">' + esc(guide.meta.total_note || "") + "</p>" +
      (setLine ? '<p class="note">' + setLine + "</p>" : "") +
      '<div class="slot-tools"><h2>Slots</h2><span class="tools">' +
      '<button type="button" class="linkish" id="toggle-slots">Open all</button>' +
      '<button type="button" class="linkish" id="clear-checks">Clear checkmarks</button></span></div>' +
      '<div class="slot-board">' + rows + "</div></div>" +
      renderWeights(page.guide, page.items, "balance-weights", guide) +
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
      headerHtml("balance", "Balance Druid — affordable set", "", page.character) +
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
      headerHtml("raid", "Restoration Druid Raid BiS — WoW Forever", "", page.character) +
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

  function enchantProgress(guide, character, itemDb) {
    var db = indexItems(itemDb);
    scoring = { cfg: typeof PrebisScore === "undefined" ? null : PrebisScore.config(guide), sets: setIndex(guide) };
    var wearing = wearingBySlot(character);
    var held = mainHandHeld(wearing, db);
    var progress = buildProgress(guide, character, db, {});
    var best = bestEnchant(guide, "main-hand", equippedWeaponHand(held));
    return {
      hand: equippedWeaponHand(held),
      enchant: best ? best.enchant : "",
      enchanted: progress.enchanted,
      denom: progress.enchantDenom
    };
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
      enchantProgress: enchantProgress,
      consumableNeed: consumableNeed,
      consumableTotals: consumableTotals,
      consumableHaveKey: CONSUMABLE_HAVE_KEY,
      navIds: PREBIS_NAV.map(function (item) { return item[0]; }),
      scoringSetNames: scoringSetNames,
      enchantableSlotIds: enchantableSlotIds,
      glanceEnchantHtml: glanceEnchantHtml
    };
    globalThis.PrebisRaid = {
      model: raidModel,
      upgrades: raidUpgrades,
      upgradeMarkup: raidUpgradeMarkup,
      dropSource: raidDropSource,
      orderBosses: orderBosses,
      navIds: RAID_NAV.map(function (item) { return item[0]; }),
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
    }).catch(function () { return {}; }),
    fetchJson("data/consumables.json").then(function (response) {
      return response.ok ? response.json() : null;
    }).catch(function () { return null; })
  ]).then(function (results) {
    page.guide = results[0];
    page.character = results[1];
    page.items = results[2];
    page.consumables = results[3];
    page.owned = loadOwned();
    routeHash();
  }).catch(function (err) {
    app.className = "error";
    app.textContent = err && err.message ? err.message : "The list failed to load.";
  });
  }
})();
