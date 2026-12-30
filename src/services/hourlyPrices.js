/**
 * Turns DayAheadPrices records (15-minute periods, DKK per MWh) into hourly
 * prices in DKK per kWh. Each hour is the average of its periods, which is what
 * an appliance running evenly through that hour pays.
 *
 * Records must be sorted by time.
 */
export function toHourlyPrices(records) {
  // Group on UTC: 02:00 Danish time occurs twice when summer time ends.
  const hours = new Map();
  for (const r of records) {
    if (r.DayAheadPriceDKK == null) continue;
    const key = `${r.PriceArea} ${r.TimeUTC.slice(0, 13)}`;
    if (!hours.has(key)) hours.set(key, []);
    hours.get(key).push(r);
  }

  return [...hours.values()].map((periods) => {
    const { PriceArea, TimeDK } = periods[0];
    const hourLabel = `${TimeDK.slice(11, 13)}:00`;
    return {
      priceArea: PriceArea,
      hour: Number(TimeDK.slice(11, 13)),
      hourLabel,
      priceDKK: average(periods.map((r) => r.DayAheadPriceDKK)) / 1000, // MWh to kWh
      date: `${TimeDK.slice(0, 11)}${hourLabel}:00`,
    };
  });
}

function average(values) {
  return values.reduce((a, b) => a + b, 0) / values.length;
}
