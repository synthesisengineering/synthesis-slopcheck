const legacyPrefix = "SLOPCHECK_";
const currentPrefix = "STORY_REVIEW_";

export function currentSettingName(name) {
  return name.startsWith(legacyPrefix) ? currentPrefix + name.slice(legacyPrefix.length) : name;
}

/** Resolve host variables and Cloudflare bindings before any admission or funding defaults. */
export function installationSettings(bindings) {
  const settings = {...bindings};
  for (const legacy of Object.keys(bindings)) {
    if (!legacy.startsWith(legacyPrefix)) continue;
    const current = currentSettingName(legacy);
    if (Object.hasOwn(bindings, current) && bindings[current] !== bindings[legacy]) {
      throw new Error(`Conflicting installation settings ${current} and ${legacy}.`);
    }
    settings[current] = bindings[legacy];
  }
  return settings;
}
