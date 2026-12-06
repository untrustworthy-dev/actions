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

// Highest of the given numeric versions, or null when there are none (mirroring
// semver.maxSatisfying, so the caller handles both schemes the same way).
const maxNumeric = (versions) =>
  versions.reduce((best, v) => (best === null || compareNumeric(v, best) > 0 ? v : best), null);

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
  const { scheme, parts, ...rest } = dep.versioning;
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
    return;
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

module.exports = { numericVersionPattern, maxNumeric, validateVersioning };
