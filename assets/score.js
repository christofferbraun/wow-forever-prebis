var PrebisScore = (function () {
  "use strict";

  function num(value) {
    var n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  function config(guide) {
    var s = guide && guide.scoring;
    if (!s || !s.weights) return null;
    var w = s.weights;
    return {
      healing: num(w.healing),
      spirit: num(w.spirit),
      intellect: num(w.intellect),
      mp5: num(w.mp5),
      crit: num(w.crit_pct),
      fight: num(s.fight_seconds) || 300,
      casts: num(s.casts_per_second) || 0.5,
      proc: num(s.proc_chance)
    };
  }

  function blank() {
    return { heal: 0, int: 0, spi: 0, mp5: 0, crit: 0, mana: 0, estimate: false, unscored: false, healFromStats: false };
  }

  function absorbStat(t, type, value) {
    var kind = String(type || "").toUpperCase();
    if (!value) return;
    if (kind === "INTELLECT") t.int += value;
    else if (kind === "SPIRIT") t.spi += value;
    else if (kind === "MANA_REGEN" || kind.indexOf("MP5") !== -1) t.mp5 += value;
    else if (kind.indexOf("SPELL_HEAL") !== -1 || kind === "SPELL_POWER") {
      t.heal += value;
      t.healFromStats = true;
    } else if (kind.indexOf("CRIT") !== -1) t.crit += value;
  }

  // Average Spirit from "N% chance on spellcast to increase Spirit by X for D sec".
  // Forever prints an internal cooldown as "once per N sec" or a cooldown; those stay unpriced.
  // With no cooldown the equip spell keeps rolling, and a proc during the buff restarts it,
  // so the buff is up when at least one proc fell in the last D seconds:
  // 1 - exp(-casts_per_second * chance * D). The cast rate is the list's assumption, so this is an estimate.
  function spiritProc(line, cfg) {
    var m = /(\d+(?:\.\d+)?)%\s*chance\s+on\s+(?:successful\s+)?spell\s*cast\s+to\s+increase\s+(?:your\s+)?spirit\s+by\s+(\d+)\s+for\s+(\d+)\s+sec/i.exec(line);
    if (!m) return null;
    if (/once per|\bcooldown\b/i.test(line)) return { blocked: true };
    if (!(cfg.casts > 0)) return { blocked: true };
    var chance = num(m[1]) / 100;
    var duration = num(m[3]);
    if (!(chance > 0) || !(duration > 0)) return { blocked: true };
    var uptime = 1 - Math.exp(-cfg.casts * chance * duration);
    return { spirit: num(m[2]) * uptime };
  }

  // One effect sentence. Use effects are averaged over one use per fight.
  function absorbEffect(t, text, cfg) {
    var line = String(text || "");
    var lower = line.toLowerCase();
    var m;
    if (/^\s*use:/i.test(line)) {
      t.estimate = true;
      var used = false;
      if ((m = /increases spirit by (\d+) for (\d+) sec/i.exec(line))) {
        t.spi += (num(m[1]) * num(m[2])) / cfg.fight;
        used = true;
      }
      if ((m = /healing done[^.]*?by up to (\d+) for (\d+) sec/i.exec(line))) {
        t.heal += (num(m[1]) * num(m[2])) / cfg.fight;
        used = true;
      }
      if ((m = /restores (\d+) mana every (\d+) sec for (\d+) sec/i.exec(line))) {
        t.mana += num(m[1]) * (num(m[3]) / Math.max(1, num(m[2])));
        used = true;
      }
      if ((m = /restoring (\d+) mana over/i.exec(line))) {
        t.mana += num(m[1]);
        used = true;
      }
      if ((m = /reducing intellect by (\d+) for (\d+) min/i.exec(line))) {
        // Lost Intellect counts only as lost crit (60 Intellect = 1% spell crit); spent mana stays spent.
        t.crit -= (num(m[1]) / 60) * Math.min(1, (num(m[2]) * 60) / cfg.fight);
        used = true;
      }
      if ((m = /reduces the mana cost of all spells by (\d+) for (\d+) sec/i.exec(line))) {
        t.mana += num(m[1]) * num(m[2]) * cfg.casts;
        used = true;
      }
      if (!used) t.unscored = true;
      return;
    }
    if (/ in [a-z ]+ areas/i.test(line)) {
      t.estimate = true;
      return;
    }
    if ((m = /(\d+) mana per 5/i.exec(line))) {
      t.mp5 += num(m[1]);
      return;
    }
    // Forever prints whole and decimal percents: "by 1%", "by 1.0%", "by 1.5%".
    // Conditional lines ("against targets below 25% Health", "or heal") stay unpriced.
    if (!/against|or heal|below \d+%|\bfor \d+ sec/i.test(line) &&
        (m = /critical strike[^.]*?by (\d+(?:\.\d+)?)%/i.exec(line))) {
      t.crit += num(m[1]);
      return;
    }
    if (lower.indexOf("healing") !== -1 && (m = /healing[^0-9%]*?by up to (\d+)(?!\s*%)/i.exec(line))) {
      if (!t.healFromStats) t.heal += num(m[1]);
      return;
    }
    var spiProc = spiritProc(line, cfg);
    if (spiProc) {
      if (spiProc.blocked) {
        t.unscored = true;
        return;
      }
      t.spi += spiProc.spirit;
      t.estimate = true;
      return;
    }
    if (lower.trim()) t.unscored = true;
  }

  function total(t, cfg) {
    var mp5 = t.mp5 + t.mana / (cfg.fight / 5);
    return t.heal * cfg.healing + t.spi * cfg.spirit + t.int * cfg.intellect + mp5 * cfg.mp5 + t.crit * cfg.crit;
  }

  function tally(record, cfg) {
    if (!record || !cfg) return null;
    var t = blank();
    (record.stats || []).forEach(function (stat) {
      absorbStat(t, stat && stat.type, num(stat && stat.value));
    });
    (record.effects || []).forEach(function (effect) {
      String(effect || "")
        .split(/\.\s+(?=(?:Equip|Use):)/)
        .forEach(function (part) { absorbEffect(t, part, cfg); });
    });
    return t;
  }

  // Returns {value, estimate} or null when the record is missing or has an effect the model cannot price.
  function score(record, cfg) {
    var t = tally(record, cfg);
    if (!t || t.unscored) return null;
    var value = total(t, cfg);
    if (!(value > 0)) return null;
    return { value: value, estimate: t.estimate };
  }

  // Priced stats and effects only. floor is true when an Equip or Use line was left out,
  // so value is a floor: the real score is at least this. Null when nothing priced is positive.
  function statsScore(record, cfg) {
    var t = tally(record, cfg);
    if (!t) return null;
    var value = total(t, cfg);
    if (!(value > 0)) return null;
    return { value: value, estimate: t.estimate, floor: !!t.unscored };
  }

  // Value of one set bonus line: {value, estimate}, or null when it cannot be priced (resistances, movement, armor).
  // A mana proc without a printed chance uses scoring.proc_chance, which is an estimate.
  function bonusValue(text, cfg) {
    if (!cfg) return null;
    var line = String(text || "");
    var heal = /\+(\d+) (?:damage and )?healing/i.exec(line);
    var mp5 = /(\d+) mana per 5/i.exec(line);
    var spi = /\+(\d+) spirit/i.exec(line);
    var proc = /chance to restore (\d+) mana|chance on spell ?cast to restore (\d+) mana/i.exec(line);
    var spiProc = spiritProc(line, cfg);
    if (spiProc && spiProc.blocked) return null;
    if (!heal && !mp5 && !spi && !proc && !(spiProc && spiProc.spirit)) return null;
    var value = 0;
    var estimate = false;
    if (heal) value += num(heal[1]) * cfg.healing;
    if (mp5) value += num(mp5[1]) * cfg.mp5;
    if (spi) value += num(spi[1]) * cfg.spirit;
    if (spiProc && spiProc.spirit) {
      value += spiProc.spirit * cfg.spirit;
      estimate = true;
    }
    if (proc) {
      var printed = /(\d+(?:\.\d+)?)% chance/i.exec(line);
      var chance = printed ? num(printed[1]) / 100 : cfg.proc;
      if (!chance) return value ? { value: value, estimate: false } : null;
      var mana = num(proc[1] || proc[2]);
      value += chance * mana * cfg.casts * 5 * cfg.mp5;
      estimate = true;
    }
    return { value: value, estimate: estimate };
  }

  // Caster DPS for the Balance list. Restoration score() and config() are unchanged.
  // Spell power on a "damage and healing" line counts in full. Healing-only stats do not.
  // A line this model cannot price makes the item unscored, same as the Restoration scorer.
  function casterConfig(guide) {
    var s = guide && guide.scoring;
    if (!s || !s.weights || s.weights.spell_damage == null) return null;
    var w = s.weights;
    return {
      spellDamage: num(w.spell_damage),
      natureDamage: num(w.nature_damage),
      arcaneDamage: num(w.arcane_damage),
      spellHit: num(w.spell_hit_pct),
      spellCrit: num(w.spell_crit_pct),
      intellect: num(w.intellect)
    };
  }

  function absorbCasterStat(t, type, value) {
    var kind = String(type || "").toUpperCase();
    if (!value) return;
    if (kind === "INTELLECT") t.int += value;
    else if (kind.indexOf("NATURE") !== -1 && kind.indexOf("DAMAGE") !== -1) t.nature += value;
    else if (kind.indexOf("ARCANE") !== -1 && kind.indexOf("DAMAGE") !== -1) t.arcane += value;
    else if (kind.indexOf("SPELL_DAMAGE") !== -1 || kind === "SPELL_POWER") t.spell += value;
    else if (kind.indexOf("HIT") !== -1) t.hit += value;
    else if (kind.indexOf("CRIT") !== -1) t.crit += value;
  }

  function absorbCasterEffect(t, text) {
    var line = String(text || "");
    var lower = line.toLowerCase();
    var m;
    if (!lower.trim()) return;
    if (/^\s*use:/i.test(line)) return;
    if ((m = /critical strike[^.%]*?by (\d+(?:\.\d+)?)%/i.exec(line))) {
      t.crit += num(m[1]);
      return;
    }
    if ((m = /chance to hit[^.%]*?by (\d+(?:\.\d+)?)%/i.exec(line))) {
      t.hit += num(m[1]);
      return;
    }
    if ((m = /nature spells and effects by up to (\d+)/i.exec(line))) {
      t.nature += num(m[1]);
      return;
    }
    if ((m = /arcane spells and effects by up to (\d+)/i.exec(line))) {
      t.arcane += num(m[1]);
      return;
    }
    if ((m = /healing done by up to (\d+) and damage done by up to (\d+)/i.exec(line))) {
      t.spell += num(m[2]);
      return;
    }
    if ((m = /damage and healing[^0-9]*by up to (\d+)/i.exec(line))) {
      t.spell += num(m[1]);
      return;
    }
    if (/moonfire|insect swarm|starfire|\bwrath\b|faerie fire|entangling/i.test(line)) {
      t.unscored = true;
      return;
    }
    if (/unable to be tracked|magical resistance|damage done to demons/i.test(line)) return;
    t.unscored = true;
  }

  function scoreCaster(record, cfg) {
    if (!record || !cfg) return null;
    var t = { spell: 0, nature: 0, arcane: 0, hit: 0, crit: 0, int: 0, unscored: false };
    (record.stats || []).forEach(function (stat) {
      absorbCasterStat(t, stat && stat.type, num(stat && stat.value));
    });
    (record.effects || []).forEach(function (effect) {
      String(effect || "")
        .split(/\.\s+(?=(?:Equip|Use):)/)
        .forEach(function (part) { absorbCasterEffect(t, part); });
    });
    if (t.unscored) return null;
    var value = t.spell * cfg.spellDamage + t.nature * cfg.natureDamage + t.arcane * cfg.arcaneDamage +
      t.hit * cfg.spellHit + t.crit * cfg.spellCrit + t.int * cfg.intellect;
    if (!(value > 0)) return null;
    return { value: value, estimate: false };
  }

  return { config: config, score: score, statsScore: statsScore, bonusValue: bonusValue, casterConfig: casterConfig, scoreCaster: scoreCaster };
})();
