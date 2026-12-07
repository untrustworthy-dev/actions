const semver = require("semver");

const SCHEMES = ["semver", "numeric"];

// The opt-in "numeric" versioning scheme, for upstreams whose versions aren't semver
// (eg Prowlarr's 1.2.3.4). A version is exactly `parts` dot-separated integers with
// no leading zeros, so every version has one string form: the candidate map and
// exact-string lock matching stay sound. Prereleases come only from GitHub's flag,
// never from a suffix on the version string.
const numericVersionPattern = (parts) => new RegExp(`^(0|[1-9]\\d*)(\\.(0|[1-9]\\d*)){${parts - 1}}$`);

// Compare field by field as BigInt: numeric, not lexical (10 > 9), and safe for
// build numbers beyond Number.MAX_SAFE_INTEGER. Inputs share one fixed arity.
function compareNumeric(a, b) {
  const x = a.split(".").map(BigInt);
  const y = b.split(".").map(BigInt);
  for (let i = 0; i < x.length; i++) {
    if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  }
  return 0;
}

// An alphanumeric prerelease identifier split into its prefix and trailing digits
// (RC10 -> "RC", "10"). No match when it doesn't end in a digit (eg L10N).
const TRAILING_NUMBER = /^(.*?)(\d+)$/;

// Order two prerelease identifiers as semver does, except that two sharing a prefix
// compare their trailing numbers numerically (RC10 > RC9) where semver compares them
// as text. Anything else (eg L10N vs L9N, Beta2 vs RC1) stays semver's textual order.
function compareIdentifier(a, b) {
  const x = typeof a === "string" && TRAILING_NUMBER.exec(a);
  const y = typeof b === "string" && TRAILING_NUMBER.exec(b);
  if (x && y && x[1] === y[1] && BigInt(x[2]) !== BigInt(y[2])) {
    return BigInt(x[2]) < BigInt(y[2]) ? -1 : 1;
  }
  return semver.compareIdentifiers(a, b);
}

// Compare loose semver versions (eg SABnzbd's 5.2.0RC3, read as 5.2.0-RC3). A release
// ranks above its own prereleases, and prereleases compare identifier by identifier;
// build metadata is ignored, as in semver.
function compareLoose(a, b) {
  const x = new semver.SemVer(a, { loose: true });
  const y = new semver.SemVer(b, { loose: true });
  const main = x.compareMain(y);
  if (main !== 0) return main;
  if (x.prerelease.length === 0 || y.prerelease.length === 0) {
    return Math.sign(y.prerelease.length - x.prerelease.length);
  }
  for (let i = 0; i < Math.min(x.prerelease.length, y.prerelease.length); i++) {
    const order = compareIdentifier(x.prerelease[i], y.prerelease[i]);
    if (order !== 0) return order;
  }
  return Math.sign(x.prerelease.length - y.prerelease.length);
}

// Highest of the given versions by compare, or null when there are none (mirroring
// semver.maxSatisfying, so the caller handles every scheme the same way).
const maxBy = (compare) => (versions) =>
  versions.reduce((best, v) => (best === null || compare(v, best) > 0 ? v : best), null);

const maxNumeric = maxBy(compareNumeric);
const maxLoose = maxBy(compareLoose);

// Validate a dep's optional "versioning" block; absent means semver. A commit dep
// compares no versions, so versioning there is dead config.
function validateVersioning(dep, type) {
  if (dep.versioning === undefined) return;
  if (type === "commit") {
    throw new Error(
      `Dep "${dep.name}" sets "versioning" but type is "commit"; only "release" and "tag" deps have versions.`,
    );
  }
  if (typeof dep.versioning !== "object" || dep.versioning === null || Array.isArray(dep.versioning)) {
    throw new Error(`Dep "${dep.name}" requires an object "versioning".`);
  }
  const { scheme, parts, loose, ...rest } = dep.versioning;
  if (Object.keys(rest).length > 0) {
    throw new Error(`Dep "${dep.name}" "versioning" has unknown field(s): ${Object.keys(rest).join(", ")}.`);
  }
  if (scheme === undefined) {
    throw new Error(`Dep "${dep.name}" "versioning" requires a "scheme".`);
  }
  if (!SCHEMES.includes(scheme)) {
    throw new Error(
      `Invalid versioning scheme "${scheme}" for dep "${dep.name}": must be one of ${SCHEMES.join(", ")}.`,
    );
  }
  if (scheme === "semver") {
    if (parts !== undefined) {
      throw new Error(`Dep "${dep.name}" sets "parts" but versioning scheme is "semver"; only "numeric" uses it.`);
    }
    if (loose !== undefined && typeof loose !== "boolean") {
      throw new Error(`Dep "${dep.name}" "versioning" requires a boolean "loose".`);
    }
    if (loose && dep.lock) {
      if (typeof dep.lock !== "string") {
        throw new Error(`Dep "${dep.name}" with "loose" versioning requires a string "lock".`);
      }
      if (semver.valid(dep.lock, { loose: true }) === null) {
        throw new Error(`Dep "${dep.name}" lock "${dep.lock}" is not a loose semver version.`);
      }
    }
    return;
  }
  if (loose !== undefined) {
    throw new Error(`Dep "${dep.name}" sets "loose" but versioning scheme is "numeric"; only "semver" uses it.`);
  }
  if (!Number.isInteger(parts) || parts < 1) {
    throw new Error(`Dep "${dep.name}" "numeric" versioning requires a positive integer "parts".`);
  }
  // Catch a malformed lock now, not after scanning every page for a version that
  // can never match. Unlocked (falsy) is treated as everywhere else in duck.
  if (dep.lock) {
    if (typeof dep.lock !== "string") {
      throw new Error(`Dep "${dep.name}" with "numeric" versioning requires a string "lock".`);
    }
    if (!numericVersionPattern(parts).test(dep.lock)) {
      throw new Error(`Dep "${dep.name}" lock "${dep.lock}" is not a ${parts}-part numeric version.`);
    }
  }
}

module.exports = { numericVersionPattern, maxNumeric, maxLoose, validateVersioning };
