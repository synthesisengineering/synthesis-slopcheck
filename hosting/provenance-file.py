"""Verify embedded credentials with the pinned SDK and the operator's local trust list."""
import io
import json
import sys
from pathlib import Path

import c2pa

MAX_BYTES = 4 * 1024 * 1024


def offline_context(anchors):
    if c2pa.version("c2pa-python") != "0.39.1" or c2pa.sdk_version() != "0.92.4":
        raise ValueError("Unexpected C2PA implementation")
    if "-----BEGIN CERTIFICATE-----" not in anchors:
        raise ValueError("Missing local trust anchors")
    return c2pa.Context(c2pa.Settings.from_dict({
        "core": {"allowed_network_hosts": []},
        "verify": {"verify_after_reading": True, "verify_trust": True, "verify_timestamp_trust": True,
                   "remote_manifest_fetch": False, "ocsp_fetch": False, "ocsp_fetch_should_override": False},
        "trust": {"anchors": [{"trust_kind": "manifest", "trust_anchors": anchors}]},
    }))


def inspect_asset(data, mime, context):
    signatures = {"image/png": b"\x89PNG\r\n\x1a\n", "image/jpeg": b"\xff\xd8\xff"}
    if mime not in signatures or not data.startswith(signatures[mime]) or len(data) > MAX_BYTES:
        return {"outcome": "unsupported", "reason": "Choose an original PNG or JPEG up to 4 MiB."}
    try:
        with c2pa.Reader(mime, io.BytesIO(data), context=context) as reader:
            if not reader.is_embedded():
                return {"outcome": "not_checked", "reason": "The file refers to a remote manifest. Only embedded credentials are checked."}
            state = reader.get_validation_state()
            if state != "Trusted":
                return {"outcome": "inconclusive", "reason": "The file, signature and signer did not all validate under this installation’s offline trust policy."}
            manifest = reader.get_active_manifest() or {}
            info = manifest.get("signature_info") or {}
            signer = info.get("common_name") or info.get("issuer")
            if not signer:
                return {"outcome": "inconclusive", "reason": "The verifier did not identify the signer."}
            actions = []
            for assertion in manifest.get("assertions", []):
                if assertion.get("label") not in {"c2pa.actions", "c2pa.actions.v2", "c2pa.actions.v3"}:
                    continue
                for action in assertion.get("data", {}).get("actions", []):
                    name = action.get("action")
                    if isinstance(name, str) and len(name) <= 120 and name not in actions:
                        actions.append(name)
            return {"outcome": "recorded", "issuer": str(signer)[:240],
                    "reason": "The embedded signature covers these file bytes and the signer chains to an installation trust anchor.",
                    "details": {"actions": actions[:32], "trust": "Installation anchors; offline verification", "onlineRevocationChecked": False}}
    except c2pa.C2paError.ManifestNotFound:
        return {"outcome": "no_supported_signal", "reason": "The verifier found no embedded Content Credentials in this file."}
    except c2pa.C2paError.RemoteManifest:
        return {"outcome": "not_checked", "reason": "The file points to a remote manifest. Online retrieval is disabled."}
    except (c2pa.C2paError.Verify, c2pa.C2paError.Signature):
        return {"outcome": "inconclusive", "reason": "The credential did not pass verification."}
    except c2pa.C2paError as error:
        # The pinned binding also emits the SDK's Remote error as its base class.
        if str(error).startswith("Remote: must fetch remote manifests from url "):
            return {"outcome": "not_checked", "reason": "The credential is stored remotely. Online retrieval is disabled."}
        return {"outcome": "error", "reason": "The verifier could not read this file."}


if __name__ == "__main__":
    try:
        with offline_context(Path(sys.argv[1]).read_text()) as ctx:
            result = {"ready": True} if sys.argv[2] == "--ready" else inspect_asset(sys.stdin.buffer.read(MAX_BYTES + 1), sys.argv[2], ctx)
        print(json.dumps(result))
    except Exception:
        print(json.dumps({"outcome": "unavailable", "reason": "The installation’s offline verifier or trust configuration is unavailable."}))
        sys.exit(1)
