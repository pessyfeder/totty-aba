// Jewish holidays for the Schedule calendar (display only; the no-send rule lives in shabbos.js).
import { JewishCalendar } from 'kosher-zmanim';

const J = JewishCalendar;
// yomTov: true for no-melacha days (the app is locked and nothing is sent); fast: true for fast days.
const BY_INDEX = new Map([
  [J.EREV_PESACH, { name: 'Erev Pesach', symbol: '🍷' }],
  [J.PESACH, { name: 'Pesach', symbol: '🍷', yomTov: true }],
  [J.CHOL_HAMOED_PESACH, { name: 'Chol Hamoed Pesach', symbol: '🍷' }],
  [J.PESACH_SHENI, { name: 'Pesach Sheni', symbol: '🍷' }],
  [J.EREV_SHAVUOS, { name: 'Erev Shavuos', symbol: '🌾' }],
  [J.SHAVUOS, { name: 'Shavuos', symbol: '🌾', yomTov: true }],
  [J.SEVENTEEN_OF_TAMMUZ, { name: '17 Tammuz', symbol: '🕯️', fast: true }],
  [J.TISHA_BEAV, { name: 'Tisha B’Av', symbol: '🕯️', fast: true }],
  [J.TU_BEAV, { name: 'Tu B’Av', symbol: '💞' }],
  [J.EREV_ROSH_HASHANA, { name: 'Erev Rosh Hashanah', symbol: '🍎' }],
  [J.ROSH_HASHANA, { name: 'Rosh Hashanah', symbol: '🍎', yomTov: true }],
  [J.FAST_OF_GEDALYAH, { name: 'Fast of Gedaliah', symbol: '🕯️', fast: true }],
  [J.EREV_YOM_KIPPUR, { name: 'Erev Yom Kippur', symbol: '📖' }],
  [J.YOM_KIPPUR, { name: 'Yom Kippur', symbol: '📖', yomTov: true, fast: true }],
  [J.EREV_SUCCOS, { name: 'Erev Sukkos', symbol: '🛖' }],
  [J.SUCCOS, { name: 'Sukkos', symbol: '🛖', yomTov: true }],
  [J.CHOL_HAMOED_SUCCOS, { name: 'Chol Hamoed Sukkos', symbol: '🛖' }],
  [J.HOSHANA_RABBA, { name: 'Hoshana Rabbah', symbol: '🌿' }],
  [J.SHEMINI_ATZERES, { name: 'Shemini Atzeres', symbol: '📜', yomTov: true }],
  [J.SIMCHAS_TORAH, { name: 'Simchas Torah', symbol: '📜', yomTov: true }],
  [J.CHANUKAH, { name: 'Chanukah', symbol: '🕎' }],
  [J.TENTH_OF_TEVES, { name: '10 Teves', symbol: '🕯️', fast: true }],
  [J.TU_BESHVAT, { name: 'Tu BiShvat', symbol: '🌳' }],
  [J.FAST_OF_ESTHER, { name: 'Taanis Esther', symbol: '🕯️', fast: true }],
  [J.PURIM, { name: 'Purim', symbol: '🎭' }],
  [J.SHUSHAN_PURIM, { name: 'Shushan Purim', symbol: '🎭' }],
  [J.PURIM_KATAN, { name: 'Purim Katan', symbol: '🎭' }],
  [J.ROSH_CHODESH, { name: 'Rosh Chodesh', symbol: '🌙' }],
  [J.LAG_BAOMER, { name: 'Lag BaOmer', symbol: '🔥' }],
]);

/** Most days one call will walk, to bound the work a request can ask for. */
const MAX_DAYS = 400;

/**
 * Jewish holidays for each local calendar day from `from` to `to` (inclusive), as
 * [{ date: 'YYYY-MM-DD', name, symbol, yomTov, fast }]. Days with several (e.g. Chanukah and Rosh Chodesh) get one row each.
 * Days are plain calendar dates, so no timezone is involved. `inIsrael` selects Israeli or diaspora observance.
 */
export function holidaysBetween(from, to, { inIsrael = false } = {}) {
  const out = [];
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate());
  let n = 0;
  for (let d = new Date(from.getFullYear(), from.getMonth(), from.getDate()); d <= end && n < MAX_DAYS; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1), n++) {
    const jc = new J(d);
    jc.setInIsrael(inIsrael);
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const idx = jc.getYomTovIndex();
    const h = BY_INDEX.get(idx);
    if (h) {
      const name = idx === J.CHANUKAH ? `Chanukah, day ${jc.getDayOfChanukah()}` : h.name;
      out.push({ date, name, symbol: h.symbol, yomTov: Boolean(h.yomTov), fast: Boolean(h.fast) });
    }
    // Rosh Chodesh can share a day with Chanukah, and getYomTovIndex reports only one of them.
    if (idx !== J.ROSH_CHODESH && jc.isRoshChodesh()) {
      out.push({ date, name: 'Rosh Chodesh', symbol: '🌙', yomTov: false, fast: false });
    }
  }
  return out;
}
