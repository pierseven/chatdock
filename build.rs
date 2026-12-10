use std::process::Command;

fn package_string(key: &str) -> String {
    let result = Command::new("/usr/bin/plutil")
        .args(["-extract", key, "raw", "-o", "-", "package.json"])
        .output()
        .expect("Lecture de package.json");
    assert!(
        result.status.success(),
        "Configuration de signature manquante ({key})"
    );
    String::from_utf8(result.stdout)
        .expect("Valeur de signature invalide")
        .trim()
        .to_owned()
}

fn main() {
    println!("cargo:rerun-if-changed=package.json");
    println!("cargo:rerun-if-changed=tools/signing-config.cjs");
    println!("cargo:rerun-if-changed=signing.local.json");
    println!("cargo:rerun-if-env-changed=CHATDOCK_DEV_SIGN_IDENTITY");
    let output = Command::new("node")
        .arg("tools/signing-config.cjs")
        .output()
        .expect("Node.js est requis");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let fingerprint = String::from_utf8(output.stdout).expect("Empreinte invalide");
    let fingerprint = fingerprint.trim();
    assert!(
        fingerprint.is_empty()
            || (fingerprint.len() == 40 && fingerprint.bytes().all(|c| c.is_ascii_hexdigit()))
    );
    println!("cargo:rustc-env=CHATDOCK_LOCAL_CERTIFICATE={fingerprint}");
    let identifier = package_string("bundleIdentifier");
    assert!(
        !identifier.is_empty()
            && identifier
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'.' || c == b'-')
    );
    println!("cargo:rustc-env=CHATDOCK_BUNDLE_ID={identifier}");
}
