#!/usr/bin/env node
/**
 * Daily pre-BiS refresh: watch sources, fill missing Forever item stats,
 * and re-score the pre-raid list and the raid list with assets/score.js.
 * The raid list includes dungeon, quest, crafted, reputation, Alterac Valley,
 * PvP rank, world-drop, and world-boss sources as well as raid drops.
 *
 *   node scripts/refresh.mjs           report only
 *   node scripts/refresh.mjs --apply   write safe mechanical updates
 *
 * Exit 0  no material change
 * Exit 10 source text, rank, an outscored pick, ??% list, or validation needs a person
 * Exit 20 safe mechanical updates (stat fills, read_on, baseline state)
 * Exit 1  the data files could not be read, or the arguments are wrong
 *
 * Picks, blurbs, and changelog prose are never edited. data/character.json
 * is never read or written. Blizzard credentials are never printed.
 */

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PREBIS_PATH = resolve(ROOT, "data/prebis.json");
const ITEMS_PATH = resolve(ROOT, "data/items.json");
const RAIDBIS_PATH = resolve(ROOT, "data/raidbis.json");
const RAID_ITEMS_PATH = resolve(ROOT, "data/raid-items.json");
const STATE_PATH = resolve(ROOT, "data/source-state.json");
const SCORE_PATH = resolve(ROOT, "assets/score.js");

const UA = "wow-forever-prebis-refresh/1.0 (+https://github.com/christofferbraun/wow-forever-prebis)";
const MIN_GAP_MS = 1000;
const MAX_CRAWL_DELAY_MS = 10000;
const MAX_BODY = 2_000_000;
const MAX_TEXT = 120_000;
const EXCERPT = 800;
const ARMOR_IDS = ["head", "shoulders", "chest", "wrists", "hands", "waist", "legs", "feet"];
const MAX_COMBOS = 20_000_000;

const SLOT_MAP = {
  head: "Head",
  neck: "Neck",
  shoulder: "Shoulder",
  shoulders: "Shoulder",
  back: "Back",
  chest: "Chest",
  wrist: "Wrist",
  wrists: "Wrist",
  hand: "Hands",
  hands: "Hands",
  waist: "Waist",
  legs: "Legs",
  feet: "Feet",
  finger: "Finger",
  trinket: "Trinket",
  "main hand": "Main Hand",
  "one-hand": "One-Hand",
  "two-hand": "Two-Hand",
  "off hand": "Off Hand",
  "off-hand": "Off Hand",
  "held in off-hand": "Off Hand",
  relic: "Relic",
  ranged: "Relic",
};

const STAT_ORDER = [
  "STAMINA", "INTELLECT", "SPIRIT", "STRENGTH", "AGILITY",
  "SPELL_HEALING_DONE", "SPELL_DAMAGE_DONE", "SPELL_POWER",
  "MANA_REGEN", "CRIT", "HEALTH_REGEN",
  "FIRE_RESISTANCE", "NATURE_RESISTANCE", "FROST_RESISTANCE",
  "SHADOW_RESISTANCE", "ARCANE_RESISTANCE",
];

const GREEN_STATS = {
  intellect: "INTELLECT",
  spirit: "SPIRIT",
  stamina: "STAMINA",
  strength: "STRENGTH",
  agility: "AGILITY",
  "fire resistance": "FIRE_RESISTANCE",
  "nature resistance": "NATURE_RESISTANCE",
  "frost resistance": "FROST_RESISTANCE",
  "shadow resistance": "SHADOW_RESISTANCE",
  "arcane resistance": "ARCANE_RESISTANCE",
};

let requests = 0;

function redact(text) {
  let out = String(text ?? "");
  for (const secret of [process.env.BLIZZARD_CLIENT_ID, process.env.BLIZZARD_CLIENT_SECRET]) {
    if (secret && secret.length >= 4) out = out.split(secret).join("[redacted]");
  }
  return out;
}

function norm(name) {
  return String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function sameName(a, b) {
  const fold = (value) => norm(value).normalize("NFKC").replace(/[’‘ʼ]/g, "'");
  return fold(a) === fold(b);
}

function sha(text) {
  return createHash("sha256").update(text).digest("hex");
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function round2(value) {
  return Math.round((value + 1e-9) * 100) / 100;
}

function loadScore() {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(SCORE_PATH, "utf8"), context);
  if (!context.PrebisScore) throw new Error("assets/score.js did not define PrebisScore");
  return context.PrebisScore;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function classicUrl(url) {
  return /static-classic|classic1x|\/classic\/|season-of-discovery|\bsod\b/i.test(String(url || ""));
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

const lastHit = new Map();

async function waitTurn(origin, delayMs) {
  const gap = Math.min(MAX_CRAWL_DELAY_MS, Math.max(MIN_GAP_MS, delayMs || 0));
  const last = lastHit.get(origin) || 0;
  const wait = last + gap - Date.now();
  if (wait > 0) await sleep(wait);
  lastHit.set(origin, Date.now());
}

function parseRobots(text) {
  const groups = [];
  let group = null;
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.split("#")[0].trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key === "user-agent") {
      if (!group || group.started) {
        group = { agents: [], allow: [], disallow: [], delay: 0, started: false };
        groups.push(group);
      }
      group.agents.push(value.toLowerCase());
    } else if (!group) {
      continue;
    } else if (key === "allow" || key === "disallow") {
      group.started = true;
      group[key].push(value);
    } else if (key === "crawl-delay") {
      group.started = true;
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) group.delay = n * 1000;
    } else {
      group.started = true;
    }
  }
  return groups;
}

function ruleMatches(rule, path) {
  if (!rule) return false;
  const end = rule.endsWith("$");
  const body = end ? rule.slice(0, -1) : rule;
  const pattern = "^" + body.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + (end ? "$" : "");
  return new RegExp(pattern).test(path);
}

function groupAllows(group, path) {
  if (!group) return true;
  let bestLen = -1;
  let allowed = true;
  const consider = (rule, isAllow) => {
    if (!rule || !ruleMatches(rule, path)) return;
    if (rule.length > bestLen || (rule.length === bestLen && isAllow)) {
      bestLen = rule.length;
      allowed = isAllow;
    }
  };
  for (const rule of group.disallow) consider(rule, false);
  for (const rule of group.allow) consider(rule, true);
  return bestLen < 0 ? true : allowed;
}

function matchingGroup(groups) {
  const agent = UA.toLowerCase();
  let best = null;
  let bestLen = -1;
  for (const group of groups) {
    for (const name of group.agents) {
      if (name === "*") continue;
      if (agent.includes(name) && name.length > bestLen) {
        best = group;
        bestLen = name.length;
      }
    }
  }
  if (best) return best;
  return groups.find((group) => group.agents.includes("*")) || null;
}

const robotsCache = new Map();

async function robotsFor(url) {
  const origin = new URL(url).origin;
  if (robotsCache.has(origin)) return robotsCache.get(origin);
  const robotsUrl = origin + "/robots.txt";
  let record = { group: null, delay: 0, note: null };
  try {
    await waitTurn(origin, MIN_GAP_MS);
    requests += 1;
    const response = await fetch(robotsUrl, {
      headers: { "User-Agent": UA, Accept: "text/plain,*/*" },
      redirect: "follow",
      signal: AbortSignal.timeout(20000),
    });
    if (response.status === 404) {
      release(response);
      record = { group: null, delay: 0, note: null };
    } else if (!response.ok) {
      release(response);
      record = { group: null, delay: 0, note: "robots.txt HTTP " + response.status };
    } else {
      const text = await readBody(response);
      const group = matchingGroup(parseRobots(text));
      record = { group, delay: group ? group.delay : 0, note: null };
    }
  } catch (error) {
    record = { group: null, delay: 0, note: "robots.txt " + redact(error.message || error) };
  }
  robotsCache.set(origin, record);
  return record;
}

