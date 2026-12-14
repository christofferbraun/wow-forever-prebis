#!/usr/bin/env node
/**
 * Refresh enchant material prices from thott.bot and recompute slot costs.
 *
 *   node scripts/refresh-enchant-prices.mjs           report only
 *   node scripts/refresh-enchant-prices.mjs --apply   write unit prices and the snapshot time
 *
 * Reads each material's meta description at
 * https://thott.bot/auction-house/item/<slug> ("costs Ng on US Normal Horde … as of …").
 * Only kind "ah" materials are fetched. Quest items, NPC fees, bind-on-pickup
 * drops, and crafted materials are left alone. A crafted material is priced
 * from its recipe. The reported total uses each slot's highest-scoring option.
 * On the weapon row, one-hand and two-hand enchants rank separately, and the
 * total uses the one-hand group (the listed weapon plus off-hand).
 * The same auction read also refreshes kind "ah" rows in data/consumables.json,
 * including a row's economy alternative. A missing listing clears that row's
 * price and does not stop the enchant refresh. Vendor and bind-on-pickup rows
 * are left alone.
 * Does not run in GitHub Actions: commits in this
 * repo stay Christoffer Braun <chrisbraun99@gmail.com>.
 *
 * Exit 0  report finished, or --apply wrote the file
 * Exit 1  a page, the robots rule, or the guide data could not be used
 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PREBIS_PATH = resolve(ROOT, "data/prebis.json");
const CONSUMABLES_PATH = resolve(ROOT, "data/consumables.json");
const ITEM_URL = "https://thott.bot/auction-house/item/";
const UA = "wow-forever-prebis-enchant-prices/1.0 (+https://github.com/christofferbraun/wow-forever-prebis)";
const GAP_MS = 400;

const MONTHS = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

export function parsePriceText(text) {
  const source = String(text || "").trim();
  if (!source) return null;
  let copper = 0;
  let matched = false;
  const re = /(\d[\d,]*)\s*([gsc])/gi;
  let match;
  while ((match = re.exec(source))) {
    matched = true;
    const amount = Number(match[1].replace(/,/g, ""));
    if (!Number.isFinite(amount)) return null;
    if (match[2].toLowerCase() === "g") copper += amount * 10000;
    else if (match[2].toLowerCase() === "s") copper += amount * 100;
    else copper += amount;
  }
  return matched ? copper : null;
}

function decodeEntities(text) {
  return String(text || "")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function pad(value) {
  return String(value).padStart(2, "0");
}

// Civil time in America/Los_Angeles, as an ISO string with that zone's offset.
export function pacificTimestamp(year, month, day, hour, minute) {
  const wanted = Date.UTC(year, month - 1, day, hour, minute, 0);
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  function clock(ms) {
    const map = {};
    for (const part of fmt.formatToParts(new Date(ms))) {
      if (part.type !== "literal") map[part.type] = part.value;
    }
    const clockHour = map.hour === "24" ? 0 : Number(map.hour);
    return Date.UTC(+map.year, +map.month - 1, +map.day, clockHour, +map.minute, +map.second);
  }
  let utc = wanted;
  for (let i = 0; i < 2; i += 1) utc = wanted - (clock(utc) - utc);
  const offsetMin = Math.round((clock(utc) - utc) / 60000);
  const sign = offsetMin <= 0 ? "-" : "+";
  const abs = Math.abs(offsetMin);
  return year + "-" + pad(month) + "-" + pad(day) + "T" + pad(hour) + ":" + pad(minute) +
    ":00" + sign + pad(Math.floor(abs / 60)) + ":" + pad(abs % 60);
}

export function parseAuctionMeta(description) {
  const text = decodeEntities(description).replace(/\s+/g, " ").trim();
  if (!text) return { error: "empty description" };
  const asOf = /as of (\d{1,2}):(\d{2})\s*(AM|PM)\s*PT on ([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/i.exec(text);
  let stamp = null;
  if (asOf) {
    const month = MONTHS[asOf[4].toLowerCase()];
    if (!month) return { error: "unknown month in " + text.slice(0, 160) };
    let hour = Number(asOf[1]);
    const ampm = asOf[3].toUpperCase();
    if (ampm === "PM" && hour !== 12) hour += 12;
    if (ampm === "AM" && hour === 12) hour = 0;
    stamp = pacificTimestamp(Number(asOf[6]), month, Number(asOf[5]), hour, Number(asOf[2]));
  }
  if (/^No .+ is for sale on the US Normal Horde auction house\b/i.test(text)) {
    return { noSale: true, priceCopper: null, asOf: stamp };
  }
  const cost = /\bcosts\s+((?:\d[\d,]*\s*[gsc]\s*){1,3})on US Normal Horde\b/i.exec(text);
  if (!cost) return { error: "no US Normal Horde price in " + text.slice(0, 180) };
  const priceCopper = parsePriceText(cost[1]);
  if (priceCopper == null) return { error: "could not read " + cost[1] };
  return { noSale: false, priceCopper, asOf: stamp };
}

export function consumablePriceRows(data) {
  const rows = [];
  for (const item of (data && data.items) || []) {
    if (item && item.kind === "ah" && item.slug) rows.push(item);
    const alt = item && item.economy;
    if (alt && alt.kind === "ah" && alt.slug) rows.push(alt);
  }
  return rows;
}

export function assignConsumablePrice(row, parsed) {
  if (!row || !parsed || parsed.error) return false;
  if (parsed.noSale) {
    const changed = row.unit_copper != null;
    row.unit_copper = null;
    return changed;
  }
  if (parsed.priceCopper == null) return false;
  const changed = row.unit_copper !== parsed.priceCopper;
  row.unit_copper = parsed.priceCopper;
  return changed;
}

export function descriptionFromHtml(html) {
  const tags = String(html || "").match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const attrs = {};
    const re = /([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let match;
    while ((match = re.exec(tag))) attrs[match[1].toLowerCase()] = match[3] != null ? match[3] : match[4];
    if (String(attrs.name || "").toLowerCase() === "description" && attrs.content) return decodeEntities(attrs.content);
  }
  return null;
}

export function recipeCopper(material, byName) {
  const craft = material && material.craft;
  if (!craft || !craft.yield) return null;
  let sum = 0;
  for (const input of craft.inputs || []) {
    const src = byName.get(input.name);
    if (!src || src.unit_copper == null) return null;
    sum += Number(input.qty) * Number(src.unit_copper);
  }
  return Math.round(sum / Number(craft.yield));
}

export function rowCopper(row, byName) {
  let total = 0;
  let priced = false;
  for (const mat of row.mats || []) {
    const src = byName.get(mat.name);
    if (!src || src.unit_copper == null) continue;
    priced = true;
    total += Number(mat.qty) * Number(src.unit_copper);
  }
  if (!priced) return (row.mats || []).length ? null : 0;
  return total;
}

function loadScore() {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(resolve(ROOT, "assets/score.js"), "utf8"), context);
  return context.PrebisScore;
}

// "Enchant 2H Weapon" is the staff group. "Enchant Weapon" is the one-hand group.
// hand "one" or "two" on the option wins over the name, so a refresh that keeps
// the field keeps the split even if a label changes.
export function enchantHand(option) {
  if (!option) return "";
  if (option.hand === "one" || option.hand === "two") return option.hand;
  const name = String(option.enchant || "");
  if (/^Enchant 2H Weapon\b/i.test(name)) return "two";
  if (/^Enchant Weapon\b/i.test(name)) return "one";
  return "";
}

// Both hands on one row: the listed setup is one-hand, so that group is the total.
export function primaryEnchantHand(row) {
  const options = Array.isArray(row && row.options) ? row.options : [];
  const seen = {};
  for (const option of options) {
    const hand = enchantHand(option);
    if (hand) seen[hand] = true;
  }
  return seen.one && seen.two ? "one" : "";
}

// The listed cost of a slot is its highest-scoring option in the primary group.
// A note row with no options keeps row.mats (the back's optional resistance enchant).
export function bestEnchant(row, guide) {
  const options = Array.isArray(row && row.options) ? row.options : [];
  if (!options.length) return null;
  const hand = primaryEnchantHand(row);
  const pool = hand ? options.filter((option) => enchantHand(option) === hand) : options;
  const scoreApi = loadScore();
  const cfg = scoreApi.config(guide);
  let best = null;
  let bestValue = -Infinity;
  for (const option of pool) {
    const scored = scoreApi.score({ stats: option.score_stats || [], effects: option.effects || [] }, cfg);
    if (!scored || !(scored.value > bestValue)) continue;
    bestValue = scored.value;
    best = option;
  }
  return best;
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function robotsAllows(robotsText, path) {
  let applies = false;
  const rules = [];
  for (const raw of String(robotsText || "").split(/\n/)) {
    const line = raw.split("#")[0].trim();
    if (!line) continue;
    const agent = /^user-agent:\s*(.+)$/i.exec(line);
    if (agent) {
      applies = agent[1].trim() === "*";
      continue;
    }
    if (!applies) continue;
    const disallow = /^disallow:\s*(.*)$/i.exec(line);
    if (disallow && disallow[1].trim()) rules.push(disallow[1].trim());
  }
  return !rules.some((rule) => {
    const pattern = rule.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    return new RegExp("^" + pattern).test(path);
  });
}

function formatCopper(copper) {
  if (copper == null) return "—";
  const gold = Math.floor(copper / 10000);
  const silver = Math.floor((copper % 10000) / 100);
  const coins = copper % 100;
  const parts = [];
  if (gold) parts.push(gold + "g");
  if (silver) parts.push(silver + "s");
  if (coins || !parts.length) parts.push(coins + "c");
  return parts.join(" ");
}

async function fetchText(url) {
  const response = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "text/html" },
    signal: AbortSignal.timeout(20000),
    redirect: "follow",
  });
  if (!response.ok) {
    const err = new Error("HTTP " + response.status + " for " + url);
    err.status = response.status;
    throw err;
  }
  return response.text();
}

function latestStamp(stamps) {
  const parsed = stamps.filter(Boolean).map((stamp) => ({ stamp, ms: Date.parse(stamp) }));
  if (!parsed.length || parsed.some((row) => Number.isNaN(row.ms))) return null;
  parsed.sort((a, b) => a.ms - b.ms);
  return parsed[parsed.length - 1].stamp;
}

async function refreshConsumablePrices(robots) {
  let raw;
  try {
    raw = readFileSync(CONSUMABLES_PATH, "utf8");
  } catch (error) {
    return { missing: true, changes: [], data: null };
  }
  const data = JSON.parse(raw);
  const changes = [];
  const stamps = [];
  for (const row of consumablePriceRows(data)) {
    await sleep(GAP_MS);
    const path = "/auction-house/item/" + row.slug;
    if (!robotsAllows(robots, path)) {
      console.error("robots.txt disallows " + path);
      process.exit(1);
    }
    let html;
    try {
      html = await fetchText(ITEM_URL + row.slug);
    } catch (error) {
      console.error((row.name || row.slug) + ": " + (error && error.message ? error.message : error) + ". The stored price was left unchanged.");
      continue;
    }
    const parsed = parseAuctionMeta(descriptionFromHtml(html) || "");
    if (parsed.error) {
      console.error((row.name || row.slug) + ": " + parsed.error + ". The stored price was left unchanged.");
      continue;
    }
    if (parsed.asOf) stamps.push(parsed.asOf);
    const previous = row.unit_copper;
    if (assignConsumablePrice(row, parsed)) {
      changes.push({ name: row.name || row.slug, from: previous, to: row.unit_copper });
    }
  }
  const asOf = latestStamp(stamps);
  if (!data.prices) data.prices = {};
  if (asOf && asOf !== data.prices.as_of) {
    changes.push({ name: "consumables prices.as_of", from: data.prices.as_of, to: asOf });
    data.prices.as_of = asOf;
  }
  return { missing: false, changes, data };
}

async function main() {
  const apply = process.argv.includes("--apply");
  if (process.argv.slice(2).some((arg) => arg !== "--apply")) {
    console.error("Usage: node scripts/refresh-enchant-prices.mjs [--apply]");
    process.exit(1);
  }
  const guide = JSON.parse(readFileSync(PREBIS_PATH, "utf8"));
  const enchants = guide.enchants;
  if (!enchants || !Array.isArray(enchants.materials)) {
    console.error("data/prebis.json has no enchants.materials.");
    process.exit(1);
  }
  const robots = await fetchText("https://thott.bot/robots.txt");
  const samplePath = "/auction-house/item/libram-of-voracity";
  if (!robotsAllows(robots, samplePath)) {
    console.error("thott.bot robots.txt disallows " + samplePath);
    process.exit(1);
  }

  const byName = new Map(enchants.materials.map((mat) => [mat.name, mat]));
  const stamps = [];
  const changes = [];
  for (const mat of enchants.materials) {
    if (!mat || mat.kind !== "ah" || !mat.slug) continue;
    await sleep(GAP_MS);
    const path = "/auction-house/item/" + mat.slug;
    if (!robotsAllows(robots, path)) {
      console.error("robots.txt disallows " + path);
      process.exit(1);
    }
    let html;
    try {
      html = await fetchText(ITEM_URL + mat.slug);
    } catch (error) {
      console.error(mat.name + ": " + (error && error.message ? error.message : error));
      process.exit(1);
    }
    const description = descriptionFromHtml(html);
    const parsed = parseAuctionMeta(description || "");
    if (parsed.error) {
      console.error(mat.name + ": " + parsed.error);
      process.exit(1);
    }
    if (parsed.asOf) stamps.push(parsed.asOf);
    if (parsed.noSale) {
      console.error(mat.name + " has no US Normal Horde listing. The stored price was left unchanged.");
      process.exit(1);
    }
    if (parsed.priceCopper !== mat.unit_copper) {
      changes.push({ name: mat.name, from: mat.unit_copper, to: parsed.priceCopper });
      mat.unit_copper = parsed.priceCopper;
    }
  }

  for (const mat of enchants.materials) {
    if (!mat || mat.kind !== "craft") continue;
    const next = recipeCopper(mat, byName);
    if (next == null) {
      console.error(mat.name + ": recipe inputs are missing a price.");
      process.exit(1);
    }
    if (mat.slug) {
      await sleep(GAP_MS);
      try {
        const html = await fetchText(ITEM_URL + mat.slug);
        const parsed = parseAuctionMeta(descriptionFromHtml(html) || "");
        if (!parsed.error && parsed.asOf) stamps.push(parsed.asOf);
        if (!parsed.error && parsed.priceCopper != null) {
          console.log(mat.name + " is listed at " + formatCopper(parsed.priceCopper) + ". The stored price stays the craft cost, " + formatCopper(next) + ".");
        }
      } catch (error) {
        console.log(mat.name + " listing was not read (" + (error && error.message ? error.message : error) + "). Using the craft cost.");
      }
    }
    if (next !== mat.unit_copper) {
      changes.push({ name: mat.name, from: mat.unit_copper, to: next });
      mat.unit_copper = next;
    }
  }

  const asOf = latestStamp(stamps);
  const previous = enchants.prices && enchants.prices.as_of;
  if (asOf && asOf !== previous) changes.push({ name: "prices.as_of", from: previous, to: asOf });
  if (!enchants.prices) enchants.prices = {};
  if (asOf) enchants.prices.as_of = asOf;
  if (enchants.prices.added_as_of && asOf && Date.parse(enchants.prices.added_as_of) <= Date.parse(asOf)) {
    delete enchants.prices.added_as_of;
  }

  const total = (enchants.rows || []).reduce((sum, row) => {
    if (row.in_total === false) return sum;
    const best = bestEnchant(row, guide);
    const priced = best ? { mats: best.mats } : row;
    return sum + (rowCopper(priced, byName) || 0);
  }, 0);
  const consumables = await refreshConsumablePrices(robots);

  if (!changes.length) console.log("No price changes. All enchants " + formatCopper(total) + ".");
  else {
    for (const change of changes) {
      if (change.name === "prices.as_of") console.log("prices.as_of: " + change.from + " -> " + change.to);
      else console.log(change.name + ": " + formatCopper(change.from) + " -> " + formatCopper(change.to));
    }
    console.log("All enchants " + formatCopper(total) + ".");
  }
  if (consumables.missing) console.log("No data/consumables.json. Consumable prices were not refreshed.");
  else if (!consumables.changes.length) console.log("No consumable price changes.");
  else {
    for (const change of consumables.changes) {
      if (change.name === "consumables prices.as_of") console.log("consumables prices.as_of: " + change.from + " -> " + change.to);
      else console.log(change.name + ": " + formatCopper(change.from) + " -> " + formatCopper(change.to));
    }
  }
  if (!apply) {
    console.log("Report only. Re-run with --apply to write data/prebis.json and data/consumables.json.");
    return;
  }
  if (changes.length) {
    writeFileSync(PREBIS_PATH, JSON.stringify(guide, null, 2) + "\n");
    console.log("Wrote data/prebis.json.");
  }
  if (!consumables.missing && consumables.changes.length) {
    writeFileSync(CONSUMABLES_PATH, JSON.stringify(consumables.data, null, 2) + "\n");
    console.log("Wrote data/consumables.json.");
  }
}

const ranDirect = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (ranDirect) {
  main().catch((error) => {
    console.error(error && error.message ? error.message : error);
    process.exit(1);
  });
}
