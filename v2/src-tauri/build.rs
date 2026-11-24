use std::env;
use std::fs;
use std::path::Path;

fn decode_base64_std(input: &str) -> Option<Vec<u8>> {
    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if cleaned.is_empty() || cleaned.len() % 4 != 0 {
        return None;
    }
    let val = |b: u8| -> Option<u8> {
        match b {
            b'A'..=b'Z' => Some(b - b'A'),
            b'a'..=b'z' => Some(b - b'a' + 26),
            b'0'..=b'9' => Some(b - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let mut out = Vec::with_capacity((cleaned.len() / 4) * 3);
    for chunk in cleaned.chunks_exact(4) {
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        out.push((a << 2) | (b >> 4));
        if chunk[2] != b'=' {
            let c = val(chunk[2])?;
            out.push((b << 4) | (c >> 2));
            if chunk[3] != b'=' {
                let d = val(chunk[3])?;
                out.push((c << 6) | d);
            }
        } else if chunk[3] != b'=' {
            return None;
        }
    }
    Some(out)
}

fn decode_hex_32(input: &str) -> Option<[u8; 32]> {
    let cleaned = input.trim();
    if cleaned.len() != 64 {
        return None;
    }
    let hex_val = |b: u8| -> Option<u8> {
        match b {
            b'0'..=b'9' => Some(b - b'0'),
            b'a'..=b'f' => Some(b - b'a' + 10),
            b'A'..=b'F' => Some(b - b'A' + 10),
            _ => None,
        }
    };
    let bytes = cleaned.as_bytes();
    let mut out = [0u8; 32];
    for i in 0..32 {
        let hi = hex_val(bytes[i * 2])?;
        let lo = hex_val(bytes[i * 2 + 1])?;
        out[i] = (hi << 4) | lo;
    }
    Some(out)
}

/// Pure-std SHA-256 used only during build-time key sealing (zero extra build-dependencies).
fn sha256_bytes(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    let bit_len = (data.len() as u64) * 8;
    let mut msg = data.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for block in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

fn format_byte_array(bytes: &[u8]) -> String {
    let parts: Vec<String> = bytes.iter().map(|b| format!("0x{b:02X}")).collect();
    format!("[{}]", parts.join(", "))
}

fn emit_sealed_32_fn(fn_name: &str, domain: &str, salt: &str, raw_secret: &[u8; 32]) -> String {
    let mask_key = sha256_bytes(format!("{domain}-mask|{salt}").as_bytes());
    let mask_digest = sha256_bytes(format!("{domain}-dmask|{salt}").as_bytes());
    let secret_digest = sha256_bytes(raw_secret);

    let mut c0 = [0u8; 8];
    let mut c1 = [0u8; 8];
    let mut c2 = [0u8; 8];
    let mut c3 = [0u8; 8];
    for i in 0..8 {
        c0[i] = raw_secret[i] ^ mask_key[i] ^ 0x5A;
        c1[i] = raw_secret[8 + i] ^ mask_key[8 + i] ^ 0xA5;
        c2[i] = raw_secret[16 + i] ^ mask_key[16 + i] ^ 0x3C;
        c3[i] = raw_secret[24 + i] ^ mask_key[24 + i] ^ 0xC3;
    }
    let mut masked_digest = [0u8; 32];
    for i in 0..32 {
        masked_digest[i] = secret_digest[i] ^ mask_digest[i];
    }

    format!(
        r#"
#[inline(never)]
pub fn {fn_name}() -> Option<[u8; 32]> {{
    let m: [u8; 32] = {mask_key};
    let p0: [u8; 8] = {c0};
    let p1: [u8; 8] = {c1};
    let p2: [u8; 8] = {c2};
    let p3: [u8; 8] = {c3};
    let mut out = [0u8; 32];
    for i in 0..8 {{
        out[i] = std::hint::black_box(p0[i] ^ m[i] ^ 0x5A);
        out[8 + i] = std::hint::black_box(p1[i] ^ m[8 + i] ^ 0xA5);
        out[16 + i] = std::hint::black_box(p2[i] ^ m[16 + i] ^ 0x3C);
        out[24 + i] = std::hint::black_box(p3[i] ^ m[24 + i] ^ 0xC3);
    }}
    let computed = <sha2::Sha256 as sha2::Digest>::digest(&out);
    let dm: [u8; 32] = {mask_digest};
    let ed: [u8; 32] = {masked_digest};
    let mut diff = 0u8;
    for i in 0..32 {{
        diff |= computed[i] ^ (ed[i] ^ dm[i]);
    }}
    if diff != 0 {{
        return None;
    }}
    Some(out)
}}
"#,
        fn_name = fn_name,
        mask_key = format_byte_array(&mask_key),
        mask_digest = format_byte_array(&mask_digest),
        masked_digest = format_byte_array(&masked_digest),
        c0 = format_byte_array(&c0),
        c1 = format_byte_array(&c1),
        c2 = format_byte_array(&c2),
        c3 = format_byte_array(&c3),
    )
}

fn main() {
    println!("cargo:rerun-if-changed=license-pubkey.txt");
    println!("cargo:rerun-if-env-changed=REQUIRE_AUTHENTICODE");
    println!("cargo:rerun-if-env-changed=CLIP_SEAL_SALT");
    println!("cargo:rerun-if-env-changed=CLIP_VAULT_KEY_HEX");
    println!("cargo:rerun-if-env-changed=CLIP_CORE_HANDSHAKE_HEX");

    let require_authenticode = env::var("REQUIRE_AUTHENTICODE")
        .map(|v| v.trim() == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);

    let salt = env::var("CLIP_SEAL_SALT")
        .unwrap_or_else(|_| format!("clip-seal-v1|{}", env::var("CARGO_PKG_VERSION").unwrap_or_default()));

    let raw_pubkey_file = fs::read_to_string("license-pubkey.txt").unwrap_or_default();
    let pubkey_line = raw_pubkey_file
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with('#'));

    let decoded_key: Option<[u8; 32]> = pubkey_line
        .and_then(decode_base64_std)
        .and_then(|bytes| bytes.try_into().ok());

    let vault_key: [u8; 32] = env::var("CLIP_VAULT_KEY_HEX")
        .ok()
        .and_then(|v| decode_hex_32(&v))
        .unwrap_or_else(|| sha256_bytes(b"clip-dev-vault-key-v1"));

    let handshake_key: [u8; 32] = env::var("CLIP_CORE_HANDSHAKE_HEX")
        .ok()
        .and_then(|v| decode_hex_32(&v))
        .unwrap_or_else(|| sha256_bytes(b"clip-dev-handshake-key-v1"));

    let out_dir = env::var("OUT_DIR").expect("OUT_DIR not set");
    let dest_path = Path::new(&out_dir).join("sealed_pubkey.rs");

    let mut generated = format!(
        "pub const HAS_SEALED_PUBKEY: bool = {has_pk};\npub const REQUIRE_AUTHENTICODE: bool = {require_authenticode};\n",
        has_pk = decoded_key.is_some(),
        require_authenticode = require_authenticode,
    );

    if let Some(raw_pk) = decoded_key {
        generated.push_str(&emit_sealed_32_fn("unseal_ed25519_pubkey_bytes", "pk", &salt, &raw_pk));
    } else {
        generated.push_str(
            "\n#[inline(never)]\npub fn unseal_ed25519_pubkey_bytes() -> Option<[u8; 32]> {\n    None\n}\n",
        );
    }

    generated.push_str(&emit_sealed_32_fn("unseal_vault_key_bytes", "vault", &salt, &vault_key));
    generated.push_str(&emit_sealed_32_fn("unseal_handshake_key_bytes", "handshake", &salt, &handshake_key));

    fs::write(&dest_path, generated).expect("Failed to write sealed_pubkey.rs");
    tauri_build::build();
}