async function readBody(response) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      throw new Error("response larger than 2MB");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function politeGet(url, headers) {
  const robots = await robotsFor(url);
  const path = new URL(url).pathname + new URL(url).search;
  if (robots.group && !groupAllows(robots.group, path)) {
    return { ok: false, robots: true, error: "robots.txt disallows this path", note: robots.note };
  }
  await waitTurn(new URL(url).origin, robots.delay);
  requests += 1;
  const response = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.8", ...headers },
    redirect: "follow",
    signal: AbortSignal.timeout(25000),
  });
  if (classicUrl(response.url)) {
    release(response);
    return { ok: false, status: response.status, error: "redirected to a Classic Era URL", finalUrl: response.url };
  }
  return { ok: true, response, robotsNote: robots.note };
}

function release(response) {
  if (response && response.body && response.body.cancel) {
    response.body.cancel().catch(() => {});
  }
}

function decodeEntities(text) {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => (Number(n) < 32 ? " " : String.fromCodePoint(Number(n))))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => {
      const code = parseInt(n, 16);
      return code < 32 ? " " : String.fromCodePoint(code);
    });
}

function stableJson(value) {
  if (Array.isArray(value)) return value.map(stableJson);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = stableJson(value[key]);
    return out;
  }
  return value;
}

function normalizeContent(body, contentType) {
  const trimmed = String(body || "").trim();
  if (/json/i.test(contentType || "") || trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      let text = JSON.stringify(stableJson(JSON.parse(trimmed)));
      if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT);
      return text;
    } catch {
      // Fall through and treat the body as markup.
    }
  }
  let text = trimmed;
  text = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ");
  text = text.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ");
  // Some guides (Wowhead) put the article in noscript and the comments in another.
  // Judge each block on its own so a later tracking pixel cannot swallow the article.
  text = text.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, (block) => {
    if (/user-comments|quantserve|googletagmanager|doubleclick|googlesyndication|enable JavaScript/i.test(block)) return " ";
    return block.replace(/<\/?noscript\b[^>]*>/gi, " ");
  });
  text = text.replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ");
  text = text.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, " ");
  text = text.replace(/<!--[\s\S]*?-->/g, " ");
  text = text.replace(/<(?:ins|div|aside|section)\b[^>]*(?:id|class)=["'][^"']*(?:adsbygoogle|advertisement|ad-slot|ad-container|cookie-banner|cookie-consent|onetrust)[^"']*["'][^>]*>[\s\S]*?<\/(?:ins|div|aside|section)>/gi, " ");
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<\/(?:p|div|tr|li|h[1-6]|section|article|td|th)>/gi, "\n");
  text = text.replace(/<[^>]+>/g, " ");
  text = decodeEntities(text);
  text = text.replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g, " ");
  text = text.replace(/\b\d+\s+(?:seconds?|minutes?|hours?|days?|weeks?)\s+ago\b/gi, " ");
  text = text.replace(/\b\d+\s*d\s+\d{1,2}\s*h\b/gi, " ");
  text = text.replace(/\b\d{1,2}\s*h\s+\d{1,2}\s*m\b/gi, " ");
  text = text.replace(/\b\d{1,2}:\d{2}:\d{2}\b/g, " ");
  text = text.replace(/\b1[6-9]\d{8,11}\b/g, " ");
  text = text.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter((line) => line && !/^(advertisement|sponsored)$/i.test(line)).join("\n");
  if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT);
  return text.trim();
}

function chunkText(text) {
  if (!text) return [];
  const parts = text.split(/(?<=[.!?])\s+|\n+/);
  const chunks = [];
  let buf = "";
  for (const part of parts) {
    const piece = part.trim();
    if (!piece) continue;
    if (buf && buf.length + piece.length + 1 > 380) {
      chunks.push(buf);
      buf = piece;
    } else {
      buf = buf ? buf + " " + piece : piece;
    }
    if (buf.length > 700) {
      chunks.push(buf);
      buf = "";
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
}

function changedExcerpt(oldChunks, text) {
  const fresh = chunkText(text);
  const ids = fresh.map((chunk) => sha(chunk).slice(0, 16));
  if (!oldChunks) return "";
  let start = 0;
  while (start < oldChunks.length && start < ids.length && oldChunks[start] === ids[start]) start += 1;
  let endOld = oldChunks.length - 1;
  let endNew = ids.length - 1;
  while (endOld >= start && endNew >= start && oldChunks[endOld] === ids[endNew]) {
    endOld -= 1;
    endNew -= 1;
  }
  const excerpt = fresh.slice(start, Math.max(start, endNew + 1)).join(" ").replace(/\s+/g, " ").trim();
  return (excerpt || text).slice(0, EXCERPT);
}

function indexItems(db) {
  const byId = new Map();
  const byName = new Map();
  for (const [id, record] of Object.entries(db || {})) {
    if (!record || typeof record !== "object") continue;
    byId.set(String(id), record);
    if (record.name) byName.set(norm(record.name), record);
  }
  return { byId, byName };
}

function lookupRecord(item, index) {
  if (!item) return null;
  if (item.item_id != null && index.byId.has(String(item.item_id))) return index.byId.get(String(item.item_id));
  if (item.item && index.byName.has(norm(item.item))) return index.byName.get(norm(item.item));
  return null;
}

function recordUsable(record) {
  if (!record) return false;
  if ((record.stats || []).some((stat) => stat && Number(stat.value))) return true;
  if ((record.effects || []).some((effect) => String(effect || "").trim())) return true;
  return false;
}

function listedItems(guide) {
  const out = [];
  const seen = new Set();
  for (const slot of guide.slots || []) {
    for (const item of [slot.pick, ...(slot.alternatives || [])]) {
      if (!item || !item.item) continue;
      const key = item.item_id != null ? "id:" + item.item_id : "name:" + norm(item.item);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ slotId: slot.id, item });
    }
  }
  return out;
}

function xmlTag(xml, tag) {
  const match = new RegExp(`<${tag}\\b[^>]*>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([\\s\\S]*?))</${tag}>`, "i").exec(xml);
  if (!match) return "";
  return (match[1] ?? match[2] ?? "").trim();
}

function tooltipLines(html) {
  let text = String(html || "");
  text = text.replace(/<!--[\s\S]*?-->/g, "");
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<\/(?:p|div|tr|li|table)>/gi, "\n");
  text = text.replace(/<[^>]+>/g, "");
  text = decodeEntities(text);
  return text.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
}

function addStat(stats, type, value) {
  const n = Number(value);
  if (!type || !n) return;
  const existing = stats.find((stat) => stat.type === type);
  if (existing) existing.value += n;
  else stats.push({ type, value: n });
}

function orderStats(stats) {
  return stats.slice().sort((a, b) => {
    const ai = STAT_ORDER.indexOf(a.type);
    const bi = STAT_ORDER.indexOf(b.type);
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi) || a.type.localeCompare(b.type);
  });
}

function consumeEquip(line, stats) {
  let match;
  if ((match = /increases healing done by up to (\d+) and damage done by up to (\d+)/i.exec(line))) {
    addStat(stats, "SPELL_HEALING_DONE", match[1]);
    addStat(stats, "SPELL_DAMAGE_DONE", match[2]);
    return true;
  }
  if ((match = /increases damage and healing done by magical spells and effects by up to (\d+)/i.exec(line))) {
    addStat(stats, "SPELL_POWER", match[1]);
    return true;
  }
  if ((match = /increases healing done by spells and effects by up to (\d+)/i.exec(line)) || (match = /increases healing done by up to (\d+)(?!\s*%)/i.exec(line))) {
    if (/damage done by up to/i.test(line)) return false;
    addStat(stats, "SPELL_HEALING_DONE", match[1]);
    return true;
  }
  if ((match = /restores \+?(\d+) mana per 5/i.exec(line)) && !/every \d+ sec/i.test(line)) {
    addStat(stats, "MANA_REGEN", match[1]);
    return true;
  }
  if ((match = /improves your chance to get a critical strike(?: with spells)? by (\d+)%/i.exec(line))) {
    addStat(stats, "CRIT", match[1]);
    return true;
  }
  if ((match = /increases your (?:spell )?critical strike chance(?: with spells and attacks| with spells)? by (\d+)%/i.exec(line)) && !/for \d+ sec/i.test(line)) {
    addStat(stats, "CRIT", match[1]);
    return true;
  }
  return false;
}

