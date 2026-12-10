use std::env;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};

fn bundle_from(root: &Path) -> Option<PathBuf> {
    let architecture = match env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "x64",
        other => other,
    };
    let packaged = root
        .join("dist")
        .join(format!(
            "ChatDock-{}-darwin-{architecture}-apple-development",
            env!("CARGO_PKG_VERSION")
        ))
        .join("ChatDock.app");
    packaged
        .join("Contents/MacOS/ChatDock")
        .is_file()
        .then_some(packaged)
}

fn main() -> ExitCode {
    let arguments: Vec<_> = env::args_os().skip(1).collect();
    if arguments
        .first()
        .is_some_and(|argument| argument == "--screenshot")
        && (arguments.len() != 2 || PathBuf::from(&arguments[1]).as_os_str().is_empty())
    {
        eprintln!("Utilisation : chatdock --screenshot <image.png>");
        return ExitCode::from(2);
    }

    let checking = arguments
        .iter()
        .any(|argument| argument == "--screenshot" || argument == "--self-test");
    let bundle = if checking {
        let executable = env::current_exe().ok();
        executable
            .iter()
            .flat_map(|path| path.ancestors().skip(1))
            .chain(std::iter::once(Path::new(env!("CARGO_MANIFEST_DIR"))))
            .find_map(bundle_from)
    } else {
        env::var_os("HOME")
            .map(|home| PathBuf::from(home).join("Applications/ChatDock.app"))
            .filter(|p| p.join("Contents/MacOS/ChatDock").is_file())
    };
    let Some(bundle) = bundle else {
        eprintln!(
            "ChatDock est introuvable. Exécutez npm run bundle pour installer la copie signée."
        );
        return ExitCode::FAILURE;
    };

    if env!("CHATDOCK_LOCAL_CERTIFICATE").is_empty() {
        eprintln!(
            "Configurez le certificat de développement dans signing.local.json et recompilez le lanceur. La copie de contribution peut être ouverte depuis dist."
        );
        return ExitCode::FAILURE;
    }
    let requirement = concat!(
        "-R=identifier \"",
        env!("CHATDOCK_BUNDLE_ID"),
        r#"" and anchor apple generic and certificate leaf = H""#,
        env!("CHATDOCK_LOCAL_CERTIFICATE"),
        "\""
    );
    let verified = Command::new("/usr/bin/codesign")
        .args(["--verify", requirement])
        .arg(&bundle)
        .status();
    if !verified.is_ok_and(|status| status.success()) {
        eprintln!(
            "ChatDock : macOS n’a pas pu vérifier la signature Apple Development de cette copie."
        );
        return ExitCode::FAILURE;
    }

    let mut command = if checking {
        let mut command = Command::new(bundle.join("Contents/MacOS/ChatDock"));
        command.args(arguments);
        command
    } else {
        // LaunchServices attributes macOS privacy requests to the app bundle.
        let mut command = Command::new("/usr/bin/open");
        command.arg("-a").arg(bundle);
        if !arguments.is_empty() {
            command.arg("--args").args(arguments);
        }
        command
    };
    let error = command.env_remove("ELECTRON_RUN_AS_NODE").exec();
    eprintln!("ChatDock : {error}");
    ExitCode::FAILURE
}
