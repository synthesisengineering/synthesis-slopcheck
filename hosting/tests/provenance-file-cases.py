"""Generate a one-pixel original and ephemeral issuer, then test the offline verifier."""
from datetime import datetime, timedelta, timezone
from base64 import b64decode
import importlib.util
import io
import json
from pathlib import Path
import struct
import sys
import zlib

import c2pa
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

spec = importlib.util.spec_from_file_location("checker", Path(__file__).parents[1] / "provenance-file.py")
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)


def certificate(name, key, parent, signing_key, ca):
    now = datetime.now(timezone.utc)
    builder = (x509.CertificateBuilder().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name)]))
               .issuer_name(parent).public_key(key.public_key()).serial_number(x509.random_serial_number())
               .not_valid_before(now - timedelta(days=1)).not_valid_after(now + timedelta(days=3))
               .add_extension(x509.BasicConstraints(ca=ca, path_length=None), critical=True)
               .add_extension(x509.KeyUsage(not ca, False, False, False, False, ca, ca, None, None), critical=True)
               .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
               .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(signing_key.public_key()), critical=False))
    if not ca:
        builder = builder.add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.EMAIL_PROTECTION]), critical=True)
    return builder.sign(signing_key, hashes.SHA256())


def png(pixel):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"\0" + pixel)) + chunk(b"IEND", b""))


def root_key(name):
    key = ec.generate_private_key(ec.SECP256R1())
    return key, certificate(name, key, x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name)]), key, True)


def main():
    primary, root = root_key("Test trust anchor")
    _, other = root_key("Other test anchor")
    key = ec.generate_private_key(ec.SECP256R1())
    leaf = certificate("Harbor desk fixture", key, root.subject, primary, False)
    pem = serialization.Encoding.PEM
    anchor = root.public_bytes(pem).decode()
    signer = c2pa.Signer.from_info(c2pa.C2paSignerInfo("es256", leaf.public_bytes(pem),
        key.private_bytes(pem, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()), None))
    original = png(b"\x34\x56\x78")
    # Self-generated one-pixel gray JPEG, with no metadata or credentials.
    jpeg = b64decode("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgG"
                     "BgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wQALDAAB"
                     "AAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/"
                     "2gAIAQEAAD8APH//2Q==")
    manifest = {"claim_generator_info": [{"name": "Tide desk fixture", "version": "1"}], "title": "Tide marker",
                "assertions": [{"label": "c2pa.actions.v2", "data": {"actions": [{"action": "c2pa.created",
                "digitalSourceType": "http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture"}]}}]}
    dest = io.BytesIO()
    with checker.offline_context(anchor) as context, c2pa.Builder(manifest, context=context) as builder:
        builder.sign(signer, "image/png", io.BytesIO(original), dest)
    signed = dest.getvalue()
    with checker.offline_context(anchor) as context:
        positive = checker.inspect_asset(signed, "image/png", context)
        assert positive["outcome"] == "recorded", positive
        assert positive["issuer"] == "Harbor desk fixture" and positive["details"]["actions"] == ["c2pa.created"], positive
        assert checker.inspect_asset(original, "image/png", context)["outcome"] == "no_supported_signal"
        assert checker.inspect_asset(original, "image/jpeg", context)["outcome"] == "unsupported"
        assert checker.inspect_asset(original[:8], "image/png", context)["outcome"] == "error"
        assert checker.inspect_asset(jpeg[:3], "image/jpeg", context)["outcome"] == "error"
        assert checker.inspect_asset(jpeg, "image/jpeg", context)["outcome"] == "no_supported_signal"
        changed = signed.replace(original[33:-12], png(b"\x45\x67\x89")[33:-12])
        assert changed != signed
        assert checker.inspect_asset(changed, "image/png", context)["outcome"] == "inconclusive"
    with checker.offline_context(other.public_bytes(pem).decode()) as context:
        assert checker.inspect_asset(signed, "image/png", context)["outcome"] == "inconclusive"
    signed_jpeg = io.BytesIO()
    with checker.offline_context(anchor) as context, c2pa.Builder(manifest, context=context) as builder:
        builder.sign(signer, "image/jpeg", io.BytesIO(jpeg), signed_jpeg)
        assert checker.inspect_asset(signed_jpeg.getvalue(), "image/jpeg", context)["outcome"] == "recorded"
    remote = io.BytesIO()
    with checker.offline_context(anchor) as context, c2pa.Builder(manifest, context=context) as builder:
        builder.set_remote_url("https://records.example.invalid/manifest.c2pa")
        builder.set_no_embed()
        builder.sign(signer, "image/png", io.BytesIO(original), remote)
        remote_result = checker.inspect_asset(remote.getvalue(), "image/png", context)
        assert remote_result["outcome"] == "not_checked", remote_result
    if len(sys.argv) > 1:
        out = Path(sys.argv[1])
        (out / "original.png").write_bytes(signed)
        (out / "anchors.pem").write_text(anchor)
    print(json.dumps({"sdk": c2pa.sdk_version(), "knownSigned": positive, "unsigned": "no_supported_signal",
                      "changed": "inconclusive", "unknownSigner": "inconclusive", "wrongFormat": "unsupported",
                      "signedJpeg": "recorded", "unsignedJpeg": "no_supported_signal", "truncatedImage": "error", "remote": "not_checked"}))


if __name__ == "__main__":
    main()