function consumeGreen(line, stats) {
  const match = /^\+([\d.]+)\s+(.+)$/.exec(line);
  if (!match) return false;
  const type = GREEN_STATS[match[2].trim().toLowerCase()];
  if (!type) return false;
  addStat(stats, type, match[1]);
  return true;
}

function armorTypeOf(subclass) {
  const text = String(subclass || "").toLowerCase();
  if (text.includes("cloth")) return "Cloth";
  if (text.includes("leather")) return "Leather";
  if (text.includes("idol")) return "Idol";
  if (text.includes("miscellaneous") || text.includes("misc")) return "Miscellaneous";
  return null;
}

function slotOf(label) {
  const key = String(label || "").trim().toLowerCase();
  return SLOT_MAP[key] || (label ? String(label).trim() : null);
}

function linesToRecord(lines, meta) {
  const stats = [];
  const effects = [];
  let armor = null;
  let required = null;
  let setName = null;
  let inSet = false;
  for (const original of lines) {
    let line = original.replace(/\s*Sell Price:.*$/i, "").replace(/\s*Dropped by:.*$/i, "").trim();
    if (!line) continue;
    const setHead = /^(.*?)\s*\((\d+)\s*\/\s*(\d+)\)/.exec(line);
    if (setHead && setHead[1] && !/^(equip|use):/i.test(setHead[1])) {
      setName = setHead[1].trim();
      inSet = true;
      continue;
    }
    if (/^\(\d+\)\s*Set\b/i.test(line)) {
      inSet = true;
      continue;
    }
    if (inSet) continue;
    if (/^sell price\b/i.test(line) || /^dropped by\b/i.test(line) || /^drop chance\b/i.test(line)) continue;
    if (/^durability\b/i.test(line) || /^binds when\b/i.test(line) || /^unique\b/i.test(line)) continue;
    if (/^item level\b/i.test(line)) continue;
    const req = /requires level\s+(\d+)/i.exec(line);
    if (req) {
      required = Number(req[1]);
      continue;
    }
    const armorMatch = /^(\d+)\s+Armor$/i.exec(line);
    if (armorMatch) {
      armor = Number(armorMatch[1]);
      continue;
    }
    if (consumeGreen(line, stats)) continue;
    if (/^(equip|use):/i.test(line)) {
      if (/^equip:/i.test(line) && consumeEquip(line, stats)) continue;
      effects.push(line);
      continue;
    }
    if (/^(?:restores \+?\d+ mana per 5|improves your chance to get a critical strike)/i.test(line) && consumeEquip(line, stats)) continue;
  }
  return {
    name: meta.name,
    quality: meta.quality || null,
    item_level: meta.level || null,
    required_level: required,
    slot: slotOf(meta.slot),
    armor_type: armorTypeOf(meta.subclass),
    armor,
    stats: orderStats(stats),
    effects,
    set_name: setName,
  };
}

export function parseWowheadItem(xml, expectedName) {
  if (!xml || !/<item\b/i.test(xml)) return { error: "Wowhead XML had no item" };
  if (/<error\b/i.test(xml)) return { error: "Wowhead XML error: " + xmlTag(xml, "error").slice(0, 120) };
  const name = decodeEntities(xmlTag(xml, "name"));
  if (!name) return { error: "Wowhead XML had no name" };
  if (expectedName && !sameName(name, expectedName)) return { error: "name mismatch", got: name };
  const record = linesToRecord(tooltipLines(xmlTag(xml, "htmlTooltip")), {
    name,
    quality: xmlTag(xml, "quality"),
    level: Number(xmlTag(xml, "level")) || null,
    slot: xmlTag(xml, "inventorySlot"),
    subclass: xmlTag(xml, "subclass"),
  });
  if (!record.stats.length && !record.effects.length && record.armor == null) {
    return { error: "Wowhead tooltip had no stats" };
  }
  return { record };
}

function mapBlizzardType(type) {
  const kind = String(type || "").toUpperCase();
  if (kind.includes("RATING")) return null;
  const table = {
    INTELLECT: "INTELLECT",
    SPIRIT: "SPIRIT",
    STAMINA: "STAMINA",
    STRENGTH: "STRENGTH",
    AGILITY: "AGILITY",
    MANA_REGEN: "MANA_REGEN",
    HEALTH_REGEN: "HEALTH_REGEN",
    SPELL_HEALING: "SPELL_HEALING_DONE",
    SPELL_HEALING_DONE: "SPELL_HEALING_DONE",
    SPELL_DAMAGE: "SPELL_DAMAGE_DONE",
    SPELL_DAMAGE_DONE: "SPELL_DAMAGE_DONE",
    SPELL_POWER: "SPELL_POWER",
    CRIT: "CRIT",
    SPELL_CRIT: "CRIT",
    FIRE_RESISTANCE: "FIRE_RESISTANCE",
    NATURE_RESISTANCE: "NATURE_RESISTANCE",
    FROST_RESISTANCE: "FROST_RESISTANCE",
    SHADOW_RESISTANCE: "SHADOW_RESISTANCE",
    ARCANE_RESISTANCE: "ARCANE_RESISTANCE",
  };
  return table[kind] || null;
}

export function parseBlizzardItem(payload, expectedName) {
  const preview = payload && (payload.preview_item || payload);
  if (!preview || typeof preview !== "object") return { error: "Blizzard item payload was empty" };
  const name = preview.name || payload.name;
  if (!name) return { error: "Blizzard item had no name" };
  if (expectedName && !sameName(name, expectedName)) return { error: "name mismatch", got: name };
  const stats = [];
  for (const stat of preview.stats || []) {
    const display = stat && stat.display && stat.display.display_string;
    if (display && (consumeGreen(display, stats) || consumeEquip(display, stats))) continue;
    const mapped = mapBlizzardType(stat && stat.type && stat.type.type);
    if (mapped) addStat(stats, mapped, stat.value);
  }
  const effects = [];
  for (const spell of preview.spells || []) {
    let line = String(spell && spell.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!line || /^(?:\(?\d+\)?\s*)?set\b/i.test(line)) continue;
    if (!/^(equip|use):/i.test(line)) line = "Equip: " + line;
    if (/^equip:/i.test(line) && consumeEquip(line, stats)) continue;
    effects.push(line);
  }
  const subclass = (preview.item_subclass || payload.item_subclass || {}).name || "";
  const slot = (preview.inventory_type || payload.inventory_type || {}).name || "";
  let setName = (preview.set && preview.set.name) || (preview.item_set && preview.item_set.name) || null;
  if (setName) setName = String(setName).replace(/\s*\(\d+\s*\/\s*\d+\)\s*$/, "");
  const level = preview.level && preview.level.value != null ? preview.level.value : payload.level;
  const required = preview.requirements && preview.requirements.level ? preview.requirements.level.value : payload.required_level;
  const record = {
    name,
    quality: (preview.quality || payload.quality || {}).name || null,
    item_level: Number.isFinite(Number(level)) ? Number(level) : null,
    required_level: Number.isFinite(Number(required)) ? Number(required) : null,
    slot: slotOf(slot),
    armor_type: armorTypeOf(subclass),
    armor: preview.armor && preview.armor.value ? Number(preview.armor.value) : null,
    stats: orderStats(stats),
    effects,
    set_name: setName,
  };
  if (!record.stats.length && !record.effects.length && record.armor == null) return { error: "Blizzard item had no stats" };
  return { record };
}

function finishRecord(record, source, date) {
  return {
    name: record.name,
    quality: record.quality,
    item_level: record.item_level,
    required_level: record.required_level,
    slot: record.slot,
    armor_type: record.armor_type,
    armor: record.armor,
    stats: record.stats,
    effects: record.effects,
    set_name: record.set_name,
    source,
    checked: date,
  };
}

function appendItem(raw, key, record) {
  const body = JSON.stringify(record, null, 2).split("\n").map((line, i) => (i === 0 ? line : "  " + line)).join("\n");
  const trimmed = raw.replace(/\s*$/, "");
  const close = trimmed.lastIndexOf("}");
  const head = trimmed.slice(0, close).replace(/\s*$/, "");
  const comma = head.trim().endsWith("{") ? "" : ",";
  return head + comma + "\n  " + JSON.stringify(String(key)) + ": " + body + "\n}\n";
}

