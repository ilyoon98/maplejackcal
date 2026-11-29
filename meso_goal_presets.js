(function (root) {
  'use strict';

  const equipmentCaps = { drop: 200, meso: 100 };
  const statNames = { drop: ['아이템 드롭률', '아이템 드랍률'], meso: ['메소 획득량'] };
  const presetNumbers = [1, 2, 3];

  function statValue(stats, names) {
    const raw = stats.find(stat => typeof stat?.stat_name === 'string' && names.includes(stat.stat_name.trim()))?.stat_value;
    if (raw == null || !/^\d+(?:\.\d+)?\s*%?$/.test(String(raw).trim())) return null;
    const value = Number(String(raw).replace('%', ''));
    return value <= 10000 ? value : null;
  }

  function gearRates(items) {
    const totals = { drop: 0, meso: 0 };
    for (const item of items) {
      const rates = root.AccessoryEquipment.readLines(item);
      totals.drop += rates.drop;
      totals.meso += rates.meso;
    }
    return { drop: Math.min(totals.drop, equipmentCaps.drop), meso: Math.min(totals.meso, equipmentCaps.meso) };
  }

  function abilityRates(items) {
    const totals = { drop: 0, meso: 0 };
    for (const item of items) {
      const line = item?.ability_value;
      if (typeof line !== 'string') continue;
      const option = /^(아이템\s*드[롭랍]률|메소\s*획득량)\s*:?\s*\+?(\d+(?:\.\d+)?)\s*%(?:\s*증가)?$/.exec(line.trim());
      if (option) totals[option[1].startsWith('아이템') ? 'drop' : 'meso'] += Number(option[2]);
    }
    return totals;
  }

  function presetChoices(body, itemsFor, calculate) {
    const index = Number(body?.preset_no);
    const active = presetNumbers.includes(index) ? index : null;
    const equipped = itemsFor(body, 0) ?? (active === null ? null : itemsFor(body, active));
    const choices = [{ drop: 0, meso: 0, number: equipped ? active : null }];
    if (!Array.isArray(equipped)) return { choices, available: false };

    const base = calculate(equipped);
    for (const number of presetNumbers) {
      if (number === active) continue;
      const items = itemsFor(body, number);
      if (!Array.isArray(items) || !items.length) continue;
      const rates = calculate(items);
      choices.push({ number, drop: rates.drop - base.drop, meso: rates.meso - base.meso });
    }
    return { choices, available: true };
  }

  function compareStats(statData, equipment, ability) {
    const stats = Array.isArray(statData?.final_stat) ? statData.final_stat : [];
    const drop = statValue(stats, statNames.drop);
    const meso = statValue(stats, statNames.meso);
    if (drop === null || meso === null) return null;

    const gear = presetChoices(equipment, (body, n) => n ? body?.['item_equipment_preset_' + n] : body?.item_equipment, gearRates);
    const abilities = presetChoices(ability, (body, n) => n ? body?.['ability_preset_' + n]?.ability_info : body?.ability_info, abilityRates);
    const clamp = value => Math.min(10000, Math.max(0, value));
    const candidates = gear.choices.flatMap(gearChoice => abilities.choices.map(abilityChoice => ({
      drop: clamp(drop + gearChoice.drop + abilityChoice.drop),
      meso: clamp(meso + gearChoice.meso + abilityChoice.meso),
      gear: gearChoice.number,
      ability: abilityChoice.number
    })));
    return { candidates, partial: !gear.available || !abilities.available };
  }

  root.MesoGoalPresets = { compareStats };
})(globalThis);
