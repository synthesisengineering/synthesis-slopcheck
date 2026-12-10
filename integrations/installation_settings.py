"""Resolve an operator setting before selecting a default or contacting a service."""


def installation_setting(settings, suffix, default=None):
    current = "STORY_REVIEW_" + suffix
    legacy = "SLOPCHECK_" + suffix
    if current in settings and legacy in settings and settings[current] != settings[legacy]:
        raise ValueError(f"Conflicting installation settings {current} and {legacy}.")
    return settings.get(current, settings.get(legacy, default))