function groupsFrom(text) {
  const out = [];
  const re = /Unique-Equipped:\s*([^(\n,]+?)(?:\s*\((\d+)\))?(?=\s*(?:\)|,|\.|$))/gi;
  let match;
  while ((match = re.exec(text || ""))) {
    out.push({ name: match[1].trim().toLowerCase(), limit: match[2] ? Number(match[2]) : 1 });
  }
  return out;
}

export function scoreGuide(guide, db, PrebisScore) {
  const cfg = PrebisScore.config(guide);
  const index = indexItems(db);
  const setByPiece = new Map();
  for (const set of guide.sets || []) {
    const extra = groupsFrom(`${set.decision || ""} ${set.kind || ""}`);
    for (const piece of set.pieces || []) setByPiece.set(norm(piece), { set, extra });
  }
  function uniquesOf(item) {
    const own = groupsFrom(`${item.where || ""} ${item.notes || ""}`);
    const info = setByPiece.get(norm(item.item));
    const map = new Map();
    for (const group of own.concat((info && info.extra) || [])) {
      if (!map.has(group.name)) map.set(group.name, group.limit);
    }
    return [...map.entries()].map(([name, limit]) => ({ name, limit }));
  }
  const flips = [];
  const unpriceable = [];
  const seenUnpriced = new Set();
  const setMap = new Map();
  for (const set of guide.sets || []) {
    if (!set.picks || !set.picks.length) continue;
    for (const piece of set.pieces || []) setMap.set(norm(piece), set);
  }
  function bonusSum(list) {
    let value = 0;
    for (const bonus of list) {
      const priced = PrebisScore.bonusValue(bonus.text, cfg);
      if (priced) value += priced.value;
    }
    return value;
  }
  function isSetPick(set, item) {
    return !!set && (set.picks || []).some((piece) => norm(piece) === norm(item.item));
  }
  function compare(item, ref) {
    const base = PrebisScore.score(lookupRecord(ref, index), cfg);
    const alt = PrebisScore.score(lookupRecord(item, index), cfg);
    if (!base || !alt) return null;
    const refSet = setMap.get(norm(ref.item));
    const altSet = setMap.get(norm(item.item));
    let adjust = 0;
    if (altSet !== refSet && isSetPick(refSet, ref)) {
      const have = refSet.picks.length;
      adjust -= bonusSum((refSet.bonuses || []).filter((bonus) => bonus.count === have));
    }
    if (altSet && altSet !== refSet && !isSetPick(altSet, item)) {
      const worn = (altSet.picks || []).length;
      adjust += bonusSum((altSet.bonuses || []).filter((bonus) => bonus.count === worn + 1));
    }
    return { ratio: (alt.value + adjust) / base.value, pick: round2(base.value), item: round2(alt.value + adjust) };
  }
  const flagged = new Set();
  for (const slot of guide.slots || []) {
    const members = slot.group ? guide.slots.filter((other) => other.group === slot.group) : [slot];
    const table = members.find((member) => member.table) || members[0];
    if (slot !== table) continue;
    const ref = table.pick;
    const seen = new Set();
    for (const member of members) {
      for (const item of [member.pick, ...(member.alternatives || [])]) {
        const key = norm(item.item);
        if (seen.has(key)) continue;
        seen.add(key);
        const scored = PrebisScore.score(lookupRecord(item, index), cfg);
        if (!scored && !seenUnpriced.has(key)) {
          seenUnpriced.add(key);
          unpriceable.push(item.item);
        }
        if (key === norm(ref.item)) continue;
        const result = compare(item, ref);
        if (!result) continue;
        const pct = Math.round(result.ratio * 100);
        const flagKey = norm(ref.item) + "|" + key;
        if (pct > 100 && !flagged.has(flagKey)) {
          flagged.add(flagKey);
          flips.push({
            kind: "slot",
            slot_id: table.id,
            pick: ref.item,
            item: item.item,
            pct,
            pick_score: result.pick,
            item_score: result.item,
          });
        }
      }
    }
  }

  const armorSlots = ARMOR_IDS.map((id) => (guide.slots || []).find((slot) => slot.id === id)).filter(Boolean);
  const tables = {};
  for (const set of guide.sets || []) {
    const values = [0];
    for (let count = 1; count <= (set.pieces || []).length; count += 1) {
      let value = 0;
      for (const bonus of set.bonuses || []) {
        if (bonus.count <= count) {
          const priced = PrebisScore.bonusValue(bonus.text, cfg);
          if (priced) value += priced.value;
        }
      }
      values.push(value);
    }
    tables[set.name] = values;
  }
  const columns = armorSlots.map((slot) => {
    const out = [];
    const seen = new Set();
    for (const item of [slot.pick, ...(slot.alternatives || [])]) {
      const key = norm(item.item);
      if (seen.has(key)) continue;
      seen.add(key);
      const scored = PrebisScore.score(lookupRecord(item, index), cfg);
      if (!scored) continue;
      const info = setByPiece.get(key);
      out.push({ name: item.item, value: scored.value, set: info && info.set.name, uniques: uniquesOf(item) });
    }
    return out;
  });
  let armor = { skipped: null, current_total: null, best_total: null, current: [], best: [] };
  const missingPick = armorSlots.find((slot, i) => !columns[i].some((cand) => norm(cand.name) === norm(slot.pick.item)));
  if (missingPick) {
    armor.skipped = missingPick.id + " pick is not scored";
  } else if (!cfg) {
    armor.skipped = "scoring weights are missing";
  } else {
    const sizes = columns.map((col) => col.length);
    const product = sizes.reduce((total, size) => total * size, 1);
    if (product > MAX_COMBOS) {
      armor.skipped = "too many armor combinations (" + product + ")";
    } else {
      // Within scoring.set_tie_margin, the setup that reaches the higher priced
      // set-bonus count wins. A complete set stays ahead of a partial set that
      // leads by less than the uncertainty in an estimated set bonus.
      const margin = Number(guide.scoring && guide.scoring.set_tie_margin);
      const tieMargin = Number.isFinite(margin) && margin > 0 ? margin : 0;
      function pricedTier(pieceCounts) {
        let tier = 0;
        for (const [name, count] of Object.entries(pieceCounts)) {
          const values = tables[name] || [];
          let reached = 0;
          for (let n = 1; n <= count; n += 1) {
            if ((values[n] || 0) > (values[n - 1] || 0) + 1e-9) reached = n;
          }
          if (reached > tier) tier = reached;
        }
        return tier;
      }
      function beats(sum, tier, bestSum, bestTier) {
        if (!(bestSum > -Infinity)) return true;
        const diff = sum - bestSum;
        if (Math.abs(diff) > tieMargin) return diff > 0;
        if (tier !== bestTier) return tier > bestTier;
        return diff > 0;
      }
      let best = -Infinity;
      let bestTier = 0;
      let bestNames = null;
      for (let k = 0; k < product; k += 1) {
        let x = k;
        let ok = true;
        let sum = 0;
        const counts = {};
        const groups = {};
        const names = [];
        for (let i = 0; i < sizes.length; i += 1) {
          const item = columns[i][x % sizes[i]];
          x = Math.floor(x / sizes[i]);
          for (const group of item.uniques) {
            groups[group.name] = (groups[group.name] || 0) + 1;
            if (groups[group.name] > group.limit) ok = false;
          }
          if (!ok) break;
          if (item.set) counts[item.set] = (counts[item.set] || 0) + 1;
          sum += item.value;
          names.push(item.name);
        }
        if (!ok) continue;
        for (const [name, count] of Object.entries(counts)) sum += (tables[name] || [])[count] || 0;
        const tier = pricedTier(counts);
        if (beats(sum, tier, best, bestTier)) {
          best = sum;
          bestTier = tier;
          bestNames = names;
        }
      }
      const currentNames = armorSlots.map((slot) => slot.pick.item);
      let current = 0;
      const counts = {};
      for (let i = 0; i < armorSlots.length; i += 1) {
        const cand = columns[i].find((item) => norm(item.name) === norm(armorSlots[i].pick.item));
        current += cand.value;
        if (cand.set) counts[cand.set] = (counts[cand.set] || 0) + 1;
      }
      for (const [name, count] of Object.entries(counts)) current += (tables[name] || [])[count] || 0;
      const currentTier = pricedTier(counts);
      armor = {
        skipped: null,
        current_total: round2(current),
        best_total: round2(best),
        current: currentNames,
        best: bestNames || [],
      };
      const same = currentNames.map(norm).join("|") === (bestNames || []).map(norm).join("|");
      const diff = best - current;
      const nearSet = Math.abs(diff) <= tieMargin && bestTier > currentTier;
      if (!same && (diff > 0.05 || nearSet)) {
        flips.push({
          kind: "armor_set",
          current_total: armor.current_total,
          best_total: armor.best_total,
          current: currentNames,
          best: bestNames,
        });
      }
    }
  }
  for (const violation of pickViolations(guide, db, PrebisScore)) {
    flips.push({ kind: "outscore", message: violation.message });
  }
  unpriceable.sort((a, b) => a.localeCompare(b));
  return { flips, unpriceable, armor };
}

