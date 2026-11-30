var PrebisStats = (function () {
  function num(value) {
    var n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  function lastNumber(text) {
    var nums = String(text || "").match(/\d+/g);
    return nums ? num(nums[nums.length - 1]) : 0;
  }

  function blank() {
    return { ilvl: 0, heal: 0, int: 0, spi: 0, mp5: 0, crit: 0, sta: 0, dmg: 0, extra: [] };
  }

  function addExtra(profile, label, value, text) {
    if (!value) return;
    profile.extra.push({ key: label, value: value, text: text || value + " " + label });
  }

  function absorbStat(profile, type, value) {
    var kind = String(type || "").toUpperCase();
    if (!value) return;
    if (kind === "INTELLECT") profile.int += value;
    else if (kind === "SPIRIT") profile.spi += value;
    else if (kind === "STAMINA") profile.sta += value;
    else if (kind.indexOf("CRIT") !== -1) profile.crit += value;
    else if (kind.indexOf("MANA") !== -1 && (kind.indexOf("REGEN") !== -1 || kind.indexOf("MP5") !== -1)) profile.mp5 += value;
    else if (kind === "HEALTH_REGEN") addExtra(profile, "hp5", value, value + " hp5");
    else if (kind === "SPELL_HEALING" || kind === "HEALING" || kind.indexOf("SPELL_HEAL") !== -1) {
      profile.heal += value;
      profile.healFromStats = true;
    } else if (kind === "SPELL_POWER") {
      profile.heal += value;
      profile.dmg += value;
      profile.healFromStats = true;
      profile.dmgFromStats = true;
    } else if (kind === "SPELL_DAMAGE" || kind.indexOf("SPELL_DAMAGE") !== -1) {
      profile.dmg += value;
      profile.dmgFromStats = true;
    }
    else if (kind === "AGILITY") addExtra(profile, "Agi", value);
    else if (kind === "STRENGTH") addExtra(profile, "Str", value);
    else if (kind.indexOf("HIT") !== -1) addExtra(profile, "hit", value);
    else if (kind.indexOf("HASTE") !== -1) addExtra(profile, "haste", value);
    else addExtra(profile, kind.toLowerCase().replace(/_/g, " "), value);
  }

  function absorbEffect(profile, text) {
    var parts = String(text || "").split(/;|\.(?:\s+|$)/);
    parts.forEach(function (part) {
      var lower = part.toLowerCase();
      if (!lower.trim()) return;
      if (lower.indexOf("mana per 5") !== -1) {
        var mana = part.match(/(\d+)\s*mana per 5/i);
        if (mana) profile.mp5 += num(mana[1]);
        return;
      }
      if (lower.indexOf("critical") !== -1) {
        var pct = part.match(/(\d+)\s*%/);
        profile.crit += pct ? num(pct[1]) : lastNumber(part);
        return;
      }
      var specific = part.match(/\b(rejuvenation|regrowth|swiftmend|renew|healing touch)\b[^0-9]*(\d+)/i);
      if (specific) {
        var spell = specific[1].charAt(0).toUpperCase() + specific[1].slice(1).toLowerCase();
        addExtra(profile, "spell:" + spell, num(specific[2]), spell + " +" + specific[2]);
        return;
      }
      if (lower.indexOf("healing") !== -1 && lower.indexOf("damage") !== -1) {
        var heal = part.match(/healing[^0-9]*(\d+)/i);
        var dmg = part.match(/damage[^0-9]*(\d+)/i);
        if (heal && !profile.healFromStats) profile.heal += num(heal[1]);
        if (dmg && !profile.dmgFromStats) profile.dmg += num(dmg[1]);
        return;
      }
      if (lower.indexOf("healing") !== -1) {
        if (!profile.healFromStats) profile.heal += lastNumber(part);
        return;
      }
      if (lower.indexOf("damage") !== -1 || lower.indexOf("spell power") !== -1) {
        if (!profile.dmgFromStats) profile.dmg += lastNumber(part);
      }
    });
  }

  function profile(record) {
    if (!record) return null;
    var parsed = blank();
    parsed.ilvl = num(record.item_level);
    (record.stats || []).forEach(function (stat) {
      absorbStat(parsed, stat && stat.type, num(stat && stat.value));
    });
    (record.effects || []).forEach(function (effect) {
      absorbEffect(parsed, effect);
    });
    return parsed;
  }

  function parts(record) {
    var parsed = profile(record);
    if (!parsed) return [];
    var out = [];
    if (parsed.ilvl) out.push({ key: "ilvl", text: "ilvl " + parsed.ilvl, value: parsed.ilvl });
    if (parsed.heal) out.push({ key: "heal", text: "+" + parsed.heal + " heal", value: parsed.heal });
    if (parsed.int) out.push({ key: "int", text: parsed.int + " Int", value: parsed.int });
    if (parsed.spi) out.push({ key: "spi", text: parsed.spi + " Spi", value: parsed.spi });
    if (parsed.mp5) out.push({ key: "mp5", text: parsed.mp5 + " mp5", value: parsed.mp5 });
    if (parsed.crit) out.push({ key: "crit", text: parsed.crit + " crit", value: parsed.crit });
    if (parsed.sta) out.push({ key: "sta", text: parsed.sta + " Sta", value: parsed.sta });
    if (parsed.dmg) out.push({ key: "dmg", text: "+" + parsed.dmg + " dmg", value: parsed.dmg });
    parsed.extra.forEach(function (extra) {
      out.push({ key: "extra:" + extra.key, text: extra.text, value: extra.value });
    });
    return out;
  }

  return { profile: profile, parts: parts };
})();
