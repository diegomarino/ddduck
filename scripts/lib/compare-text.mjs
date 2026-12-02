/**
 * Locale-independent text ordering for everything ddduck sorts.
 *
 * `String.prototype.localeCompare` with no locale follows the runtime's locale
 * (LANG): under Swedish "Zebra" sorts before "Ångström", and under Czech "ch"
 * is one letter after "h", so even ASCII IDs such as `concept:chat` and
 * `concept:house` swap. Generated views are compared byte for byte, and source
 * digests hash sorted lists, so their order must not depend on the machine.
 * Pinning the English collation keeps the order ddduck has always produced on
 * English-locale machines (and in CI), so no generated view changes.
 */

const collator = new Intl.Collator("en");

/**
 * Compare two strings with the fixed English collation: the same answer on
 * every machine, whatever its locale.
 * @param {string} left - First string.
 * @param {string} right - Second string.
 * @returns {number} Negative, zero, or positive, as for Array#sort.
 */
export function compareText(left, right) {
  return collator.compare(left, right);
}