const SCORE_TOLERANCE = 0.05;

function round1(value) {
  return Math.round((value + 1e-9) * 10) / 10;
}

// Top N distinct scores for a slot group, after the same set-bonus adjustment the page shows.
// Unique-Equipped limits apply. A slot whose whole pool is unpriced (the relic) is left alone.
export function pickViolations(guide, db, PrebisScore) {
  const cfg = PrebisScore && PrebisScore.config(guide);
  if (!cfg || !guide || !Array.isArray(guide.slots)) return [];
  const index = indexItems(db);
  const setByPiece = new Map();
  for (const set of guide.sets || []) {
    const extra = groupsFrom(`${set.decision || ""} ${set.kind || ""}`);
    for (const piece of set.pieces || []) setByPiece.set(norm(piece), { set, extra });
  }
  const setMap = new Map();
  for (const set of guide.sets || []) {
    if (!set.picks || !set.picks.length) continue;
    for (const piece of set.pieces || []) setMap.set(norm(piece), set);
  }
  function bonusSum(list) {
    let value = 0;
    for (const bonus of list) {
      const priced = PrebisScore.bonusValue(bonus.text, cfg);
      if (priced) value += priced.value;
    }
    return value;
  }
  function isSetPick(set, item) {
    return !!set && (set.picks || []).some((piece) => norm(piece) === norm(item.item));
  }
  function uniquesOf(item) {
    const own = groupsFrom(`${item.where || ""} ${item.notes || ""}`);
    const info = setByPiece.get(norm(item.item));
    const map = new Map();
    for (const group of own.concat((info && info.extra) || [])) {
      if (!map.has(group.name)) map.set(group.name, group.limit);
    }
    return [...map.entries()].map(([name, limit]) => ({ name, limit }));
  }
  function fits(chosen, item) {
    const counts = new Map();
    for (const have of chosen) {
      for (const group of uniquesOf(have)) {
        const row = counts.get(group.name) || { n: 0, limit: group.limit };
        row.n += 1;
        counts.set(group.name, row);
      }
    }
    for (const group of uniquesOf(item)) {
      const row = counts.get(group.name) || { n: 0, limit: group.limit };
      if (row.n + 1 > Math.min(row.limit, group.limit)) return false;
    }
    return true;
  }
  function rawOf(item) {
    const scored = PrebisScore.score(lookupRecord(item, index), cfg);
    return scored ? scored.value : null;
  }
  function adjust(item, ref) {
    if (!ref || norm(item.item) === norm(ref.item)) return 0;
    const refSet = setMap.get(norm(ref.item));
    const altSet = setMap.get(norm(item.item));
    let delta = 0;
    if (altSet !== refSet && isSetPick(refSet, ref)) {
      const have = refSet.picks.length;
      delta -= bonusSum((refSet.bonuses || []).filter((bonus) => bonus.count === have));
    }
    if (altSet && altSet !== refSet && !isSetPick(altSet, item)) {
      const worn = (altSet.picks || []).length;
      delta += bonusSum((altSet.bonuses || []).filter((bonus) => bonus.count === worn + 1));
    }
    return delta;
  }

  const violations = [];
  const seen = new Set();
  for (const slot of guide.slots) {
    const members = slot.group ? guide.slots.filter((other) => other.group === slot.group) : [slot];
    const key = slot.group || slot.id;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!members.length || members.some((member) => !member || !member.pick || !member.pick.item)) continue;
    const ref = members[0].pick;
    const pool = [];
    const names = new Set();
    for (const member of members) {
      for (const item of [member.pick, ...(member.alternatives || [])]) {
        if (!item || !item.item) continue;
        const id = norm(item.item);
        if (names.has(id)) continue;
        names.add(id);
        const raw = rawOf(item);
        pool.push({ item, effective: raw == null ? null : round2(raw + adjust(item, ref)) });
      }
    }
    const priced = pool
      .filter((row) => row.effective != null)
      .sort((a, b) => b.effective - a.effective || a.item.item.localeCompare(b.item.item));
    const expected = [];
    for (const row of priced) {
      if (!fits(expected.map((entry) => entry.item), row.item)) continue;
      expected.push(row);
      if (expected.length === members.length) break;
    }
    // Nothing in the pool can be priced, so the guide order stands.
    if (!expected.length) continue;
    for (let i = 0; i < expected.length && i < members.length; i += 1) {
      const actual = members[i].pick;
      if (norm(actual.item) === norm(expected[i].item.item)) continue;
      const actualRow = pool.find((row) => norm(row.item.item) === norm(actual.item));
      const actualScore = actualRow ? actualRow.effective : null;
      const legal = fits(expected.slice(0, i).map((entry) => entry.item), actual);
      const close = actualScore != null && actualScore + SCORE_TOLERANCE >= expected[i].effective;
      if (close && legal) continue;
      const itemScore = expected[i].effective;
      const slotName = members[i].name || members[i].id;
      let message;
      if (!legal && actualScore != null && actualScore + SCORE_TOLERANCE >= itemScore) {
        message = slotName + ": " + expected[i].item.item + " is the next score that can be worn (" + round1(itemScore).toFixed(1) + "); " + actual.item + " conflicts with a higher pick";
      } else if (actualScore == null) {
        message = slotName + ": " + expected[i].item.item + " outscores " + actual.item + " (" + round1(itemScore).toFixed(1) + "; " + actual.item + " is not priced)";
      } else {
        message = slotName + ": " + expected[i].item.item + " outscores " + actual.item + " (" + round1(itemScore).toFixed(1) + " vs " + round1(actualScore).toFixed(1) + ")";
      }
      violations.push({
        slot_id: members[i].id,
        slot: slotName,
        pick: actual.item,
        item: expected[i].item.item,
        pick_score: actualScore == null ? null : round1(actualScore),
        item_score: round1(itemScore),
        message,
      });
    }
  }
  return violations;
}

