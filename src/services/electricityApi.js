import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { format, addDays, subDays, startOfDay } from 'date-fns';
import { toHourlyPrices } from './hourlyPrices';

const BASE_URL = 'https://api.energidataservice.dk/dataset/DayAheadPrices';
const CACHE_KEY = 'day_ahead_prices';
const CACHE_TTL = 30 * 60 * 1000; // 30 min
const HISTORY_DAYS = 6;
const PUBLISH_HOUR = 12; // tomorrow's prices are never out before noon

let pendingFetch = null;

async function readCache() {
  try {
    return JSON.parse(await AsyncStorage.getItem(CACHE_KEY));
  } catch {
    return null;
  }
}

function covers(entry, day) {
  return !!entry?.prices.some((p) => p.date.startsWith(day));
}

// Published prices do not change, so once tomorrow's are in there is nothing
// new to fetch until the next day.
function isUpToDate(entry, today) {
  const isFromToday =
    entry?.day === format(today, 'yyyy-MM-dd') && covers(entry, entry.day);
  if (!isFromToday) return false;

  return (
    covers(entry, format(addDays(today, 1), 'yyyy-MM-dd')) ||
    new Date().getHours() < PUBLISH_HOUR ||
    Date.now() - entry.timestamp < CACHE_TTL
  );
}

async function fetchFromApi(today) {
  const response = await axios.get(BASE_URL, {
    params: {
      start: format(subDays(today, HISTORY_DAYS), 'yyyy-MM-dd'),
      end: format(addDays(today, 2), 'yyyy-MM-dd'),
      filter: JSON.stringify({ PriceArea: ['DK1', 'DK2'] }),
      columns: 'TimeUTC,TimeDK,PriceArea,DayAheadPriceDKK',
      sort: 'TimeUTC asc',
      limit: 0, // no limit
    },
    timeout: 15000,
  });

  const entry = {
    day: format(today, 'yyyy-MM-dd'),
    timestamp: Date.now(),
    prices: toHourlyPrices(response.data.records),
  };
  await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(entry)).catch(() => {});
  return entry;
}

/**
 * Loads hourly prices for both price areas, from six days ago through tomorrow.
 *
 * The API only accepts about one request per minute, so the whole app shares
 * this single request and its cache. If a refresh fails, cached prices are used
 * as long as they cover today.
 */
async function loadPrices(forceRefresh = false) {
  const today = startOfDay(new Date());
  const cached = await readCache();
  if (!forceRefresh && isUpToDate(cached, today)) return cached;

  if (!pendingFetch) {
    pendingFetch = fetchFromApi(today).finally(() => {
      pendingFetch = null;
    });
  }

  try {
    return await pendingFetch;
  } catch (e) {
    if (covers(cached, format(today, 'yyyy-MM-dd'))) return cached;
    throw e;
  }
}

/**
 * Returns hourly spot prices for a price area, from startDate up to but not
 * including endDate. Covers the last six days, today and tomorrow.
 * @param {string} priceArea - 'DK1' or 'DK2'
 * @param {Date} startDate
 * @param {Date} endDate
 */
export async function fetchSpotPrices(priceArea = 'DK1', startDate, endDate) {
  const start = format(startDate, 'yyyy-MM-dd');
  const end = format(endDate || addDays(startDate, 1), 'yyyy-MM-dd');

  const { prices } = await loadPrices();
  return prices.filter(
    (p) => p.priceArea === priceArea && p.date >= start && p.date < end
  );
}

/**
 * Returns today's and tomorrow's prices, and when they were fetched.
 */
export async function fetchTodayAndTomorrow(priceArea = 'DK1', forceRefresh = false) {
  const { prices, timestamp } = await loadPrices(forceRefresh);

  const today = new Date();
  const todayStr = format(today, 'yyyy-MM-dd');
  const tomorrowStr = format(addDays(today, 1), 'yyyy-MM-dd');

  const inArea = prices.filter((p) => p.priceArea === priceArea);
  const todayPrices = inArea.filter((p) => p.date.startsWith(todayStr));
  const tomorrowPrices = inArea.filter((p) => p.date.startsWith(tomorrowStr));

  return { todayPrices, tomorrowPrices, timestamp };
}

/**
 * Given a list of hourly prices, returns the N cheapest consecutive hours.
 */
export function getCheapestWindow(prices, windowSize = 3) {
  if (!prices || prices.length < windowSize) return [];

  let minSum = Infinity;
  let bestStart = 0;

  for (let i = 0; i <= prices.length - windowSize; i++) {
    const sum = prices.slice(i, i + windowSize).reduce((a, b) => a + b.priceDKK, 0);
    if (sum < minSum) {
      minSum = sum;
      bestStart = i;
    }
  }

  return prices.slice(bestStart, bestStart + windowSize);
}

/**
 * Color-codes a price based on the day's min/max range.
 */
export function getPriceColor(price, min, max) {
  const range = max - min || 1;
  const normalized = (price - min) / range;
  if (normalized < 0.33) return '#4ade80'; // green
  if (normalized < 0.66) return '#facc15'; // yellow
  return '#f87171';                         // red
}
