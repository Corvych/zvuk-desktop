use std::env;
use std::path::PathBuf;

fn main() {
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let native = manifest.join("native");
    let kern = native.join("kern");
    let cfg = native.join("config");

    let mut build = cc::Build::new();
    if let Ok(gcc) = env::var("DSEE_GCC") {
        build.compiler(gcc);
    }

    let compiler = build.get_compiler();
    if compiler.is_like_msvc() {
        build.std("c11").opt_level(2);
    } else {
        build
            .std("c11")
            .flag_if_supported("-ffp-contract=off")
            .flag_if_supported("-mavx")
            .flag_if_supported("-mfma")
            .opt_level(3);
    }

    build
        .define("DSEE_BUILDING", "1")
        .warnings(false)
        .include(kern.join("include"))
        .include(kern.join("common"))
        .include(kern.join("common/ext80"))
        .include(kern.join("open/codebook"))
        .include(kern.join("dsx"))
        .include(kern.join("dsx/band"))
        .include(kern.join("dsx/upsample"))
        .include(cfg.join("include"))
        .include(cfg.join("probe"));

    for root in [&kern, &cfg] {
        for entry in walkdir::WalkDir::new(root).into_iter().filter_map(|e| e.ok()) {
            let p = entry.path();
            let ext = p.extension().and_then(|s| s.to_str());
            match ext {
                Some("c") => {
                    println!("cargo:rerun-if-changed={}", p.display());
                    build.file(p);
                }
                Some("h") => {
                    println!("cargo:rerun-if-changed={}", p.display());
                }
                _ => {}
            }
        }
    }

    build.compile("dsee_c_ref");
}