export function validate(guide, items) {
  const errors = [];
  if (!guide || !Array.isArray(guide.slots) || !Array.isArray(guide.at_a_glance) || !Array.isArray(guide.sources)) {
    errors.push("prebis.json is missing slots, at_a_glance, or sources");
    return errors;
  }
  const ids = new Map();
  for (const slot of guide.slots) {
    if (!slot || !slot.id) {
      errors.push("a slot is missing id");
      continue;
    }
    if (ids.has(slot.id)) errors.push("duplicate slot id " + slot.id);
    ids.set(slot.id, slot);
  }
  const glanceIds = new Set();
  for (const row of guide.at_a_glance) {
    const slot = ids.get(row && row.slot_id);
    if (!slot) {
      errors.push("at_a_glance slot_id does not match a slot: " + (row && row.slot_id));
      continue;
    }
    if (glanceIds.has(row.slot_id)) errors.push("duplicate at_a_glance slot_id " + row.slot_id);
    glanceIds.add(row.slot_id);
    if (row.slot !== slot.name) errors.push(row.slot_id + " glance slot label is \"" + row.slot + "\" and the slot name is \"" + slot.name + "\"");
    if (Array.isArray(row.pick_parts) && row.pick_parts.length) {
      if (!row.pick_parts.every((part) => typeof part === "string" && part.trim())) errors.push(row.slot_id + " has an empty pick_parts entry");
    } else if (row.pick !== slot.pick.item) {
      errors.push(row.slot_id + " glance pick is \"" + row.pick + "\" and the slot pick is \"" + slot.pick.item + "\"");
    }
  }
  for (const id of ids.keys()) {
    if (!glanceIds.has(id)) errors.push("slot " + id + " has no at_a_glance row");
  }
  const idsByName = new Map();
  for (const slot of guide.slots) {
    for (const item of [slot.pick, ...(slot.alternatives || [])]) {
      if (!item || !item.item) continue;
      const key = norm(item.item);
      if (!idsByName.has(key)) idsByName.set(key, item.item_id ?? null);
      else if ((idsByName.get(key) ?? null) !== (item.item_id ?? null)) {
        errors.push(item.item + " has conflicting item ids");
      }
    }
  }
  if (!items || typeof items !== "object" || Array.isArray(items)) {
    errors.push("items.json is not an object");
    return errors;
  }
  for (const [key, record] of Object.entries(items)) {
    if (!record || typeof record !== "object" || typeof record.name !== "string" || !Array.isArray(record.stats) || !Array.isArray(record.effects)) {
      errors.push("items.json " + key + " is missing name, stats, or effects");
    }
    if (classicUrl(record && record.source)) errors.push("items.json " + key + " uses a Classic Era source");
  }
  if (Array.isArray(guide.slots)) {
    try {
      const PrebisScore = loadScore();
      for (const violation of pickViolations(guide, items, PrebisScore)) errors.push(violation.message);
    } catch (error) {
      errors.push("pick score check failed: " + redact(error.message || error));
    }
  }
  return errors;
}

async function blizzardToken() {
  const id = process.env.BLIZZARD_CLIENT_ID;
  const secret = process.env.BLIZZARD_CLIENT_SECRET;
  if (!id || !secret) return null;
  const basic = Buffer.from(id + ":" + secret).toString("base64");
  requests += 1;
  const response = await fetch("https://oauth.battle.net/token", {
    method: "POST",
    headers: { Authorization: "Basic " + basic, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error("Blizzard token HTTP " + response.status);
  const payload = await response.json();
  if (!payload.access_token) throw new Error("Blizzard token response had no access token");
  return payload.access_token;
}

async function fetchWowheadItem(id, expectedName) {
  const url = "https://www.wowhead.com/forever/item=" + id + "&xml";
  if (classicUrl(url)) return { error: "refusing a Classic Era URL" };
  const got = await politeGet(url, {});
  if (got.robots) return { error: got.error };
  if (!got.ok) return { error: got.error };
  if (got.response.status !== 200) {
    release(got.response);
    return { error: "HTTP " + got.response.status };
  }
  const xml = await readBody(got.response);
  const parsed = parseWowheadItem(xml, expectedName);
  if (parsed.error) return parsed;
  return { record: finishRecord(parsed.record, url, today()) };
}

async function fetchBlizzardItem(id, expectedName, token) {
  const url = "https://us.api.blizzard.com/data/wow/item/" + id + "?namespace=static-forever-us&locale=en_US";
  const got = await politeGet(url, { Authorization: "Bearer " + token });
  if (got.robots) return { error: got.error };
  if (!got.ok) return { error: got.error };
  if (got.response.status !== 200) {
    release(got.response);
    return { error: "HTTP " + got.response.status };
  }
  const payload = JSON.parse(await readBody(got.response));
  const parsed = parseBlizzardItem(payload, expectedName);
  if (parsed.error) return parsed;
  return { record: finishRecord(parsed.record, url, today()) };
}

async function watchSources(guide, prior, token) {
  const results = [];
  const next = {};
  let baseline = !prior;
  for (const source of guide.sources || []) {
    const url = source && source.url;
    const name = source && source.name;
    if (!url) {
      results.push({ name, url, status: "failed", error: "missing url" });
      continue;
    }
    const previous = prior && prior.sources && prior.sources[url];
    const headers = {};
    if (previous && previous.etag) headers["If-None-Match"] = previous.etag;
    if (previous && previous.last_modified) headers["If-Modified-Since"] = previous.last_modified;
    if (token && new URL(url).host === "us.api.blizzard.com") headers.Authorization = "Bearer " + token;
    try {
      const got = await politeGet(url, headers);
      if (got.robots) {
        results.push({ name, url, status: "skipped", error: got.error });
        next[url] = previous && previous.hash ? previous : { error: got.error };
        continue;
      }
      if (!got.ok) {
        results.push({ name, url, status: "failed", error: got.error });
        next[url] = previous && previous.hash ? previous : { error: got.error };
        continue;
      }
      const response = got.response;
      const etag = response.headers.get("etag");
      const lastModified = response.headers.get("last-modified");
      if (response.status === 304 && previous && previous.hash) {
        release(response);
        next[url] = previous;
        results.push({ name, url, status: "unchanged", read: true });
        continue;
      }
      if (response.status !== 200) {
        release(response);
        const error = "HTTP " + response.status;
        results.push({ name, url, status: "failed", error });
        next[url] = previous && previous.hash ? previous : { error };
        continue;
      }
      const body = await readBody(response);
      const text = normalizeContent(body, response.headers.get("content-type"));
      const hash = sha(text);
      const chunks = chunkText(text).map((chunk) => sha(chunk).slice(0, 16));
      const entry = { hash, chunks };
      if (etag) entry.etag = etag;
      if (lastModified) entry.last_modified = lastModified;
      if (previous && previous.hash === hash) {
        next[url] = previous;
        results.push({ name, url, status: "unchanged", read: true });
      } else if (previous && previous.hash) {
        next[url] = entry;
        results.push({
          name,
          url,
          status: "changed",
          read: true,
          excerpt: changedExcerpt(previous.chunks || [], text),
        });
      } else if (baseline || (previous && !previous.hash)) {
        // First body for this URL, including the first success after a recorded failure.
        next[url] = entry;
        results.push({ name, url, status: "baseline", read: true });
      } else {
        next[url] = entry;
        results.push({
          name,
          url,
          status: "new",
          read: true,
          excerpt: text.replace(/\s+/g, " ").trim().slice(0, EXCERPT),
        });
      }
    } catch (error) {
      const message = redact(error.message || error).slice(0, 200);
      results.push({ name, url, status: "failed", error: message });
      next[url] = previous && previous.hash ? previous : { error: message };
    }
  }
  return { results, sources: next };
}

function loadState() {
  try {
    const parsed = JSON.parse(readFileSync(STATE_PATH, "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch (error) {
    if (error && error.code === "ENOENT") return null;
    throw error;
  }
}

function stateDocument(sources, unpriceable) {
  const ordered = {};
  for (const [url, entry] of Object.entries(sources)) ordered[url] = entry;
  return { version: 1, unpriceable, sources: ordered };
}

function human(report) {
  const lines = [];
  lines.push("prebis refresh " + report.date);
  lines.push("requests: " + report.requests);
  lines.push("runtime_ms: " + report.runtime_ms);
  lines.push("exit: " + report.exit);
  if (report.judgment.length) {
    lines.push("Needs a person:");
    for (const item of report.judgment) lines.push("  - " + item);
  } else {
    lines.push("Needs a person: nothing");
  }
  const sources = report.sources;
  lines.push("Sources: " + sources.checked + " checked, " + sources.unchanged + " unchanged, " + sources.baseline + " baselined, " + sources.changed.length + " changed, " + sources.new.length + " new, " + sources.failed.length + " failed, " + sources.skipped.length + " skipped");
  for (const row of sources.changed) {
    lines.push("  changed " + row.name);
    lines.push("    " + (row.excerpt || "(no excerpt)"));
  }
  for (const row of sources.new) {
    lines.push("  new " + row.name);
    lines.push("    " + (row.excerpt || "(no excerpt)"));
  }
  for (const row of sources.failed) lines.push("  failed " + row.name + ": " + row.error);
  for (const row of sources.skipped) lines.push("  skipped " + row.name + ": " + row.error);
  lines.push("Items: " + report.items.missing + " missing, " + report.items.filled.length + " filled, " + report.items.failed.length + " failed, " + report.items.missing_no_id.length + " without an id and without stats");
  for (const row of report.items.filled) lines.push("  filled " + row.id + " " + row.name);
  for (const row of report.items.failed) lines.push("  failed " + row.id + " " + row.name + ": " + row.error);
  for (const name of report.items.missing_no_id) lines.push("  no id " + name);
  const armor = report.scores.armor;
  if (armor.skipped) lines.push("Armor set: skipped (" + armor.skipped + ")");
  else lines.push("Armor set: current " + armor.current_total + ", best " + armor.best_total);
    if (report.scores.rank_flips.length) {
    lines.push("Rank flips:");
    for (const flip of report.scores.rank_flips) {
      if (flip.kind === "slot") lines.push("  " + flip.slot_id + ": " + flip.item + " is " + flip.pct + "% of " + flip.pick);
      else if (flip.kind === "outscore") lines.push("  " + flip.message);
      else lines.push("  armor set " + flip.best_total + " beats " + flip.current_total + ": " + flip.best.join(", "));
    }
  } else {
    lines.push("Rank flips: none");
  }
  lines.push("Unpriceable: " + (report.scores.unpriceable.join(", ") || "none"));
  if (report.scores.unpriceable_new.length) lines.push("New unpriceable: " + report.scores.unpriceable_new.join(", "));
  lines.push("Validation: " + (report.validation.ok ? "ok" : report.validation.errors.join("; ")));
  if (report.mechanical.length) {
    lines.push((report.applied ? "Applied" : "Pending") + ":");
    for (const item of report.mechanical) lines.push("  - " + item);
  }
  return lines.join("\n");
}

function mergedItemDb(raidItems, items) {
  return Object.assign({}, items || {}, raidItems || {});
}

function raidScoreValue(record, cfg, PrebisScore) {
  if (!record || !cfg) return null;
  const full = PrebisScore.score(record, cfg);
  if (full) return full.value;
  if (typeof PrebisScore.statsScore !== "function") return null;
  const stats = PrebisScore.statsScore(record, cfg);
  return stats ? stats.value : null;
}

function scoreRaidGuide(raidGuide, prebisGuide, raidItems, items, PrebisScore) {
  const cfg = PrebisScore.config(prebisGuide);
  const db = mergedItemDb(raidItems, items);
  const index = indexItems(db);
  const flips = [];
  const unpriceable = [];
  const slots = raidGuide.slots || [];
  const off = slots.find((slot) => slot.id === "off-hand");
  const main = slots.find((slot) => slot.id === "main-hand");
  const offScore = off && off.pick ? raidScoreValue(lookupRecord(off.pick, index), cfg, PrebisScore) : null;
  const mainScore = main && main.pick ? raidScoreValue(lookupRecord(main.pick, index), cfg, PrebisScore) : null;
  for (const slot of slots) {
    const pick = slot.pick;
    const pickScore = pick ? raidScoreValue(lookupRecord(pick, index), cfg, PrebisScore) : null;
    if (pick && pickScore == null) unpriceable.push(pick.item);
    for (const item of slot.alternatives || []) {
      const record = lookupRecord(item, index);
      const value = raidScoreValue(record, cfg, PrebisScore);
      if (value == null) {
        unpriceable.push(item.item);
        continue;
      }
      if (!pick || pickScore == null) continue;
      let itemScore = value;
      let base = pickScore;
      if (slot.id === "main-hand" && record && record.slot === "Two-Hand" && offScore != null && mainScore != null) {
        base = mainScore + offScore;
      } else if (slot.id === "main-hand" && record && record.slot === "Two-Hand") {
        continue;
      }
      if (itemScore > base + 0.05) {
        flips.push({
          kind: "slot",
          slot_id: slot.id,
          item: item.item,
          pick: pick.item,
          pct: Math.round((itemScore / base) * 100),
        });
      }
    }
  }
  return { flips, unpriceable: [...new Set(unpriceable)] };
}

async function refreshRaid(prebisGuide, items, prior, token, apply, date) {
  const judgment = [];
  const mechanical = [];
  const filled = [];
  const itemFailures = [];
  let raidRaw;
  let raidItemsRaw;
  let raidGuide;
  let raidItems;
  try {
    raidRaw = readFileSync(RAIDBIS_PATH, "utf8");
    raidItemsRaw = readFileSync(RAID_ITEMS_PATH, "utf8");
    raidGuide = JSON.parse(raidRaw);
    raidItems = JSON.parse(raidItemsRaw);
  } catch (error) {
    return { judgment: ["raid list could not be read: " + redact(error.message || error)], mechanical, filled, itemFailures, watched: { results: [], sources: {} }, wrote: [] };
  }
  const watched = await watchSources(raidGuide, prior, token);
  const index = indexItems(mergedItemDb(raidItems, items));
  const missing = [];
  for (const entry of listedItems(raidGuide)) {
    const record = lookupRecord(entry.item, index);
    if (recordUsable(record)) continue;
    if (entry.item.item_id == null) judgment.push("raid item has no id and no stats: " + entry.item.item);
    else missing.push(entry);
  }
  let nextRaidItemsRaw = raidItemsRaw;
  for (const entry of missing) {
    const id = entry.item.item_id;
    const name = entry.item.item;
    let result = null;
    try {
      result = await fetchWowheadItem(id, name);
    } catch (error) {
      result = { error: redact(error.message || error).slice(0, 200) };
    }
    if (result && result.record) {
      raidItems[String(id)] = result.record;
      nextRaidItemsRaw = appendItem(nextRaidItemsRaw, id, result.record);
      filled.push({ id: String(id), name: result.record.name, source: result.record.source });
      continue;
    }
    itemFailures.push({ id, name, error: (result && result.error) || "no stats" });
  }
  const readOn = [];
  for (const row of watched.results) {
    if (!row.read) continue;
    const source = (raidGuide.sources || []).find((entry) => entry.url === row.url);
    if (source && source.read_on !== date) {
      readOn.push(source.name);
      source.read_on = date;
    }
  }
  for (const row of watched.results) {
    if (row.status === "changed") judgment.push("raid source changed: " + row.name);
    if (row.status === "new") judgment.push("new raid source: " + row.name);
  }
  const scored = scoreRaidGuide(raidGuide, prebisGuide, raidItems, items, loadScore());
  for (const flip of scored.flips) {
    judgment.push("raid " + flip.item + " outscores " + flip.pick + " (" + flip.pct + "%)");
  }
  for (const failure of itemFailures) judgment.push("raid item " + failure.id + " " + failure.name + ": " + failure.error);
  const baselined = watched.results.filter((row) => row.status === "baseline");
  if (baselined.length) mechanical.push("raid source baseline (" + baselined.length + " hashes)");
  if (readOn.length) mechanical.push("raid read_on for " + readOn.length + " source" + (readOn.length === 1 ? "" : "s"));
  if (filled.length) mechanical.push("filled " + filled.length + " raid item stat " + (filled.length === 1 ? "row" : "rows"));
  const wrote = [];
  if (apply) {
    if (readOn.length) {
      const nextGuide = JSON.stringify(raidGuide, null, 2) + "\n";
      if (nextGuide !== raidRaw) {
        writeFileSync(RAIDBIS_PATH, nextGuide);
        wrote.push("data/raidbis.json");
      }
    }
    if (filled.length && nextRaidItemsRaw !== raidItemsRaw) {
      JSON.parse(nextRaidItemsRaw);
      writeFileSync(RAID_ITEMS_PATH, nextRaidItemsRaw);
      wrote.push("data/raid-items.json");
    }
  }
  return { judgment, mechanical, filled, itemFailures, watched, wrote, scored, missing: missing.length };
}

async function main() {
  const apply = process.argv.includes("--apply");
  const args = process.argv.slice(2).filter((arg) => arg !== "--apply");
  if (args.length) {
    console.error("Usage: node scripts/refresh.mjs [--apply]");
    return 1;
  }
  const started = Date.now();
  const date = today();
  let guide;
  let guideRaw;
  let itemsRaw;
  let items;
  try {
    guideRaw = readFileSync(PREBIS_PATH, "utf8");
    itemsRaw = readFileSync(ITEMS_PATH, "utf8");
    guide = JSON.parse(guideRaw);
    items = JSON.parse(itemsRaw);
  } catch (error) {
    console.error(redact(error.message || error));
    return 1;
  }
  const prior = loadState();
  const validationErrors = validate(guide, items);
  let token = null;
  const creds = process.env.BLIZZARD_CLIENT_ID && process.env.BLIZZARD_CLIENT_SECRET;
  const needsToken = (guide.sources || []).some((source) => {
    try { return new URL(source.url).host === "us.api.blizzard.com"; } catch { return false; }
  });
  const index = indexItems(items);
  const missing = [];
  const missingNoId = [];
  for (const entry of listedItems(guide)) {
    const record = lookupRecord(entry.item, index);
    if (recordUsable(record)) continue;
    if (entry.item.item_id == null) missingNoId.push(entry.item.item);
    else missing.push(entry);
  }
  if (creds && (needsToken || missing.length)) {
    try {
      token = await blizzardToken();
    } catch (error) {
      token = null;
      console.error(redact(error.message || error));
    }
  }
  const watched = await watchSources(guide, prior, token);
  const filled = [];
  const itemFailures = [];
  let nextItemsRaw = itemsRaw;
  for (const entry of missing) {
    const id = entry.item.item_id;
    const name = entry.item.item;
    let result = null;
    try {
      result = await fetchWowheadItem(id, name);
    } catch (error) {
      result = { error: redact(error.message || error).slice(0, 200) };
    }
    if (result && result.record) {
      items[String(id)] = result.record;
      nextItemsRaw = appendItem(nextItemsRaw, id, result.record);
      filled.push({ id: String(id), name: result.record.name, source: result.record.source });
      continue;
    }
    if (result && result.got && result.error === "name mismatch") {
      itemFailures.push({ id, name, error: "Wowhead name is \"" + result.got + "\"" });
      continue;
    }
    if (token && (!result || result.error !== "name mismatch")) {
      try {
        const blizzard = await fetchBlizzardItem(id, name, token);
        if (blizzard.record) {
          items[String(id)] = blizzard.record;
          nextItemsRaw = appendItem(nextItemsRaw, id, blizzard.record);
          filled.push({ id: String(id), name: blizzard.record.name, source: blizzard.record.source });
          continue;
        }
        itemFailures.push({ id, name, error: blizzard.error || result.error || "no stats" });
        continue;
      } catch (error) {
        itemFailures.push({ id, name, error: redact(error.message || error).slice(0, 200) });
        continue;
      }
    }
    itemFailures.push({ id, name, error: (result && result.error) || "no stats" });
  }

  const PrebisScore = loadScore();
  const scored = scoreGuide(guide, items, PrebisScore);
  const previousUnpriced = prior && Array.isArray(prior.unpriceable) ? prior.unpriceable : null;
  const unpriceableNew = previousUnpriced ? scored.unpriceable.filter((name) => !previousUnpriced.includes(name)) : [];

  const readOn = [];
  for (const row of watched.results) {
    if (!row.read) continue;
    const source = (guide.sources || []).find((entry) => entry.url === row.url);
    if (source && source.read_on !== date) {
      readOn.push(source.name);
      source.read_on = date;
    }
  }

  const judgment = [];
  for (const row of watched.results) {
    if (row.status === "changed") judgment.push("source changed: " + row.name);
    if (row.status === "new") judgment.push("new source: " + row.name);
  }
  for (const flip of scored.flips) {
    if (flip.kind === "outscore") continue;
    if (flip.kind === "slot") judgment.push(flip.item + " outscores " + flip.pick + " (" + flip.pct + "%)");
    else judgment.push("armor set " + flip.best_total + " beats the current picks " + flip.current_total);
  }
  for (const name of unpriceableNew) judgment.push("new unpriceable effect: " + name);
  for (const name of missingNoId) judgment.push("no id and no stats: " + name);
  for (const failure of itemFailures) {
    if (String(failure.error).startsWith("Wowhead name") || String(failure.error).startsWith("name mismatch")) {
      judgment.push("item " + failure.id + " " + failure.name + ": " + failure.error);
    }
  }
  for (const error of validationErrors) judgment.push(error);

  const mechanical = [];
  const baselined = watched.results.filter((row) => row.status === "baseline");
  if (baselined.length) mechanical.push("source baseline (" + baselined.length + " hashes)");
  if (readOn.length) mechanical.push("read_on for " + readOn.length + " source" + (readOn.length === 1 ? "" : "s") + ": " + readOn.join(", "));
  if (filled.length) mechanical.push("filled " + filled.length + " item stat " + (filled.length === 1 ? "row" : "rows"));
  const wrote = [];
  const raid = await refreshRaid(guide, items, prior, token, apply, date);
  for (const line of raid.judgment) judgment.push(line);
  for (const line of raid.mechanical) mechanical.push(line);
  wrote.push(...raid.wrote);
  const mergedSources = Object.assign({}, watched.sources, raid.watched.sources);
  const nextState = stateDocument(mergedSources, scored.unpriceable.concat((raid.scored && raid.scored.unpriceable) || []));
  const stateText = JSON.stringify(nextState, null, 2) + "\n";
  let priorText = null;
  try { priorText = readFileSync(STATE_PATH, "utf8"); } catch { priorText = null; }
  const stateChanged = stateText !== priorText;
  if (prior && stateChanged && !mechanical.some((line) => line.startsWith("source baseline") || line.startsWith("raid source baseline"))) {
    const hashesChanged = watched.results.concat(raid.watched.results).some((row) => row.status === "changed" || row.status === "new");
    if (!hashesChanged && stateChanged) mechanical.push("refreshed source validators");
  }

  if (apply) {
    if (readOn.length) {
      const nextGuide = JSON.stringify(guide, null, 2) + "\n";
      if (nextGuide !== guideRaw) {
        writeFileSync(PREBIS_PATH, nextGuide);
        wrote.push("data/prebis.json");
      }
    }
    if (filled.length && nextItemsRaw !== itemsRaw) {
      JSON.parse(nextItemsRaw);
      writeFileSync(ITEMS_PATH, nextItemsRaw);
      wrote.push("data/items.json");
    }
    if (stateChanged) {
      writeFileSync(STATE_PATH, stateText);
      wrote.push("data/source-state.json");
    }
  }

  const materialMechanical = mechanical.filter((line) => !line.startsWith("refreshed source validators"));
  let exit = 0;
  if (judgment.length) exit = 10;
  else if (materialMechanical.length) exit = 20;

  const changed = watched.results.filter((row) => row.status === "changed");
  const fresh = watched.results.filter((row) => row.status === "new");
  const report = {
    date,
    exit,
    requests,
    runtime_ms: Date.now() - started,
    applied: apply,
    wrote,
    judgment,
    mechanical,
    sources: {
      checked: watched.results.length,
      unchanged: watched.results.filter((row) => row.status === "unchanged").length,
      baseline: watched.results.filter((row) => row.status === "baseline").length,
      changed: changed.map((row) => ({ name: row.name, url: row.url, excerpt: row.excerpt || "" })),
      new: fresh.map((row) => ({ name: row.name, url: row.url, excerpt: row.excerpt || "" })),
      failed: watched.results.filter((row) => row.status === "failed").map((row) => ({ name: row.name, url: row.url, error: row.error })),
      skipped: watched.results.filter((row) => row.status === "skipped").map((row) => ({ name: row.name, url: row.url, error: row.error })),
    },
    items: {
      missing: missing.length,
      filled,
      failed: itemFailures,
      missing_no_id: missingNoId,
    },
    scores: {
      armor: scored.armor,
      rank_flips: scored.flips,
      unpriceable: scored.unpriceable,
      unpriceable_new: unpriceableNew,
    },
    raid: {
      sources_checked: raid.watched.results.length,
      missing: raid.missing || 0,
      filled: raid.filled,
      failed: raid.itemFailures,
      rank_flips: raid.scored ? raid.scored.flips : [],
    },
    validation: { ok: validationErrors.length === 0, errors: validationErrors },
  };
  console.log(human(report));
  console.log("---");
  console.log(JSON.stringify(report, null, 2));
  return exit;
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === entry) {
  main().then((code) => process.exit(code)).catch((error) => {
    console.error(redact(error && error.stack || error));
    process.exit(1);
  });
}
